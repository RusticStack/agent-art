// Measurements for places (plaza, landing platform, hangar, terrace vista), on the delivered model's
// triangle soup (geom.mjs buildSoup): the main floor level, a walkable-area grid, overhead cover, and the
// "objects" standing in the scene (connected assemblies of pieces, the floor and roof slabs left out).
// All geometry, no names. Deterministic. Units are metres.
/** Gap between two component boxes (0 when they touch or overlap). */
const gap = (a, b) => Math.hypot(...[0, 1, 2].map((k) => Math.max(0, a.bbox.min[k] - b.bbox.max[k], b.bbox.min[k] - a.bbox.max[k])));

/**
 * The floor level and a grid of what is above each cell. -> {y, cell, x0, z0, nx, nz, up: [[h..]|undefined], any: [[h..]|undefined]}
 * `up` holds the heights of up-facing surfaces over a cell centre, `any` those of every horizontal-ish surface.
 */
export function floorGrid(ctx) {
  if (ctx._floorGrid) return ctx._floorGrid;
  const { pos, nt, owner } = ctx.soup;
  const b = ctx.bounds;
  const sx = Math.max(1e-3, b.size[0]), sz = Math.max(1e-3, b.size[2]);
  const cell = Math.max(0.5, Math.sqrt((sx * sz) / 90000));
  const nx = Math.max(1, Math.ceil(sx / cell)), nz = Math.max(1, Math.ceil(sz / cell));
  const x0 = b.min[0], z0 = b.min[2];
  const up = new Array(nx * nz), any = new Array(nx * nz), solid = new Array(nx * nz);
  const bins = new Map();
  const binOf = (y) => Math.round(y / 0.05);
  // closed pieces (boxes, cylinders: as much surface facing down as up) are solid; an open shell (a dome, a canopy) is not
  const upA = new Map(), downA = new Map();
  const normalY = (o) => {
    const ux = pos[o + 3] - pos[o], uy = pos[o + 4] - pos[o + 1], uz = pos[o + 5] - pos[o + 2], vx = pos[o + 6] - pos[o], vy = pos[o + 7] - pos[o + 1], vz = pos[o + 8] - pos[o + 2];
    const nxv = uy * vz - uz * vy, nyv = uz * vx - ux * vz, nzv = ux * vy - uy * vx;
    return { l: Math.hypot(nxv, nyv, nzv), nyv };
  };
  for (let t = 0; t < nt; t++) {
    const { l, nyv } = normalY(t * 9);
    if (l < 1e-12 || Math.abs(nyv) / l < 0.5) continue;
    const m = nyv > 0 ? upA : downA;
    m.set(owner[t], (m.get(owner[t]) || 0) + Math.abs(nyv) / 2);
  }
  const closed = (id) => (downA.get(id) || 0) >= 0.5 * (upA.get(id) || 0);
  for (let t = 0; t < nt; t++) {
    const o = t * 9;
    const { l, nyv } = normalY(o);
    if (l < 1e-12 || Math.abs(nyv) / l < 0.5) continue;
    const isUp = nyv > 0;
    if (isUp && nyv / l > 0.9) { const k = binOf((pos[o + 1] + pos[o + 4] + pos[o + 7]) / 3); bins.set(k, (bins.get(k) || 0) + l / 2); }
    const ax = pos[o], az = pos[o + 2], bx = pos[o + 3], bz = pos[o + 5], cx = pos[o + 6], cz = pos[o + 8];
    const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(den) < 1e-12) continue;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - x0) / cell)), i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - x0) / cell));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - z0) / cell)), j1 = Math.min(nz - 1, Math.floor((Math.max(az, bz, cz) - z0) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = x0 + (i + 0.5) * cell, pz = z0 + (j + 0.5) * cell;
      const l1 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den, l2 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den, l3 = 1 - l1 - l2;
      if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
      const h = l1 * pos[o + 1] + l2 * pos[o + 4] + l3 * pos[o + 7], c = j * nx + i;
      (any[c] || (any[c] = [])).push(h);
      if (isUp) { (up[c] || (up[c] = [])).push(h); if (closed(owner[t])) (solid[c] || (solid[c] = [])).push(h); }
    }
  }
  // the floor: the lowest level whose up-facing area is at least half of the largest level's
  let max = 0;
  for (const a of bins.values()) max = Math.max(max, a);
  let y = b.min[1];
  if (max >= 4) for (const k of [...bins.keys()].sort((p, q) => p - q)) if (bins.get(k) >= 0.5 * max) { y = k * 0.05; break; }
  ctx._floorGrid = { y, cell, x0, z0, nx, nz, up, any, solid };
  return ctx._floorGrid;
}

/** The piece with the most up-facing surface at the floor level (the deck, the pad, the hangar floor): the body of a place. null when there is none. */
export function floorBodyOf(ctx) {
  const g = floorGrid(ctx);
  const { pos, owner, nt } = ctx.soup;
  const area = new Map();
  for (let t = 0; t < nt; t++) {
    const o = t * 9;
    const y = (pos[o + 1] + pos[o + 4] + pos[o + 7]) / 3;
    if (Math.abs(y - g.y) > 0.3) continue;
    const ux = pos[o + 3] - pos[o], uy = pos[o + 4] - pos[o + 1], uz = pos[o + 5] - pos[o + 2], vx = pos[o + 6] - pos[o], vy = pos[o + 7] - pos[o + 1], vz = pos[o + 8] - pos[o + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
    if (l < 1e-12 || ny / l < 0.9) continue;
    area.set(owner[t], (area.get(owner[t]) || 0) + l / 2);
  }
  let best = null, ba = 0;
  for (const c of ctx.soup.comps) { const a = area.get(c.id) || 0; if (a > ba) { ba = a; best = c; } }
  return best;
}

/** Per-cell flags: floor (an up-facing surface within `band` of the floor level) and free (floor with headroom: nothing in the way between 8 cm and `headroom` above it). */
export function walkCells(ctx, { band = 0.3, headroom = 1.8 } = {}) {
  const key = `${band}/${headroom}`;
  if (ctx._walk?.key === key) return ctx._walk.value;
  const g = floorGrid(ctx);
  const floor = new Uint8Array(g.nx * g.nz), free = new Uint8Array(g.nx * g.nz);
  for (let c = 0; c < floor.length; c++) {
    const ups = g.up[c];
    if (!ups) continue;
    let h = null;
    for (const v of ups) if (Math.abs(v - g.y) <= band && (h === null || v > h)) h = v;
    if (h === null) continue;
    floor[c] = 1;
    // free: nothing in the way within headroom, and the first thing above is not the top of a solid piece (a tall block, a trunk, a wall)
    let first = Infinity;
    for (const a of g.any[c]) if (a > h + 0.08 && a < first) first = a;
    const blockTop = first < Infinity && (g.solid[c] || []).some((s) => Math.abs(s - first) < 1e-4);
    if (!blockTop && !g.any[c].some((a) => a > h + 0.08 && a < h + headroom)) free[c] = 1;
  }
  const value = { ...g, floor, free };
  ctx._walk = { key, value };
  return value;
}

/** Measured floor of a model: {level_m, floor_m2, walkable_m2, fill, bbox_cells} (fill: floor cells over the box of the floor cells; 1 for a rectangle, 0.785 for a disc). */
export function floorStats(ctx) {
  const w = walkCells(ctx);
  const a = w.cell * w.cell;
  let n = 0, f = 0, i0 = Infinity, i1 = -1, j0 = Infinity, j1 = -1;
  for (let c = 0; c < w.floor.length; c++) {
    if (!w.floor[c]) continue;
    n++; if (w.free[c]) f++;
    const i = c % w.nx, j = Math.floor(c / w.nx);
    i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j);
  }
  const box = n ? (i1 - i0 + 1) * (j1 - j0 + 1) : 0;
  return { level_m: Math.round(w.y * 100) / 100, floor_m2: n * a, walkable_m2: f * a, fill: box ? n / box : 0, cells: n, box: n ? { i0, i1, j0, j1 } : null };
}

/** Share of the floor cells with a surface (either side) at least `minHeight` above the floor level over them. */
export function overheadShare(ctx, minHeight) {
  const w = walkCells(ctx);
  let floor = 0, covered = 0;
  for (let c = 0; c < w.floor.length; c++) {
    if (!w.floor[c]) continue;
    floor++;
    if (w.any[c].some((h) => h >= w.y + minHeight)) covered++;
  }
  return { share: floor ? covered / floor : 0, floor_cells: floor };
}

/**
 * Pieces that are the floor or a roof rather than something standing on it: the body, any piece that spans
 * 60% or more of the asset horizontally, and flat slabs (at most 0.8 m thick, 5 m or more across) that are either
 * a real slab (3 m or more in both directions) or up in the air over the floor (beams, trusses, ceilings). A long
 * low wall, a railing or a wing standing on the floor is an object.
 */
export function isStructure(c, ctx) {
  const dx = c.bbox.max[0] - c.bbox.min[0], dy = c.bbox.max[1] - c.bbox.min[1], dz = c.bbox.max[2] - c.bbox.min[2];
  const wide = Math.max(dx, dz);
  if (c === ctx.body || wide >= 0.6 * Math.max(ctx.bounds.size[0], ctx.bounds.size[2])) return true;
  return dy <= 0.8 && wide >= 5 && (Math.min(dx, dz) >= 3 || c.bbox.min[1] - floorGrid(ctx).y > 2.5);
}

/** A column or wall piece: stands on the floor and its top meets the underside of a roof or ceiling slab. It belongs to the structure, not to the things standing in the scene. */
function isSupport(c, ctx, roofs, floorY) {
  if (c.bbox.min[1] - floorY > 0.6) return false;
  return roofs.some((r) => r !== c && Math.abs(c.bbox.max[1] - r.bbox.min[1]) <= 0.05 && c.bbox.min[0] <= r.bbox.max[0] && c.bbox.max[0] >= r.bbox.min[0] && c.bbox.min[2] <= r.bbox.max[2] && c.bbox.max[2] >= r.bbox.min[2]);
}

/**
 * Objects: connected assemblies of the pieces that are not floor or roof slabs or their supports (pieces whose boxes are within 5 cm
 * of each other are one object). -> [{id, comps, bbox, dims:[w,h,d], height, width (longer horizontal side), depth (shorter), centre, tris, centroid (0..1: where along its height the surface area sits), vis}]
 */
export function objectsOf(ctx) {
  if (ctx._objects) return ctx._objects;
  const floorY = floorGrid(ctx).y;
  const roofs = ctx.soup.comps.filter((c) => c !== ctx.body && isStructure(c, ctx) && c.bbox.min[1] - floorY > 1.5);
  const comps = ctx.soup.comps.filter((c) => !isStructure(c, ctx) && !isSupport(c, ctx, roofs, floorY));
  const parent = comps.map((_, i) => i);
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  for (let i = 0; i < comps.length; i++) for (let j = i + 1; j < comps.length; j++) if (gap(comps[i], comps[j]) <= 0.05) parent[find(j)] = find(i);
  const by = new Map();
  comps.forEach((c, i) => { const r = find(i); if (!by.has(r)) by.set(r, []); by.get(r).push(c); });
  const { pos, owner, nt } = ctx.soup;
  const objOfComp = new Map();
  for (const [r, list] of by) for (const c of list) objOfComp.set(c.id, r);
  const acc = new Map();
  for (let t = 0; t < nt; t++) {
    const r = objOfComp.get(owner[t]);
    if (r === undefined) continue;
    const o = t * 9;
    const ux = pos[o + 3] - pos[o], uy = pos[o + 4] - pos[o + 1], uz = pos[o + 5] - pos[o + 2], vx = pos[o + 6] - pos[o], vy = pos[o + 7] - pos[o + 1], vz = pos[o + 8] - pos[o + 2];
    const a = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx), y = (pos[o + 1] + pos[o + 4] + pos[o + 7]) / 3;
    const s = acc.get(r) || (acc.set(r, { a: 0, ay: 0 }), acc.get(r));
    s.a += a; s.ay += a * y;
  }
  const objects = [...by.entries()].sort((p, q) => Math.min(...p[1].map((c) => c.id)) - Math.min(...q[1].map((c) => c.id))).map(([r, list]) => {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const c of list) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], c.bbox.min[k]); max[k] = Math.max(max[k], c.bbox.max[k]); }
    const dims = max.map((v, k) => v - min[k]);
    const s = acc.get(r) || { a: 0, ay: 0 };
    const cy = s.a ? s.ay / s.a : (min[1] + max[1]) / 2;
    const foot = list.reduce((n, c) => n + (c.bbox.max[0] - c.bbox.min[0]) * (c.bbox.max[2] - c.bbox.min[2]), 0);
    return {
      id: Math.min(...list.map((c) => c.id)), comps: list, bbox: { min, max }, dims, height: dims[1], width: Math.max(dims[0], dims[2]), depth: Math.min(dims[0], dims[2]), fill: Math.min(1, foot / Math.max(dims[0] * dims[2], 1e-6)),
      centre: min.map((v, k) => (v + max[k]) / 2), tris: list.reduce((n, c) => n + c.tris, 0), centroid: dims[1] > 1e-6 ? (cy - min[1]) / dims[1] : 0.5,
      vis: Math.max(...list.map((c) => ctx.vis[c.id] ?? 0)),
    };
  });
  ctx._objects = objects;
  return objects;
}

/** Group objects into kinds by size and shape: height and width within 25%, height of the surface centroid within 0.12. -> [[object..]] */
export function kindsOf(list) {
  const kinds = [];
  for (const o of [...list].sort((a, b) => b.height - a.height || b.width - a.width || a.id - b.id)) {
    const k = kinds.find((g) => Math.abs(o.height - g[0].height) <= 0.25 * g[0].height && Math.abs(o.width - g[0].width) <= 0.25 * g[0].width && Math.abs(o.centroid - g[0].centroid) <= 0.12);
    if (k) k.push(o); else kinds.push([o]);
  }
  return kinds;
}

/** Largest distance between the centres of a list of objects (horizontal). */
export function spreadOf(list) {
  let far = 0;
  for (const a of list) for (const b of list) far = Math.max(far, Math.hypot(a.centre[0] - b.centre[0], a.centre[2] - b.centre[2]));
  return far;
}

/** Horizontal gap between two object boxes. */
export const flatGap = (a, b) => Math.hypot(Math.max(0, a.bbox.min[0] - b.bbox.max[0], b.bbox.min[0] - a.bbox.max[0]), Math.max(0, a.bbox.min[2] - b.bbox.max[2], b.bbox.min[2] - a.bbox.max[2]));
