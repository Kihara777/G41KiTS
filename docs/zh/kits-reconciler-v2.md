# KITS reconciler v2（k3s）

**状态：实现前设计。** 不向前兼容：字段与目录直接用 `k3s` 命名。

## 一、CRD `Module`

- group：`kits.g41.moe`（默认；可改）
- version：`v1alpha1`，scope：`Namespaced`（`g41`）
- 短名：`mod`

```yaml
apiVersion: kits.g41.moe/v1alpha1
kind: Module
metadata: { name: ajar, namespace: g41 }
spec:
  version: v0.1.0
  kind: content | service | both | site-only | inject
  content: [tile, i18n]
  site: { layout: [server, upstream] }
  workload:
    pod: ajar
    containers: [lodge, certs]
    services: [ajar]
  local:
    - { file: hysteria.yaml, target: .hq/ }
    - { dir: site, target: .hq/site/ }
  persist: { dir: .ajar, survive: true }
  requires: [nginx]
status:
  phase: Pending | Ready | MissingLocal | Degraded | Disabled
  observedGeneration: 3
  contentKeys: [tile.ajar, i18n.ajar.zh, ...]
  workloadRefs: [deployment/ajar, service/ajar]
  conditions:
    - { type: Ready, status: "True", reason: Ready, message: "ajar: Ready", lastTransitionTime: "2026-12-09T20:00:00Z" }
```

Printer columns：`Phase`、`Kind`、`Version`、`Age`。

**写入分工**：`spec` 与 `status` 都由 reconciler 写——它是「目录 → 集群」的唯一写者；
`kits install/disable/enable` 只写 `state/disabled/<m>` 标记并触发一次 reconcile Job。
`applyAll` 末尾还会 **prune**：不属于当前 report 的 Module（旧下划线名、已退役）直接删除——
没有这一步，「删了仓库文件」与「集群里还留着」在 kubectl 里看起来一样。

## 二、RBAC

ServiceAccount `kits-reconciler`（`g41`），RoleBinding 限定 `g41`：

| 资源 | 动词 | 用途 |
|---|---|---|
| `modules.kits.g41.moe` | get/list/watch/create/update/patch/delete | 读 spec、写 spec 与 status、prune 孤儿 |
| `modules.kits.g41.moe/status` | update/patch | 写 status |
| `configmaps` | get/list/create/update/patch/delete | content / site / api-src |
| `deployments` | get/list/create/update/patch/delete | workload |
| `services` | get/list/create/update/patch/delete | workload |
| `pods` | get/list/watch | 等 ready |
| `events` | create/patch | 报 reconcile 失败 |

**不授予**：`secrets`、`nodes`、`namespaces`、`clusterroles`、`customresourcedefinitions`。
reconciler 不需要读 Secret；证书由 cert-manager 管，`.local` 只从宿主机目录读。

## 三、输入与挂载

reconciler 的 Pod（第一个验收用 Job）挂两个 hostPath：

| 宿主机 | 容器 | 权限 |
|---|---|---|
| `/opt/g41` | `/opt/g41` | 读写（仓库副本、persist、`.local` 铺设）；`kits/` 是它的子目录 |
| `/opt/g41` | `/opt/g41` | 读写（persist、`.local` 铺设） |

**输入是谁同步的**：`/opt/g41/kits` 是部署机上的仓库副本，由 `deploy-local.sh` / rsync 推送——
reconciler **不从 git 拉**。VPS 上的 `/root/G41KiTS` 不是 git 仓（HANDOFF 1.1），这条不改变；
改变的只是「部署机上的文件从哪来」：从 rsync，不从 `git pull`。

## 四、输出

| 产物 | 由谁写 | 消费者 |
|---|---|---|
| `g41-content` | reconciler | redis loader |
| `nginx-conf-{zones,upstreams,servers,locations}` | reconciler | nginx |
| `g41-api-src` | `g41.sh kits api-src`（**reconciler 不写它**） | redis Pod |
| Deployment / Service | reconciler | 集群 |
| `Module.status` | reconciler | `kits status`、`kubectl get modules` |

reconcile 顺序固定：**校验 `.local` → content → site → workload → 等 ready → 写 status**。
任何一步失败，`phase` 落到 `MissingLocal` 或 `Degraded`，后面的步骤不再执行。

## 五、验收场景

三个场景都必须能**失败**——每个都带一个坏样本。

### 5.1 纯内容 `test-content`

| 步骤 | 判据 |
|---|---|
| 安装 | `Module` phase=Ready；`g41-content` 出现 `tile.test-content` 与 `i18n.test-content.{zh,en,ja}` |
| 主页 | `/` 200；`/data/tiles` 200 且含 `test-content` 的条目 |
| 禁用 | phase=Disabled；上述键从 `g41-content` 消失 |
| 启用 | 键回来；phase=Ready |
| 坏样本 | 删掉 `i18n/zh.json` 的一个键 → `kits validate` 失败，不写 CR |

### 5.2 纯服务 `test-service`

| 步骤 | 判据 |
|---|---|
| 安装 | phase=Ready；Deployment 1/1；Service 存在；`nginx -T` 里有 `<prefix>-test-service.conf` |
| 访问 | `curl -kI https://<domain>/<path>` 返回 200，不是 404/502 |
| 禁用 | Deployment/Service 删；`nginx-conf-*` 里该键消失；curl 404 |
| 启用 | 回到 200 |
| 坏样本 | 镜像 tag 不存在 → apply 前 `kits images --verify` 退出 1，**不 apply** |

### 5.3 两者兼有 `test-both`

| 步骤 | 判据 |
|---|---|
| 安装 | phase=Ready；内容键在；Deployment 1/1；site 键在；主页与子路径都可访问 |
| 禁用 | 定义/派生撤回；persist 在 `kits/test-both/.persist/` |
| 启用 | persist 恢复；phase=Ready |
| 坏样本 | 删掉 `.local` 必需文件 → phase=MissingLocal，**不 apply workload** |

`.local/hello.txt` 不在版本库里（`.gitignore` 的 `.*/` 命中）。clone 后先跑
`bash develop/setup-fixtures.sh` 重建基线，否则 `test_both` 一开始就是 `MissingLocal`。

## 六、实现语言

默认 **Node.js**：仓库已有 Node 生态（home、redis API、lodge），reconciler 直接复用
`kits content` 的目录解析与 `types.json` 读取。Go 版本更「云原生」，但会多一条工具链；
不选它，除非 Node 版遇到无法解决的问题。
