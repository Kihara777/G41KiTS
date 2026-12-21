# KITS reconciler v2 (k3s) — English

> The Chinese page is authoritative: [kits-reconciler-v2.md](../zh/kits-reconciler-v2.md).
> This page is the full translation; sections and commands mirror the Chinese page.

**Status: implemented (2026-12-21 review).** Fields and directories use the `k3s` name directly.

## 1. CRD `Module`

- group: `kits.g41.moe` (default; changeable)
- version: `v1alpha1`, scope: `Namespaced` (`g41`)
- short name: `mod`

```yaml
apiVersion: kits.g41.moe/v1alpha1
kind: Module
metadata: { name: ajar, namespace: g41 }
spec:
  version: v0.1.0
  kind: content | service | both | site-only | inject
  content: [tile, i18n]
  site: { layout: [server, upstream] }
  workload:
    pod: ajar
    containers: [lodge, certs]
    services: [ajar]
  local:
    - { file: hysteria.yaml, target: .hq/ }
    - { dir: site, target: .hq/site/ }
  persist: { dir: .ajar, survive: true }
  requires: [nginx]
status:
  phase: Pending | Ready | MissingLocal | Degraded | Disabled
  observedGeneration: 3
  contentKeys: [tile.ajar, i18n.ajar.zh, ...]
  workloadRefs: [deployment/ajar, service/ajar]
  conditions:
    - { type: Ready, status: "True", reason: Ready, message: "ajar: Ready", lastTransitionTime: "2026-12-09T20:00:00Z" }
```

Printer columns: `Phase`, `Kind`, `Version`, `Age`.

**Write split**: both `spec` and `status` are written by the reconciler — it is the single "directory → cluster" writer;
`kits install/disable/enable` only write the `state/disabled/<m>` marker and trigger one reconcile Job.
`applyAll` ends with a **prune**: Modules not in the current report (old underscore names, retired ones) are deleted —
without this step "deleted a file in the repo" and "still in the cluster" look identical in kubectl.

## 2. RBAC

ServiceAccount `kits-reconciler` (`g41`), RoleBinding scoped to `g41`:

| Resource | Verbs | Purpose |
|---|---|---|
| `modules.kits.g41.moe` | get/list/watch/create/update/patch/delete | read spec, write spec and status, prune orphans |
| `modules.kits.g41.moe/status` | update/patch | write status |
| `configmaps` | get/list/create/update/patch/delete | content / site / api-src |
| `deployments` | get/list/create/update/patch/delete | workload |
| `services` | get/list/create/update/patch/delete | workload |
| `pods` | get/list/watch | wait for ready |
| `events` | create/patch | report reconcile failures |

**Not granted**: `secrets`, `nodes`, `namespaces`, `clusterroles`, `customresourcedefinitions`.
The reconciler needs no Secret reads; certificates are managed by cert-manager, `.local` is read from the host directory only.

## 3. Inputs and mounts

The reconciler Pod (a Job for the first acceptance) mounts hostPaths:

| Host | Container | Access |
|---|---|---|
| `/opt/g41` | `/opt/g41` | read-write (repo copy, persist, `.local` staging); `kits/` is a subdirectory |
| `/opt/g41` | `/opt/g41` | read-write (persist, `.local` staging) |

**Who syncs the input**: `/opt/g41/kits` is the repository copy on the deployment host, pushed by `deploy-local.sh` / rsync —
the reconciler **does not pull from git**. `/root/G41KiTS` on the VPS is not a git repository (HANDOFF 1.1); that does not change;
only "where the files on the deployment host come from" changed: rsync, not `git pull`.

## 4. Outputs

| Product | Written by | Consumer |
|---|---|---|
| `g41-content` | reconciler | redis loader |
| `nginx-conf-{zones,upstreams,servers,locations}` | reconciler | nginx |
| `g41-api-src` | `g41.sh kits api-src` (**the reconciler does not write it**) | redis Pod |
| Deployment / Service | reconciler | cluster |
| `Module.status` | reconciler | `kits status`, `kubectl get modules` |

Reconcile order is fixed: **validate `.local` → content → site → workload → wait for ready → write status**.
If any step fails, `phase` becomes `MissingLocal` or `Degraded` and later steps are skipped.

## 5. Acceptance scenarios

All three scenarios must be able to **fail** — each carries a bad sample.

### 5.1 Content-only `test-content`

| Step | Check |
|---|---|
| install | `Module` phase=Ready; `g41-content` has `tile.test-content` and `i18n.test-content.{zh,en,ja}` |
| home | `/` 200; `/data/tiles` 200 and contains the `test-content` entry |
| disable | phase=Disabled; those keys disappear from `g41-content` |
| enable | keys return; phase=Ready |
| bad sample | delete a key from `i18n/zh.json` → `kits validate` fails, no CR written |

### 5.2 Service-only `test-service`

| Step | Check |
|---|---|
| install | phase=Ready; Deployment 1/1; Service exists; `nginx -T` has `<prefix>-test-service.conf` |
| access | `curl -kI https://<domain>/<path>` returns 200, not 404/502 |
| disable | Deployment/Service deleted; the key disappears from `nginx-conf-*`; curl 404 |
| enable | back to 200 |
| bad sample | image tag missing → `kits images --verify` exits 1 before apply, **no apply** |

### 5.3 Both `test-both`

| Step | Check |
|---|---|
| install | phase=Ready; content keys present; Deployment 1/1; site key present; home page and sub-path both reachable |
| disable | definition/derived withdrawn; persist in `kits/test-both/.persist/` |
| enable | persist restored; phase=Ready |
| bad sample | delete a required `.local` file → phase=MissingLocal, **no workload applied** |

(Acceptance fixtures test_* were removed from production on 2026-12-21; this section is kept as a historical record.
The fixture's `.local/hello.txt` was recreated by `develop/setup-fixtures.sh`, a script also deleted with the fixtures.)

## 6. Implementation language

Default **Node.js**: the repo already has a Node ecosystem (home, redis API, lodge), and the reconciler reuses
the directory parsing of `kits content` and the `types.json` reading. A Go version is more "cloud native" but adds
another toolchain; it is not chosen unless the Node version hits something unsolvable.
