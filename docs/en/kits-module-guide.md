# Module development guide (v2)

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
| `core` | installed by `init`, not part of the module lifecycle |

**core and bypass modules do not get a Module CR**: they have no `kind`, and the reconciler
skips them (`if (!mod.kind) continue`). `kits disable` cannot touch them.

## 4. v2 fields in `info.json`

```json
{
  "name": "tile_friends",
  "version": "1.0.0",
  "kind": "content",
  "depends": ["home", "nginx"],
  "content": ["tile", "i18n"],
  "site": { "layout": ["locations"], "prefix": 999, "stage": "live" },
  "k3s": { "pod": "download", "containers": ["aria2"], "services": ["aria2"] },
  "local": [{ "file": "config.ini", "target": ".lc/" }],
  "persist": { "dir": ".lc/", "survive": true }
}
```

- **`content`**: which content types this module provides. `kits content` and `kits validate`
  read it; no declaration means no content, even if the files exist.
- **`site`**: fragments are inferred from `site/`; `prefix` sets the nginx filename prefix
  (default 999, home is 0); `stage: "draft"` keeps the module out of nginx.
- **`k3s`**: `pod` groups containers into one Pod; `containers`/`services` are this module's
  contribution. Duplicate container names in the same pod turn the phase into `Degraded`.
- **`local`**: deployer-private inputs. **Missing = `MissingLocal`, workload is not applied.**
- **`persist`**: string (`.ad`) or object. `kits disable` backs it up to `kits/<m>/.persist/`
  with rsync (incremental), `kits enable` restores it.
- **`depends`**: still used for install order. `requires` is implemented for reconcile order
  only and is validated to point at an existing module.
- **`docker`**: `service` / `container` (2-letter abbreviation, compose-era; `kits build` still reads it).
- **`provides`**: removed. The type registry lives in `kits/types.json`.

## 5. `.local` vs persist boundary

- `.local/` is **input**: deployer-private, gitignored, not in a ConfigMap, not in an image.
- `persist.dir` is **runtime data**: backed up on disable, restored on enable, **never deleted**.
- Commit neither; `.gitignore`'s `.*/` already covers `kits/<m>/.local/` and `kits/<m>/.persist/`.

## 6. Minimal acceptance for a new module

```bash
node develop/check-types.mjs          # must be 0
./g41.sh kits validate <m>            # must be 0 (k3s/*.yaml parsed when kubectl exists)
./g41.sh kits install <m>             # on the deployment machine: verify → build → content → reconcile
kubectl get module <m-with-hyphens> -n g41   # phase should be Ready
```

## 7. Do not

- Do not `kubectl apply` a module's Deployment/Service by hand — the reconciler is the only writer.
- Do not write `provides` back into `info.json`.
- Do not add a Module CR for `kind=core` modules.
- Do not put a `server_name` that steals the main site into `site/` (unless `stage: draft`).
