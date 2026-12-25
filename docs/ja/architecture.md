# G41KiTS アーキテクチャ概観
[中文](../zh/architecture.md) | [English](../en/architecture.md) | 日本語 

**モジュールが宣言から本番へどう流れるか、どのパイプラインが運ぶか、各パイプラインの唯一の出所は何か、
判定がどこにあるか**を一枚で示す。

フィールド単位の詳細は [kits-module-guide.md](kits-module-guide.md)、移行の経緯は
[k3s-migration.md](k3s-migration.md) を参照。

## 一言で

リポジトリが唯一の出所であり、ホスト側に「もう一つの内容」は無い。下流の生成物はすべて
`kits/` から一方向に生成され、ConfigMap・containerd・クラスタのマニフェストのいずれかに落ちる。

## モジュールとは

```
kits/<名前>/
├── info.json          宣言
├── tile.json          ┐
├── app.json           │ 内容ファイル（どのパイプラインを通るかは provider の provides が決める）
├── link.json          │
├── i18n/<lang>.json   │
├── data/<name>.json   ┘
├── k3s/*.yaml         クラスタのマニフェスト（これがあるモジュールだけが配備される）
├── store/             実行ディレクトリへ hardlink するファイル（一部のモジュール）
└── .local/            配備固有のファイル（コミットしない）
```

## 四つのパイプライン

```
                      ┌──────────────────────────────────────────────┐
   kits/*/info.json   │  リポジトリが唯一の出所                       │
   + 内容ファイル       └──────────────────────────────────────────────┘
          │
          ├──(1) kits content ──→ dist/g41-content.yaml ──apply──→ ConfigMap g41-content
          │        │             （種別 → ディレクトリの対応を _map.json として同梱）
          │        │                                                  │
          │        │                                                  ▼
          │        │                                    redis Pod: /seed ボリューム
          │        │                                                  │
          │        │                                     loader が展開 → Redis へ書き込み
          │        │                                                  │
          │        │                                                  ▼
          │        │                                                フロントエンド
          │        │
          ├──(2) kits api-src ──→ dist/g41-api-src.yaml ──apply──→ ConfigMap g41-api-src
          │                                                          │
          │                                            redis Pod: /app/server.js
          │
          ├──(3) g41-image-build.sh ──→ containerd: g41k3s/<モジュール>:<バージョン>（+:local 別名）
          │
          └──(4) kits export <モジュール> ──→ dist/<モジュール>-<バージョン>.yaml ──kubectl apply──→ クラスタ

  読み込みの条件：Redis に `data:loaded` が無いときだけ読み込む。内容やソースを変えたら
  `DEL data:loaded` してから redis Pod を再起動する——そうしないと Pod は再起動しても
  **読み込み直さない**。
```

## 種別と配置先は provider が決める

モジュールの種別はファイル名ではなく、**何に依存しているか**と、その provider が何を受け取ると
宣言しているかで決まる。

```
home/info.json:
  provides: [{dir:"tiles", accepts:["tile"], file:"tile.json", ext:"json", content:true},
             {dir:"i18n",  accepts:["i18n"], file:"i18n",     ext:"json", content:true}]

kits/tile_friends/   home に依存し tile.json と i18n/ を持つ → tile と i18n の消費者
kits/dns/            tile.json を持ち home に依存 → 同上
```

`kits content` が導いた対応表をシードと一緒に配布する：

```
_map.json = { "tile": {dir:"tiles",  file:"tile.json", ext:"json", shape:"file"},
              "i18n": {dir:"i18n",   file:"i18n",      ext:"json", shape:"dir"},
              "app":  {dir:"tile_apps",  ...}, "link": {dir:"tile_links", ...},
              "data": {dir:"",       ...} }        ← 空の dir は Redis のデータルート

loader の書き側も読み側もこの表を使う——片側だけ変えると「配置は成功したが読めない」になる。
```

`content: true` は「この種別は内容シードを通る」の意。`site`（nginx 設定）、`webroot`（静的資産）、
`blc_template` には印が無く、それぞれ独自の供給経路を持つ。

## リポジトリから本番まで

```
git push
   │
   ├─ GitHub Actions: check.yml（検査のみ、本番には触れない）
   └─ GitHub Actions: deploy.yml
        ├─ ガード：HEAD == origin/main か（異なれば拒否——滞留した古い run が本番を巻き戻さないため）
        ├─ 同一コミットの検査 → SSH 指紋確認 → rsync 予行 → 全体バックアップ → 同期
        ├─ kits deploy --no-build: kits validate → kits images --verify
        ├─ kits content + kits api-src + webroot + CRD/RBAC/nginx-main
        └─ kits reconcile → kits content → kits reload → kits health
```

イメージはこの線上に無い：**自前イメージは配備機の containerd にしか無く**、
`/opt/g41/k3s/host/g41-image-build.sh` で構築する（引数なし＝配備済みの全モジュール）。これが復旧経路。

## コマンド一覧

| コマンド | 何をするか | いつ使うか |
|----------|-----------|-----------|
| `kits install <m>` | 依存を検査し必要時に対象を出力・構築してから全体配備 | モジュール導入、単独更新ではない |
| `kits uninstall <m>` | 無効化と同じ。内容とサイトを撤回し独立 Deployment を 0 に縮小、データ保持 | core・逆依存・共有 Pod を除く |
| `kits deploy [<m>]` | 引数なしは全体、指定時は独立ワークロードと対象 CR のみ | [配備手順](deploy-playbook.md) |
| `kits upgrade <m> --to <v>` | `state/versions/<m>.history` と `.prev` を書き、宣言とイメージ参照を更新 | 独立した自前イメージの更新 |
| `kits rollback <m> [<v>] [--no-apply]` | 直前版または記録済み版へ戻す。自前イメージはオンライン、内容モジュール/`--no-apply` はメタデータのみ | ソースやデータの復元ではない |
| `kits history <m>` | `state/versions/<m>.history` を表示 | 更新・切り戻しの追跡 |
| `kits enable <m> --with-deps` / `kits disable <m> --cascade [--dry-run]` | 依存閉包の一括切替。事前検査後、マーカー変更→調整/公開を各 1 回、失敗時は戻して補償調整を 1 回。結果はライフサイクル台帳に記録 | 一括切替 |
| `kits persist list|restore|prune` | `kits/<m>/.persist` スナップショット管理（復元は停止が必要） | 永続スナップショット |
| `kits reconcile [--plan]` | 調整器を起動。`--plan` は差異を読取専用で表示し plan.json を書き、status.json を上書きしない | 変更前の確認 |
| `kits status [--cluster] [--json]` | 台帳（表または統一出力スナップショット。--cluster で CR/workload も表示） | 「いま何が入っているか」 |
| `kits health` | 七項目の点検（依存閉包・共有 Pod・スナップショット・調整ファイルのローカル監査を含む） | 「本番とリポジトリが一致しているか」 |
| `kits images --verify` | マニフェスト参照のタグが containerd にあるか | apply の前に |
| `kits remote <url>` | 外部マニフェストを確認し、明示的な `--apply` でのみ適用 | 外部拡張の確認 |

`kits add` / `kits del` は退役（終了コード 2）——元のホスト組み立て経路は k3s に消費者が無い。
`kits install` / `kits disable`（アンインストール = 無効化）を使う。

## 判定はどこにあるか

| 判定 | 場所 | 何を実行するか | 失敗の意味 |
|------|------|----------------|-----------|
| リポジトリ検査 | GitHub Actions（push ごと） | 構文、マニフェスト schema、内容シードのバイト一致復元、イメージタグとバージョンの一致、ConfigMap 参照の閉包、README と点検の自己テスト | このコミットは統合すべきでない |
| loader 自己テスト 32 項 | コンテナ内（`G41_FS_SELFTEST=1`） | シードキー解析、マップ駆動、期限切れキー判定、readDir の絞り込み | loader のロジックが壊れている |
| 本番点検 7 項 | 配備機、6 時間ごと（`g41-health.timer`） | イメージの存在、drift、内容シードとリポジトリのキー単位一致、api ソースの一致、サイトが 200、ワークロード準備完了、ローカル状態一致 | 本番とリポジトリが分岐；**状態が変わったときだけ通知** |
| 三状態の規約 | すべての判定 | 0 通過 / 1 失敗 / 2 検証できなかった | 2 は通過ではない |

## 既知の限界

1. **新しい種別には依然コードが要る**：`_map` は「どこへ置くか」をデータにしたが、loader の意味論
   （tile は一覧項目、i18n は言語ごとにマージ）は種別名で分岐する。これは ConfigMap 化以前からの性質。
2. **`dir` は Redis のキー名前空間でもある**：`tile_apps` の `dir` を変えるとキー名も変わり、
   フロントエンドが認識しなくなる。「provider が決めた場所へ」はキー空間の外でのみ成立する。
3. **イメージレジストリが無い**：配備機の containerd にしか無い。git から再構築できるが遠隔複製は無い。
4. **CR は常時監視ではない**：phase は直近の調整時の観測値。Deployment とエンドポイントを別途確認する。
