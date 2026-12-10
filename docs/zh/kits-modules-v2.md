# KITS 模块 v2 清单（k3s）

**状态：推断清单，逐条待确认。** 不向前兼容：`kits/*/k3s/` 将改名为 `kits/*/k3s/`，
`k3s.pod` 改名为 `k3s.pod`。本表按现有目录扫描得出，不是最终声明。

缩写：content 列 `T`=tile.json、`A`=app.json、`L`=link.json、`I`=i18n/、`D`=data/。

## 一、模块表

| 模块 | kind | content | site | workload | pod 组 | persist | .local |
|---|---|---|---|---|---|---|---|
| `acme` | core（k3s 下退役） | - | - | - | - | `.ca` | - |
| `ajar` | service | - | server,upstream | deployment,service | - | - | - |
| `aria2` | both | A | location,upstream | deployment,service | `download` | `.ad` | rpc.daemon |
| `autoheal` | retired | - | - | - | - | - | - |
| `blc` | both | A | server,upstream | deployment,service | - | `.lc` | config.ini,database.db |
| `blct_tts` | inject（blc 扩展） | - | - | - | - | - | - |
| `bt` | both | A | location,upstream | service | `download` | `.tr` | settings.json |
| `dns` | both | T,I | location,upstream | deployment,service | - | `.ns` | config.yaml |
| `dsh-relay` | service | - | server,upstream | deployment,service | - | - | - |
| `dsock` | retired | - | - | - | - | - | - |
| `hako` | both | A | location,upstream | deployment,service | - | `.fb` | branding,filebrowser.db,settings.json |
| `home` | core | T,I,D | location | - | - | - | - |
| `hy2` | bypass | - | - | deployment | - | `.hq` | hysteria.yaml,site,webroot |
| `link_7zip` | content | L | - | - | - | - | - |
| `link_dotnet` | content | L | - | - | - | - | - |
| `link_dx11` | content | L | - | - | - | - | - |
| `link_vcredist` | content | L | - | - | - | - | - |
| `link_vs` | content | L | - | - | - | - | - |
| `link_vscode` | content | L | - | - | - | - | - |
| `nginx` | core | - | - | deployment | - | - | - |
| `redis` | core | - | location,upstream | deployment,api-service,service,tracker-service | - | `.rd`（待补声明） | data |
| `shortlinks` | site-only | - | location | - | - | - | - |
| `tile_apps` | content | T,I | - | - | - | - | - |
| `tile_bilibili` | content | T,I | - | - | - | - | - |
| `tile_flake` | content | T,I | - | - | - | - | - |
| `tile_friends` | content | T,I | - | - | - | - | - |
| `tile_gh-proxy` | site-only | - | location,zone | - | - | - | - |
| `tile_kihara777` | content | T,I | - | - | - | - | - |
| `tile_kitsunome` | content | T,I | - | - | - | - | - |
| `tile_links` | content | T,I | - | - | - | - | - |
| `tile_mail` | content | T,I | - | - | - | - | - |
| `tile_nix-cache` | site-only | - | location,zone | - | - | - | - |
| `tracker` | both | T,I | location,upstream | 由 redis pod 承载（tracker-service） | - | - | - |

## 二、pod 组

| 组 | 成员 | 容器的来源 | 服务 |
|---|---|---|---|
| `download` | `aria2` + `bt` | `aria2/k3s/deployment.yaml` 写两个容器 | `aria2` + `bt` 各一个 Service |
| （redis Pod） | `redis` + `api` | `redis/k3s/deployment.yaml` 写两个容器 | `redis` + `ra` + `tracker` |
| 其余 | 每个模块自成一组 | 自己的 `k3s/deployment.yaml` | 自己的 Service |

## 三、已定（影响 reconciler 的读法）

1. **`redis` 的 persist 声明缺失**：运行目录是 `/opt/g41/.rd`，但 `info.json` 没有 `persist`。补 `persist: {dir: ".rd"}`。
2. **`blct_tts` 保留为 `inject`**：它是 `blc` 的模板注入（`provides: blc_template`），没有自己的 workload。
3. **`shortlinks` / `tile_gh-proxy` / `tile_nix-cache` 保留 `site-only`**：只有 site、没有内容与 workload。
4. **`tracker` 的 workload**：由 redis pod 承载（`tracker-service`），不是自有 Deployment。它的 `k3s.services` 指向 redis pod 的标签。
5. **类型表取代 provider 的 `provides`**：见第五节。

## 四、字段补齐动作（每个模块）

- 加 `kind`：`content | service | both | site-only`（core 不在此表）。
- 有 `site/` 的加 `site: {layout: [...]}`。
- 有 `.local/` 的加 `local: [{file, target}]`（`.local/site`、`.local/webroot` 也按目录声明）。
- 有 persist 的补 `persist: {dir, survive: true}`。
- pod 组内的模块加 `k3s: {pod, containers, services}`。
- 目录 `k3s/` → `k3s/`；字段 `k3s.pod` → `k3s.pod`。
- 删 `depends`（core 永远在）；需要顺序的用 `requires`。

## 五、类型表（`kits/types.json`）

provider 的 `provides` 退役；类型定义集中到一个声明式文件：

```json
{
  "version": 1,
  "types": {
    "tile":         { "provider": "home",      "dir": "tiles",     "file": "tile.json", "ext": "json", "shape": "file", "content": true },
    "app":          { "provider": "tile_apps", "dir": "tile_apps", "file": "app.json",  "ext": "json", "shape": "file", "content": true },
    "link":         { "provider": "tile_links","dir": "tile_links","file": "link.json", "ext": "json", "shape": "file", "content": true },
    "i18n":         { "provider": "home",      "dir": "i18n",      "file": "i18n",      "ext": "json", "shape": "dir",  "content": true },
    "data":         { "provider": "home",      "dir": "",          "file": "data",      "ext": "json", "shape": "dir",  "content": true },
    "site":         { "provider": "nginx",     "file": "site",     "target": "nginx-conf", "layout": ["zones","upstreams","servers","locations"], "content": false },
    "webroot":      { "provider": "nginx",     "file": "webroot",  "target": "/opt/g41/.wr", "content": false },
    "blc_template": { "provider": "blc",       "file": "blc_template", "target": "/opt/g41/.lc/custom_public/templates", "content": false }
  }
}
```

**它是源，不是产物**：`_map.json` 从它渲染；`kits content` 与 reconciler 读它，不再遍历 provider 的 `info.json`。

三条约束（缺一条就会变成第三份真相）：

- 模块不再写 `provides`；写了就是错误（`kits validate` 拦下）。
- `kits validate` 交叉检查：每个 type 的 `provider` 模块存在、目录存在、`dir` 在 Redis 键空间里没有冲突。
- `dir` 同时是 Redis 键空间（architecture 的已知边界 2）：改它等于改前端契约，必须带版本迁移。

**`dir` 的两种目标（2026-12-09 裁决）**：

- `content: true`（tile/app/link/i18n/data）：`dir` 是 Redis 内容根下的**键空间**；
- `content: false`（site/webroot/blc_template）：`dir` 是**目标位置**，不是 provider 模块内的目录。
  v2 里 site 的目标是 `nginx-conf-*` 四个 ConfigMap，webroot 是 `/opt/g41/.wr`，
  blc_template 是 `/opt/g41/.lc/custom_public/templates`。

**迁移状态（2026-12-10 已完成）**：

- `home` 的 `{dir:"home"}` 是死声明（目录不存在），已删；`{dir:".gx/conf.d", prefix:0}`
  改为 `site.prefix: 0`——reconciler 的 `sitePrefix()` 优先读它。
- `redis` 的 `{dir:".rd/data", accepts:["data"]}` 已退役：data 的 provider 是 `home`，
  `.rd/data` 是运行目录，由 `store`/`persist` 声明，不是 type。
- 六个 provider（blc/home/nginx/redis/tile_apps/tile_links）的 `provides` 已全部删除；
  `develop/check-types.mjs` 现在 29 条全绿，0 条「没能验到」。

**遗留**：`persist` 的备份/恢复（禁用时备份到 `kits/<m>/.persist/`）尚未实现；
`kits upgrade` / `kits rollback` 也尚未实现。见 `docs/zh/kits-spec-v2.md` 的生命周期段。
