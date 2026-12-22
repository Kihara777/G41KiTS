# k3s 施設評価：資源最適化余地與全運用移行

[中文](../zh/k3s-facility-assessment.md) | [English](../en/k3s-facility-assessment.md) | [日本語](../ja/k3s-facility-assessment.md) | 偽中国語

> 歴史評価、非現行手順。旧 `kits add` 廃止、`kits assemble` 與 `Kit` 旧提案。現行参照：[部品開発指南](kits-module-guide.md)・[配備手順](deploy-playbook.md)。削除候補要再確認。

対象：自営 VPS（`homete`）上之 G41KiTS k3s 配備。当初見込常駐記憶 200–300MB、記憶装置約 3GB 節約、下記個別集計更保守的。**全運用一括移行不適切、部分移行推奨**。

## 一・当時之実測基準

宿主：RAM 1.6GB、swap 2GB + zram 1.4GB、記憶装置 99GB（使用 32GB）。

### 記憶占有

| 構成 | 実測 |
|---|---|
| **k3s 制御面**（k3s server + containerd、最大単項） | **457 MB** |
| redis Pod（redis + api + tracker） | 121 MB |
| blc Pod | 73 MB |
| hako Pod | 42 MB |
| hy2 Pod | 39 MB |
| nginx Pod | 19 MB |
| dns Pod | 17 MB |
| download Pod | 16 MB |
| **業務 Pod 合計** | **327 MB** |
| cert-manager（controller+cainjector+webhook、3 Pod） | 約 64 MB |
| coredns | 24 MB |
| 宿主級（ntpd/fail2ban/init/sshd 等） | 約 90 MB |

`free -m`：used 1049MB / available 591MB。swap 使用 398MB、zram 481MB。当時注目点：既有 swap 使用、記憶逼迫之兆候。

### 記憶装置

| 項 | 実測 |
|---|---|
| containerd image 庫 | 8.6 GB |
| 内 overlayfs 保存層 | 5.7 GB |
| tmpfs kine 状態庫 | 17 MB |

参照 78 件、旧層與削除済部品之 image 多数。

## 二・資源最適化余地（効果順）

### A. image 庫整理：明示約 750MB + 旧層

当時逐一照合 `status.containerStatuses[].imageID`、以下無稼働 Pod 参照。**非稼働不等於削除安全**、別途確認 Job・停止中業務・復旧用参照。

| image | 容量 | 当時之候補理由 |
|---|---|---|
| `g41k3s/tracker:local` | 440.2 MB | tracker 統合至 api 工程、無 Deployment 参照 |
| `rancher/local-path-provisioner` | 85.2 MB | `--disable local-storage`、無 PVC |
| `ghcr.io/zhaofengli/attic:latest` | 82.9 MB | attic 部品削除済 |
| `g41k3s/hexo:local` | 78.7 MB | hexo 部品削除済 |
| `g41k3s/acme:local` | 35.6 MB | k3s 使用 cert-manager 代替 acme |
| `ghcr.io/stakater/reloader` | 14.6 MB | 未導入該 controller、nginx 自有 sidecar |
| `cert-manager-startupapicheck` | 13.7 MB | helm 導入時一回使用 |
| **明示合計** | **約 751 MB** | 共有層未控除 |

同名複数 digest 蓄積（浮動 tag 取得新版、旧層未回収）：

| repo | digest 数 |
|---|---|
| `library/redis` | 5 |
| `library/nginx` | 3 |
| `adguard/dnsproxy` | 2 |

旧層回収候補 `k3s ctr images prune`。実効節約依存層共有度。庫全体 8.6GB、回収可能量非確定。

> 注意：`prune` 可能削除現行 tag 参照（`dnsproxy:latest`、`nginx:alpine` 等）、次回配置必要再取得。事前確認当該版 `--dry-run` 対応有無、又個別検討 `k3s ctr images rm`。本地専用 image 要先確保復旧手段。

当時提案：`g41-image-update.timer` 末尾追加選定対象週次回収。副次効果：層削減可能減少 containerd 管理情報記憶。

### B. cert-manager 簡素化：約 40MB、要評価

3 Pod（controller / cainjector / webhook）合計約 64MB。

- `cainjector`（21MB）：注入 CA 於 webhook 設定。当時観測 19 日一回、検討平常時縮小至 0、必要時一時起動。
- `webhook`（13MB）：検証 Certificate/Issuer。発行安定後検討簡略化、又維持現状。`--enable-certificate-owner-ref` 非代替検証手段。
- 単一領域且更新安定時別案：宿主 acme.sh 発行、手動配布 Secret。省略 cert-manager 全体（約 64MB + 3 Pod 配置）、代価喪失自動更新、要再設計 `g41-cert-reload.timer` 分担。

**相反関係**：証明書自動化価値 > 64MB。推奨保持 controller、縮小 cainjector 前確認更新影響。

### C. tmpfs-kine 記憶代価：維持

kine 配置於 `/dev/shm`（実 17MB、tmpfs 上限 817MB）。1GB 安定之基礎：journald・装置 IO 阻塞可能凍結 apiserver。以物理記憶交換制御面 IO 独立、維持設計。

### D. swappiness=60 偏高

`vm.swappiness=60`、実測 swap 398MB。統一記憶・zram 構成時、過高値促進不活性頁早期退避、影響 k3s 応答。検討 10–20、保留匿名頁、優先回収 page cache。

### E. 単一複製構成既最小

7 業務 Pod 全単一複製、無 HPA・PDB・Service Mesh。内蔵部品難動的停止。coredns（24MB）供給内部 DNS、nginx upstream 依存、不可省略。`local-path-provisioner` 既無効（無 PVC）。本項無余地。

### F. 変更 k3s 配布版：非推奨

極限節約案：k0s / microk3s / 純 kubelet + 静的 Pod。喪失 k3s 単一二進自己完結利点、移行危険 > 予期効果（50–100MB）。

### 効果集計

| 項 | 効果 | 危険 | 提案 |
|---|---|---|---|
| A. image 整理 | 明示約 750MB + 旧層 | 誤削除 | 先確認参照 |
| B. cert-manager 簡素化 | 約 20–40MB | 更新影響 | 評価後 |
| C. tmpfs-kine | 逆効果 | — | 維持 |
| D. swappiness 低下 | 間接改善遅延 | 低 | 可 |
| F. 配布版変更 | 約 50–100MB | 高 | 不採用 |

個別予期合計：記憶装置約 750MB–2GB + 常駐記憶 20–40MB、遅延安定性改善。

## 三・全部配備與保守操作可移行至 k3s 乎

### 結論：部分移行

目標「sh 只担当 k3s 初期化、部品導入・削除全部於 k3s 内」符合 Kubernetes 慣例、但存在制約。

### 制約：旧内容組立依存宿主書類体系

旧 `g41.sh kits add` 本質非容器配備、乃宿主内容組立與硬連結：

```
kits/<m>/tile.json   --ln-->  .rd/data/tiles/<m>.json
kits/<m>/i18n/*.json --ln-->  .rd/data/i18n/<m>/*.json
kits/<m>/site/*.conf --ln-->  .gx/conf.d/{zones,upstreams,servers,locations}/
kits/<m>/webroot/*   --ln-->  .wr/
```

`ln -f` 二経路共有同一 inode、当時之核心設計。容器経由 `hostPath` 読取 `/opt/g41/...`。

1. 旧業務 Pod 不可自行組立。工程只見掛載部分、不見 `kits/`。付与宿主書込権限乃安全後退。
2. k3s 標準資源無硬連結表現。ConfigMap 複製、CSI/Projected volume 不共有 inode。移行 ConfigMap 喪失即時反映零複製、且存在 1MB 上限（`.wr` 與 image 層遠超）。
3. k3s 宣言模型前提：可自集団内部導出所望状態。当時真源為倉庫原稿 + 宿主組立結果、内部不可見。

故旧部品導入之組立部分帰属宿主。

### 機会：`g41.sh` 三種責務混在

| 責務 | 例 | 移行可否 |
|---|---|---|
| ① 宿主組立 | tile/i18n/site 硬連結、`.local` 注入 | 宿主必要 |
| ② 資源編成 | `k3s apply`、ConfigMap 生成、rollout | 推奨 Operator/CRD |
| ③ 運用自動化 | 証明書配布、image 更新、健康検査 | 既有 timer、更可移行 |

当時 `g41.sh` 全 1342 行。方針：移行 ②③、残留 ① 為極薄宿主層。

### 具体移行案（費用対効果順）

#### 第一段：部品 CRD 化

旧提案 `Kit` CRD：

```yaml
apiVersion: g41.moe/v1
kind: Kit
metadata: { name: hy2 }
spec:
  source: { ref: "kits/hy2" }     # 宿主パス（hostPath 可視）
  compose: hub
  depends: [nginx]
status:
  phase: Ready
  assembledHash: "sha256:..."     # 組立内容フィンガープリント
```

`kit-operator`（Go/Rust 又 Python、集団内実行）担当 reconcile：

- 読取 `spec.source` 下 `info.json` / `k3s/*.yaml`。
- `kubectl apply` 該当部品 Deployment/Service。
- 生成 nginx ConfigMap（移動 `k3s_nginx_conf_apply` 至 controller）。
- 維持 `depends` 位相順與 finalizer、削除資源後清掃組立。

効果：`k3s apply` / `k3s conf` / 依存順 / 連鎖削除全部宣言化、可削除 `g41.sh` 相当関数。

代価：仍必要宿主側組立代理。二案：

- (a) 特権 DaemonSet 掛載宿主 `/opt/g41`、operator 発行組立指令。容器取得宿主書込権限、限定 `/opt/g41` 部分木、較 ssh + bash 範囲小、可監査。
- (b) **推奨** sh 組立 + CRD 編成。極薄版 `./g41.sh kits add` 組立完了後作成 `Kit` CR、operator 只担当集団側。無特権容器、sh 只負担必要基盤。

#### 第二段：運用定時作業移行

宿主 systemd timer `g41-cert-reload` / `g41-image-update` 作業内容（kubectl、digest 比較、rollout）可移行 CronJob。

| 当時 | 移行後 |
|---|---|
| `g41-cert-reload.timer` | CronJob `cert-reload`（15 分毎）+ ServiceAccount RBAC |
| `g41-image-update.timer` | CronJob `image-update`（毎週日曜） |
| `g41-image-build.sh` | 宿主残留（必要 containerd socket + 構築緩衝） |

効果：宿主 kubectl 與 `/var/lib/g41` 状態目録不要、記録統一 `kubectl logs`、権限縮小至 RBAC ServiceAccount。代価：CronJob 前提集団稼働。宿主 timer 可於 apiserver 停止時診断、推奨残留一監視役。

#### 第三段：健康検査與自己修復

当時 Pod livenessProbe 充分。Prometheus Operator 過重、軽量案 CronJob 定期探査各接続点、異常時記録 Event（`kubectl get events` 可見）又通知。

### 移行後 `g41.sh` 残留案（非現行指令表）

```
./g41.sh init k3s        # k3s + tmpfs-kine + ホスト調律 + Apply base
./g41.sh kits assemble   # ① 宿主組立（ハードリンク）+ Kit CR 作成/更新
./g41.sh k3s build       # ローカルイメージ構築（containerd + buildkit socket 必要）
./g41.sh kits pack       # アーカイブ（純宿主ファイル操作）
./g41.sh kits verify     # L1–L4 検証（info.json + 組立結果確認）
```

予期：`g41.sh` 自 1342 行縮小至約 400 行。

### 非移行部分

- 組立硬連結（宿主依存）。
- image 構築（containerd/buildkit socket 與宿主 kernel/GPU）。
- 宿主調整（journald/zram/swappiness）。
- k3s 初期化。

## 四・結論與推奨順序

### 資源最適化

1. 当初即時案：整理 image 庫（概算約 3GB、事前要再確認）。
2. 当週案：`vm.swappiness` 60 → 10–20。
3. 評価後：縮小 cert-manager cainjector（約 20MB）。

### 構造移行

区分部品管理為組立與編成：

| 段階 | 内容 | 予期 |
|---|---|---|
| P1 | 定義 `Kit` CRD + operator、引継既存 `k3s apply/conf` | `g41.sh` 約減 300 行 |
| P2 | 移行 `cert-reload`/`image-update` 至 CronJob + RBAC | 更減約 200 行 |
| P3 | 残留宿主監視役 + 極薄組立層 | 終態約 400 行 |

終態案：`sh` 只担当 k3s 初期化、宿主内容組立、本地 image 構築。部品編成、連鎖削除、証明書配布、image 巡検、健康巡検全部集団内宣言化。保留当時「硬連結 + hostPath + 原稿即真源」零複製利点。

### 要決定二点

1. 組立採用特権 DaemonSet 乎？推奨不採用、選 (b) 最小権限。
2. 保留 cert-manager 乎？推奨保持 controller、検討縮小 cainjector。極限節約可替換為宿主 acme.sh、但喪失自動更新。
