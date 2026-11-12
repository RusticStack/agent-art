// T3 (P9): railings and fences filled with a stamp. A railing zone with stamp:"<name>" (a blueprint stamp or a built-in
// one: truss, grille, panel, ribs, vent ..) gets its posts and handrail from the fence part and, in every bay between two
// posts, the stamp drawn as an elevation: u along the bay, v up from the foot, depth across the rail. By default the
// stamp's drawing is stretched to fill the bay (clear of the posts, between the foot gap and the handrail); fit:false
// keeps its own size, centred in the bay. The bays are built with the facade machinery (src/arch/facade.js), so every
// stamp path is real bevelled geometry with its holes, rounds and decals.
import { normBlueprint } from '../model/blueprint.js';
import { elevationParts } from '../arch/facade.js';

const r4 = (v) => Math.round(v * 1e4) / 1e4;
const D = Math.PI / 180;
const fin = (x) => typeof x === 'number' && Number.isFinite(x);

/** The bays of a railing line: the fence part's post spacing (a post at every path point and every `every` between). */
export function railBays(path, every, closed) {
  const P = closed ? [...path, path[0]] : path, out = [];
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6) continue;
    const nb = Math.max(1, Math.ceil(L / every - 1e-9));
    for (let k = 0; k < nb; k++) {
      const t0 = k / nb, t1 = (k + 1) / nb;
      out.push([[a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0], [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1]]);
    }
  }
  return out;
}

/** Bounds [u0, v0, u1, v1] of the add / cut paths of an expanded stamp instance. */
function stampBox(inst, stamps, mats) {
  const P = normBlueprint({ units: 'm', views: { front: { paths: [inst] } }, stamps, materials: mats }).views.front.filter((p) => p.op === 'add' || p.op === 'cut');
  if (!P.length) throw new Error(`stamp "${inst.stamp}" draws no add or cut path`);
  const u = P.flatMap((p) => p.pts.map((q) => q[0])), v = P.flatMap((p) => p.pts.map((q) => q[1]));
  return [Math.min(...u), Math.min(...v), Math.max(...u), Math.max(...v)];
}

/**
 * Parts of the stamp infill of a railing zone z (normalised plan zone with stamp) along path [[x, z], ..] standing at y.
 * o = {every, post_w, h, rail_w, stamps, materials} -> {parts, bays}
 */
export function stampRailParts(z, path, closed, y, o) {
  const t = fin(z.t) && z.t > 0 ? z.t : 0.04;
  const lo = fin(z.foot) ? z.foot : 0.08, hi = o.h - o.rail_w;
  if (!(hi - lo > 0.05)) throw new Error(`railing "${z.id}": h ${o.h} m leaves no room for the stamp between the foot (${lo} m) and the handrail; raise h`);
  const fit = z.fit !== false && z.rot === undefined && z.scale === undefined;
  const base = { stamp: z.stamp, at: [0, 0], ...(z.params ? { params: z.params } : {}), ...(z.rot !== undefined ? { rot: z.rot } : {}), ...(z.scale !== undefined ? { scale: z.scale } : {}), ...(z.mirror ? { mirror: true } : {}), depth: [-t / 2, t / 2], id_prefix: 'fill', ...(z.stamp_material ? { material: z.stamp_material } : z.material === 'metal' ? { material: 'frame' } : {}) };
  const B = stampBox(base, o.stamps, o.materials);
  const parts = [], bays = railBays(path, o.every, closed);
  bays.forEach(([A, Bp], k) => {
    const L = Math.hypot(Bp[0] - A[0], Bp[1] - A[1]), d = [(Bp[0] - A[0]) / L, (Bp[1] - A[1]) / L];
    const u0 = o.post_w / 2 + 0.01, u1 = L - o.post_w / 2 - 0.01;
    if (u1 - u0 < 0.05) return;
    let inst;
    if (fit) {
      const su = (u1 - u0) / Math.max(1e-6, B[2] - B[0]), sv = (hi - lo) / Math.max(1e-6, B[3] - B[1]);
      inst = { ...base, at: [r4(u0 - B[0] * su), r4(lo - B[1] * sv)], scale: [r4(su), r4(sv)] };
    } else inst = { ...base, at: [r4(L / 2 - (B[0] + B[2]) / 2), r4(lo - B[1])] };
    const chain = { segs: [{ A, B: Bp, d, n: [-d[1], d[0]], s0: 0, s1: L, yaw: Math.atan2(-d[1], d[0]) / D }], length: L, closed: false };
    const r = elevationParts({ id: `${z.id}_b${k}`, paths: [inst], stamps: o.stamps, materials: o.materials, chain, base: y, depth: [-t / 2, t / 2] });
    parts.push(...r.parts);
  });
  return { parts, bays: bays.length };
}
