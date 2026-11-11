// Static length-classification scan (package P0.1). In style "smooth" every length an agent types is
// in metres, so every option a builder, assembly, model setting or action arg reads must be classified
// in src/model/style.js: LENGTHS / COMMON (converted) or NOT_LENGTH (counts, degrees, factors, names,
// texels...). The scan parses the sources (no execution): option reads `v.name`, nested `v.a.b`,
// destructuring `{ a, b } = v`, and follows the args object into helper functions called with it.
// It is not a parser, but it sees every branch, which a runtime proxy of default calls does not.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const files = () => [...fs.readdirSync(SRC).filter((f) => f.endsWith('.js')).map((f) => path.join(SRC, f)), ...fs.readdirSync(path.join(SRC, 'model')).filter((f) => f.endsWith('.js')).map((f) => path.join(SRC, 'model', f))];
let INDEX = null;
const esc = (s) => s.replace(/[$]/g, '\\$');

/** Text from the `{` at `open` to its matching `}` (strings and comments skipped). */
function block(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2) + 1; continue; }
    if (c === "'" || c === '"') { for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++; continue; }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return src.slice(open, i + 1);
  }
  return src.slice(open);
}
/** Parameter list text starting at `(` -> names (destructured params give null). */
function params(src, open) {
  let depth = 0, i = open;
  for (; i < src.length; i++) { if (src[i] === '(') depth++; else if (src[i] === ')' && --depth === 0) break; }
  const list = [];
  let cur = '', d = 0;
  for (const c of src.slice(open + 1, i)) { if ('({['.includes(c)) d++; if (')}]'.includes(c)) d--; if (c === ',' && d === 0) { list.push(cur); cur = ''; } else cur += c; }
  list.push(cur);
  return { names: list.map((s) => { const m = s.trim().match(/^([A-Za-z_$][\w$]*)/); return m ? m[1] : null; }), end: i };
}
/** Every function definition: name -> [{file, params, body}] (function declarations, const arrows, object methods). */
function index() {
  if (INDEX) return INDEX;
  INDEX = new Map();
  for (const file of files()) {
    const src = fs.readFileSync(file, 'utf8');
    const re = /(?:^|\n)[ \t]*(?:export\s+)?(?:async\s+)?(?:function\s+([A-Za-z_$][\w$]*)\s*\(|(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:function\s*)?\(|([A-Za-z_$][\w$]*)\s*\((?=[^)\n]*\)\s*\{))/g;
    let m;
    while ((m = re.exec(src))) {
      const name = m[1] || m[2] || m[3];
      if (['if', 'for', 'while', 'switch', 'catch', 'function', 'return'].includes(name)) continue;
      const open = src.lastIndexOf('(', re.lastIndex);
      const p = params(src, open);
      const rest = src.slice(p.end + 1, p.end + 40);
      const bm = rest.match(/^\s*(=>)?\s*\{/);
      if (!bm) continue;
      const body = block(src, p.end + 1 + rest.indexOf('{'));
      if (!INDEX.has(name)) INDEX.set(name, []);
      INDEX.get(name).push({ file, params: p.names, body });
    }
  }
  return INDEX;
}
/** A function's source (fn.toString()) -> {params, body, file}. */
export function fnSource(fn) {
  const s = fn.toString();
  const open = s.indexOf('(');
  const p = params(s, open);
  const arrowExpr = !/^\s*(=>)?\s*\{/.test(s.slice(p.end + 1));
  const body = arrowExpr ? s.slice(p.end + 1) : block(s, s.indexOf('{', p.end));
  const file = files().find((f) => fs.readFileSync(f, 'utf8').includes(s.slice(0, 200))) || null;
  return { params: p.names, body, file };
}
/** Named function in the sources (first definition in `file` when given, else the only one). */
export function namedFn(name, file = null) {
  const list = index().get(name) || [];
  const hit = (file && list.find((x) => x.file.endsWith(file.replace(/\//g, path.sep)))) || list[0];
  return hit || null;
}

const SCALAR = (v, k) => new RegExp(`(?:\\b(?:n|num|Number|fin|int|round)\\(\\s*${esc(v)}\\.${k}\\b|${esc(v)}\\.${k}\\s*(?:\\?\\?|\\|\\|)\\s*-?\\d)`);
/**
 * Option reads of variable v in body -> [{path:[top, nested?], scalar}] (method calls, writes and
 * array indexing past the first level are ignored).
 */
export function readsOf(body, v) {
  const out = [];
  const re = new RegExp(`(?<![\\w$.])${esc(v)}((?:\\??\\.[A-Za-z_$][\\w$]*)+)`, 'g');
  let m;
  while ((m = re.exec(body))) {
    const after = body.slice(re.lastIndex, re.lastIndex + 3);
    let chain = m[1].split(/\??\./).filter(Boolean);
    if (after.startsWith('(')) chain = chain.slice(0, -1); // method call
    else if (/^\s*=[^=>]/.test(after)) continue; // write
    if (!chain.length) continue;
    out.push({ path: chain.slice(0, 2), scalar: SCALAR(v, chain[0]).test(body) });
  }
  const dre = new RegExp(`(?:const|let|var)\\s*\\{([^}]*)\\}\\s*=\\s*${esc(v)}\\b(?!\\.)`, 'g');
  while ((m = dre.exec(body))) for (const part of m[1].split(',')) { const k = part.trim().replace(/^\.\.\..*/, '').split(/[:=\s]/)[0]; if (k) out.push({ path: [k], scalar: false }); }
  return out;
}
/** Helper calls that receive v bare as an argument -> [{name, pos}]. */
function callsWith(body, v) {
  const out = [];
  const re = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g;
  let m;
  while ((m = re.exec(body))) {
    const name = m[1];
    if (['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'Number', 'String', 'Boolean', 'Array', 'Object', 'Math', 'JSON', 'Error', 'Set', 'Map'].includes(name)) continue;
    const p = params(body, re.lastIndex - 1);
    const args = body.slice(re.lastIndex, p.end);
    let d = 0, cur = '', pos = 0;
    const list = [];
    for (const c of args) { if ('({['.includes(c)) d++; if (')}]'.includes(c)) d--; if (c === ',' && d === 0) { list.push(cur); cur = ''; } else cur += c; }
    list.push(cur);
    // v bare, or spread into an object literal ({ ...defaults, ...v, kind })
    const spread = new RegExp(`^\\{.*\\.\\.\\.${esc(v)}\\b(?!\\.)`, 's');
    for (const a of list) { if (a.trim() === v || spread.test(a.trim())) out.push({ name, pos }); pos++; }
  }
  return out;
}
/**
 * Reads of the args object of fn (param `pos`) plus of every helper it is passed to (depth 3).
 * -> [{path, scalar, where}]
 */
export function deepReads(src, pos = 0, depth = 3, seen = new Set()) {
  const v = src.params[pos];
  if (!v) return [];
  const out = readsOf(src.body, v).map((r) => ({ ...r, where: src.file ? path.basename(src.file) : '?' }));
  if (depth <= 0) return out;
  for (const c of callsWith(src.body, v)) {
    const key = `${c.name}/${c.pos}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const h = namedFn(c.name, src.file ? path.basename(src.file) : null);
    if (h && h.params[c.pos]) out.push(...deepReads(h, c.pos, depth - 1, seen).map((r) => ({ ...r, where: `${r.where} via ${c.name}` })));
  }
  return out;
}

/**
 * Part / assembly scan: every option read by each builder (type -> fn) is classified for its type.
 * tables: {LENGTHS, NOT_LENGTH, NOT_LENGTH_COMMON, COMMON}. -> sorted unique flags "type.key (file)".
 */
export function scanParts(fns, tables, kind) {
  const { LENGTHS, NOT_LENGTH, NOT_LENGTH_COMMON, COMMON } = tables;
  const flags = new Set();
  for (const [t, fn] of Object.entries(fns)) {
    if (t === 'model' || t === 'baked') continue;
    const src = fnSource(fn);
    for (const r of deepReads(src)) {
      const [top, sub] = r.path;
      if (top === 'type') continue;
      const own = (LENGTHS[t] && LENGTHS[t][top] !== undefined) || (NOT_LENGTH[t] || []).includes(top);
      const common = top in COMMON || NOT_LENGTH_COMMON.includes(top);
      if (!own && !common) { flags.add(`${kind} ${t}.${top} (${r.where})`); continue; }
      // a placement field (vector / grid index) read as one number by this type is a different option
      if (!own && top in COMMON && r.scalar && typeof COMMON[top] === 'string' && COMMON[top] !== 'n') { flags.add(`${kind} ${t}.${top} (${r.where}: read as one number, but only classified as the placement field)`); continue; }
      const tbl = (own && LENGTHS[t]?.[top]) || COMMON[top];
      if (sub && tbl && typeof tbl === 'object' && !Array.isArray(tbl) && tbl[sub] === undefined && !(NOT_LENGTH[t] || []).includes(`${top}.${sub}`) && !NOT_LENGTH_COMMON.includes(`${top}.${sub}`) && !['length', 'map', 'some', 'every'].includes(sub)) flags.add(`${kind} ${t}.${top}.${sub} (${r.where})`);
    }
  }
  return [...flags].sort();
}

/** Where model settings and action args are read: {scope (SETTING_LENGTHS key, or a list), file, fn, vars}. */
export const SETTINGS_SCAN = [
  // skeleton request / templates / stored skeleton
  { scope: 'skeleton', file: 'skeleton3d.js', fn: 'expandSkeleton', vars: ['spec'] },
  ...['humanoid', 'exosuit', 'quadruped', 'chain', 'landing_gear'].map((fn) => ({ scope: 'skeleton', file: 'skeleton3d.js', fn, vars: ['o'] })),
  { scope: 'skeleton', file: 'skinops.js', fn: 'model_skeleton', vars: ['spec'] },
  { scope: 'skeleton.cable', file: 'skinops.js', fn: 'model_skeleton', vars: ['c'] },
  { scope: 'skeleton.retarget', file: 'skinops.js', fn: 'skelAnimate', vars: ['rt'] },
  { scope: 'skeleton.bone', file: 'skeleton3d.js', fn: 'resolveSkeleton', vars: ['b'] },
  { scope: ['skeleton.ik', 'skeleton.constraint'], file: 'skeleton3d.js', fn: 'resolveSkeleton', vars: ['c'] },
  { scope: 'skeleton.offset', file: 'skeleton3d.js', fn: 'boneOffsets', vars: ['o'] },
  { scope: 'skeleton.clip', file: 'skeleton3d.js', fn: 'skelClipKeys', vars: ['clip'] },
  { scope: 'skeleton.key', file: 'skeleton3d.js', fn: 'skelClipKeys', vars: ['k'] },
  { scope: 'skeleton.key.ik', file: 'skeleton3d.js', fn: 'skelClipKeys', vars: ['s', 'tg'] },
  { scope: 'skeleton.plant', file: 'skeleton3d.js', fn: 'skelClipKeys', vars: ['p'] },
  { scope: 'skeleton.socket', file: 'skin3d.js', fn: 'skelSockets', vars: ['s'] },
  // skin
  { scope: 'skin', file: 'skin3d.js', fn: 'skinMesh', vars: ['spec'] },
  { scope: 'skin.paint', file: 'skin3d.js', fn: 'skinMesh', vars: ['op'] },
  { scope: 'skin.sculpt', file: 'skin3d.js', fn: 'skinMesh', vars: ['o'] },
  { scope: 'skin.shape', file: 'skin3d.js', fn: 'skinMesh', vars: ['s'] },
  { scope: 'skin.driver', file: 'skin3d.js', fn: 'skinMesh', vars: ['d'] },
  { scope: 'skin.region', file: 'skin3d.js', fn: 'regionFn', vars: ['r'] },
  // damage
  { scope: 'damage', file: 'damage.js', fn: 'normDamage', vars: ['d'] },
  { scope: 'damage.state', file: 'damage.js', fn: 'normDamage', vars: ['s'] },
  { scope: 'damage.region', file: 'damage.js', fn: 'normRegions', vars: ['r'] },
  // generate
  { scope: 'generate.interior', file: 'layoutgen.js', fn: 'interiorFromHull', vars: ['o'] },
  // export / bake args
  { scope: 'export.bake_ao', file: 'bake.js', fn: 'normAO', vars: ['o'] },
  { scope: 'export.lightmap', file: 'lightbake.js', fn: 'normLightmap', vars: ['o'] },
  { scope: 'export.probes', file: 'lightbake.js', fn: 'normProbes', vars: ['o'] },
  { scope: 'export.thickness', file: 'lightbake.js', fn: 'normThickness', vars: ['o'] },
  { scope: 'export.impostor', file: 'impostor.js', fn: 'normImpostor', vars: ['o'] },
  { scope: 'export.lod_screen', file: 'modelexport.js', fn: 'normLodScreen', vars: ['v'] },
  { scope: 'export.proxy', file: 'proxies.js', fn: 'normProxy', vars: ['o'] },
  { scope: 'export.cull', file: 'proxies.js', fn: 'normCull', vars: ['c'] },
  { scope: 'export.cull.box', file: 'proxies.js', fn: 'normCull', vars: ['r', 'p'] },
  { scope: 'export.damage', file: 'damageops.js', fn: 'damageExport', vars: ['o'] },
];

/**
 * Settings / action-arg scan: [{scope, file, fn, vars:[names]}]: every read of those variables inside
 * that function must be in SETTING_LENGTHS[scope] or SETTING_NOT_LENGTH[scope].
 */
export function scanSettings(list, { SETTING_LENGTHS, SETTING_NOT_LENGTH }) {
  const flags = new Set();
  for (const s of list) {
    const f = namedFn(s.fn, s.file);
    if (!f) { flags.add(`scan: function ${s.fn} not found in ${s.file}`); continue; }
    for (const v of s.vars) for (const r of readsOf(f.body, v)) {
      const k = r.path[0];
      const scopes = [].concat(s.scope);
      if (!scopes.some((sc) => (SETTING_LENGTHS[sc] && SETTING_LENGTHS[sc][k] !== undefined) || (SETTING_NOT_LENGTH[sc] || []).includes(k))) flags.add(`${scopes.join('|')}.${k} (${s.file} ${s.fn}: ${v}.${k})`);
    }
  }
  return [...flags].sort();
}
