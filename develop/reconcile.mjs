#!/usr/bin/env node
/**
 * KITS reconciler — 默认只读；--render 离线，--apply 写集群。
 *
 * 只读：读 `kits/types.json` 与 `kits/<module>/info.json`，算出每个模块的 desired 清单：
 *   - content：要写进 `g41-content` 的文件
 *   - site：要写进 `nginx-conf-*` 的文件
 *   - workload：`k3s/` 下要 apply 的清单
 *   - local：宿主机上必须存在的 `.local` 文件
 *   - persist：运行目录
 *
 * --apply --only <mod> 只写独立 workload 与目标 CR，不生成共享配置、不 prune。
 * 退出码：0 全部可渲染 / 1 有阻塞 / 2 没能验到（types.json 或 kits/ 读不到）。
 *
 * 内容种子由 kits content 独立生成。
 */
import { readFileSync, readdirSync, existsSync, statSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, relative, dirname } from "node:path";
import { createHash } from "node:crypto";
import { plan } from './module-plan.mjs';
import { requiresOf, toggleProblems } from './module-rules.mjs';

const ROOT = process.cwd();
const KITS = join(ROOT, "kits");
const TYPES_FILE = join(KITS, "types.json");
const STATUS_FILE = process.env.KITS_STATUS_FILE || join(ROOT, "state", "reconcile.status.json");
const PLAN_FILE = process.env.KITS_PLAN_FILE || join(ROOT, "state", "reconcile.plan.json");
function writeStatus(status, file = STATUS_FILE) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ generatedAt: new Date().toISOString(), ...status }, null, 2) + "\n");
  } catch (err) {
    console.error(`状态文件写入失败：${file}（${err.message}）`);
  }
}

function readJSON(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function listModules() {
  if (!existsSync(KITS)) return [];
  return readdirSync(KITS)
    .filter((name) => {
      const dir = join(KITS, name);
      return statSync(dir).isDirectory() && existsSync(join(dir, "info.json"));
    })
    .sort();
}

function listFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listFiles(full).map((p) => join(entry, p)));
    else out.push(entry);
  }
  return out;
}

/** content 类型 → 模块目录里的文件（按 types.json 的 file/ext/shape）。 */
function collectContent(moduleDir, typeName, typeDef) {
  const base = join(moduleDir, typeDef.file ?? typeName);
  const meta = {
    file: typeDef.file ?? typeName,
    ext: typeDef.ext ?? "json",
    shape: typeDef.shape ?? (String(typeDef.file ?? "").includes(".") ? "file" : "dir"),
    dir: typeDef.dir ?? "",
  };
  if (!existsSync(base)) return { type: typeName, files: [], exists: false, ...meta };
  if (meta.shape === "dir" || statSync(base).isDirectory()) {
    return { type: typeName, files: listFiles(base), exists: true, ...meta };
  }
  return { type: typeName, files: [meta.file], exists: true, ...meta };
}

/** site 文件按 layout 分类；没有 layout 时按文件名（单数→复数）归段。 */
const LAYOUT_ALIAS = { zone: "zones", upstream: "upstreams", server: "servers", location: "locations" };

function collectSite(moduleDir, site) {
  // 公开 site/ 与部署私有的 .local/site/ 都要收：hy2 的片段只在后者。
  const entries = [];
  for (const dir of [join(moduleDir, "site"), join(moduleDir, ".local", "site")]) {
    if (!existsSync(dir)) continue;
    for (const rel of listFiles(dir)) entries.push({ file: rel, full: join(dir, rel) });
  }
  if (entries.length === 0) return { files: [], byLayout: {} };
  const byLayout = {};
  const layout = Array.isArray(site?.layout) ? site.layout : [];
  for (const entry of entries) {
    const stem = entry.file.replace(/\.conf$/, "");
    const normalized = LAYOUT_ALIAS[stem] ?? stem;
    const hit = layout.length > 0
      ? layout.find((name) => normalized === name || stem === name || stem.startsWith(`${name}-`) || stem.endsWith(`-${name}`))
      : normalized;
    const key = hit ?? "unclassified";
    (byLayout[key] ??= []).push(entry);
  }
  return { files: entries.map((e) => e.file), byLayout };
}

function collectLocal(moduleDir, local) {
  const missing = [];
  const present = [];
  for (const entry of Array.isArray(local) ? local : []) {
    const name = entry.file ?? entry.dir;
    if (!name) continue;
    const src = join(moduleDir, ".local", name);
    if (existsSync(src)) present.push({ ...entry, src });
    else missing.push({ ...entry, src });
  }
  return { present, missing };
}

function collectWorkload(moduleDir) {
  const dir = join(moduleDir, "k3s");
  if (!existsSync(dir)) return { dir, files: [] };
  return { dir, files: listFiles(dir).filter((f) => f.endsWith(".yaml") || f.endsWith(".yml")) };
}

// ── 离线渲染（不连集群）────────────────────────────────────────────────────
const PREFIX = process.env.G41_PREFIX || "999";

/** 站点前缀：v2 site.prefix → 旧 provides 的 .gx/conf.d prefix → 全局 G41_PREFIX。 */
function sitePrefix(info) {
  const direct = info?.site?.prefix;
  if (typeof direct === "number" || typeof direct === "string") return String(direct);
  const prov = Array.isArray(info?.provides) ? info.provides.find((p) => p?.dir === ".gx/conf.d") : null;
  if (prov && prov.prefix != null) return String(prov.prefix);
  return PREFIX;
}

function contentKeys(mod) {
  const out = [];
  for (const c of mod.content ?? []) {
    if (!c.exists) continue;
    const ext = c.ext ?? "json";
    if (c.shape === "file") {
      out.push({ key: `${c.type}.${mod.name}.${ext}`, src: `kits/${mod.name}/${c.file}` });
    } else {
      for (const f of c.files ?? []) {
        const base = f.replace(new RegExp(`\\.${ext}$`), "");
        out.push({ key: `${c.type}.${mod.name}.${base}.${ext}`, src: `kits/${mod.name}/${c.file}/${f}` });
      }
    }
  }
  return out;
}

function renderContent(report) {
  const rows = [];
  for (const mod of report) {
    if (mod.disabled) continue;
    rows.push(...contentKeys(mod).map((k) => ({ ...k, module: mod.name })));
  }
  return rows;
}

function renderSite(report) {
  const sections = { zones: [], upstreams: [], servers: [], locations: [] };
  for (const mod of report) {
    if (mod.disabled || mod.siteStage === "draft") continue;
    for (const [layout, files] of Object.entries(mod.site?.byLayout ?? {})) {
      if (!sections[layout]) continue;
      const prefix = String(mod.sitePrefix ?? PREFIX).padStart(3, "0");
      for (const f of files) {
        sections[layout].push({ name: `${prefix}-${mod.name}.conf`, content: readFileSync(f.full, "utf8") });
      }
    }
  }
  return sections;
}

function configMapYaml(name, entries) {
  const lines = ["apiVersion: v1", "kind: ConfigMap", "metadata:", `  name: ${name}`, "  namespace: g41", "data:"];
  if (entries.length === 0) lines.push("  {}");
  for (const e of entries) {
    lines.push(`  ${JSON.stringify(e.name)}: |`);
    for (const line of e.content.replace(/\n$/, "").split("\n")) lines.push(`    ${line}`);
  }
  return lines.join("\n") + "\n";
}

/** 按 requires 拓扑排序：被依赖的模块先 apply。环跳过（validate 会报）。 */
function orderByRequires(report) {
  const byName = new Map(report.map((m) => [m.name, m]));
  const out = [];
  const seen = new Set();
  const visit = (m, stack) => {
    if (stack.has(m.name)) throw new Error(`requires 环：${[...stack, m.name].join(' → ')}`);
    if (seen.has(m.name)) return;
    stack.add(m.name);
    for (const dep of requiresOf(m)) {
      const d = byName.get(dep);
      if (!d || (!m.disabled && d.disabled)) throw new Error(`${m.name}: requires ${dep} 缺失或禁用`);
      visit(d, stack);
    }
    stack.delete(m.name);
    seen.add(m.name);
    out.push(m);
  };
  for (const m of report) visit(m, new Set());
  return out;
}

function renderWorkload(report) {
  const out = [];
  for (const mod of orderByRequires(report)) {
    if (mod.disabled) continue;
    if ((mod.workload?.files ?? []).length === 0) continue;
    out.push({ name: mod.name, yaml: mod.workload.files.map((f) => readFileSync(join(KITS, mod.name, "k3s", f), "utf8")).join("\n---\n") });
  }
  return out;
}

function renderStatus(report) {
  return report.map((mod) => ({
    name: mod.name,
    phase: mod.disabled ? "Disabled" : (mod.conflict ? "Degraded" : (mod.blocked ? "MissingLocal" : "Pending")),
    contentKeys: contentKeys(mod).map((k) => k.key),
    workload: mod.workload?.files ?? [],
  }));
}

function renderAll(report) {
  const dir = join(ROOT, "dist", "reconcile");
  // 整目录重建：Disabled 的模块不能留下上一轮的 workload/site 旧文件，
  // 否则「它被禁用了」和「它还在」在磁盘上看起来一样。
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const content = renderContent(report);
  writeFileSync(join(dir, "content-keys.json"), JSON.stringify(content, null, 2));
  const site = renderSite(report);
  for (const [layout, entries] of Object.entries(site)) {
    writeFileSync(join(dir, `nginx-conf-${layout}.yaml`), configMapYaml(`nginx-conf-${layout}`, entries));
  }
  for (const w of renderWorkload(report)) writeFileSync(join(dir, `${w.name}-workload.yaml`), w.yaml);
  writeFileSync(join(dir, "status.json"), JSON.stringify(renderStatus(report), null, 2));
  return { dir, content: content.length, site: Object.values(site).reduce((n, e) => n + e.length, 0) };
}

/**
 * 把渲染结果写进集群：site ConfigMap、workload、Module CR 的 status。
 * 只在 `--apply` 下调用；需要 kubectl 在 PATH 里（Job 镜像已装）。
 */
function applyAll(report, only, status = {}) {
  // kubectl 自行读取 Pod 的 ServiceAccount，凭据不进入参数和错误栈。
  const kubectl = (args, input) => execFileSync("kubectl", args, {
    input, encoding: "utf8", stdio: ["pipe", "pipe", "inherit"],
  });
  const site = only ? {} : renderSite(report);
  const workload = renderWorkload(report);
  status.site = Object.keys(site).map((l) => `nginx-conf-${l}`);
  status.workload = workload.map((w) => w.name);
  if (only) {
    // 目录名不是对象所有权：拒绝夹带共享配置、别人的 Service 或 Deployment。
    const format = 'jsonpath={.kind}{"/"}{.metadata.namespace}{"/"}{.metadata.name}{"\\n"}';
    const objects = kubectl(['create','--dry-run=client','--validate=false','-o',format,'-f','-'], workload[0].yaml).trimEnd().split('\n');
    const id = `g41/${only.replaceAll('_','-')}`;
    if (new Set(objects).size !== objects.length || !objects.includes(`Deployment/${id}`) ||
        objects.some(o => o !== `Deployment/${id}` && o !== `Service/${id}`)) {
      throw new Error(`${only}: 清单不属于单个同名 Deployment/Service，改用全量部署`);
    }
  }
  const existing = JSON.parse(kubectl(["get", "modules.kits.g41.moe", "-n", "g41", "-o", "json"])).items;
  const byName = new Map(existing.map((i) => [i.metadata.name, i]));
  const deployments = () => new Map(JSON.parse(kubectl(["get", "deployments", "-n", "g41", "-o", "json"])).items.map(d => [d.metadata.name, d]));
  const allReady = (d) => {
    const n = d.spec.replicas ?? 1, s = d.status ?? {};
    return n > 0 && s.observedGeneration === d.metadata.generation && s.updatedReplicas === n && s.availableReplicas === n && s.readyReplicas === n;
  };
  // 不仅说「Degraded」，还说差在哪一项：副本数对不上、代际没观测到，还是 Deployment 不存在。
  const degradedDetail = (mod, d) => {
    if (!d) return "Deployment 不存在";
    const n = d.spec.replicas ?? 1, s = d.status ?? {};
    const parts = [];
    if (s.observedGeneration !== d.metadata.generation) parts.push(`observedGeneration ${s.observedGeneration ?? 0}/${d.metadata.generation}`);
    if ((s.updatedReplicas ?? 0) !== n) parts.push(`updated ${s.updatedReplicas ?? 0}/${n}`);
    if ((s.readyReplicas ?? 0) !== n) parts.push(`ready ${s.readyReplicas ?? 0}/${n}`);
    if ((s.availableReplicas ?? 0) !== n) parts.push(`available ${s.availableReplicas ?? 0}/${n}`);
    return parts.join(", ") || "not ready";
  };
  // 存量未就绪只记录，不阻塞其他模块的发布；本次新建/变更/回退的必须就绪。
  const before = deployments();
  for (const [layout, entries] of Object.entries(site)) {
    kubectl(["apply", "-f", "-"], configMapYaml(`nginx-conf-${layout}`, entries));
  }
  for (const w of workload) kubectl(["apply", "-f", "-"], w.yaml);
  let live = deployments();
  for (const m of report.filter(m => m.disabled && m.workload.files.length)) {
    const name = m.name.replaceAll('_','-');
    const d = live.get(name);
    if (d && d.spec.replicas !== 0) {
      kubectl(['patch','deployment',name,'-n','g41','--type=merge','-p','{"spec":{"replicas":0}}']);
      (status.scaled ??= []).push(name);
    }
  }
  function phaseFor(mod) {
    if (mod.disabled) return "Disabled";
    if (!mod.workload.files.length) return "Ready";
    const d = live.get(mod.k3sPod || mod.name.replaceAll('_', '-'));
    if (!d) return "Degraded";
    return allReady(d) ? "Ready" : "Degraded";
  }
  // —— Module CR：只写变化的部分 ——
  // 30 个模块逐个 apply+patch 是 60 次 API 调用，慢 API 下占 Job 的大头。
  // 先 list 一次：spec 没变就不 apply，phase 没变就不 patch。
  const wanted = new Set(report.filter((m) => m.kind).map((m) => m.name.replace(/_/g, "-")));
  const deadline = Date.now() + 60000;
  const waited = new Set();
  for (const mod of report) {
    const deployment = mod.k3sPod || mod.name.replaceAll('_','-');
    if (phaseFor(mod) === 'Degraded') {
      const was = before.get(deployment), now = live.get(deployment);
      const must = only || !now || !was || now.metadata.generation !== was.metadata.generation || allReady(was);
      if (must && !waited.has(deployment) && Date.now() < deadline) {
        waited.add(deployment);
        try {
          kubectl(['rollout','status',`deployment/${deployment}`,'-n','g41',`--timeout=${Math.max(1,Math.ceil((deadline-Date.now())/1000))}s`]);
          live = deployments();
        } catch (error) { console.error(`${deployment}: ${error.message}`); }
      }
      if (phaseFor(mod) === 'Degraded') {
        const detail = degradedDetail(mod, live.get(deployment));
        (status.degraded ??= []).push({ name: deployment, detail, introduced: !!must });
        console.error(`${deployment}: Degraded（${detail}）${must ? '' : '（非本次引入，不阻塞全量发布）'}`);
        if (must) process.exitCode = 1;
      }
    }
    if (!mod.kind) {
      if (only && phaseFor(mod) !== 'Ready') process.exitCode = 1;
      continue;
    }
    const crName = mod.name.replace(/_/g, "-");
    const version = mod.version ?? "0.0.0";
    const cur = byName.get(crName);
    const needApply = !cur || cur.spec?.version !== version || cur.spec?.kind !== mod.kind;
    let generation = cur?.metadata.generation;
    if (needApply) {
      if (cur) (status.crUpdated ??= []).push(crName);
      else (status.crCreated ??= []).push(crName);
      const manifest = {
        apiVersion: "kits.g41.moe/v1alpha1",
        kind: "Module",
        metadata: { name: crName, namespace: "g41", labels: { "app.kubernetes.io/managed-by": "kits-reconciler" } },
        spec: { version, kind: mod.kind },
      };
      generation = JSON.parse(kubectl(["apply", "-f", "-", "-o", "json"], JSON.stringify(manifest))).metadata.generation;
    }
    const phase = phaseFor(mod);
    const detail = phase === 'Degraded' ? degradedDetail(mod, live.get(deployment)) : '';
    const message = `${crName}: ${phase}${detail ? `（${detail}）` : ''}`;
    if (only && phase !== 'Ready') process.exitCode = 1;
    if (phase !== 'Ready' || only) console.log(`${crName}: ${phase}`);
    if (phase !== cur?.status?.phase || needApply || cur.status?.observedGeneration !== generation || cur.status?.conditions?.[0]?.message !== message) {
      const now = new Date().toISOString();
      kubectl(["patch", "module", crName, "-n", "g41", "--subresource=status", "--type=merge",
        "-p", JSON.stringify({ status: {
          phase,
          observedGeneration: generation,
          conditions: [{
            type: "Ready",
            status: phase === "Ready" ? "True" : "False",
            reason: phase,
            message,
            lastTransitionTime: now,
          }],
        } })]);
    }
  }

  // prune：不属于当前 report 的 Module（旧下划线名、已退役模块）删掉。
  // 没有这一步，「删了仓库文件」与「集群里还留着」在 kubectl 里看起来一样。
  if (!only) for (const item of existing) {
    if (item.metadata.labels?.['app.kubernetes.io/managed-by'] === 'kits-reconciler' && !wanted.has(item.metadata.name)) {
      kubectl(["delete", "modules.kits.g41.moe", item.metadata.name, "-n", "g41", "--ignore-not-found"]);
      (status.pruned ??= []).push(item.metadata.name);
    }
  }
  console.log(`applied: ${only || 'all'}（workload ${workload.length}，site ConfigMap ${Object.keys(site).length}，CR 范围 ${wanted.size}）`);
}

function planAll(report, only, status) {
  const kubectl = (args) => execFileSync("kubectl", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const site = only ? {} : renderSite(report);
  const workload = renderWorkload(report).map((w) => w.name);
  const planned = {
    siteConfigMaps: Object.keys(site).map((l) => `nginx-conf-${l}`),
    workloads: workload,
    crCreate: [], crUpdate: [], crPrune: [], scaleToZero: [],
  };
  const unknown = [];
  let existing = null;
  try {
    const out = JSON.parse(kubectl(["get", "modules.kits.g41.moe", "-n", "g41", "-o", "json"]));
    if (!Array.isArray(out.items)) throw Error("bad");
    existing = out.items;
  } catch {
    unknown.push("modules");
  }
  const byName = new Map((existing ?? []).map((i) => [i.metadata.name, i]));
  const wanted = new Set();
  for (const mod of report) {
    if (!mod.kind) continue;
    const crName = mod.name.replace(/_/g, "-");
    wanted.add(crName);
    const version = mod.version ?? "0.0.0";
    const cur = byName.get(crName);
    if (!cur) planned.crCreate.push(crName);
    else if (cur.spec?.version !== version || cur.spec?.kind !== mod.kind) planned.crUpdate.push(crName);
  }
  if (!only && existing) {
    for (const item of existing) {
      if (item.metadata.labels?.["app.kubernetes.io/managed-by"] === "kits-reconciler" && !wanted.has(item.metadata.name)) {
        planned.crPrune.push(item.metadata.name);
      }
    }
  }
  let deployments = null;
  try {
    deployments = new Map(JSON.parse(kubectl(["get", "deployments", "-n", "g41", "-o", "json"])).items.map((d) => [d.metadata.name, d]));
  } catch {
    unknown.push("deployments");
  }
  if (deployments) {
    for (const mod of report.filter((m) => m.disabled && (m.workload?.files?.length ?? 0))) {
      const name = mod.name.replaceAll("_", "-");
      const d = deployments.get(name);
      if (d && d.spec?.replicas !== 0) planned.scaleToZero.push(name);
    }
  }
  if (unknown.length) status.unknown = unknown;
  status.planned = planned;
  const blockedNames = report.filter((m) => m.blocked || m.conflict || m.error).map((m) => m.name);
  console.log(`plan: ${only || 'all'}（site ConfigMap ${planned.siteConfigMaps.length}，workload ${planned.workloads.length}，CR 新建 ${planned.crCreate.length} / 更新 ${planned.crUpdate.length} / 清理 ${planned.crPrune.length}，停用缩容 ${planned.scaleToZero.length}${status.blocked ? `，阻塞 ${status.blocked}` : ''}）`);
  for (const x of planned.crCreate) console.log(`  CR + ${x}`);
  for (const x of planned.crUpdate) console.log(`  CR ~ ${x}`);
  for (const x of planned.crPrune) console.log(`  CR - ${x}`);
  for (const x of planned.scaleToZero) console.log(`  scale 0 ${x}`);
  for (const x of planned.siteConfigMaps) console.log(`  ConfigMap ${x}`);
  for (const x of planned.workloads) console.log(`  workload ${x}`);
  if (blockedNames.length) console.error(`阻塞：${blockedNames.join(", ")}`);
  if (unknown.length) console.error(`没能验到：${unknown.join(", ")}`);
}

function main() {
  const argv = process.argv.slice(2);
  const expected = process.env.KITS_RECONCILER_SHA256;
  if (expected && createHash('sha256').update(readFileSync(process.argv[1])).digest('hex') !== expected) throw new Error('协调器版本不一致，拒绝写入');
  const applyMode = argv.includes('--apply');
  const planMode = argv.includes('--plan');
  const oi = argv.indexOf('--only');
  const only = oi < 0 ? null : argv[oi+1];
  const modeFlag = applyMode ? '--apply' : planMode ? '--plan' : null;
  if (applyMode && planMode) throw new Error('用法: --apply|--plan [--only <mod>]');
  if (modeFlag && (argv.length !== (oi < 0 ? 1 : 3) || argv[0] !== modeFlag || oi > 1)) throw new Error('用法: --apply|--plan [--only <mod>]');
  if (oi >= 0 && (!modeFlag || !only || !/^[a-z0-9][a-z0-9_-]*$/.test(only))) throw new Error('缺少或无效的 --only 模块名');
  if (modeFlag) plan(only, applyMode ? (only ? 'only' : 'validate') : 'validate');
  const disabled = new Set();
  // 标记目录：kits disable 写 state/disabled/<m>，enable 删它。
  // 命令行 --disable 仍保留（临时/一次性用）。
  const disabledDir = join(ROOT, "state", "disabled");
  if (existsSync(disabledDir)) {
    for (const f of readdirSync(disabledDir)) disabled.add(f.replace(/\.disabled$/, ""));
  }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--disable" && argv[i + 1]) { disabled.add(argv[i + 1]); i += 1; }
  }
  const types = readJSON(TYPES_FILE);
  if (!types?.types) {
    console.error(`没能验到：${relative(ROOT, TYPES_FILE)} 不存在或不可解析`);
    process.exit(2);
  }
  const modules = listModules();
  if (modules.length === 0) {
    console.error("没能验到：kits/ 下没有任何带 info.json 的模块");
    process.exit(2);
  }
  const infoCache = new Map();
  const getInfo = name => {
    if (!infoCache.has(name)) {
      let info = null;
      try { info = readJSON(join(KITS, name, "info.json")); } catch { info = null; }
      infoCache.set(name, info);
    }
    return infoCache.get(name);
  };

  const report = [];
  let blocked = 0;

  for (const name of modules) {
    if (only && name !== only) continue;
    const moduleDir = join(KITS, name);
    const info = getInfo(name);
    if (!info) {
      report.push({ name, error: "info.json 不可解析" });
      blocked += 1;
      continue;
    }

    const content = [];
    for (const typeName of Array.isArray(info.content) ? info.content : []) {
      const typeDef = types.types[typeName];
      if (!typeDef) {
        content.push({ type: typeName, error: "类型未在 kits/types.json 中声明" });
        blocked += 1;
        continue;
      }
      content.push(collectContent(moduleDir, typeName, typeDef));
    }

    const site = collectSite(moduleDir, info.site ?? {});
    const local = collectLocal(moduleDir, info.local);
    const workload = collectWorkload(moduleDir);
    const toggleIssues = disabled.has(name) ? toggleProblems(name, info, modules, getInfo) : [];

    if (local.missing.length > 0 && !disabled.has(name)) blocked += 1;
    if (toggleIssues.length) blocked += 1;
    if (content.some(c => !c.exists || !c.files?.length)) blocked += 1;

    report.push({
      name,
      kind: info.kind ?? null,
      version: info.version ?? null,
      disabled: disabled.has(name),
      siteStage: info.site?.stage ?? "live",
      sitePrefix: sitePrefix(info),
      content,
      site,
      workload,
      local,
      persist: info.persist ?? null,
      requires: requiresOf(info),
      k3sPod: info.k3s?.pod ?? null,
      k3sContainers: Array.isArray(info.k3s?.containers) ? info.k3s.containers : [],
      conflict: toggleIssues.length ? toggleIssues.join("；") : null,
      blocked: local.missing.length > 0,
    });
  }

/** 把 k3s yaml 用 kubectl 客户端 dry-run 转 JSON，取端口与 volume 名（不连集群）。 */
function k3sPortsVolumes(file) {
  try {
    const out = execFileSync("kubectl", ["create", "--dry-run=client", "-o", "json", "-f", file],
      { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
    const j = JSON.parse(out);
    const objs = Array.isArray(j.items) ? j.items : [j];
    const ports = [];
    const vols = [];
    for (const o of objs) {
      const spec = o?.spec?.template?.spec ?? o?.spec;
      for (const c of spec?.containers ?? []) {
        for (const p of c.ports ?? []) {
          const proto = String(p.protocol ?? "TCP").toUpperCase();
          if (p.containerPort != null) ports.push(`${p.containerPort}/${proto}`);
          if (p.hostPort) ports.push(`host:${p.hostPort}/${proto}`);
        }
      }
      for (const v of spec?.volumes ?? []) if (v?.name) vols.push(v.name);
    }
    return { ports, vols };
  } catch {
    return null;
  }
}

  // 多容器 pod：同组容器名不能重复。K8s 要到 apply 时才报，那时 Pod 已经起不来。
  const podContainers = new Map();
  for (const m of report) {
    if (!m.k3sPod) continue;
    let seen = podContainers.get(m.k3sPod);
    if (!seen) { seen = new Map(); podContainers.set(m.k3sPod, seen); }
    for (const c of m.k3sContainers) {
      if (seen.has(c)) {
        m.conflict = `pod '${m.k3sPod}' 的容器 '${c}' 与 ${seen.get(c)} 重复`;
        blocked += 1;
      } else {
        seen.set(c, m.name);
      }
    }
  }


  // 端口 / volume：同 pod 组内不能重复（K8s 在运行时才炸，且 Pod 看起来是 Running）。
  const podPorts = new Map();
  const podVolumes = new Map();
  for (const m of report) {
    if (!m.k3sPod) continue;
    for (const f of m.workload?.files ?? []) {
      const pv = k3sPortsVolumes(join(KITS, m.name, "k3s", f));
      if (!pv) continue;
      let ps = podPorts.get(m.k3sPod);
      if (!ps) { ps = new Map(); podPorts.set(m.k3sPod, ps); }
      let vs = podVolumes.get(m.k3sPod);
      if (!vs) { vs = new Map(); podVolumes.set(m.k3sPod, vs); }
      for (const p of pv.ports) {
        if (ps.has(p)) { m.conflict = `pod '${m.k3sPod}' 的端口 ${p} 与 ${ps.get(p)} 冲突`; blocked += 1; }
        else ps.set(p, m.name);
      }
      for (const v of pv.vols) {
        if (vs.has(v)) { m.conflict = `pod '${m.k3sPod}' 的 volume '${v}' 与 ${vs.get(v)} 冲突`; blocked += 1; }
        else vs.set(v, m.name);
      }
    }
  }

  const status = {
    mode: applyMode ? 'apply' : planMode ? 'plan' : process.argv.includes('--render') ? 'render' : 'report',
    only: only ?? null,
    blocked,
    blockedModules: report.filter((m) => m.blocked || m.conflict || m.error).map((m) => m.name),
    conflicts: report.filter((m) => m.conflict).map((m) => ({ name: m.name, conflict: m.conflict })),
  };

  if (applyMode) {
    if (blocked) {
      status.ok = false;
      status.error = `阻塞 ${blocked} 项`;
      writeStatus(status);
      throw new Error(`拒绝写入：${blocked} 项阻塞（检查 info.json、content、.local 和 Pod 冲突）`);
    }
    try {
      for (const m of report.filter(m => m.disabled)) plan(m.name, 'disable');
      if (only && (!report[0]?.workload?.files.length || report[0].disabled)) throw new Error(`${only} 不存在、禁用或无独立工作负载，拒绝单模块应用`);
      applyAll(report, only, status);
      status.ok = !process.exitCode;
      writeStatus(status);
    } catch (err) {
      status.ok = false;
      status.error = err.message;
      writeStatus(status);
      throw err;
    }
    return;
  }

  if (planMode) {
    try {
      planAll(report, only, status);
      const unknown = status.unknown?.length ?? 0;
      status.ok = blocked === 0 && unknown === 0;
      writeStatus(status, PLAN_FILE);
      process.exitCode = blocked > 0 ? 1 : unknown > 0 ? 2 : 0;
    } catch (err) {
      status.ok = false;
      status.error = err.message;
      writeStatus(status, PLAN_FILE);
      throw err;
    }
    return;
  }

  if (process.argv.includes("--render")) {
    const r = renderAll(report);
    console.log(`rendered: ${r.dir}（content 键 ${r.content}，site 文件 ${r.site}）`);
    process.exit(blocked > 0 ? 1 : 0);
  }

  const out = { generatedAt: new Date().toISOString(), typesVersion: types.version ?? null, modules: report };
  const json = JSON.stringify(out, null, 2);

  if (process.argv.includes("--write")) {
    mkdirSync(join(ROOT, "dist"), { recursive: true });
    writeFileSync(join(ROOT, "dist", "reconcile-report.json"), json);
    console.log("written: dist/reconcile-report.json");
  } else {
    console.log(json);
  }

  const missing = report.filter((m) => m.blocked).map((m) => m.name);
  if (blocked > 0) {
    console.error(`阻塞：${blocked} 个模块（缺失 .local 等）——${missing.join(", ")}`);
    process.exit(1);
  }
  process.exit(0);
}

main();
