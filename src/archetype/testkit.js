// testFamily (A1): the harness a family author runs before shipping an archetype. It designs the archetype
// over seeds x languages (and, with presets, inside a styled project per G1 preset), critiques every design
// in every class it is used as (the style check included in a styled project), re-measures its box
// constraints on the built parts, checks the recipe rebuilds the same bytes, and checks that each language
// changes the form (design descriptor).
//
//   const r = testFamily(engine, 'handheld', { seeds: 20, classes: ['hero_prop', 'fp_weapon'], presets: ['clean_frontier'] });
//   assert.equal(r.failures.length, 0, r.failures.slice(0, 5).join('\n'));
import { getArchetype } from './index.js';
import { LANGUAGE_IDS } from './languages.js';
import { rebuildRecipe, builtHash } from './design.js';
import { modelDescriptor, modelPartBounds, builtChecks } from './ops.js';
import { designDistance, WEIGHTS } from './descriptor.js';
import { styleFor } from './style.js';

/**
 * engine: an Engine (its own home); id: archetype id. opts: {seeds (count, or [from, to]), classes (default
 * the archetype's classes), languages (default all), choices (fixed choices for every design), minLanguage
 * (smallest SHAPE distance between two languages of one seed: the silhouette and mass terms of the design
 * descriptor; the layout term is left out because it counts the language name itself; default 0.01),
 * presets (G1 project style presets to design inside as well; default none), ignore (finding kinds or check
 * ids not counted as failures, e.g. ["noise"]: say why where you use it), keep (keep the models)}.
 * -> {designs, critiques, failures: [string], languageDistance: {min, mean}, ms}
 */
export function testFamily(engine, id, opts = {}) {
  const A = getArchetype(id);
  const t0 = Date.now();
  const [s0, s1] = Array.isArray(opts.seeds) ? opts.seeds : [1, opts.seeds ?? 10];
  const classes = opts.classes ?? A.classes;
  const languages = opts.languages ?? LANGUAGE_IDS;
  const minLanguage = opts.minLanguage ?? 0.01;
  const failures = [];
  let designs = 0, critiques = 0;
  const langDist = [];
  const projects = [null, ...(opts.presets || []).map((p) => {
    const n = `tf_${p}`;
    if (!engine.projects.has(n)) engine.run('project_create', { name: n, style: p });
    return n;
  })];
  for (let s = s0; s <= s1; s++) for (const project of projects) {
    const descs = [];
    for (const language of languages) {
      const name = `tf_${id}_${project ? `${project}_` : ''}${language}_${s}`;
      try { engine.run('asset_design', { name, archetype: id, choices: { ...(opts.choices || {}), language }, seed: s, replace: true, ...(project ? { project } : {}) }); designs++; }
      catch (e) { failures.push(`${name}: design failed: ${e.message}`); continue; }
      const m = engine.models.get(name);
      // 1. critique in every class (in a styled project the style check runs too)
      for (const cls of classes) {
        const c = engine.run('asset_critique', { name, class: cls, budget_ms: 8000 }); critiques++;
        const counted = c.issues.filter((i) => i.severity !== 'info' && !(opts.ignore || []).includes(i.measure?.kind ?? i.id)); // (info rides along: an incomplete critique under load is not a finding)
        if (c.verdict !== 'pass' && counted.length) failures.push(`${name} [${cls}] ${c.score} ${c.verdict}: ${counted.map((i) => `${i.measure?.kind ?? i.id}: ${i.message}`).slice(0, 3).join(' | ')}`);
      }
      // 2. the solver's box constraints hold on the built parts
      const rebuilt = rebuildRecipe(m.archetype, name, project ? { name: project, style: styleFor(engine.projects.get(project)) } : null);
      for (const c of builtChecks(rebuilt.report.checks, modelPartBounds(engine, name))) if (!c.ok) failures.push(`${name}: ${c.id} ${c.value} m on the built parts (needs >= ${c.min})`);
      // 3. the recipe rebuilds the same parts
      if (m.archetype.built !== builtHash(rebuilt.def)) failures.push(`${name}: the recipe does not rebuild the same parts`);
      descs.push({ language, d: project ? null : modelDescriptor(engine, name), name });
    }
    // 4. the languages change the form (not only colour and the name)
    if (!project) for (let i = 0; i < descs.length; i++) for (let j = i + 1; j < descs.length; j++) {
      const r = designDistance(descs[i].d, descs[j].d), d = (WEIGHTS.silhouette * r.silhouette + WEIGHTS.mass * r.mass) / (WEIGHTS.silhouette + WEIGHTS.mass);
      langDist.push(d);
      if (d < minLanguage) failures.push(`${id} seed ${s}: ${descs[i].language} and ${descs[j].language} read the same in shape (distance ${d.toFixed(3)} < ${minLanguage}): the language shapes housing() / shell() (section corners, rake, plan taper, crown, panel breaks), column() and sweep() (section corners), round() (facets), block() / plate() / oval() (bevel width and segments) and join(); build the big forms with those (F.part passthrough keeps only the bevel)`);
    }
    if (!opts.keep) for (const x of descs) engine.run('model_delete', { name: x.name });
  }
  const mean = langDist.length ? langDist.reduce((a, b) => a + b, 0) / langDist.length : 0;
  return { designs, critiques, failures, languageDistance: { min: langDist.length ? Math.min(...langDist) : 0, mean }, ms: Date.now() - t0 };
}
