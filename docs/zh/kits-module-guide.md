# 模块开发指南（v2）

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
| `core` | init 一步装好，不参与模块生命周期 | nginx/home/redis/dns |

**core 与 bypass 不写 Module CR**：它们没有 `kind`，reconciler 跳过（`applyAll` 的
`if (!mod.kind) continue`）。`kits disable` 碰不到它们。

## 4. `info.json` 的 v2 字段

```json
{
  "name": "tile_friends",
  "version": "1.0.0",
  "kind": "content",
  "depends": ["home", "nginx"],
  "content": ["tile", "i18n"],
  "site": { "layout": ["locations"], "prefix": 999, "stage": "live" },
  "k3s": { "pod": "download", "containers": ["aria2"], "services": ["aria2"] },
  "local": [{ "file": "config.ini", "target": ".lc/" }],
  "persist": { "dir": ".lc/", "survive": true }
}
```

- **`content`**：声明本模块提供哪些内容类型。`kits content` 与 `kits validate` 都读它；
  没声明就等于没有内容（即使目录里有 `tile.json`）。取值必须在 `kits/types.json` 里存在。
- **`site`**：有 `site/` 目录时片段按文件名推断；`layout` 只在没有目录时用。
  `prefix` 决定 nginx 文件名前缀（默认 999，home 是 0）；`stage: "draft"` 的模块不进
  nginx（ajar/dsh-relay 的 `server_name dsh.*` 会抢主站入口）。
- **`k3s`**：`pod` 是同组容器共享的 pod 名（download = aria2 + bt）；`containers`/`services`
  是该模块贡献的容器与 Service；`hostPath`/`secret` 是可选的挂载声明。
- **`local`**：部署者私有文件的声明。**缺失就是 `MissingLocal`，workload 不会被 apply**。
  `target` 是 persist 目录内的相对路径。
- **`persist`**：字符串（`.ad`）或对象（`{ "dir": ".lc", "survive": true }`）。
  `kits disable` 会把它备份到 `kits/<m>/.persist/`，`enable` 恢复。
- **`depends`**：仍是安装顺序的输入（`kits install` 会先装依赖）。
- **`requires`**：**已实现**——reconcile 的拓扑顺序（被依赖的先 apply）；`kits validate`
  要求它指向一个存在的模块。
- **`provides`**：**已删除**。类型表在 `kits/types.json`，模块不再声明自己能接收什么。

### 其它字段（仍有效）

- `name` / `desc`：显示名与描述（必填）。
- `compose`：`none` / `hub` / `file`——镜像构建路径；`file` 由 `g41-image-build.sh` 构建到 `g41k3s/<m>:local`。
- `docker`：`service` / `container`（2 字母缩写，compose 时代遗留；v2 下 `kits build` 仍读）。
- `webroot` / `inject` / `selftest`：个别模块用（blc_template 的 inject；`selftest` 是模块自带的自检命令）。
- `store`：从 `store/` 硬链接到持久化目录（compose 时代遗留，v2 的 persist/local 优先）。

## 5. `.local` 与 persist 的边界

- `.local/` 是**输入**：部署者私有，gitignored，不进 ConfigMap、不进镜像。
- `persist.dir` 是**运行时数据**：disable 时备份、enable 时恢复，**不删**。
- 两者都不要提交；`.gitignore` 的 `.*/` 已经覆盖 `kits/<m>/.local/` 与 `kits/<m>/.persist/`。

## 6. 新模块的最小验收

```bash
# 1. 写 info.json 与内容文件
# 2. 类型与字段
node develop/check-types.mjs          # 应 0
./g41.sh kits validate <m>            # 应 0（有 kubectl 时会解析 k3s/*.yaml）
# 3. 部署（部署机上）
./g41.sh kits install <m>             # 校验 → 构建 → 刷新内容 → reconcile
kubectl get module <m-连字符> -n g41  # phase 应为 Ready
```

## 7. 不要做的事

- 不要直接 `kubectl apply` 模块的 Deployment/Service——reconciler 是唯一写者。
- 不要把 `provides` 写回 info.json。
- 不要给 `kind=core` 的模块加 CR；core 由 `init` 保证。
- 不要在 `site/` 里放会抢主站入口的 `server_name`（除非标 `stage: draft`）。
- 不要改动 `.gitignore` 来排除新文件——用现有的 `.*/` 规则。
