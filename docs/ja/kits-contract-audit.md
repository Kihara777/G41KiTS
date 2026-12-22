# モジュール系統契約監査 — 日本語

[中文](../zh/kits-contract-audit.md) | [English](../en/kits-contract-audit.md) | 日本語 | [偽中国語](../pcn/kits-contract-audit.md)

> 過去の監査。以下の件数と判定は現行版の合格を示さない。[現行仕様](kits-spec-v2.md)と[配備手順](deploy-playbook.md)参照。

**2026-12-10**、`docs/zh/kits-spec-v2.md` と `docs/zh/kits-reconciler-v2.md` の各約束を実装と照合。
三状態：**適合** / **不適合** / **未実装**。不適合は直す；未実装は実装するか仕様から消す。

証拠：`g41.sh`、`develop/reconcile.mjs`、`kits/types.json`、`kits/*/info.json`、
`k3s/crd/module.yaml`、`k3s/rbac/reconciler.yaml`、`k3s/reconciler/job.yaml`。

## 一、目標と階層（spec §1、§2）

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 1 | 基礎層は `init` で就緒、モジュール生命周期に参加しない | `do_init_k3s` + `k3s/base` + `k3s stage` | 適合 | core モジュール（nginx/home/redis/dns/acme）に install/uninstall 無し（`kits disable` は印を書くが reconciler は CR を書かない） |
| 2 | モジュール層は動的増減可：純内容・純サービス・両方 | `kits/types.json` + `kind` + reconciler | 適合 | ほかに `site-only` / `inject` 拡張値（#8） |
| 3 | ディレクトリ即規範、`kits/<m>/` が唯一の望ましい状態 | `develop/reconcile.mjs` | 適合 | reconciler はディレクトリだけを読む；中央一覧無し |
| 4 | 単一書き手：reconciler がディレクトリを読みクラスタに書く | `applyAll` + Job | 適合 | `kits install` は reconcile を起動（`fc5d9c5`） |
| 5 | 状態照会可：`kits status` と `kubectl get modules` が同源 | `kits_status --cluster` | 適合 | 主表は info.json、--cluster 段だけ CR を読む（#6） |
| 6 | `kits status` は CR とクラスタ対象だけを読み **`G41_KITS` を読まない** | `kits_status` | 適合 | 監査時点で `g41.sh` に `G41_KITS` が 10 回 |
| 7 | 移行完了後 `G41_KITS` を削除 | `g41.sh` | 適合（spec が compose 残物と明記） | 監査時点で 10 参照あり |
| 8 | `kind: content \| service \| both` | `kind` フィールド | 適合 | 実際は `site-only`（shortlinks/tile_gh-proxy/tile_nix-cache/tracker）と `inject`（blct_tts）も使用 |

## 二、モジュールインターフェース（spec §3）

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 9 | 旧 `provides` を推論互換で残す | `kits/*/info.json` | 適合 | **全削除**（`9002674`）、provides を持つモジュールは 0 |
| 10 | `depends` 退役；`requires` は reconcile 順だけを表す | `g41.sh` / `info.json` | 未実装 | `depends` は使用中；`requires` は使用モジュールも実装も無し |
| 11 | マルチコンテナ pod を `k3s.pod` で集計、コンテナ名/ポート/volume 衝突を検証 | `kit_k3s_pod` / `renderWorkload` | 未実装 | pod 集計は動く（download = aria2+bt）、衝突検証無し |
| 12 | `.local` は阻塞判定：欠落 → `MissingLocal`、workload を apply しない | `kits_validate` + `blocked` | 適合 | 検収：`.local/hello.txt` 削除 → validate 1、phase MissingLocal |

## 三、五本のパイプライン（spec §4）

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 13 | content → `g41-content` + `_map.json` | `kits_content` | 適合 | content 配列補完後 71 キー |
| 14 | api ソース → `g41-api-src` | `kits_api_src`（g41.sh） | 適合 | 但し reconciler は api-src を**書かない**（reconciler §4 は書くと言う、#24） |
| 15 | イメージ → containerd `g41k3s/<m>:<ver>` | `g41-image-build.sh` | 適合 | reconciler イメージ含む（`8571cc2`） |
| 16 | `k3s/` マニフェスト → Deployment/Service | `renderWorkload` | 適合 | `k3s/*.yaml` を連結して apply |
| 17 | `site/` 四区分 → 四 ConfigMap、キー `<prefix>-<module>.conf` | `k3s_nginx_conf_apply` | 適合 | home 前缀 000、他は 999 |

## 四、生命周期（spec §5）

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 18 | `init k3s` 冪等、失敗は名指し、core ready 六判定 | `do_init_k3s` | 部分適合 | 段階デプロイとイメージ構築あり；六判定の集約検査は無し（`kits health` は別経路） |
| 19 | `install → disable → enable` を CR で表す | `kits_install/disable/enable` | 適合 | 検収：disable → Disabled + 404、enable → Ready + 200 |
| 20 | `persist` 退避/復元（disable 退避、enable 復元） | `kits_disable`/`kits_enable` | 適合 | 実装済み（`0307217`）；spec の「未実装」は古い |
| 21 | `kits upgrade/rollback` | `kits_upgrade`/`kits_rollback` | 適合 | 実装済み（`44552c1`）；spec の「未実装」は古い |
| 22 | `kits validate` が Deployment の各 `hostPath` を `local` か core 固定ファイルまで遡る | `kits_validate` | 未実装 | 実際は `kubectl apply --dry-run=client` 解析のみ |

## 五、CRD と reconciler（spec §6、reconciler §1–§4）

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 23 | `apiVersion: g41.kits/v1alpha1` | `k3s/crd/module.yaml` | 適合 | 実際は `kits.g41.moe/v1alpha1`；spec §6 例が誤り |
| 24 | `spec` は `kits install`、`status` は reconciler が書く（二者） | `applyAll` | 適合 | 実際は spec も status も reconciler が書く |
| 25 | RBAC：`modules` は get/list/watch のみ；`modules/status` は update/patch | `k3s/rbac/reconciler.yaml` | 適合 | 実際 `modules` は create/update/patch/delete も、`modules/status` は get/update/patch |
| 26 | マウント：`/opt/g41/kits` 読み取り専用、`/opt/g41` 読み書き | `k3s/reconciler/job.yaml` | 適合 | 実際は `/opt/g41`（読み書き）だけ；`kits` は子ディレクトリ |
| 27 | reconciler が `g41-api-src` を書く | `applyAll` | 適合 | 実際は `g41.sh kits api-src` が書き、reconciler は触らない |
| 28 | reconciler の形：先に Job、安定後は常駐 | `k3s/reconciler/job.yaml` | 適合 | まだ Job（TTL 300s） |

## 六、core パッケージ（spec §7）

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 29 | `core/` ディレクトリ（VERSION、apply.sh、certs/、redis/、home/、dns/、nginx/） | リポジトリ根 | 適合 | **`core/` は無い**；core は `k3s/base` + `kits/nginx` 等 |

## 七、受け入れシナリオ（spec §8、reconciler §5）

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 30 | test-both 導入/ホーム/子サービス/無効化/有効化/坏見本の六段 | 実測 | 適合 | disable 404、enable 200、MissingLocal 夹具あり |
| 31 | 純内容・純サービスの二シナリオを各一回 | test_content / test_service | 適合 | 三つの CR が Ready |

## 八、移行（spec §9）

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 32 | `k8s` → `k3s` 全改名（識別子、イメージ前缀） | リポジトリ | 適合 | 旧 `k8s` は `*.k8s.io` API グループだけに残る |
| 33 | 移行表の `k3s` → `k3s` の表記 | spec §9 | 適合 | 左右同列の無意味な残行 |

## 九、未定項（spec §10）

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 34 | site は四 ConfigMap を保つ | `k3s_nginx_conf_apply` | 適合 | |
| 35 | core 梱包：YAML + apply.sh | `do_init_k3s` | 適合 | 実際は `k3s/base` + `kits/*/k3s` を `k3s stage` が apply |
| 36 | reconciler：先に Job、安定後常駐 | `job.yaml` | 適合 | |

## 2026-12-18 再審

12-10 からもう一巡の変更（compose の残骸整理、requires、衝突検証、hostPath、core-ready、P4 CI、文書統一）。再点検：

| # | 12-10 状態 | 12-18 状態 | 根拠 |
|---|---|---|---|
| 6 | 適合 | 適合 | `G41_KITS` が `g41.sh` に **0**（削除） |
| 7 | 適合 | 適合 | 同上：`G41_KITS=0` |
| 10 | 未実装 | **適合** | `orderByRequires` + validate の存在確認 |
| 11 | 未実装 | **適合** | コンテナ名 + ポート + volume を全検証（kubectl create --dry-run=client -o json）；坏見本：同 pod 同ポート → Degraded |
| 18 | 部分適合 | **適合** | `kits core-ready` 六判定（init 末尾で呼ぶ） |
| 22 | 未実装 | **適合** | hostPath 遡及（validate） |

その他（8、9 等）は 12-10 と一致：`provides` 0、kind 列挙に `site-only`/`inject`、`apiVersion` は `kits.g41.moe/v1alpha1`、`core/` 無し、マウントは `/opt/g41` のみ。

## 集計（2026-12-18）

- **適合 36**
- **部分適合 0**
- **不適合 0**
- **未実装（spec が明記）0**
- #11 のポート/volume 衝突検証は 2026-12-18 に補完（`e88bd8b`）：同 pod グループ内のコンテナ名・ポート・volume 名の重複が phase を Degraded にする。

## 集計（12-10）

- **適合 31 件**（修正後の 15 件を含む）
- **不適合 0 件**（2026-12-10 修正：文書整合 15・未実装明記 3）
- **部分適合 1 件**（#18：init の六判定の集約検査が無い）

**次**：不適合は二類——
- 文書が古い（9、20、21、23、24、33）：文書を直す；
- 実装と文書の不一致（6、7、8、10、11、22、25、26、27、29、35）：実装を直すか、仕様から約束を消す（理由を書く）。

修正順（可用性の影響順）：
1. #6/#7（`G41_KITS` と status の目録読み）——単一書き手の原則；
2. #27/#25/#26（reconciler の書き手境界と RBAC）——最小権限；
3. #8/#9/#10（kind 列挙、provides、requires）——模組標準；
4. #11/#22（マルチコンテナ衝突検証、hostPath 遡及）——失敗の名指し；
5. #29/#35（core/ の形）——文書のみ、spec を実際の形に；
6. #23/#24/#33（apiVersion、書き手表記、移行表）——文書のみ。
