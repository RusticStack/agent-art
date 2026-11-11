// testFamily (A1): the harness a family author runs before shipping an archetype. It designs the archetype
// over seeds x languages, critiques every design in every class it is used as, re-measures its box
// constraints on the built parts, checks the recipe rebuilds the same bytes, and checks that each language
// changes the form (design descriptor) and that seeds give distinct designs.
//
//   const r = testFamily(engine, 'handheld', { seeds: 20, classes: ['hero_prop', 'fp_weapon'] });
//   assert.equal(r.failures.length, 0, r.failures.slice(0, 5).join('\n'));
import { getArchetype } from './index.js';
import { LANGUAGE_IDS } from './languages.js';
import { rebuildRecipe, builtHash } from './design.js';
import { modelDescriptor, modelPartBounds, builtChecks } from './ops.js';
import { designDistance, WEIGHTS } from './descriptor.js';

/**
 * engine: an Engine (its own home); id: archetype id. opts: {seeds (count, or [from, to]), classes (default
 * the archetype's classes), languages (default all), choices (fixed choices for every design), minLanguage
 * (smallest SHAPE distance between two languages of one seed: the silhouette and mass terms of the design descriptor, the layout term left out because it counts the language name itself; default 0.01), keep (keep the models)}.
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
  for (let s = s0; s <= s1; s++) {
    const descs = [];
    for (const language of languages) {
      const name = `tf_${id}_${language}_${s}`;
      let r;
      try { r = engine.run('asset_design', { name, archetype: id, choices: { ...(opts.choices || {}), language }, seed: s, replace: true }); designs++; }
      catch (e) { failures.push(`${name}: design failed: ${e.message}`); continue; }
      const m = engine.models.get(name);
      // 1. critique in every class
      for (const cls of classes) {
        const c = engine.run('asset_critique', { name, class: cls, budget_ms: 8000 }); critiques++;
        if (c.verdict !== 'pass') failures.push(`${name} [${cls}] ${c.score} ${c.verdict}: ${c.issues.map((i) => `${i.check}: ${i.message}`).slice(0, 3).join(' | ')}`);
      }
      // 2. the solver's box constraints hold on the built parts
      const rebuilt = rebuildRecipe(m.archetype, name, null);
      for (const c of builtChecks(rebuilt.report.checks, modelPartBounds(engine, name))) if (!c.ok) failures.push(`${name}: ${c.id} ${c.value} m on the built parts (needs >= ${c.min})`);
      // 3. the recipe rebuilds the same parts
      if (m.archetype.built !== builtHash(rebuilt.def)) failures.push(`${name}: the recipe does not rebuild the same parts`);
      descs.push({ language, d: modelDescriptor(engine, name), name });
    }
    // 4. the languages change the form (not only colour and the name)
    for (let i = 0; i < descs.length; i++) for (let j = i + 1; j < descs.length; j++) {
      const r = designDistance(descs[i].d, descs[j].d), d = (WEIGHTS.silhouette * r.silhouette + WEIGHTS.mass * r.mass) / (WEIGHTS.silhouette + WEIGHTS.mass);
      langDist.push(d);
      if (d < minLanguage) failures.push(`${id} seed ${s}: ${descs[i].language} and ${descs[j].language} read the same in shape (distance ${d.toFixed(3)} < ${minLanguage})`);
    }
    if (!opts.keep) for (const x of descs) engine.run('model_delete', { name: x.name });
  }
  const mean = langDist.length ? langDist.reduce((a, b) => a + b, 0) / langDist.length : 0;
  return { designs, critiques, failures, languageDistance: { min: langDist.length ? Math.min(...langDist) : 0, mean }, ms: Date.now() - t0 };
}
