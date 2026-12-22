# k3s 施設評価：資源最適化余地と k3s 体系への全量移行

[中文](../zh/k3s-facility-assessment.md) | [English](../en/k3s-facility-assessment.md) | 日本語 | [偽中国語](../pcn/k3s-facility-assessment.md)

> 過去の評価。`kits add` は廃止、`kits assemble` と `Kit` は旧提案。削除前に参照を再確認。現行は[配備手順](deploy-playbook.md)参照。

評価対象：G41KiTS の自社 VPS（`homete`）上の k3s デプロイ。
結論先行：**資源最適化には明確な余地がある（約 200–300MB 常駐メモリ + ~3GB ディスクの節約）；
ただし「全運用作業を k3s へ移行」はアーキテクチャ上誤った方向** —— 移すべきは一部だけ。

---

## 一・現状ベースライン（実測、推定でない）

ホスト：1.6GB RAM / 2GB swap + 1.4GB zram、99GB ディスク（32GB 使用）。

### メモリ占有

| 構成 | 実測 | 割合 |
|---|---|---|
| **k3s 制御面**（k3s server + containerd） | **457 MB** | 最大単項 |
| redis Pod（redis + api + tracker） | 121 MB | |
| blc Pod | 73 MB | |
| hako Pod | 42 MB | |
| hy2 Pod | 39 MB | |
| nginx Pod | 19 MB | |
| dns Pod | 17 MB | |
| download Pod | 16 MB | |
| **業務 Pod 合計** | **327 MB** | |
| cert-manager（controller+cainjector+webhook） | ~64 MB | 3 Pod |
| coredns | 24 MB | |
| ホスト級（ntpd/fail2ban/init/sshd 等） | ~90 MB | |

`free -m`：used 1049MB / available 591MB。swap 使用 398MB、zram 481MB
—— **スワップが既に使われておりメモリが逼迫している**、これが最重要の信号。

### ディスク

| 項 | 実測 |
|---|---|
| containerd イメージ庫 | 8.6 GB |
| （うち overlayfs スナップショット層） | 5.7 GB |
| tmpfs kine 状態庫 | 17 MB |

イメージ庫に**78 の参照**があり、多数の歴史層と削除済みモジュールのイメージを含む。

---

## 二・資源最適化余地（効果順）

### A. イメージ庫の掃除 —— 顕在 ~750MB + さらに歴史層（ゼロリスク、即実行推奨）

**どの Pod からも参照されていない**と確認済みのイメージ（`status.containerStatuses[].imageID` を個別照合）：

| イメージ | サイズ | 削除可の理由 |
|---|---|---|
| `g41k3s/tracker:local` | 440.2 MB | tracker は api プロセスへ統合済み、Deployment の参照なし |
| `rancher/local-path-provisioner` | 85.2 MB | k3s は `--disable local-storage`、PVC なし |
| `ghcr.io/zhaofengli/attic:latest` | 82.9 MB | attic モジュール削除済み |
| `g41k3s/hexo:local` | 78.7 MB | hexo モジュール削除済み |
| `g41k3s/acme:local` | 35.6 MB | acme は k3s 下で退役（cert-manager が代替） |
| `ghcr.io/stakater/reloader` | 14.6 MB | **本デプロイはそのコントローラを導入していない**（nginx は自带 sidecar） |
| `cert-manager-startupapicheck` | 13.7 MB | helm 導入時一度だけ使用 |
| **顕在合計** | **~751 MB** | |

さらに**同名複数 digest の堆積**（フローティング tag が新版を引き、旧層が未回収）：

| repo | 現存 digest 数 |
|---|---|
| `library/redis` | 5 |
| `library/nginx` | 3 |
| `adguard/dnsproxy` | 2 |

これらの歴史層は `k3s ctr images prune` が回収、実際の節約は層共有度次第 ——
イメージ庫全体 8.6GB、`prune` は通常その相当部分を回収できる。

> ⚠️ **注意**：`prune` は上記 tag が指す「現行版」参照も消す（例 `dnsproxy:latest`、`nginx:alpine`）、
> 次回スケジュール時に再取得。帯域に余裕があれば無害だが、確実を期すなら `--dry-run` か
> 個別 `k3s ctr images rm` を先に。

対策：選定イメージの削除を `g41-image-update.timer` の末尾に組み込む（週次自動回収）。

> 副次効果：イメージ層が減れば containerd のメタデータメモリも下がる。

### B. cert-manager の簡素化 —— ~40MB（中効果、要評価）

現状 3 Pod（controller / cainjector / webhook）で ~64MB。

- `cainjector`（21MB）：CA を webhook 設定へ注入するだけ、**19 日に一度**。
  0 に縮小し、必要時だけ一時起動できる。
- `webhook`（13MB）：Certificate/Issuer の妥当性を検証。発行フローが安定していれば
  `--enable-certificate-owner-ref` 以外の簡略経路、または存在を容認。
- **より根本的な選択**：単一ドメイン + 安定更新なら、もっと軽い方案
  （ホスト級 acme.sh で一度だけ署名 + Secret 手動配布）で cert-manager スタック全体
  （~64MB + 3 Pod のスケジュール）を省ける。ただし自動更新を失う —— 既存
  `g41-cert-reload.timer` との役割分担を再設計要。

**トレードオフ**：証明書自動化の価値 > 64MB、**controller は保持**を推奨、
cainjector の縮小を検討（節約は僅かだがリスクなし）。

### C. tmpfs-kine のメモリ代価（**触らない**）

kine 状態庫は `/dev/shm`（実 17MB、tmpfs 上限 817MB）。
1GB 安定の**土台**（journald/ディスク IO の阻塞が apiserver を固まらせる）、
物理メモリを使う代わりに制御面がディスク IO に引きずられない。**正しい設計、維持**。

### D. swappiness=60 は高め（調整可、低リスク）

現状 `vm.swappiness=60`、実測 398MB がスワップアウト済み。統一メモリ/zram 構成では
高すぎると不活性ページが早く swap へ入り、k3s のような遅延敏感サービスはスワップ後に応答が悪化。
10–20 へ下げ、カーネルが匿名ページを残し page cache を先に捨てるようにできる。

### E. 単一レプリカ構成自体が既に最適

7 業務 Pod は全て単一レプリカ、HPA なし、PDB なし、Service Mesh なし。
制御面で唯一の「浪費」は **k3s 組込みコンポーネントがオンデマンド停止不可**：
coredns（24MB）はクラスタ内 DNS のみだが nginx upstream が依存 —— 外せない。
`local-path-provisioner` は既に無効（PVC なし）。**ここに最適化余地なし。**

### F. k3s ディストリビューションを変える？（結論：非推奨、効果不明）

極限まで省メモリしたいなら k0s / microk3s / 純 kubelet+静的 Pod もあるが
k3s の単一バイナリ自己完結の利点を失い、移行リスク > 効果（予期 50–100MB のみ）。

### 最適化効果の集計

| 項 | 効果 | リスク | 提案 |
|---|---|---|---|
| A. イメージ掃除 | 顕在 ~750MB + prune でさらに | なし | **即実行** |
| B. cert-manager 簡素化 | ~20–40MB | 低 | 評価後 |
| C. tmpfs-kine | （逆方向） | — | **維持** |
| D. swappiness 低下 | 遅延間接改善 | 低 | 可 |
| F. ディストリ変更 | ~50–100MB | 高 | **しない** |

**予期合計**：約 750MB–2GB ディスク + 20–40MB 常駐メモリ、加えて遅延安定性の改善。

---

## 三・デプロイと保守の全操作を k3s へ移行できるか？

### 短答：全部は無理；だが**かなりの部分は移すべき**。

あなたの描く終態（sh は k3s ブートストラップだけ、モジュールの導入/削除は全て k3s 内）は
Kubernetes の慣用法と一致する。だが硬い制約に当たる：

### 硬制約：内容組立は宿主ファイルシステムに依存する

`g41.sh kits add` の本質は「コンテナをデプロイ」ではなく**宿主机上で内容を組み立てハードリンクする**：

```
kits/<m>/tile.json   --ln-->  .rd/data/tiles/<m>.json
kits/<m>/i18n/*.json --ln-->  .rd/data/i18n/<m>/*.json
kits/<m>/site/*.conf --ln-->  .gx/conf.d/{zones,upstreams,servers,locations}/
kits/<m>/webroot/*   --ln-->  .wr/
```

`ln -f` ハードリンクは**同じ inode を二つのパスが共有**、これが本プロジェクトの核心設計
（AGENTS.md「ハードリンク、シンボリックリンクに非ず」）。コンテナが読むのは
`hostPath` で `/opt/g41/...` をマウントしているから。

**三つの構造的事実**：

1. **Pod は自分で組立できない**。Pod 内のプロセスは `kits/` を見ない（マウントされた子ディレクトリだけ）、
   宿主机ファイルシステムを変えるべきでもない —— コンテナに host 書き込み権限を与えるのは安全後退。
2. **ハードリンクは k3s ネイティブ資源で表現できない**。ConfigMap はコピーでリンクでない；
   CSI/Projected volume も inode 共有を生まない。ConfigMap 化は「ソース変更＝即反映」の
   ゼロコピを失い、configMap には 1MB 上限（`.wr` とイメージ層ははるかに大きい）。
3. **k3s の宣言モデルは「望ましい状態がクラスタ内から導出可能」を仮定**、ここでは真源が
   **リポジトリソース + 宿主机組立結果**、クラスタ内から見えない。

だから「モジュール導入」の組立半分は**構造上ホストに属する**。

### だが本当の機会は：`g41.sh` に三種の責務が混在していること

| 責務 | 例 | k3s へ移行可否 |
|---|---|---|
| **① 宿主机組立** | tile/i18n/site のハードリンク、`.local` 注入 | ❌ 宿主必須 |
| **② クラスタ資源オーケストレーション** | `k3s apply`、ConfigMap 描画、rollout | ✅ 移すべき（Operator/CRD） |
| **③ 運用自動化** | 証明書配布、イメージ更新、健康チェック | ✅ timer あり、さらに移せる |

今 ①②③ 全部 1342 行の `g41.sh` に詰め込まれている。**実現可能な移行は ②③ をクラスタへ、
① は極薄の宿主層として残す。**

### 具体的移行ロードマップ（費用対効果順）

#### 第 1 歩：モジュールを CRD に（効果最大、あなたの構想の核心）

`Kit` CRD を定義：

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

**`kit-operator`**（Go/Rust または Python、クラスタ内実行）が reconcile：

- `spec.source` 下の `info.json` / `k3s/*.yaml` を読む
- 該当モジュールの Deployment/Service を `kubectl apply`（**② が入る**）
- nginx ConfigMap を描画（`k3s_nginx_conf_apply` を controller 論理へ）
- `depends` のトポロジ順と finalizer を維持（削除時は資源削除後に組立を清掃）

**効果**：`k3s apply` / `k3s conf` / 依存順序 / カスケード削除が全てクラスタ内宣言論理になり、
`g41.sh` の該当関数を削除できる。

**代価（重要）**：① のハードリンク組立を行う**宿主側エージェント**が依然必要。二設計：

- **(a) 特権 DaemonSet**：宿主 `/opt/g41` をマウント、operator がそこへ組立指令。
  代価はコンテナが host 書き込み権限を得る（安全考量）、ただし**`/opt/g41` サブツリー限定**、
  現在の ssh + bash より小さく監査可能。
- **(b) sh 組立 + CRD オーケストレーション維持**：組立は `./g41.sh kits add` の極薄版が行い、
  完了後 `Kit` CR を作成；operator はクラスタ側だけ。
  **推奨 (b)** ——「sh は必要インフラのみ」という意図に合い、特権コンテナを入れない。

#### 第 2 歩：運用定時タスクをクラスタへ

`g41-cert-reload` / `g41-image-update` は宿主 systemd timer —— だが作業内容
（kubectl、digest 比較、rollout）は**完全にクラスタ意味論内**。**CronJob** にできる：

| 現在 | 移行後 |
|---|---|
| `g41-cert-reload.timer` | CronJob `cert-reload`（15 分ごと）+ ServiceAccount RBAC |
| `g41-image-update.timer` | CronJob `image-update`（毎週日曜） |
| `g41-image-build.sh` | 宿主に残す（containerd socket + 構築キャッシュ必要） |

**効果**：宿主 kubectl 不要、`/var/lib/g41` 状態ディレクトリ不要、ログは `kubectl logs` に統一、権限は RBAC ServiceAccount へ縮小。
**代価**：CronJob はクラスタ稼働が前提（宿主 timer は apiserver 停止時も診断できる）——
**宿主側の「見張り番」を一つ残す**ことを推奨、クラスタ自体の監視用。

#### 第 3 歩：健康チェックと自己修復

現状は Pod livenessProbe（十分）。追加可：
- Prometheus Operator は重すぎる；軽量方案：CronJob が定期に各エンドポイントを探り、
  異常時 Event を書く（`kubectl get events` 可視）または通知を起こす。

### 移行後に `g41.sh` に残るもの（残すべきもの）

```
./g41.sh init k3s        # k3s + tmpfs-kine + ホスト調律 + Apply base
./g41.sh kits assemble   # ① 宿主組立（ハードリンク）+ Kit CR 作成/更新
./g41.sh k3s build       # ローカルイメージ構築（containerd + buildkit socket 必要）
./g41.sh kits pack       # アーカイブ（純宿主ファイル操作）
./g41.sh kits verify     # L1–L4 検証（info.json + 組立結果確認）
```

予期：`g41.sh` は 1342 行から ~400 行へ。**これはあなたの目標に合う。**

### 移行しない部分

- ❌ **組立ハードリンク**（構造上宿主、上記硬制約）
- ❌ **イメージ構築**（containerd/buildkit socket と宿主カーネル/GPU 必要）
- ❌ **ホスト調律**（journald/zram/swappiness は宿主管轄）
- ❌ **k3s 自身のブートストラップ**（これこそ sh に残してほしいもの）

---

## 四・結論と推奨順序

### 資源最適化

1. **即時**：イメージ庫掃除（~3GB、ゼロリスク）
2. **今週**：`vm.swappiness` 60 → 10–20
3. **評価後**：cert-manager cainjector 縮小（~20MB）

### アーキテクチャ移行

方向は正しい、だが**「モジュール管理」を組立とオーケストレーションに分ける**：

| 段階 | 内容 | 予期 |
|---|---|---|
| P1 | `Kit` CRD + operator を定義、既存 `k3s apply/conf` を引き取る | `g41.sh` -~300 行 |
| P2 | `cert-reload`/`image-update` を CronJob + RBAC へ | さらに ~200 行 |
| P3 | 宿主見張り番 + 極薄組立層を残す | 終態 ~400 行 |

**終態**：`sh` は ① k3s ブートストラップ、② 宿主内容組立、③ ローカルイメージ構築；
**それ以外（モジュール編成、カスケード削除、証明書配布、イメージ巡検、健康巡検）全部クラスタ内で宣言的に。**

これは k3s の慣用法であり、本プロジェクトの「ハードリンク + hostPath + ソース即真源」の利点も保つ
——「全 k3s 化」のためにゼロコピ組立を犠牲にする必要はない。

### あなたに決めてほしい二点

1. **組立に特権 DaemonSet を入れるか**？**入れない**ことを推奨（(b) 案維持）、
   最小権限で「全部クラスタへ」の純粋さを手放す。
2. **cert-manager を残すか**？controller 保持、cainjector 縮小を推奨。
   極限的に省メモリするなら宿主 acme.sh へ全置換、ただし自動更新を失う。
