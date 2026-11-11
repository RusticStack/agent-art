// Airfoil wing panel (part type "airfoil", used by the ship_wing / ship_fin assemblies in kitship.js):
// a lofted wing with a real section (thickness as a fraction of the chord, never a plate), chord and
// leading-edge knots along the span, sweep, dihedral, twist, rounded or raked tips, and a span / chord
// window so control surfaces (flaps, ailerons, elevators, rudders) can be cut out as their own parts.
//
// Local frame: root at x = 0, span along +x (tilted up by the dihedral), chord along z (leading edge
// toward +z), thickness along y. Lengths are model px (smooth: metres, converted before building).
// wingFrame() gives the same points the mesh uses, so anchors (root, tip, hardpoints) sit exactly on it.
import { Mesh } from './model/mesh.js';
import { uvFace } from './model/faces.js';
import { add, sub, cross, dot, len, norm } from './model/math.js';

export const AIRFOILS = ['symmetric', 'cambered', 'flat_bottom', 'lens', 'wedge', 'hex'];
export const TIPS = ['square', 'rounded', 'raked', 'winglet'];
/** Thinnest allowed section (thickness / chord): below this a wing reads as a sheet of card. */
export const MIN_TC = 0.04;
const D2R = Math.PI / 180;

const fin = (v, d, name) => { const x = Number(v ?? d); if (!Number.isFinite(x)) throw new Error(`airfoil ${name} must be a number, got ${JSON.stringify(v)}`); return x; };
/** Knots [[s, v], ..] (s = span fraction 0..1) -> piecewise-linear f(s). */
function knotFn(k, name) {
  if (!Array.isArray(k) || !k.length || k.some((q) => !Array.isArray(q) || q.length < 2 || !Number.isFinite(Number(q[0])) || !Number.isFinite(Number(q[1])))) throw new Error(`airfoil ${name} must be [[s, value], ..] (s = span fraction 0 root .. 1 tip)`);
  const K = k.map((q) => [Math.max(0, Math.min(1, Number(q[0]))), Number(q[1])]).sort((a, b) => a[0] - b[0]);
  const f = (s) => {
    if (s <= K[0][0]) return K[0][1];
    for (let i = 1; i < K.length; i++) if (s <= K[i][0]) { const [s0, v0] = K[i - 1], [s1, v1] = K[i]; return v0 + ((v1 - v0) * (s - s0)) / (s1 - s0 || 1); }
    return K[K.length - 1][1];
  };
  f.knots = K.map((q) => q[0]);
  return f;
}

/**
 * Resolved planform of a wing definition (px): span, chord(s), le(s) (z of the leading edge), tc(s),
 * twist(s) (deg), dihedral (deg), section, camber, le / te radius, tip, tip size. Throws with the fix
 * when the section would be thinner than MIN_TC.
 */
export function wingPlan(a) {
  const span = fin(a.span, 64, 'span');
  if (!(span > 0)) throw new Error('airfoil span must be > 0');
  if (a.chord !== undefined && !Array.isArray(a.chord)) throw new Error('airfoil chord is a knot list [[s, length], ..]; for one root and one tip chord use root / tip');
  const root = fin(a.root, 48, 'root'), tipC = fin(a.tip, root * 0.45, 'tip');
  const chord = a.chord ? knotFn(a.chord, 'chord') : knotFn([[0, root], [1, tipC]], 'chord');
  const c0 = chord(0);
  let le;
  if (a.le !== undefined) le = knotFn(a.le, 'le');
  else { const sw = Math.tan(fin(a.sweep, 25, 'sweep') * D2R); le = knotFn([[0, c0 / 2], [1, c0 / 2 - span * sw]], 'le'); }
  const tc0 = fin(a.thickness, 0.11, 'thickness'), tc1 = fin(a.tip_thickness, Math.min(tc0, Math.max(MIN_TC, tc0 * 0.75)), 'tip_thickness');
  for (const [k, v] of [['thickness', tc0], ['tip_thickness', tc1]]) if (v < MIN_TC) throw new Error(`airfoil ${k} ${v} is under ${MIN_TC} (thickness / chord): a wing that thin reads as a sheet of card. Use 0.08-0.14 (fins 0.06-0.10)`);
  if (tc0 > 0.4 || tc1 > 0.4) throw new Error('airfoil thickness is a fraction of the chord (0.04-0.4): 0.12 = 12 %');
  const section = a.section ?? 'symmetric';
  if (!AIRFOILS.includes(section)) throw new Error(`airfoil section must be ${AIRFOILS.join('|')}`);
  const tip = a.tip_shape ?? 'square';
  if (!TIPS.includes(tip)) throw new Error(`tip must be ${TIPS.join('|')}`);
  const sharpFamily = section === 'lens' || section === 'wedge' || section === 'hex';
  const minC = Math.min(...[0, ...chord.knots, 1].map(chord));
  if (!(minC > 0)) throw new Error('airfoil chords must be > 0');
  return {
    span, chord, le, tc: (s) => tc0 + (tc1 - tc0) * s, twist: fin(a.twist, 0, 'twist'), dihedral: fin(a.dihedral, 0, 'dihedral'),
    section, camber: section === 'cambered' ? fin(a.camber, 0.04, 'camber') : 0,
    leR: Math.max(0, Math.min(1, fin(a.le_radius, sharpFamily ? 0 : 1, 'le_radius'))), teR: Math.max(0, Math.min(1, fin(a.te_radius, 0.06, 'te_radius'))),
    tip, tipSize: Math.max(0, fin(a.tip_size, chord(1) * 0.45, 'tip_size')), knots: [...new Set([...chord.knots, ...le.knots])],
  };
}

// thickness distributions, normalised so the thickest point is 0.5 (half thickness = t * f(x))
const naca = (x) => 5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
const lens = (x) => 2 * x * (1 - x);
const wedgeF = (x) => (x < 0.4 ? (0.5 * x) / 0.4 : (0.5 * (1 - x)) / 0.6);
const hexF = (x) => (x < 0.15 ? (0.5 * x) / 0.15 : x > 0.8 ? (0.5 * (1 - x)) / 0.2 : 0.5);
/** Upper and lower surface heights (fractions of the chord) at chord fraction x. */
export function sectionY(P, x, tc) {
  const sharp = P.section === 'wedge' ? wedgeF(x) : P.section === 'hex' ? hexF(x) : lens(x);
  const f = Math.max(0, P.leR * naca(x) + (1 - P.leR) * sharp) + P.teR * 0.5 * x * x;
  const ht = tc * f;
  let yc = 0;
  if (P.camber) { const m = P.camber, p = 0.4; yc = x < p ? (m / (p * p)) * (2 * p * x - x * x) : (m / ((1 - p) ** 2)) * (1 - 2 * p + 2 * p * x - x * x); }
  if (P.section === 'flat_bottom') yc = ht * 0.85;
  return [yc + ht, yc - ht];
}

/**
 * Stations of the panel: [{x (span distance), le, c, tc, tw}] including the tip extension (rounded /
 * raked). e = how far past the span the tip extension reaches.
 */
export function stations(P, s0 = 0, s1 = 1) {
  const S = [...new Set([s0, s1, ...P.knots.filter((s) => s > s0 && s < s1), ...(P.twist ? [0.5].filter((s) => s > s0 && s < s1) : [])])].sort((a, b) => a - b);
  const st = S.map((s) => ({ s, x: s * P.span, le: P.le(s), c: P.chord(s), tc: P.tc(s), tw: P.twist * s }));
  if (s1 >= 1 && P.tipSize > 0 && (P.tip === 'rounded' || P.tip === 'raked')) {
    const t = st[st.length - 1];
    if (P.tip === 'rounded') for (const phi of [0.3, 0.6, 0.86, 1.15]) { const k = Math.cos(phi), mid = t.le - t.c * 0.45; st.push({ s: 1, x: t.x + P.tipSize * Math.sin(phi), le: mid + t.c * 0.45 * k, c: t.c * k, tc: t.tc, tw: t.tw, ext: true }); }
    else st.push({ s: 1, x: t.x + P.tipSize, le: t.le - t.c * 0.7, c: t.c * 0.3, tc: t.tc, tw: t.tw, ext: true });
  }
  return st;
}

/** World point (panel-local) of chord fraction xc on surface side (+1 upper, -1 lower, 0 mean) at a station. */
export function wingPoint(P, st, xc, side = 0) {
  const [yu, yl] = sectionY(P, xc, st.tc);
  const yy = (side > 0 ? yu : side < 0 ? yl : (yu + yl) / 2) * st.c;
  let z = st.le - xc * st.c, y = yy;
  if (st.tw) { const zq = st.le - 0.25 * st.c, a = st.tw * D2R, dz = z - zq; z = zq + dz * Math.cos(a) - yy * Math.sin(a); y = yy * Math.cos(a) + dz * Math.sin(a); }
  const d = P.dihedral * D2R;
  return [st.x * Math.cos(d) - y * Math.sin(d), st.x * Math.sin(d) + y * Math.cos(d), z];
}
/** Station at span fraction s (no tip extension). */
export const stationAt = (P, s) => ({ s, x: s * P.span, le: P.le(s), c: P.chord(s), tc: P.tc(s), tw: P.twist * s });

/**
 * The airfoil panel mesh. a: wingPlan options + s?:[s0,s1] (span window), c?:[c0,c1] (chord
 * window: control surfaces), segments?:8 (points per surface side), texture|color, caps?:true|false|root|tip.
 */
export function airfoil(a, ctx) {
  const P = wingPlan(a);
  const sw = Array.isArray(a.s) ? a.s.map(Number) : [0, 1], cw = Array.isArray(a.c) ? a.c.map(Number) : [0, 1];
  const s0 = Math.max(0, Math.min(1, sw[0])), s1 = Math.max(s0, Math.min(1, sw[1])), c0 = Math.max(0, Math.min(1, cw[0])), c1 = Math.max(c0 + 0.02, Math.min(1, cw[1]));
  if (s1 - s0 < 1e-4) throw new Error('airfoil span window s is empty');
  // 2 is enough for an aft window (a control surface is nearly flat); a whole section needs 3 or more
  const N = Math.max(c0 > 0 ? 2 : 3, Math.min(24, Math.round(fin(a.segments, 8, 'segments'))));
  const tex = ctx.tex(a.texture ?? a.color ?? '#c9c5b9');
  const ST = stations(P, s0, s1);
  // chord fractions (cosine spacing: dense at the nose), upper from the trailing edge to the nose, then lower
  // a window from the nose (c0 0) keeps the full chord's points (so its outline matches the full-chord
  // piece next to it, no seam) and ends at c1; other windows (control surfaces) space N points over the window
  const cos = (i) => (1 - Math.cos((Math.PI * i) / N)) / 2;
  const xs = c0 === 0 && c1 < 1 ? [...[...Array(N + 1).keys()].map(cos).filter((x) => x < c1 - 0.02), c1] : [...Array(N + 1).keys()].map((i) => c0 + (c1 - c0) * cos(i));
  let X = null;
  const ring = (st) => {
    const up = xs.slice().reverse().map((x) => wingPoint(P, st, x, 1));
    const lo = xs.map((x) => wingPoint(P, st, x, -1));
    const out = [...up], ox = xs.slice().reverse();
    const closedLE = len(sub(up[up.length - 1], lo[0])) < 1e-6;
    for (let i = closedLE ? 1 : 0; i < lo.length; i++) { out.push(lo[i]); ox.push(xs[i]); }
    if (len(sub(out[out.length - 1], out[0])) < 1e-6) { out.pop(); ox.pop(); }
    X ??= ox;
    return out;
  };
  const R = ST.map(ring), M = R[0].length;
  if (R.some((r) => r.length !== M)) throw new Error('airfoil: inconsistent section rings');
  const m = new Mesh();
  // quad normals, then per-corner normals smoothed across neighbours within the crease angle
  const crease = Math.cos(fin(a.crease, P.section === 'hex' || P.section === 'wedge' ? 25 : 55, 'crease') * D2R);
  const Q = [];
  for (let i = 0; i < R.length - 1; i++) for (let j = 0; j < M; j++) {
    const A = R[i][j], B = R[i][(j + 1) % M], C = R[i + 1][(j + 1) % M], D = R[i + 1][j];
    const n = cross(sub(C, A), sub(D, B));
    Q.push({ i, j, P: [A, B, C, D], n: len(n) > 1e-12 ? norm(n) : null, area: len(n) });
  }
  const at = (i, j) => Q[i * M + (((j % M) + M) % M)];
  // orient quads outward: the ring winding (its Newell normal) against the span direction decides one
  // sign per strip. A centroid test fails on thin cambered sections (the centroid can lie outside them).
  const newell = (r) => { let s = [0, 0, 0]; for (let j = 0; j < r.length; j++) s = add(s, cross(r[j], r[(j + 1) % r.length])); return s; };
  const cenOf = (r) => r.reduce(add).map((v) => v / r.length);
  const flip = R.slice(0, -1).map((r, i) => { const sp = sub(cenOf(R[i + 1]), cenOf(r)); let w = newell(r); if (len(w) < 1e-9) w = newell(R[i + 1]); return dot(w, sp) < 0; });
  for (const q of Q) if (q.n && flip[q.i]) q.n = q.n.map((v) => -v);
  // a rounded nose (naca-family sections) shades smooth across the leading edge whatever its facet
  // angle: 8 chord points cannot resolve the nose radius, and a crease there reads as a faceted airfoil.
  // Lens, wedge and hex noses stay sharp; the trailing edge always stays crisp.
  const roundNose = c0 === 0 && ['symmetric', 'cambered', 'flat_bottom'].includes(P.section);
  const cornerN = (q, ci) => {
    // corner ci of quad q: (i, j), (i, j+1), (i+1, j+1), (i+1, j)
    const vi = q.i + (ci >= 2 ? 1 : 0), vj = q.j + (ci === 1 || ci === 2 ? 1 : 0), le = roundNose && X[((vj % M) + M) % M] === 0;
    let s = [0, 0, 0];
    for (const [di, dj] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) {
      const ii = vi + di;
      if (ii < 0 || ii >= R.length - 1) continue;
      const o = at(ii, vj + dj);
      if (o.n && (le || dot(o.n, q.n) >= crease)) s = add(s, o.n.map((v) => v * o.area));
    }
    return len(s) > 1e-12 ? norm(s) : q.n;
  };
  // style smooth: the global normal pass keeps these normals (normals:"source") unless the part sets its own
  const nm = a.normals === undefined ? 'source' : undefined;
  for (const q of Q) {
    if (!q.n) continue;
    const N4 = [0, 1, 2, 3].map((c) => cornerN(q, c));
    const f = m.face(tex, q.P, N4, uvFace(q.P, q.n, tex, true), q.n, 1);
    if (nm) f.nm = nm;
  }
  // end caps: the root (or the window's inboard end) and the outboard end
  // caps: true|false|"root"|"tip" or {root?, tip?: chord fraction}: a number caps only the section aft of
  // it (where a neighbour cut short for a control surface leaves that part of the end open)
  let caps = a.caps ?? true;
  if (caps === true || caps === false || caps === 'root' || caps === 'tip') caps = { root: caps === true || caps === 'root' ? 0 : null, tip: caps === true || caps === 'tip' ? 0 : null };
  else if (!caps || typeof caps !== 'object' || [caps.root, caps.tip].some((v) => v !== undefined && v !== null && !(Number(v) >= 0 && Number(v) < 1))) throw new Error('airfoil caps must be true|false|"root"|"tip" or {root?, tip?: chord fraction 0..1}');
  for (const [r, sgn, from] of [[R[0], -1, caps.root], [R[R.length - 1], 1, caps.tip]]) {
    if (from === undefined || from === null) continue;
    const ca = Number(from) - 1e-9;
    const cen = r.reduce(add).map((v) => v / M);
    const d = P.dihedral * D2R, n = [Math.cos(d) * sgn, Math.sin(d) * sgn, 0];
    if (r.every((p) => len(sub(p, cen)) < 1e-6)) continue;
    // zip the ring from the trailing edge (upper index a, lower index b) toward the nose: no fan from the
    // centroid, which lies outside a thin cambered section and would fold triangles over
    const pts = r, tris = [];
    for (let a0 = 0, b0 = M - 1; b0 - a0 >= 2;) {
      if (X[a0 + 1] < ca && X[b0 - 1] < ca) break;
      tris.push([a0, a0 + 1, b0]); a0++;
      if (b0 - a0 >= 2 && !(X[a0] < ca && X[b0 - 1] < ca)) { tris.push([a0, b0 - 1, b0]); b0--; }
    }
    if (!tris.length) continue;
    // only the ring points the cap uses (a partial cap leaves the nose points out)
    const used = [...new Set(tris.flat())].sort((p, q) => p - q), idx = new Map(used.map((v, i) => [v, i])), cp = used.map((v) => pts[v]);
    const f = m.polygon(tex, cp, n, uvFace(cp, n, tex, true), tris.map((t) => t.map((v) => idx.get(v))), 1);
    if (nm) f.nm = nm;
  }
  return m;
}
