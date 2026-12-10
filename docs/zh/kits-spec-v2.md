# KITS 模块系统 v2（k3s）

**状态：设计基线，未实现。** 这份文档不是完成报告；它定义「什么算做完」。
关键词统一为 **k3s**：叙述、文档、代码标识符都用它；旧名 `k3s` 只出现在第 9 节迁移清单里。

---

## 一、目标

1. **基础层固定**：nginx + 基础 nginx.conf、home、redis、dns、证书在 `init` 时就绪，不参与模块生命周期。
2. **模块层可动态增删**：纯内容、纯服务、两者兼有，用同一套目录规范表达。
3. **目录即规范**：`kits/<m>/` 是唯一期望状态，不再手工维护安装清单。
4. **单一写者**：一个 reconciler 读目录、对账、写集群；人不直接 `kubectl apply`。
5. **状态可查**：每个模块有 CRD 状态，`kits status` 与 `kubectl get modules` 读同一份。

**非目标**：不重写 nginx/home/redis/dns/cert-manager；不引入 Helm；不要求模块作者写代码。

---

## 二、分层

| 层 | 内容 | 生命周期 |
|---|---|---|
| **core** | nginx（基础 conf）、home（homete）、redis（+ API）、dns、cert-manager/`g41-tls` | `init k3s` 一步装好；无 install/uninstall；`kits disable` 碰不到 |
| **module** | 磁贴、应用、短链接、子服务（hako/aria2/bt/tracker/blc/dsh-relay/ajar…） | reconcile 管理 |
| **bypass** | hy2（hostNetwork，独立 UDP 443） | init 保证它在；模块系统**永远跳过**；mihomo 依赖它 |

core 与 module 的接触面只有两处：

1. nginx 的四个 include 目录（`conf.d/{zones,upstreams,servers,locations}`）；
2. Redis 的键空间（`data:` / `i18n:`）。

---

## 三、模块接口

`kits/<m>/info.json`（v2 字段，旧的 `provides` 保留做推断兼容）：

```json
{
  "name": "blc",
  "version": "1.2.3",
  "kind": "content | service | both",
  "content": ["tile", "app", "link", "i18n", "data"],
  "site": { "layout": ["locations"] },
  "k3s": { "pod": "download", "containers": ["aria2"], "services": ["aria2"] },
  "local":  [{ "file": "config.ini", "target": ".lc/" }],
  "persist": { "dir": ".lc/", "survive": true },
  "requires": ["other-module"]
}
```

- `kind` 显式声明；`content` / `site` / `k3s` 三块按需出现。
- **多容器 pod**：同组模块共用 `k3s.pod`；组内一个模块提供 Deployment（含全部容器），其余模块只声明自己的 `containers` 与 `services`。reconcile 按组聚合，校验容器名/端口/volume 冲突。
- **`.local`**：部署者私有输入，不入库、不进 ConfigMap、不进镜像。`target` 是 persist 目录内的相对路径。
- `depends` 退役；`requires` 只表达 reconcile 顺序，不表达安装依赖。

---

## 四、五条管道

| # | 输入 | 产物 | 消费者 |
|---|---|---|---|
| 1 | `content` 文件（tile/app/link/i18n/data） | ConfigMap `g41-content` + `_map.json` | redis loader → Redis → 前端 |
| 2 | API 源码 | ConfigMap `g41-api-src` | redis Pod 的 `/app/server.js` |
| 3 | 镜像 | containerd `g41k3s/<模块>:<版本>` | Deployment |
| 4 | `k3s/` 清单 | Deployment / Service | 集群 |
| 5 | `site/` 四段 | ConfigMap `nginx-conf-{zones,upstreams,servers,locations}` | nginx |

第 5 条是这次补的：**单一来源从 `.gx` 改成 `kits/<m>/site/`**。
键名沿用现有形状 `<prefix>-<module>.<ext>`，避免前端/nginx 侧再改。

---

## 五、生命周期

### init

```
g41.sh init k3s
  ├─ 系统层：k3s 安装、tmpfs-kine、主机调优
  └─ k3s 层：core/apply.sh（certs → redis → home → dns → nginx）
       ↓
     core ready（六条判据）
       ↓
     exit 0，打印「core 就绪，可以装模块」
```

- **幂等**：重复执行只补缺，不重建已就绪的 core。
- **失败指名**：任何一条 ready 判据不过，返回非零并说清是哪一条。
- core ready 判据：cert-manager 1/1 + `g41-tls` 有 `tls.crt`/`tls.key`；redis 1/1 + `ping=PONG`；home 1/1 + `/` 200；dns 1/1；nginx 1/1 + `/` 200；hy2 1/1。

### install / disable / enable

```
kits install <m>   → 校验 .local → 构建镜像 → 刷新 content/api-src → 触发 reconcile
kits reconcile     → Job 跑 develop/reconcile.mjs --apply：
                     渲染 content/site/workload → apply → 写 Module CR 与 status
kits disable <m>   → 写 state/disabled/<m> → reconcile；撤回 site 与 workload，phase=Disabled
kits enable <m>    → 删 state/disabled/<m> → reconcile；恢复 site/workload，phase=Ready
kits uninstall <m> → kits disable 的别名（v2：卸载即禁用，不删对象）
```

**phase 取值**：`Pending` / `Ready` / `MissingLocal` / `Degraded` / `Disabled`（见 CRD）。
`Ready` 就是「已启用并观测就绪」；**没有单独的 `Enabled`**。

**卸载不是删除，是禁用。** 模块目录与 CR 都保留；撤回的是 reconciler 渲染出的
site 与 workload。`kits uninstall` 是 `kits disable` 的别名，不删对象、不清持久化。

**persist 不做备份/恢复（尚未实现）。** 设计意图是禁用时备份到 `kits/<m>/.persist/`、
启用时恢复；当前实现**只是原地保留** `persist.dir` 指向的目录。写在这里是为了
不让文档比实现更超前——真要做备份，是后续的一项独立工作。

`kits upgrade` / `kits rollback` **尚未实现**（旧版本这段的描述已删）。

### .local 是阻塞判据

`local` 声明的文件缺失、不可读或为空 → 模块状态 `MissingLocal`，**不 apply workload**，报出「模块 / 文件 / 目标」。
`kits validate` 机械检查：Deployment 里每个 `hostPath` 引用的文件，必须能追溯到 `local` 声明或 core 固定文件。

---

## 六、状态账本（CRD `Module`）

```yaml
apiVersion: g41.kits/v1alpha1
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

- `kits status` 只读 CR 与集群对象；不读 `G41_KITS`。
- `G41_KITS` 在迁移完成后删除。
- CRD 的 `status` 由 reconciler 写；`spec` 由 `kits install` 写——两个写者，互不越界。

---

## 七、core 包

```
core/
├── VERSION
├── apply.sh            # 幂等；按依赖顺序 apply + 等 ready
├── certs/              # cert-manager + ClusterIssuer + Certificate(g41-tls)
├── redis/              # Deployment + Service + 基础配置 + API
├── home/               # Deployment + Service + 最小内容（基础 i18n / data.home.*）
├── dns/                # Deployment + Service
└── nginx/              # Deployment + Service + nginx.conf + conf.d 四段骨架
```

默认选择（可改）：**纯 YAML + `apply.sh`**，不引入 kustomize/Helm——依赖顺序与 ready 等待本来就要脚本。
`home/` 带最小内容，让空 core 也能开主页；磁贴/应用/链接全部由模块追加。

---

## 八、验收场景

第一个验收模块：**两者兼有**（`test-both`）。

| 步骤 | 判据 |
|---|---|
| 安装 | `Module` phase=Ready；`g41-content` 出现约定键；`nginx-conf-locations` 出现 `<prefix>-test-both.conf`；Deployment 1/1；`kubectl get svc` 有它 |
| 主页 | `/` 200；`/data/tiles` 200 且含 test-both 的条目 |
| 子服务 | `nginx -T` 里有它的 location；curl 该路径不是 404 |
| 禁用 | CR phase=Disabled；workload/site/内容键撤回；persist 在 `kits/test-both/.persist/` |
| 重新启用 | persist 恢复；phase 回到 Ready |
| 失败样本 | 删掉 `.local` 必需文件 → phase=MissingLocal，workload 不被 apply |

三个场景都过，才叫「模块系统可用」。纯内容、纯服务两个场景在 test-both 通过后各跑一次。

---

## 九、迁移：`k3s` → `k3s`（代码标识符一起改）

| 旧 | 新 | 注意 |
|---|---|---|
| `kits/*/k3s/` | `kits/*/k3s/` | 33 个模块目录 + `g41.sh` 引用 + CI + 文档 |
| `k3s.pod` | `k3s.pod` | `kit_k3s_pod()` 改名 |
| `G41_BACKEND=k3s` | `G41_BACKEND=k3s` | 兼容期读旧值并警告，apply 后写新值 |
| `docs/*/k3s-migration.md` | `k3s-migration.md` | 保留旧文件为跳转页 |
| 叙述里的「k3s 集群」 | 「k3s 集群」 | `kubectl` 不动——它是 Kubernetes 的 CLI，不是关键词混用 |

迁移顺序：先加兼容（两个值都认）→ 机械重命名 → 跑一遍 `kits validate` → 删旧名。
现有 9 个 Deployment 不动；新 reconciler 并行接管模块层，确认三个验收场景后再切换。

---

## 十、未定项（不阻塞实现，先按默认）

1. **site 归一化**：保持四个 ConfigMap（默认），还是一个 `nginx-conf`？四个的 reload 粒度更细。
2. **core 打包**：YAML + `apply.sh`（默认）。
3. **reconciler 形态**：Deployment（常驻）还是 Job（手动/定时）？第一个验收用 Job，稳定后再常驻。
