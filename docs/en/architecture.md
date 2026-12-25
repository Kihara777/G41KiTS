# G41KiTS Architecture Overview
[中文](../zh/architecture.md) | English | [日本語](../ja/architecture.md) 

One picture of **how a module travels from declaration to production, which pipeline carries it, what the
single source for each pipeline is, and where the checks live.**

Field-level detail is in [the module guide](kits-module-guide.md); the migration story is in
[k3s-migration.md](k3s-migration.md).

## In one sentence

The repository is the only source; there is no second copy of content on the host. Every downstream artifact
is generated one-way from `kits/`, and lands in a ConfigMap, in containerd, or in cluster manifests.

## What a module is

```
kits/<name>/
├── info.json          declaration
├── tile.json          ┐
├── app.json           │ content files (the provider's `provides` decides which pipeline carries them)
├── link.json          │
├── i18n/<lang>.json   │
├── data/<name>.json   ┘
├── k3s/*.yaml         cluster manifests (a module is only deployed when it has these)
├── store/             files hardlinked into the running directory (a few modules)
└── .local/            deployment-specific files (never committed)
```

## The four pipelines

```
                      ┌──────────────────────────────────────────────┐
   kits/*/info.json   │  the repository is the only source           │
   + content files    └──────────────────────────────────────────────┘
          │
          ├──(1) kits content ──→ dist/g41-content.yaml ──apply──→ ConfigMap g41-content
          │        │             (the type → directory map ships with it as _map.json)
          │        │                                                  │
          │        │                                                  ▼
          │        │                                    redis Pod: /seed volume
          │        │                                                  │
          │        │                                     loader materialises → Redis
          │        │                                                  │
          │        │                                                  ▼
          │        │                                                frontend
          │        │
          ├──(2) kits api-src ──→ dist/g41-api-src.yaml ──apply──→ ConfigMap g41-api-src
          │                                                          │
          │                                            redis Pod: /app/server.js
          │
          ├──(3) g41-image-build.sh ──→ containerd: g41k3s/<module>:<version> (+ :local alias)
          │
          └──(4) kits export <module> ──→ dist/<module>-<version>.yaml ──kubectl apply──→ cluster

  Load trigger: content is loaded only when Redis has no `data:loaded`. After changing content or
  source, run `DEL data:loaded` and restart the redis Pod — otherwise the Pod restarts but
  **does not reload**.
```

## Type and destination are decided by the provider

A module's type does not come from a filename; it comes from **what it depends on** and what that provider
declares it accepts.

```
home/info.json:
  provides: [{dir:"tiles", accepts:["tile"], file:"tile.json", ext:"json", content:true},
             {dir:"i18n",  accepts:["i18n"], file:"i18n",     ext:"json", content:true}]

kits/tile_friends/   depends on home and has tile.json + i18n/  → consumes tile and i18n
kits/dns/            has tile.json and depends on home → same
```

`kits content` derives a map and ships it with the seed:

```
_map.json = { "tile": {dir:"tiles",  file:"tile.json", ext:"json", shape:"file"},
              "i18n": {dir:"i18n",   file:"i18n",      ext:"json", shape:"dir"},
              "app":  {dir:"tile_apps",  ...}, "link": {dir:"tile_links", ...},
              "data": {dir:"",       ...} }        ← empty dir = the Redis data root

Both the writing side and the reading side of the loader use this table — changing only one side
produces "materialised successfully but cannot be read".
```

`content: true` means "this type travels through the content seed". `site` (nginx config), `webroot`
(static assets) and `blc_template` are not marked and each has its own supply path.

## From repository to production

```
git push
   │
   ├─ GitHub Actions: check.yml (checks only, never touches production)
   └─ GitHub Actions: deploy.yml
        ├─ guard: HEAD == origin/main? (otherwise refuse — a backlogged old run must not roll production back)
        ├─ Checks on this commit → SSH host key → rsync preview → full file backup → sync
        ├─ kits deploy --no-build: kits validate → kits images --verify
        ├─ kits content + kits api-src + webroot + CRD/RBAC/nginx-main
        └─ kits reconcile → kits content → kits reload → kits health
```

Images are not on this path: **self-built images live only in the deploy host's containerd** and are built
with `/opt/g41/k3s/host/g41-image-build.sh` (no argument = every deployed module). That is the recovery path.

## Command surface

| Command | What it does | When to use it |
|---------|--------------|----------------|
| `kits install <m>` | verify dependencies, export and build the target if needed, then deploy in full | install a module, not an isolated update |
| `kits uninstall <m>` | disable: withdraw content/site, scale independent Deployment to zero, keep data | non-core modules without dependants or shared Pods |
| `kits deploy [<m>]` | full by default; with a module, only its independent workload and CR | [playbook](deploy-playbook.md) |
| `kits upgrade <m> --to <v>` | write `state/versions/<m>.history` and `.prev`, update declaration and image reference | upgrade independent self-built images |
| `kits rollback <m> [<v>] [--no-apply]` | return to the previous or a recorded version; self-built images roll back live, content modules/`--no-apply` change metadata only | does not restore source or data |
| `kits history <m>` | show `state/versions/<m>.history` | trace upgrades and rollbacks |
| `kits enable <m> --with-deps` / `kits disable <m> --cascade [--dry-run]` | dependency-closure batch toggle; one preflight, one marker write, one reconcile/publish; failure rolls back and runs a compensating reconcile; results recorded in lifecycle ledger | batch toggles |
| `kits persist list|restore|prune` | manage `kits/<m>/.persist` snapshots (restore requires disabled) | persisted snapshots |
| `kits reconcile [--plan]` | trigger reconciler; `--plan` previews differences read-only and writes plan.json without overwriting status.json | preview before changes |
| `kits status [--cluster] [--json]` | ledger (table or unified read-only snapshot; --cluster adds CR/workloads) | "what is installed right now" |
| `kits health` | seven checks (including local audit of dependency closure, shared Pods, snapshots, reconcile files) | "does production match the repository" |
| `kits images --verify` | are the manifest-referenced tags present in containerd | before applying |
| `kits remote <url>` | preview a remote manifest; only apply with `--apply` | check external extensions |

`kits add` / `kits del` are retired (exit 2) — their original host-assembly path has no consumers
in k3s mode. Use `kits install` / `kits disable` (uninstall = disable).

## Where the checks live

| Check | Location | What runs | Failure means |
|-------|----------|-----------|---------------|
| Repository checks | GitHub Actions (every push) | syntax, manifest schema, byte-exact content round-trip, image tag matching version, ConfigMap reference closure, README and health self-tests | this commit should not merge |
| 32 loader self-tests | inside the container (`G41_FS_SELFTEST=1`) | seed key parsing, map-driven behaviour, stale-key pruning, readDir filtering | the loader logic is broken |
| 7 production checks | deploy host, every six hours (`g41-health.timer`) | image presence, drift, content seed matching the repo key by key, api source matching, site returning 200, workload readiness, local state consistency | production diverged from the repository; **notified only on state change** |
| Three-state rule | every check | 0 pass / 1 failure / 2 could not verify | 2 is not a pass |

## Known limits

1. **New types still need code**: `_map` makes "where it goes" data, but the loader's semantics (a tile is a
   list entry, i18n merges per language) branch on the type name. That predates the ConfigMap change.
2. **`dir` is also the Redis key namespace**: changing `tile_apps`'s `dir` changes the keys and the frontend
   stops recognising them. "The provider decides the destination" holds only outside the key namespace.
3. **No image registry**: images live only in the deploy host's containerd. They can be rebuilt from git, but
   there is no remote copy.
4. **CRs are not live probes**: phase reflects the last reconciliation. Check the Deployment and endpoint separately.
