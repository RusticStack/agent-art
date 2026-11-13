// X8 item 1: the cue fit as one least-squares solve over every cue, in pixels.
// World: y up, the floor at y = 0, the symmetry plane at x = 0 (held vertical), floor line family a at yaw `theta`
// from world x (solved when mirror pairs are given, so a model yawed against the floor lines still fits).
// Unknowns: the camera's rotation (3), the focal length (unless fov is given), the principal point (principal:"solve"),
// the floor yaw (ground + symmetry), the camera's offset from the symmetry plane (symmetry). The camera height is 1
// during the solve; lengths set the scale after it.
// Cues (each adds constraints): ground line families (1 per line), upright edges (1 per line), mirror pairs (1 per
// pair: the pair point is solved inside), circles seen as ellipses (2 per ellipse, n - 3 per rim point list), right
// angles on the floor (1), rectangles of known aspect on the floor (4), extra lengths (1 each after the first).
// check:[..] cues are not used in the solve; their residuals are reported (a hold-out test of the camera).
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-15 ? mul(a, 1 / l) : [0, 0, 0]; };
const r3 = (x) => Math.round(x * 1000) / 1000;
const D2R = Math.PI / 180;
const isUV = (p) => Array.isArray(p) && p.length === 2 && p.every((x) => Number.isFinite(Number(x)));
const isSeg = (s) => Array.isArray(s) && s.length === 2 && s.every(isUV);
const uv = (p) => [Number(p[0]), Number(p[1])];
const rotV = (v, k, ang) => { const c = Math.cos(ang), s = Math.sin(ang); return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c))); };
const mirror = (p) => [-p[0], p[1], p[2]];

/** Gaussian elimination on an n x n system (row-major). -> x or null. */
function solveN(A, b, n) {
  const M = A.slice(), x = b.slice();
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r * n + c]) > Math.abs(M[p * n + c])) p = r;
    if (Math.abs(M[p * n + c]) < 1e-300) return null;
    if (p !== c) { for (let k = 0; k < n; k++) [M[c * n + k], M[p * n + k]] = [M[p * n + k], M[c * n + k]]; [x[c], x[p]] = [x[p], x[c]]; }
    for (let r = 0; r < n; r++) { if (r === c) continue; const f = M[r * n + c] / M[c * n + c]; if (!f) continue; for (let k = c; k < n; k++) M[r * n + k] -= f * M[c * n + k]; x[r] -= f * x[c]; }
  }
  const out = x.map((v, i) => v / M[i * n + i]);
  return out.every(Number.isFinite) ? out : null;
}
/** Eigen decomposition of a symmetric n x n matrix (Jacobi). -> {values, vectors (columns, row-major)} */
function eig(A0, n) {
  const A = A0.slice(), V = new Array(n * n).fill(0);
  for (let i = 0; i < n; i++) V[i * n + i] = 1;
  for (let sweep = 0; sweep < 80; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += A[p * n + q] ** 2;
    if (off < 1e-26) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      const apq = A[p * n + q]; if (Math.abs(apq) < 1e-300) continue;
      const th = (A[q * n + q] - A[p * n + p]) / (2 * apq), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) { const a = A[k * n + p], b = A[k * n + q]; A[k * n + p] = c * a - s * b; A[k * n + q] = s * a + c * b; }
      for (let k = 0; k < n; k++) { const a = A[p * n + k], b = A[q * n + k]; A[p * n + k] = c * a - s * b; A[q * n + k] = s * a + c * b; }
      for (let k = 0; k < n; k++) { const a = V[k * n + p], b = V[k * n + q]; V[k * n + p] = c * a - s * b; V[k * n + q] = s * a + c * b; }
    }
  }
  return { values: Array.from({ length: n }, (_, i) => A[i * n + i]), vectors: V };
}

// ---------- cue parsing ----------
const HELP_FROM = 'fit.from must be {ground?:[[u,v] x4 corners] | {lines:[[a,b] x4]} | {a:[[a,b], ..], b:[[a,b], ..]}, vertical?:[[a,b], ..], symmetry?:[{l, r, id?}, ..], circle?:{ellipse:[cx,cy,rx,ry,rot]} | {pts:[[u,v] x5+]}, right_angle?:[[a,o,b], ..], rect?:{pts:[4 corners], aspect}, length?:{a, b, metres, on?} | [..], centre?:[u,v], principal?:"solve"|[u,v], check?:[{..same cues}]}';
/** Parse one cue set (from or a check entry). -> {fams:[A[], B[]], mid, vert, sym, circles, rights, rects, lengths} */
function parseCues(from, where, strict = true) {
  if (!from || typeof from !== 'object' || Array.isArray(from)) throw new Error(HELP_FROM);
  const out = { fams: [[], []], mid: null, vert: [], sym: [], circles: [], rights: [], rects: [], lengths: [] };
  const g = from.ground;
  if (Array.isArray(g) && g.length === 4 && g.every(isUV)) {
    out.fams = [[[g[0], g[1]], [g[3], g[2]]], [[g[1], g[2]], [g[0], g[3]]]];
    out.corners = g.map(uv);
  } else if (g && Array.isArray(g.lines)) {
    if (g.lines.length !== 4 || !g.lines.every(isSeg)) throw new Error(`${where}.ground.lines must be 4 segments [[a,b] x4] (lines 0 and 1 parallel on the floor, 2 and 3 parallel and square to them); for 3+ lines per family use ground:{a:[[a,b], ..], b:[[a,b], ..]}`);
    out.fams = [[g.lines[0], g.lines[1]], [g.lines[2], g.lines[3]]];
  } else if (g && (Array.isArray(g.a) || Array.isArray(g.b))) {
    for (const [k, key] of [[0, 'a'], [1, 'b']]) {
      const L = g[key] ?? [];
      if (!Array.isArray(L) || !L.every(isSeg)) throw new Error(`${where}.ground.${key} must be [[[u,v],[u,v]], ..]: image segments of floor lines that are parallel on the floor`);
      out.fams[k] = L;
    }
  } else if (g !== undefined) throw new Error(`${where}.ground must be the 4 corners [[u,v] x4] of a floor rectangle in order, {lines:[[a,b] x4]} or {a:[segments], b:[segments]} (family a parallel on the floor, b square to a)`);
  out.fams = out.fams.map((F) => F.map((s) => [uv(s[0]), uv(s[1])]));
  if (strict) for (const [k, F] of out.fams.entries()) if (F.length === 1) throw new Error(`${where}.ground: family ${'ab'[k]} has 1 line; a direction needs 2+ lines (or give it as a check cue)`);
  const vert = from.vertical === undefined ? [] : from.vertical;
  if (!Array.isArray(vert) || !vert.every(isSeg)) throw new Error(`${where}.vertical must be [[[u,v],[u,v]], ..]: image segments of edges that are upright in the world (2+)`);
  if (strict && vert.length === 1) throw new Error(`${where}.vertical has 1 line; the up direction needs 2+ upright edges`);
  out.vert = vert.map((s) => [uv(s[0]), uv(s[1])]);
  out.sym = (from.symmetry ?? []).map((p, i) => {
    const o = Array.isArray(p) ? { l: p[0], r: p[1] } : p;
    if (!o || !isUV(o.l) || !isUV(o.r)) throw new Error(`${where}.symmetry[${i}] must be [[uL,vL],[uR,vR]] or {l, r, id?}: the same feature on the left and the right side`);
    return { l: uv(o.l), r: uv(o.r), id: typeof o.id === 'string' ? o.id : `sym${i}` };
  });
  const circ = from.circle === undefined ? [] : Array.isArray(from.circle) ? from.circle : [from.circle];
  out.circles = circ.map((c, i) => {
    const w = `${where}.circle${circ.length > 1 ? `[${i}]` : ''}`;
    if (!c || typeof c !== 'object') throw new Error(`${w} must be {ellipse:[cx,cy,rx,ry,rot_deg]} or {pts:[[u,v] x5+]} (a circle in the world seen as an ellipse), plane?:"ground"|"symmetry"|[nx,ny,nz]`);
    let pts, rpx, info;
    if (Array.isArray(c.ellipse)) {
      const e = c.ellipse.map(Number);
      if (e.length < 4 || !e.slice(0, 4).every(Number.isFinite) || !(e[2] > 0 && e[3] > 0)) throw new Error(`${w}.ellipse must be [cx, cy, rx, ry, rot_deg] pixels (rx, ry > 0)`);
      const rot = (e[4] || 0) * D2R;
      pts = Array.from({ length: 16 }, (_, k) => { const t = (k / 16) * 2 * Math.PI, x = e[2] * Math.cos(t), y = e[3] * Math.sin(t); return [e[0] + x * Math.cos(rot) - y * Math.sin(rot), e[1] + x * Math.sin(rot) + y * Math.cos(rot)]; });
      rpx = Math.max(e[2], e[3]); info = 2;
    } else if (Array.isArray(c.pts)) {
      if (c.pts.length < 5 || !c.pts.every(isUV)) throw new Error(`${w}.pts must be 5+ image points [u,v] on the rim of one circle`);
      pts = c.pts.map(uv);
      const m = pts.reduce((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length], [0, 0]);
      rpx = Math.max(...pts.map((p) => Math.hypot(p[0] - m[0], p[1] - m[1]))); info = pts.length - 3;
    } else throw new Error(`${w} needs ellipse:[cx,cy,rx,ry,rot_deg] or pts:[[u,v] x5+]`);
    const pl = c.plane ?? 'ground';
    const n = pl === 'ground' || pl === 'floor' || pl === 'horizontal' ? [0, 1, 0] : pl === 'symmetry' ? [1, 0, 0] : Array.isArray(pl) && pl.length === 3 && pl.every((x) => Number.isFinite(Number(x))) ? unit(pl.map(Number)) : null;
    if (!n) throw new Error(`${w}.plane must be "ground" (a level circle: a wheel lying flat, a round base, a floor ring), "symmetry" (a circle facing sideways) or a normal [nx,ny,nz]`);
    return { pts, rpx: Math.max(1, rpx), info, n };
  });
  const ra = from.right_angle ?? [];
  if (!Array.isArray(ra)) throw new Error(`${where}.right_angle must be [[a, o, b], ..]: three floor points with a right angle at o`);
  out.rights = ra.map((t, i) => { if (!Array.isArray(t) || t.length !== 3 || !t.every(isUV)) throw new Error(`${where}.right_angle[${i}] must be [a, o, b]: three image points on the floor, the right angle at o`); return t.map(uv); });
  const rc = from.rect === undefined ? [] : Array.isArray(from.rect) ? from.rect : [from.rect];
  out.rects = rc.map((r, i) => { if (!r || !Array.isArray(r.pts) || r.pts.length !== 4 || !r.pts.every(isUV) || !(Number(r.aspect) > 0)) throw new Error(`${where}.rect${rc.length > 1 ? `[${i}]` : ''} must be {pts:[4 corners in order], aspect: side 0-1 / side 1-2} on the floor`); return { pts: r.pts.map(uv), aspect: Number(r.aspect) }; });
  const Ls = from.length === undefined ? [] : Array.isArray(from.length) ? from.length : [from.length];
  out.lengths = Ls.map((Ln) => {
    if (!Ln || !isUV(Ln.a) || !isUV(Ln.b) || !(Number(Ln.metres) > 0)) throw new Error(`${where}.length must be {a:[u,v], b:[u,v], metres, on?:"ground"|"pair"} (two image points a known distance apart), or a list of them`);
    const on = Ln.on ?? 'ground';
    if (on !== 'ground' && on !== 'pair') throw new Error(`${where}.length.on must be "ground" or "pair"`);
    return { a: uv(Ln.a), b: uv(Ln.b), metres: Number(Ln.metres), on, px: Math.max(1, Math.hypot(Ln.a[0] - Ln.b[0], Ln.a[1] - Ln.b[1])) };
  });
  return out;
}
const countInfo = (c) => c.fams[0].length + c.fams[1].length + c.vert.length + c.sym.length + c.circles.reduce((s, x) => s + x.info, 0) + c.rights.length + 4 * c.rects.length + Math.max(0, c.lengths.length - 1);

// ---------- the model ----------
/** A state -> camera helpers. state = {R:[xc, yc, zc] world vectors, f, cx, cy, th, X} */
function camAt(s) {
  const [xc, yc, zc] = s.R, C = [s.X, 1, 0];
  return {
    C, xc, yc, zc,
    project(P) { const q = sub(P, C), d = -dot(q, zc); return d > 1e-9 ? [s.cx + (s.f * dot(q, xc)) / d, s.cy - (s.f * dot(q, yc)) / d, d] : null; },
    ray(p) { return unit(add(add(mul(xc, (p[0] - s.cx) / s.f), mul(yc, (s.cy - p[1]) / s.f)), mul(zc, -1))); },
    vp(D) { const dx = dot(D, xc), dy = dot(D, yc), dz = dot(D, zc); return [s.cx * -dz + s.f * dx, s.cy * -dz - s.f * dy, -dz]; },
  };
}
const famDir = (th, k) => (k === 0 ? [Math.cos(th), 0, Math.sin(th)] : [-Math.sin(th), 0, Math.cos(th)]);
/** Distance (px) of a segment's end from the line through its middle and the vanishing point h. */
function lineRes(seg, h) {
  const m = [(seg[0][0] + seg[1][0]) / 2, (seg[0][1] + seg[1][1]) / 2, 1], l = cross(m, h), n = Math.hypot(l[0], l[1]);
  return n > 1e-12 ? (l[0] * seg[0][0] + l[1] * seg[0][1] + l[2]) / n : 0;
}
/** A mirror pair's 3D point (seen at r; its mirror seen at l), solved by reprojection. -> {P, res:[4], depth} | null */
function pairPoint(cam, p) {
  const dR = cam.ray(p.r), dL = mirror(cam.ray(p.l)), C = cam.C, Cm = mirror(C);
  // closest points of C + t dR and Cm + u dL
  const w = sub(C, Cm), a = dot(dR, dR), b = dot(dR, dL), c = dot(dL, dL), d = dot(dR, w), e = dot(dL, w), den = a * c - b * b;
  let P;
  if (Math.abs(den) < 1e-12) return null;
  const t = (b * e - c * d) / den, u = (a * e - b * d) / den;
  P = mul(add(add(C, mul(dR, t)), add(Cm, mul(dL, u))), 0.5);
  const resOf = (Q) => { const R = cam.project(Q), L = cam.project(mirror(Q)); return R && L ? [R[0] - p.r[0], R[1] - p.r[1], L[0] - p.l[0], L[1] - p.l[1]] : null; };
  for (let it = 0; it < 8; it++) {
    const r0 = resOf(P); if (!r0) return null;
    const J = [], h = 1e-6 * Math.max(1, Math.hypot(...sub(P, C)));
    for (let k = 0; k < 3; k++) { const Q = P.slice(); Q[k] += h; const r1 = resOf(Q); if (!r1) return null; J.push(r1.map((x, i) => (x - r0[i]) / h)); }
    const A = [], g = [];
    for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) A.push(J[i].reduce((s, x, q) => s + x * J[j][q], 0) + (i === j ? 1e-9 : 0)); g.push(-J[i].reduce((s, x, q) => s + x * r0[q], 0)); }
    const dx = solveN(A, g, 3); if (!dx) break;
    P = add(P, dx);
    if (Math.hypot(...dx) < 1e-12) break;
  }
  const res = resOf(P), pr = cam.project(P);
  return res && pr ? { P, res, depth: pr[2] } : null;
}
/** Kasa circle fit of 2D points -> {c:[x,y], r} | null */
function circleFit(Q) {
  let A = [0, 0, 0, 0, 0, 0, 0, 0, 0], b = [0, 0, 0];
  for (const [x, y] of Q) { const row = [x, y, 1], z = -(x * x + y * y); for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) A[i * 3 + j] += row[i] * row[j]; b[i] += row[i] * z; } }
  const s = solveN(A, b, 3); if (!s) return null;
  const c = [-s[0] / 2, -s[1] / 2], r2 = c[0] * c[0] + c[1] * c[1] - s[2];
  return r2 > 0 ? { c, r: Math.sqrt(r2) } : null;
}
const planeBasis = (n) => { const a = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], e1 = unit(cross(a, n)); return [e1, cross(n, e1)]; };
/** Lift image points onto a plane with normal n one unit from the camera (the shape does not depend on the distance). */
function liftShape(cam, pts, n) {
  const D = pts.map((p) => cam.ray(p)), sn = Math.sign(D.reduce((s, d) => s + dot(d, n), 0)) || 1;
  const out = [];
  for (const d of D) { const k = dot(d, n) * sn; if (k < 1e-6) return null; out.push(mul(d, 1 / k)); }
  return out;
}
const FAIL = 1e4; // a residual (px) for a cue that cannot be evaluated (a ray above the horizon)

/**
 * Evaluate every cue at a state. -> {res (flat, for the solve), per:{ground, vertical, symmetry, circle, right_angle,
 * rect, length}, pts (pair points), floorY, origin, below (pair ids under the floor)}
 */
function evaluate(s, cues, ctx) {
  const cam = camAt(s), res = [], per = {};
  const push = (k, v) => { (per[k] ??= []).push(v); };
  for (const k of [0, 1]) for (const seg of cues.fams[k]) { const r = lineRes(seg, cam.vp(famDir(s.th, k))); res.push(r); push('ground', Math.abs(r)); }
  for (const seg of cues.vert) { const r = lineRes(seg, cam.vp([0, 1, 0])); res.push(r); push('vertical', Math.abs(r)); }
  // floor and origin: where the centre point's ray meets the symmetry plane (on the floor by definition), else the floor 1 below
  let floorY = 0, origin = null;
  const O = ctx.centre, dO = cam.ray(O);
  if (ctx.symmetric && Math.abs(dO[0]) > 1e-9 && -cam.C[0] / dO[0] > 0) { const Q = add(cam.C, mul(dO, -cam.C[0] / dO[0])); floorY = Q[1]; origin = [0, Q[1], Q[2]]; }
  else if (dO[1] < -1e-9) { const Q = add(cam.C, mul(dO, -1 / dO[1])); origin = [ctx.symmetric ? 0 : Q[0], 0, Q[2]]; }
  if (ctx.needOrigin) res.push(origin ? 0 : FAIL * 0.01 * (1 + dO[1]));
  const pts = [], below = [];
  for (const p of cues.sym) {
    const q = pairPoint(cam, p);
    if (!q) { res.push(FAIL, FAIL, FAIL, FAIL); if (ctx.keepAbove) res.push(0); push('symmetry', null); pts.push(null); continue; }
    res.push(...q.res);
    push('symmetry', (Math.hypot(q.res[0], q.res[1]) + Math.hypot(q.res[2], q.res[3])) / 2);
    const lowBy = floorY - q.P[1];
    if (ctx.keepAbove) res.push(lowBy > 0 ? (lowBy * s.f) / q.depth : 0);
    if (lowBy > 1e-3 * (1 - floorY)) below.push(p.id);
    pts.push({ id: p.id, P: q.P });
  }
  for (const c of cues.circles) {
    const Q = liftShape(cam, c.pts, c.n);
    if (!Q) { for (let i = 0; i < c.pts.length; i++) res.push(FAIL); push('circle', null); continue; }
    const [e1, e2] = planeBasis(c.n), Q2 = Q.map((q) => [dot(q, e1), dot(q, e2)]), fit = circleFit(Q2);
    if (!fit) { for (let i = 0; i < c.pts.length; i++) res.push(FAIL); push('circle', null); continue; }
    const rr = Q2.map((q) => (Math.hypot(q[0] - fit.c[0], q[1] - fit.c[1]) / fit.r - 1) * c.rpx);
    res.push(...rr.map((x) => x / Math.sqrt(c.pts.length / Math.max(1, c.info))));
    push('circle', Math.sqrt(rr.reduce((t, x) => t + x * x, 0) / rr.length));
  }
  const level = [0, 1, 0];
  for (const t of cues.rights) {
    const Q = liftShape(cam, t, level);
    if (!Q) { res.push(FAIL); push('right_angle', null); continue; }
    const a = unit(sub(Q[0], Q[1])), b = unit(sub(Q[2], Q[1])), px = (Math.hypot(t[0][0] - t[1][0], t[0][1] - t[1][1]) + Math.hypot(t[2][0] - t[1][0], t[2][1] - t[1][1])) / 2;
    const r = Math.asin(Math.max(-1, Math.min(1, dot(a, b)))) * px; res.push(r); push('right_angle', Math.abs(r));
  }
  for (const rc of cues.rects) {
    const Q = liftShape(cam, rc.pts, level);
    if (!Q) { res.push(FAIL, FAIL, FAIL, FAIL); push('rect', null); continue; }
    const pxs = rc.pts.map((p, i) => Math.hypot(p[0] - rc.pts[(i + 1) % 4][0], p[1] - rc.pts[(i + 1) % 4][1]));
    let sq = 0;
    for (let i = 0; i < 3; i++) { const a = unit(sub(Q[(i + 3) % 4], Q[i])), b = unit(sub(Q[(i + 1) % 4], Q[i])), r = Math.asin(Math.max(-1, Math.min(1, dot(a, b)))) * (pxs[i] + pxs[(i + 3) % 4]) / 2; res.push(r); sq += r * r; }
    const s01 = (Math.hypot(...sub(Q[0], Q[1])) + Math.hypot(...sub(Q[2], Q[3]))) / 2, s12 = (Math.hypot(...sub(Q[1], Q[2])) + Math.hypot(...sub(Q[3], Q[0]))) / 2;
    const r = Math.log(s01 / s12 / rc.aspect) * (pxs[0] + pxs[1]) / 2; res.push(r); sq += r * r;
    push('rect', Math.sqrt(sq / 4));
  }
  // lengths: the first sets the scale; the others are ratios to it
  const dists = cues.lengths.map((Ln) => lengthOf(cam, Ln, floorY, cues.sym, pts));
  const ref = ctx.lengthRef ?? (dists[0] ? { d: dists[0], m: cues.lengths[0].metres } : null);
  cues.lengths.forEach((Ln, i) => {
    if (!ctx.lengthRef && i === 0) return;
    const d = dists[i];
    if (!d || !ref) { res.push(FAIL * 0.01); push('length', null); return; }
    const r = Math.log((d / ref.d) * ref.m / Ln.metres) * Ln.px; res.push(r); push('length', Math.abs(r));
  });
  return { res, per, pts, floorY, origin, below, dists, cam };
}
function lengthOf(cam, Ln, floorY, sym, pts) {
  if (Ln.on === 'ground') {
    const A = cam.ray(Ln.a), B = cam.ray(Ln.b), h = floorY - cam.C[1];
    if (!(A[1] * h > 1e-9 && B[1] * h > 1e-9)) return null;
    return Math.hypot(...sub(mul(A, h / A[1]), mul(B, h / B[1])));
  }
  const k = sym.findIndex((p) => Math.hypot(p.l[0] - Ln.a[0], p.l[1] - Ln.a[1]) + Math.hypot(p.r[0] - Ln.b[0], p.r[1] - Ln.b[1]) < 4 || Math.hypot(p.l[0] - Ln.b[0], p.l[1] - Ln.b[1]) + Math.hypot(p.r[0] - Ln.a[0], p.r[1] - Ln.a[1]) < 4);
  return k >= 0 && pts[k] ? 2 * Math.abs(pts[k].P[0]) : null;
}
const sumsq = (r) => r.reduce((s, x) => s + x * x, 0);

// ---------- the solve ----------
/** Parameter layout for the free unknowns. */
function layout(free) {
  const names = ['rot_x', 'rot_y', 'rot_z'];
  if (free.f) names.push('focal');
  if (free.pp) names.push('principal_u', 'principal_v');
  if (free.th) names.push('floor_yaw');
  if (free.X) names.push('plane_offset');
  return names;
}
function stateFrom(base, p, names) {
  const s = { ...base, R: base.R };
  const w = [p[0], p[1], p[2]], a = Math.hypot(...w);
  if (a > 0) { const k = mul(w, 1 / a); s.R = base.R.map((v) => rotV(v, k, a)); }
  names.forEach((n, i) => {
    if (n === 'focal') s.f = base.f * Math.exp(p[i]);
    else if (n === 'principal_u') s.cx = base.cx + p[i];
    else if (n === 'principal_v') s.cy = base.cy + p[i];
    else if (n === 'floor_yaw') s.th = base.th + p[i];
    else if (n === 'plane_offset') s.X = base.X + p[i];
  });
  return s;
}
const STEP = { rot_x: 1e-6, rot_y: 1e-6, rot_z: 1e-6, focal: 1e-6, principal_u: 1e-3, principal_v: 1e-3, floor_yaw: 1e-6, plane_offset: 1e-6 };
function jacobian(base, names, cues, ctx) {
  const n = names.length, cols = [];
  for (let i = 0; i < n; i++) {
    const h = STEP[names[i]] * (names[i] === 'plane_offset' ? Math.max(1, Math.abs(base.X)) : 1);
    const pp = new Array(n).fill(0), pm = new Array(n).fill(0); pp[i] = h; pm[i] = -h;
    const rp = evaluate(stateFrom(base, pp, names), cues, ctx).res, rm = evaluate(stateFrom(base, pm, names), cues, ctx).res;
    if (rp.length !== rm.length) return null;
    cols.push(rp.map((x, k) => (x - rm[k]) / (2 * h)));
  }
  return cols;
}
/** Levenberg-Marquardt from a start state. -> {state, cost} */
function lm(start, names, cues, ctx, iters = 60) {
  let base = start, cur = evaluate(base, cues, ctx).res, cost = sumsq(cur), lam = 1e-3;
  const n = names.length;
  for (let it = 0; it < iters; it++) {
    const J = jacobian(base, names, cues, ctx);
    if (!J || J[0].length !== cur.length) break;
    const A = new Array(n * n).fill(0), g = new Array(n).fill(0);
    for (let i = 0; i < n; i++) { for (let j = i; j < n; j++) { let s = 0; for (let k = 0; k < cur.length; k++) s += J[i][k] * J[j][k]; A[i * n + j] = A[j * n + i] = s; } let t = 0; for (let k = 0; k < cur.length; k++) t += J[i][k] * cur[k]; g[i] = -t; }
    let improved = false;
    for (let tries = 0; tries < 12; tries++) {
      const M = A.slice(); for (let i = 0; i < n; i++) M[i * n + i] += lam * (A[i * n + i] + 1e-12);
      const dp = solveN(M, g, n);
      if (!dp) { lam *= 10; continue; }
      const cand = stateFrom(base, dp, names), r = evaluate(cand, cues, ctx).res, c = sumsq(r);
      if (r.length === cur.length && c < cost) { const gain = cost - c; base = cand; cur = r; cost = c; lam = Math.max(1e-9, lam / 4); improved = true; if (gain < 1e-14 * (1 + cost)) it = iters; break; }
      lam *= 8;
    }
    if (!improved || cost < 1e-20) break;
  }
  return { state: base, cost };
}
/** Weak directions of the solve: normalised J^T J eigenvalues under tol. -> [{param, value}] */
function weakDirections(state, names, cues, ctx, tol = 1e-5) {
  const J = jacobian(state, names, cues, ctx); if (!J) return [];
  const n = names.length, A = new Array(n * n).fill(0);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { let s = 0; for (let k = 0; k < J[i].length; k++) s += J[i][k] * J[j][k]; A[i * n + j] = s; }
  const d = names.map((_, i) => 1 / Math.sqrt(Math.max(1e-300, A[i * n + i])));
  const out = names.filter((_, i) => A[i * n + i] < 1e-18).map((p) => ({ value: 0, comp: { [p]: 1 } }));
  const M = A.map((x, k) => x * d[Math.floor(k / n)] * d[k % n]);
  const { values, vectors } = eig(M, n);
  values.forEach((v, j) => { if (v < tol) out.push({ value: v, comp: Object.fromEntries(names.map((nm, i) => [nm, Math.abs(vectors[i * n + j])])) }); });
  return out;
}

// ---------- the start ----------
/** Linear starting camera (vanishing points), or null. Principal point p0. */
function linearStart(cues, W, H, p0, fovFixed) {
  const s = Math.hypot(W, H), hom = (p) => [(p[0] - p0[0]) / s, (p[1] - p0[1]) / s, 1];
  const lineOf = ([a, b]) => { const l = cross(hom(a), hom(b)); const n = Math.hypot(l[0], l[1]); return n > 0 ? mul(l, 1 / n) : l; };
  const vpOf = (segs) => {
    if (segs.length < 2) return null;
    const M = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const g of segs) { const l = lineOf(g); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i * 3 + j] += l[i] * l[j]; }
    const { values, vectors } = eig(M, 3); let k = 0; for (let i = 1; i < 3; i++) if (values[i] < values[k]) k = i;
    return unit([vectors[k], vectors[3 + k], vectors[6 + k]]);
  };
  const vA = vpOf(cues.fams[0]), vB = vpOf(cues.fams[1]), vV = vpOf(cues.vert), vX = cues.sym.length >= 2 ? vpOf(cues.sym.map((p) => [p.l, p.r])) : null;
  if (!(vA && vB) && !vV) return null;
  const fs = [];
  const fPair = (p, q) => { if (!p || !q || Math.abs(p[2]) < 1e-9 || Math.abs(q[2]) < 1e-9) return; const f2 = (-(p[0] * q[0] + p[1] * q[1]) * s * s) / (p[2] * q[2]); if (f2 > 0) fs.push(Math.sqrt(f2)); };
  fPair(vA, vB); fPair(vA, vV); fPair(vB, vV); if (!vA) fPair(vX, vV);
  const f = fovFixed ?? (fs.length ? fs.reduce((a, b) => a + b, 0) / fs.length : H / 2 / Math.tan(22.5 * D2R));
  const dirOf = (v) => unit([v[0] * s, -v[1] * s, -v[2] * f]);
  let up = vV ? dirOf(vV) : unit(cross(dirOf(vA), dirOf(vB)));
  if (up[1] < 0) up = mul(up, -1);
  let xw = vX ? dirOf(vX) : vA ? dirOf(vA) : unit(cross(up, [0, 0, 1]));
  xw = unit(sub(xw, mul(up, dot(xw, up))));
  if (Math.hypot(...xw) < 0.5) return null;
  if (xw[0] < 0) xw = mul(xw, -1);
  const zw = cross(xw, up);
  const R = [[xw[0], up[0], zw[0]], [xw[1], up[1], zw[1]], [xw[2], up[2], zw[2]]];
  let th = 0;
  if (vA && vX) { const d = dirOf(vA), w = [dot(d, xw), 0, dot(d, zw)]; th = Math.atan2(w[2], w[0]); if (th > Math.PI / 2) th -= Math.PI; if (th <= -Math.PI / 2) th += Math.PI; }
  return { R, f, fsFound: fs.length > 0, th };
}
/** A camera basis from yaw / pitch (deg, pitch > 0 looks down). */
function basisYP(yaw, pitch) {
  const y = yaw * D2R, p = pitch * D2R, fwd = [Math.sin(y) * Math.cos(p), -Math.sin(p), -Math.cos(y) * Math.cos(p)];
  const xc = unit(cross(fwd, [0, 1, 0])), yc = cross(xc, fwd);
  return [xc, yc, mul(fwd, -1)];
}

/**
 * The cue fit. from = cues (see HELP_FROM); W x H image; opts.fov fixes the vertical fov.
 * -> {camera, rms_px, residuals_px, check_px?, confidence, points, look_down_deg, dof, solved, offset_mode, assumed?, note?}
 */
export function solveCues(from, W, H, opts = {}, plausibility = () => [], lowered = (c) => c) {
  const cues = parseCues(from, 'fit.from');
  const notes = [], assumed = [];
  const checks = from.check === undefined ? [] : Array.isArray(from.check) ? from.check : [from.check];
  const checkCues = checks.map((c, i) => parseCues(c, `fit.from.check[${i}]`, false));
  if (!cues.fams[0].length && !cues.fams[1].length && cues.vert.length < 2) throw new Error('fit.from needs ground (a floor rectangle\'s 4 corners or 2 pairs of floor lines) or vertical (2+ upright edges) to find the floor');
  if (cues.vert.length < 2 && !(cues.fams[0].length && cues.fams[1].length) && !(cues.fams[0].length || cues.fams[1].length)) throw new Error('fit.from: add a second floor line family or 2+ upright edges');
  let pp = from.principal;
  if (from.centre === 'solve' || from.centre === 'free') { pp = 'solve'; notes.push('centre is the floor origin; the lens centre is principal:"solve" (read as that)'); }
  if (pp !== undefined && pp !== 'solve' && pp !== 'centre' && !isUV(pp)) throw new Error('fit.from.principal must be "solve" (a shifted lens or a cropped image: the lens centre is solved), "centre" (the image centre, the default) or [u,v] pixels');
  const p0 = isUV(pp) ? uv(pp) : [W / 2, H / 2];
  let O = from.centre;
  if (O !== undefined && O !== 'solve' && O !== 'free' && !isUV(O)) throw new Error('fit.from.centre must be [u, v]: an image point on the floor under the symmetry plane');
  if (!isUV(O)) {
    let mid = null;
    if (cues.corners) { const g = cues.corners, h = (p) => [p[0], p[1], 1], x = cross(cross(h(g[0]), h(g[2])), cross(h(g[1]), h(g[3]))); if (Math.abs(x[2]) > 1e-12) mid = [x[0] / x[2], x[1] / x[2]]; }
    O = mid ?? [W / 2, H / 2];
    assumed.push(mid ? 'the origin is the middle of the ground rectangle (give centre:[u,v] for the floor point under the symmetry plane)' : 'the origin is the floor under the image centre (give centre:[u,v])');
  } else O = uv(O);
  const hasGround = cues.fams[0].length > 0 || cues.fams[1].length > 0, symmetric = cues.sym.length > 0;
  const fovFixed = opts.fov !== undefined ? H / 2 / Math.tan((Number(opts.fov) / 2) * D2R) : null;
  // the camera's distance from the symmetry plane is the scale gauge (fixed at 1); centre sets the floor height
  const centreGiven = isUV(from.centre);
  // Y3: the solve does not read the centre mark (it only names the floor point): no floor penalty inside the solve
  const ctx = { centre: O, symmetric, keepAbove: false, needOrigin: false };
  const lin = linearStart(cues, W, H, p0, fovFixed);
  const mk = (R, f, th) => ({ R, f, cx: p0[0], cy: p0[1], th, X: symmetric ? 1 : 0 });
  const fovs = fovFixed !== null ? [fovFixed] : [25, 40, 60].map((v) => H / 2 / Math.tan((v / 2) * D2R));
  const diag = Math.hypot(W, H);
  const rmsAt = (s) => { const all = Object.values(evaluate(s, cues, ctx).per).flat(); return all.some((x) => x === null) ? Infinity : all.length ? Math.sqrt(all.reduce((q, x) => q + x * x, 0) / all.length) : 0; };
  /** Plausibility of a state (Y3 priors): fov 10-90, the camera above the floor, its distance within 12 x the scene, the lens centre near the image. */
  const judge = (s) => {
    let ev = evaluate(s, cues, ctx);
    const fov = (2 * Math.atan(H / 2 / s.f)) / D2R;
    if (!ev.origin && !centreGiven) for (const v of [0.75, 0.9, 1]) { const e2 = evaluate(s, cues, { ...ctx, centre: [W / 2, H * v] }); if (e2.origin) { ev = e2; break; } }
    // under the floor: the floor point lies above the camera, or its ray never meets the floor; an upside-down camera counts too
    const under = (ev.origin ? (symmetric ? 1 - ev.floorY <= 0 : false) : true) || s.R[1][1] < 0;
    let far = false;
    if (ev.origin) { const ext = Math.max(ev.dists[0] ?? 0, ...ev.pts.filter(Boolean).map((q) => 2 * Math.hypot(...sub(q.P, ev.origin))), 1e-9); far = ext > 1e-6 && Math.hypot(...sub(ev.cam.C, ev.origin)) > 12 * ext; }
    const lens = Math.abs(s.cx - W / 2) > 1.5 * W || Math.abs(s.cy - H / 2) > 1.5 * H;
    return { fov, under, far, lens, bad: (fov < 10 || fov > 90 ? 1 : 0) + (under ? 4 : 0) + (far ? 1 : 0) + (lens ? 2 : 0) };
  };
  /** The mirror twins of a state (a near-orthographic image fits a camera and its reflection equally: depth reversed). */
  const twins = (s) => [[1, -1, 1], [-1, 1, 1]].map((m) => { const M = (v) => [v[0] * m[0], v[1] * m[1], v[2] * m[2]]; return { ...s, R: [M(s.R[0]), M(s.R[1]), mul(M(s.R[2]), -1)] }; });
  /**
   * Y3: multi-start. Every start (the vanishing-point camera over a fan of floor yaws, a coarse grid of directions and
   * lenses, the mirror twins of the best ones) is refined; among the fits no more than 2 px (or 3 x) worse than the
   * tightest one the most plausible wins, then the tightest.
   */
  const solveAll = (free, seeds = []) => {
    const names = layout(free);
    const starts = [...seeds];
    if (lin) for (const th of free.th ? [0, 5, -5, 10, -10, 20, -20, 35, -35, 55, -55, 75, -75, 90].map((d) => lin.th + d * D2R) : [lin.th]) starts.push(mk(lin.R, lin.f, th));
    const grid = [];
    for (let yaw = 0; yaw < 360; yaw += 30) for (const pitch of [-15, 5, 25, 45, 65, 85]) for (const f of fovs) for (const thd of free.th ? [0, 45, -45, 90] : [0]) grid.push(mk(basisYP(yaw, pitch), f, thd * D2R));
    const score = (s) => sumsq(evaluate(s, cues, ctx).res);
    const top = (cands, k) => cands.map((s) => ({ s, c: score(s) })).filter((x) => Number.isFinite(x.c)).sort((a, b) => a.c - b.c).slice(0, k).map((x) => lm(x.s, names, cues, ctx));
    let pool = [...top(starts, 4 + seeds.length), ...top(grid, 6)].sort((a, b) => a.cost - b.cost);
    if (!pool.length) return null;
    pool.push(...pool.slice(0, 3).flatMap((b) => twins(b.state)).map((s) => lm(s, names, cues, ctx)));
    pool = pool.map((b) => ({ ...b, rms: rmsAt(b.state), j: judge(b.state) })).filter((b) => Number.isFinite(b.rms)).sort((a, b) => a.cost - b.cost);
    if (!pool.length) return null;
    const tight = pool[0], ok = pool.filter((b) => b.rms <= Math.max(tight.rms * 3, tight.rms + 2));
    ok.sort((a, b) => a.j.bad - b.j.bad || a.cost - b.cost);
    return { ...ok[0], names, tight };
  };
  /** One attempt with a set of free unknowns: solve, fix what the cues cannot set (say so), solve again. */
  const attempt = (free0) => {
    const free = { ...free0 }, notes2 = [];
    let best = solveAll(free);
    if (!best) throw new Error('fit.from: no camera fits these cues (check that the lines are on the floor and the pairs are mirror twins)');
    for (let pass = 0; pass < 3; pass++) {
      const weak = weakDirections(best.state, best.names, cues, ctx);
      if (!weak.length) break;
      let changed = false;
      // what to give up first: the floor yaw, the lens centre; a weak focal length or direction is an error
      const has = (w, k) => (w.comp[k] ?? 0) > 0.2;
      for (const w of weak) {
        if (free.th && has(w, 'floor_yaw')) { free.th = false; best.state = { ...best.state, th: 0 }; notes2.push(`the mirror pairs cannot set the model's yaw against the floor lines (${cues.sym.length} pair${cues.sym.length > 1 ? 's' : ''}): world x is taken from floor family a; add mirror pairs far apart to solve it`); changed = true; break; }
        if (free.pp && (has(w, 'principal_u') || has(w, 'principal_v') || has(w, 'focal'))) { free.pp = false; best.state = { ...best.state, cx: p0[0], cy: p0[1] }; notes2.push('the cues cannot set the lens centre: it is kept at the image centre; add upright edges far apart, mirror pairs or a circle, or give principal:[u,v]'); changed = true; break; }
        if (free.f && has(w, 'focal')) throw new Error('fit.from: the cues do not give the focal length (the floor lines look parallel in the image: a long lens; or the upright edges are parallel: a level camera). Add a circle (circle:{ellipse:[cx,cy,rx,ry,rot]}), a right angle (right_angle:[[a,o,b]]) or a rectangle\'s aspect (rect:{pts, aspect}) on the floor, two lengths, or give fit.fov (vertical degrees)');
        throw new Error('fit.from: the cues do not fix the camera\'s direction: add a second floor line family, upright edges or mirror pairs');
      }
      if (!changed) break;
      best = solveAll(free, [best.state]);
    }
    return { best, free, notes: notes2 };
  };
  const free0 = { f: fovFixed === null, pp: pp === 'solve', th: hasGround && symmetric, X: false };
  let A = attempt(free0);
  // Y3: principal:"solve" is kept only when it earns its two unknowns: a centred lens that fits within 1 px, or a
  // solved lens centre far outside the image, falls back to the centred lens (said in the note)
  if (A.free.pp) {
    let B = null;
    try { B = attempt({ ...free0, pp: false }); } catch { B = null; }
    if (B && (A.best.j.lens || B.best.j.bad < A.best.j.bad || (B.best.j.bad === A.best.j.bad && B.best.rms <= A.best.rms + 1))) {
      B.notes.push(`principal:"solve" was not needed: a centred lens fits within ${r3(Math.max(0, B.best.rms - A.best.rms))} px of the solved one (rms ${r3(B.best.rms)} against ${r3(A.best.rms)} px, solved lens centre [${r3(A.best.state.cx)}, ${r3(A.best.state.cy)}]), so these cues cannot place the lens centre: it is kept at the image centre (give principal:[u,v] to set it)`);
      A = B;
    }
  }
  let best = A.best;
  const free = A.free;
  notes.push(...A.notes);
  // Y3: how well the cues pin the lens: the best fit at each fixed fov (walked outward from the solved one)
  let fovRange = null;
  if (free.f) {
    const namesF = layout({ ...free, f: false }), fov0 = best.j.fov;
    const fOf = (v) => H / 2 / Math.tan((v / 2) * D2R);
    const G = [2, 3, 4, 5, 6, 7, 8.5, 10, 12, 14, 16, 18, 20, 23, 26, 30, 35, 40, 46, 53, 60, 70, 80, 90, 105, 120];
    const prof = [{ fov: fov0, rms: best.rms, state: best.state }], lim = best.rms + 1;
    for (const side of [G.filter((v) => v < fov0 * 0.98).reverse(), G.filter((v) => v > fov0 * 1.02)]) {
      let prev = best.state;
      for (const v of side) {
        const r = lm({ ...prev, f: fOf(v) }, namesF, cues, ctx, 40), rms = rmsAt(r.state);
        prof.push({ fov: v, rms, state: r.state });
        if (!(rms <= lim)) break;
        prev = r.state;
      }
    }
    prof.sort((a, b) => a.fov - b.fov);
    const i0 = prof.findIndex((x) => x.fov === fov0);
    // the ends of the range: where the rms crosses 1 px over the best, between two profile points (log fov)
    const edge = (inside, outside) => (outside && Number.isFinite(outside.rms) ? Math.exp(Math.log(inside.fov) + ((Math.log(outside.fov) - Math.log(inside.fov)) * (lim - inside.rms)) / Math.max(1e-9, outside.rms - inside.rms)) : inside.fov);
    let lo = i0, hi = i0;
    while (lo > 0 && prof[lo - 1].rms <= lim) lo--;
    while (hi < prof.length - 1 && prof[hi + 1].rms <= lim) hi++;
    let range = [edge(prof[lo], prof[lo - 1]), edge(prof[hi], prof[hi + 1])];
    const wide = range[1] / range[0] > 1.5;
    // a solved lens outside 10-90 deg while a plausible one fits within 1 px: the plausible end of the range is taken
    if (fov0 < 10 || fov0 > 90) {
      const want = fov0 < 10 ? 10 : 90, alt = prof.filter((x) => x.rms <= lim && x.fov >= 10 && x.fov <= 90).sort((a, b) => Math.abs(a.fov - want) - Math.abs(b.fov - want))[0];
      if (alt) { notes.push(`the tightest fit has fov ${r3(fov0)} deg (rms ${r3(best.rms)} px), outside 10-90: fov ${alt.fov} is used (rms ${r3(alt.rms)} px, within 1 px of it)`); best = { ...best, state: alt.state, rms: alt.rms, j: judge(alt.state) }; }
    }
    if (wide) {
      const fix = [];
      if (!(cues.fams[0].length >= 2 && cues.fams[1].length >= 2)) fix.push('floor lines in two directions (ground:{a:[2+ lines], b:[2+ lines]}, the lines of a family far apart)');
      if (cues.lengths.length < 2) fix.push('a second known length that runs toward the camera (length:[{..}, {..}])');
      if (!cues.rects.length) fix.push('a floor rectangle with its aspect (rect:{pts, aspect})');
      notes.push(`the cues leave the lens (and with it the camera distance) poorly constrained: every fov from ${Math.round(range[0] * 10) / 10} to ${Math.round(range[1] * 10) / 10} deg fits within 1 px of the best; to pin it add ${fix.slice(0, 2).join(' or ') || 'marks further apart'}, or give fit.fov`);
    }
    fovRange = { range: range.map((v) => Math.round(v * 10) / 10), wide };
  }
  // results
  let ev = evaluate(best.state, cues, ctx);
  const st = best.state, cam = ev.cam;
  if (!ev.origin && !centreGiven) for (const v of [0.75, 0.9, 1]) { const e2 = evaluate(st, cues, { ...ctx, centre: [W / 2, H * v] }); if (e2.origin) { ev = e2; assumed[assumed.length - 1] = `the origin is the floor under [${W / 2}, ${H * v}] (the image centre is above the horizon; give centre:[u,v])`; break; } }
  if (!ev.origin) throw new Error(`fit.from: the origin point [${O.join(', ')}] is above the solved horizon (its ray never meets the floor): check centre / ground${free.pp ? '' : '; a shifted lens (upright edges parallel while top faces show) needs principal:"solve"'}`);
  let scale = 1;
  if (cues.lengths.length) {
    const d = ev.dists[0];
    if (!(d > 1e-9)) throw new Error(`fit.from.length: the two points ${cues.lengths[0].on === 'pair' ? 'are not one of the symmetry pairs' : 'do not both lie on the floor below the horizon'}`);
    scale = cues.lengths[0].metres / d;
  } else assumed.push('no length: the scale is a guess (camera 1 m above the floor); add length:{a, b, metres}');
  const toWorld = (P) => mul(sub(P, ev.origin), scale);
  const C = toWorld(cam.C), dist = Math.max(1e-3, Math.hypot(...C));
  const fov = (2 * Math.atan(H / 2 / st.f)) / D2R;
  const camera = { pos: C.map(r3), look: sub(C, mul(cam.zc, dist)).map(r3), up: cam.yc.map((v) => Math.round(v * 1e4) / 1e4), fov: r3(fov), fov_axis: 'vertical', size: [W, H], offset: [Math.round(((st.cx - W / 2) / W) * 1e4) / 1e4, Math.round(((H / 2 - st.cy) / H) * 1e4) / 1e4] };
  const residuals = Object.fromEntries(Object.entries(ev.per).map(([k, L]) => [k, L.map((x) => (x === null ? null : r3(x)))]));
  const all = Object.values(ev.per).flat().filter((x) => x !== null);
  const rms = all.length ? Math.sqrt(all.reduce((q, x) => q + x * x, 0) / all.length) : 0;
  let confidence = rms > diag * 0.02 ? 'low' : rms > diag * 0.006 ? 'medium' : 'high';
  if (!cues.lengths.length && confidence === 'high') confidence = 'medium';
  if (fovRange && fovRange.wide && confidence === 'high') confidence = 'medium';
  // honest residuals: unknowns vs constraints
  const unknowns = layout(free).length, constraints = countInfo(cues);
  const dof = { unknowns, constraints, spare: constraints - unknowns };
  let check = null;
  if (checkCues.length) {
    const ref = cues.lengths.length && ev.dists[0] ? { d: ev.dists[0], m: cues.lengths[0].metres } : null;
    check = {};
    for (const cc of checkCues) { const e = evaluate(st, cc, { ...ctx, keepAbove: false, needOrigin: false, lengthRef: ref }); for (const [k, L] of Object.entries(e.per)) (check[k] ??= []).push(...L.map((x) => (x === null ? null : r3(x)))); }
    const cl = Object.values(check).flat().filter((x) => x !== null);
    check.rms_px = r3(cl.length ? Math.sqrt(cl.reduce((q, x) => q + x * x, 0) / cl.length) : 0);
    if (check.rms_px > Math.max(6, rms * 3)) { notes.push(`the check cues disagree (rms ${check.rms_px} px against ${r3(rms)} px fitted): a mark or the camera is off`); if (confidence === 'high') confidence = 'medium'; }
  }
  if (dof.spare <= 0) {
    notes.push(`exactly determined (${constraints} constraints for ${unknowns} unknowns): the residuals are 0 by construction and test nothing; add a hold-out cue as check:[{vertical:[[a,b]]}] or one more line / pair`);
    if (!check && confidence === 'high') confidence = 'medium';
  }
  if (cues.sym.length === 1 && free.th) notes.push('the model\'s yaw against the floor lines rests on 1 mirror pair (nothing checks it): add a second pair far from the first');
  if (!free.pp && !isUV(pp) && rms > diag * 0.006) notes.push('if the image is cropped or taken with a shifted lens (upright edges parallel while top faces show), add principal:"solve"');
  if (ev.below.length) notes.push(`mirror pair${ev.below.length > 1 ? 's' : ''} ${ev.below.join(', ')} lift${ev.below.length > 1 ? '' : 's'} under the floor even at the best fit: a pair mark or centre is off (the floor is where centre meets the symmetry plane)`);
  const pts = ev.pts.filter(Boolean);
  const ext = Math.max(cues.lengths.length ? cues.lengths[0].metres : 0, ...pts.map((q) => 2 * Math.hypot(...toWorld(q.P))), 1e-3);
  const pl = plausibility({ fov, dist, extent: ext, height: C[1] });
  notes.push(...pl);
  confidence = lowered(confidence, pl);
  // Y3: a camera under the floor is never better than low; a lens outside 10-90 deg is never high
  if (C[1] <= 0 || cam.yc[1] < 0) confidence = 'low';
  else if ((fov < 10 || fov > 90) && confidence === 'high') confidence = 'medium';
  const solved = { principal: [r3(st.cx), r3(st.cy)] };
  // the yaw of floor family a against world x (0 without mirror pairs: world x is family a); floor_grid_deg = the same
  // folded to -45..45 (how far the floor grid is turned against the model's axes)
  if (hasGround) { let y = (symmetric && free.th ? st.th : 0) / D2R; y -= 180 * Math.round(y / 180); if (y <= -90) y += 180; solved.floor_yaw_deg = r3(y); solved.floor_grid_deg = r3(y - 90 * Math.round(y / 90)); }
  return {
    camera, rms_px: r3(rms), residuals_px: residuals, ...(check ? { check_px: check } : {}), ...(fovRange ? { fov_range_deg: fovRange.range } : {}), confidence,
    points: Object.fromEntries(pts.map((q) => { const P = toWorld(q.P); return [q.id, [Math.abs(P[0]), P[1], P[2]].map(r3)]; })),
    look_down_deg: r3(Math.asin(Math.max(-1, Math.min(1, cam.zc[1]))) / D2R), dof, solved,
    offset_mode: free.pp ? 'solved (principal:"solve")' : isUV(pp) ? 'given (principal)' : 'centred (cue fit; principal:"solve" frees it)',
    from: 'image cues (one least-squares solve over every cue)', ...(assumed.length ? { assumed } : {}), ...(notes.length ? { note: notes.join('; ') } : {}),
  };
}

// test hooks (not part of the tool surface)
export const _internals = { parseCues, evaluate, linearStart, lm, weakDirections, camAt };
