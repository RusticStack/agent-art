// Static length-classification scan (package P0.1). In style "smooth" every length an agent types is
// in metres, so every option a builder, assembly, model setting or action arg reads must be classified
// in src/model/style.js: LENGTHS / COMMON (converted) or NOT_LENGTH (counts, degrees, factors, names,
// texels...). The scan parses the sources (no execution): option reads `v.name`, nested `v.a.b`,
// bracket literals `v['name']`, destructuring `{ a, b } = v` and destructured parameters
// `function f({ a, b: c, ...rest })`, aliases `const c = v.a`, and follows the args object (and a
// loaded definition) into every helper it is passed to, bare, spread or as an object-literal property,
// to a fixpoint (no depth limit). Model ops are discovered by reachability: an op whose call graph
// reaches the model store accessor (modelops.js models / getModel / modelDefs, the engine.models map);
// modelFileReaders() asserts that nothing else reads model files.
// It is not a parser, but it sees every branch, which a runtime proxy of default calls does not.
// What it still CANNOT see (keep these out of op code, or classify by hand):
// - computed keys that are not literals (v[key], v[`x_${n}`]), Object.entries(v) / for..in walks
//   and reads through v passed in an array or a nested object literal deeper than one level;
// - reads after v is stored somewhere else (this.x = v, a Map, a closure variable of another name)
//   or re-bound by plain assignment (x = v) rather than const / let / a parameter;
// - calls through a variable, a method of an object or a dynamic import (fn(v) where fn is a value,
//   obj.helper(v), BASE.build(...)): only named functions are followed, resolved from the calling
//   file (its own definition, then its `import { name } from './x.js'`, then the only definition
//   anywhere), so a name imported through a re-export or a namespace import is not followed;
// - functions defined in a form the indexer does not recognise (class bodies, getters, object
//   properties written `key: (a) => ...`).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
/** Every .js under src (top level first, then src/model, then the other folders), plus addScanSource files. */
const EXTRA = [];
let FILES = null;
const files = () => {
  if (FILES) return FILES;
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? walk(path.join(d, x.name)) : x.name.endsWith('.js') ? [path.join(d, x.name)] : []));
  const top = fs.readdirSync(SRC).filter((f) => f.endsWith('.js')).map((f) => path.join(SRC, f));
  const model = fs.readdirSync(path.join(SRC, 'model')).filter((f) => f.endsWith('.js')).map((f) => path.join(SRC, 'model', f));
  const rest = walk(SRC).filter((f) => !top.includes(f) && !model.includes(f));
  FILES = [...top, ...model, ...rest, ...EXTRA];
  return FILES;
};
/** Index one more source file (the scan bite fixtures); resets the caches. */
export function addScanSource(file) { if (!EXTRA.includes(file)) EXTRA.push(file); FILES = null; INDEX = null; GRAPH = null; }
let INDEX = null;
let GRAPH = null;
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
  return { names: list.map((s) => { const m = s.trim().match(/^([A-Za-z_$][\w$]*)/); return m ? m[1] : null; }), raw: list, end: i };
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
      let body;
      if (bm) body = block(src, p.end + 1 + rest.indexOf('{'));
      else if (m[2] && /^\s*=>/.test(rest)) { const e = src.indexOf('\n', p.end + 1); body = src.slice(p.end + 1, e < 0 ? undefined : e); } // const f = (a) => expression
      else continue;
      if (!INDEX.has(name)) INDEX.set(name, []);
      INDEX.get(name).push({ name, file, params: p.names, raw: p.raw, body });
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
  return { params: p.names, raw: p.raw, body, file };
}
/** Named function in the sources (first definition in `file` when given, else the only one). */
// file: a full path (resolution from that file: its own definition, else the module it imports the
// name from, else the only definition anywhere) or a basename / src-relative path (SETTINGS_SCAN)
const IMPORTS = new Map();
function importsOf(file) {
  if (IMPORTS.has(file)) return IMPORTS.get(file);
  const map = new Map();
  try {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"](\.[^'"]+)['"]/g)) {
      const target = path.resolve(path.dirname(file), m[2]);
      for (const part of m[1].split(',')) { const [orig, local] = part.trim().split(/\s+as\s+/); if (orig) map.set((local || orig).trim(), target); }
    }
  } catch { /* not a file */ }
  IMPORTS.set(file, map);
  return map;
}
export function namedFn(name, file = null) {
  const list = index().get(name) || [];
  if (!file) return list[0] || null;
  if (path.isAbsolute(file)) {
    const own = list.find((x) => x.file === file);
    if (own) return own;
    const from = importsOf(file).get(name);
    if (from) return list.find((x) => x.file === from) || null;
    // the only definition anywhere, unless this file defines the name itself in a form not indexed
    if (list.length !== 1) return null;
    try { if (new RegExp(`(?:function\\s+|(?:const|let|var)\\s+)${esc(name)}\\b`).test(fs.readFileSync(file, 'utf8'))) return null; } catch { /* not a file */ }
    return list[0];
  }
  const rel = file.replace(/\//g, path.sep);
  return list.find((x) => x.file.endsWith(path.sep + rel)) || list[0] || null;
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
  // bracket literals: v['name'] / v?.["name"] (+ .sub)
  const bre = new RegExp(`(?<![\\w$.])${esc(v)}\\??\\.?\\[\\s*(['"])([A-Za-z_$][\\w$]*)\\1\\s*\\]((?:\\??\\.[A-Za-z_$][\\w$]*)?)`, 'g');
  while ((m = bre.exec(body))) { if (/^\s*=[^=>]/.test(body.slice(bre.lastIndex, bre.lastIndex + 3))) continue; const sub = m[3].replace(/^\??\./, ''); out.push({ path: sub ? [m[2], sub] : [m[2]], scalar: false }); }
  const dre = new RegExp(`(?:const|let|var)\\s*\\{([^}]*)\\}\\s*=\\s*${esc(v)}\\b(?!\\.)`, 'g');
  while ((m = dre.exec(body))) for (const part of m[1].split(',')) { const k = part.trim().replace(/^\.\.\..*/, '').split(/[:=\s]/)[0]; if (k) out.push({ path: [k], scalar: false }); }
  return out;
}
/** Helper calls that receive v bare as an argument -> [{name, pos}]. */
function callsWith(body, v) {
  const out = [];
  const re = /(?<![\w$])(?<!(?:^|[^.])\.)([A-Za-z_$][\w$]*)\s*\(/g;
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
    // or as a property of an object literal argument ({ ..., args: v }): the callee destructures it
    const prop = new RegExp(`^\\{.*[{,\\s]([A-Za-z_$][\\w$]*)\\s*:\\s*${esc(v)}\\s*[,}]`, 's');
    for (const a of list) { const t = a.trim(), pm = t.match(prop); if (t === v || spread.test(t)) out.push({ name, pos }); else if (pm) out.push({ name, pos, prop: pm[1] }); pos++; }
  }
  return out;
}
/** Top-level bindings of a destructuring pattern text `{ a, b: c, d = 1, ...rest }` -> [{key, alias, rest}]. */
function patternKeys(raw) {
  const t = (raw || '').trim().replace(/\s*=\s*\{\s*\}\s*$/, '');
  if (!t.startsWith('{')) return null;
  const inner = t.slice(1, t.lastIndexOf('}'));
  const out = [];
  let d = 0, cur = '';
  const push = () => {
    const x = cur.trim(); cur = '';
    if (!x) return;
    if (x.startsWith('...')) { out.push({ rest: true, alias: x.slice(3).trim() }); return; }
    const m = x.match(/^([A-Za-z_$][\w$]*)\s*(?::\s*([A-Za-z_$][\w$]*))?/);
    if (m) out.push({ key: m[1], alias: m[2] || m[1] });
  };
  for (const c of inner) { if ('({['.includes(c)) d++; if (')}]'.includes(c)) d--; if (c === ',' && d === 0) push(); else cur += c; }
  push();
  return out;
}
/**
 * Reads of the args object of fn (param `pos`) plus of every helper it is passed to, followed to a
 * fixpoint (each helper / parameter once). A destructured parameter `{ a, b: c, ...rest }` reads a and
 * b (c and rest are followed further). -> [{path, scalar, where}]
 */
export function deepReads(src, pos = 0, seen = new Set()) {
  const where0 = src.file ? path.basename(src.file) : '?';
  const v = src.params[pos];
  if (!v) {
    const keys = patternKeys(src.raw?.[pos]);
    if (!keys) return [];
    const out = [];
    for (const k of keys) {
      if (k.rest) { out.push(...deepReads({ ...src, params: [k.alias], raw: [k.alias] }, 0, seen).map((r) => ({ ...r, where: `${r.where} (...${k.alias})` }))); continue; }
      out.push({ path: [k.key], scalar: false, where: `${where0} (destructured parameter)` });
      for (const r of deepReads({ ...src, params: [k.alias], raw: [k.alias] }, 0, seen)) out.push({ ...r, path: [k.key, r.path[0]], scalar: false });
    }
    return out;
  }
  const out = readsOf(src.body, v).map((r) => ({ ...r, where: where0 }));
  // aliases of a nested object (const pl = a.panel_lines ?? null): their reads are nested reads
  const are = new RegExp(`(?:const|let)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*${esc(v)}\\??\\.([A-Za-z_$][\\w$]*)\\s*(?:[;,\\n)]|\\?\\?|\\|\\|)`, 'g');
  let am;
  while ((am = are.exec(src.body))) for (const r of readsOf(src.body, am[1])) out.push({ ...r, path: [am[2], r.path[0]], scalar: false, where: `${where0} (${am[1]} = ${v}.${am[2]})` });
  for (const c of callsWith(src.body, v)) {
    const h = namedFn(c.name, src.file);
    if (!h) continue;
    const key = `${h.file}:${c.name}/${c.pos}/${c.prop || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let hh = h;
    if (c.prop) { // destructured parameter: { args = {} } or { args: alias }
      const m = (h.raw?.[c.pos] || '').match(new RegExp(`[{,\\s]${esc(c.prop)}\\s*(?::\\s*([A-Za-z_$][\\w$]*))?\\s*(?:=|,|\\})`));
      if (!m) continue;
      const params = [...h.params]; params[c.pos] = m[1] || c.prop;
      hh = { ...h, params };
    }
    if (hh.params[c.pos] || patternKeys(hh.raw?.[c.pos])) out.push(...deepReads(hh, c.pos, seen).map((r) => ({ ...r, where: `${r.where} via ${c.name}` })));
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

// ---------- discovery from the op registry ----------
// The model store: modelops.js models() (and getModel / modelDefs over it), the engine.models map. A
// function loads a model when its body touches the store or a definition transformer (fpDef, expandDef,
// unitDef), or calls (transitively, to a fixpoint) a function that does.
const LOADER = /(?<![\w$])(?<!(?:^|[^.])\.)(?:getModel|modelDefs|models|fpDef|expandDef|unitDef)\s*\(|\.models\??\.get\(|\bthis\.models\(\)/;
const SKIP_CALLS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'Number', 'String', 'Boolean', 'Array', 'Object', 'Math', 'JSON', 'Error', 'Set', 'Map', 'require']);
const CALL_RE = /(?<![\w$])(?<!(?:^|[^.])\.)([A-Za-z_$][\w$]*)\s*\(/g;
/**
 * The code of a body with comment and string text blanked (template `${..}` expressions kept), so words in a
 * message or a comment ("is stored (form ..)", "the surface (128 grey)") are not read as calls or loader hits.
 */
const CODE = new Map();
function codeOnly(body) {
  let out = CODE.get(body);
  if (out !== undefined) return out;
  const s = body, n = s.length, o = [];
  const stack = []; // open template literals: the brace depth of their current ${ expression
  let depth = 0, prev = '';
  const blank = (a, b) => { for (let k = a; k < b; k++) o.push(s[k] === '\n' ? '\n' : ' '); };
  const tmpl = (i) => { // template text from i (after ` or }) to its end or the next ${; returns the next index
    let j = i;
    for (; j < n; j++) {
      if (s[j] === '\\') { j++; continue; }
      if (s[j] === '`') { blank(i, j); o.push('`'); stack.pop(); return j + 1; }
      if (s[j] === '$' && s[j + 1] === '{') { blank(i, j); o.push('${'); depth++; return j + 2; }
    }
    blank(i, n); return n;
  };
  for (let i = 0; i < n;) {
    const c = s[i];
    if (c === '/' && s[i + 1] === '/') { const e = s.indexOf('\n', i); const j = e < 0 ? n : e; blank(i, j); i = j; continue; }
    if (c === '/' && s[i + 1] === '*') { const e = s.indexOf('*/', i + 2); const j = e < 0 ? n : e + 2; blank(i, j); i = j; continue; }
    if (c === "'" || c === '"') { let j = i + 1; for (; j < n && s[j] !== c && s[j] !== '\n'; j++) if (s[j] === '\\') j++; o.push(c); blank(i + 1, j); if (j < n) o.push(s[j]); i = j + 1; prev = c; continue; }
    if (c === '`') { o.push('`'); stack.push(depth); i = tmpl(i + 1); prev = '`'; continue; }
    if (c === '/' && (prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev))) { // a regex literal
      let j = i + 1, cls = false;
      for (; j < n && s[j] !== '\n'; j++) { if (s[j] === '\\') { j++; continue; } if (s[j] === '[') cls = true; else if (s[j] === ']') cls = false; else if (s[j] === '/' && !cls) break; }
      o.push('/'); blank(i + 1, j); if (j < n && s[j] === '/') o.push('/'); i = j + 1; prev = 'r'; continue;
    }
    if (c === '{') depth++;
    if (c === '}') { if (stack.length && depth === stack[stack.length - 1] + 1) { depth--; o.push('}'); i = tmpl(i + 1); prev = '`'; continue; } depth--; }
    o.push(c);
    if (!/\s/.test(c)) prev = /[\w$]/.test(c) ? 'w' : c;
    i++;
  }
  out = o.join('');
  CODE.set(body, out);
  return out;
}
const callees = (src) => { const out = new Set(); let m; const re = new RegExp(CALL_RE); const code = codeOnly(src.body); while ((m = re.exec(code))) if (!SKIP_CALLS.has(m[1])) out.add(m[1]); return out; };
/** Set of "file:name" of every indexed function that reaches the model store (fixpoint). */
function loaderSet() {
  if (GRAPH) return GRAPH;
  const all = [];
  for (const [name, defs] of index()) for (const d of defs) all.push({ id: `${d.file}:${name}`, d });
  const hits = new Set(all.filter((x) => LOADER.test(codeOnly(x.d.body))).map((x) => x.id));
  const edges = all.map((x) => ({ id: x.id, to: [...callees(x.d)].map((n) => namedFn(n, x.d.file)).filter(Boolean).map((h) => `${h.file}:${h.name}`) }));
  for (let changed = true; changed;) { changed = false; for (const e of edges) if (!hits.has(e.id) && e.to.some((t) => hits.has(t))) { hits.add(e.id); changed = true; } }
  GRAPH = hits;
  return hits;
}
/** Does fn (or anything it calls, to a fixpoint) load a stored model definition? */
export function loadsModel(src) {
  if (LOADER.test(codeOnly(src.body))) return true;
  const L = loaderSet();
  for (const n of callees(src)) {
    const h = namedFn(n, src.file);
    if (h && L.has(`${h.file}:${n}`)) return true;
  }
  return false;
}
/** Ops of the engine registry that can load a model definition -> sorted names. */
export function modelOpNames(OPS) {
  return Object.entries(OPS).filter(([, fn]) => typeof fn === 'function' && loadsModel(fnSource(fn.inner || fn))).map(([n]) => n).sort();
}
/**
 * Every place in the sources that reads model files (readFileSync / readdirSync on the models folder,
 * directly or through a path helper that joins 'models') -> ["file fn"]. Only the store accessor may.
 */
export function modelFileReaders() {
  const out = new Set();
  for (const f of files()) {
    const src = fs.readFileSync(f, 'utf8');
    // path helpers of this file whose definition joins a 'models' folder (one line or a function body)
    const helpers = new Set([...src.matchAll(/(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=[^\n]*path\.join\([^)\n]*['"`]models['"`]/g)].map((m) => m[1]));
    for (const [name, defs] of index()) if (defs.some((d) => d.file === f && /path\.join\([^)]*['"`]models['"`]/.test(d.body))) helpers.add(name);
    const ref = new RegExp(`['"\`]models['"\`/]|/models/|${[...helpers].map((h) => `\\b${esc(h)}\\(`).join('|') || '$^'}`);
    for (const [i, line] of src.split('\n').entries()) {
      if (!/\b(?:readFileSync|readdirSync|readFile)\s*\(/.test(line) || !ref.test(line)) continue;
      const before = src.split('\n').slice(0, i + 1).reverse().find((l) => /^\s*(?:export\s+)?(?:async\s+)?(?:function\s+[\w$]+|(?:const|let)\s+[\w$]+\s*=|[\w$]+\s*\([^)]*\)\s*\{|[\w$]+\s*:\s*\()/.test(l)) || '';
      const fn = (before.match(/function\s+([\w$]+)|(?:const|let)\s+([\w$]+)|^\s*([\w$]+)\s*[:(]/) || []).slice(1).find(Boolean) || '?';
      out.add(`${path.relative(SRC, f).replace(/\\/g, '/')} ${fn}`);
    }
  }
  return [...out].sort();
}
/**
 * Arg reads of every model op (args object = first parameter, followed into helpers) must be
 * classified in ACTION_ARGS[op] (lengths: {key: kind | nested table}, plus not / stored / units lists)
 * or ACTION_ARGS._common. -> sorted flags.
 */
export function scanActions(OPS, ACTION_ARGS) {
  const flags = new Set();
  const common = ACTION_ARGS._common || {};
  const known = (t, k) => !!t && ((t.lengths && t.lengths[k] !== undefined) || (t.not || []).includes(k) || (t.stored || []).includes(k) || (t.units || []).includes(k) || (t.self || []).includes(k));
  for (const op of modelOpNames(OPS)) {
    const t = ACTION_ARGS[op];
    if (!t) { flags.add(`action ${op}: loads a model but has no ACTION_ARGS entry`); continue; }
    const src = fnSource(OPS[op].inner || OPS[op]); // modelops.js wraps ops with the args converter
    for (const r of deepReads(src)) {
      const [top, sub] = r.path;
      if (!known(t, top) && !known(common, top)) { flags.add(`action ${op}.${top} (${r.where})`); continue; }
      const tbl = (t.lengths && t.lengths[top]) ?? (common.lengths && common.lengths[top]);
      if (sub && tbl && typeof tbl === 'object' && !Array.isArray(tbl) && tbl[sub] === undefined && !(t.not || []).includes(`${top}.${sub}`) && !(common.not || []).includes(`${top}.${sub}`) && !['length', 'map', 'some', 'every'].includes(sub)) flags.add(`action ${op}.${top}.${sub} (${r.where})`);
    }
  }
  return [...flags].sort();
}

/**
 * Stored-definition reads of every model op: the variables an op loads a definition into (getModel,
 * expandDef, freshDef, unitDef, toInternal, modelDefs().get, fpDef) are followed like args into the
 * helpers they reach; each top-level field read must be in DEF_FIELDS (converted / not). -> flags.
 */
export function scanDefReads(OPS, DEF_FIELDS) {
  const flags = new Set();
  const known = (k) => (DEF_FIELDS.converted || []).includes(k) || (DEF_FIELDS.not || []).includes(k);
  const LOAD = /(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:expandDef|getModel|freshDef|unitDef|toInternal|fpDef)\s*\(|(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:modelDefs|models)\([^)]*\)\.get\(|(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\s*\(/g;
  const L = loaderSet();
  for (const op of modelOpNames(OPS)) {
    const src = fnSource(OPS[op].inner || OPS[op]);
    const vars = new Set();
    let m;
    const re = new RegExp(LOAD);
    while ((m = re.exec(src.body))) {
      if (m[1] || m[2]) { vars.add(m[1] || m[2]); continue; }
      // const def = someHelper(...) where the helper reaches the store and returns a definition (named *def* / model)
      const h = namedFn(m[4], src.file);
      if (h && L.has(`${h.file}:${m[4]}`) && /def|model/i.test(m[3]) && !/^(?:build|built)/.test(m[3])) vars.add(m[3]);
    }
    for (const v of vars) for (const r of deepReads({ ...src, params: [v] })) if (!known(r.path[0]) && !/^(length|map|filter|some|every|find|forEach|entries|keys)$/.test(r.path[0])) flags.add(`def ${op}: ${v}.${r.path[0]} (${r.where})`);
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
  // scene documents (package E1)
  { scope: 'scene', file: 'scene/expand.js', fn: 'normSceneSpec', vars: ['s'] },
  { scope: 'scene.path', file: 'scene/expand.js', fn: 'normPath', vars: ['pth'] },
  { scope: 'scene.region', file: 'scene/expand.js', fn: 'normRegion', vars: ['rg'] },
  { scope: 'scene.place', file: 'scene/expand.js', fn: 'normPlace', vars: ['o'] },
  { scope: 'scene.transform', file: 'scene/expand.js', fn: 'localMatrix', vars: ['o'] },
  { scope: 'scene.repeat', file: 'scene/expand.js', fn: 'normRepeat', vars: ['rp'] },
  { scope: 'scene.repeat.kind', file: 'scene/expand.js', fn: 'repeatFrames', vars: ['s'] },
  { scope: 'scene.scatter', file: 'scene/expand.js', fn: 'normScatter', vars: ['s'] },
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
