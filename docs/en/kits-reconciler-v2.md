# Module reconciler (v2) — English summary

> The Chinese page is authoritative: [kits-reconciler-v2.md](../zh/kits-reconciler-v2.md).

## 1. CRD `Module`

`kits.g41.moe/v1alpha1`, namespace `g41`, short name `mod`.
The reconciler is the single writer of `spec` and `status`.

## 2. RBAC

| resource | verbs | why |
|---|---|---|
| `modules.kits.g41.moe` | get/list/watch/create/update/patch/delete | read spec, write spec/status, prune orphans |
| ConfigMaps in `g41` | get/list/create/update/patch | site fragments, content/api-src |
| Deployments/Services | get/list/create/update/patch | workload |
| Secrets | get (read-only) | `.local` and certs |

## 3. Inputs and mounts

The Job mounts the repository copy at `/opt/g41` (read-write: repo copy, persist, `.local`
files are laid out by it). `kits/` is a subdirectory of that mount.

## 4. Outputs

| output | writer | consumer |
|---|---|---|
| `nginx-conf-zones/upstreams/servers/locations` | reconciler | nginx |
| Deployment/Service | reconciler | k3s |
| `Module` spec/status | reconciler | `kits status --cluster` |
| `g41-content` | `g41.sh kits content` (reconciler does not write it) | api |
| `g41-api-src` | `g41.sh kits api-src` (reconciler does not write it) | redis |

## 5. Acceptance

Run once with `--apply` on the deployment machine; the Job must reach `Complete` and the
29 Module CRs must be `Ready`. `kits reconcile` wraps this.

## 6. Language

`develop/reconcile.mjs`, executed as a Job with a 300s TTL, image `g41k3s/reconciler:local`
built from `k3s/reconciler/Dockerfile`.
