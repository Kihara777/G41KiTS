#!/usr/bin/env node
/**
 * KITS reconciler — 离线骨架（k3s）
 *
 * 只读：读 `kits/types.json` 与 `kits/<module>/info.json`，算出每个模块的 desired 清单：
 *   - content：要写进 `g41-content` 的文件
 *   - site：要写进 `nginx-conf-*` 的文件
 *   - workload：`k3s/` 下要 apply 的清单
 *   - local：宿主机上必须存在的 `.local` 文件
 *   - persist：运行目录
 *
 * **不连集群、不写 ConfigMap、不 apply。** 输出到 stdout 或 `dist/reconcile-report.json`。
 * 退出码：0 全部可渲染 / 1 有阻塞 / 2 没能验到（types.json 或 kits/ 读不到）。
 *
 * 这是骨架：content 的 Redis 键名规则还没接（那一步在 `kits content` 里），
 * 现在只清单「哪些文件属于哪个类型」，供下一层渲染。
 */
import { readFileSync, readdirSync, existsSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const KITS = join(ROOT, "kits");
const TYPES_FILE = join(KITS, "types.json");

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
  if (!existsSync(base)) return { type: typeName, files: [], exists: false };
  if (typeDef.shape === "dir" || statSync(base).isDirectory()) {
    return { type: typeName, files: listFiles(base), exists: true };
  }
  return { type: typeName, files: [typeDef.file ?? typeName], exists: true };
}

/** site 文件按 layout 分类；layout 缺省时按文件名后缀猜。 */
const LAYOUT_ALIAS = { zone: "zones", upstream: "upstreams", server: "servers", location: "locations" };

function collectSite(moduleDir, site) {
  const dir = join(moduleDir, "site");
  if (!existsSync(dir)) return { files: [], byLayout: {} };
  const files = listFiles(dir);
  const byLayout = {};
  const layout = Array.isArray(site?.layout) ? site.layout : [];
  for (const file of files) {
    const stem = file.replace(/\.conf$/, "");
    // 文件名是单数（location.conf），layout 词表是复数（locations）——两边都认。
    const normalized = LAYOUT_ALIAS[stem] ?? stem;
    const hit = layout.find((name) => normalized === name || stem === name || stem.startsWith(`${name}-`) || stem.endsWith(`-${name}`));
    const key = hit ?? "unclassified";
    (byLayout[key] ??= []).push(file);
  }
  return { files, byLayout };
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

function main() {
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

  const report = [];
  let blocked = 0;

  for (const name of modules) {
    const moduleDir = join(KITS, name);
    const info = readJSON(join(moduleDir, "info.json"));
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

    const site = info.site ? collectSite(moduleDir, info.site) : { files: [], byLayout: {} };
    const local = collectLocal(moduleDir, info.local);
    const workload = collectWorkload(moduleDir);

    if (local.missing.length > 0) blocked += 1;

    report.push({
      name,
      kind: info.kind ?? null,
      version: info.version ?? null,
      content,
      site,
      workload,
      local,
      persist: info.persist ?? null,
      requires: info.requires ?? [],
      blocked: local.missing.length > 0,
    });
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
