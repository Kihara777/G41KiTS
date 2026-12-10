#!/usr/bin/env node
/**
 * check-types.mjs — `kits/types.json` 与模块 `info.json` 的只读交叉校验
 *
 * 为什么要有这个文件：
 *   类型表从 provider 的 `provides` 搬到 `kits/types.json` 之后，
 *   「provider 存在、dir 不撞、没人再写 provides」这三件事只在文档里写着，
 *   没有一条命令在跑。判据写在文档里而不跑，等于没有判据。
 *
 * 判据来源：`docs/zh/kits-modules-v2.md` 第五节（含那条「三条约束」）。
 *
 * 三种结果不合并（与 `develop/check-modules.sh` 同一条规矩）：
 *   0 = 全部通过
 *   1 = 有失败
 *   2 = 没能验到（types.json 读不到、kits/ 下没有模块等），且没有失败
 *   有失败时一律返回 1，即使同时也存在「没能验到」——失败优先。
 *
 * 只读：不写文件、不连集群、不碰 Redis。下面两件事明说没验，免得被当成验过了：
 *   - `dir` 在运行中的 Redis 键空间里是否真的没撞：这里只查类型表内部唯一。
 *   - 模块 `content` 里引用的类型能否真的渲染：那是 `develop/reconcile.mjs` 的活。
 *
 * 关于 `dir` 的口径（③ 为什么这么写）：
 *   文档第 92 行：`dir` 同时是 Redis 键空间——它是**目标目录**；
 *   模块里被安装的**源**路径是 `file`（`develop/reconcile.mjs` 的
 *   `join(moduleDir, typeDef.file ?? typeName)` 就是这么读的）。
 *   所以「provider 模块内存在 dir 同名目录」在文档自己的类型表上就不成立
 *   （`kits/home/tiles` 不存在），那一口径不能当失败判据；③ 校验的是
 *   键空间路径本身合法，并把字面口径的观察打出来，不藏。
 *
 * 用法：
 *   node develop/check-types.mjs
 */

import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const KITS = join(ROOT, "kits");
const TYPES_FILE = join(KITS, "types.json");

/** 文档第五节的类型集合。少一个、多一个都算失败。 */
const EXPECTED_TYPES = ["tile", "app", "link", "i18n", "data", "site", "webroot", "blc_template"];
const SHAPES = ["file", "dir"];
const SITE_LAYOUT = ["zones", "upstreams", "servers", "locations"];

let ran = 0;
let fails = 0;
let unverified = 0;

const rel = (p) => relative(ROOT, p) || ".";
const ok = (msg) => { ran += 1; console.log(`  ✔ ${msg}`); };
const bad = (msg) => { ran += 1; fails += 1; console.log(`  ✘ ${msg}`); };
const skip = (msg) => { ran += 1; unverified += 1; console.log(`  ▸ 没能验到：${msg}`); };
const note = (msg) => { console.log(`  · ${msg}`); };
const section = (title) => { console.log(`\n=== ${title} ===`); };

const isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p) => { try { return statSync(p).isFile(); } catch { return false; } };

function readJSON(file) {
  try {
    return { ok: true, value: JSON.parse(readFileSync(file, "utf8")) };
  } catch (error) {
    return { ok: false, error: error.code ?? error.message };
  }
}

function listModules() {
  if (!isDir(KITS)) return [];
  return readdirSync(KITS)
    .filter((name) => isDir(join(KITS, name)))
    .sort();
}

function finish() {
  console.log("");
  if (fails > 0) {
    const tail = unverified > 0 ? `（另有 ${unverified} 条没能验到）` : "";
    console.log(`结果：有失败 — ${fails} 条失败 / ${ran} 条检查${tail}`);
    process.exit(1);
  }
  if (unverified > 0) {
    console.log(`结果：没能验到 — ${unverified} 条 / ${ran} 条检查`);
    process.exit(2);
  }
  console.log(`结果：通过 — ${ran} 条检查全绿`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// ① types.json 可解析，且结构对得上文档第五节
// ---------------------------------------------------------------------------
section("① kits/types.json 可解析");

let table = null;

if (!existsSync(TYPES_FILE)) {
  skip(`${rel(TYPES_FILE)} 不存在`);
} else {
  let raw;
  try {
    raw = readFileSync(TYPES_FILE, "utf8");
  } catch (error) {
    raw = null;
    skip(`读不到 ${rel(TYPES_FILE)}（${error.code ?? error.message}）`);
  }

  if (raw !== null) {
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      bad(`${rel(TYPES_FILE)} 不是合法 JSON：${error.message}`);
    }

    if (parsed !== null) {
      if (Number.isInteger(parsed.version)) ok(`version = ${parsed.version}`);
      else bad(`version 缺失或不是整数（读到 ${JSON.stringify(parsed.version)}）`);

      if (parsed.types && typeof parsed.types === "object" && !Array.isArray(parsed.types)) {
        table = parsed.types;
        const declared = Object.keys(table);
        ok(`types 是对象，声明了 ${declared.length} 个类型`);

        for (const name of EXPECTED_TYPES) {
          if (!Object.hasOwn(table, name)) bad(`缺少类型 "${name}"（文档第五节声明了 8 个）`);
        }
        for (const name of declared) {
          if (!EXPECTED_TYPES.includes(name)) bad(`多出类型 "${name}"（文档第五节只声明 ${EXPECTED_TYPES.join(" / ")}）`);
        }
      } else {
        bad(`types 缺失或不是对象（读到 ${JSON.stringify(parsed.types)}）`);
      }
    }
  }
}

// 结构检查：逐类型核对字段。
if (table !== null) {
  section("① 类型字段");
  for (const name of EXPECTED_TYPES) {
    if (!Object.hasOwn(table, name)) continue;
    const t = table[name];
    const problems = [];

    if (!t || typeof t !== "object" || Array.isArray(t)) {
      bad(`${name}: 不是对象（读到 ${JSON.stringify(t)}）`);
      continue;
    }
    if (!t.provider || typeof t.provider !== "string") problems.push("provider 缺失或不是字符串");
    if (typeof t.content !== "boolean") problems.push("content 缺失或不是布尔");

    if (t.content === true) {
      if (typeof t.dir !== "string") problems.push("content=true 但 dir（键空间）缺失");
      if (!t.file || typeof t.file !== "string") problems.push("content=true 但 file 缺失");
      if (!t.ext || typeof t.ext !== "string") problems.push("content=true 但 ext 缺失");
      if (!SHAPES.includes(t.shape)) problems.push(`shape=${JSON.stringify(t.shape)} 不在 ${SHAPES.join("/")} 里`);
    } else if (t.content === false) {
      if (typeof t.target !== "string" || t.target === "") problems.push("content=false 但 target（目标位置）缺失");
    }

    if (name === "site") {
      if (!Array.isArray(t.layout)) {
        problems.push("site 缺 layout 数组");
      } else if (t.layout.length === 0) {
        problems.push("site 的 layout 是空数组");
      } else {
        const missing = SITE_LAYOUT.filter((k) => !t.layout.includes(k));
        const extra = t.layout.filter((k) => !SITE_LAYOUT.includes(k));
        if (missing.length > 0 || extra.length > 0) {
          problems.push(`layout 与文档的 ${SITE_LAYOUT.join("/")} 不完全一致` +
            `${missing.length ? `，缺 ${missing.join("/")}` : ""}${extra.length ? `，多 ${extra.join("/")}` : ""}`);
        }
      }
    }

    if (problems.length > 0) {
      bad(`${name}: ${problems.join("；")}`);
    } else {
      const detail = t.content === true
        ? `dir=${JSON.stringify(t.dir)} file=${JSON.stringify(t.file)} ext=${JSON.stringify(t.ext)} shape=${t.shape}`
        : `target=${JSON.stringify(t.target)}${name === "site" ? ` layout=[${t.layout.join(", ")}]` : ""}`;
      ok(`${name}: provider=${JSON.stringify(t.provider)} content=${t.content} — ${detail}`);
    }
  }
}

// ---------------------------------------------------------------------------
// ② 每个 type 的 provider 模块目录存在（且该模块有 info.json）
// ---------------------------------------------------------------------------
section("② provider 模块");

if (table === null) {
  skip("types 不可用，provider 无从核对");
} else {
  for (const name of EXPECTED_TYPES) {
    if (!Object.hasOwn(table, name)) continue;
    const t = table[name];
    if (!t || typeof t.provider !== "string" || t.provider === "") {
      skip(`${name}: 没有可用的 provider 字段`);
      continue;
    }
    const dir = join(KITS, t.provider);
    if (!isDir(dir)) {
      bad(`${name}: provider "${t.provider}" 的模块目录不存在（${rel(dir)}）`);
    } else if (!isFile(join(dir, "info.json"))) {
      bad(`${name}: provider "${t.provider}" 有目录但没有 info.json（${rel(join(dir, "info.json"))}）`);
    } else {
      ok(`${name}: provider "${t.provider}" → ${rel(dir)}/info.json`);
    }
  }
}

// ---------------------------------------------------------------------------
// ③ dir 是 Redis 键空间：校验它是一条合法的相对路径
//    并为「字面口径」（provider 模块内存在同名目录）打一行观察，不判失败
// ---------------------------------------------------------------------------
section("③ dir 作为 Redis 键空间（只对 content 类型）");

if (table === null) {
  skip("types 不可用，dir 无从核对");
} else {
  for (const name of EXPECTED_TYPES) {
    if (!Object.hasOwn(table, name)) continue;
    const t = table[name];
    if (t?.content !== true) {
      // 「不适用」是明确结论，不是「没能验到」——它不该把退出码拉到 2。
      note(`${name}: 非 content 类型，dir 不适用（目标见 target）`);
      continue;
    }
    const d = t.dir;
    if (typeof d !== "string") {
      skip(`${name}: dir 不可用（字段检查里已报）`);
      continue;
    }

    const problems = [];
    if (d.includes("\\")) problems.push("含反斜杠");
    if (d.startsWith("/")) problems.push("是绝对路径（键空间必须相对内容根）");
    if (d.split("/").includes("..")) problems.push("含 ..（会逃出内容根）");
    if (d.endsWith("/")) problems.push("有尾斜杠（键名会多出一个空段）");
    if (d === "" && name !== "data") problems.push("dir 为空只对 data（内容根）成立");

    if (problems.length > 0) {
      bad(`${name}: dir=${JSON.stringify(d)} — ${problems.join("；")}`);
    } else {
      const shown = d === "" ? '""（内容根）' : JSON.stringify(d);
      ok(`${name}: dir=${shown} 是合法键空间相对路径`);
    }
  }
}

// ---------------------------------------------------------------------------
// ④ 所有 type 的 dir 不重复（同一个键空间只能有一个类型写）
// ---------------------------------------------------------------------------
section("④ dir 不重复");

if (table === null) {
  skip("types 不可用，唯一性无从核对");
} else {
  const owners = new Map();
  for (const name of EXPECTED_TYPES) {
    if (!Object.hasOwn(table, name)) continue;
    const d = table[name]?.dir;
    if (typeof d !== "string") continue; // 已在 ① / ③ 报过
    if (!owners.has(d)) owners.set(d, []);
    owners.get(d).push(name);
  }

  const seen = new Set();
  for (const name of EXPECTED_TYPES) {
    if (!Object.hasOwn(table, name)) continue;
    const d = table[name]?.dir;
    if (typeof d !== "string" || seen.has(d)) continue;
    seen.add(d);
    const list = owners.get(d);
    if (list.length > 1) {
      bad(`dir=${JSON.stringify(d)} 被 ${list.length} 个类型同时占用：${list.join(", ")}`);
    } else {
      ok(`dir=${JSON.stringify(d)} → ${list[0]}`);
    }
  }
}

// ---------------------------------------------------------------------------
// ⑤ 没有模块再写 provides —— 写了就是错误（文档第五节第一条约束）
// ---------------------------------------------------------------------------
section("⑤ 模块不再写 provides");

const modules = listModules();

if (modules.length === 0) {
  skip("kits/ 下没有任何模块目录");
} else {
  let offenders = 0;
  let unreadable = 0;
  let inspected = 0;

  for (const name of modules) {
    const file = join(KITS, name, "info.json");
    if (!isFile(file)) { skip(`${name}: 目录存在但没有 info.json（不当作模块，也不当作通过）`); continue; }
    inspected += 1;
    const info = readJSON(file);
    if (!info.ok) {
      unreadable += 1;
      bad(`${name}: ${rel(file)} 不可解析（${info.error}）— 无法确认 provides 是否已退役`);
      continue;
    }
    const value = info.value;
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      bad(`${name}: info.json 不是对象（读到 ${JSON.stringify(value)}）— 无法确认 provides 是否已退役`);
      continue;
    }
    if (Object.hasOwn(value, "provides")) {
      offenders += 1;
      const p = value.provides;
      const shape = Array.isArray(p) ? `数组 ${p.length} 项` : (p === null ? "null" : typeof p);
      const accepts = Array.isArray(p)
        ? p.flatMap((entry) => (entry && Array.isArray(entry.accepts) ? entry.accepts : []))
        : [];
      bad(`${name}: 仍写了 provides（${shape}${accepts.length > 0 ? `，accepts=${accepts.join(",")}` : ""}）— 类型表已取代它`);
    }
  }

  if (inspected === 0) {
    skip("kits/ 下没有带 info.json 的模块");
  } else if (offenders === 0 && unreadable === 0) {
    ok(`${inspected} 个模块都没有 provides`);
  } else if (offenders > 0) {
    note(`${inspected - offenders - unreadable}/${inspected} 个模块已清干净`);
  }
}

finish();
