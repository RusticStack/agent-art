// Y1 limb: ONE body drawn as centrelines with a section that changes along them (a frame, a stock, a strut, an arm).
//
// limb {path:[[u,v],..] | paths:[[[u,v],..],..], plane?:zy|xy|xz, closed?, w, h, chamfer?, shape?:rect|octagon|hex|round,
//       section_at?:[{t:0..1, w?, h?, chamfer?, shape?}], blend?:"facet"|"sharp", r?, corner?, angle?,
//       tip?, min_facet?, sides?, up?, collars?:[{t, w, len, path?, chamfer?}]}
//   A path may be {pts:[[u,v],..], w?, h?, chamfer?, shape?, section_at?, closed?}: its own section (a thin branch).
//   path = the centreline in the plane (side view: [z, y]); h = the thickness in the plane, w = the width across it
//   (centred on the part's `at`). section_at changes w / h / chamfer along the length (t = share of the path's length,
//   linear in between). Several paths branch (a Y) or close a loop; a path end that lies on another path grows out of
//   it. Every bend is mitred, the pieces are joined into one closed solid (joinbody.js): blend "facet" (default) puts one
//   facet r wide in every inner corner, "sharp" leaves them crisp; corner:w chamfers the outer corners of bends and ends.
// Y5:
//   - points with three numbers [x, y, z] make a path in space (an arm, a pylon, a pipe as a body): the section is
//     carried along it without twist; `up` ([x,y,z], default +y) is the direction h is measured in at the start.
//   - shape "hex" (6 sides) and "round" (`sides`, default 12) are tubular sections; collars:[{t, w, len}] puts a ring
//     that stands w proud and is len long at the share t of the path (stacked tubes with collars are one body).
//   - a bend sharper than 80 degrees (inside angle) is not drawn to a long point: its tip is cut by one designed end
//     facet (`tip` = the cut-back length, default h / 2; tip:0 keeps the mitre).
//   - min_facet (default r): an inner edge shorter than this takes no fillet facet, so a strut that meets a mount is
//     not crowded with slivers.
import { Mesh } from './mesh.js';
import { num } from './args.js';
import { uvFace } from './faces.js';
import { joinSolid, selfIntersections } from './joinbody.js';
import { manifoldReport } from '../meshkit.js';

const SHAPES = ['rect', 'octagon', 'hex', 'round'];
const TUBULAR = new Set(['hex', 'round']);
const TO3 = { zy: (u, v, d) => [d, v, u], xy: (u, v, d) => [u, v, d], xz: (u, v, d) => [u, d, v] };
export const LIMB_HELP = 'limb {path:[[u,v],..] | [[x,y,z],..] | paths:[..], w, h, chamfer?, shape?:rect|octagon|hex|round, section_at?:[{t:0..1, w?, h?, chamfer?}], closed?, blend?:"facet"|"sharp", r?, corner?, tip?, min_facet?, collars?:[{t, w, len}]}';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** v turned by the smallest rotation that takes direction a to direction b (parallel transport over a bend). */
function carry(v, a, b) {
  const ax = cross(a, b), s = len(ax), c = dot(a, b);
  if (s < 1e-9) return c < 0 ? mul(v, -1) : v;
  const k = unit(ax), kv = cross(k, v), kd = dot(k, v);
  return add(add(mul(v, c), mul(kv, s)), mul(k, kd * (1 - c)));
}

/** Sections sorted by t, with w / h / chamfer filled in (linear between the stations that give a value). */
function sectionFn(a, where) {
  const base = { w: num(a.w, 0.03 * 32, 'w'), h: num(a.h, 0.03 * 32, 'h'), chamfer: num(a.chamfer, 0, 'chamfer'), shape: a.shape ?? 'rect' };
  if (!(base.w > 0) || !(base.h > 0)) throw new Error(`${where}: w (width across the drawing) and h (thickness in the drawing) must be > 0`);
  if (!SHAPES.includes(base.shape)) throw new Error(`${where}: shape must be ${SHAPES.join(', ')}`);
  const tub = TUBULAR.has(base.shape), sides = base.shape === 'hex' ? 6 : Math.max(5, Math.min(48, Math.round(Number(a.sides ?? 12))));
  const raw = a.section_at ?? [];
  if (!Array.isArray(raw)) throw new Error(`${where}: section_at must be a list [{t:0..1, w?, h?, chamfer?}]`);
  const S = raw.map((s, i) => {
    if (!s || typeof s !== 'object' || !(Number(s.t) >= 0 && Number(s.t) <= 1)) throw new Error(`${where}: section_at[${i}] needs t 0..1 (the share of the path's length), e.g. {t:0.5, w:0.04, h:0.02}`);
    if (s.shape !== undefined && !SHAPES.includes(s.shape)) throw new Error(`${where}: section_at[${i}].shape must be ${SHAPES.join(', ')}`);
    if (s.shape !== undefined && (tub || TUBULAR.has(s.shape)) && s.shape !== base.shape) throw new Error(`${where}: section_at[${i}].shape: a hex or round limb keeps its shape along the path (rect and octagon can change into each other); use a second path, or a housing stack, for a tube that becomes a box`);
    for (const k of ['w', 'h']) if (s[k] !== undefined && !(Number(s[k]) > 0)) throw new Error(`${where}: section_at[${i}].${k} must be > 0`);
    return { ...s, t: Number(s.t) };
  }).sort((x, y) => x.t - y.t);
  const at = (t, k) => {
    const L = S.filter((s) => s[k] !== undefined);
    if (!L.length) return base[k];
    if (t <= L[0].t) return Number(L[0][k]);
    if (t >= L.at(-1).t) return Number(L.at(-1)[k]);
    for (let i = 0; i < L.length - 1; i++) if (t <= L[i + 1].t) { const f = (t - L[i].t) / Math.max(1e-12, L[i + 1].t - L[i].t); return Number(L[i][k]) + (Number(L[i + 1][k]) - Number(L[i][k])) * f; }
    return base[k];
  };
  const shapeAt = (t) => { let s = base.shape; for (const q of S) if (q.shape !== undefined && q.t <= t + 1e-9) s = q.shape; return s; };
  return { ts: S.map((s) => s.t), tub, sides, shape: base.shape, at: (t) => { const w = at(t, 'w'), h = at(t, 'h'), sh = shapeAt(t); const c = sh === 'octagon' ? 0.2929 * Math.min(w, h) : Math.min(at(t, 'chamfer'), Math.min(w, h) * 0.49); return { w, h, c: Math.max(0, c) }; } };
}

/** The ring of a section: [offset along h, offset along w]. rect / octagon: 8 points; hex / round: n points. */
const ring8 = ({ w, h, c }) => { const a = h / 2, b = w / 2; return [[a - c, b], [a, b - c], [a, -b + c], [a - c, -b], [-a + c, -b], [-a, -b + c], [-a, b - c], [-a + c, b]]; };
function ringOf(S, sec) {
  if (!sec.tub) return ring8(S);
  const n = sec.sides, out = [], k = 1 / Math.cos(Math.PI / n); // flats (not points) lie on w and h
  for (let i = 0; i < n; i++) { const a = -((i + 0.5) / n) * 2 * Math.PI; out.push([(Math.cos(a) * S.h * k) / 2, (Math.sin(a) * S.w * k) / 2]); }
  return out;
}

/** One closed piece between two rings (same point count). */
export function ringSolid(A, B, tex) {
  const m = new Mesh(), n = A.length;
  const cen = [0, 1, 2].map((c) => [...A, ...B].reduce((s, q) => s + q[c], 0) / (2 * n));
  const put = (P) => {
    // a section with no chamfer has doubled points: drop them before the face is made
    const Q = P.filter((q, i) => { const o = P[(i + P.length - 1) % P.length]; return Math.hypot(q[0] - o[0], q[1] - o[1], q[2] - o[2]) > 1e-9; });
    if (Q.length < 3) return;
    let nx = 0, ny = 0, nz = 0;
    for (let i = 1; i < Q.length - 1; i++) { const e1 = [0, 1, 2].map((c) => Q[i][c] - Q[0][c]), e2 = [0, 1, 2].map((c) => Q[i + 1][c] - Q[0][c]); nx += e1[1] * e2[2] - e1[2] * e2[1]; ny += e1[2] * e2[0] - e1[0] * e2[2]; nz += e1[0] * e2[1] - e1[1] * e2[0]; }
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-14) return;
    let nn = [nx / l, ny / l, nz / l];
    if ((Q[0][0] - cen[0]) * nn[0] + (Q[0][1] - cen[1]) * nn[1] + (Q[0][2] - cen[2]) * nn[2] < 0) nn = nn.map((v) => -v);
    m.face(tex, Q, nn, uvFace(Q, nn, tex, true), nn, 1);
  };
  put(A); put(B);
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; put([A[i], A[j], B[j]]); put([A[i], B[j], B[i]]); }
  return m;
}

/**
 * Y5: rings joined in order into one closed skin. Every ring has the same point count and the same sense of turn;
 * two rings at one place of different size make a step (a collar's shoulder). Open: flat caps at both ends.
 */
export function sweepSolid(seq, closed, tex, dStart, dEnd) {
  const m = new Mesh(), n = seq[0].length;
  const cenOf = (R) => mul(R.reduce(add, [0, 0, 0]), 1 / R.length);
  const newell = (P) => { let v = [0, 0, 0]; for (let i = 1; i < P.length - 1; i++) v = add(v, cross(sub(P[i], P[0]), sub(P[i + 1], P[0]))); return v; };
  // the sense of turn: on the first pair of rings that are apart, a side face must look away from the axis
  let sign = 0;
  for (let k = 0; k < seq.length - 1 && !sign; k++) {
    const A = seq[k], B = seq[k + 1], ca = cenOf(A), cb = cenOf(B);
    if (len(sub(cb, ca)) < 1e-9) continue;
    for (let i = 0; i < n && !sign; i++) { const j = (i + 1) % n, Q = [A[i], A[j], B[j], B[i]], v = newell(Q); if (len(v) > 1e-12) sign = dot(v, sub(cenOf(Q), mul(add(ca, cb), 0.5))) > 0 ? 1 : -1; }
  }
  if (!sign) throw new Error('no length');
  const put = (P, nn0 = null) => {
    const Q = P.filter((q, i) => len(sub(q, P[(i + P.length - 1) % P.length])) > 1e-9);
    if (Q.length < 3) return;
    const v = newell(Q);
    if (len(v) < 1e-14) return;
    let nn = unit(mul(v, sign));
    if (nn0 && dot(nn, nn0) < 0) nn = mul(nn, -1);
    m.face(tex, Q, nn, uvFace(Q, nn, tex, true), nn, 1);
  };
  for (let k = 0; k < seq.length - 1; k++) {
    const A = seq[k], B = seq[k + 1];
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; put([A[i], A[j], B[j]]); put([A[i], B[j], B[i]]); }
  }
  if (!closed) { put(seq[0], mul(dStart, -1)); put(seq.at(-1), dEnd); }
  return m;
}

export function limb(a, ctx) {
  const where = 'limb';
  const plane = a.plane ?? 'zy';
  if (!TO3[plane]) throw new Error(`${where}: plane must be zy (side: path points are [z, y]), xy (front) or xz (top)`);
  const raw0 = a.paths ?? (a.path ? [a.path] : null);
  const own = Array.isArray(raw0) ? raw0.map((P) => (P && !Array.isArray(P) && typeof P === 'object' ? P : null)) : [];
  const raw = Array.isArray(raw0) ? raw0.map((P, i) => (own[i] ? own[i].pts : P)) : raw0;
  if (!Array.isArray(raw) || !raw.length || raw.some((P) => !Array.isArray(P) || P.length < 2 || P.some((q) => !Array.isArray(q) || q.length < 2 || !q.slice(0, 3).every((x) => Number.isFinite(Number(x)))))) throw new Error(`${where}: path must be a centreline [[u,v],[u,v],..] (2+ points; [x,y,z] points for a path in space), or paths:[[..],[..]] for branches. usage: ${LIMB_HELP}`);
  const tex = ctx.tex(a.color ?? a.texture ?? '#8a8f96');
  const f3 = TO3[plane], LAT = f3(0, 0, 1);
  const dist = (p, q) => len(sub(q, p));
  let any3 = false;
  const paths = raw.map((P, pi) => {
    const is3 = P.some((q) => q.length >= 3);
    if (is3 && P.some((q) => q.length < 3)) throw new Error(`${where} paths[${pi}]: give every point of a path in space three numbers [x, y, z]`);
    any3 ||= is3;
    let pts = P.map((q) => (is3 ? [Number(q[0]), Number(q[1]), Number(q[2])] : f3(Number(q[0]), Number(q[1]), 0))).filter((q, i, L) => i === 0 || dist(q, L[i - 1]) > 1e-9);
    let closed = (own[pi]?.closed ?? a.closed) === true;
    if (pts.length > 2 && dist(pts[0], pts.at(-1)) < 1e-9) { pts = pts.slice(0, -1); closed = true; }
    if (pts.length < 2 || (closed && pts.length < 3)) throw new Error(`${where}: a path needs 2+ different points (3+ when closed)`);
    return { pts, closed, is3, sec: own[pi] ? sectionFn({ w: a.w, h: a.h, chamfer: a.chamfer, shape: a.shape, sides: a.sides, ...own[pi] }, `${where} paths[${pi}]`) : null };
  });
  const sec0 = sectionFn(a, where);
  for (const p of paths) p.sec ??= sec0;
  const hAll = Math.min(...paths.flatMap((p) => [0, 0.25, 0.5, 0.75, 1].map((t) => Math.min(p.sec.at(t).h, p.sec.tub ? p.sec.at(t).w : Infinity))));
  let up0 = null;
  if (a.up !== undefined) { if (!Array.isArray(a.up) || a.up.length !== 3 || !(len(a.up.map(Number)) > 0)) throw new Error(`${where}: up must be a direction [x, y, z] (where h is measured at the start of a path in space)`); up0 = unit(a.up.map(Number)); }
  const tip = a.tip === undefined || a.tip === null ? null : num(a.tip, 0, 'tip');
  const solids = [];
  let tips = 0, collars = 0;
  if (a.collars !== undefined && !Array.isArray(a.collars)) throw new Error(`${where}: collars must be a list [{t:0..1, w, len, path?:0}]`);
  const segDist = (p, A, B) => { const d = sub(B, A), l2 = dot(d, d) || 1, t = Math.max(0, Math.min(1, dot(sub(p, A), d) / l2)); return len(sub(sub(p, A), mul(d, t))); };
  paths.forEach((path, pi) => {
    const { closed, sec } = path;
    let pts = path.pts;
    // a free end that lies on another path grows out of it: it is pushed a little way into that path
    if (!closed) {
      const onOther = (p) => paths.some((o, oi) => oi !== pi && o.pts.some((q, i) => (i < o.pts.length - 1 || o.closed) && segDist(p, q, o.pts[(i + 1) % o.pts.length]) < 1e-6));
      const push = (p, q) => add(p, mul(unit(sub(p, q)), hAll * 0.3));
      pts = pts.slice();
      if (onOther(pts[0])) pts[0] = push(pts[0], pts[1]);
      if (onOther(pts.at(-1))) pts[pts.length - 1] = push(pts.at(-1), pts.at(-2));
    }
    // Y5: a bend sharper than 80 degrees is cut by one end facet instead of a long mitre point
    if (tip === null || tip > 0) {
      const n0 = pts.length, out = [];
      let lenSum = 0;
      for (let i = 0; i < (closed ? n0 : n0 - 1); i++) lenSum += dist(pts[i], pts[(i + 1) % n0]);
      let run = 0;
      for (let i = 0; i < n0; i++) {
        const P = pts[i], inner = closed || (i > 0 && i < n0 - 1);
        if (i > 0) run += dist(pts[i - 1], P);
        if (!inner) { out.push(P); continue; }
        const A = pts[(i - 1 + n0) % n0], B = pts[(i + 1) % n0], d0 = unit(sub(P, A)), d1 = unit(sub(B, P));
        if (dot(d0, d1) > -0.1737) { out.push(P); continue; } // turn under 100 degrees: a plain mitre
        // the least cut-back that keeps the inside corner clean: the short end segment must be as long as the two
        // mitres need on the inside (h tan(turn / 4) each side)
        const S = sec.at(run / (lenSum || 1)), th = path.is3 || sec.tub ? Math.max(S.w, S.h) : S.h, turn = Math.acos(Math.max(-1, Math.min(1, dot(d0, d1))));
        const sMin = (th * Math.tan(turn / 4)) / Math.max(1e-6, 2 * Math.cos(turn / 2)), s = Math.max(tip ?? 0, sMin * 1.5);
        if (s > dist(A, P) * 0.45 || s > dist(B, P) * 0.45) { out.push(P); continue; } // no room (a hairpin): the capped mitre
        out.push(sub(P, mul(d0, s)), add(P, mul(d1, s)));
        tips++;
      }
      pts = out;
    }
    const n = pts.length, segs = closed ? n : n - 1;
    const cum = [0];
    for (let i = 0; i < segs; i++) cum.push(cum[i] + dist(pts[i], pts[(i + 1) % n]));
    const total = cum[segs] || 1;
    // the frame of every segment: d (along), N (the h direction), L (the w direction); carried over the bends
    const D = [];
    for (let i = 0; i < segs; i++) D.push(unit(sub(pts[(i + 1) % n], pts[i])));
    const F = [];
    {
      let N;
      if (!path.is3) { const p0 = D[0], lat = LAT; N = unit(cross(lat, p0)); }
      else { let up = up0 ?? [0, 1, 0]; if (Math.abs(dot(up, D[0])) > 0.98) up = Math.abs(D[0][0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]; N = unit(sub(up, mul(D[0], dot(up, D[0])))); }
      F.push({ d: D[0], N, L: path.is3 ? unit(cross(D[0], N)) : LAT });
      for (let i = 1; i < segs; i++) { const N1 = unit(carry(F[i - 1].N, D[i - 1], D[i])); F.push({ d: D[i], N: N1, L: path.is3 ? unit(cross(D[i], N1)) : LAT }); }
    }
    // stations: the path's points plus the section_at stations
    const st = [];
    for (let i = 0; i <= segs; i++) st.push({ t: cum[i] / total, p: pts[i % n], corner: i % n, idx: i });
    const onSeg = (t) => { const l = t * total; let i = 0; while (i < segs - 1 && cum[i + 1] < l) i++; const f = (l - cum[i]) / Math.max(1e-12, cum[i + 1] - cum[i]); return { i, f, p: add(pts[i], mul(sub(pts[(i + 1) % n], pts[i]), f)) }; };
    for (const t of sec.ts) {
      if (st.some((s) => Math.abs(s.t - t) < 1e-6)) continue;
      const q = onSeg(t);
      st.push({ t, p: q.p, seg: q.i });
    }
    // Y5 collars of this path: two more stations each; the piece between them is built with the grown section
    const spans = [];
    (Array.isArray(a.collars) ? a.collars : []).forEach((c, ci) => {
      const wc = `${where}: collars[${ci}]`;
      if (!c || typeof c !== 'object' || !(Number(c.t) >= 0 && Number(c.t) <= 1)) throw new Error(`${wc} needs t 0..1 (the share of the path's length), w (how far it stands out) and len, e.g. {t:0.5, w:0.004, len:0.012}`);
      if (!Number.isInteger(Number(c.path ?? 0)) || !paths[Number(c.path ?? 0)]) throw new Error(`${wc}.path must be the index of a path (0..${paths.length - 1})`);
      if (Number(c.path ?? 0) !== pi) return;
      const cw = num(c.w, hAll * 0.15, 'w'), cl = num(c.len, hAll * 0.5, 'len');
      if (!(cw > 0) || !(cl > 0)) throw new Error(`${wc}: w and len must be > 0`);
      const q = onSeg(Number(c.t)), sl = cum[q.i + 1] - cum[q.i], half = Math.min(cl / 2, sl / 2), mid = Math.max(half, Math.min(sl - half, q.f * sl));
      const t0 = (cum[q.i] + mid - half) / total, t1 = (cum[q.i] + mid + half) / total;
      for (const t of [t0, t1]) if (!st.some((s) => Math.abs(s.t - t) < 1e-6)) st.push({ t, p: add(pts[q.i], mul(D[q.i], t * total - cum[q.i])), seg: q.i });
      spans.push({ t0, t1, cw, ch: c.chamfer !== undefined ? num(c.chamfer, 0, 'chamfer') : null });
      collars++;
    });
    st.sort((x, y) => x.t - y.t);
    // the ring of each station on its mitre plane (the bisector at a bend, square at a free end or on a straight run)
    const ringAt = (s, k, grow = null) => {
      let i0, i1;
      if (s.corner !== undefined) {
        const last = k === st.length - 1, first = k === 0;
        i1 = !last ? s.idx % segs : closed ? 0 : null;
        i0 = !first ? (s.idx - 1 + segs) % segs : closed ? segs - 1 : null;
        if (!first && !last && !closed) { i0 = s.idx - 1; i1 = s.idx; }
        i0 ??= i1; i1 ??= i0;
      } else i0 = i1 = s.seg;
      const fr = F[i0], m = unit(add(D[i0], D[i1])), cosH = Math.max(0.34, dot(D[i0], m)); // a hairpin is capped at 3x
      let S = sec.at(s.t);
      if (grow) S = { w: S.w + 2 * grow.cw, h: S.h + 2 * grow.cw, c: grow.ch !== null ? Math.min(grow.ch, Math.min(S.w, S.h) * 0.49) : S.c > 0 ? S.c + grow.cw * 0.4142 : 0 };
      return ringOf(S, sec).map(([o, lat]) => { const q = add(mul(fr.N, o), mul(fr.L, lat)); return add(s.p, sub(q, mul(D[i0], dot(q, m) / cosH))); });
    };
    const rings = st.map((s, k) => ringAt(s, k));
    const spanOf = (k) => { if (k < 0 || k >= st.length - 1) return null; const tm = (st[k].t + st[k + 1].t) / 2; return spans.find((c) => tm > c.t0 && tm < c.t1) ?? null; };
    const pieces = [];
    for (let k = 0; k < rings.length - 1; k++) {
      const g = spanOf(k);
      const m = g ? ringSolid(ringAt(st[k], k, g), ringAt(st[k + 1], k + 1, g), tex) : ringSolid(rings[k], rings[k + 1], tex);
      if (m.triangles) pieces.push(m);
    }
    // Y5: the whole path as ONE swept skin (rings joined in order, a collar is a step in the section): closed by
    // construction, so no union is needed along a path. A path that crosses itself falls back to the union of its pieces.
    const seq = [], last = st.length - 1;
    for (let k = 0; k <= last; k++) {
      const gp = k > 0 ? spanOf(k - 1) : closed ? spanOf(last - 1) : null, gn = k < last ? spanOf(k) : closed ? spanOf(0) : null;
      const ra = gp ? ringAt(st[k], k, gp) : rings[k], rb = gn ? ringAt(st[k], k, gn) : rings[k];
      if (k === 0) { seq.push(rb); continue; }
      seq.push(ra);
      if (gp !== gn && (k < last || closed)) seq.push(rb);
    }
    let sw = null;
    try { sw = sweepSolid(seq, closed, tex, D[0], D[segs - 1]); } catch { sw = null; }
    const okSweep = sw && sw.triangles > 0 && (() => { const r = manifoldReport(sw); return r.closed && r.flipped === 0 && r.nonManifoldVertices === 0 && selfIntersections(sw) === 0; })();
    if (okSweep) solids.push(sw); else solids.push(...pieces);
  });
  if (!solids.length) throw new Error(`${where}: the path has no length`);
  const blend = a.blend ?? 'facet';
  if (!['facet', 'sharp'].includes(blend)) throw new Error(`${where}: blend must be "facet" (one facet in every inner corner) or "sharp"`);
  const r = blend === 'sharp' ? 0 : num(a.r, hAll * 0.5, 'r');
  const J = joinSolid(solids, { fillet: r, chamfer: num(a.corner, 0, 'corner'), angle: a.angle ?? 50, one: tex, min_facet: num(a.min_facet, r, 'min_facet') });
  if (!J.stats.closed && tips && tip === null) return limb({ ...a, tip: 0 }, ctx); // a cut tip that did not close: the plain mitre
  J.mesh.notes = [`limb: one solid, ${J.stats.triangles} triangles, closed ${J.stats.closed}, self-intersections ${J.stats.self_intersections}${tips ? `, ${tips} acute tips cut by an end facet (tip:0 keeps the point)` : ''}${collars ? `, ${collars} collars` : ''}${J.stats.notes ? `; ${J.stats.notes.join('; ')}` : ''}`];
  J.mesh.limbStats = { ...J.stats, ...(tips ? { tips } : {}), ...(collars ? { collars } : {}), ...(any3 ? { in_space: true } : {}) };
  return J.mesh;
}
