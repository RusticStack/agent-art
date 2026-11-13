// Y1 limb: ONE body drawn as centrelines with a section that changes along them (a frame, a stock, a strut, an arm).
//
// limb {path:[[u,v],..] | paths:[[[u,v],..],..], plane?:zy|xy|xz, closed?, w, h, chamfer?, shape?:rect|octagon,
//       section_at?:[{t:0..1, w?, h?, chamfer?, shape?}], blend?:"facet"|"sharp", r?, corner?, angle?}
//   A path may be {pts:[[u,v],..], w?, h?, chamfer?, shape?, section_at?, closed?}: its own section (a thin branch).
//   path = the centreline in the plane (side view: [z, y]); h = the thickness in the plane, w = the width across it
//   (centred on the part's `at`). section_at changes w / h / chamfer along the length (t = share of the path's length,
//   linear in between). Several paths branch (a Y) or close a loop; a path end that lies on another path grows out of
//   it. Every bend is mitred, the pieces are joined into one closed solid (joinbody.js): blend "facet" (default) puts one
//   facet r wide in every inner corner, "sharp" leaves them crisp; corner:w chamfers the outer corners of bends and ends.
import { Mesh } from './mesh.js';
import { num } from './args.js';
import { uvFace } from './faces.js';
import { joinSolid } from './joinbody.js';

const SHAPES = ['rect', 'octagon'];
const TO3 = { zy: (u, v, d) => [d, v, u], xy: (u, v, d) => [u, v, d], xz: (u, v, d) => [u, d, v] };
export const LIMB_HELP = 'limb {path:[[u,v],..] | paths:[..], w, h, chamfer?, section_at?:[{t:0..1, w?, h?, chamfer?}], closed?, blend?:"facet"|"sharp", r?, corner?}';

/** Sections sorted by t, with w / h / chamfer filled in (linear between the stations that give a value). */
function sectionFn(a, where) {
  const base = { w: num(a.w, 0.03 * 32, 'w'), h: num(a.h, 0.03 * 32, 'h'), chamfer: num(a.chamfer, 0, 'chamfer'), shape: a.shape ?? 'rect' };
  if (!(base.w > 0) || !(base.h > 0)) throw new Error(`${where}: w (width across the drawing) and h (thickness in the drawing) must be > 0`);
  if (!SHAPES.includes(base.shape)) throw new Error(`${where}: shape must be ${SHAPES.join(' or ')}`);
  const raw = a.section_at ?? [];
  if (!Array.isArray(raw)) throw new Error(`${where}: section_at must be a list [{t:0..1, w?, h?, chamfer?}]`);
  const S = raw.map((s, i) => {
    if (!s || typeof s !== 'object' || !(Number(s.t) >= 0 && Number(s.t) <= 1)) throw new Error(`${where}: section_at[${i}] needs t 0..1 (the share of the path's length), e.g. {t:0.5, w:0.04, h:0.02}`);
    if (s.shape !== undefined && !SHAPES.includes(s.shape)) throw new Error(`${where}: section_at[${i}].shape must be ${SHAPES.join(' or ')}`);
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
  return { ts: S.map((s) => s.t), at: (t) => { const w = at(t, 'w'), h = at(t, 'h'), sh = shapeAt(t); const c = sh === 'octagon' ? 0.2929 * Math.min(w, h) : Math.min(at(t, 'chamfer'), Math.min(w, h) * 0.49); return { w, h, c: Math.max(0, c) }; } };
}

/** The 8-point ring of a section: [in-plane offset, lateral offset] (a rect with chamfer c on its four corners). */
const ring8 = ({ w, h, c }) => { const a = h / 2, b = w / 2; return [[a - c, b], [a, b - c], [a, -b + c], [a - c, -b], [-a + c, -b], [-a, -b + c], [-a, b - c], [-a + c, b]]; };

export function limb(a, ctx) {
  const where = 'limb';
  const plane = a.plane ?? 'zy';
  if (!TO3[plane]) throw new Error(`${where}: plane must be zy (side: path points are [z, y]), xy (front) or xz (top)`);
  const raw0 = a.paths ?? (a.path ? [a.path] : null);
  const own = Array.isArray(raw0) ? raw0.map((P) => (P && !Array.isArray(P) && typeof P === 'object' ? P : null)) : [];
  const raw = Array.isArray(raw0) ? raw0.map((P, i) => (own[i] ? own[i].pts : P)) : raw0;
  if (!Array.isArray(raw) || !raw.length || raw.some((P) => !Array.isArray(P) || P.length < 2 || P.some((q) => !Array.isArray(q) || q.length < 2 || !q.slice(0, 2).every((x) => Number.isFinite(Number(x)))))) throw new Error(`${where}: path must be a centreline [[u,v],[u,v],..] (2+ points), or paths:[[..],[..]] for branches. usage: ${LIMB_HELP}`);
  const tex = ctx.tex(a.color ?? a.texture ?? '#8a8f96');
  const dist = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1]);
  const paths = raw.map((P, pi) => {
    let pts = P.map((q) => [Number(q[0]), Number(q[1])]).filter((q, i, L) => i === 0 || dist(q, L[i - 1]) > 1e-9);
    let closed = (own[pi]?.closed ?? a.closed) === true;
    if (pts.length > 2 && dist(pts[0], pts.at(-1)) < 1e-9) { pts = pts.slice(0, -1); closed = true; }
    if (pts.length < 2 || (closed && pts.length < 3)) throw new Error(`${where}: a path needs 2+ different points (3+ when closed)`);
    return { pts, closed, sec: own[pi] ? sectionFn({ w: a.w, h: a.h, chamfer: a.chamfer, shape: a.shape, ...own[pi] }, `${where} paths[${pi}]`) : null };
  });
  const sec0 = sectionFn(a, where);
  for (const p of paths) p.sec ??= sec0;
  const hAll = Math.min(...paths.flatMap((p) => [0, 0.25, 0.5, 0.75, 1].map((t) => p.sec.at(t).h)));
  const f3 = TO3[plane], solids = [];
  const segDist = (p, A, B) => { const dx = B[0] - A[0], dy = B[1] - A[1], l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p[0] - A[0]) * dx + (p[1] - A[1]) * dy) / l2)); return Math.hypot(p[0] - A[0] - dx * t, p[1] - A[1] - dy * t); };
  paths.forEach((path, pi) => {
    const { closed, sec } = path;
    let pts = path.pts;
    // a free end that lies on another path grows out of it: it is pushed a little way into that path
    if (!closed) {
      const onOther = (p) => paths.some((o, oi) => oi !== pi && o.pts.some((q, i) => (i < o.pts.length - 1 || o.closed) && segDist(p, q, o.pts[(i + 1) % o.pts.length]) < 1e-6));
      const push = (p, q) => { const l = dist(p, q) || 1, e = hAll * 0.3; return [p[0] + ((p[0] - q[0]) / l) * e, p[1] + ((p[1] - q[1]) / l) * e]; };
      pts = pts.slice();
      if (onOther(pts[0])) pts[0] = push(pts[0], pts[1]);
      if (onOther(pts.at(-1))) pts[pts.length - 1] = push(pts.at(-1), pts.at(-2));
    }
    const n = pts.length, segs = closed ? n : n - 1;
    const cum = [0];
    for (let i = 0; i < segs; i++) cum.push(cum[i] + dist(pts[i], pts[(i + 1) % n]));
    const total = cum[segs] || 1;
    // stations: the path's points plus the section_at stations
    const st = [];
    for (let i = 0; i <= segs; i++) st.push({ t: cum[i] / total, p: pts[i % n], corner: i % n });
    for (const t of sec.ts) {
      if (st.some((s) => Math.abs(s.t - t) < 1e-6)) continue;
      const l = t * total;
      let i = 0;
      while (i < segs - 1 && cum[i + 1] < l) i++;
      const f = (l - cum[i]) / Math.max(1e-12, cum[i + 1] - cum[i]), A = pts[i], B = pts[(i + 1) % n];
      st.push({ t, p: [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f], seg: i });
    }
    st.sort((x, y) => x.t - y.t);
    // the ring of each station on its mitre plane (the bisector at a bend, square at a free end or on a straight run)
    const dirOf = (i) => { const A = pts[i % n], B = pts[(i + 1) % n], l = dist(A, B) || 1; return [(B[0] - A[0]) / l, (B[1] - A[1]) / l]; };
    const rings = st.map((s, k) => {
      let d0, d1;
      if (s.corner !== undefined) {
        const last = k === st.length - 1, first = k === 0;
        d1 = !last ? dirOf(s.corner) : closed ? dirOf(0) : null;
        d0 = !first ? dirOf((s.corner - 1 + n) % n) : closed ? dirOf(segs - 1) : null;
        d0 ??= d1; d1 ??= d0;
      } else d0 = d1 = dirOf(s.seg);
      // the mitre direction: the bisector normal, stretched so the thickness is kept on both sides of the bend
      let m = [-(d0[1] + d1[1]), d0[0] + d1[0]];
      const ml = Math.hypot(m[0], m[1]);
      if (ml < 1e-6) m = [-d1[1], d1[0]]; else m = [m[0] / ml, m[1] / ml];
      const cosH = Math.max(0.34, m[0] * -d1[1] + m[1] * d1[0]); // cos of half the bend (a hairpin is capped at 3x)
      const S = sec.at(s.t);
      return ring8(S).map(([o, lat]) => f3(s.p[0] + (m[0] * o) / cosH, s.p[1] + (m[1] * o) / cosH, lat));
    });
    for (let k = 0; k < rings.length - 1; k++) {
      const A = rings[k], B = rings[k + 1], m = new Mesh();
      const cen = [0, 1, 2].map((c) => [...A, ...B].reduce((s, q) => s + q[c], 0) / 16);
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
      for (let i = 0; i < 8; i++) { const j = (i + 1) % 8; put([A[i], A[j], B[j]]); put([A[i], B[j], B[i]]); }
      if (m.triangles) solids.push(m);
    }
  });
  if (!solids.length) throw new Error(`${where}: the path has no length`);
  const blend = a.blend ?? 'facet';
  if (!['facet', 'sharp'].includes(blend)) throw new Error(`${where}: blend must be "facet" (one facet in every inner corner) or "sharp"`);
  const r = blend === 'sharp' ? 0 : num(a.r, hAll * 0.5, 'r');
  const J = joinSolid(solids, { fillet: r, chamfer: num(a.corner, 0, 'corner'), angle: a.angle ?? 50, one: tex });
  J.mesh.notes = [`limb: one solid, ${J.stats.triangles} triangles, closed ${J.stats.closed}, self-intersections ${J.stats.self_intersections}${J.stats.notes ? `; ${J.stats.notes.join('; ')}` : ''}`];
  J.mesh.limbStats = J.stats;
  return J.mesh;
}
