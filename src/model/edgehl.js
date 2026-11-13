// X6: edge_highlight on a bevelled part: the bevel (chamfer) faces take a brighter tone of the part's colour, so a
// dark part shows the long light streaks along its chamfers that hand-shaded hard-surface art has, in flat-faceted
// style too (no texture, no lighting trick: the chamfer faces are moved to their own colour group, and the part's
// material, metal and roughness, applies to both). edge_highlight: 0..1 (0.35 = a clear rim) | {amount, color?}.
import { Mesh } from './mesh.js';

/** edge_highlight -> {amount, color|null} | null. Errors say the fix. */
export function normEdgeHighlight(v) {
  if (v === undefined || v === null || v === false || v === 0) return null;
  const o = typeof v === 'number' ? { amount: v } : v === true ? { amount: 0.35 } : v;
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('edge_highlight must be 0..1 (0.35 = a clear rim on the bevels) or {amount, color?:"#rrggbb"}');
  const amount = Number(o.amount ?? 0.35);
  if (!(amount >= 0 && amount <= 1)) throw new Error(`edge_highlight amount must be 0..1, got ${JSON.stringify(o.amount)}`);
  if (o.color !== undefined && !/^#[0-9a-f]{6}$/i.test(String(o.color))) throw new Error('edge_highlight color must be "#rrggbb"');
  return amount ? { amount, color: o.color ?? null } : null;
}
/** The highlight tone of a base colour: toward white by amount x 0.55, a touch warm. */
export function highlightOf(hex, amount) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), k = amount * 0.55, warm = [1.0, 0.97, 0.9];
  return `#${c.map((v, i) => Math.round(Math.min(255, v + (255 * warm[i] - v) * k)).toString(16).padStart(2, '0')).join('')}`;
}
/**
 * Move the bevel faces (tagged edge by the builders) of a part mesh into a group of the highlight colour.
 * -> number of faces moved (0 when the part has no bevel faces or no plain colour).
 */
export function applyEdgeHighlight(m, spec, color, ctx) {
  const h = normEdgeHighlight(spec);
  if (!h || typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return 0;
  const tex = ctx.tex(h.color ?? highlightOf(color, h.amount));
  const out = new Mesh();
  let moved = 0;
  for (const [key, g] of m.groups) {
    if (g.overlay || !g.faces || !g.faces.some((f) => f.edge || f.rim)) { out.groups.set(key, g); continue; }
    for (const f of g.faces) {
      const e = f.edge || f.rim, tg = e ? out.group(tex) : out.group(g.tex), base = tg.pos.length / 3, i0 = tg.idx.length;
      for (let q = 0; q < f.vc; q++) { const s = f.v + q; tg.pos.push(g.pos[s * 3], g.pos[s * 3 + 1], g.pos[s * 3 + 2]); tg.nrm.push(g.nrm[s * 3], g.nrm[s * 3 + 1], g.nrm[s * 3 + 2]); tg.uv.push(g.uv[s * 2], g.uv[s * 2 + 1]); }
      for (let q = 0; q < f.ic; q++) tg.idx.push(g.idx[f.i + q] - f.v + base);
      tg.faces.push({ ...f, n: f.n.slice(), v: base, i: i0, ic: f.ic });
      if (e) moved++;
    }
  }
  if (moved) m.groups = out.groups;
  return moved;
}
