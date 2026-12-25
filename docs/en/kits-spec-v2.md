# Module system spec (v2) — English

[中文](../zh/kits-spec-v2.md) | English | [日本語](../ja/kits-spec-v2.md) | [偽中国語](../pcn/kits-spec-v2.md)

Current behavior is described below. A [past audit](kits-contract-audit.md) is not acceptance evidence for this version.

## 1. Goal

`kits/<m>/` declares a module. The deployment host records disabled intent in `state/disabled/<m>`. Modules, workloads and CRs are not one-to-one. Avoid editing the cluster behind the CLI.

## 2. Layers

Base services: nginx, home, redis/API, dns and certificates. hy2 is a bypass. They share the module directory convention. `kind` determines CR creation (dns currently declares `both`). No `kind` does not imply no workload.

## 3. Module interface

See the [module guide](kits-module-guide.md) for fields. `depends` participates in `kits install`, `requires` orders reconciliation. `kits validate` rejects missing dependencies, cycles and invalid content declarations. In a multi-container group one module supplies the entire Deployment and peers supply their own manifests; separate Deployments are not merged.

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

Initial `./g41.sh init k3s` tunes the host and deploys in stages. Repeating it can interrupt services. Run `./g41.sh kits core-ready` separately: it checks cert-manager, the TLS Secret, redis/dns/nginx/hy2 Deployments and homepage response, not every business function.

`kits deploy <m>` and `kits reconcile <m>` only target an independent workload and its CR. Content, sites, API and webroot require full deployment; `kits install` also touches shared resources. See the [playbook](deploy-playbook.md).

`kits disable` (alias `kits uninstall`) refuses core, shared Pods and modules still required by others. Otherwise it withdraws site and content and scales the independent Deployment to zero, retaining objects, private inputs and data in place. `kits enable` reconciles without overwriting newer data from a backup. `kits enable <m> --with-deps` / `kits disable <m> --cascade [--dry-run]` preflight the whole closure, then change all markers once and run one reconcile and content publish; a failed publish rolls back this batch's markers and, if reconcile already succeeded, runs a compensating reconcile. State changes/deploy results are recorded in `state/lifecycle.jsonl`; all state mutations share `state/deploy.lock`; single-module toggle failures keep the desired state.

`kits upgrade <m> --to <v>` writes `state/versions/<m>.history` (and `.prev` for live applies). `kits rollback <m> [<v>] [--no-apply]` defaults to the previous version or accepts a recorded one; independent self-built images roll back live, content modules or `--no-apply` only change metadata; no source or data restore. `kits history <m>` shows the log.

## 6. State ledger (CRD `Module`)

`kits status` reads the directory and `state/disabled/<m>` (the `STATE` column shows enabled/disabled); `kits status --cluster` adds cluster observations and appends the condition message for non-Ready Module rows (for example the concrete gap behind `Degraded`). The phase in `kubectl -n g41 get modules` reflects the last reconciliation, not continuous monitoring. See the [reconciler](kits-reconciler-v2.md). The last reconciliation result is written to `state/reconcile.status.json` (summarised at the end of `kits status`); `kits reconcile --plan` previews planned apply/prune differences without writing. `kits status --json` emits the unified read-only snapshot (shared by `kits ui` and Web `/data/home/modules`). Apply writes `state/reconcile.status.json`; `kits reconcile --plan` writes `state/reconcile.plan.json` without overwriting apply status, and `kits status` shows both. The `kits health` local audit covers dependency-closure consistency, shared-Pod disable guards, orphan `.persist` snapshots, and reconcile status-file structure, and reports stale health exemptions.

## 7. Core package

Base resources live in `k3s/base/`, `k3s/crd/`, `k3s/rbac/` and module `k3s/` directories. home supplies content and webroot, not a separate Deployment.

## 8. Acceptance scenarios

In an isolated checkout only: `kits fixture list`, `kits fixture create test_both`, `kits validate test_both`, `kits fixture remove test_both`. Other templates: `test_content` and `test_service`. Removing a local fixture does not clean up the cluster. Verify content, replicas and endpoints separately.

Removal requires a `.kits-fixture` ownership marker and archives the directory under `state/fixtures/`.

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

## 10. Current choices

Four site ConfigMaps and an on-demand Job, not a resident controller.
