// Design descriptor (A1): what makes two designs the same DESIGN, whatever their size. Sits beside the
// benchmark's silhouette measure (sameness.js, unchanged), which compares outlines at their own scale.
//
// A design is described by
//   - three silhouettes (front, side, top) after normalising EACH axis of the bounding box to the grid
//     (scale and aspect drop out: the same design at another size or a little stretched draws the same),
//   - where its masses sit: surface area per cell of a 4 x 4 x 4 grid over the normalised box (a heavy
//     nose, a stack of boxes, an open shelf all move it),
//   - its layout signature: the language and the slot choices of its recipe (for repeatable slots the
//     stack, position by position).
// Designs of one archetype share a frame (+z front, y up), so no turning or flipping is needed.
// distance = 0.4 silhouettes + 0.25 masses + 0.35 layout, 0 = the same design, 1 = nothing shared.
import { iou } from './sameness.js';

export const DRES = 32;
const CELLS = 4;
export const WEIGHTS = { silhouette: 0.4, mass: 0.25, layout: 0.35 };

/** Triangles of a built art_model mesh (overlays skipped). */
function trisOf(mesh) {
  const out = [];
  for (const g of mesh.groups.values()) {
    if (g.overlay) continue;
    const t = new Float64Array(g.idx.length * 3);
    for (let i = 0; i < g.idx.length; i++) { const v = g.idx[i] * 3; t[i * 3] = g.pos[v]; t[i * 3 + 1] = g.pos[v + 1]; t[i * 3 + 2] = g.pos[v + 2]; }
    if (t.length) out.push(t);
  }
  return out;
}

/** Descriptor of a triangle soup plus a recipe (or null). -> {front, side, top, mass:Float64Array(64), layout:{..}} */
export function descriptorOf(tris, recipe = null) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const t of tris) for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) { if (t[i + k] < lo[k]) lo[k] = t[i + k]; if (t[i + k] > hi[k]) hi[k] = t[i + k]; }
  const res = DRES, out = { front: new Uint8Array(res * res), side: new Uint8Array(res * res), top: new Uint8Array(res * res), mass: new Float64Array(CELLS ** 3), layout: layoutOf(recipe) };
  if (lo[0] === Infinity) return out;
  const n = (v, k) => (v - lo[k]) / Math.max(1e-9, hi[k] - lo[k]); // 0..1 per axis
  const spec = { front: [0, 1, true], side: [2, 1, true], top: [0, 2, false] };
  let total = 0;
  for (const t of tris) for (let i = 0; i + 8 < t.length; i += 9) {
    const P = [0, 1, 2].map((v) => [n(t[i + v * 3], 0), n(t[i + v * 3 + 1], 1), n(t[i + v * 3 + 2], 2)]);
    for (const [name, [ax, ay, flip]] of Object.entries(spec)) fill(out[name], res, P.map((p) => [p[ax] * (res - 1), flip ? (1 - p[ay]) * (res - 1) : p[ay] * (res - 1)]));
    // area (in the normalised box) at the centroid cell
    const a = [0, 1, 2].map((k) => P[1][k] - P[0][k]), b = [0, 1, 2].map((k) => P[2][k] - P[0][k]);
    const area = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]) / 2;
    const c = [0, 1, 2].map((k) => Math.min(CELLS - 1, Math.floor((P[0][k] + P[1][k] + P[2][k]) / 3 * CELLS)));
    out.mass[(c[0] * CELLS + c[1]) * CELLS + c[2]] += area; total += area;
  }
  if (total > 0) for (let i = 0; i < out.mass.length; i++) out.mass[i] /= total;
  return out;
}
/** Descriptor of a built art_model mesh and its recipe. */
export const descriptorOfMesh = (mesh, recipe = null) => descriptorOf(trisOf(mesh), recipe);

/** Layout signature: language and slot choices (repeatable slots as their stack). */
function layoutOf(recipe) {
  if (!recipe?.resolved?.slots) return null;
  return { id: recipe.id, language: recipe.language, slots: recipe.resolved.slots };
}
function layoutDistance(a, b) {
  if (!a || !b || a.id !== b.id) return null;
  const keys = [...new Set([...Object.keys(a.slots), ...Object.keys(b.slots)])];
  let d = a.language === b.language ? 0 : 1, n = 1;
  for (const k of keys) {
    const x = a.slots[k], y = b.slots[k];
    n++;
    if (Array.isArray(x) || Array.isArray(y)) {
      const X = Array.isArray(x) ? x : [], Y = Array.isArray(y) ? y : [], m = Math.max(X.length, Y.length);
      if (!m) continue;
      let same = 0;
      for (let i = 0; i < Math.min(X.length, Y.length); i++) if (X[i] === Y[i]) same++;
      d += 1 - same / m;
    } else if (x !== y) d += 1;
  }
  return d / n;
}

/** Distance of two designs (0 = the same design, 1 = nothing shared). -> {distance, silhouette, mass, layout} */
export function designDistance(A, B) {
  const views = ['front', 'side', 'top'].map((v) => iou(A[v], B[v]));
  const sil = 1 - (views[0] + views[1] + views[2]) / 3;
  let l1 = 0;
  for (let i = 0; i < A.mass.length; i++) l1 += Math.abs(A.mass[i] - B.mass[i]);
  const mass = Math.min(1, l1 / 2);
  const lay = layoutDistance(A.layout, B.layout);
  const distance = lay === null
    ? (WEIGHTS.silhouette * sil + WEIGHTS.mass * mass) / (WEIGHTS.silhouette + WEIGHTS.mass)
    : WEIGHTS.silhouette * sil + WEIGHTS.mass * mass + WEIGHTS.layout * lay;
  return { distance, silhouette: sil, mass, layout: lay };
}

function fill(img, res, P) {
  const [a, b, c] = P;
  for (const p of P) { const x = Math.round(p[0]), y = Math.round(p[1]); if (x >= 0 && y >= 0 && x < res && y < res) img[y * res + x] = 1; }
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) < 1e-9) { line(img, res, a, b); line(img, res, b, c); return; }
  const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(res - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
  const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(res - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const w0 = ((b[0] - x) * (c[1] - y) - (b[1] - y) * (c[0] - x)) / area;
    const w1 = ((c[0] - x) * (a[1] - y) - (c[1] - y) * (a[0] - x)) / area;
    if (w0 >= -0.02 && w1 >= -0.02 && 1 - w0 - w1 >= -0.02) img[y * res + x] = 1;
  }
}
function line(img, res, p, q) {
  const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1])));
  for (let i = 0; i <= n; i++) { const x = Math.round(p[0] + (q[0] - p[0]) * i / n), y = Math.round(p[1] + (q[1] - p[1]) * i / n); if (x >= 0 && y >= 0 && x < res && y < res) img[y * res + x] = 1; }
}
