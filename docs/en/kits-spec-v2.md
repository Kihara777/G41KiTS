# Module system spec (v2) — English summary

> The Chinese page is authoritative: [kits-spec-v2.md](../zh/kits-spec-v2.md).
> This page mirrors its section structure and keeps the commands identical.

## 1. Goal

The module system replaces the compose-era host assembly. A module is a directory under
`kits/`; the reconciler reads that tree and writes the cluster. There is no central list.

## 2. Layers

```
g41.sh init k3s
  ├─ host layer: k3s install, tmpfs-kine, host tuning
  └─ k3s layer: k3s/base + kits/<core>/k3s manifests (applied by `k3s stage`)
```

## 3. Module interface

`kits/<m>/info.json` (v2 fields; `provides` is removed, the type registry is `kits/types.json`):

```json
{
  "name": "tile_friends",
  "version": "1.0.0",
  "kind": "content",
  "depends": ["home", "nginx"],
  "content": ["tile", "i18n"],
  "site": { "layout": ["locations"], "prefix": 999 },
  "k3s": { "pod": "download", "containers": ["aria2"] },
  "local": [{ "file": "config.ini", "target": ".lc/" }],
  "persist": { "dir": ".lc/", "survive": true }
}
```

- `kind`: `content | service | both | site-only | inject | core`
- `depends` is still used for install order; `requires` is implemented for reconcile order only
  and is validated to point at an existing module.
- `local` files are deployer-private; a missing one turns the phase into `MissingLocal`;
  the module is not applied.

## 4. Five pipelines

| pipeline | producer | consumer |
|---|---|---|
| content (tile/app/link/i18n/data) | `kits content` → `g41-content` ConfigMap | api (redis) |
| api source | `kits api-src` → `g41-api-src` ConfigMap | redis `server-js` volume |
| site fragments | reconciler → `nginx-conf-*` ConfigMaps | nginx |
| workload | reconciler → Deployment/Service | k3s |
| state | CR `Module` (phase/conditions) | `kits status --cluster` |

## 5. Lifecycle

```bash
./g41.sh kits install <m>      # verify → build → content → export → reconcile
./g41.sh kits disable <m>      # marker state/disabled/<m>; re-render content; reconcile
./g41.sh kits enable <m>       # remove marker; re-render content; reconcile
./g41.sh kits upgrade <m> --to <ver>   # info.json version + build + reconcile
./g41.sh kits upgrade <m> --to <ver> --no-apply   # local: edit info.json only; CD pins it
./g41.sh kits rollback <m>     # state/versions/<m>.prev
```

`kits uninstall` aliases `kits disable`: no object deletion, no persist wipe.

## 6. CRD `Module`

`kits.g41.moe/v1alpha1`, namespaced `g41`, short name `mod`.
Phases: `Pending | Ready | MissingLocal | Degraded | Disabled`. Status carries `phase`,
`observedGeneration`, `conditions`, `contentKeys`, `workloadRefs`.
Both `spec` and `status` are written by the reconciler; `kits install/disable/enable`
only write `state/disabled/<m>` and trigger one reconcile Job.

## 7. core package

There is no `core/` directory. core = `k3s/base` (cert-manager, reloader, Namespace) plus
`kits/<core>/k3s/` (nginx, home, redis, dns). Core modules have no `kind`, get no Module CR
and cannot be disabled.

## 8. Acceptance

Three levels: `test_both` (fixture), a real content module (`tile_mail`), and a throwaway
module created and deleted on the deployment machine. None of them uses manual `kubectl`.

## 9. Migration

`k8s` → `k3s` is complete. `kubectl` is not renamed; `*.k8s.io` API groups are upstream.

## 10. Open items

Not blocking; defaults are in place. See the Chinese page for the current list.
