// art_asset options / design / vary (A1): the engine ops behind the archetype actions. Mounted into the
// model ops by src/asset/ops.js with its model store helpers I = {getModel, build, saveModel}.
import { designModel, optionsOf, keptChoices } from './design.js';
import { silhouettesOfMesh, silhouetteDistance } from './sameness.js';
import { toInternal } from '../model/style.js';

/** Two designs closer than this (silhouette distance, 0..1) are called near-identical in replies. */
export const NEAR = 0.1;
const r3 = (v) => Math.round(v * 1000) / 1000;
const MAX_VARY = 8;
const MAX_COMPARE = 24;

let SIL_OF = null;
/** Silhouettes of a stored model of this engine (front, side, top; sameness.js), for tests and other packages. */
export function modelSilhouette(engine, name) {
  if (!SIL_OF) throw new Error('modelSilhouette: the model ops are not loaded (import src/engine.js first)');
  return SIL_OF(engine, engine.run('model_info', { name }) && engine.models.get(name));
}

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
  /** Other models of the same archetype in this workspace (most recent first, capped). */
  const siblingsOf = (engine, def) => {
    const out = [];
    for (const m of engine.models?.values?.() || []) if (m && m.name !== def.name && m.archetype?.id === def.archetype.id) out.push(m);
    return out.sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0)).slice(0, MAX_COMPARE);
  };
  const nearest = (engine, def, skip = new Set()) => {
    const mine = silOf(engine, def);
    let best = null;
    for (const m of siblingsOf(engine, def)) {
      if (skip.has(m.name)) continue;
      let d;
      try { d = silhouetteDistance(mine, silOf(engine, m)); } catch { continue; }
      if (!best || d < best.distance) best = { model: m.name, distance: r3(d) };
    }
    return best;
  };
  /** Create (or replace a designed model), store the recipe, judge it. -> {def, critique} */
  const make = (engine, def, source, label) => {
    let existing = null;
    try { existing = I.getModel(engine, def.name); } catch { existing = null; }
    if (existing && !existing.archetype) throw new Error(`design: model "${def.name}" exists and was not made by design (pick another name; art_model delete removes it)`);
    const { archetype, ...plain } = def;
    engine.run('model_create', { ...plain, unwrap: false, overwrite: true }, source);
    const stored = { ...I.getModel(engine, def.name), archetype };
    I.saveModel(engine, stored, source, label);
    const c = engine.run('asset_critique', { name: def.name, budget_ms: 4000 }, source);
    return { def: stored, replaced: !!existing, critique: { score: c.score, verdict: c.verdict, issues: c.issues.length, ...(c.issues.length ? { first: c.issues[0].message } : {}) } };
  };
  const summaryOf = (def) => def.parts.map((p) => p.name);
  const show = (v) => (Array.isArray(v) ? (v.length ? `[${v.join(',')}]` : 'none') : v);

  return {
    /** art_asset options {archetype?} */
    asset_options(a) { return optionsOf(a.archetype); },

    /** art_asset design {name, archetype, choices?, seed?, strict?, palette?, style?} */
    asset_design(a, source) {
      if (a.style === 'pixel') throw new Error('design: archetypes build style:"smooth" models (metres, bevels, critique-checked); the pixel style has no archetypes. Leave style out, or build pixel models with art_model create {parts}.');
      if (!a.name) throw new Error('design needs name (the new model) and archetype (art_asset {action:"options"} lists them)');
      const { def, report } = designModel({ archetype: a.archetype, choices: a.choices, seed: a.seed, strict: a.strict, palette: a.palette, name: a.name });
      const made = make(this, def, source, `design ${report.archetype}`);
      const near = nearest(this, made.def);
      const und = Object.entries(report.undecided);
      const seedPicked = Object.entries(report.by).filter(([k, v]) => v !== 'you' && report.slots[k] !== undefined && !report.undecided[k]).map(([k]) => `${k} ${show(report.slots[k])}`);
      const reply = {
        model: a.name, archetype: report.archetype, style: 'smooth', units: 'metres',
        language: `${report.language}${report.by.language === 'you' ? '' : ' (seed)'}`,
        seed: `${report.seed}${a.seed === undefined ? ' (from the name)' : ''}`,
        parts: summaryOf(made.def),
        critique: made.critique,
      };
      if (und.length) {
        reply.undecided = Object.fromEntries(und.map(([s, u]) => [s, `seed picked ${u.picked}; options ${u.options.join('|')}`]));
        reply.note = `STARTING POINT: ${und.length} required choice${und.length > 1 ? 's were' : ' was'} left to the seed (${und.map(([s]) => s).join(', ')}). Choose them in choices to make the design yours.`;
      }
      if (seedPicked.length) reply.seed_picked = seedPicked.join('; ');
      if (report.adjusted) reply.adjusted = report.adjusted.map((x) => `${x.slot} ${x.from} -> ${x.to} (${x.for})`).join('; ');
      if (report.moved.length) reply.solver_moved = report.moved.map((m) => `${m.param} ${m.from} -> ${m.to} ${m.unit} (${m.for})`).join('; ');
      if (near && near.distance < NEAR) reply.sameness = `within ${near.distance} of your previous design "${near.model}" (silhouette distance 0..1; under ${NEAR} reads as the same object): change a slot, or vary {name:"${near.model}"} keeps a family deliberately`;
      else if (near) reply.nearest = `${near.model} at distance ${near.distance}`;
      if (made.replaced) reply.replaced = true;
      reply.next = `art_model preview {name:"${a.name}", renderer:"three"}; edit parts by name with art_model update {name:"${a.name}", set:{<part>:{..}}}; art_asset {action:"vary", name:"${a.name}", keep:[..]} makes siblings`;
      return reply;
    },

    /** art_asset vary {name, keep?, count?, seed?} */
    asset_vary(a, source) {
      const src = I.getModel(this, a.name);
      const recipe = src.archetype;
      if (!recipe || !recipe.id) throw new Error(`vary: "${a.name}" was not made by art_asset design (no recipe); vary works on designed models`);
      const count = a.count ?? 3;
      if (!Number.isInteger(count) || count < 1 || count > MAX_VARY) throw new Error(`vary: count must be 1..${MAX_VARY} (got ${JSON.stringify(a.count)})`);
      const kept = keptChoices(recipe, a.keep);
      const base = a.seed ?? recipe.seed;
      const names = new Set(this.models ? [...this.models.keys()] : []);
      const out = [], made = [];
      let k = 1;
      for (let i = 1; i <= count; i++) {
        while (names.has(`${a.name}_v${k}`) && !I.getModel(this, `${a.name}_v${k}`).archetype) k++;
        const name = `${a.name}_v${k++}`;
        const { def, report } = designModel({ archetype: recipe.id, choices: kept.choices, seed: base + i, palette: kept.palette, name });
        const m = make(this, def, source, `vary ${a.name}`);
        made.push(m.def);
        const changed = Object.keys(report.slots).filter((s) => JSON.stringify(report.slots[s]) !== JSON.stringify(recipe.resolved.slots[s])).map((s) => `${s} ${show(report.slots[s])}`);
        if (report.language !== recipe.language) changed.unshift(`language ${report.language}`);
        out.push({ model: name, seed: base + i, changed: changed.join('; ') || 'proportions only', critique: `${m.critique.score} ${m.critique.verdict}`, distance_to_source: r3(silhouetteDistance(silOf(this, src), silOf(this, m.def))) });
      }
      let minPair = null;
      const all = [src, ...made];
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
        const d = silhouetteDistance(silOf(this, all[i]), silOf(this, all[j]));
        if (!minPair || d < minPair.d) minPair = { d, a: all[i].name, b: all[j].name };
      }
      const reply = { source: a.name, kept: kept.keep.length ? kept.keep : ['(nothing)'], siblings: out, closest_pair: minPair ? `${minPair.a} / ${minPair.b} at ${r3(minPair.d)}` : null };
      if (minPair && minPair.d < NEAR) reply.sameness = `${minPair.a} and ${minPair.b} are within ${r3(minPair.d)} (near-identical silhouettes): keep fewer traits, or vary again with another seed`;
      reply.next = `art_model preview each; keep the ones you like, art_model delete the rest; vary {name, keep:[..], seed:<other>} for more`;
      return reply;
    },
  };
}
