# 評価：nginx 内蔵 ACME 代替 cert-manager 之可能性

[中文](../zh/nginx-native-acme-assessment.md) | [English](../en/nginx-native-acme-assessment.md) | [日本語](../ja/nginx-native-acme-assessment.md) | 偽中国語

> 以下為評価時点之実測與仕様、非最新版保証。

## 結論

**評価時点移行不可**。二点制約、第一決定的：

1. nginx 内蔵 ACME 非対応 **DNS-01**。発行 `*.g41.moe` 総称証明書必須 DNS-01。
2. 追加領域 `maidkihara.moe` / `kitsunori.moe` 解決先 Cloudflare、非本 VPS。当時構成無直接 HTTP-01 検証経路。

第二可調整、第一必要上流実装。

## 一・nginx 内蔵 ACME 概要

F5 於 nginx 1.29.0 導入 `ngx_http_acme_module`。nginx 自身担当 ACMEv2 発行・更新、無需 certbot/cert-manager 等外部依頼者。

- 公式文書（OSS 版）：<https://nginx.org/en/docs/http/ngx_http_acme_module.html>
- 原稿：<https://github.com/nginx/nginx-acme>
- Plus 文書：<https://docs.nginx.com/nginx/admin-guide/dynamic-modules/acme/>
- Let's Encrypt 公告：<https://letsencrypt.org/2025/09/11/native-acme-for-nginx.html>
- 公開記事：<https://blog.nginx.org/blog/native-support-for-acme-protocol>

配布形態二種：`nginx-module-acme`（OSS）與 `nginx-plus-module-acme`（商用購読）。実測 OSS 版存在、Plus 非必須。

### 設定例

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

| 指令 | 役割 |
|---|---|
| `acme_issuer name { ... }` | 定義発行者（`uri` 必須、指定 ACME directory） |
| `challenge type` | 文書列挙 `http-01` 與 `tls-alpn-01` |
| `state_path path\|off` | 永続保存勘定鍵・証明書・秘密鍵、再起動時必須 |
| `acme_certificate issuer [identifiers] [key=alg]` | server 内発行証明書 |
| `$acme_certificate` / `$acme_certificate_key` | 供 `ssl_certificate*` 使用 |

## 二・決定的制約：無 DNS-01

評価時参照上流 main 與 v0.3.1 README：

> **- Only HTTP-01 challenge type is supported**

一方 `challenge` 文書列挙 `http-01`（`http`）與 `tls-alpn-01`（`tls-alpn`）。両者共通点：**無 `dns-01`**。

### 致命的理由

当時証明書 SAN（`kubectl get secret g41-tls` 実測）：

```
DNS:*.g41.moe, DNS:g41.moe, DNS:kitsunori.moe, DNS:maidkihara.moe
```

`*.g41.moe` 為総称識別子。ACME（RFC 8555）環境下、此種発行必要 DNS-01。HTTP-01 必要配置語彙於 `<domain>/.well-known/acme-challenge/`、総称名非具体宿主、不可代替 DNS 検証。

### 当時構成成立理由

cert-manager 使用 **Cloudflare DNS01 solver**：

```yaml
solvers:
- dns01:
    cloudflare:
      apiKeySecretRef: { key: CF_Key, name: g41-env }
    cnameStrategy: Follow
```

経由 Cloudflare API 書込 `_acme-challenge` TXT 記録、即 nginx 部品欠落機能。

## 三・第二制約：追加領域不直結本機

| 領域 | 当時解決先 |
|---|---|
| `g41.moe` | 本 VPS（`160.251.214.39` / IPv6） |
| `maidkihara.moe` | Cloudflare（`2606:4700:3032::6815:2a64`） |
| `kitsunori.moe` | Cloudflare（`2606:4700:3031::6815:2bd6`） |

HTTP-01 要求 CA 到達 `http://<domain>/.well-known/acme-challenge/<token>`。追加二領域経由 Cloudflare 代理、nginx 受信 CF 要求。当時 `g41.moe` 端口 80 直接転送 HTTPS：

```
HTTP/1.1 301 Moved Permanently
Location: https://g41.moe/.well-known/acme-challenge/x
```

ACME 許容転送、但必要確保検証要求到達本機、該当 location 応答 200。調整案：追加領域設定 DNS-only、解除 CF 代理、直接指定 VPS。即使解決第二項、仍不可発行総称証明書。

## 四・其余実測要因

### 4.1 OSS 包実在（非 Plus 専用）

nginx.org 公式 Alpine 倉庫実測：

```
P:nginx-module-acme
V:1.29.8.0.3.1-r1
A:x86_64
```

包版番号 `<nginx 版>.<部品版>`、構築依存 nginx 本体版。

### 4.2 版不一致

| 対象 | 版 |
|---|---|
| 本機 nginx | 1.31.5 |
| 倉庫 nginx-module-acme 最高対応版 | 1.29.8 |

動的部品必要本体同版與互換構築設定（ABI）。不可於 1.31 読込 1.29 部品。採用案：降格 nginx 至 1.29.8、又自行構築対応 1.31.5 部品。前者抵触追随上流方針、後者必要 nginx 更新毎再構築。

### 4.3 Alpine 公式倉庫未収録

実測 `edge/community` APKINDEX 之 `nginx-module` 件数 0。必要追加 nginx.org 倉庫（`https://nginx.org/packages/mainline/alpine/...`）與署名鍵、又自行構築 image。

### 4.4 k3s 宣言模型適合度低

- `acme_certificate` 於 server 内結合証明書発行與 vhost 設定。cert-manager 使用独立 `Certificate` CR、分離 nginx。
- `kubectl get certificate` / `describe` 可確認有効期・更新時期。移行後只見 `state_path` 與 nginx 誤謬記録。
- `state_path` 必要永続化、否則再起動喪失勘定鍵與証明書。k3s 必要 PVC 又 hostPath。当時 `local-storage` 無効、刻意不使用 PVC。

### 4.5 既存 `g41-cert-reload.timer` 関係

nginx 自身保有 `$acme_certificate`、秘密鍵残留於 `state_path`、**不生成 k3s Secret**。非 nginx 消費者 `hy2` 與 `dns` 直接掛載 `g41-tls` Secret、移行後喪失供給源。代替案追加自 `state_path` 至 Secret 同期器、更複雑。

## 五・総評

| 項 | 評価 |
|---|---|
| OSS 可用性 | 実在、非 Plus 専用 |
| **総称証明書** | **非対応、決定的制約** |
| 追加領域 | 可調整 |
| 版一致 | 要降格又自行構築 |
| Alpine 包 | 要外部倉庫又自行構築 |
| k3s 適合度 | 抵触宣言模型與無 PVC 設計 |
| 複数消費者 | 無 Secret、hy2/dns 喪失供給源 |

**結論：不移行。維持 cert-manager + Cloudflare DNS01**。主因総称名必要 DNS-01、加之 Secret 供給中断。

## 六・再評価条件

1. 上流 nginx-acme 実装 DNS-01、総称名検証可能。
2. 放棄総称名、明示列挙全部子領域、改用 HTTP-01。代価：追加毎変更設定與再発行、追加領域仍必要確保到達本機。
3. 削減 cert-manager 3 Pod（約 64MB）成為必須条件。仍要先解決 hy2/dns 証明書供給。

## 七・当時構成実費用（比較基準）

| 項 | 費用 |
|---|---|
| cert-manager（controller+cainjector+webhook） | 約 64 MB / 3 Pod |
| 記憶装置 | image 4 個（startupapicheck 当時整理候補） |
| 運用 | `g41-cert-reload.timer` 自動配布 |

移行必要 nginx 版調整、部品構築体系、hy2/dns 供給源改造、永続記憶導入。**費用遠超効果、且未実現核心機能**。
