#!/usr/bin/env node
/**
 * check-doc-sync.mjs — 文档四语同步检查（zh 为准）。
 *
 * 判据（可失败）：
 *   1. 有译文的文档（docs/<lang>/<same>.md）：`## ` 章节数必须与 zh 相等；
 *   2. zh 里出现的命令（`./g41.sh <cmd>`、`kits <cmd>`）必须逐条出现在译文里；
 *   3. 缺译文的 zh 文档只列名单（不判失败：不是每篇都要译）。
 *
 * 用：node develop/check-doc-sync.mjs [--self-test]
 * 退出码：0 全部对齐 / 1 有失败 / 2 读不到 docs。
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..')
const LANGS = ['en', 'ja', 'pcn']

export function sectionCount(t) {
  return (t.match(/^## /gm) || []).length
}

export function commands(t) {
  const set = new Set()
  for (const m of t.matchAll(/\.\/g41\.sh [a-z][a-z0-9-]*/g)) set.add(m[0])
  for (const m of t.matchAll(/\bkits [a-z][a-z0-9-]+/g)) set.add(m[0])
  return set
}

export function checkPair(zh, tr, label) {
  const errs = []
  const a = sectionCount(zh)
  const b = sectionCount(tr)
  if (a !== b) errs.push(`${label}: 章节数 ${b} ≠ zh 的 ${a}`)
  const c = commands(zh)
  const t = commands(tr)
  const missing = [...c].filter((x) => !t.has(x))
  if (missing.length) errs.push(`${label}: 缺命令 ${missing.join(', ')}`)
  return errs
}

function selfTest() {
  const zh = '# t\n## 一、A\n## 二、B\n\n./g41.sh kits deploy\nkits reconcile\n'
  const good = '# t\n## 1. A\n## 2. B\n\n./g41.sh kits deploy\nkits reconcile\n'
  const badSec = '# t\n## 1. A\n\n./g41.sh kits deploy\nkits reconcile\n'
  const badCmd = '# t\n## 1. A\n## 2. B\n\n./g41.sh kits deploy\n'
  const e1 = checkPair(zh, good, 'good')
  const e2 = checkPair(zh, badSec, 'badSec')
  const e3 = checkPair(zh, badCmd, 'badCmd')
  let fail = 0
  if (e1.length) { console.log('✘ 好样本报错: ' + e1.join('; ')); fail++ }
  if (!e2.some((x) => x.includes('章节数'))) { console.log('✘ 章节数坏样本没抓到'); fail++ }
  if (!e3.some((x) => x.includes('缺命令'))) { console.log('✘ 命令坏样本没抓到'); fail++ }
  if (!fail) console.log('自证通过（好样本 0 错 / 章节坏样本抓 / 命令坏样本抓）')
  process.exit(fail ? 1 : 0)
}

if (process.argv.includes('--self-test')) selfTest()

const zhDir = join(REPO, 'docs', 'zh')
if (!existsSync(zhDir)) { console.log('读不到 docs/zh'); process.exit(2) }
let fail = 0
const untranslated = []
const zhFiles = readdirSync(zhDir).filter((f) => f.endsWith('.md')).sort()
for (const f of zhFiles) {
  const zh = readFileSync(join(zhDir, f), 'utf8')
  let any = false
  for (const l of LANGS) {
    const tf = join(REPO, 'docs', l, f)
    if (!existsSync(tf)) continue
    any = true
    const errs = checkPair(zh, readFileSync(tf, 'utf8'), `${l}/${f}`)
    for (const e of errs) { console.log('✘ ' + e); fail++ }
  }
  if (!any) untranslated.push(f)
}
if (untranslated.length) console.log(`未译（信息，不算失败）：${untranslated.join(', ')}`)
if (fail) { console.log(`文档同步失败 ${fail} 项`); process.exit(1) }
console.log(`文档同步：${zhFiles.length} 篇 zh 检查通过（缺译文的列了名单）`)
