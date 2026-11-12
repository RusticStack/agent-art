// Elevations on plan lines (B1): the shared machinery of building facades and room walls. An elevation is a list of
// ordinary blueprint paths (stamps, repeat, bevel, round, steps, pocket, decals: the W3c format) drawn flat: u = metres
// along a chain of plan edges from its LEFT end as seen from the side the elevation faces, v = metres up from the base,
// depth = metres off the line toward the facing side (+ = proud, - = into the wall). The chain is cut into its straight
// segments; each path is clipped to the segments it spans and built with build_layers' own code (layerParts /
// lineParts, front view), then turned and moved onto its segment. Cuts that pass right through a plate become holes
// (no boolean); other cuts stay booleans.
import { normBlueprint, normPath, layerParts, lineParts, inside, area2 } from '../model/blueprint.js';

export const r4 = (v) => Math.round(v * 1e4) / 1e4;
const D = Math.PI / 180;
const mul3 = (A, B) => A.map((row) => [0, 1, 2].map((j) => row[0] * B[0][j] + row[1] * B[1][j] + row[2] * B[2][j]));
const app3 = (M, p) => [0, 1, 2].map((i) => M[i][0] * p[0] + M[i][1] * p[1] + M[i][2] * p[2]);
/** R = Rz * Ry * Rx (the part rotate convention: fixed axes X, then Y, then Z; degrees). */
export function rotM(r = [0, 0, 0]) {
  const [a, b, c] = r.map((v) => (Number(v) || 0) * D);
  const Rx = [[1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]];
  const Ry = [[Math.cos(b), 0, Math.sin(b)], [0, 1, 0], [-Math.sin(b), 0, Math.cos(b)]];
  const Rz = [[Math.cos(c), -Math.sin(c), 0], [Math.sin(c), Math.cos(c), 0], [0, 0, 1]];
  return mul3(Rz, mul3(Ry, Rx));
}
/** Euler [x, y, z] degrees of a rotation matrix in the same convention. */
export function eulerOf(M) {
  const s = Math.max(-1, Math.min(1, -M[2][0])), b = Math.asin(s);
  let a, c;
  if (Math.abs(M[2][0]) < 0.999999) { a = Math.atan2(M[2][1], M[2][2]); c = Math.atan2(M[1][0], M[0][0]); } else { c = 0; a = Math.atan2(-M[1][2], M[1][1]); }
  return [a, b, c].map((v) => Math.round((v / D) * 1e6) / 1e6 + 0);
}
/** A part moved into place: turned by yaw degrees about +y (local +z -> [sin yaw, cos yaw]), then moved by T. */
export function placePart(p, yaw, T) {
  if (p.array || p.turn || p.cell) throw new Error(`part "${p.id ?? p.type}": array / turn / cell cannot be placed on a plan line; give plain at / rotate`); // a pivot is local: it turns with the part (T1)
  const W = rotM([0, yaw, 0]), at = app3(W, p.at ?? [0, 0, 0]);
  const out = { ...p, at: [r4(at[0] + T[0]), r4(at[1] + T[1]), r4(at[2] + T[2])] };
  const rot = eulerOf(mul3(W, rotM(p.rotate ?? [0, 0, 0])));
  if (rot.some((v) => Math.abs(v) > 1e-6)) out.rotate = rot; else delete out.rotate;
  return out;
}
/** Yaw (degrees) that turns local +z toward the direction [dx, dz]. */
export const yawToward = (dx, dz) => Math.atan2(dx, dz) / D;

/** Clip a closed loop to lo <= u <= hi. */
export function clipU(P, lo, hi) {
  const half = (Q, keep, cut) => {
    const out = [];
    for (let i = 0; i < Q.length; i++) {
      const a = Q[i], b = Q[(i + 1) % Q.length], ia = keep(a[0]), ib = keep(b[0]);
      if (ia) out.push(a);
      if (ia !== ib) { const t = (cut - a[0]) / (b[0] - a[0]); out.push([cut, a[1] + (b[1] - a[1]) * t]); }
    }
    return out;
  };
  return half(half(P, (u) => u >= lo - 1e-12, lo), (u) => u <= hi + 1e-12, hi);
}
const bbox = (P) => { const u = P.map((p) => p[0]), v = P.map((p) => p[1]); return [Math.min(...u), Math.min(...v), Math.max(...u), Math.max(...v)]; };
const segDist = (p, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1e-12, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2)); return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t); };
export const edgeDist = (p, P) => P.reduce((m, a, i) => Math.min(m, segDist(p, a, P[(i + 1) % P.length])), Infinity);

/**
 * A chain of plan edges as straight segments facing one side of an outline.
 * pts: the outline [[x,z],..] (closed); edges: [i0, i1] (edge i = point i -> point i+1, wraps; default all);
 * facing: "out" (away from the outline: facades) or "in" (into it: room walls).
 * -> {segs:[{A, B, d, n, s0, s1, yaw}], length, closed}
 */
export function chainOf(pts, { edges, facing = 'out' } = {}) {
  const n = pts.length;
  let Q, closed = false;
  if (!edges) { Q = [...pts, pts[0]]; closed = true; } else {
    const [i0, i1] = edges.map((e) => ((Math.round(e) % n) + n) % n);
    Q = [pts[i0]];
    for (let i = i0; ; i = (i + 1) % n) { Q.push(pts[(i + 1) % n]); if (i === i1) break; }
    if (Q.length === n + 1 && i1 === (i0 + n - 1) % n) closed = true;
  }
  // which way: the left normal [-dz, dx] of the first segment must face the asked side
  const a = Q[0], b = Q[1], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const probe = [m[0] - ((b[1] - a[1]) / L) * 0.01, m[1] + ((b[0] - a[0]) / L) * 0.01], into = inside(probe, pts);
  if ((facing === 'out') === into) Q = Q.reverse();
  const segs = [];
  let s = 0;
  for (let i = 0; i + 1 < Q.length; i++) {
    const A = Q[i], B = Q[i + 1], len = Math.hypot(B[0] - A[0], B[1] - A[1]);
    if (len < 1e-6) continue;
    const d = [(B[0] - A[0]) / len, (B[1] - A[1]) / len];
    segs.push({ A, B, d, n: [-d[1], d[0]], s0: s, s1: s + len, yaw: Math.atan2(-d[1], d[0]) / D });
    s += len;
  }
  // ext0 / ext1: a wall behind the line must run on past this end to close its corner (the probe just past the end,
  // behind the line, lies inside a building / outside a room)
  for (const g of segs) {
    const pr = (P, k) => [P[0] + g.d[0] * 0.01 * k - g.n[0] * 0.005, P[1] + g.d[1] * 0.01 * k - g.n[1] * 0.005];
    g.ext0 = inside(pr(g.A, -1), pts) === (facing === 'out');
    g.ext1 = inside(pr(g.B, 1), pts) === (facing === 'out');
  }
  return { segs, length: s, closed };
}
/** World [x, y, z] of an elevation point (u, v, depth) on a chain. */
export function chainPoint(ch, u, v, w = 0, base = 0) {
  const g = ch.segs.find((q) => u <= q.s1 + 1e-9) ?? ch.segs[ch.segs.length - 1];
  const t = u - g.s0;
  return [g.A[0] + g.d[0] * t + g.n[0] * w, base + v, g.A[1] + g.d[1] * t + g.n[1] * w];
}

/** Turn cuts that pass right through plates (inside the outline, depth covering) into holes; -> the paths left. */
function holesFromCuts(P) {
  const out = P.map((p) => ({ ...p, holes: [...p.holes] })), drop = new Set(), made = [];
  for (const c of out.filter((p) => p.op === 'cut' && !p.revolve)) {
    const cb = bbox(c.pts);
    const targets = out.filter((q) => q.op === 'add' && !q.revolve && (q.layer < c.layer || (q.layer === c.layer && q.k < c.k)) && q.depth[0] < c.depth[1] && c.depth[0] < q.depth[1] && (() => { const b = bbox(q.pts); return b[0] < cb[2] && cb[0] < b[2] && b[1] < cb[3] && cb[1] < b[3]; })());
    if (!targets.length) continue;
    const through = (q) => c.depth[0] <= q.depth[0] + 1e-9 && c.depth[1] >= q.depth[1] - 1e-9 && c.pts.every((p) => inside(p, q.pts) && edgeDist(p, q.pts) > 0.004) && !q.holes.some((h) => h.some((p) => inside(p, c.pts)) || c.pts.some((p) => inside(p, h)));
    if (!targets.every(through)) continue;
    for (const q of targets) q.holes.push(c.pts);
    drop.add(c);
    made.push({ cut: c, targets });
  }
  return { paths: out.filter((p) => !drop.has(p)), made };
}

/**
 * Parts of an elevation on a chain.
 * o = {id (prefix), paths (raw elevation paths), stamps?, materials?, chain, base?:y, depth?:[d0,d1] (default for paths
 *      without one), extra?:(seg, k) => [raw paths for this segment only, chain u], glass?:{depth:[d0,d1], material} (a pane in
 *      every opening a cut makes through a plate of `glass_on` ids), glass_on?:(id) => bool, per_storey?:{n, h}}
 * -> {parts, counts:{paths, segments, holes, booleans, decals}, notes}
 */
export function elevationParts(o) {
  const { id, chain, base = 0 } = o, mats = o.materials ?? null, notes = [];
  const defDepth = o.depth ?? [0, 0.06];
  const raw = (o.paths ?? []).map((p) => (p && typeof p === 'object' && p.depth === undefined && !p.revolve ? { ...p, depth: defDepth } : p)).map((p) => (p && typeof p === 'object' && p.both !== undefined ? (({ both, ...q }) => (both ? { ...q, mirror: true } : q))(p) : p));
  let P = raw.length ? normBlueprint({ units: 'm', views: { front: { paths: raw } }, stamps: o.stamps, materials: mats }).views.front : [];
  // T1 (B3): mirror / both = the same path on the wall's other face too (depth reflected through the wall's middle; wall_t)
  if (P.some((p) => p.mirror)) { const t = o.wall_t ?? 0; P = P.flatMap((p) => (!p.mirror ? [p] : p.op === 'cut' && p.depth[0] <= -t + 1e-9 && p.depth[1] >= -1e-9 ? [{ ...p, mirror: false }] : [{ ...p, mirror: false }, { ...p, id: `${p.id}_in`, mirror: false, depth: [-t - p.depth[1], -t - p.depth[0]], k: (p.k ?? 0) + 0.5 }])); } // a cut through the whole wall is already on both faces
  if (o.per_storey && o.per_storey.n > 1) { // the drawing of one storey, repeated up the tier
    const { n, h } = o.per_storey, out = [];
    for (let f = 0; f < n; f++) for (const p of P) out.push({ ...p, id: f ? `${p.id}_f${f}` : p.id, pts: p.pts.map(([u, v]) => [u, v + f * h]), holes: p.holes.map((H) => H.map(([u, v]) => [u, v + f * h])), k: p.k + f * 1e4 });
    P = out;
  }
  const parts = [], counts = { paths: P.length, segments: chain.segs.length, holes: 0, booleans: 0, decals: 0 };
  const named = new Set(), groups = Object.fromEntries(Object.entries(o.groups ?? {}).map(([g, G]) => [`${id}_${g}`, G])); // group pivots: [u, v, depth] on the elevation
  const spans = new Map(P.map((p) => { const b = bbox(p.pts); return [p, chain.segs.filter((g) => b[2] > g.s0 + 1e-6 && b[0] < g.s1 - 1e-6).length]; }));
  chain.segs.forEach((g, k) => {
    let sub = [];
    for (const p of P) {
      const b = bbox(p.pts);
      if (b[2] <= g.s0 + 1e-6 || b[0] >= g.s1 - 1e-6) continue;
      const grp = p.group ? `${id}_${p.group}` : null; // T1 (B6): groups stay: one named node per group (doors, shutters, hatches move)
      if (p.revolve) { const cu = (b[0] + b[2]) / 2; if (cu >= g.s0 && cu < g.s1) sub.push({ ...p, group: grp }); continue; }
      if (b[0] >= g.s0 - 1e-6 && b[2] <= g.s1 + 1e-6) { sub.push({ ...p, group: grp }); continue; }
      const pts = clipU(p.pts, g.s0, g.s1);
      if (pts.length < 3 || Math.abs(area2(pts)) < 1e-8) continue;
      const holes = p.holes.map((h) => clipU(h, g.s0, g.s1)).filter((h) => h.length >= 3 && Math.abs(area2(h)) > 1e-8);
      sub.push({ ...p, id: spans.get(p) > 1 ? `${p.id}_s${k}` : p.id, pts, holes, group: grp });
    }
    if (o.extra) sub.push(...o.extra(g, k).map((p, i) => { const q = normPath(p, 'front', i); return { ...q, group: q.group ? `${id}_${q.group}` : null, k: -1000 + i }; }));
    if (!sub.length) return;
    sub.sort((a, b) => a.layer - b.layer || a.k - b.k);
    const hc = holesFromCuts(sub);
    sub = hc.paths;
    counts.holes += hc.made.length;
    if (o.glass) for (const { cut, targets } of hc.made) if (targets.some((q) => (o.glass_on ? o.glass_on(q.id) : true))) sub.push({ ...normPath({ id: `${cut.id}_glass`, pts: cut.pts, depth: o.glass.depth, material: o.glass.material ?? 'glass' }, 'front', 0), k: 1e6 });
    const NN = { views: { front: sub }, materials: mats, groups };
    const lp = layerParts(NN, 'front', mats, named);
    counts.booleans += lp.counts.cutters;
    let made = lp.parts;
    if (sub.some((p) => p.op === 'line' || p.op === 'decal')) { const ln = lineParts(NN, 'front', { materials: mats }); made = made.concat(ln.parts); counts.decals += ln.count; }
    const ren = (s) => (typeof s === 'string' && s.startsWith('front_') ? `${id}_${s.slice(6)}` : s);
    const T = [g.A[0] - g.d[0] * g.s0, base, g.A[1] - g.d[1] * g.s0];
    for (const q of made) {
      const r = { ...q, ...(q.id ? { id: ren(q.id) } : {}), ...(q.target ? { target: ren(q.target) } : {}) };
      if (!q.parent || !String(q.parent).startsWith(`${id}_`)) delete r.parent;
      if (!q.name || !String(q.name).startsWith(`${id}_`)) delete r.name;
      if (Array.isArray(r.pivot)) r.pivot = r.pivot.map((v, i) => r4(v - (q.at?.[i] ?? 0))); // the group pivot is drawn in elevation metres; parts pivot about local points
      const placed = placePart(r, g.yaw, T);
      parts.push(g.arc ? { ...placed, arc_wrap: { c: g.arc.c.map(r4), from: g.arc.from.map(r4), dir: g.arc.dir.map(r4), step: r4(g.arc.step) } } : placed); // T3 (B5): bent along the arc
    }
  });
  return { parts, counts, notes };
}
