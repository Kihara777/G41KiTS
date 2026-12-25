# KITS reconciler v2（k3s・偽中国語版）

[中文](../zh/kits-reconciler-v2.md) | [English](../en/kits-reconciler-v2.md) | [日本語](../ja/kits-reconciler-v2.md) | 偽中国語

必要時起動 Job、非常時監視。参照[配備手順](deploy-playbook.md)。

## 一・CRD `Module`

`kits.g41.moe/v1alpha1`、名称空間 `g41`、短名 `mod`。下例只示 Job 管理字段、非全部 schema。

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

只為宣言 `kind` 之部品作成 CR。Job 書込 `spec.version/kind` 與 `status`。全体調整只削除標記 `app.kubernetes.io/managed-by=kits-reconciler` 之孤立 CR、不代行 workload 清掃。

## 二・RBAC

`kits-reconciler` ServiceAccount 之 RoleBinding 限 `g41`。下表為授権、非毎回操作。無 secrets、nodes、namespaces、clusterroles、CRD 権限。

| Resource | Verbs |
|---|---|
| `modules` | get/list/watch/create/update/patch/delete |
| `modules/status` | get/update/patch |
| `configmaps`, `services` | get/list/create/update/patch/delete |
| `deployments` | get/list/watch/create/update/patch/delete |
| `pods` | get/list/watch |
| `events` | create/patch |

## 三・入力与掛載

`kits reconcile` 起動 `g41k3s/reconciler:local`、於 `/opt/g41` 実行 `node develop/reconcile.mjs --apply`（`--plan` 為読取専用預演）。hostPath 有二：読取専用 `/opt/g41` 與可書 `/opt/g41/state`（掛於 `/status`、apply 経 `KITS_STATUS_FILE` 書 `reconcile.status.json`、`--plan` 経 `KITS_PLAN_FILE` 書 `reconcile.plan.json`）。脚本、部品、`.local/` 與 `state/` 来自配備機副本、非 Git 取得。Job 核対 CLI 提供之脚本摘要、非倉庫全体署名。

## 四・出力

`kits deploy` 宿主側以 `kits content` 與 `kits api-src` 生成適用 `g41-content`、`g41-api-src`。全体 Job 書込 `nginx-conf-{zones,upstreams,servers,locations}`、workload 與 CR。`kits reconcile <m>` 伝入 `--only <m>`、只書込同名独立 Deployment、任意同名 Service 與対象 CR。不改共有資源、不削他 CR。apply 書結果摘要於 `state/reconcile.status.json`（mode/ok/blocked/degraded/pruned 等），`--plan` 書 `state/reconcile.plan.json`（含 planned、不覆写 apply 状態）；`kits status` 分別表示最近調整與最近預演；`kits reconcile --plan` 只読列出将 apply/prune 之差、不改集群。

`MissingLocal` 又競合可能書込前停止、旧 CR 不変。phase 最近観測：無効時 `Disabled`、有効且無 workload 可為 `Ready`。有 workload 時確認 Deployment 世代、更新・利用可能・準備済複製数、不足時 `Degraded`；condition message 書具体差（Deployment 不在、observedGeneration 或 updated/ready/available 不合），差変即再 patch。不保証端点応答與頁面反映。全体調整、今回作成・変更又 `Ready` 後退 workload 未準備者返非零。既存 `Degraded` 只警告、不阻他 module。

## 五・検収場景

限隔離副本使用 `kits fixture list`、`kits fixture create <name>`、`kits fixture remove <name>`。分別記録正反結果：

- `test_content`：全体配備後確認内容鍵與 `/data/tiles`。単体配備必須拒否。
- `test_service`：核対 Deployment、Service 與経路。影像欠落時 `kits deploy --dry-run` 必須失敗。
- `test_both`：核対内容、服務與永続資料。`.local/hello.txt` 欠落時 `kits validate test_both` 必須失敗。

## 六・実装言語

Node.js。離線 `--render` 只書込本地予覧、非 Job `--apply` 又現地検証。
