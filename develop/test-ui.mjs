#!/usr/bin/env node
// 需要 playwright-core 和 Chromium；可用 NODE_PATH 指向已有的 node_modules。
// CHROMIUM=$(command -v chromium) node develop/test-ui.mjs [--public-data]
// 默认全离线。--public-data 另用 curl 只读两份公开 JSON；页面始终取工作树，不部署。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright-core')
const home = fileURLToPath(new URL('../kits/home/', import.meta.url))
const origin = 'https://g41.test'
const headers = { 'Content-Security-Policy': "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; style-src 'self' 'unsafe-inline'" }
const generatedAt = '2026-01-01T00:00:00Z'
let metrics = { generatedAt, load1: 1.25, load5: 2, load15: 1, uptimeSec: 3600,
  cpuCount: 4, cpuUsage: 12.5, memUsed: 2 ** 30, memTotal: 2 ** 31, memAvailable: 2 ** 30, memFree: 2 ** 30,
  swapTotal: 0, swapFree: 0, swapUsed: 0, diskFree: null, diskTotal: null, diskUsed: null,
  netRxBytes: 123456789, netTxBytes: 987654321, apiUptimeSec: 1800, apiRssBytes: 64 * 2 ** 20,
  redisDbsize: 39, redisUsedMemory: 2 ** 20 }
let snapshot = { generatedAt, clusterReadable: true, modules: [
  { name: 'demo', phase: 'Ready', state: 'enabled', message: '' },
  { name: 'long_module_name', phase: 'MissingLocal', state: 'enabled', message: 'long-module-name: MissingLocal（local: config.ini）' },
  { name: 'home', phase: null, state: 'disabled', message: '' },
  { name: 'bad', phase: 'Unknown', state: 'enabled', message: 'bad: Unknown' }
] }
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
try {
  const page = await browser.newPage({ viewport: {width: 320, height: 568}, locale: 'zh-CN' })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  let tilesGate = null
  let releaseTiles = null
  const holdTiles = () => { tilesGate = new Promise(resolve => { releaseTiles = resolve }) }
  const letTilesGo = () => { if (releaseTiles) { releaseTiles(); releaseTiles = null; tilesGate = null } }
  await page.route('**/*', async route => {
    const u = new URL(route.request().url()), p = u.pathname
    if (u.origin !== origin || route.request().method() !== 'GET') return route.abort()
    if (p === '/data/metrics') return route.fulfill({status: metrics ? 200 : 503, json: metrics || {}})
    if (p === '/data/home/modules') return route.fulfill({json: snapshot})
    if (p === '/data/tiles') { if (tilesGate) await tilesGate; return route.fulfill({json: []}) }
    if (p.startsWith('/data/home/')) return route.fulfill({path: home + 'data/' + p.split('/').pop() + '.json'})
    if (p.startsWith('/data/i18n_')) return route.fulfill({path: home + 'i18n/' + p.slice(-2) + '.json'})
    if (p.startsWith('/img/') || p === '/site.webmanifest') return route.fulfill({status: 204})
    return route.fulfill({headers, path: home + 'webroot' + (p === '/' ? '/G41.html' : p)})
  })
  const preview = page.getByRole('button', {name: /系统指标/})
  const loadPreview = page.locator('#g41-loading-preview')
  const dialog = page.locator('#g41-metrics-modal')
  const close = page.getByRole('button', {name: '关闭'})
  const focused = locator => locator.evaluate(el => document.activeElement === el)
  const fits = async () => assert.ok(await page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll('dialog[open], table')].every(e => e.scrollWidth <= e.clientWidth)))
  const controlsFit = async () => assert.ok(await page.evaluate(() => {
    const nav = document.querySelector('a.h-btn[href="/modules.html"]')
    return !!nav && [...document.querySelectorAll('.h-controls .h-btn')].every(el =>
      el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 0.5)
  }), '头部按钮文字超出按钮或视口')
  await page.goto(origin)
  await preview.filter({hasText: '根盘可用 未知'}).waitFor()
  await page.locator('#g41-app:not([inert])').waitFor().catch(async err => {
    console.error('启动失败', errors, await page.locator('#g41-loading').allTextContents())
    throw err
  })
  await page.keyboard.press('Tab')
  assert.ok(await focused(preview))
  await preview.click()
  await dialog.getByText(/已知 CR 阶段 2 个，其中 Ready 1 个；无 CR 0 个；未知 2 个；本地禁用 1 个/).waitFor()
  await dialog.getByText(/1.00 GiB .*50%/).waitFor()
  await dialog.getByText(/12\.5% · 4 核/).waitFor()
  await dialog.getByText(/39 键/).waitFor()
  await dialog.getByText(/网络累计/).waitFor()
  assert.ok(await focused(close))
  await fits()
  const rect = await close.boundingBox()
  assert.ok(rect.x >= 0 && rect.x + rect.width <= 320)
  console.log(`Chromium ${browser.version()} · 320px 点击通过，关闭键 x=${rect.x} 宽 ${rect.width}`)
  await page.keyboard.press('Escape')
  assert.ok(await focused(preview))
  assert.equal(await page.locator('.h-controls > a.h-btn + #g41-loading-preview').count(), 1)
  assert.equal(await loadPreview.textContent(), '加载')
  await loadPreview.click()
  const loading = page.locator('#g41-loading')
  await loading.waitFor()
  assert.ok(await loading.evaluate(el => el.classList.contains('is-preview')))
  assert.ok(await page.evaluate(() => document.getElementById('g41-app').inert === true))
  const ringBox = await page.locator('#g41-loading .g41-ring').boundingBox()
  const backBox = await page.locator('#g41-loading-back').boundingBox()
  assert.ok(ringBox && backBox && backBox.y >= ringBox.y + ringBox.height)
  assert.ok(backBox.x >= 0 && backBox.x + backBox.width <= 320 && backBox.y + backBox.height <= 568)
  assert.equal(await page.locator('#g41-loading-back').textContent(), '返回')
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'g41-loading-back')
  const motion = await page.evaluate(() => {
    const dots = [...document.querySelectorAll('#g41-loading .g41-ring i')]
    const cs = getComputedStyle(dots[0])
    const after = getComputedStyle(dots[0], '::after')
    const kf = {}
    for (const r of document.styleSheets[0].cssRules)
      if (r.type === CSSRule.KEYFRAMES_RULE) kf[r.name] = r.cssText
    return {
      name: cs.animationName, life: after.animationName, dur: cs.animationDuration,
      iter: cs.animationIterationCount,
      scheme: getComputedStyle(document.documentElement).colorScheme,
      starts: dots.map(d => getComputedStyle(d).getPropertyValue('--start').trim()),
      delays: dots.map(d => getComputedStyle(d).animationDelay),
      widths: dots.map(d => getComputedStyle(d, '::after').width),
      tilt: getComputedStyle(document.querySelector('#g41-loading .g41-ring')).transform,
      angleKf: kf['g41-angle'] || '', lifeKf: kf['g41-life'] || '',
    }
  })
  assert.equal(motion.name, 'g41-angle')
  assert.equal(motion.life, 'g41-life')
  assert.equal(motion.dur, '4.305s')
  assert.equal(motion.iter, 'infinite')
  assert.equal(motion.scheme, 'dark')
  assert.equal(await page.locator('meta[name="color-scheme"]').getAttribute('content'), 'dark')
  assert.deepEqual(motion.starts, ['-110deg', '-116deg', '-122deg', '-128deg', '-134deg'])
  assert.deepEqual(motion.delays, ['0s', '0.167s', '0.334s', '0.501s', '0.668s'])
  assert.equal(new Set(motion.widths).size, 1)
  const tilt = motion.tilt.match(/matrix\(([^)]+)\)/)
  assert.ok(tilt, '启动环整体没有 transform 旋转')
  const [ta, tb] = tilt[1].split(',').map(Number)
  const tiltDeg = Math.atan2(tb, ta) * 180 / Math.PI
  assert.ok(Math.abs(tiltDeg + 30) <= 0.5, `启动环整体应逆时针旋转 30°，实测 ${tiltDeg.toFixed(2)}°`)
  assert.match(motion.angleKf, /rotate\(var\(--start\)\)/)
  assert.match(motion.angleKf, /720deg/)
  assert.doesNotMatch(motion.angleKf, /695deg/)
  assert.match(motion.angleKf, /cubic-bezier/)
  assert.match(motion.lifeKf, /opacity:\s*0/)
  assert.match(motion.lifeKf, /opacity:\s*1/)
  // 错峰显隐：0.8s 五点全在；3.5s 只剩后三点；4.0s 全隐；4.4s 只重点第一点。
  // 退出位置：每点到本地 3.217s 的终点角度必须回到它自己的进入角（720° 两整圈），
  // 不能变成进入弧的镜像（695° 时就是镜像）。
  const samples = await page.evaluate(() => {
    const ring = document.querySelector('#g41-loading .g41-ring')
    const dots = [...ring.querySelectorAll('i')]
    const anims = document.getAnimations().filter(a => a.effect?.target && ring.contains(a.effect.target))
    anims.forEach(a => a.pause())
    const norm = deg => ((deg % 360) + 360) % 360
    const matrixAngle = tr => {
      const m = tr.match(/matrix\(([^)]+)\)/)
      if (!m) return null
      const [a, b] = m[1].split(',').map(Number)
      return norm(Math.atan2(b, a) * 180 / Math.PI)
    }
    const at = ms => {
      anims.forEach(a => { a.currentTime = ms })
      return dots.map(d => ({
        opacity: Number(getComputedStyle(d, '::after').opacity),
        transform: getComputedStyle(d).transform,
      }))
    }
    const starts = [-110, -116, -122, -128, -134]
    const delays = [0, 167, 334, 501, 668]
    const endings = dots.map((d, i) => {
      anims.forEach(a => { a.currentTime = delays[i] + 3217 })
      return {
        start: norm(starts[i]),
        exit: matrixAngle(getComputedStyle(d).transform),
      }
    })
    const out = {t100: at(100), t800: at(800), t3500: at(3500), t4000: at(4000), t4400: at(4400), endings}
    anims.forEach(a => a.play())
    return out
  })
  const visible = f => f.filter(d => d.opacity > 0.99).length
  assert.equal(visible(samples.t100), 1)
  assert.equal(visible(samples.t800), 5)
  assert.equal(visible(samples.t3500), 3)
  assert.equal(visible(samples.t4000), 0)
  assert.equal(visible(samples.t4400), 1)
  assert.equal(new Set(samples.t800.map(d => d.transform)).size, 5)
  assert.notDeepEqual(samples.t800.map(d => d.transform), samples.t3500.map(d => d.transform))
  assert.ok(samples.t800.every(d => d.transform !== 'none'))
  for (const [i, e] of samples.endings.entries()) {
    assert.ok(e.exit !== null, `第 ${i + 1} 点退出 transform 读不到`)
    const diff = Math.abs(((e.exit - e.start + 540) % 360) - 180)
    assert.ok(diff <= 1.5, `第 ${i + 1} 点退出 ${e.exit}° 未回到进入 ${e.start}°`)
  }
  await page.waitForTimeout(300)
  assert.ok(await loading.isVisible())
  await page.locator('#g41-loading-back').click()
  await loading.waitFor({state: 'detached'})
  assert.ok(await page.evaluate(() => document.getElementById('g41-app').inert === false))
  assert.ok(await focused(loadPreview))
  await loadPreview.click()
  await page.locator('#g41-loading').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('#g41-loading').waitFor({state: 'detached'})
  assert.ok(await focused(loadPreview))
  // 手动高对比度：加载预览里的点也要是高对比度纯白
  await page.locator('#g41-contrast').click()
  assert.ok(await page.evaluate(() => document.documentElement.classList.contains('g41-hc')))
  await loadPreview.click()
  await page.locator('#g41-loading .g41-ring').waitFor()
  assert.equal(
    await page.locator('#g41-loading .g41-ring i').first().evaluate(d => getComputedStyle(d, '::after').backgroundColor),
    'rgb(255, 255, 255)')
  await page.locator('#g41-loading-back').click()
  await page.locator('#g41-loading').waitFor({state: 'detached'})
  await page.locator('#g41-contrast').click()
  assert.ok(await page.evaluate(() => !document.documentElement.classList.contains('g41-hc')))
  await page.evaluate(() => localStorage.removeItem('g41-hc'))
  // 语言切换：面板标题、指标行与预览一起切到英文，再切回中文。
  await page.locator('#g41-lang').click()
  await page.locator('.lang-opt[data-lang="en"]').click()
  await page.locator('#g41-metrics-heading').filter({hasText: 'System metrics'}).waitFor({state: 'attached'})
  await page.locator('#g41-metrics').filter({hasText: 'System metrics ›'}).waitFor()
  assert.equal(await page.locator('a.h-btn[href="/modules.html"]').textContent(), 'Modules')
  await controlsFit()
  await fits()
  assert.equal(await loadPreview.textContent(), 'Load')
  await loadPreview.click()
  await page.locator('#g41-loading-back').filter({hasText: 'Back'}).waitFor()
  await page.locator('#g41-loading-back').click()
  await page.locator('#g41-loading').waitFor({state: 'detached'})
  await page.locator('#g41-lang').click()
  await page.locator('.lang-opt[data-lang="ja"]').click()
  await page.locator('#g41-metrics-heading').filter({hasText: 'システム指標'}).waitFor({state: 'attached'})
  assert.equal(await page.locator('a.h-btn[href="/modules.html"]').textContent(), 'モジュール')
  await controlsFit()
  await fits()
  assert.equal(await loadPreview.textContent(), '読込')
  await page.locator('#g41-lang').click()
  await page.locator('.lang-opt[data-lang="zh"]').click()
  await page.locator('#g41-metrics-heading').filter({hasText: '系统指标'}).waitFor({state: 'attached'})
  assert.equal(await loadPreview.textContent(), '加载')
  await page.locator('#g41-metrics').focus()
  snapshot.clusterReadable = false // 故意保留残旧 Ready，两个页面都不能认。
  await page.keyboard.press('Enter')
  await dialog.getByText(/阶段未知/).waitFor()
  assert.doesNotMatch(await dialog.innerText(), /Ready/)
  await close.click()
  await page.getByRole('link', {name: '模块'}).click()
  await page.getByText(/阶段未知/).waitFor()
  assert.equal(await page.locator('#rows tr').count(), 4)
  assert.doesNotMatch(await page.locator('#rows').innerText(), /Ready/)
  assert.match(await page.getByRole('row', {name: /home/}).innerText(), /已禁用/)
  assert.match(await page.getByRole('row', {name: /long_module_name/}).innerText(), /MissingLocal（local: config.ini）/)
  await fits()
  const reload = page.getByRole('button', {name: '重新读取快照'})
  const modules = snapshot.modules
  snapshot = {generatedAt}
  await reload.click()
  await page.getByText(/模块快照读取失败/).waitFor()
  assert.equal(await page.locator('#rows tr').count(), 0)
  snapshot = {generatedAt, clusterReadable: true, modules}
  await reload.click()
  await page.getByRole('cell', {name: 'Ready'}).waitFor()
  await fits()
  await page.selectOption('#lang-select', 'en')
  await page.getByText(/Module snapshot/).waitFor()
  assert.equal(await page.locator('#mods-title').textContent(), 'Module status')
  await fits()
  assert.ok(await page.locator('#refresh').evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 0.5))
  await page.selectOption('#lang-select', 'ja')
  await page.locator('#mods-title').filter({hasText: 'モジュール状態'}).waitFor()
  await fits()
  assert.ok(await page.locator('#refresh').evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 0.5))
  await page.selectOption('#lang-select', 'zh')
  await page.getByText(/模块快照/).waitFor()
  assert.deepEqual(errors, [])
  console.log('通过：Tab、Esc 归焦、Enter、关闭、CSP 模块页、快照失效及恢复')

  await page.setViewportSize({width: 1280, height: 720})
  const good = metrics
  metrics = null
  await page.getByRole('link', {name:'返回首页'}).click()
  await preview.filter({hasText:'读取失败'}).click()
  await dialog.getByText(/HTTP 503/).waitFor()
  await dialog.getByText(/Ready 1 个/).waitFor()
  metrics = good
  await dialog.getByRole('button', {name:'刷新'}).click()
  await dialog.getByText(/1.25 /).waitFor()
  await page.mouse.click(5,5)
  await dialog.waitFor({state:'hidden'})
  assert.deepEqual(errors.filter(e => !e.includes('503')), [])
  console.log('通过：桌面 503 反馈、独立读取、刷新、背景关闭')
  // 系统高对比度：页面自动进入 g41-hc 主题并声明自己处理强制颜色，加载环点纯白
  await page.emulateMedia({ forcedColors: 'active' })
  await page.waitForFunction(() => document.documentElement.classList.contains('g41-hc'))
  const fc = await page.evaluate(() => ({
    adjust: getComputedStyle(document.documentElement).forcedColorAdjust,
    scheme: getComputedStyle(document.documentElement).colorScheme,
  }))
  assert.equal(fc.adjust, 'none')
  assert.equal(fc.scheme, 'dark')
  await loadPreview.click()
  await page.locator('#g41-loading .g41-ring').waitFor()
  assert.equal(
    await page.locator('#g41-loading .g41-ring i').first().evaluate(d => getComputedStyle(d, '::after').backgroundColor),
    'rgb(255, 255, 255)')
  assert.equal(
    await page.locator('#g41-loading').evaluate(e => getComputedStyle(e).backgroundColor),
    'rgb(0, 0, 0)')
  await page.locator('#g41-loading-back').click()
  await page.locator('#g41-loading').waitFor({state: 'detached'})
  await page.emulateMedia({ forcedColors: 'none' })
  await page.waitForFunction(() => !document.documentElement.classList.contains('g41-hc'))
  console.log('通过：系统高对比度自动主题、forced-color-adjust 声明与纯白加载点')
  // 真加载界面（数据请求尚未回来、G41.js 还没 init）也要读 localStorage 的高对比度偏好
  await page.evaluate(() => localStorage.setItem('g41-hc', '1'))
  holdTiles()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('#g41-loading .g41-ring').waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.classList.contains('g41-hc')))
  assert.equal(
    await page.locator('#g41-loading .g41-ring i').first().evaluate(d => getComputedStyle(d, '::after').backgroundColor),
    'rgb(255, 255, 255)')
  assert.equal(
    await page.locator('#g41-loading').evaluate(e => getComputedStyle(e).color),
    'rgb(255, 255, 255)')
  letTilesGo()
  await page.waitForFunction(() => !document.getElementById('g41-loading'))
  await page.evaluate(() => localStorage.removeItem('g41-hc'))
  await page.evaluate(() => { if (window.G41ApplyHC) window.G41ApplyHC() })
  console.log('通过：真加载界面读取 localStorage 高对比度偏好')
  if (process.argv.includes('--public-data')) {
    const read = path => JSON.parse(execFileSync('curl', ['-fsS', '--max-time', '15', 'https://g41.moe/data/' + path]))
    metrics = read('metrics')
    snapshot = read('home/modules')
    await preview.click()
    await dialog.getByText(metrics.generatedAt).waitFor()
    await dialog.getByText(snapshot.generatedAt).waitFor()
    console.log('本地页面 + 公开数据：', await dialog.innerText())
    await dialog.getByRole('link').click()
    await page.getByText(snapshot.generatedAt).waitFor()
    assert.equal(await page.locator('#rows tr').count(), snapshot.modules.length)
  }
} finally {
  await browser.close()
}
