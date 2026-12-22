# 1GB メモリで k3s を安定運行する方案（研究結論）

[中文](../zh/1gb-stability.md) | [English](../en/1gb-stability.md) | 日本語 | [偽中国語](../pcn/1gb-stability.md)

> 実験時の記録。現行手順は[配備手順](deploy-playbook.md)参照。

> 実測平台：Conoha 958MB（2 vCPU）+ Ubuntu 25.10 + k3s v1.36.3。
> 結論：**可行かつ実測検証済み**——8 Pod トポロジは 958MB で安定（サイト 200、probe 全緑）、
> ただし必ず守るべき**運行規律**が一つ（cert-manager は常時 0 に縮小）——破ればメモリの壁に当たる。

## 一・核心矛盾と破解

**矛盾**：k3s 制御面（~350MB）+ 8 業務 Pod（~600MB）+ カーネル（~200MB）≈ 1.15GB > 958MB。

**破解の考えは「もう 100MB 節約」ではなく三点**：
1. ワーキングセットを RAM 近くへ（8-Pod 統合、-350MB）；
2. 制御面状態ストアを遅いディスクから離す（tmpfs kine）、負荷のオーバーフローは swap に流し **apiserver に影響させない**；
3. すべての「隠れた殺し屋」を除く（journald 凍結、systemd ユニット、churn）。

## 二・実測メモリ予算

| 構成 | 推定 |
|---|---|
| k3s（組込み containerd/coredns 含む） | ~350MB |
| 8 業務 Pod（nginx/redis+api+tracker/download/dns/hy2/hako/blc） | ~450-550MB |
| カーネル + page cache | ~200MB |
| **合計** | **~1.0-1.1GB** |
| 供給 | RAM 958MB + zram ~720MB（圧縮後 ≈ 1.2GB 有効）+ ディスク swap 2GB フォールバック |

重要：**kine（sqlite）は tmpfs**、負荷ページのスワップは apiserver を阻塞しない——これが 1GB 安定の土台。

## 三・完全レシピ（すべて k3s/host/ にスクリプト化済み）

1. **8-Pod 統合**（12→8）：hexo 静的化（Job オンデマンド構築）、tracker を api プロセスへ、api を redis Pod へ、aria2+bt を 1 Pod へ。
2. **tmpfs kine**：`datastore-endpoint: sqlite:///dev/shm/k3s-db/state.db?...` + `k3s-state-backup.timer`（30min）+ `k3s-state-prep.service`（起動時復元）。
3. **k3s-standalone ユニット**：`StandardOutput=file:` で journald を切り離し、`MemoryMin=400M`、`OOMScoreAdjust=-900`、`Restart=always`。標準の `k3s.service` は無効（watchdog+凍結の組合せが 2-4 分ごとに終了させる）。
4. **ホスト調律**：`journald volatile`（ディスクログが k3s パイプを阻塞、これが「プロセスは生きているのに apiserver が固まる」元凶）、zram 720MB、`swappiness=60`、snapd 停止、fail2ban ホワイトリスト、`disable: [traefik,metrics-server,servicelb,local-storage]`。
5. **リソース要求を下げる**：requests 合計 < ノード allocatable（さもなくばスケジュールデッドロック）。
6. **cert-manager 常時 0**（規律参照）、毎月 1 日の 2 時間ウィンドウで更新。

## 四・重要な根因（すべて修復済み、回退禁止）

| 症状 | 根因 | 修復 |
|---|---|---|
| プロセス生存、apiserver が繰り返し固まる | **journald のディスクログが k3s 書込みパイプを阻塞** | journald volatile + k3s ファイルログ |
| k3s が 2-4 分ごとに「正常終了」 | k3s.service ユニット（watchdog+凍結） | k3s-standalone に置換 |
| Slow SQL 数秒（tmpfs 上） | プロセス凍結中の時間経過 | 同上 |
| Pod 全 Pending | requests オーバーセリング | requests を下げる |
| ローリング更新デッドロック | 旧 Pod が hostPort/requests を占有 | 旧 Pod 削除 |
| bittorrent-tracker require 失敗 | パッケージが ESM-only | 動的 `import()` |
| api が redis に繋がらない | server.js が `rd` をハードコード | `REDIS_HOST` 環境変数 |

## 五・運行規律（1GB では必須）

1. **cert-manager 常時 0**——周期的にメモリを壁に押し上げる唯一のコンポーネント。発行/更新時は一時 `kubectl scale --replicas=1`、完了後**即 0 へ戻す**。「一時的に上げて戻し忘れ」は次の再起動/Pod ストームで壁が再現する。
2. **イメージ構築は docker 短窓**：`systemctl start docker → build → save -o /tmp/x.tar → systemctl stop docker → k3s ctr images import`、docker と k3s は**同時にオンラインにしない**。
3. **デプロイは `k3s stage`**（全 0 → 依存順に一つずつ起動）、`apply --all` で全 Pod 一斉起動のストームを起こさない。
4. 再起動後 5 分は k3s 起動 + Pod 復旧の脆弱期、操作を重ねない。

## 六・いつメモリを増やすべきか

1GB 方案は**動くが壁に貼り付く**：再起動/ストーム/一時コンポーネントごとに人手介入、運用コスト高。以下なら ≥2GB を推奨：
- cert-manager 常駐（自動更新）、頻繁なデプロイ、複数の一時 Job を同時に走らせたい；
- 「ウィンドウ + 0 に縮小」の規律を維持したくない。

本番は最終的に 2GB を採用；1GB レシピは**低スペック/エッジのフォールバック**として保存（スクリプト `k3s/host/install-1gb.sh` + `host-tune.sh`、入口 `./g41.sh init k3s`）。
