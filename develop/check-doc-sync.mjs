#!/usr/bin/env node
/** 只查一级正文和 README 的结构，不判断译文质量；pcn 选译，承诺的页面不能消失。 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
const requiredPcn = new Set([
  'kits-contract-audit.md', 'kits-module-guide.md', 'kits-reconciler-v2.md', 'kits-spec-v2.md',
  '1gb-stability.md', 'deploy-playbook.md', 'k3s-facility-assessment.md', 'nginx-native-acme-assessment.md',
])
const langs = ['zh', 'en', 'ja', 'pcn']
const page = (lang, name) => name === 'README.md'
  ? (lang === 'zh' ? name : `docs/README.${lang}.md`)
  : `docs/${lang}/${name}`

function prose(t) {
  return t.replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm, '')
}
export function sectionCount(t) {
  return (prose(t).match(/^##[ \t]+\S/gm) || []).length
}
export function commands(t) {
  const set = new Set()
  for (const m of t.matchAll(/\.\/g41\.sh[ \t]+[a-z][a-z0-9-]*/g)) set.add(m[0].replace(/\s+/g, ' '))
  for (const m of t.matchAll(/\bkits[ \t]+([a-z][a-z0-9-]+)/g)) set.add(`kits ${m[1]}`)
  return set
}
export function checkPair(zh, tr, label) {
  const errs = []
  const a = sectionCount(zh), b = sectionCount(tr)
  if (a !== b) errs.push(`${label}: 章节数 ${b} ≠ zh 的 ${a}`)
  const c = commands(zh), t = commands(tr)
  const missing = [...c].filter(x => !t.has(x))
  if (missing.length) errs.push(`${label}: 缺命令 ${missing.join(', ')}`)
  return errs
}

// 独立收集每种语言。即使整个目录丢失，也能从其它语言和必译清单反推出缺页。
function checkPages(pages, names, exists) {
  const errs = []
  for (const name of names) {
    const selected = requiredPcn.has(name) || pages.has(page('pcn', name))
    const expected = langs.filter(l => l !== 'pcn' || selected)
    const zh = pages.get(page('zh', name))
    for (const l of expected) {
      const f = page(l, name), text = pages.get(f)
      if (text == null) { errs.push(`${f}: 缺${l === 'zh' ? '原文' : '译文'}`); continue }
      if (!text.trim()) { errs.push(`${f}: 空文档`); continue }
      if (l !== 'zh' && zh) errs.push(...checkPair(zh, text, f))
      const targets = new Set(), body = prose(text)
      if (l === 'pcn' && /[\p{Script=Katakana}\p{Script=Hiragana}]/u.test(body)) {
        errs.push(`${f}: 代码块外仍有假名`)
      }
      for (const [, href] of body.matchAll(/\]\(([^\s)#]+)(?:#[^)]*)?\)/g)) {
        if (/^(?:[a-z]+:|\/)/i.test(href)) continue
        const target = resolve(repo, dirname(f), href)
        targets.add(target)
        if (!exists(target)) errs.push(`${f}: 相对链接不存在 ${href}`)
      }
      if (selected || name === 'README.md') {
        for (const other of expected) {
          if (other !== l && !targets.has(resolve(repo, page(other, name)))) {
            errs.push(`${f}: 缺同页语言链接 ${other}`)
          }
        }
      }
    }
  }
  return errs
}

function selfTest() {
  const good = '# t\n## A\n## B\n./g41.sh kits deploy\nkits reconcile\n'
  assert.deepEqual(checkPair(good, good, 'ok'), [])
  assert.match(checkPair(good, good.replace('## B', '```\n## B\n```'), 'bad').join(), /章节数/)
  assert.match(checkPair(good, good.replace('kits reconcile', ''), 'bad').join(), /缺命令/)
  const name = 'deploy-playbook.md'
  const pages = new Map(langs.map(l => [page(l, name), good + langs.filter(x => x !== l).map(x => `[${x}](../${x}/${name})`).join(' ')]))
  const test = () => checkPages(pages, [name], () => true)
  assert.deepEqual(test(), [])
  assert.match(checkPages(pages, [name], () => false).join(), /相对链接不存在/)
  pages.set(page('pcn', name), good + '```\n例のみ\n```\n')
  assert.match(test().join(), /缺同页语言链接/)
  assert.doesNotMatch(test().join(), /假名/)
  pages.set(page('pcn', name), good + '例のみ')
  assert.match(test().join(), /假名/)
  pages.delete(page('pcn', name))
  assert.match(test().join(), /pcn\/deploy-playbook.md: 缺译文/)
  pages.set(page('en', name), ' ')
  pages.delete(page('zh', name))
  assert.match(test().join(), /空文档/)
  assert.match(test().join(), /缺原文/)
  assert.match(checkPages(new Map(), requiredPcn, () => false).join(), /缺原文/)
  assert.match(checkPages(new Map(), ['README.md'], () => false).join(), /README.en.md: 缺译文/)
  assert.deepEqual(checkPages(new Map(langs.slice(0, 3).map(l => [page(l,'optional.md'), good])), ['optional.md'], () => true), [])
  console.log('自证通过：完整样本、章节、命令、死链、语言链接、假名、缺单语、空文档、缺原文、空目录、README、可选译文')
}

function main() {
  const names = new Set(['README.md', ...requiredPcn])
  const pages = new Map()
  for (const l of langs) {
    const dir = join(repo, 'docs', l)
    if (!existsSync(dir)) continue
    for (const f of readdirSync(dir)) if (f.endsWith('.md')) names.add(f)
  }
  for (const f of names) for (const l of langs) {
    const p = page(l, f)
    if (existsSync(join(repo, p))) pages.set(p, readFileSync(join(repo, p), 'utf8'))
  }
  const errs = checkPages(pages, names, existsSync)
  for (const e of errs) console.error(`✘ ${e}`)
  if (errs.length) { console.error(`文档同步失败 ${errs.length} 项`); return 1 }
  const pcn = [...names].filter(f => pages.has(page('pcn', f))).length
  console.log(`文档结构同步：zh/en/ja 各 ${names.size - 1} 篇 + README；pcn 选译 ${pcn} 篇（必需 ${requiredPcn.size}）`)
  return 0
}

if (process.argv.includes('--self-test')) selfTest()
else {
  try { process.exitCode = main() }
  catch (err) { console.error(`文档读取失败：${err.message}`); process.exitCode = 2 }
}
