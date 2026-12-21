# 部署手册（改代码 → 生效）

中文

改完一个模块、想让改动生效时，照这份走。一条命令是 `./g41.sh kits deploy`；**它做的每一步在下面都有解释与坑**。

## 一条命令

```bash
./g41.sh kits deploy              # 全量：validate → (缺镜像则 build) → content → api-src → apply → reconcile
./g41.sh kits deploy <module>     # 只校验一个模块（validate 带参数），其余步骤全量
./g41.sh kits deploy --dry-run    # 只 validate + images 检查，不 apply
./g41.sh kits deploy --no-build   # 镜像缺失时停，不自动构建
```

它串起来的是 CD（`.github/workflows/deploy.yml`）的 Apply 段，顺序一致：
`validate → content → api-src → images --verify → k3s apply --all → kits reconcile`。

## 步骤与每步的坑

1. **validate**：`kits validate`（`--dry-run` 也跑它）。
   - 坑：`hostPath` 追溯按 **pod 组** 聚合——同 `k3s.pod` 的模块（如 download 组的 aria2+bt）可以挂彼此的 persist 目录（`.tr`、`.ad`）。
   - 坑：core（`kind` 空）的 hostPath（`/opt/g41/.rd` 等）是 init 管的固定路径，**不追**。
   - 坑：`MissingLocal` 是阻塞判据——`.local` 文件缺了 validate 就失败（`--dry-run` 也失败）。
2. **images**：缺镜像就构建（不是 `--no-build` 时）。
   - 坑：自建镜像（`g41k3s/<m>:<ver>`）只在部署机的 containerd 里，没有 registry；`kits images --verify` 退出 1 = 缺 tag。
   - 坑：**带参数**跑 `g41-image-build.sh <m>` 只遍历 `kits/` 下的模块；`reconciler` 不在 `kits/` 里——要重建它必须**不带参数**跑全量。
3. **content / api-src**：生成 `dist/g41-content.yaml`、`dist/g41-api-src.yaml`。
4. **apply**：`kubectl apply -f` 两个 ConfigMap → `./g41.sh k3s apply --all` → `./g41.sh kits reconcile`（Job 写 CR 与 status）。
5. **verify**：`./g41.sh kits status <m> --cluster` 看 CR 与 Deployment；`./g41.sh kits health` 五项体检。

## CD（push 即部署）

`.github/workflows/deploy.yml`：push main → 只部署最新 main（**旧提交的 run 直接红，不倒退生产**）→ rsync → `validate`（闸门）→ content → api-src → images --verify → apply → reconcile。

坑：
- **rsync 排除 `state/`**：`kits disable` 写的 `state/disabled/<m>` 不走 CD，要在部署机上自己跑。
- **私有内容不走 CD**：`.env`、`kits/*/.local` 用 `./deploy-local.sh` 手动推。
- **CD 不跑 build**：自建镜像要在部署机上先有（缺了 `images --verify` 会拦下来）。
- **只部署最新 main**：Actions 排队很久时，针对旧提交的 run 会主动失败——这是保护，不是故障。

## 常见问题

- **validate 说 hostPath 追溯不到**：把该路径加进模块的 `local[].to`、`persist.dir`、`k3s.hostPath`，或确认它属于同 pod 组的另一个模块。
- **kits deploy 说 backend=compose**：`kits deploy` 只走 k3s 路径；`./g41.sh backend k3s`。
- **装完页面没变**：先 `./g41.sh kits content` 再 reconcile（内容种子由 `g41-content` 供给，不看宿主目录）。
- **镜像 tag 缺失**：`./g41.sh kits images --verify` 看缺哪个，然后在部署机上跑 `./k3s/host/g41-image-build.sh`。
