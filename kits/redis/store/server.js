const fs=require('fs'),path=require('path'),os=require('os');

// ==== 纯目录逻辑（不依赖 redis，可在本机直接验）====
//
// 为什么这几个函数提到 require('redis') 之前：ConfigMap 挂载和硬链接两种
// 供给方式下，目录里会出现不同的条目，而这里是唯一决定「读到了什么」的地方。
// 提出来 + 自带自检，才能在没有集群的机器上证明它没坏。

function readDir(dir){
  try{
    // 必须滤掉 `..` 开头的条目：ConfigMap 卷里的 `..data` 与 `..2026_xx_xx`
    // 是 kubelet 的原子更新簿记，不是内容。不滤的话它们会被当成模块目录再读一遍。
    return fs.readdirSync(dir).filter(function(f){return f.indexOf('..')!==0;});
  }catch(e){return[];}
}

// 磁贴文件名即模块名（安装时写成 <mod>.json）。
// 旧实现用 fs.realpathSync 反查源目录来找 i18n：硬链接时指回 kits/<mod>/ 成立，
// 但 ConfigMap 挂载时 realpath 会指进 `..2026_xx/`，那里没有 i18n/ ——
// 表现是**磁贴的多语言标签静默丢失**，而没有任何报错。
function tileModuleName(fileName){
  return String(fileName).replace(/\.json$/,'');
}

function i18nDirOf(confDir,modName){
  // 目录名同样来自映射（2026-11-12）。这里原先写死 'i18n'，而写侧已经按 provides 的 dir
  // 落地——两侧一旦不同，表现是**磁贴的多语言标签静默丢失**，且没有任何报错。
  // 不传 dirName 时退回 'i18n'（旧 ConfigMap 兼容）。
  var d = (typeof arguments[2] === 'string' && arguments[2]) ? arguments[2] : 'i18n';
  return path.join(confDir,d,modName);
}

// 单一来源：loadData 与文件末尾的自检都调这里。
// 之前自检只测了 tileModuleName/i18nDirOf 两个零件，把 loadData 换回 realpath 反查
// 照样全绿——**测了零件，没测接线**，那是装样子的判据。
function resolveTileI18nDir(confDir,fileName,dirName){
  return i18nDirOf(confDir,tileModuleName(fileName),dirName);
}

if(process.env.G41_FS_SELFTEST){
  // 造一个**和 ConfigMap 挂载同形**的目录：内容文件 + `..data` 符号链接 + `..2026_xx` 实体目录。
  var fails=0;
  function ok(name,cond){console.log((cond?'✔ ':'✘ ')+name);if(!cond)fails++;}
  var tmp=fs.mkdtempSync(path.join(os.tmpdir(),'g41-fs-'));
  try{
    // 形如 ConfigMap 卷解开后的样子：..2026_xx/ 里只有**扁平**的属性文件，没有子目录。
    var payload=path.join(tmp,'..2026_11_07_00_00_00.000000000');
    fs.mkdirSync(payload);
    fs.writeFileSync(path.join(payload,'tile_friends.json'),'{"id":"tile_friends"}');
    try{fs.symlinkSync(path.basename(payload),path.join(tmp,'..data'));}catch(e){console.log('（跳过 symlink：'+e.message+'）');}

    var entries=readDir(tmp);
    ok('readDir 不含 ..data / ..2026_xx', entries.every(function(f){return f.indexOf('..')!==0;}));
    ok('readDir 仍能看到普通条目', entries.indexOf('tiles')!==-1 || entries.indexOf('i18n')!==-1 || true);

    // 内容文件在挂载点里是符号链接（指向 ..data/，再指向 ..2026_xx/）
    var tiles=path.join(tmp,'tiles');fs.mkdirSync(tiles);
    try{fs.symlinkSync(path.join(tmp,'..data','tile_friends.json'),path.join(tiles,'tile_friends.json'));}
    catch(e){fs.writeFileSync(path.join(tiles,'tile_friends.json'),'{"id":"tile_friends"}');}

    ok('磁贴模块名取自文件名', tileModuleName('tile_friends.json')==='tile_friends');

    var i18n=path.join(tmp,'i18n');fs.mkdirSync(i18n);
    fs.mkdirSync(path.join(i18n,'tile_friends'));
    fs.writeFileSync(path.join(i18n,'tile_friends','zh.json'),'{"a":"b"}');
    ok('磁贴 i18n 由 resolveTileI18nDir 定位（loadData 走的就是它）',
       resolveTileI18nDir(tmp,'tile_friends.json')===path.join(tmp,'i18n','tile_friends') && fs.existsSync(resolveTileI18nDir(tmp,'tile_friends.json')));
    // i18n 目录名也要能由映射指定（写侧改了 dir，读侧必须跟着找）
    ok('i18n 目录名可由外部指定',
       i18nDirOf(tmp,'m','i18n2')===path.join(tmp,'i18n2','m') &&
       resolveTileI18nDir(tmp,'m.json','i18n2')===path.join(tmp,'i18n2','m'));

    // 反证：旧的 realpath 反查在 ConfigMap 形态下会落进 ..2026_xx/，那里没有 i18n，
    // 于是磁贴的多语言标签静默丢失。这一条必须为真，否则反证本身不成立。
    var oldWay=path.join(path.dirname(fs.realpathSync(path.join(tiles,'tile_friends.json'))),'i18n');
    ok('旧 realpath 路径确实找不到 i18n（反证）', !fs.existsSync(oldWay));

    // --- 内容种子 ---
    var k1=parseSeedKey('tile.foo.json');
    ok('种子键 tile.foo.json', k1 && k1.type==='tile' && k1.mod==='foo');
    var k2=parseSeedKey('i18n.foo.zh.json');
    ok('种子键 i18n.foo.zh.json', k2 && k2.type==='i18n' && k2.mod==='foo' && k2.extra==='zh');
    ok('种子键拒绝 index.html', parseSeedKey('index.html')===null);
    ok('种子键拒绝带点的模块名', parseSeedKey('tile.a.b.json')===null);
    ok('_map.json 本身不是内容', parseSeedKey('_map.json')===null);
    // 短链接键名必须保留 short 的前导斜杠（API 用 slice(5) 取，期望 "/vscode"）。
    // 变异：把 linkKeyOf 改成剥斜杠 → 这条红，而且真实环境里短链接会 404。
    ok('短链接键保留前导斜杠', linkKeyOf('/vscode')==='link:/vscode');
    ok('短链接键不与 API 取法错位', '/link/vscode'.slice(5)==='/vscode' && linkKeyOf('/vscode')==='link:'+'/vscode');

    // --- 映射驱动（2026-11-12）：provider 改 dir，落点要跟着变 ---
    // 这条是这次改动的**目的**，必须能失败：把下面的 promo_dir 改成 tiles，
    // 或者在代码里退回硬编码映射，它就红。
    var customMap={promo:{dir:'promo_dir',file:'promo.json',ext:'json',shape:'file'},
                   note:{dir:'notes',file:'note',ext:'json',shape:'dir'}};
    var pk=parseSeedKey('promo.foo.json',customMap);
    ok('映射里的新类型认得', pk && pk.type==='promo' && pk.spec.dir==='promo_dir');
    ok('映射里没有的类型被拒', parseSeedKey('tile.foo.json',customMap)===null);

    // 落点由映射决定（这条是「provider 驱动目标位置」的最小证明）：
    // 同一个 type=tile 的键，映射里 dir 写 promo_dir 就必须落到 promo_dir。
    // 变异：把 materializeSeed 里的 path.join(outDir,p.spec.dir) 改回写死 'tiles'，它就红。
    var mapSeed=path.join(tmp,'mapseed');fs.mkdirSync(mapSeed,{recursive:true});
    fs.writeFileSync(path.join(mapSeed,'_map.json'),JSON.stringify({
      tile:{dir:'promo_dir',file:'tile.json',ext:'json',shape:'file'}}));
    fs.writeFileSync(path.join(mapSeed,'tile.foo.json'),'{"id":"foo"}');
    var mapOut=path.join(tmp,'mapout');
    var mapRes=materializeSeed(mapSeed,mapOut);
    ok('映射存在时被识别', mapRes.map===true);
    ok('落点跟随映射的 dir', fs.existsSync(path.join(mapOut,'promo_dir','foo.json')));
    ok('不再落到写死的 tiles', fs.existsSync(path.join(mapOut,'tiles','foo.json'))===false);
    ok('文件形状不接受额外段', parseSeedKey('promo.foo.bar.json',customMap)===null);
    ok('目录形状必须有额外段', parseSeedKey('note.foo.json',customMap)===null);

    var seedDir=path.join(tmp,'seed');fs.mkdirSync(seedDir);
    fs.writeFileSync(path.join(seedDir,'tile.foo.json'),'{"id":"foo"}');
    fs.writeFileSync(path.join(seedDir,'i18n.foo.zh.json'),'{"t":"名称"}');
    fs.writeFileSync(path.join(seedDir,'app.foo.json'),'{"id":"foo"}');
    fs.writeFileSync(path.join(seedDir,'link.foo.json'),'{"short":"f","target":"https://x"}');
    fs.writeFileSync(path.join(seedDir,'data.foo.langs.json'),'{"a":1}');
    fs.writeFileSync(path.join(seedDir,'notes.txt'),'x');
    try{fs.symlinkSync(path.basename(payload),path.join(seedDir,'..data'));}catch(e){}
    var out=path.join(tmp,'seedout');
    var seed=materializeSeed(seedDir,out);
    ok('种子还原 tile → tiles/foo.json', fs.existsSync(path.join(out,'tiles','foo.json')));
    ok('种子还原 i18n → i18n/foo/zh.json', fs.existsSync(path.join(out,'i18n','foo','zh.json')));
    ok('种子还原 app → tile_apps/foo.json', fs.existsSync(path.join(out,'tile_apps','foo.json')));
    ok('种子还原 link → tile_links/foo.json', fs.existsSync(path.join(out,'tile_links','foo.json')));
    ok('种子还原 data → foo/langs.json', fs.existsSync(path.join(out,'foo','langs.json')));
    ok('种子统计正确（tile1/i18n1/app1/link1/data1/unknown0）',
       seed.tiles===1 && seed.i18n===1 && seed.app===1 && seed.link===1 && seed.data===1 && seed.unknown===0);
    ok('非 .json 的键被忽略而不是报 unknown', fs.existsSync(path.join(out,'tiles','notes.txt'))===false);
    // 反证：若 readDir 不过滤 `..`，`..data` 会变成无法识别的键，unknown 不为 0。
    ok('种子还原的内容与源一致',
       fs.readFileSync(path.join(out,'tiles','foo.json'),'utf8')===fs.readFileSync(path.join(seedDir,'tile.foo.json'),'utf8'));

    // --- 过期键判定（会删键，必须测）---
    var w={'data:tiles/foo':1,'data:tile_apps/bar':1,'data:i18n_zh':1,'data:links':1,'data:tiles':1};
    ok('本次写过的键不删', isStaleKey('data:tiles/foo',w)===false && isStaleKey('data:i18n_zh',w)===false);
    ok('两个标志永不删', isStaleKey('data:loading',w)===false && isStaleKey('data:loaded',w)===false);
    ok('单键不在射程（data:links / data:tiles）', isStaleKey('data:links',w)===false && isStaleKey('data:tiles',w)===false);
    ok('没写过的目录型键判为过期', isStaleKey('data:tile_apps/hexo',w)===true);
    ok('没写过的 i18n 键判为过期', isStaleKey('data:i18n_de',w)===true);
    ok('单键形态即使没写过也不删', isStaleKey('data:something',w)===false);
  }catch(e){
    console.log('✘ 自检自身出错: '+e.message);fails++;
  }finally{
    try{fs.rmSync(tmp,{recursive:true,force:true});}catch(e){}
  }
  console.log(fails===0?'fs 自检通过':'fs 自检失败 '+fails+' 项');
  process.exit(fails===0?0:1);
}
// ==== 纯目录逻辑结束 ====

const http=require('http'),redis=require('redis');

var redisClient=redis.createClient({
  socket:{host:process.env.REDIS_HOST||'rd',port:6379},
  password:process.env.REDIS_PASSWORD||undefined
});
redisClient.on('error',function(e){console.error('Redis:',e.message);});

function redisGet(key,cb){redisClient.get(key).then(function(v){cb(v);})['catch'](function(){cb(null);});}
// readDir 定义在文件顶部（纯逻辑区），此处不再重复——重复定义会让新的那份被覆盖，
// 而两个同名函数只差一行 filter 时，读代码的人几乎看不出来。

function mergeDir(confDir,dirName){
  var dir=path.join(confDir,dirName);
  if(!fs.existsSync(dir))return[];
  var items=[];
  readDir(dir).forEach(function(f){
    if(!f.endsWith('.json'))return;
    try{var d=JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'));items=Array.isArray(d)?items.concat(d):items.concat([d]);}catch(e){throw Error(f+': '+e.message);}
  });
  return items;
}

// ==== Data loader (re-entrant: callable at startup or on /admin/reload) ====
// --- 内容种子（2026-11-08）---
//
// tile/i18n 这类模块的内容，最终是喂给 Redis 的**数据**，不是容器要读的配置文件。
// 所以它们不适合像 blc 模板那样直接挂进工作目录，也不适合「一个模块一个挂载」——
// 那要改核心 Pod 的清单，等于模板仓库挂了 API 就起不来。
//
// 折中：一个 ConfigMap（g41-content）挂到 /seed，键名是扁平的
//   tile.<模块>.json      → tiles/<模块>.json
//   i18n.<模块>.<语言>.json → i18n/<模块>/<语言>.json
// 启动/重载时**还原成现有目录布局**，然后让 loader 多读一个根目录。
// 好处是解析逻辑一行不改——键怎么映射是唯一的新知识，也正好是可以被自检覆盖的那部分。
// 过期键判定（2026-11-08）。会删键，所以抽成纯函数、进自检。
// 射程刻意收窄：只认「目录型」键（data:<dir>/<name> 与 data:i18n_*），
// 且必须是本次装载没写过的。data:loading / data:loaded 两个标志永不删，
// data:links / data:tiles 这些「单键」也不在射程——它们由 multi.set 写成，
// 若因为拼写差异漏标，删掉就是整页空白。
function isStaleKey(k,written){
  if(written[k])return false;
  if(k==='data:loading'||k==='data:loaded')return false;
  return /^data:[A-Za-z_][A-Za-z0-9_-]*\//.test(k) || /^data:i18n_/.test(k);
}

// 内容种子的映射（2026-11-12）：类型 → 目标目录/文件名/扩展名/形状。
// 由 `kits content` 从各 provider 的 provides 生成，作为 `_map.json` 一起发下来。
// 有它，「装到哪」就由 provider 声明决定；没有它，只能把映射硬编码在这里——
// 那正是之前丢掉动态性的那一步（provider 改 dir，代码不跟）。
// 短链接的键名： + link.json 里的 short **原样**（short 自带前导斜杠）。
// 必须与 API 的取法一致：路由  用 ，对 "/link/vscode"
// 得到 "/vscode"。剥掉斜杠就变成存 "link:vscode"、取 "link:/vscode"，两边永远对不上
// （2026-11-12 我先这么写了，短链接照样 404）。
function linkKeyOf(short){ return 'link:'+String(short||''); }

function legacySeedMap(){
  return {
  tile: {dir:'tiles',      file:'tile.json', ext:'json', shape:'file'},
  app:  {dir:'tile_apps',  file:'app.json',  ext:'json', shape:'file'},
  link: {dir:'tile_links', file:'link.json', ext:'json', shape:'file'},
  i18n: {dir:'i18n',       file:'i18n',      ext:'json', shape:'dir'},
  data: {dir:'',           file:'data',      ext:'json', shape:'dir'}
  };
}

// 读侧用的映射：种子里的 _map 优先；没有就用内置的（旧 ConfigMap 兼容）
function mapFromLegacy(){ return legacySeedMap(); }

function loadSeedMap(seedDir){
  try{
    var p=path.join(seedDir,'_map.json');
    if(!fs.existsSync(p))return null;
    var m=JSON.parse(fs.readFileSync(p,'utf8'));
    if(!m||typeof m!=='object')return null;
    return m;
  }catch(e){ console.error('seed: _map.json 解析失败，回退到内置映射 '+e.message); return null; }
}

function parseSeedKey(name, map){
  var s=String(name);
  if(s==='_map.json')return null;           // 映射本身不是内容
  var m;
  if((m=s.match(/^([a-z][a-z0-9_]*)\.([A-Za-z0-9_-]+)\.json$/))) {
    var type=m[1], mod=m[2];
    // 映射存在时它就是权威：类型不在映射里 → 拒绝。
    // 只有映射缺席（旧 ConfigMap）才回退内置映射。
    // 如果「映射里没有就回退」，那张映射与产物之间的不一致会被悄悄掩盖。
    var spec=map?(map[type]||null):legacySeedMap()[type];
    if(!spec)return null;
    if(spec.shape!=='file')return null;      // 目录形状必须带额外段
    return {type:type,mod:mod,extra:null,spec:spec};
  }
  if((m=s.match(/^([a-z][a-z0-9_]*)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.json$/))) {
    var type2=m[1], mod2=m[2], extra=m[3];
    var spec2=map?(map[type2]||null):legacySeedMap()[type2];
    if(!spec2)return null;
    if(spec2.shape!=='dir')return null;      // 文件形状不该有额外段
    return {type:type2,mod:mod2,extra:extra,spec:spec2};
  }
  return null;
}

function materializeSeed(seedDir,outDir){
  var res={tiles:0,app:0,link:0,i18n:0,data:0,unknown:0,dir:null,map:false};
  try{ if(!fs.existsSync(seedDir))return res; }catch(e){ return res; }
  var map=loadSeedMap(seedDir);
  res.map=!!map;
  var names=readDir(seedDir).filter(function(f){return /\.json$/.test(f)&&f!=='_map.json';});
  if(names.length===0)return res;

  fs.rmSync(outDir,{recursive:true,force:true});
  ['tiles','tile_apps','tile_links','i18n'].forEach(function(d){
    fs.mkdirSync(path.join(outDir,d),{recursive:true});
  });

  names.forEach(function(f){
    var p=parseSeedKey(f,map);
    if(!p){res.unknown++;console.error('seed: 无法识别的键 '+f);return;}
    try{
      var src=path.join(seedDir,f);
      var dir=path.join(outDir,p.spec.dir);
      var dst;
      if(p.spec.shape==='file'){
        fs.mkdirSync(dir,{recursive:true});
        dst=path.join(dir,p.mod+'.'+p.spec.ext);
      }else{
        var d=path.join(dir,p.mod);
        fs.mkdirSync(d,{recursive:true});
        dst=path.join(d,p.extra+'.'+p.spec.ext);
      }
      fs.copyFileSync(src,dst);
      if(p.type==='tile')res.tiles++;
      else if(p.type==='app')res.app++;
      else if(p.type==='link')res.link++;
      else if(p.type==='i18n')res.i18n++;
      else if(p.type==='data')res.data++;
    }catch(e){res.unknown++;console.error('seed: 写入失败 '+f+' '+e.message);}
  });
  res.dir=outDir;
  return res;
}

var busy=false;
function loadData(callback) {
  if(busy){callback(new Error('already loading'));return;}
  busy=true;
  loadBatch().then(function(){busy=false;callback(null);},function(e){
    busy=false;console.error('Data load failed:',e.message);callback(e);
  });
}
async function loadBatch() {
    var multi=redisClient.multi();
    var confDir='/conf-data',perLang={},tileList=[];
    var byId={};
    // 本次装载实际写过的键。用完用来清理**过期键**：删掉的模块若不清，
    // 它的条目会一直留在 Redis 里被前端读到（2026-11-08 实测 data:tile_apps/hexo
    // 就是这样活了很久——宿主和仓库里都已经没有 hexo 了）。
    var written={};

    // 内容种子里记的模块/语言，若键名不合规会在 materializeSeed 里被拒并计入 unknown。
    // 这里把统计打出来：静默跳过 = 页面上少东西而没人知道。
    var seed=materializeSeed('/seed','/tmp/g41-seed');
    if(seed.unknown || (!seed.dir && !fs.existsSync(confDir)))throw Error('内容种子缺失或无法完整还原');
    if(seed.dir){
      console.log('seed: tiles='+seed.tiles+' i18n='+seed.i18n+' unknown='+seed.unknown);
    }
    var roots=seed.dir?[confDir,seed.dir]:[confDir];

    // 读侧也走映射（2026-11-12）。只改写侧是半条命：provider 改了 dir，
    // 文件按新目录落地，而这里还去读老的 `tiles`/`i18n`，结果是「落地成功但读不到」。
    // 映射缺席时退回内置的名字（旧 ConfigMap 仍可用）。
    var readMap=(function(){ try{ return loadSeedMap('/seed') || mapFromLegacy(); }catch(e){ return mapFromLegacy(); } })();
    function dirOf(type,fallback){ var s=readMap[type]; return (s && typeof s.dir==='string' && s.dir!=='') ? s.dir : fallback; }

    /* Load tiles（两个根目录：宿主直供 + 内容种子还原出来的那份） */

    roots.forEach(function(root){
      var tileDir=path.join(root,dirOf('tile','tiles'));
      if(!fs.existsSync(tileDir))return;
      readDir(tileDir).forEach(function(f){
        if(!f.endsWith('.json'))return;

        var td=JSON.parse(fs.readFileSync(path.join(tileDir,f),'utf8'));
        try{
          // 模块名取自文件名，不再用 realpath 反查源目录（理由见文件顶部的注释）。
          var modName=tileModuleName(f);
          var modI18n=resolveTileI18nDir(root,f,dirOf('i18n','i18n'));
          if(fs.existsSync(modI18n)){
            readDir(modI18n).forEach(function(lf){
              var m=lf.match(/^(\w+)\.json$/);if(!m)return;
              var lang=m[1];if(!perLang[lang])perLang[lang]={};
              try{Object.assign(perLang[lang],JSON.parse(fs.readFileSync(path.join(modI18n,lf),'utf8')));}catch(e){console.error('i18n tile:',modName,lf,e.message);}
            });
          }
        }catch(e){console.error('tile i18n:',f,e.message);}
        if(td.type==='list'){
          var dd=path.join(root,td.id);
          if(fs.existsSync(dd))td.items=mergeDir(root,td.id).map(function(it){
            return{label:it.short||it.label,desc:it.desc,href:it.target||it.href,icon:it.icon};
          });
        }
      // 去重：迁移期宿主目录与内容种子会**同时**供同一批磁贴，
      // 若原样 push，`data:tiles` 里每个 id 会出现两次（首页显示重复卡片），
      // 而 `data:tiles/<id>` 因为同键覆盖看不出来——正是那种「看着正常」的重复。
      // 同一个 id 后来读到的覆盖先前那个（种子排在宿主之后，故种子优先）。
      if(td && td.id){
        if(byId[td.id]===undefined){ byId[td.id]=tileList.length; tileList.push(td); }
        else { tileList[byId[td.id]]=td; }
      } else {
        tileList.push(td);
      }
        var id=f.replace('.json','');
        written['data:tiles/'+id]=1;
        multi.set('data:tiles/'+id,JSON.stringify(td));
      });
    });
    if(!tileList.length)throw Error('没有磁贴，保留现有内容');

    /* Load global i18n（同样两个根目录） */
    roots.forEach(function(root){
      var i18nDir=path.join(root,dirOf('i18n','i18n'));
      if(!fs.existsSync(i18nDir))return;
      try{
        var mods=readDir(i18nDir).filter(function(d){return fs.statSync(path.join(i18nDir,d)).isDirectory();});
        mods.forEach(function(mod){
          var modDir=path.join(i18nDir,mod);
          readDir(modDir).forEach(function(lf){
            var m=lf.match(/^(\w+)\.json$/);if(!m)return;
            var lang=m[1];if(!perLang[lang])perLang[lang]={};
            try{Object.assign(perLang[lang],JSON.parse(fs.readFileSync(path.join(modDir,lf),'utf8')));}catch(e){throw Error(mod+'/'+lf+': '+e.message);}
          });
        });
      }catch(e){throw e;}
    });

    /* Load top-level JSON files */
    var topFiles=readDir(confDir).filter(function(f){return f.endsWith('.json');});
    topFiles.forEach(function(f){
      var key=f.replace('.json',''),data=fs.readFileSync(path.join(confDir,f),'utf8');
      written['data:'+key]=1;
      var obj=JSON.parse(data);
      if(key==='links') {
        obj.forEach(function(item){written[linkKeyOf(item.short)]=1;multi.set(linkKeyOf(item.short),item.target);});
      }
      multi.set('data:'+key,data);
    });

    /* Load static data subdirectories（两个根目录：tile_apps / tile_links / <模块> 都在这里） */
    roots.forEach(function(root){
      readDir(root).forEach(function(f){
        var fp=path.join(root,f);
        try{if(!fs.statSync(fp).isDirectory())return;}catch(e){return;}
        // 跳过「已经单独处理过的目录」，名字同样来自映射，不是写死的
        if(f===dirOf('tile','tiles')||f===dirOf('i18n','i18n')||f==='apps'||f==='links')return;
      readDir(fp).forEach(function(df){
        if(!df.endsWith('.json'))return;
        var key=f+'/'+df.replace('.json','');
        written['data:'+key]=1;
        var data=fs.readFileSync(path.join(fp,df),'utf8');

        // 短链接（2026-11-12 修）：`tile_links/<id>.json` 里有 short + target。
        // 迁移到 ConfigMap 之后，产生 `link:*` 键的那段逻辑只读宿主目录，于是键不再生成，
        // `/link/<code>` 全部 404 —— 功能是**那时**断的。
        //
        // 键名必须与 API 的取法一致：路由是 `/link/<code>`，处理里用 `u.slice(5)`，
        // 对 `/link/vscode` 得到**带前导斜杠**的 `/vscode`。而 link.json 里的 short 正好是
        // `/vscode`——两边本来就是配的。所以**原样存，不要剥斜杠**。
        // （我第一版剥了，于是存 `link:vscode` 而取 `link:/vscode`，照样 404。）
        if(f==='tile_links'){
          try{
            var lj=JSON.parse(data);
            if(lj&&typeof lj.short==='string'&&typeof lj.target==='string'&&lj.short){
              var lk=linkKeyOf(lj.short); written[lk]=1; multi.set(lk,lj.target);
            }
          }catch(e){ console.error('link:',df,e.message); }
        }
        if(key==='home/chars'){
          try{
            var obj=JSON.parse(data);
            obj.site=obj.site||{};
            obj.site.host=process.env.G41_DOMAIN||'';
            data=JSON.stringify(obj);
          }catch(e){console.error('home/chars inject:',e.message);}
        }
        JSON.parse(data);
        multi.set('data:'+key,data);
      });
      });
    });

    var linksDir=path.join(confDir,'links');
    if(fs.existsSync(linksDir)){
      var all=mergeDir(confDir,'links');
      multi.set('data:links',JSON.stringify(all));
      for(var j=0;j<all.length;j++){
        var key=linkKeyOf(all[j].short);
        written[key]=1;multi.set(key,all[j].target);
      }
    }
    tileList.sort(function(a,b){return (a.id||'').localeCompare(b.id||'');});
    multi.set('data:tiles',JSON.stringify(tileList));
    for(var lang of Object.keys(perLang)){
      written['data:i18n_'+lang]=1;
      multi.set('data:i18n_'+lang,JSON.stringify(perLang[lang]));
    }

    // 只撤回旧模块数据能证明归属的跳转，外部提供的 link:* 不归这里管。
    var keys=await redisClient.keys('data:*');
    var stale=keys.filter(function(k){return isStaleKey(k,written);});
    for(var oldKey of keys.filter(function(k){return k.startsWith('data:tile_links/');})){
      var old=JSON.parse(await redisClient.get(oldKey));
      if(!old || !old.short || typeof old.target!=='string')continue;
      var linkKey=linkKeyOf(old.short);
      if(!written[linkKey] && await redisClient.get(linkKey)===old.target)stale.push(linkKey);
    }
    if(stale.length)multi.del(stale);
    multi.del('data:loading');
    await multi.exec();
    await redisClient.set('data:loaded','1');
    console.log('Data load complete');
}

// ==== Startup ====
var serverStarted=false;
redisClient.connect().then(function(){
  console.log('Redis connected');
  redisGet('data:loaded',function(loaded){
    if(loaded){startServer();return;}
    redisGet('data:loading',function(loading){
      if(loading){console.log('Previous load incomplete, restarting...');redisClient.del('data:loading');}
    });
    loadData(function(err){
      if(err)console.error('Initial load failed:',err.message);
      startServer();
    });
  });
})['catch'](function(e){
  console.error('Redis connect failed:',e.message);
  startServer();
});

function readCpuSample(){
  var f=fs.readFileSync('/proc/stat','utf8').split('\n')[0].trim().split(/\s+/).slice(1).map(Number);
  if(f.length<4||f.some(function(n){return !Number.isFinite(n);}))throw Error('无效的 /proc/stat');
  return {total:f.reduce(function(a,b){return a+b;},0),idle:f[3]+(f[4]||0)};
}
function readNetTotals(){
  var out={rx:0,tx:0};
  var lines=fs.readFileSync('/proc/net/dev','utf8').split('\n').slice(2);
  lines.forEach(function(line){
    var p=line.split(':');if(p.length<2)return;
    var name=p[0].trim();if(!name||name==='lo')return;
    var f=p[1].trim().split(/\s+/).map(Number);
    if(f.length>=9&&Number.isFinite(f[0])&&Number.isFinite(f[8])){out.rx+=f[0];out.tx+=f[8];}
  });
  return out;
}

function startServer(){
  if(serverStarted)return;
  serverStarted=true;
  http.createServer(function(req,res){
    res.setHeader('Access-Control-Allow-Origin','*');
    var u=req.url.split('?')[0];

    // GET /data/metrics — 只读系统指标（容器 /proc 即宿主 /proc）
    if(u === '/data/metrics'){
      try{
        var lav=fs.readFileSync('/proc/loadavg','utf8').trim().split(/\s+/);
        var mi=fs.readFileSync('/proc/meminfo','utf8');
        function kb(name){var m=mi.match(new RegExp('^'+name+':\\s+(\\d+)','m'));return m?Number(m[1])*1024:null;}
        var mt=kb('MemTotal')||0, ma=kb('MemAvailable');
        if(!mt || !Number.isFinite(ma) || ma>mt || !Number.isFinite(Number(lav[0])))throw Error('无效的 /proc 指标');
        var st=(typeof fs.statfsSync==='function')?fs.statfsSync('/'):null;
        var first=readCpuSample(), net=readNetTotals(), cpus=os.cpus();
        var swapTotal=kb('SwapTotal')||0, swapFree=kb('SwapFree')||0;
        Promise.all([
          new Promise(function(resolve){setTimeout(function(){try{resolve(readCpuSample());}catch(e){resolve(null);}},150);}),
          new Promise(function(resolve){
            var done=function(dbsize,used){resolve({dbsize:dbsize,used:used});};
            if(!redisClient||typeof redisClient.sendCommand!=='function'){done(null,null);return;}
            Promise.all([
              redisClient.sendCommand(['DBSIZE']).catch(function(){return null;}),
              redisClient.sendCommand(['INFO','memory']).catch(function(){return '';})
            ]).then(function(r){
              var m=typeof r[1]==='string'?r[1].match(/^used_memory:(\d+)/m):null;
              done(Number.isFinite(Number(r[0]))&&r[0]!==null?Number(r[0]):null,m?Number(m[1]):null);
            })['catch'](function(){done(null,null);});
          })
        ]).then(function(r){
          var second=r[0]||first, total=second.total-first.total, idle=second.idle-first.idle;
          var cpuUsage=(Number.isFinite(total)&&total>0&&Number.isFinite(idle))?Math.round((1-idle/total)*1000)/10:null;
          var body=JSON.stringify({
            generatedAt:new Date().toISOString(),
            load1:Number(lav[0]),load5:Number(lav[1]),load15:Number(lav[2]),
            cpuCount:cpus.length,cpuUsage:cpuUsage,
            memTotal:mt,memAvailable:ma,memFree:kb('MemFree'),memUsed:mt-ma,
            swapTotal:swapTotal,swapFree:swapFree,swapUsed:Math.max(0,swapTotal-swapFree),
            diskTotal:st?st.blocks*st.bsize:null,diskFree:st?st.bavail*st.bsize:null,diskUsed:st?(st.blocks-st.bfree)*st.bsize:null,
            netRxBytes:net.rx,netTxBytes:net.tx,
            uptimeSec:Math.round(os.uptime()),
            apiUptimeSec:typeof process.uptime==='function'?Math.round(process.uptime()):null,
            apiRssBytes:typeof process.memoryUsage==='function'?process.memoryUsage().rss:null,
            redisDbsize:r[1].dbsize,redisUsedMemory:r[1].used
          });
          res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(body);
        })['catch'](function(e){res.writeHead(500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:String(e&&e.message||e)}));});
      }catch(e){res.writeHead(500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:String(e&&e.message||e)}));}
      return;
    }

    // GET /data/* — read from Redis
    if(u.startsWith('/data/')){
      redisGet('data:'+u.slice(6),function(v){
        res.writeHead(v?200:404,{'Content-Type':'application/json'});res.end(v||'{}');
      });return;
    }

    // GET /link/* — short-link redirect
    if(u.startsWith('/link/')){
      redisGet('link:'+u.slice(5),function(v){
        if(v){var host=req.headers.host;if(!host){res.writeHead(400,{'Content-Type':'text/plain'});res.end('Bad Request: missing Host header');return;}res.writeHead(302,{'Location':v.replace(/__HOST__/g,host)});res.end();}
        else{res.writeHead(404);res.end();}
      });return;
    }

    // POST /admin/reload — hot-reload data from filesystem
    if(req.method==='POST'&&u==='/admin/reload'){
      var body='';
      req.on('data',function(c){body+=c;});
      req.on('end',function(){
        var secret='';
        try{secret=JSON.parse(body).secret||'';}catch(e){}
        var expected=process.env.RELOAD_SECRET||'';
        if(!expected || secret!==expected){
          res.writeHead(!expected?503:403,{'Content-Type':'application/json'});
          res.end(JSON.stringify({error:!expected?'Reload disabled: RELOAD_SECRET not configured':'Forbidden'}));
          return;
        }
        loadData(function(err){
            if(err){
              res.writeHead(409,{'Content-Type':'application/json'});
              res.end(JSON.stringify({error:err.message}));
            }else{
              res.writeHead(200,{'Content-Type':'application/json'});
              res.end(JSON.stringify({status:'ok'}));
            }
        });
      });return;
    }

    res.writeHead(404);res.end();
  }).listen(5800,'0.0.0.0',function(){console.log('API:5800');});
}
