// X8 item 5: sculpt from a side drawing. A mass field sculpt:{outline:[[z,y], ..] (the side view, metres) | path:"<side
// path id>" (copied from the blueprint when stored), width:m | [m per outline point], x?:0, crown?:0.35, chamfer?:m,
// facets?:2, edge_highlight?} builds a closed faceted solid with a real cross-section: flat sides at +-width/2, a rounded (crowned) edge
// all round the outline in `facets` flat steps, so a grip, a butt pad or a stock reads sculpted with designed facets,
// and no point list is written by hand.
import { collapseOffset } from './offsetloop.js';
import { normEdgeHighlight, highlightOf } from './edgehl.js';

const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const r5 = (x) => Math.round(x * 1e5) / 1e5;

/** Inward miter displacement of a CCW 2D loop by d per vertex (miter capped at 3 d). */
function miter(L, d) {
  const N = L.length;
  return L.map((b, i) => {
    const a = L[(i + N - 1) % N], c = L[(i + 1) % N], e0 = [b[0] - a[0], b[1] - a[1]], e1 = [c[0] - b[0], c[1] - b[1]];
    const l0 = Math.hypot(...e0) || 1, l1 = Math.hypot(...e1) || 1, n0 = [-e0[1] / l0, e0[0] / l0], n1 = [-e1[1] / l1, e1[0] / l1];
    const s = 1 + n0[0] * n1[0] + n0[1] * n1[1];
    let mx = s > 1e-6 ? (n0[0] + n1[0]) / s : n0[0], my = s > 1e-6 ? (n0[1] + n1[1]) / s : n0[1];
    const ml = Math.hypot(mx, my); if (ml > 3) { mx *= 3 / ml; my *= 3 / ml; }
    return [mx * d, my * d];
  });
}
const area2 = (L) => { let s = 0; for (let i = 0; i < L.length; i++) { const p = L[i], q = L[(i + 1) % L.length]; s += p[0] * q[1] - q[0] * p[1]; } return s / 2; };

/** Validate a sculpt spec (outline already resolved). -> {L (CCW [z,y]), W (half widths per point), x, crown, c, K} */
export function normSculpt(S, where) {
  const help = `${where} sculpt must be {outline:[[z,y], ..] (the side view in metres) | path:"<side path id>", width:m | [m per point], x?:0, crown?:0..0.9, chamfer?:m, facets?:1..6}`;
  if (!S || typeof S !== 'object' || Array.isArray(S)) throw new Error(help);
  if (S.path !== undefined && S.outline === undefined) throw new Error(`${where} sculpt.path "${S.path}" is read from the blueprint's side view when the form is stored (form {name, form | patch}); no such side path was found there`);
  if (!Array.isArray(S.outline) || S.outline.length < 3 || !S.outline.every((p) => Array.isArray(p) && p.length >= 2 && fin(Number(p[0])) && fin(Number(p[1])))) throw new Error(help);
  let L = S.outline.map((p) => [Number(p[0]), Number(p[1])]);
  const n = L.length;
  let Wd = Array.isArray(S.width) ? S.width.map(Number) : L.map(() => Number(S.width ?? 0.03));
  if (Wd.length !== n || !Wd.every((w) => w > 0)) throw new Error(`${where} sculpt.width must be metres > 0, or one value per outline point (${n} points, ${Wd.length} values)`);
  if (Math.abs(area2(L)) < 1e-9) throw new Error(`${where} sculpt.outline has no area (its points are in a line)`);
  if (area2(L) < 0) { L = L.slice().reverse(); Wd = Wd.slice().reverse(); }
  const crown = Math.max(0, Math.min(0.9, Number(S.crown ?? 0.35)));
  const K = Math.max(1, Math.min(6, Math.round(Number(S.facets ?? 2))));
  const minW = Math.min(...Wd), c = Number(S.chamfer ?? minW * 0.5);
  if (!(c >= 0)) throw new Error(`${where} sculpt.chamfer must be >= 0 metres (how far the rounded edge reaches in from the outline)`);
  const x = Number(S.x ?? 0);
  if (!fin(x)) throw new Error(`${where} sculpt.x must be metres (the centre plane of the width)`);
  return { L, W: Wd.map((w) => w / 2), x, crown, c, K };
}

/** Add the sculpted solid's faces (addPoly) and points (P). -> {faces, points} */
export function genSculpt(M, P, mid, where, addPoly) {
  if (M.sculpt === undefined) return null;
  const { L, W, x, crown, c, K } = normSculpt(M.sculpt, where), n = L.length;
  // layers: k = 0 at the outline (narrow), k = K on the flat side (inset by c); a quarter-ellipse between them
  const layers = [];
  for (let k = 0; k <= K; k++) {
    const th = (Math.PI / 2) * (k / K), s = c * (1 - Math.cos(th)), hx = 1 - crown * (1 - Math.sin(th));
    const D = s > 0 ? collapseOffset(L, s, miter(L, s)) : L.map(() => [0, 0]);
    layers.push({ pts: L.map((p, i) => [p[0] + D[i][0], p[1] + D[i][1]]), hx: W.map((w) => w * hx) });
  }
  let made = 0;
  const ids = layers.map((ly, k) => [1, -1].map((sg) => {
    const out = [];
    ly.pts.forEach((p, i) => {
      const X = [r5(x + sg * ly.hx[i]), r5(p[1]), r5(p[0])];
      const prev = out.length ? P.get(out[out.length - 1]) : null;
      if (prev && Math.hypot(prev[0] - X[0], prev[1] - X[1], prev[2] - X[2]) < 1e-7) { out.push(out[out.length - 1]); return; }
      const id = `${mid}_sc${k}${sg > 0 ? 'r' : 'l'}${i}`; P.set(id, X); made++; out.push(id);
    });
    return out;
  }));
  // INT7: edge_highlight (as on a blueprint path, X6): the rim and crown steps (the chamfer band) take a brighter tone of
  // the mass colour when it is a plain "#hex" (or the given color), else a light-to-dark step up on those faces
  let hl = null;
  try { hl = normEdgeHighlight(M.sculpt.edge_highlight); } catch (err) { throw new Error(`${where} sculpt.${err.message}`); }
  const base = typeof M.material === 'string' && /^#[0-9a-f]{6}$/i.test(M.material) ? M.material : M.material && typeof M.material === 'object' && /^#[0-9a-f]{6}$/i.test(String(M.material.color)) ? M.material.color : null;
  const hcol = hl ? hl.color ?? (base ? highlightOf(base, hl.amount) : null) : null;
  // the rim and crown steps are the designed edge band: wear edges land there (wkind), whatever their crease angles
  const edge = { wkind: 'edge', ...(!hl ? {} : hcol ? { material: M.material && typeof M.material === 'object' ? { ...M.material, color: hcol } : hcol } : { tstep: Math.min(0.45, hl.amount) }) };
  let faces = 0, lit = 0;
  const add = (ring, id, o = {}) => { const clean = ring.filter((v, i) => v !== ring[(i + 1) % ring.length]); if (new Set(clean).size >= 3 && new Set(clean).size === clean.length) { addPoly(clean, { id, ...o }, 'sculpt'); faces++; if (hl && o === edge) lit++; } };
  // the rim all round the outline (between the two sides' outline layers)
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; add([ids[0][0][i], ids[0][0][j], ids[0][1][j], ids[0][1][i]], `${mid}.sc_rim${i}`, edge); }
  // the crowned steps on each side
  for (let k = 0; k < K; k++) for (const s of [0, 1]) for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, A = ids[k][s], B = ids[k + 1][s];
    add(s === 0 ? [A[j], A[i], B[i], B[j]] : [A[i], A[j], B[j], B[i]], `${mid}.sc_${s === 0 ? 'r' : 'l'}${k}_${i}`, edge);
  }
  // the flat sides
  add(ids[K][0].slice().reverse(), `${mid}.sc_side_r`);
  add(ids[K][1].slice(), `${mid}.sc_side_l`);
  return { faces, points: made, ...(hl ? { edge_highlight: `${lit} chamfer faces ${hcol ? `in ${hcol}` : `one tone step up (+${edge.tstep}; give the mass a "#hex" material or edge_highlight.color for a colour)`}` } : {}) };
}
