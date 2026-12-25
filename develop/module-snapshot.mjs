#!/usr/bin/env node
/**
 * module-snapshot.mjs — 模块系统的统一只读快照。
 *
 * 数据：kits/<m>/info.json + state/disabled/<m> + 可选 kubectl get modules。
 * 消费方：kits status（表格与 --json）、kits ui、modules-data.mjs（Web 快照）。
 * 读不到集群时 clusterReadable=false（phase=null），不冒充 Ready；
 * 未请求集群时 clusterReadable=null（例如 kits status 不带 --cluster）。
 */
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { lifecycleSummary } from './module-lifecycle.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = process.env.KITSUNOME_DIR ?? join(HERE, '..')

function dirBytes(p) {
  let total = 0
  try {
    for (const e of readdirSync(p, { withFileTypes: true })) {
      const q = join(p, e.name)
      if (e.isDirectory()) total += dirBytes(q)
      else if (e.isFile()) { try { total += statSync(q).size } catch {} }
    }
  } catch {}
  return total
}

function persistSnapshots(base) {
  const root = join(base, '.persist')
  if (!existsSync(root)) return { count: 0, bytes: 0 }
  let count = 0, bytes = 0
  try {
    for (const e of readdirSync(root, { withFileTypes: true })) {
      if (!/^snapshot\.[A-Za-z0-9_-]+$/.test(e.name)) continue
      count += 1
      const p = join(root, e.name)
      if (e.isDirectory()) bytes += dirBytes(p)
      else if (e.isFile()) { try { bytes += statSync(p).size } catch {} }
    }
  } catch {}
  return { count, bytes }
}

function readModules() {
  const dir = join(REPO, 'kits')
  if (!existsSync(dir)) return []
  const names = readdirSync(dir, { withFileTypes: true })
    .filter(e => e.isDirectory() && existsSync(join(dir, e.name, 'info.json')))
    .map(e => e.name)
    .sort()
  const mods = []
  for (const name of names) {
    const base = join(dir, name)
    let info
    try {
      info = JSON.parse(readFileSync(join(base, 'info.json'), 'utf8'))
      if (!info || typeof info !== 'object' || Array.isArray(info)) throw Error('info.json 不是对象')
    } catch (error) {
      mods.push({
        name, state: existsSync(join(REPO, 'state', 'disabled', name)) ? 'disabled' : 'enabled',
        kind: '?', version: '', pod: '', podDisplay: '-', content: [], contentSummary: '-',
        images: [], persist: '', depends: [], requires: [], dependents: [],
        missingLocal: [], hasWorkload: false, persistSnapshots: { count: 0, bytes: 0 },
        invalid: true, error: error?.message ?? String(error),
      })
      continue
    }
    const content = Array.isArray(info.content) ? info.content : []
    const hasK3sDir = existsSync(join(base, 'k3s'))
    const explicitPod = info.k3s?.pod ?? ''
    const podDisplay = explicitPod || (hasK3sDir ? name : '-')
    const parts = []
    if (existsSync(join(base, 'tile.json'))) parts.push('tile')
    if (existsSync(join(base, 'app.json'))) parts.push('app')
    if (existsSync(join(base, 'link.json'))) parts.push('link')
    for (const [sub, label] of [['i18n', 'i18n'], ['data', 'data']]) {
      const p = join(base, sub)
      if (existsSync(p) && statSync(p).isDirectory()) {
        parts.push(`${label}(${readdirSync(p).filter(f => f.endsWith('.json')).length})`)
      }
    }
    const missingLocal = []
    for (const entry of Array.isArray(info.local) ? info.local : []) {
      if (!entry || typeof entry !== 'object') continue
      const rel = entry.file ?? entry.dir
      if (typeof rel === 'string' && !existsSync(join(base, '.local', rel))) missingLocal.push(rel)
    }
    const persist = typeof info.persist === 'string' ? info.persist : (info.persist?.dir ?? '')
    const hasWorkload = hasK3sDir && readdirSync(join(base, 'k3s')).some(f => /\.ya?ml$/.test(f))
    mods.push({
      name, state: existsSync(join(REPO, 'state', 'disabled', name)) ? 'disabled' : 'enabled',
      kind: info.kind ?? 'core', version: info.version ?? '', pod: explicitPod, podDisplay,
      content, contentSummary: parts.join(' ') || '-', images: [],
      persist: typeof persist === 'string' ? persist : '',
      depends: Array.isArray(info.depends) ? info.depends : [],
      requires: Array.isArray(info.requires) ? info.requires : [],
      dependents: [], missingLocal, hasWorkload, persistSnapshots: persistSnapshots(base), invalid: false,
    })
  }
  // 镜像引用（可在同 Pod 组的其他模块清单里）；按模块名在全仓 k3s/*.yaml 找。
  const manifests = []
  for (const n of names) {
    const k = join(dir, n, 'k3s')
    if (!existsSync(k)) continue
    for (const f of readdirSync(k).filter(x => /\.ya?ml$/.test(x))) {
      try { manifests.push(readFileSync(join(k, f), 'utf8')) } catch {}
    }
  }
  const manifestText = manifests.join('\n')
  const hasDependents = new Map(names.map(n => [n, []]))
  for (const m of mods) {
    if (m.podDisplay !== '-') {
      const re = new RegExp(`g41k3s/${m.name}:[A-Za-z0-9._+-]+`, 'g')
      m.images = [...new Set(manifestText.match(re) ?? [])].sort()
    }
    for (const dep of [...m.depends, ...m.requires]) {
      if (dep !== 'core' && hasDependents.has(dep) && !hasDependents.get(dep).includes(m.name)) {
        hasDependents.get(dep).push(m.name)
      }
    }
  }
  for (const m of mods) m.dependents = (hasDependents.get(m.name) ?? []).sort()
  return mods
}

function readCluster() {
  const args = ['get', 'modules', '-n', 'g41', '-o', 'json']
  let out
  try {
    out = execFileSync('kubectl', args, { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    if (error?.code !== 'ENOENT') return null
    try {
      out = execFileSync('k3s', ['kubectl', ...args], { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch {
      return null
    }
  }
  try {
    const items = JSON.parse(out).items
    if (!Array.isArray(items)) return null
    const map = new Map()
    for (const it of items) {
      const name = it.metadata?.name
      if (!name || map.has(name)) return null
      const phase = it.status?.phase ?? null
      const message = phase && phase !== 'Ready' && typeof it.status?.conditions?.[0]?.message === 'string'
        ? it.status.conditions[0].message : ''
      map.set(name, { phase, message })
    }
    return map
  } catch {
    return null
  }
}

export function buildSnapshot({ cluster = true, only = null } = {}) {
  const phases = cluster ? readCluster() : null
  const clusterReadable = cluster ? phases !== null : null
  const modules = readModules().map(m => {
    const crName = m.name.replaceAll('_', '-')
    const cr = clusterReadable ? phases.get(crName) : null
    const lc = lifecycleSummary(REPO, { limit: 50, only: m.name }).latest[m.name] ?? null
    return {
      ...m,
      phase: cr?.phase ?? null,
      message: cr && cr.phase && cr.phase !== 'Ready' ? cr.message : '',
      hasCr: Boolean(clusterReadable && phases.has(crName)),
      lastLifecycle: lc,
    }
  })
  const lc = lifecycleSummary(REPO, { limit: 20, only })
  const persistWarnings = modules
    .filter(m => m.persistSnapshots.count > 10 || m.persistSnapshots.bytes > 256 * 1024 * 1024)
    .map(m => ({ name: m.name, count: m.persistSnapshots.count, bytes: m.persistSnapshots.bytes }))
  return {
    generatedAt: new Date().toISOString(),
    clusterReadable,
    modules: only ? modules.filter(m => m.name === only) : modules,
    lifecycle: { recent: lc.recent, unconfirmed: lc.unconfirmed },
    persistWarnings,
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  let cluster = true, only = null
  try {
    for (let i = 2; i < process.argv.length; i++) {
      const a = process.argv[i]
      if (a === '--cluster') cluster = true
      else if (a === '--no-cluster') cluster = false
      else if (a === '--only') {
        only = process.argv[++i] || ''
        if (!/^[a-z0-9][a-z0-9_-]*$/.test(only)) throw Error('无效的 --only 模块名')
      } else throw Error(`未知选项：${a}`)
    }
    process.stdout.write(JSON.stringify(buildSnapshot({ cluster, only })) + '\n')
  } catch (error) {
    console.error(`模块快照失败：${error.message}`)
    process.exitCode = 1
  }
}
