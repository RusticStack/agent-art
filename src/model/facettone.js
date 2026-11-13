// Per-facet tone (RL1): the hand-shaded facet look, where neighbouring flat facets differ a little in value even under
// one light. A model field facet_tone: 0..0.6 (X5: was 0..0.3) | {amount, seed?, normal?:0..1} gives every flat facet (a face whose
// vertices are its own) a grey multiplier in vertex colour (glTF COLOR_0, which three.js multiplies into the base
// colour): 1 + amount x (a seeded per-facet value, and a share by the facet's normal so facets facing up read a
// touch lighter than those facing down). Smooth faces (shared vertices) stay 1, so sleek surfaces never band.
// Deterministic: the same mesh and seed give the same bytes. A baked per-vertex AO already there is multiplied.
import { hash3 } from '../util.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/** facet_tone -> {amount, seed, normal} or null (0 / absent). Errors say the fix. */
export function normFacetTone(v) {
  if (v === undefined || v === null || v === false || v === 0) return null;
  const o = typeof v === 'number' ? { amount: v } : v;
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('facet_tone must be 0..0.6 (0.08 = subtle, 0.3 = strong, 0.6 = hard-lit faceted metal) or {amount, seed?, normal?:0..1}');
  for (const k of Object.keys(o)) if (!['amount', 'seed', 'normal'].includes(k)) throw new Error(`facet_tone.${k} is not a field (amount, seed, normal)`);
  const amount = Number(o.amount ?? 0.08);
  if (!Number.isFinite(amount) || amount < 0 || amount > 0.6) throw new Error(`facet_tone.amount must be 0..0.6 (0.08 = subtle, 0.3 = strong, 0.6 = hard-lit faceted metal), got ${JSON.stringify(o.amount)}`);
  const normal = Number(o.normal ?? 0.4);
  if (!Number.isFinite(normal) || normal < 0 || normal > 1) throw new Error(`facet_tone.normal must be 0..1 (the share that follows the facet's direction), got ${JSON.stringify(o.normal)}`);
  return amount ? { amount, seed: Math.round(Number(o.seed ?? 1)) || 1, normal } : null;
}

/**
 * Write the tone into g.ao (per vertex) of every face group. -> {facets, smooth, min, max} (what was toned).
 * @param {import('./mesh.js').Mesh} mesh @param {{amount:number, seed:number, normal:number}} t
 */
export function applyFacetTone(mesh, t0) {
  let facets = 0, smooth = 0, lo = Infinity, hi = -Infinity, fi = 0;
  for (const g of mesh.groups.values()) {
    if (g.overlay || !g.faces || g.facetToned) continue;   // a group object shared with an already toned mesh keeps its tone
    const vc = g.pos.length / 3, uses = new Uint16Array(vc);
    for (const f of g.faces) { const seen = new Set(); for (let k = f.i; k < f.i + f.ic; k++) { const v = g.idx[k]; if (!seen.has(v)) { seen.add(v); uses[v] = Math.min(65535, uses[v] + 1); } } }
    const ao = g.ao ? Array.from(g.ao) : new Array(vc).fill(1);
    for (const f of g.faces) {
      fi++;
      const t = f.ftone ?? t0;   // FM2: a form mass or face may carry its own facet_tone
      if (!t && f.tstep === undefined) continue;   // X8: a traced facet's own tone step
      let own = true;
      for (let k = f.i; k < f.i + f.ic && own; k++) if (uses[g.idx[k]] > 1) own = false;
      if (!own) { smooth++; continue; }
      const n = f.n || [0, 1, 0];
      // a facet's own value (seeded by its centre so the same facet keeps it after unrelated edits) + its direction
      let cx = 0, cy = 0, cz = 0, m = 0;
      for (let k = f.i; k < f.i + f.ic; k++) { const v = g.idx[k]; cx += g.pos[v * 3]; cy += g.pos[v * 3 + 1]; cz += g.pos[v * 3 + 2]; m++; }
      const r = !t ? 0 : hash3(Math.round((cx / m) * 7.31), Math.round((cy / m) * 5.17) + Math.round(n[0] * 97), Math.round((cz / m) * 3.71) + t.seed * 131 + Math.round(n[2] * 53)) * 2 - 1;
      const dir = 0.6 * n[1] + 0.25 * n[0] - 0.15 * n[2];
      const k = f.tstep !== undefined ? clamp(1 + f.tstep, 0.3, 1.7) : clamp(1 + t.amount * ((1 - t.normal) * r + t.normal * dir), 0.3, 1.7); // X5: 0.3..1.7 so amount 0.6 steps like hard-lit metal (0.3 stays inside the old 0.5..1.5)
      lo = Math.min(lo, k); hi = Math.max(hi, k); facets++;
      for (let q = f.i; q < f.i + f.ic; q++) { const v = g.idx[q]; ao[v] = (g.ao ? g.ao[v] : 1) * k; }
    }
    g.facetToned = true;
    g.ao = ao;   // every face group carries it (a merged primitive keeps COLOR_0 only when all its groups have it)
  }
  return { facets, smooth, ...(facets ? { min: +lo.toFixed(3), max: +hi.toFixed(3) } : {}), faces: fi };
}
