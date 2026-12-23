// 仅操作本地发布状态。夹具移出 kits 后保留归档，不递归删除现场内容。
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { plan } from './module-plan.mjs';
const [op, m, arg, ...rest] = process.argv.slice(2);
const check = (v, why) => { if (!v) throw new Error(why); };
const read = p => readFileSync(p,'utf8');
const save = (p,v) => {
  const tmp = `${p}.tmp.${process.pid}`;
  writeFileSync(tmp,v,{flag:'wx',mode:existsSync(p) ? lstatSync(p).mode : 0o600});
  renameSync(tmp,p);
};
const dir = `kits/${m}`;
function fixture() {
  const src = `develop/fixtures/${m}`, mark = `${dir}/.kits-fixture`;
  check(/^test_[a-z0-9_-]+$/.test(m) && !arg && !rest.length && lstatSync(src).isDirectory() && existsSync(`${src}/info.json`), '不是合法夹具');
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
function release() {
  const rollback = op === 'rollback';
  const offline = rest.includes('--no-apply');
  check(rollback ? !arg && !rest.length : op === 'upgrade' && arg === '--to' && rest.length === (offline ? 2 : 1) && (!offline || rest[1] === '--no-apply'), '用法：upgrade <mod> --to <version> [--no-apply] 或 rollback <mod>');
  plan(m,offline ? 'validate' : 'only');
  const file = `${dir}/info.json`, prev = `state/versions/${m}.prev`;
  const before = read(file), info = JSON.parse(before), cur = info.version ?? 'local';
  let to;
  if (rollback) {
    check(existsSync(prev), `没有可回退的上一版记录：${prev}`);
    to = read(prev).trim();
  } else to = rest[0];
  check(/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(to) && to !== cur, '版本无效或未变化');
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
  const run = (cmd,args) => execFileSync(cmd,args,{stdio:'inherit',env:{...process.env,G41_KEEP_LOCAL:'1',G41_CI:'0'}});
  if (!offline) {
    check(info.compose === 'file' && changes.size === 1 && changes.has(`${dir}/k3s/deployment.yaml`), '运行升级只支持独立自建工作负载；元数据变更请使用 --no-apply');
    check(execFileSync('./g41.sh',['backend','get'],{encoding:'utf8'}).trim() === 'k3s','需要 k3s');
    run('./g41.sh',['kits','validate',m]);
    run('kubectl',['cluster-info']);
  }
  changes.set(file,[before, JSON.stringify({...info,version:to},null,2)+'\n']);
  mkdirSync('state/versions',{recursive:true});
  try {
    for (const [p,[,v]] of changes) save(p,v);
    if (!offline) {
      if (!rollback) run('./k3s/host/g41-image-build.sh',[m]);
      run('./g41.sh',['kits','images','--verify',m]);
    }
    if (!offline) save(prev,cur+'\n');
  } catch (err) {
    for (const [p,[old]] of changes) save(p,old);
    throw err;
  }
  console.log(`${m}: ${cur} → ${to}`);
  if (offline) console.log('仅修改本地声明，未构建或发布，未写回退记录');
  else {
    try { run('./g41.sh',['kits','deploy','--no-build',m]); }
    catch { throw new Error('发布未确认，本地保留新声明；核查集群后重试 deploy 或 rollback'); }
  }
}
try {
  check(m && /^[a-z0-9][a-z0-9_-]*$/.test(m),'需要合法模块名');
  if (op === 'create' || op === 'remove') fixture(); else release();
} catch (err) { console.error(err.message); process.exitCode = 1; }
