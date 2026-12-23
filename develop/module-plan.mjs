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
    for (const dep of [...(info.depends ?? []).filter(d => d !== 'core'), ...(info.requires ?? [])]) {
      visit(dep);
      check((disabled(m) && !(mode === 'enable' && m === target)) || !disabled(dep), `${m} 的依赖 ${dep} 已禁用`);
    }
    if (['content','both'].includes(info.kind)) check(info.content?.length, `${m}: content 缺失`);
    for (const t of info.content ?? []) {
      const spec = types[t];
      check(spec?.content === true, `${m}: content 类型 ${t} 无效`);
      const src = `${base}/${spec.file}`;
      const files = spec.shape === 'dir' ? readdirSync(src).filter(f => f.endsWith('.'+spec.ext)).map(f => `${src}/${f}`) : [src];
      check(files.length, `${src}: 内容为空`);
      for (const f of files) { check(lstatSync(f).isFile(), `${f} 非普通文件`); json(f); }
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
  return [...seen.keys()];
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [mode,target] = process.argv.slice(2);
    const names = plan(target, mode);
    if (mode === 'install') console.log(names.join('\n'));
  } catch (err) { console.error('校验失败：'+err.message); process.exitCode = 1; }
}
