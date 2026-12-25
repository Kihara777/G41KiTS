#!/usr/bin/env node
/**
 * module-lifecycle.mjs — 模块生命周期账（state/lifecycle.jsonl）。
 *
 * 记 enable/disable/deploy/upgrade/rollback 的结果，尤其失败未确认的状态；
 * 供 kits status / kits status --json / kits ui 展示最近变更与未确认项。
 * 仅追加单行 JSON；保留最近 500 条，避免无限增长。
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const LIFECYCLE_STATUSES = ['applied', 'metadata', 'unconfirmed', 'rolled-back']
const MAX_ENTRIES = 500
const fileOf = root => join(root, 'state', 'lifecycle.jsonl')

export function validateLifecycleEntry(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return '条目不是对象'
  if (typeof e.time !== 'string' || Number.isNaN(Date.parse(e.time))) return 'time 不是时间'
  if (typeof e.module !== 'string' || !/^(\*|[a-z0-9][a-z0-9_-]*)$/.test(e.module)) return 'module 无效'
  if (typeof e.op !== 'string' || !/^[a-z][a-z0-9-]*$/.test(e.op)) return 'op 无效'
  if (!LIFECYCLE_STATUSES.includes(e.status)) return `status 无效：${JSON.stringify(e.status)}`
  if (typeof e.detail !== 'string') return 'detail 应为字符串'
  return null
}

export function recordLifecycle({ module, op, status, detail = '' }, root = process.cwd()) {
  const entry = {
    time: new Date().toISOString(),
    module: String(module ?? ''),
    op: String(op ?? ''),
    status: String(status ?? ''),
    detail: String(detail ?? '').replace(/\s+/g, ' ').slice(0, 500),
  }
  const why = validateLifecycleEntry(entry)
  if (why) throw new Error(`生命周期记录无效：${why}`)
  mkdirSync(join(root, 'state'), { recursive: true })
  const file = fileOf(root)
  appendFileSync(file, JSON.stringify(entry) + '\n')
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
  if (lines.length > MAX_ENTRIES) {
    writeFileSync(file, lines.slice(-MAX_ENTRIES).join('\n') + '\n')
  }
  return entry
}

/** 读取合法条目；坏行忽略（audit 会单独红）。 */
export function readLifecycle(root = process.cwd()) {
  const file = fileOf(root)
  if (!existsSync(file)) return []
  const entries = []
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue
    try {
      const e = JSON.parse(line)
      if (!validateLifecycleEntry(e)) entries.push(e)
    } catch {}
  }
  return entries
}

export function lifecycleSummary(root = process.cwd(), { limit = 20, only = null } = {}) {
  let all = readLifecycle(root)
  if (only) all = all.filter(e => e.module === only || e.module === '*')
  const latest = new Map()
  for (const e of all) if (e.module !== '*') latest.set(e.module, e)
  return {
    recent: all.slice(-limit).reverse(),
    unconfirmed: all.filter(e => e.status === 'unconfirmed').slice(-10).reverse(),
    latest: Object.fromEntries(latest),
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  const args = process.argv.slice(2)
  try {
    if (args[0] === 'record') {
      if (args.length < 4) throw new Error('用法：record <module> <op> <status> [detail]')
      const [, module, op, status, ...detail] = args
      recordLifecycle({ module, op, status, detail: detail.join(' ') })
      console.log(`已记录生命周期：${module} ${op} [${status}]`)
    } else if (args[0] === 'list') {
      let limit = 20, json = false, only = null
      for (let i = 1; i < args.length; i++) {
        if (args[i] === '--json') json = true
        else if (args[i] === '--limit') limit = Number(args[++i])
        else if (args[i] === '--only') only = args[++i] || null
        else throw new Error(`未知选项：${args[i]}`)
      }
      const s = lifecycleSummary(process.cwd(), { limit, only })
      if (json) console.log(JSON.stringify(s, null, 2))
      else for (const e of s.recent) console.log(`${e.time}  ${e.module}  ${e.op}  [${e.status}]${e.detail ? `  ${e.detail}` : ''}`)
    } else throw new Error('用法：record <module> <op> <status> [detail] | list [--limit N] [--json] [--only mod]')
  } catch (err) {
    console.error(err.message)
    process.exitCode = 1
  }
}
