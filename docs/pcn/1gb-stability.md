# 1GB 記憶環境之 k3s 安定運行案（研究結論）

[中文](../zh/1gb-stability.md) | [English](../en/1gb-stability.md) | [日本語](../ja/1gb-stability.md) | 偽中国語

> 歴史実測、非現行配備手順。現行参照：[配備手順](deploy-playbook.md)。
> 実測環境：Conoha 958MB（2 vCPU）+ Ubuntu 25.10 + k3s v1.36.3。
> 結論：**実行可能、実測済**。958MB 上 8 Pod 安定運行（応答 200、全 probe 正常）。
> 必須条件：平常時 cert-manager 縮小至 0。違反時、記憶不足再発。

## 一・核心矛盾與解決

**矛盾**：k3s 制御面（約 350MB）+ 業務 Pod 8 個（約 600MB）+ kernel（約 200MB）≈ 1.15GB > 958MB。

追加節約 100MB 之代替策、以下三点：

1. 12 Pod 統合至 8 Pod、常用領域接近 RAM 容量（−350MB）。
2. 制御面状態庫移動自低速記憶装置至 tmpfs（kine）。負荷超過部分移動至 swap、**不阻害 apiserver**。
3. 排除潜在故障因子（journald 凍結、systemd unit、頻繁再生成）。

## 二・実測記憶予算

| 構成 | 推定 |
|---|---|
| k3s（内蔵 containerd/coredns 含） | 約 350MB |
| 業務 Pod 8 個（nginx/redis+api+tracker/download/dns/hy2/hako/blc） | 約 450–550MB |
| kernel + page cache | 約 200MB |
| **合計** | **約 1.0–1.1GB** |
| 供給 | RAM 958MB + zram 約 720MB（圧縮後実効約 1.2GB）+ 予備 swap 2GB |

**kine（sqlite）配置於 tmpfs**。業務記憶之 swap 出入不阻害 apiserver、此乃 1GB 安定之基礎。

## 三・構成手順（当時之 `k3s/host/`）

1. **8 Pod 統合**（12→8）：hexo 静的化（必要時 Job 構築）、tracker 統合至 api 工程、api 統合至 redis Pod、aria2+bt 同居於 1 Pod。
2. **tmpfs kine**：`datastore-endpoint: sqlite:///dev/shm/k3s-db/state.db?...` + `k3s-state-backup.timer`（30 分毎）+ `k3s-state-prep.service`（起動時復元）。
3. **k3s-standalone**：`StandardOutput=file:` 分離 journald、`MemoryMin=400M`、`OOMScoreAdjust=-900`、`Restart=always`。標準 `k3s.service` 無効化（watchdog 與凍結併発、2–4 分毎終了）。
4. **宿主調整**：`journald volatile`（記録書込阻塞時、k3s 生存中 apiserver 凍結）、zram 720MB、`swappiness=60`、snapd 停止、fail2ban 許可一覧、`disable: [traefik,metrics-server,servicelb,local-storage]`。
5. **資源要求削減**：requests 合計 < node allocatable、回避配置不能。
6. **平常時 cert-manager 0**。毎月 1 日、更新枠 2 時間。

## 四・主要原因與修復記録

| 症状 | 原因 | 修復 |
|---|---|---|
| 工程生存、apiserver 反復凍結 | journald 記録阻塞 k3s 出力 | journald volatile + k3s 直接記録 |
| k3s 毎 2–4 分「正常終了」 | k3s.service（watchdog + 凍結） | k3s-standalone 置換 |
| tmpfs 上 Slow SQL 数秒 | 工程凍結中経過時間 | 同上 |
| 全 Pod Pending | requests 超過 | 削減 requests |
| 順次更新停止 | 旧 Pod 占有 hostPort/requests | 旧 Pod 削除 |
| bittorrent-tracker require 失敗 | ESM 専用包 | 動的 `import()` |
| api 接続 redis 失敗 | server.js 固定 `rd` | 環境変数 `REDIS_HOST` |

## 五・運行規律（1GB 必須）

1. **平常時 cert-manager 0**。唯一周期的記憶逼迫要因。発行・更新時一時 `kubectl scale --replicas=1`、完了後**即時復帰至 0**。放置時、次回再起動・Pod 集中起動時再発。
2. **docker 構築時間限定**：`systemctl start docker → build → save -o /tmp/x.tar → systemctl stop docker → k3s ctr images import`。docker 與 k3s 同時稼働回避。
3. **配備使用 `k3s stage`**（全部 0 → 依存順逐次起動）。回避 `apply --all` 全 Pod 同時起動。
4. 再起動後 5 分間、k3s 起動與 Pod 復旧優先、追加操作回避。

## 六・記憶増設時期

1GB 運行可能、余裕僅少。再起動・集中起動・一時部品毎人手介入、運用費用高。以下推奨 ≥2GB：

- cert-manager 常駐（自動更新）、頻繁配備、複数臨時 Job 同時実行。
- 不希望維持「作業時間限定 + 縮小至 0」規律。

本番最終採用 2GB。1GB 構成保留為低資源・辺縁環境予備案（`k3s/host/install-1gb.sh` + `host-tune.sh`、入口 `./g41.sh init k3s`）。
