# モジュール reconciler（v2）— 日本語要約

> 中国語版が正本：[kits-reconciler-v2.md](../zh/kits-reconciler-v2.md)。

## 1. CRD `Module`

`kits.g41.moe/v1alpha1`、namespace `g41`、短名 `mod`。
`spec` と `status` の唯一の書き手は reconciler。

## 2. RBAC

| リソース | 動詞 | 理由 |
|---|---|---|
| `modules.kits.g41.moe` | get/list/watch/create/update/patch/delete | spec 読み、spec/status 書き、孤児の prune |
| `g41` の ConfigMap | get/list/create/update/patch | サイト断片、content/api-src |
| Deployment/Service | get/list/create/update/patch | workload |
| Secret | get（読み取り専用） | `.local` と証明書 |

## 3. 入力とマウント

Job はリポジトリのコピーを `/opt/g41` にマウントする（読み書き：リポジトリコピー、
persist、`.local` の配置）。`kits/` はその配下。

## 4. 出力

| 出力 | 書き手 | 消費者 |
|---|---|---|
| `nginx-conf-zones/upstreams/servers/locations` | reconciler | nginx |
| Deployment/Service | reconciler | k3s |
| `Module` spec/status | reconciler | `kits status --cluster` |
| `g41-content` | `g41.sh kits content`（reconciler は書かない） | api |
| `g41-api-src` | `g41.sh kits api-src`（reconciler は書かない） | redis |

## 5. 受け入れ

配置機で `--apply` を一度実行し、Job が `Complete` に達し、29 個の Module CR が
`Ready` であること。`kits reconcile` がこれを包む。

## 6. 実装言語

`develop/reconcile.mjs`。Job（TTL 300s）として実行され、イメージは
`k3s/reconciler/Dockerfile` から作る `g41k3s/reconciler:local`。
