// art_asset engine ops (mounted into MODEL_OPS by modelops.js, which passes its model store
// helpers). Adding an action: its spec in actions/<name>.js + one line in index.js, and its op here.
import { runCritique } from './critique/index.js';
// the registry marks the read-only ops (asset_critique) in activity.js READ_ONLY when the engine loads
import './index.js';

/**
 * Build for the critique: no UV atlas (geometry only), GPU-instanced greebles merged into the mesh
 * with their faces tagged by the part that made them.
 */
export function critiqueBuild(I, engine, def) {
  const built = I.build(engine, def, { noUnwrap: true, keepGpu: true });
  if (!built.gpu) return built;
  const mesh = built.mesh.clone();
  for (const it of built.gpu) for (const M of it.mats) { const c = it.mesh.clone().transform(M); for (const { f } of c.faces) f.pi = it.part; mesh.add(c); }
  return { ...built, mesh, gpu: undefined };
}

/** I: {getModel(engine, name), build(engine, def, opts)} from modelops.js. */
export function assetOps(I) {
  return {
    /** art_asset critique {name, checks?, full?, style?, class?, max_triangles?, budget_ms?} */
    asset_critique(a) {
      if (a.style !== undefined && a.style !== 'pixel' && a.style !== 'smooth') throw new Error('critique: style must be "pixel" or "smooth" (judge the model as that style)');
      const def = I.getModel(this, a.name);
      return runCritique(def, critiqueBuild(I, this, def), a);
    },
  };
}
