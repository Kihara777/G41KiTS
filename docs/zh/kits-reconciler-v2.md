# KITS reconciler v2（k3s）

中文 | [English](../en/kits-reconciler-v2.md) | [日本語](../ja/kits-reconciler-v2.md) | [偽中国語](../pcn/kits-reconciler-v2.md)

这是按需运行的 Job，不是持续监听的控制器。操作见[部署手册](deploy-playbook.md)。

## 一、CRD `Module`

`kits.g41.moe/v1alpha1`，命名空间 `g41`，短名 `mod`。下例只列协调器实际管理的字段，不是全部可选 schema。

```yaml
apiVersion: kits.g41.moe/v1alpha1
kind: Module
metadata: { name: test-both, namespace: g41 }
spec: { version: "0.1.0", kind: both }
status:
  observedGeneration: 1
  phase: Ready
  conditions:
    - { type: Ready, status: "True", reason: Ready, message: "test-both: Ready", lastTransitionTime: "2026-12-09T20:00:00Z" }
```

只有声明 `kind` 的模块写 CR。`spec.version/kind` 与 `status` 均由 Job 写入。全量只清理带 `app.kubernetes.io/managed-by=kits-reconciler` 标签且已不在期望清单里的孤儿 CR，不代替工作负载清理。

## 二、RBAC

`kits-reconciler` ServiceAccount 的 RoleBinding 限定在 `g41`。下表列授权，不代表每次都使用。没有 secrets、nodes、namespaces、clusterroles 或 CRD 的集群权限。

| Resource | Verbs |
|---|---|
| `modules` | get/list/watch/create/update/patch/delete |
| `modules/status` | get/update/patch |
| `configmaps`, `services` | get/list/create/update/patch/delete |
| `deployments` | get/list/watch/create/update/patch/delete |
| `pods` | get/list/watch |
| `events` | create/patch |

## 三、输入与挂载

`kits reconcile` 启动 `g41k3s/reconciler:local`，在 `/opt/g41` 执行 `node develop/reconcile.mjs --apply`（`--plan` 只读预演）。hostPath 有两个：只读 `/opt/g41` 与可写 `/opt/g41/state`（挂到 `/status`，apply 经 `KITS_STATUS_FILE` 写 `reconcile.status.json`，`--plan` 经 `KITS_PLAN_FILE` 写 `reconcile.plan.json`）。脚本、模块、`.local/` 与 `state/` 来自部署机副本，不从 Git 拉取。Job 验证 CLI 传入的脚本摘要；不是整棵仓库的签名。

## 四、输出

`kits deploy` 的宿主步骤用 `kits content`、`kits api-src` 生成并应用 `g41-content`、`g41-api-src`。全量 Job 写 `nginx-conf-{zones,upstreams,servers,locations}`、工作负载和模块 CR。单模块 `kits reconcile <m>` 传 `--only <m>`，只写同名独立 Deployment、可选同名 Service 以及该模块 CR，不改共享资源、不清理其他 CR。apply 把结果摘要写入 `state/reconcile.status.json`（mode/ok/blocked/degraded/pruned 等），`--plan` 写入 `state/reconcile.plan.json`（含 planned，不覆盖 apply 状态）；`kits status` 分别显示最近协调与最近预演；`kits reconcile --plan` 以只读方式列出将 apply/prune 的差异，不改集群。

`MissingLocal` 或冲突可能在写入前就失败，旧 CR 不一定变化。phase 是最近一次协调观测：禁用为 `Disabled`，无工作负载的启用模块可为 `Ready`；工作负载查 Deployment 的 generation 与更新、可用、就绪副本数，未满足时为 `Degraded`；condition message 写出具体差距（Deployment 不存在、observedGeneration 或 updated/ready/available 不符），差距变化会重新 patch。不等待应用端点，不证明页面生效。全量协调对本次新建、变更或从 `Ready` 回退的工作负载未就绪返回非零；存量未就绪只警告，不阻塞其他模块。

## 五、验收场景

只在隔离副本使用 `kits fixture list`、`kits fixture create <name>`、`kits fixture remove <name>`。逐项记录正反结果：

- `test_content`：全量发布后查内容键和 `/data/tiles`；单模块部署必须拒绝。
- `test_service`：核对 Deployment、Service 和路由；镜像缺失时 `kits deploy --dry-run` 不得通过。
- `test_both`：同时核对内容、服务和持久化；缺失 `.local/hello.txt` 时 `kits validate test_both` 必须失败。

## 六、实现语言

Node.js。离线 `--render` 写本地预览，不能代替 Job 的 `--apply` 或线上验证。
