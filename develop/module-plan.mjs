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
      check(disabled(m) || !disabled(dep) || (mode === 'enable' && dep === target), `${m} 的依赖 ${dep} 已禁用`);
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
    if (mode === 'only' && m === target) {
      check(workload && !info.k3s?.pod && !info.requires?.length && !disabled(m), `${m}: 禁用、共享 Pod、需编排或无独立工作负载，不能单独部署；检查后使用全量 kits deploy`);
    }
    if (['disable','enable'].includes(mode) && target === m) {
      check(info.kind && !info.k3s?.pod, `${m}: 不可单独启停 core 或 Pod 组`);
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
