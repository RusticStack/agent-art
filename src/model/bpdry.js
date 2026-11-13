// X10 item 6: the store path runs what build_layers would run (the layer parts of every view, and the strict option
// checks of the part builders that have them), so a blueprint the build would refuse is refused at store, with the
// real cause and every problem at once.
import { normBlueprint, layerParts } from './blueprint.js';
import { sweepOptionProblem } from './registry.js';

const STRICT = { tube: sweepOptionProblem, sweep: sweepOptionProblem };
/** Problems build_layers would hit on bp (already valid by validate()). -> [messages] */
export function dryLayerProblems(bp) {
  // a figure is built by the figure op (its own materials and pieces), not by build_layers
  if (!bp || bp.figure !== undefined) return [];
  let N;
  try { N = normBlueprint(bp); } catch { return []; }
  const out = [];
  for (const v of Object.keys(N.views ?? {})) {
    let parts;
    try { parts = layerParts(N, v, N.materials ?? {}).parts; } catch (e) { out.push(`${v}: ${e.message} (build_layers stops here)`); continue; }
    for (const q of parts) {
      const f = q && STRICT[q.type];
      const m = f ? f(q) : null;
      if (m) out.push(`${v} "${String(q.id ?? q.tag ?? q.type)}": ${m} (the build refuses it)`);
    }
  }
  return out;
}

/** Warnings for options that build but do nothing: edge_highlight on a rod or stack (round, no bevel faces). */
export function noEffectWarnings(bp) {
  const out = [];
  for (const [v, body] of Object.entries(bp?.views ?? {})) {
    const L = Array.isArray(body) ? body : body?.paths;
    if (!Array.isArray(L)) continue;
    for (const p of L) if (p && p.edge_highlight && (p.rod || p.stack)) out.push(`${v} "${p.id}": edge_highlight lights bevel faces; a ${p.rod ? 'rod' : 'stack'} is round and has none, so it does nothing there`);
  }
  return out;
}
