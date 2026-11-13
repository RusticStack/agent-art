// compare (V3b): the model's orthographic silhouette in a view against the blueprint's drawing of that view, or
// against a reference image (auto-fitted), as a match number (IoU), the regions that differ (in metres) and an
// overlay image. The model is rasterised in software from its triangles: exact, fast, no renderer needed.
import { VIEW_AXES, VIEW_NAMES, viewPaths, loopPoints, pathDepth, inPoly, bboxOf } from './bpread.js';
import { cleanMask, climb } from './compare2.js';

const BG = [24, 26, 31], BOTH = [150, 156, 166], EXTRA = [232, 84, 60], MISS = [60, 142, 232], GRID = [44, 47, 54];

/** Model triangles projected on a view: [[u,v] x3] in metres (part coordinates). */
export function projectMesh(mesh, view, k, shift = [0, 0, 0]) {
  const ax = VIEW_AXES[view], out = [];
  for (const g of mesh.groups.values()) {
    if (g.overlay || !g.idx.length) continue;
    const P = g.pos;
    for (let i = 0; i < g.idx.length; i += 3) {
      const t = [];
      for (let q = 0; q < 3; q++) { const v = g.idx[i + q] * 3; t.push([(P[v + ax.u] - shift[ax.u]) / k, (P[v + ax.v] - shift[ax.v]) / k]); }
      out.push(t);
    }
  }
  return out;
}
// X1: what a drawing describes. Parts built from the blueprint (build_layers / linework "bp:" ids, build_hull, sculpt,
// bp_shape, bp_decal) are compared; room and place parts ("pl:"), lights, markers, fx cards and hand-made parts are
// listed apart instead of counting as "model extra". With no drawing part at all everything is compared (as before).
const DRAWN_TYPES = new Set(['build_hull', 'sculpt', 'bp_shape', 'bp_decal', 'figure_piece']);
const NEVER = new Set(['light', 'marker', 'fog_card', 'god_ray']);
export function drawingSplit(parts = []) {
  const drawn = (p) => p && !p.hidden && (DRAWN_TYPES.has(p.type) || (typeof p.id === 'string' && /^bp(_line)?:/.test(p.id)));
  if (!parts.some(drawn)) return null;
  const keep = parts.map((p) => drawn(p)), other = parts.map((p, i) => (!keep[i] && p && !p.hidden && !NEVER.has(p.type) ? p.id ?? `${p.type} ${i}` : null)).filter((x) => x !== null);
  return { keep, other };
}
/** A view of a mesh with only the faces of the kept part indices (enough for projectMesh / meshTris3). */
export function subMesh(mesh, keep) {
  const groups = new Map();
  for (const [k, g] of mesh.groups) {
    if (g.overlay || !g.faces) { groups.set(k, g); continue; }
    const idx = [];
    for (const f of g.faces) if (f.pi === undefined || keep[f.pi]) for (let i = f.i; i < f.i + f.ic; i++) idx.push(g.idx[i]);
    groups.set(k, { overlay: false, pos: g.pos, idx });
  }
  return { groups };
}
/** Fill triangles into a W x H mask over the box [u0, v0] + scale m/px (v up). */
function rasterTris(tris, W, H, u0, v0, s, flipU = false) {
  const M = new Uint8Array(W * H);
  for (const t of tris) {
    const p = t.map(([u, v]) => [flipU ? W - (u - u0) / s : (u - u0) / s, H - (v - v0) / s]);
    const x0 = Math.max(0, Math.floor(Math.min(p[0][0], p[1][0], p[2][0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(p[0][0], p[1][0], p[2][0])));
    const y0 = Math.max(0, Math.floor(Math.min(p[0][1], p[1][1], p[2][1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(p[0][1], p[1][1], p[2][1])));
    const d = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
    if (Math.abs(d) < 1e-12) continue;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((p[1][0] - px) * (p[2][1] - py) - (p[2][0] - px) * (p[1][1] - py)) / d;
      const w1 = ((p[2][0] - px) * (p[0][1] - py) - (p[0][0] - px) * (p[2][1] - py)) / d;
      if (w0 >= -1e-9 && w1 >= -1e-9 && 1 - w0 - w1 >= -1e-9) M[y * W + x] = 1;
    }
  }
  return M;
}
/** The blueprint's silhouette of a view: union of the add paths minus holes and through-cuts. */
/** Z2 (C6): a figure blueprint also says limbs, hands, feet and mirrored twins (set by figureops.js; not imported here: a cycle). */
let figureLoops = null;
export function setFigureLoops(fn) { figureLoops = fn; }
export function blueprintLoops(bp, view) {
  const adds = [], cuts = [];
  for (const p of viewPaths(bp, view)) {
    if (!p || p.op === 'line' || p.op === 'groove') continue;
    const L = { P: loopPoints(p.pts, `${view} ${p.id}`), H: (Array.isArray(p.holes) ? p.holes : []).map((h) => loopPoints(h)) };
    if (p.op === 'cut') { if (p.through) cuts.push(L); } else adds.push(L);
  }
  if (figureLoops && bp && bp.figure) adds.push(...figureLoops(bp, view));
  return { adds, cuts };
}
function rasterLoops({ adds, cuts }, W, H, u0, v0, s) {
  const M = new Uint8Array(W * H);
  // scanline fill, even-odd over the outline and its holes
  const fill = (L, val) => {
    const loops = [L.P, ...L.H];
    for (let y = 0; y < H; y++) {
      const v = v0 + (H - y - 0.5) * s, xs = [];
      for (const P of loops) for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
        const a = P[j], b = P[i];
        if ((a[1] > v) !== (b[1] > v)) xs.push(a[0] + ((v - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
      }
      xs.sort((p, q) => p - q);
      for (let q = 0; q + 1 < xs.length; q += 2) {
        const x0 = Math.max(0, Math.ceil((xs[q] - u0) / s - 0.5)), x1 = Math.min(W - 1, Math.floor((xs[q + 1] - u0) / s - 0.5));
        for (let x = x0; x <= x1; x++) M[y * W + x] = val;
      }
    }
  };
  for (const L of adds) fill(L, 1);
  for (const L of cuts) fill(L, 0);
  return M;
}
/** Connected regions (4-neighbour) of a mask -> [{n, x0, y0, x1, y1}] largest first. */
export function regions(M, W, H) {
  const seen = new Uint8Array(W * H), out = [], st = [];
  for (let i = 0; i < W * H; i++) {
    if (!M[i] || seen[i]) continue;
    let n = 0, x0 = W, y0 = H, x1 = 0, y1 = 0;
    st.push(i); seen[i] = 1;
    while (st.length) {
      const j = st.pop(), x = j % W, y = (j / W) | 0;
      n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const q of [x > 0 ? j - 1 : -1, x < W - 1 ? j + 1 : -1, y > 0 ? j - W : -1, y < H - 1 ? j + W : -1]) if (q >= 0 && M[q] && !seen[q]) { seen[q] = 1; st.push(q); }
    }
    out.push({ n, x0, y0, x1, y1 });
  }
  return out.sort((a, b) => b.n - a.n);
}
/** Silhouette of an image: pixels unlike the border colour (or with alpha, when the image has transparency). */
export function imageMask(img) {
  const { width: W, height: H, data: D } = img;
  let transparent = 0;
  for (let i = 3; i < D.length; i += 4) if (D[i] < 128) transparent++;
  const M = new Uint8Array(W * H);
  if (transparent > W * H * 0.05) { for (let i = 0; i < W * H; i++) M[i] = D[i * 4 + 3] >= 128 ? 1 : 0; return M; }
  const border = [];
  for (let x = 0; x < W; x++) border.push(x, (H - 1) * W + x);
  for (let y = 0; y < H; y++) border.push(y * W, y * W + W - 1);
  const ch = [0, 1, 2].map((c) => { const v = border.map((i) => D[i * 4 + c]).sort((a, b) => a - b); return v[v.length >> 1]; });
  for (let i = 0; i < W * H; i++) M[i] = Math.abs(D[i * 4] - ch[0]) + Math.abs(D[i * 4 + 1] - ch[1]) + Math.abs(D[i * 4 + 2] - ch[2]) > 60 ? 1 : 0;
  return M;
}
function maskBox(M, W, H) {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (M[y * W + x]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return x1 < 0 ? null : [x0, y0, x1, y1];
}
const r3 = (x) => +x.toFixed(3);

/**
 * Compare one view. ref: {bp} or {image (decoded RGBA)}; tris = projectMesh(..). -> {view, iou, regions, img}
 * size: the longer side of the comparison grid in px.
 */
export function compareView(view, tris, ref, { size = 480 } = {}) {
  const names = VIEW_AXES[view].names;
  let W, H, u0, v0, s, A, B, flip = false, fit = null;
  if (ref.bp) {
    const loops = blueprintLoops(ref.bp, view);
    if (!loops.adds.length) return { view, skipped: `the blueprint has no ${view} view paths` };
    const bb = [Infinity, Infinity, -Infinity, -Infinity];
    for (const L of loops.adds) { const b = bboxOf(L.P); bb[0] = Math.min(bb[0], b[0]); bb[1] = Math.min(bb[1], b[1]); bb[2] = Math.max(bb[2], b[2]); bb[3] = Math.max(bb[3], b[3]); }
    for (const t of tris) for (const [u, v] of t) { bb[0] = Math.min(bb[0], u); bb[1] = Math.min(bb[1], v); bb[2] = Math.max(bb[2], u); bb[3] = Math.max(bb[3], v); }
    const pad = 0.04 * Math.max(bb[2] - bb[0], bb[3] - bb[1]);
    u0 = bb[0] - pad; v0 = bb[1] - pad;
    s = Math.max(bb[2] - bb[0] + 2 * pad, bb[3] - bb[1] + 2 * pad) / size;
    W = Math.max(8, Math.ceil((bb[2] - bb[0] + 2 * pad) / s)); H = Math.max(8, Math.ceil((bb[3] - bb[1] + 2 * pad) / s));
    A = rasterTris(tris, W, H, u0, v0, s);
    B = rasterLoops(loops, W, H, u0, v0, s);
  } else {
    // image: fit the model's silhouette box onto the image's (uniform scale, centred), both horizontal flips tried
    const img = ref.image;
    const k = Math.min(1, size / Math.max(img.width, img.height));
    W = Math.max(8, Math.round(img.width * k)); H = Math.max(8, Math.round(img.height * k));
    const full = imageMask(img), Mi0 = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) Mi0[y * W + x] = full[Math.min(img.height - 1, Math.floor((y + 0.5) / k)) * img.width + Math.min(img.width - 1, Math.floor((x + 0.5) / k))];
    // V3d: the photo's main shape only (specks and shadow islands dropped, pinholes filled)
    const Mi = ref.raw ? Mi0 : cleanMask(Mi0, W, H);
    const ib = maskBox(Mi, W, H);
    if (!ib) return { view, skipped: 'the image has no shape that differs from its border colour' };
    const mb = [Infinity, Infinity, -Infinity, -Infinity];
    for (const t of tris) for (const [u, v] of t) { mb[0] = Math.min(mb[0], u); mb[1] = Math.min(mb[1], v); mb[2] = Math.max(mb[2], u); mb[3] = Math.max(mb[3], v); }
    const sw = (mb[2] - mb[0]) / (ib[2] - ib[0] + 1), sh = (mb[3] - mb[1]) / (ib[3] - ib[1] + 1);
    s = Math.sqrt(sw * sh);
    const cu = (mb[0] + mb[2]) / 2, cv = (mb[1] + mb[3]) / 2, cx = (ib[0] + ib[2] + 1) / 2, cy = (ib[1] + ib[3] + 1) / 2;
    u0 = cu - cx * s; v0 = cv - (H - cy) * s;
    B = Mi;
    let best = -1;
    for (const fl of [false, true]) {
      const M = rasterTris(fl ? tris.map((t) => t.map(([u, v]) => [2 * cu - u, v])) : tris, W, H, u0, v0, s);
      let i = 0, un = 0;
      for (let q = 0; q < W * H; q++) { if (M[q] && B[q]) i++; if (M[q] || B[q]) un++; }
      if (i / (un || 1) > best) { best = i / (un || 1); A = M; flip = fl; }
    }
    // V3d: refine scale and offset by IoU (a photo's shadows and margins move its box; the shape decides)
    let method = 'box';
    if (ref.fit !== 'box') {
      const tf = flip ? tris.map((t) => t.map(([u, v]) => [2 * cu - u, v])) : tris;
      const iouAt = (x) => { const M = rasterTris(tf, W, H, x[1], x[2], x[0]); let i = 0, un = 0; for (let q = 0; q < W * H; q++) { if (M[q] && B[q]) i++; if (M[q] || B[q]) un++; } return i / (un || 1); };
      const r = climb(iouAt, [s, u0, v0], [s * 0.04, s * 3, s * 3], 3);
      if (r.score > best + 1e-4) { [s, u0, v0] = r.x; A = rasterTris(tf, W, H, u0, v0, s); method = 'box + IoU search'; }
    }
    fit = { m_per_px: r3(s / k), flipped: flip, method, note: `image fitted to the model's ${view} box (uniform scale${method === 'box' ? ', centred' : ', then moved and scaled to the best overlap'}${flip ? ', mirrored left-right' : ''})` };
  }
  let inter = 0, uni = 0;
  const extra = new Uint8Array(W * H), miss = new Uint8Array(W * H);
  for (let q = 0; q < W * H; q++) { if (A[q] && B[q]) inter++; if (A[q] || B[q]) uni++; if (A[q] && !B[q]) extra[q] = 1; if (B[q] && !A[q]) miss[q] = 1; }
  const iou = uni ? inter / uni : 0;
  const minN = Math.max(4, uni * 0.002);
  const toM = (rg, what) => ({ what, [names[0]]: [r3(u0 + rg.x0 * s), r3(u0 + (rg.x1 + 1) * s)], [names[1]]: [r3(v0 + (H - rg.y1 - 1) * s), r3(v0 + (H - rg.y0) * s)], area_m2: r3(rg.n * s * s) });
  const diffs = [...regions(extra, W, H).filter((r) => r.n >= minN).map((r) => ({ ...toM(r, 'model extra here'), n: r.n })), ...regions(miss, W, H).filter((r) => r.n >= minN).map((r) => ({ ...toM(r, 'model missing here'), n: r.n }))]
    .sort((a, b) => b.n - a.n).slice(0, 8).map(({ n, ...r }) => r);
  // overlay: grey both, red model only, blue drawing only, a 1 m grid
  const img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  const step = 1 / s;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const q = y * W + x, u = u0 + (x + 0.5) * s, v = v0 + (H - y - 0.5) * s;
    const onGrid = step >= 6 && (Math.abs(u - Math.round(u)) < s / 2 || Math.abs(v - Math.round(v)) < s / 2);
    const c = A[q] && B[q] ? BOTH : A[q] ? EXTRA : B[q] ? MISS : onGrid ? GRID : BG;
    img.data.set([c[0], c[1], c[2], 255], q * 4);
  }
  // _frame / _A / _B: the grid, for the inner-edge score (meshops strips them from the reply)
  const cuF = fit ? (() => { let lo = Infinity, hi = -Infinity; for (const t of tris) for (const [u] of t) { lo = Math.min(lo, u); hi = Math.max(hi, u); } return (lo + hi) / 2; })() : 0;
  return { view, iou: +iou.toFixed(4), plane: `${names[0]} right, ${names[1]} up (m)`, regions: diffs, ...(fit ? { fit } : {}), img, _frame: { W, H, u0, v0, s, flip, cu: cuF }, _A: A, _B: B };
}

/** Side by side with a gap (dark fill). */
export function row(images, gap = 8) {
  const H = Math.max(...images.map((i) => i.height)), W = images.reduce((s, i) => s + i.width, 0) + gap * (images.length - 1);
  const out = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  for (let i = 0; i < W * H; i++) out.data.set([12, 13, 16, 255], i * 4);
  let x0 = 0;
  for (const im of images) { for (let y = 0; y < im.height; y++) out.data.set(im.data.subarray(y * im.width * 4, (y + 1) * im.width * 4), (y * W + x0) * 4); x0 += im.width + gap; }
  return out;
}
export { VIEW_NAMES, pathDepth };
