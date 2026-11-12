// Material sharing for places (F2.5): a ground part's plain strip that has the same colour as a paving strip uses the paving
// material, so a terrace does not pay two materials for one colour (a platform edge in @trim and the paving joints in @trim).
import { Mesh } from '../model/mesh.js';

/**
 * The part types whose plain materials may take a paving strip's: rims, edges and trim at paving level. Never what lies under
 * water (pool, channel and fountain floors and basins): the strip's polygon offset (4 depth steps toward the camera, about 0.2 m
 * at 300 m with a 0.1 m near plane) would lift a floor through 0.3-0.4 m of water at that distance.
 */
const SHARE_TYPES = new Set(['platform', 'planter_bed', 'deck', 'kerb']);
/** Sampling step of the cover test (internal units: 32 per metre, 0.1 m) and the least height of a cover (3 mm). */
const STEP = 3.2, MIN_COVER = 0.1;

/**
 * Which of the groups `cand` have an upward surface covered from above by another surface (a paving plate over a platform
 * top, water over a floor)? The up-facing triangles of every group are sampled on a 0.1 m grid (a cell counts where its centre
 * is inside a triangle); a group is covered where another surface stands higher at a sample of its own. -> Set of keys.
 */
function covered(groups, cand) {
  const tris = (g, fn) => {
    const p = g.pos, ix = g.idx;
    for (let t = 0; t + 2 < ix.length; t += 3) {
      const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, L = Math.hypot(nx, ny, nz);
      if (L > 0 && ny > 0.5 * L) fn(p[a], p[a + 2], p[b], p[b + 2], p[c], p[c + 2], (p[a + 1] + p[b + 1] + p[c + 1]) / 3);
    }
  };
  // the extent of the candidates' up-facing surface
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const k of cand) tris(groups.get(k), (ax, az, bx, bz, cx, cz) => { x0 = Math.min(x0, ax, bx, cx); x1 = Math.max(x1, ax, bx, cx); z0 = Math.min(z0, az, bz, cz); z1 = Math.max(z1, az, bz, cz); });
  const out = new Set();
  if (!(x1 > x0 && z1 > z0)) return out;
  let step = STEP;
  while (((x1 - x0) / step + 2) * ((z1 - z0) / step + 2) > 4e6) step *= 2;
  const nx = Math.ceil((x1 - x0) / step) + 2, nz = Math.ceil((z1 - z0) / step) + 2, top = new Float32Array(nx * nz).fill(-Infinity);
  // each triangle: the cells whose centre it holds
  const cells = (ax, az, bx, bz, cx, cz, fn) => {
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - x0) / step)), i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - x0) / step));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - z0) / step)), j1 = Math.min(nz - 1, Math.floor((Math.max(az, bz, cz) - z0) / step));
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (!d) return;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = x0 + (i + 0.5) * step, pz = z0 + (j + 0.5) * step;
      const u = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / d, v = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / d;
      if (u >= 0 && v >= 0 && u + v <= 1) fn(j * nx + i);
    }
  };
  for (const g of groups.values()) {
    if (g.overlay || !g.idx) continue;
    tris(g, (ax, az, bx, bz, cx, cz, y) => cells(ax, az, bx, bz, cx, cz, (q) => { if (y > top[q]) top[q] = y; }));
  }
  for (const k of cand) tris(groups.get(k), (ax, az, bx, bz, cx, cz, y) => { if (!out.has(k)) cells(ax, az, bx, bz, cx, cz, (q) => { if (top[q] > y + MIN_COVER) out.add(k); }); });
  return out;
}

/**
 * A plain group (one colour, no finish) of ground parts whose colour also exists as a paving strip (pave level 2) in this
 * mesh is moved onto that strip's material. The strip's polygon offset (a few depth steps toward the camera, no slope term)
 * is harmless on a rim or an edge and keeps its depth against the paving. Plates (pave level 1) are never shared, and neither
 * is a group with a surface under another one (a platform top under a paving plate, which has less offset, or under water):
 * what lies under other geometry keeps its own plain material. Returns the number of materials removed. Pure re-keying:
 * positions, faces and part indices are untouched.
 */
export function sharePaveStrips(mesh, def) {
  const twins = new Map();
  for (const g of mesh.groups.values()) if (!g.overlay && g.tex.material?.pave === 2) twins.set(g.tex.imageKey ?? g.tex.key, g.tex);
  if (!twins.size) return 0;
  const to = new Map();
  for (const [k, g] of mesh.groups) {
    const t = g.tex;
    if (g.overlay || t.material || t.pbr || t.normal || !g.faces || !g.faces.length) continue;
    const twin = twins.get(t.imageKey ?? t.key);
    if (!twin || twin.key !== `${t.key}|pave2`) continue;
    if (!g.faces.every((f) => SHARE_TYPES.has(def.parts[f.pi]?.type))) continue;
    to.set(k, twin);
  }
  if (!to.size) return 0;
  for (const k of covered(mesh.groups, [...to.keys()])) to.delete(k);
  if (!to.size) return 0;
  for (const [k, twin] of to) {
    const g = mesh.groups.get(k);
    mesh.groups.delete(k);
    mesh.add({ groups: new Map([[k, { ...g, tex: twin }]]) });
  }
  return to.size;
}
