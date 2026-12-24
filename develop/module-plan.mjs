// CLI 与 Job 共用的离线预检。只访问目标的依赖闭包；全量时检查整个目录。
import {existsSync, readFileSync, readdirSync, lstatSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const json = file => JSON.parse(readFileSync(file, 'utf8'));
const disabled = m => existsSync(`state/disabled/${m}`);
const validName = m => typeof m === 'string' && /^[a-z0-9][a-z0-9_-]{0,61}[a-z0-9]$|^[a-z0-9]$/.test(m);
const check = (ok, why) => { if (!ok) throw new Error(why); };

export function plan(target, mode = 'validate') {
  const types = json('kits/types.json').types;
  const names = readdirSync('kits', {withFileTypes:true}).filter(e => e.isDirectory()).map(e => e.name);
  check(names.length && (!target || (validName(target) && names.includes(target))), `模块不存在或名称非法：${target || 'kits/'}`);
  function dependencyClosure(name) {
    const info = json(`kits/${name}/info.json`);
    return [...(info.depends ?? []).filter(d => d !== 'core'), ...(Array.isArray(info.requires) ? info.requires : [])];
  }
  function toggleCheck(name) {
    const info = json(`kits/${name}/info.json`);
    check(info.kind && info.kind !== 'inject', `${name}: 不可单独启停 core 或注入模块`);
    const pod = name.replaceAll('_','-');
    check((!info.k3s?.pod || info.k3s.pod === pod) && names.every(other => other === name ||
      (other.replaceAll('_','-') !== pod && (json(`kits/${other}/info.json`).k3s?.pod ?? null) !== pod)),
      `${name}: 共享 Pod 或对象重名，拒绝单独操作`);
  }
  function reverseClosure(name) {
    if (mode === 'dependents' || mode === 'cascade') {
      const rev = new Map(names.map(n => [n, []]));
      for (const n of names) {
        for (const dep of dependencyClosure(n)) {
          if (rev.has(dep)) rev.get(dep).push(n);
        }
      }
      const out = [], seen = new Set();
      const walk = x => {
        if (seen.has(x)) return;
        seen.add(x);
        for (const d of rev.get(x) ?? []) walk(d);
        out.push(x);
      };
      walk(name);
      return out;
    }
    return null;
  }
  if (mode === 'dependents' || mode === 'cascade') {
    check(target, '需要模块名');
    const order = reverseClosure(target);
    if (mode === 'cascade') for (const name of order) toggleCheck(name);
    return order;
  }
  const langs = ['zh', 'en', 'ja'];
  const i18nKeys = { zh: new Set(), en: new Set(), ja: new Set() };
  for (const name of names) {
    const per = {};
    for (const lang of langs) {
      const f = `kits/${name}/i18n/${lang}.json`;
      if (!existsSync(f)) { per[lang] = null; continue; }
      const j = json(f);
      check(j && typeof j === 'object' && !Array.isArray(j), `${name}: i18n/${lang}.json 应为对象`);
      const ks = new Set();
      for (const [k, v] of Object.entries(j)) {
        if (k === 'ui') {
          check(v && typeof v === 'object' && !Array.isArray(v), `${name}: i18n/${lang}.json ui 应为对象`);
          for (const [uk, uv] of Object.entries(v)) {
            check(typeof uv === 'string', `${name}: i18n/${lang}.json ui.${uk} 应为字符串`);
            ks.add(uk);
          }
        } else {
          check(typeof v === 'string' || (Array.isArray(v) && v.every(x => typeof x === 'string')),
            `${name}: i18n/${lang}.json ${k} 应为字符串或字符串数组`);
          ks.add(k);
        }
      }
      for (const k of ks) i18nKeys[lang].add(k);
      per[lang] = ks;
    }
    const have = langs.filter(l => per[l]);
    if (have.length) {
      check(have.length === langs.length, `${name}: i18n 缺少语言文件（${langs.filter(l => !per[l]).join('/')}）`);
      for (const lang of langs.slice(1)) {
        check(per[lang].size === per.zh.size && [...per.zh].every(k => per[lang].has(k)),
          `${name}: i18n ${lang} 与 zh 键集不一致`);
      }
    }
  }
  const needKey = (m, where, key) => {
    check(typeof key === 'string' && /^[A-Za-z0-9_]+$/.test(key), `${m}: ${where} 文案键无效 ${JSON.stringify(key)}`);
    for (const lang of langs) check(i18nKeys[lang].has(key), `${m}: ${where} 缺少 ${lang} 文案键 ${key}`);
  };
  const checkItem = (m, where, it) => {
    check(it && typeof it === 'object' && !Array.isArray(it), `${m}: ${where} 应为对象`);
    const extra = Object.keys(it).filter(k => !['icon', 'label', 'href', 'desc'].includes(k));
    check(!extra.length, `${m}: ${where} 含未知字段 ${extra.join(',')}`);
    needKey(m, where, it.label);
    check(typeof it.href === 'string' && it.href.trim(), `${m}: ${where} 缺 href`);
    if (it.icon !== undefined) check(typeof it.icon === 'string', `${m}: ${where} icon 应为字符串`);
    if (it.desc !== undefined) {
      const ds = Array.isArray(it.desc) ? it.desc : [it.desc];
      check(ds.length && ds.every(x => typeof x === 'string'), `${m}: ${where} desc 应为字符串或字符串数组`);
      for (const d of ds) if (/^[A-Za-z0-9_]+$/.test(d)) needKey(m, `${where} desc`, d);
    }
  };
  const stale = [
    [/Hexo/i, 'Hexo（已移除的博客）'],
    [/\btile_blog\b/, 'tile_blog（已移除的磁贴）'],
    [/llama-cpp-rocm/, 'llama-cpp-rocm（已废弃）'],
    [/mcp-searxng/, 'mcp-searxng（已废弃）'],
    [/obs-bilibili-stream/, 'obs-bilibili-stream（已废弃）'],
    [/comfyui-rocm/, 'comfyui-rocm（已废弃）'],
    [/2600:8500:2002:3179:160:251:214:39/, '旧 DNS IPv6 前缀'],
  ];
  function scanStale(m, f, o) {
    if (typeof o === 'string') {
      for (const [re, label] of stale) check(!re.test(o), `${m}: ${f} 含过时标记「${label}」`);
    } else if (Array.isArray(o)) {
      for (const x of o) scanStale(m, f, x);
    } else if (o && typeof o === 'object') {
      for (const x of Object.values(o)) scanStale(m, f, x);
    }
  }
  function checkContent(m, t, f, data) {
    if (t === 'tile') {
      check(data && typeof data === 'object' && !Array.isArray(data), `${m}: tile.json 应为对象`);
      const extra = Object.keys(data).filter(k => !['id', 'icon', 'label', 'type', 'embed', 'sections', 'items'].includes(k));
      check(!extra.length, `${m}: tile.json 含未知字段 ${extra.join(',')}`);
      check(typeof data.id === 'string' && data.id.trim(), `${m}: tile.json 缺 id`);
      check(typeof data.icon === 'string' && data.icon.trim(), `${m}: tile.json 缺 icon`);
      if (data.embed !== undefined) check(typeof data.embed === 'string', `${m}: tile.json embed 应为字符串`);
      needKey(m, 'tile.json label', data.label);
      if (data.type === 'guide') {
        check(Array.isArray(data.sections) && data.sections.length, `${m}: tile.json guide 缺 sections`);
        for (const s of data.sections) {
          check(s && typeof s === 'object' && !Array.isArray(s), `${m}: tile.json section 应为对象`);
          const keys = Object.keys(s);
          check(keys.length && keys.every(k => ['h', 'p', 'pre'].includes(k)), `${m}: tile.json section 字段无效 ${keys.join(',')}`);
          for (const k of keys) check(typeof s[k] === 'string' && s[k].trim(), `${m}: tile.json section ${k} 应为非空字符串`);
          for (const k of ['h', 'p']) {
            if (typeof s[k] === 'string' && /^[A-Za-z0-9_]+$/.test(s[k])) needKey(m, `tile.json ${k}`, s[k]);
          }
        }
      } else if (data.type === 'list') {
        check(Array.isArray(data.items), `${m}: tile.json list 缺 items 数组`);
        for (const it of data.items) checkItem(m, 'tile.json item', it);
      } else {
        check(false, `${m}: tile.json type 无效：${data.type}`);
      }
    } else if (t === 'app') {
      check(Array.isArray(data) && data.length, `${m}: app.json 应为非空数组`);
      for (const it of data) checkItem(m, 'app.json item', it);
    } else if (t === 'link') {
      check(data && typeof data === 'object' && !Array.isArray(data), `${m}: link.json 应为对象`);
      const extra = Object.keys(data).filter(k => !['short', 'target', 'icon', 'desc'].includes(k));
      check(!extra.length, `${m}: link.json 含未知字段 ${extra.join(',')}`);
      check(typeof data.short === 'string' && /^\/[A-Za-z0-9._-]+$/.test(data.short), `${m}: link.json short 无效`);
      check(typeof data.target === 'string' && /^https?:\/\//.test(data.target), `${m}: link.json target 应为 http(s) URL`);
      check(typeof data.icon === 'string' && data.icon.trim(), `${m}: link.json 缺 icon`);
      check(Array.isArray(data.desc) && data.desc.length, `${m}: link.json desc 应为非空数组`);
      for (const k of data.desc) needKey(m, 'link.json desc', k);
    } else if (t === 'i18n') {
      check(data && typeof data === 'object' && !Array.isArray(data), `${m}: i18n 应为对象`);
    }
    scanStale(m, f, data);
  }
  const shorts = new Map();
  for (const name of names) {
    const f = `kits/${name}/link.json`;
    if (!existsSync(f)) continue;
    const short = json(f).short;
    if (typeof short !== 'string') continue;
    check(!shorts.has(short), `短链接 ${short} 重复：${shorts.get(short)} 与 ${name}`);
    shorts.set(short, name);
  }
  const seen = new Map(), visiting = new Set(), aliases = new Map();
  function visit(m) {
    if (seen.has(m)) return;
    check(validName(m) && names.includes(m), `${[...visiting,m].join(' → ')}: 依赖不存在或名称非法`);
    check(!visiting.has(m), `依赖环：${[...visiting,m].join(' → ')}`);
    visiting.add(m);
    const base = `kits/${m}`, info = json(`${base}/info.json`);
    check(info && typeof info.name === 'string' && info.name.trim(), `${m}: info.json 需要 name`);
    check(info.kind === undefined || ['content','service','both','site-only','inject'].includes(info.kind), `${m}: kind 无效`);
    if (info.version !== undefined) check(typeof info.version === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(info.version), `${m}: version 无效`);
    const cr = m.replaceAll('_','-');
    check(!aliases.has(cr), `CR 名冲突：${m} 与 ${aliases.get(cr)}`);
    aliases.set(cr,m);
    for (const key of ['content','local','depends','requires']) {
      if (key in info) check(Array.isArray(info[key]) && new Set(info[key]).size === info[key].length, `${m}: ${key} 应为不重复的数组`);
    }
    for (const dep of dependencyClosure(m)) {
      visit(dep);
      if (mode !== 'closure') {
        check((disabled(m) && !(mode === 'enable' && m === target)) || !disabled(dep), `${m} 的依赖 ${dep} 已禁用`);
      }
    }
    if (['content','both'].includes(info.kind)) check(info.content?.length, `${m}: content 缺失`);
    for (const t of info.content ?? []) {
      const spec = types[t];
      check(spec?.content === true, `${m}: content 类型 ${t} 无效`);
      const src = `${base}/${spec.file}`;
      const files = spec.shape === 'dir' ? readdirSync(src).filter(f => f.endsWith('.'+spec.ext)).map(f => `${src}/${f}`) : [src];
      check(files.length, `${src}: 内容为空`);
      for (const f of files) { check(lstatSync(f).isFile(), `${f} 非普通文件`); checkContent(m, t, f, json(f)); }
    }
    const workload = existsSync(`${base}/k3s`) && readdirSync(`${base}/k3s`).some(f => /\.ya?ml$/.test(f));
    if (['service','both'].includes(info.kind)) check(workload, `${m}: 缺少 k3s 清单`);
    const pdir = typeof info.persist === 'string' ? info.persist : info.persist?.dir;
    if (info.persist !== undefined && info.persist !== null) {
      check(typeof info.persist === 'string' || (typeof info.persist === 'object' && !Array.isArray(info.persist)), `${m}: persist 应为字符串或对象`);
      check(typeof pdir === 'string' && /^\.[A-Za-z0-9_-]+$/.test(pdir), `${m}: persist 路径无效（应为 .name）`);
      if (typeof info.persist === 'object') check(info.persist.survive === undefined || typeof info.persist.survive === 'boolean', `${m}: persist.survive 应为布尔值`);
    }
    if (info.kind === 'site-only') {
      const siteDir = `${base}/site`;
      const hasConfs = existsSync(siteDir) && readdirSync(siteDir).some(f => f.endsWith('.conf'));
      const hasLayout = Array.isArray(info.site?.layout) && info.site.layout.length > 0;
      check(hasConfs || hasLayout, `${m}: kind=site-only 但没有 site/*.conf 或非空 site.layout`);
    }
    if (info.kind === 'inject') {
      check(info.inject && typeof info.inject === 'object' && typeof info.inject.from === 'string' && typeof info.inject.configmap === 'string' && info.inject.configmap.trim(),
        `${m}: kind=inject 需要 inject.from 与 inject.configmap`);
      check(existsSync(`${base}/${info.inject.from}`), `${m}: inject.from 目录不存在`);
    }
    const paths = new Set();
    for (const entry of info.local ?? []) {
      check(entry && typeof entry === 'object' && !Array.isArray(entry), `${m}: local 项应为对象`);
      const path = entry.file ?? entry.dir;
      check(typeof path === 'string' && path.split('/').every(s => s && s !== '..' && s !== '.'), `${m}: local 路径无效`);
      if (entry.to !== undefined) check(typeof entry.to === 'string' && entry.to.split('/').every(s => s && s !== '..' && s !== '.'), `${m}: local to 路径无效`);
      check(!paths.has(path), `${m}: 重复 local ${path}`);
      paths.add(path);
      const src = `${base}/.local/${path}`;
      if (mode === 'enable' && m === target) check(existsSync(src), `${m}: MissingLocal ${path}`);
      if (existsSync(src)) check(entry.dir ? lstatSync(src).isDirectory() : lstatSync(src).isFile(), `${m}: local ${path} 类型不符`);
    }
    if (!pdir && (info.local ?? []).some(e => e && e.to !== undefined)) check(false, `${m}: local 的 to 需要先声明 persist`);
    if (m === target && ['only','disable','enable'].includes(mode)) {
      const pod = m.replaceAll('_','-');
      check((!info.k3s?.pod || info.k3s.pod === pod) && names.every(other => other === m ||
        (other.replaceAll('_','-') !== pod && json(`kits/${other}/info.json`).k3s?.pod !== pod)), `${m}: 共享 Pod 或对象重名，拒绝单独操作`);
    }
    if (mode === 'only' && m === target) {
      check(workload && !info.requires?.length && !disabled(m), `${m}: 禁用、需编排或无独立工作负载，不能单独部署；检查后使用全量 kits deploy`);
    }
    if (['disable','enable'].includes(mode) && target === m) {
      check(info.kind && info.kind !== 'inject', `${m}: 不可单独启停 core 或注入模块`);
      for (const other of names) {
        const j = json(`kits/${other}/info.json`);
        if (mode === 'disable' && !disabled(other)) check(![...(j.depends??[]),...(j.requires??[])].includes(m), `${other} 仍依赖 ${m}`);
      }
    }
    visiting.delete(m);
    seen.set(m,info);
  }
  for (const name of target ? [target] : names) visit(name);
  if (mode === 'closure') {
    for (const name of seen.keys()) if (disabled(name)) toggleCheck(name);
  }
  return [...seen.keys()];
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [mode,target] = process.argv.slice(2);
    const names = plan(target, mode);
    if (['install','closure','dependents','cascade'].includes(mode)) console.log(names.join('\n'));
  } catch (err) { console.error('校验失败：'+err.message); process.exitCode = 1; }
}
