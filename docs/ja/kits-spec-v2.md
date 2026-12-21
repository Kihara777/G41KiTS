# モジュール系統仕様（v2）— 日本語

> 中国語版が正本：[kits-spec-v2.md](../zh/kits-spec-v2.md)。
> 本ページは全文翻訳；章構成とコマンドは中国語版と揃える。

**状態：実装済み（2026-12-21 再審：契約監査 36/36 適合）。**

キーワードは一貫して **k3s**：叙述・文書・コード識別子ともこれを使う。旧名 `k8s` は §9 の移行表にだけ残る。

---

## 1. 目標

1. **基礎層固定**：nginx + 基礎 nginx.conf、home、redis、dns、証明書は `init` で準備済み、モジュール生命周期に参加しない。
2. **モジュール層は動的**：純内容・純サービス・両方とも、同じディレクトリ規範で表現する。
3. **ディレクトリ即規範**：`kits/<m>/` が唯一の望ましい状態。インストール一覧を手で持たない。
4. **単一書き手**：reconciler がディレクトリを読み、突き合わせ、クラスタに書く。人が直接 `kubectl apply` しない。
5. **状態は照会可能**：各モジュールに CRD status があり、`kits status` と `kubectl get modules` が同じものを読む。

**非目標**：nginx/home/redis/dns/cert-manager の書き換え；Helm の導入；モジュール作者にコードを書かせること。

---

## 2. 階層

| 層 | 内容 | 生命周期 |
|---|---|---|
| **core** | nginx（基礎 conf）、home（homete）、redis（+ API）、dns、cert-manager/`g41-tls` | `init k3s` で一括。install/uninstall 無し；`kits disable` は触れない |
| **module** | タイル、アプリ、短縮リンク、子サービス（hako/aria2/bt/tracker/blc/dsh-relay/ajar…） | reconcile が管理 |
| **bypass** | hy2（hostNetwork、独自 UDP 443） | init が保証；モジュール系統は**常にスキップ**；mihomo が依存 |

core と module の接点は二つだけ：

1. nginx の四つの include ディレクトリ（`conf.d/{zones,upstreams,servers,locations}`）；
2. Redis のキー空間（`data:` / `i18n:`）。

---

## 3. モジュールインターフェース

`kits/<m>/info.json`（v2 フィールド；`provides` は削除済み、型表は `kits/types.json`）：

```json
{
  "name": "blc",
  "version": "1.2.3",
  "kind": "content | service | both | site-only | inject",
  "content": ["tile", "app", "link", "i18n", "data"],
  "site": { "layout": ["locations"] },
  "k3s": { "pod": "download", "containers": ["aria2"], "services": ["aria2"] },
  "local":  [{ "file": "config.ini", "target": ".lc/" }],
  "persist": { "dir": ".lc/", "survive": true },
  "requires": ["other-module"]
}
```

- `kind` は明示宣言；`content` / `site` / `k3s` は必要に応じて現れる。
- **マルチコンテナ pod**：同じグループのモジュールは `k3s.pod` を共有。グループ内の一モジュールが Deployment（全コンテナを含む）を出し、他は自分の `containers` と `services` だけを宣言。reconcile はグループ単位で集計；**コンテナ名/ポート/volume の衝突検証は実装済み**（重複 → `Degraded`）。
- **`.local`**：デプロイ者の私有入力。git にも ConfigMap にもイメージにも入らない。`target` は persist ディレクトリ内の相対パス。
- `depends` は**インストール順に引き続き使う**（`kits install` は依存を先に導入）；`requires` は**実装済み**（reconcile のトポロジ順、validate が存在を確認）。

---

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

### init

```
g41.sh init k3s
  ├─ ホスト層：k3s 導入、tmpfs-kine、ホスト調律
  └─ k3s 層：k3s/base + kits/<core> の k3s マニフェスト（`k3s stage` が apply）
       ↓
     core ready（六つの判定）
       ↓
     exit 0、「core 就緒、モジュールを導入可能」と表示
```

- **冪等**：再実行は欠けを補うだけ、既に就緒の core を作り直さない。
- **失敗は名指し**：いずれかの ready 判定が通らなければ非零で返し、どれか言う。
- core ready 判定：cert-manager 1/1 + `g41-tls` に `tls.crt`/`tls.key`；redis 1/1 + `ping=PONG`；home 1/1 + `/` 200；dns 1/1；nginx 1/1 + `/` 200；hy2 1/1。

### install / disable / enable

```
kits install <m>   → .local 検証 → イメージ構築 → content/api-src 更新 → reconcile 起動
kits reconcile     → Job が develop/reconcile.mjs --apply を実行：
                      content/site/workload を描画 → apply → Module CR と status を書く
kits disable <m>   → state/disabled/<m> を書く → reconcile；site と workload を撤回、phase=Disabled
kits enable <m>    → state/disabled/<m> を消す → reconcile；site/workload を復元、phase=Ready
kits uninstall <m> → kits disable の別名（v2：アンインストールは無効化、オブジェクトは残す）
```

**phase の値**：`Pending` / `Ready` / `MissingLocal` / `Degraded` / `Disabled`（CRD 参照）。
`Ready` は「有効かつ就緒を観測」；**独立した `Enabled` は無い**。

**アンインストールは削除ではなく無効化。** モジュールディレクトリと CR は残る；撤回されるのは reconciler が描画した
site と workload。`kits uninstall` は `kits disable` の別名で、オブジェクト削除も persist 消去もしない。

**persist のバックアップ/復元は実装済み**：`kits disable` が `kits/<m>/.persist/` へ退避、`kits enable` が戻す。

`kits upgrade` / `kits rollback` は実装済み（`--to <ver>`、`--no-apply`）。

### .local は阻塞判定

`local` で宣言したファイルの欠落・読めない・空 → モジュール phase は `MissingLocal`、**workload を apply しない**、「モジュール / ファイル / 対象」を報告する。
`kits validate` は `kubectl apply --dry-run=client` で `k3s/*.yaml` を解析（構文/schema エラーを apply 前に止める）；
**`hostPath` を `local` 宣言まで遡る検査は実装済み**（validate）。

---

## 6. 状態台帳（CRD `Module`）

```yaml
apiVersion: kits.g41.moe/v1alpha1
kind: Module
metadata: { name: ajar, namespace: g41 }
spec:
  version: v0.1.0
  kind: both
  content: [...]
  site: [...]
  workload: { pod: ajar, services: [ajar] }
  local: [...]
status:
  phase: Pending | Ready | MissingLocal | Degraded | Disabled
  conditions: [...]
  observedGeneration: 3
  contentKeys: [...]
  workloadRefs: [...]
```

- `kits status` の主表は `kits/*/info.json`（ディレクトリの事実）を読み、`--cluster` 段は CR と Deployment を読む；
  **`G41_KITS` は読まない**。
- `G41_KITS` は **compose 経路**の記帳（`kits add` は退役）；v2 は依存しない。
- CRD の `spec` と `status` は**ともに入植者（reconciler）が書く**——「ディレクトリ → クラスタ」の唯一の書き手；
  `kits install/disable/enable` は `state/disabled/<m>` を書き、reconcile Job を一回起動するだけ。

---

## 7. core パッケージ

**実際の形**：独立した `core/` ディレクトリは無い。core は二つからなる：

- `k3s/base/`：cert-manager、reloader、Namespace などクラスタ級リソース；
- `kits/<core>/k3s/`：nginx、home、redis、dns の Deployment/Service。`k3s stage` がモジュールマニフェストと一緒に apply。

core の境界：`init k3s` が就緒を保証する；彼らは **`kind` を持たない**（reconciler は Module CR を書かない）、
`kits disable` は触れない。`home` は最小内容（基礎 i18n / data.home.*）を持ち、空 core でもホームページが開ける；
タイル/アプリ/リンクはすべてモジュールが追記する。

---

## 8. 受け入れシナリオ

最初の受け入れモジュール：**両方**（`test-both`）。

| 段階 | 判定 |
|---|---|
| 導入 | `Module` phase=Ready；`g41-content` に約束キー；`nginx-conf-locations` に `<prefix>-test-both.conf`；Deployment 1/1；`kubectl get svc` にある |
| ホーム | `/` 200；`/data/tiles` 200 で test-both の項目を含む |
| 子サービス | `nginx -T` にその location がある；そのパスへの curl が 404 でない |
| 無効化 | CR phase=Disabled；workload/site/内容キー撤回；persist は `kits/test-both/.persist/` |
| 再有効化 | persist 復元；phase が Ready に戻る |
| 失敗見本 | 必須 `.local` ファイルを削除 → phase=MissingLocal、workload は apply されない |

三シナリオとも通って初めて「モジュール系統が使える」と言う。純内容・純サービスの二つは test-both の後で各一回走らせる。

---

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

## 10. 未定項（実装を阻塞しない、まず既定に従う）

1. **site 正規化**：四つの ConfigMap を保つ（既定）か、一つの `nginx-conf` か？四つの方が reload 粒度は細かい。
2. **core 梱包**：`k3s/base` + `kits/<core>/k3s`（実際に採用した形、§7 参照）。
3. **reconciler の形**：Deployment（常駐）か Job（手動/定期）か？最初の受け入れは Job；安定後に常駐。
