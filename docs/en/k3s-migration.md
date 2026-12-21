# G41KiTS → k3s migration guide

> The Chinese page is authoritative: [k3s-migration.md](../zh/k3s-migration.md).
> This page is the full translation; sections and commands mirror the Chinese page.

Runbook for migrating from Docker Compose to k3s. **Dual-track coexistence, zero data migration, rollback at any time.**

## 0. Prerequisites (must do first)

- **Memory ≥ 2GB**. A 1GB VPS can run it (see "1GB practical config" below), but upgrading is still recommended long term.
- The repo is synced to the latest (including `k3s/`, `kits/*/k3s/`, the new `g41.sh`).
- A full backup is recommended first: `./g41.sh kits pack -SAL`

## 0.1 1GB VPS practical config (used in this migration)

> **Status update (post-migration)**: after the migration the VPS was upgraded from 958MB to 1.6GB (target 2GB),
> cert-manager stays **resident** again (replicas=1, auto renewal), and the "monthly renewal window" memory
> lever below is retired (the crontab entry was removed). This section is kept as a 1GB fallback reference; the
> long-term conclusion is in [docs/zh/1gb-stability.md](1gb-stability.md).

**Core conclusion**: a 1GB box can run this k3s stack, provided the control-plane state store (kine/sqlite) does not compete with disk swap for I/O. Evidence: in the compose era 594MB + 397MB disk swap was stable long-term (load 0.4), so the load + disk swap itself was fine; the first k3s migration failure was caused by `Slow SQL 2-3s` in the k3s log (sqlite queries starved by same-disk swap traffic → apiserver stuck in a loop), not by total memory.

**Plan = tmpfs kine + disk swap returning + components trimmed again**:

1. **Move kine into tmpfs** (DB measured at only ~19MB; /dev/shm 480MB is plenty):
   ```bash
   apt-get install -y sqlite3   # online backup tool
   bash k3s/host/install-1gb.sh # install config.yaml + state backup/restore systemd units
   ```
   - `k3s-state-backup.timer`: every 5 minutes `sqlite3 .backup` online-backup to disk
   - `k3s-state-prep.service`: on boot restore from the disk backup into tmpfs
   - `k3s.service.d/backup.conf`: fallback backup when k3s stops
   - Risk model: power loss loses at most 5 minutes of cluster state; the repo manifests can rebuild the whole cluster in one go (acceptable for self-hosting)
2. **Re-enable disk swap** (zram 719MB fast layer + 2GB disk overflow, swappiness=10):
   the ~200-400MB excess load is absorbed by swap — the same behaviour as in the compose era.
3. **Trim components again**: `disable: [traefik, metrics-server, servicelb, local-storage]`
   (everything uses hostPath → local-path provisioner is useless; saves one Pod + a resident watch)
4. **Optional memory lever (retired; 1GB fallback reference only)**: cert-manager scaled to 0 in normal times (~150-200MB), monthly renewal window:
   ```cron
   0 0 1 * * kubectl scale deployment -n cert-manager --replicas=1 --all
   0 2 1 * * kubectl scale deployment -n cert-manager --replicas=0 --all
   ```
   (90-day certificates trigger renewal 30 days before expiry; a 2-hour monthly window is enough, and issued certificates keep working)

**Memory budget**: k3s+tmpfs-kine ~350MB + workload ~600MB + kernel ~200MB ≈ 1.15GB
→ RAM 958MB + zram ~700MB (~1.2GB effective after compression) + disk swap fallback; in steady state with no churn the apiserver no longer depends on slow disk.

## 0.2 Old 1GB tuning notes (partly superseded)

The three-piece set that made k3s stable on a 958MB VPS:

1. **zram only, no disk swap** (disk swap I/O starves kine/sqlite — apiserver TLS handshakes time out,
   k3s logs show "Slow SQL" for seconds):
   ```bash
   apt-get install -y zram-tools
   sed -i 's/^#\?PERCENT=.*/PERCENT=75/' /etc/default/zramswap
   systemctl enable --now zramswap
   # add a second zram device (zramswap actually yields ~50%)
   cat > /etc/systemd/system/zram1-swap.service <<'EOF'
   [Unit]
   Description=Extra zram swap device (240M)
   After=zramswap.service
   [Service]
   Type=oneshot
   RemainAfterExit=yes
   ExecStart=/bin/sh -c "[ -e /dev/zram1 ] || zramctl -f -s 240M; mkswap /dev/zram1 >/dev/null; swapon -p 90 /dev/zram1"
   ExecStop=/bin/sh -c "swapoff /dev/zram1 2>/dev/null; [ -e /dev/zram1 ] && zramctl -r /dev/zram1"
   [Install]
   WantedBy=multi-user.target
   EOF
   systemctl daemon-reload && systemctl enable zram1-swap
   sysctl -w vm.swappiness=10
   echo "vm.swappiness=10" > /etc/sysctl.d/99-g41.conf
   sed -i 's|^/var/spool/swap/swapfile|#/var/spool/swap/swapfile|' /etc/fstab
   swapoff /var/spool/swap/swapfile   # unload now (pages move into zram)
   ```
2. **Lower kine/sqlite sync strength** (`/etc/rancher/k3s/config.yaml`):
   ```yaml
   datastore-endpoint: "sqlite:///var/lib/rancher/k3s/server/db/state.db?_pragma_busy_timeout(5000)&_pragma_journal_mode(WAL)&_pragma_synchronous(NORMAL)&_pragma_cache_size(2000)"
   ```
3. **fail2ban allowlist** (many SSH sessions during migration trigger false bans that cut the connection):
   ```bash
   printf "[DEFAULT]\nignoreip = 127.0.0.1/8 ::1 <your egress IP>\n" > /etc/fail2ban/jail.d/99-g41.local
   systemctl reload fail2ban
   ```

## 1. Install k3s

```bash
# trimmed components: nginx is the gateway, ports use hostPort, no traefik/servicelb/metrics-server needed
curl -sfL https://get.k3s.io | sh -s - \
  --disable traefik --disable metrics-server --disable servicelb

export KUBECONFIG=/etc/rancher/k3s/k3s.yaml   # recommended in /root/.bashrc
kubectl get nodes                              # continue once Ready
```

## 1.5 Sync private content (.local)

`.local/` is excluded by `.gitignore`, so a fresh clone does not have it; and modules like aria2 / blc / bt / dns / hako
are **MissingLocal without `.local`** under k3s — the reconciler will not apply their workloads and the Pods never appear.

Run on **your dev machine** (not the VPS):

```bash
./deploy-local.sh --yes          # non-interactive; defaults G41 → /root/G41KiTS
```

The acceptance fixture `kits/test_both/.local/hello.txt` is not in the repo either; rebuild it after clone:

```bash
bash develop/setup-fixtures.sh
```

Acceptance: on the deployment host `./g41.sh kits validate test_both` exits 0.

## 2. Switch backend and bootstrap

```bash
cd ~/G41KiTS
./g41.sh backend k3s                          # writes G41_BACKEND=k3s to .env

# bootstrap: assemble content + build local images (docker build → k3s ctr import)
# + apply base (cert-manager/reloader) + per-module manifests
./g41.sh kits install -C -y all
```

This step:
- writes all modules (including attic previously missed in accounting) into G41_KITS;
- creates the `g41-env` Secret (full .env) and the ClusterIssuer/Certificate (Let's Encrypt + Cloudflare DNS01);
- installs cert-manager and Reloader via the k3s helm-controller;
- content assembly still hardlinks into `.rd/.wr/.gx` host directories (shared with compose).

**Note**: compose containers are still running at this point; k3s Pods binding 80/443/53/853/51413 fail on port conflicts — expected.

## 3. Certificates ready (replaces the acme module)

```bash
kubectl get certificate -n g41 g41-tls -w    # wait for READY=True (DNS01 issuance ~1–2 min)
kubectl get secret -n g41 g41-tls            # exists = ready
```

## 4. Cutover

```bash
# 1. stop all compose containers (keep containers and data for rollback; the docker daemon stays for builds)
docker compose stop

# 2. re-apply so Pods with port conflicts come up
./g41.sh k3s apply --all

# 3. observe
./g41.sh k3s status
kubectl get pods -n g41 -w                     # all Running/Ready
curl -sk https://g41.moe/ | head               # verify the site
./g41.sh kits reload                           # Redis hot-reload check
```

nginx stays in CreateContainerConfigError until the g41-tls Secret exists (kubelet retries); it recovers by itself after issuance; hy2/dns the same.

## 5. Observation period and rollback

- **Observe 1–2 weeks**, compose containers remain stopped.
- **Rollback** (data intact, both tracks share the same host directories):

```bash
./g41.sh backend compose
kubectl delete namespace g41        # or per module: kubectl delete -f kits/*/k3s/
docker compose start                # the original compose stack comes right back
```

## 6. Cleanup (after stable)

```bash
docker compose down                 # remove compose networks/containers (data directories untouched)
# optional: uninstall acme/autoheal/dsock modules (no counterpart under k3s, but harmless to keep)
```

## 6.1 True from zero (uninstall + reinstall) recovery path

Idempotent init only fills gaps; a **true uninstall + reinstall** wipes all cluster state in tmpfs kine, including
`g41-env` (the .env Secret) and `g41-tls`. The recovery path is confirmed:

1. `cp -a /root/G41KiTS /root/G41KiTS.bak-$(date +%s)` (`.env` is inside; it is the root of recovery);
2. stop local mihomo (it depends on hy2; it drops during reinstall);
3. uninstall k3s: `/usr/local/bin/k3s-uninstall.sh` (or `curl -sfL https://get.k3s.io | sh -s - --uninstall`);
4. `./g41.sh init k3s`: `k3s_apply_base` **rebuilds** `g41-env` from `.env` (for the g41 and cert-manager
   namespaces) and the ClusterIssuer (`CF_Key`/`CF_Email`); cert-manager re-issues `g41-tls` via DNS01;
5. wait for `./g41.sh kits core-ready` to pass — hy2 CrashLoops until the certificate is ready, **expected**;
6. `./g41.sh kits reconcile`; confirm the page is 200, then start mihomo.

**Known risk**: DNS01 propagation time determines how long hy2 takes to recover; the page and hy2 are down together meanwhile.
If `.env` lacks `CF_Key`/`CF_Email` the certificate cannot be issued — confirm both keys before reinstalling.

## 6.2 Empty-cluster checklist: 8 issues only exposed from zero

Post-mortem after a real from-zero (uninstall + reinstall) run: the 8 issues below never appear when the
cluster has the namespace / CRD / Secret already, and only show up on an empty cluster. Check this list before the next from-zero:

1. **cert-manager not installed** (`127e642`) — the repo had no install step, and `k3s_apply_base` only issues
   certificates when it is already running. Check: `kubectl get pods -n cert-manager` shows Running.
2. **cert-manager namespace lacks `g41-env`** (`127e642`) — first creation happened before installation, the
   namespace did not exist so it was skipped; the ClusterIssuer cannot read `CF_Key`.
   Check: the challenge reports `secrets "g41-env" not found`.
3. **Module CRD not applied** (`127e642`) — `k3s apply` did not include `k3s/crd`;
   check: the reconciler reports `no matches for kind "Module"`.
4. **reconciler RBAC not applied** (`127e642`) — did not include `k3s/rbac`;
   check: the Job reports `serviceaccount "kits-reconciler" not found`.
5. **`g41-content`/`g41-api-src` not generated** (`74a9dec`) — init only did it in CD before;
   check: the redis `server-js` volume is stuck in ContainerCreating, events report `configmap "g41-api-src" not found`.
6. **`g41-tls` dnsNames include `G41_EXTRA_DOMAINS`** (`127e642`) — those domains' zones are not in the
   same Cloudflare account (only `g41.moe`), DNS01 finds no zone and the whole Certificate stays False forever.
   Check: the challenge reports `zones//dns_records`.
7. **namespace `g41` does not exist** (`75fe668`) — `k3s_apply_base` creates the Secret before the namespace exists;
   check: `error when creating "STDIN": namespaces "g41" not found`.
8. **buildkitd content store mismatches the rebuilt containerd** (`127e642`) — builds report
   `failed to get reader: content digest ... not found`; clear `/var/lib/buildkit` and rebuild.

**Completion criteria**: 12 Deployments 1/1 (`dsh-relay` waits for the `dsh-relay-credentials` Secret),
29 Modules Ready, home page 200, hy2 1/1, `kits core-ready` all pass.

## Daily operations quick reference

| Operation | Command |
|---|---|
| install a module | `./g41.sh kits install -y <m>` (assemble + build + apply in one go) |
| uninstall a module | `./g41.sh kits disable <m>` (v2: uninstall is disable; `kits del` is retired) |
| full replay | `./g41.sh k3s apply --all` |
| rebuild local images | `./g41.sh k3s build` |
| data hot-reload | `./g41.sh kits reload` |
| logs | `kubectl logs -n g41 deploy/<name> -f` |
| certificate rotation | automatic (cert-manager renewal → Reloader rolls nginx/dns/hy2) |

## Architecture mapping

| compose | k3s | Note |
|---|---|---|
| include list + sed edits | `kits/*/k3s/*.yaml` auto-included by glob | **pain point removed**: install = drop a file, `./g41.sh k3s apply` (or `kubectl apply -f k3s/base -f kits/*/k3s`) |
| service network | cluster DNS (Service names) | Service names match nginx upstreams: `aria2/attic/blc/bt/dns/hako/ra/tracker`; **`hx` is an exception** (upstream references the container abbreviation; the Service is deliberately named hx) |
| bind mounts (relative paths) | hostPath `/opt/g41/...` (g41.sh maintains stable symlinks) | zero data migration |
| acme.sh + tag hooks | cert-manager DNS01 + Reloader | acme module retired |
| autoheal / dsock | native probe self-heal / no docker.sock | both retired |
| depends_on | none (probes + restart fallback) | equivalent: Pods restart until the upstream is ready |
| healthcheck | livenessProbe (same command) | — |
| mem_limit / cpus | resources.limits/requests | same values carried over |
| `compose: file` modules | `docker build` + `k3s ctr images import` (tag `g41k3s/<kit>:local`) | g41.sh k3s build does it automatically |
| `.env` variables | Secret `g41-env` (`kubectl create secret --from-env-file=.env` idempotent self-update) | secrets never in git |
| ports 80/443, 53/853, 51413 | hostPort | hy2 stays hostNetwork |

## Known trade-offs

1. **Pod consolidation (12 → 8)**: hexo staticization (`k3s hexo` on demand build; nginx try_files static first, proxy fallback; compose behaviour unchanged); tracker merged into the api process (entry.js, same node runtime); api merged into the redis Pod; aria2+bt one Pod. Saves ~3 node runtimes and 4 Pods (~-350MB working set estimated).
2. **Alpine images**: api/tracker/hexo build images `FROM node` (Debian ~1.3GB) → `node:24-alpine` (~150-200MB), ~3.4GB saved; `k3s build` import goes from minutes to seconds.
3. **REDIS_HOST fix**: server.js hard-coded the compose container name `rd`, unresolvable under k3s (api falsely healthy) — changed to `process.env.REDIS_HOST||'rd'`, the k3s manifest injects `REDIS_HOST=redis`.

1. **Certificate issuer changed from ZeroSSL to Let's Encrypt** (cert-manager default). ZeroSSL can be configured later via the issuer server URL.
2. **attic's old 127.0.0.1:8188 host mapping is no longer needed** (direct 8080 inside the cluster).
3. **Certificate rotation**: nginx uses the reloader sidecar inside the Pod to detect `/certs` changes and `nginx -s reload` (seamless); dns/hy2 have no hot reload, need `kubectl rollout restart deploy/{dns,hy2} -n g41` (about once every 60 days).
4. **G41_EXTRA_DOMAINS deferred**: when multiple extra domains share the `_acme-challenge.g41.moe` delegation target, concurrent cert-manager cleanup races fail some challenges. Change each DNS CNAME to an **independent target** (e.g. `_acme-challenge.maidkihara.g41.moe`), then restore `G41_EXTRA_DOMAINS` and `./g41.sh k3s base` to re-issue. Old acme.sh certificates (`.ca` directory) remain a fallback until expiry.
5. **cron cleanup**: remove the old stack weekly job `0 0 * * 7 docker compose build` after verification (`crontab -e`).
6. **Image build**: `g41.sh k3s build` enables BuildKit (`DOCKER_BUILDKIT=1`, Dockerfile uses heredoc COPY); the docker daemon is started/stopped on demand during builds (`systemctl start docker` / `stop`), normally stopped to save memory.
