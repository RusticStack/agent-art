// art_asset options / design / vary (A1): the engine ops behind the archetype actions. Mounted into the
// model ops by src/asset/ops.js with its model store helpers I = {getModel, build, saveModel}.
import { designModel, optionsOf, keptChoices, editsOf } from './design.js';
import { silhouettesOfMesh } from './sameness.js';
import { descriptorOfMesh, designDistance as descDistance } from './descriptor.js';
import { toInternal, normStyle } from '../model/style.js';
import { styleFor } from './style.js';
import { boxGap } from './solver.js';
import { getArchetype, setExampleJudge } from './index.js';
import { runCritique } from '../asset/critique/index.js';

/** Two designs closer than this (silhouette distance, 0..1) are called near-identical in replies. */
export const NEAR = 0.1;
const r3 = (v) => Math.round(v * 1000) / 1000;
const MAX_VARY = 8;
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
    const value = c.kind === 'fit' ? Math.min(...(c.axes || [0, 1, 2]).map((k) => (B.max[k] - B.min[k]) - (A.max[k] - A.min[k]))) : boxGap(A, B);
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
  const summaryOf = (def) => def.parts.map((p) => p.name);
  const show = (v) => (Array.isArray(v) ? (v.length ? `[${v.join(',')}]` : 'none') : v);

  return {
    /** art_asset options {archetype?} */
    asset_options(a) { return optionsOf(a.archetype); },

    /** art_asset design {name, archetype, choices?, seed?, strict?, palette?, style?, replace?} */
    asset_design(a, source) {
      if (a.style === 'pixel') throw new Error('design: archetypes build style:"smooth" models (metres, bevels, critique-checked); the pixel style has no archetypes. Leave style out, or build pixel models with art_model create {parts}.');
      if (!a.name) throw new Error('design needs name (the new model) and archetype (art_asset {action:"options"} lists them)');
      const existing = guard(this, a.name, a.replace, 'design');
      let A0 = null;
      try { A0 = getArchetype(a.archetype); } catch { A0 = null; } // an unknown id fails in designModel with the list
      if (A0) judgeExample(this, A0);
      const { def, report } = designModel({ archetype: a.archetype, choices: a.choices, seed: a.seed, strict: a.strict, palette: a.palette, name: a.name, project: projectOf(this, a) });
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
      if (near && near.distance < NEAR) reply.sameness = `within ${near.distance} of your previous design "${near.model}" (design distance 0..1; under ${NEAR} is the same design): change a slot, or vary {name:"${near.model}"} keeps a family deliberately`;
      else if (near) reply.nearest = `${near.model} at distance ${near.distance}`;
      if (made.replaced) reply.replaced = existing.edits ? `yes (replace:true; hand edits dropped: ${existing.edits.text})` : true;
      reply.next = `art_model preview {name:"${a.name}", renderer:"three"}; edit parts by name with art_model update {name:"${a.name}", set:{<part>:{..}}}; art_asset {action:"vary", name:"${a.name}", keep:[..]} makes siblings`;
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
      // 2. design all in memory; seeds that cannot be met are skipped (next seed), and named
      const plans = [], skipped = [];
      let seed = base;
      for (let tries = 0; plans.length < count && tries < count * 4 + 8; tries++) {
        seed++;
        try { plans.push({ seed, ...designModel({ archetype: recipe.id, choices: kept.choices, seed, palette: kept.palette, name: names[plans.length], project: projectOf(this, src) }) }); }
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
      // 4. write; a failure removes what this call made
      const out = [], made = [];
      try {
        for (const p of plans) {
          const ex = at(this, p.def.name);
          const m = make(this, p.def, source, `vary ${a.name}`, ex);
          made.push({ def: m.def, fresh: !ex });
          const report = p.report;
          const changed = Object.keys(report.slots).filter((s) => JSON.stringify(report.slots[s]) !== JSON.stringify(recipe.resolved.slots[s])).map((s) => `${s} ${show(report.slots[s])}`);
          if (report.language !== recipe.language) changed.unshift(`language ${report.language}`);
          out.push({ model: p.def.name, seed: p.seed, changed: changed.join('; ') || 'proportions only', critique: `${m.critique.score} ${m.critique.verdict}`, distance_to_source: r3(designDistance(this, src, m.def)) });
        }
      } catch (e) {
        for (const m of made) if (m.fresh) { try { this.run('model_delete', { name: m.def.name }, source); } catch { /* keep going */ } }
        throw new Error(`vary: writing sibling ${made.length + 1} of ${plans.length} failed (${e.message}); the siblings this call made were removed`);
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
