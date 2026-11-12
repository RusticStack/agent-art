// art_asset options / design / vary (A1): the engine ops behind the archetype actions. Mounted into the
// model ops by src/asset/ops.js with its model store helpers I = {getModel, build, saveModel}.
import { designModel, optionsOf, keptChoices, editsOf } from './design.js';
import { silhouettesOfMesh } from './sameness.js';
import { descriptorOfMesh, designDistance as descDistance } from './descriptor.js';
import { toInternal, normStyle } from '../model/style.js';
import { styleFor } from './style.js';
import { boxGap, fitMargin, fitSpare } from './solver.js';
import { getArchetype, setExampleJudge } from './index.js';
import { runCritique } from '../asset/critique/index.js';
import { projectOf as g1ProjectOf, resolveDef } from '../projectstyle.js';

/** Two designs closer than this (silhouette distance, 0..1) are called near-identical in replies. */
export const NEAR = 0.1;
const r3 = (v) => Math.round(v * 1000) / 1000;
const MAX_VARY = 8;
/** Seeds vary tries, whatever the count (4 per sibling at the most siblings, plus 8). */
const VARY_TRIES = 4 * MAX_VARY + 8;
const MAX_COMPARE = 24;

let SIL_OF = null, DESC_OF = null;
/** Silhouettes of a stored model of this engine (front, side, top; sameness.js), for tests and other packages. */
export function modelSilhouette(engine, name) {
  if (!SIL_OF) throw new Error('modelSilhouette: the model ops are not loaded (import src/engine.js first)');
  return SIL_OF(engine, engine.run('model_info', { name }) && engine.models.get(name));
}

/** Design descriptor of a stored model (descriptor.js: scale-free silhouettes, masses, layout signature). */
export function modelDescriptor(engine, name) {
  if (!DESC_OF) throw new Error('modelDescriptor: the model ops are not loaded (import src/engine.js first)');
  return DESC_OF(engine, engine.run('model_info', { name }) && engine.models.get(name));
}

/**
 * Preview views for design preview:true: a 3/4 view, plus (a model with a grip_r socket: a weapon) a
 * first-person view from behind the grip and a little right, about 0.4 m from the sight, looking down the
 * sight line. Socket positions are model space; the preview centres the model on x/z and stands it on y = 0.
 */
export function previewViews(engine, name) {
  const m = engine.models.get(name), S = m?.sockets || {};
  if (!S.grip_r) return ['iso'];
  const PB = Object.values(modelPartBounds(engine, name));
  const mn = [0, 1, 2].map((k) => Math.min(...PB.map((b) => b.min[k]))), mx = [0, 1, 2].map((k) => Math.max(...PB.map((b) => b.max[k])));
  const sh = [-(mn[0] + mx[0]) / 2, -mn[1], -(mn[2] + mx[2]) / 2];
  const at = (k) => S[k].at.map((q, i) => r3(q + sh[i]));
  const g = at('grip_r'), sy = S.sight ? at('sight')[1] : g[1] + 0.06;
  // (a pistol is held out at arm's length, the eye a little above its sight line: lower and further back)
  const pistol = m.archetype?.rig?.handling === 'pistol';
  const fp = pistol
    ? { pos: [r3(g[0] + 0.07), r3(sy + 0.04), r3(g[2] - 0.34)], look: [r3(g[0] - 0.005), r3(sy - 0.012), r3(g[2] + 0.3)], fov: 50, label: 'first person' }
    : { pos: [r3(g[0] + 0.12), r3(sy + 0.08), r3(g[2] - 0.32)], look: [r3(g[0] - 0.01), r3(sy - 0.035), r3(g[2] + 0.35)], fov: 55, label: 'first person' };
  return ['iso', fp];
}

let BOUNDS_OF = null;
/** Bounds (metres) of every part of a stored model as built: {<part name>: {min, max}}. */
export function modelPartBounds(engine, name) {
  if (!BOUNDS_OF) throw new Error('modelPartBounds: the model ops are not loaded (import src/engine.js first)');
  return BOUNDS_OF(engine, engine.run('model_info', { name }) && engine.models.get(name));
}
/** Per-part bounds of a built mesh (faces carry their part index pi), metres. */
function partBoundsOf(mesh, def) {
  const out = {};
  for (const { g, f } of mesh.faces) {
    if (f.pi === undefined) continue;
    const n = def.parts[f.pi]?.name ?? `#${f.pi}`;
    const b = out[n] || (out[n] = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
    for (let k = 0; k < f.vc; k++) for (let a = 0; a < 3; a++) { const v = g.pos[(f.v + k) * 3 + a] / 32; if (v < b.min[a]) b.min[a] = v; if (v > b.max[a]) b.max[a] = v; }
  }
  return out;
}

/**
 * The solver's box constraints (clearance, fit) measured again on the built parts: a box that names parts is
 * their real bounds; a layout-only box (a bay, a finger envelope) stays the layout box. -> [{id, value, min, ok}]
 */
export function builtChecks(checks, bounds) {
  const boxOf = (s) => {
    if (!s.parts) return s.layout;
    const b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (const n of s.parts) { const q = bounds[n]; if (!q) continue; for (let k = 0; k < 3; k++) { b.min[k] = Math.min(b.min[k], q.min[k]); b.max[k] = Math.max(b.max[k], q.max[k]); } }
    return Number.isFinite(b.min[0]) ? b : s.layout;
  };
  const out = [];
  for (const c of checks || []) {
    const A = boxOf(c.a), B = boxOf(c.b);
    if (!A || !B) continue;
    const value = c.kind === 'fit' ? fitMargin(A, B, c.axes) : c.kind === 'fit_size' ? fitSpare(A, B, c.axes) : boxGap(A, B);
    out.push({ id: c.id, kind: c.kind, value: r4(value), min: c.min, ok: value >= c.min - 0.0005, about: c.about, built: [c.a, c.b].filter((x) => x.parts).map((x) => x.box) });
  }
  return out;
}
const r4 = (v) => Math.round(v * 10000) / 10000;

export function archetypeOps(I) {
  // silhouettes per model, cached by its last save
  const SIL = new WeakMap();
  const silOf = (engine, def) => {
    if (!SIL.has(engine)) SIL.set(engine, new Map());
    const cache = SIL.get(engine), key = `${def.name}|${def.updated ?? ''}`;
    if (!cache.has(key)) { const built = I.build(engine, toInternal(def), { noUnwrap: true }); cache.set(key, silhouettesOfMesh(built.mesh)); }
    return cache.get(key);
  };
  SIL_OF = silOf;
  // design descriptors per model, cached by its last save
  const DESC = new WeakMap();
  const descOf = (engine, def) => {
    if (!DESC.has(engine)) DESC.set(engine, new Map());
    const cache = DESC.get(engine), key = `${def.name}|${def.updated ?? ''}`;
    if (!cache.has(key)) { const built = I.build(engine, toInternal(def), { noUnwrap: true }); cache.set(key, descriptorOfMesh(built.mesh, def.archetype)); }
    return cache.get(key);
  };
  DESC_OF = descOf;
  BOUNDS_OF = (engine, def) => partBoundsOf(I.build(engine, toInternal({ ...def, origin: 'parts' }), { noUnwrap: true }).mesh, def); // in part coordinates (the layout frame)
  const designDistance = (engine, a, b) => descDistance(descOf(engine, a), descOf(engine, b)).distance;
  /** Critique a designed def in memory (the model_create steps, nothing stored). */
  const judgeDef = (engine, def0, cls) => {
    const { archetype, ...d } = JSON.parse(JSON.stringify(def0));
    normStyle(d);
    const idef = toInternal(d);
    const built = I.build(engine, idef, { noUnwrap: true });
    return runCritique(idef, built, { class: cls, budget_ms: 6000, started_at: performance.now(), build_ms: 0 });
  };
  /** The example of an archetype passes the critique in every class it is used as (once per archetype). */
  const JUDGED = new WeakSet();
  const judgeExample = (engine, A) => {
    if (JUDGED.has(A)) return;
    const ex = A.example || {};
    const { language, ...choices } = ex;
    let def;
    try { def = designModel({ archetype: A.id, choices: { ...choices, language: language ?? 'angular' }, seed: 1, name: `example_${A.id}` }).def; }
    catch (e) { throw new Error(`archetype ${A.id} (definition): the example does not design: ${e.message}`); }
    for (const cls of A.classes) {
      const c = judgeDef(engine, def, cls);
      if (c.verdict !== 'pass') throw new Error(`archetype ${A.id} (definition): the example fails the critique as ${cls} (${c.score} ${c.verdict}): ${c.issues.slice(0, 3).map((i) => i.message).join(' | ')}. Fix the family's layout or build (testFamily in src/archetype/testkit.js runs every seed and language).`);
    }
    JUDGED.add(A);
  };
  setExampleJudge(judgeExample);

  // ---------- the style fit (G1): a design in a styled project keeps the project's limits ----------
  /** Style metrics of a design as its project builds it, per class, and per-part area / triangles / size. */
  const styleEval = (engine, def, classes) => {
    const P = g1ProjectOf(engine, def);
    if (!P) return null;
    const { archetype, ...d } = JSON.parse(JSON.stringify(def)); // eslint-disable-line no-unused-vars
    normStyle(d);
    const idef = toInternal(resolveDef(d, P).def);
    const built = I.build(engine, idef, { noUnwrap: true });
    const per = {};
    for (const cls of classes) {
      const r = runCritique(idef, built, { class: cls, checks: ['style'], projectStyle: P, budget_ms: 6000, started_at: performance.now(), build_ms: 0 });
      per[cls] = { m: r.metrics?.style || {}, kinds: (r.issues || []).filter((i) => i.severity !== 'info').map((i) => i.measure?.kind) };
    }
    const area = new Map(), tris = new Map(), size = new Map();
    const lo = new Map(), hi = new Map();
    for (const { g, f } of built.mesh.faces) {
      const n = def.parts[f.pi]?.name;
      if (n === undefined) continue;
      const P0 = (k) => [0, 1, 2].map((a) => g.pos[(f.v + k) * 3 + a] / 32);
      const pts = Array.from({ length: f.vc }, (_, k) => P0(k));
      let A = 0;
      for (let k = 1; k + 1 < pts.length; k++) { const u = [0, 1, 2].map((a) => pts[k][a] - pts[0][a]), v = [0, 1, 2].map((a) => pts[k + 1][a] - pts[0][a]); A += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2; }
      area.set(n, (area.get(n) || 0) + A); tris.set(n, (tris.get(n) || 0) + Math.max(1, f.vc - 2));
      const l = lo.get(n) || [Infinity, Infinity, Infinity], h = hi.get(n) || [-Infinity, -Infinity, -Infinity];
      for (const p of pts) for (let a = 0; a < 3; a++) { l[a] = Math.min(l[a], p[a]); h[a] = Math.max(h[a], p[a]); }
      lo.set(n, l); hi.set(n, h);
    }
    for (const [n, l] of lo) size.set(n, Math.max(...[0, 1, 2].map((a) => hi.get(n)[a] - l[a])));
    const L0 = [0, 1, 2].map((a) => Math.min(...[...lo.values()].map((l) => l[a]))), H0 = [0, 1, 2].map((a) => Math.max(...[...hi.values()].map((h) => h[a])));
    return { per, area, tris, size, extent: Math.max(...[0, 1, 2].map((a) => H0[a] - L0[a])), style: P.style };
  };
  /** Full critique of a def in memory as its project builds it (styled) or plain: -> verdict per class. */
  const judgeAll = (engine, def, classes) => {
    const P = g1ProjectOf(engine, def);
    const { archetype, ...d } = JSON.parse(JSON.stringify(def)); // eslint-disable-line no-unused-vars
    normStyle(d);
    const idef = toInternal(P ? resolveDef(d, P).def : d);
    const built = I.build(engine, idef, { noUnwrap: true });
    return classes.map((cls) => runCritique(idef, built, { class: cls, ...(P ? { projectStyle: P } : {}), budget_ms: 6000, started_at: performance.now(), build_ms: 0 }));
  };
  /**
   * A step that works for a design that fails its project's detail density (your own choices kept too many
   * small parts): the fewest of the named small parts whose removal makes every class pass, tried in
   * memory (smallest first, up to 4). -> {parts} or null.
   */
  const verifiedTrim = (engine, def, A, crit) => {
    const owners = [...new Set(crit.flatMap((c) => c.issues.filter((i) => i.measure?.kind === 'noise').flatMap((i) => i.parts || [])))];
    if (!owners.length) return null;
    const B = modelPartBounds(engine, def.name), size = (n) => (B[n] ? Math.max(...[0, 1, 2].map((k) => B[n].max[k] - B[n].min[k])) : Infinity);
    // (never a part another part cuts into: art_model remove would leave its cutter aimed at nothing)
    const order = owners.filter((n) => def.parts.some((p) => p.name === n) && !def.parts.some((p) => p.boolean && p.target === n)).sort((a, b) => size(a) - size(b) || (a < b ? -1 : 1));
    for (let k = 1; k <= Math.min(4, order.length); k++) {
      const drop = new Set(order.slice(0, k));
      const res = judgeAll(engine, { ...def, parts: def.parts.filter((p) => !drop.has(p.name)) }, A.classes);
      if (res.every((r) => r.verdict === 'pass')) return { parts: [...drop] };
    }
    return null;
  };
  /** Parts a fit may leave out, in order (small surface details only; never a form, a grip, a trigger, a screen). */
  // (A2: a weapon's moving bolt_carrier / bolt_handle / bolt_knob and a clamp are not details)
  const DROPPABLE = [/bolt(?!_(carrier|handle|knob))|fastener/, /_key\d*(_|$)|^key/, /light|glow|(^|_)lamps?(_|\d|$)|led|^underbarrel_(lens|switch)$/, /rib/, /latch/, /vent|slat|grille/, /label/, /cable/, /_core$/,
    // (weapons, last: the selector, front sight post, accent stripes, layered side plates, coils, a bottom rail without an attachment)
    /^(selector|front_sight|stripe_[lr]|plate_[lr]|coils)$/];
  const roleOf = (p) => (typeof p.color === 'string' && p.color.startsWith('@') ? p.color.slice(1) : null);
  /** One round of the fit: a new fit, or null when the design keeps every limit. */
  const fitRound = (def, ev, fit0, A) => {
    const fit = { paint: { ...fit0.paint }, drop: [...fit0.drop], ...(fit0.lod ? { lod: fit0.lod } : {}), ...(fit0.swap ? { swap: { ...fit0.swap } } : {}) };
    const st = ev.style, classes = Object.keys(ev.per);
    const parts = def.parts.filter((p) => ev.area.has(p.name));
    const total = parts.reduce((s, p) => s + ev.area.get(p.name), 0) || 1;
    const role = (p) => fit.paint[p.name] ?? roleOf(p);
    const share = (r) => parts.filter((p) => role(p) === r).reduce((s, p) => s + ev.area.get(p.name), 0) / total;
    let changed = false;
    const repaint = (p, r) => { fit.paint[p.name] = r; changed = true; };
    const KEEP = new Set(['glass', 'emissive']);
    // 1. detail roles over their cap (the strictest class) -> secondary, else base
    const caps = { metal: 0.3, trim: 0.3, marking: 0.3, glass: 0.3 };
    for (const [r, cap] of Object.entries(caps)) {
      if (r === 'glass') continue;
      for (const p of parts.filter((q) => role(q) === r).sort((a, b) => ev.area.get(b.name) - ev.area.get(a.name))) {
        if (share(r) <= cap - 0.05) break;
        repaint(p, share('secondary') + ev.area.get(p.name) / total <= 0.5 ? 'secondary' : 'base');
      }
    }
    // 2. too little base on a prop / hero prop -> the largest painted surfaces become base
    if (classes.some((c) => c === 'prop' || c === 'hero_prop')) {
      for (const p of parts.filter((q) => !['base', 'accent', 'warning', ...KEEP].includes(role(q))).sort((a, b) => ev.area.get(b.name) - ev.area.get(a.name))) {
        if (share('base') >= 0.28) break;
        repaint(p, 'base');
      }
    }
    // 3. the accent inside the project range: one small visible part, or fewer accent parts
    const [amin, amax] = st.accent_share || [0.01, 0.15];
    const target = Math.min(amax * 0.6, Math.max(amin * 2, (amin + amax) / 3));
    for (let k = 0; k < 4 && share('accent') < amin * 1.2; k++) {
      const need = target - share('accent');
      // (a part well inside the range first; with none, any that keeps the accent at most at the top of it)
      const room = (k) => parts.filter((q) => !['accent', 'base', ...KEEP].includes(role(q)) && !fit.drop.includes(q.name) && ev.area.get(q.name) / total <= amax * k - share('accent'));
      const cand = (room(0.7).length ? room(0.7) : room(0.98))
        .sort((a, b) => Math.abs(ev.area.get(a.name) / total - need) - Math.abs(ev.area.get(b.name) / total - need) || (a.name < b.name ? -1 : 1))[0];
      if (!cand) break;
      repaint(cand, 'accent');
    }
    for (const p of parts.filter((q) => role(q) === 'accent').sort((a, b) => ev.area.get(b.name) - ev.area.get(a.name))) {
      if (share('accent') <= amax * 0.8) break;
      // (never the accent that keeps the share in range: inside the top fifth of it beats none at all)
      if (share('accent') <= amax && share('accent') - ev.area.get(p.name) / total < amin) continue;
      repaint(p, 'secondary');
    }
    // 3b. more materials (draw calls) than the class budget: the smallest detail role takes its neighbour's
    const MERGE = { metal: 'trim', marking: 'dark', warning: 'accent', trim: 'secondary', dark: 'secondary' };
    for (const { m } of Object.values(ev.per)) {
      let over = (m.materials ?? 0) - (m.materials_budget ?? Infinity);
      while (over > 0) {
        const used = Object.keys(MERGE).filter((r) => share(r) > 0).sort((a, b) => share(a) - share(b));
        if (!used.length) break;
        const r = used[0];
        for (const p of parts.filter((q) => role(q) === r)) repaint(p, MERGE[r]);
        over--;
      }
    }
    // 4. detail density and the triangle budget: leave out small surface details (the strictest class)
    const M = ev.extent;
    let overDetails = 0, overTris = 0;
    for (const { m } of Object.values(ev.per)) {
      // (the style check passes at or under the limit, or with 3 small details or fewer: whichever is more)
      if (m.detail_limit !== undefined && m.per_m2 > 0) overDetails = Math.max(overDetails, m.details - Math.max(3, Math.floor(0.98 * m.detail_limit * m.details / m.per_m2)));
      if (m.triangle_budget) overTris = Math.max(overTris, m.triangles - Math.floor(0.95 * m.triangle_budget));
    }
    if (overDetails > 0 || overTris > 0) {
      const order = (p) => DROPPABLE.findIndex((re) => re.test(p.name));
      const cands = parts.filter((p) => order(p) >= 0 && !fit.drop.includes(p.name)).sort((a, b) => order(a) - order(b) || (ev.size.get(a.name) - ev.size.get(b.name)) || (a.name < b.name ? -1 : 1));
      for (const p of cands) {
        if (overDetails <= 0 && overTris <= 0) break;
        // (copies: an arrayed or mirrored detail counts each copy; its own size is a copy's, not the row's)
        const copies = (p.array?.count > 1 ? p.array.count : 1) * (p.mirror ? 2 : 1);
        const small = copies > 1 || ev.size.get(p.name) < 0.15 * M;
        if (overDetails > 0 && !small && overTris <= 0) continue;
        fit.drop.push(p.name); changed = true;
        if (small) overDetails -= copies;
        overTris -= ev.tris.get(p.name) || 0;
      }
      // still too many small details with every droppable one gone: a calm swap of a SEED pick (A.calm: fewer,
      // larger parts, e.g. four feet -> two runners); the agent's own choices are never swapped
      if (overDetails > 0 && A?.calm) {
        const rec = def.archetype || {};
        for (const [slot, alts] of Object.entries(A.calm)) {
          const cur = rec.resolved?.slots?.[slot];
          if (rec.choices?.[slot] !== undefined || fit.swap?.[slot] || typeof cur !== 'string' || !alts[cur]) continue;
          fit.swap = { ...(fit.swap || {}), [slot]: alts[cur] }; changed = true;
          break;
        }
      }
      // still over the triangle budget: fewer bevel segments (within the project bevel), then fewer sides
      if (overTris > 0 && (fit.lod ?? 0) < 3) { fit.lod = (fit.lod ?? 0) + 1; changed = true; }
    }
    return changed ? fit : null;
  };
  /** Design, then (in a styled project) fit the design to the project's limits: a few rounds, measured on the build. */
  const designFitted = (engine, args) => {
    let out = designModel(args);
    if (!args.project?.style) return out;
    const A = getArchetype(args.archetype);
    let fit = { paint: {}, drop: [] };
    for (let round = 0; round < 6; round++) {
      const ev = styleEval(engine, { ...out.def }, A.classes);
      if (!ev) break;
      const next = fitRound(out.def, ev, fit, A);
      if (!next) break;
      fit = next;
      out = designModel({ ...args, fit });
    }
    if (fit.drop.length || Object.keys(fit.paint).length || fit.lod || Object.keys(fit.swap || {}).length) out.report.fit = fit;
    return out;
  };
  /** The project a design belongs to (its style shapes the design: styleFor in style.js). */
  const projectOf = (engine, a) => {
    const name = a.project ?? null;
    if (name === null || name === undefined) return null;
    if (typeof name !== 'string') throw new Error('design: project must be a project name (art_project list)');
    const p = engine.projects?.get(name);
    if (!p) throw new Error(`design: no project "${name}" (projects: ${[...(engine.projects?.keys() || [])].join(', ') || 'none'}; art_project create makes one)`);
    return { name, style: styleFor(p) };
  };
  const projectQuiet = (engine, m) => { try { return projectOf(engine, m); } catch { return null; } };
  /** Other models of the same archetype in this workspace (most recent first, capped). */
  const siblingsOf = (engine, def) => {
    const out = [];
    for (const m of engine.models?.values?.() || []) if (m && m.name !== def.name && m.archetype?.id === def.archetype.id) out.push(m);
    return out.sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0)).slice(0, MAX_COMPARE);
  };
  const nearest = (engine, def, skip = new Set()) => {
    let best = null;
    for (const m of siblingsOf(engine, def)) {
      if (skip.has(m.name)) continue;
      let d;
      try { d = designDistance(engine, def, m); } catch { continue; }
      if (!best || d < best.distance) best = { model: m.name, distance: r3(d) };
    }
    return best;
  };
  /** What stands at a name: null | {designed, edits}. */
  const at = (engine, name) => {
    let existing = null;
    try { existing = I.getModel(engine, name); } catch { existing = null; }
    if (!existing) return null;
    return { designed: !!existing.archetype, edits: existing.archetype ? editsOf(existing, projectQuiet(engine, existing)) : null };
  };
  /** Refuse to overwrite a model that is not a design, or a design with hand edits, unless replace:true. */
  const guard = (engine, name, replace, what) => {
    const x = at(engine, name);
    if (!x || replace) return x;
    if (!x.designed) throw new Error(`${what}: model "${name}" exists and was not made by design. Pick another name, or replace:true overwrites it.`);
    if (x.edits) throw new Error(`${what}: "${name}" has hand edits since it was designed (${x.edits.text}); designing again would lose them. Pick another name, or replace:true overwrites them.`);
    return x;
  };
  /** Create (or replace) a designed model, store the recipe, judge it. -> {def, critique, replaced} */
  const make = (engine, def, source, label, existing) => {
    const { archetype, ...plain } = def;
    engine.run('model_create', { ...plain, unwrap: false, overwrite: true }, source);
    const stored = { ...I.getModel(engine, def.name), archetype };
    I.saveModel(engine, stored, source, label);
    const c = engine.run('asset_critique', { name: def.name, budget_ms: 4000 }, source);
    return { def: stored, replaced: !!existing, critique: { score: c.score, verdict: c.verdict, issues: c.issues.length, ...(c.issues.length ? { first: c.issues[0].message } : {}) } };
  };
  /** One line per adjustment: seed picks swapped, seed numbers re-drawn, numbers the solver moved. */
  const adjustedText = (report) => [
    ...(report.adjusted || []).map((x) => (x.slot ? `${x.slot} ${x.from} -> ${x.to} (${x.for})` : `the seed's numbers re-drawn, retry ${x.redraw} (${x.for})`)),
    ...report.moved.map((m) => `${m.param} ${m.from} -> ${m.to}${m.unit && m.unit !== 'count' ? ` ${m.unit}` : ''} (${m.for})`),
  ].join('; ');
  // the part names grouped by assembly (the name before its first _: module3_handle -> module3), each group one
  // string; an arrayed part shows its copies (bolt (x6): one part, one name to edit)
  const summaryOf = (def) => {
    const G = {};
    for (const p of def.parts) (G[p.name.split('_')[0]] ||= []).push(p.array?.count > 1 ? `${p.name} (x${p.array.count})` : p.name);
    return Object.fromEntries(Object.entries(G).map(([k, v]) => [k, v.join(', ')]));
  };
  const show = (v) => (Array.isArray(v) ? (v.length ? `[${v.join(',')}]` : 'none') : v);

  return {
    /** art_asset options {archetype?, detail?} */
    asset_options(a) { return optionsOf(a.archetype, a.detail === true); },

    /** art_asset design {name, archetype, choices?, seed?, strict?, palette?, style?, replace?} */
    asset_design(a, source) {
      if (a.style === 'pixel') throw new Error('design: archetypes build style:"smooth" models (metres, bevels, critique-checked); the pixel style has no archetypes. Leave style out, or build pixel models with art_model create {parts}.');
      if (!a.name) throw new Error('design needs name (the new model) and archetype (art_asset {action:"options"} lists them)');
      const existing = guard(this, a.name, a.replace, 'design');
      let A0 = null;
      try { A0 = getArchetype(a.archetype); } catch { A0 = null; } // an unknown id fails in designModel with the list
      if (A0?.plug && A0.standalone === false) throw new Error(`design: ${A0.id} is a sub-assembly (it plugs into a ${A0.plug.type} socket) and is not designed alone. Choose it in its host's slot (art_asset {action:"options"} lists the archetypes)`);
      if (A0) judgeExample(this, A0);
      const { def, report } = designFitted(this, { archetype: a.archetype, choices: a.choices, seed: a.seed, strict: a.strict, palette: a.palette, name: a.name, project: projectOf(this, a) });
      const made = make(this, def, source, `design ${report.archetype}`, existing);
      const built = builtChecks(report.checks, modelPartBounds(this, a.name));
      const near = nearest(this, made.def);
      const und = Object.entries(report.undecided);
      const seedPicked = Object.entries(report.by).filter(([k, v]) => v !== 'you' && report.slots[k] !== undefined && !report.undecided[k]).map(([k]) => `${k} ${show(report.slots[k])}`);
      const reply = {
        model: a.name, archetype: report.archetype, style: 'smooth', units: 'metres',
        language: `${report.language}${report.by.language === 'you' ? '' : report.by.language === 'project' ? ' (the project style)' : ' (seed)'}`,
        seed: `${report.seed}${a.seed === undefined ? ' (from the name)' : ''}`,
        size: report.size,
        parts: summaryOf(made.def),
        critique: made.critique,
      };
      if (und.length) {
        reply.undecided = Object.fromEntries(und.map(([s, u]) => [s, `${u.required === false ? 'default' : 'seed picked'} ${u.picked}; options ${u.options.join('|')}`]));
        const req = und.filter(([, u]) => u.required !== false);
        if (req.length) reply.note = `STARTING POINT: ${req.length} required choice${req.length > 1 ? 's were' : ' was'} left to the seed (${req.map(([s]) => s).join(', ')}). Choose them in choices to make the design yours.`;
      }
      if (built.length) {
        const bad = built.filter((c) => !c.ok);
        reply.checks = bad.length
          ? `FAILED on the built parts: ${bad.map((c) => `${c.id} ${c.value} m (needs >= ${c.min}): ${c.about}`).join('; ')}`
          : `${built.map((c) => `${c.id} ${c.value} m`).join(', ')} (measured on the built parts)`;
      }
      if (seedPicked.length) reply.seed_picked = seedPicked.join('; ');
      const adj = adjustedText(report);
      if (adj) reply.adjusted = adj;
      if (report.fit) reply.fit = `fitted to the project style: ${[...Object.entries(report.fit.paint).map(([p, r]) => `${p} @${r}`), ...Object.entries(report.fit.swap || {}).map(([s, o]) => `${s} ${o} (the seed's ${s} swapped for fewer, larger parts)`), ...(report.fit.drop.length ? [`left out ${report.fit.drop.join(', ')}`] : []), ...(report.fit.lod ? [`lighter (level ${report.fit.lod}: fewer bevel segments${report.fit.lod > 2 ? ', sides and loft rings' : report.fit.lod > 1 ? ' and sides' : ''})`] : [])].join('; ')}`;
      if (a.palette && a.project && def.livery === undefined) reply.palette = 'not used: the project style colours the roles (art_project update {style} changes them)';
      if (near && near.distance < NEAR) reply.sameness = `within ${near.distance} of your previous design "${near.model}" (design distance 0..1; under ${NEAR} is the same design): change a slot, or vary {name:"${near.model}"} keeps a family deliberately`;
      else if (near) reply.nearest = `${near.model} at distance ${near.distance}`;
      if (made.replaced) reply.replaced = existing.edits ? `yes (replace:true; hand edits dropped: ${existing.edits.text})` : true;
      reply.next = `art_model preview {name:"${a.name}", renderer:"three"}; edit parts by name with art_model update {name:"${a.name}", set:{<part>:{..}}}; art_asset {action:"vary", name:"${a.name}", keep:[..]} makes siblings`;
      if (a.preview) reply.preview_views = previewViews(this, a.name);
      // a styled design that still fails (its detail density): a step that works, tried before it is shown
      if (made.critique.verdict !== 'pass' && made.def.project) {
        const A = getArchetype(report.archetype), crit = judgeAll(this, made.def, A.classes);
        const t = crit.some((c) => c.issues.some((i) => i.measure?.kind === 'noise')) ? verifiedTrim(this, made.def, A, crit) : null;
        if (t) reply.next = `art_model {action:"update", name:"${a.name}", remove:${JSON.stringify(t.parts)}} removes ${t.parts.join(', ')}: the small details your choices add over the project style's detail limit (tried: every class then passes). Or design again with fewer small options.`;
      }
      return reply;
    },

    /**
     * art_asset vary {name, keep?, count?, seed?, replace?}. All or nothing: every sibling is designed in
     * memory first (a seed that cannot be met is skipped for the next one and named), then written; a
     * write that fails removes the siblings this call made.
     */
    asset_vary(a, source) {
      const src = I.getModel(this, a.name);
      const recipe = src.archetype;
      if (!recipe || !recipe.id) throw new Error(`vary: "${a.name}" was not made by art_asset design (no recipe); vary works on designed models`);
      const count = a.count ?? 3;
      if (!Number.isInteger(count) || count < 1 || count > MAX_VARY) throw new Error(`vary: count must be 1..${MAX_VARY} (got ${JSON.stringify(a.count)})`);
      judgeExample(this, getArchetype(recipe.id));
      const kept = keptChoices(recipe, a.keep);
      const base = a.seed ?? recipe.seed;
      const edits = editsOf(src, projectQuiet(this, src));
      // 1. names: the next free ones (replace:true reuses designed siblings without hand edits)
      const names = [];
      for (let k = 1; names.length < count && k < 1000; k++) {
        const n = `${a.name}_v${k}`, x = at(this, n);
        if (!x || (a.replace && x.designed && !x.edits)) names.push(n);
      }
      // 2. design all in memory; seeds that cannot be met are skipped (next seed), and named. The seed
      // search has one budget whatever the count (count 2 searches as far as count 8: the same seeds give
      // the same siblings)
      const plans = [], skipped = [];
      let seed = base;
      for (let tries = 0; plans.length < count && tries < VARY_TRIES; tries++) {
        seed++;
        try { plans.push({ seed, ...designFitted(this, { archetype: recipe.id, choices: kept.choices, seed, palette: kept.palette, name: names[plans.length], project: projectOf(this, src) }) }); }
        catch (e) { skipped.push(`seed ${seed}: ${e.message.replace(/^design [a-z_]+: /, '').split('. Fix:')[0]}`); }
      }
      if (plans.length < count) throw new Error(`vary: only ${plans.length} of ${count} siblings can be designed with keep [${kept.keep.join(', ')}] (${skipped.slice(0, 3).join('; ')}); nothing was written. Keep fewer traits, or lower count.`);
      // 3. the source's simple hand edits (colour / material of a part) are carried by part name
      const carried = [], notCarried = [];
      if (edits) {
        for (const x of edits.parts) if (!edits.simple.some((e) => e.part === x.part)) notCarried.push(`${x.part} ${x.change}${x.fields ? ` (${x.fields.join(', ')})` : ''}`);
        for (const e of edits.simple) {
          let n = 0;
          for (const p of plans) { const part = p.def.parts.find((q) => q.name === e.part); if (part) { Object.assign(part, e.set); n++; } }
          (n ? carried : notCarried).push(`${e.part} ${Object.keys(e.set).join('+')}${n && n < plans.length ? ` (${n} of ${plans.length} siblings have that part)` : n ? '' : ' (no sibling has that part)'}`);
        }
        if (edits.text && !edits.parts.length) notCarried.push(edits.text);
      }
      // 4. write; a failure removes what this call made and puts back a sibling it replaced (replace:true)
      const out = [], made = [];
      try {
        for (const p of plans) {
          const ex = at(this, p.def.name);
          const prev = ex ? JSON.parse(JSON.stringify(I.getModel(this, p.def.name))) : null;
          const w = { name: p.def.name, fresh: !ex, prev, def: null };
          made.push(w); // (before the write: a write that fails half way is undone too)
          const m = make(this, p.def, source, `vary ${a.name}`, ex);
          w.def = m.def;
          const report = p.report;
          const changed = Object.keys(report.slots).filter((s) => JSON.stringify(report.slots[s]) !== JSON.stringify(recipe.resolved.slots[s])).map((s) => `${s} ${show(report.slots[s])}`);
          if (report.language !== recipe.language) changed.unshift(`language ${report.language}`);
          out.push({ model: p.def.name, seed: p.seed, changed: changed.join('; ') || 'proportions only', critique: `${m.critique.score} ${m.critique.verdict}`, distance_to_source: r3(designDistance(this, src, m.def)) });
        }
      } catch (e) {
        const back = [];
        for (const m of made) {
          try {
            if (m.fresh) { if (at(this, m.name)) this.run('model_delete', { name: m.name }, source); } else { I.saveModel(this, m.prev, source, `vary ${a.name}: restored`); back.push(m.name); }
          } catch { /* keep going */ }
        }
        throw new Error(`vary: writing sibling ${made.length} of ${plans.length} failed (${e.message}); the siblings this call made were removed${back.length ? `, the ones it replaced restored (${back.join(', ')})` : ''}`);
      }
      let minPair = null;
      const all = [src, ...made.map((m) => m.def)];
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
        const d = designDistance(this, all[i], all[j]);
        if (!minPair || d < minPair.d) minPair = { d, a: all[i].name, b: all[j].name };
      }
      const reply = { source: a.name, kept: kept.keep.length ? kept.keep : ['(nothing)'], siblings: out, closest_pair: minPair ? `${minPair.a} / ${minPair.b} at ${r3(minPair.d)}` : null };
      if (skipped.length) reply.skipped = skipped.join('; ');
      if (edits) reply.source_edits = `${a.name} has hand edits since it was designed${carried.length ? `; carried to the siblings: ${carried.join(', ')}` : ''}${notCarried.length ? `; NOT carried (siblings are fresh designs): ${notCarried.join('; ')}` : ''}`;
      if (minPair && minPair.d < NEAR) reply.sameness = `${minPair.a} and ${minPair.b} are within ${r3(minPair.d)} (the same design): keep fewer traits, or vary again with another seed`;
      reply.next = `art_model preview each; keep the ones you like, art_model delete the rest; vary {name, keep:[..], seed:<other>} for more`;
      return reply;
    },
  };
}
