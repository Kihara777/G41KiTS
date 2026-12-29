# 模块开发指南（v2）

中文 | [English](../en/kits-module-guide.md) | [日本語](../ja/kits-module-guide.md) | [偽中国語](../pcn/kits-module-guide.md)

**本文件是模块标准的唯一出处**（`docs/zh/kits-module-guide.md`）；`kits-spec-v2.md` 是系统规格，
`kits-reconciler-v2.md` 是 reconciler 规格，`kits-contract-audit.md` 是审计记录。

写一个新模块时照这份做。每条都对应实现里的一个判据；没写的字段就是没被实现，
不要照抄旧文档或凭直觉补。

## 1. 目录结构

```
kits/<m>/
├── info.json          # 必需：模块声明
├── tile.json          # 可选：首页磁贴（content: tile）
├── app.json           # 可选：应用列表条目（content: app）
├── link.json          # 可选：短链接（content: link）
├── i18n/              # 可选：翻译（content: i18n），按 zh/en/ja 命名
├── data/              # 可选：静态数据（content: data），key 为 data.<文件名>
├── site/              # 可选：nginx 片段（zone/upstream/server/location.conf）
├── k3s/               # 可选：Deployment/Service 清单（kind=service/both 必需）
├── Dockerfile         # 可选：compose=file 的镜像构建
└── .local/            # 可选：部署者私有（gitignored，不入库）
```

**目录即规范**：reconciler 只读这棵树，没有中央清单。删掉一个目录 = 它不再是模块。

## 2. 命名

| 前缀 | 用途 | 例子 |
|---|---|---|
| `tile_*` | 纯磁贴（`compose: "none"`） | `tile_friends` |
| `link_*` | 纯短链接（`compose: "none"`） | `link_vscode` |
| 裸名 | 有服务的模块 | `aria2`、`hako` |
| `test_*` | 验收夹具 | `test_both` |

**已知例外**：`tile_gh-proxy` 只剩站点片段、不再有磁贴，但目录名不改——改名会一并改掉
已部署的片段名。新模块**不要照抄这个形状**：只提供站点片段的模块
用裸名 + `kind: site-only`。

模块名会成为 K8s 对象名的一部分：CR 名把下划线转成连字符（`test_both` → `test-both`）。

## 3. `kind` 怎么选

| kind | 含义 | 例子 |
|---|---|---|
| `content` | 只有内容（tile/app/link/i18n/data），无 workload | `tile_*`、`link_*` |
| `service` | 只有 workload，无内容 | `ajar`、`dsh-relay` |
| `both` | 内容 + workload | `aria2`、`blc`、`tracker` |
| `site-only` | 只有 nginx 片段，无内容、无 workload | `shortlinks`、`tile_gh-proxy` |
| `inject` | 注入模板类（blc 的用户模板） | `blct_tts` |
| 不填 `kind` | 基础或旁路组件，不创建模块 CR | nginx/home/redis/hy2 |

`core` 不是合法的 `kind`。是否写 CR 看实际声明；例如 dns 虽是基础服务，当前仍声明 `both`。是否允许单独启停另受保护规则约束。`kits validate` 还要求 `site-only` 有 `site/*.conf` 或非空 `site.layout`，`inject` 有存在的 `inject.from` 目录和 `inject.configmap`；内容侧还校验 `tile.json`/`app.json`/`link.json` 字段与类型、引用的三语 `i18n` 键、短链接唯一和过时标记。

## 4. `info.json` 的 v2 字段

```json
{
  "name": "Friends",
  "desc": "Friend links tile — sites I exchange mutual links with",
  "depends": ["home"],
  "compose": "none",
  "kind": "content",
  "content": ["tile", "i18n"]
}
```

- **`content`**：声明本模块提供哪些内容类型。`kits content` 与 `kits validate` 都读它；
  没声明就等于没有内容（即使目录里有 `tile.json`）。取值必须在 `kits/types.json` 里存在。
- **`site`**：有 `site/` 目录时片段按文件名推断；`layout` 只在没有目录时用。
  `prefix` 决定 nginx 文件名前缀（默认 999，home 是 0）；`stage: "draft"` 的模块不进
  nginx。部署私有的 `.local/site/*.conf` 也可进入站点 ConfigMap，不要放密钥。
- **`k3s`**：`pod` 是同组容器共享的 pod 名（download = aria2 + bt）；`containers`/`services`
  是该模块贡献的容器与 Service；`hostPath`/`secret` 是可选的挂载声明。
- **`local`**：部署者私有文件的声明。**缺失就是 `MissingLocal`，workload 不会被 apply**。
  如 `{"file":"config.ini","to":"config.ini"}`，`to` 是 persist 目录内的相对路径（不含 `..`），且没有声明 `persist` 时不允许有 `to`。声明不是复制动作，须另查 hostPath 实际文件。
- **`persist`**：字符串（`.ad`）或对象（`{ "dir": ".lc", "survive": true }`）；只接受 `.name` 形目录名，`survive` 如存在须为布尔值。
  `kits disable` 保留原目录，`kits enable` 不用备份覆盖新数据。
- **`depends`**：`kits install` 先去重检查依赖链，导出目标工作负载包，再全量协调一次。
- **`requires`**：**已实现**——reconcile 的拓扑顺序（被依赖的先 apply）；`kits validate`
  要求它指向一个存在的模块。
- **`provides`**：**已删除**。类型表在 `kits/types.json`，模块不再声明自己能接收什么。

### 其它字段（仍有效）

- `name` / `desc`：显示名与描述（必填）。
- `compose`：`none` / `hub` / `file`——镜像构建路径；`file` 由 `g41-image-build.sh` 构建到 `g41k3s/<m>:local`。
- `docker`：`service` / `container` 是 compose 时代的两字母缩写；镜像构建见[部署手册](deploy-playbook.md)。
- `webroot` / `inject` / `selftest`：个别模块用（blc_template 的 inject；`selftest` 是模块自带的自检命令）。
- `store`：从 `store/` 硬链接到持久化目录（compose 时代遗留，v2 的 persist/local 优先）。

## 5. `.local` 与 persist 的边界

- `.local/` 是**输入**，不入库。`.local/site/` 是发布输入，不能当作保密存储。
- `persist.dir` 是**运行时数据**，禁用不删除。
- 两者都不要提交；`.gitignore` 的 `.*/` 已经覆盖 `kits/<m>/.local/` 与 `kits/<m>/.persist/`。

## 6. 新模块的最小验收

```bash
# 1. 写 info.json 与内容文件。隔离测试副本可用 ./g41.sh kits fixture list 查看样例
# 2. 类型与字段
node develop/check-types.mjs          # 应 0
./g41.sh kits validate <m>            # 应 0（有 kubectl 时会解析 k3s/*.yaml）
./g41.sh kits verify <m>              # 含磁贴翻译键检查
# 3. 部署（部署机上）
./g41.sh kits install <m>             # 校验 → 构建 → 刷新内容 → reconcile
kubectl get module <m-连字符> -n g41  # 最近一次协调的 phase，另查工作负载和实际端点
# 4. 日常操作与只读快照
./g41.sh kits status --json            # 统一只读快照（status / ui / Web 同源）
./g41.sh kits history <m>              # 升降级历史（state/versions/<m>.history）
./g41.sh kits enable <m> --with-deps   # 先启用缺失依赖；一次协调/发布
./g41.sh kits disable <m> --cascade [--dry-run]  # 逆依赖闭包预检与保护
./g41.sh kits persist list|restore|prune ...   # persist 快照管理
./g41.sh kits reconcile --plan         # 只读预演（写 state/reconcile.plan.json）
```

状态与锁：所有状态变更（deploy / 批量或单模块 enable/disable / upgrade/rollback / persist restore/prune）共用 `state/deploy.lock`；批量启停先全量预检，再一次性改标记、一次协调与内容发布；失败回滚本次标记，若协调已成功还会补一次补偿协调。状态变更与部署结果记入 `state/lifecycle.jsonl`，`kits status` / `--json` / `ui` 显示最近变更与未确认项。`kits health` 第 7/7 项运行 `module-state audit`：依赖闭包一致、禁用共享 Pod 保护、孤儿 `.persist` 与协调状态文件结构；第 6/7 项会报出未匹配未就绪工作负载的健康豁免。

## 7. 不要做的事

- 不要直接 `kubectl apply` 模块的 Deployment/Service，避免与全量部署和协调器冲突。
- 不要把 `provides` 写回 info.json。
- 不要手工添加 CR 或声明 `kind=core`。
- 不要在 `site/` 里放会抢主站入口的 `server_name`（除非标 `stage: draft`）。
- 不要改动 `.gitignore` 来排除新文件——用现有的 `.*/` 规则。
- 不要指望部署脚本预先把宿主目录 chown 给容器用户——hostPath 由 root 建出是常态；挂可写 hostPath 的非 root 镜像（如 filebrowser）要在清单里用 initContainer 修属主（参照 `kits/dsh-relay`、`kits/hako`）。
