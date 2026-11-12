// Shell panels (W3): thin cover plates laid over a station body (the outlines a facet part is built from),
// lifted off its surface by a gap, with a thickness and a chamfered rim. The look of designed hard
// surface: light shell plates over a darker mechanism, with visible gaps and steps between the layers.
// General: a weapon receiver cover, a ship's armour skin, a vehicle body panel, a helmet visor frame.
//
// shell {stations, half?:true, panels:[{z?:[z0,z1], strip?:[j0,j1], gap?, t?, inset?, chamfer?, color?, side?}],
//        gap?, t?, inset?, chamfer?, color?, side?}
//   stations: the body outlines (the same form as facet: [{z, points:[[x,y],..]}], the +x half from the top
//   centre round to the bottom centre). Each panel covers the body between z0 and z1 (any z, between stations
//   too) over the outline points j0..j1. A panel whose strip starts or ends on the centre line (x = 0) wraps
//   across it and joins its mirror half into one plate; any other strip makes a left and a right plate.
//   gap: lift off the body (default 1.5 % of the body height); t: plate thickness (3.5 %); inset: pulled back
//   from the panel's open edges so neighbouring panels leave a visible seam (2 %); chamfer: the outer rim
//   bevel (60 % of t). Every value may be set once on the part and overridden per panel.
// facet {.., shells:[..panels..]}: the same panels built over the facet's own stations (one part).
import { Mesh } from './mesh.js';
import { add, sub, cross, dot, len, norm } from './math.js';
import { num } from './args.js';
import { uvFace } from './faces.js';
import { area2 } from '../poly2d.js';

const fin = (x) => Number.isFinite(Number(x)) && x !== null && x !== '' && typeof x !== 'boolean';
const lerp2 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function newell(P) {
  let n = [0, 0, 0];
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    n = add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]);
  }
  return n;
}
/** One flat face (a bent quad becomes two triangles), normal turned toward `out`; hard edges unless hard is false. */
function face(m, tex, P, out, hard = true) {
  const Q = P.filter((p, i) => len(sub(p, P[(i + P.length - 1) % P.length])) > 1e-7);
  if (Q.length < 3) return;
  const emit = (R) => {
    const g = newell(R);
    if (len(g) < 1e-10) return;
    let n = norm(g);
    if (out && dot(n, out) < 0) { n = n.map((v) => -v); R = R.slice().reverse(); }
    const f = m.face(tex, R, n, uvFace(R, n, tex, true), n, 1);
    if (hard) f.hard = true;
  };
  if (Q.length === 4) {
    const n = norm(newell(Q)), c = Q.reduce(add, [0, 0, 0]).map((v) => v / 4);
    const size = Math.max(len(sub(Q[0], Q[2])), len(sub(Q[1], Q[3])), 1e-6);
    if (Math.max(...Q.map((p) => Math.abs(dot(sub(p, c), n)))) > size * 0.004) { emit([Q[0], Q[1], Q[2]]); emit([Q[0], Q[2], Q[3]]); return; }
  }
  emit(Q);
}

/** Parse stations as facet does: -> [{z, pts:[[x,y],..]}] sorted by z (ascending). */
export function readStations(st, what = 'shell') {
  if (!Array.isArray(st) || st.length < 2) throw new Error(`${what} needs stations: [{z, points:[[x,y],..]}, ..] (2 or more; the +x half from the top centre round to the bottom centre, the same point count on each)`);
  const S = st.map((s, k) => {
    const o = Array.isArray(s) ? { z: s[0], points: s[1] } : s;
    if (!o || !fin(o.z)) throw new Error(`${what} stations[${k}] needs z (a number)`);
    if (!Array.isArray(o.points) || o.points.length < 2 || o.points.some((p) => !Array.isArray(p) || !fin(p[0]) || !fin(p[1]))) throw new Error(`${what} stations[${k}].points must be [[x,y],..] (2 or more)`);
    return { z: Number(o.z), pts: o.points.map((p) => [Number(p[0]), Number(p[1])]) };
  });
  const n = S[0].pts.length;
  S.forEach((s, k) => { if (s.pts.length !== n) throw new Error(`${what}: every station needs the same point count (stations[0] has ${n}, stations[${k}] has ${s.pts.length})`); });
  S.sort((a, b) => a.z - b.z);
  for (let k = 1; k < S.length; k++) if (S[k].z === S[k - 1].z) throw new Error(`${what}: two stations share z ${S[k].z}`);
  return S;
}
/** The outline at any z (linear between stations; clamped at the ends). */
function outlineAt(S, z) {
  if (z <= S[0].z) return S[0].pts;
  if (z >= S[S.length - 1].z) return S[S.length - 1].pts;
  let k = 0;
  while (S[k + 1].z < z) k++;
  const t = (z - S[k].z) / (S[k + 1].z - S[k].z);
  return S[k].pts.map((p, j) => lerp2(p, S[k + 1].pts[j], t));
}
/** Miter offset of an open 2D polyline by d to its outward side (sgn = +1: left of travel). */
function offsetLine(P, d, sgn, closed = false) {
  const N = P.length, out = [];
  const nrm = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); return l < 1e-12 ? null : [(-dy / l) * sgn, (dx / l) * sgn]; };
  for (let i = 0; i < N; i++) {
    const a = closed ? P[(i + N - 1) % N] : P[i - 1], c = closed ? P[(i + 1) % N] : P[i + 1];
    let n0 = a ? nrm(a, P[i]) : null, n1 = c ? nrm(P[i], c) : null;
    n0 ??= n1; n1 ??= n0;
    if (!n0) { out.push(P[i].slice()); continue; }
    const s = 1 + n0[0] * n1[0] + n0[1] * n1[1];
    let mx = s > 1e-6 ? (n0[0] + n1[0]) / s : n0[0], my = s > 1e-6 ? (n0[1] + n1[1]) / s : n0[1];
    const ml = Math.hypot(mx, my);
    if (ml > 3) { mx *= 3 / ml; my *= 3 / ml; }
    out.push([P[i][0] + mx * d, P[i][1] + my * d]);
  }
  return out;
}
/** Points of a polyline re-placed at arc positions clamped to [s0, s1] (same count; ends may collapse). */
function trimLine(P, a, b) {
  const s = [0];
  for (let i = 1; i < P.length; i++) s.push(s[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  const L = s[s.length - 1], s0 = Math.min(a, L / 2 - 1e-6), s1 = Math.max(L - b, L / 2 + 1e-6);
  const at = (q) => { let i = 0; while (i < P.length - 2 && s[i + 1] < q) i++; const seg = s[i + 1] - s[i]; return lerp2(P[i], P[i + 1], seg > 1e-12 ? (q - s[i]) / seg : 0); };
  return P.map((_, i) => at(Math.min(Math.max(s[i], s0), s1)));
}

/**
 * Panels over a station body -> a Mesh. S: readStations result; spec: the panel list + part-level defaults.
 * mirror: the outlines are +x halves (facet half:true).
 */
export function shellPanels(S, list, base, ctx, mirror = true) {
  const n = S[0].pts.length;
  const H = Math.max(...S.flatMap((s) => s.pts.map((p) => p[1]))) - Math.min(...S.flatMap((s) => s.pts.map((p) => p[1])));
  const W = 2 * Math.max(...S.flatMap((s) => s.pts.map((p) => Math.abs(p[0]))));
  const size = Math.max(Math.min(H, W), 1e-6);
  const onAxis = (j) => S.every((s) => Math.abs(s.pts[j][0]) < 1e-9);
  // which side is out: the full mirrored ring of the largest station, counter-clockwise or not
  let big = S[0];
  for (const s of S) if (Math.abs(area2(s.pts)) > Math.abs(area2(big.pts))) big = s;
  const ring = mirror ? [...big.pts, ...big.pts.slice().reverse().map(([x, y]) => [-x, y])] : big.pts;
  const ccw = area2(ring) > 0;
  const sgn = ccw ? -1 : 1; // outward = right of travel on a counter-clockwise loop, left on a clockwise one
  const m = new Mesh();
  if (!Array.isArray(list) || !list.length) throw new Error('shell needs panels:[{z?:[z0,z1], strip?:[j0,j1], gap?, t?, inset?, chamfer?, color?}] (one or more)');
  list.forEach((p0, pi) => {
    if (!p0 || typeof p0 !== 'object') throw new Error(`shell panels[${pi}] must be an object {z?:[z0,z1], strip?:[j0,j1], gap?, t?, inset?, chamfer?, color?}`);
    const p = { ...base, ...p0 };
    const where = `panels[${pi}]`;
    const zr = p.z ?? [S[0].z, S[S.length - 1].z];
    if (!Array.isArray(zr) || zr.length !== 2 || !zr.every(fin)) throw new Error(`shell ${where}.z must be [z0, z1] (where along the body the panel runs)`);
    const st = p.strip ?? [0, n - 1];
    if (!Array.isArray(st) || st.length !== 2 || !st.every((v) => Number.isInteger(Number(v)) && v >= 0 && v < n)) throw new Error(`shell ${where}.strip must be [j0, j1]: outline point indices 0..${n - 1}`);
    let [j0, j1] = [Math.min(st[0], st[1]), Math.max(st[0], st[1])];
    if (j0 === j1) throw new Error(`shell ${where}.strip needs two different points (got [${j0}, ${j1}])`);
    const gap = num(p.gap ?? size * 0.015, 1, `${where}.gap`), t = num(p.t ?? size * 0.035, 1, `${where}.t`);
    const inset = num(p.inset ?? size * 0.02, 1, `${where}.inset`), ch = Math.min(num(p.chamfer ?? t * 0.6, 1, `${where}.chamfer`), t * 3);
    if (t <= 0) throw new Error(`shell ${where}.t (thickness) must be > 0`);
    if (gap < 0 || inset < 0 || ch < 0) throw new Error(`shell ${where}: gap, inset and chamfer must be >= 0`);
    const za = Math.max(Math.min(zr[0], zr[1]), S[0].z), zb = Math.min(Math.max(zr[0], zr[1]), S[S.length - 1].z);
    if (zb - za < 1e-9) throw new Error(`shell ${where}.z [${zr}] lies outside the body (stations run z ${S[0].z}..${S[S.length - 1].z})`);
    // the z ends are open (inset) unless they sit on the body's own end
    const openA = za > S[0].z + 1e-9, openB = zb < S[S.length - 1].z - 1e-9;
    const zi = [za + (openA ? inset : 0), zb - (openB ? inset : 0)];
    const zo = [zi[0] + (openA ? ch : 0), zi[1] - (openB ? ch : 0)];
    if (zo[1] - zo[0] < 1e-9) throw new Error(`shell ${where}: the panel is shorter than its inset + chamfer (${(zb - za).toFixed(4)} long); make z wider or inset / chamfer smaller`);
    // rake:[a, b]: each end leans along z by a (z0 end) / b (z1 end) from the body's top to its bottom
    const rk = p.rake === undefined ? [0, 0] : Array.isArray(p.rake) ? p.rake : [p.rake, p.rake];
    if (rk.length !== 2 || !rk.every(fin)) throw new Error(`shell ${where}.rake must be [a, b] (how far each panel end leans along z from the body's top to its bottom) or one number for both`);
    const rka = num(rk[0], 1, `${where}.rake`), rkb = num(rk[1], 1, `${where}.rake`);
    const yTop = Math.max(...S.flatMap((s) => s.pts.map((q) => q[1]))), lean = (y) => (yTop - y) / Math.max(H, 1e-9);
    const lo = Math.max(zo[0], zo[0] + rka), hi = Math.min(zo[1], zo[1] + rkb);
    const inner = S.filter((s) => s.z > lo + 1e-9 && s.z < hi - 1e-9).map((s) => s.z);
    const zsI = [{ z: zi[0], r: rka }, ...inner.map((z) => ({ z })), { z: zi[1], r: rkb }], zsO = [{ z: zo[0], r: rka }, ...inner.map((z) => ({ z })), { z: zo[1], r: rkb }];
    // the strip as an open polyline (or a closed ring), crossing the centre line where it starts / ends on it
    const wrapA = mirror && j0 === 0 && onAxis(0), wrapB = mirror && j1 === n - 1 && onAxis(n - 1);
    const closed = wrapA && wrapB;
    const lineOf = (pts) => {
      const P = pts.slice(j0, j1 + 1);
      if (!mirror) return P;
      const mir = (q) => q.map(([x, y]) => [-x, y]);
      if (closed) return [...P.slice(0, -1), ...mir(P.slice(1).reverse()).slice(0, -1)];
      if (wrapA) return [...mir(P.slice(1).reverse()), ...P];
      if (wrapB) return [...P, ...mir(P.slice(0, -1).reverse())];
      return P;
    };
    // the offset lines need the whole outline for their end normals: offset the full half (mirrored) then cut
    const fullLine = (pts) => (mirror ? [...pts.slice().reverse().map(([x, y]) => [-x, y]).slice(0, -1), ...pts, ...pts.slice(0, -1).reverse().map(([x, y]) => [-x, y]).slice(1)] : pts);
    const sides = closed || wrapA || wrapB || !mirror ? [1] : [1, -1];
    const tex = ctx.tex(p.texture ?? p.color ?? '#c8ccd0'), rim = ctx.tex(p.side ?? p.texture ?? p.color ?? '#c8ccd0');
    for (const sx of sides) {
      const build = (zs, d, trim) => zs.map(({ z, r }) => {
        const L0 = lineAt(z, d, trim);
        if (!r) return L0;
        // a raked end: every point at its own z, leaning with its height
        return L0.map((q, i) => { const zz = z + r * lean(q[1]); return lineAt(zz, d, trim)[i]; });
      });
      const lineAt = (z, d, trim) => {
        const pts = outlineAt(S, z);
        let L;
        if (closed) L = offsetLine(lineOf(pts), d, sgn, true);
        else {
          // offset the strip together with its neighbours on the body (correct end normals), then keep the strip
          const F = fullLine(pts), off = offsetLine(F, d, sgn);
          const pre = mirror ? n - 1 : 0; // index of point 0 in the full line
          const idx = (j) => pre + j;
          const P = off.slice(idx(j0), idx(j1) + 1);
          // an open end follows its own segment's normal (a miter with the next body facet overshoots at sharp corners)
          const B = F.slice(idx(j0), idx(j1) + 1);
          const segN = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [(-dy / l) * sgn, (dx / l) * sgn]; };
          if (!wrapA && B.length > 1) { const nn = segN(B[0], B[1]); P[0] = [B[0][0] + nn[0] * d, B[0][1] + nn[1] * d]; }
          if (!wrapB && B.length > 1) { const k = B.length - 1, nn = segN(B[k - 1], B[k]); P[k] = [B[k][0] + nn[0] * d, B[k][1] + nn[1] * d]; }
          const mirL = (q) => q.map(([x, y]) => [-x, y]);
          if (wrapA) L = [...mirL(P.slice(1).reverse()), ...P];
          else if (wrapB) L = [...P, ...mirL(P.slice(0, -1).reverse())];
          else L = P;
          L = trimLine(L, trim, trim);
        }
        return L.map(([x, y]) => [x * sx, y, z]);
      };
      const I = build(zsI, gap, inset), O = build(zsO, gap + t, inset + ch);
      const K = I.length, M = I[0].length;
      const flip = sx < 0;
      const q = (A, B, C, D, out) => face(m, out.rim ? rim : tex, flip ? [D, C, B, A] : [A, B, C, D], out.n, p.hard !== false);
      const segs = closed ? M : M - 1;
      for (let k = 0; k + 1 < K; k++) for (let i = 0; i < segs; i++) {
        const i1 = (i + 1) % M;
        // outward hint: from the body centre line through the quad
        const c = [O[k][i], O[k][i1], O[k + 1][i1], O[k + 1][i]].reduce(add, [0, 0, 0]).map((v) => v / 4);
        const outN = norm([c[0], c[1] - (S[0].pts[0][1] + S[0].pts[n - 1][1]) / 2, 0]);
        q(O[k][i], O[k][i1], O[k + 1][i1], O[k + 1][i], { n: outN });
        q(I[k + 1][i], I[k + 1][i1], I[k][i1], I[k][i], { n: outN.map((v) => -v), rim: true });
      }
      // rims along the open outline ends (every station segment), then the z-end rims
      if (!closed) for (const [i, dir] of [[0, -1], [M - 1, 1]]) for (let k = 0; k + 1 < K; k++) {
        const e = sub(I[k][i], I[k][i + (dir < 0 ? 1 : -1)]);
        q(I[k][i], I[k + 1][i], O[k + 1][i], O[k][i], { n: norm(e), rim: true });
      }
      for (const [k, dz] of [[0, -1], [K - 1, 1]]) for (let i = 0; i < segs; i++) {
        const i1 = (i + 1) % M;
        q(I[k][i], I[k][i1], O[k][i1], O[k][i], { n: [0, 0, dz], rim: true });
      }
    }
  });
  return m;
}

// ---------- station smoothing (facet and shell: smooth, sharp) ----------
const cr = (p0, p1, p2, p3, t) => {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
};
/** Catmull-Rom through values (open run), n extra values per span; breaks = indices that stay corners. */
function crRun(V, n, breaks = new Set(), get = (v) => v, make = (x) => x) {
  if (n <= 0 || V.length < 2) return V.slice();
  const out = [];
  for (let i = 0; i + 1 < V.length; i++) {
    const a = V[i], b = V[i + 1];
    const p = breaks.has(i) || i === 0 ? a : V[i - 1], q = breaks.has(i + 1) || i + 2 >= V.length ? b : V[i + 2];
    out.push(a);
    for (let k = 1; k <= n; k++) {
      const t = k / (n + 1), A = get(a), B = get(b), Pp = get(p), Q = get(q);
      out.push(make(A.map((_, d) => cr(Pp[d], A[d], B[d], Q[d], t)), a, b, t));
    }
  }
  out.push(V[V.length - 1]);
  return out;
}
/**
 * Smoothed stations: smooth = n (n new stations between each pair, and n new points between outline
 * points) or {along, around}; Catmull-Rom curves through the given ones. sharp:[j..] outline points stay
 * corners (feature lines along the body); a station with sharp:true stays a corner along it (a step).
 * -> {stations, map(j) -> the new index of outline point j}.
 */
export function smoothStations(list, smooth, sharp, mirror = true) {
  const sm = typeof smooth === 'object' && smooth !== null ? smooth : { along: smooth, around: smooth };
  const along = Math.round(Number(sm.along ?? 0)), around = Math.round(Number(sm.around ?? 0));
  if (![along, around].every((v) => Number.isInteger(v) && v >= 0 && v <= 8)) throw new Error('smooth must be 0..8 (new stations and points between each given pair) or {along, around}');
  const sh = new Set(Array.isArray(sharp) ? sharp.map(Number) : []);
  const S = list.map((s) => (Array.isArray(s) ? { z: s[0], points: s[1] } : s));
  // around: each outline (open, from the top centre to the bottom centre; mirrored neighbours past an on-axis end)
  const n = S[0].points.length;
  const onAxis = (j) => S.every((s) => Math.abs(Number(s.points[j][0])) < 1e-9);
  const ar = S.map((s) => {
    if (around <= 0) return s;
    let P = s.points.map((p) => [Number(p[0]), Number(p[1])]);
    // extend with mirror points so the curve meets the centre line square (no kink across it)
    const pre = mirror && onAxis(0) && n > 1 ? [[-P[1][0], P[1][1]]] : [];
    const post = mirror && onAxis(n - 1) && n > 1 ? [[-P[n - 2][0], P[n - 2][1]]] : [];
    const E = [...pre, ...P, ...post], off = pre.length;
    const brk = new Set([...sh].map((j) => j + off));
    const R = crRun(E, around, brk);
    const keep = R.slice(off * (around + 1), R.length - post.length * (around + 1));
    return { ...s, points: keep };
  });
  const map = (j) => j * (around + 1);
  if (along <= 0) return { stations: ar, map };
  const sorted = ar.slice().sort((a, b) => Number(a.z) - Number(b.z));
  const brk = new Set(sorted.map((s, i) => (s.sharp ? i : -1)).filter((i) => i >= 0));
  const flat = (s) => [Number(s.z), ...s.points.flatMap((p) => [Number(p[0]), Number(p[1])])];
  const unflat = (v, a) => ({ z: v[0], points: Array.from({ length: (v.length - 1) / 2 }, (_, j) => [v[1 + 2 * j], v[2 + 2 * j]]), ...(a.color !== undefined ? { color: a.color } : {}) });
  const out = crRun(sorted, along, brk, flat, unflat);
  // keep z strictly increasing (a spline may overshoot near uneven spacing)
  for (let i = 1; i < out.length; i++) if (!(out[i].z > out[i - 1].z)) out[i] = { ...out[i], z: out[i - 1].z + 1e-6 };
  return { stations: out, map };
}

/** shell builder: panels over the given stations (the body itself is not built: give it as a facet part). */
export function shell(a, ctx) {
  const { stations, map } = smoothed(a);
  const S = readStations(stations, 'shell');
  const base = { hard: a.hard };
  for (const k of ['gap', 't', 'inset', 'chamfer', 'color', 'side', 'texture']) if (a[k] !== undefined) base[k] = a[k];
  return shellPanels(S, remapStrips(a.panels ?? [{}], map), base, ctx, a.half !== false);
}
// default (no stations): a 1 m block body (as facet), so every builder builds with no options
const DEF_STATIONS = [{ z: -16, points: [[0, 16], [12, 12], [16, 0], [12, -4], [0, -4]] }, { z: 16, points: [[0, 10], [8, 8], [12, 0], [8, -4], [0, -4]] }];
function smoothed(a0) {
  const a = a0.stations === undefined ? { ...a0, stations: DEF_STATIONS } : a0;
  if ((a.smooth === undefined || a.smooth === null || a.smooth === 0) && a.sharp === undefined) return { stations: a.stations, map: (j) => j };
  if (!Array.isArray(a.stations) || a.stations.length < 2) return { stations: a.stations, map: (j) => j }; // the reader names the fix
  return smoothStations(a.stations, a.smooth ?? 0, a.sharp, a.half !== false);
}
const remapStrips = (list, map) => (Array.isArray(list) ? list.map((p) => (p && typeof p === 'object' && Array.isArray(p.strip) ? { ...p, strip: p.strip.map((j) => map(Number(j))) } : p)) : list);
/**
 * facet with the W3 options: smooth / sharp (smoothed stations; strips in panels, plates and shells keep
 * pointing at the given outline points) and shells (panels built with the body).
 */
export function facetPlus(a, ctx, facet) {
  const { stations, map } = smoothed(a);
  const b = stations === a.stations ? a : { ...a, stations, panels: remapStrips(a.panels, map), plates: remapStrips(a.plates, map) };
  const m = facet(b, ctx);
  if (a.shells !== undefined && a.shells !== null && a.frame === undefined) m.add(shellPanels(readStations(stations, 'facet'), remapStrips(a.shells, map), { hard: a.hard }, ctx, a.half !== false));
  return m;
}
