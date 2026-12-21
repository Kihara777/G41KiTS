# Module system spec (v2) — English

> The Chinese page is authoritative: [kits-spec-v2.md](../zh/kits-spec-v2.md).
> This page is the full translation; sections and commands mirror the Chinese page.

**Status: implemented (2026-12-21 review: contract audit 36/36 compliant).**

The keyword is uniformly **k3s**: narrative, docs and code identifiers use it; the old name `k8s` survives only in the migration table (§9).

---

## 1. Goal

1. **Fixed base layer**: nginx + base nginx.conf, home, redis, dns, certificates are ready at `init` and do not participate in the module lifecycle.
2. **Dynamic module layer**: content-only, service-only, or both, expressed in the same directory convention.
3. **The directory is the spec**: `kits/<m>/` is the single source of desired state; no hand-maintained install list.
4. **Single writer**: one reconciler reads the directory, reconciles and writes the cluster; humans do not `kubectl apply` directly.
5. **State is queryable**: every module has a CRD status; `kits status` and `kubectl get modules` read the same thing.

**Non-goals**: do not rewrite nginx/home/redis/dns/cert-manager; do not introduce Helm; do not ask module authors to write code.

---

## 2. Layers

| Layer | Content | Lifecycle |
|---|---|---|
| **core** | nginx (base conf), home (homete), redis (+ API), dns, cert-manager/`g41-tls` | installed by `init k3s`; no install/uninstall; not touched by `kits disable` |
| **module** | tiles, apps, short links, sub-services (hako/aria2/bt/tracker/blc/dsh-relay/ajar…) | managed by reconcile |
| **bypass** | hy2 (hostNetwork, its own UDP 443) | init guarantees it; the module system **always skips** it; mihomo depends on it |

core and the module layer touch at only two points:

1. nginx's four include directories (`conf.d/{zones,upstreams,servers,locations}`);
2. Redis key space (`data:` / `i18n:`).

---

## 3. Module interface

`kits/<m>/info.json` (v2 fields; `provides` is removed; the type registry is `kits/types.json`):

```json
{
  "name": "blc",
  "version": "1.2.3",
  "kind": "content | service | both | site-only | inject",
  "content": ["tile", "app", "link", "i18n", "data"],
  "site": { "layout": ["locations"] },
  "k3s": { "pod": "download", "containers": ["aria2"], "services": ["aria2"] },
  "local":  [{ "file": "config.ini", "target": ".lc/" }],
  "persist": { "dir": ".lc/", "survive": true },
  "requires": ["other-module"]
}
```

- `kind` is declared explicitly; `content` / `site` / `k3s` appear as needed.
- **Multi-container pods**: modules in one group share `k3s.pod`; one module in the group provides the Deployment (with all containers), the others declare only their `containers` and `services`. Reconcile aggregates per group; **container-name / port / volume conflict validation is implemented** (duplicate → `Degraded`).
- **`.local`**: deployer-private input; not in git, not in a ConfigMap, not in an image. `target` is a relative path inside the persist directory.
- `depends` is **still used for install order** (`kits install` installs dependencies first); `requires` is **implemented** (reconcile topological order, validate checks existence).

---

## 4. Five pipelines

| # | Input | Product | Consumer |
|---|---|---|---|
| 1 | `content` files (tile/app/link/i18n/data) | ConfigMap `g41-content` + `_map.json` | redis loader → Redis → frontend |
| 2 | API source | ConfigMap `g41-api-src` | redis Pod `/app/server.js` |
| 3 | image | containerd `g41k3s/<module>:<version>` | Deployment |
| 4 | `k3s/` manifests | Deployment / Service | cluster |
| 5 | `site/` four segments | ConfigMap `nginx-conf-{zones,upstreams,servers,locations}` | nginx |

Pipeline 5 is new: **the single source moved from `.gx` to `kits/<m>/site/`**.
Key names keep the existing shape `<prefix>-<module>.<ext>` so the frontend/nginx side needs no change.

---

## 5. Lifecycle

### init

```
g41.sh init k3s
  ├─ host layer: k3s install, tmpfs-kine, host tuning
  └─ k3s layer: k3s/base + kits/<core> k3s manifests (applied by `k3s stage`)
       ↓
     core ready (six checks)
       ↓
     exit 0, prints "core ready, modules can be installed"
```

- **Idempotent**: re-running only fills gaps, never rebuilds a ready core.
- **Failures name the item**: if any ready check fails, non-zero exit and say which one.
- core ready checks: cert-manager 1/1 + `g41-tls` has `tls.crt`/`tls.key`; redis 1/1 + `ping=PONG`; home 1/1 + `/` 200; dns 1/1; nginx 1/1 + `/` 200; hy2 1/1.

### install / disable / enable

```
kits install <m>   → validate .local → build image → refresh content/api-src → trigger reconcile
kits reconcile     → Job runs develop/reconcile.mjs --apply:
                      render content/site/workload → apply → write Module CR and status
kits disable <m>   → write state/disabled/<m> → reconcile; withdraw site and workload, phase=Disabled
kits enable <m>    → remove state/disabled/<m> → reconcile; restore site/workload, phase=Ready
kits uninstall <m> → alias of kits disable (v2: uninstall is disable; objects are kept)
```

**phase values**: `Pending` / `Ready` / `MissingLocal` / `Degraded` / `Disabled` (see CRD).
`Ready` means "enabled and observed ready"; **there is no separate `Enabled`**.

**Uninstall is disable, not deletion.** The module directory and the CR are kept; what is withdrawn is the
site and workload rendered by the reconciler. `kits uninstall` is an alias of `kits disable`: no object deletion, no persist wipe.

**persist backup/restore is implemented**: `kits disable` backs up to `kits/<m>/.persist/`, `kits enable` restores it.

`kits upgrade` / `kits rollback` are implemented (`--to <ver>`, `--no-apply`).

### .local is a blocking check

Missing, unreadable, or empty files declared in `local` → module phase `MissingLocal`, **workload not applied**, report the "module / file / target" triple.
`kits validate` parses `k3s/*.yaml` with `kubectl apply --dry-run=client` (syntax/schema errors caught before apply);
**the `hostPath` → `local` declaration traceability check is implemented** (validate).

---

## 6. State ledger (CRD `Module`)

```yaml
apiVersion: kits.g41.moe/v1alpha1
kind: Module
metadata: { name: ajar, namespace: g41 }
spec:
  version: v0.1.0
  kind: both
  content: [...]
  site: [...]
  workload: { pod: ajar, services: [ajar] }
  local: [...]
status:
  phase: Pending | Ready | MissingLocal | Degraded | Disabled
  conditions: [...]
  observedGeneration: 3
  contentKeys: [...]
  workloadRefs: [...]
```

- `kits status` main table reads `kits/*/info.json` (directory facts); the `--cluster` section reads CRs and Deployments;
  **it does not read `G41_KITS`**.
- `G41_KITS` belonged to the **compose path** (`kits add` is retired); v2 does not depend on it.
- Both CRD `spec` and `status` are **written by the reconciler** — it is the single "directory → cluster" writer;
  `kits install/disable/enable` only write `state/disabled/<m>` and trigger one reconcile Job.

---

## 7. Core package

**Actual shape**: there is no separate `core/` directory. core consists of two parts:

- `k3s/base/`: cert-manager, reloader, Namespace and other cluster-level resources;
- `kits/<core>/k3s/`: nginx, home, redis, dns Deployments/Services, applied by `k3s stage` along with module manifests.

core's boundary: `init k3s` guarantees they are ready; they have **no `kind`** (the reconciler writes no Module CR),
and `kits disable` cannot touch them. `home` carries minimal content (base i18n / data.home.*) so an empty core can still open the home page;
tiles/apps/links are all appended by modules.

---

## 8. Acceptance scenarios

The first acceptance module: **both** (`test-both`).

| Step | Check |
|---|---|
| install | `Module` phase=Ready; `g41-content` has the agreed keys; `nginx-conf-locations` has `<prefix>-test-both.conf`; Deployment 1/1; `kubectl get svc` has it |
| home | `/` 200; `/data/tiles` 200 and contains the test-both entry |
| sub-service | `nginx -T` contains its location; curl of that path is not 404 |
| disable | CR phase=Disabled; workload/site/content keys withdrawn; persist in `kits/test-both/.persist/` |
| re-enable | persist restored; phase back to Ready |
| failure case | delete a required `.local` file → phase=MissingLocal, workload not applied |

All three scenarios must pass before calling the module system "usable". The content-only and service-only scenarios run once after test-both passes.

---

## 9. Migration: `k8s` → `k3s` (done)

| Old | New | Result |
|---|---|---|
| `kits/*/k8s/` | `kits/*/k3s/` | renamed |
| `k8s.pod` | `k3s.pod` | renamed |
| `G41_BACKEND=k8s` | `G41_BACKEND=k3s` | renamed (old value no longer read) |
| `docs/*/k8s-migration.md` | `k3s-migration.md` | renamed |
| image prefix `g41k8s/` | `g41k3s/` | renamed |

`kubectl` is untouched — it is the Kubernetes CLI, not a mixed-up keyword.
API group literals `*.k8s.io` are kept (they belong to upstream).

---

## 10. Open items (non-blocking, defaults first)

1. **site normalisation**: keep four ConfigMaps (default), or one `nginx-conf`? Four give finer reload granularity.
2. **core packaging**: `k3s/base` + `kits/<core>/k3s` (the actually adopted shape, see §7).
3. **reconciler shape**: Deployment (resident) or Job (manual/scheduled)? The first acceptance used a Job; make it resident once stable.
