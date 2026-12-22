# 評価：nginx ネイティブ ACME で cert-manager を置き換える可能性

[中文](../zh/nginx-native-acme-assessment.md) | [English](../en/nginx-native-acme-assessment.md) | 日本語 | [偽中国語](../pcn/nginx-native-acme-assessment.md)

> 以下は評価時点の版と観測で、最新版の保証ではない。

## 結論

**現状は実行不可能** —— 二つの硬い阻塞点に阻まれる、第一が決定的：

1. **評価した nginx ネイティブ ACME は必要な DNS-01 に非対応**（`*.g41.moe` ワイルドカードを発行するため）。
2. 追加ドメイン `maidkihara.moe` / `kitsunori.moe` は **Cloudflare** に解決し、本 VPS を直接指さない。当時 HTTP-01 の転送は未確認。

第二は調整で除ける、**第一は除けない**（上流が DNS-01 を実装するまで）。

---

## 一・nginx ネイティブ ACME とは

F5 が nginx 1.29.0 に `ngx_http_acme_module` を導入、nginx 自身で ACMEv2 の署名/更新を完結し、certbot/cert-manager のような外部クライアントを要さない。

- 公式ドキュメント（**OSS 版**）：<https://nginx.org/en/docs/http/ngx_http_acme_module.html>
- ソース：<https://github.com/nginx/nginx-acme>
- Plus ドキュメント：<https://docs.nginx.com/nginx/admin-guide/dynamic-modules/acme/>
- Let's Encrypt 公告：<https://letsencrypt.org/2025/09/11/native-acme-for-nginx.html>
- リリースブログ：<https://blog.nginx.org/blog/native-support-for-acme-protocol>

**重要な区別**：当該モジュールは `nginx-module-acme`（オープンソース）と
`nginx-plus-module-acme`（商用購読）の両方で配布。**OSS 版は利用可能**、Plus 必須ではない —— これは実測で確認済み（§3 参照）。

### 設定形態

```nginx
resolver 127.0.0.1:53;

acme_issuer example {
    uri https://acme-v02.api.letsencrypt.org/directory;
    contact admin@example.test;
    state_path /var/cache/nginx/acme-example;
    accept_terms_of_service;
}

acme_shared_zone zone=ngx_acme_shared:1M;

server {
    listen 443 ssl;
    server_name .example.test;
    acme_certificate example;
    ssl_certificate     $acme_certificate;
    ssl_certificate_key $acme_certificate_key;
    ssl_certificate_cache max=2;   # リクエストごとの証明書解析を避ける
}

server {
    listen 80;                     # 必須：HTTP-01 challenge を処理
    location / { return 404; }
}
```

主要ディレクティブ：

| ディレクティブ | 役割 |
|---|---|
| `acme_issuer name { ... }` | 発行者を定義（`uri` 必須、ACME directory を指す） |
| `challenge type` | **`http-01` と `tls-alpn-01` のみ** |
| `state_path path\|off` | account key / 証明書 / 秘密鍵を永続化（**再起動を跨ぐに必須**） |
| `acme_certificate issuer [identifiers] [key=alg]` | server ブロック内で証明書を発行 |
| `$acme_certificate` / `$acme_certificate_key` | `ssl_certificate*` に使う |

---

## 二・決定的阻塞点：DNS-01 無し

モジュール README は明記（ソースリポジトリの main ブランチと v0.3.1 tag を直接読んだ）：

> **- Only HTTP-01 challenge type is supported**

`challenge` が受け付ける値：

- `http-01`（`http`）
- `tls-alpn-01`（`tls-alpn`）

**`dns-01` は無い。**

### なぜ我々には致命的か

現在の証明書 SAN（`kubectl get secret g41-tls` 実測）：

```
DNS:*.g41.moe, DNS:g41.moe, DNS:kitsunori.moe, DNS:maidkihara.moe
```

**`*.g41.moe` はワイルドカード**。ACME 規範（RFC 8555）は
**ワイルドカード識別子は DNS-01 でのみ検証可能**と定める。これは実装の選択でなくプロトコル要求 ——
HTTP-01 は token を `<domain>/.well-known/acme-challenge/` に置くが、`*.g41.moe` のように「具体的なホストを指さない」名前には置きようがない。

だから我々は**必ず** DNS-01 を使う、而して nginx ネイティブモジュールは提供しない。

### 現行アーキテクチャが動く理由

現行は cert-manager の **Cloudflare DNS01 solver** を使う：

```yaml
solvers:
- dns01:
    cloudflare:
      apiKeySecretRef: { key: CF_Key, name: g41-env }
    cnameStrategy: Follow
```

Cloudflare API 経由で `_acme-challenge` TXT レコードを書く —— まさに nginx モジュールが欠く能力。

---

## 三・次要阻塞点：追加ドメインが本機に無い

`maidkihara.moe` / `kitsunori.moe` の解決（実測）：

| ドメイン | 解決先 |
|---|---|
| `g41.moe` | 本 VPS（`160.251.214.39` / IPv6） |
| `maidkihara.moe` | **Cloudflare**（`2606:4700:3032::6815:2a64`） |
| `kitsunori.moe` | **Cloudflare**（`2606:4700:3031::6815:2bd6`） |

HTTP-01 は CA が `http://<domain>/.well-known/acme-challenge/<token>` に直接到達できることを要する。
両ドメインは Cloudflare の代理下、我々の nginx に届くのは CF のリクエスト、且つ `g41.moe` の 80 番は今**直接 301 で https へ**：

```
HTTP/1.1 301 Moved Permanently
Location: https://g41.moe/.well-known/acme-challenge/x
```

ACME はリダイレクトを許すが、nginx モジュールは**200 を返す 80 番 location** を要し、
追加ドメインのトラフィック経路が本機に届く必要がある。

> この項目は**調整で除ける**：追加ドメインを DNS-only に（CF 代理を外す）し VPS を指す。
> 第一の阻塞点とは独立 —— これを解いてもワイルドカードは署名できない。

---

## 四・その他の実測要因

### 4.1 OSS パッケージは実在（Plus 専用でない）

商業購読が必須という心配は不要。nginx.org 公式 Alpine リポジトリに実測で含まれる：

```
P:nginx-module-acme
V:1.29.8.0.3.1-r1
A:x86_64
```

パッケージ版番号は `<nginx 版>.<モジュール版>` の形、つまり**モジュールは nginx 主版にバインドしてビルドされる**。

### 4.2 版本不整合

| | 版 |
|---|---|
| 本機 nginx | **1.31.5** |
| リポジトリの nginx-module-acme 最高 | **1.29.8**（nginx 1.29.8 用） |

nginx 動的モジュールは主プログラムと**同版かつ同ビルドオプション**（ABI バインド）でなければならず、
1.29 のモジュールを 1.31 に読み込むことはできない。採用には：

- nginx イメージを 1.29.8 に降格固定、或いは
- 1.31.5 に合うモジュールをソースから自前コンパイル

プロジェクトの「フローティング tag、上流最新を追う」というイメージ方針と衝突し、nginx 更新のたびに再構築するビルドチェーンを導入することになる。

### 4.3 Alpine 公式リポジトリに無い

実測：`edge/community` の APKINDEX に **`nginx-module` 条目数 0** —— Alpine 自身は当該モジュールを抱えない。nginx.org の私有リポジトリ
（`https://nginx.org/packages/mainline/alpine/...`）を足して署名鍵を扱うか、自前イメージが必要。

### 4.4 k3s 宣言モデルとの契合度：偏差

- `acme_certificate` は **server ブロック級ディレクティブ**、署名と vhost 設定が結合；
  現行 cert-manager は**独立した `Certificate` CR** で nginx と分離。
- 証明書状態（有効期、更新時期）は今 `kubectl get certificate` / `describe` で問い合せられる；
  モジュール方案では `state_path` ディレクトリと nginx error log だけ。
- モジュールの `state_path` は永続化が必要（**さもなくば account key と証明書は再起動で失う**）、
  k3s 下では PVC か hostPath を掛ける —— 我々は現在**意図的に PVC を使わない**（`local-storage` 無効）、これは既存設計を壊す。

### 4.5 既存 `g41-cert-reload.timer` との関係

nginx ネイティブ ACME にした場合、証明書は nginx 自身が持つ（`$acme_certificate`）：

- **非 nginx 消費者**の `hy2` と `dns` はどうする？ 現行は直接 `g41-tls` Secret を掛ける。
  nginx ネイティブ ACME は秘密鍵を nginx の `state_path` に留め、**k3s Secret を産まない** —— この二サービスは証明書の供給源を失う。
- でなければ「nginx state_path から Secret へ証明書を輸出する同期器」を足すが、現行よりさらに回りくどい。

---

## 五・総評

| 次元 | 評価 |
|---|---|
| OSS 可用性 | ✅ 実在、Plus 専用でない |
| **ワイルドカード対応** | ❌ **非対応（DNS-01 無し）—— 決定的** |
| 追加ドメイン | ⚠️ 調整で除ける |
| 版本一致 | ⚠️ nginx 降格か自前ビルドチェーンが必要 |
| Alpine 梱包 | ⚠️ 第三者リポジトリか自前ビルドが必要 |
| k3s 契合度 | ⚠️ 宣言モデルと「PVC 無し」設計に衝突 |
| 多重消費者 | ❌ Secret を産まず、hy2/dns が供給源を失う |

**結論：移行しない。** cert-manager + Cloudflare DNS01 を維持。

主因はワイルドカード + DNS-01 のプロトコル制約（迂回不能）、加えて k3s Secret を産まない点が hy2/dns の証明書供給を直接壊すこと。

---

## 六・何时再評価に値するか

1. **上流が DNS-01 を実装**（nginx-acme リポジトリを注視；その時ワイルドカード可）。
2. **ワイルドカードを諦める** —— 全サブドメインを明示列挙にすれば HTTP-01 が可能。
   代価：サブドメイン追加ごとに証明書設定変更と再署名；追加ドメインは依然 DNS-only で本機を指す要。
3. **cert-manager の 3 Pod（~64MB）削除が剛需になった時** ——
   それでも先に hy2/dns の証明書供給問題を解く必要。

## 七・現行方案の実コスト（比較ベースライン）

cert-manager 維持のコストは高くない：

| 項 | コスト |
|---|---|
| cert-manager（controller+cainjector+webhook） | ~64 MB / 3 Pod |
| ディスク | 4 イメージ（startupapicheck は掃除可） |
| 運用 | `g41-cert-reload.timer` が配布を既に処理、全自動 |

対して nginx ネイティブ ACME へ移行は：nginx 降格、自前モジュールビルドチェーン、
hy2/dns の証明書供給源改造、永続ストレージ導入 —— **コストは効果を遥かに上回り、
中核機能（ワイルドカード）は実現不能。**
