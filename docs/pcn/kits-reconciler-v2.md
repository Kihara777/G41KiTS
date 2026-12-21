# KITS reconciler v2（k3s・偽中国語版）

**状態：実装済（2026-12-21 再審）。** 字段与目録直接用 `k3s` 名。

## 一・CRD `Module`

- group：`kits.g41.moe`（既定）
- version：`v1alpha1`、scope：`Namespaced`（`g41`）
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

**書分**：`spec` 与 `status` 都由 reconciler 書——「目録 → 集群」唯一書者；`kits install/disable/enable` 只写 `state/disabled/<m>` 并起動一次 reconcile Job。`applyAll` 末尾 **prune**：非当前 report 的 Module 直接削除。

## 二・RBAC

ServiceAccount `kits-reconciler`（`g41`）、RoleBinding 限 `g41`：

| 資源 | 動詞 | 用途 |
|---|---|---|
| `modules.kits.g41.moe` | get/list/watch/create/update/patch/delete | 読 spec、写 spec/status、prune 孤児 |
| `modules.kits.g41.moe/status` | update/patch | 写 status |
| `configmaps` | get/list/create/update/patch/delete | content / site / api-src |
| `deployments` | get/list/create/update/patch/delete | workload |
| `services` | get/list/create/update/patch/delete | workload |
| `pods` | get/list/watch | 待 ready |
| `events` | create/patch | reconcile 失敗報告 |

**不与**：`secrets`、`nodes`、`namespaces`、`clusterroles`、`customresourcedefinitions`。

## 三・入力与掛載

reconciler Pod（最初検収用 Job）掛 hostPath：

| 宿主 | 容器 | 権限 |
|---|---|---|
| `/opt/g41` | `/opt/g41` | 読み書き（倉庫副本、persist、`.local` 配置）；`kits/` 子目録 |

**入力誰同期**：`/opt/g41/kits` 是部署機的倉庫副本、`deploy-local.sh` / rsync 推送——reconciler **不从 git 引**。VPS `/root/G41KiTS` 非 git 倉；変只是「部署機文件来自 rsync、非 `git pull`」。

## 四・出力

| 産物 | 書者 | 消費者 |
|---|---|---|
| `g41-content` | reconciler | redis loader |
| `nginx-conf-{zones,upstreams,servers,locations}` | reconciler | nginx |
| `g41-api-src` | `g41.sh kits api-src`（**reconciler 不書**） | redis Pod |
| Deployment / Service | reconciler | 集群 |
| `Module.status` | reconciler | `kits status`、`kubectl get modules` |

reconcile 順固定：**検証 `.local` → content → site → workload → 待 ready → 写 status**。任一步失敗、phase 落 `MissingLocal` 或 `Degraded`、以降不実行。

## 五・検収場景

三場景都能**失敗**——各带坏見本。

### 5.1 純内容 `test-content`

| 段階 | 判定 |
|---|---|
| 安装 | `Module` phase=Ready；`g41-content` 出現 `tile.test-content` 与 `i18n.test-content.{zh,en,ja}` |
| 主頁 | `/` 200；`/data/tiles` 200 含 `test-content` |
| 禁用 | phase=Disabled；鍵消失 |
| 有効 | 鍵戻；phase=Ready |
| 坏見本 | 削 `i18n/zh.json` 一鍵 → `kits validate` 失敗、不写 CR |

### 5.2 純服務 `test-service`

| 段階 | 判定 |
|---|---|
| 安装 | phase=Ready；Deployment 1/1；Service 存在；`nginx -T` 有 `<prefix>-test-service.conf` |
| 訪問 | `curl -kI https://<domain>/<path>` 200、非 404/502 |
| 禁用 | Deployment/Service 削；`nginx-conf-*` 鍵消失；curl 404 |
| 有効 | 200 戻 |
| 坏見本 | 影像 tag 無 → apply 前 `kits images --verify` exit 1、**不 apply** |

### 5.3 両方 `test-both`

| 段階 | 判定 |
|---|---|
| 安装 | phase=Ready；内容鍵在；Deployment 1/1；site 鍵在；主頁与子路径都可訪問 |
| 禁用 | 定義/派生撤回；persist 在 `kits/test-both/.persist/` |
| 有効 | persist 復元；phase=Ready |
| 坏見本 | 削 `.local` 必需文件 → phase=MissingLocal、**不 apply workload** |

（検収夹具 test_* 2026-12-21 生産削除済；本節歴史記録。）

## 六・実装言語

既定 **Node.js**：倉庫有 Node 生態系（home、redis API、lodge）、reconciler 再利用 `kits content` 目録解析与 `types.json` 読取。Go 版更「云原生」但多一条工具链；不選。
