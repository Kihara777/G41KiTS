# 配備手順（原稿変更 → 反映）

[中文](../zh/deploy-playbook.md) | [English](../en/deploy-playbook.md) | [日本語](../ja/deploy-playbook.md) | 偽中国語

於配備機倉庫直下操作。事前確認 `/opt/g41` 指向此倉庫、`./g41.sh backend get` 返回 `k3s`、`.env` 與各部品私有入力完備。初期設定参照 [README（日本語）](../README.ja.md)。

## 選択範囲

```bash
./g41.sh kits deploy --dry-run       # 全体の事前検査。構築・書込なし。イメージ不足も失敗
./g41.sh kits deploy blc --dry-run   # 単体の事前検査。Job 成功の保証ではない
./g41.sh kits deploy blc             # 独立ワークロードと対象 CR のみ
./g41.sh kits deploy                 # 全体。共有内容、サイト、API、webroot を含む
./g41.sh kits deploy --no-build      # 全体。イメージ不足なら構築せず停止
```

**磁貼、翻訳、nginx 断片、API、静的書類変更必要全体配備**。`kits deploy <m>` 與 `kits reconcile <m>` 不改共有資源、不削他 CR。Job 要求 `g41` 内同名 Deployment、任意同名 Service（`_` 置換為 `-`）。無独立負荷、共有 Pod（aria2/bt）、無効化済、又宣言 `requires` 時拒否単独配備。`kits install <m>` 処理依存與共有設定、全体調整、非単独更新。全体配備可加 `--replace-api`：`kits_api_loaded` 発見旧 Pod 仍行旧 API 原稿時安全置換（縮 0 → 等旧 Pod 退出 → 拉 1、確認原稿、Redis 與内容再読）；期間 API 短暫不可用。亦可手動 `./g41.sh kits replace-api`。全体配備持 `state/deploy.lock` 排他鎖、別配備実行中即拒否、防並行内容再読互覆写。

`kits install <m> --dry-run` 不構築、不配備。導入時去重検査依存、只輸出対象 workload 包、実配備時全体調整一回。

## 手順與確認

1. `kits validate` 検査宣言與入力。`MissingLocal` 阻止配備。CI 省略私有入力、不可代替現地検査。`hostPath` 依 `k3s.pod` 群追溯 `persist`、`local[].to`、`k3s.hostPath` 與型固定宛先。無 `kind` 基礎経路例外。依頼側解析非伺服器側 schema 検証。
2. `kits images --verify` 確認本地 containerd。不足時既定構築指定範囲後再検査。単体構築不補 `g41k3s/reconciler:local`。不足時於配備機無引数実行 `./k3s/host/g41-image-build.sh`、再検査。標識存在不証明原稿変更反映。
3. 全体配備：`kits content` 與 `kits api-src` 生成 `dist/g41-content.yaml`、`dist/g41-api-src.yaml`。複写 `kits/home/webroot/` 至 `.wr/` 下宛先、適用両 ConfigMap、実行 適用 CRD、RBAC、nginx-main 與 `./g41.sh kits reconcile`。単体配備省略共有手順、起動対象限定 Job。処理非不可分、失敗時先確認書込済資源。
4. `./g41.sh kits status blc --cluster` 比較宣言與現場。CR phase 表示最近調整時観測、更新中可能 `Degraded`。別途確認 `kubectl -n g41 rollout status deployment/blc`、実際接続先與 `./g41.sh kits health`。`./g41.sh kits reconcile blc` 可再観測、但伴随書込。`kits health` 亦検査有効 Deployment 準備完了、未準備即失敗。確需接受長期未準備時、Deployment 名逐行書 `state/health-allow-degraded`；体検仍表示免除数。

CLI 全体配備於調整後再配備内容、確認投影與 API 再読。異於 `kits deploy --dry-run`、`kits install --dry-run` 仍可輸出本地包。

## CD 與私有状態

推送 `main` 起動 `.github/workflows/deploy.yml`。照合遠隔 `main`、rsync 公開物、全体配備。拒否旧提交乃保護。CD 不構築不足影像。別途以 `./deploy-local.sh` 同期 `.env` 與 `kits/*/.local/`。`state/` 排除於 CD 外、啓停與版記録於配備機管理。

CD 順次実行同一版検査、SSH 指紋確認、rsync 予行、精簡退避、`kits deploy --no-build --replace-api`、`kits health`。移転時別経路照合 `VPS_HOST_FINGERPRINT`。除照合済旧 tracker Service 外、有削除予定即停止。退避只収配備影響面（公開樹、`state`、`dist`、`.env`、`.gx`、`.wr/G41`、`.rd` 與 7 ConfigMap）、非整樹複写；退避前須留全系統空 20%、失敗即削半成品。復旧演習用 `develop/restore-drill.sh <退避目録>`。含非公開資料、非資料庫整合保証。

API 使用 `subPath`、ConfigMap 更新不入稼働容器。無 `--replace-api` 時 API 原稿変更令 `kits_api_loaded` 失敗；有旗標或手動 `kits replace-api` 時行縮 0→1 置換（短暫中断）。保守前確認退避先、Secret、復旧手順、完了後確認 `/data/home/modules`、三言語與短縮連結。`--no-apply` 不変更復元履歴。

## 常見質問

- **頁面未変**：`kits content` 只生成書類。全体配備後確認 `g41-content`、Pod 掛載與 `/data/tiles`。必要時 `./g41.sh kits reload` 再読内容。API 原稿変更時別途確認稼働工程再読新原稿。`RELOAD_SECRET` 必須設定於 `.env` 與 `g41-env`；欠落時 API 以 HTTP 503 拒絶再読。変更 Secret 後要再作成 API Pod 才注入新環境。
- **停止部品**：`kits disable <m>`（同義 `kits uninstall`）拒否 core、共有 Pod、仍有逆依存之部品。撤回站点與内容、独立 Deployment 縮小至 0、永続資料保持。`kits enable <m>` 不以旧備份上書新資料。起動停止只検査対象部品：停止不要求対象 `.local` 存在或鏡像斉全、亦不為無関係部品 `.local`、鏡像或 API 原稿漂移所阻；起動要求対象 `.local` 斉全、只核対象所在 Pod 組鏡像。`kits images --verify <m>` 亦按 Pod 組収鏡像引用。移除検収夹具清除其 `state/disabled/<m>` 残存；`kits rollback` 無可戻記録時明示錯誤。`kits enable <m> --with-deps` 先有効化被禁之依存；`kits disable <m> --cascade [--dry-run]` 先検保護規則再按逆依存順処理。`kits health` 第七項検査本地状態一致（孤児禁用/版記録、版與鏡像 tag、夹具印）；`kits persist list|restore|prune` 管理 `.persist` 快照（restore 需先禁用部品）。 `kits enable <m> --with-deps` / `kits disable <m> --cascade [--dry-run]` 先全閉包預検、再一次改全部標記、只做一次調整與内容公開；公開失敗回滾本次標記，若調整已成功則補一次補償調整使集群戻至原状態。状態変更與配備結果記入 `state/lifecycle.jsonl`、`kits status` 表示最近変更與未確認項。全部状態変更共用 `state/deploy.lock`（與配備互斥）。
- **復帰**：`kits upgrade <m> --to <版>` 書 `state/versions/<m>.history`（線上時亦書 `.prev`）。`kits rollback <m> [<版>]` 既定回直前版、亦可指定記録済版。独立自建影像線上復帰、内容部品或 `--no-apply` 只改元資料宣言、不復元旧原稿與資料。`kits history <m>` 表示記録。
- **状態確認**：`./g41.sh kits ui`、`/` 検索、Enter 確定、Esc 取消・解除、`p` 順序変更、`r` 再読、`q` 終了。非対話時 `./g41.sh kits ui --once`。表列本地 enabled/disabled 状態、詳細含其状態與非 Ready 之 CR 理由。`kits reconcile --plan` 只読展示将 apply/prune 之差；最近調整摘要書於 `state/reconcile.status.json`、`kits status` 末尾表示。 `kits status --json` 輸出統一既読快照；`kits reconcile --plan` 只読展示 apply/prune 之差並書 `state/reconcile.plan.json`，不覆写 `state/reconcile.status.json`（apply 状態），`kits status` 分別表示最近調整與最近預演。`kits health` 第七項審計依存閉包一致、共有 Pod 禁用保護、孤児 `.persist` 與調整状態文件；第六項報告不再匹配未就緒 workload 之健康豁免。

`kits upgrade --no-apply` 仍変更 `info.json`、自建影像参照與 `history`（不書 `.prev`）。実更新與復帰限独立自建影像、拒否共有 Pod；内容部品復帰自動按元資料。復帰不再構築、事前保留旧影像。
