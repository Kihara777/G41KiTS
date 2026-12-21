# モジュール開発ガイド（v2）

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
| `core` | `init` が導入。モジュールライフサイクルの外 |

**core と bypass は Module CR を作らない**：`kind` が無く、reconciler は飛ばす
（`if (!mod.kind) continue`）。`kits disable` も触れない。

## 4. `info.json` の v2 フィールド

```json
{
  "name": "tile_friends",
  "version": "1.0.0",
  "kind": "content",
  "depends": ["home", "nginx"],
  "content": ["tile", "i18n"],
  "site": { "layout": ["locations"], "prefix": 999, "stage": "live" },
  "k3s": { "pod": "download", "containers": ["aria2"], "services": ["aria2"] },
  "local": [{ "file": "config.ini", "target": ".lc/" }],
  "persist": { "dir": ".lc/", "survive": true }
}
```

- **`content`**：このモジュールが提供する内容の型。`kits content` と `kits validate` が読む。
  宣言が無ければ内容は無い（ファイルがあっても）。
- **`site`**：断片は `site/` から推定。`prefix` は nginx のファイル名接頭辞
  （既定 999、home は 0）。`stage: "draft"` は nginx に入れない。
- **`k3s`**：`pod` は同じ Pod にまとめるグループ名。同じ Pod でコンテナ名が重複すると
  phase が `Degraded` になる。
- **`local`**：デプロイ専用の入力。**欠けると `MissingLocal` になり workload は適用されない。**
- **`persist`**：文字列（`.ad`）またはオブジェクト。`kits disable` が rsync（差分）で
  `kits/<m>/.persist/` に退避し、`kits enable` が戻す。
- **`depends`**：導入順に使う。`requires` は reconcile 順のみで、存在するモジュールを指すか検証される。
- **`docker`**：`service` / `container`（2 文字略称、compose 時代の遺物；`kits build` が今も読む）。
- **`provides`**：削除済み。型の台帳は `kits/types.json`。

## 5. `.local` と persist の境界

- `.local/` は**入力**：デプロイ者私有、gitignore、ConfigMap にもイメージにも入らない。
- `persist.dir` は**実行時データ**：disable で退避、enable で復元、**消さない**。
- どちらもコミットしない；`.gitignore` の `.*/` が `kits/<m>/.local/` と `kits/<m>/.persist/` を既に覆う。

## 6. 新しいモジュールの最小受け入れ

```bash
node develop/check-types.mjs          # 0 であること
./g41.sh kits validate <m>            # 0 であること（kubectl があれば k3s/*.yaml を解析）
./g41.sh kits install <m>             # デプロイ機：検証 → ビルド → 内容 → reconcile
kubectl get module <m-with-hyphens> -n g41   # phase が Ready
```

## 7. やってはいけないこと

- モジュールの Deployment/Service を手で `kubectl apply` しない（書き手は reconciler のみ）。
- `provides` を `info.json` に戻さない。
- `kind=core` のモジュールに Module CR を作らない。
- メインサイトの入口を奪う `server_name` を `site/` に置かない（`stage: draft` を除く）。
