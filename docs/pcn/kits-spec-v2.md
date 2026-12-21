# KITS 模組系統 v2（k3s・偽中国語版）

**状態：実装済（2026-12-21 再審：契約監査 36/36 適合）。**

## 一・目標

1. **基礎層固定**：nginx + 基礎 nginx.conf、home、redis、dns、証明書は `init` 時準備完了、模組生命周期不参加。
2. **模組層動態増減**：純内容・純服務・両方、同一目録規範表現。
3. **目録即規範**：`kits/<m>/` 唯一期望状態、手動安装一覧不要。
4. **単一書者**：reconciler 読目録、対照、写集群；人直接 `kubectl apply` 不要。
5. **状態照会可**：各模組 CRD status、`kits status` 与 `kubectl get modules` 同読。

**非目標**：nginx/home/redis/dns/cert-manager 再書不要；Helm 導入不要；模組作者成コード不要。

## 二・階層

| 層 | 内容 | 生命周期 |
|---|---|---|
| **core** | nginx（基礎 conf）、home、redis（+ API）、dns、cert-manager/`g41-tls` | `init k3s` 一括；install/uninstall 無；`kits disable` 不触 |
| **module** | 磁貼、応用、短鏈接、子服務（hako/aria2/bt/tracker/blc/dsh-relay/ajar…） | reconcile 管理 |
| **bypass** | hy2（hostNetwork、独立 UDP 443） | init 保証；模組系統**常時跳過**；mihomo 依存 |

core 与 module 接触面二処：

1. nginx 四 include 目録（`conf.d/{zones,upstreams,servers,locations}`）；
2. Redis 鍵空間（`data:` / `i18n:`）。

## 三・模組接口

`kits/<m>/info.json`（v2 字段；`provides` 削除済、型表 `kits/types.json`）：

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

- `kind` 明示宣言；`content` / `site` / `k3s` 按需出現。
- **多容器 pod**：同組模組共用 `k3s.pod`；一モジュール Deployment（全容器含）提供、他は `containers` と `services` のみ宣言。reconcile 組単位集計；**容器名/端口/volume 衝突検証実装済**（重複 → `Degraded`）。
- **`.local`**：部署者私有入力、不入庫・不入 ConfigMap・不入影像。`target` 是 persist 目録内相対路径。
- `depends` 仍用 install 順；`requires` **実装済**（reconcile 拓扑順、validate 存在確認）。

## 四・五本管道

| # | 入力 | 産物 | 消費者 |
|---|---|---|---|
| 1 | `content` 文件（tile/app/link/i18n/data） | ConfigMap `g41-content` + `_map.json` | redis loader → Redis → 前端 |
| 2 | API 源码 | ConfigMap `g41-api-src` | redis Pod `/app/server.js` |
| 3 | 影像 | containerd `g41k3s/<模組>:<版本>` | Deployment |
| 4 | `k3s/` 清単 | Deployment / Service | 集群 |
| 5 | `site/` 四段 | ConfigMap `nginx-conf-{zones,upstreams,servers,locations}` | nginx |

第 5 本次追加：**単一来歴从 `.gx` 改 `kits/<m>/site/`**。鍵名既存形 `<prefix>-<module>.<ext>` 踏襲。

## 五・生命周期

### init

```
g41.sh init k3s
  ├─ 宿主層：k3s 導入、tmpfs-kine、宿主調律
  └─ k3s 層：k3s/base + kits/<core> k3s 清単（`k3s stage` apply）
       ↓
     core ready（六判定）
       ↓
     exit 0、「core 就緒、模組安装可」
```

- **冪等**：再実行只補欠、不重建已就緒 core。
- **失敗指名**：任一 ready 判定不通、非零返、名指。
- core ready 判定：cert-manager 1/1 + `g41-tls` 有 `tls.crt`/`tls.key`；redis 1/1 + `ping=PONG`；home 1/1 + `/` 200；dns 1/1；nginx 1/1 + `/` 200；hy2 1/1。

### install / disable / enable

```
kits install <m>   → .local 検証 → 影像構築 → content/api-src 刷新 → reconcile 起動
kits reconcile     → Job 実行 develop/reconcile.mjs --apply：
                      content/site/workload 描画 → apply → Module CR 与 status 書
kits disable <m>   → state/disabled/<m> 書 → reconcile；site 与 workload 撤回、phase=Disabled
kits enable <m>    → state/disabled/<m> 消 → reconcile；site/workload 復元、phase=Ready
kits uninstall <m> → kits disable 別名（v2：卸载即禁用、不刪対象）
```

**phase 値**：`Pending` / `Ready` / `MissingLocal` / `Degraded` / `Disabled`。`Ready` 是「有効且観測就緒」；**独立 `Enabled` 無**。

**卸载非刪除、是禁用。** 模組目録与 CR 保留；撤回是 reconciler 描画 site 与 workload。`kits uninstall` 是 `kits disable` 別名。

**persist 退避/復元実装済**：`kits disable` 退避至 `kits/<m>/.persist/`、`kits enable` 復元。

`kits upgrade` / `kits rollback` 実装済（`--to <ver>`、`--no-apply`）。

### .local 是阻塞判定

`local` 宣言文件欠落・不可読・空 → phase `MissingLocal`、**workload 不 apply**、「模組 / 文件 / 対象」報告。
`kits validate` 用 `kubectl apply --dry-run=client` 解析 `k3s/*.yaml`；**`hostPath` 遡及検査実装済**（validate）。

## 六・状態台帳（CRD `Module`）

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

- `kits status` 主表読 `kits/*/info.json`（目録事実）、`--cluster` 段読 CR 与 Deployment；**不読 `G41_KITS`**。
- `G41_KITS` 是 compose 路径記帳（`kits add` 退役）、v2 不依存。
- CRD 的 `spec` 与 `status` **都由 reconciler 書**——「目録 → 集群」唯一書者；`kits install/disable/enable` 只写 `state/disabled/<m>` 并起動一次 reconcile Job。

## 七・core 包

**実際形態**：独立 `core/` 目録無。core 二部構成：

- `k3s/base/`：cert-manager、reloader、Namespace 等集群級資源；
- `kits/<core>/k3s/`：nginx、home、redis、dns 的 Deployment/Service、`k3s stage` 与模組清単一起 apply。

core 境界：`init k3s` 保証就緒；**無 `kind`**（reconciler 不書 Module CR）、`kits disable` 不触。`home` 持最小内容（基礎 i18n / data.home.*）、空 core 也能開主頁；磁貼/応用/鏈接全部由模組追加。

## 八・検収場景

最初検収模組：**両方**（`test-both`）。

| 段階 | 判定 |
|---|---|
| 安装 | `Module` phase=Ready；`g41-content` 約定鍵出現；`nginx-conf-locations` 出現 `<prefix>-test-both.conf`；Deployment 1/1；`kubectl get svc` 有 |
| 主頁 | `/` 200；`/data/tiles` 200 且含 test-both 条目 |
| 子服務 | `nginx -T` 有 location；curl 該路径非 404 |
| 禁用 | CR phase=Disabled；workload/site/内容鍵撤回；persist 在 `kits/test-both/.persist/` |
| 再有効 | persist 復元；phase 回 Ready |
| 失敗見本 | 削 `.local` 必需文件 → phase=MissingLocal、workload 不 apply |

三場景都過才叫「模組系統可用」。純内容・純服務二場景在 test-both 通過後各一回。

## 九・移行：`k8s` → `k3s`（完了）

| 旧 | 新 | 結果 |
|---|---|---|
| `kits/*/k8s/` | `kits/*/k3s/` | 改名済 |
| `k8s.pod` | `k3s.pod` | 改名済 |
| `G41_BACKEND=k8s` | `G41_BACKEND=k3s` | 改名済 |
| `docs/*/k8s-migration.md` | `k3s-migration.md` | 改名済 |
| 影像前缀 `g41k8s/` | `g41k3s/` | 改名済 |

`kubectl` 不動——Kubernetes 的 CLI、非劇離混用。API group `*.k8s.io` 保留（上游物）。

## 十・未定項

1. **site 正規化**：四 ConfigMap 保（既定）、或一 `nginx-conf`？
2. **core 梱包**：`k3s/base` + `kits/<core>/k3s`（実際形態、§7）。
3. **reconciler 形**：Deployment（常駐）或 Job（手動/定期）？最初検収用 Job、安定後常駐。
