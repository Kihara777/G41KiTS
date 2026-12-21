# KITS reconciler v2（k3s）— 日本語

> 中国語版が正本：[kits-reconciler-v2.md](../zh/kits-reconciler-v2.md)。
> 本ページは全文翻訳；章構成とコマンドは中国語版と揃える。

**状態：実装済み（2026-12-21 再審）。** フィールドとディレクトリは `k3s` 名をそのまま使う。

## 1. CRD `Module`

- group：`kits.g41.moe`（既定；変更可）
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

**書き分け**：`spec` と `status` はともに入植者（reconciler）が書く——「ディレクトリ → クラスタ」の唯一の書き手；
`kits install/disable/enable` は `state/disabled/<m>` マーカーを書き、reconcile Job を一回起動するだけ。
`applyAll` の末尾は **prune**：現在の report に無い Module（旧アンダースコア名、退役）を直接削除——
この段が無いと「リポジトリのファイルを消した」と「クラスタにまだ残る」が kubectl で同じに見える。

## 2. RBAC

ServiceAccount `kits-reconciler`（`g41`）、RoleBinding は `g41` に限定：

| 資源 | 動詞 | 用途 |
|---|---|---|
| `modules.kits.g41.moe` | get/list/watch/create/update/patch/delete | spec 読み、spec/status 書き、孤児 prune |
| `modules.kits.g41.moe/status` | update/patch | status 書き |
| `configmaps` | get/list/create/update/patch/delete | content / site / api-src |
| `deployments` | get/list/create/update/patch/delete | workload |
| `services` | get/list/create/update/patch/delete | workload |
| `pods` | get/list/watch | ready 待ち |
| `events` | create/patch | reconcile 失敗の報告 |

**与えない**：`secrets`、`nodes`、`namespaces`、`clusterroles`、`customresourcedefinitions`。
reconciler は Secret を読む必要が無い；証明書は cert-manager が管理し、`.local` はホストディレクトリからだけ読む。

## 3. 入力とマウント

reconciler の Pod（最初の受け入れは Job）は hostPath を 2 つマウントする：

| ホスト | コンテナ | 権限 |
|---|---|---|
| `/opt/g41` | `/opt/g41` | 読み書き（リポジトリ副本、persist、`.local` 配置）；`kits/` はその子ディレクトリ |
| `/opt/g41` | `/opt/g41` | 読み書き（persist、`.local` 配置） |

**入力を誰が同期するか**：`/opt/g41/kits` はデプロイ機上のリポジトリ副本で、`deploy-local.sh` / rsync が押す——
reconciler は **git から引かない**。VPS の `/root/G41KiTS` は git リポジトリではない（HANDOFF 1.1）；それは変わらない；
変わるのは「デプロイ機のファイルがどこから来るか」だけ：rsync から、`git pull` からではない。

## 4. 出力

| 産物 | 書く者 | 消費者 |
|---|---|---|
| `g41-content` | reconciler | redis loader |
| `nginx-conf-{zones,upstreams,servers,locations}` | reconciler | nginx |
| `g41-api-src` | `g41.sh kits api-src`（**reconciler は書かない**） | redis Pod |
| Deployment / Service | reconciler | クラスタ |
| `Module.status` | reconciler | `kits status`、`kubectl get modules` |

reconcile 順は固定：**`.local` 検証 → content → site → workload → ready 待ち → status 書き**。
いずれかが失敗すると `phase` は `MissingLocal` か `Degraded` に落ち、以降の段は実行しない。

## 5. 受け入れシナリオ

三シナリオとも**失敗できる**こと——それぞれ坏見本を伴う。

### 5.1 純内容 `test-content`

| 段階 | 判定 |
|---|---|
| 導入 | `Module` phase=Ready；`g41-content` に `tile.test-content` と `i18n.test-content.{zh,en,ja}` |
| ホーム | `/` 200；`/data/tiles` 200 で `test-content` の項目を含む |
| 無効化 | phase=Disabled；上記キーが `g41-content` から消える |
| 有効化 | キーが戻る；phase=Ready |
| 坏見本 | `i18n/zh.json` のキーを一つ消す → `kits validate` 失敗、CR を書かない |

### 5.2 純サービス `test-service`

| 段階 | 判定 |
|---|---|
| 導入 | phase=Ready；Deployment 1/1；Service あり；`nginx -T` に `<prefix>-test-service.conf` |
| アクセス | `curl -kI https://<domain>/<path>` が 200、404/502 でない |
| 無効化 | Deployment/Service 削除；`nginx-conf-*` からキーが消える；curl 404 |
| 有効化 | 200 に戻る |
| 坏見本 | イメージタグが無い → apply 前に `kits images --verify` が exit 1、**apply しない** |

### 5.3 両方 `test-both`

| 段階 | 判定 |
|---|---|
| 導入 | phase=Ready；内容キーあり；Deployment 1/1；site キーあり；ホームと子パスとも到達可能 |
| 無効化 | 定義/派生撤回；persist は `kits/test-both/.persist/` |
| 有効化 | persist 復元；phase=Ready |
| 坏見本 | 必須 `.local` ファイルを削除 → phase=MissingLocal、**workload を apply しない** |

（受け入れ夹具 test_* は 2026-12-21 に生産から除去した。本節は歴史記録として残す。
元夹具の `.local/hello.txt` は `develop/setup-fixtures.sh` が再構築していたが、そのスクリプトも夹具と一緒に削除した。）

## 6. 実装言語

既定 **Node.js**：リポジトリに Node 生態系（home、redis API、lodge）があり、reconciler は
`kits content` のディレクトリ解析と `types.json` の読みをそのまま再利用する。Go 版の方が「クラウドネイティブ」だが
ツールチェーンがもう一つ増える；Node 版で解けない問題に当たらない限り選ばない。
