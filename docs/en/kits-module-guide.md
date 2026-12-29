# Module development guide (v2)

[中文](../zh/kits-module-guide.md) | English | [日本語](../ja/kits-module-guide.md) | [偽中国語](../pcn/kits-module-guide.md)

**This file is the single source of truth for the module standard** (`docs/zh/kits-module-guide.md`).
`kits-spec-v2.md` is the system spec, `kits-reconciler-v2.md` the reconciler spec, `kits-contract-audit.md` the audit record.

Write a new module following this. Every rule maps to a check in the implementation.

## 1. Directory layout

```
kits/<m>/
├── info.json          # required
├── tile.json          # optional: home tile (content: tile)
├── app.json           # optional: app list entry (content: app)
├── link.json          # optional: short link (content: link)
├── i18n/              # optional: translations (content: i18n)
├── data/              # optional: static data (content: data)
├── site/              # optional: nginx fragments (zone/upstream/server/location.conf)
├── k3s/               # optional: Deployment/Service (required for kind=service/both)
├── Dockerfile         # optional: image build (compose=file)
└── .local/            # optional: deployer-private (gitignored)
```

**The directory is the spec.** The reconciler reads this tree only; there is no central list.

## 2. Naming

| prefix | use | example |
|---|---|---|
| `tile_*` | home tile only | `tile_friends` |
| `link_*` | short link only | `link_vscode` |
| bare name | module with a service | `aria2`, `hako` |
| `test_*` | acceptance fixtures | `test_both` |

The module name becomes part of K8s object names: the CR name replaces `_` with `-`.

## 3. Choosing `kind`

| kind | meaning |
|---|---|
| `content` | content only (tile/app/link/i18n/data), no workload |
| `service` | workload only |
| `both` | content + workload |
| `site-only` | nginx fragments only |
| `inject` | template injection (blc user templates) |
| omit `kind` | base or bypass components without a CR (nginx/home/redis/hy2) |

`core` is not a valid `kind`. CR creation follows the declaration; dns is infrastructure but currently declares `both`. Separate safeguards control enablement. `kits validate` also requires `site-only` modules to have `site/*.conf` or a non-empty `site.layout`, and `inject` modules an existing `inject.from` directory plus `inject.configmap`; content checks also cover `tile.json`/`app.json`/`link.json` fields and types, referenced three-language `i18n` keys, unique short links, and stale markers.

## 4. v2 fields in `info.json`

```json
{
  "name": "Friends",
  "desc": "Friend links tile — sites I exchange mutual links with",
  "depends": ["home"],
  "compose": "none",
  "kind": "content",
  "content": ["tile", "i18n"]
}
```

- **`content`**: which content types this module provides. `kits content` and `kits validate`
  read it; no declaration means no content, even if the files exist.
- **`site`**: fragments are inferred from `site/`; `prefix` sets the nginx filename prefix
  (default 999, home is 0); `stage: "draft"` keeps the module out of nginx.
- **`k3s`**: `pod` groups containers into one Pod; `containers`/`services` are this module's
  contribution. Duplicate container names block reconciliation.
- **`local`**: missing inputs block application (`MissingLocal`). In `{"file":"config.ini","to":"config.ini"}`, `to` is relative to persist (no `..`) and requires a declared `persist`. Verify the actual hostPath; a declaration is not a copy operation.
- **`persist`**: string (`.ad`) or object; only `.name` directory names are accepted and `survive`, when present, must be boolean. `kits disable` retains the directory. `kits enable` does not overwrite newer data from a backup.
- **`depends`**: still used for install order. `requires` is implemented for reconcile order
  only and is validated to point at an existing module.
- **`docker`**: legacy compose abbreviations. For builds see the [playbook](deploy-playbook.md).
- **`provides`**: removed. The type registry lives in `kits/types.json`.

## 5. `.local` vs persist boundary

- `.local/` is private input excluded from git. `.local/site/*.conf` can enter site ConfigMaps: no secrets there.
- `persist.dir` holds runtime data and is retained when disabled.
- Commit neither; `.gitignore`'s `.*/` already covers `kits/<m>/.local/` and `kits/<m>/.persist/`.

## 6. Minimal acceptance for a new module

```bash
# In an isolated test checkout, ./g41.sh kits fixture list shows examples
node develop/check-types.mjs          # must be 0
./g41.sh kits validate <m>            # must be 0 (k3s/*.yaml parsed when kubectl exists)
./g41.sh kits verify <m>              # includes tile translation keys
./g41.sh kits install <m>             # on the deployment machine: verify → build → content → reconcile
kubectl get module <m-with-hyphens> -n g41   # last observation; check workload and endpoint separately
# 4. Daily operations and read-only snapshot
./g41.sh kits status --json            # unified read-only snapshot (status / ui / Web share it)
./g41.sh kits history <m>              # upgrade/rollback history (state/versions/<m>.history)
./g41.sh kits enable <m> --with-deps   # enable missing dependencies first; one reconcile/publish
./g41.sh kits disable <m> --cascade [--dry-run]  # reverse-dependency closure preflight and guards
./g41.sh kits persist list|restore|prune ...   # persist snapshot management
./g41.sh kits reconcile --plan         # read-only preview (writes state/reconcile.plan.json)
```

State and locks: every state mutation (deploy / single or batch enable/disable / upgrade/rollback / persist restore/prune) shares `state/deploy.lock`; batch enable/disable preflights all targets, then changes all markers once and runs one reconcile and content publish; on failure it rolls back this batch's markers and, if reconcile had already succeeded, runs one compensating reconcile. Status changes and deploy results are recorded in `state/lifecycle.jsonl`, and `kits status` / `--json` / `ui` show the latest change and unconfirmed items. `kits health` 7/7 runs `module-state audit`: dependency-closure consistency, shared-Pod disable guards, orphan `.persist` snapshots, and reconcile status-file structure; 6/7 reports health exemptions that no longer match any unready workload.

## 7. Do not

- Do not `kubectl apply` a module's Deployment/Service by hand; this conflicts with full deployment and reconciliation.
- Do not write `provides` back into `info.json`.
- Do not add a CR manually or declare `kind=core`.
- Do not put a `server_name` that steals the main site into `site/` (unless `stage: draft`).
- Do not rely on deploy scripts pre-chowning host dirs for the container user — hostPath is created as root; a non-root image with a writable hostPath (e.g. filebrowser) must fix ownership in an initContainer (see `kits/dsh-relay`, `kits/hako`).
