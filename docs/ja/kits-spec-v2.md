# モジュール系統仕様（v2）— 日本語

[中文](../zh/kits-spec-v2.md) | [English](../en/kits-spec-v2.md) | 日本語 | [偽中国語](../pcn/kits-spec-v2.md)

現行の動作を示す。[過去の監査](kits-contract-audit.md)は今回の検収の代わりにならない。

## 1. 目標

`kits/<m>/` がモジュールを宣言し、配備機の `state/disabled/<m>` が無効化の意図を記録する。モジュール、ワークロード、CR は一対一ではない。CLI を介さずにクラスタを書き換えない。

## 2. 階層

基礎層は nginx、home、redis/API、dns、証明書。hy2 は迂回経路。通常のモジュールと同じ構成で、CR 作成は `kind` に従う（dns は現在 `both`）。`kind` がなくてもワークロードはあり得る。

## 3. モジュールインターフェース

項目は[開発ガイド](kits-module-guide.md)参照。`depends` は `kits install` の依存処理、`requires` は調整順を指定する。`kits validate` が依存の欠落・循環や不正な内容宣言を拒否する。共有グループでは一つが Deployment 全体を、他のメンバーが個別のマニフェストを提供する。複数 Deployment は自動結合されない。

## 4. 五本のパイプライン

| # | 入力 | 産物 | 消費者 |
|---|---|---|---|
| 1 | `content` ファイル（tile/app/link/i18n/data） | ConfigMap `g41-content` + `_map.json` | redis loader → Redis → フロント |
| 2 | API ソース | ConfigMap `g41-api-src` | redis Pod `/app/server.js` |
| 3 | イメージ | containerd `g41k3s/<module>:<version>` | Deployment |
| 4 | `k3s/` マニフェスト | Deployment / Service | クラスタ |
| 5 | `site/` 四区分 | ConfigMap `nginx-conf-{zones,upstreams,servers,locations}` | nginx |

第 5 本は今回追加：**単一来源を `.gx` から `kits/<m>/site/` へ**。
キー名は既存形 `<prefix>-<module>.<ext>` を踏襲し、フロント/nginx 側を変えなくて済むようにする。

---

## 5. 生命周期

初回の `./g41.sh init k3s` はホスト調整と段階配備を行い、再実行でサービスが中断し得る。`./g41.sh kits core-ready` を別途実行し、cert-manager、TLS Secret、redis/dns/nginx/hy2 Deployment、ホーム応答を確認する。業務全体の検証ではない。

`kits deploy <m>` と `kits reconcile <m>` は独立ワークロードと対象 CR のみ。内容、サイト、API、webroot は全体配備が必要。`kits install` も共有資源を扱う。[配備手順](deploy-playbook.md)参照。

`kits disable`（`kits uninstall` と同義）は core、共有 Pod、逆依存のある対象を拒否。他はサイトと内容を撤回し、独立 Deployment を 0 に縮小。オブジェクト、非公開入力、元のデータは残す。`kits enable` は旧バックアップで上書きせず再調整。 `kits enable <m> --with-deps` / `kits disable <m> --cascade [--dry-run]` は閉包全体を事前検査し、全マーカーを一度に変更して調整と内容公開を 1 回だけ実行する。公開失敗時は今回のマーカーを戻し、調整が既に成功していれば補償調整を 1 回実行する。状態変更・配備結果は `state/lifecycle.jsonl` に記録し、すべての状態変更は `state/deploy.lock` を共有する。単体切替の失敗は期待状態を保持する。

`kits upgrade <m> --to <v>` は `state/versions/<m>.history`（オンライン時は `.prev` も）を書く。`kits rollback <m> [<v>] [--no-apply]` は既定で直前版、記録済み版も指定可。独立自前イメージはオンライン、内容モジュールや `--no-apply` はメタデータだけ変更。ソースやデータは戻らない。`kits history <m>` で履歴表示。

## 6. 状態台帳（CRD `Module`）

`kits status` はディレクトリと `state/disabled/<m>` を読み（`STATE` 列は enabled/disabled）、`kits status --cluster` はクラスタの観測を追加し、Ready でない Module 行の phase の後に condition message（`Degraded` の具体的な不足など）を付ける。`kubectl -n g41 get modules` の phase は直近の調整時の値で常時監視ではない。[調整器](kits-reconciler-v2.md)参照。直近の調整結果は `state/reconcile.status.json` に書かれ（`kits status` の末尾に概要）、`kits reconcile --plan` は書き込まずに apply/prune の差異を示す。 `kits status --json` は統一した読み取り専用スナップショットを出力する（`kits ui` と Web `/data/home/modules` で共通）。apply は `state/reconcile.status.json` に書き、`kits reconcile --plan` は `state/reconcile.plan.json` に書いて apply 状態を上書きしない。`kits status` は両方を表示する。`kits health` のローカル監査は依存閉包の一貫性、共有 Pod の無効化保護、孤児 `.persist`、調整状態ファイル構造を検査し、失効した健康免除を報告する。

## 7. core パッケージ

基礎資源は `k3s/base/`、`k3s/crd/`、`k3s/rbac/` と各モジュールの `k3s/` に分かれる。home は内容と webroot を供給し、独立 Deployment ではない。

## 8. 受け入れシナリオ

隔離したコピーでのみ `kits fixture list`、`kits fixture create test_both`、`kits validate test_both`、`kits fixture remove test_both` を使う。他は `test_content`、`test_service`。ローカル削除はクラスタの掃除ではない。内容・レプリカ・接続先も実測する。

削除には `.kits-fixture` の所有印が必要で、`state/fixtures/` に退避する。

## 9. 移行：`k8s` → `k3s`（完了）

| 旧 | 新 | 結果 |
|---|---|---|
| `kits/*/k8s/` | `kits/*/k3s/` | 改名済み |
| `k8s.pod` | `k3s.pod` | 改名済み |
| `G41_BACKEND=k8s` | `G41_BACKEND=k3s` | 改名済み（旧値は読まない） |
| `docs/*/k8s-migration.md` | `k3s-migration.md` | 改名済み |
| イメージ前缀 `g41k8s/` | `g41k3s/` | 改名済み |

`kubectl` は動かさない——Kubernetes の CLI であり、キーワードの混同ではない。
API グループの `*.k8s.io` リテラルは残す（上流のもの）。

---

## 10. 現行の選択

サイトは四つの ConfigMap。常駐ではなく必要時に Job を起動。
