// Seeing a place (package E0): named shots, fog, a camera-following sky and a scale figure for `art_model preview`.
// One module decides every camera, so the software rasterizer (renderPlaceSoftware) and the three.js preview
// (src/preview3/model.js) show the same shots. All lengths in here are internal px of the model (the unit the
// meshes are in; 32 px = 1 m for smooth models and the pixel default, `scale` px per m otherwise): the op boundary
// has already turned metres into px for smooth models (src/model/style.js), and replies turn them back.
//
//   shots   "eye" (1.7 m above a walkable surface, aimed at the mass centre and the tallest structure), "plan"
//           (orthographic top-down with a scale bar and a north arrow), "aerial" (three-quarter view framing the
//           whole footprint), "walk" (eye-level frames along the longest walkable path)
//   fog     {color, start, end} | {color, density}; sky {top, horizon, ground}: the horizon follows the camera pitch
//   figure  a 1.8 m figure drawn in previews only (it is never part of the model or its export)
//
// Walkable surfaces: the `walk` markers of the model when it has any (kit rooms, ships), else the top-facing
// surfaces a person could stand on (flat, with 1.8 m of head room, large enough to stand on); the reply says which.
import { parseColor } from './color.js';
import { cross, dot, norm } from './model3d.js';
import { makeCamera, renderCamera, renderViewItems, cameraPitch } from './raster3d.js';
import { FONT, FONT_H, textWidth } from './doc.js';
import { packImages } from './sheet.js';
import { encodePNG } from './png.js';
import { Mesh } from './model/mesh.js';
import { mT } from './model/math.js';

const D2R = Math.PI / 180;
export const SHOT_NAMES = ['eye', 'plan', 'aerial', 'walk'];
export const DEFAULT_SHOTS = ['eye', 'plan', 'aerial'];
const EYE_M = 1.7, FIGURE_M = 1.8, MIN_AREA_M2 = 2.5;
const FOV = { eye: 65, walk: 70, aerial: 40 };
const BG = [30, 33, 40];
const DAYLIGHT = { top: [111, 155, 209], horizon: [219, 230, 239], ground: [168, 172, 160] };

/** True when the call asks for anything this module draws (shots, fog, sky or figure). */
export const wantsPlace = (a) => a.shots !== undefined || a.fog !== undefined || a.sky !== undefined || a.figure !== undefined;
/** The place options preview the model at rest: one state, no pose / clip / channel / damage / lod. */
export function placeGuard(a) {
  const bad = ['channel', 'clip', 'pose', 'parts', 'bones', 'morph', 'damage', 'lod'].filter((k) => a[k] !== undefined && a[k] !== null && a[k] !== false);
  if (bad.length) throw new Error(`shots / fog / sky / figure preview the model at rest: drop ${bad.join(', ')}, or drop the place options`);
}
/** The throwaway definition of one scale figure of height h (px): the room kit's figure assembly in a colour that shows on pale decks. Never stored. */
export const figureDef = (h) => ({ name: '_preview_figure', unwrap: false, parts: [{ type: 'figure', h, color: '#e8663d' }] });

// ---------- options ----------
const colorOf = (v, what) => {
  try { const c = parseColor(v); return [c[0], c[1], c[2]]; } catch { throw new Error(`${what} must be a colour like "#f6c9c0", got ${JSON.stringify(v)}`); }
};
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/** shots: "eye" | ["eye", "plan", {shot:"eye", count:3, height}, {shot:"walk", frames:4}] | true -> [{shot, count?, frames?, height?}] or null. */
export function normShots(v) {
  if (v === undefined || v === null || v === false) return null;
  const list = v === true ? DEFAULT_SHOTS : Array.isArray(v) ? v : [v];
  if (!list.length) throw new Error(`shots is empty: use ${JSON.stringify(DEFAULT_SHOTS)} (names: ${SHOT_NAMES.join(', ')})`);
  return list.map((s) => {
    const o = typeof s === 'string' ? { shot: s } : s;
    if (!o || typeof o !== 'object' || !SHOT_NAMES.includes(o.shot)) throw new Error(`shots entries are ${SHOT_NAMES.join(', ')} or {shot, count?, frames?, height?}, got ${JSON.stringify(s)}`);
    const out = { shot: o.shot };
    if (o.shot === 'eye') out.count = Math.max(1, Math.min(6, Math.round(Number(o.count ?? 3)) || 3));
    if (o.shot === 'walk') out.frames = Math.max(2, Math.min(12, Math.round(Number(o.frames ?? 4)) || 4));
    if (o.height !== undefined) { out.height = Number(o.height); if (!(out.height > 0)) throw new Error(`shots height must be a length above 0 (default 1.7 m), got ${JSON.stringify(o.height)}`); }
    return out;
  });
}

/** fog: true | {color, start, end} | {color, density} -> {color:[r,g,b], kind:'linear'|'exp2', start, end | density} (px) or null. */
export function fogSpec(f, diag, horizon = null) {
  if (f === undefined || f === null || f === false) return null;
  const o = f === true ? {} : f;
  if (typeof o !== 'object' || Array.isArray(o)) throw new Error('fog must be true, {color, start, end} or {color, density} (lengths in model units)');
  const color = colorOf(o.color ?? (horizon ? horizon.map((v) => Math.round(v)) : '#c9d3e0'), 'fog.color');
  if (o.density !== undefined) {
    const density = Number(o.density);
    if (!(density > 0)) throw new Error('fog.density must be above 0 (per model unit; 0.01 per metre is thin haze)');
    return { color, kind: 'exp2', density };
  }
  const start = o.start === undefined ? diag * 0.15 : Number(o.start), end = o.end === undefined ? diag * 1.2 : Number(o.end);
  if (!(start >= 0) || !(end > start)) throw new Error(`fog needs 0 <= start < end (model units), got start ${o.start}, end ${o.end}: e.g. fog:{color:"#f6c9c0", start:40, end:500}`);
  return { color, kind: 'linear', start, end };
}

/**
 * sky: true | {top, horizon, ground} -> {top, horizon, ground} as [r, g, b], or null. Without a sky, fog gets one
 * whose horizon is the fog colour (distant things fade into it); `dflt` asks for daylight when nothing else is set.
 */
export function skySpec(s, fog, dflt = false) {
  if ((s === undefined || s === null || s === false) && !fog) return dflt ? DAYLIGHT : null;
  const o = s && typeof s === 'object' ? s : {};
  if (s && typeof s !== 'object' && s !== true) throw new Error('sky must be true or {top, horizon, ground} (colours like "#c98aa8")');
  const horizon = o.horizon !== undefined ? colorOf(o.horizon, 'sky.horizon') : fog ? fog.color : DAYLIGHT.horizon;
  return {
    horizon,
    top: o.top !== undefined ? colorOf(o.top, 'sky.top') : fog ? mix(horizon, [70, 100, 160], 0.45) : DAYLIGHT.top,
    ground: o.ground !== undefined ? colorOf(o.ground, 'sky.ground') : mix(horizon, [60, 60, 60], 0.18),
  };
}

// ---------- the footprint of the place ----------
const pct = (arr, p) => arr[Math.min(arr.length - 1, Math.max(0, Math.round(p * (arr.length - 1))))];

/**
 * The core of the scene: a footprint box trimmed of outliers (a vista platform far away or a cloud sea does not
 * shrink the plaza in every shot), the mass centre (area-weighted triangle centres, ground planes left out), the
 * tallest point and the floor level. Units px.
 */
export function analyse(groups) {
  let n = 0;
  for (const g of groups) n += g.pos.length / 3;
  if (!n) throw new Error('model has no triangles to preview');
  const X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n);
  let k = 0;
  for (const g of groups) for (let i = 0; i < g.pos.length; i += 3) { X[k] = g.pos[i]; Y[k] = g.pos[i + 1]; Z[k] = g.pos[i + 2]; k++; }
  const sorted = (A) => Float32Array.from(A).sort();
  const sx = sorted(X), sy = sorted(Y), sz = sorted(Z), p = n > 400 ? 0.015 : 0;
  const full = { min: [sx[0], sy[0], sz[0]], max: [sx[n - 1], sy[n - 1], sz[n - 1]] };
  const lo = [pct(sx, p), pct(sy, p), pct(sz, p)], hi = [pct(sx, 1 - p), pct(sy, 1 - p), pct(sz, 1 - p)];
  const mx = Math.max(1e-3, (hi[0] - lo[0]) * 0.05), mz = Math.max(1e-3, (hi[2] - lo[2]) * 0.05);
  const box = { min: [Math.max(full.min[0], lo[0] - mx), Math.max(full.min[2], lo[2] - mz)], max: [Math.min(full.max[0], hi[0] + mx), Math.min(full.max[2], hi[2] + mz)] };
  const inBox = (x, z) => x >= box.min[0] && x <= box.max[0] && z >= box.min[1] && z <= box.max[1];
  let y1 = -Infinity, tall = null;
  const inY = [];
  for (let i = 0; i < n; i++) if (inBox(X[i], Z[i])) { inY.push(Y[i]); if (Y[i] > y1) { y1 = Y[i]; tall = [X[i], Y[i], Z[i]]; } }
  // the floor level is the low end of the vertices inside the core box: a cloud sea whose corners lie outside it is below the place
  const y0 = inY.length ? pct(Float32Array.from(inY).sort(), p) : Math.max(full.min[1], lo[1]);
  const span = [box.max[0] - box.min[0], y1 - y0, box.max[1] - box.min[1]];
  const diag = Math.hypot(span[0], span[1], span[2]) || 1, area = Math.max(1e-6, span[0] * span[2]);
  let wsum = 0, mass = [0, 0, 0];
  for (const g of groups) {
    for (let f = 0; f < g.idx.length; f += 3) {
      const a = g.idx[f] * 3, b = g.idx[f + 1] * 3, c = g.idx[f + 2] * 3, P = g.pos;
      const cx = (P[a] + P[b] + P[c]) / 3, cz = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
      if (!inBox(cx, cz)) continue;
      const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
      const w = Math.hypot(...cross(u, v)) / 2;
      if (w > area * 0.02) continue;   // a ground plane or a wall-sized slab is not the mass of the place
      wsum += w; mass[0] += w * cx; mass[1] += (w * (P[a + 1] + P[b + 1] + P[c + 1])) / 3; mass[2] += w * cz;
    }
  }
  mass = wsum > 0 ? mass.map((v) => v / wsum) : [(box.min[0] + box.max[0]) / 2, (y0 + y1) / 2, (box.min[1] + box.max[1]) / 2];
  return { box, full, y0, y1, span, diag, mass, tall, centre: [(box.min[0] + box.max[0]) / 2, (y0 + y1) / 2, (box.min[1] + box.max[1]) / 2] };
}

// ---------- walkable surfaces ----------
/** Call cb(ix, iz, y) for every grid cell centre inside the triangle (x, z plan; y interpolated). */
function rasterTri(A, B, C, grid, cb) {
  const { x0, z0, c, nx, nz } = grid;
  const area = (B[0] - A[0]) * (C[2] - A[2]) - (C[0] - A[0]) * (B[2] - A[2]);
  if (Math.abs(area) < 1e-9) return;
  const ix0 = Math.max(0, Math.floor((Math.min(A[0], B[0], C[0]) - x0) / c - 0.5)), ix1 = Math.min(nx - 1, Math.ceil((Math.max(A[0], B[0], C[0]) - x0) / c - 0.5));
  const iz0 = Math.max(0, Math.floor((Math.min(A[2], B[2], C[2]) - z0) / c - 0.5)), iz1 = Math.min(nz - 1, Math.ceil((Math.max(A[2], B[2], C[2]) - z0) / c - 0.5));
  for (let iz = iz0; iz <= iz1; iz++) {
    const pz = z0 + (iz + 0.5) * c;
    for (let ix = ix0; ix <= ix1; ix++) {
      const px = x0 + (ix + 0.5) * c;
      const l0 = ((B[0] - px) * (C[2] - pz) - (C[0] - px) * (B[2] - pz)) / area, l1 = ((C[0] - px) * (A[2] - pz) - (A[0] - px) * (C[2] - pz)) / area, l2 = 1 - l0 - l1;
      if (l0 < 0 || l1 < 0 || l2 < 0) continue;
      cb(ix, iz, l0 * A[1] + l1 * B[1] + l2 * C[1]);
    }
  }
}

const quadOf = (k) => {
  const f = norm(k.dir || [0, 0, 1]);
  let s = cross([0, 1, 0], f);
  if (Math.hypot(...s) < 1e-6) s = [1, 0, 0];
  s = norm(s);
  const w = Number(k.data.w), d = Number(k.data.d), c = k.pos || k.at;
  const at = (a, b) => [c[0] + s[0] * a * w / 2 + f[0] * b * d / 2, c[1] + s[1] * a * w / 2 + f[1] * b * d / 2, c[2] + s[2] * a * w / 2 + f[2] * b * d / 2];
  return [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
};

/**
 * Walkable areas of the model on a grid over the footprint. -> {source, c (cell px), areas:[{id, area_m2, level, centre, nodes}], grid, cells}
 * source: "tagged" (walk markers) or "top-facing" (the fallback: no walk area is tagged).
 */
export function findWalkable(groups, markers, an, ppm) {
  const spanX = an.box.max[0] - an.box.min[0], spanZ = an.box.max[1] - an.box.min[1];
  const c = Math.max(0.25 * ppm, Math.max(spanX, spanZ) / 170);
  const grid = { x0: an.box.min[0], z0: an.box.min[1], c, nx: Math.max(1, Math.ceil(spanX / c)), nz: Math.max(1, Math.ceil(spanZ / c)) };
  const N = grid.nx * grid.nz;
  const quads = (markers || []).filter((k) => k.kind === 'walk' && (k.data?.kind ?? 'walk') !== 'seat' && k.data?.w > 0 && k.data?.d > 0 && (k.pos || k.at));
  const tagged = quads.length > 0;
  const up = new Array(N), dn = new Array(N), fl = new Array(N);
  const push = (arr, i, y) => { (arr[i] || (arr[i] = [])).push(y); };
  if (tagged) {
    for (const k of quads) { const q = quadOf(k); for (const t of [[0, 1, 2], [0, 2, 3]]) rasterTri(q[t[0]], q[t[1]], q[t[2]], grid, (ix, iz, y) => { push(fl, iz * grid.nx + ix, y); }); }
  } else {
    for (const g of groups) {
      for (let f = 0; f < g.idx.length; f += 3) {
        const ia = g.idx[f], ib = g.idx[f + 1], ic = g.idx[f + 2], P = g.pos;
        const A = [P[ia * 3], P[ia * 3 + 1], P[ia * 3 + 2]], B = [P[ib * 3], P[ib * 3 + 1], P[ib * 3 + 2]], C = [P[ic * 3], P[ic * 3 + 1], P[ic * 3 + 2]];
        const ny = g.nrm && g.nrm.length ? (g.nrm[ia * 3 + 1] + g.nrm[ib * 3 + 1] + g.nrm[ic * 3 + 1]) / 3 : cross([B[0] - A[0], B[1] - A[1], B[2] - A[2]], [C[0] - A[0], C[1] - A[1], C[2] - A[2]])[1];
        if (Math.max(A[0], B[0], C[0]) < an.box.min[0] || Math.min(A[0], B[0], C[0]) > an.box.max[0] || Math.max(A[2], B[2], C[2]) < an.box.min[1] || Math.min(A[2], B[2], C[2]) > an.box.max[1]) continue;
        rasterTri(A, B, C, grid, (ix, iz, y) => {
          const i = iz * grid.nx + ix;
          if (ny > 0) { push(up, i, y); if (ny >= 0.85) push(fl, i, y); } else push(dn, i, y);
        });
      }
    }
  }
  // valid levels per cell: a floor with nothing thin on top of it and 1.8 m of head room, above the core structure's base
  const head = EYE_M * ppm + 0.1 * ppm, thin = 0.8 * ppm, minY = an.y0 - 0.5 * ppm;
  const levels = new Array(N);
  let total = 0;
  for (let i = 0; i < N; i++) {
    if (!fl[i]) continue;
    const F = fl[i].slice().sort((p, q) => p - q), uniq = [];
    for (const y of F) if (!uniq.length || y - uniq[uniq.length - 1] > 0.05 * ppm) uniq.push(y);
    const keep = [];
    for (const y of uniq) {
      if (!tagged) {
        if (y < minY) continue;
        if (uniq.some((f) => f > y + 0.03 * ppm && f <= y + thin)) continue;
        const over = (arr) => arr && arr.some((h) => h > y + thin + 0.1 * ppm && h <= y + head);
        if (over(up[i]) || over(dn[i])) continue;
      }
      keep.push(y);
    }
    if (keep.length) { levels[i] = keep; total += keep.length; }
  }
  // nodes (cell, level); connected components over 8 neighbours whose levels differ by at most a step
  const start = new Int32Array(N + 1), nodeCell = new Int32Array(total), nodeY = new Float32Array(total);
  let m = 0;
  for (let i = 0; i < N; i++) { start[i] = m; for (const y of levels[i] || []) { nodeCell[m] = i; nodeY[m++] = y; } }
  start[N] = m;
  const step = 0.5 * ppm, comp = new Int32Array(total).fill(-1);
  const around = (node, diag8, fn) => {
    const i = nodeCell[node], ix = i % grid.nx, iz = (i - ix) / grid.nx;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if ((!dx && !dz) || (!diag8 && dx && dz)) continue;
      const jx = ix + dx, jz = iz + dz;
      if (jx < 0 || jz < 0 || jx >= grid.nx || jz >= grid.nz) continue;
      const j = jz * grid.nx + jx;
      for (let q = start[j]; q < start[j + 1]; q++) if (Math.abs(nodeY[q] - nodeY[node]) <= step) fn(q);
    }
  };
  const comps = [];
  for (let s = 0; s < total; s++) {
    if (comp[s] >= 0) continue;
    const id = comps.length, stack = [s], nodes = [];
    comp[s] = id;
    while (stack.length) { const u = stack.pop(); nodes.push(u); around(u, true, (q) => { if (comp[q] < 0) { comp[q] = id; stack.push(q); } }); }
    comps.push(nodes);
  }
  const cm2 = (c * c) / (ppm * ppm);
  const areas = comps.map((nodes, id) => {
    let sxx = 0, szz = 0, ymin = Infinity, ymax = -Infinity;
    for (const u of nodes) { const i = nodeCell[u]; sxx += i % grid.nx; szz += Math.floor(i / grid.nx); ymin = Math.min(ymin, nodeY[u]); ymax = Math.max(ymax, nodeY[u]); }
    const ix = sxx / nodes.length, iz = szz / nodes.length;
    return { id, nodes, area_m2: nodes.length * cm2, level: [ymin, ymax], centre: [grid.x0 + (ix + 0.5) * c, grid.z0 + (iz + 0.5) * c] };
  }).filter((a) => tagged || a.area_m2 >= MIN_AREA_M2).sort((p, q) => q.area_m2 - p.area_m2);
  // clearance: steps from the edge of the area, by a breadth-first sweep from the boundary nodes
  const clear = new Float32Array(total).fill(-1);
  for (const A of areas) {
    const q = [];
    for (const u of A.nodes) {
      let edge = false, cnt = 0;
      around(u, false, () => { cnt++; });
      edge = cnt < 4;
      if (edge) { clear[u] = 0; q.push(u); }
    }
    for (let h = 0; h < q.length; h++) { const u = q[h]; around(u, false, (v) => { if (clear[v] < 0) { clear[v] = clear[u] + 1; q.push(v); } }); }
    for (const u of A.nodes) if (clear[u] < 0) clear[u] = 0;
  }
  return { source: tagged ? 'tagged' : 'top-facing', c, grid, areas, nodeCell, nodeY, clear, around, hits: { up, dn }, start, ppm };
}

const cellOf = (W, x, z) => {
  const ix = Math.floor((x - W.grid.x0) / W.grid.c), iz = Math.floor((z - W.grid.z0) / W.grid.c);
  return ix < 0 || iz < 0 || ix >= W.grid.nx || iz >= W.grid.nz ? -1 : iz * W.grid.nx + ix;
};
/** Floor level (px) at x, z: the walkable node nearest in height to `ref` (the lowest without one), or null when there is none. */
function floorAt(W, x, z, ref) {
  const i = cellOf(W, x, z);
  if (i < 0) return null;
  let best = null;
  for (let q = W.start[i]; q < W.start[i + 1]; q++) if (best === null || (ref === undefined ? false : Math.abs(W.nodeY[q] - ref) < Math.abs(best - ref))) best = W.nodeY[q];
  return best;
}

/** Whether the point lies inside a closed solid: the nearest surface above it faces up (seen from inside). */
function insideSolid(W, x, y, z) {
  const i = cellOf(W, x, z);
  if (i < 0) return false;
  let best = Infinity, isUp = false;
  for (const h of W.hits.up[i] || []) if (h > y && h < best) { best = h; isUp = true; }
  for (const h of W.hits.dn[i] || []) if (h > y && h < best) { best = h; isUp = false; }
  return isUp && best < Infinity;
}

// ---------- cameras ----------
const basisOf = (pos, look) => {
  const zc = norm([pos[0] - look[0], pos[1] - look[1], pos[2] - look[2]]);
  const up = Math.abs(zc[1]) > 0.999 ? [0, 0, -1] : [0, 1, 0];
  const xc = norm(cross(up, zc));
  return [xc, cross(zc, xc), zc];
};

/** Eye cameras: candidate points on the largest walkable areas, aimed at the mass centre and the tallest structure. */
function eyeShots(W, an, count, eyeH, ppm, groups) {
  const areas = W.areas.filter((a) => a.area_m2 >= W.areas[0].area_m2 * 0.2).slice(0, 3);
  const diag = an.diag, minD = Math.min(Math.max(4 * ppm, 0.12 * diag), 0.35 * diag);
  const targets = [{ name: 'mass centre', p: an.mass }];
  if (an.tall && Math.hypot(an.tall[0] - an.mass[0], an.tall[2] - an.mass[2]) > 0.12 * diag && an.tall[1] - an.y0 > 4 * ppm) targets.push({ name: 'tallest structure', p: an.tall });
  const ref = W.areas[0].level[0];
  // cells with something standing above the floor level (the weight of a direction's view)
  const struct = [];
  for (let i = 0; i < W.hits.up.length; i++) {
    const hs = [...(W.hits.up[i] || []), ...(W.hits.dn[i] || [])];
    if (hs.length && Math.max(...hs) > ref + 1.0 * ppm) struct.push([W.grid.x0 + ((i % W.grid.nx) + 0.5) * W.grid.c, W.grid.z0 + (Math.floor(i / W.grid.nx) + 0.5) * W.grid.c]);
  }
  const cands = [];
  for (const A of areas) {
    const good = A.nodes.filter((u) => W.clear[u] * W.c >= Math.min(1.2 * ppm, 0.25 * Math.sqrt(A.area_m2) * ppm));
    const pool = good.length ? good : A.nodes.slice().sort((p, q) => W.clear[q] - W.clear[p]).slice(0, 40);
    const stride = Math.max(1, Math.floor(pool.length / 90));
    for (let s = 0; s < pool.length; s += stride) {
      const u = pool[s], i = W.nodeCell[u], x = W.grid.x0 + ((i % W.grid.nx) + 0.5) * W.grid.c, z = W.grid.z0 + (Math.floor(i / W.grid.nx) + 0.5) * W.grid.c, ey = W.nodeY[u] + eyeH;
      if (insideSolid(W, x, ey, z)) continue;
      targets.forEach((T, ti) => {
        const dx = T.p[0] - x, dz = T.p[2] - z, D = Math.hypot(dx, dz);
        if (D < minD) return;
        const ly = ti ? ey + Math.min((T.p[1] - ey) * 0.55, D * 0.55) : Math.max(ey - 0.3 * ppm, Math.min(T.p[1], ey + D * 0.35));
        let free = D;
        const steps = Math.ceil(D / W.c);
        for (let k = 1; k <= steps; k++) {
          const t = k / steps;
          if (D * t > 1.0 * ppm && insideSolid(W, x + dx * t, ey + (ly - ey) * t, z + dz * t)) { free = D * t; break; }
        }
        const vis = free / D, dir = Math.atan2(dx, dz);
        let cov = 0;
        for (const [sx, sz] of struct) {
          const ex = sx - x, ez = sz - z, d = Math.hypot(ex, ez);
          if (d < 2 * ppm || d > 0.9 * diag) continue;
          let da = Math.abs(Math.atan2(ex, ez) - dir);
          if (da > Math.PI) da = 2 * Math.PI - da;
          if (da < (FOV.eye / 2) * D2R) cov++;
        }
        cands.push({ x, z, y: W.nodeY[u], ey, ly, bear: Math.atan2(x - an.mass[0], z - an.mass[2]), tx: T.p[0], tz: T.p[2], tname: T.name, ti, D, vis, dir, cov, dScore: 1 - Math.min(1, Math.abs(D / diag - 0.4) / 0.4) });
      });
    }
  }
  const maxCov = Math.max(1, ...cands.map((q) => q.cov));
  for (const q of cands) q.score = 0.45 * q.vis + 0.35 * (q.cov / maxCov) + 0.2 * q.dScore;
  cands.sort((p, q) => q.score - p.score);
  // the best candidates are looked at through a tiny render: a view filled by something within 4 m (a canopy, a
  // trunk, a wall) or mostly empty sky is a poor shot however open the line to the target is
  if (groups && cands.length) {
    const bins = new Map(), pool = new Set();
    for (const q of cands) {   // the best two of every 30 degrees around the centre and distance band, at most 24 in all
      const key = `${q.ti}:${Math.floor((q.bear + Math.PI) / (Math.PI / 6))}:${Math.floor(q.D / (0.15 * diag))}`, n = bins.get(key) || 0;
      if (n < 2 && pool.size < 24) { bins.set(key, n + 1); pool.add(q); }
    }
    for (const q of cands) {
      if (!pool.has(q)) { q.score *= 0.5; continue; }
      const P = 24, aux = { normal: new Uint8ClampedArray(P * P * 4), depth: new Uint8ClampedArray(P * P * 4), zmin: 0, zmax: 1 / (0.25 * ppm) };
      const img = renderCamera(groups, makeCamera({ pos: [q.x, q.ey, q.z], look: [q.tx, q.ly, q.tz], fov: FOV.eye }, P, P, [], {}), P, P, { bg: null, ambient: 1, aux });
      let near = 0, sky = 0;
      for (let i = 0; i < P * P; i++) { if (img.data[i * 4 + 3] < 128) sky++; else if (aux.depth[i * 4] >= 16) near++; }   // depth byte 16 = about 4 m (z = 1 / distance)
      q.score *= (near / (P * P) > 0.35 ? 0.02 : 1 - 1.5 * (near / (P * P))) * (sky / (P * P) > 0.75 ? 0.5 : 1);
    }
    cands.sort((p, q) => q.score - p.score);
  }
  const chosen = [];
  const angle = (p, q) => Math.abs(((p - q + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
  const apart = (q, dmin, amin, bmin = 0) => chosen.every((o) => Math.hypot(q.x - o.x, q.z - o.z) >= dmin && (angle(q.dir, o.dir) >= amin * D2R || q.ti !== o.ti) && angle(q.bear, o.bear) >= bmin * D2R);
  const take = (q) => { if (q && chosen.length < count) chosen.push(q); };
  take(cands.find((q) => q.ti === 0) || cands[0]);
  if (targets.length > 1 && count > 1) take(cands.find((q) => q.ti === 1 && apart(q, 0.12 * diag, 0, 45)));
  for (const [dmin, amin, bmin] of [[0.18 * diag, 55, 70], [0.18 * diag, 55, 0], [0.18 * diag, 0, 0], [0.08 * diag, 0, 0]]) while (chosen.length < count) { const q = cands.find((o) => !chosen.includes(o) && apart(o, dmin, amin, bmin)); if (!q) break; chosen.push(q); }
  return chosen.map((q, i) => ({ shot: 'eye', label: `eye ${i + 1}`, kind: 'persp', pos: [q.x, q.ey, q.z], look: [q.tx, q.ly, q.tz], fov: FOV.eye, aim: q.tname, floor: q.y, sub: `EYE ${+(eyeH / ppm).toFixed(1)} M` }));
}

/** The longest walkable path (two sweeps of the cheapest-path search, hugging the middle of the area) as eye-level frames. */
function walkShots(W, an, frames, eyeH, ppm) {
  const A = W.areas[0], inA = new Set(A.nodes), cost = (v) => W.c * (1 + 4 / (1 + (W.clear[v] * W.c) / ppm));
  const search = (src) => {
    const dist = new Map([[src, 0]]), prev = new Map(), heap = [[0, src]];
    const pushH = (e) => { heap.push(e); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const popH = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { let l = 2 * i + 1, r = l + 1, s = i; if (l < heap.length && heap[l][0] < heap[s][0]) s = l; if (r < heap.length && heap[r][0] < heap[s][0]) s = r; if (s === i) break; [heap[s], heap[i]] = [heap[i], heap[s]]; i = s; } } return top; };
    while (heap.length) {
      const [d, u] = popH();
      if (d > dist.get(u)) continue;
      W.around(u, true, (v) => {
        if (!inA.has(v)) return;
        const i = W.nodeCell[u], j = W.nodeCell[v], nd = d + cost(v) * ((i % W.grid.nx !== j % W.grid.nx) && (Math.floor(i / W.grid.nx) !== Math.floor(j / W.grid.nx)) ? 1.414 : 1);
        if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, u); pushH([nd, v]); }
      });
    }
    let far = src, fd = -1;
    for (const [v, d] of dist) if (d > fd) { fd = d; far = v; }
    return { far, prev };
  };
  const centre = A.nodes.reduce((b, u) => (W.clear[u] > W.clear[b] ? u : b), A.nodes[0]);
  const a = search(centre).far, b = search(a);
  const path = [];
  for (let v = b.far; v !== undefined; v = b.prev.get(v)) path.push(v);
  const pts = path.map((u) => { const i = W.nodeCell[u]; return [W.grid.x0 + ((i % W.grid.nx) + 0.5) * W.grid.c, W.nodeY[u], W.grid.z0 + (Math.floor(i / W.grid.nx) + 0.5) * W.grid.c]; });
  if (pts.length < 2) return { shots: [], length: 0 };
  // smooth (moving average), then stations by arc length
  const sm = pts.map((_, i) => { const lo = Math.max(0, i - 3), hi = Math.min(pts.length - 1, i + 3), n = hi - lo + 1; return [0, 1, 2].map((k) => { let s = 0; for (let j = lo; j <= hi; j++) s += pts[j][k]; return s / n; }); });
  const acc = [0];
  for (let i = 1; i < sm.length; i++) acc.push(acc[i - 1] + Math.hypot(sm[i][0] - sm[i - 1][0], sm[i][2] - sm[i - 1][2]));
  const L = acc[acc.length - 1], out = [];
  for (let f = 0; f < frames; f++) {
    const s = L * (0.04 + (0.92 * f) / (frames - 1)), i = Math.max(1, acc.findIndex((v) => v >= s)), t = (s - acc[i - 1]) / Math.max(1e-6, acc[i] - acc[i - 1]);
    const P = [0, 1, 2].map((k) => sm[i - 1][k] + (sm[i][k] - sm[i - 1][k]) * t);
    const j0 = Math.max(0, i - 4), j1 = Math.min(sm.length - 1, i + 3), dir = norm([sm[j1][0] - sm[j0][0], 0, sm[j1][2] - sm[j0][2]]);
    out.push({ shot: 'walk', label: `walk ${f + 1}`, kind: 'persp', pos: [P[0], P[1] + eyeH, P[2]], look: [P[0] + dir[0] * 6 * ppm, P[1] + eyeH, P[2] + dir[2] * 6 * ppm], fov: FOV.walk, aim: 'along the path', floor: P[1], sub: `WALK ${f + 1}/${frames}` });
  }
  return { shots: out, length: L };
}

/** Three-quarter camera that frames the footprint box (all eight corners inside a 0.88 margin of the frame). */
function aerialShot(an) {
  const yaw = 30 * D2R, pitch = 35 * D2R, fov = FOV.aerial, th = Math.tan((fov / 2) * D2R) * 0.88;
  const dirv = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
  const corners = [];
  for (const x of [an.box.min[0], an.box.max[0]]) for (const y of [an.y0, an.y1]) for (const z of [an.box.min[1], an.box.max[1]]) corners.push([x, y, z]);
  let look = an.centre.slice(), d = an.diag;
  const extent = (dd) => {
    const pos = look.map((v, i) => v + dirv[i] * dd), [xc, yc, zc] = basisOf(pos, look);
    let ok = true, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, zs = 0;
    for (const p of corners) {
      const q = [p[0] - pos[0], p[1] - pos[1], p[2] - pos[2]], zd = -dot(q, zc);
      if (zd < 1e-3) { ok = false; continue; }
      const x = dot(q, xc) / zd, y = dot(q, yc) / zd;
      if (Math.abs(x) > th || Math.abs(y) > th) ok = false;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); zs += zd;
    }
    return { ok, x0, x1, y0, y1, zd: zs / corners.length, xc, yc };
  };
  for (let it = 0; it < 3; it++) {
    let lo = an.diag * 0.2, hi = an.diag * 40;
    for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (extent(mid).ok) hi = mid; else lo = mid; }
    d = hi;
    const e = extent(d), sx = ((e.x0 + e.x1) / 2) * e.zd, sy = ((e.y0 + e.y1) / 2) * e.zd;   // re-centre the frame on the box
    look = look.map((v, i) => v + e.xc[i] * sx + e.yc[i] * sy);
  }
  return { shot: 'aerial', label: 'aerial', kind: 'persp', pos: look.map((v, i) => v + dirv[i] * d), look, fov, aim: 'whole footprint', sub: '3/4 VIEW' };
}

/** The orthographic plan: fit points (the footprint corners) and the scale bar / north arrow overlay data. */
function planShot(an) {
  const [x0, z0] = an.box.min, [x1, z1] = an.box.max;
  return { shot: 'plan', label: 'plan', kind: 'ortho', fit: [[x0, an.y0, z0], [x1, an.y0, z0], [x1, an.y0, z1], [x0, an.y0, z1]], sub: 'TOP, N UP' };
}

/** Screen px per model px of the plan view of an S x S frame (the rule of makeCamera / frameCamera for the top view). */
export function planScale(fit, S) {
  const margin = Math.max(2, Math.round(S * 0.06));
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of fit) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); }
  return Math.min((S - 2 * margin) / Math.max(1e-6, x1 - x0), (S - 2 * margin) / Math.max(1e-6, z1 - z0));
}

// ---------- the plan overlay: scale bar and north arrow ----------
const NICE = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
/** Draw the scale bar (bottom left) and a north arrow (top right; north is -z, up in the plan) on an RGBA image. k: screen px per model px. */
export function drawPlanOverlay(img, k, ppm) {
  const { width: W, height: H, data } = img;
  const put = (x, y, c) => { if (x < 0 || y < 0 || x >= W || y >= H) return; data.set(c, (y * W + x) * 4); };
  const dark = [10, 12, 16, 255], white = [245, 247, 250, 255];
  const text = (s, x, y) => {
    const draw = (ox, oy, col) => { let cx = x + ox; for (const ch of String(s).toUpperCase()) { const g = FONT[ch] || FONT['?']; for (let gy = 0; gy < FONT_H; gy++) for (let gx = 0; gx < g[gy].length; gx++) if (g[gy][gx] === '1') put(cx + gx, y + oy + gy, col); cx += g[0].length + 1; } };
    for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) draw(ox, oy, dark);
    draw(0, 0, white);
  };
  const perM = ppm * k, maxPx = W * 0.3;
  let m = NICE[0];
  for (const v of NICE) if (v * perM <= maxPx) m = v;
  const len = Math.max(4, Math.round(m * perM)), x0 = 8, y0 = H - 14;
  for (let x = x0 - 1; x <= x0 + len + 1; x++) for (let y = y0 - 1; y <= y0 + 3; y++) put(x, y, dark);
  for (let x = x0; x <= x0 + len; x++) for (let y = y0; y <= y0 + 2; y++) put(x, y, white);
  for (const x of [x0, x0 + len]) for (let y = y0 - 4; y <= y0; y++) { put(x - 1, y, dark); put(x + 1, y, dark); }
  for (const x of [x0, x0 + len]) for (let y = y0 - 3; y <= y0; y++) put(x, y, white);
  text(`${m < 1 ? m : Math.round(m)} M`, x0, y0 - 6 - FONT_H);
  // north arrow: a shaft and a head pointing up the image, N below it
  const ax = W - 14, top = 8, base = 8 + 22;
  for (let y = top - 1; y <= base + 1; y++) for (let x = ax - 2; x <= ax + 2; x++) put(x, y, dark);
  for (let i = 0; i <= 7; i++) for (let x = ax - i - 1; x <= ax + i + 1; x++) put(x, top + i, dark);
  for (let y = top; y <= base; y++) put(ax, y, white);
  for (let i = 0; i <= 6; i++) for (let x = ax - i; x <= ax + i; x++) put(x, top + i, white);
  text('N', ax - Math.floor(textWidth('N') / 2), base + 4);
  return img;
}

/** Composite a straight-alpha image over an opaque background image (both RGBA, same size); returns a new image. */
export function overBackground(img, bg) {
  const out = new Uint8ClampedArray(img.width * img.height * 4);
  for (let i = 0; i < out.length; i += 4) {
    const a = img.data[i + 3] / 255;
    out[i] = img.data[i] * a + bg[i] * (1 - a); out[i + 1] = img.data[i + 1] * a + bg[i + 1] * (1 - a); out[i + 2] = img.data[i + 2] * a + bg[i + 2] * (1 - a); out[i + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out };
}

// ---------- the scale figure ----------
/** Figure positions: explicit [[x, z] | [x, y, z]] or automatic (one ahead of each eye camera, else on the middle of the largest area). */
function figureSpots(spec, W, an, eyes, ppm) {
  const ground = (x, z) => (W && floorAt(W, x, z)) ?? an.y0;
  if (Array.isArray(spec) && spec.length) return spec.map((p) => (p.length >= 3 ? [p[0], p[1], p[2]] : [p[0], ground(p[0], p[1]), p[1]]));
  const out = [];
  for (const e of eyes) {
    const dx = e.look[0] - e.pos[0], dz = e.look[2] - e.pos[2], D = Math.hypot(dx, dz) || 1;
    for (const d of [6, 5, 4, 3].map((m) => m * ppm)) {
      const x = e.pos[0] + (dx / D) * d, z = e.pos[2] + (dz / D) * d, y = W ? floorAt(W, x, z, e.floor) : null;
      if (y !== null && Math.abs(y - e.floor) < 0.6 * ppm) { out.push([x, y, z]); break; }
    }
  }
  if (!out.length) {
    const A = W && W.areas[0];
    if (A) { const u = A.nodes.reduce((b, v) => (W.clear[v] > W.clear[b] ? v : b), A.nodes[0]), i = W.nodeCell[u]; out.push([W.grid.x0 + ((i % W.grid.nx) + 0.5) * W.grid.c, W.nodeY[u], W.grid.z0 + (Math.floor(i / W.grid.nx) + 0.5) * W.grid.c]); }
    else out.push([an.centre[0], an.y0, an.centre[2]]);
  }
  return out;
}

/**
 * The figures as one mesh (px): buildFigure(height px) -> built mesh of one 1.8 m figure with its feet on y = 0, any
 * x / z; copied to each spot. Preview only: nothing here is stored or exported.
 */
export function figureMesh(buildFigure, spots, ppm) {
  const base = buildFigure(FIGURE_M * ppm), b = base.bounds(), out = new Mesh();
  for (const [x, y, z] of spots) out.add(base.clone().transform(mT(x - (b.min[0] + b.max[0]) / 2, y - b.min[1], z - (b.min[2] + b.max[2]) / 2)));
  return out;
}

// ---------- the plan of a preview ----------
/**
 * Everything a place preview needs, once: cameras, fog, sky, figures, and the reply fields.
 * groups: mesh groups (px); markers: the build's markers; a: the call; env: {ppm, smooth (metres in the call), size,
 * buildFigure(h px) -> mesh}. Returns {shots (cameras, px), fog, sky, figures (px) | null, figureMesh | null, info (reply)}.
 */
export function placeSetup(groups, markers, a, env) {
  const ppm = env.ppm, an = analyse(groups);
  const shotList = normShots(a.shots);
  const fog = fogSpec(a.fog, an.diag, a.sky && typeof a.sky === 'object' && a.sky.horizon ? colorOf(a.sky.horizon, 'sky.horizon') : null);
  const sky = skySpec(a.sky, fog, !!shotList);
  const U = (v) => +(v / (env.smooth ? 32 : 1)).toFixed(env.smooth ? 2 : 1);
  const P = (p) => p.map(U);
  const notes = [];
  const needWalk = shotList ? shotList.some((s) => s.shot === 'eye' || s.shot === 'walk') : false;
  const wantFigure = a.figure !== undefined && a.figure !== false && a.figure !== null;
  const W = needWalk || wantFigure ? findWalkable(groups, markers, an, ppm) : null;
  const shots = [];
  let walkable = null;
  if (W) {
    walkable = W.areas.length
      ? { source: W.source === 'tagged' ? 'walk markers' : 'top-facing surfaces (no walk area is tagged)', areas: W.areas.slice(0, 4).map((r) => ({ area_m2: +r.area_m2.toFixed(1), centre: [U(r.centre[0]), U(r.centre[1])], level: U((r.level[0] + r.level[1]) / 2) })) }
      : { source: 'none', areas: [] };
    if (!W.areas.length) notes.push(`no walkable area found (no walk marker, no flat top-facing surface of ${MIN_AREA_M2} m2 or more with 1.8 m of head room): eye shots stand just outside the footprint at the base height`);
    else if (W.source !== 'tagged') notes.push('no walk area is tagged: eye shots stand on top-facing surfaces large enough for a person');
  }
  const eyeOf = (s) => (s.height ?? EYE_M * ppm);
  for (const s of shotList || []) {
    if (s.shot === 'eye') {
      if (W && W.areas.length) shots.push(...eyeShots(W, an, s.count, eyeOf(s), ppm, groups));
      else {
        // no walkable area: stand on the footprint edge looking at the centre
        const e = eyeOf(s), x = an.centre[0], z = an.box.max[1] + Math.max(2 * ppm, 0.15 * an.diag), y = an.y0 + e;
        shots.push({ shot: 'eye', label: 'eye 1', kind: 'persp', pos: [x, y, z], look: [an.mass[0], Math.max(y - 0.3 * ppm, Math.min(an.mass[1], y + an.span[2] * 0.3)), an.mass[2]], fov: FOV.eye, aim: 'mass centre', floor: an.y0, sub: 'EYE (NO FLOOR)' });
      }
    } else if (s.shot === 'walk') {
      if (W && W.areas.length) {
        const w = walkShots(W, an, s.frames, eyeOf(s), ppm);
        if (w.shots.length) { shots.push(...w.shots); walkable.path_m = +(w.length / ppm).toFixed(1); } else notes.push('walk: the largest walkable area is too small for a path');
      } else notes.push('walk: no walkable area found, no frames');
    } else if (s.shot === 'aerial') shots.push(aerialShot(an));
    else shots.push(planShot(an));
  }
  let figures = null, fm = null;
  if (wantFigure) {
    figures = figureSpots(a.figure === true ? true : a.figure, W && W.areas.length ? W : null, an, shots.filter((s) => s.shot === 'eye'), ppm);
    if (env.buildFigure) fm = figureMesh(env.buildFigure, figures, ppm);
  }
  const describe = (s) => s.kind === 'ortho'
    ? { shot: 'plan', label: s.label, view: 'top (orthographic, north up = -z)', centre: [U((an.box.min[0] + an.box.max[0]) / 2), U((an.box.min[1] + an.box.max[1]) / 2)], size: [U(an.span[0]), U(an.span[2])] }
    : { shot: s.shot, label: s.label, pos: P(s.pos), look: P(s.look), fov: s.fov, ...(s.aim ? { aim: s.aim } : {}) };
  const info = {
    units: env.smooth ? 'm' : 'px',
    place: { footprint_min: [U(an.box.min[0]), U(an.box.min[1])], footprint_max: [U(an.box.max[0]), U(an.box.max[1])], height: U(an.y1 - an.y0), floor_level: U(an.y0), mass_centre: P(an.mass), ...(an.tall ? { tallest: P(an.tall) } : {}) },
    ...(shots.length ? { shots: shots.map(describe) } : {}),
    ...(walkable ? { walkable } : {}),
    ...(figures ? { figures: figures.map(P), figure_note: '1.8 m figure, preview only (never exported)' } : {}),
    ...(fog ? { fog: fog.kind === 'exp2' ? { color: hex(fog.color), density: +(fog.density * (env.smooth ? 32 : 1)).toPrecision(3) } : { color: hex(fog.color), start: U(fog.start), end: U(fog.end) } } : {}),
    ...(notes.length ? { notes } : {}),
    ...(shots.some((s) => s.kind === 'persp') ? { adjust: 'any shot as a free camera: views:[{pos, look, fov, label}] with the numbers above' } : {}),
  };
  return { shots, fog, sky, figures, figureMesh: fm, info, analysis: an };
}
const hex = (c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

// ---------- the software renderer ----------
/** The plan view image (software): top-down orthographic fitted to the footprint, with the scale bar and north arrow. */
export function renderPlan(groups, shot, S, ppm, extra = {}) {
  const cam = makeCamera('top', S, S, shot.fit, {});
  const img = renderCamera(groups, cam, S, S, extra);
  return drawPlanOverlay(img, cam.zoom, ppm);
}

/**
 * A place preview with the software rasterizer. P: placeSetup's result; o: {size, render (mood options), views (free
 * cameras and view names, appended after the shots), ppm}. -> {image (PNG), views, ...}
 */
export function renderPlaceSoftware(groups, P, o) {
  const S = Math.max(32, Math.min(1024, Math.round(o.size ?? 384)));
  const gs = P.figureMesh ? [...groups, ...[...P.figureMesh.groups.values()].filter((g) => g.idx.length)] : groups;
  const render = o.render || null;
  const items = [];
  for (const s of P.shots) {
    if (s.kind === 'ortho') items.push({ img: renderPlan(gs, s, S, o.ppm, { ...(render || {}) }), label: s.label, sub: s.sub });
    else {
      const it = renderViewItems(gs, { views: [{ pos: s.pos, look: s.look, fov: s.fov, label: s.label }], size: S, render, fog: P.fog, sky: P.sky }).items[0];
      items.push({ ...it, sub: s.sub });
    }
  }
  if (o.views && o.views.length) items.push(...renderViewItems(gs, { views: o.views, size: S, render, fog: P.fog, sky: P.sky }).items);
  if (!items.length) items.push(...renderViewItems(gs, { views: undefined, size: o.size ?? 192, render, fog: P.fog, sky: P.sky }).items);
  const sheet = packImages(items, { labels: true, checker: false, columns: Math.min(items.length, 3) });
  return { image: encodePNG(sheet.width, sheet.height, sheet.data), views: items.map((it) => ({ view: it.label, pixels: it.img.drawn })) };
}

export { cameraPitch };
