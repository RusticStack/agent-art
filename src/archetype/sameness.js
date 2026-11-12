// Silhouette sameness (shared by the 3D benchmark, scripts/bench3d/sameness.mjs, and the archetype engine).
// Moved here from the benchmark unchanged, so the benchmark's numbers stay the same.
//
// A model is turned into three binary silhouettes (front, side, top) on a fixed grid after normalising
// to its bounding box: turned about the vertical axis so its longer horizontal side runs along x, scaled
// uniformly so its longest side spans the grid (proportions stay part of the silhouette) and centred.
// Two models compare by the intersection over union of their silhouettes, averaged over the three views;
// the facing of a model is arbitrary, so the best of the four horizontal flips is taken.
// 1 = the same shape, 0 = nothing shared. Distance = 1 - sameness.

export const GRID = 64;
export const VIEWS = ['front', 'side', 'top'];

/**
 * Silhouettes of a triangle soup. tris: a list of flat arrays (x, y, z per vertex, 9 numbers per triangle,
 * world space). swap: turn a quarter about y (default: when the z extent is the longer horizontal side).
 * -> {front, side, top: Uint8Array(res*res), dims}
 */
export function silhouettesOf(tris, { res = GRID, swap = null } = {}) {
  if (swap === null) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const t of tris) for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) { if (t[i + k] < lo[k]) lo[k] = t[i + k]; if (t[i + k] > hi[k]) hi[k] = t[i + k]; }
    swap = lo[0] !== Infinity && !(hi[0] - lo[0] >= hi[2] - lo[2]);
  }
  const map = (x, y, z) => (swap ? [z, y, -x] : [x, y, z]);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const t of tris) for (let i = 0; i < t.length; i += 3) {
    const p = map(t[i], t[i + 1], t[i + 2]);
    for (let k = 0; k < 3; k++) { if (p[k] < lo[k]) lo[k] = p[k]; if (p[k] > hi[k]) hi[k] = p[k]; }
  }
  const out = { front: new Uint8Array(res * res), side: new Uint8Array(res * res), top: new Uint8Array(res * res), dims: [0, 0, 0] };
  if (lo[0] === Infinity) return out;
  const span = Math.max(1e-9, hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  out.dims = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  const c = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
  const pix = (v, k) => (v - c[k]) / span * (res - 2) + (res - 1) / 2;
  // view axes: front (x, y) with y up, side (z, y), top (x, z)
  const spec = { front: [0, 1], side: [2, 1], top: [0, 2] };
  for (const [name, [ax, ay]] of Object.entries(spec)) {
    const img = out[name];
    const flipY = name !== 'top'; // screen y grows downwards; up is +y in front and side
    for (const t of tris) {
      for (let i = 0; i + 8 < t.length; i += 9) {
        const P = [0, 1, 2].map((v) => { const p = map(t[i + v * 3], t[i + v * 3 + 1], t[i + v * 3 + 2]); const x = pix(p[ax], ax), y = pix(p[ay], ay); return [x, flipY ? res - 1 - y : y]; });
        fill(img, res, P);
      }
    }
  }
  return out;
}

/** Silhouettes of a built art_model mesh (src/model/mesh.js Mesh: groups of pos / idx). */
export function silhouettesOfMesh(mesh, opts = {}) {
  const tris = [];
  for (const g of mesh.groups.values()) {
    if (g.overlay) continue;
    const t = new Float64Array(g.idx.length * 3);
    for (let i = 0; i < g.idx.length; i++) { const v = g.idx[i] * 3; t[i * 3] = g.pos[v]; t[i * 3 + 1] = g.pos[v + 1]; t[i * 3 + 2] = g.pos[v + 2]; }
    if (t.length) tris.push(t);
  }
  return silhouettesOf(tris, opts);
}

function fill(img, res, P) {
  const [a, b, c] = P;
  for (const p of P) { const x = Math.round(p[0]), y = Math.round(p[1]); if (x >= 0 && y >= 0 && x < res && y < res) img[y * res + x] = 1; }
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) < 1e-9) { line(img, res, a, b); line(img, res, b, c); return; }
  const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(res - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
  const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(res - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
  const tol = -0.02;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const px = x, py = y;
    const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
    const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
    if (w0 >= tol && w1 >= tol && 1 - w0 - w1 >= tol) img[y * res + x] = 1;
  }
}
function line(img, res, p, q) {
  const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1])));
  for (let i = 0; i <= n; i++) { const x = Math.round(p[0] + (q[0] - p[0]) * i / n), y = Math.round(p[1] + (q[1] - p[1]) * i / n); if (x >= 0 && y >= 0 && x < res && y < res) img[y * res + x] = 1; }
}

const mirrorX = (m, res) => { const o = new Uint8Array(m.length); for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) o[y * res + x] = m[y * res + (res - 1 - x)]; return o; };
const mirrorY = (m, res) => { const o = new Uint8Array(m.length); for (let y = 0; y < res; y++) o.set(m.subarray((res - 1 - y) * res, (res - y) * res), y * res); return o; };

/** Intersection over union of two binary images (1 when both are empty). */
export function iou(a, b) {
  let i = 0, u = 0;
  for (let k = 0; k < a.length; k++) { const p = a[k] | b[k]; if (p) { u++; if (a[k] & b[k]) i++; } }
  return u ? i / u : 1;
}

/** Silhouette overlap of two models: the best of the four horizontal flips of the second, mean of the three views. -> {iou, views:{front,side,top}, flip} */
export function pairIoU(A, B, res = GRID) {
  // flip x mirrors front and top horizontally; flip z mirrors side horizontally and top vertically
  const variants = [];
  for (const fx of [false, true]) for (const fz of [false, true]) {
    variants.push({
      flip: `${fx ? 'x' : ''}${fz ? 'z' : ''}` || 'none',
      front: fx ? mirrorX(B.front, res) : B.front,
      side: fz ? mirrorX(B.side, res) : B.side,
      top: fz ? mirrorY(fx ? mirrorX(B.top, res) : B.top, res) : fx ? mirrorX(B.top, res) : B.top,
    });
  }
  let best = null;
  for (const v of variants) {
    const views = { front: iou(A.front, v.front), side: iou(A.side, v.side), top: iou(A.top, v.top) };
    const mean = (views.front + views.side + views.top) / 3;
    if (!best || mean > best.iou) best = { iou: mean, views, flip: v.flip };
  }
  return best;
}
/** Silhouette distance of two models: 1 - sameness (0 = the same outline, 1 = nothing shared). */
export const silhouetteDistance = (A, B) => 1 - pairIoU(A, B).iou;
