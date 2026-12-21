# デプロイ手順（コード変更 → 反映）

> 中国語版が正本：[deploy-playbook.md](../zh/deploy-playbook.md)。
> 本ページは全文翻訳；章構成とコマンドは中国語版と揃える。

モジュールを変更して反映したいとき、この手順に従う。一本のコマンドは `./g41.sh kits deploy`；**それが行う各段は下で説明と罠を付ける**。

## 一本のコマンド

```bash
./g41.sh kits deploy              # 全体：validate → (イメージ欠落なら build) → content → api-src → apply → reconcile
./g41.sh kits deploy <module>     # モジュール一個だけ validate（validate に引数）；他の段は全体
./g41.sh kits deploy --dry-run    # validate + images チェックのみ、apply しない
./g41.sh kits deploy --no-build   # イメージ欠落時に止める、自動構築しない
```

CD（`.github/workflows/deploy.yml`）の Apply 段と同じ順で繋ぐ：
`validate → content → api-src → images --verify → k3s apply --all → kits reconcile`。

## 段と各段の罠

1. **validate**：`kits validate`（`--dry-run` でも走る）。
   - 罠：`hostPath` 遡及は **pod グループ**単位で集計——同じ `k3s.pod` のモジュール（download の aria2+bt 等）は互いの persist ディレクトリ（`.tr`、`.ad`）を掛けられる。
   - 罠：core（`kind` 空）の hostPath（`/opt/g41/.rd` 等）は init 管理の固定パス、**追わない**。
   - 罠：`MissingLocal` は阻塞判定——`.local` が欠ければ validate 失敗（`--dry-run` も失敗）。
2. **images**：欠落なら構築（`--no-build` でないとき）。
   - 罠：自建イメージ（`g41k3s/<m>:<ver>`）はデプロイ機の containerd にだけあり、registry は無い；`kits images --verify` exit 1 = tag 欠落。
   - 罠：**引数付き**で `g41-image-build.sh <m>` を走らせると `kits/` 下のモジュールだけ走査する；`reconciler` は `kits/` に無い——再建するには**引数なし**で全体を走らせる。
3. **content / api-src**：`dist/g41-content.yaml`、`dist/g41-api-src.yaml` を生成。
4. **apply**：`kubectl apply -f` 2 つの ConfigMap → `./g41.sh k3s apply --all` → `./g41.sh kits reconcile`（Job が CR と status を書く）。
5. **verify**：`./g41.sh kits status <m> --cluster` で CR と Deployment；`./g41.sh kits health` で五項目体检。

## CD（push 即デプロイ）

`.github/workflows/deploy.yml`：push main → 最新 main だけデプロイ（**旧コミットの run は赤で失敗、本番を巻き戻さない**）→ rsync → `validate`（ゲート）→ content → api-src → images --verify → apply → reconcile。

罠：
- **rsync は `state/` を除外**：`kits disable` が書く `state/disabled/<m>` は CD に乗らない、デプロイ機で自分で走らせる。
- **私有内容は CD に乗らない**：`.env`、`kits/*/.local` は `./deploy-local.sh` で手動 push。
- **CD は build しない**：自建イメージはデプロイ機に先にあること（無ければ `images --verify` が止める）。
- **最新 main だけデプロイ**：Actions の待ちが長いとき、旧コミット向け run は能動的に失敗する——保護であって故障ではない。

## よくある質問

- **validate が hostPath 遡及できないと言う**：そのパスをモジュールの `local[].to`、`persist.dir`、`k3s.hostPath` に足すか、同じ pod グループの別モジュールのものか確認。
- **kits deploy が backend=compose と言う**：`kits deploy` は k3s 経路だけ；`./g41.sh backend k3s`。
- **導入後ページが変わらない**：先に `./g41.sh kits content` で reconcile（内容種子は `g41-content` が供給、宿主ディレクトリは見ない）。
- **イメージ tag 欠落**：`./g41.sh kits images --verify` でどれを見て、デプロイ機で `./k3s/host/g41-image-build.sh`。
