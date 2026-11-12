// art_asset engine ops (mounted into MODEL_OPS by modelops.js, which passes its model store
// helpers). Adding an action: its spec in actions/<name>.js + one line in index.js, and its op here.
import { runCritique } from './critique/index.js';
import { toInternal } from '../model/style.js';
import { isScene, SCENE_INTENTS } from '../scene/expand.js';
import { projectOf, resolveDef, noteCritique } from '../projectstyle.js';
import { STYLE_KINDS } from './critique/checks/style.js';
import { archetypeOps } from '../archetype/ops.js';
import { dressOps } from '../scene/dressops.js';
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

/** art_asset allow {name, kinds:[style finding kinds] | null}: kept on the model as critique.allow.style. */
function allowStyle(I, engine, def, a, source) {
  if (a.floating !== undefined) throw new Error('allow: give floating and kinds in two calls (each reply says how to take it back)');
  if (a.kinds !== null && !(Array.isArray(a.kinds) && a.kinds.every((s) => typeof s === 'string'))) throw new Error(`allow: kinds must be a list of style finding kinds (${STYLE_KINDS.join(', ')}) or null to clear`);
  const bad = (a.kinds || []).filter((s) => !STYLE_KINDS.includes(s));
  if (bad.length) throw new Error(`allow: no style finding kind ${bad.map((s) => JSON.stringify(s)).join(', ')} (kinds: ${STYLE_KINDS.join(', ')})`);
  const next = { ...def };
  const allow = { ...(def.critique?.allow || {}) };
  // (in STYLE_KINDS order: the same kinds in any order store the same definition)
  if (a.kinds === null || !a.kinds.length) delete allow.style; else allow.style = STYLE_KINDS.filter((k) => a.kinds.includes(k));
  if (Object.keys(allow).length) next.critique = { ...(def.critique || {}), allow }; else delete next.critique;
  I.saveModel(engine, next, source, 'critique allow');
  const before = def.critique?.allow?.style ?? null;
  const n = next.critique?.allow?.style?.length || 0;
  const styled = !!projectOf(engine, def);
  return { model: a.name, allow: next.critique?.allow ?? {}, previous: { kinds: before }, next: `${n ? `critique reports the ${n} allowed style kind${n === 1 ? '' : 's'} as info "allowed by the author" (no penalty; every reply lists them)` : 'no style kind is allowed now'}${styled ? '' : ' (the model is in no styled project: the style check does not run on it yet)'}: art_asset {action:"critique", name:${JSON.stringify(a.name)}}. The way back (models keep no undo history): art_asset {action:"allow", name:${JSON.stringify(a.name)}, kinds:${JSON.stringify(before)}}.` };
}

/** I: {getModel(engine, name), build(engine, def, opts), saveModel(engine, def, source, label)} from modelops.js. */
export function assetOps(I) {
  return {
    ...archetypeOps(I), // options / design / vary (A1, src/archetype/)
    ...dressOps(I), // dress (E5, src/scene/dressops.js)
    /** art_asset critique {name, checks?, full?, offset?, part?, style?, class?, max_triangles?, budget_ms?} */
    asset_critique(a) {
      if (a.style !== undefined && a.style !== 'pixel' && a.style !== 'smooth') throw new Error('critique: style must be "pixel" or "smooth" (judge the model as that style)');
      const def = I.getModel(this, a.name);
      // an E1 scene (placements of other models): the place critique (E8, src/scene/critique/), its hard errors stay
      // with art_model check; without the place critique wired (I.placeCritique) the old one-line reply
      if (isScene(def)) {
        if (I.placeCritique) {
          const bad = ['checks', 'full', 'part', 'style', 'class', 'max_triangles', 'budget_ms'].filter((k) => a[k] !== undefined);
          if (bad.length) throw new Error(`critique: ${bad.join(', ')} judge one model; a scene takes name, offset and plan (art_help {topic:"places"})`);
          return I.placeCritique(this, def, a);
        }
        return { model: a.name, style: a.style ?? def.style ?? 'pixel', score: null, scored: false, verdict: 'not_scored', issues: [], checked: [], skipped: [{ id: 'all', why: 'a scene document' }], next: `"${a.name}" is a scene (placements of other models): the critique judges one model, not a scene. Check the scene with art_model {action:"check", name:${JSON.stringify(a.name)}} and critique each placed model by its own name.` };
      }
      if (a.plan !== undefined) throw new Error('critique: plan (the annotated plan image) is for scenes; a model has art_model preview');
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
      // G1: a model in a styled art_project is judged as its project builds it (role colours, the
      // project bevel and texel density), and the style check reads the project style
      const P = projectOf(this, def);
      const idef = toInternal(P ? resolveDef(def, P).def : def);
      const built = critiqueBuild(I, this, idef);
      const build_ms = performance.now() - started_at;
      // progress since the last critique of this model (in memory, this engine only)
      if (!this._critiqueProgress) this._critiqueProgress = new Map();
      const key = `${a.name}|${a.style ?? ''}|${a.class ?? ''}`;
      // fix verification rebuilds candidate definitions in memory (the textures of the first build reused)
      const r = runCritique(idef, built, { ...a, started_at, build_ms, previous: this._critiqueProgress.get(key), rebuild: (d) => critiqueBuild(I, this, d, built.tex), ...(P ? { projectStyle: P } : {}) });
      if (r.progress && !r.incomplete && a.offset === undefined && a.part === undefined) this._critiqueProgress.set(key, r.progress);
      // F2: a structure with walk areas (a plaza, a terrace built as one model) is also a place: say how to get the place critique
      if (idef.class === 'structure' && typeof r.next === 'string' && (built.markers || []).some((k) => k.kind === 'walk' && (k.data?.kind ?? 'walk') !== 'seat') && a.offset === undefined && a.part === undefined) {
        r.place = `art_model {action:"update", name:${JSON.stringify(a.name)}, scene:{intent:"plaza"}} makes this a scene: art_asset critique then judges it as a place (floor use, planting, seating, lights, landmarks); intents: ${SCENE_INTENTS.join(', ')}`;
        r.next = `${r.next} It has walk areas, so judge it as a place too: ${r.place}.`;
      }
      // the project set review (art_project review) lists models not critiqued since their last change
      if (P && !r.incomplete && a.offset === undefined && a.part === undefined && a.checks === undefined) noteCritique(this, def, r);
      return r;
    },
    /** art_asset allow {name, floating: [part names] | null}: kept on the model as critique.allow. */
    asset_allow(a, source) {
      const def = I.getModel(this, a.name);
      // G1: style finding kinds the author keeps on purpose (critique.allow.style)
      if (a.kinds !== undefined) return allowStyle(I, this, def, a, source);
      if (a.floating === undefined) throw new Error(`allow needs floating:[part names] (parts meant to float) or kinds:[style finding kinds] (kept on purpose: ${STYLE_KINDS.join(', ')}); null clears either`);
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
