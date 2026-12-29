# モジュール開発ガイド（v2）

[中文](../zh/kits-module-guide.md) | [English](../en/kits-module-guide.md) | 日本語 | [偽中国語](../pcn/kits-module-guide.md)

**本ファイルがモジュール標準の唯一の出処**（`docs/zh/kits-module-guide.md`）。
`kits-spec-v2.md` は系統仕様、`kits-reconciler-v2.md` は reconciler 仕様、`kits-contract-audit.md` は監査記録。

新しいモジュールを書くときはこれに従う。各項目は実装側のチェックに対応している。

## 1. ディレクトリ構成

```
kits/<m>/
├── info.json          # 必須
├── tile.json          # 任意：ホームタイル（content: tile）
├── app.json           # 任意：アプリ一覧（content: app）
├── link.json          # 任意：短縮リンク（content: link）
├── i18n/              # 任意：翻訳（content: i18n）
├── data/              # 任意：静的データ（content: data）
├── site/              # 任意：nginx 断片（zone/upstream/server/location.conf）
├── k3s/               # 任意：Deployment/Service（kind=service/both では必須）
├── Dockerfile         # 任意：イメージビルド（compose=file）
└── .local/            # 任意：デプロイ専用（gitignore 対象）
```

**ディレクトリが仕様**。reconciler はこの木だけを読み、中央の一覧は持たない。

## 2. 命名

| 接頭辞 | 用途 | 例 |
|---|---|---|
| `tile_*` | ホームタイルのみ | `tile_friends` |
| `link_*` | 短縮リンクのみ | `link_vscode` |
| 素の名前 | サービスを持つモジュール | `aria2`、`hako` |
| `test_*` | 受け入れ用フィクスチャ | `test_both` |

モジュール名は K8s のオブジェクト名の一部になる（CR 名は `_` を `-` に置換）。

## 3. `kind` の選び方

| kind | 意味 |
|---|---|
| `content` | 内容のみ（tile/app/link/i18n/data）、workload なし |
| `service` | workload のみ |
| `both` | 内容 + workload |
| `site-only` | nginx 断片のみ |
| `inject` | テンプレート注入（blc のユーザーテンプレート） |
| `kind` 省略 | CR のない基礎・迂回部品（nginx/home/redis/hy2） |

`core` は `kind` の値として無効。CR 作成は宣言に従う。例えば dns は基礎サービスだが現在の宣言は `both`。単独での有効・無効には別途制限がある。`kits validate` は `site-only` に `site/*.conf` または非空の `site.layout`、`inject` に実在する `inject.from` ディレクトリと `inject.configmap` を要求する。内容側は `tile.json`/`app.json`/`link.json` の項目と種別、参照する三言語 `i18n` キー、短縮リンクの一意性、古い表記の印も検査する。

## 4. `info.json` の v2 フィールド

```json
{
  "name": "Friends",
  "desc": "Friend links tile — sites I exchange mutual links with",
  "depends": ["home"],
  "compose": "none",
  "kind": "content",
  "content": ["tile", "i18n"]
}
```

- **`content`**：このモジュールが提供する内容の型。`kits content` と `kits validate` が読む。
  宣言が無ければ内容は無い（ファイルがあっても）。
- **`site`**：断片は `site/` から推定。`prefix` は nginx のファイル名接頭辞
  （既定 999、home は 0）。`stage: "draft"` は nginx に入れない。
- **`k3s`**：`pod` は同じ Pod にまとめるグループ名。同じ Pod でコンテナ名が重複すると
  調整が止まる。
- **`local`**：不足時は `MissingLocal` で適用停止。`{"file":"config.ini","to":"config.ini"}` の `to` は persist 以下の相対パス（`..` 不可）で、`persist` 宣言時のみ使える。宣言は複写ではないため hostPath の実体も確認する。
- **`persist`**：文字列（`.ad`）またはオブジェクト。`.name` 形のディレクトリ名のみ許可し、`survive` は存在すれば真偽値。`kits disable` は元の場所に残す。`kits enable` は旧バックアップで新しいデータを上書きしない。
- **`depends`**：導入順に使う。`requires` は reconcile 順のみで、存在するモジュールを指すか検証される。
- **`docker`**：旧 compose の略称。構築は[配備手順](deploy-playbook.md)参照。
- **`provides`**：削除済み。型の台帳は `kits/types.json`。

## 5. `.local` と persist の境界

- `.local/` は非公開入力で git 対象外。`.local/site/*.conf` はサイトの ConfigMap に入るため秘密情報を置かない。
- `persist.dir` は実行時データ。無効化しても消さない。
- どちらもコミットしない；`.gitignore` の `.*/` が `kits/<m>/.local/` と `kits/<m>/.persist/` を既に覆う。

## 6. 新しいモジュールの最小受け入れ

```bash
# 隔離したテスト用コピーで ./g41.sh kits fixture list で例を確認
node develop/check-types.mjs          # 0 であること
./g41.sh kits validate <m>            # 0 であること（kubectl があれば k3s/*.yaml を解析）
./g41.sh kits verify <m>              # タイルの翻訳キーも検査
./g41.sh kits install <m>             # デプロイ機：検証 → ビルド → 内容 → reconcile
kubectl get module <m-with-hyphens> -n g41   # 直近の観測。ワークロードと接続先も別途確認
# 4. 日常操作と読み取り専用スナップショット
./g41.sh kits status --json            # 統一スナップショット（status / ui / Web で共通）
./g41.sh kits history <m>              # 更新・切り戻し履歴（state/versions/<m>.history）
./g41.sh kits enable <m> --with-deps   # 不足している依存を先に有効化。調整・公開は 1 回
./g41.sh kits disable <m> --cascade [--dry-run]  # 逆依存の閉包を事前検査し保護規則を適用
./g41.sh kits persist list|restore|prune ...   # persist スナップショット管理
./g41.sh kits reconcile --plan         # 読み取り専用の予行（state/reconcile.plan.json を書く）
```

状態とロック：すべての状態変更（deploy / 単体・一括 enable/disable / upgrade/rollback / persist restore/prune）は `state/deploy.lock` を共有する。一括切替は全対象を事前検査してからマーカーを一度に書き換え、調整と内容公開を 1 回だけ実行する。失敗時は今回のマーカーを戻し、調整が既に成功していた場合は補償調整を 1 回実行する。状態変更と配備結果は `state/lifecycle.jsonl` に記録され、`kits status` / `--json` / `ui` が最新変更と未確認項目を表示する。`kits health` 7/7 は `module-state audit` を実行し、依存閉包の一貫性、共有 Pod の無効化保護、孤児 `.persist`、調整状態ファイルの構造を検査する。6/7 は未就緒ワークロードに一致しなくなった健康免除を報告する。

## 7. やってはいけないこと

- モジュールの Deployment/Service を手で `kubectl apply` しない（全体配備や調整と競合）。
- `provides` を `info.json` に戻さない。
- CR を手動追加せず、`kind=core` も宣言しない。
- メインサイトの入口を奪う `server_name` を `site/` に置かない（`stage: draft` を除く）。
- 配備スクリプトが host ディレクトリをコンテナユーザーに事前 chown するのを当てにしない——hostPath は root 所有で作られる。書き込み可能な hostPath を持つ非 root イメージ（filebrowser など）はマニフェストの initContainer で所有者を直す（`kits/dsh-relay`、`kits/hako` を参照）。
