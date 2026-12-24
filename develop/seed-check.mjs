// 从声明独立重建期望键集；发布前和体检共用。stdin 为 ConfigMap JSON。
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { plan } from './module-plan.mjs';

function digest(data,hashFn) {
  return hashFn('sha256').update(JSON.stringify(Object.keys(data).sort().map(k => [k,data[k]]))).digest('hex');
}
function check(ok,reason) { if(!ok) throw Error(reason); }
function verify(data) {
  check(data?.['_map.json'] && data['data.home.modules.json'], '种子缺少类型映射或模块快照');
  const types = JSON.parse(readFileSync('kits/types.json')).types;
  const expected = new Map(), map = {}, names = plan();
  const snap = JSON.parse(data['data.home.modules.json']);
  check(Number.isFinite(Date.parse(snap.generatedAt)) && typeof snap.clusterReadable === 'boolean' && Array.isArray(snap.modules), '模块快照无效');
  const mods = new Map(snap.modules.map(j => [j.name,j]));
  check(mods.size === names.length && mods.size === snap.modules.length,'模块数量不符或重名');
  for (const m of names) {
    const dir = `kits/${m}`, j = JSON.parse(readFileSync(`${dir}/info.json`));
    const mod = mods.get(m);
    check(mod && mod.version === (j.version ?? '') && mod.kind === (j.kind ?? 'core') && mod.pod === (j.k3s?.pod ?? '') && isDeepStrictEqual(mod.content,j.content ?? []), `${m}: 快照与目录不同`);
    check(mod.phase === null || (snap.clusterReadable && ['Pending','Ready','MissingLocal','Degraded','Disabled'].includes(mod.phase)),`${m}: 无效阶段`);
    check(mod.state === 'enabled' || mod.state === 'disabled', `${m}: 快照 state 无效`);
    check((mod.state === 'disabled') === existsSync(`state/disabled/${m}`), `${m}: 快照 state 与禁用标记不同`);
    check(typeof mod.message === 'string' && (mod.message === '' || (snap.clusterReadable && mod.phase && mod.phase !== 'Ready')), `${m}: 快照 message 无效`);
    for (const t of j.content ?? []) {
      const {dir:sub,file,ext,shape} = types[t];
      map[t] = {dir:sub,file,ext,shape};
      if (existsSync(`state/disabled/${m}`)) continue;
      const src = `${dir}/${file}`;
      if (shape === 'file') expected.set(`${t}.${m}.${ext}`,src);
      else for (const f of readdirSync(src)) if(f.endsWith('.'+ext)) expected.set(`${t}.${m}.${f}`,`${src}/${f}`);
    }
  }
  check(isDeepStrictEqual(JSON.parse(data['_map.json']),map),'_map.json 与类型表不同');
  for(const [k,p] of expected) check(data[k] === readFileSync(p,'utf8'),`${k} 缺失或与 ${p} 不同`);
  check(expected.size > 0 && Object.keys(data).length === expected.size+2,'内容种子为空或含多余键');
  console.log(`已核对 ${expected.size} 个源文件、类型映射和 ${mods.size} 个模块快照条目`);
}

// 交给 API 容器执行，不把凭据、内容或环境值放入 exec 参数。
async function reload(hash, time) {
  const fs = require('node:fs'), {createHash} = require('node:crypto');
  const end = Date.now()+150000;
  for (;;) {
    const files = fs.readdirSync('/seed').filter(k => !k.startsWith('..'));
    const data = Object.fromEntries(files.map(k => [k,fs.readFileSync('/seed/'+k,'utf8')]));
    if (digest(data,createHash) === hash) break;
    if (Date.now() >= end) throw Error('等待 /seed 全量投影超时，未发送重载');
    await new Promise(resolve => setTimeout(resolve,2000));
  }
  const url = 'http://127.0.0.1:5800';
  const r = await fetch(url+'/admin/reload',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret:process.env.RELOAD_SECRET || ''}),signal:AbortSignal.timeout(20000)});
  if (!r.ok || (await r.json()).status !== 'ok') throw Error('重载失败 HTTP '+r.status);
  const current = await fetch(url+'/data/home/modules',{signal:AbortSignal.timeout(5000)});
  if (!current.ok || (await current.json()).generatedAt !== time) throw Error('API 未读到本次快照');
}
try {
  const {data} = JSON.parse(readFileSync(0,'utf8'));
  verify(data);
  if(process.argv[2] === 'reload') {
    const time = JSON.parse(data['data.home.modules.json']).generatedAt;
    const script = `${digest}\n(${reload})(${JSON.stringify(digest(data,createHash))},${JSON.stringify(time)}).catch(e=>{console.error(e.message);process.exitCode=1})`;
    execFileSync('kubectl',['exec','-n','g41','deploy/redis','-c','api','--','node','-e',script],{stdio:'inherit',timeout:190000});
  }
} catch (err) { console.error(err.message); process.exitCode = 1; }
