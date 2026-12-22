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
  memUsed: 2 ** 30, memTotal: 2 ** 31, diskFree: null, diskTotal: null }
let snapshot = { generatedAt, clusterReadable: true, modules: [
  { name: 'demo', phase: 'Ready' }, { name: 'long_module_name', phase: 'MissingLocal' },
  { name: 'home', phase: null }, { name: 'bad', phase: 'Unknown' }
] }
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
try {
  const page = await browser.newPage({ viewport: {width: 320, height: 568} })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  await page.route('**/*', route => {
    const u = new URL(route.request().url()), p = u.pathname
    if (u.origin !== origin || route.request().method() !== 'GET') return route.abort()
    if (p === '/data/metrics') return route.fulfill({status: metrics ? 200 : 503, json: metrics || {}})
    if (p === '/data/home/modules') return route.fulfill({json: snapshot})
    if (p === '/data/tiles') return route.fulfill({json: []})
    if (p.startsWith('/data/home/')) return route.fulfill({path: home + 'data/' + p.split('/').pop() + '.json'})
    if (p.startsWith('/data/i18n_')) return route.fulfill({path: home + 'i18n/' + p.slice(-2) + '.json'})
    if (p.startsWith('/img/') || p === '/site.webmanifest') return route.fulfill({status: 204})
    return route.fulfill({headers, path: home + 'webroot' + (p === '/' ? '/G41.html' : p)})
  })
  const preview = page.getByRole('button', {name: /系统指标/})
  const dialog = page.getByRole('dialog', {name: '系统指标'})
  const close = page.getByRole('button', {name: '关闭'})
  const focused = locator => locator.evaluate(el => document.activeElement === el)
  const fits = async () => assert.ok(await page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll('dialog[open], table')].every(e => e.scrollWidth <= e.clientWidth)))
  await page.goto(origin)
  await preview.filter({hasText: '根盘可用 未知'}).waitFor()
  await page.locator('#g41-app:not([inert])').waitFor().catch(async err => {
    console.error('启动失败', errors, await page.locator('#g41-loading').allTextContents())
    throw err
  })
  await page.keyboard.press('Tab')
  assert.ok(await focused(preview))
  await preview.click()
  await dialog.getByText(/已知 CR 阶段 2 个，其中 Ready 1 个；未知 2 个/).waitFor()
  await dialog.getByText(/1.00 GiB .*50%/).waitFor()
  assert.ok(await focused(close))
  await fits()
  const rect = await close.boundingBox()
  assert.ok(rect.x >= 0 && rect.x + rect.width <= 320)
  console.log(`Chromium ${browser.version()} · 320px 点击通过，关闭键 x=${rect.x} 宽 ${rect.width}`)
  await page.keyboard.press('Escape')
  assert.ok(await focused(preview))
  snapshot.clusterReadable = false // 故意保留残旧 Ready，两个页面都不能认。
  await page.keyboard.press('Enter')
  await dialog.getByText(/阶段未知/).waitFor()
  assert.doesNotMatch(await dialog.innerText(), /Ready/)
  await close.click()
  await page.getByRole('link', {name: '模块状态'}).click()
  await page.getByText(/阶段未知/).waitFor()
  assert.equal(await page.locator('#rows tr').count(), 4)
  assert.doesNotMatch(await page.locator('#rows').innerText(), /Ready/)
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
