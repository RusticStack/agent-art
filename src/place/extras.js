// T3 (P8): plan-driven background and life. Three plan entries, all built as ordinary parts by build_place:
//  - zone kind "skyline" (path = a line of far blocks, or pts = an area of them): far building versions (the B1 far
//    build: masses, roofs, facades painted on one decal per wall) placed from the plan. buildings:[ids] picks templates
//    from blueprint.buildings (moved to each spot); without it, plain blocks with a window grid, sizes from w / d / h
//    ranges. Deterministic (seed).
//  - zone kind "crowd" (pts): standing figure placeholders (body, shoulders, head; faceted, varied colours and heights)
//    spread over the area, at least `gap` apart, each on the level under it.
//  - point kind "holo": a hologram panel on a small emitter base, marked for the packages/three /holo runtime
//    (content: glyphs | bars | rings | map | arrow | ticker); faces `yaw`.
import { normBuilding, buildingParts } from '../arch/building.js';
import { plen, pointAt, levelAt, centroid } from './plan.js';
import { inside, area2 } from '../model/blueprint.js';

const r4 = (v) => Math.round(v * 1e4) / 1e4;
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
/** Small deterministic generator (mulberry32). */
function rngOf(seed) {
  let a = (Math.round(seed) * 2654435761) >>> 0 || 1;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const range = (v, d, where) => {
  const r = v === undefined ? d : fin(v) ? [v, v] : v;
  if (!Array.isArray(r) || r.length !== 2 || !r.every(fin) || r[0] <= 0 || r[1] < r[0]) throw new Error(`${where} must be a number or [min, max] (metres, > 0)`);
  return r;
};
export const HOLO_CONTENT = ['glyphs', 'bars', 'rings', 'map', 'arrow', 'ticker'];

/** Spots of a skyline zone: along its path (every spacing, facing its left) or a jittered grid over its outline. */
function skySpots(z, sp, rng) {
  const out = [];
  if (z.path) {
    const L = plen(z.path), n = Math.max(1, Math.floor(L / sp) + 1);
    for (let k = 0; k < n; k++) { const q = pointAt(z.path, Math.min(L, (L - (n - 1) * sp) / 2 + k * sp + (rng() - 0.5) * sp * 0.3)); out.push({ at: q.p, dir: q.t }); }
    return out;
  }
  const xs = z.pts.map((p) => p[0]), zs = z.pts.map((p) => p[1]);
  for (let x = Math.min(...xs) + sp / 2; x < Math.max(...xs); x += sp) for (let y = Math.min(...zs) + sp / 2; y < Math.max(...zs); y += sp) {
    const at = [x + (rng() - 0.5) * sp * 0.35, y + (rng() - 0.5) * sp * 0.35];
    if (inside(at, z.pts)) out.push({ at, dir: [1, 0] });
  }
  return out;
}

/** Parts of a skyline zone. -> {parts, blocks} */
export function skylineParts(z, bp, base) {
  const where = `skyline "${z.id}"`, rng = rngOf(z.seed ?? 7);
  const sp = fin(z.spacing) && z.spacing > 2 ? z.spacing : 16;
  const W = range(z.w, [8, 16], `${where}.w`), Dd = range(z.d, [8, 14], `${where}.d`), H = range(z.h, [18, 60], `${where}.h`), storey = fin(z.storey) ? z.storey : 3.5;
  const temps = z.buildings ?? [];
  if (!Array.isArray(temps) || temps.some((t) => !bp.buildings?.[t])) throw new Error(`${where}: buildings must list ids of blueprint.buildings (templates moved to each spot); got ${JSON.stringify(temps)}`);
  const parts = [];
  let blocks = 0;
  for (const [k, s] of skySpots(z, sp, rng).entries()) {
    const pick = (r) => r[0] + (r[1] - r[0]) * rng();
    let B;
    if (temps.length) {
      const id = temps[Math.floor(rng() * temps.length)], T = bp.buildings[id];
      B = normBuilding(`${z.id}_${k}`, { ...T, at: [r4(s.at[0] + (T.at?.[0] ?? 0)), r4(s.at[1] + (T.at?.[1] ?? 0))], base });
    } else {
      const w = pick(W), d = pick(Dd), h = Math.max(storey, Math.round(pick(H) / storey) * storey), L = Math.hypot(...s.dir) || 1, a = [s.dir[0] / L, s.dir[1] / L], c = [-a[1], a[0]];
      const pts = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([u, v]) => [r4(s.at[0] + a[0] * u + c[0] * v), r4(s.at[1] + a[1] * u + c[1] * v)]);
      const per = 2 * (w + d), cols = Math.max(1, Math.floor(per / 2.4));
      B = normBuilding(`${z.id}_${k}`, { tiers: [{ pts: area2(pts) < 0 ? pts.reverse() : pts, h }], storey, base, roof: 'flat', facades: { grid: { per_storey: true, paths: [{ id: 'win', op: 'cut', pts: [[0.5, 0.9], [1.9, 0.9], [1.9, 2.6], [0.5, 2.6]], repeat: { n: cols, step: [2.4, 0] } }] } } });
    }
    parts.push(...buildingParts(B, bp, { far: true }).parts);
    blocks++;
  }
  return { parts, blocks };
}

const BODY = ['#3b4a5c', '#5c3b3b', '#3b5c45', '#5c553b', '#4a3b5c', '#6b6f75', '#2e3440', '#7a5a3a'];
/** Parts of a crowd zone: placeholder figures over its outline. -> {parts, figures} */
export function crowdParts(z, P) {
  const where = `crowd "${z.id}"`;
  if (!z.pts) throw new Error(`${where}: a crowd is an area: pts:[[x,z],..]`);
  const rng = rngOf(z.seed ?? 3), gap = fin(z.gap) && z.gap > 0.3 ? z.gap : 0.8, H = range(z.h, [1.6, 1.9], `${where}.h`);
  const area = Math.abs(area2(z.pts)), n = Math.round(fin(z.count) ? z.count : area * (fin(z.density) ? z.density : 0.15));
  if (!(n >= 1 && n <= 2000)) throw new Error(`${where}: count must be 1..2000 (or density people per m2 giving that)`);
  const xs = z.pts.map((p) => p[0]), zs = z.pts.map((p) => p[1]), spots = [];
  for (let tries = 0; spots.length < n && tries < n * 40; tries++) {
    const at = [Math.min(...xs) + (Math.max(...xs) - Math.min(...xs)) * rng(), Math.min(...zs) + (Math.max(...zs) - Math.min(...zs)) * rng()];
    if (inside(at, z.pts) && spots.every((q) => Math.hypot(q[0] - at[0], q[1] - at[1]) >= gap)) spots.push(at);
  }
  const parts = [];
  spots.forEach((at, i) => {
    const y = fin(z.base) ? z.base : levelAt(P, at, z.on)?.h ?? 0, h = H[0] + (H[1] - H[0]) * rng(), col = (z.colors ?? BODY)[Math.floor(rng() * (z.colors ?? BODY).length)], yaw = Math.round(rng() * 360);
    const leg = h * 0.47, torso = h * 0.33, head = h * 0.13, id = `${z.id}_${i + 1}`;
    parts.push({ type: 'cylinder', id: `${id}_legs`, r_top: r4(h * 0.1), r_bottom: r4(h * 0.075), h: r4(leg), segments: 6, color: '#30343a', at: [r4(at[0]), r4(y + leg / 2), r4(at[1])], rotate: [0, yaw, 0] });
    parts.push({ type: 'cylinder', id: `${id}_body`, r_top: r4(h * 0.125), r_bottom: r4(h * 0.1), h: r4(torso), segments: 6, color: col, at: [r4(at[0]), r4(y + leg + torso / 2), r4(at[1])], rotate: [0, yaw, 0] });
    parts.push({ type: 'cylinder', id: `${id}_head`, r: r4(head * 0.42), h: r4(head), segments: 6, color: '#c8a68a', at: [r4(at[0]), r4(y + leg + torso + head * 0.55), r4(at[1])], rotate: [0, yaw, 0] });
  });
  return { parts, figures: spots.length, asked: n };
}

/** Parts of a hologram point (p.at plan position, y the ground under it). */
export function holoParts(p, y) {
  const w = fin(p.size) ? p.size : 1.2, hgt = fin(p.panel_h) ? p.panel_h : w * 0.6, lift = fin(p.h) ? p.h : 1.0, yaw = fin(p.yaw) ? p.yaw : 0;
  const content = p.content ?? 'glyphs';
  if (!HOLO_CONTENT.includes(content)) throw new Error(`holo point "${p.id}": content must be one of ${HOLO_CONTENT.join(', ')}`);
  const color = p.color ?? '#58d8ff', at = (dy) => [r4(p.at[0]), r4(y + dy), r4(p.at[1])];
  return [
    { type: 'box', id: `${p.id}_base`, w: r4(Math.max(0.3, w * 0.35)), h: 0.12, d: 0.3, bevel: 0.02, color: '#3a4048', material: { metal: 0.6, rough: 0.4 }, at: at(0.06), rotate: [0, yaw, 0] },
    { type: 'box', id: `${p.id}_emitter`, w: r4(Math.max(0.2, w * 0.25)), h: 0.03, d: 0.08, color, material: { emissive: { color, strength: 4 } }, at: at(0.135), rotate: [0, yaw, 0] },
    { type: 'box', id: `${p.id}_panel`, w: r4(w), h: r4(hgt), d: 0.01, color, opacity: 0.62, double_sided: true, material: { preset: 'emissive_panel', emissive: { strength: 2.2, holo: { content, seed: p.seed ?? p.i + 1, scroll: 0, flicker: 0.08, ...(p.billboard ? { billboard: true } : {}) } } }, at: at(lift + hgt / 2), rotate: [0, yaw, 0] },
  ];
}
export { centroid };
