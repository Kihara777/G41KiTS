# Deployment playbook (code change → live)

> The Chinese page is authoritative: [deploy-playbook.md](../zh/deploy-playbook.md).
> This page is the full translation; sections and commands mirror the Chinese page.

Follow this when you changed a module and want it live. The one command is `./g41.sh kits deploy`; **every step it does is explained below with its pitfalls**.

## One command

```bash
./g41.sh kits deploy              # full: validate → (build if image missing) → content → api-src → apply → reconcile
./g41.sh kits deploy <module>     # validate only one module (validate with arg); other steps full
./g41.sh kits deploy --dry-run    # validate + images check only, no apply
./g41.sh kits deploy --no-build   # stop if an image is missing, don't auto-build
```

It chains the CD (`.github/workflows/deploy.yml`) Apply section in the same order:
`validate → content → api-src → images --verify → k3s apply --all → kits reconcile`.

## Steps and pitfalls

1. **validate**: `kits validate` (`--dry-run` runs it too).
   - Pitfall: `hostPath` traceability aggregates by **pod group** — modules sharing `k3s.pod` (e.g. aria2+bt in download) may mount each other's persist dirs (`.tr`, `.ad`).
   - Pitfall: core (`kind` empty) hostPaths (`/opt/g41/.rd` etc.) are init-managed fixed paths — **not traced**.
   - Pitfall: `MissingLocal` is a blocking check — a missing `.local` file fails validate (`--dry-run` too).
2. **images**: build when missing (unless `--no-build`).
   - Pitfall: self-built images (`g41k3s/<m>:<ver>`) live only in the deployment host's containerd, no registry; `kits images --verify` exit 1 = a tag is missing.
   - Pitfall: running `g41-image-build.sh <m>` **with arguments** only iterates modules under `kits/`; `reconciler` is not in `kits/` — rebuilding it requires running the script **without arguments**.
3. **content / api-src**: generate `dist/g41-content.yaml`, `dist/g41-api-src.yaml`.
4. **apply**: `kubectl apply -f` the two ConfigMaps → `./g41.sh k3s apply --all` → `./g41.sh kits reconcile` (the Job writes CR and status).
5. **verify**: `./g41.sh kits status <m> --cluster` for CR and Deployment; `./g41.sh kits health` for the five checks.

## CD (push = deploy)

`.github/workflows/deploy.yml`: push main → only the latest main deploys (**an old-commit run fails red, never rolls production back**) → rsync → `validate` (gate) → content → api-src → images --verify → apply → reconcile.

Pitfalls:
- **rsync excludes `state/`**: `state/disabled/<m>` written by `kits disable` does not travel with CD; run it on the deployment host.
- **Private content is not in CD**: `.env`, `kits/*/.local` are pushed by `./deploy-local.sh` manually.
- **CD does not build**: self-built images must already exist on the host (`images --verify` stops the deploy if missing).
- **Only the latest main deploys**: when Actions queues long, runs for old commits fail on purpose — that is protection, not a fault.

## FAQ

- **validate says a hostPath cannot be traced**: add the path to the module's `local[].to`, `persist.dir`, or `k3s.hostPath`, or confirm it belongs to another module in the same pod group.
- **kits deploy says backend=compose**: `kits deploy` is k3s-only; `./g41.sh backend k3s`.
- **page unchanged after install**: run `./g41.sh kits content` then reconcile (content seed is served from `g41-content`, not the host dir).
- **image tag missing**: `./g41.sh kits images --verify` shows which; then run `./k3s/host/g41-image-build.sh` on the deployment host.
