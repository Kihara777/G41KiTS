# KITS 模組系統 v2（k3s・偽中国語版）

[中文](../zh/kits-spec-v2.md) | [English](../en/kits-spec-v2.md) | [日本語](../ja/kits-spec-v2.md) | 偽中国語

以下為現行動作。[旧監査](kits-contract-audit.md)不可代替本版検収。

## 一・目標

`kits/<m>/` 宣言部品。配備機 `state/disabled/<m>` 記録無効化意図。部品、workload、CR 非一対一。禁止迂回 CLI 直接変更集団。

## 二・階層

基礎層 nginx、home、redis/API、dns、証明書。hy2 迂回経路。共用部品目録規範、CR 作成依 `kind`（dns 現為 `both`）。無 `kind` 非無 workload。

## 三・模組接口

字段参照[開発指南](kits-module-guide.md)。`depends` 用於 `kits install`、`requires` 規定調整順。`kits validate` 拒否依存欠落、循環、不正内容宣言。共有群一部品提供全 Deployment、同群其余各提供個別清単。非自動合併複数 Deployment。

## 四・五本管道

| # | 入力 | 産物 | 消費者 |
|---|---|---|---|
| 1 | `content` 文件（tile/app/link/i18n/data） | ConfigMap `g41-content` + `_map.json` | redis loader → Redis → 前端 |
| 2 | API 源码 | ConfigMap `g41-api-src` | redis Pod `/app/server.js` |
| 3 | 影像 | containerd `g41k3s/<模組>:<版本>` | Deployment |
| 4 | `k3s/` 清単 | Deployment / Service | 集群 |
| 5 | `site/` 四段 | ConfigMap `nginx-conf-{zones,upstreams,servers,locations}` | nginx |

第 5 本次追加：**単一来歴从 `.gx` 改 `kits/<m>/site/`**。鍵名既存形 `<prefix>-<module>.<ext>` 踏襲。

## 五・生命周期

初回 `./g41.sh init k3s` 調整宿主與段階配備、再実行可能中断服務。另実行 `./g41.sh kits core-ready`、検査 cert-manager、TLS Secret、redis/dns/nginx/hy2 Deployment 與主頁応答。非全部業務検証。

`kits deploy <m>` 與 `kits reconcile <m>` 只処理独立 workload 與対象 CR。内容、站点、API、webroot 要全体配備。`kits install` 亦変更共有資源。参照[配備手順](deploy-playbook.md)。

`kits disable`（同義 `kits uninstall`）拒否 core、共有 Pod 與仍有逆依存之部品。許可時撤回站点與内容、独立 Deployment 縮小至 0、原地保留対象、私有入力與資料。`kits enable` 再調整、不以旧備份上書新資料。 `kits enable <m> --with-deps` / `kits disable <m> --cascade [--dry-run]` 先全閉包預検、再一次改全部標記、只做一次調整與内容公開；公開失敗回滾本次標記，若調整已成功則補一次補償調整。状態変更・配備結果記入 `state/lifecycle.jsonl`；全部状態変更共用 `state/deploy.lock`。単体切替失敗保持期待状態。

`kits upgrade <m> --to <v>` 記録 `state/versions/<m>.history`（線上時亦書 `.prev`）。`kits rollback <m> [<v>] [--no-apply]` 既定回直前版、亦可指定記録版；独立自建影像線上復帰、内容部品或 `--no-apply` 只改元資料宣言、不復元原稿與資料。`kits history <m>` 表示記録。

## 六・状態台帳（CRD `Module`）

`kits status` 読取目録與 `state/disabled/<m>`（`STATE` 列表示 enabled/disabled）、`kits status --cluster` 追加集団観測、非 Ready 之 Module 行 phase 後附 condition message（如 `Degraded` 之具体差）。`kubectl -n g41 get modules` 之 phase 為最近調整時記録、非常時監視。参照[調整器](kits-reconciler-v2.md)。最近調整結果書於 `state/reconcile.status.json`（`kits status` 末尾表示摘要）、`kits reconcile --plan` 只読展示将 apply/prune 之差。 `kits status --json` 輸出統一既読快照（與 `kits ui`、Web `/data/home/modules` 同源）。apply 書 `state/reconcile.status.json`，`kits reconcile --plan` 書 `state/reconcile.plan.json` 且不覆写 apply 状態；`kits status` 分別表示最近調整與最近預演。`kits health` 本地審計含依存閉包一致、共有 Pod 禁用保護、孤児 `.persist` 與調整状態文件結構，並報告失効健康豁免。

## 七・core 包

基礎資源分布於 `k3s/base/`、`k3s/crd/`、`k3s/rbac/` 與各部品 `k3s/`。home 供給内容與 webroot、非独立 Deployment。

## 八・検収場景

限隔離副本使用 `kits fixture list`、`kits fixture create test_both`、`kits validate test_both`、`kits fixture remove test_both`。其余雛形 `test_content` 與 `test_service`。本地削除非集団清掃。另実測内容、複製数與接続先。

移除必要 `.kits-fixture` 所有印、退避至 `state/fixtures/`。

## 九・移行：`k8s` → `k3s`（完了）

| 旧 | 新 | 結果 |
|---|---|---|
| `kits/*/k8s/` | `kits/*/k3s/` | 改名済 |
| `k8s.pod` | `k3s.pod` | 改名済 |
| `G41_BACKEND=k8s` | `G41_BACKEND=k3s` | 改名済 |
| `docs/*/k8s-migration.md` | `k3s-migration.md` | 改名済 |
| 影像前缀 `g41k8s/` | `g41k3s/` | 改名済 |

`kubectl` 不動——Kubernetes 的 CLI、非劇離混用。API group `*.k8s.io` 保留（上游物）。

## 十・現行選択

四個站点 ConfigMap、必要時起動 Job、非常駐。
