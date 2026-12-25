# 部署手册（改代码 → 生效）

中文 | [English](../en/deploy-playbook.md) | [日本語](../ja/deploy-playbook.md) | [偽中国語](../pcn/deploy-playbook.md)

在部署机的仓库根目录操作。先确认 `/opt/g41` 指向这份仓库、`./g41.sh backend get` 为 `k3s`，并准备好 `.env` 和各模块私有输入。首次初始化见 [README](../../README.md)。

## 选范围

```bash
./g41.sh kits deploy --dry-run       # 全量预检，不构建、不发布；缺镜像也非零
./g41.sh kits deploy blc --dry-run   # 单模块预检，不能证明 Job 会成功
./g41.sh kits deploy blc             # 仅独立工作负载与该模块 CR
./g41.sh kits deploy                 # 全量，含共享内容、站点、API、webroot
./g41.sh kits deploy --no-build      # 全量但不自动构建；缺镜像即停
```

**改磁贴、翻译、nginx 片段、API 或静态文件，必须走全量。** `kits deploy <m>` 和 `kits reconcile <m>` 不写共享资源，不清理别的 CR；Job 要求 `g41` 下同名 Deployment，可带同名 Service（对象名把 `_` 换成 `-`）。无独立工作负载、共享 Pod（aria2/bt）、已禁用或声明 `requires` 的模块不能单独发布。`kits install <m>` 会处理依赖、共享配置和全量协调，不能拿来做隔离更新。全量部署可加 `--replace-api`：若 `kits_api_loaded` 发现旧 Pod 仍运行旧 API 源码，就自动安全替换（缩 0 → 等旧 Pod 退出 → 拉 1，核对源码、Redis 与内容重载）；期间 API 短暂不可用。也可手动运行 `./g41.sh kits replace-api`。全量部署持 `state/deploy.lock` 互斥锁，已有部署时拒绝，避免并发内容重载互相覆盖。

`kits install <m> --dry-run` 不构建、不发布。安装先去重检查依赖链，只导出目标工作负载包，实际发布只做一次全量协调。

## 步骤与验收

1. `kits validate` 校验声明和输入。`MissingLocal` 会拦住部署；CI 跳过私有输入不能代替现场验证。`hostPath` 按 `k3s.pod` 组追溯 `persist`、`local[].to`、`k3s.hostPath` 和类型表的固定目标；无 `kind` 的基础路径例外。客户端解析不等于服务端 schema 验证。
2. `kits images --verify` 核对本机 containerd。缺镜像时默认按范围构建后复查。单模块构建不会补 `g41k3s/reconciler:local`；缺它时在部署机运行 `./k3s/host/g41-image-build.sh`（无参数），再预检。已有 tag 不证明包含刚改的代码。
3. 全量：`kits content`、`kits api-src` 生成 `dist/g41-content.yaml`、`dist/g41-api-src.yaml`，从 `kits/home/webroot/` 复制到 `.wr/` 下的目标目录，应用两份 ConfigMap，再 应用 CRD、RBAC、nginx-main 与 `./g41.sh kits reconcile`。单模块跳过共享步骤，直接触发定向 Job。多步操作不是事务，失败时先查已写入的资源。
4. `./g41.sh kits status blc --cluster` 对照声明和集群。CR phase 是最近协调时的观测；滚动中可能为 `Degraded`。另查 `kubectl -n g41 rollout status deployment/blc`、实际端点与 `./g41.sh kits health`。必要时 `./g41.sh kits reconcile blc` 重新观测，这条命令会写入，不是查询。`kits health` 还检查启用 Deployment 的就绪；未就绪即失败。确需接受长期未就绪时，把 Deployment 名逐行写进 `state/health-allow-degraded`，体检仍会显示豁免数量。

本地全量部署在协调后再次发布内容，等待挂载投影和 API 重载确认。`kits install --dry-run` 与 `kits deploy --dry-run` 不同：前者仍可在本地生成目标包。

## CD 与私有状态

推送 `main` 触发 `.github/workflows/deploy.yml`：检查提交仍等于远端 `main`，rsync 公开文件，在部署机全量发布。旧提交被拒绝是保护。CD 不替你构建缺失镜像。`.env`、`kits/*/.local/` 另用 `./deploy-local.sh` 同步；`state/` 不随 CD 传送，启停与版本记录需在部署机管理。

CD 串行执行同提交检查、SSH 指纹核验、rsync 预演、精简备份和 `kits deploy --no-build --replace-api`，最后跑 `kits health`。换机时经独立渠道核实 `VPS_HOST_FINGERPRINT`。除核过哈希的旧 tracker Service 外，预演有删除就停。备份只收发布影响面（公开树、`state`、`dist`、`.env`、`.gx`、`.wr/G41`、`.rd` 与 7 个 ConfigMap），不再整树复制；备份前须保留文件系统 20% 空闲，失败会删掉半成品。恢复演练用 `develop/restore-drill.sh <备份目录>`。备份含私有文件，不是数据库一致性快照。

API 通过 `subPath` 挂载，ConfigMap 更新不会进入已运行容器。不带 `--replace-api` 时，源码变更会让 `kits_api_loaded` 失败；带参数时或手动 `kits replace-api` 会做缩 0→1 替换（短暂中断）。维护前确认备份、Secret 与恢复方案，完成后核对 `/data/home/modules`、三语与短链。`--no-apply` 不改回退记录。

## 常见问题

- **页面没变**：`kits content` 只生成文件。全量发布后核对 `g41-content`、Pod 挂载和实际 `/data/tiles`；必要时用 `./g41.sh kits reload` 重载内容。API 源码变更还需确认运行的进程已重新加载。`RELOAD_SECRET` 必须已配置（`.env` 与 `g41-env`），缺失时 API 以 503 拒绝重载；更新 Secret 后需重建 API Pod 才注入新环境变量。
- **想停一个模块**：`kits disable <m>`（`kits uninstall` 同义）拒绝核心、共享 Pod 和仍被依赖的模块。禁用撤回站点与内容，独立 Deployment 缩到 0，不清持久化；`kits enable <m>` 不用旧备份覆盖新数据。启停只校验目标模块：禁用不要求目标 `.local` 存在或镜像齐全，也不被无关模块的 `.local`、镜像或 API 源码漂移拦住；启用要求目标 `.local` 齐全，并只核对目标所在 Pod 组的镜像。`kits images --verify <m>` 也按 Pod 组收镜像引用。移除验收夹具会清理它的 `state/disabled/<m>` 残留；`kits rollback` 没有可回退记录时明确报错。`kits enable <m> --with-deps` 先启用被禁用的依赖；`kits disable <m> --cascade [--dry-run]` 按逆依赖顺序连带处理并先校验保护规则。`kits health` 的第 7 项查本地状态一致性（孤儿禁用/版本标记、版本与镜像标签、夹具标记）；`kits persist list|restore|prune` 管理 `.persist` 快照（restore 需先禁用模块）。 `kits enable <m> --with-deps` / `kits disable <m> --cascade [--dry-run]` 会先对整个闭包预检，再一次性改全部标记、只做一次协调与内容发布；发布失败会回滚本次标记；若协调已成功，还会补一次补偿协调把集群拉回。状态变更与部署结果记入 `state/lifecycle.jsonl`，`kits status` 显示最近变更与未确认项。所有状态变更共用 `state/deploy.lock`（与部署互斥）。
- **回退**：`kits upgrade <m> --to <版本>` 写 `state/versions/<m>.history`（在线时也写 `.prev`）。`kits rollback <m> [<版本>]` 默认回上一版，也可指定历史里记录过的版本；独立自建镜像走在线回滚，内容模块或 `--no-apply` 只改元数据声明，不恢复历史源码或数据。`kits history <m>` 查看记录。
- **查状态**：`./g41.sh kits ui`，`/` 搜索，回车确认，Esc 取消或清过滤，`p` 切换排序，`r` 刷新，`q` 退出。非交互用 `./g41.sh kits ui --once`。面板显示本地 enabled/disabled 状态，详情还给出该状态与 CR 的非 Ready 原因。`kits reconcile --plan` 只读展示将 apply/prune 的差异；最近协调摘要写在 `state/reconcile.status.json`，`kits status` 末尾显示。 `kits status --json` 输出统一只读快照；`kits reconcile --plan` 只读展示将 apply/prune 的差异并写 `state/reconcile.plan.json`，不覆盖 `state/reconcile.status.json`（apply 的状态），`kits status` 分别显示最近协调与最近预演。`kits health` 第 7 项审计依赖闭包一致、共享 Pod 禁用保护、孤儿 `.persist` 与协调状态文件；第 6 项会报出已不匹配任何未就绪工作负载的健康豁免。

`kits upgrade --no-apply` 仍会写 `info.json`、自建镜像引用与 `history`（不写 `.prev`）。在线升级与回滚只支持独立自建镜像、拒绝共享 Pod；内容模块回滚自动按元数据；回滚不重建，需事先保有旧镜像。
