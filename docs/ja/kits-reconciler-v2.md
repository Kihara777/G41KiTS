# KITS reconciler v2（k3s）— 日本語

[中文](../zh/kits-reconciler-v2.md) | [English](../en/kits-reconciler-v2.md) | 日本語 | [偽中国語](../pcn/kits-reconciler-v2.md)

必要時に実行する Job であり常時監視ではない。[配備手順](deploy-playbook.md)参照。

## 1. CRD `Module`

`kits.g41.moe/v1alpha1`、名前空間 `g41`、短縮名 `mod`。以下は Job が管理する項目例で、スキーマ全体ではない。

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

`kind` を宣言した対象のみ CR を作る。Job が `spec.version/kind` と `status` を書く。全体調整では `app.kubernetes.io/managed-by=kits-reconciler` の付いた孤立 CR のみ削除し、ワークロードの削除は代行しない。

## 2. RBAC

`kits-reconciler` ServiceAccount の RoleBinding は `g41` に限定。下記は許可で、毎回の操作ではない。secrets、nodes、namespaces、clusterroles、CRD の権限はない。

| Resource | Verbs |
|---|---|
| `modules` | get/list/watch/create/update/patch/delete |
| `modules/status` | get/update/patch |
| `configmaps`, `services` | get/list/create/update/patch/delete |
| `deployments` | get/list/watch/create/update/patch/delete |
| `pods` | get/list/watch |
| `events` | create/patch |

## 3. 入力とマウント

`kits reconcile` は `g41k3s/reconciler:local` で `/opt/g41` 内の `node develop/reconcile.mjs --apply` を実行（`--plan` は読取専用の予行）。hostPath は読取専用 `/opt/g41` と書込可能 `/opt/g41/state`（`/status` に掛け、apply は `KITS_STATUS_FILE` で `reconcile.status.json`、`--plan` は `KITS_PLAN_FILE` で `reconcile.plan.json` を書く）の二つ。スクリプト・モジュール・`.local/`・`state/` は配備機から読み、Git から取得しない。CLI が渡すスクリプトのダイジェストを確認するがリポジトリ全体の署名ではない。

## 4. 出力

`kits deploy` のホスト側で `kits content` と `kits api-src` により `g41-content`、`g41-api-src` を生成・適用。全体 Job は `nginx-conf-{zones,upstreams,servers,locations}`、ワークロード、CR を書く。`kits reconcile <m>` は `--only <m>` を渡し、同名の独立 Deployment、任意の同名 Service、対象 CR のみを書く。共有資源の変更や他 CR の削除はしない。apply は結果概要を `state/reconcile.status.json`（mode/ok/blocked/degraded/pruned など）に書き、`--plan` は `state/reconcile.plan.json`（planned を含み apply 状態を上書きしない）に書く。`kits status` は直近の調整と直近の予行を別々に表示し、`kits reconcile --plan` はクラスタを変えずに apply/prune の差異を読取専用で示す。

`MissingLocal` や競合では書込前に止まり、古い CR が残り得る。phase は観測値。無効時は `Disabled`。ワークロードなしなら有効時 `Ready` になり得る。Deployment は世代と更新・利用可能・準備済みの各レプリカ数を確認し、不足時は `Degraded`。condition message に具体的な不足（Deployment 不在、observedGeneration や updated/ready/available の不一致）を書き、不足が変化すれば再 patch する。接続先の応答やページ反映は保証しない。全体調整は、今回作成・変更したワークロードや `Ready` から後退したワークロードが未準備なら非零。既存の `Degraded` は警告のみで、他のモジュールを阻まない。

## 5. 受け入れシナリオ

隔離したコピーでのみ `kits fixture list`、`kits fixture create <name>`、`kits fixture remove <name>` を使い、正常・異常双方を記録する：

- `test_content`：全体配備後にキーと `/data/tiles` を確認。単体配備は拒否。
- `test_service`：Deployment、Service、経路を確認。不足イメージで `kits deploy --dry-run` は失敗。
- `test_both`：内容・サービス・永続化を確認。`.local/hello.txt` 欠落時は `kits validate test_both` が失敗。

## 6. 実装言語

Node.js。オフラインの `--render` はローカル出力で、Job の `--apply` や実機検証の代わりではない。
