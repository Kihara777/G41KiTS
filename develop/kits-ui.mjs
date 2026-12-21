#!/usr/bin/env node
/**
 * kits-ui.mjs — 终端模块面板（kits status 的 TUI 版）。
 *
 * 数据源：kits/<m>/info.json（目录事实）+ `kubectl get modules -n g41 -o json`（CR phase）。
 * 用法：
 *   ./g41.sh kits ui          交互（↑↓ 选择、回车 详情、r 刷新、q 退出）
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

function render() {
  clear()
  const c = cluster
  const counts = {}
  for (const m of mods) {
    const p = c ? (c.get(m.name.replaceAll('_', '-')) ?? '—') : '?'
    counts[p] = (counts[p] ?? 0) + 1
  }
  const lines = []
  lines.push(`KITS ${mods.length} 个模块  ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(' · ')}`)
  lines.push('-' .repeat(78))
  lines.push('    ' + 'MODULE'.padEnd(18) + 'PHASE'.padEnd(14) + 'KIND'.padEnd(10) + 'VERSION')
  for (let i = 0; i < mods.length; i++) {
    const m = mods[i]
    const p = c ? (c.get(m.name.replaceAll('_', '-')) ?? '—') : '?'
    const mark = i === sel ? '>' : ' '
    lines.push(
      `${mark} ${i === sel ? ESC + '7m' : ''}${m.name.padEnd(18)}${p.padEnd(14)}${(m.kind ?? '').padEnd(10)}${(m.version ?? '')}${i === sel ? ESC + '0m' : ''}`
    )
  }
  lines.push('-'.repeat(78))
  if (detail) {
    const m = mods[sel]
    const cr = c?.get(m.name.replaceAll('_', '-')) ?? '?'
    lines.push(`== ${m.name} ==`)
    lines.push(`  kind=${m.kind}  version=${m.version || '-'}  pod=${m.pod || '-'}  persist=${m.persist || '-'}`)
    lines.push(`  content=${m.content || '-'}  requires=${m.requires || '-'}`)
    lines.push(`  CR phase=${cr}`)
  }
  if (!c && !noCluster) lines.push('! 集群读不到（kubectl 失败）——phase 显示 ?（没能验到，不是 Ready）')
  lines.push('[↑↓] 选择   [回车] 详情/返回   [r] 刷新   [q] 退出')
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
  if (sel >= mods.length) sel = Math.max(0, mods.length - 1)
}

process.stdin.setRawMode(true)
process.stdin.resume()
process.stdin.setEncoding('utf8')
process.stdin.on('data', (key) => {
  if (key === 'q' || key === '\x03') { process.exit(0) }
  if (key === '\x1b[A') { sel = Math.max(0, sel - 1); render() }
  else if (key === '\x1b[B') { sel = Math.min(mods.length - 1, sel + 1); render() }
  else if (key === '\r' || key === '\n') { detail = !detail; render() }
  else if (key === 'r' || key === 'R') { refresh(); render() }
})

render()
