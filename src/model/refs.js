// Y2: a model's SET of reference images, each tied to a view. Pure helpers (no engine, no files): a reference is
// cropped / turned / flipped, its subject cut from a plain background as a mask, the mask traced to a simplified
// outline in model metres, the model drawn from the same view into the same pixel frame, and the two scored
// (outline IoU, outline distance, regions, proportions). Also the first mass from two or three silhouettes.
// Axes as the blueprint: length along z, y up, x to the side. A view is {r: image right, t: image up} in the world.
import { FONT, FONT_H } from '../doc.js';

export const REF_VIEWS = {
  top: { r: [0, 0, 1], t: [1, 0, 0], bp: 'top' }, bottom: { r: [0, 0, 1], t: [-1, 0, 0], bp: 'top' },
  side: { r: [0, 0, 1], t: [0, 1, 0], bp: 'side' }, left: { r: [0, 0, 1], t: [0, 1, 0], bp: 'side' }, right: { r: [0, 0, -1], t: [0, 1, 0], bp: 'side' },
  front: { r: [1, 0, 0], t: [0, 1, 0], bp: 'front' }, rear: { r: [-1, 0, 0], t: [0, 1, 0], bp: 'front' },
};
export const REF_VIEW_NAMES = Object.keys(REF_VIEWS);
const AXN = ['x', 'y', 'z'];
const r3 = (x) => Math.round(x * 1000) / 1000, r4 = (x) => Math.round(x * 10000) / 10000;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const axisOf = (v) => { const i = v.findIndex((c) => c !== 0); return { i, sg: v[i] }; };
/** "z right, x up" of a view. */
export const viewAxes = (view) => { const V = REF_VIEWS[view], a = axisOf(V.r), b = axisOf(V.t); return `${a.sg < 0 ? '-' : ''}${AXN[a.i]} right, ${b.sg < 0 ? '-' : ''}${AXN[b.i]} up`; };
/** A view point (u right, v up, metres) as blueprint coordinates of that view's drawing (side [z,y], top [z,x], front [x,y]). */
export function toBlueprint(view, u, v) {
  const V = REF_VIEWS[view], P = [0, 1, 2].map((k) => V.r[k] * u + V.t[k] * v);
  return V.bp === 'side' ? [P[2], P[1]] : V.bp === 'top' ? [P[2], P[0]] : [P[0], P[1]];
}

// ---------- the stored set ----------
const REF_KEYS = ['image', 'view', 'cam', 'crop', 'flip', 'rotate', 'align', 'kind', 'note', 'bg', 'tol', 'holes', 'mask', 'part_of', 'region'];
/** One reference checked -> the stored object. Errors say the fix. */
export function normRef(id, r) {
  const w = `refs.${id}`;
  if (!/^[a-z0-9_]+$/i.test(id)) throw new Error(`${w}: a ref id is letters, digits and _ (got "${id}")`);
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw new Error(`${w} must be {image:"<png|jpg path>", view:"${REF_VIEW_NAMES.join('"|"')}" | cam:{fit:{..}} | cam:{pos, look, fov}, crop?:[x,y,w,h], flip?:"u"|"v"|"uv", rotate?:0|90|180|270, align?:{a:[u,v], b:[u,v], length | model_pts}, kind?:"shape"|"style", note?}`);
  const bad = Object.keys(r).filter((k) => !REF_KEYS.includes(k));
  if (bad.length) throw new Error(`${w}: unknown field ${bad.join(', ')} (fields: ${REF_KEYS.join(', ')})`);
  if (typeof r.image !== 'string' || !r.image) throw new Error(`${w}.image must be the path of a .png or .jpg file`);
  const out = { image: r.image };
  if (r.view !== undefined) { if (!REF_VIEWS[r.view]) throw new Error(`${w}.view must be one of ${REF_VIEW_NAMES.join(', ')} (a perspective picture takes cam:{fit:{..}} instead); got ${JSON.stringify(r.view)}`); out.view = r.view; }
  if (r.cam !== undefined) { if (!r.cam || typeof r.cam !== 'object' || !(r.cam.fit || (Array.isArray(r.cam.pos) && Array.isArray(r.cam.look)))) throw new Error(`${w}.cam must be {fit:{pairs:[{image:[u,v], world:[x,y,z]}, ..]}} | {fit:{from:{..}}} | {pos, look, fov} (the form camera fields)`); out.cam = r.cam; }
  if (out.view && out.cam) throw new Error(`${w}: give view (orthographic) or cam (perspective), not both`);
  if (r.crop !== undefined) { if (!Array.isArray(r.crop) || r.crop.length !== 4 || !r.crop.every((n) => Number.isFinite(Number(n))) || !(r.crop[2] > 0 && r.crop[3] > 0)) throw new Error(`${w}.crop must be [x, y, w, h] in image pixels`); out.crop = r.crop.map(Number); }
  if (r.flip !== undefined && r.flip !== null && r.flip !== false) { if (!['u', 'v', 'uv'].includes(r.flip)) throw new Error(`${w}.flip must be "u" (left-right), "v" (up-down) or "uv"`); out.flip = r.flip; }
  if (r.rotate !== undefined && r.rotate !== null) { const d = ((Number(r.rotate) % 360) + 360) % 360; if (![0, 90, 180, 270].includes(d)) throw new Error(`${w}.rotate must be 0, 90, 180 or 270 (degrees clockwise)`); if (d) out.rotate = d; }
  if (r.align !== undefined && r.align !== null) {
    const al = r.align, pt = (p) => Array.isArray(p) && p.length === 2 && p.every((n) => Number.isFinite(Number(n)));
    if (typeof al !== 'object') throw new Error(`${w}.align must be {a:[u,v], b:[u,v], length:<metres between them>} | {a, b, model_pts:[[u,v],[u,v]]} | {length:<metres the subject spans left to right>}`);
    if ((al.a !== undefined || al.b !== undefined) && !(pt(al.a) && pt(al.b))) throw new Error(`${w}.align.a and .b must both be [u, v] pixels of the image`);
    if (al.model_pts !== undefined && !(Array.isArray(al.model_pts) && al.model_pts.length === 2 && al.model_pts.every(pt) && pt(al.a))) throw new Error(`${w}.align.model_pts must be [[u,v],[u,v]] metres in the view (${out.view ? viewAxes(out.view) : 'u right, v up'}) for the marked a and b`);
    if (al.model_pts === undefined && !(Number(al.length) > 0)) throw new Error(`${w}.align needs length (metres between a and b, or the subject's span left to right) or model_pts`);
    if (pt(al.a) && Math.hypot(al.a[0] - al.b[0], al.a[1] - al.b[1]) < 2) throw new Error(`${w}.align: a and b are the same pixel`);
    out.align = { ...(pt(al.a) ? { a: al.a.map(Number), b: al.b.map(Number) } : {}), ...(al.model_pts ? { model_pts: al.model_pts.map((p) => p.map(Number)) } : { length: Number(al.length) }) };
  }
  if (r.kind !== undefined) { if (!['shape', 'style'].includes(r.kind)) throw new Error(`${w}.kind must be "shape" (scored outline) or "style" (look only)`); out.kind = r.kind; }
  if (r.note !== undefined) out.note = String(r.note).slice(0, 200);
  for (const k of ['bg', 'tol', 'holes']) if (r[k] !== undefined && r[k] !== null) out[k] = r[k];
  if (r.mask !== undefined && r.mask !== null) { if (typeof r.mask !== 'object' || Array.isArray(r.mask)) throw new Error(`${w}.mask must be {keep?:[polygon], drop?:[polygon], within?:[polygon], seed?:[[u,v]], bg_seed?:[[u,v]], image?:"<mask png: white = subject>"} (picture pixels)`); out.mask = r.mask; }
  return out;
}
/** A patch merged into the stored set: {id: {..}} sets (fields merge into an existing ref), {id: null} removes. */
export function mergeRefs(stored, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('refs must be {<id>: {image, view | cam, crop?, flip?, rotate?, align?, kind?, note?}} ({<id>: null} removes one)');
  const out = { ...(stored || {}) };
  for (const [id, r] of Object.entries(patch)) {
    if (r === null) { delete out[id]; continue; }
    const merged = { ...(out[id] || {}), ...r };
    for (const k of Object.keys(merged)) if (merged[k] === null) delete merged[k];
    if (r.view !== undefined) delete merged.cam; else if (r.cam !== undefined) delete merged.view;
    out[id] = normRef(id, merged);
  }
  return out;
}

// ---------- the image of a reference ----------
/** Crop, shrink (longest side <= maxSide), turn and flip -> {img, toLocal([u,v] original px) -> local px, scale}. */
export function prepImage(src, ref = {}, maxSide = 1024) {
  const c = ref.crop ?? [0, 0, src.width, src.height];
  const cx = Math.max(0, Math.min(src.width - 1, Math.round(c[0]))), cy = Math.max(0, Math.min(src.height - 1, Math.round(c[1])));
  const cw0 = Math.max(1, Math.min(src.width - cx, Math.round(c[2]))), ch0 = Math.max(1, Math.min(src.height - cy, Math.round(c[3])));
  const f = Math.min(1, maxSide / Math.max(cw0, ch0)), cw = Math.max(1, Math.round(cw0 * f)), ch = Math.max(1, Math.round(ch0 * f));
  const rot = ref.rotate ?? 0, fl = ref.flip ?? '', turned = rot === 90 || rot === 270, W = turned ? ch : cw, H = turned ? cw : ch;
  const data = new Uint8ClampedArray(W * H * 4), S = src.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const xx = fl.includes('u') ? W - 1 - x : x, yy = fl.includes('v') ? H - 1 - y : y;
    const sx = rot === 90 ? yy : rot === 180 ? cw - 1 - xx : rot === 270 ? cw - 1 - yy : xx, sy = rot === 90 ? ch - 1 - xx : rot === 180 ? ch - 1 - yy : rot === 270 ? xx : yy;
    const ox = Math.min(src.width - 1, cx + Math.floor((sx + 0.5) / f)), oy = Math.min(src.height - 1, cy + Math.floor((sy + 0.5) / f)), o = (oy * src.width + ox) * 4, q = (y * W + x) * 4;
    data[q] = S[o]; data[q + 1] = S[o + 1]; data[q + 2] = S[o + 2]; data[q + 3] = 255;
  }
  const toLocal = (p) => {
    const sx = (p[0] - cx) * f, sy = (p[1] - cy) * f;
    let x = rot === 90 ? ch - sy : rot === 180 ? cw - sx : rot === 270 ? sy : sx, y = rot === 90 ? sx : rot === 180 ? ch - sy : rot === 270 ? cw - sx : sy;
    if (fl.includes('u')) x = W - x; if (fl.includes('v')) y = H - y;
    return [x, y];
  };
  /** A local pixel back in the original picture. */
  const toSource = (p) => {
    let x = fl.includes('u') ? W - p[0] : p[0], y = fl.includes('v') ? H - p[1] : p[1];
    const sx = rot === 90 ? y : rot === 180 ? cw - x : rot === 270 ? cw - y : x, sy = rot === 90 ? ch - x : rot === 180 ? ch - y : rot === 270 ? x : y;
    return [cx + sx / f, cy + sy / f];
  };
  return { img: { width: W, height: H, data }, toLocal, toSource, scale: f };
}

const lumAt = (D, q) => 0.299 * D[q] + 0.587 * D[q + 1] + 0.114 * D[q + 2];
const hexRgb = (s) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(s)); return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null; };
/** 4-connected components of a mask -> {label (Int32Array, -1 = off), sizes}. */
function components(M, W, H) {
  const L = new Int32Array(W * H).fill(-1), sizes = [], st = new Int32Array(W * H);
  for (let s = 0; s < W * H; s++) {
    if (!M[s] || L[s] >= 0) continue;
    const id = sizes.length; let n = 0, top = 0; st[top++] = s; L[s] = id;
    while (top) {
      const q = st[--top], x = q % W; n++;
      if (x > 0 && M[q - 1] && L[q - 1] < 0) { L[q - 1] = id; st[top++] = q - 1; }
      if (x < W - 1 && M[q + 1] && L[q + 1] < 0) { L[q + 1] = id; st[top++] = q + 1; }
      if (q >= W && M[q - W] && L[q - W] < 0) { L[q - W] = id; st[top++] = q - W; }
      if (q < W * (H - 1) && M[q + W] && L[q + W] < 0) { L[q + W] = id; st[top++] = q + W; }
    }
    sizes.push(n);
  }
  return { label: L, sizes };
}
/**
 * The subject of a picture on a plain, dark, light or studio background -> {mask (1 = subject), box:[x0,y0,x1,y1],
 * area, cover, touches:[sides], bg}. bg "auto": the background is what the picture's border reaches without crossing
 * an edge (a colour step of tol / 2 between neighbours), so a gradient or studio backdrop is followed and the
 * subject's rim stops it. bg "dark" | "light": by brightness. bg "#rrggbb": that colour. tol = how far a colour may sit from
 * the background (default 28). holes (default true): background seen through the subject (a trigger guard) is cut out.
 */
export function subjectMask(img, o = {}) {
  const W = img.width, H = img.height, D = img.data, N = W * H, mode = o.bg ?? 'auto', tol = Number(o.tol ?? 28);
  if (!(tol > 0)) throw new Error('outline tol must be a positive number (colour distance 1..255; default 28)');
  let near, palette = null;
  if (mode === 'dark') near = (q, t) => lumAt(D, q * 4) <= t * 1.6;
  else if (mode === 'light') near = (q, t) => lumAt(D, q * 4) >= 255 - t * 1.6;
  else {
    if (mode !== 'auto') { const c = hexRgb(mode); if (!c) throw new Error(`outline bg must be "auto", "dark", "light" or a colour "#rrggbb" (got ${JSON.stringify(mode)})`); palette = [c]; } else {
      // the border's colours, bucketed: each bucket that holds 3% of the border is a background colour
      const B = new Map(), add = (x, y) => { const q = (y * W + x) * 4, k = ((D[q] >> 4) << 8) | ((D[q + 1] >> 4) << 4) | (D[q + 2] >> 4); const e = B.get(k) ?? [0, 0, 0, 0]; e[0] += D[q]; e[1] += D[q + 1]; e[2] += D[q + 2]; e[3]++; B.set(k, e); };
      for (let x = 0; x < W; x++) { add(x, 0); add(x, H - 1); } for (let y = 1; y < H - 1; y++) { add(0, y); add(W - 1, y); }
      const tot = 2 * (W + H) - 4, L = [...B.values()].sort((a, b) => b[3] - a[3]);
      palette = L.filter((e, i) => i === 0 || e[3] >= tot * 0.03).slice(0, 8).map((e) => [e[0] / e[3], e[1] / e[3], e[2] / e[3]]);
    }
    near = (q, t) => { const o4 = q * 4; for (const c of palette) if (Math.max(Math.abs(D[o4] - c[0]), Math.abs(D[o4 + 1] - c[1]), Math.abs(D[o4 + 2] - c[2])) <= t) return true; return false; };
  }
  const bg = new Uint8Array(N), st = new Int32Array(N); let top = 0, edge = null;
  const grow4 = (A) => { const o2 = Uint8Array.from(A); for (let q = 0; q < N; q++) if (A[q]) { const x = q % W; if (x > 0) o2[q - 1] = 1; if (x < W - 1) o2[q + 1] = 1; if (q >= W) o2[q - W] = 1; if (q < N - W) o2[q + W] = 1; } return o2; };
  const shrink4 = (A) => { const o2 = Uint8Array.from(A); for (let q = 0; q < N; q++) if (A[q]) { const x = q % W; if ((x > 0 && !A[q - 1]) || (x < W - 1 && !A[q + 1]) || (q >= W && !A[q - W]) || (q < N - W && !A[q + W])) o2[q] = 0; } return o2; };
  if (mode === 'auto') {
    // the background = what the border reaches without crossing an edge (a colour step of tol / 2 between neighbours):
    // a gradient or studio backdrop is followed whatever its colours, the subject's rim stops it
    const thr = Math.max(4, tol * 0.5), E0 = new Uint8Array(N), dif = (a, b) => Math.max(Math.abs(D[a * 4] - D[b * 4]), Math.abs(D[a * 4 + 1] - D[b * 4 + 1]), Math.abs(D[a * 4 + 2] - D[b * 4 + 2]));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = y * W + x; if (x < W - 1 && dif(q, q + 1) >= thr) E0[q] = E0[q + 1] = 1; if (y < H - 1 && dif(q, q + W) >= thr) E0[q] = E0[q + W] = 1; }
    edge = grow4(E0);
    const seed = (q) => { if (!bg[q] && !edge[q]) { bg[q] = 1; st[top++] = q; } };
    for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); } for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1); }
    while (top) { const q = st[--top], x = q % W; if (x > 0) seed(q - 1); if (x < W - 1) seed(q + 1); if (q >= W) seed(q - W); if (q < N - W) seed(q + W); }
  } else {
    const seed = (q) => { if (!bg[q] && near(q, tol)) { bg[q] = 1; st[top++] = q; } };
    for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); } for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1); }
    while (top) { const q = st[--top], x = q % W; if (x > 0) seed(q - 1); if (x < W - 1) seed(q + 1); if (q >= W) seed(q - W); if (q < N - W) seed(q + W); }
  }
  let M = new Uint8Array(N);
  for (let q = 0; q < N; q++) M[q] = bg[q] ? 0 : 1;
  if (edge) M = shrink4(shrink4(M)); // the edge band is two pixels wide on the background side
  // the subject = the largest piece
  let cc = components(M, W, H);
  if (!cc.sizes.length) throw new Error('outline: no subject found (the whole picture reads as background). Lower tol, or set bg to the backdrop colour, "dark" or "light"');
  let big = cc.sizes.indexOf(Math.max(...cc.sizes));
  for (let q = 0; q < N; q++) M[q] = cc.label[q] === big ? 1 : 0;
  const area0 = cc.sizes[big];
  // holes: background seen through the subject (its colour is the backdrop's colour round the subject)
  let holes = 0;
  if (o.holes !== false) {
    let nearBg = (q) => near(q, tol * 0.8);
    if (edge) {
      const b0 = maskBox(M, W, H), mx = Math.round((b0.x1 - b0.x0) * 0.1) + 4, my = Math.round((b0.y1 - b0.y0) * 0.1) + 4, Bk = new Map(); let tot = 0;
      for (let y = Math.max(0, b0.y0 - my); y < Math.min(H, b0.y1 + my); y++) for (let x = Math.max(0, b0.x0 - mx); x < Math.min(W, b0.x1 + mx); x++) { const q = y * W + x; if (!bg[q]) continue; const o4 = q * 4, k = ((D[o4] >> 4) << 8) | ((D[o4 + 1] >> 4) << 4) | (D[o4 + 2] >> 4), e = Bk.get(k) ?? [0, 0, 0, 0]; e[0] += D[o4]; e[1] += D[o4 + 1]; e[2] += D[o4 + 2]; e[3]++; Bk.set(k, e); tot++; }
      const pal = [...Bk.values()].sort((a, b) => b[3] - a[3]).filter((e, i) => i === 0 || e[3] >= tot * 0.05).slice(0, 6).map((e) => [e[0] / e[3], e[1] / e[3], e[2] / e[3]]);
      nearBg = (q) => { if (edge[q]) return false; const o4 = q * 4; for (const c of pal) if (Math.max(Math.abs(D[o4] - c[0]), Math.abs(D[o4 + 1] - c[1]), Math.abs(D[o4 + 2] - c[2])) <= tol * 0.6) return true; return false; };
    }
    let Hm = new Uint8Array(N);
    for (let q = 0; q < N; q++) Hm[q] = M[q] && nearBg(q) ? 1 : 0;
    const hc = components(Hm, W, H), minA = Math.max(24, area0 * 0.002);
    const keep = hc.sizes.map((n) => n >= minA);
    for (let q = 0; q < N; q++) Hm[q] = hc.label[q] >= 0 && keep[hc.label[q]] ? 1 : 0;
    if (edge) Hm = grow4(grow4(Hm));
    for (let q = 0; q < N; q++) if (Hm[q]) M[q] = 0;
    holes = keep.filter(Boolean).length;
    if (holes) { cc = components(M, W, H); big = cc.sizes.indexOf(Math.max(...cc.sizes)); for (let q = 0; q < N; q++) M[q] = cc.label[q] === big ? 1 : 0; }
  }
  // everything not the subject and not reachable from the border is filled back when holes are off
  if (o.holes === false) M = fillInside(M, W, H);
  const box = maskBox(M, W, H), area = box.area, touches = [];
  if (box.x0 === 0) touches.push('left'); if (box.x1 === W) touches.push('right'); if (box.y0 === 0) touches.push('top'); if (box.y1 === H) touches.push('bottom');
  return { mask: M, box: [box.x0, box.y0, box.x1, box.y1], area, cover: r3(area / N), touches, holes, bg: mode === 'auto' ? palette.map((c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')) : mode };
}
function fillInside(M, W, H) {
  const out = new Uint8Array(W * H).fill(1), st = new Int32Array(W * H); let top = 0;
  const seed = (q) => { if (out[q] && !M[q]) { out[q] = 0; st[top++] = q; } };
  for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); } for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1); }
  while (top) { const q = st[--top], x = q % W; if (x > 0) seed(q - 1); if (x < W - 1) seed(q + 1); if (q >= W) seed(q - W); if (q < W * (H - 1)) seed(q + W); }
  return out;
}
export function maskBox(M, W, H) {
  let x0 = W, y0 = H, x1 = 0, y1 = 0, area = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (M[y * W + x]) { area++; if (x < x0) x0 = x; if (x + 1 > x1) x1 = x + 1; if (y < y0) y0 = y; if (y + 1 > y1) y1 = y + 1; }
  return { x0, y0, x1, y1, area };
}

// ---------- outlines ----------
/** Closed boundary loops of a mask on pixel corners -> [{pts:[[x,y],..], area (signed: > 0 outer, < 0 hole)}], largest first. */
export function maskLoops(M, W, H) {
  const VW = W + 1, nV = VW * (H + 1), o0 = new Int32Array(nV).fill(-1), o1 = new Int32Array(nV).fill(-1);
  const at = (x, y) => x >= 0 && y >= 0 && x < W && y < H && M[y * W + x];
  const edge = (a, b) => { if (o0[a] < 0) o0[a] = b; else o1[a] = b; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!M[y * W + x]) continue;
    const v = y * VW + x;
    if (!at(x, y - 1)) edge(v, v + 1);
    if (!at(x + 1, y)) edge(v + 1, v + 1 + VW);
    if (!at(x, y + 1)) edge(v + 1 + VW, v + VW);
    if (!at(x - 1, y)) edge(v + VW, v);
  }
  const loops = [];
  for (let s = 0; s < nV; s++) {
    while (o0[s] >= 0) {
      const pts = []; let a = s, pd = 0;
      for (;;) {
        let b = o0[a];
        if (o1[a] >= 0) { const right = pd === 1 ? VW : pd === VW ? -1 : pd === -1 ? -VW : 1; if (pd && o1[a] - a === right) { b = o1[a]; o1[a] = -1; } else if (pd && o0[a] - a === right) { o0[a] = o1[a]; o1[a] = -1; } else { o0[a] = o1[a]; o1[a] = -1; } } else o0[a] = -1;
        const d = b - a;
        if (d !== pd) pts.push([a % VW, (a / VW) | 0]);
        pd = d; a = b;
        if (a === s) break;
      }
      if (pts.length > 1) { const f = pts[0], l = pts[pts.length - 1], q = pts[1]; if ((f[0] - l[0]) * (q[1] - f[1]) - (f[1] - l[1]) * (q[0] - f[0]) === 0) pts.shift(); }
      let ar = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; ar += p[0] * q[1] - q[0] * p[1]; }
      loops.push({ pts, area: ar / 2 });
    }
  }
  return loops.sort((p, q) => Math.abs(q.area) - Math.abs(p.area));
}
function rdpOpen(P, eps) {
  const keep = new Uint8Array(P.length); keep[0] = keep[P.length - 1] = 1;
  const st = [[0, P.length - 1]];
  while (st.length) {
    const [i, j] = st.pop(); if (j - i < 2) continue;
    const a = P[i], b = P[j], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1e-9; let m = -1, k = -1;
    for (let q = i + 1; q < j; q++) { const d = Math.abs((P[q][0] - a[0]) * dy - (P[q][1] - a[1]) * dx) / L; if (d > m) { m = d; k = q; } }
    if (m > eps) { keep[k] = 1; st.push([i, k], [k, j]); }
  }
  return P.filter((_, i) => keep[i]);
}
/** A closed loop simplified (Douglas-Peucker between its two farthest points). */
export function simplifyLoop(P, eps) {
  if (P.length <= 4) return P.slice();
  let k = 0, m = -1; for (let i = 1; i < P.length; i++) { const d = Math.hypot(P[i][0] - P[0][0], P[i][1] - P[0][1]); if (d > m) { m = d; k = i; } }
  let k0 = 0; m = -1; for (let i = 0; i < P.length; i++) { const d = Math.hypot(P[i][0] - P[k][0], P[i][1] - P[k][1]); if (d > m) { m = d; k0 = i; } }
  const R = [...P.slice(k0), ...P.slice(0, k0)], kk = (k - k0 + P.length) % P.length;
  const A = rdpOpen(R.slice(0, kk + 1), eps), B = rdpOpen([...R.slice(kk), R[0]], eps);
  return [...A.slice(0, -1), ...B.slice(0, -1)];
}
/**
 * The outline of a mask: the outer loop and its holes, simplified to at most maxPts points (eps grows until it fits).
 * -> {outer:[[x,y],..], holes:[[..],..], eps, raw} in pixel-corner coordinates.
 */
export function maskOutline(M, W, H, o = {}) {
  const L = maskLoops(M, W, H);
  if (!L.length) throw new Error('outline: the mask is empty');
  const outer = L[0], minHole = Math.max(12, Math.abs(outer.area) * 0.0005), holesIn = o.holes === false ? [] : L.slice(1).filter((l) => l.area * outer.area < 0 && Math.abs(l.area) >= minHole).slice(0, 40);
  // Y6: accuracy first. The outline is never simplified past simplify px (default 1) unless a point cap is asked for
  const maxPts = o.points === undefined || o.points === null ? Infinity : Math.max(4, Math.round(Number(o.points)));
  let eps = Math.max(0.5, Number(o.simplify ?? 1)), S = simplifyLoop(outer.pts, eps);
  for (let i = 0; i < 24 && S.length > maxPts; i++) { eps *= 1.3; S = simplifyLoop(outer.pts, eps); }
  return { outer: S, holes: holesIn.map((h) => simplifyLoop(h.pts, eps)).filter((h) => h.length >= 3), eps: r3(eps), raw: outer.pts.length };
}
/**
 * The strongest straight edges inside the subject (panel lines, ridges): gradient pixels grouped, each group fitted
 * with a line -> [{a:[x,y], b:[x,y], length, strength}] in pixels, strongest first.
 */
export function innerEdges(img, M, o = {}) {
  const W = img.width, H = img.height, D = img.data, N = W * H, Lm = new Float32Array(N);
  for (let q = 0; q < N; q++) Lm[q] = lumAt(D, q * 4);
  // keep away from the silhouette (3 px)
  const In = new Uint8Array(N);
  for (let y = 3; y < H - 3; y++) for (let x = 3; x < W - 3; x++) { const q = y * W + x; In[q] = M[q] && M[q - 3] && M[q + 3] && M[q - 3 * W] && M[q + 3 * W] && M[q - 2 * W - 2] && M[q - 2 * W + 2] && M[q + 2 * W - 2] && M[q + 2 * W + 2] ? 1 : 0; }
  const Gm = new Float32Array(N), vals = [];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const q = y * W + x; if (!In[q]) continue;
    const gx = Lm[q + 1 - W] + 2 * Lm[q + 1] + Lm[q + 1 + W] - Lm[q - 1 - W] - 2 * Lm[q - 1] - Lm[q - 1 + W], gy = Lm[q + W - 1] + 2 * Lm[q + W] + Lm[q + W + 1] - Lm[q - W - 1] - 2 * Lm[q - W] - Lm[q - W + 1];
    Gm[q] = Math.hypot(gx, gy); vals.push(Gm[q]);
  }
  if (vals.length < 50) return [];
  vals.sort((a, b) => a - b);
  const thr = Math.max(40, vals[Math.floor(vals.length * 0.9)]), E = new Uint8Array(N);
  for (let q = 0; q < N; q++) E[q] = Gm[q] >= thr ? 1 : 0;
  const cc = components(E, W, H), groups = cc.sizes.map(() => []);
  for (let q = 0; q < N; q++) if (cc.label[q] >= 0) groups[cc.label[q]].push(q);
  const b = maskBox(M, W, H), minLen = Math.max(10, Math.hypot(b.x1 - b.x0, b.y1 - b.y0) * Number(o.min ?? 0.06)), out = [];
  const fit = (g, depth) => {
    if (g.length < minLen * 0.8) return;
    let mx = 0, my = 0, sw = 0; for (const q of g) { mx += q % W; my += (q / W) | 0; sw += Gm[q]; } mx /= g.length; my /= g.length;
    let xx = 0, xy = 0, yy = 0; for (const q of g) { const dx = (q % W) - mx, dy = ((q / W) | 0) - my; xx += dx * dx; xy += dx * dy; yy += dy * dy; }
    const th = 0.5 * Math.atan2(2 * xy, xx - yy), c = Math.cos(th), s = Math.sin(th); let lo = Infinity, hi = -Infinity, off = 0;
    const pr = g.map((q) => { const dx = (q % W) - mx, dy = ((q / W) | 0) - my, p = dx * c + dy * s; off += (dy * c - dx * s) ** 2; if (p < lo) lo = p; if (p > hi) hi = p; return p; });
    const rms = Math.sqrt(off / g.length), len = hi - lo;
    if (rms <= 2.2 && len >= minLen) { out.push({ a: [mx + lo * c, my + lo * s], b: [mx + hi * c, my + hi * s], length: len, strength: sw / g.length }); return; }
    if (depth < 3 && len >= minLen * 1.5) { const mid = (lo + hi) / 2; fit(g.filter((_, i) => pr[i] < mid), depth + 1); fit(g.filter((_, i) => pr[i] >= mid), depth + 1); }
  };
  for (const g of groups) fit(g, 0);
  return out.sort((p, q) => q.length * q.strength - p.length * p.strength).slice(0, Math.max(1, Math.round(Number(o.max ?? 12))));
}

// ---------- frames: reference pixels <-> model metres ----------
/** Bounds {x,y,z: [lo,hi] | null} along a signed world axis. */
function rangeOf(bounds, vec) { const a = axisOf(vec), b = bounds?.[AXN[a.i]]; return b ? (a.sg > 0 ? [b[0], b[1]] : [-b[1], -b[0]]) : null; }
/**
 * Where a prepared orthographic reference sits in the model: u = u0 + x * s, v = v0 - y * s (x, y local pixels, s metres
 * per pixel). Two marked points (align a, b + length or model_pts), else the subject's box fitted to the bounds of the
 * model in that view (the view's horizontal axis first). -> {s, u0, v0, fit: the sentence stating what was done}.
 */
export function refFrame(ref, prep, box, bounds) {
  const V = REF_VIEWS[ref.view], [x0, y0, x1, y1] = box, bw = Math.max(1, x1 - x0), bh = Math.max(1, y1 - y0), al = ref.align;
  const ur = rangeOf(bounds, V.r), vr = rangeOf(bounds, V.t), ua = AXN[axisOf(V.r).i], va = AXN[axisOf(V.t).i];
  let s, fit;
  if (al && al.a && al.model_pts) {
    const pa = prep.toLocal(al.a), pb = prep.toLocal(al.b), [ma, mb] = al.model_pts;
    s = Math.hypot(ma[0] - mb[0], ma[1] - mb[1]) / Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
    return { s, u0: (ma[0] - pa[0] * s + mb[0] - pb[0] * s) / 2, v0: (ma[1] + pa[1] * s + mb[1] + pb[1] * s) / 2, fit: `two marked points on their model points (${r4(s * 100)} cm per px)` };
  }
  if (al && al.a) { const pa = prep.toLocal(al.a), pb = prep.toLocal(al.b); s = al.length / Math.hypot(pa[0] - pb[0], pa[1] - pb[1]); fit = `marked a-b = ${al.length} m`; }
  else if (al) { s = al.length / bw; fit = `subject span left to right = ${al.length} m`; }
  else if (ur && ur[1] - ur[0] > 1e-9) { s = (ur[1] - ur[0]) / bw; fit = `auto: subject ${bw} px wide = the model's ${r3(ur[1] - ur[0])} m along ${ua}`; }
  else if (vr && vr[1] - vr[0] > 1e-9) { s = (vr[1] - vr[0]) / bh; fit = `auto: subject ${bh} px tall = the model's ${r3(vr[1] - vr[0])} m along ${va}`; }
  else throw new Error(`ref (${ref.view}) cannot be placed in metres: there is no model to fit it to. Add align:{length:<metres the subject spans left to right>} or align:{a:[u,v], b:[u,v], length} to the ref`);
  const cu = ur ? (ur[0] + ur[1]) / 2 : 0, u0 = cu - ((x0 + x1) / 2) * s;
  const v0 = vr ? (vr[0] + vr[1]) / 2 + ((y0 + y1) / 2) * s : va === 'y' ? y1 * s : ((y0 + y1) / 2) * s;
  return { s, u0, v0, fit: `${fit} (${r4(s * 100)} cm per px), centred on ${ur || vr ? 'the model' : 'the origin, base on y 0'}` };
}

// ---------- the model drawn from a view ----------
/**
 * Triangles T (Float64Array, 9 per triangle, metres) through project(X, o) -> [px, py, nearness] | null into a mask and
 * a clay-lit image. light = unit world vector toward the light.
 */
export function rasterTris(T, project, W, H, light) {
  const mask = new Uint8Array(W * H), Z = new Float32Array(W * H).fill(-Infinity), data = new Uint8ClampedArray(W * H * 4);
  for (let q = 0; q < W * H; q++) { data[q * 4] = 34; data[q * 4 + 1] = 37; data[q * 4 + 2] = 43; data[q * 4 + 3] = 255; }
  for (let i = 0; i < T.length; i += 9) {
    const a = project(T, i), b = project(T, i + 3), c = project(T, i + 6);
    if (!a || !b || !c) continue;
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-9) continue;
    const ux = T[i + 3] - T[i], uy = T[i + 4] - T[i + 1], uz = T[i + 5] - T[i + 2], vx = T[i + 6] - T[i], vy = T[i + 7] - T[i + 1], vz = T[i + 8] - T[i + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, nl = Math.hypot(nx, ny, nz) || 1;
    const k = 62 + 165 * Math.abs((nx * light[0] + ny * light[1] + nz * light[2]) / nl);
    const xa = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), xb = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const ya = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), yb = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area, w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area, w2 = 1 - w0 - w1;
      if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
      const z = w0 * a[2] + w1 * b[2] + w2 * c[2], q = y * W + x;
      if (z <= Z[q]) continue;
      Z[q] = z; mask[q] = 1; data[q * 4] = k; data[q * 4 + 1] = k * 1.02; data[q * 4 + 2] = k * 1.05;
    }
  }
  return { mask, img: { width: W, height: H, data } };
}
/** An orthographic projector: basis {r, t} (world unit vectors), frame {s, u0, v0}. */
export function orthoProject(r, t, fr) {
  const n = cross(r, t);
  return (T, o) => [(T[o] * r[0] + T[o + 1] * r[1] + T[o + 2] * r[2] - fr.u0) / fr.s, (fr.v0 - (T[o] * t[0] + T[o + 1] * t[1] + T[o + 2] * t[2])) / fr.s, T[o] * n[0] + T[o + 1] * n[1] + T[o + 2] * n[2]];
}
export const viewLight = (r, t) => { const n = cross(r, t), L = [0, 1, 2].map((k) => -0.35 * r[k] + 0.6 * t[k] + 0.72 * n[k]), l = Math.hypot(...L); return L.map((v) => v / l); };
/** The model from a named view into a frame. */
export function rasterView(T, view, fr, W, H) { const V = REF_VIEWS[view]; return rasterTris(T, orthoProject(V.r, V.t, fr), W, H, viewLight(V.r, V.t)); }
/** Bounds {x,y,z} of triangles. */
export function trisBounds(T) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < T.length; i += 3) for (let c = 0; c < 3; c++) { if (T[i + c] < lo[c]) lo[c] = T[i + c]; if (T[i + c] > hi[c]) hi[c] = T[i + c]; }
  return T.length ? { x: [lo[0], hi[0]], y: [lo[1], hi[1]], z: [lo[2], hi[2]] } : null;
}

// ---------- scores ----------
function boundary(M, W, H) {
  const B = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = y * W + x; if (M[q] && (x === 0 || y === 0 || x === W - 1 || y === H - 1 || !M[q - 1] || !M[q + 1] || !M[q - W] || !M[q + W])) B[q] = 1; }
  return B;
}
/** Distance (px) to the nearest set pixel of B (two-pass chamfer 3-4). */
function distance(B, W, H) {
  const Dm = new Float32Array(W * H).fill(1e9);
  for (let q = 0; q < W * H; q++) if (B[q]) Dm[q] = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = y * W + x; let d = Dm[q]; if (x > 0) d = Math.min(d, Dm[q - 1] + 3); if (y > 0) { d = Math.min(d, Dm[q - W] + 4 - 1); if (x > 0) d = Math.min(d, Dm[q - W - 1] + 4); if (x < W - 1) d = Math.min(d, Dm[q - W + 1] + 4); } Dm[q] = d; }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) { const q = y * W + x; let d = Dm[q]; if (x < W - 1) d = Math.min(d, Dm[q + 1] + 3); if (y < H - 1) { d = Math.min(d, Dm[q + W] + 3); if (x > 0) d = Math.min(d, Dm[q + W - 1] + 4); if (x < W - 1) d = Math.min(d, Dm[q + W + 1] + 4); } Dm[q] = d; }
  for (let q = 0; q < W * H; q++) Dm[q] /= 3;
  return Dm;
}
export function maskIoU(A, B) { let i = 0, u = 0; for (let q = 0; q < A.length; q++) { if (A[q] && B[q]) i++; if (A[q] || B[q]) u++; } return u ? i / u : 0; }
/**
 * Reference mask A against model mask B in one frame -> {iou, mean_px, worst_px, worst_at:[x,y], regions:[{col, row,
 * box:[x0,y0,x1,y1], missing, extra, share}], empty?}. missing = reference shape the model lacks; extra = model
 * outside the reference; share = that cell's part of all the differing pixels.
 */
export function compareMasks(A, B, W, H) {
  const ba = maskBox(A, W, H), bb = maskBox(B, W, H);
  if (!bb.area) return { iou: 0, mean_px: null, worst_px: null, regions: [], empty: 'model' };
  if (!ba.area) return { iou: 0, mean_px: null, worst_px: null, regions: [], empty: 'reference' };
  const EA = boundary(A, W, H), EB = boundary(B, W, H), DA = distance(EA, W, H), DB = distance(EB, W, H);
  let sum = 0, n = 0, worst = 0, wq = 0;
  for (let q = 0; q < W * H; q++) { if (EA[q]) { sum += DB[q]; n++; if (DB[q] > worst) { worst = DB[q]; wq = q; } } if (EB[q]) { sum += DA[q]; n++; if (DA[q] > worst) { worst = DA[q]; wq = q; } } }
  const x0 = Math.min(ba.x0, bb.x0), y0 = Math.min(ba.y0, bb.y0), x1 = Math.max(ba.x1, bb.x1), y1 = Math.max(ba.y1, bb.y1);
  const cells = []; let diff = 0;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cells.push({ col: c, row: r, box: [Math.round(x0 + ((x1 - x0) * c) / 3), Math.round(y0 + ((y1 - y0) * r) / 3), Math.round(x0 + ((x1 - x0) * (c + 1)) / 3), Math.round(y0 + ((y1 - y0) * (r + 1)) / 3)], missing: 0, extra: 0 });
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const q = y * W + x; if (!A[q] === !B[q]) continue;
    const cell = cells[Math.min(2, Math.floor(((y - y0) * 3) / (y1 - y0))) * 3 + Math.min(2, Math.floor(((x - x0) * 3) / (x1 - x0)))];
    if (A[q]) cell.missing++; else cell.extra++; diff++;
  }
  const regions = cells.filter((c) => c.missing + c.extra > 0).map((c) => ({ ...c, share: r3((c.missing + c.extra) / Math.max(1, diff)) })).sort((p, q) => q.share - p.share);
  return { iou: r3(maskIoU(A, B)), mean_px: r3(sum / Math.max(1, n)), worst_px: r3(worst), worst_at: [wq % W, (wq / W) | 0], regions, diff_px: diff, ref_area: ba.area, model_area: bb.area };
}
const COLS = ['left', 'centre', 'right'], ROWS = ['top', 'middle', 'bottom'];
export const regionName = (c) => (c.col === 1 && c.row === 1 ? 'centre' : `${ROWS[c.row]} ${COLS[c.col]}`);

/**
 * Proportions of a mask along its horizontal axis -> {aspect (vertical extent / length), ext:[9] (extent at 0.1 .. 0.9
 * of the length, as fractions of the length), hi:[9], lo:[9] (upper / lower edge above the box's base, fractions of
 * the length), branches:[{from, to, count}] (where a column crosses more than one piece), widest_at}.
 */
export function proportions(M, W, H) {
  const b = maskBox(M, W, H);
  if (!b.area) return null;
  const L = b.x1 - b.x0, Ht = b.y1 - b.y0, col = (x) => { let lo = -1, hi = -1, runs = 0, gap = 3; for (let y = b.y0; y < b.y1; y++) { if (M[y * W + x]) { if (lo < 0) lo = y; hi = y; if (gap >= 3) runs++; gap = 0; } else gap++; } return { lo, hi, runs }; };
  const cols = []; for (let x = b.x0; x < b.x1; x++) cols.push(col(x));
  const at = (f) => { const i = Math.min(L - 1, Math.max(0, Math.round(f * (L - 1)))), k = Math.max(1, Math.round(L * 0.01)); let lo = Infinity, hi = -Infinity; for (let j = Math.max(0, i - k); j <= Math.min(L - 1, i + k); j++) if (cols[j].lo >= 0) { lo = Math.min(lo, cols[j].lo); hi = Math.max(hi, cols[j].hi); } return hi < 0 ? { ext: 0, hi: 0, lo: 0 } : { ext: (hi - lo + 1) / L, hi: (b.y1 - lo) / L, lo: (b.y1 - 1 - hi) / L }; };
  const F = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9], S = F.map(at);
  const branches = []; let cur = null;
  cols.forEach((c, i) => { if (c.runs > 1) { if (cur && i - cur.end <= Math.max(2, L * 0.01)) { cur.end = i; cur.count = Math.max(cur.count, c.runs); } else { cur = { start: i, end: i, count: c.runs }; branches.push(cur); } } });
  let wi = 0, wm = -1; cols.forEach((c, i) => { const e = c.lo < 0 ? 0 : c.hi - c.lo; if (e > wm) { wm = e; wi = i; } });
  return { length_px: L, aspect: r3(Ht / L), ext: S.map((s) => r3(s.ext)), hi: S.map((s) => r3(s.hi)), lo: S.map((s) => r3(s.lo)), branches: branches.filter((x) => x.end - x.start >= L * 0.03).map((x) => ({ from: r3(x.start / L), to: r3((x.end + 1) / L), count: x.count })), widest_at: r3(wi / Math.max(1, L - 1)) };
}
/** Differences between a reference's proportions and the model's, worst first: [{what, reference, model, diff, say}]. */
export function proportionDiffs(view, R, Mo) {
  const tall = { top: 'width', bottom: 'width' }[view] ?? 'height', along = ['front', 'rear'].includes(view) ? 'width' : 'length', out = [];
  const add = (what, ref, model, say) => out.push({ what, reference: r3(ref), model: r3(model), diff: r3(model - ref), say });
  const word = (d, more, less) => (d > 0 ? more : less);
  add(`${tall} : ${along}`, R.aspect, Mo.aspect, `${view}: the model is ${word(Mo.aspect - R.aspect, tall === 'width' ? 'too wide' : 'too tall', tall === 'width' ? 'too narrow' : 'too flat')} overall (${tall} ${Mo.aspect} of the ${along}, the reference ${R.aspect})`);
  [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].forEach((f, i) => {
    add(`${tall} at ${f}`, R.ext[i], Mo.ext[i], `${view}: at ${f} of the ${along} the model is ${word(Mo.ext[i] - R.ext[i], tall === 'width' ? 'too wide' : 'too tall', tall === 'width' ? 'too narrow' : 'too thin')} (${Mo.ext[i]} vs ${R.ext[i]} of the ${along})`);
    if (tall === 'height') add(`underside at ${f}`, R.lo[i], Mo.lo[i], `${view}: at ${f} of the ${along} the model's underside sits ${word(Mo.lo[i] - R.lo[i], 'too high', 'too low')} (${Mo.lo[i]} vs ${R.lo[i]} of the ${along} above the lowest point)`);
  });
  const span = (B) => B.reduce((s, x) => s + x.to - x.from, 0), rs = span(R.branches), ms = span(Mo.branches);
  if (rs || ms) {
    add('branch span', rs, ms, `${view}: separate branches (arms, pods, booms) run along ${r3(rs)} of the reference's ${along} (${R.branches.map((x) => `${x.from}..${x.to} x${x.count}`).join(', ') || 'none'}) and ${r3(ms)} of the model's (${Mo.branches.map((x) => `${x.from}..${x.to} x${x.count}`).join(', ') || 'none'}): ${word(ms - rs, 'shorten or join the model\'s branches', 'the model\'s branches are too short or missing')}`);
  }
  add('widest point', R.widest_at, Mo.widest_at, `${view}: the model's ${tall === 'width' ? 'widest' : 'tallest'} point sits at ${Mo.widest_at} of the ${along}, the reference's at ${R.widest_at}`);
  return out.filter((d) => Math.abs(d.diff) >= 0.01).sort((p, q) => Math.abs(q.diff) - Math.abs(p.diff));
}

// ---------- drawing ----------
export function newImage(W, H, col = [24, 26, 31]) { const data = new Uint8ClampedArray(W * H * 4); for (let q = 0; q < W * H; q++) { data[q * 4] = col[0]; data[q * 4 + 1] = col[1]; data[q * 4 + 2] = col[2]; data[q * 4 + 3] = 255; } return { width: W, height: H, data }; }
export function blit(dst, src, dx, dy, w = src.width, h = src.height, alpha = 1) {
  for (let y = 0; y < h; y++) { const Y = dy + y; if (Y < 0 || Y >= dst.height) continue; const sy = Math.min(src.height - 1, Math.floor(((y + 0.5) * src.height) / h));
    for (let x = 0; x < w; x++) { const X = dx + x; if (X < 0 || X >= dst.width) continue; const s = (sy * src.width + Math.min(src.width - 1, Math.floor(((x + 0.5) * src.width) / w))) * 4, d = (Y * dst.width + X) * 4; for (let c = 0; c < 3; c++) dst.data[d + c] = dst.data[d + c] * (1 - alpha) + src.data[s + c] * alpha; } }
}
export function drawText(img, text, x, y, col = [225, 228, 234], k = 1) {
  let cx = x;
  for (const ch of String(text)) {
    const g = FONT[ch] || FONT[ch.toUpperCase()] || FONT['?']; if (!g) { cx += 4 * k; continue; }
    for (let gy = 0; gy < FONT_H; gy++) for (let gx = 0; gx < g[gy].length; gx++) if (g[gy][gx] === '1') for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) { const X = cx + gx * k + b, Y = y + gy * k + a; if (X >= 0 && Y >= 0 && X < img.width && Y < img.height) { const d = (Y * img.width + X) * 4; img.data[d] = col[0]; img.data[d + 1] = col[1]; img.data[d + 2] = col[2]; } }
    cx += (g[0].length + 1) * k;
  }
  return cx;
}
export function drawLine(img, a, b, col) {
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]))));
  for (let i = 0; i <= n; i++) { const X = Math.round(a[0] + ((b[0] - a[0]) * i) / n), Y = Math.round(a[1] + ((b[1] - a[1]) * i) / n); if (X >= 0 && Y >= 0 && X < img.width && Y < img.height) { const d = (Y * img.width + X) * 4; img.data[d] = col[0]; img.data[d + 1] = col[1]; img.data[d + 2] = col[2]; } }
}
export function drawLoop(img, P, col, tf = (p) => p) { for (let i = 0; i < P.length; i++) drawLine(img, tf(P[i]), tf(P[(i + 1) % P.length]), col); }
/** A mask resampled (nearest) into a W2 x H2 cell at offset, scale f. */
export function placeMask(M, W, H, W2, H2, ox, oy, f) {
  const out = new Uint8Array(W2 * H2);
  for (let y = 0; y < H2; y++) { const sy = Math.floor((y + 0.5 - oy) / f); if (sy < 0 || sy >= H) continue; for (let x = 0; x < W2; x++) { const sx = Math.floor((x + 0.5 - ox) / f); if (sx >= 0 && sx < W && M[sy * W + sx]) out[y * W2 + x] = 1; } }
  return out;
}
export const REF_COL = [255, 150, 40], MODEL_COL = [70, 200, 255];
/** The overlay cell: both shapes faint, the reference outline orange, the model outline cyan. */
export function overlayCell(A, B, W, H) {
  const img = newImage(W, H, [20, 22, 26]), EA = boundary(A, W, H), EB = boundary(B, W, H);
  for (let q = 0; q < W * H; q++) { const d = q * 4; if (A[q] && B[q]) { img.data[d] = 70; img.data[d + 1] = 74; img.data[d + 2] = 80; } else if (A[q]) { img.data[d] = 92; img.data[d + 1] = 52; img.data[d + 2] = 18; } else if (B[q]) { img.data[d] = 20; img.data[d + 1] = 62; img.data[d + 2] = 88; } }
  const thick = (E, col) => { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (E[y * W + x]) for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) { const X = x + b, Y = y + a; if (X < W && Y < H) { const d = (Y * W + X) * 4; img.data[d] = col[0]; img.data[d + 1] = col[1]; img.data[d + 2] = col[2]; } } };
  thick(EA, REF_COL); thick(EB, MODEL_COL);
  return img;
}

// ---------- a first mass from silhouettes ----------
/** Runs of set pixels down one column: [[y0, y1), ..]. */
function runs(M, W, H, x, min = 2) { const out = []; let s = -1; for (let y = 0; y <= H; y++) { const on = y < H && M[y * W + x]; if (on && s < 0) s = y; else if (!on && s >= 0) { if (y - s >= min) out.push([s, y]); s = -1; } } return out; }
/** Breakpoints (indices) of a sampled curve, by Douglas-Peucker. */
function breaks(vals, eps) { const P = vals.map((v, i) => [i, v]), S = rdpOpen(P, eps); return S.map((p) => p[0]); }
/**
 * A closed first mass (or several) from the silhouettes of a top view and a side view (and a front view for the
 * section shape). V = {top:{mask, W, H, fr}, side?, front?} with fr = {s, u0, v0} of each prepared reference.
 * The top outline gives the width at each station along z, the side outline the height, the front outline the shape
 * of the section (scaled into that box); stations sit where the outlines have corners. Pieces of the top outline that
 * run beside the centre piece become their own masses (split "branches"), else the widest span is filled.
 * -> {points:{id:[x,y,z]}, masses:[{id, faces, ridges}], info:[{id, stations, section_points, z:[z0,z1]}], symmetric}
 */
export function hullFromViews(V, o = {}) {
  const top = V.top, side = V.side, front = V.front;
  if (!top) throw new Error('from_refs needs top (a top-view ref) and side or front');
  const { W, H, fr } = top, zOf = (x) => fr.u0 + x * fr.s, xOf = (y) => fr.v0 - y * fr.s;
  let M = top.mask;
  const b = maskBox(M, W, H), L = b.x1 - b.x0;
  // symmetric about the centre row: both halves made the same
  const cy2 = b.y0 + b.y1 - 1; let same = 0, uni = 0;
  for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) { const a = M[y * W + x], m = M[(cy2 - y) * W + x]; if (a && m) same++; if (a || m) uni++; }
  const symmetric = uni > 0 && same / uni >= 0.86 && o.mirror !== false;
  if (symmetric) { const S = new Uint8Array(M.length); for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) if (M[y * W + x] || M[(cy2 - y) * W + x]) S[y * W + x] = 1; M = S; }
  const xMid = xOf((b.y0 + b.y1) / 2);
  // chains of runs along the length
  const split = o.split === 'branches' || o.split === true, cols = [];
  for (let x = b.x0; x < b.x1; x++) { const R = runs(M, W, H, x, Math.max(2, Math.round(L * 0.006))); cols.push(split ? R : R.length ? [[R[0][0], R[R.length - 1][1]]] : []); }
  const chains = [], open = [], midY = (b.y0 + b.y1) / 2, isMid = (r) => r[0] <= midY && midY < r[1];
  cols.forEach((R, ci) => {
    const next = [];
    for (const r of R) {
      const hit = open.filter((c) => c.last[0] < r[1] && r[0] < c.last[1]);
      // one piece going on; at a split or a merge the piece on the centre row keeps the centre chain
      let c = hit.length === 1 && R.filter((q) => hit[0].last[0] < q[1] && q[0] < hit[0].last[1]).length === 1 ? hit[0] : null;
      if (!c && isMid(r)) c = hit.find((h) => isMid(h.last) && !next.includes(h)) ?? null;
      if (!c) { c = { runs: [], start: ci }; chains.push(c); }
      c.runs.push(r); c.next = r; next.push(c);
    }
    for (const c of next) c.last = c.next;
    open.length = 0; open.push(...next);
  });
  // the centre chain = the one crossing the centre row for the longest
  const midRow = midY; let best = null, bestN = -1;
  for (const c of chains) { const n = c.runs.filter((r) => r[0] <= midRow && midRow < r[1]).length; c.centre = false; if (n > bestN) { bestN = n; best = c; } }
  best.centre = true;
  const keep = chains.filter((c) => c.centre || c.runs.length >= L * 0.05);
  // heights from the side view
  const sideAt = (z) => { if (!side) return null; const x = Math.round((z - side.fr.u0) / side.fr.s); if (x < 0 || x >= side.W) return null; const R = runs(side.mask, side.W, side.H, x, 1); return R.length ? [side.fr.v0 - R[R.length - 1][1] * side.fr.s, side.fr.v0 - R[0][0] * side.fr.s] : null; };
  const sb = side ? maskBox(side.mask, side.W, side.H) : null, fb = front ? maskBox(front.mask, front.W, front.H) : null;
  const yAll = sb ? [side.fr.v0 - sb.y1 * side.fr.s, side.fr.v0 - sb.y0 * side.fr.s] : fb ? [front.fr.v0 - fb.y1 * front.fr.s, front.fr.v0 - fb.y0 * front.fr.s] : [0, (b.y1 - b.y0) * fr.s * 0.5];
  // the section at a station: the front outline between the station's x limits. Its columns sit where the front
  // outline turns (found once per mass over its widest span, a step keeps both of its columns), pushed inside the
  // station's limits: every ring has the same points and each station has its own shape
  const Kmax = Math.max(3, Math.round(Number(o.section_points ?? 20) / 2)), ff = front ? front.fr : null;
  const frontCol = (x) => { const c = Math.max(0, Math.min(front.W - 1, Math.round((x - ff.u0) / ff.s - 0.5))); const R = runs(front.mask, front.W, front.H, c, 1); return R.length ? [ff.v0 - R[R.length - 1][1] * ff.s, ff.v0 - R[0][0] * ff.s] : null; };
  const chamfer = (t) => (0.3 * Math.max(0, Math.abs(2 * t - 1) - 0.6)) / 0.4;
  /** The column x positions of a mass spanning xa..xb. */
  const columnsOf = (xa, xb) => {
    if (!front) return [0, 0.2, 0.8, 1].map((t) => xa + (xb - xa) * t);
    const c0 = Math.max(0, Math.ceil((xa - ff.u0) / ff.s - 0.5)), c1 = Math.min(front.W - 1, Math.floor((xb - ff.u0) / ff.s - 0.5)), up = [], dn = [], xs = [];
    for (let c = c0; c <= c1; c++) { const R = runs(front.mask, front.W, front.H, c, 1); if (!R.length) continue; up.push(R[0][0]); dn.push(R[R.length - 1][1]); xs.push(ff.u0 + (c + 0.5) * ff.s); }
    if (xs.length < 3) return [0, 0.2, 0.8, 1].map((t) => xa + (xb - xa) * t);
    let eps = Math.max(1, xs.length * 0.012), B;
    for (let i = 0; i < 20; i++) { B = [...new Set([...breaks(up, eps), ...breaks(dn, eps)])].sort((p, q) => p - q); if (B.length <= Kmax) break; eps *= 1.35; }
    return B.map((k) => xs[k]);
  };
  const sectionAt = (X, a, bb2) => {
    const n = X.length, gap = Math.min(0.0005, (bb2 - a) / (n * 4)), cols = [], xs = [];
    const inside = [];
    for (let j = 0; j < n; j++) {
      const x = Math.max(a + j * gap, Math.min(bb2 - (n - 1 - j) * gap, X[j])); xs.push(x);
      if (!front) { const t = (x - a) / Math.max(1e-9, bb2 - a); cols.push([chamfer(t), 1 - chamfer(t)]); inside.push(cols[j]); continue; }
      // a column outside this station's limits folds onto the limit and keeps its own heights (held inside the
      // section there), so the wall between a narrow station and a wide one stays the wide one's shape
      const out = X[j] < a || X[j] > bb2, edge = frontCol(Math.max(a + ff.s * 0.5, Math.min(bb2 - ff.s * 0.5, X[j]))), own = out ? frontCol(X[j]) : edge;
      const c = !edge ? null : out && own ? [Math.max(edge[0], Math.min(edge[1], own[0])), Math.max(edge[0], Math.min(edge[1], own[1]))] : edge;
      cols.push(c); if (c && !out) inside.push(c);
    }
    const got = inside.length ? inside : cols.filter(Boolean);
    if (!got.length) return null;
    const lo = Math.min(...got.map((c) => c[0])), hi = Math.max(...got.map((c) => c[1]));
    return { xs, cols: cols.map((c) => c ?? [(lo + hi) / 2, (lo + hi) / 2]), lo, hi };
  };
  const points = {}, masses = [], info = [], maxSt = Math.max(3, Math.round(Number(o.stations ?? 14)));
  let nb = 0; const usedIds = new Set();
  for (const c of keep) {
    const n = c.runs.length, hiX = c.runs.map((r) => xOf(r[0])), loX = c.runs.map((r) => xOf(r[1])), zs = c.runs.map((_, i) => zOf(b.x0 + c.start + i + 0.5));
    const xa = Math.min(...loX), xb = Math.max(...hiX), cx = (xa + xb) / 2;
    const base = c.centre ? (o.as ?? 'fuselage') : symmetric && Math.abs(cx - xMid) > fr.s * 2 ? `arm_${cx > xMid ? 'l' : 'r'}` : 'branch';
    let id = base; for (let k = 2; usedIds.has(id); k++) id = `${base}${k}`;
    usedIds.add(id); if (!c.centre) nb++;
    const pre = (c.centre ? 'f' : id.replace(/^arm_/, 'a').replace(/^branch/, 'b')) + 's';
    const sideR = zs.map((z) => sideAt(z));
    // stations where an edge turns (a step keeps both of its columns)
    let eps = L * 0.012, st;
    for (let i = 0; i < 20; i++) {
      const S = new Set([0, n - 1, ...breaks(hiX.map((v) => v / fr.s), eps), ...breaks(loX.map((v) => v / fr.s), eps), ...(c.centre && side ? [...breaks(sideR.map((v) => (v ? v[0] : yAll[0]) / fr.s), eps), ...breaks(sideR.map((v) => (v ? v[1] : yAll[1]) / fr.s), eps)] : [])]);
      st = [...S].sort((p, q) => p - q);
      if (st.length <= maxSt) break; eps *= 1.35;
    }
    if (st.length < 2) continue;
    const X = columnsOf(xa, xb), Kc = X.length, minSz = Math.max(fr.s * 2, (b.x1 - b.x0) * fr.s * 0.004), K = Kc * 2, pid = (i, j) => `${pre}${i}_${j}`;
    let fromFront = false;
    st.forEach((si, i) => {
      let a = loX[si], bb2 = hiX[si];
      if (bb2 - a < minSz) { const m = (a + bb2) / 2; a = m - minSz / 2; bb2 = m + minSz / 2; }
      const sec0 = sectionAt(X, a, bb2), sec = sec0 ?? { xs: X.map((_, j) => a + ((bb2 - a) * j) / (Kc - 1)), cols: X.map((_, j) => [chamfer(j / (Kc - 1)), 1 - chamfer(j / (Kc - 1))]), lo: 0, hi: 1 };
      if (front && sec0) fromFront = true;
      // heights: the centre piece fills the side outline at this station; a branch keeps the front outline's own heights
      let y0 = sec.lo, y1 = sec.hi;
      if (c.centre || !front) { const sr = sideR[si] ?? yAll; y0 = sr[0]; y1 = sr[1]; }
      if (y1 - y0 < minSz) { const m = (y0 + y1) / 2; y0 = m - minSz / 2; y1 = m + minSz / 2; }
      const span = Math.max(1e-9, sec.hi - sec.lo), my = (y) => y0 + ((y - sec.lo) / span) * (y1 - y0), xs = (j) => sec.xs[j] - (symmetric ? xMid : 0);
      for (let j = 0; j < Kc; j++) { points[pid(i, j)] = [r4(xs(j)), r4(my(sec.cols[j][1])), r4(zs[si])]; points[pid(i, K - 1 - j)] = [r4(xs(j)), r4(my(sec.cols[j][0])), r4(zs[si])]; }
    });
    const ring = (i) => Array.from({ length: K }, (_, j) => pid(i, j));
    const faces = [ring(0).slice().reverse()];
    for (let i = 0; i + 1 < st.length; i++) for (let j = 0; j < K; j++) { const k = (j + 1) % K; faces.push([pid(i, j), pid(i, k), pid(i + 1, k), pid(i + 1, j)]); }
    faces.push(ring(st.length - 1));
    // ridges: along the length at the four corners of the section
    const ridges = [0, Kc - 1, Kc, K - 1].map((j) => st.map((_, i) => pid(i, j)));
    masses.push({ id, faces, ridges });
    info.push({ id, stations: st.length, section_points: K, z: [r3(zs[0]), r3(zs[n - 1])], section: fromFront ? 'front outline at each station' : 'default (chamfered box)' });
  }
  if (!masses.length) throw new Error('from_refs: the top outline gave no mass (is the top ref a clean silhouette? check refs {outline:{id}})');
  return { points, masses, info, symmetric, x_shift: symmetric ? r4(xMid) : 0 };
}
/** Triangles of form-style masses (faces as point id lists), fan triangulated: for agreement scores. */
export function massTris(points, masses) {
  const out = [];
  for (const m of masses) for (const f of m.faces) for (let i = 1; i + 1 < f.length; i++) out.push(...points[f[0]], ...points[f[i]], ...points[f[i + 1]]);
  return Float64Array.from(out);
}

/**
 * The shift [dx, dy] (px) of mask B that overlaps mask A best (IoU), searched within frac of the frame: a coarse pass
 * on shrunk masks, then a fine pass. Position is then free of one part sticking out of the model's bounds.
 */
export function bestShift(A, B, W, H, frac = 0.25) {
  const k = Math.max(1, Math.ceil(W / 96)), w = Math.ceil(W / k), h = Math.ceil(H / k), a = new Uint8Array(w * h), b = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = Math.min(H - 1, y * k + (k >> 1)) * W + Math.min(W - 1, x * k + (k >> 1)); a[y * w + x] = A[q]; b[y * w + x] = B[q]; }
  const iou = (P, Q, pw, ph, dx, dy, stp) => { let i = 0, u = 0; for (let y = 0; y < ph; y += stp) for (let x = 0; x < pw; x += stp) { const sx = x - dx, sy = y - dy, m = sx >= 0 && sy >= 0 && sx < pw && sy < ph && Q[sy * pw + sx], r = P[y * pw + x]; if (r && m) i++; if (r || m) u++; } return u ? i / u : 0; };
  const R = Math.max(1, Math.round(w * frac)); let best = iou(a, b, w, h, 0, 0, 1) + 1e-9, bx = 0, by = 0;
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const v = iou(a, b, w, h, dx, dy, 1); if (v > best) { best = v; bx = dx; by = dy; } }
  // fine pass round the coarse best and round no shift at all; a shift is kept only when it really overlaps better
  const fine = (cx, cy) => { let fx = cx, fy = cy, fb = iou(A, B, W, H, cx, cy, 1); for (let dy = -k; dy <= k; dy++) for (let dx = -k; dx <= k; dx++) { if (!dx && !dy) continue; const v = iou(A, B, W, H, cx + dx, cy + dy, 1); if (v > fb + 1e-9) { fb = v; fx = cx + dx; fy = cy + dy; } } return [fx, fy, fb]; };
  const z = k > 1 ? fine(0, 0) : [0, 0, iou(A, B, W, H, 0, 0, 1)], c = bx || by ? (k > 1 ? fine(bx * k, by * k) : [bx, by, iou(A, B, W, H, bx, by, 1)]) : z;
  return c[2] > z[2] + 0.002 ? [c[0], c[1]] : [z[0], z[1]];
}
