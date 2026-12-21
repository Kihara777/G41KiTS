# G41KiTS → k3s 迁移手册

Docker Compose 架构向 k3s 的迁移 runbook。**双轨共存、数据零迁移、可随时回滚**。

## 0. 前置条件（必须先做）

- **内存 ≥ 2GB**。1GB VPS 实测可跑（见下方"1GB 实战配置"），但长期仍建议升级。
- 仓库已同步至最新（含 `k3s/`、`kits/*/k3s/`、新 `g41.sh`）。
- 建议先做一次全量备份：`./g41.sh kits pack -SAL`

## 0.1 1GB VPS 实战配置（本次迁移所用）

> **现状更新（迁移后）**：迁移完成后 VPS 已从 958MB 升级至 1.6GB（目标 2GB），
> cert-manager 恢复**常态驻留**（replicas=1，自动续期），下方"每月开窗续期"的内存杠杆
> 已停用（crontab 相应条目已移除）。本节保留作为 1GB 回退参考，长期结论见
> [docs/zh/1gb-stability.md](1gb-stability.md)。

**核心结论**：1GB 机跑这套 k3s 体系是可行的，前提是控制面状态存储（kine/sqlite）不能与磁盘 swap 抢 I/O。实测证据：compose 时代 594MB + 397MB 磁盘 swap 长期稳定（负载 0.4），说明负载 + 磁盘 swap 本身没问题；k3s 首次迁移失败的根因是 k3s 日志中 `Slow SQL 2-3s`（sqlite 查询被同盘 swap 流量饿死 → apiserver 反复卡死），而非内存总量。

**方案 = tmpfs kine + 磁盘 swap 回流 + 组件再精简**：

1. **kine 移入 tmpfs**（DB 实测仅 ~19MB，/dev/shm 480MB 绰绰有余）：
   ```bash
   apt-get install -y sqlite3   # 在线备份工具
   bash k3s/host/install-1gb.sh # 安装 config.yaml + 状态备份/恢复 systemd 单元
   ```
   - `k3s-state-backup.timer`：每 5 分钟 `sqlite3 .backup` 在线备份到磁盘
   - `k3s-state-prep.service`：开机自动从磁盘备份恢复到 tmpfs
   - `k3s.service.d/backup.conf`：k3s 停止时兜底备份
   - 风险模型：断电最多丢 5 分钟集群状态；仓库清单可一键重建整个集群（自托管可接受）
2. **磁盘 swap 恢复启用**（zram 719MB 快速层 + 2GB 磁盘溢出场，swappiness=10）：
   负载超出的 ~200-400MB 由 swap 吸收——与 compose 时代同款行为。
3. **组件再精简**：`disable: [traefik, metrics-server, servicelb, local-storage]`
   （全部 hostPath 存储 → local-path provisioner 无用，省一个 Pod + 常驻 watch）
4. **可选内存杠杆（已停用，仅作 1GB 回退参考）**：cert-manager 常态缩 0（~150-200MB），每月开窗续期：
   ```cron
   0 0 1 * * kubectl scale deployment -n cert-manager --replicas=1 --all
   0 2 1 * * kubectl scale deployment -n cert-manager --replicas=0 --all
   ```
   （90 天证书在到期前 30 天触发续期；每月 2 小时窗口足以覆盖，且不影响已签发证书的使用）

**内存预算**：k3s+tmpfs-kine ~350MB + 负载 ~600MB + 内核 ~200MB ≈ 1.15GB
→ RAM 958MB + zram ~700MB（压缩后约 1.2GB 有效）+ 磁盘 swap 兜底，稳态无 churn 时 apiserver 不再有慢盘依赖。

## 0.2 旧版 1GB 调优记录（部分已被上述方案取代）

在 958MB VPS 上让 k3s 稳定运行的三件套：

1. **只用 zram，不用磁盘 swap**（磁盘 swap 的 I/O 会饿死 kine/sqlite，
   表现为 apiserver TLS 握手超时、k3s 日志出现 "Slow SQL" 数秒）：
   ```bash
   apt-get install -y zram-tools
   sed -i 's/^#\?PERCENT=.*/PERCENT=75/' /etc/default/zramswap
   systemctl enable --now zramswap
   # 追加第二块 zram（zramswap 实际产出约 50%）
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
   swapoff /var/spool/swap/swapfile   # 立即卸载（页面转入 zram）
   ```
2. **kine/sqlite 降低同步强度**（`/etc/rancher/k3s/config.yaml`）：
   ```yaml
   datastore-endpoint: "sqlite:///var/lib/rancher/k3s/server/db/state.db?_pragma_busy_timeout(5000)&_pragma_journal_mode(WAL)&_pragma_synchronous(NORMAL)&_pragma_cache_size(2000)"
   ```
3. **fail2ban 白名单**（迁移期大量 SSH 会话会触发误封，导致连接被掐断）：
   ```bash
   printf "[DEFAULT]\nignoreip = 127.0.0.1/8 ::1 <你的出口IP>\n" > /etc/fail2ban/jail.d/99-g41.local
   systemctl reload fail2ban
   ```

## 1. 安装 k3s

```bash
# 精简组件：网关用 nginx、端口用 hostPort，无需 traefik/servicelb/metrics-server
curl -sfL https://get.k3s.io | sh -s - \
  --disable traefik --disable metrics-server --disable servicelb

export KUBECONFIG=/etc/rancher/k3s/k3s.yaml   # 建议写入 /root/.bashrc
kubectl get nodes                              # Ready 后继续
```

## 1.5 同步私有内容（.local）

`.local/` 被 `.gitignore` 排除，clone 出来的仓库里没有它们；而 aria2 / blc / bt / dns / hako
这些模块在 k3s 下**缺 `.local` 就是 MissingLocal**——reconciler 不会 apply 它们的 workload，
Pod 会一直不在。

在**你的开发机**上（不是 VPS）跑：

```bash
./deploy-local.sh --yes          # 非交互；默认 G41 → /root/G41KiTS
```

验收夹具 `kits/test_both/.local/hello.txt` 也不在版本库里，clone 后先重建：

```bash
bash develop/setup-fixtures.sh
```

验收判据：部署机上 `./g41.sh kits validate test_both` 退出 0。

## 2. 切换后端并引导

```bash
cd ~/G41KiTS
./g41.sh backend k3s                          # .env 写入 G41_BACKEND=k3s

# 引导部署：装配内容 + 构建本地镜像(docker build → k3s ctr import)
# + 应用 base(cert-manager/reloader) + 逐模块 manifest
./g41.sh kits install -C -y all
```

该步骤会：
- 把全部模块（含此前遗漏记账的 attic）写入 G41_KITS；
- 生成 Secret `g41-env`（.env 全量）与 ClusterIssuer/Certificate（Let's Encrypt + Cloudflare DNS01）；
- 通过 k3s helm-controller 安装 cert-manager 与 Reloader；
- 内容装配仍硬链接进 `.rd/.wr/.gx` 等宿主目录（与 compose 共用）。

**注意**：此时 compose 容器仍在运行，k3s 侧绑定 80/443/53/853/51413 的 Pod 会因端口冲突失败——属预期。

## 3. 证书就绪（替代 acme 模块）

```bash
kubectl get certificate -n g41 g41-tls -w    # 等待 READY=True（DNS01 签发约 1–2 分钟）
kubectl get secret -n g41 g41-tls            # 存在即就绪
```

## 4. 切换（cutover）

```bash
# 1. 停掉全部 compose 容器（保留容器与数据，用于回滚；docker 守护进程继续用于构建）
docker compose stop

# 2. 重新应用，让端口冲突的 Pod 正常起来
./g41.sh k3s apply --all

# 3. 观察
./g41.sh k3s status
kubectl get pods -n g41 -w                     # 全部 Running/Ready
curl -sk https://g41.moe/ | head               # 验证站点
./g41.sh kits reload                           # Redis 热重载验证
```

nginx 在 g41-tls Secret 出现前会处于 CreateContainerConfigError（kubelet 自动重试），
证书签发后自行恢复；hy2/dns 同理。

## 5. 观察期与回滚

- **观察 1–2 周**，compose 容器保持 stopped。
- **回滚**（数据无损，双轨共用同一批宿主目录）：

```bash
./g41.sh backend compose
kubectl delete namespace g41        # 或逐模块 kubectl delete -f kits/*/k3s/
docker compose start                # 原 compose 栈直接复活
```

## 6. 收尾（稳定后）

```bash
docker compose down                 # 清理 compose 网络/容器（数据目录不动）
# 可选：卸载 acme/autoheal/dsock 模块（k3s 下无对应物，但保留无碍）
```

## 6.1 真·从零（卸载重装）的恢复路径

幂等 init 只补缺；**真卸载重装**会清掉 tmpfs kine 里的全部集群状态，包括
`g41-env`（.env 的 Secret）与 `g41-tls`。恢复路径已经确认：

1. `cp -a /root/G41KiTS /root/G41KiTS.bak-$(date +%s)`（`.env` 在里面，是恢复的根）；
2. 停本机 mihomo（它依赖 hy2，重装期间会断）；
3. 卸载 k3s：`/usr/local/bin/k3s-uninstall.sh`（或 `curl -sfL https://get.k3s.io | sh -s - --uninstall`）；
4. `./g41.sh init k3s`：`k3s_apply_base` 会从 `.env` **重建** `g41-env`（g41 与 cert-manager
   两个 namespace）与 ClusterIssuer（`CF_Key`/`CF_Email`）；cert-manager 用 DNS01 重新签发
   `g41-tls`；
5. 等 `./g41.sh kits core-ready` 通过——hy2 在证书就绪前会 CrashLoop，**属预期**；
6. `./g41.sh kits reconcile`；确认页面 200 后再启动 mihomo。

**已知风险**：DNS01 签发的传播时间决定 hy2 恢复的时长；期间页面与 hy2 一起断。
`.env` 缺 `CF_Key`/`CF_Email` 时证书签不出来——重装前先确认这两键在。

## 6.2 空集群清单：8 个只在从零时暴露的问题

真从零（卸载重装）跑通后复盘，以下 8 个问题在「集群已有 namespace / 已有 CRD / 已有
Secret」时都不会出现，只有空集群才现形。下次从零前对照这份清单：

1. **cert-manager 未安装**（`127e642`）——仓库里没有安装步骤，`k3s_apply_base` 只在它
   已运行时才签证书。判据：`kubectl get pods -n cert-manager` 有 Running。
2. **cert-manager namespace 缺 `g41-env`**（`127e642`）——首次创建发生在安装之前，
   namespace 不存在被跳过；ClusterIssuer 的 `CF_Key` 读不到。
   判据：challenge 报 `secrets "g41-env" not found`。
3. **Module CRD 未 apply**（`127e642`）——`k3s apply` 不含 `k3s/crd`；
   判据：reconciler 报 `no matches for kind "Module"`。
4. **reconciler 的 RBAC 未 apply**（`127e642`）——不含 `k3s/rbac`；
   判据：Job 报 `serviceaccount "kits-reconciler" not found`。
5. **`g41-content`/`g41-api-src` 未生成**（`74a9dec`）——init 原先只在 CD 里做；
   判据：redis 的 `server-js` 卷卡在 ContainerCreating，events 报 `configmap "g41-api-src" not found`。
6. **`g41-tls` 的 dnsNames 含 `G41_EXTRA_DOMAINS`**（`127e642`）——这些域名的 zone 不在
   同一个 Cloudflare 账号（账号只有 `g41.moe`），DNS01 找不到 zone，整张 Certificate
   永远 False。判据：challenge 报 `zones//dns_records`。
7. **namespace `g41` 不存在**（`75fe668`）——`k3s_apply_base` 建 Secret 前没有它；
   判据：`error when creating "STDIN": namespaces "g41" not found`。
8. **buildkitd 的 content store 与重建后的 containerd 对不上**（`127e642`）——构建报
   `failed to get reader: content digest ... not found`；清 `/var/lib/buildkit` 后重建。

**完成判据**：12 个 Deployment 1/1（`dsh-relay` 待 `dsh-relay-credentials` Secret）、
29 个 Module Ready、主页 200、hy2 1/1、`kits core-ready` 全过。

## 日常操作速查

| 操作 | 命令 |
|---|---|
| 安装模块 | `./g41.sh kits install -y <m>`（装配 + 构建 + apply 一条龙） |
| 卸载模块 | `./g41.sh kits disable <m>`（v2：卸载即禁用；`kits del` 已退役） |
| 全量重放 | `./g41.sh k3s apply --all` |
| 重建本地镜像 | `./g41.sh k3s build` |
| 数据热重载 | `./g41.sh kits reload` |
| 日志 | `kubectl logs -n g41 deploy/<name> -f` |
| 证书轮换 | 全自动（cert-manager 续期 → Reloader 滚动重启 nginx/dns/hy2） |

## 架构对照

| compose | k3s | 说明 |
|---|---|---|
| include 列表 + sed 编辑 | `kits/*/k3s/*.yaml` glob 自动纳入 | **痛点消除**：安装=放文件，`./g41.sh k3s apply`（或 `kubectl apply -f k3s/base -f kits/*/k3s`） |
| 服务网络 | 集群 DNS（Service 名） | Service 名对齐 nginx upstream：`aria2/attic/blc/bt/dns/hako/ra/tracker`；**`hx` 例外**（upstream 引用容器名缩写，Service 特意命名为 hx） |
| bind 挂载（相对路径） | hostPath `/opt/g41/...`（g41.sh 维护稳定符号链接） | 零数据迁移 |
| acme.sh + 标签钩子 | cert-manager DNS01 + Reloader | acme 模块退役 |
| autoheal / dsock | 原生探针自愈 / 无 docker.sock | 两模块退役 |
| depends_on | 无（探针 + 重启回退） | 行为等价：上游未就绪时 Pod 重启直到就绪 |
| healthcheck | livenessProbe（同命令） | — |
| mem_limit / cpus | resources.limits/requests | 原值平移 |
| `compose: file` 模块 | `docker build` + `k3s ctr images import`（tag `g41k3s/<kit>:local`） | g41.sh k3s build 自动完成 |
| `.env` 变量 | Secret `g41-env`（`kubectl create secret --from-env-file=.env` 幂等自更新） | 密钥不进 git |
| 端口 80/443、53/853、51413 | hostPort | hy2 保持 hostNetwork |

## 已知取舍

1. **Pod 整合（12 → 8）**：hexo 静态化（`k3s hexo` 按需构建，nginx try_files 静态优先/代理回退，compose 行为不变）；tracker 并入 api 进程（entry.js，同 node 运行时）；api 并入 redis Pod；aria2+bt 合 Pod。省约 3 个 node 运行时与 4 个 Pod 开销（预估 -350MB 工作集）。
2. **镜像 alpine 化**：api/tracker/hexo 构建镜像 `FROM node`（Debian ~1.3GB）→ `node:24-alpine`（~150-200MB），磁盘省 ~3.4GB，`k3s build` 导入从分钟级到秒级。
3. **REDIS_HOST 修复**：server.js 原硬编码 compose 容器名 `rd`，k3s 下不可解析（api 假健康）——改为 `process.env.REDIS_HOST||'rd'`，k3s manifest 注入 `REDIS_HOST=redis`。

1. **证书签发从 ZeroSSL 换为 Let's Encrypt**（cert-manager 默认）。如需 ZeroSSL 可后续配置 issuer server URL。
2. **attic 原 127.0.0.1:8188 宿主映射不再需要**（集群内直连 8080）。
3. **证书轮换**：nginx 由 Pod 内 reloader sidecar 检测 `/certs` 变化自动 `nginx -s reload`（无缝）；dns/hy2 无热重载，需 `kubectl rollout restart deploy/{dns,hy2} -n g41`（约每 60 天一次）。
4. **G41_EXTRA_DOMAINS 暂缓**：多个附加域名共用 `_acme-challenge.g41.moe` 委托目标时，cert-manager 并发签发的清理竞态会导致部分 challenge 失败。需在各自 DNS 把 CNAME 改为**独立目标**（如 `_acme-challenge.maidkihara.g41.moe`）后恢复 `G41_EXTRA_DOMAINS` 并 `./g41.sh k3s base` 重新签发。旧 acme.sh 证书到期前（.ca 目录）仍可回退使用。
5. **cron 清理**：迁移验证完成后移除旧栈周任务 `0 0 * * 7 docker compose build`（`crontab -e`）。
6. **镜像构建**：`g41.sh k3s build` 已启用 BuildKit（`DOCKER_BUILDKIT=1`，Dockerfile 使用 heredoc COPY）；构建期间 docker 守护进程按需启停（`systemctl start docker` / `stop`），常态保持停止以省内存。
