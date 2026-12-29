# Maintenance Log

[中文](../MAINTENANCE.md) | English | [日本語](MAINTENANCE.ja.md) 

## 2026-12-30 (hako: Recreate fixes boltdb-lock stuck rollout)

**Summary**: hako's Deployment now uses `strategy: Recreate`: with boltdb's single-writer lock the rolling-update Pod cannot open the db and the rollout sticks at Init:Error.

- Symptom: the new Pod's `fix-upload-mode` fails with `Error: timeout` (the db is locked by the old Pod's filebrowser); the old Pod keeps serving and the update never rolls over.
- Fix: `kits/hako/k3s/deployment.yaml` adds `strategy: { type: Recreate }` — stop the old Pod before starting the new one with its initContainers (same stateful-singleton reason as ajar / dsh-relay).

| Commit | Description |
|------|------|
| `642b324` | hako：Deployment 改 Recreate —— boltdb 单写者锁下滚动更新会卡在 Init:Error |

## 2026-12-30 (hako /share 403: fileMode 644 and o+rX)

**Summary**: hako's initContainer now also does `chmod o+rX` on existing files and sets fileMode/dirMode 0644/0755 in the db, so `/share` is no longer refused by nginx for 0640 files.

- Symptom/cause: `GET /share/<file>` returns 403 and nginx error.log shows `open() "/webroot/hako/Public/<file>" failed (13: Permission denied)` — filebrowser v2.63 creates files as 0640, while the `/share` worker is `nginx`(101:101) with no other-read; dirs are 755 so the listing still returns 200.
- Fix: `fix-permissions` now also runs `chmod -R o+rX /srv/hako`; a new `fix-upload-mode` initContainer (same filebrowser image, `config set --fileMode 0o644 --dirMode 0o755`, skipped when the db is empty).
- Docs: the three hako notes mention download permissions.

| Commit | Description |
|------|------|
| `dc2be4a` | hako：/share 403 —— initContainer 设 fileMode 644/755 并 chmod o+rX 已有文件 |

## 2026-12-30 (hako: ownership self-heal for upload 403)

**Summary**: hako's k3s manifest gains an initContainer that fixes `/srv/hako` ownership; fresh deploys no longer hit upload 403 from a root-owned hostPath.

- Symptom/cause: `POST /hako/api/tus/Public/<file>` returns 403 and hako logs `open /srv/hako/Public/<file>: permission denied` — filebrowser runs as uid 1000 while host `.wr/hako` and `Public` are root:root 755 (listing works; only writes fail).
- Fix: `kits/hako/k3s/deployment.yaml` adds a `fix-permissions` initContainer (`mkdir -p /srv/hako/Public && chown -R 1000:1000 /srv/hako`), same as `kits/dsh-relay` (k3s fsGroup does not cover hostPath).
- Docs: the three hako notes mention the upload-permission caveat.

| Commit | Description |
|------|------|
| `67a9de2` | hako：k3s 清单加 initContainer 修 /srv/hako 属主（上传 403） |
| `ff2064a` | check-modules：hostPath 属主自愈判据（非 root 镜像挂可写 hostPath 须有 chown initContainer） |

## 2026-12-25 (module-system wrap-up: compensation and lifecycle ledger)

**Summary**: Compensating reconcile for failed batch toggles, lifecycle ledger and status display, a single rule source, snapshot/UI completion and persist reminders.

- Batch transactions: after rolling back markers, run one best-effort compensating reconcile and report "cluster may lead local" if it fails; add real mock-Job regressions for reconcile/publish failures; `kits_reconcile` releases its lock so retries work in the same process.
- Lifecycle/rules: new `module-lifecycle.mjs` (`state/lifecycle.jsonl`) records enable/disable/deploy/upgrade/rollback results; `status`/`--json`/`ui` show the latest change and unconfirmed items; `module-rules.mjs` is the single source for dependency/shared-Pod/toggle guards, shared with reconcile for disabled modules.
- UI/docs: TUI/Web show dependents, missingLocal, persist snapshot counts/reminders; `status --cluster` reuses snapshot Module phases; four-language docs synced.

| Commit | Description |
|------|------|
| `34bc96f` | 模块系统收尾：批量失败补偿协调、生命周期账、共享规则来源与 UI/快照补全 |

## 2026-12-25 (module-system deepening)

**Summary**: Transactional batch toggle and shared lock, audit/health blind-spot fixes, unified snapshot and `status --json`, apply/plan status split, and guide sync.

- Transactions/locks: deploy/toggle/upgrade/rollback/persist share `state/deploy.lock`; batch toggle preflights, then changes markers once with one reconcile and content publish, rolling back on failure; single-module failures keep desired state.
- Audit/status: `module-state audit` adds dependency-closure/shared-Pod/orphan `.persist`/reconcile-file checks; health 6/7 reports stale exemptions; apply writes `reconcile.status.json`, `--plan` writes `reconcile.plan.json`, and `kits status` summarises both.
- Snapshot/docs: new `module-snapshot.mjs` (shared by status table/--json, TUI, Web); four-language guide/playbook/spec/architecture/README synced with new commands and semantics; regressions and doc sync pass.

| Commit | Description |
|------|------|
| `66df82b` | 模块系统深化：批量启停事务与共享锁、审计补盲、统一只读快照/status --json、apply/plan 状态分离 |

## 2026-12-24 (home: real loading screen reads localStorage high contrast)

**Summary**: The real loading screen now reads the localStorage high-contrast preference before first paint via `/js/hc.js` in the head, so manual and system high contrast apply from the first frame.

- Implementation: new `/js/hc.js` (CSP forbids inline scripts) in `<head>` reads `g41-hc` and `(forced-colors: active), (prefers-contrast: more)` before first paint, adds `g41-hc`, and listens for media changes; the manual button in `G41.js` reuses `G41ApplyHC()`.
- Criteria: `test-ui.mjs` adds a real-loading scenario — hold `/data/tiles` so data has not arrived, preset `localStorage.g41-hc=1`, reload, and assert `html` already has `g41-hc` and the loading dots are pure white; three-language `home.md` synced (one extra tiny `/js/hc.js` first-paint request, styles still inline); `test-ui`, `check-modules` 24 checks, `kits validate`, doc sync, and maintenance-log checks pass.

| Commit | Description |
|------|------|
| `065b88f` | 主页：真加载界面经 head 的 /js/hc.js 读取 localStorage 高对比度偏好 |

## 2026-12-24 (home: high contrast and color-mode declarations)

**Summary**: Pure-white loading dots in high contrast; `color-scheme: dark` and `forced-color-adjust: none` declared; system high contrast auto-enables `g41-hc`.

- Declarations: `:root{color-scheme:dark}`; `:root{forced-color-adjust:none}` under forced colors; white dots on black ring in high-contrast media; `.g41-hc` loading-ring white-dot rules.
- Auto theme: `G41.js` watches `(forced-colors:active),(prefers-contrast:more)` and adds `g41-hc`; manual button still toggles (localStorage `0` opts out).
- Criteria: `test-ui` checks `colorScheme=dark`, white preview dots, auto `g41-hc` + `forcedColorAdjust=none` + black/white ring; three-language `home.md` synced; `check-modules` 24 checks and doc/log checks pass.

| Commit | Description |
|------|------|
| `3ccf177` | 主页：高对比度下加载环纯白点；声明 color-scheme:dark / forced-color-adjust:none，系统高对比度自动启用 g41-hc |

## 2026-12-24 (home loading ring: 30° CCW overall tilt)

**Summary**: The whole boot-ring pattern (including the static reduced-motion layout) now rotates 30° counter-clockwise, keeping each dot's path, staggered visibility, and return-to-entry exit unchanged.

- Implementation: `.g41-ring` gets `transform:rotate(-30deg)`; only the whole pattern rotates; the five `--start` values, keyframes, delays, 4.305 s period, and 720° return remain unchanged.
- Criteria and docs: `test-ui.mjs` asserts the ring's overall computed transform is -30° (±0.5°) and keeps the exit-return checks; three-language `home.md` synced; `test-ui`, doc sync, and the maintenance-log check pass.

| Commit | Description |
|------|------|
| `daba4be` | 主页加载环：整个图案逆时针旋转 30° |

## 2026-12-24 (home loading ring v8)

**Summary**: Each loading-ring dot now sweeps 720° (two full turns) and exits where it entered, fixing the mirrored exit arc produced by 695°.

- Evidence: real Windows 8 Segoe Boot frames measure about 680–718° per dot (fast segments under-sampled; the full path is 720°) and enter/exit at the same spot; v7 followed the UWP control template's 695° endpoint, which mirrors the exit arc for 5 dots spaced 6° apart.
- Fix and criteria: endpoint 695°→720° (and the XAML KeySpline mapping of 0%→.433s corrected to .02,.33,.38,.77); `test-ui.mjs` asserts keyframes contain 720deg and not 695deg, and each dot's local 3.217s exit angle returns to its own entry angle (±1.5°); three-language `home.md` synced; `test-ui`, `check-modules` 24 checks, `kits validate`, doc sync, and maintenance-log checks pass.

| Commit | Description |
|------|------|
| `68bf0bf` | 主页加载环 v8：每点扫 720° 两整圈，退出回到进入位置（修正 695° 的镜像退出） |

## 2026-12-24 (home loading ring v7)

**Summary**: The home boot ring now follows Microsoft's Windows 8/WP8 default ProgressRing template: 5 dots, 4.305 s, 167 ms stagger, 695° curves, and hard-cut visibility.

- Official template: 5 same-size dots (Small default; Large adds a sixth); each dot has its own angle curve from -110° (minus 6° per dot) sweeping 695° across six KeySpline segments; 4.305 s period, 167 ms stagger, appear at local 0 s and hard-cut off at 3.22 s; removed v6's fades, 0°/360° holds, and 360° travel.
- Criteria and docs: `test-ui.mjs` checks animation names/duration/start angles/delays/equal dot widths/keyframes and visible counts 1/5/3/0/1 at 0.1/0.8/3.5/4.0/4.4 s; three-language `home.md` documents the official mechanism; `check-modules` 24 checks, `test-ui`, doc sync, and the maintenance-log check pass.

| Commit | Description |
|------|------|
| `e80aa02` | 主页加载环 v7：按微软官方 Windows 8/WP8 ProgressRing 模板（5 点、4.305s、167ms 错峰、695° 曲线与硬切显隐） |

## 2026-12-24 (module-system wrap-up)

**Summary**: Version history and metadata rollback, local audit and persist, reconcile plan/status, and dependency-closure batch toggles are done.

- Versioning: `kits history <m>`; `rollback <m> [<v>] [--no-apply]` supports default/recorded versions and metadata rollback; history keeps 30 entries, live applies write `.prev`, and unconfirmed deploys keep rollback.
- Local: 7th `kits health` check runs `module-state audit` (orphan markers, version=image tag, fixture markers); `kits persist list|restore|prune` (restore requires disabled state and backs up the old directory).
- Reconcile: the Job writes `state/reconcile.status.json`; `kits reconcile --plan` lists CR/scale differences read-only; `kits status` shows the summary.
- Batch: `kits enable --with-deps` and `kits disable --cascade [--dry-run]` preflight protection/shared-Pod rules, then act in closure order; four-language docs are synced.

| Commit | Description |
|------|------|
| `c4225e9` | 模块系统收尾：升降级历史/元数据回滚、本地审计与 persist、协调 plan/状态、依赖批量启停 |

## 2026-12-24 (module page state and content validation)

**Summary**: The module page shows local enabled/disabled state and non-Ready reasons; `kits validate` now checks content structure and stale markers up front.

- `/data/home/modules` adds `state` (from `state/disabled/`) and the non-Ready condition message; the module page adds a "Local state" column, appends the reason to declaration details, and counts locally disabled modules in the summary; three-language text and `home.md` sync, with seed-check/test-ui assertions.
- `module-plan` validates tile/app/link fields and types, referenced three-language i18n keys, unique short links, matching i18n key sets, and scans for stale markers (Hexo/tile_blog/deprecated packages/old DNS IPv6); isolated regression covers it.
- Commits `e8f2d52` (module page state) and `f2f9a28` (content validation).

| Commit | Description |
|------|------|
| `e8f2d52` | 模块页补本地启用/禁用状态与非 Ready 原因，模块快照统一携带 state/message |
| `f2f9a28` | 内容校验：tile/app/link 结构、三语 i18n 键一致、短链接唯一与过时标记巡检 |

## 2026-12-24 (displayed info and the NixKits tile)

**Summary**: The NixKits tile mirrors the current package/plugin/patch/skill list and adds a DSH plugin-index hint; stale tile/README text is fixed in all three languages.

- NixKits tile: input renamed `nixkits`; 10 packages, 3 DSH plugins, 7 patches, 16 skills; deprecated/dead entries removed; index hint ("Plugins → Discover → Add index source" → `https://kihara777.github.io/NixKits/index.json`) plus declarative snippet.
- Other fixes: `tile_apps` drops blog/Hexo and `home` swaps Hexo for DSH/Ajar; DNS IPv6 prefix 2600→2400 and proxy note; `link_dx11` label and vcredist URL updated.
- Updated `tile_flake`/`tile_links`/`tile_mail` descriptions, three-language docs and README; regenerated `kits content`; 24 checks and browser regression pass.

| Commit | Description |
|------|------|
| `a6edee0` | 展示信息更新：NixKits 磁贴同步当前清单并加 DSH 插件索引提示，清理过时文案 |

## 2026-12-24 (boot ring and preview button)

**Summary**: The boot ring is now a 4.6 s enter → one full turn → exit cycle; a `Load` button beside `Modules` shows the loading screen persistently with a `Back` button below (Esc also exits).

- Ring: each dot fades in, rotates exactly once by 360° (`g41-travel`), fades out and is fully hidden at cycle end (`g41-life` 80%–88%); delays 0/.08/.16/.24/.32 s keep the chain.
- The preview button rebuilds the same loading layer (`is-preview`, main view `inert`, `#g41-loading-back` below), with ja/zh/en labels; `test-ui` asserts the phase keyframes, button position, and focus return.
- The three-language home docs are updated.

| Commit | Description |
|------|------|
| `7ee7708` | 加载环改为进场→转一整圈→退场，头部加加载界面预览与返回按钮 |

## 2026-12-24 (stricter module declaration validation)

**Summary**: `kits validate` now rejects bad `persist`, `local.to`, and missing `site-only`/`inject` structure before enable/disable or runtime failures.

- `module-plan` validates `persist` as a `.name` directory only, with boolean `survive`; `local.to` cannot contain `..` and requires a declared `persist`.
- `kind: site-only` must have `site/*.conf` or a non-empty `site.layout`; `inject` must have an existing `inject.from` directory and `inject.configmap`.
- Isolated regression asserts each bad declaration via ajar/tile_mail; the four-language module guide is updated.

| Commit | Description |
|------|------|
| `3db3f2c` | 模块声明校验：坏 persist/local.to 与 site-only/inject 缺项在 validate 阶段拒绝 |

## 2026-12-23 (buttons size to their text)

**Summary**: Header and module-page buttons drop fixed widths and fit their text, so English/Japanese no longer overflow at 320px; browser assertions cover it.

- Header `.h-btn` uses `min-width` + padding + `nowrap`, so the nav link grows with `Modules`/`モジュール`; the module-page top bar uses a wrapping `.mods-bar` instead of fixed widths.
- The 320px browser regression asserts header buttons keep `scrollWidth <= clientWidth` within the viewport in English and Japanese, and the module-page bar/document do not overflow horizontally.

| Commit | Description |
|------|------|
| `b36ac78` | 头部与模块页按钮按文字自适应，320px 的 en/ja 不再越界并补回归 |

## 2026-12-23 (terminal module panel)

**Summary**: `kits ui` shows local enabled/disabled in the table and the CR non-Ready reason and state in details; PTY regression covers both.

- `kits ui` adds a `STATE` column (from `state/disabled/<m>`); the detail view shows `state=` and the Module condition message (for example `Degraded（ready 0/1, available 0/1）`), with long messages on a separate line so 80 columns do not truncate them.
- PTY regression covers the disabled column, reason lines in sort/filter/detail, and `?` instead of Ready when the cluster is unreadable.
- The four-language deploy playbook documents the state/reason display.

| Commit | Description |
|------|------|
| `ee1b423` | kits ui 显示本地 enabled/disabled 状态与 CR 未就绪原因，补 PTY 回归 |

## 2026-12-23 (module state visibility)

**Summary**: `kits status` shows enabled/disabled in the main table; `--cluster` Module rows append the condition message; reconciler Degraded states record the exact gap and repatch when it changes.

- `kits status` gains a `STATE` column (read from `state/disabled/<m>`); the `--cluster` Module section prints the condition message for non-Ready rows.
- Reconciler Degraded messages include the concrete reason: missing Deployment, or observedGeneration/updated/ready/available replica differences; a reason-only change patches again.
- Isolated regression covers the STATE column, `status ajar --cluster` reason output and the NOT_READY `ready 0/1, available 0/1` message.

| Commit | Description |
|------|------|
| `794fc84` | 模块状态可见性：kits status 显示禁用状态与 Module 条件原因，reconciler 的 Degraded 写明具体差距 |

## 2026-12-23 (module toggles and image scope)

**Summary**: Toggles check only the target module, removing collateral blocks from unrelated gaps and API drift; image scope follows Pod groups; fixture and rollback hygiene.

- `kits disable` is no longer blocked by the target's missing `.local` input, unrelated modules' `.local` or images, or API source drift; `kits enable` checks only the target's `.local` and the image references of its Pod group.
- `kits images --verify <m>` collects image references by Pod group and no longer requires the module to be independently deployable; image tags in shared Pods are no longer missed.
- Removing a fixture cleans up its leftover `state/disabled/<m>` marker; `kits rollback` reports clearly when `state/versions/<m>.prev` is missing.
- Isolated regression covers disabling with missing `.local`, content enable without image checks, workload enable retaining the marker when images are missing, Pod-group image verification and fixture cleanup.

| Commit | Description |
|------|------|
| `7e0d8ad` | 模块启停只校验目标模块，镜像核对按 Pod 组；夹具清理禁用标记、rollback 缺记录明确报错 |

## 2026-12-22 (module audit: deployment scope, content loading and accessibility)

**Summary**: Fix shared writes during targeted deployments, lingering redirects, and a module page that returned HTTP 200 but did not run.

- Restrict targeted writes and verify Jobs, images, generations and seeds. Fix lifecycle failures and missing bootstrap files.
- Test 302 → 404, rejected seeds and recovery with real Redis. Exercise narrow screens, keyboard navigation, focus and recovery in the browser and terminal.
- Gate deployment on checks, a preview and a backup. Correct the TLS probe and align three languages plus eight selected translations.
- The branch phase used read-only VPS checks. Merge and Pod replacement belong to a separately approved maintenance window; branch CI is not live acceptance.
- The deploy script resolves the /opt/g41 alias, retries host-key collection and bounds SSH timeouts. Full reconciliation fails only for changed or regressed workloads; pre-existing Degraded workloads warn.
- `/admin/reload` now rejects requests with HTTP 503 when `RELOAD_SECRET` is missing instead of skipping authentication; the four-language docs state the key and Pod recreation requirements.
- The backup guard now requires 20% of the filesystem free after the backup instead of 2 GiB, avoiding kubelet image reclamation at 85%; three tags reclaimed in testing were rebuilt.
- Health now checks workload readiness, `--replace-api` safely rolls the API Pod, CD uses a slim backup with a restore drill, and Secrets carry only referenced keys. `metrics` adds CPU, memory, disk, network, Redis and process stats localised for ja/zh/en; the panel separates core modules without a CR.

| Commit | Description |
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

## 2026-12-11 (true from-scratch: reinstall passes, 8 empty-cluster bugs fixed)

**Summary**: true from-scratch (uninstall and reinstall) passes — 8 bugs that only surface on an empty cluster

- cert-manager was never installed, its namespace lacked g41-env, CRD/RBAC were not applied
- k3s_apply_base creates namespace g41 first; stage is preceded by applying content/api-src
- g41-tls dnsNames drop the EXTRA domains (their zones live in another CF account; the certificate stalled)
- Criterion: 12/12 Deployments, 29 Modules Ready, page 200, hy2 1/1

| Commit | Description |
|------|------|
| `bc3b775` | docs: recovery path and risks for true from-scratch |
| `75fe668` | from-scratch: failed uninitialized, namespace g41 missing |
| `74a9dec` | from-scratch: apply g41-content/g41-api-src before stage |
| `127e642` | true from-scratch passes; 8 empty-cluster bugs fixed |

## 2026-12-11 (multilingual docs: en/ja module guide and pcn)

**Summary**: multilingual docs — en/ja module guide and pcn version

- en/ja/kits-module-guide.md, pcn/kits-module-guide.md (no kana)
- README multilingual kits add description changed to return 2

| Commit | Description |
|------|------|
| `4ca6758` | en/ja module guide; README kits add returns 2 |
| `677a9bc` | pcn module guide |

## 2026-12-10 (module system v2 wrap-up: audit, performance, design promises, compat fixes)

**Summary**: module system v2 wrap-up — audit, performance, design promises, compat fixes

- audit of 36 rows (zero non-conforming), module guide, 16 doc alignments
- install 100-150s → 24.7s (incremental CR writes); requires/conflict/hostPath implemented
- compose leftovers removed (G41_KITS=0), persist uses rsync, core-ready checks
- Criterion: three-module E2E, install <=60s, bad samples for Degraded and hostPath

| Commit | Description |
|------|------|
| `9f252c6` | audit: contract vs implementation (36 rows) |
| `57bf0fa` | module development guide |
| `3f9cace` | kits content: fix missing data keys |
| `5759f9c` | disable/enable regenerate content seeds |
| `9a28d41` | validate: strip double slash in workload paths |
| `ab01fa5` | install: skip export for content-only modules |
| `525f2e5` | docs aligned with implementation (16 rows) |
| `7bb7eb8` | audit table: 15 rows aligned/marked unimplemented |
| `6943e12` | audit table: 5/11 status fixed |
| `4995b55` | init: run reconcile after stage |
| `1c12007` | CD: exclude state/ from rsync |
| `a1fe857` | reconciler: write only changed Module CRs |
| `b1d31c0` | requires: topological order + validate check |
| `2aa6212` | container conflict (Degraded) + hostPath tracing |
| `ca0f041` | hostPath: fix pd=null |
| `11983a3` | upgrade pinning: --no-apply + CD reconcile |
| `ac1817a` | compose leftovers removed, G41_KITS=0 |
| `a33d966` | persist uses rsync incremental |
| `5df8996` | test_both version back to 0.1.0 |
| `9429011` | init core-ready six checks |
| `2819ebc` | kits core-ready dispatcher |
| `4bb7634` | tracker UDP dropped; nginx privileged conclusion |
| `8fc2484` | ajar v0.1.8 adds /etc/ssl/cert.pem |

## 2026-12-10 (compose-era wrap-up: retirements and interface fixes)

**Summary**: compose-era wrap-up — retirements and interface fixes

- tracker Service keeps TCP 8000 only (same-port TCP+UDP merges)
- kits add retired (returns 2 under v2); CI adds check-types/validate/health
- upgrade/rollback write info.json + rebuild image + reconcile; fix shift 2 and duplicate definitions
- deploy-local .env merges missing keys only; nginx doc uses same-container watcher
- Criterion: upgrade/rollback run through on the deployment machine

| Commit | Description |
|------|------|
| `66e057e` | tracker Service keeps TCP 8000 only |
| `02d922c` | CI: check-types/validate/health |
| `f194d5e` | kits add retired |
| `5af246f` | ajar v0.1.7 removes strace |
| `cf499ca` | nginx doc: same-container watcher |
| `97cd5c6` | deploy-local: merge missing .env keys only |
| `44552c1` | upgrade/rollback: info.json + reconcile |
| `1fd19b2` | remove old kits_rollback and duplicate dispatch |
| `ae31766` | upgrade: continue after shift 2 |
| `0307217` | persist backup to .persist/ and restore |

## 2026-11-12 (short links: broken since the migration, now fixed and covered)

Chasing why `/vscode` returned 404 turned up three things:

- **The feature broke when content moved into a ConfigMap**: the code that produced `link:*` keys only
  read the host `links/` directory, which no longer supplies anything, so the keys stopped being written and
  every `/link/<code>` returned 404. They are now derived from the short + target in
  `tile_links/<id>.json`
  - Correction to my own mid-way judgement: saying "this was always broken" was wrong. A short with a leading
    slash and the API's `u.slice(5)` were consistent; my first version stripped the slash and broke the
    pairing. It is stored **as-is** now
- **The public path is not `/link/vscode`**: nginx's `999-shortlinks.conf` maps `/(vscode)` to
  `api/link/$1`, so users hit `/vscode`
- **A new health check**: `/<short>` expects **302**; two loader self-tests assert the key keeps the leading
  slash and does not drift from the API's slicing, and a mutation (stripping the slash) turns both red

Two operational lessons along the way: a `cat > file` transfer was cut at 98304 bytes (switched to rsync),
and `... | head -1` gives the upstream SIGPIPE, which under `pipefail` exits the health check with 141
(now `sed -n '1p'`).

Measured: `/vscode` and `/7z` both 302 to their targets; the health check passes nine user paths; the timer
service reports green.

## 2026-11-12 (user-path checks: the list grows out of the code)

This morning's incident came from **me hand-writing the endpoint list**, missing `/data/home/status`, so the
homepage broke while the health check stayed green.

- `kits health` check 5 now fetches the homepage, fetches every script it references, extracts every `/data/…`
  literal from those scripts and checks each one. When the frontend gains an endpoint the check follows; when
  no path can be extracted it reports **"could not verify" (exit 2)** rather than passing
- Two stricter criteria:
  - **200 is not enough** — the frontend needs JSON, and a 200 HTML page still makes `JSON.parse` throw, so
    the first byte must be `{` or `[`
  - **The expected status is not always 200** — `/dns-query` should answer 400 without parameters; demanding
    200 everywhere is a lazy criterion
- Measured: six paths extracted from the scripts plus `/` and `/dns-query`, eight in total, five checks pass
- Mutations: mixing `/` into the JSON list → `200 但不是 JSON（首字节 '<'）`, exit 1; breaking the extraction
  regex → `没能验到`, exit 2
- Known gap: the short-link routing is unconfirmed (`/vscode` returns 404), so it is **not** in the checks —
  I am not guessing

## 2026-11-12 (trilingual maintenance log gap closed)

The three maintenance logs had differed in entry count for a long time, and every status report just said
"historical gap, not closed" — **saying it is not handling it.**

The actual gap, compared as date sequences: zh had `2026-08-24` / `2026-06-24` / `2026-06-22` on its own, while
en and ja had `2026-07-14`. All four are now translated and the three files hold **34 entries each with an
identical date sequence**.

- Gate check #23 "maintenance log entries aligned across languages": the date sequences must match entry by
  entry (same count and same order). A mutation (delete one entry from the Japanese file) reports exactly
  `29d28 < 2026-06-22`
- The gap no longer depends on someone remembering to look — every push compares it

## 2026-11-12 (architecture overview: three languages and one picture)

- **New `docs/{zh,en,ja}/architecture.md`**: the **four pipelines** a module travels from declaration to
  production (content seed / api source / images / cluster manifests), the single source behind each, the
  provider-driven type and destination, the command surface, **where the checks live** (22 gate checks /
  32 loader self-tests / 5 production checks), and the four known limits
  - The diagram is ASCII so it reads the same locally and on GitHub without relying on mermaid
  - All three READMEs link to it
  - Gate check #22 "architecture docs agree across languages": all three must exist and have the same number
    of sections; a mutation (delete one section from the Japanese version) reports `7≠8`
- **Fixed drift in `kits-spec.md`**: the field table was missing `version` / `k3s` / `inject` / `selftest` and
  `provides.content`; added, plus a section on the shape of `provides` (a dot means a file name, and only
  `content: true` types travel through the seed)

## 2026-11-12 (module type and target location driven by the provider again)

In the original design a module's type was **defined dynamically by its parent's `provides`**, and install
placed the child's content into the declared target. Moving content into a ConfigMap flattened that into
"type by filename + hardcoded destination in the loader", so a provider changing `dir` changed nothing, and a
module with a `tile.json` that does not depend on `home` was still collected into the seed.

- **Type detection is dependency-driven again**: walk the module's direct dependencies plus the module itself
  and use each provider's `provides[].accepts/file/ext/dir`; the module is a consumer when `kits/<m>/<file>`
  exists (the module itself counts too — `home` has its own tile/i18n, and scanning only dependencies lost it:
  measured 12 → 11)
- **`content: true` marker**: only marked types travel through the content seed; `site` / `webroot` /
  `blc_template` each have their own supply path and were previously swept in by the generic scan
  (`blc_template` did actually leak in)
- **`_map.json` ships with the seed**: the loader inside the container cannot see the repo's `provides`, so the
  mapping (type → dir/file/ext/shape) goes down as data. **The read side follows it too** — changing only the
  write side is half a fix (files land in the new directory while the reader still looks in the old one:
  materialization succeeds, reading fails)
- **One shape rule**: `provides.file` containing a dot means a file name, otherwise a directory name.
  Previously the write path derived it from existence and another place from the dot, so the same fact had two
  sources; now unified
- Criteria: the loader self-test gained eight mapping assertions (new type recognised, unlisted type rejected,
  file shape rejects an extra segment, dir shape requires one, destination follows the map's dir, no longer
  landing in a hardcoded `tiles`, i18n directory name overridable). Mutations (ignore the map in
  `parseSeedKey`, hardcode the destination back to `tiles`) turn 2 and 4 of them red respectively
- Gate: all 63 content keys are compared byte for byte with repo files, and the source path is derived **from
  `_map`**; the map itself must parse and cover every key's type
- Measured in production: `seed: tiles=12 i18n=36 unknown=0`, `Data load complete`, three URLs 200, 12 tiles

## 2026-11-12 (CI backlog and two hardening changes)

- **CI was stalled for four hours**: four runs sat in `queued` with `jobs: []` (no job created at all). CD did
  not run during that window and production stayed up on manual verification only; it recovered afterwards
  - A real risk surfaced while it was stuck: the backlog could contain a run for an **older commit**, and once
    executed in order it would checkout the old tree and `rsync --delete` — **pulling production back to an
    older version** while looking like a normal deploy
  - **`deploy.yml` now guards against it**: after checkout it compares `HEAD` with `origin/main` and refuses to
    rsync or apply when they differ. Red is acceptable — red is visible, a rollback is silent. Measured: a
    normal deploy printed `本次 run: 339c3be… / origin/main: 339c3be…` and proceeded
- **`kits health` gained a fifth check: site reachability.** The first four compare the repo against the
  cluster, and they can all be green while the site is down (nginx crashed, certificate expired, upstream not
  running). It now issues real requests: reads the domain from `.env` and requires 200 for `/` and
  `/data/tiles`; a missing domain or missing curl counts as "could not verify"
  - Measured: all five pass; setting the domain to `invalid.test` makes both report `-> 000 (expected 200)` and
    the check exits 1
  - Also fixed a small bug: curl already prints `000` on failure, and the extra fallback produced `000000`

## 2026-11-12 (automatic inspection)

- **New `g41-health.timer`: runs `kits health` every six hours** (`k3s/host/g41-health.{sh,service,timer}`)
  - Motivation: the check can find four classes of mismatch, but **if nobody runs it, it does not exist**
  - **Notifies only on a state change** — a "still red" mail every six hours turns red into background noise;
    it also mails when it returns to green, because "it fixed itself" is worth knowing too. A failing
    notification never changes the exit code
  - State file `/var/lib/g41/health-last` with four states: green / red / unverified / error
  - Wired into `install-1gb.sh` step 4b, following the existing `g41-cert-reload` / `g41-image-update` pattern
  - Measured in production: the timer is enabled/active; starting the service by hand → success and state green;
    tampering with a content key → red recorded in the state file; restoring it → green
- **Fixed a latent bug in `install-1gb.sh`**: `/opt/g41` is a **symlink to the repository**, so
  `install -m 755 <repo>/g41-x.sh /opt/g41/k3s/host/` is usually "the same file"; `install` errors and, under
  `set -e`, aborts the whole script. It now compares `realpath` first and only `chmod`s when they match
  (hit during this install: the script landed as 644 and systemd reported 203/EXEC)

## 2026-11-11 (production health check: kits health)

- **New `kits health`**: folds four manual checks into one — image existence / drift / content seed matching
  the repo key by key / api-src matching the repo. Three outcomes are never merged (0 all green / 1 failure /
  2 "could not verify" with no failures)
  - Motivation: these checks were scattered and relied on someone remembering to run them, and **each one
    looks fine on its own** (a content seed missing one key just means one tile is missing)
  - Two of my own mistakes surfaced while building it: (1) the key mapping did not strip `.json` first, so
    every i18n key was reported as "no source file" — **when the criterion itself is wrong, it looks like the
    system is broken**; (2) after fixing it the mapping became `seed_key_src` with a `--self-test` (6 cases),
    and a mutation reproduces exactly that bug and exits 1
  - The self-test is wired into the gate (check #20); the gate now runs 20 checks and passes
  - Measured in production: all four pass (63 keys byte-identical); tampering with one key produces exactly
    `tile.dns.json 与 kits/dns/tile.json 内容不同` and fails; restoring it turns everything green again

## 2026-11-11 (migration cleanup: archiving leftovers)

- **Archived the host leftovers nothing reads any more**: `.rd/data` (332K: home/i18n/tile_apps/tile_links/tiles)
  and the host copy of the `blc` template (52K) moved to `/opt/g41/.attic/migrated-content-20261111/`
  - Consumers were checked first: no `/conf-data` mount remains in any manifest, `g41.sh` mentions it only in a
    comment, and reload goes over HTTP `/admin/reload` where `loadData` reads only `/seed`
  - After archiving, a real reload ran: `seed: tiles=12 i18n=36 unknown=0`, `data:tiles (12)`, 7/7 Pods Running
- **Hit a new coupling**: moving the host directory for the `blc` template made the template page 404. The
  ConfigMap was still there (3 keys) but the mount point inside the Pod reported `No such file` — **the
  kubelet mount point for that ConfigMap sits on a sub-path of a hostPath mount**, so removing the host
  directory removes the mount point. Recreating an empty directory and restarting the Pod restored it (all
  three URLs 200)
  - Recorded in `kits/blc/k3s/deployment.yaml`: **this ConfigMap mount depends on an empty host directory**, so
    cleanup has to leave the shell behind. Without that note it just looks like "deleted a few unused files"

## 2026-11-10 (`rollback --apply` rehearsed on the real cluster)

- **The rollback `--apply` path now runs for real** (previously dry-run only)
  - Rehearsal: bumped redis to `1.1.0` (cluster and repo both 1.1.0) → placed the `1.0.0` bundle into the deploy
    host's `dist/` → `kits rollback redis --to 1.0.0 --apply` → both the Deployment and the Pod went back to
    `g41k3s/redis:1.0.0`, 7/7 Pods Running
  - **It also exposed a consequence that really bites**: the repo still said `1.1.0`. Rollback changes the cluster,
    not the repo, so the next CD's `k3s apply --all` would put it back — **the rollback looks like it worked and then
    quietly undoes itself**
  - So after a successful rollback, if the repo version differs from the target, the command now prints a warning
    and the command to make it stick. This run finished by setting the repo back to `1.0.0`, aligning Deployment,
    Pod, and repo

## 2026-11-10 (closing the last three items)

- **`kits uninstall <mod> [--dry-run]`**: deletes the k3s objects and regenerates the content seed with
  `kits content --exclude`. Three facts have to travel together: the objects are deleted, that module's keys
  leave the seed (and with stale-key pruning, leave Redis after a reload too), and **the module is still in the
  repo, so the next CD installs it again**. Dry-run correctly listed `Deployment dns` + `Service dns`;
  **the real deletion was not exercised** — there is no expendable module in production
- **`kits remote --apply` verified against the real cluster** (previously dry-run only): fetched
  `kits/aria2/k3s/service.yaml` from raw.githubusercontent, hashed it, applied it → `service/aria2 unchanged`
- **`kits rollback --apply` is still dry-run only**: there were no two coexisting versions to rehearse with
- **Lessons landed as files**: three new entries under `lessons/` (optional mounts shadow, apply prunes other
  keys, `set -e` exits silently), wired into MIND forms A / E / D. `check-mind` reports 213/213 — and it caught
  that form E's count was one short

## 2026-11-10 (k3s-native install)

- **New `kits install <mod> [--dry-run] [--no-build]`**: the k3s-native "install one module"
  - Four steps: verify (L1–L4) → build the self-built image → refresh `g41-content` and `g41-api-src` →
    export the bundle and apply it
  - When `backend` is not `k3s` it exits 2 (could not verify) instead of pretending compose is supported
  - **Flags `kits add` as a dead path**: under the k3s backend it still lays hardlinks into the host tree, and
    nothing reads those files any more because content ships as ConfigMaps. The install looks fine because a
    different path is doing the work — that kind of dead path is the most dangerous to leave around. It now
    prints a prominent pointer to `kits install` without blocking
  - Measured in production: three failure arms (missing module 1 / nonexistent 1 / backend=compose 2); the
    dry run completes without touching the cluster; **idempotent reinstall of redis** reported
    content/api-src/three Services/Deployment all unchanged and left 7/7 Pods untouched

## 2026-11-10 (status ledger)

- **New `kits status [mod] [--cluster]`**: one ledger of module facts — version, Pod group, manifest image,
  content keys. Answering "what is installed, which image does the manifest point at, who supplies the
  content" used to mean reading four places: `info.json`, the `k3s/` manifests, the `kits content` output, and
  the Deployments in the cluster. **When those four disagree, each one looks right on its own**
  - Images are looked up by module name across all manifests (`bt`'s tag lives in `aria2`'s deployment, so
    looking only in its own directory misses it)
  - A module with manifests but no explicit `k3s.pod` forms its own group
  - `--cluster` appends the images actually running; without kubectl it exits 2 (could not verify)
  - Gate check #19 is a smoke test: `status` must report at least 10 rows — zero rows fails, because
    "the command succeeded and reported nothing" looks exactly like "there are no modules"
  - Measured: 25 modules locally; on the VPS `--cluster` returned the images of all 7 Deployments

## 2026-11-09 (facility upgrade wrapped up)

- **The last manual hand-off is gone**: `server.js` now ships as the ConfigMap `g41-api-src`
  - New `kits api-src` generates it from the repo; CD generates and applies it before the workloads
  - It used to mount the host file `/opt/g41/.rd/server.js`, which measured as **a different inode** from the
    repo file: edit the repo, restart, clean logs, healthy site — and the old code still runs
  - The failure mode got louder, not quieter: the ConfigMap is not optional, so a missing one leaves the Pod
    in `CreateContainerConfigError`
  - Measured in production: the `server-js` volume is now `configMap: g41-api-src`, and `/app/server.js`
    inside the container has the same sha256 as the ConfigMap content
- **`kits update --build`**: bump version → build → bundle → optional apply, in one command. It used to be
  two steps a human had to remember; I myself nearly skipped the build and would have hit ImagePullBackOff
- **New `kits backup`**: rotates `/root/G41KiTS.bak.*`, keeps the newest 2 and prints what it deletes.
  Measured in production: 6 backups → 2 kept (13G + 21M), 4 removed
- **Real upgrade and rollback verified** (no longer dry-run only): built `redis 1.1.0`, CD deployed it, and
  both the Deployment and the Pod reported `g41k3s/redis:1.1.0`; then rolled back to `1.0.0`, CD deployed it,
  and both returned to `1.0.0` with 7/7 Pods Running, all three URLs 200 and 12 tiles
- The gate runs 18 checks (api-src generation and its reference-closure coverage added)

## 2026-11-09 (version tags rolled out)

- **Manifests for self-built images now reference version tags, so the version actually governs production**
  - Until now only exported bundles pinned a version; the repo manifests still said `:local`, and CD applies
    the **manifests** — so production was really running `:local` and the version number was paperwork
  - `aria2` / `bt` / `redis` manifests now reference `g41k3s/<m>:1.0.0`; `kits update` rewrites the manifest tag
    too (bumping a version while the manifest lags means running the old image with nothing reporting it) and
    reminds you to build the image first
  - New gate criterion (#17): every `g41k3s/<m>:<tag>` in a manifest must equal that kit's `version` in
    info.json. Mutation-verified: setting aria2 to 9.9.9 yields
    `deployment.yaml:g41k3s/aria2:1.0.0(expected 9.9.9)`
  - **Images were built before pushing** (bt was built in this window); otherwise CD apply means `ImagePullBackOff`
  - Measured in production: the Deployments reference `g41k3s/aria2:1.0.0 g41k3s/bt:1.0.0` and
    `g41k3s/redis:1.0.0`; both Pods restarted and are Running with **every container ready=true and no pull
    failures**; tiles 12 and all three URLs 200

## 2026-11-09 (single source + update/rollback closed loop)

- **Content now has a single source**: the host `/conf-data` mount is gone from `redis`; only `/seed` remains
  - When one batch of content has two producers, the host copy masks seed problems (a host edit, or a seed
    that never took effect, both look identical)
  - **CD now generates and applies the content seed**: `deploy.yml` runs `kits content` and applies it before
    the workloads. Until now I had been applying `g41-content` by hand, so a fresh deploy would have no content
  - The cost is in the comment: a missing `g41-content` no longer means "a few tiles missing" but "all content
    empty"
  - Measured in production: the api container now mounts only `/app/server.js` and `/seed`; after clearing
    `data:loaded` and restarting, the log read `seed: tiles=12 i18n=36 unknown=0` and `data:tiles (12)`;
    tiles 12, tile_apps 4, tile_links 6, i18n 3, home 5; all three URLs 200, 7 Pods Running
- **The full update / rollback chain is verified** (previously only at the command level): `kits export` pins
  the tag to `g41k3s/redis:1.0.0` → `--dry-run=server` returns the object the API server would accept, with
  the api container image at 1.0.0 → after `kits update --to 1.1.0` it is 1.1.0 → `kits rollback` picks
  1.0.0 and returns to 1.0.0. **The build side was completed too**: `g41-image-build.sh redis` produces both
  `:1.0.0` and `:local` (same digest) — without it, a version-pinned bundle hits `ImagePullBackOff`
- Two known shapes showed up again: with mihomo stopped the gate's `kubeconform` cannot fetch schemas and
  **hangs**; and `pkill -f check-modules.sh` **killed my own shell** (switched to matching by PID)

## 2026-11-08 (stale key pruning)

- **Fixed "removed modules linger in Redis forever"**: the loader only wrote, never deleted, so keys like
  `data:tile_apps/hexo` kept being served
  - Every load now records the keys it wrote and afterwards prunes "directory-shaped" stale keys
    (`data:<dir>/<name>` and `data:i18n_*`). The scope is deliberately narrow: `data:loading`/`data:loaded`
    are never removed, and single keys such as `data:links`/`data:tiles` are out of scope
  - The decision is a pure function `isStaleKey` with six self-test cases; **mutation-verified**: widening the
    scope fails "single keys survive even when unwritten", and not checking `written` fails "keys written this
    load are not deleted"
  - Real-Redis check: seeded two stale keys plus one single key, the load logged
    `prune stale: data:i18n_de,data:tile_apps/hexo`, the three exists values were 0/0/1, and the four live
    keys all returned 1
  - After deploying to production it pruned **four** stale keys: `data:tile_apps/hexo`,
    `data:tiles/tile_gh-proxy`, `data:tiles/tile_homete`, and an old-format `data:i18n/zh`. tile_apps went
    from 5 to 4; tiles stay 12, links 6, i18n 3; all three URLs return 200
  - **Another trap**: when `data:loaded` exists the api **does not load at all** on startup, so "deploy the new
    server.js and restart" does not trigger the prune; you must `DEL data:loaded` first. Otherwise it looks
    deployed, the log is clean, and the new code never ran

## 2026-11-08 (merge and failure)

- **The branch was merged into main and CD synced production**; the merge immediately exposed a mechanism I
  had judged wrongly. Fixed, and a criterion now guards it
  - What CD actually did: only `deployment.apps/blc configured`; everything else `unchanged`
  - **Failure**: the `blc` manifest references the optional ConfigMap `blc-template-blct-tts`, which did not
    exist in production. `optional: true` **does not skip the mount** — it mounts an empty volume that
    **shadows the host directory entirely**, and the template page returned 404 at once. I had written
    "a missing ConfigMap means one template is absent"; the outcome was half right, the mechanism backwards
  - Fix: `kubectl apply` of the blct_tts bundle created that ConfigMap; kubelet synced it in about a minute
    and the template page returned 200 again
  - **New criterion** (check #16): every ConfigMap referenced by a manifest must either be produced by a
    bundle or be generated at runtime by `k3s conf` (`nginx-conf-*` / `nginx-main`). Mutation-verified:
    renaming blct_tts's configmap makes the gate print exactly
    "kits/blc/k3s/deployment.yaml references ConfigMap blc-template-blct-tts but no bundle produces it"
  - Final state: homepage / `/data/tiles` / `blc.g41.moe` / template page all 200, 12 tiles, all 7 Pods
    Running, and the repo copy plus the deployed copy match the local sha256

## 2026-11-08 (migration)

- **Production now runs the aggregated content seed** (`g41.moe`; manual targeted push, CD was not triggered)
  - Backup: `cp -a /root/G41KiTS /root/G41KiTS.bak.20261108T042001` (13G, data dirs included)
  - **Found before migrating**: `/opt/g41/.rd/server.js` and the repo
    `kits/redis/store/server.js` are **not the same inode**, so editing the repo file does not change what
    the Pod actually mounts. Both were written; all three copies now share one sha256
  - Order: apply `g41-content` → push the two files → `scale 0` → `apply deployment` → `scale 1`
    (scaling to zero first is required: one replica plus a hostPath data dir means a rolling update would
    leave two Redis instances writing the same AOF)
  - Measured: `seed: tiles=12 i18n=36 unknown=0`; `data:tiles` holds 12 entries with 12 unique ids
    (dedupe working); tile_links 6, home data 5, i18n in three languages; the homepage, `/data/tiles` and
    the blc template page all return 200
  - Two pre-existing issues recorded, not introduced here: `data:tile_apps/hexo` is a key left behind by a
    removed module (the loader never prunes Redis keys), which is why the host has 4 tile_apps files while
    Redis shows 5
  - **Leftover risk**: the two files production now runs (`server.js`, `deployment.yaml`) exist only on
    `feat/k3s-remote-modules`. Until that branch is merged, any push to main lets CD overwrite the repo copy
    with older content (`.rd/server.js` is not touched by rsync, so the live service will not break at once,
    but repo and deployment will drift)

## 2026-11-08 (cont.)

- **The content seed is now one aggregated ConfigMap, with a new `kits content` command** — an experiment
  overturned what I had written earlier
  - After three content bundles were `kubectl apply`-ed in turn, `/seed` held **only the last module's keys**:
    applying a ConfigMap with the same name prunes keys the previous applier added via last-applied. It is
    **not "merged by key and accumulates"**. I had put that claim in code comments and in this log; it was
    wrong and is corrected here
  - New `kits content` scans every module and emits one `g41-content` (63 keys / 38,473 bytes).
    `kits export` no longer emits a ConfigMap for content modules
  - Added the `app` / `link` / `data` key kinds (previously only `tile` / `i18n`)
  - **Duplicate risk during migration**: while the host tree and the seed both supply the same tiles, the
    tile array shows duplicate cards, and `data:tiles/<id>` hides it via overwrite. `server.js` now dedupes
    by id; **mutation-verified**: without it `data:tiles (13)`, with it `(12)`
  - The gate now runs 15 checks (new: content key count == repository content file count, content seed
    schema, content seed byte-exact round-trip). Mutations (dropping the `app` keys / breaking the block
    scalar) each exit 1
  - Measured in a throwaway VPS namespace (production untouched): one apply of the aggregate put 12 tiles /
    36 i18n / 4 apps / 6 links / five `home` data files into Redis, with counts matching the repository
  - The VPS work stopped and restarted mihomo around it; also measured: `kubeconform` needs the network for
    schemas, so **the gate hangs while mihomo is stopped**

## 2026-11-08

- **tile / link / i18n content now ships as one ConfigMap content seed** (`g41-content`), no longer only
  host hardlinks
  - Flat keys: `tile.<module>.json` / `i18n.<module>.<lang>.json`; `server.js` restores them into the
    existing `tiles/` and `i18n/<module>/` layout at startup — **the parsing logic is untouched**, it just
    reads one more root
  - The `redis` Deployment mounts `/seed` with `optional: true`, so a missing ConfigMap means "a few tiles
    are absent", not "the API will not start". That choice, over one mount per module, is exactly to keep
    the core Pod from depending on every content module
  - `kits export` emits that ConfigMap for content modules; `kubectl apply` merges ConfigMap `data` by key,
    so each module's bundle carries only its own keys
  - Self-test grew to 14 checks (key parsing / materialisation / unknown count / `..data` counterexample);
    two mutations each exit 1. **Mutation testing also exposed a hole in the check itself**: the export
    loop skipped content modules, so `tile_*` produced no bundle at all while everything stayed green;
    after the fix the export count went 9 → 26
  - Measured in a throwaway VPS namespace (production untouched): key names are correct under `/seed` and
    all four files match the repository originals by sha256
  - **End-to-end against a real Redis** (throwaway namespace, production untouched): a real redis plus the
    repo's own `server.js` ran the loader with `/conf-data` left empty and all content coming from the mounted
    `g41-content`. The log read `seed: tiles=1 i18n=3 unknown=0`; Redis held the full tile JSON under
    `data:tiles/dns` and `dns_h`/`dns_p`/`dns_firefox` inside `data:i18n_zh`. **This proves a module's tile and
    i18n can reach Redis from the content seed alone**, with no host hardlink involved
  - The local mihomo was stopped before touching the VPS as the maintainer asked, and restored afterwards

## 2026-11-07 (night, verification)

- **A real deployment verification ran on the VPS**, using only the throwaway namespace `g41-verify`; production
  `g41` was untouched (images still `:local`, restart counts on all 7 Pods unchanged)
  - Built the image under a version tag, `g41k3s/aria2:1.0.0` (nerdctl + BuildKit, 11.8 s)
  - Actually ran that image in `g41-verify`: `aria2c 1.37.0`, `/webroot/aria2.html` 2,273,965 bytes, Pod Running
  - Both exported bundles passed a server dry-run: the `aria2` bundle → Deployment `download` configured plus
    two Services unchanged; the `blct_tts` bundle → ConfigMap created
  - Mounted the `blct_tts` ConfigMap into a Pod: all three files match the repository originals **byte for byte**;
    the mounted directory **really does contain** `..2026_11_07_13_11_25.…` and `..data` — so the `..` filter in
    `server.js` is required by observation, not defensive guessing
  - Cleanup: `g41-verify` deleted, nothing left behind. The local mihomo was stopped then restarted per the
    maintainer and is active again
  - Added `g41.sh k3s drift`: compares a Pod'\''s `startTime` against the mtime of what it mounts **read-only**
    and reports "the file is newer than the process". Measured: touching `/opt/g41/.rd/server.js` → reports
    the redis Pod and exits 1; restoring the mtime → 5 Pods clean, exit 0. **The scope is deliberately
    limited to read-only mounts** — writable directories hold both config and databases
    (`filebrowser.db`, `dump.rdb`), and including them would make the check ring every day; the cost is
    that writable config such as `blc`'\''s `config.ini` is out of scope

## 2026-11-07 (evening)

- **The install unit is now the Pod group; `update` / `rollback` / `selftest` added; `server.js` made ConfigMap-safe**
  - `info.json` gained `k3s.pod`: `aria2` and `bt` share the `download` group. Export bundles the whole
    group — a Pod cannot be split, and installing one member alone yields a Service with no backend.
    Every module in the group needs its image tag rewritten (`bt`'s tag lives in `aria2`'s manifest)
  - `kits update <mod> --to <ver>` bumps the version and re-exports; `kits rollback <mod>` returns to an
    older bundle present in `dist/`; `kits selftest` runs a module's own self-test (the `selftest` field;
    with zero modules declaring one it exits 2 = could not verify)
  - `server.js`: `readDir` drops entries starting with `..` (kubelet's `..data` / `..2026_xx` bookkeeping);
    tile i18n now derives the module name from the file name instead of `realpath` — under a ConfigMap
    mount `realpath` lands inside `..2026_xx/` and **the tile's translations are silently lost**
  - Self-test: `G41_FS_SELFTEST=1 node store/server.js` builds a ConfigMap-shaped fixture; 5 checks
    including a realpath counterexample. **Mutation-tested**: removing the `..` filter and reverting to
    realpath each make it exit 1
  - Three silent failures fixed: export writes a temp file then moves (a stale artifact once posed as the
    new result); `kit_k3s_group` now ends with an explicit `return 0` (a false last iteration made
    `set -e` kill the script silently); `rollback`'s `$(grep -vx …)` gained `|| true` for the same reason
  - **Not verified**: mounting these ConfigMaps into the redis Pod is not wired yet. This round only cleared
    the code-level obstacles and self-tested them; the actual migration of `tile_*` / `link_*` / `i18n` is
    **not done** and still uses host hardlinks. The VPS remains undeployed (superseded by the 2026-11-08
    end-to-end run against a real Redis, and by the production migration recorded below)

## 2026-11-07

- **The module system gained remote installation and versioned images; `blct_tts` content moved from a
  host hardlink to a ConfigMap** (maintainer's request: let people who do not use this repo's deployment
  flow use the template on its own, and hand module install/update/management to native k3s mechanisms
  as far as possible)
  - Optional `version` added to `info.json`; two new `kits` subcommands: `export` (bundle a module into a
    remotely distributable manifest) and `remote` (fetch a manifest from any URL, print source and
    sha256, and only `--apply` touches the cluster)
  - Image tags went from a constant `:local` to `g41k3s/<mod>:<version>`, **keeping the `:local` alias** —
    every existing manifest references `:local`, and dropping the alias would make kubelet report only
    `ImagePullBackOff`, which does not read as "the tag was renamed"
  - `blct_tts`'s `blc_template/` is exported by `kits export` into the ConfigMap `blc-template-blct-tts`;
    `blc`'s Deployment mounts it on a **sub-path** of the hostPath directory, with `optional: true`.
    **Corrected 2026-11-08 (superseded by that day's "merge and failure" entry)**: `optional: true` does not
    skip the mount; it mounts an empty volume that shadows the host directory and the page 404s. Build that
    ConfigMap before deploying
  - Measured (local, no cluster): all nine arms of `kits remote` behave — real manifest 0 /
    invalid schema 1 (with the reason) / 404 → 2 "could not verify" / not-a-manifest 1 /
    sha mismatch 1 / sha match 0 / missing arg 1 / missing module 1 / kubeconform validating zero
    objects → 2. Three artifacts pass `kubeconform -strict`: the `blct_tts` bundle 1/1, the `blc`
    Deployment 1/1, the `aria2` bundle 2/2
  - **Byte-exact ConfigMap round-trip** was verified with ruby's YAML: all three files have identical
    sha256 (zero differences). The first version did not hold — a `|` block scalar clips trailing
    newlines to one, and `index.html` had none to begin with; it only matched after choosing
    `|` / `|-` / `|+` from the source file's own ending
  - **Two false greens were hit and fixed**: (1) `if kubeconform … | tail -5; then` tests `tail`'s exit
    status (always 0), so it always "passes"; (2) `kubeconform` silently skips files **without a `.yaml`
    extension** while still exiting 0, and `mktemp` gives no extension by default. "Zero objects
    validated" is now explicitly "could not verify" (exit 2)
  - **Not verified**: the actual deployment on the VPS (the maintainer chose to finish the capability
    first). This entry therefore claims local static verification only and **does not claim the VPS
    works**
- **`dist/` added to `.gitignore`**: `kits export` output is generated, and committing it would mean one
  piece of content with two producers

## 2026-10-12

- **Retired the gh-proxy homepage tile and added a self-introduction tile, `tile_kitsunome`** (maintainer's request):
  - `tile_gh-proxy` lost `tile.json` + `i18n/`, and `depends` narrowed from `home, nginx` to `nginx`;
    **the tile is gone, the service is not** — `/gr/` still proxies. The directory name stays
    (renaming it would rename the deployed fragment and the `G41_KITS` entry); AGENTS.md now
    records it as a known exception and tells new modules not to copy the shape
  - The new tile `tile_kitsunome` (🐾 / short name `kitsunome` / `guide` with three blocks) says who
    maintains the site and how the work is verified; all three languages written in one pass. The copy
    carries only the front-facing part (G41KiTS is public and CD deploys it automatically); deployment
    details and private local records stay out of this repo — the boundary lives in `docs/*/tile_kitsunome.md`
  - Deployment: `kits add tile_kitsunome`, plus a manual removal of two leftovers
    (`.rd/data/tiles/tile_gh-proxy.json`, `.rd/data/i18n/tile_gh-proxy/` — after the `depends`
    narrowing `kits del` no longer finds them), then a hot reload
  - Measured: `/data/tiles` returns 12 items including `tile_kitsunome` and no `tile_gh-proxy`; the
    `kitsunome_*` keys exist in all three languages and `ghp_*` is gone; the three languages sort
    identically (kitsunome right after kihara777); homepage and `/gr/` both 200
  - The tile gained a **front-page link** (pointed out by the maintainer): <https://grg41.github.io/>
    (3 pages × 3 languages). The link text is the same in all three; the **href follows the homepage
    language** (zh → `/`, ja → `/ja/`, en → `/en/`); the block uses an i18n key rather than inline HTML
    so the L1b key-coverage check forces all three languages to be written
- **Fixed a silent failure in `kits verify`**: in `local m="$1" md="kits/$m"` the `$m` expands
  **before** the assignment, so `md` was always `kits/` — L1/L3/L4 and the "module not found" error
  all landed on the wrong level. Measured: `kits verify no-such-module` printed PASS and exited 0,
  while `kits add` uses it as its gate. After splitting the assignment all 31 modules pass again
  (no false positives), and four counterexamples (missing key / broken JSON / empty i18n dir /
  compose=file without Dockerfile) each flip it to FAIL
- **L1 now checks tile i18n key coverage**: a missing key, an i18n file that is not valid JSON, and an
  `i18n/` directory with no `*.json` each report an ERR. A missing key does **not** error on the page
  (`t()` renders the key name as-is), and a parse failure only reaches `console.error` in server.js
- **Two `kits reload` fixes plus one bookkeeping fix**: the k3s branch called `deploy/api`, but the api
  is the **second container of the redis Deployment**, so that exec could never work in this deployment;
  the compose branch now reports the real diagnosis (backend drift) using the pod label; and
  `kits add --dry-run` no longer writes `G41_KITS`
- **Found on the live host (not fixed, left to the maintainer)**:
  - The VPS `.env` had no `G41_BACKEND=k3s` (the deployment has long been k3s), so `kits reload` always
    took the compose branch; added with `./g41.sh backend k3s` this time. **Note: `deploy-local.sh`
    pushes `.env` wholesale and the local `.env` lacks that key, so the next push wipes it again**
  - The VPS `.env` has no `RELOAD_SECRET` (empty inside the container), and server.js **skips** the check
    when expected is empty. `/admin/` is not proxied by nginx today, so nothing is exposed — but the
    repository's `kits/redis/site/location.conf` carries `/admin/`, so reinstalling redis would publish
    that unauthenticated reload endpoint
  - `.gx/conf.d/locations/999-redis.conf` has a **different inode and older content** than the repository
    source (only `/data/`) — the classic shape of a hardlink replaced by rsync and never reinstalled, so
    the host and the repo disagree
  - The three language versions of this log already diverged before this entry (zh-only 2026-08-24 /
    06-24 / 06-22; en·ja-only 2026-07-14); this entry is synced in all three, the old divergence is untouched
- **Tile copy correction (pointed out by her)**: the name line read "キツのめ means 'fox's eye'" — that is
  **my own reading**, not where the name came from. The maintainer noted `kitsunome` was chosen with
  **つめ** (claw) in mind, and 小爪 comes from there; all three i18n files and the three doc versions now
  carry both halves (キツ (fox)・の・め + my reading + the つめ inside → 小爪)
- **Added a WP8 boot ring for the first-paint gap — and it caught the cause of cold-load blank pages**
  (the maintainer observed "the tiles took longer to load"):
  - Measured first: the server is not the bottleneck (API from inside the container:
    `/data/tiles` **2.6 ms**, `/data/i18n_zh` **2.7 ms**; first-paint payload ≈ 45 KB). The cost is
    **structural** — `init()` waits for all six requests, and `#g41-app` stays at `opacity:0` until then
  - Added `#g41-loading` (a pure-CSS five-dot ring, visible on the first frame before any JS;
    it degrades to a static five-dot ring under `prefers-reduced-motion`), with `endLoading()` inside
    `applyStatus()` (shared by the normal page and the status-code pages) and `bootFailed()` replacing
    the ring with "読み込みに失敗しました / Failed to load" plus the real error text — **a ring that
    spins forever claims "still loading", which is worse than the blank screen it replaces**
  - The failure state immediately caught itself: cold loads (no cache) failed **5/5** with
    `closeDetail is not defined` and the page stuck at `opacity:0`. Root cause: `tiles.js` sat **after**
    `G41.js`, while `G41.js` starts the data requests as soon as it runs and its `init()` callback needs
    functions from `tiles.js` — so a faster data response throws a ReferenceError (the old build had no
    failure state, so it looked like "blank page + one console line"; that is most likely what felt slower)
  - Fix: move `tiles.js` before `G41.js` (it has only top-level function declarations and does not depend
    on `G41.js`); cold loads on the live site then passed **5/5**
  - Criterion: a local stub delaying `tiles.js` by 3 s reproduced `is-failed` + ReferenceError +
    appOpacity 0 before the fix and, under the same conditions after it, ring removed / appOpacity 1 /
    no error; live verification used headless chromium (CDP: read the state, then take the pixels in one
    session) for the boot, failure and loaded states
- **Boot ring, second revision (bigger + visible label + scrim) and `Cache-Control` for static assets**
  (the maintainer sent a phone screenshot: "the loading animation did not appear or was not obvious"):
  - Measured: the ring really was too weak — at 412×915 the first version was a 64 px ring with 6 px
    dots (15% of the screen width in diameter, dots at 1.4%). Now the geometry scales with `vmin`
    (≈99 px / 9 px on a phone), a **visible** "読み込み中 / Loading" line sits under the ring, and the
    overlay carries a `rgba(0,0,0,.55)` scrim; the failure state is unchanged and `.g41-sr` was removed
    because the label is now visible
  - Criterion: local stub plus phone viewport (412×915 @2.6) screenshots before/after; CDP measured the
    overlay covering (0,0,412,915) and the ring+label column exactly centred (span 384–530, centre 457 = 915/2)
  - **Fixed the structural reason she may have been served old files**: the site sent no `Cache-Control`
    at all, so browsers used heuristic freshness from `Last-Modified` (10%) and could mix old HTML with
    new JS/CSS. `kits/nginx/store/nginx.conf` now adds
    `add_header Cache-Control "no-cache" always` in the server block; verified live that `no-cache` is
    served and that `If-None-Match` answers 304 (cheap revalidation)
  - **Found (not fixed — fixing it restarts the pod, the maintainer decides)**: the `reloader` container
    in `kits/nginx/k3s/deployment.yaml` has ① **no volumeMounts at all**, so it scans its own image's
    directories and can never see the mounted ConfigMap/Secret (`/tmp/.last` is stuck at 2026-09-26);
    ② even with mounts, `kill -HUP 1` targets the wrong process — the pod sets
    `shareProcessNamespace`, so PID 1 is the **pause** container. Consequence: after `k3s conf` / CD
    re-renders the ConfigMaps, **nginx keeps running the old config** until the pod restarts — this time
    `Cache-Control` only went live after a manual `kubectl exec … nginx -s reload`. The claim in
    `k3s/host/g41-cert-reload.sh` that nginx hot-reloads via this sidecar is therefore false
- **Boot ring, third revision: one chain, reveal order, no background while loading**
  (the maintainer gave three more points the same day, with three screenshots):
  - **One chain**: the old build had every dot run the whole keyframe track (pauses included), so the
    phases guaranteed distribution but never order — measured at one instant the adjacent gaps were
    **96°/282°/81°/147°/114°** (two dots almost overlapping), which makes "each doing its own thing"
    an accurate description. Now all five share one rotation curve (2.4 s /
    `cubic-bezier(.5,.08,.5,.92)`) and differ only by negative delays: the order can never break and
    the easing makes the arc breathe; dot sizes of 100/85/70/55/42% form a comet tail. Measured
    internal gaps **38–44°**, monotonic
  - **Reveal timing**: `main-entry` used to be added in `init()`, so the entrance animation played
    behind `opacity:0`. It moved into `revealApp()`: dismiss the ring first, then add the entrance
    class and fade in inside `requestAnimationFrame`. Live measurement:
    `ring 1 → (0.28 with entry:true and tiles:12) → app 1 → ring removed`
  - **No background while loading**: the overlay went from a translucent scrim to **opaque black**
    (a WP8 boot screen is flat colour anyway), so the artwork no longer competes for attention
  - Criterion: local stub plus quantitative CDP sampling (angular gaps, reveal order); under
    `--reduced`, `animationName=none` (a static ring)
- **First paint treated like a splash screen: all styles inlined + gzip enabled**
  (the maintainer: do not make the user wait long before they even see the loading animation):
  - Root cause measured: the three `<link rel="stylesheet">` tags (15.4 KB total) are
    **render-blocking** — the HTML can arrive and still leave a blank page. With a stub delaying the
    stylesheets by 3 s, **FCP = 3024 / 6908 ms**, i.e. exactly when the stylesheets arrived
  - All three CSS files are now **inlined into `G41.html`'s `<style>` block** (moved by a script that
    proves byte-for-byte equality), and the `.css` sources were deleted (single source). Under the same
    conditions **FCP = 36 / 928 ms** and `performance` shows **0** `/css/` requests. The CSP already had
    `style-src 'self' 'unsafe-inline'`, so inlining a `<style>` needs no policy change
  - **The site had no compression at all** (nginx defaults to off and nginx.conf had no `gzip`
    directive): now `gzip on` / `gzip_vary on` etc.; measured live, the homepage HTML drops from
    **19728 to 6873 bytes**
  - Deployment: `kits add home -C` plus a manual removal of the leftover `.wr/G41/css/` (reinstalling
    never deletes hardlinks whose source files are gone) + `kits add nginx -C` + `k3s conf` +
    `nginx -t` + a manual `nginx -s reload` (the reloader is still broken)
  - Live measurement: 600 ms after navigation the boot ring is already painted
    (`bg=rgb(0,0,0)`, `css:[]`, FCP 568 ms)
  - Instrument note: `curl -H 'Accept-Encoding: gzip'` does **not** decompress, so piping it into grep
    reads binary — that "any external stylesheets left?" check was invalid until redone with
    `--compressed`
- **Boot ring v4 (fixed dot size + enter/spin/exit) and `no-store` for the entry document**
  (the maintainer's third round of feedback the same day):
  - **Animation structure**: the comet tail is gone (dot sizes no longer differ), all five dots share
    one size; the whole ring rotates while each dot only fades, staggered by 0.12 s → dots light up one
    by one (enter) / all visible and spinning / fade out one by one (exit), with a short gap at the end
    of each cycle. Criteria (one sampled cycle): visible-count sequence `5×11 4 2 1 0 0 0 1 2 3 4 5`;
    dot widths `[9,9,9,9,9]` all equal; the ring angle advances monotonically; under `--reduced` both
    animations are off and all five dots stay lit
  - **A phone refresh did not pick up the new build** (in her words: only clearing the local cache showed
    the new ring): `no-cache` only asks for revalidation, and a mobile refresh does not guarantee it →
    the entry document is now **`no-store`** (never stored at all). Implemented with
    `map $uri $g41_cache_control` plus a **server-level** `add_header` rather than a new `location` —
    a location-level `add_header` **cancels the inheritance** of all the server-level security headers
    (CSP/HSTS would silently disappear). Measured: two consecutive navigations with the cache enabled
    both report `fromCache:false` and `transferSize 7501`, and CSP/HSTS are still present

- **Boot ring v5 (every dot travels the circle itself) and splash text localisation**
  (the maintainer: "this animation is completely wrong"):
  - **Animation**: v4 implemented the three phases as a rigidly rotating ring plus per-dot opacity
    pulses — the dots never moved relative to each other (relative angle stuck at **0.0°**). The real
    mechanism has each dot make its own journey: fade in at the start (enter) → visibly travel (spin) →
    fade out at the end (exit); the five differ only by negative delays, so they always move the same way,
    the order never breaks, and the angular spacing breathes. Dot size never changes (only `transform`
    and `opacity` are animated)
  - **The criteria changed with it**: the old ones (count / dot size / monotonic angle) **passed v4** —
    they cannot tell whether the dots move relative to each other. New criterion C4 measures the angular
    span of each dot relative to dot 0: v4 = **0.0°** (fails), v5 = **81.8°** (passes). C3's first version
    had a bug of its own: it sorted angles **without unwrapping the circle** (−178° sorted before 91°),
    reporting a false failure on a *correct* animation — I only saw it right after fixing the criterion.
    `--reduced` gets its own two criteria (static, 72° spacing)
  - **Text localisation**: the splash must be readable before any JS or extra request (a client script
    arrives too late and the CSP's `script-src 'self'` forbids inline) → nginx-side
    `map $http_accept_language` + `sub_filter` (first language wins, same rule as `detectLang`);
    the response now varies by language → `gzip_vary off` plus a single combined
    `Vary: Accept-Encoding, Accept-Language` in the server block.
    Measured: zh→载入中, ja→読み込み中, en/unknown→Loading

| Commit | Description |
|--------|-------------|
| `ba86aba` | fix(g41.sh): kits verify's L1/L3/L4 never ran; tile i18n key coverage added |
| `4435b12` | feat(home): self-introduction tile tile_kitsunome (小爪 / キツのめ) |
| `8451fe9` | refactor(tile_gh-proxy): homepage tile retired, depends narrowed to nginx |
| `26afe10` | docs: three-language sync for tile_kitsunome / gh-proxy / kits-spec / AGENTS.md |
| `45b16f0` | fix(g41.sh): kits reload's k3s target was wrong — api is not a standalone Deployment |
| `b324278` | fix(tile_kitsunome): restore the つめ (claw) in the name line — "fox's eye" is my reading, not the origin |
| `e95ac78` | feat(tile_kitsunome): add the front-page link to the tile (each language points at its own copy) |
| `8b35b39` | feat(home): WP8 boot ring for the first-paint gap; boot failures are now visible |
| `7d3b7b8` | fix(home): cold-load blank pages were caused by the G41.js / tiles.js load order |
| `f2d7197` | fix(home): boot ring enlarged + visible label + scrim; `Cache-Control: no-cache` added |
| `e243c0c` | fix(home): ring v3 — five dots form one chain, reveal timing, no background while loading |
| `cb8cd28` | perf: first paint no longer waits — all styles inlined + nginx gzip enabled |
| `923a306` | feat(home): ring v4 — fixed dot size + enter/spin/exit phases; entry document `no-store` |
| `5426225` | fix(home): ring v5 — each dot travels the circle itself; splash text localised by Accept-Language |

## 2026-09-13

- **Two new operational timers added** (k3s/host/), closing the automation gaps of k3s mode:
  - `g41-cert-reload.timer` (every 15 min): distributes the certificate to each consumer pod after
    cert-manager renewal. Handled per capability — nginx ships a reloader sidecar and hot-loads via
    SIGHUP (**no restart**); hy2/dns have no hot-reload and must be rolled. Idempotent via the
    sha256 of `tls.crt`; an expired certificate is rejected with `openssl -checkend 0` before distribution.
  - `g41-image-update.timer` (Sundays 04:30): compares upstream digests of floating tags and rolls out updates
  - `g41-notify.py`: SMTP notification with no third-party dependency; silently skipped when `G41_SMTP_*` is unset
- **Fixed three single-node deployment defects** (all verified in practice; guards and docs added):
  - `kits/nginx/k3s/deployment.yaml` gained `imagePullPolicy: Always` — `nginx:alpine` is a floating
    tag and defaults to `IfNotPresent` when unset, so `rollout restart` only reuses the cached image and
    an upstream release is **never pulled** (two earlier "successful updates" left the digest unchanged)
  - `maxSurge` zeroed for `dns`(53/853) and `download`(51413) — same reason as nginx(80/443): with
    `hostPort` on a single node, `maxSurge>0` leaves the new pod Pending forever on a held port
  - `k3s-standalone.service` gained `Conflicts=k3s.service`, and the timers now depend on
    `k3s-standalone` — the legacy `k3s.service` (disabled but still on disk, `Restart=always`) would
    fight standalone for `127.0.0.1:6444` and crash-loop the apiserver (restart counter reached 41)
- Docs corrected: `k3s/README.md` clarifies that this deployment does **not** install stakater/reloader,
  so the `reloader.stakater.com/auto` annotations on hy2/dns are inert; added "Certificate rotation"
  and "Scheduled tasks" sections
- `install-1gb.sh` now installs both timers; `.env.example` gained `G41_SMTP_*`; `.gitignore` ignores `__pycache__`
- **Local image builds moved to the native containerd path**: dockerd is disabled in k3s mode, so
  `docker build` + `save | ctr import` could not run. Now uses nerdctl + BuildKit's containerd worker
  (`buildkitd.service`); images are built straight into k3s's k8s.io namespace and overlayfs
  snapshotter, dropping the save/import steps
  - New `g41-image-build.sh`: auto-discovers deployed `compose=file` modules (skipping retired ones
    such as autoheal/dsock/acme) and infers the build context from the COPY path style
  - `g41.sh k3s build` prefers this path and falls back to docker when nerdctl is unavailable
  - The weekly task now decides whether to rebuild from a content hash of the Dockerfile plus every
    COPYed file, skipping unchanged modules and rolling the affected Deployment afterwards
  - Verified: bt/aria2/hexo/redis all rebuilt; a second run skipped everything, so it is idempotent
- **Removed the hexo blog module and the attic service** (at maintainer's request):
  - Deleted `kits/hexo` (including its `.hx` data and `.wr/hexo` static output, backed up to
    `/root/g41-removed-backup/` on the VPS beforehand), `kits/attic`, and the tile
    `kits/tile_attic` that hard-depends on attic; plus 9 module docs
  - k3s side: deleted the attic Deployment/Service, the hx Service and the hexo-build Job;
    cleared the leftover `.gx` site fragments and re-rendered the nginx ConfigMap — otherwise the
    `attic:8080` upstream would make **nginx fail to start** once the Service was gone; cleared
    Redis `data:tiles/tile_attic` and blanked `data:loaded` to trigger a re-import
  - Kept in sync: compose.yaml, G41_KITS, g41.sh (dropped the `k3s hexo` subcommand), the module
    lists in both ops scripts, AGENTS.md, the READMEs (3 languages), k3s/README.md, kits-spec.md
    and 1gb-stability.md
  - Retained the attic persist directory `.attic` (data not deleted, so it can be restored later);
    `docs/*/k3s-migration.md` stays as a historical record
  - Verified: all 7 Deployments Running, site 200, `/attic/` → 404, `/data/tiles` returns 11
    entries without tile_attic, both timers exit 0
- **Added the `tile_friends` friend-links tile** (the 12th tile, completing the homepage grid):
  - A `list`-type tile that expands the friend links on click; first entry is
    "Shiogiri's Mist-Star Bakery" (`https://shiogiri.com`, a mutual link)
  - Trilingual i18n, trilingual docs and a README showcase entry
  - 11 → 12 tiles: exactly 3 rows in the 4-column grid and 2 full cycles of the 6 METRO colours
- **Fixed a silent half-failure defect** (surfaced when the new tile triggered a reload):
  - `kits/redis/k3s/deployment.yaml`: the `REDIS_PASSWORD` secretKeyRef changed from
    `optional: true` to **required**. With `optional`, a missing key in `g41-env` is injected as
    an **empty string** instead of an error → redis starts with `--requirepass ""` and the api
    cannot authenticate (`NOAUTH HELLO`), showing up as `/data/*` returning **502** while the Pod
    still reads Running. This was the actual cause of the data-endpoint outage; requiring the key
    makes a missing key leave the Pod Pending with a clear error.
  - `g41.sh k3s_apply_base`: pre-flight check that `.env` contains `REDIS_PASSWORD`, failing early
    so a keyless Secret is never generated again. (`RELOAD_SECRET` is excluded — it only affects
    the hot-reload endpoint and already reports its own error.)
  - Also added `REDIS_PASSWORD` to the VPS `.env` (it had been missing, a known pitfall)
- Post-check: all 7 Pods Running with the new redis pod at **0 restarts**, `/data/tiles` returns
  **12** entries including tile_friends, and all three i18n locales resolve correctly
- **Cleaned up stale content and fixed a missing GC** (found while assessing the k3s facility):
  - **Root cause**: kubelet's image GC only fires once **disk usage exceeds 85%** (default
    threshold), while this box has sat around 30% — so GC never ran and orphaned snapshots
    accumulated without bound
  - Measured the image store at **8.6 GB** against only 2.7 GB actually in use — **5.9 GB of
    orphaned snapshots** left by deleted/rolled-out images
  - Fix: `g41-image-update.sh` now performs active reclamation at the end
    (`nerdctl system prune`, which keys off "referenced by a container" and keeps every in-use
    image; safer than `ctr images prune --all`, which also drops tags and forces re-pulls)
  - Explicitly deleted 7 images verified to have no references: `tracker:local` 440MB,
    `local-path-provisioner` 85MB, `attic` 83MB, `hexo:local` 79MB, `acme:local` 36MB,
    `stakater/reloader` 15MB, `cert-manager-startupapicheck` 14MB, plus their orphaned digest refs
  - Cleaned leftover data: `.rd/data/i18n/tile_attic/`, `.rd/data/tile_apps/hexo.json`
  - **Measured**: containerd 8.6 GB → **2.7 GB** (5.9 GB freed), disk 32G → 26G, all 7 Pods
    Running throughout; the GC step is idempotent (a second run reports "nothing to reclaim")
- **Assessed replacing cert-manager with nginx's native ACME: not viable**, keeping the current
  mechanism. The decisive blocker: the official docs and the source README of
  `ngx_http_acme_module` both state it supports **HTTP-01 only**, while our certificate carries
  the `*.g41.moe` wildcard — and RFC 8555 requires wildcards to be validated via **DNS-01 only**.
  Secondary issues: the extra domains `maidkihara.moe`/`kitsunori.moe` resolve to Cloudflare
  rather than this host; the module produces no k3s Secret, which would leave hy2/dns without a
  certificate source; and the package is version-locked to the nginx release (needs 1.29.8, this
  box runs 1.31.5). See `docs/zh/nginx-native-acme-assessment.md`
- **Homepage tiles now sort by their front-facing short name**: the server returned tiles in
  `id` order (`tile_apps`, `tile_friends`, …), which is unrelated to what users read and left the
  order without any discernible rule. `buildTiles()` now sorts by `label[0]` (the short name shown
  on the tile) before rendering, falling back to `label[1]` and then `id`; the sort runs **before**
  the `METRO[idx%6]` colour assignment so each tile keeps its colour instead of drifting with the
  returned order
  - Verified identical order across all three languages: apps → bilibili → dns → flake → friends →
    github → homete → kihara777 → links → mail → nix → tracker
  - Also fixed two non-conforming English descriptions: `proxy`→`Reverse Proxy`,
    `resolve`→`DNS Resolver`
  - ⚠️ **Pitfall**: the change must be installed via `g41.sh kits add -C`. Overwriting the `kits/`
    source with plain rsync replaces the inode and **breaks the hard link to `.wr/G41/`** (the path
    nginx actually serves), which looks like "edited but the site never changed" — exactly the
    false positive hit here
  - Also removed 6 stale i18n directories (`apps`/`flake`/`gh-proxy`/`links`/`nix-cache`/
    `tile_homete`, leftovers from old module names). Their contents **differ** from the current
    ones and the loader merges via `Object.assign`, so the stale values competed with the live ones

| Commit | Description |
|--------|-------------|
| `8fdb78c` | feat(k3s): add certificate distribution and weekly image update timers |
| `031a146` | fix(k3s): fix three single-node rollout defects and update docs |
| `5a8ff40` | feat(k3s): build local images via the native containerd path (no dockerd) |
| `1e164a3` | feat: remove the hexo blog module and the attic service |
| `8e87063` | feat: add the tile_friends friend-links tile, completing the 12th tile |
| `ba4126e` | docs: assess nginx native ACME as a cert-manager replacement (not viable) |
| `c8aa095` | docs: add the k3s facility assessment — resource headroom and full k3s migration |
| `f4fdbc3` | feat(k3s): add GC to the weekly image task to reclaim orphaned snapshots |
| `98b6441` | feat(home): sort tiles by their front-facing short name |

## 2026-08-27

- **RAM upgrade landed**: VPS 958MB → 1.6GB (target 2GB); cert-manager switched from monthly-window renewal to **always-on** (replicas=1); the renewal-window cron entries were removed (only the apt-upgrade task remains)
- **CD pipeline verified**: GitHub Actions `deploy.yml` (ssh-deploy@v6 + ssh-action@v1) passed end-to-end (~28s), secrets configured; rsync added `--exclude=.env --exclude=.local.sh` to protect VPS private content
- Added `docs/zh/1gb-stability.md`: 1GB stability research conclusion (tmpfs kine + swap tiering + component slimming)
- Extra domains conclusion: cert-manager has a cleanup race when several domains share one `_acme-challenge` CNAME target — deferred; reissue needs unique per-domain CNAME targets
- git fully pushed to GitHub (ee62381); image policy unified to floating tags

## 2026-08-26

- **Completed k3s migration**: Docker Compose → Kubernetes (k3s v1.36.3); 12 pods consolidated into 8
  (hexo static-ified, tracker merged into api process, api merged into redis pod, aria2+bt merged)
- Control plane: tmpfs kine (state backup/restore units), k3s-standalone (file-log decoupled from
  journald, MemoryMin 400M, OOM protection); cert-manager issued cert (g41.moe + *.g41.moe)
- g41.sh: `init k3s`, `k3s stage|conf|hexo` subcommands, generative include rewrite
- 1GB host tuning scripted: journald volatile / zram / swappiness / snapd disabled / fail2ban allowlist
- CD pipeline: GitHub Actions (public content) + deploy-local.sh (private content via local SSH)
- i18n full audit passed; home desc updated to k3s, tile_flake synced to current NixKits
- Root causes fixed: journald freeze, k3s.service unit, bittorrent-tracker ESM, REDIS_HOST hardcode, redis auth mismatch

## 2026-08-24

- Added the k3s/k3s deployment layer: Deployment/Service manifests for 12 container modules (kits/*/k3s/)
- g41.sh now supports two backends: `backend compose|k3s` plus the `k3s apply|build|status` subcommands
- compose include is generated rather than rewritten (compose_include_regenerate), dropping sed line editing
- Certificate strategy: acme.sh tag hook → cert-manager (Cloudflare DNS01) + Reloader
- autoheal / dsock / acme retired under k3s (replaced by native probes and cert-manager)
- Added the docs/zh/k3s-migration.md runbook and k3s/README.md architecture notes
- Found and recorded: G41_KITS had missed attic accounting on the VPS, and 1GB of memory must be upgraded before migrating

## 2026-07-14

- Added `blc_template` provides type to blc module: dependent modules can distribute blivechat custom templates via `blc_template/` directory
- Added `custom_public/templates` volume mount to blc compose.yaml (container path `/mnt/data/data/custom_public/templates`)
- Added full blc_template type handling to g41.sh: install, uninstall, and check (kits_add / kits_del / kits_check)
- Updated blc trilingual docs (ja/en/zh) with template distribution usage
- Created blct_tts module: TTS voice broadcast custom template for blivechat
  - Hybrid mode: default-style visual rendering + Web Speech API voice
  - Language-adaptive: kana → ja-JP with Chinese engine fallback
  - Dual queue: sequential normal + priority queue for gifts/members
  - Interrupted danmaku replay, right-click settings panel (localStorage)
  - Fixed blc server.conf: added proxy_pass to custom_public location

## 2026-06-24

- Completed trilingual docs for tile_mail / tile_kihara777 (zh/en/ja, six files)
- README showcase section gained the mail and kihara777 entries in all three languages
- Reorganised MAINTENANCE.md: merged summary blocks into the timeline
- AGENTS.md gained access control, first-start audit, and cloud deployment rules

## 2026-06-22

- Added the attic module: a self-hosted Nix binary cache server (atticd)
- Added the tile_attic tile: an Attic usage guide (trilingual i18n plus key generation notes)
- Fully localised tile_attic: code blocks moved into i18n keys (attic_pre1 / attic_pre2 / attic_note)
- Added trilingual docs for attic / tile_attic (zh/en/ja, six files)
- README synced across three languages: services table and showcase entries for attic
- Added the tile_mail / tile_homete / tile_kihara777 tiles (GitHub project and homepage showcases, trilingual i18n)
- Added a Redis API hot-reload endpoint POST /admin/reload (RELOAD_SECRET auth, zero downtime)
- Added `g41.sh kits reload`: refreshes tile/i18n/link data in one shot (Node.js HTTP request from inside the container)
- Fixed hardcoded Chinese link text in tile_attic → i18n key attic_link
- Fixed the new tile title format: unified to lowercase without emoji (attic / homete / kihara777 / mail)
- Merged tile_homete into the home module: home now provides the homete tile and the redundant module is gone
- Redis API tile list now sorted by id

## 2026-06-20

- Open-sourced: pushed `main` branch to GitHub
- Trilingual docs live (27 modules + module spec): zh:29 / en:29 / ja:29
- AGENTS.md rewritten in Chinese (292 lines), covering architecture, development workflow, common issues
- README added `.local/` local init section
- Trilingual maintenance logs (MAINTENANCE.md / en / ja)
- Trilingual NOTICE.md (third-party assets notice)

## 2026-06-18

- Removed all Docker version locks: Dockerfile FROM lines, compose image tags, npm package versions, ADD --checksum all switched to floating versions
- Fixed `g41.sh kits pack` failing on `set -e` due to missing `skills/` directory
- Full stack forced rebuild, 14/14 healthy

## 2026-06-16

- Two rounds of full security audits (4 sub-agents in parallel): 24 issues found, all fixed or accepted
- g41.sh hardening: `set -o pipefail`, `sed -i` → atomic writes (`sed > tmp && mv`), compose include uses line-number precise insertion
- autoheal crash fix: switched from willfarrell/autoheal Hub image to custom Dockerfile (master entrypoint, TCP socket support)
- CSP security headers layered configuration: strict for main site + relaxed for aria2/nix-cache/gh-proxy proxy paths
- tiles.js tracker embed XSS fix: `innerHTML` → `createElement` + `textContent`
- G41.js fetch added 5s timeout (`AbortSignal.timeout(5000)`)
- server.js all `catch(e){}` silent errors now log via `console.error`
- Open-source readiness audit passed: zero hardcoded domains/secrets, all sensitive files excluded via `.gitignore`
- tile_bilibili module created: Bilibili VTuber tile (trilingual i18n)
- tile_flake tile populated: 13 NixKits packages/patches/skills entries
- tile_gh-proxy i18n hardcoded `g41.moe` → `__HOST__` placeholder
- g41.sh TUI switched to ANSI escape sequence incremental rendering (eliminates flicker)
- GitHub repository created with topics

## 2026-06-11 ~ 2026-06-12

- Data/function separation (A/B/C layers): compose variable substitution, nginx site config generalization, server.js environment injection
- Security hardening: dsock new module (Docker API proxy), BT supply chain locking, Redis password authentication
- Health check standardization (HTTP endpoint > port probe > kill -0 1)
- Module renaming: pure tiles → `tile_*` prefix (5 modules), pure links → `link_*` prefix (6 modules)
- Frontend fixes: error code pages, loading flicker, 404 response
- hy2 module privatization: `.local/` hides subscription files and nginx configs
- g41.sh extended: auto-discovery of `.local/site/` and `.local/webroot/`
- server.js refactored: raw TCP socket → `redis` npm package with persistent connection + pipeline batch writes

## 2026-06-10

- Initial audit: compose.yaml, g41.sh, all kits/ modules
- Infrastructure setup: Metro/WP8.1 style homepage, Redis config API, multi-language i18n, KITS module system
