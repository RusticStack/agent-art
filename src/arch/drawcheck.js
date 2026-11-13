// compare for built rooms and buildings against their drawing (T1, limit B1): compare {name, views:["rooms"] |
// ["buildings"]} on a model that build_place built. Per room: the plan (the model from above against the room's outer
// outline) and every wall (the wall's own parts seen square on, against the wall rectangle with its doors and windows
// as holes). Per building: the plan (the model from above against the tier footprints) and every facade segment (the
// wall seen square on against its storey band, the facade's drawn plates added and its through cuts as holes).
// Each view reuses the blueprint compare (src/model/compare.js compareView): IoU, the regions that differ in metres
// (u = metres along the wall from its left end, v = up from its base) and an overlay; glass, lights, haze and kit items
// are left out of the model side.
import fs from 'node:fs';
import { compareView, row } from '../model/compare.js';
import { normBlueprint } from '../model/blueprint.js';
import { offsetOutline } from '../place/plan.js';
import { encodePNG } from '../png.js';
import { normArch, hasArch, planZones } from './ops.js';
import { tierChains } from './building.js';

export const ARCH_VIEWS = ['rooms', 'buildings'];
const r3 = (v) => Math.round(v * 1000) / 1000;
const SKIP_TYPES = new Set(['light', 'fog_card', 'god_ray', 'holo', 'marker']);

/** Triangles (metres) of the parts whose stored id passes keep(id, part). Faces carry their part index (f.pi). */
export function partTris(mesh, parts, k, shift, keep) {
  const out = [];
  for (const g of mesh.groups.values()) {
    if (g.overlay || !g.faces) continue;
    for (const f of g.faces) {
      const p = parts[f.pi];
      if (!p || SKIP_TYPES.has(p.type) || !keep(String(p.id ?? ''), p)) continue;
      for (let i = f.i; i < f.i + f.ic; i += 3) out.push([0, 1, 2].map((q) => { const o = g.idx[i + q] * 3; return [(g.pos[o] - shift[0]) / k, (g.pos[o + 1] - shift[1]) / k, (g.pos[o + 2] - shift[2]) / k]; }));
    }
  }
  return out;
}
/** Clip a 2D polygon to lo <= p[ax] <= hi. */
function clipAx(P, ax, lo, hi) {
  const half = (Q, keep, c) => { const o = []; for (let i = 0; i < Q.length; i++) { const a = Q[i], b = Q[(i + 1) % Q.length], ia = keep(a[ax]), ib = keep(b[ax]); if (ia) o.push(a); if (ia !== ib) { const t = (c - a[ax]) / (b[ax] - a[ax]); o.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); } } return o; };
  return half(half(P, (x) => x >= lo, lo), (x) => x <= hi, hi);
}
/** The triangles seen square on from a wall segment g (n = facing side): only those inside the slab dLo..dHi in front
 * of the line, as 2D [u, v] clipped to the box u0..u1, 0..h. */
function wallTris(T, g, base, dLo, dHi, u0, u1, h) {
  const out = [];
  for (const t of T) {
    const q = t.map((p) => [g.s0 + (p[0] - g.A[0]) * g.d[0] + (p[2] - g.A[1]) * g.d[1], p[1] - base, (p[0] - g.A[0]) * g.n[0] + (p[2] - g.A[1]) * g.n[1]]);
    if (q.some((x) => x[2] < dLo || x[2] > dHi)) continue;
    const P = clipAx(clipAx(q.map((x) => [x[0], x[1]]), 0, u0, u1), 1, 0, h);
    for (let i = 1; i + 1 < P.length; i++) out.push([P[0], P[i], P[i + 1]]);
  }
  return out;
}
const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
/** One view compared: drawing loops (adds, through cuts) against 2D triangles. */
function cmp(label, tris2, adds, cuts, size) {
  const bp = { views: { front: { paths: [...adds.map((pts, i) => ({ id: `a${i}`, pts })), ...cuts.map((pts, i) => ({ id: `c${i}`, pts, op: 'cut', through: true }))] } } };
  const r = compareView('front', tris2, { bp }, { size });
  return { view: label, iou: r.iou ?? 0, regions: (r.regions ?? []).slice(0, 3).map((g) => ({ what: g.what, u: g.x, v: g.y, area_m2: g.area_m2 })), img: r.img };
}
const planTris = (T) => T.map((t) => t.map((p) => [p[0], -p[2]])); // from above: x right, z down (the plan sheet)
const planLoop = (P) => P.map(([x, z]) => [x, -z]);

/**
 * K1: a room inside a hull against its drawing (the hull's inner offset between z0..z1, its floor and its openings).
 * Views: plan (the lining and floor from above against the inner outline's widest span at every station), the left
 * and right sides (the half of the lining on that side seen square on, against the inner outline's height band
 * along z, side openings as holes) and the two end bulkheads (against the inner section there, end openings as holes).
 */
function hullRoomViews(m, built, parts, k, shift, size) {
  const pre = (q) => (s) => s.endsWith(`_${q}`) && s.includes(m.id);
  const T = partTris(built.mesh, parts, k, shift, (s) => s.includes(m.id) && /_(shell|floor|bulkhead_(front|back))$/.test(s));
  if (!T.length) return { skipped: 'no built parts: build_place {name} first' };
  const lo = m.floor - 0.02, hi = m.top === null ? Infinity : m.top + 0.02;
  const zs = [];
  for (let i = 0; i <= 48; i++) zs.push(m.za + ((m.zb - m.za) * i) / 48);
  const band = (z) => { const P = m.inner(z).map(([x, y]) => [x, Math.min(hi, Math.max(lo, y))]); return { x0: Math.min(...P.map((p) => p[0])), x1: Math.max(...P.map((p) => p[0])), y0: Math.min(...P.map((p) => p[1])), y1: Math.max(...P.map((p) => p[1])), P }; };
  const B = zs.map(band), lt = m.liner_t;
  // plan: x right, z down; the lining's outer face is liner_t outside the inner outline
  const plan = [...zs.map((z, i) => [B[i].x0 - lt, -z]), ...zs.map((z, i) => [B[i].x1 + lt, -z]).reverse()];
  const views = [cmp(`room ${m.id} plan`, planTris(T), [plan], [], size)];
  const cx = (B[24].x0 + B[24].x1) / 2;
  const shell = partTris(built.mesh, parts, k, shift, pre('shell'));
  for (const [side, sg] of [['left', 1], ['right', -1]]) {
    // seen from that side: u = z (left: from the back, right: mirrored so u runs left to right as seen), v = y
    const flip = sg > 0 ? (z) => -z : (z) => z;
    const half = shell.filter((t) => (t[0][0] + t[1][0] + t[2][0]) / 3 * sg > cx * sg).map((t) => t.map((p) => [flip(p[2]), p[1]]));
    const draw = [...zs.map((z, i) => [flip(z), B[i].y0 - lt]), ...zs.map((z, i) => [flip(z), B[i].y1 + lt]).reverse()]; // the lining's outer face
    const holes = m.openings.filter((o) => o.side === side).map((o) => { const u0 = flip(o.z - o.w / 2), u1 = flip(o.z + o.w / 2); return rect(Math.min(u0, u1), m.floor + o.sill, Math.max(u0, u1), m.floor + o.sill + o.h); });
    views.push(cmp(`room ${m.id} ${side} side`, half, [draw], holes, size));
  }
  for (const [side, z, sg] of [['back', m.za, -1], ['front', m.zb, 1]]) {
    const E = partTris(built.mesh, parts, k, shift, pre(`bulkhead_${side}`)).map((t) => t.map((p) => [sg > 0 ? p[0] : -p[0], p[1]]));
    if (!E.length) continue;
    const P = band(z).P.map(([x, y]) => [sg > 0 ? x : -x, y]);
    const holes = m.openings.filter((o) => o.side === side).map((o) => { const a = sg > 0 ? o.x : -o.x; return rect(a - o.w / 2, m.floor + o.sill, a + o.w / 2, m.floor + o.sill + o.h); });
    views.push(cmp(`room ${m.id} ${side} end`, E, [P], holes, size));
  }
  return { views };
}

/** Compare every room and building (or the ones named in a.only). -> reply */
export function compareArch(engine, def, built, k, bp, a, exportPath) {
  if (!hasArch(bp)) throw new Error('compare views:["rooms"|"buildings"] needs blueprint.rooms or blueprint.buildings (and build_place {name} first)');
  const parts = def.parts ?? [], shift = built.shift || [0, 0, 0], size = Math.max(64, Math.min(512, Math.round(Number(a.size ?? 240)) || 240));
  const want = new Set(a.views.filter((v) => ARCH_VIEWS.includes(v)));
  const { B, R } = normArch(bp, planZones(bp)); // (Z3: with the plan zones, so a building stands where build_place put it)
  const out = [], images = [];
  const only = Array.isArray(a.only) ? new Set(a.only) : null;
  if (want.has('rooms')) for (const m of R) {
    if (only && !only.has(m.id)) continue;
    if (m.hull) { const v = hullRoomViews(m, built, parts, k, shift, size); out.push(v.views ? { room: m.id, views: v.views } : { room: m.id, skipped: v.skipped }); continue; }
    const pre = `pl:${m.id}_`, T = partTris(built.mesh, parts, k, shift, (id) => id.startsWith(pre));
    if (!T.length) { out.push({ room: m.id, skipped: 'no built parts: build_place {name} first' }); continue; }
    const views = [cmp(`room ${m.id} plan`, planTris(T), [planLoop(offsetOutline(m.pts, m.wall_t))], [], size)];
    const W = partTris(built.mesh, parts, k, shift, (id) => R.some((q) => !q.hull && id.startsWith(`pl:${q.id}_`)) && !/_(floor|ceiling|grid\d+|zone\d+|it\d|light\d|glass)/.test(id));
    m.chain.segs.forEach((g, i) => {
      const e0 = g.ext0 ? m.wall_t : 0, e1 = g.ext1 ? m.wall_t : 0, u0 = g.s0 - e0, u1 = g.s1 + e1;
      const holes = m.openings.filter((o) => m.segOf(o.edge) === g).map((o) => { const u = g.s0 + o.at; return o.door ? rect(u - o.w / 2, -1e-3, u + o.w / 2, o.h) : rect(u - o.w / 2, o.sill, u + o.w / 2, o.sill + o.h); });
      for (const [a0, a1] of m.joined?.get(i) ?? []) holes.push(rect(a0, -1e-3, a1, m.h + 1e-3)); // open to a touching room
      views.push(cmp(`room ${m.id} wall ${i}`, wallTris(W, g, m.floor, -m.wall_t - 0.05, 0.15, u0, u1, m.h), [rect(u0, 0, u1, m.h)], holes, size));
    });
    out.push({ room: m.id, views });
  }
  if (want.has('buildings')) for (const b of B) {
    if (only && !only.has(b.id)) continue;
    const pre = `pl:${b.id}_`, T = partTris(built.mesh, parts, k, shift, (id) => id.startsWith(pre) && !/_glass|_kit/.test(id));
    if (!T.length) { out.push({ building: b.id, skipped: 'no built parts: build_place {name} first' }); continue; }
    const views = [cmp(`building ${b.id} plan`, planTris(T), b.tiers.map((t) => planLoop(t.pts)), [], size)];
    for (const t of b.tiers) for (const { f, chain } of tierChains(b, t)) {
      let P = [];
      if (f) {
        P = normBlueprint({ units: 'm', views: { front: { paths: f.paths.map((p) => (p && p.depth === undefined && !p.revolve ? { ...p, depth: f.depth ?? [0, 0.06] } : p)) } }, stamps: bp.stamps }).views.front;
        if (f.per_storey) P = Array.from({ length: t.storeys }, (_, s) => P.map((p) => ({ ...p, pts: p.pts.map(([u, v]) => [u, v + s * t.sh]) }))).flat();
      }
      chain.segs.forEach((g, i) => {
        const e0 = g.ext0 ? b.wall_t : 0, e1 = g.ext1 ? b.wall_t : 0, u0 = g.s0 - e0, u1 = g.s1 + e1;
        const inSeg = (p) => { const us = p.pts.map((q) => q[0]); return Math.max(...us) > u0 + 1e-6 && Math.min(...us) < u1 - 1e-6; };
        const adds = [rect(u0, 0, u1, t.h), ...P.filter((p) => p.op === 'add' && !p.revolve && inSeg(p)).map((p) => clipAx(p.pts, 0, u0, u1)).filter((q) => q.length >= 3)];
        const cuts = P.filter((p) => p.op === 'cut' && inSeg(p) && p.depth[0] <= -b.wall_t + 1e-6 && p.depth[1] >= -1e-6).map((p) => clipAx(p.pts, 0, u0, u1)).filter((q) => q.length >= 3);
        const proud = Math.max(0.15, ...P.map((p) => (p.depth?.[1] ?? 0) + 0.05));
        views.push(cmp(`building ${b.id} ${f ? `facade ${f.id}` : `${t.id} wall`} ${i}`, wallTris(T, g, t.y0, -b.wall_t - 0.1, proud, u0, u1, t.h), adds, cuts, size));
      });
    }
    out.push({ building: b.id, views });
  }
  const all = out.flatMap((o) => o.views ?? []);
  if (!all.length) throw new Error(`compare: nothing to compare (${out.map((o) => o.skipped).filter(Boolean)[0] ?? 'no rooms or buildings'})`);
  const worst = [...all].sort((p, q) => p.iou - q.iou);
  for (const v of worst.slice(0, 6)) images.push(v.img);
  const img = row(images), png = encodePNG(img.width, img.height, img.data);
  const file = exportPath(engine, def, { path: a.path ?? `${def.name}.compare.png` }, '.png');
  fs.writeFileSync(file, png);
  const score = r3(all.reduce((s, v) => s + v.iou, 0) / all.length);
  const clean = (v) => ({ view: v.view, iou: v.iou, ...(v.iou < 0.97 && v.regions.length ? { regions: v.regions } : {}) });
  return {
    model: def.name, against: [...want].join(' + '), score, views: all.length,
    results: out.map((o) => (o.views ? { ...(o.room ? { room: o.room } : { building: o.building }), plan_iou: o.views[0].iou, walls: o.views.length - 1, worst: o.views.slice(1).sort((p, q) => p.iou - q.iou).slice(0, 4).map(clean) } : o)),
    overlay: file, legend: 'the six worst views side by side: grey = model and drawing agree, red = model only, blue = drawing only (an opening drawn but built closed, or a wall missing); u along the wall from its left end seen from the facing side, v up (m)', image: png,
    next: score >= 0.95 ? 'the built walls match the drawing (score >= 0.95): judge the look in a preview' : `fix ${worst[0].view} first (iou ${worst[0].iou}): its regions say where (u, v metres)`,
  };
}
