// T2 (F1): part type "scatter": rocks, asteroids and debris scattered as one faceted part, built from the planet
// tool's rock shapes (src/space/rocks.js rockMesh: noise-bent icospheres with planar cuts, flat-shaded).
//   layout "ground" (default): rocks on y = 0 inside a disc r (or box [w, d]), half sunk, turned about y, slightly tilted
//   layout "field": a volume of tumbling asteroids or debris inside a sphere r (or box [w, h, d]), any rotation
//   layout "ring": a belt between r:[r0, r1] around y, thickness h
// count, size:[min, max] (m; many small, few large), kind:<rock kind> | "mix" (ground: boulder / rock / slab; field:
// potato / cratered / rock; ring: rock / shard / pebble), variants (base shapes reused), spacing (no two rocks closer
// than their sizes), colors (one per variant, cycled), detail 0..2, seed. Same seed, same layout.
import { Mesh } from '../model/mesh.js';
import { rockMesh, ROCK_KINDS } from '../space/rocks.js';

const LAYOUTS = ['ground', 'field', 'ring'];
const MIX = { ground: ['boulder', 'rock', 'slab'], field: ['potato', 'cratered', 'rock'], ring: ['rock', 'shard', 'pebble'] };
function rng(seed) { let s = ((Number(seed) || 1) * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const num = (v, d, name, lo = -Infinity, hi = Infinity) => { if (v === undefined || v === null) return d; const x = Number(v); if (!Number.isFinite(x) || x < lo || x > hi) throw new Error(`scatter ${name} must be a number ${lo}..${hi}, got ${JSON.stringify(v)}`); return x; };

/** Rotation matrix (rows) from a unit quaternion. */
function quatM(x, y, z, w) {
  return [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]];
}
const mv = (M, p) => [M[0][0] * p[0] + M[0][1] * p[1] + M[0][2] * p[2], M[1][0] * p[0] + M[1][1] * p[1] + M[1][2] * p[2], M[2][0] * p[0] + M[2][1] * p[1] + M[2][2] * p[2]];

/** scatter builder (lengths in internal units). -> Mesh, notes say how many were placed. */
export function scatterPart(a, ctx) {
  const layout = a.layout ?? 'ground';
  if (!LAYOUTS.includes(layout)) throw new Error(`scatter layout must be ${LAYOUTS.join(' | ')} (ground = rocks on y 0, field = a volume of asteroids / debris, ring = a belt round y)`);
  const kind = a.kind ?? 'mix';
  if (kind !== 'mix' && !ROCK_KINDS[kind]) throw new Error(`scatter kind must be "mix" or a rock kind: ${Object.keys(ROCK_KINDS).join(', ')}`);
  const count = Math.round(num(a.count, 24, 'count', 1, 4000));
  const U = 32; // defaults in metres -> internal units
  const size = Array.isArray(a.size) ? a.size.map((v) => num(v, 0, 'size', 0)) : [num(a.size, 0.25 * U, 'size', 0) * 0.4, num(a.size, 0.25 * U, 'size', 0)];
  if (!(size[0] > 0 && size[1] >= size[0])) throw new Error('scatter size must be [min, max] (metres, min > 0) or one max size');
  const variants = Math.round(num(a.variants, 6, 'variants', 1, 32)), detail = Math.round(num(a.detail, 1, 'detail', 0, 2));
  const colors = Array.isArray(a.colors) && a.colors.length ? a.colors : [a.color ?? '#7b776f', '#8b8579', '#67635c'];
  const rnd = rng(a.seed ?? 1);
  // base shapes, unit size (longest half-extent 1), ground ones sit on y = 0
  const kinds = kind === 'mix' ? MIX[layout] : [kind];
  const base = Array.from({ length: variants }, (_, i) => rockMesh({ kind: kinds[i % kinds.length], size: 1, seed: (Number(a.seed) || 1) * 101 + i * 7, detail, ground: layout === 'ground', tex: ctx.tex(colors[i % colors.length]), world: 1 }));
  // where: positions in the layout's area (rejection for spacing)
  const r = a.r ?? (layout === 'ring' ? [3 * U, 5 * U] : 4 * U);
  const box = Array.isArray(a.box) ? a.box.map((v) => num(v, 0, 'box', 0)) : null;
  const h = num(a.h, 0.6 * U, 'h', 0);
  if (layout === 'ring' && !(Array.isArray(r) && r.length === 2 && r[1] > r[0] && r[0] >= 0)) throw new Error('scatter ring needs r:[r0, r1] (inner and outer radius, metres)');
  const spacing = a.spacing !== false;
  const pick = () => {
    if (layout === 'ground') {
      if (box) return [(rnd() - 0.5) * box[0], 0, (rnd() - 0.5) * (box[1] ?? box[0])];
      const R = Number(r) * Math.sqrt(rnd()), t = rnd() * Math.PI * 2;
      return [R * Math.cos(t), 0, R * Math.sin(t)];
    }
    if (layout === 'field') {
      if (box) return [(rnd() - 0.5) * box[0], (rnd() - 0.5) * (box[1] ?? box[0]), (rnd() - 0.5) * (box[2] ?? box[0])];
      for (;;) { const p = [rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1]; if (p[0] ** 2 + p[1] ** 2 + p[2] ** 2 <= 1) return p.map((v) => v * Number(r)); }
    }
    const R = Math.sqrt(r[0] * r[0] + rnd() * (r[1] * r[1] - r[0] * r[0])), t = rnd() * Math.PI * 2;
    return [R * Math.cos(t), (rnd() - 0.5) * h, R * Math.sin(t)];
  };
  const placed = [], m = new Mesh();
  let tries = 0;
  while (placed.length < count && tries < count * 40) {
    tries++;
    // many small, few large
    const s = size[0] + (size[1] - size[0]) * rnd() ** 2.2;
    const p = pick();
    if (spacing && placed.some((q) => Math.hypot(q.p[0] - p[0], q.p[1] - p[1], q.p[2] - p[2]) < (q.s + s) * 0.9)) continue;
    let R;
    if (layout === 'ground') { const yaw = rnd() * Math.PI * 2, tilt = (rnd() - 0.5) * 0.3; R = quatM(Math.sin(tilt / 2), Math.sin(yaw / 2) * Math.cos(tilt / 2), 0, Math.cos(yaw / 2) * Math.cos(tilt / 2)); }
    else { const u1 = rnd(), u2 = rnd(), u3 = rnd(), q = [Math.sqrt(1 - u1) * Math.sin(2 * Math.PI * u2), Math.sqrt(1 - u1) * Math.cos(2 * Math.PI * u2), Math.sqrt(u1) * Math.sin(2 * Math.PI * u3), Math.sqrt(u1) * Math.cos(2 * Math.PI * u3)]; R = quatM(...q); }
    const stretch = layout === 'ground' ? [1, 1, 1] : [1, 0.75 + rnd() * 0.5, 0.75 + rnd() * 0.5];
    const v = Math.floor(rnd() * variants);
    placed.push({ p, s });
    const inst = base[v].clone();
    inst.map((q) => { const w = mv(R, [q[0] * s * stretch[0], q[1] * s * stretch[1], q[2] * s * stretch[2]]); return [w[0] + p[0], w[1] + p[1], w[2] + p[2]]; }, (n) => { const w = mv(R, [n[0] / stretch[0], n[1] / stretch[1], n[2] / stretch[2]]), l = Math.hypot(...w) || 1; return w.map((x) => x / l); });
    m.add(inst);
  }
  // faceted: every rock face is its own plane
  for (const g of m.groups.values()) for (const f of g.faces || []) { f.nm = 'flat'; f.hard = true; }
  m.notes = [`scatter ${layout}: ${placed.length} of ${count} ${kind === 'mix' ? kinds.join(' / ') : kind} rocks placed (${variants} shapes, ${m.triangles} triangles)${placed.length < count ? '; the area is full at this spacing: a bigger r / box, smaller size or spacing:false' : ''}`];
  return m;
}
