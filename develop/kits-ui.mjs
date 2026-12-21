#!/usr/bin/env node
/**
 * kits-ui.mjs — 终端模块面板（kits status 的 TUI 版）。
 *
 * 数据源：kits/<m>/info.json（目录事实）+ `kubectl get modules -n g41 -o json`（CR phase）。
 * 用法：
 *   ./g41.sh kits ui          交互（↑↓ 选择、回车 详情、/ 搜索、p 按 phase 排序、r 刷新、q 退出）
 *   ./g41.sh kits ui --once   打印一屏就退出（CI/脚本用）
 *   ./g41.sh kits ui --no-cluster  不查集群（phase 显示 ?）
 *
 * 判据式：读不到集群时 phase 显示 `?` 并在底栏说「没能验到」——**不冒充 Ready**。
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = process.env.KITSUNOME_DIR ?? join(HERE, '..')
const once = process.argv.includes('--once')
const noCluster = process.argv.includes('--no-cluster')

const ESC = '\x1b['
const clear = () => process.stdout.write(ESC + '2J' + ESC + 'H')
const hideCursor = () => process.stdout.write(ESC + '?25l')
const showCursor = () => process.stdout.write(ESC + '?25h')

function readModules() {
  const dir = join(REPO, 'kits')
  const out = []
  for (const m of readdirSync(dir)) {
    const f = join(dir, m, 'info.json')
    if (!existsSync(f)) continue
    try {
      const j = JSON.parse(readFileSync(f, 'utf8'))
      out.push({
        name: m,
        kind: j.kind ?? 'core',
        version: j.version ?? '',
        content: (j.content ?? []).join(' '),
        pod: j.k3s?.pod ?? '',
        requires: (j.requires ?? []).join(' '),
        persist: typeof j.persist === 'string' ? j.persist : (j.persist?.dir ?? ''),
      })
    } catch {
      out.push({ name: m, kind: '?', version: '', content: '', pod: '', requires: '', persist: '' })
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

function readCluster() {
  if (noCluster) return null
  try {
    const out = execFileSync('kubectl', ['get', 'modules', '-n', 'g41', '-o', 'json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const items = JSON.parse(out).items ?? []
    const map = new Map()
    for (const it of items) map.set(it.metadata.name, it.status?.phase ?? '?')
    return map
  } catch {
    return null
  }
}

let mods = readModules()
let cluster = readCluster()
let sel = 0
let detail = false
let filter = ''
let sortByPhase = false
let searchMode = false
let searchBuf = ''

const phaseOf = (m) => (cluster ? (cluster.get(m.name.replaceAll('_', '-')) ?? '—') : '?')

function visible() {
  let list = mods.filter((m) => !filter || m.name.toLowerCase().includes(filter.toLowerCase()))
  if (sortByPhase) {
    list = [...list].sort((a, b) => {
      const pa = phaseOf(a), pb = phaseOf(b)
      return pa === pb ? a.name.localeCompare(b.name) : pa.localeCompare(pb)
    })
  }
  return list
}

function render() {
  clear()
  const c = cluster
  const counts = {}
  for (const m of mods) {
    const p = phaseOf(m)
    counts[p] = (counts[p] ?? 0) + 1
  }
  const lines = []
  lines.push(`KITS ${mods.length} 个模块  ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(' · ')}`)
  lines.push('-'.repeat(78))
  lines.push('    ' + 'MODULE'.padEnd(18) + 'PHASE'.padEnd(14) + 'KIND'.padEnd(10) + 'VERSION')
  const list = visible()
  if (sel >= list.length) sel = Math.max(0, list.length - 1)
  for (let i = 0; i < list.length; i++) {
    const m = list[i]
    const p = phaseOf(m)
    const mark = i === sel ? '>' : ' '
    lines.push(
      `${mark} ${i === sel ? ESC + '7m' : ''}${m.name.padEnd(18)}${p.padEnd(14)}${(m.kind ?? '').padEnd(10)}${(m.version ?? '')}${i === sel ? ESC + '0m' : ''}`
    )
  }
  if (list.length === 0) lines.push(`  （没有匹配的模块${filter ? `：过滤='${filter}'` : ''}）`)
  lines.push('-'.repeat(78))
  if (detail && list[sel]) {
    const m = list[sel]
    const cr = phaseOf(m)
    lines.push(`== ${m.name} ==`)
    lines.push(`  kind=${m.kind}  version=${m.version || '-'}  pod=${m.pod || '-'}  persist=${m.persist || '-'}`)
    lines.push(`  content=${m.content || '-'}  requires=${m.requires || '-'}`)
    lines.push(`  CR phase=${cr}`)
  }
  if (!c && !noCluster) lines.push('! 集群读不到（kubectl 失败）——phase 显示 ?（没能验到，不是 Ready）')
  if (searchMode) lines.push(`搜索：${searchBuf}▌（回车确认 / Esc 取消）`)
  else if (filter) lines.push(`过滤中：'${filter}'（/ 改，Esc 清）`)
  lines.push('[↑↓] 选择  [回车] 详情  [/] 搜索  [p] 按 phase 排序  [r] 刷新  [q] 退出')
  process.stdout.write(lines.join('\n') + '\n')
}

if (once) {
  render()
  process.exit(0)
}

if (!process.stdin.isTTY) {
  render()
  process.exit(0)
}

hideCursor()
process.on('exit', () => { showCursor(); process.stdout.write('\n') })

function refresh() {
  mods = readModules()
  cluster = readCluster()
  const list = visible()
  if (sel >= list.length) sel = Math.max(0, list.length - 1)
}

process.stdin.setRawMode(true)
process.stdin.resume()
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  let buf = String(chunk)
  while (buf.length) {
    let key
    const m = buf.match(/^\x1b\[[0-9A-Za-z]/)
    if (m) { key = m[0]; buf = buf.slice(key.length) }
    else { key = buf[0]; buf = buf.slice(1) }
    handleKey(key)
  }
})

function handleKey(key) {
  if (searchMode) {
    if (key === '\r' || key === '\n') { filter = searchBuf; searchMode = false; sel = 0; render(); return }
    if (key === '\x1b') { searchMode = false; searchBuf = ''; render(); return }
    if (key === '\x7f' || key === '\b') { searchBuf = searchBuf.slice(0, -1); render(); return }
    if (key === '\x03') process.exit(0)
    if (key.length === 1 && key >= ' ') { searchBuf += key; render() }
    return
  }
  if (key === 'q' || key === '\x03') process.exit(0)
  if (key === '\x1b[A') { sel = Math.max(0, sel - 1); render() }
  else if (key === '\x1b[B') { const n = visible().length; sel = Math.min(Math.max(0, n - 1), sel + 1); render() }
  else if (key === '\r' || key === '\n') { detail = !detail; render() }
  else if (key === 'r' || key === 'R') { refresh(); render() }
  else if (key === '/') { searchMode = true; searchBuf = filter; render() }
  else if (key === 'p' || key === 'P') { sortByPhase = !sortByPhase; sel = 0; render() }
  else if (key === '\x1b') { if (filter) { filter = ''; sel = 0; render() } }
}

render()
