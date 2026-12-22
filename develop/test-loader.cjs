// 运行生产装载与 HTTP 代码；只替换挂载点、连接端点和监听地址。
const {spawn} = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {once} = require('node:events');
const assert = require('node:assert/strict');
const redis = require('redis'), http = require('node:http');
async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'kits-loader-'));
  const socket = path.join(root,'redis.sock');
  const child = spawn('redis-server',['--port','0','--unixsocket',socket,'--save','','--appendonly','no'],{cwd:root,stdio:['ignore','pipe','inherit']});
  const client = redis.createClient({socket:{path:socket}});
  let server;
  try {
    const ready = new Promise((resolve,reject)=>{
      child.on('error',reject); child.once('exit',()=>reject(Error('Redis 启动失败')));
      child.stdout.on('data',buf=>{if(fs.existsSync(socket)) resolve()});
    });
    await ready;
    fs.mkdirSync(root+'/seed');
    const write = (key,data) => fs.writeFileSync(root+'/seed/'+key,JSON.stringify(data));
    write('tile.home.json',{id:'home'});
    write('i18n.home.zh.json',{title:'测试'});
    write('link.demo.json',{short:'/sample',target:'https://example.org'});
    write('data.home.modules.json',{generatedAt:'old'});
    const code = fs.readFileSync('kits/redis/store/server.js','utf8')
      .replaceAll("'/seed'",JSON.stringify(root+'/seed')).replaceAll("'/conf-data'",JSON.stringify(root+'/conf'))
      .replaceAll("'/tmp/g41-seed'",JSON.stringify(root+'/out'));
    const boundary = name => name==='redis' ? {createClient:()=>client} : name==='http' ? {createServer(handler){
      server = http.createServer(handler);
      return {listen:()=>server.listen(0,'127.0.0.1')};
    }} : require(name);
    const procWith = env => Object.assign(Object.create(process), {env});
    const started = new Promise(resolve=>{
      const create = boundary('http').createServer;
      const load = name => name==='http' ? {createServer(handler){const s=create(handler);server.once('listening',resolve);return s}} : boundary(name);
      new Function('require','process',code)(load,procWith({RELOAD_SECRET:'test'}));
    });
    await started;
    const url = `http://127.0.0.1:${server.address().port}`;
    const metrics = await (await fetch(url+'/data/metrics')).json();
    assert.ok(Number.isFinite(metrics.load1) && metrics.load1 >= 0);
    assert.ok(metrics.cpuCount > 0 && Number.isFinite(metrics.cpuUsage) && metrics.cpuUsage >= 0 && metrics.cpuUsage <= 100);
    assert.ok(metrics.memTotal > 0 && metrics.memAvailable >= 0 && metrics.memUsed > 0);
    assert.ok(Number.isFinite(metrics.swapTotal) && metrics.swapTotal >= 0);
    assert.ok(Number.isFinite(metrics.netRxBytes) && Number.isFinite(metrics.netTxBytes));
    assert.ok(Number.isFinite(metrics.apiUptimeSec) && Number.isFinite(metrics.apiRssBytes) && metrics.apiRssBytes > 0);
    assert.ok(Number.isFinite(metrics.redisDbsize) && metrics.redisDbsize >= 0 && Number.isFinite(metrics.redisUsedMemory));
    console.log(`metrics：${metrics.cpuCount} 核 · CPU ${metrics.cpuUsage}% · 内存 ${metrics.memUsed}/${metrics.memTotal} · Redis ${metrics.redisDbsize} 键`);
    const link = async () => (await fetch(url+'/link/sample',{redirect:'manual'})).status;
    const reload = async (secret='test') => (await fetch(url+'/admin/reload',{method:'POST',body:JSON.stringify({secret})})).status;
    assert.equal(await link(),302);
    assert.equal(await reload('wrong'),403);
    await client.set('link:/external','untouched');
    fs.unlinkSync(root+'/seed/link.demo.json');
    write('data.home.modules.json',{generatedAt:'new'});
    assert.equal(await reload(),200);
    assert.equal(await link(),404,'撤下短链后仍跳转');
    assert.equal(await client.get('link:/external'),'untouched');
    assert.equal(await client.get('data:tile_links/demo'),null);
    const current = async () => (await (await fetch(url+'/data/home/modules')).json()).generatedAt;
    assert.equal(await current(),'new');
    write('data.home.modules.json',{generatedAt:'broken'});
    fs.writeFileSync(root+'/seed/tile.home.json','{');
    assert.equal(await reload(),409);
    assert.equal(await current(),'new');
    write('tile.home.json',{id:'home'});
    assert.equal(await reload(),200);
    assert.equal(await current(),'broken');
    const seed = JSON.parse(fs.readFileSync(0,'utf8')).data;
    for(const key of fs.readdirSync(root+'/seed')) fs.unlinkSync(path.join(root,'seed',key));
    for(const [file,text] of Object.entries(seed)) {
      assert.match(file,/^[\w.-]+\.json$/);
      fs.writeFileSync(path.join(root,'seed',file),text);
    }
    assert.equal(await reload(),200);
    assert.equal(await current(),JSON.parse(seed['data.home.modules.json']).generatedAt);
    // 无 RELOAD_SECRET 时必须拒绝重载，不能把空密钥当作通过。
    let closedServer;
    await new Promise(resolve=>{
      const load = name => name==='http' ? {createServer(handler){
        closedServer = http.createServer(handler);
        return {listen:()=>closedServer.listen(0,'127.0.0.1',resolve)};
      }} : name==='redis' ? {createClient:()=>client} : require(name);
      new Function('require','process',code)(load,procWith({}));
    });
    const noSecret = await fetch(`http://127.0.0.1:${closedServer.address().port}/admin/reload`,{method:'POST',body:'{"secret":"test"}'});
    assert.equal(noSecret.status,503);
    assert.match((await noSecret.json()).error,/RELOAD_SECRET/);
    closedServer.close(); closedServer.closeAllConnections?.();
    const tiles = await (await fetch(url+'/data/tiles')).json();
    assert.equal(tiles.length,Object.keys(seed).filter(k=>k.startsWith('tile.')).length);
    for(const lang of ['zh','ja','en']) {
      const response = await fetch(url+'/data/i18n_'+lang);
      assert.equal(response.status,200,lang);
      assert.ok(Object.keys(await response.json()).length,lang);
    }
    console.log(`实际种子：${Object.keys(seed).length} 键、${tiles.length} 磁贴、三语和模块快照`);
    console.log('通过：真实 Redis 重载，缺密钥拒绝、鉴权、短链撤销、不误删、坏种子拒载、恢复');
  } finally {
    server?.close(); server?.closeAllConnections();
    if(client.isOpen) client.destroy();
    if(child.pid && child.exitCode===null && child.signalCode===null) {const end=once(child,'exit');child.kill();await end;}
    fs.rmSync(root,{recursive:true,force:true});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1});
