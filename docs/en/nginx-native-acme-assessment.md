# Assessment: feasibility of replacing cert-manager with nginx native ACME

[中文](../zh/nginx-native-acme-assessment.md) | English | [日本語](../ja/nginx-native-acme-assessment.md) | [偽中国語](../pcn/nginx-native-acme-assessment.md)

> These observations and versions are historical, not a claim about current upstream.

## Conclusion

**Not feasible today** — blocked by two hard points, the first decisive:

1. **The assessed nginx ACME version lacks the required DNS-01 support** (to issue the `*.g41.moe` wildcard).
2. The extra domains `maidkihara.moe` / `kitsunori.moe` resolve to **Cloudflare**, not directly to this VPS. Forwarding of HTTP-01 challenges was unverified.

The second can be removed by adjustment; **the first cannot** (unless upstream implements DNS-01).

---

## 1. What nginx native ACME is

F5 introduced `ngx_http_acme_module` in nginx 1.29.0, letting nginx issue/renew ACMEv2 itself, without external clients like certbot/cert-manager.

- Official docs (**OSS**): <https://nginx.org/en/docs/http/ngx_http_acme_module.html>
- Source: <https://github.com/nginx/nginx-acme>
- Plus docs: <https://docs.nginx.com/nginx/admin-guide/dynamic-modules/acme/>
- Let's Encrypt announcement: <https://letsencrypt.org/2025/09/11/native-acme-for-nginx.html>
- Release blog: <https://blog.nginx.org/blog/native-support-for-acme-protocol>

**Important distinction**: the module ships both as `nginx-module-acme` (open source) and
`nginx-plus-module-acme` (commercial subscription). **The OSS build is usable**,
not Plus-only — I confirmed this (see §3).

### Configuration shape

```nginx
resolver 127.0.0.1:53;

acme_issuer example {
    uri https://acme-v02.api.letsencrypt.org/directory;
    contact admin@example.test;
    state_path /var/cache/nginx/acme-example;
    accept_terms_of_service;
}

acme_shared_zone zone=ngx_acme_shared:1M;

server {
    listen 443 ssl;
    server_name .example.test;
    acme_certificate example;
    ssl_certificate     $acme_certificate;
    ssl_certificate_key $acme_certificate_key;
    ssl_certificate_cache max=2;   # avoid per-request certificate parsing
}

server {
    listen 80;                     # needed: handle HTTP-01 challenge
    location / { return 404; }
}
```

Key directives:

| Directive | Purpose |
|---|---|
| `acme_issuer name { ... }` | define an issuer (`uri` required, points to the ACME directory) |
| `challenge type` | **only `http-01` and `tls-alpn-01`** |
| `state_path path\|off` | persist account key / certs / private keys (**required across restarts**) |
| `acme_certificate issuer [identifiers] [key=alg]` | issue a certificate inside a server block |
| `$acme_certificate` / `$acme_certificate_key` | used by `ssl_certificate*` |

---

## 2. Decisive blocker: no DNS-01

The module README states explicitly (I read the source repo's main branch and the v0.3.1 tag):

> **- Only HTTP-01 challenge type is supported**

The `challenge` directive accepts:

- `http-01` (`http`)
- `tls-alpn-01` (`tls-alpn`)

**No `dns-01`.**

### Why this is fatal for us

Our current certificate SAN (measured on `kubectl get secret g41-tls`):

```
DNS:*.g41.moe, DNS:g41.moe, DNS:kitsunori.moe, DNS:maidkihara.moe
```

**`*.g41.moe` is a wildcard**. The ACME spec (RFC 8555) says:
**wildcard identifiers can only be validated via DNS-01**. This is protocol, not an implementation choice —
HTTP-01 needs the token at `<domain>/.well-known/acme-challenge/`, which cannot be placed for a name like `*.g41.moe` that "does not name a concrete host".

So we **must** use DNS-01, and the nginx native module does not provide it.

### Why the current architecture works

We use cert-manager's **Cloudflare DNS01 solver**:

```yaml
solvers:
- dns01:
    cloudflare:
      apiKeySecretRef: { key: CF_Key, name: g41-env }
    cnameStrategy: Follow
```

It writes the `_acme-challenge` TXT record via the Cloudflare API — exactly the capability the nginx module lacks.

---

## 3. Secondary blocker: extra domains are not on this host

`maidkihara.moe` / `kitsunori.moe` resolution (measured):

| Domain | Resolves to |
|---|---|
| `g41.moe` | this VPS (`160.251.214.39` / IPv6) |
| `maidkihara.moe` | **Cloudflare** (`2606:4700:3032::6815:2a64`) |
| `kitsunori.moe` | **Cloudflare** (`2606:4700:3031::6815:2bd6`) |

HTTP-01 requires the CA to reach `http://<domain>/.well-known/acme-challenge/<token>` directly.
Both domains are proxied by Cloudflare, so requests reaching our nginx carry CF's origin, and
`g41.moe` port 80 now **301-redirects to https**:

```
HTTP/1.1 301 Moved Permanently
Location: https://g41.moe/.well-known/acme-challenge/x
```

ACME allows redirects, but the nginx module needs an **80-port location that returns 200**,
and the extra-domain traffic path must reach this host.

> This item **can be removed by adjustment**: switch the extra domains to DNS-only (drop CF proxy)
> and point them at the VPS. It is independent of the first blocker — even fixed, the wildcard still cannot be issued.

---

## 4. Other feasibility factors (measured)

### 4.1 The OSS package exists (not Plus-only)

The worry that a commercial subscription is required is unnecessary. The official nginx.org Alpine repo contains:

```
P:nginx-module-acme
V:1.29.8.0.3.1-r1
A:x86_64
```

Package version looks like `<nginx version>.<module version>` — **the module is compiled bound to the nginx major version**.

### 4.2 Version mismatch

| | Version |
|---|---|
| local nginx | **1.31.5** |
| highest nginx-module-acme in repo | **1.29.8** (for nginx 1.29.8) |

nginx dynamic modules must match the main binary **in version and build options** (ABI-bound);
a 1.29 module cannot be loaded into 1.31. To adopt it you would have to:

- pin the nginx image down to 1.29.8, or
- compile the module from source matching 1.31.5

That conflicts with the project's "floating tag, follow upstream latest" image policy and adds a build chain that must be rebuilt with every nginx upgrade.

### 4.3 Alpine official repo does not have it

Measured: `edge/community`'s APKINDEX has **0 `nginx-module` entries** — Alpine itself does not package the module. You must add nginx.org's private repo
(`https://nginx.org/packages/mainline/alpine/...`) and handle its signing key, or build your own image.

### 4.4 Fit with the k3s declarative model: a mismatch

- `acme_certificate` is a **server-block directive** — issuance couples with vhost config;
  cert-manager today is a **separate `Certificate` CR**, decoupled from nginx.
- Certificate state (validity, renewal time) is queryable with
  `kubectl get certificate` / `describe`; under the module only `state_path` and nginx error logs.
- The module's `state_path` needs persistence (**otherwise account key and certs are lost on restart**);
  under k3s it needs a PVC or hostPath — and we currently **deliberately avoid PVC** (`local-storage` disabled), which would break the design.

### 4.5 Relation to the existing `g41-cert-reload.timer`

If switching to nginx native ACME, nginx holds the certificates itself (`$acme_certificate`), so:

- what about the two **non-nginx consumers**, `hy2` and `dns`? They mount the `g41-tls` Secret today.
  nginx native ACME keeps private keys in nginx's `state_path` and **produces no k3s Secret** — those services lose their certificate source.
- unless a sync layer exports certs from nginx `state_path` to a Secret — which is more convoluted than today.

---

## 5. Overall assessment

| Dimension | Verdict |
|---|---|
| OSS availability | ✅ exists, not Plus-only |
| **Wildcard support** | ❌ **not supported (no DNS-01) — decisive** |
| Extra domains | ⚠️ can be adjusted away |
| Version match | ⚠️ needs nginx downgrade or own build chain |
| Alpine packaging | ⚠️ needs third-party repo or own build |
| k3s fit | ⚠️ conflicts with declarative model and "no PVC" design |
| Multi-consumer support | ❌ produces no Secret, hy2/dns lose source |

**Verdict: do not migrate.** Keep cert-manager + Cloudflare DNS01.

Main reason is the wildcard + DNS-01 protocol constraint (unavoidable), plus the fact that it produces no k3s Secret, which would directly break hy2/dns certificate supply.

---

## 6. When re-evaluation is worth it

1. **Upstream implements DNS-01** (watch the nginx-acme repo; wildcards then work).
2. **Drop the wildcard** — list every subdomain explicitly, then HTTP-01 works.
   Cost: every new subdomain changes cert config and re-issues; extra domains still need DNS-only pointing here.
3. **Removing cert-manager's 3 Pods** (~64MB) becomes a hard requirement —
   even then, solve the hy2/dns certificate supply first.

## 7. The current plan's real cost (baseline comparison)

Keeping cert-manager is not expensive:

| Item | Cost |
|---|---|
| cert-manager (controller+cainjector+webhook) | ~64 MB / 3 Pods |
| disk | 4 images (startupapicheck removable) |
| ops | `g41-cert-reload.timer` already handles distribution, fully automatic |

By comparison, moving to nginx native ACME requires: downgrading nginx, a self-built module chain,
reworking hy2/dns certificate sources, introducing persistent storage — **cost far above payoff,
and the core capability (wildcard) cannot be achieved.**
