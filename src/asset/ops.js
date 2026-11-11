// art_asset engine ops (mounted into MODEL_OPS by modelops.js, which passes its model store
// helpers). Adding an action: its spec in actions/<name>.js + one line in index.js, and its op here.
import { runCritique } from './critique/index.js';
import { toInternal } from '../model/style.js';
import { isScene } from '../scene/expand.js';
import { archetypeOps } from '../archetype/ops.js';
// the registry marks the read-only ops (asset_critique) in activity.js READ_ONLY when the engine loads
import './index.js';

/**
 * Build for the critique: no UV atlas (geometry only), GPU-instanced greebles merged into the mesh
 * with their faces tagged by the part that made them. tex: a texture resolver to reuse.
 */
export function critiqueBuild(I, engine, def, tex) {
  const built = I.build(engine, def, { noUnwrap: true, keepGpu: true, ...(tex ? { tex } : {}) });
  if (!built.gpu) return built;
  const mesh = built.mesh.clone();
  for (const it of built.gpu) for (const M of it.mats) { const c = it.mesh.clone().transform(M); for (const { f } of c.faces) f.pi = it.part; mesh.add(c); }
  return { ...built, mesh, gpu: undefined };
}

/** I: {getModel(engine, name), build(engine, def, opts), saveModel(engine, def, source, label)} from modelops.js. */
export function assetOps(I) {
  return {
    ...archetypeOps(I), // options / design / vary (A1, src/archetype/)
    /** art_asset critique {name, checks?, full?, offset?, part?, style?, class?, max_triangles?, budget_ms?} */
    asset_critique(a) {
      if (a.style !== undefined && a.style !== 'pixel' && a.style !== 'smooth') throw new Error('critique: style must be "pixel" or "smooth" (judge the model as that style)');
      const def = I.getModel(this, a.name);
      // an E1 scene (placements of other models) is not critiqued here: no build, one line saying so
      // (scene critique proper is a later package; the scene's own checks are art_model check)
      if (isScene(def)) return { model: a.name, style: a.style ?? def.style ?? 'pixel', score: null, scored: false, verdict: 'not_scored', issues: [], checked: [], skipped: [{ id: 'all', why: 'a scene document' }], next: `"${a.name}" is a scene (placements of other models): the critique judges one model, not a scene. Check the scene with art_model {action:"check", name:${JSON.stringify(a.name)}} and critique each placed model by its own name.` };
      if (a.offset !== undefined && !(Number.isInteger(Number(a.offset)) && Number(a.offset) >= 0)) throw new Error('critique: offset must be a whole number >= 0 (the issue to start the page at)');
      if (a.part !== undefined && a.part !== null) {
        const names = (def.parts || []).map((p, i) => (p && p.name !== undefined ? String(p.name) : String(i)));
        // assembly parts read "<assembly>/<type>#<i>"
        if (!names.includes(String(a.part)) && !String(a.part).includes('/')) throw new Error(`critique: no part ${JSON.stringify(a.part)} in ${JSON.stringify(a.name)} (parts: ${names.slice(0, 30).join(', ')}${names.length > 30 ? ', ...' : ''})`);
      }
      const started_at = performance.now();
      // a smooth model (metres) is critiqued in its internal units (32 per metre, P0.1 toInternal): the
      // geometry, every patch and every verification rebuild share one unit; the reply and the fix
      // calls are turned back into metres (spec.out, fixes.js setCmd)
      const idef = toInternal(def);
      const built = critiqueBuild(I, this, idef);
      const build_ms = performance.now() - started_at;
      // progress since the last critique of this model (in memory, this engine only)
      if (!this._critiqueProgress) this._critiqueProgress = new Map();
      const key = `${a.name}|${a.style ?? ''}|${a.class ?? ''}`;
      // fix verification rebuilds candidate definitions in memory (the textures of the first build reused)
      const r = runCritique(idef, built, { ...a, started_at, build_ms, previous: this._critiqueProgress.get(key), rebuild: (d) => critiqueBuild(I, this, d, built.tex) });
      if (r.progress && !r.incomplete && a.offset === undefined && a.part === undefined) this._critiqueProgress.set(key, r.progress);
      return r;
    },
    /** art_asset allow {name, floating: [part names] | null}: kept on the model as critique.allow. */
    asset_allow(a, source) {
      const def = I.getModel(this, a.name);
      if (a.floating !== null && !(Array.isArray(a.floating) && a.floating.every((s) => typeof s === 'string'))) throw new Error('allow: floating must be a list of part names (or null to clear)');
      const names = (def.parts || []).map((p, i) => (p && p.name !== undefined ? String(p.name) : String(i)));
      const bad = (a.floating || []).filter((s) => !names.includes(s));
      if (bad.length) throw new Error(`allow: no part ${bad.map((s) => JSON.stringify(s)).join(', ')} in ${JSON.stringify(a.name)} (parts: ${names.slice(0, 30).join(', ')}${names.length > 30 ? ', ...' : ''})`);
      const next = { ...def };
      const allow = { ...(def.critique?.allow || {}) };
      if (a.floating === null || !a.floating.length) delete allow.floating; else allow.floating = [...new Set(a.floating)];
      if (Object.keys(allow).length) next.critique = { ...(def.critique || {}), allow }; else delete next.critique;
      I.saveModel(this, next, source, 'critique allow');
      // models keep no undo history: the reply says the way back (the list before, or null)
      const before = def.critique?.allow?.floating ?? null;
      const back = `art_asset {action:"allow", name:${JSON.stringify(a.name)}, floating:${JSON.stringify(before)}}`;
      const n = next.critique?.allow?.floating?.length || 0;
      return { model: a.name, allow: next.critique?.allow ?? {}, previous: { floating: before }, next: `${n ? `critique reports ${n} part${n === 1 ? '' : 's'} as allowed by the author (info, no penalty; every reply lists them, and allowing more than 25% of the parts or triangles is a warning)` : 'no part is allowed to float now'}: art_asset {action:"critique", name:${JSON.stringify(a.name)}}. The way back (models keep no undo history): ${back}${before ? '; floating:null clears every allow' : ''}.` };
    },
  };
}
