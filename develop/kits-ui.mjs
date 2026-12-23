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
import { emitKeypressEvents } from 'node:readline'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = process.env.KITSUNOME_DIR ?? join(HERE, '..')
const once = process.argv.includes('--once')
const noCluster = process.argv.includes('--no-cluster')
const interactive = !once && process.stdin.isTTY && process.stdout.isTTY
const phases = new Set(['Pending', 'Ready', 'MissingLocal', 'Degraded', 'Disabled']) // k3s/crd/module.yaml

const ESC = '\x1b['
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
        disabled: existsSync(join(REPO, 'state', 'disabled', m)),
        kind: j.kind ?? 'core',
        version: j.version ?? '',
        content: (j.content ?? []).join(' '),
        pod: j.k3s?.pod ?? '',
        depends: (j.depends ?? j.requires ?? []).join(' '),
        persist: typeof j.persist === 'string' ? j.persist : (j.persist?.dir ?? ''),
      })
    } catch {
      out.push({ name: m, kind: '?', invalid: true })
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

function readCluster() {
  if (noCluster) return null
  try {
    const out = execFileSync('kubectl', ['get', 'modules', '-n', 'g41', '-o', 'json'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const { items } = JSON.parse(out)
    if (!Array.isArray(items)) return null
    const map = new Map()
    for (const it of items) {
      const name = it.metadata.name, phase = it.status?.phase
      if (!name || map.has(name)) return null
      const message = typeof it.status?.conditions?.[0]?.message === 'string' ? it.status.conditions[0].message : ''
      map.set(name, { phase: phases.has(phase) ? phase : '?', message: phase === 'Ready' ? '' : message })
    }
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

const phaseOf = (m) => (cluster ? (cluster.get(m.name.replaceAll('_', '-'))?.phase ?? '—') : '?')
const stateOf = (m) => (m.disabled ? 'disabled' : 'enabled')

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
  const counts = Object.create(null)
  for (const m of mods) {
    const p = phaseOf(m)
    counts[p] = (counts[p] ?? 0) + 1
  }
  const list = visible()
  if (sel >= list.length) sel = Math.max(0, list.length - 1)
  const lines = [
    `KITS ${mods.length} 个模块  CR: ${Object.entries(counts).map(([k,v]) => `${k} ${v}`).join(' · ')}`,
    `排序：${sortByPhase ? 'phase' : '名称'}  ${list.length ? sel+1 : 0}/${list.length}  — 无 CR，? 未知`,
    '  MODULE            STATE    PHASE         KIND      VERSION',
  ]
  const footer = []
  if (detail && list[sel]) {
    const m = list[sel]
    const cl = cluster?.get(m.name.replaceAll('_', '-'))
    footer.push(`== ${m.name} ==  CR phase=${phaseOf(m)}`)
    if (cl?.message) footer.push(`  原因=${cl.message}`)
    if (m.invalid) footer.push('! info.json 读取或解析失败')
    else footer.push(`  state=${stateOf(m)}  kind=${m.kind}  version=${m.version || '-'}  pod=${m.pod || '-'}  persist=${m.persist || '-'}`,
      `  content=${m.content || '-'}  depends=${m.depends || '-'}`)
  }
  if (!cluster) footer.push(noCluster ? '未查询集群（--no-cluster）' : '! 集群读不到（kubectl 失败或数据无效，没能验到）')
  if (searchMode) footer.push(`搜索：${searchBuf}▌（回车确认 / Esc 取消）`)
  else if (filter) footer.push(`过滤中：'${filter}'（/ 改，Esc 清）`)
  if (interactive) footer.push('↑↓选择  回车详情  /搜索  p排序  r刷新  q退出')

  // 限制交互帧高度，避免默认 24 行终端把选中项滚出屏幕。管道输出保留所有行且无控制序列。
  const size = interactive ? Math.max(1, (process.stdout.rows || 24) - lines.length - footer.length) : list.length
  const first = Math.max(0, sel - size + 1)
  const selected = lines.length + sel - first
  for (const [i,m] of list.slice(first, first + size).entries()) {
    lines.push(`${first+i === sel ? '>' : ' '} ${m.name.padEnd(18)}${stateOf(m).padEnd(9)}${phaseOf(m).padEnd(14)}${String(m.kind).padEnd(10)}${m.version ?? ''}`)
  }
  if (!list.length) lines.push('没有匹配的模块')
  const output = lines.concat(footer).map((line, i) => {
    line = line.replace(/[\x00-\x1f\x7f-\x9f]/g, '?')
    if (!interactive) return line
    let width = 0, text = ''
    for (const ch of line) {
      width += /[\u2e80-\uffff]/u.test(ch) ? 2 : 1
      if (width >= (process.stdout.columns || 80)) break
      text += ch
    }
    return i === selected && list.length ? ESC + '7m' + text + ESC + '0m' : text
  }).join('\n')
  process.stdout.write(interactive ? ESC + '2J' + ESC + 'H' + output : output + '\n')
}

if (!interactive) {
  render()
  // 让重定向的 stdout 排空，避免 process.exit 截断长输出。
} else {
  hideCursor()
  process.on('exit', () => { process.stdin.setRawMode(false); showCursor(); process.stdout.write('\n') })
  process.stdout.on('resize', render)
  // readline 跨 data 分包解析方向键，同时支持整块粘贴 /tile + 回车。
  emitKeypressEvents(process.stdin)
  process.stdin.setRawMode(true)
  process.stdin.on('keypress', (text, key) => {
    if (key.ctrl && key.name === 'c') process.exit(0)
    if (key.name === 'down') handleKey('\x1b[B')
    else if (key.name === 'up') handleKey('\x1b[A')
    else if (key.name === 'escape') handleKey('\x1b')
    else if (text) handleKey(text)
  })
  render()
}

function refresh() {
  mods = readModules()
  cluster = readCluster()
  const list = visible()
  if (sel >= list.length) sel = Math.max(0, list.length - 1)
}

function handleKey(key) {
  if (searchMode) {
    if (key === '\r' || key === '\n') { filter = searchBuf; searchMode = false; sel = 0; render(); return }
    if (key === '\x1b') { searchMode = false; searchBuf = ''; render(); return }
    if (key === '\x7f' || key === '\b') { searchBuf = searchBuf.slice(0, -1); render(); return }
    if (key.length === 1 && key >= ' ') { searchBuf += key; render() }
    return
  }
  if (key === 'q') process.exit(0)
  if (key === '\x1b[A') { sel = Math.max(0, sel - 1); render() }
  else if (key === '\x1b[B') { const n = visible().length; sel = Math.min(Math.max(0, n - 1), sel + 1); render() }
  else if (key === '\r' || key === '\n') { detail = !detail; render() }
  else if (key === 'r' || key === 'R') { refresh(); render() }
  else if (key === '/') { searchMode = true; searchBuf = filter; render() }
  else if (key === 'p' || key === 'P') { sortByPhase = !sortByPhase; sel = 0; render() }
  else if (key === '\x1b') { if (filter) { filter = ''; sel = 0; render() } }
}
