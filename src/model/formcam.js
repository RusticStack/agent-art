// FM1 B: cameras fitted to reference images and 3D points placed by clicking those images.
// Camera = {pos, look, up?:[0,1,0], fov (VERTICAL degrees), size:[W,H] (the image's pixels), offset?:[ox,oy]}:
//   u = W/2 + ox*W + f*(q.x)/d, v = H/2 - oy*H - f*(q.y)/d, f = H/2/tan(fov/2), d = depth along the view axis.
// This is the convention of compare's perspective fit and of preview's placed camera, so one camera object
// fits, renders and solves the same pixels.
import { plausibility, lowered } from './formcues.js';

const D2R = Math.PI / 180;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-15 ? mul(a, 1 / l) : [0, 0, 0]; };
const r3 = (x) => Math.round(x * 1000) / 1000;

/** Basis + projector of a camera. -> {pos, xc, yc, zc, f, cx, cy, W, H, project(X) -> [u, v, depth] | null, ray(u, v) -> dir} */
export function camOf(c) {
  if (!c || !Array.isArray(c.pos) || !Array.isArray(c.look)) throw new Error('camera needs pos:[x,y,z] and look:[x,y,z] (metres), fov (vertical degrees) and size:[W,H] (image pixels); or fit:{pairs} to solve them');
  const size = c.size ?? [512, 512], W = Number(size[0]), H = Number(size[1]);
  if (!(W > 0 && H > 0)) throw new Error('camera size must be [W, H] image pixels');
  const pos = c.pos.map(Number), zc = unit(sub(pos, c.look.map(Number)));
  let up = c.up ? unit(c.up) : [0, 1, 0];
  if (Math.abs(dot(up, zc)) > 0.999) up = [0, 0, -1];
  const xc = unit(cross(up, zc)), yc = cross(zc, xc);
  const fov = Number(c.fov ?? 40), f = H / 2 / Math.tan((fov / 2) * D2R);
  const off = c.offset ?? [0, 0], cx = W / 2 + Number(off[0]) * W, cy = H / 2 - Number(off[1]) * H;
  return {
    pos, xc, yc, zc, f, cx, cy, W, H, fov,
    project(X) { const q = sub(X, pos), d = -dot(q, zc); if (d < 1e-6) return null; return [cx + (f * dot(q, xc)) / d, cy - (f * dot(q, yc)) / d, d]; },
    ray(u, v) { return unit(add(add(mul(xc, (u - cx) / f), mul(yc, (cy - v) / f)), mul(zc, -1))); },
  };
}
/** A camera object from a basis (the fit's output form). */
function camFrom(pos, xc, yc, zc, f, cx, cy, W, H, dist) {
  return { pos: pos.map(r3), look: sub(pos, mul(zc, dist)).map(r3), up: yc.map((v) => Math.round(v * 1e4) / 1e4), fov: r3((2 * Math.atan(H / 2 / f)) / D2R), fov_axis: 'vertical', size: [W, H], offset: [Math.round(((cx - W / 2) / W) * 1e4) / 1e4, Math.round(((H / 2 - cy) / H) * 1e4) / 1e4] };
}

// ---------- linear algebra ----------
/** Eigen decomposition of a symmetric n x n matrix (Jacobi). -> {values, vectors (columns)} */
function jacobi(A0, n) {
  const A = A0.slice(), V = new Float64Array(n * n);
  for (let i = 0; i < n; i++) V[i * n + i] = 1;
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += A[p * n + q] ** 2;
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      const apq = A[p * n + q];
      if (Math.abs(apq) < 1e-300) continue;
      const th = (A[q * n + q] - A[p * n + p]) / (2 * apq), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) { const akp = A[k * n + p], akq = A[k * n + q]; A[k * n + p] = c * akp - s * akq; A[k * n + q] = s * akp + c * akq; }
      for (let k = 0; k < n; k++) { const apk = A[p * n + k], aqk = A[q * n + k]; A[p * n + k] = c * apk - s * aqk; A[q * n + k] = s * apk + c * aqk; }
      for (let k = 0; k < n; k++) { const vkp = V[k * n + p], vkq = V[k * n + q]; V[k * n + p] = c * vkp - s * vkq; V[k * n + q] = s * vkp + c * vkq; }
    }
  }
  return { values: Array.from({ length: n }, (_, i) => A[i * n + i]), vectors: V };
}
function solveN(A, b, n) {
  const M = A.slice(), x = b.slice();
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r * n + c]) > Math.abs(M[p * n + c])) p = r;
    if (Math.abs(M[p * n + c]) < 1e-14) return null;
    if (p !== c) { for (let k = 0; k < n; k++) [M[c * n + k], M[p * n + k]] = [M[p * n + k], M[c * n + k]]; [x[c], x[p]] = [x[p], x[c]]; }
    for (let r = 0; r < n; r++) { if (r === c) continue; const f = M[r * n + c] / M[c * n + c]; if (!f) continue; for (let k = c; k < n; k++) M[r * n + k] -= f * M[c * n + k]; x[r] -= f * x[c]; }
  }
  return x.map((v, i) => v / M[i * n + i]);
}
const rotV = (v, axis, ang) => { // Rodrigues
  const c = Math.cos(ang), s = Math.sin(ang), k = axis;
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
};

// ---------- fit from correspondences ----------
/**
 * Fit a camera to marked pairs [{image:[u,v], world:[x,y,z]}] on a W x H image. 6+ pairs: direct linear solve then
 * refinement of every parameter; 4-5 pairs: refinement from `guess` (a camera) with the offset fixed (and fov if
 * given). -> {camera, rms_px, errors_px, confidence, note?}
 */
export function fitPairs(pairs, W, H, guess = null, opts = {}) {
  const n = pairs.length;
  if (n < 4) throw new Error(`camera fit needs at least 4 marked pairs {image:[u,v], world:[x,y,z]|"<point id>"} (6+ without a starting camera); got ${n}`);
  const Xc = pairs.reduce((s, p) => add(s, p.world), [0, 0, 0]).map((v) => v / n);
  let init = null;
  if (n >= 6) init = dlt(pairs, W, H, Xc);
  if (!init && guess) { const c = camOf({ ...guess, size: [W, H] }); init = { pos: c.pos, xc: c.xc, yc: c.yc, zc: c.zc, f: c.f, cx: c.cx, cy: c.cy }; }
  if (!init) throw new Error(n >= 6 ? 'camera fit: the marked points are degenerate (all on one line or plane seen edge-on); mark points spread over the object in depth' : 'camera fit with 4-5 pairs needs a starting camera (pos, look, fov) or 6+ pairs');
  const fFree = !(opts.fov !== undefined || (n < 6 && guess && guess.fov !== undefined));
  if (opts.fov !== undefined) init.f = H / 2 / Math.tan((Number(opts.fov) / 2) * D2R);
  const diag = Math.hypot(W, H), gy = opts.ground !== undefined ? Number(opts.ground) : null;
  const errsOf = (r) => pairs.map((p) => { const q = projectB(r, p.world); return q ? Math.hypot(q[0] - p.image[0], q[1] - p.image[1]) : Infinity; });
  const rmsOf = (e) => Math.sqrt(e.reduce((s, x) => s + x * x, 0) / n);
  // X2: candidates: the linear solve and the starting camera (a prior, also with 6+ pairs), each with the principal
  // point centred and (6+ pairs, unless fix_offset) free. A free offset is kept only when it clearly fits better (a
  // cropped or shifted image) or cropped:true says so; an upside-down or under-the-ground camera is never chosen.
  const starts = [{ ...init }];
  if (guess && n >= 6) { const c = camOf({ ...guess, size: [W, H] }); starts.push({ pos: c.pos, xc: c.xc, yc: c.yc, zc: c.zc, f: opts.fov !== undefined ? init.f : c.f, cx: c.cx, cy: c.cy }); }
  const modes = n < 6 ? ['keep'] : opts.fix_offset ? ['centred'] : opts.cropped ? ['free'] : ['centred', 'free'];
  const cand = [];
  for (const s0 of starts) for (const mode of modes) {
    const s = mode === 'centred' ? { ...s0, cx: W / 2, cy: H / 2 } : s0;
    const r = refine(pairs, s, { pp: mode === 'free', f: fFree }), e = errsOf(r);
    const upright = dot(r.yc, [0, 1, 0]) > 0, above = gy === null || r.pos[1] > gy;
    cand.push({ r, e, rms: rmsOf(e), mode, ok: upright && above, upright, above, prior: s0 !== starts[0] });
  }
  const better = (a, b) => (a.ok !== b.ok ? a.ok : a.rms < b.rms);
  const bestOf = (L) => L.reduce((a, c) => (!a || better(c, a) ? c : a), null);
  let pick = bestOf(cand.filter((c) => c.mode !== 'free')) ?? bestOf(cand);
  const fr = bestOf(cand.filter((c) => c.mode === 'free'));
  if (fr && (opts.cropped || (pick && fr.ok && (!pick.ok || (fr.rms < pick.rms * 0.6 && (pick.rms - fr.rms > diag * 0.002 || fr.rms < diag * 0.0002) && Math.abs(fr.r.cx - W / 2) < W * 0.5 && Math.abs(fr.r.cy - H / 2) < H * 0.5))))) pick = fr;
  const { r, e: errs, rms } = pick;
  const order = errs.map((x, i) => [i, x]).sort((a, b) => b[1] - a[1]), worst = order.slice(0, 3).map(([i, x]) => `pair ${i} (${r3(x)} px)`).join(', ');
  // X2: a fit that does not explain the marks is refused, not stored with a note
  if (opts.strict && (!pick.ok || !(rms <= diag * 0.03))) {
    const why = !pick.upright ? 'the solved camera is upside down' : !pick.above ? `the solved camera is under the ground plane y ${gy}` : `the pairs disagree (rms ${r3(rms)} px)`;
    throw new Error(`camera fit refused: ${why}. Worst pairs: ${worst}; check their image and world points or drop them (residuals px: ${errs.map((x) => r3(x)).join(', ')})`);
  }
  const dist = Math.max(1e-3, -dot(sub(Xc, r.pos), r.zc));
  const dof = 2 * n - (6 + (fFree ? 1 : 0) + (pick.mode === 'free' ? 2 : 0));
  const conf0 = !Number.isFinite(rms) ? 'none' : rms > diag * 0.02 ? 'low' : dof < 2 ? 'low (few spare pairs: add 2+ more marks)' : rms > diag * 0.006 ? 'medium' : 'high';
  // X5: plausibility (fov 10-90 deg, the camera within 12 x the marked points' size, above the ground): lowers the confidence and says why
  const lo3 = [0, 1, 2].map((k) => Math.min(...pairs.map((p) => p.world[k]))), hi3 = [0, 1, 2].map((k) => Math.max(...pairs.map((p) => p.world[k])));
  const plaus = plausibility({ fov: (2 * Math.atan(H / 2 / r.f)) / D2R, dist: Math.hypot(...sub(r.pos, Xc)), extent: Math.hypot(...sub(hi3, lo3)), height: gy === null ? null : r.pos[1] - gy });
  const confidence = conf0 === 'none' ? conf0 : lowered(conf0, plaus);
  const lookDown = r3(Math.asin(Math.max(-1, Math.min(1, r.zc[1]))) / D2R);
  const offsetMode = pick.mode === 'free' ? (opts.cropped ? 'free (cropped:true)' : 'free (fits clearly better: the image looks cropped or shifted)') : pick.mode === 'centred' ? 'centred (cropped:true frees it)' : 'kept from the starting camera';
  return { camera: camFrom(r.pos, r.xc, r.yc, r.zc, r.f, r.cx, r.cy, W, H, dist), rms_px: r3(rms), errors_px: errs.map(r3), worst_pairs: worst, confidence, offset_mode: offsetMode, look_down_deg: lookDown, ...(pick.prior ? { from: 'the starting camera (it fit better than the linear solve)' } : {}), ...(rms > diag * 0.02 || plaus.length ? { note: [...(rms > diag * 0.02 ? [`pairs disagree (rms ${r3(rms)} px): the worst is pair ${order[0][0]}; check its image point and world point`] : []), ...plaus].join('; ') } : {}) };
}
function projectB(b, X) { const q = sub(X, b.pos), d = -dot(q, b.zc); if (d < 1e-6) return null; return [b.cx + (b.f * dot(q, b.xc)) / d, b.cy - (b.f * dot(q, b.yc)) / d]; }
function dlt(pairs, W, H, Xc) {
  // normalise: image centred and scaled, world centred and scaled
  const s2 = 2 / Math.max(W, H), S = Math.max(1e-9, Math.sqrt(pairs.reduce((s, p) => s + dot(sub(p.world, Xc), sub(p.world, Xc)), 0) / pairs.length));
  const AtA = new Float64Array(144);
  for (const p of pairs) {
    const X = mul(sub(p.world, Xc), 1 / S), u = (p.image[0] - W / 2) * s2, v = (p.image[1] - H / 2) * s2;
    const rows = [[...X, 1, 0, 0, 0, 0, ...mul(X, -u), -u], [0, 0, 0, 0, ...X, 1, ...mul(X, -v), -v]];
    for (const r of rows) for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) AtA[i * 12 + j] += r[i] * r[j];
  }
  const { values, vectors } = jacobi(AtA, 12);
  let k = 0; for (let i = 1; i < 12; i++) if (values[i] < values[k]) k = i;
  let Pm = Array.from({ length: 12 }, (_, i) => vectors[i * 12 + k]);
  const m3 = Pm.slice(8, 11), n3 = Math.hypot(...m3);
  if (n3 < 1e-12) return null;
  Pm = Pm.map((v) => v / n3);
  // sign: points in front (m3.X + p34 > 0)
  const front = pairs.reduce((s, p) => s + (dot(Pm.slice(8, 11), mul(sub(p.world, Xc), 1 / S)) + Pm[11] > 0 ? 1 : -1), 0);
  if (front < 0) Pm = Pm.map((v) => -v);
  const m1 = Pm.slice(0, 3), m2 = Pm.slice(4, 7), r3v = Pm.slice(8, 11);
  // camera centre in normalised world: solve M C = -p4
  const M = [...m1, ...m2, ...r3v], C = solveN(M, [-Pm[3], -Pm[7], -Pm[11]], 3);
  if (!C) return null;
  const cxn = dot(m1, r3v), cyn = dot(m2, r3v);
  const a1 = sub(m1, mul(r3v, cxn)), a2 = sub(m2, mul(r3v, cyn)), fx = Math.hypot(...a1), fy = Math.hypot(...a2);
  if (!(fx > 1e-9 && fy > 1e-9)) return null;
  const xc = mul(a1, 1 / fx), zc = mul(r3v, -1);
  return { pos: add(mul(C, S), Xc), xc, yc: unit(cross(zc, xc)), zc, f: (fx + fy) / 2 / s2, cx: cxn / s2 + W / 2, cy: cyn / s2 + H / 2 };
}
/** Levenberg-Marquardt on pos (3), rotation (3), f (1), principal point (2). */
function refine(pairs, b0, free) {
  let b = { ...b0, xc: unit(b0.xc), zc: unit(b0.zc) };
  b.yc = cross(b.zc, b.xc);
  const resid = (bb) => { const r = []; for (const p of pairs) { const q = projectB(bb, p.world); if (!q) { r.push(1e4, 1e4); continue; } r.push(q[0] - p.image[0], q[1] - p.image[1]); } return r; };
  const scale = Math.max(1e-3, Math.hypot(...sub(b.pos, pairs[0].world)));
  const apply = (bb, x) => {
    let { xc, yc, zc } = bb;
    const w = [x[3], x[4], x[5]], ang = Math.hypot(...w);
    if (ang > 1e-12) { const ax = mul(w, 1 / ang); xc = rotV(xc, ax, ang); yc = rotV(yc, ax, ang); zc = rotV(zc, ax, ang); }
    return { pos: add(bb.pos, [x[0] * scale, x[1] * scale, x[2] * scale]), xc, yc, zc, f: bb.f * Math.exp(free.f ? x[6] : 0), cx: bb.cx + (free.pp ? x[7] * bb.f : 0), cy: bb.cy + (free.pp ? x[8] * bb.f : 0) };
  };
  const NP = 9;
  let r = resid(b), cost = r.reduce((s, v) => s + v * v, 0), lam = 1e-3;
  for (let it = 0; it < 100; it++) {
    const J = [];
    for (let k = 0; k < NP; k++) {
      if ((k === 6 && !free.f) || (k >= 7 && !free.pp)) { J.push(r.map(() => 0)); continue; }
      const x = new Array(NP).fill(0); x[k] = 1e-6;
      const r2 = resid(apply(b, x));
      J.push(r2.map((v, i) => (v - r[i]) / 1e-6));
    }
    const A = new Float64Array(NP * NP), g = new Array(NP).fill(0);
    for (let i = 0; i < NP; i++) { for (let j = 0; j < NP; j++) { let s = 0; for (let q = 0; q < r.length; q++) s += J[i][q] * J[j][q]; A[i * NP + j] = s; } let s = 0; for (let q = 0; q < r.length; q++) s += J[i][q] * r[q]; g[i] = -s; }
    let improved = false;
    for (let tries = 0; tries < 8; tries++) {
      const A2 = A.slice();
      for (let i = 0; i < NP; i++) A2[i * NP + i] = A2[i * NP + i] * (1 + lam) + (A2[i * NP + i] === 0 ? 1 : 1e-12);
      const dx = solveN(A2, g, NP);
      if (!dx) { lam *= 10; continue; }
      const nb = apply(b, dx), nr = resid(nb), nc = nr.reduce((s, v) => s + v * v, 0);
      if (nc < cost) { b = nb; b.xc = unit(b.xc); b.zc = unit(b.zc); b.yc = cross(b.zc, b.xc); r = nr; const done = cost - nc < 1e-10 * cost; cost = nc; lam = Math.max(1e-9, lam / 5); improved = true; if (done) it = 1e9; break; }
      lam *= 10;
    }
    if (!improved) break;
  }
  return b;
}

// ---------- points from clicks ----------
/** Nearest point to a set of rays [{o, d}] (least squares) + its conditioning (smallest eigenvalue / largest). */
function nearestToRays(rays) {
  const A = new Float64Array(9), b = [0, 0, 0];
  for (const { o, d } of rays) {
    const M = [1 - d[0] * d[0], -d[0] * d[1], -d[0] * d[2], -d[1] * d[0], 1 - d[1] * d[1], -d[1] * d[2], -d[2] * d[0], -d[2] * d[1], 1 - d[2] * d[2]];
    for (let i = 0; i < 9; i++) A[i] += M[i];
    for (let i = 0; i < 3; i++) b[i] += M[i * 3] * o[0] + M[i * 3 + 1] * o[1] + M[i * 3 + 2] * o[2];
  }
  const { values } = jacobi(A, 3), mx = Math.max(...values), mn = Math.min(...values);
  return { X: solveN(A, b, 3), cond: mx > 0 ? mn / mx : 0 };
}
/**
 * Solve one pick {id, cam, image:[u,v], on, twin?, also?}. cams: {name: camOf}. P: Map of known points (metres).
 * surface(name) -> triangles [[a,b,c], ..] (metres) of a mass. -> {id, at:[x,y,z], error_px:{cam: px}, how} or throws.
 */
export function solvePick(pk, cams, P, surface) {
  const where = `pick "${pk && pk.id}"`;
  if (!pk || typeof pk.id !== 'string') throw new Error('each pick needs id (the new point id), cam, image:[u,v] (pixels from the image top-left) and on');
  const cam = cams[pk.cam];
  if (!cam) throw new Error(`${where}: cam "${pk.cam}" is not in form.cameras (${Object.keys(cams).join(', ') || 'none'})`);
  const uv = pk.image;
  if (!Array.isArray(uv) || uv.length !== 2) throw new Error(`${where}: image must be [u, v] pixels`);
  const o = cam.pos, d = cam.ray(uv[0], uv[1]);
  const rays = [{ o, d }];
  for (const [i, x] of (pk.also ?? []).entries()) {
    const c2 = cams[x && x.cam];
    if (!c2 || !Array.isArray(x.image)) throw new Error(`${where} also[${i}] must be {cam:"<another camera>", image:[u,v]}`);
    rays.push({ o: c2.pos, d: c2.ray(x.image[0], x.image[1]) });
  }
  const on = pk.on;
  let X, how;
  if (on === 'symmetry') {
    if (!Array.isArray(pk.twin)) throw new Error(`${where}: on:"symmetry" needs twin:[u,v] (where the mirrored point, at -x, shows in the same image)`);
    const d2 = cam.ray(pk.twin[0], pk.twin[1]);
    rays.push({ o: [-o[0], o[1], o[2]], d: [-d2[0], d2[1], d2[2]] });
    const r = nearestToRays(rays);
    if (!r.X || r.cond < 2e-4) throw new Error(`${where}: the point and its twin give almost the same ray (the camera looks along x, or the twin is mis-marked): mark the pair in a view that sees both sides apart, or use on:{plane} / {ray_depth}`);
    X = r.X; how = rays.length > 2 ? 'symmetry + triangulation' : 'symmetry';
  } else if (on && typeof on === 'object' && on.plane) {
    const pl = on.plane;
    let n, dd;
    if (Array.isArray(pl.n)) { n = unit(pl.n); dd = Number(pl.d ?? 0); } else {
      const ax = ['x', 'y', 'z'].find((a) => pl[a] !== undefined);
      if (!ax) throw new Error(`${where}: plane must be {x|y|z: value} or {n:[..], d}`);
      n = [0, 0, 0]; n['xyz'.indexOf(ax)] = 1; dd = Number(pl[ax]);
    }
    const den = dot(n, d);
    if (Math.abs(den) < 0.05) throw new Error(`${where}: the view ray grazes that plane (angle ${r3(Math.asin(Math.min(1, Math.abs(den))) / D2R)} deg): the solve is ill-conditioned; use another plane, a line or a second image`);
    const t = (dd - dot(n, o)) / den;
    if (t <= 0) throw new Error(`${where}: that plane is behind the camera along this pixel`);
    X = add(o, mul(d, t)); how = 'plane';
  } else if (on && typeof on === 'object' && on.ray_depth !== undefined) {
    X = add(o, mul(d, Number(on.ray_depth))); how = 'ray depth';
  } else if (on && typeof on === 'object' && Array.isArray(on.line)) {
    const [p, q] = on.line.map((id) => { const v = typeof id === 'string' ? P.get(id) : id; if (!v) throw new Error(`${where}: line point ${JSON.stringify(id)} is not a known point`); return v; });
    const e = unit(sub(q, p)), w0 = sub(o, p), a = dot(d, d), bb = dot(d, e), c = dot(e, e), dd = dot(d, w0), ee = dot(e, w0), den = a * c - bb * bb;
    if (den < 1e-4) throw new Error(`${where}: the view ray runs along that line (parallel): ill-conditioned; pick on another line or plane`);
    const s = (bb * ee - c * dd) / den, t = (a * ee - bb * dd) / den;
    void s; X = add(p, mul(e, t)); how = 'line';
  } else if (on && typeof on === 'object' && on.surface !== undefined) {
    const T = surface(on.surface);
    let best = Infinity;
    for (const [A, B, C] of T) {
      const e1 = sub(B, A), e2 = sub(C, A), h = cross(d, e2), det = dot(e1, h);
      if (Math.abs(det) < 1e-14) continue;
      const f = 1 / det, s = sub(o, A), u = f * dot(s, h); if (u < 0 || u > 1) continue;
      const qq = cross(s, e1), v = f * dot(d, qq); if (v < 0 || u + v > 1) continue;
      const t = f * dot(e2, qq); if (t > 1e-6 && t < best) best = t;
    }
    if (!Number.isFinite(best)) throw new Error(`${where}: that pixel misses mass "${on.surface}" (overlay the model on the image to see where it sits)`);
    X = add(o, mul(d, best)); how = 'surface';
  } else if (rays.length >= 2) {
    const r = nearestToRays(rays);
    if (!r.X || r.cond < 2e-4) throw new Error(`${where}: the two images see this point from almost the same direction: triangulation is ill-conditioned; use views at least 10 degrees apart`);
    X = r.X; how = 'triangulation';
  } else throw new Error(`${where}: on must be "symmetry" (+ twin), {plane:{x|y|z:value}}, {ray_depth:m}, {line:["p","q"]}, {surface:"<mass>"}, or give also:[{cam, image}] from a second image`);
  const err = {};
  const e0 = cam.project(X); err[pk.cam] = e0 ? r3(Math.hypot(e0[0] - uv[0], e0[1] - uv[1])) : null;
  for (const x of pk.also ?? []) { const q = cams[x.cam].project(X); err[x.cam] = q ? r3(Math.hypot(q[0] - x.image[0], q[1] - x.image[1])) : null; }
  if (on === 'symmetry') { const q = cam.project([-X[0], X[1], X[2]]); err.twin = q ? r3(Math.hypot(q[0] - pk.twin[0], q[1] - pk.twin[1])) : null; }
  return { id: pk.id, at: X.map((v) => Math.round(v * 1e5) / 1e5), error_px: err, how };
}

/** Reprojection error (px) of every form point that a pick placed, per camera, for the reply after each build. */
export function reprojection(picks, cams, P) {
  const out = [];
  for (const pk of picks || []) {
    const X = P.get(pk.id), c = cams[pk.cam];
    if (!X || !c) continue;
    const q = c.project(X);
    out.push({ id: pk.id, px: q ? r3(Math.hypot(q[0] - pk.image[0], q[1] - pk.image[1])) : null });
  }
  return out;
}
