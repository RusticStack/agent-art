// Overlays (grime, moss, blood, wear): decal shells with their own UV set, incl. CTM overlay
// tilesets (moved from model3d.js).
import { hash3 } from '../util.js';
import { cellIndex, ctmTileFor, tileUV } from '../ctm.js';
import { sub, cross, dot, len } from './math.js';
import { Mesh } from './mesh.js';
import { tileBasis } from './faces.js';
import { curTexelScale } from './style.js';

// ---------- overlays (grime, moss, blood, wear): decal shells with their own UV set ----------
const OV_WHERE = ['all', 'bottom', 'top', 'corners', 'edges'];
function normOverlay(o) {
  const s = typeof o === 'string' ? { texture: o } : { ...o };
  if (!s.texture) throw new Error('overlay needs texture: <canvas> (e.g. grime, moss, blood)');
  s.where = [].concat(s.where ?? 'all');
  for (const w of s.where) if (!OV_WHERE.includes(w)) throw new Error(`overlay where must be ${OV_WHERE.join('|')}`);
  s.map = s.map ?? 'world';
  if (!['world', 'face', 'piece', 'surface'].includes(s.map)) throw new Error('overlay map must be world|face|piece|surface');
  return s;
}
const nk = (n) => n.map((v) => Math.round(v * 1000)).join(',');
/** Smooth value noise (0..1) at a world position, period ~cell px. */
function vnoise(p, cell, seed) {
  const x = p[0] / cell, y = p[1] / cell, z = p[2] / cell;
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), fx = x - xi, fy = y - yi, fz = z - zi;
  const h = (a, b, c) => hash3(a * 73856093 ^ c * 83492791, b, seed);
  const s = (t) => t * t * (3 - 2 * t);
  const l = (a, b, t) => a + (b - a) * s(t);
  return l(l(l(h(xi, yi, zi), h(xi + 1, yi, zi), fx), l(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), fx), fy), l(l(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), fx), l(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), fx), fy), fz);
}
function applyOverlays(mesh, ctx) {
  const targets = mesh.faces.filter(({ f }) => f.ov && f.ov.length);
  if (!targets.length) return 0;
  const ts = curTexelScale(); // texels per model unit (smooth: texel_density / 32)
  // continuous surfaces (same plane) give the extents for bottom/top/corner/edge gradients
  const planes = new Map(), pieces = new Map();
  const pkey = (g, f) => { const p = [g.pos[f.v * 3], g.pos[f.v * 3 + 1], g.pos[f.v * 3 + 2]]; return `${nk(f.n)}|${Math.round(dot(p, f.n) * 100)}`; };
  for (const { g, f } of mesh.faces) {
    const { t, b } = tileBasis(f.n), k = pkey(g, f);
    let e = planes.get(k);
    if (!e) planes.set(k, (e = { s0: Infinity, s1: -Infinity, q0: Infinity, q1: -Infinity }));
    let pc = f.pid !== undefined ? pieces.get(f.pid) : null;
    if (f.pid !== undefined && !pc) pieces.set(f.pid, (pc = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
    for (let v = f.v; v < f.v + f.vc; v++) {
      const p = [g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]], s = dot(p, t), q = -dot(p, b);
      e.s0 = Math.min(e.s0, s); e.s1 = Math.max(e.s1, s); e.q0 = Math.min(e.q0, q); e.q1 = Math.max(e.q1, q);
      if (pc) for (let i = 0; i < 3; i++) { pc.min[i] = Math.min(pc.min[i], p[i]); pc.max[i] = Math.max(pc.max[i], p[i]); }
    }
  }
  const out = new Mesh();
  const ctmOv = [];
  let shells = 0;
  // faces pressed against an opposite face of a touching piece (wall ends in a run) are hidden
  const byPlane = new Map();
  for (const it of mesh.faces) { const k = pkey(it.g, it.f); if (!byPlane.has(k)) byPlane.set(k, []); byPlane.get(k).push(it); }
  const hidden = (g, f) => {
    const p0 = [g.pos[f.v * 3], g.pos[f.v * 3 + 1], g.pos[f.v * 3 + 2]];
    const opp = byPlane.get(`${nk(f.n.map((v) => -v))}|${Math.round(-dot(p0, f.n) * 100)}`);
    if (!opp) return false;
    const { t, b } = tileBasis(f.n), c = [0, 0];
    for (let v = f.v; v < f.v + f.vc; v++) { const p = [g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]]; c[0] += dot(p, t) / f.vc; c[1] += dot(p, b) / f.vc; }
    return opp.some(({ g: g2, f: f2 }) => {
      for (let i = f2.i; i < f2.i + f2.ic; i += 3) {
        const P = [0, 1, 2].map((k) => { const v = g2.idx[i + k], p = [g2.pos[v * 3], g2.pos[v * 3 + 1], g2.pos[v * 3 + 2]]; return [dot(p, t), dot(p, b)]; });
        const d = [0, 1, 2].map((k) => { const A = P[k], B = P[(k + 1) % 3]; return (B[0] - A[0]) * (c[1] - A[1]) - (B[1] - A[1]) * (c[0] - A[0]); });
        if ((d[0] >= -1e-6 && d[1] >= -1e-6 && d[2] >= -1e-6) || (d[0] <= 1e-6 && d[1] <= 1e-6 && d[2] <= 1e-6)) return true;
      }
      return false;
    });
  };
  for (const { g, f } of targets) {
    if (hidden(g, f)) continue;
    const { t, b } = tileBasis(f.n);
    const ext = planes.get(pkey(g, f));
    const fe = { s0: Infinity, s1: -Infinity, q0: Infinity, q1: -Infinity };
    for (let v = f.v; v < f.v + f.vc; v++) { const p = [g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]], s = dot(p, t), q = -dot(p, b); fe.s0 = Math.min(fe.s0, s); fe.s1 = Math.max(fe.s1, s); fe.q0 = Math.min(fe.q0, q); fe.q1 = Math.max(fe.q1, q); }
    for (const spec of f.ov) {
      const ot = ctx.tex(spec.texture);
      if (ot.ctm?.method === 'overlay') { ctmOv.push({ g, f, spec, ot }); continue; }
      const fall = Math.max(1, Number(spec.falloff ?? 24)), amount = Number(spec.amount ?? 1), jitter = Number(spec.jitter ?? 0.5), seed = Number(spec.seed ?? 1);
      // tessellation size: adaptive unless set (gradient need = falloff, plus face size); noise keeps
      // its own scale (noise:12 px). Uniform-strength triangles are never split (see split below).
      const faceSize = Math.max(fe.s1 - fe.s0, fe.q1 - fe.q0);
      const detail = spec.detail !== undefined ? Math.max(2, Number(spec.detail)) : Math.max(16, Math.min(64, Math.round(Math.max(fall, faceSize / 8))));
      const noiseCell = Math.max(6, Number(spec.noise ?? spec.detail ?? 12)), scl = Math.max(1e-3, Number(spec.scale ?? 1));
      const vertical = Math.abs(f.n[1]) < 0.7, up = f.n[1] > 0.7;
      // base strength (no noise): max of clamped linear ramps, so its maximum over a triangle sits on a vertex
      const weight0 = (p) => {
        const s = dot(p, t), q = -dot(p, b);
        let w = 0;
        for (const wh of spec.where) {
          if (wh === 'all') w = 1;
          else if (wh === 'bottom' && vertical) w = Math.max(w, 1 - (ext.q1 - q) / fall);
          else if (wh === 'top') w = Math.max(w, up ? 1 : vertical ? 1 - (q - ext.q0) / fall : 0);
          else if (wh === 'corners' && vertical) w = Math.max(w, 1 - Math.min(s - ext.s0, ext.s1 - s) / fall);
          else if (wh === 'edges') w = Math.max(w, 1 - Math.min(s - ext.s0, ext.s1 - s, q - ext.q0, ext.q1 - q) / fall);
        }
        return Math.max(0, Math.min(1, w)) * amount;
      };
      const weight = (p) => Math.max(0, Math.min(1, weight0(p) * (1 - jitter + 2 * jitter * vnoise(p, noiseCell, seed))));
      let box = fe;
      if (spec.map === 'surface') box = ext;
      else if (spec.map === 'piece' && pieces.has(f.pid)) {
        const pc = pieces.get(f.pid), cs = [];
        for (const x of [pc.min[0], pc.max[0]]) for (const y of [pc.min[1], pc.max[1]]) for (const z of [pc.min[2], pc.max[2]]) cs.push([dot([x, y, z], t), -dot([x, y, z], b)]);
        box = { s0: Math.min(...cs.map((c) => c[0])), s1: Math.max(...cs.map((c) => c[0])), q0: Math.min(...cs.map((c) => c[1])), q1: Math.max(...cs.map((c) => c[1])) };
      }
      const ouv = (p) => {
        const s = dot(p, t), q = -dot(p, b);
        if (spec.map === 'world') return [(s * ts) / (ot.width * scl), (q * ts) / (ot.height * scl)];
        return [(s - box.s0) / (box.s1 - box.s0 || 1), (q - box.q0) / (box.q1 - box.q0 || 1)];
      };
      const og = out.group(ot, true);
      const lift = Number(spec.lift ?? 0.25);
      const emit = (V) => {
        const al = V.map((v) => weight(v.p));
        if (Math.max(...al) < 0.2) return;
        const base = og.pos.length / 3;
        V.forEach((v, k) => {
          og.pos.push(v.p[0] + f.n[0] * lift, v.p[1] + f.n[1] * lift, v.p[2] + f.n[2] * lift);
          og.nrm.push(...f.n);
          og.uv.push(...ouv(v.p)); og.uv0.push(...v.uv); og.alpha.push(al[k]);
          (og.vnode || (og.vnode = [])).push(f.node ?? null);
        });
        og.idx.push(base, base + 1, base + 2);
      };
      const split = (V, depth) => {
        const w0 = V.map((v) => weight0(v.p));
        if (Math.max(...w0) <= 0) return; // nothing on this triangle (exact: see weight0)
        const e = [[0, 1], [1, 2], [2, 0]].map(([i, j]) => [i, j, len(sub(V[i].p, V[j].p))]).sort((x, y) => y[2] - x[2])[0];
        // uniform strength over the triangle ("all", fully covered, or flat amount < 1): no split, the
        // noise only varies at the corners. Checked at the vertices, edge midpoints and centroid.
        const mid = (A, B) => A.p.map((x, c) => (x + B.p[c]) / 2);
        const probes = [mid(V[0], V[1]), mid(V[1], V[2]), mid(V[2], V[0]), V[0].p.map((x, c) => (x + V[1].p[c] + V[2].p[c]) / 3)].map(weight0);
        const uniform = spec.where.includes('all') || [...w0.slice(1), ...probes].every((w) => Math.abs(w - w0[0]) < 1e-6);
        if (uniform || e[2] <= detail || depth > 10) return emit(V);
        const [i, j] = e, k = 3 - i - j;
        const M = { p: V[i].p.map((x, c) => (x + V[j].p[c]) / 2), uv: [(V[i].uv[0] + V[j].uv[0]) / 2, (V[i].uv[1] + V[j].uv[1]) / 2] };
        split([V[i], M, V[k]], depth + 1); split([M, V[j], V[k]], depth + 1);
      };
      for (let i = f.i; i < f.i + f.ic; i += 3) {
        const V = [0, 1, 2].map((k) => { const v = g.idx[i + k]; return { p: [g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]], uv: [g.uv[v * 2], g.uv[v * 2 + 1]] }; });
        // keep the source winding: the shell faces the same way as the face
        const c = cross(sub(V[1].p, V[0].p), sub(V[2].p, V[0].p));
        split(dot(c, f.n) >= 0 ? V : [V[0], V[2], V[1]], 0);
      }
      shells++;
    }
  }
  // CTM overlay tilesets: moss/blood/wax creeping in from neighbouring cells of another material
  if (ctmOv.length) {
    const byT = new Map();
    for (const it of ctmOv) { const T = it.ot.ctm.tile; if (!byT.has(T)) byT.set(T, []); byT.get(T).push(it); }
    const all = mesh.faces;
    for (const [T, items] of byT) {
      const Tw = T / ts; // world cell size (= T in pixel)
      const idx = cellIndex(all, Tw, () => '*');
      const has = (c, from) => c && c.frags.some((fr) => fr.f.tag === from || fr.f.mat === from || fr.g.tex.ctm?.base === from);
      for (const c of idx.list) for (const fr of c.frags) for (const it of items) {
        if (fr.f !== it.f || has(c, it.spec.from)) continue;
        const m = idx.mask(c, (o) => has(o, it.spec.from));
        if (!m) continue;
        const k = ctmTileFor(m, 'overlay'), P = c.plane, og = out.group(it.ot, true), base = og.pos.length / 3, lift = 0.25;
        const poly = fr.poly;
        poly.forEach(([s, q, u0, v0]) => {
          og.pos.push(P.t[0] * s - P.b[0] * q + P.n[0] * (P.off + lift), P.t[1] * s - P.b[1] * q + P.n[1] * (P.off + lift), P.t[2] * s - P.b[2] * q + P.n[2] * (P.off + lift));
          og.nrm.push(...P.n); og.uv.push(...tileUV(it.ot.ctm, it.ot, k, (s - c.cu * Tw) * ts, (q - c.cv * Tw) * ts)); og.uv0.push(u0, v0); og.alpha.push(1);
          (og.vnode || (og.vnode = [])).push(it.f.node ?? null);
        });
        for (let i = 1; i + 1 < poly.length; i++) {
          const A = poly[0], B = poly[i], C = poly[i + 1];
          // (s, q) is a left-handed frame on the face: counter-clockwise there = clockwise in world
          const ccw = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]) < 0;
          og.idx.push(base, base + (ccw ? i : i + 1), base + (ccw ? i + 1 : i));
        }
        shells++;
      }
    }
  }
  mesh.add(out);
  return shells;
}

export { normOverlay, applyOverlays };
