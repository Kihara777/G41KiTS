# home
中文 | [English](../en/home.md) | [日本語](../ja/home.md)

站点核心数据 — 角色消息、主题色、状态码、i18n。模块直接提供 homete 磁贴（G41KiTS 项目介绍）。

## 基本信息

| 项目 | 值 |
|------|-----|
| 类型 | data + tile |
| 依赖 | core, nginx, redis |
| compose | none |

## 提供内容

- **磁贴**：tile_homete（G41KiTS 项目概览与技术栈）
- **全局 i18n**：角色对话、问候语 — JA / ZH / EN
- **数据文件**：chars.json、colors.json、langs.json、status.json
- **Web 资源**：首页 HTML、JS、CSS、图片
- **站点配置**：SSL/TLS 基础设置、HSTS、错误页（prefix=0）

## 安装

```bash
./g41.sh kits install home
```

## 首屏加载（启动环与失败态）

首屏要等 `G41.js` 的六个数据请求（tiles / chars / status / 三语 i18n）全部到齐才 `init()`，
`#g41-app` 在此之前是 `opacity:0`。这段空白期由 `#g41-loading` 的 **WP8 启动环**填充。

**为什么样式内联在 `G41.html` 里**：三份 `.css`（约 15KB）曾是渲染阻塞的——HTML 到了也只是白屏，
第一个像素要等样式表回来。本地用桩把样式表延迟 3 秒实测：首次绘制
**3024 / 6908ms →（内联后）36 / 928ms**，`performance` 里 `/css/` 请求数变成 0。
样式内联后首屏原本只有 HTML 一个请求，环在首字节即可绘制。现在 head 多了一个极小的同源外部脚本 **`/js/hc.js`**（CSP 不允许内联脚本），在首绘前读取 localStorage 的 `g41-hc` 与系统高对比度媒体查询并挂 `g41-hc`——真加载界面因此一出现就是对的配色（手动高对比也是纯白点）；这是首屏唯一的额外请求，样式仍全部内联。样式就改 `G41.html` 的 `<style>`
（仓库里不再有独立 `.css` 源文件，避免两份漂移）。

**几何与颜色**：环直径与点径按 `vmin` 缩放（手机约 99px / 9px），五点**点径与旋转半径固定**
（静止降级时按 72° 等分；运动时的角度由官方曲线决定，不是等距）；整个点环（连同静止降级布局）**整体逆时针旋转 30°**（`.g41-ring` 的 `rotate(-30deg)`）；颜色取 `--wp-amber`，底为**不透明黑**（WP8 启动画面本是纯色，也避免立绘抢视线）；
环下有一行**可见**的「読み込み中 / Loading」（i18n 尚未读到，故为静态二语言）。

**动画按微软 Windows 8 / WP8 默认 `ProgressRing` 模板实现**（v8，周期 **4.305s**）：

- 5 个同径点（默认 Small；Large 才显示第 6 点；Windows 8 正式版开机环是 5 点）。每点一条独立角度曲线，错峰 **167ms**（0/.167/.334/.501/.668s）；周期 4.305s（模板按 6 点计：.835s + 3.47s）。
- 单点本地 0s 出现、3.21s→3.22s **硬切**隐藏到周期末；没有淡入淡出。五点先依次出现（0–.668s），3.22s 起依次熄灭（到 3.888s），随后约 0.42s 空白，再进入下一周期。
- 角度从 **-110°**（第 1 点；其后每点再减 6°，到 -134°）连续扫 **720°（两整圈）**回到各自起点；官方 `ProgressRing` 控件模板终值只到 695°，在 5 点时会令退出弧与进入弧镜像——真实 Windows 8 启动主题的 Segoe Boot 帧实测每点走约两整圈、从哪进从哪出，所以这里取 720°。中间 6 段关键帧带多组 `KeySpline`（含 0%→.433s 的 `0.02,0.33,0.38,0.77`）；**没有停在 0°/360° 的段落**。点的大小和半径全程不变，只有 `transform` 与 `opacity` 在动。
- 判据（`develop/test-ui.mjs`）：动画名 `g41-angle` / `g41-life`，时长 4.305s，五点 `--start` 为 -110…-134deg、延迟 0/.167/.334/.501/.668s；关键帧含 `--start`、`720deg` 与 `cubic-bezier`（不含 `695deg`）；五点点径计算值全等；采样 0.1/0.8/3.5/4.0/4.4s 可见点数依次为 1/5/3/0/1，且 0.8s 五点 `transform` 互不相同；每点本地 3.217s 的退出角须回到自己的进入角（±1.5°）；环整体 computed transform 为 -30°（±0.5°）。

**暗色与高对比度声明**：页面始终按暗色设计，`:root` 声明 `color-scheme: dark`（与 `<meta name="color-scheme" content="dark">` 一致），让浏览器知道页面已经处于暗色，避免自动暗色/自动调节再改一遍。系统进入高对比度（`forced-colors: active` 或 `prefers-contrast: more`）时：加载环在 JS 之前就是**黑底纯白点**（`#g41-loading` 与其 `::after`）；head 的 `/js/hc.js` 在首绘前读取 localStorage 与系统媒体查询并挂 `g41-hc` 主题；`forced-colors: active` 下 `:root` 声明 `forced-color-adjust: none`，表示页面自己接管高对比度配色，浏览器不再强制覆盖一次。手动「对比」按钮仍可开关 `g41-hc`（`localStorage` 显式 `0` 可关掉系统自动切换）。`test-ui.mjs` 验证 `colorScheme=dark`、手动高对比预览点为纯白、真加载界面在数据未回时已读 localStorage 并显示纯白点、系统强制颜色下自动 `g41-hc` + `forcedColorAdjust=none` + 环的黑底白点。

**「点与点之间的相对角度会变」是这条的分界**：曾经有一版（v4）把三阶段做成了
「整环刚性旋转 + 每点透明度脉冲」——点彼此之间根本不动，相对角度恒为 0.0°，
而当时的判据（点数 / 点径 / 角度单调）**它全过**，所以我看不出来、她一眼看出「完全错了」。
动画里只有 `transform` 与 `opacity` 在动，所以「点径固定」有一条直接的判据：
五点 `::after` 的计算宽度实测全等。`prefers-reduced-motion` 下两个动画都关掉——
五点静止、按 72° 等分、全亮。

**加载界面预览**：主页头部 `模块` 旁的 `加载` 按钮会重建同一个 `#g41-loading`（加 `is-preview`），让主视图 `inert`，并在环下方显示 `返回` 按钮（`Esc` 同样退出）。这样不刷新也能反复看五点头环与 splash 文案；文案键在 `ui` 里（`nav_loading`、`loading_preview`、`loading_back`）。

**文案本地化**：splash 那行字必须在**任何 JS 与任何额外请求之前**就可读，所以在 nginx 侧按
`Accept-Language` 替换（`map` + `sub_filter`，第一语言优先，与 `G41.js` 的 `detectLang` 同规则）。

| 状态 | 谁来切 | 表现 |
|------|--------|------|
| 启动中 | 无需 JS | 琥珀色 5 点环（视口居中） |
| 预览 | 点击头部「加载」 | 重建 `#g41-loading`，主视图 inert，下方「返回」或 Esc 退出 |
| 就绪 | `applyStatus()` 里的 `revealApp()` | **先**收环（淡出），**再**在 `requestAnimationFrame` 里给主视图加入场动画并淡入——顺序见下 |
| 启动失败 | `bootFailed()` | 环换成「読み込みに失敗しました / Failed to load」+ 错误原文 |

**收环时机是判据**：`main-entry` 原先在 `init()` 里就加上，入场动画会在 `opacity:0` 的幕后播完，
环收掉时看到的是静止的成品。现在实测时序是
`ring 1 →（0.28 且 entry:true、tiles:12）→ app 1 → 环移除`——磁贴就绪与入场动画同帧、环同时开始淡出。

**环不能一直转**：一直转等于在说「还在读」。`bootFailed()` 存在的理由就是它。

（四轮修订的来龙去脉见 `MAINTENANCE.md` 2026-10-12 条目。）

### 脚本顺序是判据，不是风格

```html
<script src="/js/tiles.js"></script>   <!-- 必须先执行：closeDetail / buildTiles 在这里 -->
<script src="/js/G41.js?v=panels"></script>     <!-- 一执行就发起数据请求，回调里要用上面那些函数 -->
<script src="/js/panels.js"></script>
```

`/modules.html` 也用独立脚本 `panels.js`，避免内联脚本被 CSP 拦截。`/data/home/modules` 是带生成时间的快照，不是实时探针；`clusterReadable !== true` 时全部未知，CR 的 `Ready` 不证明 Pod 现在健康；无 CR 的核心模块显示「无 CR」。快照还带本地 `state`（读 `state/disabled/`，模块页显示启用/已禁用）和非 Ready CR 的 condition message（附在声明信息里）；集群读不到时阶段仍显示未知，本地状态照常显示。`/data/metrics` 每 150 ms 采样，含负载、CPU 使用率与核数、内存与交换空间、根盘可用（API 进程所见 GiB）、网络累计、Redis 键数与内存、API 运行时间与进程内存。面板文案随 ja/zh/en 切换（`kits/home/i18n/*.json` 的 `ui`），模块页也有语言选择。

反过来的话，冷启动（无缓存）时数据可能先回来，`init()` 抛 `ReferenceError: closeDetail is not defined`
→ 整页停在 `opacity:0`。**2026-10-12 实测：修复前冷启动 5/5 白屏**；
把 `tiles.js` 延迟 3 秒可在本地确定性复现。`tiles.js` 顶层只有函数声明、不依赖 `G41.js`，
所以放在前面是安全的。
