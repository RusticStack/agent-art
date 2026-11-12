// Place parts (P1): terrace (a level of a place: a solid body with an edge treatment) and fence (posts with rails,
// slats or panels along a path, timber or metal). Internal units (32 per metre in both styles), like src/arch and
// src/ground; every solid is closed and wound outward.
import { Mesh } from '../model/mesh.js';
import { UPM as U, numL, count, oneOf, ccw, layeredSolid, beamBox, walkRects, finish, m3 } from '../arch/geom.js';
import { insets, stripBox, chamBand } from '../ground/geom.js';
import { check } from '../arch/parts.js';
import { area2 } from '../poly2d.js';

export const PLACE_COLORS = { top: '#d9d4c8', side: '#bdb6a8', edge: '#9a948a', timber: '#a8794f', metal: '#c9ced4', mark: '#f2f2f2' };
const r3 = (v) => Math.round(v * 1000) / 1000;

/** A plan outline [[x, z], ..] (internal units) from points, or a w x d rectangle; CCW. */
export function outlineOf(a, type, dw = 4 * U, dd = 4 * U) {
  if (a.points !== undefined) {
    if (!Array.isArray(a.points) || a.points.length < 3) throw new Error(`${type}: points must be an outline [[x,z], ..] of 3+ points`);
    const P = a.points.map((p, i) => {
      if (!Array.isArray(p) || p.length < 2 || !p.every((x) => Number.isFinite(Number(x)))) throw new Error(`${type}: points[${i}] must be [x, z] numbers`);
      return [Number(p[0]), Number(p[p.length === 3 ? 2 : 1])];
    });
    if (Math.abs(area2(P)) < 1e-6) throw new Error(`${type}: the points have no area (all on one line)`);
    return ccw(P);
  }
  const w = numL(a.w, dw, 'w', { gt: 0 }), d = numL(a.d, dd, 'd', { gt: 0 });
  return ccw([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]);
}
/**
 * A solid over a plan outline from y0 to y1 with its top rim chamfered by c (falls back to square when the outline is
 * too thin for it). -> the top loops (the cap outline).
 */
export function chamferSlab(m, loop, y0, y1, c, top, side) {
  const IN = insets([loop]);
  c = Math.min(c, (y1 - y0) * 0.45, 0.45 * IN.mi);
  const T = c > 1e-4 ? IN.at(c) : null;
  if (T && T.ok && T.loops.length === 1 && T.loops[0].length === loop.length) {
    layeredSolid(m, [{ y: y1, loops: T.loops, tex: side }, { y: y1 - c, loops: [loop], tex: side }, { y: y0, loops: [loop] }], { top, bottom: side });
    return T.loops;
  }
  layeredSolid(m, [{ y: y1, loops: [loop], tex: side }, { y: y0, loops: [loop] }], { top, bottom: side });
  return [loop];
}
/** Intervals [s0, s1] of an edge a -> b left after cutting the openings [[x, z, w], ..] that lie on it. */
function edgeRuns(a, b, openings, near) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (L < 1e-6) return [];
  const dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L, cut = [];
  for (const o of openings) {
    const s = (o[0] - a[0]) * dx + (o[1] - a[1]) * dz, off = Math.abs((o[0] - a[0]) * dz - (o[1] - a[1]) * dx);
    if (off < near && s > -o[2] / 2 && s < L + o[2] / 2) cut.push([s - o[2] / 2, s + o[2] / 2]);
  }
  cut.sort((p, q) => p[0] - q[0]);
  const runs = [];
  let s = 0;
  for (const [c0, c1] of cut) { if (c0 > s) runs.push([s, Math.min(c0, L)]); s = Math.max(s, c1); }
  if (s < L) runs.push([s, L]);
  return runs.filter(([p, q]) => q - p > 0.02 * U).map(([p, q]) => [[a[0] + dx * p, a[1] + dz * p], [a[0] + dx * q, a[1] + dz * q]]);
}

/**
 * terrace {points | w + d, h?:0.6 (top above the part origin), edge?:bevel|kerb|clad|coping|none, bevel?, kerb_h?:0.12,
 * kerb_w?:0.25, clad_w?:0.16 (board width), clad_t?:0.03, openings?:[[x, z, w], ..] (gaps in the kerb / coping where a
 * ramp or stair arrives), walkable?:true, color? (top), side_color?, edge_color?}
 */
export function terrace(a, ctx) {
  const notes = check(a, 'terrace');
  const loop = outlineOf(a, 'terrace');
  const h = numL(a.h, 0.6 * U, 'h', { gt: 0 });
  const edge = oneOf(a.edge, 'bevel', ['bevel', 'kerb', 'clad', 'coping', 'none'], 'edge');
  const top = ctx.tex(a.color ?? PLACE_COLORS.top), side = ctx.tex(a.side_color ?? a.color ?? PLACE_COLORS.side), et = ctx.tex(a.edge_color ?? PLACE_COLORS.edge);
  const openings = Array.isArray(a.openings) ? a.openings.map((o, i) => {
    if (!Array.isArray(o) || o.length !== 3 || !o.every((x) => Number.isFinite(Number(x)))) throw new Error(`terrace openings[${i}] must be [x, z, w] (where a ramp or stair meets the edge, and its width)`);
    return o.map(Number);
  }) : [];
  const m = new Mesh();
  const bev = numL(a.bevel, edge === 'bevel' ? 0.04 * U : 0.008 * U, 'bevel', { min: 0 });
  chamferSlab(m, loop, 0, h, bev, top, side);
  const extra = {};
  if (edge === 'kerb' || edge === 'coping') {
    const kh = numL(a.kerb_h, edge === 'kerb' ? 0.12 * U : 0.04 * U, 'kerb_h', { gt: 0 }), kw = numL(a.kerb_w, edge === 'kerb' ? 0.25 * U : 0.32 * U, 'kerb_w', { gt: 0.02 * U });
    const IN = insets([loop]), o0 = edge === 'kerb' ? 0 : -0.03 * U, o1 = o0 + kw;
    const yb = edge === 'kerb' ? h - 0.002 * U : h - 0.02 * U, yt = h + kh, ch = Math.min(0.012 * U, kh * 0.3, kw * 0.25);
    const A = IN.at(o0), B = IN.at(o1);
    let n = 0;
    if (!(o1 < 0.97 * IN.mi) || !A.ok || !B.ok || A.loops[0].length !== loop.length || B.loops[0].length !== loop.length) {
      notes.push(`${edge}: ${m3(kw)} m does not fit inside this outline; left out`);
    } else {
      const O = A.loops[0], I = B.loops[0], N = loop.length;
      const fr = loop.map((p, i) => edgeRuns(p, loop[(i + 1) % N], openings, 0.8 * U).map(([s0, s1]) => {
        const q = loop[(i + 1) % N], L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, t = (s) => Math.hypot(s[0] - p[0], s[1] - p[1]) / L;
        return [t(s0), t(s1)];
      }));
      const start = fr.findIndex((r) => !r.length || r[0][0] > 1e-6);
      if (start < 0) { if (chamBand(m, IN, [loop], o0, o1, yb, yt, et, ch)) n++; }
      else {
        // runs: unbroken stretches of the band between openings, mitred at the outline's corners
        const lerp = (P, i, t) => { const p = P[i], q = P[(i + 1) % N]; return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]; };
        let out = [], inn = [];
        const close = () => { if (out.length >= 2 && chamferSlab(m, ccw([...out, ...inn.slice().reverse()]), yb, yt, ch, et, et)) n++; out = []; inn = []; };
        for (let k = 0; k < N; k++) {
          const i = (start + k) % N;
          for (const [t0, t1] of fr[i]) {
            if (t0 > 1e-6) { close(); out.push(lerp(O, i, t0)); inn.push(lerp(I, i, t0)); } else if (!out.length) { out.push(O[i]); inn.push(I[i]); }
            out.push(lerp(O, i, t1)); inn.push(lerp(I, i, t1));
            if (t1 < 1 - 1e-6) close();
          }
        }
        close();
      }
    }
    extra[edge] = { h_m: m3(kh), w_m: m3(kw), pieces: n, openings: openings.length };
  } else if (edge === 'clad') {
    const bw = numL(a.clad_w, 0.16 * U, 'clad_w', { gt: 0.02 * U }), bt = numL(a.clad_t, 0.03 * U, 'clad_t', { gt: 0.003 * U }), gap = Math.min(0.012 * U, bw * 0.15);
    let n = 0;
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i], q = loop[(i + 1) % loop.length], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < bw * 0.5) continue;
      const k = Math.max(1, Math.round(len / bw)), dx = (q[0] - p[0]) / len, dz = (q[1] - p[1]) / len, ox = dz * bt * 0.5, oz = -dx * bt * 0.5;
      for (let j = 0; j < k; j++) {
        const s0 = (len * j) / k + gap / 2, s1 = (len * (j + 1)) / k - gap / 2, cx = p[0] + ox, cz = p[1] + oz;
        const A = [cx + dx * s0, cz + dz * s0], B = [cx + dx * s1, cz + dz * s1];
        // a board: stripBox lies along A -> B; its width is the thickness, standing from the foot to under the top rim
        if (stripBox(m, et, A, B, bt, 0, h - Math.min(bev, h * 0.3), Math.min(0.004 * U, bt * 0.3))) n++;
      }
    }
    extra.clad = { boards: n, board_w_m: m3(bw) };
  }
  if (a.walkable !== false) m.markers = walkRects([loop], h + (edge === 'kerb' ? 0 : 0), { margin: 0.25 * U, room: 'terrace' });
  const xs = loop.map((p) => p[0]), zs = loop.map((p) => p[1]);
  m.bodyStats = { kind: 'terrace', size_m: [m3(Math.max(...xs) - Math.min(...xs)), m3(Math.max(...zs) - Math.min(...zs))], h_m: m3(h), area_m2: r3(Math.abs(area2(loop)) / (U * U)), edge, ...extra, walk_areas: m.markers?.length ?? 0, triangles: m.triangles };
  return finish(m, notes);
}

/** A path option -> 3D points (plan [x, z] points stand at y 0). */
function path3(v, type) {
  if (!Array.isArray(v) || v.length < 2) throw new Error(`${type}: path must be [[x,y,z], ..] or [[x,z], ..] with 2+ points`);
  return v.map((p, i) => {
    if (!Array.isArray(p) || (p.length !== 2 && p.length !== 3) || !p.every((x) => Number.isFinite(Number(x)))) throw new Error(`${type}: path[${i}] must be [x, y, z] or [x, z] numbers`);
    return p.length === 3 ? p.map(Number) : [Number(p[0]), 0, Number(p[1])];
  });
}
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * fence {path, closed?, h?:1.05, style?:rails|slats|panel, kind?:timber|metal, post_every?:1.5, post_w?, rails? (count),
 * rail_w?, slat_w?:0.09, gap?:0.03, slat_t?:0.025, color?, post_color?}: posts at every path point and every post_every
 * between; a handrail on top; rails (horizontal bars), slats (vertical boards) or a solid panel between the posts. A
 * sloped path (y changing) gives a raked fence (ramps, stairs).
 */
export function fence(a, ctx) {
  const notes = check(a, 'fence');
  const P0 = path3(a.path ?? [[0, 0, 0], [3 * U, 0, 0]], 'fence'), closed = !!a.closed;
  const P = closed ? [...P0, P0[0]] : P0;
  const style = oneOf(a.style, 'rails', ['rails', 'slats', 'panel'], 'style'), mat = oneOf(a.kind, 'timber', ['timber', 'metal'], 'kind');
  const metal = mat === 'metal';
  const h = numL(a.h, 1.05 * U, 'h', { gt: 0.2 * U }), every = numL(a.post_every, 1.5 * U, 'post_every', { gt: 0.2 * U });
  const pw = numL(a.post_w, (metal ? 0.05 : 0.09) * U, 'post_w', { gt: 0.005 * U }), rw = numL(a.rail_w, (metal ? 0.035 : 0.05) * U, 'rail_w', { gt: 0.005 * U });
  const nr = count(a.rails, metal ? 3 : 2, 0, 12, 'rails');
  const sw = numL(a.slat_w, 0.09 * U, 'slat_w', { gt: 0.01 * U }), gap = numL(a.gap, 0.03 * U, 'gap', { min: 0 }), st = numL(a.slat_t, 0.025 * U, 'slat_t', { gt: 0.003 * U });
  const tex = ctx.tex(a.color ?? (metal ? PLACE_COLORS.metal : PLACE_COLORS.timber)), ptex = ctx.tex(a.post_color ?? a.color ?? (metal ? PLACE_COLORS.metal : PLACE_COLORS.timber));
  const m = new Mesh(), up = (p, y) => [p[0], p[1] + y, p[2]];
  let posts = 0, members = 0, bays = 0, length = 0;
  for (let i = 1; i < P.length; i++) {
    const a0 = P[i - 1], b0 = P[i], L = Math.hypot(b0[0] - a0[0], b0[2] - a0[2]);
    if (L < 1e-6) continue;
    length += L;
    const nb = Math.max(1, Math.ceil(L / every - 1e-9)), d = [(b0[0] - a0[0]) / L, 0, (b0[2] - a0[2]) / L];
    // rails run the whole segment (one member each, no end caps meeting at the posts); posts and slats per bay
    const lo = 0.08 * U, hi = h - rw;
    beamBox(m, tex, up(a0, h - rw * 0.5), up(b0, h - rw * 0.5), rw * (metal ? 1 : 1.8), rw); members++;
    if (style === 'rails') for (let r = 1; r <= nr; r++) { const y = lo + ((hi - lo) * (nr + 1 - r)) / (nr + 1); beamBox(m, tex, up(a0, y), up(b0, y), rw * 0.8, rw * 0.8); members++; }
    else if (style === 'panel') { beamBox(m, tex, up(a0, (lo + hi) / 2), up(b0, (lo + hi) / 2), st, hi - lo); members++; }
    else for (const y of [lo + rw, hi - rw * 0.5]) { beamBox(m, tex, up(a0, y), up(b0, y), rw * 0.6, rw * 0.7); members++; }
    for (let k = 0; k < nb; k++) {
      const A = lerp3(a0, b0, k / nb), B = lerp3(a0, b0, (k + 1) / nb);
      beamBox(m, ptex, A, up(A, h), pw, pw, d); posts++;
      bays++;
      if (style === 'slats') {
        // slats stand between the two thin rails, evenly in the bay clear of the posts
        const bl = Math.hypot(B[0] - A[0], B[2] - A[2]) - pw, n = Math.max(1, Math.floor((bl + gap) / (sw + gap)));
        const used = n * sw + (n - 1) * gap;
        for (let j = 0; j < n; j++) {
          const t = (pw / 2 + (bl - used) / 2 + j * (sw + gap) + sw / 2) / (bl + pw), C = lerp3(A, B, t);
          beamBox(m, tex, up(C, lo), up(C, hi), st, sw, d); members++;
        }
      }
    }
    if (i === P.length - 1 && !closed) { beamBox(m, ptex, b0, up(b0, h), pw, pw, d); posts++; }
  }
  m.bodyStats = { kind: 'fence', style, material: mat, length_m: m3(length), h_m: m3(h), posts, bays, members, triangles: m.triangles };
  return finish(m, notes);
}
