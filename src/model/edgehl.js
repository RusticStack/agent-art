// X6: edge_highlight on a bevelled part: the bevel (chamfer) faces take a brighter tone of the part's colour, so a
// dark part shows the long light streaks along its chamfers that hand-shaded hard-surface art has, in flat-faceted
// style too (no texture, no lighting trick: the chamfer faces are moved to their own colour group, and the part's
// material, metal and roughness, applies to both). edge_highlight: 0..1 (0.35 = a clear rim) | {amount, color?, taper?}.
// Y7: the highlight tapers toward the ends of each run of bevel faces (two tone steps over taper x the run's length, at
// most 6 bevel widths; taper:0 = one hard tone as before), and the highlight groups carry a material flag (glTF material
// extras.edge_highlight {amount}) so a renderer can light them apart from a plain chamfer (the runtime's broad softbox).
import { Mesh } from './mesh.js';

/** edge_highlight -> {amount, color|null, taper} | null. Errors say the fix. */
export function normEdgeHighlight(v, defTaper = 0.3) {
  if (v === undefined || v === null || v === false || v === 0) return null;
  const o = typeof v === 'number' ? { amount: v } : v === true ? { amount: 0.35 } : v;
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('edge_highlight must be 0..1 (0.35 = a clear rim on the bevels) or {amount, color?:"#rrggbb", taper?:0..0.5}');
  const amount = Number(o.amount ?? 0.35);
  if (!(amount >= 0 && amount <= 1)) throw new Error(`edge_highlight amount must be 0..1, got ${JSON.stringify(o.amount)}`);
  if (o.color !== undefined && !/^#[0-9a-f]{6}$/i.test(String(o.color))) throw new Error('edge_highlight color must be "#rrggbb"');
  const taper = Number(o.taper ?? defTaper);
  if (!(taper >= 0 && taper <= 0.5)) throw new Error(`edge_highlight taper must be 0..0.5 (the share of a run that fades at each end; 0 = one hard tone), got ${JSON.stringify(o.taper)}`);
  return amount ? { amount, color: o.color ?? null, taper } : null;
}
/** The highlight tone of a base colour: toward white by amount x 0.55, a touch warm. */
export function highlightOf(hex, amount) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), k = amount * 0.55, warm = [1.0, 0.97, 0.9];
  return `#${c.map((v, i) => Math.round(Math.min(255, v + (255 * warm[i] - v) * k)).toString(16).padStart(2, '0')).join('')}`;
}
const mixHex = (a, b, t) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('')}`;
const STEPS = [1 / 3, 2 / 3];
const qk = (g, s) => `${Math.round(g.pos[s * 3] * 1e5)},${Math.round(g.pos[s * 3 + 1] * 1e5)},${Math.round(g.pos[s * 3 + 2] * 1e5)}`;
const vtx = (g, s) => [g.pos[s * 3], g.pos[s * 3 + 1], g.pos[s * 3 + 2]];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** A bevel quad's run: its long axis and two short ends, or null (a triangle, a squarish corner face). */
function runOf(g, f) {
  if (f.vc !== 4 || f.ic !== 6) return null;
  const P = [0, 1, 2, 3].map((q) => vtx(g, f.v + q)), e01 = (dist(P[0], P[1]) + dist(P[2], P[3])) / 2, e12 = (dist(P[1], P[2]) + dist(P[3], P[0])) / 2;
  const r = e01 >= e12 ? 0 : 1, L = Math.max(e01, e12), W = Math.min(e01, e12);
  if (!(W > 1e-9) || L < W * 1.5) return null;
  // corners in run order: a0 -> b0 along one long edge, a1 -> b1 along the other; (a0, a1) and (b0, b1) are the short ends
  const [a0, b0, b1, a1] = [0, 1, 2, 3].map((q) => f.v + ((q + r) % 4));
  const A = vtx(g, a0), B = vtx(g, b0), d = dist(A, B) || 1, dir = [(B[0] - A[0]) / d, (B[1] - A[1]) / d, (B[2] - A[2]) / d];
  const end = (p, q) => [qk(g, p), qk(g, q)].sort().join('|');
  return { a0, b0, b1, a1, L, W, dir, ka: end(a0, a1), kb: end(b0, b1) };
}
/**
 * Move the bevel faces (tagged edge by the builders) of a part mesh into a group of the highlight colour.
 * Y7: a run of bevel faces fades to the part's tone over its two ends (where no bevel face carries on in the same
 * direction): two tone steps, each its own colour group; highlight faces are tagged hl (the amount they show).
 * -> number of faces moved (0 when the part has no bevel faces or no plain colour).
 */
export function applyEdgeHighlight(m, spec, color, ctx, smooth = true) {
  const h = normEdgeHighlight(spec, smooth ? 0.3 : 0);   // style pixel keeps the one hard tone unless taper is given
  if (!h || typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return 0;
  const full = h.color ?? highlightOf(color, h.amount);
  const texOf = (s) => ctx.tex(s >= 1 ? full : mixHex(color, full, s));
  // which short ends of a run carry on into another bevel face running the same way
  const runs = new Map(), ends = new Map();
  if (h.taper > 0) for (const g of m.groups.values()) {
    if (g.overlay || !g.faces) continue;
    for (const f of g.faces) if (f.edge || f.rim) { const r = runOf(g, f); if (r) { runs.set(f, r); for (const k of [r.ka, r.kb]) (ends.get(k) ?? ends.set(k, []).get(k)).push(r); } }
  }
  const carries = (r, k) => (ends.get(k) || []).some((o) => o !== r && Math.abs(o.dir[0] * r.dir[0] + o.dir[1] * r.dir[1] + o.dir[2] * r.dir[2]) > 0.7);
  const out = new Mesh();
  let moved = 0;
  for (const [key, g] of m.groups) {
    if (g.overlay || !g.faces || !g.faces.some((f) => f.edge || f.rim)) { out.groups.set(key, g); continue; }
    const copy = (f, tex, extra) => {
      const tg = out.group(tex), base = tg.pos.length / 3, i0 = tg.idx.length;
      for (let q = 0; q < f.vc; q++) { const s = f.v + q; tg.pos.push(g.pos[s * 3], g.pos[s * 3 + 1], g.pos[s * 3 + 2]); tg.nrm.push(g.nrm[s * 3], g.nrm[s * 3 + 1], g.nrm[s * 3 + 2]); tg.uv.push(g.uv[s * 2], g.uv[s * 2 + 1]); }
      for (let q = 0; q < f.ic; q++) tg.idx.push(g.idx[f.i + q] - f.v + base);
      tg.faces.push({ ...f, n: f.n.slice(), v: base, i: i0, ic: f.ic, ...extra });
    };
    // one slice of a run between t0 and t1 (0 = the a end, 1 = the b end), in the tone of step s
    const slice = (f, r, t0, t1, s) => {
      const tg = out.group(texOf(s)), base = tg.pos.length / 3, i0 = tg.idx.length;
      const at = (p, q, t) => { for (let c = 0; c < 3; c++) { tg.pos.push(g.pos[p * 3 + c] * (1 - t) + g.pos[q * 3 + c] * t); tg.nrm.push(g.nrm[p * 3 + c] * (1 - t) + g.nrm[q * 3 + c] * t); } for (let c = 0; c < 2; c++) tg.uv.push(g.uv[p * 2 + c] * (1 - t) + g.uv[q * 2 + c] * t); };
      at(r.a0, r.b0, t0); at(r.a0, r.b0, t1); at(r.a1, r.b1, t1); at(r.a1, r.b1, t0);
      tg.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      tg.faces.push({ ...f, n: f.n.slice(), v: base, vc: 4, i: i0, ic: 6, hl: +(h.amount * s).toFixed(4) });
    };
    for (const f of g.faces) {
      if (!(f.edge || f.rim)) { copy(f, g.tex); continue; }
      moved++;
      const r = runs.get(f), ta = r && !carries(r, r.ka), tb = r && !carries(r, r.kb);
      if (!r || (!ta && !tb)) { copy(f, texOf(1), { hl: h.amount }); continue; }
      const t = Math.min(h.taper, (6 * r.W) / r.L), parts = [];
      let lo = 0, hi = 1;
      if (ta) { parts.push([0, t / 2, STEPS[0]], [t / 2, t, STEPS[1]]); lo = t; }
      parts.push(null);
      if (tb) { parts.push([1 - t, 1 - t / 2, STEPS[1]], [1 - t / 2, 1, STEPS[0]]); hi = 1 - t; }
      for (const p of parts) if (p) slice(f, r, p[0], p[1], p[2]); else slice(f, r, lo, hi, 1);
    }
  }
  if (moved) m.groups = out.groups;
  return moved;
}
/**
 * After the part's material and surface are applied: the groups of highlight faces (hl) are re-keyed onto a flagged
 * variant of their texture (edgeHighlight = the amount shown), which the glb writer puts into the material's extras.
 */
export function flagEdgeHighlight(m, ctx) {
  let any = false;
  for (const g of m.groups.values()) if (!g.overlay && g.faces && g.faces.some((f) => f.hl)) { any = true; break; }
  if (!any) return m;
  const cache = ctx.matCache || (ctx.matCache = new Map());
  const out = new Mesh();
  for (const [key, g] of m.groups) {
    if (g.overlay || !g.faces || !g.faces.some((f) => f.hl)) { out.groups.set(key, g); continue; }
    for (const f of g.faces) {
      let tex = g.tex;
      if (f.hl) {
        const k = `${g.tex.key}|eh:${f.hl}`;
        if (!cache.has(k)) cache.set(k, { ...g.tex, key: k, name: `${g.tex.name || g.tex.key}_eh`, imageKey: g.tex.imageKey ?? g.tex.key, edgeHighlight: f.hl });
        tex = cache.get(k);
      }
      const tg = out.group(tex), base = tg.pos.length / 3, i0 = tg.idx.length;
      for (let q = 0; q < f.vc; q++) { const s = f.v + q; tg.pos.push(g.pos[s * 3], g.pos[s * 3 + 1], g.pos[s * 3 + 2]); tg.nrm.push(g.nrm[s * 3], g.nrm[s * 3 + 1], g.nrm[s * 3 + 2]); tg.uv.push(g.uv[s * 2], g.uv[s * 2 + 1]); }
      for (let q = 0; q < f.ic; q++) tg.idx.push(g.idx[f.i + q] - f.v + base);
      tg.faces.push({ ...f, n: f.n.slice(), v: base, i: i0, ic: f.ic });
    }
  }
  m.groups = out.groups;
  return m;
}
