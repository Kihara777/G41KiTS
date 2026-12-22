# 模組系統契約監査（偽中国語版）

[中文](../zh/kits-contract-audit.md) | [English](../en/kits-contract-audit.md) | [日本語](../ja/kits-contract-audit.md) | 偽中国語

> 歴史監査。以下件数與判定非現行版検収。参照[現行仕様](kits-spec-v2.md)與[配備手順](deploy-playbook.md)。

**2026-12-10**、`docs/zh/kits-spec-v2.md` 与 `docs/zh/kits-reconciler-v2.md` 各約束対実装照合。
三状態：**適合** / **不適合** / **未実装**。証拠：`g41.sh`、`develop/reconcile.mjs`、`kits/types.json`、`kits/*/info.json`、`k3s/crd/module.yaml`、`k3s/rbac/reconciler.yaml`、`k3s/reconciler/job.yaml`。

## 一・目標与階層

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 1 | 基礎層 `init` 就緒、不参加生命周期 | `do_init_k3s` + `k3s/base` | 適合 | core 無 install/uninstall |
| 2 | 模組層動態増減 | `types.json` + `kind` + reconciler | 適合 | `site-only` / `inject` 拡張値 |
| 3 | 目録即規範 | reconcile collect* | 適合 | 中央一覧無 |
| 4 | 単一書者 | `applyAll` + Job | 適合 | `kits install` 起動 reconcile |
| 5 | 状態照会可 | `kits_status --cluster` | 適合 | 主表 info.json、--cluster CR |
| 6 | `kits status` 不読 `G41_KITS` | `kits_status` | 適合 | 監査時 10 参照 |
| 7 | `G41_KITS` 削除 | `g41.sh` | 適合 | 監査時 10 参照 |
| 8 | `kind: content/service/both` | kind 字段 | 適合 | 実際 site-only/inject 使用 |

## 二・模組接口

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 9 | 旧 `provides` 残 | info.json | 適合 | 全削除（`9002674`） |
| 10 | `depends` 退役、`requires` 限順序 | g41.sh | 未実装 | 監査時 requires 実装無 |
| 11 | 多容器 pod 衝突検証 | `kit_k3s_pod` / renderWorkload | 未実装 | 監査時衝突検証無 |
| 12 | `.local` 阻塞判定 | `kits validate` + blocked | 適合 | 削除 → MissingLocal |

## 三・五本管道

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 13 | content → g41-content | `kits_content` | 適合 | 71 鍵 |
| 14 | api → g41-api-src | `kits api-src`（`kits_api_src`） | 適合 | reconciler 不書（#24） |
| 15 | 影像 → containerd | image-build.sh | 適合 | reconciler 影像含 |
| 16 | k3s/ → Deployment/Service | renderWorkload | 適合 | — |
| 17 | site/ → 四 ConfigMap | `k3s_nginx_conf_apply` | 適合 | home 前缀 000 |

## 四・生命周期

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 18 | init 冪等、失敗指名、六判定 | `do_init_k3s` + `kits health` | 部分適合 | 六判定集約検査無 |
| 19 | install/disable/enable CR | `kits install` / `kits disable` / `kits enable` | 適合 | disable 404、enable 200 |
| 20 | persist 退避/復元 | `kits_disable/enable` | 適合 | 実装済（`0307217`） |
| 21 | upgrade/rollback | `kits upgrade` / `kits rollback` | 適合 | 実装済（`44552c1`） |
| 22 | hostPath 遡及 | `kits validate` | 未実装 | 監査時限 kubectl dry-run |

## 五・CRD 与 reconciler

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 23 | apiVersion g41.kits/v1alpha1 | crd/module.yaml | 適合 | 実際 `kits.g41.moe/v1alpha1` |
| 24 | spec 由 install、status 由 reconciler | applyAll | 適合 | 実際両方 reconciler |
| 25 | RBAC 最小 | rbac/reconciler.yaml | 適合 | 実際 create/update/patch/delete 含 |
| 26 | /opt/g41/kits ro、/opt/g41 rw | job.yaml | 適合 | 実際限 /opt/g41 |
| 27 | reconciler 書 g41-api-src | applyAll | 適合 | 実際 g41.sh 書 |
| 28 | Job → 常駐 | job.yaml | 適合 | 仍為 Job |

## 六・core 包

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 29 | `core/` 目録 | 倉庫根 | 適合 | `core/` 無、`k3s/base` + `kits/*` |

## 七・検収場景

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 30 | test-both 六段 | 実測 | 適合 | disable 404、enable 200 |
| 31 | 純内容・純服務 | test_content / test_service | 適合 | 三 CR Ready |

## 八・移行

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 32 | k8s → k3s 全改名 | 倉庫 | 適合 | 只残 `*.k8s.io` |
| 33 | 移行表 k3s → k3s | spec §9 | 適合 | 無意味之残行 |

## 九・未定項

| # | 約束 | 実装 | 状態 | 備考 |
|---|---|---|---|---|
| 34 | site 四 ConfigMap | `k3s_nginx_conf_apply` | 適合 | — |
| 35 | core 梱包 YAML + apply.sh | `do_init_k3s` | 適合 | 実際 `k3s stage` |
| 36 | reconciler Job → 常駐 | job.yaml | 適合 | — |

## 2026-12-18 再審

| # | 12-10 状態 | 12-18 状態 | 根拠 |
|---|---|---|---|
| 6 | 適合 | 適合 | `G41_KITS` 0 回（削除） |
| 7 | 適合 | 適合 | 同上 |
| 10 | 未実装 | **適合** | `orderByRequires` + validate 存在確認 |
| 11 | 未実装 | **適合** | 容器名+端口+volume 全検証；坏見本 → Degraded |
| 18 | 部分適合 | **適合** | `kits core-ready` 六判定 |
| 22 | 未実装 | **適合** | hostPath 遡及 |

## 集計（2026-12-18）

- **適合 36**
- **部分適合 0**
- **不適合 0**
- **未実装 0**
- #11 端口/volume 衝突検証 2026-12-18 補完（`e88bd8b`）。

## 集計（12-10）

- **適合 31 条目**（修正後 15 条目含）
- **不適合 0 条目**（2026-12-10 修正：文書整合 15、未実装明記 3）
- **部分適合 1 条目**（#18：init 六判定集約検査無）

**下次**：不適合二類——
- 文書古（9、20、21、23、24、33）：改文書；
- 実装与文書不一致（6、7、8、10、11、22、25、26、27、29、35）：改実装或仕様削約束（書理由）。

修正順（可用性影響順）：
1. #6/#7（`G41_KITS` 与 status 読目録）——単一書者原則；
2. #27/#25/#26（reconciler 書者境界与 RBAC）——最小権限；
3. #8/#9/#10（kind 列挙、provides、requires）——模組標準；
4. #11/#22（多容器衝突検証、hostPath 遡及）——失敗指名；
5. #29/#35（core/ 形）——文書only、spec 改実際形；
6. #23/#24/#33（apiVersion、書者表記、移行表）——文書only。
