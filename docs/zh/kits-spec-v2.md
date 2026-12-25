# KITS 模块系统 v2（k3s）

中文 | [English](../en/kits-spec-v2.md) | [日本語](../ja/kits-spec-v2.md) | [偽中国語](../pcn/kits-spec-v2.md)

现行行为见下文。过去的[契约审计](kits-contract-audit.md)不代替本次验收。

## 一、目标

`kits/<m>/` 声明模块，`state/disabled/<m>` 记录部署机上的禁用意图。模块、工作负载和 CR 并非一一对应。不要绕过部署命令手改集群。

## 二、分层

基础层：nginx、home、redis/API、dns、证书。hy2 是旁路。两者与普通模块共用目录结构，是否写 Module CR 看 `kind`（dns 目前为 `both`）。没有 `kind` 不等于没有工作负载。

## 三、模块接口

字段以[开发指南](kits-module-guide.md)为准。`depends` 参与 `kits install` 的依赖处理，`requires` 约束协调顺序。`kits validate` 拒绝缺失依赖、依赖环和无效内容声明。多容器组由一个模块提供整个 Deployment，其余成员提供各自的清单；不会把若干独立 Deployment 自动拼成一个。

## 四、五条管道

| # | 输入 | 产物 | 消费者 |
|---|---|---|---|
| 1 | `content` 文件（tile/app/link/i18n/data） | ConfigMap `g41-content` + `_map.json` | redis loader → Redis → 前端 |
| 2 | API 源码 | ConfigMap `g41-api-src` | redis Pod 的 `/app/server.js` |
| 3 | 镜像 | containerd `g41k3s/<模块>:<版本>` | Deployment |
| 4 | `k3s/` 清单 | Deployment / Service | 集群 |
| 5 | `site/` 四段 | ConfigMap `nginx-conf-{zones,upstreams,servers,locations}` | nginx |

第 5 条是这次补的：**单一来源从 `.gx` 改成 `kits/<m>/site/`**。
键名沿用现有形状 `<prefix>-<module>.<ext>`，避免前端/nginx 侧再改。

---

## 五、生命周期

首次 `./g41.sh init k3s` 会调优宿主并分阶段部署，重跑可能中断服务。另跑 `./g41.sh kits core-ready`；它查 cert-manager、TLS Secret、redis/dns/nginx/hy2 Deployment 和主页响应，不能替代完整业务验证。

`kits deploy <m>` 和 `kits reconcile <m>` 仅限独立工作负载及目标 CR。内容、站点、API、webroot 走全量；`kits install` 也会触及共享资源。限制见[部署手册](deploy-playbook.md)。

`kits disable`（同 `kits uninstall`）拒绝核心、共享 Pod 和仍被依赖的模块。允许时撤回站点和内容，独立 Deployment 缩到 0，保留对象、私有输入和原地数据。`kits enable` 重新协调，不用旧备份覆盖新数据。 `kits enable <m> --with-deps` / `kits disable <m> --cascade [--dry-run]` 先对整个闭包预检，再一次性改全部标记、只做一次协调与内容发布；失败回滚本次标记，协调已成功时补一次补偿协调。状态变更/部署结果记入 `state/lifecycle.jsonl`；所有状态变更共用 `state/deploy.lock`。单模块启停失败保留期望状态。

`kits upgrade <m> --to <v>` 写 `state/versions/<m>.history`（在线时也写 `.prev`）。`kits rollback <m> [<v>] [--no-apply]` 默认回到上一版，也可指定历史里记录过的版本；独立自建镜像可在线回滚，内容模块或 `--no-apply` 只改元数据声明，不恢复源码或数据。`kits history <m>` 查看记录。

## 六、状态账本（CRD `Module`）

`kits status` 主表读目录与 `state/disabled/<m>`（`STATE` 列显示 enabled/disabled）；`kits status --cluster` 加集群观测，非 Ready 的 Module 行在 phase 后附 condition message（如 `Degraded` 的具体差距）。`kubectl -n g41 get modules` 的 phase 是最近协调快照，不是持续监测；详情见[协调器](kits-reconciler-v2.md)。最近协调结果写入 `state/reconcile.status.json`（`kits status` 末尾展示摘要），`kits reconcile --plan` 只读展示将 apply/prune 的差异。 `kits status --json` 输出统一只读快照（与 `kits ui`、Web `/data/home/modules` 同源）。apply 写 `state/reconcile.status.json`，`kits reconcile --plan` 写 `state/reconcile.plan.json` 且不覆盖 apply 状态；`kits status` 分别显示最近协调与最近预演。`kits health` 的本地审计涵盖依赖闭包一致、共享 Pod 禁用保护、孤儿 `.persist` 与协调状态文件结构，并报告已失效的健康豁免。

## 七、core 包

基础资源分布在 `k3s/base/`、`k3s/crd/`、`k3s/rbac/` 和各模块 `k3s/`。home 供给内容及 webroot，不是独立 Deployment。

## 八、验收场景

只在隔离副本用 `kits fixture list`、`kits fixture create test_both`、`kits validate test_both`、`kits fixture remove test_both`。另外两种模板是 `test_content` 和 `test_service`。移除本地夹具不等于清理集群；真实验收要求看内容、部署副本和端点。

移除时须有 `.kits-fixture` 所有权标记，目录归档在 `state/fixtures/`。

## 九、迁移：`k8s` → `k3s`（已完成）

| 旧 | 新 | 结果 |
|---|---|---|
| `kits/*/k8s/` | `kits/*/k3s/` | 已改 |
| `k8s.pod` | `k3s.pod` | 已改 |
| `G41_BACKEND=k8s` | `G41_BACKEND=k3s` | 已改（不再读旧值） |
| `docs/*/k8s-migration.md` | `k3s-migration.md` | 已改 |
| 镜像前缀 `g41k8s/` | `g41k3s/` | 已改 |

`kubectl` 不动——它是 Kubernetes 的 CLI，不是关键词混用。
API group 的 `*.k8s.io` 字面量保留（那是上游的）。

---

## 十、当前选择

四张站点 ConfigMap；按需运行 Job，不常驻。
