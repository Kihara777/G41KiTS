# G41KiTS → k3s 移行手順

> 中国語版が正本：[k3s-migration.md](../zh/k3s-migration.md)。
> 本ページは全文翻訳；章構成とコマンドは中国語版と揃える。

Docker Compose から k3s への移行 runbook。**双トラック共存、データ移行ゼロ、いつでもロールバック可能**。

## 0. 前提条件（先に必須）

- **メモリ ≥ 2GB**。1GB VPS でも実測で動く（下の「1GB 実戦配置」参照）が、長期はアップグレード推奨。
- リポジトリが最新に同期済み（`k3s/`、`kits/*/k3s/`、新 `g41.sh` を含む）。
- 最初にフルバックアップ推奨：`./g41.sh kits pack -SAL`

## 0.1 1GB VPS 実戦配置（本移行で使用）

> **現状更新（移行後）**：移行後、VPS は 958MB から 1.6GB（目標 2GB）へアップグレード、
> cert-manager は**常駐**に戻り（replicas=1、自動更新）、下の「毎月ウィンドウ更新」メモリレバーは
> 停止（crontab の該当行も削除）。本節は 1GB フォールバック参考として残す。長期結論は
> [docs/zh/1gb-stability.md](1gb-stability.md)。

**核心結論**：1GB 機で本 k3s 体系は動く。ただし制御面状態ストア（kine/sqlite）がディスク swap と I/O を争えないこと。証拠：compose 時代 594MB + 397MB ディスク swap で長期安定（負荷 0.4）——負荷＋ディスク swap 自体は問題ない；k3s 初回移行失敗の根因は `Slow SQL 2-3s`（sqlite クエリが同ディスク swap に餓死 → apiserver が繰り返し停止）で、メモリ総量ではない。

**方案 = tmpfs kine + ディスク swap 戻し + コンポーネント再削減**：

1. **kine を tmpfs へ**（DB 実測 ~19MB、/dev/shm 480MB で余裕）：
   ```bash
   apt-get install -y sqlite3   # オンラインバックアップツール
   bash k3s/host/install-1gb.sh # config.yaml + 状態バックアップ/復元 systemd ユニットを導入
   ```
   - `k3s-state-backup.timer`：5 分ごとに `sqlite3 .backup` でディスクへオンラインバックアップ
   - `k3s-state-prep.service`：起動時にディスクバックアップから tmpfs へ復元
   - `k3s.service.d/backup.conf`：k3s 停止時のフォールバックバックアップ
   - リスクモデル：停電で最大 5 分のクラスタ状態を喪失；リポジトリのマニフェストで一括再構築可（セルフホストなら許容）
2. **ディスク swap 再有効化**（zram 719MB 高速層 + 2GB ディスク溢れ、swappiness=10）：
   負荷の超過分 ~200-400MB を swap が吸収——compose 時代と同じ挙動。
3. **コンポーネント再削減**：`disable: [traefik, metrics-server, servicelb, local-storage]`
   （全部 hostPath → local-path provisioner は不要、Pod 1 個 + 常駐 watch を節約）
4. **任意のメモリレバー（停止済み、1GB フォールバック参考のみ）**：cert-manager を常時 0 に（~150-200MB）、毎月ウィンドウ更新：
   ```cron
   0 0 1 * * kubectl scale deployment -n cert-manager --replicas=1 --all
   0 2 1 * * kubectl scale deployment -n cert-manager --replicas=0 --all
   ```
   （90 日証明書は期限 30 日前に更新起動；毎月 2 時間のウィンドウで足り、既発行証明書の利用に影響しない）

**メモリ予算**：k3s+tmpfs-kine ~350MB + 負荷 ~600MB + カーネル ~200MB ≈ 1.15GB
→ RAM 958MB + zram ~700MB（圧縮後 ~1.2GB 有効）+ ディスク swap フォールバック；定常 churn なしなら apiserver は遅ディスクに依存しなくなる。

## 0.2 旧 1GB 調律記録（一部は上記に置換済み）

958MB VPS で k3s を安定させた三点セット：

1. **zram のみ、ディスク swap なし**（ディスク swap の I/O が kine/sqlite を餓死させ、
   apiserver TLS ハンドシェイクのタイムアウト、k3s ログに "Slow SQL" 数秒が出る）：
   ```bash
   apt-get install -y zram-tools
   sed -i 's/^#\?PERCENT=.*/PERCENT=75/' /etc/default/zramswap
   systemctl enable --now zramswap
   # 2 台目の zram 追加（zramswap 実際の産出は ~50%）
   cat > /etc/systemd/system/zram1-swap.service <<'EOF'
   [Unit]
   Description=Extra zram swap device (240M)
   After=zramswap.service
   [Service]
   Type=oneshot
   RemainAfterExit=yes
   ExecStart=/bin/sh -c "[ -e /dev/zram1 ] || zramctl -f -s 240M; mkswap /dev/zram1 >/dev/null; swapon -p 90 /dev/zram1"
   ExecStop=/bin/sh -c "swapoff /dev/zram1 2>/dev/null; [ -e /dev/zram1 ] && zramctl -r /dev/zram1"
   [Install]
   WantedBy=multi-user.target
   EOF
   systemctl daemon-reload && systemctl enable zram1-swap
   sysctl -w vm.swappiness=10
   echo "vm.swappiness=10" > /etc/sysctl.d/99-g41.conf
   sed -i 's|^/var/spool/swap/swapfile|#/var/spool/swap/swapfile|' /etc/fstab
   swapoff /var/spool/swap/swapfile   # 即時アンロード（ページは zram へ）
   ```
2. **kine/sqlite の同期強度を下げる**（`/etc/rancher/k3s/config.yaml`）：
   ```yaml
   datastore-endpoint: "sqlite:///var/lib/rancher/k3s/server/db/state.db?_pragma_busy_timeout(5000)&_pragma_journal_mode(WAL)&_pragma_synchronous(NORMAL)&_pragma_cache_size(2000)"
   ```
3. **fail2ban ホワイトリスト**（移行期は大量の SSH セッションが誤検知を起こし接続が切れる）：
   ```bash
   printf "[DEFAULT]\nignoreip = 127.0.0.1/8 ::1 <あなたの出口IP>\n" > /etc/fail2ban/jail.d/99-g41.local
   systemctl reload fail2ban
   ```

## 1. k3s インストール

```bash
# コンポーネント削減：ゲートウェイは nginx、ポートは hostPort、traefik/servicelb/metrics-server 不要
curl -sfL https://get.k3s.io | sh -s - \
  --disable traefik --disable metrics-server --disable servicelb

export KUBECONFIG=/etc/rancher/k3s/k3s.yaml   # /root/.bashrc に書くのを推奨
kubectl get nodes                              # Ready になったら次へ
```

## 1.5 私有内容（.local）の同期

`.local/` は `.gitignore` で除外され、clone 直後のリポジトリには無い；aria2 / blc / bt / dns / hako などのモジュールは
k3s 下で **`.local` 欠落 ＝ MissingLocal**——reconciler は workload を apply せず、Pod が現れない。

**あなたの開発機**（VPS ではなく）で実行：

```bash
./deploy-local.sh --yes          # 非対話；既定 G41 → /root/G41KiTS
```

検収夹具 `kits/test_both/.local/hello.txt` もリポジトリに無い；clone 後に再構築：

```bash
bash develop/setup-fixtures.sh
```

検収：デプロイ機で `./g41.sh kits validate test_both` が exit 0。

## 2. バックエンド切替とブートストラップ

```bash
cd ~/G41KiTS
./g41.sh backend k3s                          # .env に G41_BACKEND=k3s を書く

# ブートストラップ：内容組立 + ローカルイメージ構築（docker build → k3s ctr import）
# + base（cert-manager/reloader）適用 + モジュールごとのマニフェスト
./g41.sh kits install -C -y all
```

この手順が行うこと：
- 全モジュール（従来記帳漏れの attic 含む）を G41_KITS に書く；
- Secret `g41-env`（.env 全文）と ClusterIssuer/Certificate（Let's Encrypt + Cloudflare DNS01）を生成；
- k3s helm-controller 経由で cert-manager と Reloader を導入；
- 内容組立は従来どおり `.rd/.wr/.gx` など宿主ディレクトリへハードリンク（compose と共有）。

**注意**：この時点で compose コンテナはまだ動いている；80/443/53/853/51413 を bind する k3s Pod はポート競合で失敗する——想定内。

## 3. 証明書準備（acme モジュールの置換）

```bash
kubectl get certificate -n g41 g41-tls -w    # READY=True を待つ（DNS01 発行は約 1–2 分）
kubectl get secret -n g41 g41-tls            # 存在すれば準備完了
```

## 4. 切替（cutover）

```bash
# 1. compose コンテナを全部停止（コンテナとデータはロールバック用に保持；docker デーモンは構築用に残す）
docker compose stop

# 2. 再適用してポート競合の Pod を正常化
./g41.sh k3s apply --all

# 3. 観察
./g41.sh k3s status
kubectl get pods -n g41 -w                     # 全部 Running/Ready
curl -sk https://g41.moe/ | head               # サイト確認
./g41.sh kits reload                           # Redis ホットリロード確認
```

nginx は g41-tls Secret ができるまで CreateContainerConfigError になる（kubelet が自動リトライ）、
証明書発行後に自力で復帰；hy2/dns も同様。

## 5. 観察期間とロールバック

- **1–2 週間観察**、compose コンテナは stopped のまま。
- **ロールバック**（データ無損、双トラックは同じ宿主ディレクトリを共有）：

```bash
./g41.sh backend compose
kubectl delete namespace g41        # またはモジュールごとに kubectl delete -f kits/*/k3s/
docker compose start                # 元の compose スタックがそのまま復活
```

## 6. 収尾（安定後）

```bash
docker compose down                 # compose ネットワーク/コンテナを掃除（データディレクトリは不触）
# 任意：acme/autoheal/dsock モジュールを削除（k3s 下に相当物なし、残しても害なし）
```

## 6.1 真・ゼロから（アンインストール再インストール）の復旧経路

冪等 init は欠けを補うだけ；**真のアンインストール再インストール**は tmpfs kine の全クラスタ状態を消す、
`g41-env`（.env の Secret）と `g41-tls` も含む。復旧経路は確認済み：

1. `cp -a /root/G41KiTS /root/G41KiTS.bak-$(date +%s)`（`.env` が中にあり、復旧の根）；
2. ローカル mihomo を停止（hy2 に依存、再インストール中は切れる）；
3. k3s アンインストール：`/usr/local/bin/k3s-uninstall.sh`（または `curl -sfL https://get.k3s.io | sh -s - --uninstall`）；
4. `./g41.sh init k3s`：`k3s_apply_base` が `.env` から `g41-env`（g41 と cert-manager の
   2 namespace）と ClusterIssuer（`CF_Key`/`CF_Email`）を**再構築**；cert-manager が DNS01 で `g41-tls` を再発行；
5. `./g41.sh kits core-ready` の通過を待つ——hy2 は証明書準備前に CrashLoop、**想定内**；
6. `./g41.sh kits reconcile`；ページ 200 を確認してから mihomo を起動。

**既知リスク**：DNS01 発行の伝播時間が hy2 復旧時間を決める；その間ページと hy2 が一緒に落ちる。
`.env` に `CF_Key`/`CF_Email` が無いと証明書は発行できない——再インストール前にこの 2 キーを確認。

## 6.2 空クラスタチェックリスト：ゼロからだけ露出する 8 問題

真のゼロから（アンインストール再インストール）を走通した後で振り返る：以下の 8 問題は「namespace / CRD /
Secret が既にある」ときは現れず、空クラスタでのみ露呈する。次回ゼロからの前に本リストを照合：

1. **cert-manager 未インストール**（`127e642`）——リポジトリに導入手順がなく、`k3s_apply_base` は
   既に動いている時だけ証明書を発行する。判定：`kubectl get pods -n cert-manager` に Running。
2. **cert-manager namespace に `g41-env` 欠落**（`127e642`）——初回作成が導入より前で、namespace が
   無くてスキップ；ClusterIssuer の `CF_Key` が読めない。
   判定：challenge が `secrets "g41-env" not found`。
3. **Module CRD 未 apply**（`127e642`）——`k3s apply` に `k3s/crd` が含まれない；
   判定：reconciler が `no matches for kind "Module"`。
4. **reconciler の RBAC 未 apply**（`127e642`）——`k3s/rbac` が含まれない；
   判定：Job が `serviceaccount "kits-reconciler" not found`。
5. **`g41-content`/`g41-api-src` 未生成**（`74a9dec`）——init は元々 CD でしかやっていなかった；
   判定：redis の `server-js` ボリュームが ContainerCreating で止まり、events が `configmap "g41-api-src" not found`。
6. **`g41-tls` の dnsNames に `G41_EXTRA_DOMAINS`**（`127e642`）——それらのドメインの zone は同じ
   Cloudflare アカウントに無く（アカウントは `g41.moe` のみ）、DNS01 が zone を見つけられず Certificate 全体が
   永遠に False。判定：challenge が `zones//dns_records`。
7. **namespace `g41` が存在しない**（`75fe668`）——`k3s_apply_base` は Secret 作成前にそれを持たない；
   判定：`error when creating "STDIN": namespaces "g41" not found`。
8. **buildkitd の content store が再構築 containerd と不一致**（`127e642`）——構築が
   `failed to get reader: content digest ... not found`；`/var/lib/buildkit` を消して再構築。

**完了判定**：12 Deployment 1/1（`dsh-relay` は `dsh-relay-credentials` Secret 待ち）、
29 Module Ready、ホームページ 200、hy2 1/1、`kits core-ready` 全通過。

## 日常操作早見表

| 操作 | コマンド |
|---|---|
| モジュール導入 | `./g41.sh kits install -y <m>`（組立 + 構築 + apply 一括） |
| モジュール削除 | `./g41.sh kits disable <m>`（v2：アンインストール＝無効化；`kits del` は退役） |
| 全量再適用 | `./g41.sh k3s apply --all` |
| ローカルイメージ再構築 | `./g41.sh k3s build` |
| データホットリロード | `./g41.sh kits reload` |
| ログ | `kubectl logs -n g41 deploy/<name> -f` |
| 証明書ローテーション | 全自動（cert-manager 更新 → Reloader が nginx/dns/hy2 をローリング再起動） |

## アーキテクチャ対照

| compose | k3s | 説明 |
|---|---|---|
| include 一覧 + sed 編集 | `kits/*/k3s/*.yaml` が glob で自動包含 | **痛点解消**：導入＝ファイル置き場、`./g41.sh k3s apply`（または `kubectl apply -f k3s/base -f kits/*/k3s`） |
| サービスネットワーク | クラスタ DNS（Service 名） | Service 名を nginx upstream に揃える：`aria2/attic/blc/bt/dns/hako/ra/tracker`；**`hx` 例外**（upstream はコンテナ略称を参照、Service を意図的に hx と命名） |
| bind マウント（相対パス） | hostPath `/opt/g41/...`（g41.sh が安定シンボリックリンク維持） | データ移行ゼロ |
| acme.sh + タグフック | cert-manager DNS01 + Reloader | acme モジュール退役 |
| autoheal / dsock | ネイティブ probe 自己修復 / docker.sock なし | 両モジュール退役 |
| depends_on | 無し（probe + 再起動フォールバック） | 同挙動：upstream 未就緒なら Pod が再起動し続ける |
| healthcheck | livenessProbe（同じコマンド） | — |
| mem_limit / cpus | resources.limits/requests | 元値そのまま |
| `compose: file` モジュール | `docker build` + `k3s ctr images import`（tag `g41k3s/<kit>:local`） | g41.sh k3s build が自動で実施 |
| `.env` 変数 | Secret `g41-env`（`kubectl create secret --from-env-file=.env` 冪等自己更新） | 鍵は git に入らない |
| ポート 80/443、53/853、51413 | hostPort | hy2 は hostNetwork のまま |

## 既知の取引

1. **Pod 統合（12 → 8）**：hexo 静的化（`k3s hexo` オンデマンド構築、nginx try_files で静的優先/プロキシ回退、compose 同挙動）；tracker を api プロセスへ統合（entry.js、同じ node ランタイム）；api を redis Pod へ統合；aria2+bt を 1 Pod に。node ランタイム ~3、Pod 4 を節約（推定 -350MB ワーキングセット）。
2. **イメージ alpine 化**：api/tracker/hexo 構築イメージ `FROM node`（Debian ~1.3GB）→ `node:24-alpine`（~150-200MB）、磁盘 ~3.4GB 節約、`k3s build` インポートが分から秒へ。
3. **REDIS_HOST 修正**：server.js は compose コンテナ名 `rd` をハードコードし k3s 下で解決不能（api 偽健康）——`process.env.REDIS_HOST||'rd'` に変え、k3s manifest が `REDIS_HOST=redis` を注入。

1. **証明書発行を ZeroSSL から Let's Encrypt へ**（cert-manager 既定）。ZeroSSL は後で issuer server URL で設定可能。
2. **attic の旧 127.0.0.1:8188 宿主マッピングは不要**（クラスタ内から 8080 直結）。
3. **証明書ローテーション**：nginx は Pod 内 reloader sidecar が `/certs` の変化を検知して `nginx -s reload`（シームレス）；dns/hy2 はホットリロード無し、`kubectl rollout restart deploy/{dns,hy2} -n g41` が必要（約 60 日ごと）。
4. **G41_EXTRA_DOMAINS は保留**：複数の追加ドメインが `_acme-challenge.g41.moe` の委任先を共有すると、cert-manager の並行掃除競合で一部 challenge が失敗。各 DNS の CNAME を**独立先**（例 `_acme-challenge.maidkihara.g41.moe`）に改めてから `G41_EXTRA_DOMAINS` を戻し `./g41.sh k3s base` で再発行。旧 acme.sh 証明書（`.ca` ディレクトリ）は期限までフォールバック可。
5. **cron 掃除**：検証完了後、旧スタックの週次ジョブ `0 0 * * 7 docker compose build` を削除（`crontab -e`）。
6. **イメージ構築**：`g41.sh k3s build` は BuildKit 有効（`DOCKER_BUILDKIT=1`、Dockerfile は heredoc COPY）；構築中だけ docker デーモンをオン/オフ（`systemctl start docker` / `stop`）、普段は停止してメモリ節約。
