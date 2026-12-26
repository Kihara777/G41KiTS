# G41KiTS

[中文](../README.md) | English | [日本語](README.ja.md) 

Modular self-hosted Kubernetes (k3s) stack — Metro/WP8.1 style homepage, Redis-backed config API, multi-language i18n, KITS module system.

**Start here**: [Architecture overview](en/architecture.md) — one picture of how a module travels from
declaration to production, the single source behind each of the four pipelines, and where the checks live.

[Deployment playbook](en/deploy-playbook.md) · [Module guide](en/kits-module-guide.md) · [v2 spec](en/kits-spec-v2.md) · [Reconciler](en/kits-reconciler-v2.md)

## Deploy

```bash
git clone https://github.com/Kihara777/G41KiTS.git
cd G41KiTS
cp .env.example .env
# Edit .env with your domain and Cloudflare credentials
./g41.sh init k3s        # first-time init (k3s + host tuning + staged deploy)
./g41.sh kits core-ready  # verify independently; init completing does not prove readiness
./g41.sh kits install tile_friends   # example: includes dependencies and shared config
```

> On the deployment host, point `/opt/g41` at this checkout and supply the declared `.local/` inputs first. `kits add` is retired.
> `./g41.sh kits deploy` publishes everything. `./g41.sh kits deploy blc` updates the independent workload and its CR only, not content, sites, API or webroot.

**Day-to-day operations** (run on the deploy host):

```bash
./g41.sh kits status --cluster   # ledger: state / version / pod group / manifest image / content keys + live images
./g41.sh kits status --json      # unified read-only snapshot (includes deps/lifecycle/unconfirmed; --cluster adds CR phase)
./g41.sh kits enable <module> --with-deps --dry-run # preflight closure once; real run publishes/reconciles once
./g41.sh kits disable <module> --cascade --dry-run  # reverse-dependency closure preflight and guards
./g41.sh kits health             # health: image presence / drift / content seed / api source / site / workload / local state consistency
./g41.sh kits ui                 # / search, p sort by phase, Esc cancel or clear, q quit
./g41.sh kits upgrade <module> --to <version> # write history/prev, then bump
./g41.sh kits rollback <module> [<version>]  # previous/recorded version; does not restore source
./g41.sh kits history <module>   # show state/versions/<module>.history
./g41.sh kits reconcile --plan   # read-only preview; writes state/reconcile.plan.json without overwriting apply status
./g41.sh kits images --verify    # are the image tags referenced by manifests present in containerd
```

`kits health` also runs every six hours via `g41-health.timer`, and **notifies only on a state change**.

**Kubernetes (k3s) mode**: `./g41.sh init k3s` (see [migration](en/k3s-migration.md)).

### Local Init

`./g41.sh init` supports injecting deployer-specific host config via `.local/`, avoiding committing VPS details to the repo.

**Directory mode** (recommended):
```bash
mkdir -p .local
cat <<'EOF' > .local/install.sh
do_init_local() {
  hostnamectl set-hostname myserver
  timedatectl set-timezone Asia/Tokyo
  # UFW, netplan, crontab, etc.
}
EOF
```

**File mode** (legacy):
```bash
cat <<'EOF' > .local.sh
do_init_local() {
  hostnamectl set-hostname myserver
}
EOF
```

Both hooks are optional. Without either hook `init k3s` still tunes the host and deploys in stages. Bare `init` is the legacy compose entry point.

## Infrastructure

Core services providing gateway, storage, certs, and site skeleton.

| Module | Description | Docs |
|--------|-------------|------|
| nginx | TLS 1.3 / HTTP/3 gateway, reverse proxy to all backends | [docs/en/nginx.md](en/nginx.md) |
| redis | Redis config store + Node.js HTTP API bridge | [docs/en/redis.md](en/redis.md) |
| acme | SSL certificate management (acme.sh) — retired, k3s uses cert-manager | [docs/en/acme.md](en/acme.md) |
| autoheal | Auto-restart unhealthy containers — retired, k3s uses native probes | [docs/en/autoheal.md](en/autoheal.md) |
| dsock | Docker API security proxy — retired, k3s has no docker.sock | [docs/en/dsock.md](en/dsock.md) |
| home | Site core data — character messages, theme colors, status codes, i18n | [docs/en/home.md](en/home.md) |

## Site Services

User-facing services exposed through nginx reverse proxy.

| Module | Description | Docs |
|--------|-------------|------|
| aria2 | Parallel download manager with WebUI and WebDAV share | [docs/en/aria2.md](en/aria2.md) |
| blc | Bilibili live chat with AI translation | [docs/en/blc.md](en/blc.md) |
| bt | BitTorrent client with WebUI and WebDAV share | [docs/en/bt.md](en/bt.md) |
| dns | AdGuard recursive DNS with DoT/DoH/DoQ | [docs/en/dns.md](en/dns.md) |
| hako | Web file manager with public WebDAV share | [docs/en/hako.md](en/hako.md) |
| hy2 | Hysteria2 proxy sharing port 443 with nginx | [docs/en/hy2.md](en/hy2.md) |
| tracker | Lightweight HTTPS BitTorrent tracker | [docs/en/tracker.md](en/tracker.md) |

## Proxy & Mirror

Reverse proxy and cache acceleration services.

| Module | Description | Docs |
|--------|-------------|------|
| gh-proxy | Reverse proxy for raw.githubusercontent.com (homepage tile retired) | [docs/en/tile_gh-proxy.md](en/tile_gh-proxy.md) |
| nix-cache | NixOS binary cache mirror — channels, cache, releases | [docs/en/tile_nix-cache.md](en/tile_nix-cache.md) |

## Navigation

Homepage tiles, app list, short link system.

| Module | Description | Docs |
|--------|-------------|------|
| apps | Application list tile — homepage entry for all services | [docs/en/tile_apps.md](en/tile_apps.md) |
| links | External software download links tile — official downloads for common tools | [docs/en/tile_links.md](en/tile_links.md) |
| shortlinks | Dynamic short links proxied through Redis API | [docs/en/shortlinks.md](en/shortlinks.md) |

## External Tool Links

Static link tiles on the homepage pointing to external downloads (no Docker services).

| Module | Description | Docs |
|--------|-------------|------|
| 7zip | File archiver with high compression ratio | [docs/en/link_7zip.md](en/link_7zip.md) |
| dotnet | Microsoft .NET development framework | [docs/en/link_dotnet.md](en/link_dotnet.md) |
| dx11 | Legacy DirectX End-User Runtime | [docs/en/link_dx11.md](en/link_dx11.md) |
| vcredist | Visual C++ Redistributable | [docs/en/link_vcredist.md](en/link_vcredist.md) |
| vs | Visual Studio Community IDE | [docs/en/link_vs.md](en/link_vs.md) |
| vscode | Visual Studio Code editor | [docs/en/link_vscode.md](en/link_vscode.md) |

## Showcase

| Module | Description | Docs |
|--------|-------------|------|
| flake | Personal Nix flake repo — packages, patches, NixOS modules, DSH plugins, and AI coding-assistant skills | [docs/en/tile_flake.md](en/tile_flake.md) |
| bilibili | Bilibili space — virtual streamer introduction | [docs/en/tile_bilibili.md](en/tile_bilibili.md) |
| mail | MailKits — Cloudflare Email Workers transparent proxy | [docs/en/tile_mail.md](en/tile_mail.md) |
| kihara777 | GitHub profile — projects, contributions & contact | [docs/en/tile_kihara777.md](en/tile_kihara777.md) |
| friends | Friend links — sites with mutual links to this homepage | [docs/en/tile_friends.md](en/tile_friends.md) |
| kitsunome | Self-introduction of the site's maintainer — who Kitsunome is and how it works | [docs/en/tile_kitsunome.md](en/tile_kitsunome.md) |


## Author

- **Kitsunori (キツのり)** — Creator and maintainer
- **Kitsunome (キツのめ)** — Design & development feat. deepseek-v4-pro (Max)


## License

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](https://github.com/the-shop/mitnc/blob/v1.1/LICENSE)

[MITNC-1.1](../LICENSE) (MIT + No Capture License)
