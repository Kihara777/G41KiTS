# 模組開発指南（v2・偽中国語版）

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

**目録即仕様**。reconciler 此木読取、中央一覧持。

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
| `inject` | template 注入（blc 用户 template） |
| `core` | `init` 導入、模組 lifecycle 外 |

**core 及 bypass 模組 Module CR 作**：`kind` 無、reconciler 飛（`if (!mod.kind) continue`）。`kits disable` 触。

## 四・`info.json` v2 字段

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

- **`content`**：此模組提供内容型。`kits content` 及 `kits validate` 読。宣言無時内容無（file 存在）。
- **`site`**：断片 `site/` 推測。`prefix` nginx file 名接頭辞（既定 999、home 0）。`stage: "draft"` nginx 不入。
- **`k3s`**：`pod` 同 Pod 集約群名。同 Pod 容器名重複時 phase `Degraded` 成。
- **`local`**：配置専用入力。**欠落時 `MissingLocal` 成、workload 適用。**
- **`persist`**：文字列（`.ad`）又 object。`kits disable` rsync（差分）`kits/<m>/.persist/` 退避、`kits enable` 戻。
- **`depends`**：導入順使用。`requires` reconcile 順専用、存在模組指先検証。
- **`docker`**：`service` / `container`（2 文字略称、compose 時代遺物；`kits build` 仍読）。
- **`provides`**：削除済。型台帳 `kits/types.json`。

## 五・.local 与 persist 境界

- `.local/` 是**入力**：部署者私有、gitignore、不入 ConfigMap、不入影像。
- `persist.dir` 是**実行時資料**：disable 退避、enable 復元、**不削**。
- 両方不提交；`.gitignore` の `.*/` 已覆 `kits/<m>/.local/` 与 `kits/<m>/.persist/`。

## 六・新模組最小受入

```bash
node develop/check-types.mjs          # 0 成
./g41.sh kits validate <m>            # 0 成（kubectl 存在時 k3s/*.yaml 解析）
./g41.sh kits install <m>             # 配置機：検証 → 構築 → 内容 → reconcile
kubectl get module <m-with-hyphens> -n g41   # phase Ready
```

## 七・行禁止事項

- 模組 Deployment/Service 手 `kubectl apply` 行（書手 reconciler 専一）。
- `provides`  `info.json` 戻。
- `kind=core` 模組 Module CR 作。
- 主 site 入口奪 `server_name` `site/` 置（`stage: draft` 除）。
