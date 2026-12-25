// 仅操作本地发布状态。夹具移出 kits 后保留归档，不递归删除现场内容。
// 升降级记录 state/versions/<m>.history（滚动保留最近 HIST_MAX 条）；在线发布仍写 .prev 供旧流程/人工查看。
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { plan } from './module-plan.mjs';
import { depsOf, sharedPodConflict } from './module-rules.mjs';
import { recordLifecycle, validateLifecycleEntry } from './module-lifecycle.mjs';
const [op, m, ...tail] = process.argv.slice(2);
const check = (v, why) => { if (!v) throw new Error(why); };
const read = p => readFileSync(p,'utf8');
const json = p => JSON.parse(read(p));
const save = (p,v) => {
  const tmp = `${p}.tmp.${process.pid}`;
  writeFileSync(tmp,v,{flag:'wx',mode:existsSync(p) ? lstatSync(p).mode : 0o600});
  renameSync(tmp,p);
};
const VERSION_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
const HIST_MAX = 30;
const dir = `kits/${m}`;
const prevFile = () => `state/versions/${m}.prev`;
const histFile = () => `state/versions/${m}.history`;
const moduleNameOk = () => /^[a-z0-9][a-z0-9_-]*$/.test(m || '');

function fixture() {
  const src = `develop/fixtures/${m}`, mark = `${dir}/.kits-fixture`;
  check(/^test_[a-z0-9_-]+$/.test(m) && !tail.length && lstatSync(src).isDirectory() && existsSync(`${src}/info.json`), '不是合法夹具');
  if (op === 'create') {
    mkdirSync(dir);
    cpSync(src,dir,{recursive:true});
    if (existsSync(`${dir}/local`)) renameSync(`${dir}/local`,`${dir}/.local`);
    writeFileSync(mark,m,{flag:'wx'});
    console.log(`夹具已生成：${dir}`);
  } else {
    check(lstatSync(dir).isDirectory() && lstatSync(mark).isFile() && read(mark) === m, '没有夹具所有权标记，拒绝移除');
    mkdirSync('state/fixtures',{recursive:true});
    const archive = `state/fixtures/${m}-${Date.now()}`;
    renameSync(dir,archive);
    const marker = `state/disabled/${m}`, hadMarker = existsSync(marker);
    if (hadMarker) rmSync(marker,{force:true});
    console.log(`夹具已移出 kits，现场保留在 ${archive}${hadMarker ? '；已清理残留禁用标记' : ''}`);
  }
}

function readHistory() {
  const f = histFile();
  if (!existsSync(f)) return [];
  let entries;
  try { entries = JSON.parse(read(f)); } catch { throw new Error(`历史记录无法解析：${f}`); }
  check(Array.isArray(entries), `历史记录格式无效：${f}`);
  for (const e of entries) {
    check(e && typeof e === 'object' && typeof e.from === 'string' && typeof e.to === 'string'
      && typeof e.time === 'string' && ['upgrade','rollback'].includes(e.op)
      && ['apply','metadata'].includes(e.mode)
      && ['pending','applied','metadata','unconfirmed'].includes(e.status), `历史记录条目无效：${f}`);
  }
  return entries;
}
function writeHistory(entries) {
  mkdirSync('state/versions',{recursive:true});
  save(histFile(), JSON.stringify(entries.slice(-HIST_MAX),null,2)+'\n');
}

function showHistory() {
  check(moduleNameOk() && tail.length === 0, '用法：history <mod>');
  check(existsSync(`${dir}/info.json`), `模块不存在：${m}`);
  const info = json(`${dir}/info.json`), cur = info.version ?? 'local';
  console.log(`${m}: 当前 ${cur}`);
  const entries = readHistory();
  if (!entries.length) {
    const prev = existsSync(prevFile()) ? read(prevFile()).trim() : '';
    console.log(prev ? `上一版记录：${prev}` : '暂无升降级历史');
    return;
  }
  for (const e of entries.slice().reverse()) {
    console.log(`${e.time}  ${e.op}  ${e.from} → ${e.to}  [${e.mode}/${e.status}]`);
  }
}

function audit() {
  const issues = [];
  const names = new Set();
  if (existsSync('kits')) {
    for (const e of readdirSync('kits',{withFileTypes:true})) {
      if (e.isDirectory() && existsSync(`kits/${e.name}/info.json`)) names.add(e.name);
    }
  }
  const infos = new Map();
  for (const name of names) {
    try { infos.set(name, json(`kits/${name}/info.json`)); } catch { infos.set(name, null); }
  }
  const disabled = new Set(existsSync('state/disabled') ? readdirSync('state/disabled') : []);
  const infoOf = name => infos.get(name);
  if (existsSync('state/disabled')) {
    for (const name of readdirSync('state/disabled')) {
      if (!names.has(name)) { issues.push(`禁用标记指向不存在的模块：state/disabled/${name}`); continue; }
      const info = infos.get(name);
      if (!info) { issues.push(`禁用模块声明不可解析：${name}`); continue; }
      if (!info.kind || info.kind === 'inject') {
        issues.push(`禁用标记落在不可启停模块：${name}（kind=${info.kind ?? 'core'}）`);
      } else if (sharedPodConflict(name, info, names, infoOf)) {
        issues.push(`禁用标记落在共享 Pod 模块：${name}`);
      }
    }
  }
  for (const name of names) {
    const info = infos.get(name);
    if (!info) continue;
    for (const dep of depsOf(info)) {
      if (!names.has(dep)) issues.push(`模块 ${name} 依赖不存在的模块 ${dep}`);
      else if (!disabled.has(name) && disabled.has(dep)) issues.push(`启用模块 ${name} 依赖已禁用模块 ${dep}`);
    }
  }
  if (existsSync('state/versions')) {
    for (const f of readdirSync('state/versions')) {
      const m = f.match(/^([a-z0-9][a-z0-9_-]*)\.(prev|history)$/);
      if (!m) { issues.push(`state/versions 含无法识别的文件：${f}`); continue; }
      if (!names.has(m[1])) issues.push(`版本记录指向不存在的模块：state/versions/${f}`);
      const p = `state/versions/${f}`;
      if (m[2] === 'prev') {
        const v = read(p).trim();
        if (!VERSION_RE.test(v)) issues.push(`上一版记录版本无效：${f}=${JSON.stringify(v)}`);
      } else {
        try {
          const arr = JSON.parse(read(p));
          if (!Array.isArray(arr) || arr.some(e => !e || typeof e !== 'object'
            || typeof e.from !== 'string' || typeof e.to !== 'string'
            || !VERSION_RE.test(e.from) || !VERSION_RE.test(e.to)
            || !['upgrade','rollback'].includes(e.op)
            || !['apply','metadata'].includes(e.mode)
            || !['pending','applied','metadata','unconfirmed'].includes(e.status))) {
            issues.push(`历史记录条目无效：state/versions/${f}`);
          }
        } catch {
          issues.push(`历史记录无法解析：state/versions/${f}`);
        }
      }
    }
  }
  for (const name of names) {
    const info = infos.get(name);
    if (!info) { issues.push(`声明不可解析：${name}`); continue; }
    const expected = info.version ?? 'local';
    const kdir = `kits/${name}/k3s`;
    if (existsSync(kdir)) {
      const tags = new Set();
      for (const f of readdirSync(kdir).filter(x => /\.ya?ml$/.test(x))) {
        const text = read(`${kdir}/${f}`);
        const re = new RegExp(`image:\\s*["']?g41k3s/${name}:([A-Za-z0-9_.-]+)`, 'g');
        for (const hit of text.matchAll(re)) tags.add(hit[1]);
      }
      const bad = [...tags].filter(t => t !== expected);
      if (tags.size && bad.length) {
        issues.push(`版本与镜像标签不一致：${name} version=${expected}，k3s 引用 ${bad.join(', ')}`);
      }
    }
    if (/^test_/.test(name) && !existsSync(`kits/${name}/.kits-fixture`)) {
      issues.push(`夹具目录缺少所有权标记：${name}`);
    }
  }
  for (const name of names) {
    const p = `kits/${name}/.persist`;
    let st = null;
    try { st = lstatSync(p); } catch {}
    if (!st) continue;
    if (st.isSymbolicLink()) { issues.push(`快照目录是符号链接：${p}`); continue; }
    if (!st.isDirectory()) { issues.push(`快照路径不是目录：${p}`); continue; }
    const info = infos.get(name);
    const pdir = info && (typeof info.persist === 'string' ? info.persist : info.persist?.dir);
    if (!pdir) issues.push(`存在 persist 快照目录但未声明 persist：${p}`);
    for (const e of readdirSync(p)) {
      if (!/^snapshot\.[A-Za-z0-9_-]+$/.test(e)) issues.push(`persist 快照名称无效：${p}/${e}`);
    }
  }
  for (const [p, mode] of [['state/reconcile.status.json','apply'],['state/reconcile.plan.json','plan']]) {
    if (!existsSync(p)) continue;
    try {
      const d = json(p);
      if (!d || typeof d !== 'object' || Array.isArray(d)) throw Error('不是 JSON 对象');
      if (d.mode !== mode) issues.push(`协调状态文件 mode 应为 ${mode}：${p}（${String(d.mode)}）`);
      if (typeof d.generatedAt !== 'string' || !d.generatedAt) issues.push(`协调状态文件缺少 generatedAt：${p}`);
      if (typeof d.ok !== 'boolean') issues.push(`协调状态文件缺少 ok：${p}`);
    } catch {
      issues.push(`协调状态文件无法解析：${p}`);
    }
  }
  if (existsSync('state/lifecycle.jsonl')) {
    for (const line of read('state/lifecycle.jsonl').split('\n')) {
      if (!line.trim()) continue;
      try {
        const why = validateLifecycleEntry(JSON.parse(line));
        if (why) issues.push(`生命周期记录条目无效：${why}`);
      } catch {
        issues.push('生命周期记录无法解析：state/lifecycle.jsonl');
        break;
      }
    }
  }
  if (issues.length) {
    for (const x of issues) console.error(`  ⚠ ${x}`);
    console.error(`本地状态：${issues.length} 项不一致`);
    process.exitCode = 1;
    return;
  }
  console.log(`本地状态：一致（${names.size} 个模块）`);
}

const SNAP_RE = /^snapshot\.[A-Za-z0-9_-]+$/;
const snapBase = m => `kits/${m}/.persist`;
function persistDir(m) {
  check(typeof m === 'string' && /^[a-z0-9][a-z0-9_-]*$/.test(m) && existsSync(`kits/${m}/info.json`), `模块不存在：${m}`);
  let info;
  try { info = json(`kits/${m}/info.json`); } catch { throw new Error(`声明不可解析：${m}`); }
  const pdir = typeof info.persist === 'string' ? info.persist : info.persist?.dir;
  check(typeof pdir === 'string' && /^\.[A-Za-z0-9_-]+$/.test(pdir), `${m}: 未声明合法 persist 目录`);
  check(!existsSync(pdir) || !lstatSync(pdir).isSymbolicLink(), `persist 目录是符号链接，拒绝操作：${pdir}`);
  return pdir;
}
function dirSize(p) {
  let n = 0;
  for (const e of readdirSync(p,{withFileTypes:true})) {
    const full = `${p}/${e.name}`;
    if (e.isDirectory()) n += dirSize(full);
    else if (e.isFile()) n += statSync(full).size;
  }
  return n;
}
function snapshots(m) {
  const base = snapBase(m);
  if (!existsSync(base)) return [];
  return readdirSync(base,{withFileTypes:true})
    .filter(e => e.isDirectory() && SNAP_RE.test(e.name) && !lstatSync(`${base}/${e.name}`).isSymbolicLink())
    .map(e => {
      const p = `${base}/${e.name}`, st = lstatSync(p);
      return { name: e.name, path: p, mtimeMs: st.mtimeMs, size: dirSize(p) };
    })
    .sort((a,b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name));
}
function modulesWithPersist() {
  const out = [];
  if (!existsSync('kits')) return out;
  for (const e of readdirSync('kits',{withFileTypes:true})) {
    if (!e.isDirectory()) continue;
    const f = `kits/${e.name}/info.json`;
    if (!existsSync(f)) continue;
    try {
      const info = json(f);
      const pdir = typeof info.persist === 'string' ? info.persist : info.persist?.dir;
      if (typeof pdir === 'string' && /^\.[A-Za-z0-9_-]+$/.test(pdir)) out.push(e.name);
    } catch {}
  }
  return out.sort();
}
function persistCmd(args) {
  const [sub, ...rest] = args;
  if (sub === 'list') {
    check(rest.length <= 1, '用法：persist list [mod]');
    const targets = rest[0] ? [rest[0]] : modulesWithPersist();
    if (!targets.length) { console.log('没有带 persist 的模块'); return; }
    for (const name of targets) {
      const pdir = persistDir(name);
      const snaps = snapshots(name);
      if (!snaps.length) { console.log(`${name} (${pdir}): 无快照`); continue; }
      for (const s of snaps) {
        console.log(`${name}\t${s.name}\t${s.size}B\t${new Date(s.mtimeMs).toISOString()}`);
      }
    }
    return;
  }
  if (sub === 'restore') {
    const dry = rest.includes('--dry-run');
    const pos = rest.filter(x => x !== '--dry-run');
    check(pos.length === 2 && !pos.some(x => x.startsWith('-')), '用法：persist restore <mod> <snapshot> [--dry-run]');
    const [name, snap] = pos;
    const pdir = persistDir(name);
    check(SNAP_RE.test(snap), `快照名无效：${snap}`);
    const src = `${snapBase(name)}/${snap}`;
    check(existsSync(src) && lstatSync(src).isDirectory() && !lstatSync(src).isSymbolicLink(), `快照不存在：${src}`);
    check(existsSync(`state/disabled/${name}`), `恢复 persist 前请先禁用模块：kits disable ${name}`);
    if (dry) {
      console.log(`dry-run：将 ${src} 恢复到 ${pdir}${existsSync(pdir) ? '（现有目录先快照备份）' : ''}`);
      return;
    }
    let backup = '';
    if (existsSync(pdir)) {
      backup = `${snapBase(name)}/snapshot.pre-restore-${Date.now()}`;
      cpSync(pdir, backup, { recursive: true, dereference: false });
    }
    try {
      if (existsSync(pdir)) rmSync(pdir, { recursive: true, force: true });
      cpSync(src, pdir, { recursive: true, dereference: false });
    } catch (err) {
      if (backup && existsSync(backup)) {
        rmSync(pdir, { recursive: true, force: true });
        cpSync(backup, pdir, { recursive: true, dereference: false });
      }
      throw err;
    }
    console.log(`已恢复 ${name} 的 persist：${snap} → ${pdir}${backup ? `（旧目录备份为 ${backup}）` : ''}`);
    return;
  }
  if (sub === 'prune') {
    let keep = 3, dry = false;
    const pos = [];
    for (let i = 0; i < rest.length; i += 1) {
      const x = rest[i];
      if (x === '--dry-run') dry = true;
      else if (x === '--keep') {
        const v = rest[++i];
        check(typeof v === 'string' && /^\d+$/.test(v), '--keep 需要非负整数');
        keep = Number(v);
      } else if (x.startsWith('--keep=')) {
        const v = x.slice(7);
        check(/^\d+$/.test(v), '--keep 需要非负整数');
        keep = Number(v);
      } else if (x.startsWith('-')) {
        check(false, `未知选项：${x}`);
      } else pos.push(x);
    }
    check(pos.length === 1, '用法：persist prune <mod> [--keep N] [--dry-run]');
    const name = pos[0];
    persistDir(name);
    const snaps = snapshots(name);
    const drop = snaps.slice(0, Math.max(0, snaps.length - keep));
    if (!drop.length) {
      console.log(`${name}: 无需清理（${snaps.length} 个快照，保留 ${keep}）`);
      return;
    }
    for (const s of drop) {
      if (dry) console.log(`dry-run：将删除 ${s.path}（${s.size}B）`);
      else { rmSync(s.path, { recursive: true, force: true }); console.log(`已删除 ${s.path}`); }
    }
    console.log(`${name}: ${dry ? '将删除' : '已删除'} ${drop.length} 个，保留 ${snaps.length - drop.length} 个`);
    return;
  }
  check(false, '用法：persist [list [mod] | restore <mod> <snapshot> [--dry-run] | prune <mod> [--keep N] [--dry-run]]');
}

function release() {
  const rollback = op === 'rollback';
  let offline = false, toArg = '';
  if (!rollback) {
    check(tail[0] === '--to' && (tail.length === 2 || tail.length === 3)
      && (!tail[2] || tail[2] === '--no-apply'), '用法：upgrade <mod> --to <version> [--no-apply]');
    toArg = tail[1] || '';
    offline = tail[2] === '--no-apply';
    check(VERSION_RE.test(toArg), '版本无效');
  } else {
    for (const x of tail) {
      if (x === '--no-apply') { offline = true; continue; }
      check(VERSION_RE.test(x) && !toArg, '用法：rollback <mod> [<version>] [--no-apply]');
      toArg = x;
    }
  }
  check(existsSync(`${dir}/info.json`), `模块不存在：${m}`);
  const file = `${dir}/info.json`, before = read(file), info = JSON.parse(before), cur = info.version ?? 'local';
  let entries = readHistory();

  let to;
  if (rollback) {
    if (toArg) {
      const known = new Set(entries.flatMap(e => [e.from,e.to]));
      const prev = existsSync(prevFile()) ? read(prevFile()).trim() : '';
      if (prev) known.add(prev);
      check(known.has(toArg), `历史里没有版本 ${toArg}，不能用 rollback 恢复`);
      to = toArg;
    } else {
      const last = entries[entries.length - 1];
      if (last && last.to === cur) to = last.from;
      else {
        const prev = existsSync(prevFile()) ? read(prevFile()).trim() : '';
        check(prev, `没有可回退的上一版记录：${prevFile()}`);
        to = prev;
      }
    }
  } else to = toArg;
  check(VERSION_RE.test(to) && to !== cur, '版本无效或未变化');

  const changes = new Map();
  const pattern = new RegExp(`^(\\s*image:\\s*["']?g41k3s/${m}:)([A-Za-z0-9_.-]+)`, 'gm');
  for (const name of readdirSync('kits')) {
    const k = `kits/${name}/k3s`;
    if (!existsSync(k)) continue;
    for (const f of readdirSync(k).filter(f => /\.ya?ml$/.test(f))) {
      const p = `${k}/${f}`, old = read(p);
      const updated = old.replace(pattern, (_,prefix,tag) => {
        check(tag === cur, `${p} 与当前版本不一致`);
        return prefix+to;
      });
      if (updated !== old) changes.set(p,[old,updated]);
    }
  }
  const hasWorkloadChange = changes.size > 0;
  const metadataOnly = offline || (rollback && !hasWorkloadChange);

  plan(m, metadataOnly ? 'validate' : 'only');
  const run = (cmd,args) => execFileSync(cmd,args,{stdio:'inherit',env:{...process.env,G41_KEEP_LOCAL:'1',G41_CI:'0'}});
  if (!metadataOnly) {
    check(info.compose === 'file' && hasWorkloadChange && changes.size === 1 && changes.has(`${dir}/k3s/deployment.yaml`),
      '运行升级只支持独立自建工作负载；元数据变更请使用 --no-apply');
    check(execFileSync('./g41.sh',['backend','get'],{encoding:'utf8'}).trim() === 'k3s','需要 k3s');
    run('./g41.sh',['kits','validate',m]);
    run('kubectl',['cluster-info']);
  }

  let next = {...info};
  if (to === 'local') delete next.version; else next.version = to;
  changes.set(file,[before, JSON.stringify(next,null,2)+'\n']);
  const entry = { time: new Date().toISOString(), op, from: cur, to,
    mode: metadataOnly ? 'metadata' : 'apply', status: metadataOnly ? 'metadata' : 'pending' };
  entries = [...entries, entry];
  try {
    for (const [p,[,v]] of changes) save(p,v);
    if (!metadataOnly) {
      if (!rollback) run('./k3s/host/g41-image-build.sh',[m]);
      run('./g41.sh',['kits','images','--verify',m]);
      save(prevFile(), cur+'\n');
    }
    writeHistory(entries);
  } catch (err) {
    for (const [p,[old]] of changes) save(p,old);
    throw err;
  }
  if (metadataOnly) {
    console.log(`${m}: ${cur} → ${to}（元数据）`);
    console.log('仅修改本地声明，未构建或发布；已写入 state/versions 历史');
    try { recordLifecycle({ module: m, op, status: 'metadata', detail: `${cur} → ${to}` }); }
    catch (err) { console.error(`⚠ 生命周期记录失败：${err.message}`); }
    return;
  }
  try {
    run('./g41.sh',['kits','deploy','--no-build',m]);
  } catch {
    entry.status = 'unconfirmed';
    try { writeHistory(entries); } catch {}
    try { recordLifecycle({ module: m, op, status: 'unconfirmed', detail: `${cur} → ${to}；发布未确认` }); }
    catch (err) { console.error(`⚠ 生命周期记录失败：${err.message}`); }
    throw new Error(`发布未确认：本地声明已改为 ${to}，集群未确认；上一版 ${cur} 已记入 prev/history，核查后可重试 deploy 或 rollback ${m}`);
  }
  entry.status = 'applied';
  writeHistory(entries);
  try { recordLifecycle({ module: m, op, status: 'applied', detail: `${cur} → ${to}` }); }
  catch (err) { console.error(`⚠ 生命周期记录失败：${err.message}`); }
  console.log(`${m}: ${cur} → ${to}`);
}

try {
  if (op === 'audit') {
    check(m === undefined && !tail.length, '用法：audit');
    audit();
  } else if (op === 'persist') {
    persistCmd([m, ...tail].filter(x => x !== undefined));
  } else {
    check(m && moduleNameOk(),'需要合法模块名');
    if (op === 'create' || op === 'remove') fixture();
    else if (op === 'history') showHistory();
    else if (op === 'upgrade' || op === 'rollback') release();
    else check(false, '用法：upgrade <mod> --to <version> [--no-apply] | rollback <mod> [<version>] [--no-apply] | history <mod> | audit | persist ...');
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
