// X6: hide / only by part name on any model view (preview at rest, turntable, match, form overlay, design sheet,
// compare) and the ground parts of a model. Pure functions on the stored definition: the shown definition is the same
// definition with `hidden:true` on the parts (and form masses) left out, so every renderer and every camera fit sees
// exactly the shown parts.
//
// A key names a part by index, id, name, or blueprint path id (a part built from path "mat" has id "bp:mat"; a line or
// decal built from path "mk_1" has tag "mk_1"), or a form mass id. Hiding a part also hides its children (parent),
// the cutters aimed at it (boolean target), the line / decal paths drawn on it (host) and the parts of the same path
// (a frame or wrap path builds several parts "<id>_<sub>").

const BP = /^bp(_line)?:/;
const bare = (id) => (typeof id === 'string' ? id.replace(BP, '').replace(/~\d+$/, '') : id);
const lower = (s) => (typeof s === 'string' ? s.toLowerCase() : s);

/** Every key a part answers to. */
function keysOf(p, i) {
  const k = new Set([i, String(i)]);
  if (!p) return k;
  for (const v of [p.id, p.name, p.tag, bare(p.id)]) if (v !== undefined && v !== null) { k.add(v); k.add(lower(v)); }
  // a path that builds several parts (frame, wrap, rod, stack): "bp:<id>_<sub>" also answers to <id> when <id> is a path
  return k;
}

/** Path ids of the blueprint (any view) and the line / decal paths drawn on each host. */
function blueprintIndex(def) {
  const paths = new Map(), onHost = new Map();
  for (const v of Object.values(def?.blueprint?.views ?? {})) {
    for (const p of (Array.isArray(v) ? v : v?.paths) ?? []) {
      if (!p || typeof p.id !== 'string') continue;
      paths.set(p.id, p);
      if (typeof p.host === 'string') { if (!onHost.has(p.host)) onHost.set(p.host, []); onHost.get(p.host).push(p.id); }
    }
  }
  return { paths, onHost };
}

/** Form masses of the definition (blueprint form or a form part's own form). */
const formMasses = (def) => def?.blueprint?.form?.masses ?? [];

/**
 * The parts (indices) and form masses a list of keys names. -> {parts:Set, masses:Set, unknown:[keys]}
 * A path id that built several parts names all of them.
 */
export function resolveKeys(def, keys) {
  const parts = new Set(), masses = new Set(), unknown = [];
  const P = def.parts ?? [], { paths, onHost } = blueprintIndex(def);
  const massIds = new Map(formMasses(def).map((m) => [lower(String(m.id)), m]));
  for (const k0 of keys) {
    const k = typeof k0 === 'string' ? k0 : k0;
    let hit = false;
    P.forEach((p, i) => {
      if (!p) return;
      const ks = keysOf(p, i);
      const sub = typeof k === 'string' && paths.has(bare(k)) && typeof p.id === 'string' && bare(p.id).startsWith(`${bare(k)}_`) && !paths.has(bare(p.id));
      if (ks.has(k) || ks.has(lower(k)) || sub) { parts.add(i); hit = true; }
    });
    if (typeof k === 'string' && massIds.has(lower(k))) { masses.add(lower(k)); hit = true; }
    // the line / decal paths drawn on a host go with it
    if (typeof k === 'string' && onHost.has(bare(k))) for (const t of onHost.get(bare(k))) P.forEach((p, i) => { if (p && (p.tag === t || bare(p.id) === t)) parts.add(i); });
    if (!hit) unknown.push(k0);
  }
  return { parts, masses, unknown };
}

/** Grow a set of hidden part indices by children, cutters aimed at them and their decals. */
function closeOver(def, hidden) {
  const P = def.parts ?? [];
  let grew = true;
  while (grew) {
    grew = false;
    const names = new Set(), ids = new Set();
    for (const i of hidden) { const p = P[i]; if (!p) continue; if (p.name) names.add(p.name); if (p.id !== undefined) ids.add(p.id); }
    P.forEach((p, i) => {
      if (!p || hidden.has(i)) return;
      const t = p.target;
      const byTarget = p.boolean && t !== undefined && t !== null && (hidden.has(Number(t)) || ids.has(t) || names.has(t));
      if ((p.parent && names.has(p.parent)) || byTarget) { hidden.add(i); grew = true; }
    });
  }
  return hidden;
}

/** X6: the cutters aimed at a set of part indices (boolean target by index, id or name). -> [indices] */
export function cuttersOf(def, sel) {
  const P = def.parts ?? [], ids = new Set(), names = new Set();
  for (const i of sel) { const p = P[i]; if (!p) continue; if (p.id !== undefined) ids.add(p.id); if (p.name) names.add(p.name); }
  const out = [];
  P.forEach((p, i) => { if (p && p.boolean && !sel.has(i) && p.target !== undefined && p.target !== null && (sel.has(Number(p.target)) || ids.has(p.target) || names.has(p.target))) out.push(i); });
  return out;
}
/** X6: the parts a model can convert to a form mass (form {list:"parts"}): [{id, part, type, cuts}] */
export function convertibleParts(def) {
  const out = [];
  (def.parts ?? []).forEach((p, i) => {
    if (!p || p.hidden || p.boolean || p.type === 'form' || p.type === 'model' || p.type === 'bp_decal') return;
    const cuts = cuttersOf(def, new Set([i])).length;
    out.push({ id: bare(p.id) ?? p.name ?? i, ...(p.id !== undefined && bare(p.id) !== p.id ? { part: p.id } : {}), i, type: p.type, ...(cuts ? { cuts } : {}) });
  });
  return out;
}
/** A short list of the keys a model's parts answer to (for errors and form {list:"parts"}). */
export function partKeys(def, max = 40) {
  const out = [];
  (def.parts ?? []).forEach((p, i) => { if (p && !p.hidden && !(p.boolean)) out.push(bare(p.id) ?? p.name ?? i); });
  for (const m of formMasses(def)) out.push(String(m.id));
  const uniq = [...new Set(out.filter((x) => x !== undefined && x !== null))];
  return uniq.length > max ? [...uniq.slice(0, max), `.. ${uniq.length - max} more`] : uniq;
}

const listOf = (v, key) => {
  if (v === undefined || v === null || v === false) return null;
  const L = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : null;
  if (!L) throw new Error(`${key} must be a list of part ids or names (e.g. ${key}:["mat"]) or "id1,id2"`);
  return L.length ? L : null;
};

/**
 * The definition with only the shown parts: {def, hidden:[part ids], note} | null when the call has neither hide nor
 * only. Unknown keys throw with the model's part ids.
 */
export function filterDef(def, { hide, only } = {}, what = 'preview') {
  const H = listOf(hide, 'hide'), O = listOf(only, 'only');
  if (!H && !O) return null;
  const P = def.parts ?? [];
  const hidden = new Set(), hideMass = new Set();
  const check = (r, key) => { if (r.unknown.length) throw new Error(`${what} ${key}: ${r.unknown.map((x) => JSON.stringify(x)).join(', ')} ${r.unknown.length > 1 ? 'are' : 'is'} not a part of "${def.name}" (parts: ${partKeys(def, 24).join(', ')})`); };
  if (O) {
    const r = resolveKeys(def, O); check(r, 'only');
    // the shown parts keep their children, cutters and decals: everything not reached from them is hidden
    const shown = closeOver(def, new Set(r.parts));
    P.forEach((p, i) => { if (p && !shown.has(i)) hidden.add(i); });
    const formShown = P.some((p, i) => p && p.type === 'form' && shown.has(i));
    for (const m of formMasses(def)) if (!r.masses.has(lower(String(m.id))) && !formShown) hideMass.add(lower(String(m.id)));
    // a named mass keeps its form part
    if (r.masses.size) P.forEach((p, i) => { if (p && p.type === 'form') hidden.delete(i); });
  }
  if (H) { const r = resolveKeys(def, H); check(r, 'hide'); for (const i of r.parts) hidden.add(i); for (const m of r.masses) hideMass.add(m); }
  closeOver(def, hidden);
  const parts = P.map((p, i) => (p && hidden.has(i) && !p.hidden ? { ...p, hidden: true } : p));
  let blueprint = def.blueprint;
  if (hideMass.size && blueprint?.form?.masses) blueprint = { ...blueprint, form: { ...blueprint.form, masses: blueprint.form.masses.map((m) => (hideMass.has(lower(String(m.id))) ? { ...m, hidden: true } : m)) } };
  const out = { ...def, parts, ...(blueprint !== def.blueprint ? { blueprint } : {}) };
  const shownN = parts.filter((p) => p && !p.hidden).length;
  if (!shownN && !(blueprint?.form?.masses ?? []).some((m) => !m.hidden)) throw new Error(`${what}: hide / only leave nothing to show`);
  const names = [...hidden].map((i) => bare(P[i]?.id) ?? P[i]?.name ?? i).filter((x) => x !== undefined);
  return { def: out, hidden: names, note: `${what}: ${shownN} parts shown, ${hidden.size + hideMass.size} hidden (${[...new Set(names), ...hideMass].slice(0, 8).join(', ')}${hidden.size + hideMass.size > 8 ? ', ..' : ''})` };
}

/**
 * X6: the ground parts of a model: parts with ground:true, parts built from blueprint paths with ground:true, form
 * masses with ground:true; plus any keys given. -> {parts:Set, masses:Set, keys:[names]}
 */
export function groundParts(def, keys = null) {
  const parts = new Set(), masses = new Set(), names = [];
  if (keys && keys.length) {
    const r = resolveKeys(def, keys);
    if (r.unknown.length) throw new Error(`ground: ${r.unknown.map((x) => JSON.stringify(x)).join(', ')} is not a part of "${def.name}" (parts: ${partKeys(def, 24).join(', ')})`);
    r.parts.forEach((i) => parts.add(i)); r.masses.forEach((m) => masses.add(m)); names.push(...keys.map(String));
  } else {
    const { paths } = blueprintIndex(def);
    (def.parts ?? []).forEach((p, i) => {
      if (!p || p.hidden) return;
      const path = typeof p.id === 'string' && BP.test(p.id) ? paths.get(bare(p.id)) : null;
      if (p.ground === true || (path && (path.ground === true || (path.cloth && path.ground !== false)) && !p.boolean)) { parts.add(i); names.push(bare(p.id) ?? p.name ?? String(i)); }
    });
    for (const m of formMasses(def)) if (m.ground === true && !m.hidden) { masses.add(lower(String(m.id))); names.push(String(m.id)); }
  }
  return { parts, masses, keys: [...new Set(names)] };
}

/** The definition split into the ground parts and the rest (the casters): {ground, rest} definitions, or null. */
export function splitGround(def, keys = null) {
  const g = groundParts(def, keys);
  if (!g.parts.size && !g.masses.size) return null;
  const P = def.parts ?? [];
  const onlyG = new Set(g.parts);
  closeOver(def, onlyG);
  const gk = [...onlyG].map((i) => i), mk = [...g.masses];
  const ground = filterDef(def, { only: [...gk, ...mk] }, 'ground');
  const restHide = [...gk, ...mk];
  let rest = null;
  try { rest = filterDef(def, { hide: restHide }, 'ground'); } catch { rest = null; }
  return { ground: ground.def, rest: rest ? rest.def : null, keys: g.keys, parts: P.length };
}
