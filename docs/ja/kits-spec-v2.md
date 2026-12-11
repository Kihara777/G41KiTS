# モジュール系統仕様（v2）— 日本語要約

> 中国語版が正本：[kits-spec-v2.md](../zh/kits-spec-v2.md)。
> 本ページは章構成とコマンドを揃えた要約。

## 1. 目標

モジュール系統は compose 時代のホスト組み立てを置き換える。モジュールは `kits/` 下の
ディレクトリで、reconciler がその木だけを読んでクラスタに書く。中央一覧は無い。

## 2. 階層

```
g41.sh init k3s
  ├─ ホスト層：k3s 導入、tmpfs-kine、ホスト調整
  └─ k3s 層：k3s/base + kits/<core>/k3s マニフェスト（`k3s stage` が適用）
```

## 3. モジュールインタフェース

`kits/<m>/info.json`（v2 フィールド。`provides` は削除済み、型台帳は `kits/types.json`）：

```json
{
  "name": "tile_friends",
  "version": "1.0.0",
  "kind": "content",
  "depends": ["home", "nginx"],
  "content": ["tile", "i18n"],
  "site": { "layout": ["locations"], "prefix": 999 },
  "k3s": { "pod": "download", "containers": ["aria2"] },
  "local": [{ "file": "config.ini", "target": ".lc/" }],
  "persist": { "dir": ".lc/", "survive": true }
}
```

- `kind`：`content | service | both | site-only | inject | core`
- `depends` は導入順に使う。`requires` は reconcile 順のみで、存在するモジュールを指すか検証。
- `local` は配置専用。欠けると phase が `MissingLocal` になり、適用されない。

## 4. 五本のパイプライン

| パイプライン | 生産者 | 消費者 |
|---|---|---|
| 内容（tile/app/link/i18n/data） | `kits content` → `g41-content` ConfigMap | api（redis） |
| api ソース | `kits api-src` → `g41-api-src` ConfigMap | redis `server-js` ボリューム |
| サイト断片 | reconciler → `nginx-conf-*` ConfigMap | nginx |
| workload | reconciler → Deployment/Service | k3s |
| 状態 | CR `Module`（phase/conditions） | `kits status --cluster` |

## 5. ライフサイクル

```bash
./g41.sh kits install <m>      # 検証 → 構築 → 内容 → 出荷 → reconcile
./g41.sh kits disable <m>      # マーカー state/disabled/<m>；内容再生成；reconcile
./g41.sh kits enable <m>       # マーカー削除；内容再生成；reconcile
./g41.sh kits upgrade <m> --to <ver>   # info.json 変更 + 構築 + reconcile
./g41.sh kits upgrade <m> --to <ver> --no-apply   # ローカル：info.json のみ編集、CD が固定
./g41.sh kits rollback <m>     # state/versions/<m>.prev
```

`kits uninstall` は `kits disable` の別名：オブジェクト削除も persist 消去もしない。

## 6. CRD `Module`

`kits.g41.moe/v1alpha1`、namespace `g41`、短名 `mod`。
phase：`Pending | Ready | MissingLocal | Degraded | Disabled`。status は `phase`、
`observedGeneration`、`conditions`、`contentKeys`、`workloadRefs`。
`spec` と `status` は両方 reconciler が書く。`kits install/disable/enable` は
`state/disabled/<m>` を書いて reconcile Job を一度だけ起動する。

## 7. core パッケージ

`core/` ディレクトリは無い。core = `k3s/base`（cert-manager、reloader、Namespace）と
`kits/<core>/k3s/`（nginx、home、redis、dns）。core モジュールは `kind` を持たず、
Module CR も作られず、disable もできない。

## 8. 受け入れ

三段階：`test_both`（フィクスチャ）、実内容モジュール（`tile_mail`）、配置機で作って
消す使い捨てモジュール。いずれも手動 `kubectl` を使わない。

## 9. 移行

`k8s` → `k3s` は完了。`kubectl` は改名しない。`*.k8s.io` の API グループは上流。

## 10. 未定項

実装を止めない。既定値で進める。現在の一覧は中国語版を参照。
