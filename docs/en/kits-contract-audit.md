# Module system contract audit — English

[中文](../zh/kits-contract-audit.md) | English | [日本語](../ja/kits-contract-audit.md) | [偽中国語](../pcn/kits-contract-audit.md)

> Historical audit. These counts and verdicts are not proof for the current release. See the [spec](kits-spec-v2.md) and [playbook](deploy-playbook.md).

**2026-12-10** audit against every promise in `docs/zh/kits-spec-v2.md` and `docs/zh/kits-reconciler-v2.md`.
Three states: **compliant** / **non-compliant** / **not implemented**. Non-compliant must be fixed; not-implemented must be implemented or deleted from the spec.

Evidence: `g41.sh`, `develop/reconcile.mjs`, `kits/types.json`, `kits/*/info.json`,
`k3s/crd/module.yaml`, `k3s/rbac/reconciler.yaml`, `k3s/reconciler/job.yaml`.

## 1. Goals and layers (spec §1, §2)

| # | Promise | Implementation | Status | Note |
|---|---|---|---|---|
| 1 | Base layer ready at `init`, not in the module lifecycle | `do_init_k3s` + `k3s/base` + `k3s stage` | compliant | core modules (nginx/home/redis/dns/acme) have no install/uninstall; `kits disable` writes a marker but the reconciler writes no CR (no kind) |
| 2 | Module layer is dynamic: content-only, service-only, or both | `kits/types.json` + `kind` + reconciler | compliant | plus `site-only` / `inject` extension values (see #8) |
| 3 | Directory is the spec; `kits/<m>/` is the only desired state | `develop/reconcile.mjs` collect\* | compliant | reconciler reads only the directory; no central list |
| 4 | Single writer: reconciler reads directory, writes cluster | `applyAll` + Job | compliant | `kits install` now triggers reconcile (`fc5d9c5`) |
| 5 | State queryable: `kits status` and `kubectl get modules` same source | `kits_status --cluster` Module section | compliant | main table still reads `kits/*/info.json`, only `--cluster` reads CRs; see #6 |
| 6 | `kits status` reads CRs and cluster objects only, **not `G41_KITS`** | `kits_status` | compliant | main table reads info.json; `G41_KITS` appears 10 times in `g41.sh` (at the time of this audit) |
| 7 | `G41_KITS` deleted after migration | `g41.sh` | compliant (spec marks compose residue) | still 10 references at audit time |
| 8 | `kind: content \| service \| both` | `kind` field beyond `kits/types.json` | compliant | also uses `site-only` and `inject`; spec did not list them at audit time |

## 2. Module interface (spec §3)

| # | Promise | Implementation | Status | Note |
|---|---|---|---|---|
| 9 | Old `provides` kept for inference compatibility | `kits/*/info.json` | compliant | **fully deleted** (`9002674`); 0 modules still have provides |
| 10 | `depends` retired; `requires` only expresses reconcile order | `g41.sh` / `info.json` | not implemented | `depends` still in use; `requires` had no module and no implementation |
| 11 | Multi-container pod aggregated by `k3s.pod`, validating container-name/port/volume conflicts | `kit_k3s_pod` / `renderWorkload` | not implemented | pod aggregation works (download = aria2+bt), no conflict validation |
| 12 | `.local` is a blocking check: missing → `MissingLocal`, no workload apply | `kits_validate` + reconcile `blocked` | compliant | acceptance: delete `.local/hello.txt` → validate 1, phase MissingLocal |

## 3. Five pipelines (spec §4)

| # | Promise | Implementation | Status | Note |
|---|---|---|---|---|
| 13 | content → `g41-content` + `_map.json` | `kits_content` | compliant | 71 keys after `content` arrays filled |
| 14 | api source → `g41-api-src` | `kits_api_src` (g41.sh) | compliant | but the reconciler does **not** write api-src (reconciler §4 says it does, see #24) |
| 15 | image → containerd `g41k3s/<m>:<ver>` | `g41-image-build.sh` | compliant | includes the reconciler image (`8571cc2`) |
| 16 | `k3s/` manifests → Deployment/Service | `renderWorkload` | compliant | concatenates `k3s/*.yaml` then applies |
| 17 | `site/` four segments → four ConfigMaps, key `<prefix>-<module>.conf` | `k3s_nginx_conf_apply` | compliant | home prefix 000, others 999 |

## 4. Lifecycle (spec §5)

| # | Promise | Implementation | Status | Note |
|---|---|---|---|---|
| 18 | `init k3s` idempotent, failures name the item, six core-ready checks | `do_init_k3s` | partially compliant | staged deploy + image build; no explicit aggregate of the six ready checks (`kits health` is another path) |
| 19 | `install → disable → enable` expressed as CRs | `kits_install/disable/enable` | compliant | acceptance: disable → Disabled + 404, enable → Ready + 200 |
| 20 | `persist` backup/restore (disable backs up, enable restores) | `kits_disable`/`kits_enable` | compliant | implemented (`0307217`); spec saying "not implemented" was outdated |
| 21 | `kits upgrade/rollback` | `kits_upgrade`/`kits_rollback` | compliant | implemented (`44552c1`); spec "not implemented" was outdated |
| 22 | `kits validate` traces every `hostPath` in a Deployment to a `local` or core fixed file | `kits_validate` | not implemented | only `kubectl apply --dry-run=client` parsing; no hostPath traceability |

## 5. CRD and reconciler (spec §6, reconciler §1–§4)

| # | Promise | Implementation | Status | Note |
|---|---|---|---|---|
| 23 | `apiVersion: g41.kits/v1alpha1` | `k3s/crd/module.yaml` | compliant | actual is `kits.g41.moe/v1alpha1`; spec §6 example was wrong |
| 24 | `spec` written by `kits install`, `status` by reconciler (two writers) | `applyAll` | compliant | both spec and status are actually written by the reconciler |
| 25 | RBAC: `modules` get/list/watch only; `modules/status` update/patch | `k3s/rbac/reconciler.yaml` | compliant | `modules` also has create/update/patch/delete; `modules/status` has get/update/patch (prune and spec writing need them) |
| 26 | Mounts: `/opt/g41/kits` read-only, `/opt/g41` read-write | `k3s/reconciler/job.yaml` | compliant | only `/opt/g41` is mounted (read-write); `kits` is a subdirectory |
| 27 | reconciler writes `g41-api-src` | `applyAll` | compliant | actually written by `g41.sh kits api-src`; the reconciler does not touch it |
| 28 | reconciler shape: Job first, resident once stable | `k3s/reconciler/job.yaml` | compliant | still a Job (TTL 300s) |

## 6. core package (spec §7)

| # | Promise | Implementation | Status | Note |
|---|---|---|---|---|
| 29 | `core/` directory (VERSION, apply.sh, certs/, redis/, home/, dns/, nginx/) | repo root | compliant | **no `core/` directory**; core lives in `k3s/base` + `kits/nginx` etc. |

## 7. Acceptance scenarios (spec §8, reconciler §5)

| # | Promise | Implementation | Status | Note |
|---|---|---|---|---|
| 30 | test-both install/home/sub-service/disable/enable/bad-sample six steps | measured | compliant | disable 404, enable 200, MissingLocal fixture existed |
| 31 | content-only and service-only scenarios run once each | test_content / test_service | compliant | three CRs Ready |

## 8. Migration (spec §9)

| # | Promise | Implementation | Status | Note |
|---|---|---|---|---|
| 32 | `k8s` → `k3s` full rename (identifiers, image prefix) | repo | compliant | old `k8s` only remains in `*.k8s.io` API group literals |
| 33 | migration table `k3s` → `k3s` wording | spec §9 | compliant | both columns identical — a meaningless leftover row |

## 9. Open items (spec §10)

| # | Promise | Implementation | Status | Note |
|---|---|---|---|---|
| 34 | site keeps four ConfigMaps | `k3s_nginx_conf_apply` | compliant |  |
| 35 | core packaging: YAML + apply.sh | `do_init_k3s` | compliant | actually `k3s/base` + `kits/*/k3s` applied by `k3s stage` |
| 36 | reconciler: Job first, resident later | `job.yaml` | compliant |  |

## 2026-12-18 re-review

After 12-10 another round changed things (compose corpses, requires, conflict validation, hostPath, core-ready, P4 CI, doc unification). Re-checked:

| # | 12-10 status | 12-18 status | Evidence |
|---|---|---|---|
| 6 | compliant | compliant | `G41_KITS` in `g41.sh`: **0** occurrences (deleted) |
| 7 | compliant | compliant | same: `G41_KITS=0` |
| 10 | not implemented | **compliant** | `orderByRequires` (reconcile topo order) + validate checks existence |
| 11 | not implemented | **compliant** | container name + port + volume conflicts all checked (kubectl create --dry-run=client -o json); bad sample: same pod group same port → Degraded |
| 18 | partially compliant | **compliant** | `kits core-ready` six checks (called at end of init) |
| 22 | not implemented | **compliant** | hostPath traceability in validate |

Everything else re-checked (8, 9, etc.) matches 12-10: `provides` 0, kind enum includes `site-only`/`inject`,
`apiVersion` is `kits.g41.moe/v1alpha1`, no `core/` directory, mount only `/opt/g41`.

## Summary (2026-12-18)

- **Compliant: 36**
- **Partially compliant: 0**
- **Non-compliant: 0**
- **Not implemented: 0**
- #11's port/volume conflict validation was completed on 2026-12-18 (`e88bd8b`): duplicate container name, port, or volume name in one pod group sets phase to Degraded.

## Summary (12-10)

- **Compliant: 31** (including 15 after fixes)
- **Non-compliant: 0** (2026-12-10 fixes: 15 doc alignments, 3 marked not implemented)
- **Partially compliant: 1** (#18: no aggregate of init's six ready checks)

**Next**: non-compliant items fall into two classes —
- stale docs (9, 20, 21, 23, 24, 33): fix the docs;
- implementation-vs-doc mismatch (6, 7, 8, 10, 11, 22, 25, 26, 27, 29, 35): either fix the implementation or delete the promise from the spec (and say why).

Fix order by availability impact:
1. #6/#7 (`G41_KITS` and status reading directories) — the single-writer principle;
2. #27/#25/#26 (reconciler writer boundary and RBAC) — least privilege;
3. #8/#9/#10 (kind enum, provides, requires) — the module standard;
4. #11/#22 (multi-container conflict validation, hostPath traceability) — naming failures;
5. #29/#35 (core/ shape) — docs only, rewrite spec to the actual shape;
6. #23/#24/#33 (apiVersion, writer wording, migration table) — docs only.
