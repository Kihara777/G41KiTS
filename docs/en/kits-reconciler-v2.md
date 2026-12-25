# KITS reconciler v2 (k3s) — English

[中文](../zh/kits-reconciler-v2.md) | English | [日本語](../ja/kits-reconciler-v2.md) | [偽中国語](../pcn/kits-reconciler-v2.md)

This is an on-demand Job, not a continuously watching controller. See the [playbook](deploy-playbook.md).

## 1. CRD `Module`

`kits.g41.moe/v1alpha1`, namespace `g41`, short name `mod`. Example of fields managed by the Job, not the full optional schema.

```yaml
apiVersion: kits.g41.moe/v1alpha1
kind: Module
metadata: { name: test-both, namespace: g41 }
spec: { version: "0.1.0", kind: both }
status:
  observedGeneration: 1
  phase: Ready
  conditions:
    - { type: Ready, status: "True", reason: Ready, message: "test-both: Ready", lastTransitionTime: "2026-12-09T20:00:00Z" }
```

Only modules declaring `kind` get CRs. The Job writes `spec.version/kind` and `status`. Full reconciliation prunes orphan CRs marked `app.kubernetes.io/managed-by=kits-reconciler` only. This does not clean up workloads.

## 2. RBAC

The `kits-reconciler` ServiceAccount is bound in `g41`. These are permissions, not calls made on every run. No grants for secrets, nodes, namespaces, clusterroles or CRDs.

| Resource | Verbs |
|---|---|
| `modules` | get/list/watch/create/update/patch/delete |
| `modules/status` | get/update/patch |
| `configmaps`, `services` | get/list/create/update/patch/delete |
| `deployments` | get/list/watch/create/update/patch/delete |
| `pods` | get/list/watch |
| `events` | create/patch |

## 3. Inputs and mounts

`kits reconcile` starts `g41k3s/reconciler:local` and runs `node develop/reconcile.mjs --apply` in `/opt/g41` (`--plan` is a read-only preview). There are two hostPaths: read-only `/opt/g41` and writable `/opt/g41/state` (mounted at `/status`; apply uses `KITS_STATUS_FILE` for `reconcile.status.json`, `--plan` uses `KITS_PLAN_FILE` for `reconcile.plan.json`). Scripts, modules, `.local/` and `state/` come from the host, not a Git pull. The Job checks the script digest supplied by the CLI; this is not a signature over the entire repository.

## 4. Outputs

Host steps in `kits deploy` generate and apply `g41-content` and `g41-api-src` using `kits content` and `kits api-src`. The full Job writes `nginx-conf-{zones,upstreams,servers,locations}`, workloads and CRs. Scoped `kits reconcile <m>` passes `--only <m>` and only writes the same-name independent Deployment, optional same-name Service and target CR, without touching shared resources or pruning other CRs. Apply writes its summary to `state/reconcile.status.json` (mode/ok/blocked/degraded/pruned, etc.), while `--plan` writes `state/reconcile.plan.json` (with planned, without overwriting apply status); `kits status` shows both the last reconcile and the last plan; `kits reconcile --plan` lists planned apply/prune differences read-only without changing the cluster.

`MissingLocal` or conflicts can stop the Job before writes, leaving the previous CR unchanged. Phase is a snapshot: `Disabled` when disabled; enabled modules without workloads may be `Ready`. Workloads require current Deployment generation and updated, available and ready replica counts; otherwise `Degraded`, and the condition message records the exact gap (missing Deployment, observedGeneration or updated/ready/available mismatch); a changed gap is patched again. No endpoint wait or proof that the page changed. A full reconcile fails when a workload it created or changed, or one that regressed from `Ready`, is not ready; pre-existing `Degraded` workloads warn without blocking other modules.

## 5. Acceptance scenarios

Use `kits fixture list`, `kits fixture create <name>` and `kits fixture remove <name>` only in isolated copies. Record both positive and negative cases:

- `test_content`: verify keys and `/data/tiles` after full deployment; scoped deployment must fail.
- `test_service`: check Deployment, Service and route; missing images must fail `kits deploy --dry-run`.
- `test_both`: check content, service and persistence; without `.local/hello.txt`, `kits validate test_both` must fail.

## 6. Implementation language

Node.js. Offline `--render` writes a local preview, not an `--apply` run or live verification.
