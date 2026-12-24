#!/usr/bin/env node
/**
 * modules-data.mjs — 生成 data.home.modules 的 JSON（homete 模块状态面板的数据源）。
 *
 * 数据：kits/<m>/info.json（目录事实）+ kubectl get modules -n g41 -o json（CR phase）。
 * 读不到集群时 phase 为 null，并标 clusterReadable:false——不冒充 Ready。
 * 用法：node develop/modules-data.mjs > out.json
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = process.env.KITSUNOME_DIR ?? join(HERE, '..')

let phases = null
try {
  const out = execFileSync('kubectl', ['get', 'modules', '-n', 'g41', '-o', 'json'], {
    encoding: 'utf8',
    timeout: 10000,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  phases = new Map()
  const items = JSON.parse(out).items
  if (!Array.isArray(items)) throw Error('无效的 Module 清单')
  for (const it of items) {
    if (!it.metadata?.name) throw Error('Module 缺少名称')
    const phase = it.status?.phase ?? null
    const message = phase && phase !== 'Ready' && typeof it.status?.conditions?.[0]?.message === 'string'
      ? it.status.conditions[0].message : ''
    phases.set(it.metadata.name, { phase, message })
  }
} catch {
  phases = null
}

const modules = []
const dir = join(REPO, 'kits')
for (const m of readdirSync(dir)) {
  const f = join(dir, m, 'info.json')
  if (!existsSync(f)) continue
  try {
    const j = JSON.parse(readFileSync(f, 'utf8'))
    const crName = m.replaceAll('_', '-')
    const cr = phases ? phases.get(crName) : null
    modules.push({
      name: m,
      kind: j.kind ?? 'core',
      version: j.version ?? '',
      pod: j.k3s?.pod ?? '',
      content: j.content ?? [],
      state: existsSync(join(REPO, 'state', 'disabled', m)) ? 'disabled' : 'enabled',
      phase: phases ? cr?.phase ?? null : null,
      message: phases ? cr?.message ?? '' : '',
    })
  } catch {
    modules.push({
      name: m, kind: '?', version: '', pod: '', content: [], state: 'enabled', phase: null, message: '',
    })
  }
}
modules.sort((a, b) => a.name.localeCompare(b.name))

process.stdout.write(
  JSON.stringify({ generatedAt: new Date().toISOString(), clusterReadable: phases !== null, modules }) + '\n'
)
