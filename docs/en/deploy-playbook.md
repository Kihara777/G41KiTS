# Deployment playbook (code change → live)

[中文](../zh/deploy-playbook.md) | English | [日本語](../ja/deploy-playbook.md) | [偽中国語](../pcn/deploy-playbook.md)

Run from the deployment checkout. Confirm `/opt/g41` points there, `./g41.sh backend get` reports `k3s`, and `.env` and private module inputs are present. For first-time setup see the [README](../README.en.md).

## Choose the scope

```bash
./g41.sh kits deploy --dry-run       # full preflight, no build or write; missing images fail
./g41.sh kits deploy blc --dry-run   # scoped preflight, not proof the Job will succeed
./g41.sh kits deploy blc             # only the independent workload and its CR
./g41.sh kits deploy                 # full: includes content, sites, API and webroot
./g41.sh kits deploy --no-build      # full, stop on missing images instead of building
```

**Use a full deploy for tiles, translations, nginx fragments, API or static files.** `kits deploy <m>` and `kits reconcile <m>` do not write shared resources or prune other CRs. The Job requires a same-name Deployment in `g41`, optionally with a same-name Service (`_` becomes `-`). Modules with no independent workload, a shared Pod (aria2/bt), a disabled marker or `requires` cannot deploy alone. `kits install <m>` handles dependencies, shared config and full reconciliation; it is not isolated. A full deploy can add `--replace-api`: if `kits_api_loaded` finds the old Pod still running old API source, it safely replaces it (scale 0 → wait for the old Pod to exit → scale 1, verify source, Redis and reload content); the API is briefly unavailable. You can also run `./g41.sh kits replace-api` manually. A full deploy takes the `state/deploy.lock` mutex and refuses when another deploy is running, so concurrent content reloads cannot overwrite each other.

`kits install <m> --dry-run` neither builds nor publishes. Installation deduplicates and checks dependencies, exports only the target workload bundle and performs one full reconciliation when publishing.

## Steps and acceptance

1. `kits validate` checks declarations and inputs. `MissingLocal` blocks deployment; CI skips private inputs and cannot verify the host. `hostPath` checks use the `k3s.pod` group's `persist`, `local[].to`, `k3s.hostPath` and fixed type targets, except for base paths without `kind`. Client parsing is not server-side schema validation.
2. `kits images --verify` checks local containerd. Missing images trigger a scoped build and recheck by default. A single-module build does not provide `g41k3s/reconciler:local`; if missing, run `./k3s/host/g41-image-build.sh` without arguments on the host, then repeat preflight. An existing tag does not prove it contains your changes.
3. Full deploy: `kits content` and `kits api-src` generate `dist/g41-content.yaml` and `dist/g41-api-src.yaml`. Copy `kits/home/webroot/` to its target under `.wr/`, apply both ConfigMaps, then run apply CRD, RBAC and nginx-main and `./g41.sh kits reconcile`. A single-module deploy skips the shared steps and runs a targeted Job. These changes are not atomic: on failure check what was already written.
4. Compare declarations with live resources using `./g41.sh kits status blc --cluster`. CR phase reflects the last reconciliation and may be `Degraded` during rollout. Also check `kubectl -n g41 rollout status deployment/blc`, the endpoint and `./g41.sh kits health`. `./g41.sh kits reconcile blc` can refresh the observation but writes resources. `kits health` also checks enabled Deployment readiness and fails when one is not ready. To explicitly accept a long-term degraded workload, list each Deployment name on its own line in `state/health-allow-degraded`; health still reports the exempted count.

Full CLI deployment republishes content after reconciliation and checks projection and API reload. Unlike `kits deploy --dry-run`, `kits install --dry-run` can still export a local bundle.

## CD and private state

Pushing to `main` triggers `.github/workflows/deploy.yml`: compare the commit with remote `main`, rsync public files, then deploy in full. Refusing stale commits is intentional. CD does not build missing images. Sync `.env` and `kits/*/.local/` separately with `./deploy-local.sh`. CD excludes `state/`; manage enablement and version records on the host.

CD serializes checks on this commit, SSH host verification, an rsync preview, a slim backup and `kits deploy --no-build --replace-api`, followed by `kits health`. Verify `VPS_HOST_FINGERPRINT` independently when switching hosts. Any planned deletion except the hash-checked obsolete tracker Service blocks the sync. The backup keeps only deployment-relevant files (public tree, `state`, `dist`, `.env`, `.gx`, `.wr/G41`, `.rd` and 7 ConfigMaps), not the whole tree; keep 20% of the filesystem free before backing up and failed backups are deleted. Run `develop/restore-drill.sh <backup-dir>` for a restore drill. Backups contain private files and are not database snapshots.

The API uses a `subPath` mount, so ConfigMap updates never reach a running container. Without `--replace-api`, an API source change makes `kits_api_loaded` fail; with the flag, or by running `kits replace-api` manually, deployment scales to 0, waits for exit, scales to 1 (brief downtime). Confirm backups, the Secret and the recovery plan before maintenance, then verify `/data/home/modules`, translations and short links. `--no-apply` leaves rollback history unchanged.

## FAQ

- **Page unchanged**: `kits content` only generates a file. After full deployment check `g41-content`, the Pod mount and `/data/tiles`; use `./g41.sh kits reload` to reload content if needed. For API source edits verify the running process reloaded the code too. Configure `RELOAD_SECRET` in both `.env` and `g41-env`; without it the API rejects reload with HTTP 503. Recreate the API Pod after changing the Secret to inject the new environment.
- **Stop a module**: `kits disable <m>` (alias `kits uninstall`) refuses core, shared Pods and modules still required by others. It withdraws site and content, scales an independent Deployment to zero and retains data. `kits enable <m>` does not overwrite newer data with backups. Toggle checks only the target module: disable does not require the target's `.local` input or images and is not blocked by unrelated modules' `.local`, images or API source drift; enable requires the target's `.local` files and verifies only the image references of the target's Pod group. `kits images --verify <m>` also collects image references by Pod group. Removing a fixture cleans up its leftover `state/disabled/<m>` marker; `kits rollback` reports clearly when no rollback record exists. `kits enable <m> --with-deps` enables disabled dependencies first; `kits disable <m> --cascade [--dry-run]` handles reverse dependencies in order after a protection preflight. The 7th `kits health` check verifies local state consistency (orphan disabled/version records, version vs image tags, fixture markers); `kits persist list|restore|prune` manages `.persist` snapshots (restore requires the module disabled).
- **Rollback**: `kits upgrade <m> --to <version>` writes `state/versions/<m>.history` (and `.prev` for live applies). `kits rollback <m> [<version>]` defaults to the previous version and also accepts a recorded version; independent self-built images roll back live, while content modules or `--no-apply` only change the metadata declaration; old sources and data are not restored. Use `kits history <m>` to view the log.
- **Inspect state**: `./g41.sh kits ui`; `/` search, Enter confirm, Esc cancel or clear filter, `p` toggle sort, `r` refresh, `q` quit. For noninteractive use run `./g41.sh kits ui --once`. The table shows the local enabled/disabled state; the detail view includes it and the non-Ready CR reason. `kits reconcile --plan` previews what would be applied or pruned without writing; the last reconciliation summary is written to `state/reconcile.status.json` and shown at the end of `kits status`.

`kits upgrade --no-apply` still edits `info.json`, self-built image references and `history` (not `.prev`). Live upgrade and rollback support only independent self-built images, not shared Pods; content-module rollback is metadata-only automatically. Rollback does not rebuild; retain the previous image.
