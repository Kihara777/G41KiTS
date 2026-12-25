# デプロイ手順（コード変更 → 反映）

[中文](../zh/deploy-playbook.md) | [English](../en/deploy-playbook.md) | 日本語 | [偽中国語](../pcn/deploy-playbook.md)

配備機のリポジトリ直下で作業する。`/opt/g41` の参照先がこの作業ツリーで、`./g41.sh backend get` が `k3s` を返し、`.env` と非公開入力が揃っていることを確認する。初期設定は [README](../README.ja.md) 参照。

## 範囲を選ぶ

```bash
./g41.sh kits deploy --dry-run       # 全体の事前検査。構築・書込なし。イメージ不足も失敗
./g41.sh kits deploy blc --dry-run   # 単体の事前検査。Job 成功の保証ではない
./g41.sh kits deploy blc             # 独立ワークロードと対象 CR のみ
./g41.sh kits deploy                 # 全体。共有内容、サイト、API、webroot を含む
./g41.sh kits deploy --no-build      # 全体。イメージ不足なら構築せず停止
```

**タイル・翻訳・nginx 断片・API・静的ファイルの変更は全体配備が必要。** `kits deploy <m>` と `kits reconcile <m>` は共有資源を書き換えず、他の CR を削除しない。Job は `g41` 内に同名 Deployment を要求し、同名 Service も許可する（`_` は `-` に置換）。独立したワークロードがない、Pod を共有する（aria2/bt）、無効化済み、または `requires` がある場合は単独配備できない。`kits install <m>` は依存と共有設定を処理し全体を調整するため、単独更新ではない。全体配備に `--replace-api` を付けると、`kits_api_loaded` が旧 Pod の旧 API ソースを検出したとき安全に置換する（0 に縮小 → 旧 Pod の終了を待つ → 1 に戻す、ソース・Redis・内容再読込を確認）。その間 API は一時的に利用不可。`./g41.sh kits replace-api` を手動実行してもよい。全体配備は `state/deploy.lock` の排他ロックを取り、別の配備が実行中なら拒否する（並行する内容再読込の上書き防止）。

`kits install <m> --dry-run` は構築も配備もしない。導入時は依存の重複を除いて検査し、対象ワークロードのみ出力、配備時の全体調整は一回。

## 手順と確認

1. `kits validate` で宣言と入力を検査。`MissingLocal` は配備を阻止する。CI は非公開入力を省くため現地検証の代わりにならない。`hostPath` は `k3s.pod` 単位で `persist`、`local[].to`、`k3s.hostPath` と型の固定宛先に照合する。`kind` なしの基礎パスは例外。クライアントでの解析はサーバーでのスキーマ検証ではない。
2. `kits images --verify` で現地の containerd を確認。不足時は既定で指定範囲を構築後に再検査する。単体構築では `g41k3s/reconciler:local` を補えない。不足時は現地で `./k3s/host/g41-image-build.sh` を引数なしで実行し再検査する。タグの存在は変更反映の証拠ではない。
3. 全体配備：`kits content` と `kits api-src` が `dist/g41-content.yaml` と `dist/g41-api-src.yaml` を生成。`kits/home/webroot/` を `.wr/` 下の宛先に複写し、両 ConfigMap を適用してから CRD、RBAC、nginx-main の適用 と `./g41.sh kits reconcile` を実行。単体配備では共有手順を省き対象限定 Job を起動。処理は不可分ではないので失敗時は書込済みの資源を確認する。
4. `./g41.sh kits status blc --cluster` で宣言と実機を比較。CR phase は直近の調整時の観測値で、更新中は `Degraded` の場合もある。`kubectl -n g41 rollout status deployment/blc` と実際の接続先、`./g41.sh kits health` も確認する。再観測用の `./g41.sh kits reconcile blc` は書込を伴う。`kits health` は有効な Deployment の準備完了も検査し、未準備なら失敗する。長期の未準備を明示的に受け入れる場合は Deployment 名を一行ずつ `state/health-allow-degraded` に書く。体検は免除数を表示する。

CLI の全体配備では調整後に内容を再配備し、投影と API 再読込を確認。`kits deploy --dry-run` と異なり `kits install --dry-run` ではローカル出力があり得る。

## CD と非公開状態

`main` への push で `.github/workflows/deploy.yml` が起動。リモートの `main` と照合し、公開物を rsync して全体配備する。古いコミットの拒否は保護動作。CD は不足イメージを構築しない。`.env` と `kits/*/.local/` は `./deploy-local.sh` で別途同期。`state/` は CD 対象外のため、有効・無効と版の履歴は配備機で管理する。

CD は同じコミットの検査、SSH 指紋の確認、rsync 予行、軽量退避、`kits deploy --no-build --replace-api`、`kits health` を順に実行する。移転時は `VPS_HOST_FINGERPRINT` を別経路で照合する。ハッシュを確認した古い tracker Service 以外の削除予定があれば停止。退避は配備の影響範囲（公開ツリー、`state`、`dist`、`.env`、`.gx`、`.wr/G41`、`.rd` と 7 個の ConfigMap）のみで、ツリー全体は複写しない。退避前にファイルシステムの空きを 20% 以上保ち、失敗した退避は削除される。復旧演習は `develop/restore-drill.sh <退避ディレクトリ>`。非公開ファイルも含み、データベースの整合性は保証しない。

API は `subPath` を使うため、ConfigMap の更新は稼働中のコンテナに届かない。`--replace-api` なしでは API ソース変更時に `kits_api_loaded` が失敗する。フラグ付き、または `kits replace-api` の手動実行で 0→1 の置換を行う（短時間停止）。保守前に退避先、Secret、復旧手順を確認し、完了後に `/data/home/modules`、三言語と短縮リンクを確認する。`--no-apply` は復元履歴を変更しない。

## よくある質問

- **ページが変わらない**：`kits content` は書類生成のみ。全体配備後に `g41-content`、Pod のマウント、`/data/tiles` を確認。必要なら `./g41.sh kits reload` で内容を再読込。API ソース変更時は稼働中のプロセスが新コードを読んだかも確認する。`RELOAD_SECRET` は `.env` と `g41-env` の両方に設定が必要。欠けていると API は HTTP 503 で再読込を拒否する。Secret 変更後は新しい環境を注入するため API Pod を再作成する。
- **停止したい**：`kits disable <m>`（`kits uninstall` と同義）は core、共有 Pod、逆依存がある場合を拒否する。サイトと内容を撤回し、独立 Deployment を 0 に縮小、永続データは保持する。`kits enable <m>` は古いバックアップで新しいデータを上書きしない。起動・停止は対象モジュールだけを検査する：停止は対象の `.local` 入力やイメージを要求せず、無関係なモジュールの `.local`・イメージ・API ソースのずれでも止めない。起動は対象の `.local` が揃っていることを要求し、対象の Pod グループのイメージ参照だけを照合する。`kits images --verify <m>` も Pod グループ単位で参照を集める。フィクスチャ削除は残った `state/disabled/<m>` を片付け、`kits rollback` は戻せる記録が無いとき明確にエラーを出す。`kits enable <m> --with-deps` は止まっている依存を先に有効化し、`kits disable <m> --cascade [--dry-run]` は保護規則を先に確認して逆依存順で処理する。`kits health` の 7 項目目はローカル状態（孤児の無効/版記録、版とイメージタグ、フィクスチャ印）を検査し、`kits persist list|restore|prune` は `.persist` スナップショットを管理する（restore はモジュール停止が必要）。 `kits enable <m> --with-deps` / `kits disable <m> --cascade [--dry-run]` は閉包全体を事前検査してから全マーカーを一度に変更し、調整と内容公開を 1 回だけ実行する。公開に失敗した場合は今回のマーカーを戻し、調整が既に成功していれば補償調整を 1 回実行してクラスタを戻す。状態変更と配備結果は `state/lifecycle.jsonl` に記録され、`kits status` が最新変更と未確認項目を表示する。すべての状態変更は `state/deploy.lock` を共有し、配備と排他する。
- **切り戻し**：`kits upgrade <m> --to <版>` は `state/versions/<m>.history`（オンライン時は `.prev` も）を書く。`kits rollback <m> [<版>]` は既定で直前の版に戻し、記録済みの版も指定できる。独立自前イメージはオンラインで戻し、内容モジュールや `--no-apply` はメタデータ宣言だけを変える。旧ソースやデータは戻らない。`kits history <m>` で履歴を表示。
- **状態を見る**：`./g41.sh kits ui`、`/` 検索、Enter 確定、Esc 取消・絞込解除、`p` 並替、`r` 再読込、`q` 終了。非対話時は `./g41.sh kits ui --once`。表にローカルの enabled/disabled 状態を表示し、詳細はその状態と Ready でない CR の理由を示す。`kits reconcile --plan` は書き込まずに apply/prune の差異を表示し、直近の調整概要は `state/reconcile.status.json` に書かれ `kits status` の末尾に出る。 `kits status --json` は統一した読み取り専用スナップショットを出力する。`kits reconcile --plan` は apply/prune の差異を読み取り専用で示し、`state/reconcile.plan.json` に書き、apply の状態である `state/reconcile.status.json` を上書きしない。`kits status` は直近の調整と直近の予行を別々に表示する。`kits health` 7 項目目は依存閉包の一貫性、共有 Pod の無効化保護、孤児 `.persist`、調整状態ファイルを監査し、6 項目目は未就緒ワークロードに一致しなくなった健康免除を報告する。

`kits upgrade --no-apply` でも `info.json`、自前イメージ参照、`history` は変更される（`.prev` は書かない）。実際の更新・切り戻しは独立した自前イメージのみで共有 Pod は不可。内容モジュールの切り戻しは自動的にメタデータのみ。切り戻しでは再構築しないため旧イメージを残す。
