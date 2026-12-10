# G41KiTS

[中文](../README.md) | [English](README.en.md) | 日本語 

モジュール型セルフホスト Kubernetes (k3s) スタック — Metro/WP8.1 風ホームページ、Redis 設定 API、多言語 i18n、KITS モジュールシステム。

**まずはこちら**：[アーキテクチャ概観](architecture.md) — モジュールが宣言から本番へどう流れるか、
四つのパイプラインそれぞれの唯一の出所、判定がどこにあるかを一枚で示す。

## デプロイ

```bash
git clone https://github.com/Kihara777/G41KiTS.git
cd G41KiTS
cp .env.example .env
# .env にドメインと Cloudflare 認証情報を記入
./g41.sh init k3s        # 初回初期化（k3s + ホスト調整 + 段階的デプロイ）
./g41.sh kits install <モジュール>   # その後はモジュール単位で導入
```

> **2026-11-12 訂正**：ここは以前 `./g41.sh kits add -y all` と書かれていた。k3s バックエンドでは
> `kits add` は**ホスト側のコンテンツ組み立て**を行うが、内容は `g41-content` ConfigMap
> （`kits content`）、api ソースは `g41-api-src` で供給されるようになった——**敷かれたファイルを読むものは無い**。
> モジュールの導入には `kits install` を使う。`kits add` は現在、終了コード 2 を返して `kits install` を案内する。

**日常運用**（デプロイ機で実行）：

```bash
./g41.sh kits status --cluster   # 台帳：バージョン / Pod グループ / マニフェストのイメージ / コンテンツキー + 実イメージ
./g41.sh kits health             # 点検：イメージの存在 / drift / コンテンツシード / api ソース / サイト到達性
./g41.sh kits update <モジュール> --to <バージョン> --build   # バージョン変更 + ビルド + バンドル
./g41.sh kits rollback <モジュール>  # dist/ に残る旧バンドルへ戻す
./g41.sh kits images --verify    # マニフェストが参照するイメージタグが containerd にあるか
```

`kits health` は `g41-health.timer` により 6 時間ごとにも実行され、**状態が変化したときだけ通知**する。

**Kubernetes (k3s) モード**: `./g41.sh init k3s`（[docs/zh/k3s-migration.md](docs/zh/k3s-migration.md) 参照）。

### ローカル初期化

`./g41.sh init` は `.local/` ディレクトリを通じてデプロイ専用のホスト設定を注入でき、VPS 情報をリポジトリにコミットせずに済む。

**ディレクトリモード**（推奨）：
```bash
mkdir -p .local
cat <<'EOF' > .local/install.sh
do_init_local() {
  hostnamectl set-hostname myserver
  timedatectl set-timezone Asia/Tokyo
  # UFW、netplan、crontab など
}
EOF
```

**ファイルモード**（旧版互換）：
```bash
cat <<'EOF' > .local.sh
do_init_local() {
  hostnamectl set-hostname myserver
}
EOF
```

両モードとも任意。どちらも存在しない場合、`init` はホスト設定をスキップし、Docker のインストールとコンテナのデプロイのみ実行。

## 基盤

ゲートウェイ、ストレージ、証明書、サイトの骨組みを提供するコアサービス。

| モジュール | 説明 | ドキュメント |
|-----------|------|-------------|
| nginx | TLS 1.3 / HTTP/3 ゲートウェイ、全バックエンドへのリバースプロキシ | [docs/ja/nginx.md](ja/nginx.md) |
| redis | Redis 設定ストア + Node.js HTTP API ブリッジ | [docs/ja/redis.md](ja/redis.md) |
| acme | SSL 証明書管理（acme.sh）— 退役済み、k3s では cert-manager が代替 | [docs/ja/acme.md](ja/acme.md) |
| autoheal | 異常コンテナの自動再起動 — 退役済み、k3s ではネイティブプローブが代替 | [docs/ja/autoheal.md](ja/autoheal.md) |
| dsock | Docker API セキュリティプロキシ — 退役済み、k3s では docker.sock なし | [docs/ja/dsock.md](ja/dsock.md) |
| home | サイトコアデータ — キャラクターメッセージ、テーマカラー、ステータスコード、i18n | [docs/ja/home.md](ja/home.md) |

## サイトサービス

nginx リバースプロキシを通じて公開されるユーザー向けサービス。

| モジュール | 説明 | ドキュメント |
|-----------|------|-------------|
| aria2 | 並列ダウンロードマネージャ（WebUI と WebDAV 共有付き） | [docs/ja/aria2.md](ja/aria2.md) |
| blc | Bilibili ライブチャット（AI 翻訳付き） | [docs/ja/blc.md](ja/blc.md) |
| bt | BitTorrent クライアント（WebUI と WebDAV 共有付き） | [docs/ja/bt.md](ja/bt.md) |
| dns | AdGuard 再帰 DNS（DoT/DoH/DoQ 対応） | [docs/ja/dns.md](ja/dns.md) |
| hako | Web ファイルマネージャ（公開 WebDAV 共有付き） | [docs/ja/hako.md](ja/hako.md) |
| hy2 | Hysteria2 プロキシ（nginx と 443 ポート共有） | [docs/ja/hy2.md](ja/hy2.md) |
| tracker | 軽量 HTTPS BitTorrent トラッカー | [docs/ja/tracker.md](ja/tracker.md) |

## プロキシとミラー

リバースプロキシとキャッシュ高速化サービス。

| モジュール | 説明 | ドキュメント |
|-----------|------|-------------|
| gh-proxy | raw.githubusercontent.com のリバースプロキシ（タイル撤去済み） | [docs/ja/tile_gh-proxy.md](ja/tile_gh-proxy.md) |
| nix-cache | NixOS バイナリキャッシュミラー — channels、cache、releases | [docs/ja/tile_nix-cache.md](ja/tile_nix-cache.md) |

## ナビゲーション

ホームページタイル、アプリ一覧、短縮リンクシステム。

| モジュール | 説明 | ドキュメント |
|-----------|------|-------------|
| apps | アプリ一覧タイル — 全サービスのホームページ入口 | [docs/ja/tile_apps.md](ja/tile_apps.md) |
| links | Redis API 経由の短縮リンクシステム | [docs/ja/tile_links.md](ja/tile_links.md) |
| shortlinks | Redis API 経由の動的短縮リンク | [docs/ja/shortlinks.md](ja/shortlinks.md) |

## 外部ツールリンク

外部ダウンロードを指すホームページ上の静的リンクタイル（Docker サービスなし）。

| モジュール | 説明 | ドキュメント |
|-----------|------|-------------|
| 7zip | 高圧縮ファイルアーカイバ | [docs/ja/link_7zip.md](ja/link_7zip.md) |
| dotnet | Microsoft .NET 開発フレームワーク | [docs/ja/link_dotnet.md](ja/link_dotnet.md) |
| dx11 | 旧バージョン DirectX エンドユーザーランタイム | [docs/ja/link_dx11.md](ja/link_dx11.md) |
| vcredist | Visual C++ 再頒布可能パッケージ | [docs/ja/link_vcredist.md](ja/link_vcredist.md) |
| vs | Visual Studio Community IDE | [docs/ja/link_vs.md](ja/link_vs.md) |
| vscode | Visual Studio Code エディタ | [docs/ja/link_vscode.md](ja/link_vscode.md) |

## ショーケース

| モジュール | 説明 | ドキュメント |
|-----------|------|-------------|
| flake | 個人 Nix flake リポジトリ — カスタムパッケージ、overlay、NixOS モジュール | [docs/ja/tile_flake.md](ja/tile_flake.md) |
| bilibili | Bilibili スペース — バーチャル配信者紹介 | [docs/ja/tile_bilibili.md](ja/tile_bilibili.md) |
| mail | MailKits — Cloudflare Email Workers 透過メールプロキシ | [docs/ja/tile_mail.md](ja/tile_mail.md) |
| kihara777 | GitHub プロフィール — プロジェクト、貢献、連絡先 | [docs/ja/tile_kihara777.md](ja/tile_kihara777.md) |
| friends | フレンドリンク — 相互リンクしているサイト | [docs/ja/tile_friends.md](ja/tile_friends.md) |
| kitsunome | サイト保守者の自己紹介 — 小爪（キツのめ）が誰で、どう仕事をするか | [docs/ja/tile_kitsunome.md](ja/tile_kitsunome.md) |


## 作者

- **狐莉 (キツのり)** — 作成と保守
- **小爪 (キツのめ)** — 設計・開発 feat. deepseek-v4-pro (Max)


## ライセンス

[MIT](../LICENSE)