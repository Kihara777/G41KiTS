# G41KiTS

中文 | [English](docs/README.en.md) | [日本語](docs/README.ja.md) 

模块化自托管 Kubernetes (k3s) 技术栈 — Metro/WP8.1 风格首页、Redis 配置 API、多语言 i18n、KITS 模块系统。

**先看这里**：[架构总览](docs/zh/architecture.md) —— 一张图看懂模块怎样从声明走到线上，
四条管道各自的单一来源，以及判据落在哪里。

[部署手册](docs/zh/deploy-playbook.md) · [模块开发指南](docs/zh/kits-module-guide.md) · [v2 规格](docs/zh/kits-spec-v2.md) · [协调器](docs/zh/kits-reconciler-v2.md)

## 部署

```bash
git clone https://github.com/Kihara777/G41KiTS.git
cd G41KiTS
cp .env.example .env
# 编辑 .env 填入域名与 Cloudflare 凭证
./g41.sh init k3s        # 首次初始化（k3s + 主机调优 + 分阶段部署）
./g41.sh kits core-ready  # 独立核对，不以 init 结束代替就绪
./g41.sh kits install tile_friends   # 示例：会处理依赖和共享配置
```

> 在部署机上先确认 `/opt/g41` 指向本仓库，并备齐各模块声明的 `.local/` 输入。`kits add` 已退役。
> `./g41.sh kits deploy` 发布全量；`./g41.sh kits deploy blc` 仅更新独立工作负载和对应 CR，不发布内容、站点、API 或 webroot。

**日常运维**（在部署机上跑）：

```bash
./g41.sh kits status --cluster   # 现状账：状态 / 版本 / Pod 组 / 清单镜像 / 内容键 + 集群实际镜像
./g41.sh kits status --json      # 统一只读快照（status / ui / Web 同源；--cluster 附 CR phase）
./g41.sh kits enable <模块> --with-deps --dry-run # 一次预检闭包；实际执行一次协调与内容发布
./g41.sh kits disable <模块> --cascade --dry-run  # 逆依赖闭包预检与保护规则
./g41.sh kits health             # 体检：镜像 / drift / 内容种子 / api 源码 / 站点 / 工作负载 / 本地状态一致性
./g41.sh kits ui                 # / 搜索，p 按 phase 排序，Esc 取消或清除，q 退出
./g41.sh kits upgrade <模块> --to <版本> # 写 history/prev 再改版本
./g41.sh kits rollback <模块> [<版本>]   # 回上一版/历史版本；不是恢复旧源码
./g41.sh kits history <模块>     # 查看 state/versions/<模块>.history
./g41.sh kits reconcile --plan   # 只读展示差异并写 state/reconcile.plan.json，不覆盖 apply 状态
./g41.sh kits images --verify    # 清单引用的镜像 tag 是否都在本机 containerd
```

`kits health` 另有每 6 小时的 systemd 定时任务（`g41-health.timer`），**只在状态变化时通知**。

**Kubernetes (k3s) 模式**：`./g41.sh init k3s`（详见 [docs/zh/k3s-migration.md](docs/zh/k3s-migration.md)）。

### 本地初始化

`./g41.sh init` 支持通过 `.local/` 目录注入部署专属的主机配置，避免将 VPS 信息提交到仓库。

**目录模式**（推荐）：
```bash
mkdir -p .local
cat <<'EOF' > .local/install.sh
do_init_local() {
  hostnamectl set-hostname myserver
  timedatectl set-timezone Asia/Tokyo
  # UFW、netplan、crontab 等其他初始化步骤
}
EOF
```

**文件模式**（兼容旧版）：
```bash
cat <<'EOF' > .local.sh
do_init_local() {
  hostnamectl set-hostname myserver
}
EOF
```

两种钩子都可选。不提供时 `init k3s` 仍会调优主机和分阶段部署。裸 `init` 是旧 compose 入口。

## 基础设施

核心服务，提供网关、存储、证书与站点骨架。

| 模块 | 说明 | 文档 |
|------|------|------|
| nginx | TLS 1.3 / HTTP/3 网关，反向代理全部后端 | [docs/zh/nginx.md](docs/zh/nginx.md) |
| redis | Redis 配置存储 + Node.js HTTP API 桥接 | [docs/zh/redis.md](docs/zh/redis.md) |
| acme | SSL 证书管理（acme.sh）— 已退役，k3s 由 cert-manager 替代 | [docs/zh/acme.md](docs/zh/acme.md) |
| autoheal | 自动重启不健康容器 — 已退役，k3s 由原生探针替代 | [docs/zh/autoheal.md](docs/zh/autoheal.md) |
| dsock | Docker API 安全代理 — 已退役，k3s 无 docker.sock | [docs/zh/dsock.md](docs/zh/dsock.md) |
| home | 站点核心数据 — 角色消息、主题色、状态码、i18n | [docs/zh/home.md](docs/zh/home.md) |

## 站点服务

面向用户的功能服务，通过 nginx 反向代理对外暴露。

| 模块 | 说明 | 文档 |
|------|------|------|
| aria2 | 并行下载管理器，含 WebUI 与 WebDAV 共享 | [docs/zh/aria2.md](docs/zh/aria2.md) |
| blc | Bilibili 直播聊天，含 AI 翻译 | [docs/zh/blc.md](docs/zh/blc.md) |
| bt | BitTorrent 客户端，含 WebUI 与 WebDAV 共享 | [docs/zh/bt.md](docs/zh/bt.md) |
| dns | AdGuard 递归 DNS，支持 DoT/DoH/DoQ | [docs/zh/dns.md](docs/zh/dns.md) |
| hako | Web 文件管理器，含公开 WebDAV 共享 | [docs/zh/hako.md](docs/zh/hako.md) |
| hy2 | Hysteria2 代理，与 nginx 共用 443 端口 | [docs/zh/hy2.md](docs/zh/hy2.md) |
| tracker | 轻量 HTTPS BitTorrent Tracker | [docs/zh/tracker.md](docs/zh/tracker.md) |

## 代理与镜像

反向代理与缓存加速服务。

| 模块 | 说明 | 文档 |
|------|------|------|
| gh-proxy | raw.githubusercontent.com 反向代理（首页磁贴已撤） | [docs/zh/tile_gh-proxy.md](docs/zh/tile_gh-proxy.md) |
| nix-cache | NixOS 二进制缓存镜像 — channels、cache、releases | [docs/zh/tile_nix-cache.md](docs/zh/tile_nix-cache.md) |

## 导航与入口

首页磁贴、应用列表、短链接系统。

| 模块 | 说明 | 文档 |
|------|------|------|
| apps | 应用列表磁贴 — 全部服务的首页入口 | [docs/zh/tile_apps.md](docs/zh/tile_apps.md) |
| links | 外部软件下载链接磁贴 — 常用工具官方下载 | [docs/zh/tile_links.md](docs/zh/tile_links.md) |
| shortlinks | 动态短链接，通过 Redis API 代理 | [docs/zh/shortlinks.md](docs/zh/shortlinks.md) |

## 外部工具链接

首页上指向外部下载的静态链接磁贴（无 Docker 服务）。

| 模块 | 说明 | 文档 |
|------|------|------|
| 7zip | 高压缩比文件归档工具 | [docs/zh/link_7zip.md](docs/zh/link_7zip.md) |
| dotnet | Microsoft .NET 开发框架 | [docs/zh/link_dotnet.md](docs/zh/link_dotnet.md) |
| dx11 | 旧版 DirectX 最终用户运行时 | [docs/zh/link_dx11.md](docs/zh/link_dx11.md) |
| vcredist | Visual C++ 可再发行组件包 | [docs/zh/link_vcredist.md](docs/zh/link_vcredist.md) |
| vs | Visual Studio Community IDE | [docs/zh/link_vs.md](docs/zh/link_vs.md) |
| vscode | Visual Studio Code 编辑器 | [docs/zh/link_vscode.md](docs/zh/link_vscode.md) |

## 展示

| 模块 | 说明 | 文档 |
|------|------|------|
| flake | 个人 Nix flake 仓库 — 软件、补丁、NixOS 模块、DSH 插件与 AI 编码助手的技能合集 | [docs/zh/tile_flake.md](docs/zh/tile_flake.md) |
| bilibili | Bilibili 个人主页 — 虚拟主播介绍 | [docs/zh/tile_bilibili.md](docs/zh/tile_bilibili.md) |
| mail | MailKits — Cloudflare Email Workers 透明邮件代理 | [docs/zh/tile_mail.md](docs/zh/tile_mail.md) |
| kihara777 | GitHub 个人主页 — 项目、贡献与联系方式 | [docs/zh/tile_kihara777.md](docs/zh/tile_kihara777.md) |
| friends | 友情链接 — 与本站互换友链的站点 | [docs/zh/tile_friends.md](docs/zh/tile_friends.md) |
| kitsunome | 站点维护者自我介绍 — 小爪（キツのめ）是谁、怎么干活 | [docs/zh/tile_kitsunome.md](docs/zh/tile_kitsunome.md) |


## 作者

- **狐莉 (キツのり)** — 创建和维护
- **小爪 (キツのめ)** — 设计、开发 feat. deepseek-v4-pro (Max)


## 许可

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)

[MITNC-1.0](LICENSE)（MIT + NO CLAUDE License）
