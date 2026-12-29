# 维护记录

中文 | [English](docs/MAINTENANCE.en.md) | [日本語](docs/MAINTENANCE.ja.md) 

## 2026-12-30（hako：Recreate 解决 boltdb 锁卡滚动更新）

**摘要**：hako 的 Deployment 改为 `strategy: Recreate`：boltdb 单写者锁下滚动更新的新 Pod 打不开 db，更新卡在 Init:Error。

- 现象：新 Pod 的 `fix-upload-mode` 报 `Error: timeout`（db 被旧 Pod 的 filebrowser 锁着），旧 Pod 继续跑，更新滚不过去。
- 修复：`kits/hako/k3s/deployment.yaml` 加 `strategy: { type: Recreate }` —— 先停旧 Pod 再起新 Pod 并运行 initContainer（同 ajar / dsh-relay 的有状态单例理由）。

| 提交 | 说明 |
|------|------|
| `642b324` | hako：Deployment 改 Recreate —— boltdb 单写者锁下滚动更新会卡在 Init:Error |

## 2026-12-30（hako /share 403：fileMode 644 与 o+rX）

**摘要**：hako 的 initContainer 加 `chmod o+rX` 与 fileMode/dirMode 0644/0755，`/share` 不再因 0640 被 nginx 拒。

- 现象/根因：`GET /share/<file>` 403，nginx error.log `open() "/webroot/hako/Public/<file>" failed (13: Permission denied)`——filebrowser v2.63 默认 0640，worker `nginx`(101:101) 无读权；目录 755，列表仍 200。
- 修复：`fix-permissions` 加 `chmod -R o+rX /srv/hako`；新增 `fix-upload-mode` initContainer（`config set --fileMode 0o644 --dirMode 0o755`，空 db 跳过）。
- 文档：hako 三语补下载权限。

| 提交 | 说明 |
|------|------|
| `dc2be4a` | hako：/share 403 —— initContainer 设 fileMode 644/755 并 chmod o+rX 已有文件 |

## 2026-12-30（hako：上传 403 的属主自愈）

**摘要**：hako 的 k3s 清单补 initContainer 修 `/srv/hako` 属主；新实例不再因 hostPath 由 root 建出而上传 403。

- 现象/根因：`POST /hako/api/tus/Public/<file>` 403，hako 日志 `open /srv/hako/Public/<file>: permission denied`——filebrowser 是 uid 1000，宿主 `.wr/hako` 与 `Public` 却是 root:root 755。
- 修复：`kits/hako/k3s/deployment.yaml` 加 `fix-permissions` initContainer（`mkdir -p /srv/hako/Public && chown -R 1000:1000 /srv/hako`），照 `kits/dsh-relay`（fsGroup 管不到 hostPath）。
- 文档：hako 三语说明补上传权限。

| 提交 | 说明 |
|------|------|
| `67a9de2` | hako：k3s 清单加 initContainer 修 /srv/hako 属主（上传 403） |
| `ff2064a` | check-modules：hostPath 属主自愈判据（非 root 镜像挂可写 hostPath 须有 chown initContainer） |

## 2026-12-25（模块系统收尾：补偿协调与生命周期账）

**摘要**：批量失败补补偿协调、生命周期账与状态展示、共享规则单一来源、TUI/Web 快照与 persist 提醒。

- 批量事务：回滚标记后补一次补偿协调，失败明确报「集群可能领先本地」；补真实 mock Job 协调/发布失败回归；`kits_reconcile` 释放锁以便同进程重试。
- 生命周期/规则：新增 `module-lifecycle.mjs`（`state/lifecycle.jsonl`）记录启停/部署/升降级结果，`status`/`--json`/`ui` 展示最近变更与未确认项；`module-rules.mjs` 统一依赖/共享 Pod/启停保护，reconcile 对禁用模块共用保护。
- UI/文档：TUI/Web 展示 dependents、missingLocal、persist 快照计数与提醒；`status --cluster` 复用快照 Module 阶段；四语文档同步。

| 提交 | 说明 |
|------|------|
| `34bc96f` | 模块系统收尾：批量失败补偿协调、生命周期账、共享规则来源与 UI/快照补全 |

## 2026-12-25（模块系统深化优化）

**摘要**：批量启停事务化与共享锁、审计/体检补盲、统一只读快照与 `status --json`、apply/plan 状态分离。

- 事务/锁：deploy/toggle/upgrade/rollback/persist 共用 `state/deploy.lock`；批量启停先预检再一次性改标记、一次协调与内容发布，失败回滚。
- 审计/状态：`module-state audit` 增依赖闭包/共享 Pod/孤儿 `.persist`/协调文件结构检查；health 6/7 报失效豁免；apply 写 `reconcile.status.json`，`--plan` 写 `reconcile.plan.json`，`kits status` 分别摘要。
- 快照/文档：新增 `module-snapshot.mjs`（status 表格/--json、TUI、Web 同源）；四语文档同步；回归与文档校验通过。

| 提交 | 说明 |
|------|------|
| `66df82b` | 模块系统深化：批量启停事务与共享锁、审计补盲、统一只读快照/status --json、apply/plan 状态分离 |

## 2026-12-24（主页：真加载界面读 localStorage 高对比度）

**摘要**：真加载界面通过 head 的 `/js/hc.js` 在首绘前读 localStorage 高对比度偏好，手动/系统高对比都从第一帧生效。

- 实现：新增 `/js/hc.js`（CSP 禁内联脚本），head 中首绘前读 `g41-hc` 与高对比度媒体查询并挂类，监听变化；`G41.js` 手动按钮复用 `G41ApplyHC()`。
- 判据：`test-ui` 挂起 `/data/tiles`、预置 `g41-hc=1` 后 reload，断言真加载界面已有 `g41-hc` 且点纯白；三语 `home.md` 同步（首屏多 `/js/hc.js` 小请求）；`check-modules` 24 项与校验通过。

| 提交 | 说明 |
|------|------|
| `065b88f` | 主页：真加载界面经 head 的 /js/hc.js 读取 localStorage 高对比度偏好 |

## 2026-12-24（主页：高对比度与颜色模式声明）

**摘要**：高对比度下加载环纯白点；声明 color-scheme: dark 与 forced-color-adjust: none，系统高对比度自动启用 g41-hc。

- 声明：`:root{color-scheme:dark}`；`forced-colors` 下 `:root{forced-color-adjust:none}`；高对比媒体下加载环黑底白点；`.g41-hc` 补白点规则。
- 自动主题：`G41.js` 监听 `(forced-colors:active),(prefers-contrast:more)` 自动挂 `g41-hc`；手动按钮仍可开关（`0` 可关闭自动）。
- 判据：`test-ui` 验 `colorScheme=dark`、强色下自动 `g41-hc` + `forcedColorAdjust=none` + 黑底白点；三语 `home.md` 同步；`check-modules` 24 项与校验通过。

| 提交 | 说明 |
|------|------|
| `3ccf177` | 主页：高对比度下加载环纯白点；声明 color-scheme:dark / forced-color-adjust:none，系统高对比度自动启用 g41-hc |

## 2026-12-24（主页加载环：整体逆时针 30°）

**摘要**：启动环整个图案（含静止降级布局）逆时针旋转 30°，点的轨迹、错峰显隐与退出回位不变。

- 实现：`.g41-ring` 加 `transform:rotate(-30deg)`；只旋转整体，五点 `--start`/关键帧/延迟/4.305s 周期与 720° 回位都不变。
- 判据与文档：`test-ui.mjs` 断言环整体 computed transform 为 -30°（±0.5°），原退出回位等判据保留；三语 `home.md` 同步；`test-ui`、文档同步与维护记录校验通过。

| 提交 | 说明 |
|------|------|
| `daba4be` | 主页加载环：整个图案逆时针旋转 30° |

## 2026-12-24（主页加载环 v8）

**摘要**：加载环每点改为扫 720° 两整圈，退出回到各自进入位置，修掉 695° 时退出弧与进入弧镜像的问题。

- 依据：真实 Windows 8 Segoe Boot 帧实测每点约 680–718°（快段少采样，完整为 720°）、从哪进从哪出；v7 照 UWP 控件模板 695° 终值，5 点间距 6° 时退出弧恰为进入弧的镜像。
- 修正与判据：角度终点 695°→720°（同时按 XAML KeySpline 归属把 0%→.433s 改为 .02,.33,.38,.77）；`test-ui.mjs` 断言关键帧含 720deg 不含 695deg、每点本地 3.217s 退出角回到自己的进入角（±1.5°）；三语 `home.md` 同步；`test-ui`、`check-modules` 24 项、`kits validate`、文档同步与维护记录校验通过。

| 提交 | 说明 |
|------|------|
| `68bf0bf` | 主页加载环 v8：每点扫 720° 两整圈，退出回到进入位置（修正 695° 的镜像退出） |

## 2026-12-24（主页加载环 v7）

**摘要**：主页启动环按微软 Windows 8/WP8 默认 ProgressRing 模板重做：5 点、4.305s、167ms 错峰、695° 曲线与硬切显隐。

- 官方模板：5 个同径点（Small 默认；Large 才 6 点）；每点独立角度曲线从 -110° 起（每点递减 6°）扫 695°，中间 6 段 KeySpline；4.305s 周期，167ms 错峰，本地 0s 显出、3.22s 硬切消隐；移除 v6 的淡入淡出、0°/360° 停顿与 360° 行程。
- 判据与文档：`test-ui.mjs` 校验动画名/时长/起角/延迟/点径相等/关键帧及 0.1/0.8/3.5/4.0/4.4s 可见点数 1/5/3/0/1；三语 `home.md` 同步官方机制说明；`check-modules` 24 项、`test-ui`、文档同步与维护记录校验通过。

| 提交 | 说明 |
|------|------|
| `e80aa02` | 主页加载环 v7：按微软官方 Windows 8/WP8 ProgressRing 模板（5 点、4.305s、167ms 错峰、695° 曲线与硬切显隐） |

## 2026-12-24（模块系统收尾）

**摘要**：版本历史/元数据回滚、本地审计/persist、协调 plan/状态、依赖批量启停。

- 版本：`kits history <m>`；`rollback <m> [<v>] [--no-apply]` 支持默认/指定版本与元数据回滚；history 保留 30 条，未确认可回退。
- 本地：`kits health` 第 7 项 `module-state audit` 查孤儿标记、版本=镜像标签、夹具标记；`kits persist list|restore|prune`（恢复先禁用、备份）。
- 协调：Job 写 `state/reconcile.status.json`；`kits reconcile --plan` 列出 CR/缩容差异；`kits status` 显示摘要。
- 批量：`kits enable --with-deps`、`kits disable --cascade [--dry-run]` 先校验保护/共享 Pod，按闭包执行；四语文档同步。

| 提交 | 说明 |
|------|------|
| `c4225e9` | 模块系统收尾：升降级历史/元数据回滚、本地审计与 persist、协调 plan/状态、依赖批量启停 |

## 2026-12-24（模块页状态与内容校验）

**摘要**：模块页补本地启用/禁用与非 Ready 原因；`kits validate` 前置校验内容结构与过时标记。

- `/data/home/modules` 增加 `state`（读 `state/disabled/`）与非 Ready condition message；模块页加「本地状态」列、原因附在声明信息里，摘要显示本地禁用数；三语文案与 `home.md` 同步，seed-check/test-ui 断言。
- `module-plan` 校验 tile/app/link 字段与类型、引用的三语 i18n 键、短链接唯一、i18n 三语键集一致，并巡检 Hexo/tile_blog/已废弃包/旧 DNS IPv6 等过时标记；隔离回归覆盖。
- 提交 `e8f2d52`（模块页状态）与 `f2f9a28`（内容校验）。

| 提交 | 说明 |
|------|------|
| `e8f2d52` | 模块页补本地启用/禁用状态与非 Ready 原因，模块快照统一携带 state/message |
| `f2f9a28` | 内容校验：tile/app/link 结构、三语 i18n 键一致、短链接唯一与过时标记巡检 |

## 2026-12-24（展示信息与 NixKits 磁贴）

**摘要**：NixKits 磁贴同步当前清单并加 DSH 插件索引提示；修掉磁贴/README 的过时文案，三语同步。

- NixKits 磁贴：输入名改 `nixkits`；软件 10、插件（DSH）3、补丁 7、技能 16；去废弃/死链；加索引提示（「插件 → 发现 → 添加索引源」填 `https://kihara777.github.io/NixKits/index.json`）及声明式片段。
- 其他：`tile_apps` 去 blog/Hexo、`home` 栈换 DSH/Ajar；DNS IPv6 前缀 2600→2400 与说明；`link_dx11` 名称、vcredist 链接更新。
- 同步 `tile_flake`/`tile_links`/`tile_mail` 简介、三语文档与 README；重生成 `kits content`，自检 24 项与浏览器回归通过。

| 提交 | 说明 |
|------|------|
| `a6edee0` | 展示信息更新：NixKits 磁贴同步当前清单并加 DSH 插件索引提示，清理过时文案 |

## 2026-12-24（加载环与预览按钮）

**摘要**：启动环改成「进场→转一整圈→退场」的 4.6s 循环；主页头部 `模块` 旁加 `加载` 按钮，点击常驻显示加载界面并在下方给 `返回`（Esc 亦可退出）。

- 环：每点淡入后旋转恰一次 360°（`g41-travel`），再淡出并在周期末全隐（`g41-life` 80%–88%）；五点延迟 0/.08/.16/.24/.32s 保持链状。
- 预览按钮会重建同一加载层（`is-preview`、主视图 `inert`、下方 `#g41-loading-back`），文案随 ja/zh/en 切换；`test-ui` 断言阶段关键帧、按钮位置与焦点归还。
- 三语 home 文档同步。

| 提交 | 说明 |
|------|------|
| `7ee7708` | 加载环改为进场→转一整圈→退场，头部加加载界面预览与返回按钮 |

## 2026-12-24（模块声明校验加固）

**摘要**：`kits validate` 提前拒绝坏的 `persist`、`local.to` 与 `site-only`/`inject` 缺项，避免拖到启停或运行时才失败。

- `module-plan` 校验 `persist` 只接受 `.name` 形目录名、`survive` 须为布尔；`local.to` 不得含 `..`，没有 `persist` 时不允许声明 `to`。
- `kind: site-only` 必须有 `site/*.conf` 或非空 `site.layout`；`inject` 必须有存在的 `inject.from` 目录与 `inject.configmap`。
- 隔离回归用 ajar/tile_mail 的坏声明逐项断言；四语模块指南同步。

| 提交 | 说明 |
|------|------|
| `3db3f2c` | 模块声明校验：坏 persist/local.to 与 site-only/inject 缺项在 validate 阶段拒绝 |

## 2026-12-23（按钮随文字自适应）

**摘要**：首页头部与模块页顶栏按钮取消固定宽度、按文字伸缩，320px 的英文/日语不再越界；补浏览器断言。

- 首页 `.h-btn` 改为 `min-width` + 内边距 + `nowrap`，导航链接随 `Modules`/`モジュール` 变宽；模块页顶栏用可换行的 `.mods-bar`，按钮不再靠固定宽度排布。
- 320px 浏览器回归在英文、日语下断言头部按钮 `scrollWidth <= clientWidth` 且不超出视口，模块页顶栏与文档不横向溢出。

| 提交 | 说明 |
|------|------|
| `b36ac78` | 头部与模块页按钮按文字自适应，320px 的 en/ja 不再越界并补回归 |

## 2026-12-23（终端模块面板）

**摘要**：`kits ui` 表格显示本地 enabled/disabled，详情显示 CR 非 Ready 原因与状态；PTY 回归覆盖两者。

- `kits ui` 新增 `STATE` 列（读 `state/disabled/<m>`）；详情页显示 `state=` 与 Module condition message（如 `Degraded（ready 0/1, available 0/1）`），长消息单独一行避免被 80 列截断。
- PTY 回归验证禁用列、排序/过滤/详情中的原因行、集群读不到时 `?` 不冒充 Ready。
- 四语部署手册补状态/原因说明。

| 提交 | 说明 |
|------|------|
| `ee1b423` | kits ui 显示本地 enabled/disabled 状态与 CR 未就绪原因，补 PTY 回归 |

## 2026-12-23（模块状态可见性）

**摘要**：`kits status` 主表显示 enabled/disabled；`--cluster` 的 Module 行附条件消息；reconciler 的 Degraded 写出具体差距并在差距变化时重写。

- `kits status` 增 `STATE` 列（读 `state/disabled/<m>`）；`kits status --cluster` 的 Module 段对非 Ready 行打印 condition message。
- reconciler 的 Degraded 消息包含具体原因：Deployment 不存在，或 observedGeneration/updated/ready/available 副本数差异；只改原因不改 phase 也会重新 patch。
- 隔离回归覆盖 STATE 列、`status ajar --cluster` 的原因输出、NOT_READY 的 `ready 0/1, available 0/1` 消息。

| 提交 | 说明 |
|------|------|
| `794fc84` | 模块状态可见性：kits status 显示禁用状态与 Module 条件原因，reconciler 的 Degraded 写明具体差距 |

## 2026-12-23（模块启停与镜像范围）

**摘要**：启停只校验目标模块，解除无关缺口与 API 漂移的连带阻塞；镜像范围按 Pod 组；夹具与回退报错收口。

- `kits disable` 不再被目标的缺失 `.local` 输入、无关模块的 `.local`/镜像或 API 源码漂移拦住；`kits enable` 只检查目标 `.local` 与所在 Pod 组镜像。
- `kits images --verify <m>` 按 Pod 组收镜像引用，不要求模块可单模块部署；共享 Pod 的镜像 tag 不再漏报。
- 移除验收夹具时清理 `state/disabled/<m>` 残留；`kits rollback` 无 `state/versions/<m>.prev` 时明确报错。
- 隔离回归覆盖缺 `.local` 的禁用、内容模块启用不查镜像、工作负载缺镜像保留标记、Pod 组镜像核对与夹具清理。

| 提交 | 说明 |
|------|------|
| `7e0d8ad` | 模块启停只校验目标模块，镜像核对按 Pod 组；夹具清理禁用标记、rollback 缺记录明确报错 |

## 2026-12-22（模块复审：发布范围、内容装载与可操作性）

**摘要**：修复发布、装载与界面；补健康可见性、API 置换、精简备份与 metrics。

- 协调范围受控，Job/镜像/代际/种子有校验；修启停、升级与首装失败。
- 真 Redis 验短链撤回与坏种子拒载；浏览器/终端验窄屏、键盘、焦点、恢复。
- 发布有检查、预演、备份；修 TLS 探针；四语文档查死链与结构。
- 发布脚本兼容 /opt/g41 与 SSH 重试；协调只对本次变更/回退的未就绪失败；部署持锁互斥。
- `/admin/reload` 缺 `RELOAD_SECRET` 明确 503；四语补密钥与 Pod 重建。
- 备份留 20% 空闲防 kubelet 回收；重建被删三枚镜像；备份改精简并附恢复演练。
- metrics 增 CPU/内存/磁盘/网络/Redis/进程统计并本地化，面板区分无 CR。
- 体检查工作负载就绪；`--replace-api` 自动置换 Pod；Secret 只注入引用键。

| 提交 | 说明 |
|------|------|
| `ef99cce` | 修正 panels.js 的 i18n URL 拼接，避免体检把动态前缀当作真实端点 |
| `fda49e7` | 全量部署持 state/deploy.lock 互斥锁，避免并发内容重载与投影等待互相覆盖 |
| `be4087b` | 体检覆盖工作负载就绪，API 支持自动安全置换，CD 精简备份并附恢复演练，Secret 只注入引用键 |
| `bfe9c0f` | metrics 增加 CPU/内存/磁盘/网络/Redis/进程统计并按 ja/zh/en 本地化，面板区分无 CR 模块 |
| `e14ce8a` | 发布备份要求备份后至少保留 20% 空闲，防止 85% 时 kubelet 回收清单镜像 |
| `4b0194c` | API 重载端点缺少 RELOAD_SECRET 时拒绝而不是跳过鉴权，补真实 Redis 反例和四语说明 |
| `8c786d0` | 全量协调不再被存量 Degraded 工作负载卡住，只对本次变更或回退的未就绪判失败 |
| `5e3f36f` | 发布脚本兼容 /opt/g41 物理根，给主机指纹采集和 SSH 增加重试与超时 |
| `bc15602` | 对齐入口、模块规范与协调器权限，区分历史评估，检查缺译、死链与选译约定 |
| `e6e686a` | 首装补齐 nginx 基础文件和公开站点，拒绝错绑部署根目录与未就绪节点 |
| `cef8559` | 用真实 SNI 检查核心就绪，体检拒绝旧面板、过时快照与尚未观测的副本 |
| `5d209a6` | 让生产发布依赖同提交检查，核对主机、预演删除、备份，并统一走全量 CLI 和体检 |
| `d24aa4e` | 撤回已停用模块的短链，批量写入前检查种子，以真实 Redis 回归加载失败与恢复 |
| `c9d9da0` | 修复安装、启停和升级失败传播，按清单分阶段启动并对账种子投影和实际 API 加载 |
| `715cc66` | 修复模块页被 CSP 阻断和窄屏关闭键越界，区分快照与实时指标，补浏览器与 PTY 回归 |
| `3324780` | 限定单模块协调范围，拒绝跨模块写入，使用挂载脚本并验证 Job 结果 |

## 2026-12-11（真从零：卸载重装跑通，修 8 个空集群问题）

**摘要**：真从零（卸载重装）跑通 — 8 个只在空集群现形的问题

- cert-manager 未安装、其 namespace 缺 g41-env、CRD/RBAC 未 apply
- k3s_apply_base 先建 namespace、stage 前 apply content/api-src
- g41-tls 的 dnsNames 去掉 EXTRA 域名（zone 不在同一 CF 账号，证书卡死）
- 判据：12/12 Deployment、29 Module Ready、页面 200、hy2 1/1

| 提交 | 说明 |
|------|------|
| `bc3b775` | 文档：真·从零的恢复路径与风险 |
| `75fe668` | 从零初始化：failed 未初始化、namespace g41 不存在 |
| `74a9dec` | 从零初始化：stage 前 apply g41-content/g41-api-src |
| `127e642` | 真从零跑通，修 8 个只在空集群现形的问题 |

## 2026-12-11（文档多语：en/ja 模块指南与 pcn 版）

**摘要**：文档多语 — en/ja 模块指南与 pcn 版

- en/ja/kits-module-guide.md、pcn/kits-module-guide.md（无假名）
- README 多语的 kits add 描述改成返回 2

| 提交 | 说明 |
|------|------|
| `4ca6758` | en/ja 补模块指南；README 多语 kits add 改返回 2 |
| `677a9bc` | pcn 版模块指南 |

## 2026-12-10（模块系统 v2 收尾：审计、性能、设计承诺与兼容修复）

**摘要**：模块系统 v2 收尾 — 审计、性能、设计承诺与兼容修复

- 审计 36 条（不符合归零）、模块指南、16 条文档对齐
- install 100-150s → 24.7s（CR 增量写入）；requires/冲突/hostPath 三承诺实现
- compose 尸体清零（G41_KITS=0）、persist 改 rsync 增量、core-ready 六判据
- 判据：三模块 E2E、install ≤60s、Degraded 与坏 hostPath 各有坏样本

| 提交 | 说明 |
|------|------|
| `9f252c6` | 审计：契约与实现逐条对照（36 条） |
| `57bf0fa` | 模块开发指南 |
| `3f9cace` | kits content：修 data 键缺失 |
| `5759f9c` | disable/enable 重生成内容种子 |
| `9a28d41` | validate 的 workload 路径去双斜杠 |
| `ab01fa5` | install：content-only 跳过 export |
| `525f2e5` | 文档对齐实现（16 条） |
| `7bb7eb8` | 审计表：15 条改为对齐/未实现 |
| `6943e12` | 审计表：5/11 状态归位 |
| `4995b55` | init：stage 之后跑 reconcile |
| `1c12007` | CD：rsync 排除 state/ |
| `a1fe857` | reconciler：Module CR 只写变化 |
| `b1d31c0` | requires：拓扑排序 + validate 检查 |
| `2aa6212` | 冲突校验（Degraded）+ hostPath 追溯 |
| `ca0f041` | hostPath：修 pd=null |
| `11983a3` | upgrade 固化：--no-apply + CD reconcile |
| `ac1817a` | compose 尸体清理，G41_KITS=0 |
| `a33d966` | persist 改 rsync 增量 |
| `5df8996` | test_both 版本回 0.1.0 |
| `9429011` | init 的 core-ready 六判据 |
| `2819ebc` | kits core-ready 分发 |
| `4bb7634` | tracker UDP 不做；nginx privileged 结论 |
| `8fc2484` | ajar v0.1.8 补 /etc/ssl/cert.pem |

## 2026-12-10（compose 时代收尾：退役与接口修正）

**摘要**：compose 时代收尾 — 退役与接口修正

- tracker Service 只留 TCP 8000（TCP+UDP 同端口会被合并）
- kits add 退役（v2 返回 2）、CI 加 check-types/validate/health
- upgrade/rollback 改 info.json + 重建镜像 + reconcile，修 shift 2 与重复定义
- deploy-local 的 .env 只补缺键；nginx 文档改为同容器 watcher
- 判据：upgrade/rollback 在部署机跑通

| 提交 | 说明 |
|------|------|
| `66e057e` | tracker Service 只留 TCP 8000 |
| `02d922c` | CI：加 check-types/validate/health |
| `f194d5e` | kits add 退役 |
| `5af246f` | ajar v0.1.7 去 strace |
| `cf499ca` | nginx 文档：同容器 watcher |
| `97cd5c6` | deploy-local：.env 只补缺键 |
| `44552c1` | upgrade/rollback 改 info.json + reconcile |
| `1fd19b2` | 删旧 kits_rollback 与重复分发 |
| `ae31766` | upgrade：--to 分支补 continue |
| `0307217` | persist 备份到 .persist/ 并恢复 |

## 2026-11-12（短链接：迁移后断掉，现已修好并加判据）

查 `/vscode` 为什么 404，挖出三件事：

- **功能在迁移到 ConfigMap 后就断了**：产生 `link:*` 键的逻辑只读宿主 `links/` 目录，
  而宿主内容早已不供给 → 键不再生成 → `/link/<code>` 全部 404。现在从
  `tile_links/<id>.json` 的 short + target 生成
  - 更正中途判断：先说「这个功能一直是坏的」是错的。带前导斜杠的 short 与 API 的
    `u.slice(5)` 本来就是配的；我第一版剥了斜杠，反而配错。现在**原样存**
- **外部路径不是 `/link/vscode`**：nginx 的 `999-shortlinks.conf` 把 `/(vscode)` 转给
  `api/link/$1`，用户访问的是 `/vscode`
- **体检加一条**：`/<short>` 期望 **302**；loader 自检加两条（键保留前导斜杠 /
  不与 API 取法错位），变异（改成剥斜杠）→ 两条红

顺带两个操作层教训：`cat > 文件` 传输在 98304 字节处被截断（改用 rsync）；
`... | head -1` 让上游吃 SIGPIPE，配合 `pipefail` 使体检以 141 退出（改 `sed -n '1p'`）。

实测：`/vscode` `/7z` 均 302 到目标；体检 9 条用户路径全过；定时服务 green。

## 2026-11-12（用户路径判据：清单从代码里长出来）

上午那次事故的根因是**我自己手写端点清单**，漏了 `/data/home/status`，于是首页打不开而体检报绿。

- `kits health` 第 5 项改为：取首页 → 取它引用的每个脚本 → 抽所有 `/data/…` 字面量 → 逐条查。
  前端加接口时体检自动跟上；**抽不出路径时判「没能验到」（退出 2），不是通过**
- 两条更硬的判据：
  - **200 还不够**——前端要 JSON，返回 200 的 HTML 一样让 `JSON.parse` 炸，所以还要看首字节是 `{` / `[`
  - **期望状态不一定是 200**——`/dns-query` 不带参数时应为 400；一律要求 200 是偷懒
- 实测：6 条从脚本抽出 + `/` + `/dns-query`，共 8 条，五项全过
- 变异：把 `/` 混进 JSON 清单 → `200 但不是 JSON（首字节 '<'）`、退出 1；
  抽取正则改成匹配不到 → `没能验到`、退出 2
- 已知缺口：短链接路由未确认（`/vscode` 实测 404），**没有写进判据**——不猜

## 2026-11-12（维护日志三语差额清零）

三语维护日志长期存在条目差额，此前每轮报告都写一句「历史差额、未消」——**提一句不等于处理**。

实际差额（按日期序列比对）：zh 独有 `2026-08-24` / `2026-06-24` / `2026-06-22`，
en 与 ja 独有 `2026-07-14`。四条全部补齐翻译，三份现为 **34 条且日期序列逐条一致**。

- 闸门新增第 23 项「维护日志三语条目对齐」：三份的条目日期序列必须逐条相同（数量与顺序都要一致）。
  变异（日文删一条）→ 精确报 `29d28 < 2026-06-22`
- 这样一来，差额不再靠人记得看，而是每次 push 都会被比较

## 2026-11-12（架构总览：三语 + 一张图）

- **新增 `docs/{zh,en,ja}/architecture.md`**：模块从声明到线上的**四条管道**（内容种子 / api 源码 /
  镜像 / 集群清单）、每条的单源、provider 驱动的类型与目标位置、命令面、
  **判据落在哪里**（闸门 22 项 / loader 32 项 / 生产体检 5 项）、四条已知边界
  - 图用 ASCII（本地与 GitHub 都能看，不依赖 mermaid）
  - 三份 README 挂上入口链接
  - 闸门新增第 22 项「架构文档三语一致」：三份必须都在且章节数相同；变异（日文删一节）→ `7≠8`
- **修 `kits-spec.md` 的漂移**：字段表缺 `version` / `k3s` / `inject` / `selftest` 与
  `provides.content`；补上，并加一节说明 provides 的形状（含点即文件名、`content:true` 才进种子）

## 2026-11-12（模块类型与目标位置改回 provider 驱动）

早期设计里，模块类型由**父模块的 provides 动态定义**，安装时按声明把子模块内容放到目标位置。
改成 ConfigMap 供给后，这段被压扁成「按文件名判类型 + loader 里硬编码落点」，于是
provider 改 `dir` 代码不跟，且「有 `tile.json` 但不依赖 home」的模块照样被收进种子。

- **类型判定改回依赖驱动**：遍历模块的直接依赖 ∪ 自身，取 provider 的 `provides[].accepts/file/ext/dir`；
  `kits/<m>/<file>` 存在即是消费者（自身也算——`home` 有自己的 tile/i18n，只扫依赖会把它弄丢，实测 12→11）
- **`content: true` 标记**：只有标了的类型走内容种子；`site` / `webroot` / `blc_template`
  各有各的供给路径，之前会被通用扫描误纳（实测 `blc_template` 混进来过）
- **`_map.json` 随种子下发**：容器里的 loader 看不到仓库的 provides，把「类型 → 目录/文件名/扩展名/形状」
  作为数据一起发。**读侧也走映射**——只改写侧是半条命（文件落到新目录、读侧还找老名字 = 落地成功但读不到）
- **shape 判据只有一条**：`provides.file` 含点即文件名、不含点即目录名。此前写侧按存在性推、
  另一处按含点推，同一个事实两个来源，已统一
- 判据：loader 自检新增 8 条映射断言（新类型认得 / 无映射类型被拒 / 文件形状拒额外段 /
  目录形状必须有额外段 / 落点跟随映射 dir / 不再落到写死的 tiles / i18n 目录名可指定）。
  变异（让 `parseSeedKey` 忽略 map、把落点改回写死 `tiles`）分别红 2 条与 4 条
- 闸门：63 个内容键逐字节比对仓库文件，源文件路径**按 `_map` 推**；`_map` 必须可解析且覆盖每个键的类型
- 实测（生产）：`seed: tiles=12 i18n=36 unknown=0`、`Data load complete`、三 URL 200、12 磁贴

## 2026-11-12（CI 积压与两处加固）

- **CI 停摆四小时**：四个 run 卡在 `queued`、`jobs: []`（连 job 都没创建）。期间 CD 不跑，
  生产靠手动验证维持，恢复后正常
  - 期间发现一个真风险：排队积压里可能有针对**旧提交**的 run，一旦按序执行就会 checkout 旧树 +
    `rsync --delete`，**把生产拉回旧版本**，而看起来像一次正常部署
  - **deploy.yml 加守卫**：checkout 后比对 `HEAD` 与 `origin/main`，不一致就报错退出，不 rsync 不 apply。
    宁可红——红是可见的，倒退是安静的。实测打印 `本次 run: 339c3be… / origin/main: 339c3be…` 并放行
- **`kits health` 加第五项：站点可访问性**。前四项查的都是「仓库与集群是否一致」，
  它们全绿而站点挂掉完全可能（nginx 挂了 / 证书过期 / upstream 没起）。现在真的发请求：
  从 `.env` 取域名，检查 `/` 与 `/data/tiles` 是否 200；缺域名或缺 curl 记为「没能验到」
  - 实测：五项全过；域名改成 `invalid.test` → 两条都报 `→ 000（期望 200）` 并退出 1
  - 顺带修一个小 bug：curl 失败时自己就输出 `000`，原来又接了 `|| echo 000`，拼成 `000000`

## 2026-11-12（自动巡检）

- **新增 `g41-health.timer`：每 6 小时自动跑一次 `kits health`**（`k3s/host/g41-health.{sh,service,timer}`）
  - 动机：体检能查出四类不一致，但**没人跑它就等于没有**
  - **只在状态变化时通知**——每 6 小时发一封「还是红的」会把红变成背景噪音；
    恢复成绿时也发一封，因为「它自己好了」同样值得知道。通知失败不影响退出码
  - 状态文件 `/var/lib/g41/health-last`，四态：green / red / unverified / error
  - 按既有 `g41-cert-reload` / `g41-image-update` 模式接进 `install-1gb.sh` 第 4b 步
  - 实测（生产）：timer enabled/active；手动启动 service → success、状态 green；
    篡改内容键 → red 并记入状态文件；恢复 → green
- **修 `install-1gb.sh` 的潜在 bug**：`/opt/g41` 是指向仓库的符号链接，
  `install -m 755 <仓库>/g41-x.sh /opt/g41/k3s/host/` 常是「同一文件」，
  `install` 报错并在 `set -e` 下中断整个脚本。改成先比 `realpath`，同文件时只 `chmod`
  （本次安装时就踩到了：脚本 644 落地，systemd 报 203/EXEC）

## 2026-11-11（生产体检 kits health）

- **新增 `kits health`**：把四处手工检查收成一条——镜像存在性 / drift / 内容种子与仓库逐键一致 /
  api-src 与仓库一致。三种结果不合并（0 全绿 / 1 有失败 / 2 有「没能验到」）
  - 动机：这些检查以前分散、全靠人记得跑，而**每一条单独都能「看起来没事」**
    （内容种子少一个键，页面只是少一块）
  - 做的过程中撞了两个自己的错：① 键名映射没先剥 `.json`，把所有 i18n 键都判成
    「没有对应的源文件」——**判据自己错时，看起来像系统坏了**；② 修好后把映射抽成
    `seed_key_src` 并加 `--self-test`（6 项），变异精确复现该 bug 并退出 1
  - 自检接进闸门（第 20 项）；闸门 20 项全过
  - 生产实测：四项全过（63 个键逐字节一致）；篡改一个键 → 精确报
    `tile.dns.json 与 kits/dns/tile.json 内容不同` 并失败；恢复 → 全绿

## 2026-11-11（迁移收尾：清残骸）

- **把迁移后没人读的宿主残骸归档**：`.rd/data`（332K：home/i18n/tile_apps/tile_links/tiles）与
  `blc` 模板的宿主副本（52K）移到 `/opt/g41/.attic/migrated-content-20261111/`
  - 先确认无消费者：清单里已无 `/conf-data` 挂载、`g41.sh` 只在注释里提到它、
    reload 走 HTTP `/admin/reload` → `loadData` 只读 `/seed`
  - 归档后触发真重载：`seed: tiles=12 i18n=36 unknown=0`、`data:tiles (12)`、7/7 Pod Running
- **踩到一个新耦合**：移走 `blc` 模板的宿主目录后，模板页 404。ConfigMap 还在（3 个键），
  但 Pod 里那个挂载点 `No such file`——**kubelet 的 ConfigMap 挂载点落在 hostPath 挂载的子路径上**，
  宿主目录没了，挂载点也没了。`mkdir` 一个空目录再重启 Pod 即恢复（三项 URL 全 200）
  - 已写进 `kits/blc/k3s/deployment.yaml` 的注释：**这条 ConfigMap 挂载依赖一个空的宿主目录**，
    清理时要留壳。不写下来的话，它看起来只是「删了几个没用的文件」

## 2026-11-10（rollback --apply 真机演练）

- **回滚的 `--apply` 路径真机跑通了**（此前只有 dry-run）
  - 演练：redis 升 `1.1.0`（集群与仓库都 1.1.0）→ 把 `1.0.0` 旧包放进部署机 `dist/`
    → `kits rollback redis --to 1.0.0 --apply` → Deployment 与 Pod 都回到 `g41k3s/redis:1.0.0`，7/7 Pod Running
  - **同时暴露一个真会咬人的后果**：仓库仍是 `1.1.0`。回滚只改集群、不改仓库，
    下一次 CD 的 `k3s apply --all` 会按仓库把它改回去——**回滚看起来生效，然后自己失效**
  - 因此 rollback 成功应用后，若仓库版本与目标不一致就直接打印警告并给出固化命令；
    本次最后把仓库也改回 `1.0.0`，Deployment / Pod / 仓库三方对齐

## 2026-11-10（补齐清单里剩下的三件）

- **`kits uninstall <mod> [--dry-run]`**：删 k3s 对象 + 重生成内容种子（`kits content --exclude`）。
  三件必须一起说清：删对象、种子里去掉它的键（配合过期键清理，重载后 Redis 也掉）、
  **仓库里它还在，下次 CD 会装回来**。dry-run 实测正确列出 `Deployment dns` + `Service dns`；
  **真删除未演练**——生产上没有可牺牲的模块
- **`kits remote --apply` 真机验证**（此前只到 dry-run）：从 raw.githubusercontent 取
  `kits/aria2/k3s/service.yaml` → 算哈希 → 应用 → `service/aria2 unchanged`（幂等）
- **`kits rollback --apply` 仍只到 dry-run**：真机上没有两个版本并存可练，未演练
- **教训落文件**：`lessons/` 补三篇（optional 挂载遮蔽 / apply 会修剪别人的键 / set -e 无声杀脚本），
  接进 MIND 形态 A / E / D。`check-mind` 213/213——顺带被它抓到形态 E 的篇数写少了一篇

## 2026-11-10（k3s 原生安装）

- **新增 `kits install <mod> [--dry-run] [--no-build]`**：k3s 原生的「装一个模块」
  - 四步：verify（L1–L4）→ 构建自建镜像 → 刷新 `g41-content` 与 `g41-api-src` → 导出包并 apply
  - `backend` 不是 `k3s` 时退出 2（没能验到），不假装支持 compose
  - **标出 `kits add` 的死路**：它在 k3s 后端下仍往宿主铺硬链接，而那批文件已无消费者
    （内容走 ConfigMap）。装完页面正常，因为生效的是另一条路——这种死路留着最危险。
    现在它会打印显眼提示指向 `kits install`，但不阻断
  - 实测（生产）：三条失败臂（缺模块 1 / 不存在 1 / backend=compose 2）；
    dry-run 走完不落集群；**幂等重装 redis** 时 content/api-src/3 Service/Deployment 全部 unchanged，
    7/7 Pod 不动

## 2026-11-10（现状账）

- **新增 `kits status [mod] [--cluster]`**：一张模块现状账——版本、Pod 组、清单镜像、内容键。
  此前要回答「现在装了什么、清单指向哪个镜像、内容是谁供的」，得翻四处：`info.json`、
  `k3s/` 清单、`kits content` 的产物、集群里的 Deployment。**四条一旦不一致，每一处单独看都是对的**
  - 镜像按模块名在全部清单里找（`bt` 的 tag 写在 `aria2` 的 deployment 里，只看自己目录会漏）
  - 无显式 `k3s.pod` 且有清单的模块自成一组
  - `--cluster` 追加集群侧实际运行的镜像；找不到 kubectl 时退出 2（没能验到）
  - 闸门加第 19 项冒烟：status 必须报出 ≥10 行——行数为 0 时判失败，
    因为「命令成功但什么都没报」和「没有模块」长得一样
  - 实测：本地 25 个模块入账；VPS 上 `--cluster` 读出 7 个 Deployment 的实际镜像

## 2026-11-09（设施升级收尾）

- **最后一处手工搬运收掉**：`server.js` 改由 ConfigMap `g41-api-src` 供给
  - 新增 `kits api-src`（从仓库生成 ConfigMap）、CD 在 apply workloads 前生成并应用
  - 此前它挂宿主机单文件 `/opt/g41/.rd/server.js`，实测与仓库**不是同一 inode**——
    改仓库、重启、日志干净、站点正常，跑的却是旧代码
  - 失效模式变响不是变静：ConfigMap 非 optional，缺失时 Pod 直接
    `CreateContainerConfigError`
  - 实测（生产）：`server-js` 卷已是 `configMap: g41-api-src`；容器内 `/app/server.js`
    与 ConfigMap 内容 sha256 相同
- **`kits update` 加 `--build`**：改版本 → 构建 → 出包 → 可选 apply，一条命令。
  此前要人记得两步，我自己就差点漏掉构建导致 ImagePullBackOff
- **新增 `kits backup`**：轮转 `/root/G41KiTS.bak.*`，保留最近 2 份并打印删除项。
  实测生产 6 份 → 保留 2 份（13G + 21M），删掉 4 份旧备份
- **真机验证升级与回退**（不再只是 dry-run）：
  `redis 1.0.0 → 1.1.0` 构建镜像 → CD 部署 → Deployment 与 Pod 均为 `g41k3s/redis:1.1.0`；
  再回退 `1.1.0 → 1.0.0` → CD 部署 → 两者均回到 `1.0.0`，7/7 Pod Running，三项 URL 200、磁贴 12
- 闸门 18 项（新增 api-src 生成与引用闭环覆盖）

## 2026-11-09（版本 tag 铺开）

- **自建镜像的清单改引用版本 tag，版本开始真正治理生产**
  - 此前只有导出包钉版本，仓库清单仍是 `:local`，而 CD apply 的是**清单**——
    所以生产跑的其实一直是 `:local`，版本号只是纸面
  - `aria2` / `bt` / `redis` 的清单改为 `g41k3s/<m>:1.0.0`；`kits update` 一并改写清单 tag
    （升版本后清单不跟 = 跑旧镜像而无人报错），并提示先构建镜像
  - 新增闸门判据（第 17 项）：清单里的 `g41k3s/<m>:<tag>` 必须等于 info.json 的 version。
    变异验证：把 aria2 的 version 改成 9.9.9 → `deployment.yaml:g41k3s/aria2:1.0.0(期望 9.9.9)`
  - **推之前先建镜像**（bt 是这个窗口里补建的），否则 CD 一 apply 就是 ImagePullBackOff
  - 实测（生产）：Deployment 引用 `g41k3s/aria2:1.0.0 g41k3s/bt:1.0.0` 与 `g41k3s/redis:1.0.0`；
    两个 Pod 重启后 Running，**全部容器 ready=true，无拉取失败**；磁贴 12、三项 URL 200

## 2026-11-09（单一来源 + update/rollback 闭环）

- **内容改成单一来源**：去掉 `redis` 的宿主 `/conf-data` 挂载，只留 `/seed`
  - 同一批内容有两个产地时，宿主那份会掩盖种子的问题（改了宿主、或种子没生效，都看不出来）
  - **CD 负责生成并应用内容种子**：`deploy.yml` 在 apply workloads 之前跑 `kits content` 并 apply。
    此前 `g41-content` 是我手工 apply 的，全新部署会没有内容
  - 代价写进注释：`g41-content` 缺失时不再是「少几个磁贴」，而是内容全空
  - 实测（生产）：api 容器的挂载只剩 `/app/server.js` 与 `/seed`；清 `data:loaded` 重启后
    日志 `seed: tiles=12 i18n=36 unknown=0`、`data:tiles (12)`；磁贴 12、tile_apps 4、
    tile_links 6、i18n 3、home 5；三项 URL 全 200、7 Pod Running
- **update / rollback 的完整链路已验**（此前只有命令级）：
  `kits export` 把 tag 钉成 `g41k3s/redis:1.0.0` → `--dry-run=server` 取回 API Server 接受后的
  对象，api 容器 image 确为 1.0.0 → `kits update --to 1.1.0` 后为 1.1.0 → `kits rollback` 选中
  1.0.0 并回到 1.0.0。**构建端补齐**：`g41-image-build.sh redis` 产出 `:1.0.0` 与 `:local`
  两个 tag（同一 digest）——没有这一步，钉版本的包会 `ImagePullBackOff`
- 顺带撞到两个已知形状：停着 mihomo 时闸门的 `kubeconform` 取不到 schema 会**卡住**；
  `pkill -f check-modules.sh` **把自己的 shell 也杀了**（改用按 PID）

## 2026-11-08（过期键清理）

- **修掉「删掉的模块一直留在 Redis 里」**：loader 只写不删，`data:tile_apps/hexo` 这类键会被前端读到
  - 每次装载记录写过的键，装载后清理「目录型」过期键（`data:<dir>/<name>` 与 `data:i18n_*`）。
    射程刻意收窄：`data:loading`/`data:loaded` 永不删，`data:links`/`data:tiles` 这类单键不在射程
  - 判定抽成纯函数 `isStaleKey`，进自检 6 条；**变异验证**：放宽射程 → 「单键未写过也不删」失败；
    不检查 written → 「本次写过的键不删」失败
  - 真 Redis 验证：预置 2 个过期键 + 1 个单键，负载后 `prune stale: data:i18n_de,data:tile_apps/hexo`，
    三者的 exists 为 0/0/1，正在用的四个键全为 1
  - 生产部署后实测清出**四个**过期键：`data:tile_apps/hexo`、`data:tiles/tile_gh-proxy`、
    `data:tiles/tile_homete`、旧格式的 `data:i18n/zh`。`tile_apps` 从 5 变 4；磁贴仍 12、
    link 6、i18n 3，三项 URL 全 200
  - **另一个坑**：`data:loaded` 存在时 api 启动**不装载**，所以「部署新 server.js + 重启」不会触发清理，
    必须先 `DEL data:loaded` 再重启——否则看起来部署了、日志也干净，而新代码一次没跑

## 2026-11-08（合并与故障）

- **分支合入 main，CD 已同步到生产**；合并当场暴露一个我判断错的机制，已修并加判据
  - CD 实跑：只有 `deployment.apps/blc configured`，其余全部 `unchanged`
  - **故障**：`blc` 的清单引用可选 ConfigMap `blc-template-blct-tts`，而生产上那张还没建。
    `optional: true` **不会跳过挂载**——它挂一个空卷，**把宿主目录整块遮住**，模板页当场 404。
    我此前写的是「ConfigMap 缺失时是少一个模板」，结果对了一半，机制说反了
  - 修复：`kubectl apply` blct_tts 的包建出该 ConfigMap，kubelet 同步约 1 分钟后模板页恢复 200
  - **新判据**（闸门第 16 项）：清单里引用的每个 ConfigMap，要么有包生产它，要么是 `k3s conf`
    运行期生成的（`nginx-conf-*` / `nginx-main`）。变异验证：把 blct_tts 的 configmap 名字改掉 →
    闸门精确报出「`kits/blc/k3s/deployment.yaml` 引用 ConfigMap blc-template-blct-tts，但没有包生产它」
  - 终态：首页 / `/data/tiles` / `blc.g41.moe` / 模板页 四项 200，磁贴 12，7 个 Pod 全 Running，
    仓库副本与部署副本 sha256 与本地一致

## 2026-11-08（迁移）

- **生产已切到「聚合内容种子」供给**（
  `g41.moe`，手工定向推送，未触发 CD）
  - 备份：`cp -a /root/G41KiTS /root/G41KiTS.bak.20261108T042001`（13G，含数据目录）
  - **迁移前发现**：`/opt/g41/.rd/server.js` 与仓库 `kits/redis/store/server.js` **不是同一个 inode**，
    所以改仓库文件不会改到 Pod 实际挂载的那份。两处都写了，三份 sha256 一致
  - 顺序：应用 `g41-content` → 推两个文件 → `scale 0` → `apply deployment` → `scale 1`
    （先缩到 0 是必要的：单副本 + hostPath 数据目录，滚动更新会让两个 Redis 同时写同一份 AOF）
  - 实测：`seed: tiles=12 i18n=36 unknown=0`；`data:tiles` 12 条、唯一 12 个（去重生效）；
    tile_links 6、home data 5、i18n 三语；首页 / `/data/tiles` / blc 模板页均 200
  - 顺带记录两个既存问题（不是本次引入）：`data:tile_apps/hexo` 是已删除模块留下的键——
    loader 不清理 Redis 里过期的键；宿主 `tile_apps` 4 个而 Redis 里 5 个即由此而来
  - **遗留风险**：生产现在跑的两个文件（`server.js`、`deployment.yaml`）只存在于分支
    `feat/k3s-remote-modules`，main 上还没有。在合并之前，任何对 main 的推送都会让 CD 用旧内容覆盖
    仓库副本（`.rd/server.js` 不被 rsync 触碰，故线上不会立刻坏，但会出现仓库与部署漂移）

## 2026-11-08（续）

- **内容种子改为「聚合一张 ConfigMap」，并新增 `kits content`**——实测推翻了我先前的判断
  - 三个内容包的 ConfigMap 依次 `kubectl apply` 后，`/seed` 里**只剩最后一个模块的键**：
    同名 ConfigMap 的 apply 会按 last-applied 修剪掉别人加的键，**不是「按键合并、自然累积」**。
    我原先把这句写进了代码注释与维护日志，是错的，已改
  - 新增 `kits content`：扫全部模块生成一张 `g41-content`（63 键 / 38,473 字节）。
    `kits export` 不再为内容模块产出 ConfigMap
  - 补上 `app` / `link` / `data` 三类键（此前只覆盖 `tile` / `i18n`）
  - **迁移期重复问题**：宿主目录与种子同时供同一批磁贴时 `data:tiles` 会出现重复卡片，
    而 `data:tiles/<id>` 同键覆盖看不出来。`server.js` 按 id 去重；**变异验证**：
    去掉去重 `data:tiles (13)`，带上去重 `(12)`
  - 闸门 15 项（新增：内容键数 = 仓库内容文件数、内容种子 schema、内容种子逐字节还原）。
    变异（漏掉 app 键 / 破坏块标量）各自退出 1
  - VPS 临时命名空间实测（生产未动）：聚合种子单次 apply 后 12 tile / 36 i18n / 4 app /
    6 link / home 五个 data 全部进 Redis，键数与仓库文件数一致
  - 动的 VPS 前后各停/启了一次 mihomo；另注意：`kubeconform` 需要联网取 schema，
    **停掉 mihomo 期间闸门会卡住**（实测）

## 2026-11-08

- **tile / link / i18n 类内容改走单一 ConfigMap 内容种子**（`g41-content`），不再只依赖宿主硬链接
  - 键名扁平：`tile.<模块>.json` / `i18n.<模块>.<语言>.json`；`server.js` 启动时还原成
    `tiles/` 与 `i18n/<模块>/` 的目录布局，**解析逻辑一行不改**，只是多读一个根目录
  - `redis` Deployment 挂 `/seed`，`optional: true` —— ConfigMap 缺失时是「少几个磁贴」，
    不是「API 起不来」。选它而不是「一个模块一个挂载」，正是为了不让核心 Pod 依赖每个模块
  - `kits export` 对内容类模块额外产出这张 ConfigMap；`kubectl apply` 对 ConfigMap 的 `data`
    按键合并，所以每个模块的包只带自己的键
  - 自检：`server.js` 内置自检扩到 14 项（键解析 / 还原 / unknown 计数 / `..data` 过滤反证），
    两个变异各自退出 1。**变异测试还揪出自检自己的漏洞**：导出循环原先漏了内容类模块，
    `tile_*` 一个包都不生成却全绿；补上后导出 9 → 26 个模块
  - VPS 临时命名空间实测（生产未动）：`/seed` 里键名正确，四个文件 sha256 与仓库原件逐一相同
  - **真 Redis 端到端实测**（临时命名空间，生产未动）：起真 redis + 用仓库里的 `server.js` 跑加载器，
    `/conf-data` 留空、内容只来自挂载的 `g41-content`。日志 `seed: tiles=1 i18n=3 unknown=0`；
    Redis 里 `data:tiles/dns` 是完整磁贴 JSON，`data:i18n_zh` 含 `dns_h`/`dns_p`/`dns_firefox`。
    **这证明只靠内容种子也能把一个模块的 tile+i18n 装配进 Redis**，不再需要宿主硬链接
  - 动的 VPS 前按维护者要求停了本机 mihomo，验证后已恢复为 active

## 2026-11-07（夜·验证）

- **上 VPS 做了一次真实部署验证**，全程只用临时命名空间 `g41-verify`，生产 `g41` 未受影响
  （验证后镜像仍为 `:local`、7 个 Pod 的重启计数不变）
  - 用版本 tag 构建镜像 `g41k3s/aria2:1.0.0`（nerdctl + BuildKit，11.8 秒）
  - 在 `g41-verify` 里真跑该镜像：`aria2c 1.37.0`、`/webroot/aria2.html` 2,273,965 字节、Pod Running
  - 两个导出包过服务端 dry-run：`aria2` 包 → Deployment `download` configured + 两个 Service unchanged；
    `blct_tts` 包 → ConfigMap created
  - 把 `blct_tts` 的 ConfigMap 真挂进 Pod：三个文件 sha256 与仓库原件**逐字节相同**；
    目录里**确实出现** `..2026_11_07_13_11_25.…` 与 `..data` —— 实测证实 `server.js` 的 `..` 过滤是必需的，
    不是防御性猜测
  - 清理：`g41-verify` 已删除，无残留。本机 mihomo 按维护者要求先停后启，现为 active
  - 新增 `g41.sh k3s drift`：比较 Pod 的 `startTime` 与它**只读挂载**的宿主内容 mtime，
    报出「文件比进程新」。实测：篡改 `/opt/g41/.rd/server.js` 的 mtime → 报 redis Pod drift 并退出 1；
    复原 mtime → 5 个 Pod 无 drift、退出 0。**射程刻意只含只读挂载**——可写目录里既有配置也有数据库
    （`filebrowser.db`、`dump.rdb`），混进来会让判据天天响；代价是 `blc` 的 `config.ini` 这类
    可写配置不在射程内
  - **新增自检入口 `develop/check-modules.sh` 与 CI `Check modules`**（任何分支/PR 都跑，无 secrets、不部署）：
    这几轮造的判据此前**只有人手动跑过**，而判据存在但不跑只是说明书。一条命令跑 11 项，
    三种结果不合并（0 通过 / 1 有失败 / 2 有「没能验到」）。已撞三个反例（破坏 `g41.sh` 语法、
    破坏 `info.json`、让块标量一律用 `|`），各让自检退出 1；缺 `kubeconform`/`ruby` 时退出 2。
    GitHub Actions 实测跑完 11 项全绿

## 2026-11-07（晚）

- **模块安装单位改为 Pod 组，新增 `update` / `rollback` / `selftest` 三个命令；`server.js` 兼容 ConfigMap 挂载**
  - `info.json` 新增 `k3s.pod`：`aria2` 与 `bt` 同属 `download` 组。导出以整组为单位——
    一个 Pod 拆不开，只装其中一个只会得到没有后端的 Service。组内**每个**模块的镜像 tag
    都要替换（`bt` 的 tag 写在 `aria2` 的清单里）
  - `kits update <mod> --to <ver>` 改版本并重出包；`kits rollback <mod>` 回滚到 `dist/` 现存的旧版本；
    `kits selftest` 跑模块自带自检（`info.json` 的 `selftest` 字段，0 个声明时退出 2 = 没能验到）
  - `server.js`：`readDir` 滤掉 `..` 开头的条目（kubelet 的 `..data` / `..2026_xx` 簿记）；
    磁贴 i18n 改按文件名推模块名，不再用 `realpath` 反查——ConfigMap 挂载下 `realpath` 会落进
    `..2026_xx/`，**磁贴的多语言标签会静默丢失**
  - 自证：`G41_FS_SELFTEST=1 node store/server.js` 造 ConfigMap 同形 fixture，5 项含 realpath 反证。
    **变异测试**：去掉 `..` 过滤、把 i18n 换回 realpath，两个变异各自让自检退出 1
  - 修掉三个静默失败：导出先写临时文件再 mv（旧产物曾冒充新结果）；`kit_k3s_group` 显式 `return 0`
    （末轮比较为假会让 `set -e` 无声杀掉脚本）；`rollback` 的 `$(grep -vx …)` 加 `|| true`（同上）
  - **未验证**：ConfigMap 真正挂进 redis Pod 尚未接线——本次只把代码层障碍清掉并自证，（已被 2026-11-08「真 Redis 端到端实测」取代）
    `tile_*` / `link_*` / `i18n` 的实际迁移**还没做**，仍走宿主机硬链接。VPS 依旧未部署

## 2026-11-07

- **模块系统新增「远程安装」与「版本化镜像」，并把 `blct_tts` 的内容从宿主机硬链接改到 ConfigMap**
  （维护者要求：让不使用本仓部署流程的人也能单独用上模板；模块的装/更新/管理尽量交给 k3s 原生机制）
  - `info.json` 新增可选 `version`；`kits` 命令新增 `export`（把模块打成可远程分发的清单）与
    `remote`（从任意 URL 取清单、打印来源与 sha256、`--apply` 才落集群）
  - 镜像 tag 由恒定的 `:local` 改为 `g41k3s/<mod>:<version>`，**并保留 `:local` 别名**——
    现有清单全部引用 `:local`，删别名会让 kubelet 只报 `ImagePullBackOff`，看不出是「tag 改名了」
  - `blct_tts` 的 `blc_template/` 经 `kits export` 产出 ConfigMap `blc-template-blct-tts`；
    `blc` 的 Deployment 在 hostPath 目录的**子路径**上挂它，且 `optional: true`——
    **2026-11-08 更正（已被当日「合并与故障」条取代）**：`optional: true` 不会「跳过挂载」，
    而是挂空卷遮住宿主同名目录，模板页会 404；部署前必须先建出该 ConfigMap
  - 实测（本地，无集群）：`kits remote` 九条臂全对——真清单 0 / schema 非法 1（带理由）/
    404 → 2「没能验到」/ 非清单 1 / sha 不匹配 1 / sha 匹配 0 / 缺参 1 / 缺模块 1 /
    kubeconform 校验到 0 个对象 → 2。三个产物过 `kubeconform -strict`：
    `blct_tts` 包 1/1、`blc` Deployment 1/1、`aria2` 包 2/2
  - **ConfigMap 逐字节还原**用 ruby 的 YAML 验过：三个文件 sha256 全等（0 差异）。
    第一版不成立——`|` 块标量会把末尾裁成一个换行，而 `index.html` 原本没有末尾换行；
    改成按原文件末尾选择 `|` / `|-` / `|+` 之后才相等
  - **撞到两个假绿，都已修**：① `if kubeconform … | tail -5; then` 判的是 `tail` 的退出码（恒 0），
    永远「通过」；② `kubeconform` 对**无 `.yaml` 扩展名**的文件静默跳过、退出码仍是 0，
    而 `mktemp` 默认不给扩展名。现在「校验到 0 个对象」显式判为「没能验到」（退出 2）
  - **未验证**：VPS 上的实际部署（维护者决定先补完能力再动线上）。因此本条目只声称
    本地静态验证通过，**不声称线上可用**
- **`dist/` 加入 `.gitignore`**：`kits export` 的产物是生成物，入库会变成同一份内容两个产地

## 2026-10-12

- **撤下 gh-proxy 首页磁贴，换上自我介绍磁贴 `tile_kitsunome`**（维护者要求）：
  - `tile_gh-proxy` 删除 `tile.json` + `i18n/`，`depends` 由 `home, nginx` 收窄为 `nginx`；
    **只撤磁贴、不撤服务**——`/gr/` 反代照常。目录名不动（改名会一并改掉已部署的片段名与
    `G41_KITS` 记账），已在 AGENTS.md 记作「已知例外」，并写明新模块别照抄这个形状
  - 新磁贴 `tile_kitsunome`（🐾 / 短名 `kitsunome` / `guide` 三段）介绍维护者是谁、怎么干活；
    三语 i18n 一次写齐。文案**只写门面部分**（G41KiTS 是公开仓库且 CD 自动上线），
    部署细节与本机私有记录不入此仓——边界写进 `docs/*/tile_kitsunome.md`
  - 部署：`kits add tile_kitsunome` + 手工删除两处历史遗留（`.rd/data/tiles/tile_gh-proxy.json`、
    `.rd/data/i18n/tile_gh-proxy/` —— 收窄 depends 后 `kits del` 不再发现它们）+ 热重载
  - 实测：`/data/tiles` 12 项、含 `tile_kitsunome`、不含 `tile_gh-proxy`；三语 `kitsunome_*`
    就位、`ghp_*` 消失；三语排序一致（kitsunome 紧随 kihara777）；首页与 `/gr/` 均 200
  - 磁贴补上**门面链接**（维护者提醒）：<https://grg41.github.io/>（3 页 × 3 语）。
    链接文本三语相同，**href 跟随首页语言**（zh → `/`、ja → `/ja/`、en → `/en/`）；
    段落值走 i18n 键而非内联 HTML，好让 L1b 的键覆盖检查强制三语都写
- **修掉 `kits verify` 的静默失效**：`local m="$1" md="kits/$m"` 中 `$m` 在赋值**前**展开，
  `md` 恒为 `kits/`，于是 L1/L3/L4 与「模块不存在」的报错全落空——实测
  `kits verify no-such-module` 返回 PASS/exit 0，而 `kits add` 正拿它当闸门。
  拆开后 31 个模块重新全过（无假阳性），四种反例（缺键 / 坏 JSON / 空 i18n 目录 /
  compose=file 无 Dockerfile）各翻一次脸
- **L1 补磁贴 i18n 键覆盖检查**：缺键、i18n 不是合法 JSON、`i18n/` 下无 `*.json` 各报 ERR。
  缺键在页面上**不报错**（`t()` 原样渲染键名），i18n 解析失败 server.js 也只 `console.error`
- **`kits reload` 两处修正 + 一条记账修正**：k3s 分支原写 `deploy/api`，而 api 是
  **redis Deployment 的第二个容器**，该 exec 在本部署里永远失败；compose 分支失败时改成
  按 pod 标签报出真诊断（backend 漂移）；`kits add --dry-run` 不再写 `G41_KITS`
- **实机发现（未修，留维护者定夺）**：
  - VPS `.env` 原无 `G41_BACKEND=k3s`（部署早就是 k3s），`kits reload` 必走 compose 分支；
    本次已 `./g41.sh backend k3s` 补上。**注意 `deploy-local.sh` 整份推 `.env`，本地 `.env`
    没有该键，下次推送会再抹掉**
  - VPS `.env` 无 `RELOAD_SECRET`（容器内为空），而 server.js 在 expected 为空时**不校验**；
    当前 `/admin/` 未被 nginx 代理故未暴露，但仓库里的 `kits/redis/site/location.conf` 带着
    `/admin/`，一旦重装 redis 就会把这个不校验的 reload 端点挂上公网
  - `.gx/conf.d/locations/999-redis.conf` 与仓库源**不同 inode、内容更旧**（仅 `/data/`）——
    硬链接被 rsync 换掉后未重装的典型形态，现场与仓库不一致
  - 三语维护日志本身有历史分歧（zh 独有 2026-08-24 / 06-24 / 06-22，en·ja 独有 2026-07-14），
    本次条目三语同步，历史分歧未动
- **磁贴文案修正（她指出的）**：名字那行原写「キツのめ 即『狐の目』」——那是**我的读法**，不是
  名字的来处。维护者指出 `kitsunome` 当初是考虑到 **つめ**（爪）而取的，「小爪」正由此而来；
  三语 i18n 与三语文档已改写（キツ（狐）・の・め + 我读作「狐の目」+ 里头的 つめ（爪）→ 小爪）
- **首屏空白期补上 WP8 启动环，并顺手抓出冷启动白屏的根因**（维护者观测「磁贴载入花了更多时间」）：
  - 先量：服务端不是瓶颈（容器内直连 API `/data/tiles` **2.6ms**、`/data/i18n_zh` **2.7ms**，
    首屏负载约 45KB）；代价在**结构**——六个请求全到齐才 `init()`，`#g41-app` 在那之前一直 `opacity:0`
  - 加 `#g41-loading`（纯 CSS 的 5 点环，JS 到达前第一帧就显示；`prefers-reduced-motion` 下退化为静止 5 点），
    `endLoading()` 收在 `applyStatus()` 里（成功页与状态码页共用）；`bootFailed()` 把环换成
    「読み込みに失敗しました / Failed to load」+ 错误原文——**环一直转等于在说「还在读」，比白屏更坏**
  - 失败态上线后**当场抓到它自己**：无缓存冷启动 **5/5** 报 `closeDetail is not defined`、整页 `opacity:0`。
    根因是 `tiles.js` 排在 `G41.js` **之后**，而 `G41.js` 一执行就发起数据请求，回调 `init()`
    要用 `tiles.js` 的函数 → 数据先回来就抛 ReferenceError（旧版没有失败态，所以它的表现是
    「白屏 + console 一行」，维护者感觉到的「更慢」很可能就是它）
  - 修法：`tiles.js` 挪到 `G41.js` 之前（顶层只有函数声明、不依赖 G41.js）；线上无缓存冷启动 **5/5 通过**
  - 判据：本地桩把 `tiles.js` 延迟 3 秒 → 修复前 `is-failed`+ReferenceError+appOpacity 0，
    修复后同条件环已移除、appOpacity 1、无错误；线上用无头 chromium（CDP 同一会话先读状态再取像素）
    拍下启动环、失败态、已加载三种状态
- **启动环第二版（放大 + 可见文案 + 暗幕）与静态资源的 `Cache-Control`**（维护者发来手机截图：
  「加载动画没有出现或者不够明显」）：
  - 量出环确实太弱：412×915 手机视口下第一版是 64px 环 + 6px 点（直径占屏宽 15%、点占 1.4%）。
    现在按 `vmin` 缩放（手机约 99px / 9px）、环下加**可见**的「読み込み中 / Loading」、
    整体压一层 `rgba(0,0,0,.55)` 暗幕；失败态不变，`.g41-sr` 随文案转可见而删除
  - 判据：本地桩 + 手机视口（412×915 @2.6）截图前后对比；CDP 量到 overlay 铺满 (0,0,412,915)、
    环与文案组成的列正好居中（跨度 384–530，中心 457 = 915/2）
  - **顺带修掉「她可能拿到旧文件」的结构性原因**：站点原先一个 `Cache-Control` 都没有，
    浏览器按 `Last-Modified` 走启发式缓存（10%）→ 部署后可能是「旧 HTML 配新 JS/CSS」的混合体。
    `kits/nginx/store/nginx.conf` 的 server 块加 `add_header Cache-Control "no-cache" always`；
    实测 `no-cache` 生效、`If-None-Match` 返回 304（再验证很便宜）
  - **发现（未修，修它要重启 pod，留维护者定夺）**：`kits/nginx/k3s/deployment.yaml` 的
    `reloader` 容器①**没有任何 volumeMounts**，`find` 的是自己镜像里的目录，永远看不到
    挂载的 ConfigMap/Secret（`/tmp/.last` 停在 2026-09-26）②即使挂上了，`kill -HUP 1` 也打错进程：
    pod 开了 `shareProcessNamespace`，PID 1 是 **pause** 容器。后果是 `k3s conf` / CD 重渲染
    ConfigMap 之后 **nginx 仍跑旧配置**，只有 pod 重启才生效——本次是靠手工
    `kubectl exec … nginx -s reload` 才让 `Cache-Control` 上线的。
    `k3s/host/g41-cert-reload.sh` 里「交由 reloader sidecar 热加载」的说法因此不成立
- **启动环第三版：五点成链、就绪顺序、加载期不显示背景**（维护者同日再反馈，附三张截图）：
  - **成链**：旧实现每个点各自跑完整条 keyframes（含各自的停顿），相位只保证分布不保证顺序——
    实测同一时刻相邻间隔 **96°/282°/81°/147°/114°**（两颗几乎重叠），「各自为政」是准确的描述。
    现在五点共用同一条旋转曲线（2.4s / `cubic-bezier(.5,.08,.5,.92)`），只用负延迟错开相位：
    顺序永不乱、缓动让弧长呼吸；点径 100/85/70/55/42% 成彗尾。实测内部间隔 **38–44°**、单调有序
  - **收环时机**：`main-entry` 原先在 `init()` 里就加上 → 入场动画在 `opacity:0` 幕后播完。
    移到 `revealApp()`：先收环，再在 rAF 里加入场动画并淡入。线上实测时序
    `ring 1 →（0.28 且 entry:true、tiles:12）→ app 1 → 环移除`
  - **加载期不显示背景**：覆盖层由半透明暗幕改为**不透明黑**（WP8 启动画面本是纯色），
    立绘抢视线的问题一并消失
  - 判据：本地桩 + CDP 量化采样（角度间隔、就绪时序）；`--reduced` 下 `animationName=none`（静止环）
- **首屏「像 splashscreen 一样优先」：样式全部内联 + 开启 gzip**（维护者：别让用户在看到加载动画前也等很久）：
  - 量到根因：head 里 3 个 `<link rel="stylesheet">`（共 15.4KB）是**渲染阻塞**的——HTML 到了也只是
    白屏。用桩把样式表延迟 3 秒实测 **FCP = 3024 / 6908ms**（正好等于样式表到达的时刻）
  - 三份 CSS 全部**内联进 `G41.html` 的 `<style>`**（脚本搬运并自证逐字节一致），`.css` 源文件随之
    删除（单一来源）；同条件实测 **FCP = 36 / 928ms**、`performance` 里 `/css/` 请求 **0** 个。
    CSP 已有 `style-src 'self' 'unsafe-inline'`，内联 `<style>` 不需要改策略
  - **站点此前完全没有压缩**（nginx 默认 off，本仓 nginx.conf 一个 `gzip` 指令都没有）：
    加 `gzip on` / `gzip_vary on` 等；线上实测首页 HTML **19728 → 6873 字节**
  - 部署：`kits add home -C` + 手工删除遗留的 `.wr/G41/css/`（重装不会删「源文件已移除」的旧硬链接）
    + `kits add nginx -C` + `k3s conf` + `nginx -t` + 手工 `nginx -s reload`（reloader 仍未修）
  - 线上实测：导航后 600ms 启动环已在画（`bg=rgb(0,0,0)`、`css:[]`、FCP 568ms）
  - 仪器坑记一笔：`curl -H 'Accept-Encoding: gzip'` **不会解压**，管道给 grep 读到的是二进制——
    那条「页面里还有没有外部样式表」的检查一度是无效的，用 `--compressed` 重做后才算数
- **启动环 v4（固定点径 + 进场/旋转/退场）与入口文档 `no-store`**（维护者同日第三轮反馈）：
  - **动画结构**：去掉上一版的彗尾（点径不再分级），五点同径；整环旋转 + 每点只做透明度的进出、
    五点错开 0.12s → 依次亮起（进场）/ 全部可见并旋转 / 依次熄灭（退场），周期末尾留一段空档。
    判据（一个周期采样）：可见点数序列 `5×11 4 2 1 0 0 0 1 2 3 4 5`；点径 `[9,9,9,9,9]` 全等；
    整环角度单调推进；`--reduced` 下两个动画都关掉、五点静止全亮
  - **手机刷新拿不到新版**（她的原话：必须清理本地缓存后才看到新的加载环）：`no-cache` 只要求
    「再验证」，而移动端浏览器的刷新并不保证再验证 → 入口文档改成 **`no-store`**（根本不让落盘）。
    实现用 `map $uri $g41_cache_control` + **服务器级** `add_header`，而不是新开 location ——
    location 级的 `add_header` 会**取消继承**服务器级的全部安全头（CSP/HSTS 会静默消失）。
    实测：开着缓存连开两次导航，两次都 `fromCache:false`、`transferSize 7501`；CSP 与 HSTS 仍在

- **启动环 v5（每个点各自沿圆周走）与 splash 文案本地化**（维护者：「这个动画效果完全错了」）：
  - **动画**：v4 把「三阶段」做成了整环刚性旋转 + 每点透明度脉冲 —— 点与点之间根本不动
    （相对角度恒 **0.0°**）。真实机制是每个点自己走一趟：行程开头淡入（进场）→ 中段可见地走
    （旋转）→ 末段淡出（退场）；五点只靠负延迟错开相位 → 永远同向、顺序不乱、角间距随快慢收放；
    点径全程不变（动画只动 transform 与 opacity）
  - **判据也跟着换**：旧判据（点数 / 点径 / 角度单调）**v4 全过** —— 它测不出「点有没有互相移动」。
    新判据 C4 量「各点相对第 0 点的角度跨度」：v4 = **0.0°**（失败）、v5 = **81.8°**（通过）。
    另外 C3 第一版自己有 bug：角度**没做环形展开**就排序（−178° 被排到 91° 前面），
    对**正确**的动画报了假失败 —— 修好判据后才看对。`--reduced` 另立两条（五点静止、72° 等分）
  - **文案本地化**：splash 必须在任何 JS 与额外请求之前可读（客户端脚本太晚，且 CSP 的
    `script-src 'self'` 不允许内联）→ nginx 侧 `map $http_accept_language` + `sub_filter`
    （第一语言优先，与 `detectLang` 同规则）；响应随语言变化 → `gzip_vary off` +
    server 块合成单个 `Vary: Accept-Encoding, Accept-Language`。
    实测：zh→載入中、ja→読み込み中、en/未知→Loading

| 提交 | 说明 |
|------|------|
| `ba86aba` | fix(g41.sh): kits verify 的 L1/L3/L4 从不执行；补磁贴 i18n 键覆盖检查 |
| `4435b12` | feat(home): 新增自我介绍磁贴 tile_kitsunome（小爪 / キツのめ） |
| `8451fe9` | refactor(tile_gh-proxy): 撤下首页磁贴，依赖收窄为 nginx |
| `26afe10` | docs: 三语同步 tile_kitsunome / gh-proxy / kits-spec / AGENTS.md |
| `45b16f0` | fix(g41.sh): kits reload 的 k3s 目标写错 —— api 不是独立 Deployment |
| `b324278` | fix(tile_kitsunome): 名字那行把 つめ（爪）还回去 —— 狐の目 是我的读法，不是名字的来处 |
| `e95ac78` | feat(tile_kitsunome): 磁贴补上到门面的链接（三语各指自己那一份） |
| `8b35b39` | feat(home): 首屏空白期补上 WP8 启动环，并让启动失败变成可见状态 |
| `7d3b7b8` | fix(home): 冷启动白屏的根因是 G41.js 与 tiles.js 的加载顺序 |
| `f2d7197` | fix(home): 启动环放大 + 可见文案 + 暗幕；补 `Cache-Control: no-cache` |
| `e243c0c` | fix(home): 启动环第三版 —— 五点成一条链、收环时机、加载期不显示背景 |
| `cb8cd28` | perf: 首屏不再等 —— 样式全部内联 + nginx 开启 gzip |
| `923a306` | feat(home): 启动环 v4 —— 固定点径 + 进场/旋转/退场三阶段；入口文档 `no-store` |
| `5426225` | fix(home): 启动环 v5 —— 每个点各自沿圆周走；splash 文案按 Accept-Language 本地化 |

## 2026-09-13

- **新增两个运维定时任务**（k3s/host/），补齐 k3s 模式下的自动化缺口：
  - `g41-cert-reload.timer`（每 15 分钟）：cert-manager 续期后把证书分发到各消费 Pod。
    按能力区分处理 —— nginx 自带 reloader sidecar 走 SIGHUP 热加载**不重启**；
    hy2/dns 无热加载机制须滚动重启。以 `tls.crt` 的 sha256 作指纹实现幂等，
    分发前用 `openssl -checkend 0` 拒绝已过期证书。
  - `g41-image-update.timer`（每周日 04:30）：比对浮动 tag 的上游 digest，有新版本则滚动更新
  - `g41-notify.py`：无第三方依赖的 SMTP 通知，未配置 `G41_SMTP_*` 时静默跳过
- **修正三处单节点部署缺陷**（均实测踩坑，已内置护栏与文档）：
  - `kits/nginx/k3s/deployment.yaml` 补 `imagePullPolicy: Always` —— `nginx:alpine` 为浮动 tag，
    未声明时默认 `IfNotPresent`，`rollout restart` 只复用本地缓存镜像，
    上游新版**永远拉不到**（此前两次"更新成功"实际 digest 纹丝不动）
  - `dns`(53/853)、`download`(51413) 的 `maxSurge` 归零 —— 与 nginx(80/443) 同理，
    使用 `hostPort` 且单节点时 `maxSurge>0` 会让新 Pod 因端口被占而永久 Pending，rollout 卡死
  - `k3s-standalone.service` 增加 `Conflicts=k3s.service`，定时任务改依赖 `k3s-standalone`
    —— 遗留的 `k3s.service`（disabled 但文件仍在、`Restart=always`）被依赖拉起后
    与 standalone 抢占 `127.0.0.1:6444`，导致 apiserver crash-loop（restart counter 涨到 41）
- 文档更正：`k3s/README.md` 澄清本部署**并未安装** stakater/reloader，
  hy2/dns 上的 `reloader.stakater.com/auto` 注解是失效的；新增「证书轮换」「定时任务」两节
- `install-1gb.sh` 补装两个定时任务；`.env.example` 补 `G41_SMTP_*` 说明；`.gitignore` 忽略 `__pycache__`
- **本地镜像构建改走 containerd 原生路径**：k3s 模式下 dockerd 停用，原
  `docker build` + `save | ctr import` 无法运行。改用 nerdctl + BuildKit 的
  containerd worker（`buildkitd.service`），镜像直接构建进 k3s 的 k8s.io namespace
  与 overlayfs snapshotter，省去 save/import 两步
  - 新增 `g41-image-build.sh`：自动发现 k3s 下部署的 `compose=file` 模块
    （跳过 autoheal/dsock/acme 等退役模块），按 COPY 路径风格自动判定构建上下文
  - `g41.sh k3s build` 优先路由到该路径，nerdctl 不可用时回退 docker
  - 每周任务改为「Dockerfile + 被 COPY 文件」内容哈希判定，未变化则跳过重建，
    重建后自动滚动重启对应 Deployment
  - 实测 bt/aria2/hexo/redis 全部重建成功，二次运行全部跳过，幂等成立
- **移除 hexo 博客模块与 attic 服务**（维护者要求）：
  - 删除 `kits/hexo`（含 `.hx` 数据与 `.wr/hexo` 静态输出，移除前已备份至
    VPS `/root/g41-removed-backup/`）、`kits/attic`、以及硬依赖 attic 的磁贴
    `kits/tile_attic`；连带 9 篇模块文档
  - k3s 侧：删除 attic Deployment/Service、hx Service、hexo-build Job；
    清除 `.gx` 残留 site 片段后重渲染 nginx ConfigMap（否则 upstream
    `attic:8080` 因 Service 消失会导致 **nginx 启动失败**）；
    清除 Redis `data:tiles/tile_attic` 并置空 `data:loaded` 触发重导入
  - 同步 compose.yaml / G41_KITS / g41.sh（移除 `k3s hexo` 子命令）/
    两个运维脚本的模块列表 / AGENTS.md、README（三语）、k3s/README.md、
    kits-spec.md、1gb-stability.md
  - 保留 attic 持久化目录 `.attic`（数据未删，便于日后恢复）；
    `docs/*/k3s-migration.md` 作为历史记录保留
  - 实测：7 个 Deployment 全部 Running，站点 200，`/attic/` → 404，
    `/data/tiles` 返回 11 项且不含 tile_attic，两个定时任务 exit 0
- **新增 `tile_friends` 友情链接磁贴**（第 12 块磁贴，补齐首页网格）：
  - `list` 型磁贴，点击展开友链列表；首个条目为「汐雾の雾星面包房」
    （`https://shiogiri.com`，互为友链）
  - 三语 i18n + 三语文档 + README 展示表条目
  - 11 → 12 块：4 列网格正好 3 行、6 色 METRO 循环正好 2 轮，无空缺
- **修复一处静默半失效缺陷**（新增磁贴触发 reload 时暴露）：
  - `kits/redis/k3s/deployment.yaml`：`REDIS_PASSWORD` 的 secretKeyRef 由
    `optional: true` 改为**必需**。optional 时若 `g41-env` 缺该键，Kubernetes 会
    注入**空字符串**而不报错 → redis 以 `--requirepass ""` 启动、api 无法认证
    （`NOAUTH HELLO`），表现为 `/data/*` 全部 **502** 而 Pod 仍显示 Running。
    实测就是这个原因导致数据端点中断，改为必需后缺键会让 Pod 直接 Pending。
  - `g41.sh k3s_apply_base`：前置校验 `.env` 是否含 `REDIS_PASSWORD`，缺失即
    失败退出，避免再次生成缺键的 Secret。（`RELOAD_SECRET` 不在此列 —— 仅影响
    热重载端点且已有独立报错。）
  - 附带：VPS `.env` 补上 `REDIS_PASSWORD`（原缺失，属已知易错点）
- 新增模块后测：7 Pod 全部 Running 且新 redis pod **0 重启**，
  `/data/tiles` 返回 **12** 项且含 tile_friends，三语 i18n 解析正常
- **清理过时内容并修复 GC 缺失**（评估 k3s 设施时发现）：
  - **根因**：kubelet 的 image GC 只在**磁盘使用率超过 85%** 时触发（默认阈值），
    本机长期在 30% 上下 → GC 从不运行 → 孤儿快照无限累积
  - 实测镜像库堆积到 **8.6GB**，实际在用仅 2.7GB，**5.9GB 是已删除/已切版本
    镜像的孤儿快照**
  - 修复：`g41-image-update.sh` 收尾增加主动回收（`nerdctl system prune`，
    按「是否被容器引用」判定，保留在用镜像；比 `ctr images prune --all`
    安全，后者会连 tag 一起删并逼出重新拉取）
  - 显式删除 7 个已验证无引用的镜像：`tracker:local` 440MB、
    `local-path-provisioner` 85MB、`attic` 83MB、`hexo:local` 79MB、
    `acme:local` 36MB、`stakater/reloader` 15MB、
    `cert-manager-startupapicheck` 14MB，及其孤儿 digest 引用
  - 清理残留数据：`.rd/data/i18n/tile_attic/`、`.rd/data/tile_apps/hexo.json`
  - **实测**：containerd 8.6GB → **2.7GB**（释放 5.9GB），磁盘 32G → 26G，
    7 Pod 全程 Running；GC 幂等（二次运行报「无可回收空间」）
- **评估 nginx 原生 ACME 替代 cert-manager：结论不可行**，维持现有机制。
  决定性阻塞：`ngx_http_acme_module` 官方文档与源码 README 均声明
  **仅支持 HTTP-01**，而我们的证书含 `*.g41.moe` 通配符 —— ACME 规范
  （RFC 8555）规定通配符**只能**用 DNS-01 验证。次要问题：附加域名
  `maidkihara.moe`/`kitsunori.moe` 解析到 Cloudflare 而非本机；模块不产出
  k3s Secret，会使 hy2/dns 失去证书来源；包版本与 nginx 主版本绑定
  （需要 1.29.8，本机 1.31.5）。详见 `docs/zh/nginx-native-acme-assessment.md`
- **首页磁贴改为按正面短名排序**：服务端按 `id` 字典序返回（`tile_apps`、
  `tile_friends`…），与用户看到的文字无关，顺序无规律可循。改为在
  `buildTiles()` 渲染前按 `label[0]`（磁贴正面短名）排序，缺失时退回
  `label[1]`、再退回 `id`；排序在 `METRO[idx%6]` 配色**之前**执行，
  以保证每块磁贴配色不随返回顺序漂移
  - 实测三语顺序完全一致：apps → bilibili → dns → flake → friends →
    github → homete → kihara777 → links → mail → nix → tracker
  - 顺带修正两条不规范英文描述：`proxy`→`Reverse Proxy`、`resolve`→`DNS Resolver`
  - ⚠️ **踩坑**：改动必须经 `g41.sh kits add -C` 安装。直接 rsync 覆盖
    `kits/` 源文件会换掉 inode，**断开与 `.wr/G41/`（nginx 实际提供路径）
    的硬链接**，表现为「改了但站点没变」——本次即因此一度误判已生效
  - 附带清理 6 个陈旧 i18n 目录（`apps`/`flake`/`gh-proxy`/`links`/
    `nix-cache`/`tile_homete`，均为旧模块名残留）；它们与现行目录内容
    **不同**，而加载器用 `Object.assign` 合并，陈旧值会与之竞争

| 提交 | 说明 |
|------|------|
| `8fdb78c` | feat(k3s): 新增证书分发与每周镜像更新定时任务 |
| `031a146` | fix(k3s): 修正单节点滚动更新的三处缺陷并补文档 |
| `5a8ff40` | feat(k3s): 本地镜像构建改走 containerd 原生路径（无需 dockerd） |
| `1e164a3` | feat: 移除 hexo 博客模块与 attic 服务 |
| `8e87063` | feat: 新增 tile_friends 友情链接磁贴，补齐第 12 块磁贴 |
| `ba4126e` | docs: 评估 nginx 原生 ACME 替代 cert-manager 的可行性（结论：不可行） |
| `c8aa095` | docs: 新增 k3s 设施评估 — 资源优化空间与全量迁移可行性 |
| `f4fdbc3` | feat(k3s): 每周镜像任务增加 GC，回收孤儿快照 |
| `98b6441` | feat(home): 磁贴按正面短名排序 |

## 2026-08-27

- **内存扩容落地**：VPS 由 958MB 升至 1.6GB（目标 2GB），cert-manager 由"每月开窗续期"改为**常态驻留**（replicas=1），crontab 中的开窗条目已移除（仅保留 apt 升级任务）
- **CD 管道验证闭环**：GitHub Actions `deploy.yml`（ssh-deploy@v6 + ssh-action@v1）端到端跑通（~28s），secrets 配置完成；rsync 追加 `--exclude=.env --exclude=.local.sh` 防止覆盖 VPS 私有内容
- 新增 `docs/zh/1gb-stability.md`：1GB 稳定运行研究结论（tmpfs kine + swap 分层 + 组件精简）
- 附加域名结论：多域名共用同一 `_acme-challenge` CNAME 目标时，cert-manager 并发签发存在清理竞态，暂缓附加域名；恢复需在各自 DNS 配置独立 CNAME 目标后重新签发
- git 全量推送至 GitHub（ee62381）；镜像策略统一为浮动标签

## 2026-08-26

- **完成 k3s 迁移**：Docker Compose → Kubernetes (k3s v1.36.3)，12 Pod 整合为 8 Pod
  （hexo 静态化、tracker 并入 api 进程、api 并入 redis Pod、aria2+bt 合 Pod）
- 控制面：tmpfs kine（状态备份/恢复 systemd 单元）、k3s-standalone（文件日志解耦 journald、
  MemoryMin 400M、OOM 保护）；cert-manager 签发证书（g41.moe + *.g41.moe）
- g41.sh：`init k3s`、`k3s stage|conf|hexo` 子命令、include 生成式重写
- 1GB 主机调优脚本化：journald volatile / zram / swappiness / snapd 停用 / fail2ban 白名单
- CD 管道：GitHub Actions（共有内容）+ deploy-local.sh（私有内容本地 SSH 推送）
- i18n 全量检查通过；home 描述更新为 k3s、tile_flake 对齐 NixKits 现状
- 修复根因：journald 冻结（apiserver 卡死元凶）、k3s.service 单元、bittorrent-tracker
  ESM 解析、REDIS_HOST 硬编码、redis 认证不一致等

## 2026-08-24

- 新增 k3s/k3s 部署层：12 个容器模块的 Deployment/Service manifest（kits/*/k3s/）
- g41.sh 双后端支持：`backend compose|k3s` + `k3s apply|build|status` 子命令
- compose include 改为生成式重写（compose_include_regenerate），废除 sed 行编辑
- 证书方案：acme.sh 标签钩子 → cert-manager（Cloudflare DNS01）+ Reloader
- autoheal/dsock/acme 三模块在 k3s 下退役（原生探针/cert-manager 替代）
- 新增 docs/zh/k3s-migration.md 迁移 runbook 与 k3s/README.md 架构说明
- 发现并记录：VPS 上 G41_KITS 曾遗漏 attic 记账；内存 1GB 需先升级才能迁移

## 2026-07-14

- blc 模块新增 `blc_template` provides 类型：依赖方可通过 `blc_template/` 目录分发 blivechat 自定义模板
- blc compose.yaml 新增 `custom_public/templates` 卷挂载（容器路径 `/mnt/data/data/custom_public/templates`）
- g41.sh 补全 blc_template 类型的处理：安装、卸载、检查（kits_add / kits_del / kits_check）
- blc 三语文档补充模板分发用法（ja/en/zh）
- 新增 blct_tts 模块：blivechat 的 TTS 语音播报自定义模板
  - 混合模式：默认样式视觉渲染 + Web Speech API 语音
  - 语言自适应：假名 → ja-JP，中文引擎兜底
  - 双队列：普通顺序队列 + 礼物/上舰优先队列
  - 中断弹幕回放、右键设置面板（localStorage）
  - 修复 blc server.conf：为 custom_public 位置补 proxy_pass

## 2026-06-24

- tile_mail / tile_kihara777 三语文档补全（zh/en/ja，共 6 篇）
- README 三语展示区补充 mail + kihara777 条目
- MAINTENANCE.md 去重整理：合并摘要区块至时间线
- AGENTS.md 新增访问控制、初次启动审计、云端部署规则

## 2026-06-22

- 新增 attic 模块：自托管 Nix 二进制缓存服务器（atticd）
- 新增 tile_attic 磁贴：Attic 使用指南（三语 i18n + 密钥生成说明）
- tile_attic 全量本地化：代码块转为 i18n 键（attic_pre1/attic_pre2/attic_note）
- 新增 attic / tile_attic 三语文档（zh/en/ja，共 6 篇）
- README 三语同步：站点服务 + 展示表添加 attic 条目
- 新增 tile_mail / tile_homete / tile_kihara777 磁贴（GitHub 项目与主页展示，三语 i18n）
- 新增 Redis API 热重载端点 POST /admin/reload（RELOAD_SECRET 认证，零停机）
- 新增 g41.sh kits reload 命令：一键刷新磁贴/i18n/链接数据（容器内 Node.js HTTP 请求）
- 修复 tile_attic 硬编码中文链接文本 → i18n 键 attic_link
- 修复新磁贴标题格式：统一为小写无 emoji（attic/homete/kihara777/mail）
- home 模块合并 tile_homete：直接提供 homete 磁贴，移除冗余模块
- Redis API 磁贴列表按 id 字母序排列
- home 三语文档更新：补充 homete 磁贴与模块提供内容详情
- 修复 g41.sh kits reload 容器内 wget 不可用问题
- 修复 rsync 后硬链接断裂 → 追加 g41.sh kits add -C 重建链接
- tile_mail 链接修正（Ma8lKits → MailKits）+ 详情页重构（架构/功能章节）
- tile_attic i18n 增强：多租户/S3 后端描述、客户端配置标题、完整密钥生成路径
- AGENTS.md 新增访问控制、初次启动审计、云端部署规则、Section 重排序

## 2026-06-20

- 开源推送 `main` 分支至 GitHub
- 三语文档上线（27 模块 + 模块规范）：zh:29 / en:29 / ja:29
- AGENTS.md 完整重写为中文（292 行），涵盖架构、开发工作流、常见问题
- README 补充 `.local/` 本地初始化章节
- 三语维护记录（MAINTENANCE.md / en / ja）
- 三语 NOTICE.md（第三方资产声明）

## 2026-06-18

- 移除全部 Docker 版本锁定：Dockerfile FROM 行、compose image 标签、npm 包版本、ADD --checksum 均改为浮动版本
- 修复 `g41.sh kits pack` 因 `skills/` 目录缺失导致的 `set -e` 退出
- 全栈容器强制重建，14/14 healthy

## 2026-06-16

- 两轮全面安全审计（4 子代理并行）：发现 24 项问题，全部修复或接受
- g41.sh 安全加固：`set -o pipefail`、`sed -i` 改为原子写入（`sed > tmp && mv`）、compose include 改用行号精确插入
- autoheal 崩溃修复：从 willfarrell/autoheal Hub 镜像改为自定义 Dockerfile（基于 master 版 entrypoint，支持 TCP socket）
- CSP 安全头分层配置：主站严格 + aria2/nix-cache/gh-proxy 代理路径宽松
- tiles.js tracker embed 防 XSS：`innerHTML` → `createElement` + `textContent`
- G41.js fetch 添加 5s 超时（`AbortSignal.timeout(5000)`）
- server.js 所有 `catch(e){}` 静默异常添加 `console.error` 日志
- 开源可行性审计通过：硬编码域名、密钥全部清零，敏感文件全部 `.gitignore` 排除
- tile_bilibili 模块新建：Bilibili 虚拟主播磁贴（三语 i18n）
- tile_flake 磁贴填充：13 个 NixKits 软件包/补丁/技能条目
- tile_gh-proxy i18n 硬编码 `g41.moe` → `__HOST__` 占位符
- g41.sh TUI 交互界面改为 ANSI 转义序列增量渲染（消除闪烁）
- GitHub 仓库创建及 topics 设置

## 2026-06-11 ~ 2026-06-12

- 数据与功能分离（A/B/C 层）：compose 变量化、nginx site 配置泛化、server.js 环境变量注入
- 安全加固：dsock 新模块（Docker API 代理）、BT 供应链锁定、Redis 密码认证
- 健康检查标准化（HTTP 端点 > 端口探测 > kill -0 1）
- 模块重命名：纯磁贴 → `tile_*` 前缀（5 个），纯短链接 → `link_*` 前缀（6 个）
- 前端修复：错误码页面、加载闪烁、404 生效
- hy2 模块私密化：`.local/` 隐藏订阅文件和 nginx 配置
- g41.sh 扩展：自动发现 `.local/site/` 和 `.local/webroot/`
- server.js 重构：原始 TCP socket → `redis` npm 包持久连接 + pipeline 批量写入

## 2026-06-10

- 初始审计：compose.yaml、g41.sh、所有 kits/ 模块
- 基础设施搭建：Metro/WP8.1 风格首页、Redis 配置 API、多语言 i18n、KITS 模块系统
