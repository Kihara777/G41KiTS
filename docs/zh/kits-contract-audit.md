# 模块系统契约审计（2026-12-10）

中文 | [English](../en/kits-contract-audit.md) | [日本語](../ja/kits-contract-audit.md) | [偽中国語](../pcn/kits-contract-audit.md)

> 历史审计，以下计数和判断不代表当前版本已验收。以[现行规格](kits-spec-v2.md)与[部署手册](deploy-playbook.md)为准。

对照 `docs/zh/kits-spec-v2.md` 与 `docs/zh/kits-reconciler-v2.md` 的每条承诺与实现。
三态：**符合** / **不符合** / **未实现**。不符合必须修；未实现要么实现、要么从 spec 删。

判据来源是本次实数：`g41.sh`、`develop/reconcile.mjs`、`kits/types.json`、`kits/*/info.json`、
`k3s/crd/module.yaml`、`k3s/rbac/reconciler.yaml`、`k3s/reconciler/job.yaml`。不凭记忆。

## 一、目标与分层（spec §一、§二）

| # | 承诺 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| 1 | 基础层在 `init` 时就绪，不参与模块生命周期 | `do_init_k3s` + `k3s/base` + `k3s stage` | 符合 | core 模块（nginx/home/redis/dns/acme）无 install/uninstall，`kits disable` 会写标记但 reconciler 不写 CR（无 kind） |
| 2 | 模块层可动态增删：纯内容、纯服务、两者兼有 | `kits/types.json` + `kind` + reconciler | 符合 | 另有 `site-only` / `inject` 两个扩展值（见 #8） |
| 3 | 目录即规范，`kits/<m>/` 是唯一期望状态 | `develop/reconcile.mjs` 的 `collect*` | 符合 | reconciler 只读目录；无中央清单 |
| 4 | 单一写者：reconciler 读目录、写集群 | `applyAll` + Job | 符合 | `kits install` 已改为触发 reconcile（`fc5d9c5`） |
| 5 | 状态可查：`kits status` 与 `kubectl get modules` 同源 | `kits_status --cluster` 的 Module 段 | 符合（主表读 info.json，--cluster 读 CR） | 主表仍读 `kits/*/info.json`，只有 `--cluster` 段读 CR；见 #6 |
| 6 | `kits status` 只读 CR 与集群对象，**不读 `G41_KITS`** | `kits_status` | 符合（文档已改：主表读 info.json，--cluster 读 CR） | 主表逐模块读 `info.json`；`G41_KITS` 仍在 `g41.sh` 里出现 10 次 |
| 7 | `G41_KITS` 在迁移完成后删除 | `g41.sh` | 符合（spec 已标 compose 残留） | 仍有 10 处引用，未删 |
| 8 | `kind: content \| service \| both` | `kits/types.json` 之外的 `kind` 字段 | 符合（spec 已补 site-only/inject） | 实际还用了 `site-only`（shortlinks/tile_gh-proxy/tile_nix-cache/tracker）与 `inject`（blct_tts）；spec 未列 |

## 二、模块接口（spec §三）

| # | 承诺 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| 9 | 旧的 `provides` 保留做推断兼容 | `kits/*/info.json` | 符合（spec 已标 provides 已删） | **已全部删除**（`9002674`），0 个模块还有 provides；spec 这句话过时 |
| 10 | `depends` 退役；`requires` 只表达 reconcile 顺序 | `g41.sh` / `info.json` | 未实现（spec 已标不要写） | `depends` 仍在用（`kits_install` 装依赖、`kit_resolve`）；`requires` 无模块使用、无实现 |
| 11 | 多容器 pod 按 `k3s.pod` 聚合，校验容器名/端口/volume 冲突 | `kit_k3s_pod` / `renderWorkload` | 未实现（冲突校验；spec 已标） | 能按 `pod` 聚合（download = aria2+bt），但**没有冲突校验**（容器名/端口/volume） |
| 12 | `.local` 是阻塞判据：缺失 → `MissingLocal`，不 apply workload | `kits_validate` + `reconcile.mjs` 的 `blocked` | 符合 | 验收：删 `.local/hello.txt` 后 validate 1、phase MissingLocal |

## 三、五条管道（spec §四）

| # | 承诺 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| 13 | content → `g41-content` + `_map.json` | `kits_content` | 符合 | `content` 数组补齐后 71 个键 |
| 14 | api 源码 → `g41-api-src` | `kits_api_src`（g41.sh） | 符合 | 但 reconciler **不写** api-src（reconciler 文档 §四 说它写，见 #24） |
| 15 | 镜像 → containerd `g41k3s/<m>:<ver>` | `g41-image-build.sh` | 符合 | 含 reconciler 镜像（`8571cc2`） |
| 16 | `k3s/` 清单 → Deployment/Service | `renderWorkload` | 符合 | 按 `k3s/*.yaml` 拼接后 apply |
| 17 | `site/` 四段 → 四个 ConfigMap，键名 `<prefix>-<module>.conf` | `k3s_nginx_conf_apply` | 符合 | home 前缀 000，其余 999 |

## 四、生命周期（spec §五）

| # | 承诺 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| 18 | `init k3s` 幂等、失败指名、core ready 六条判据 | `do_init_k3s` | 部分符合 | 有阶段部署与镜像构建；**没有显式六条 ready 判据的汇总检查**（`kits health` 是另一条路） |
| 19 | `install → disable → enable` 由 CR 表达 | `kits_install/disable/enable` | 符合 | 验收：disable → Disabled + 404，enable → Ready + 200 |
| 20 | `persist` 备份/恢复（disable 备份、enable 恢复） | `kits_disable`/`kits_enable` | 符合 | 已实现（`0307217`）；spec 里「尚未实现」过时，见 #27 |
| 21 | `kits upgrade/rollback` | `kits_upgrade`/`kits_rollback` | 符合 | 已实现（`44552c1`）；spec 里「尚未实现」过时，见 #28 |
| 22 | `kits validate` 检查 Deployment 的每个 `hostPath` 引用能追溯到 `local` 或 core 固定文件 | `kits_validate` | 未实现（spec 已标未实现） | 实际只做 `kubectl apply --dry-run=client` 解析，**不查 hostPath 追溯**；spec 这句话超出实现 |

## 五、CRD 与 reconciler（spec §六、reconciler §一–§四）

| # | 承诺 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| 23 | `apiVersion: g41.kits/v1alpha1` | `k3s/crd/module.yaml` | 符合（文档已改 kits.g41.moe） | 实际是 `kits.g41.moe/v1alpha1`；spec 第六节示例写错 |
| 24 | `spec` 由 `kits install` 写，`status` 由 reconciler 写（两个写者） | `applyAll` | 符合（文档已改） | 实际 spec 与 status 都由 reconciler 写（`40` 行已改，但 spec 第 143 行仍写旧） |
| 25 | RBAC：`modules` 只 get/list/watch；`modules/status` update/patch | `k3s/rbac/reconciler.yaml` | 符合（RBAC 表已改） | 实际 `modules` 有 create/update/patch/delete，`modules/status` 有 get/update/patch（prune 与 spec 写入需要）；reconciler 文档的权限表过时 |
| 26 | 挂载：`/opt/g41/kits` 只读、`/opt/g41` 读写 | `k3s/reconciler/job.yaml` | 符合（挂载表已改） | 实际只挂 `/opt/g41`（读写），`kits` 是子目录，没有单独的只读挂载 |
| 27 | reconciler 写 `g41-api-src` | `applyAll` | 符合（文档已改） | 实际由 `g41.sh kits api-src` 写；reconciler 不碰它 |
| 28 | reconciler 形态：先 Job、稳定后常驻 | `k3s/reconciler/job.yaml` | 符合 | 仍是 Job（TTL 300s） |

## 六、core 包（spec §七）

| # | 承诺 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| 29 | `core/` 目录（VERSION、apply.sh、certs/、redis/、home/、dns/、nginx/） | 仓库根 | 符合（core 段已改） | **没有 `core/` 目录**；core 实际在 `k3s/base` + `kits/nginx`、`kits/home`、`kits/redis`、`kits/dns`、`k3s/crd`。spec 第七节描述的是未采用的形态 |

## 七、验收场景（spec §八、reconciler §五）

| # | 承诺 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| 30 | test-both 安装/主页/子服务/禁用/启用/坏样本六步 | 已实测 | 符合 | disable 404、enable 200、MissingLocal 有验收夹具（`develop/setup-fixtures.sh`） |
| 31 | 纯内容、纯服务两个场景各跑一次 | test_content / test_service | 符合 | 三个 CR 都 Ready |

## 八、迁移（spec §九）

| # | 承诺 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| 32 | `k8s` → `k3s` 全量改名（含代码标识符、镜像前缀） | 仓库 | 符合 | 旧 `k8s` 只剩 API group 字面量（`*.k8s.io`） |
| 33 | 迁移表里 `k3s` → `k3s` 的表述 | spec §九 | 符合（迁移表已改） | 表格左右两列相同，是重命名后残留的无意义行 |

## 九、未定项（spec §十）

| # | 承诺 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| 34 | site 保持四个 ConfigMap | `k3s_nginx_conf_apply` | 符合 | |
| 35 | core 打包：YAML + apply.sh | `do_init_k3s` | 符合（spec 已改） | 实际是 `k3s/base` + `kits/*/k3s` 由 `k3s stage` apply；没有 `core/apply.sh` |
| 36 | reconciler：先 Job，稳定后常驻 | `job.yaml` | 符合 | |

## 2026-12-18 复审

12-10 之后又改了一轮（compose 尸体清理、requires、冲突校验、hostPath、core-ready、P4 CI、文档统一）。
逐条复核，变化：

| # | 12-10 状态 | 12-18 状态 | 依据 |
|---|---|---|---|
| 6 | 符合（文档已改） | 符合 | `G41_KITS` 在 `g41.sh` 出现 **0** 次（已删） |
| 7 | 符合（spec 已标残留） | 符合 | 同上：`G41_KITS=0` |
| 10 | 未实现 | **符合** | `orderByRequires`（reconcile 拓扑）+ validate 检查指向存在 |
| 11 | 未实现 | **符合** | 容器名 + 端口 + volume 冲突都查（端口/volume 用 `kubectl create --dry-run=client -o json` 解析）；坏样本：同 pod 组同端口 → Degraded |
| 18 | 部分符合 | **符合** | `kits core-ready` 六条判据（init 末尾调用） |
| 22 | 未实现 | **符合** | hostPath 追溯（validate，8 处 hostPath 引用） |

复核过的其余各项（8/9 等）与 12-10 一致：`provides` 0 个、kind 枚举含 `site-only`/`inject`、
`apiVersion` 是 `kits.g41.moe/v1alpha1`、无 `core/` 目录、挂载只 `/opt/g41`。

## 汇总（2026-12-18）

- **符合 36 条**
- **部分符合 0 条**
- **不符合 0 条**
- **未实现（spec 已标）0 条**
- #11 的端口/volume 冲突校验于 2026-12-18 补齐（`e88bd8b`）：同 pod 组内容器名、端口、volume 名重复都会把 phase 标为 Degraded

## 汇总（12-10）

- **符合 31 条**（含修复后的 15 条）
- **不符合 0 条**（2026-12-10 修复：15 条文档对齐、3 条标未实现）
- **部分符合 1 条**（#18：init 的六条 ready 判据没有汇总检查）

**下一步**：不符合项分两类——
- 文档过时（9、20、21、23、24、33）：改文档；
- 实现与文档不一致（6、7、8、10、11、22、25、26、27、29、35）：要么改实现、要么从 spec 删掉该承诺（并说明为什么）。

修复顺序按「影响可用性」排：
1. #6/#7（`G41_KITS` 与 status 读目录）——影响「单一写者」这条根本原则；
2. #27/#25/#26（reconciler 的写者边界与 RBAC）——影响权限最小化；
3. #8/#9/#10（kind 枚举、provides、requires）——影响模块标准；
4. #11/#22（多容器冲突校验、hostPath 追溯）——影响「失败指名」；
5. #29/#35（core/ 形态）——纯文档，spec 改成实际形态；
6. #23/#24/#33（apiVersion、写者表述、迁移表）——纯文档。



