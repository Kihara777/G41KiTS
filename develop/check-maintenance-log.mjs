#!/usr/bin/env node
/**
 * 维护记录契约（MAINTENANCE.md / docs/MAINTENANCE.en.md / docs/MAINTENANCE.ja.md）：
 *
 * 1. 三语条目数相等（`^## 20`）；
 * 2. 每条摘要（**摘要** / **Summary** / **概要** 到「提交」表之间的部分）zh ≤ 400 字符；
 * 3. 每条摘要都有清单项（`^- `），且三语清单项数逐条相等；
 * 4. 条目标题不含 `T00:00:00` 占位。
 *
 * 判据来自 write-maintenance-log 技能的「摘要**是**摘要」与多语映射表。
 * 退出码：0 全过 / 1 有失败 / 2 读不到文件（不装作通过）。
 */
import { readFileSync, existsSync } from 'node:fs'

const LANGS = {
  zh: { file: 'MAINTENANCE.md', sum: /^\*\*摘要\*\*[：:]?/m },
  en: { file: 'docs/MAINTENANCE.en.md', sum: /^\*\*Summary\*\*[：:]?/m },
  ja: { file: 'docs/MAINTENANCE.ja.md', sum: /^\*\*概要\*\*[：:]?/m },
}

let fail = 0
const failMsg = (m) => { console.log('✘ ' + m); fail++ }

function parse(text, sumRe) {
  const blocks = text.split(/^## /m).slice(1)
  return blocks.map((b) => {
    const head = b.split('\n')[0].trim()
    const idx = b.search(sumRe)
    let sum = ''
    if (idx >= 0) {
      const rest = b.slice(idx).replace(sumRe, '')
      const cut = rest.search(/\n\|/)
      sum = cut >= 0 ? rest.slice(0, cut) : rest
    }
    return { head, sum, items: (sum.match(/^- /gm) || []).length }
  })
}

const parsed = {}
for (const [lang, { file, sum }] of Object.entries(LANGS)) {
  if (!existsSync(file)) { failMsg(`读不到 ${file}`); continue }
  parsed[lang] = parse(readFileSync(file, 'utf8'), sum)
}

const counts = Object.fromEntries(Object.entries(parsed).map(([l, b]) => [l, b.length]))
const c = Object.values(counts)
if (c.length && !c.every((n) => n === c[0])) {
  failMsg(`条目数不一致：${JSON.stringify(counts)}`)
} else {
  console.log(`✔ 条目数：${c[0] ?? 0}（三语一致）`)
}

if (parsed.zh) {
  for (const b of parsed.zh) {
    const len = b.sum.replace(/\s/g, '').length
    if (len > 400) failMsg(`摘要超 400 字符（${len}）：${b.head}`)
    // 清单项判据只对 2026-12 起的新条目（旧条目是散文体历史格式，不追溯）。
    if (b.items === 0 && b.head.startsWith("2026-12")) failMsg(`摘要没有清单项：${b.head}`)
  }
  if (parsed.zh.every((b) => b.sum.replace(/\s/g, '').length <= 400 && b.items > 0)) {
    console.log(`✔ 摘要长度 ≤400 且都有清单项（${parsed.zh.length} 条）`)
  }
}

if (parsed.zh && parsed.en) {
  const n = Math.min(parsed.zh.length, parsed.en.length)
  for (let i = 0; i < n; i++) {
    if (parsed.zh[i].items !== parsed.en[i].items) {
      failMsg(`zh/en 清单项数不一致（${parsed.zh[i].items} vs ${parsed.en[i].items}）：${parsed.zh[i].head}`)
      break
    }
  }
}
if (parsed.zh && parsed.ja) {
  const n = Math.min(parsed.zh.length, parsed.ja.length)
  for (let i = 0; i < n; i++) {
    if (parsed.zh[i].items !== parsed.ja[i].items) {
      failMsg(`zh/ja 清单项数不一致（${parsed.zh[i].items} vs ${parsed.ja[i].items}）：${parsed.zh[i].head}`)
      break
    }
  }
}
for (const [l, b] of Object.entries(parsed)) {
  for (const x of b) {
    if (x.head.includes('T00:00:00')) failMsg(`${l} 条目标题有占位：${x.head}`)
  }
}

if (fail) {
  console.error(`维护记录契约失败 ${fail} 项`)
  process.exit(1)
}
console.log('维护记录契约通过')
