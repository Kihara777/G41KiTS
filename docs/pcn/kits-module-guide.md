# 模組開発指南（v2・偽中国語版）

[中文](../zh/kits-module-guide.md) | [English](../en/kits-module-guide.md) | [日本語](../ja/kits-module-guide.md) | 偽中国語

新模組作成時、此指南従。各規則実装側検査対応。

## 一・目録構造

```
kits/<m>/
├── info.json          # 必須
├── tile.json          # 任意：自宅磁貼（content: tile）
├── app.json           # 任意：応用一覧（content: app）
├── link.json          # 任意：短鏈接（content: link）
├── i18n/              # 任意：翻訳（content: i18n）
├── data/              # 任意：静的資料（content: data）
├── site/              # 任意：nginx 断片（zone/upstream/server/location.conf）
├── k3s/               # 任意：Deployment/Service（kind=service/both 時必須）
├── Dockerfile         # 任意：影像構築（compose=file）
└── .local/            # 任意：配置専用（gitignore 対象）
```

**目録即仕様**。reconciler 読取此木、無中央一覧。

## 二・命名

| 接頭辞 | 用途 | 例 |
|---|---|---|
| `tile_*` | 自宅磁貼専用 | `tile_friends` |
| `link_*` | 短鏈接専用 | `link_vscode` |
| 裸名 | 服務持模組 | `aria2`、`hako` |
| `test_*` | 受入用 fixture | `test_both` |

模組名 K8s 対象名一部成（CR 名 `_` → `-` 置換）。

## 三・`kind` 選択

| kind | 意味 |
|---|---|
| `content` | 内容専用（tile/app/link/i18n/data）、workload 無 |
| `service` | workload 専用 |
| `both` | 内容 + workload |
| `site-only` | nginx 断片専用 |
| `inject` | template 注入（blc 利用者 template） |
| 省略 `kind` | 無 CR 基礎・迂回部品（nginx/home/redis/hy2） |

`core` 非合法 `kind`。CR 作成依宣言。dns 雖基礎服務、現宣言 `both`。単独啓停另有保護。`kits validate` 亦要求 `site-only` 有 `site/*.conf` 或非空 `site.layout`、`inject` 有存在之 `inject.from` 目録與 `inject.configmap`。内容亦検査 `tile.json`/`app.json`/`link.json` 字段與類、参照三語 `i18n` 鍵、短鏈接唯一與過時標記。

## 四・`info.json` v2 字段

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

- **`content`**：此模組提供内容型。`kits content` 及 `kits validate` 読。宣言無時内容無（file 存在）。
- **`site`**：断片 `site/` 推測。`prefix` nginx file 名接頭辞（既定 999、home 0）。`stage: "draft"` nginx 不入。
- **`k3s`**：`pod` 同 Pod 集約群名。同 Pod 容器名重複時阻止調整。
- **`local`**：欠落時 `MissingLocal`、不適用 workload。`{"file":"config.ini","to":"config.ini"}` 之 `to` 為 persist 内相対経路（無 `..`）、且無 `persist` 宣言時不得有 `to`。宣言非複写、要確認 hostPath 実体。
- **`persist`**：文字列（`.ad`）又 object；只受 `.name` 形目録名，`survive` 若有須為布林。`kits disable` 原地保留、`kits enable` 不以旧備份上書新資料。
- **`depends`**：導入順使用。`requires` reconcile 順専用、存在模組指先検証。
- **`docker`**：旧 compose 略称。構築参照[配備手順](deploy-playbook.md)。
- **`provides`**：削除済。型台帳 `kits/types.json`。

## 五・.local 与 persist 境界

- `.local/` 私有入力。`.local/site/*.conf` 可入站点 ConfigMap、禁止秘密情報。
- `persist.dir` 実行時資料、無効化不削除。
- 両方不提交；`.gitignore` 之 `.*/` 覆蓋 `kits/<m>/.local/` 與 `kits/<m>/.persist/`。

## 六・新模組最小受入

```bash
# 隔離環境事例一覧 ./g41.sh kits fixture list
node develop/check-types.mjs          # 0 成
./g41.sh kits validate <m>            # 0 成（kubectl 存在時 k3s/*.yaml 解析）
./g41.sh kits verify <m>              # 磁貼翻訳鍵検査
./g41.sh kits install <m>             # 配置機：検証 → 構築 → 内容 → reconcile
kubectl get module <m-with-hyphens> -n g41   # 最近観測、另確認 workload 與接続先
# 4. 日常操作與只読快照
./g41.sh kits status --json            # 統一既読快照（status / ui / Web 同源）
./g41.sh kits history <m>              # 昇降歴史（state/versions/<m>.history）
./g41.sh kits enable <m> --with-deps   # 先有効化欠落依存；一次調整與公開
./g41.sh kits disable <m> --cascade [--dry-run]  # 逆依存閉包預検與保護
./g41.sh kits persist list|restore|prune ...   # persist 快照管理
./g41.sh kits reconcile --plan         # 只読預演（書 state/reconcile.plan.json）
```

状態與 lock：全部状態変更（deploy / 単体或一括 enable/disable / upgrade/rollback / persist restore/prune）共用 `state/deploy.lock`。一括切替先全量預検、再一次改標記、一次調整與内容公開；失敗時回滾本次標記，若調整已成功則再補一次補償調整。状態変更與配備結果記入 `state/lifecycle.jsonl`、`kits status` / `--json` / `ui` 表示最近変更與未確認項。`kits health` 7/7 実行 `module-state audit`：依存閉包一致、共有 Pod 禁用保護、孤児 `.persist`、調整状態文件結構；6/7 報告不再匹配未就緒 workload 之健康豁免。

## 七・行禁止事項

- 禁止手動 `kubectl apply` 部品 Deployment/Service、回避全体配備與調整競合。
- 禁止復活 `info.json` 之 `provides`。
- 禁止手動作成 CR 又宣言 `kind=core`。
- 禁止配置奪主站入口之 `server_name`（`stage: draft` 例外）。
- 禁止依頼配備手順預先 chown 宿主目録給容器 user——hostPath 由 root 建出為常態；掛可書 hostPath 之非 root 鏡像（filebrowser 等）須於清単 initContainer 修所有者（参照 `kits/dsh-relay`、`kits/hako`）。
