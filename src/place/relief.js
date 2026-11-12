// Ground relief and markings (P1): relief = a faceted surface over a plan outline whose height follows a drawn
// pattern (raked ridges in a direction, ridges following a guide path, rings round a point, tiles or panels with
// grooves, stepped bands in from the edge, lumpy noise), with raised inlays from drawn outlines; marking = crisp painted
// lines, dashes, rings, filled shapes and block text lying just above a surface (geometry, not a texture, so it stays
// sharp at any distance). Internal units; closed solids.
import { Mesh } from '../model/mesh.js';
import { UPM as U, numL, count, oneOf, ccw, cw, layeredSolid, finish, m3, walkRects } from '../arch/geom.js';
import { triangulateShape, area2, pointInPoly } from '../poly2d.js';
import { check } from '../arch/parts.js';
import { outlineOf, chamferSlab, PLACE_COLORS } from './parts.js';
import { strokeLine } from '../model/blueprint.js';
import { textPixels } from '../structures.js';
import { shadeHex } from '../ground/roles.js';
import { insets } from '../ground/geom.js';

export const RELIEF_PATTERNS = ['ridges', 'follow', 'rings', 'tiles', 'panels', 'steps', 'noise', 'flat'];
const D2R = Math.PI / 180;
const r3 = (v) => Math.round(v * 1000) / 1000;
/** Deterministic hash noise in -1..1 at a plan position (cell size s). */
function hashN(x, z, seed) {
  let h = (Math.round(x * 997) * 374761393 + Math.round(z * 991) * 668265263 + (seed | 0) * 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295 * 2 - 1;
}
/** Distance from p to an open polyline and the arc position there. */
function polyDist(p, G) {
  let best = Infinity, sAt = 0, acc = 0;
  for (let i = 1; i < G.length; i++) {
    const a = G[i - 1], b = G[i], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz, L = Math.sqrt(L2);
    const t = L2 > 1e-12 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2)) : 0;
    const d = Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t);
    if (d < best) { best = d; sAt = acc + L * t; }
    acc += L;
  }
  return { d: best, s: sAt };
}
/** Distance from p to a closed outline's edges. */
function loopDist(p, L) {
  let best = Infinity;
  for (let i = 0; i < L.length; i++) {
    const a = L[i], b = L[(i + 1) % L.length], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz;
    const t = L2 > 1e-12 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2)) : 0;
    best = Math.min(best, Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t));
  }
  return best;
}
/** Wave profile 0..1 at phase f (0..1 per pitch). */
const wave = (f, prof) => {
  f -= Math.floor(f);
  if (prof === 'round') return 0.5 - 0.5 * Math.cos(2 * Math.PI * f);
  if (prof === 'square') return f < 0.5 ? 1 : 0;
  return 1 - Math.abs(2 * f - 1); // tri: a sharp crest in the middle
};
/** Sutherland-Hodgman: subject (any simple loop) clipped by a convex CCW loop. */
function clipConvex(S, C) {
  let out = S;
  for (let i = 0; i < C.length && out.length; i++) {
    const a = C[i], b = C[(i + 1) % C.length], inp = out;
    const side = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    out = [];
    for (let j = 0; j < inp.length; j++) {
      const p = inp[j], q = inp[(j + 1) % inp.length], sp = side(p), sq = side(q);
      if (sp >= 0) out.push(p);
      if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    }
  }
  return out;
}
/** Sorted unique breakpoints of an axis range, with every period's own breakpoints and a max step between them. */
function axis(lo, hi, period, phases, maxStep) {
  const v = new Set([lo, hi]);
  if (period > 0) for (let k = Math.floor(lo / period) - 1; k * period <= hi + period; k++) for (const f of phases) { const x = k * period + f * period; if (x > lo && x < hi) v.add(x); }
  const s = [...v].sort((a, b) => a - b), out = [s[0]];
  for (let i = 1; i < s.length; i++) {
    const g = s[i] - s[i - 1];
    if (g < 1e-6) continue;
    const n = Math.ceil(g / maxStep - 1e-9);
    for (let j = 1; j <= n; j++) out.push(s[i - 1] + (g * j) / n);
  }
  return out;
}

/**
 * relief {points | w + d, pattern?:ridges|follow|rings|tiles|panels|steps|noise|flat, pitch?:0.5, depth?:0.05, angle?:0
 * (deg), profile?:tri|round|square, guide?:[[x,z],..] (follow), origin?:[x,z] (rings), tile?:0.6 | [w,d], joint?:0.012,
 * step? (facet size), jitter?:0.25, tilt?:[sx, sz] (rise per metre), thickness?:0.03, inlays?:[[[x,z],..],..], rise?:0.04,
 * seed?, color?, color2? (troughs / grooves), walkable?}
 */
export function relief(a, ctx) {
  const notes = check(a, 'relief');
  const loop = outlineOf(a, 'relief');
  const pattern = oneOf(a.pattern, 'ridges', RELIEF_PATTERNS, 'pattern');
  const prof = oneOf(a.profile, pattern === 'steps' ? 'square' : 'tri', ['tri', 'round', 'square'], 'profile');
  const pitch = numL(a.pitch, (pattern === 'steps' ? 0.6 : 0.5) * U, 'pitch', { gt: 0.02 * U });
  const depth = numL(a.depth, (pattern === 'tiles' || pattern === 'panels' ? 0.015 : 0.05) * U, 'depth', { min: 0 });
  const th = numL(a.thickness, 0.03 * U, 'thickness', { gt: 0 });
  const ang = Number(a.angle ?? 0) * D2R;
  if (!Number.isFinite(ang)) throw new Error('relief angle must be degrees');
  const jitter = a.jitter === undefined ? (pattern === 'tiles' || pattern === 'panels' || pattern === 'flat' ? 0 : 0.25) : Number(a.jitter);
  if (!(jitter >= 0 && jitter <= 1)) throw new Error('relief jitter must be 0..1 (share of depth as lumpy noise)');
  const seed = Number(a.seed ?? 1) | 0;
  const tile = a.tile === undefined ? [0.6 * U, 0.6 * U] : Array.isArray(a.tile) ? a.tile.map((x, i) => numL(x, 0, `tile[${i}]`, { gt: 0.02 * U })) : [numL(a.tile, 0, 'tile', { gt: 0.02 * U }), numL(a.tile, 0, 'tile', { gt: 0.02 * U })];
  const joint = numL(a.joint, 0.012 * U, 'joint', { gt: 0 });
  const tilt = Array.isArray(a.tilt) ? a.tilt.map(Number) : [0, 0];
  if (tilt.length !== 2 || !tilt.every(Number.isFinite) || tilt.some((t) => Math.abs(t) > 0.25)) throw new Error('relief tilt must be [sx, sz]: rise per metre along x and z, at most 0.25 (gently sloped)');
  let guide = null;
  if (pattern === 'follow') {
    if (!Array.isArray(a.guide) || a.guide.length < 2) throw new Error('relief pattern "follow" needs guide:[[x,z],..] (the line the ridges run parallel to)');
    guide = a.guide.map((p) => [Number(p[0]), Number(p[p.length === 3 ? 2 : 1])]);
  }
  const org = Array.isArray(a.origin) ? [Number(a.origin[0]), Number(a.origin[a.origin.length === 3 ? 2 : 1])] : (() => { let x = 0, z = 0; for (const p of loop) { x += p[0]; z += p[1]; } return [x / loop.length, z / loop.length]; })();
  const ca = Math.cos(ang), sa = Math.sin(ang);
  // frame: u along the ridges / tile rows, v across
  const toUV = (p) => [p[0] * ca + p[1] * sa, -p[0] * sa + p[1] * ca], toXZ = (q) => [q[0] * ca - q[1] * sa, q[0] * sa + q[1] * ca];
  // a groove: floor out to jw from the line, then a wall (panels: a 45 deg-ish chamfer; tiles: nearly vertical) up to the face
  const jw = joint / 2, cham = pattern === 'panels' ? Math.min(joint * 1.5, depth * 2) : Math.max(joint * 0.15, 0.001 * U);
  const groove = (x, T) => { const f = x - Math.floor(x / T) * T, d = Math.min(f, T - f); return d <= jw ? 0 : d < jw + cham ? (d - jw) / cham : 1; };
  const nLev = pattern === 'steps' ? count(a.levels, 3, 1, 12, 'levels') : 1;
  const H = (x, z) => {
    let h;
    if (pattern === 'ridges') h = wave(toUV([x, z])[1] / pitch, prof);
    else if (pattern === 'follow') h = wave(polyDist([x, z], guide).d / pitch, prof);
    else if (pattern === 'rings') h = wave(Math.hypot(x - org[0], z - org[1]) / pitch, prof);
    else if (pattern === 'tiles' || pattern === 'panels') { const q = toUV([x, z]); h = Math.min(groove(q[0], tile[0]), groove(q[1], tile[1])); }
    else if (pattern === 'steps') h = Math.min(1, Math.floor(loopDist([x, z], loop) / pitch) / nLev); // terraces stepping up toward the middle
    else if (pattern === 'noise') h = 0.5;
    else h = 0;
    const n = jitter ? jitter * hashN(x / U, z / U, seed) * 0.5 : 0;
    return th + depth * (h + n) + tilt[0] * x + tilt[1] * z;
  };
  if (pattern === 'steps' && prof === 'square') return terraceSteps(a, ctx, loop, { pitch, depth, th, nLev, notes, tilt }); // T3 (P11)
  // sample grid: rectilinear in the (u, v) frame for straight patterns, with the pattern's breakpoints on the grid
  const step =numL(a.step, Math.min(pitch / (prof === 'round' ? 4 : 2), 0.35 * U), 'step', { gt: 0.01 * U });
  const UV = loop.map(toUV), u0 = Math.min(...UV.map((q) => q[0])), u1 = Math.max(...UV.map((q) => q[0])), v0 = Math.min(...UV.map((q) => q[1])), v1 = Math.max(...UV.map((q) => q[1]));
  let us, vs;
  const coarse = Math.max(step, pattern === 'ridges' ? Math.min(pitch * 1.5, 0.5 * U) : step);
  if (pattern === 'ridges') { us = axis(u0, u1, 0, [], coarse); vs = axis(v0, v1, pitch, prof === 'square' ? [0, 0.5] : [0, 0.5], step); }
  else if (pattern === 'tiles' || pattern === 'panels') { const ph = (T) => [-jw / T, jw / T, (jw + cham) / T, 1 - (jw + cham) / T]; us = axis(u0, u1, tile[0], ph(tile[0]), Math.max(step, tile[0] / 2)); vs = axis(v0, v1, tile[1], ph(tile[1]), Math.max(step, tile[1] / 2)); }
  else { us = axis(u0, u1, 0, [], step); vs = axis(v0, v1, 0, [], step); }
  const cells = (us.length - 1) * (vs.length - 1);
  if (cells > 250000) throw new Error(`relief: ${cells} facets cells is too many (the area is large for this pitch / step). Fix: a larger step or pitch, or split the outline`);
  const top = ctx.tex(a.color ?? PLACE_COLORS.top), low = ctx.tex(a.color2 ?? shadeHex(a.color ?? PLACE_COLORS.top, pattern === 'tiles' || pattern === 'panels' ? 0.62 : 0.86)), side = ctx.tex(a.color2 ?? a.color ?? PLACE_COLORS.side);
  const m = new Mesh(), tris = [];
  const vx = (q) => { const p = toXZ(q); return [p[0], H(p[0], p[1]), p[1]]; };
  const xzLoop = loop;
  for (let i = 0; i + 1 < us.length; i++) for (let j = 0; j + 1 < vs.length; j++) {
    const C = [[us[i], vs[j]], [us[i + 1], vs[j]], [us[i + 1], vs[j + 1]], [us[i], vs[j + 1]]];
    const W = C.map(toXZ);
    const inAll = W.every((p) => pointInPoly(xzLoop, p[0], p[1]));
    const bx0 = Math.min(...W.map((p) => p[0])), bx1 = Math.max(...W.map((p) => p[0])), bz0 = Math.min(...W.map((p) => p[1])), bz1 = Math.max(...W.map((p) => p[1]));
    const vIn = xzLoop.some((p) => p[0] > bx0 && p[0] < bx1 && p[1] > bz0 && p[1] < bz1);
    if (inAll && !vIn) {
      // a cell split along the diagonal that keeps the ridge crest an edge
      const P = C.map(vx);
      tris.push([P[0], P[1], P[2]], [P[0], P[2], P[3]]);
      continue;
    }
    const Wc = area2(W) < 0 ? W.slice().reverse() : W;
    const piece = clipConvex(xzLoop, Wc).filter((p, k, L) => { const q = L[(k + L.length - 1) % L.length]; return L.length < 2 || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });
    if (piece.length < 3 || Math.abs(area2(piece)) < 1e-6) continue;
    const t = triangulateShape({ outer: ccw(piece), holes: [] });
    for (const [x, y, z] of t.tris) { const p = [t.pts[x], t.pts[y], t.pts[z]].map((q) => [q[0], H(q[0], q[1]), q[1]]); tris.push(p); }
  }
  // faces: flat-shaded facets, the low ones (troughs, grooves) in the second tone
  const mid = th + depth * 0.45;
  const edges = new Map(), key = (p) => `${Math.round(p[0] * 512)},${Math.round(p[2] * 512)}`;
  for (const T of tris) {
    const n = [(T[1][1] - T[0][1]) * (T[2][2] - T[0][2]) - (T[1][2] - T[0][2]) * (T[2][1] - T[0][1]), (T[1][2] - T[0][2]) * (T[2][0] - T[0][0]) - (T[1][0] - T[0][0]) * (T[2][2] - T[0][2]), (T[1][0] - T[0][0]) * (T[2][1] - T[0][1]) - (T[1][1] - T[0][1]) * (T[2][0] - T[0][0])];
    const l = Math.hypot(...n);
    if (l < 1e-10) continue;
    const up = n[1] < 0 ? n.map((x) => -x / l) : n.map((x) => x / l);
    const yAvg = (T[0][1] + T[1][1] + T[2][1]) / 3 - tilt[0] * ((T[0][0] + T[1][0] + T[2][0]) / 3) - tilt[1] * ((T[0][2] + T[1][2] + T[2][2]) / 3);
    m.face(depth > 0 && yAvg < mid ? low : top, T, up, [[0, 0], [0, 0], [0, 0]], up, 1);
    for (let k = 0; k < 3; k++) { const p = T[k], q = T[(k + 1) % 3], ka = key(p), kb = key(q), e = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`; const r = edges.get(e); if (r) r.n++; else edges.set(e, { n: 1, p, q, c: [(T[0][0] + T[1][0] + T[2][0]) / 3, (T[0][2] + T[1][2] + T[2][2]) / 3] }); }
  }
  // skirt: every boundary edge of the surface down to y = 0 (exactly matching the facets: no crack), then the bottom
  const rim = [];
  for (const e of edges.values()) {
    if (e.n !== 1) continue;
    const { p, q } = e, mx = (p[0] + q[0]) / 2 - e.c[0], mz = (p[2] + q[2]) / 2 - e.c[1];
    m.face(side, [p, q, [q[0], 0, q[2]], [p[0], 0, p[2]]], [mx, 0, mz], [[0, 0], [0, 0], [0, 0], [0, 0]], [mx, 0, mz], 1);
    rim.push([p[0], p[2]], [q[0], q[2]]);
  }
  // the bottom: the outline with every rim point on its edges, so the skirt's foot meets it edge for edge
  const bottom = [];
  for (let i = 0; i < loop.length; i++) {
    const a0 = loop[i], b0 = loop[(i + 1) % loop.length], dx = b0[0] - a0[0], dz = b0[1] - a0[1], L2 = dx * dx + dz * dz;
    const on = new Map();
    for (const r of rim) {
      const t = L2 > 1e-12 ? ((r[0] - a0[0]) * dx + (r[1] - a0[1]) * dz) / L2 : 0;
      if (t <= 1e-9 || t >= 1 - 1e-9) continue;
      if (Math.hypot(a0[0] + dx * t - r[0], a0[1] + dz * t - r[1]) < 1e-4 * U) on.set(Math.round(t * 1e7), r);
    }
    bottom.push(a0, ...[...on.entries()].sort((x, y) => x[0] - y[0]).map(([, r]) => r));
  }
  const bt = triangulateShape({ outer: bottom, holes: [] });
  if (bt.tris.length) m.polygon(side, bt.pts.map((p) => [p[0], 0, p[1]]), [0, -1, 0], bt.pts.map(() => [0, 0]), bt.tris, 1);
  // raised inlays: chamfered blocks from drawn outlines, standing on the base
  const rise = numL(a.rise, 0.04 * U, 'rise', { gt: 0 });
  let inl = 0;
  for (const [i, L] of (Array.isArray(a.inlays) ? a.inlays : []).entries()) {
    const Q = outlineOf({ points: L }, `relief inlays[${i}]`);
    chamferSlab(m, Q, th * 0.5, th + depth + rise, Math.min(rise * 0.4, 0.01 * U), ctx.tex(a.inlay_color ?? a.color ?? PLACE_COLORS.top), side);
    inl++;
  }
  if (a.walkable !== false) m.markers = walkRects([loop], th + depth * 0.5, { margin: 0.25 * U, room: 'relief' });
  m.bodyStats = { kind: 'relief', pattern, pitch_m: m3(pitch), depth_m: m3(depth), facets: tris.length, inlays: inl, area_m2: r3(Math.abs(area2(loop)) / (U * U)), triangles: m.triangles };
  return finish(m, notes);
}

/**
 * T3 (P11): square steps as true terraces. Each step is the outline pulled in by k x pitch (mitred offsets, so the risers
 * follow the drawn edge exactly: straight, vertical, no grid jag), stacked as chamfered slabs. A step whose inset no
 * longer fits ends the stack (noted). tilt and jitter do not apply to steps.
 */
function terraceSteps(a, ctx, loop, { pitch, depth, th, nLev, notes, tilt }) {
  const IN = insets([loop]), m = new Mesh();
  const top = ctx.tex(a.color ?? PLACE_COLORS.top), side = ctx.tex(a.color2 ?? a.color ?? PLACE_COLORS.side);
  const rise = depth / nLev, ch = Math.min(rise * 0.3, 0.006 * U, pitch * 0.2);
  if (tilt[0] || tilt[1]) notes.push('steps: tilt does not apply to square steps (each step is level)');
  let y0 = 0, made = 0, risers = 0;
  for (let k = 0; k <= nLev; k++) {
    const d = k * pitch, y1 = th + rise * k;
    const L = k === 0 ? { ok: true, loops: [loop] } : d < 0.97 * IN.mi ? IN.at(d) : { ok: false };
    if (!L.ok || !L.loops?.length || L.loops[0].length < 3 || Math.abs(area2(L.loops[0])) < 1e-4) { notes.push(`steps: ${nLev - k + 1} inner step(s) do not fit this outline at pitch ${m3(pitch)} m; left out`); break; }
    chamferSlab(m, ccw(L.loops[0]), y0, y1, k === 0 ? Math.min(ch, th * 0.3) : ch, top, side);
    risers += L.loops[0].length; made++;
    y0 = y1 - 0.002 * U; // each step stands on the one below (a sliver of overlap: no crack)
  }
  if (a.walkable !== false) m.markers = walkRects([loop], th + depth * 0.5, { margin: 0.25 * U, room: 'relief' });
  m.bodyStats = { kind: 'relief', pattern: 'steps', pitch_m: m3(pitch), depth_m: m3(depth), steps: made, risers, area_m2: r3(Math.abs(area2(loop)) / (U * U)), triangles: m.triangles };
  return finish(m, notes);
}

/** A thin painted slab over plan loops (outer CCW, holes CW) between y0 and y1. */
function paint(m, tex, loops, y0, y1) {
  if (loops[0].length < 3 || Math.abs(area2(loops[0])) < 1e-6) return false;
  layeredSolid(m, [{ y: y1, loops, tex }, { y: y0, loops }], { top: tex, bottom: tex });
  return true;
}
/** Runs of an open polyline cut into dashes [on, off] (arc length). */
function dashes(P, on, off) {
  const out = [];
  let cur = [P[0]], s = 0, inOn = true, left = on;
  for (let i = 1; i < P.length; i++) {
    let a = P[i - 1];
    const b = P[i];
    let L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    while (L > 1e-9) {
      const d = Math.min(L, left), t = d / L, p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (inOn) cur.push(p);
      left -= d; L -= d; s += d; a = p;
      if (left <= 1e-9) { if (inOn && cur.length > 1) out.push(cur); inOn = !inOn; left = inOn ? on : off; cur = [p]; }
    }
  }
  if (inOn && cur.length > 1) out.push(cur);
  return out;
}

/**
 * marking {path + w?:0.12 (a painted line; dash?:[on, off]) | points (a filled shape; holes?) | r + w (a ring; arc?:[a0,a1]
 * deg) | text + size?:0.6 (block letters, rot? deg), lift?:0.004, t?:0.003, color?}: crisp paint as thin geometry, the top
 * lift above the part origin.
 */
export function marking(a, ctx) {
  const notes = check(a, 'marking');
  const lift = numL(a.lift, 0.004 * U, 'lift', { gt: 0 }), t = Math.min(lift, numL(a.t, 0.003 * U, 't', { gt: 0 }));
  const y1 = lift, y0 = lift - t, tex = ctx.tex(a.color ?? PLACE_COLORS.mark), m = new Mesh();
  let pieces = 0, what;
  const xz = (p) => [Number(p[0]), Number(p[p.length === 3 ? 2 : 1])];
  if (a.text !== undefined) {
    what = 'text';
    const size = numL(a.size, 0.6 * U, 'size', { gt: 0.01 * U });
    const G = textPixels(String(a.text), '5x7', 1), px = size / 7, W = G.w * px, Hh = G.h * px;
    const rows = Array.from({ length: G.h }, (_, y) => Array.from({ length: G.w }, (_, x) => G.at(x, y)));
    const rot = Number(a.rot ?? 0) * D2R, c = Math.cos(rot), s = Math.sin(rot);
    const R = (x, z) => [x * c - z * s, x * s + z * c];
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length;) {
        if (!row[x]) { x++; continue; }
        let e = x; while (e < row.length && row[e]) e++;
        const g = px * 0.02, x0 = x * px - W / 2 + g, x1 = e * px - W / 2 - g, z0 = y * px - Hh / 2 + g, z1 = (y + 1) * px - Hh / 2 - g; // a hair apart: no shared edges
        if (paint(m, tex, [ccw([R(x0, z0), R(x1, z0), R(x1, z1), R(x0, z1)])], y0, y1)) pieces++;
        x = e;
      }
    });
  } else if (a.points !== undefined) {
    what = 'shape';
    const outer = outlineOf(a, 'marking'), holes = (Array.isArray(a.holes) ? a.holes : []).map((h) => cw(h.map(xz)));
    if (paint(m, tex, [outer, ...holes], y0, y1)) pieces++;
  } else if (a.r !== undefined) {
    what = 'ring';
    const r = numL(a.r, 0, 'r', { gt: 0 }), w = numL(a.w, 0.12 * U, 'w', { gt: 0, max: r * 1.999 });
    const arc = Array.isArray(a.arc) ? a.arc.map(Number) : [0, 360], full = arc[1] - arc[0] >= 360 - 1e-9;
    const n = Math.max(12, Math.min(160, Math.ceil(((arc[1] - arc[0]) / 360) * (r / U) * 24)));
    const ring = (rr) => Array.from({ length: full ? n : n + 1 }, (_, k) => { const t2 = (arc[0] + ((arc[1] - arc[0]) * k) / n) * D2R; return [Math.cos(t2) * rr, Math.sin(t2) * rr]; });
    if (full) { if (paint(m, tex, [ccw(ring(r + w / 2)), cw(ring(r - w / 2))], y0, y1)) pieces++; }
    else { const o = ring(r + w / 2), ii = ring(r - w / 2).reverse(); if (paint(m, tex, [ccw([...o, ...ii])], y0, y1)) pieces++; }
  } else {
    what = 'line';
    if (!Array.isArray(a.path) || a.path.length < 2) throw new Error('marking needs path:[[x,z],..] (+ w, dash), points (a filled shape), r + w (a ring) or text');
    const P = a.path.map(xz), w = numL(a.w, 0.12 * U, 'w', { gt: 0 });
    const runs = Array.isArray(a.dash) ? dashes(P, numL(a.dash[0], 0, 'dash[0]', { gt: 0 }), numL(a.dash[1], 0, 'dash[1]', { gt: 0 })) : [P];
    for (const R of runs) if (paint(m, tex, [ccw(strokeLine(R, w))], y0, y1)) pieces++;
  }
  m.bodyStats = { kind: 'marking', what, pieces, lift_m: m3(lift), triangles: m.triangles };
  return finish(m, notes);
}
