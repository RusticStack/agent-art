// Place plan -> parts (P1). Every zone and point of blueprint.plan becomes one or more ordinary parts in metres (the
// stored model is smooth): terrace / relief / marking / fence / drawn_tree / rock_stack / tufts (src/place) and the
// existing places parts (ramp_path, stair_path, curved_wall, railing, planter_bed, pool, paving, deck, plate, light).
// Heights come from the plan: a zone stands on the level under it (or `on`), ramps and stairs run between the heights
// at their ends. Fill zones are returned separately (they need the engine to design their pieces: src/place/ops.js).
import { normPlan, levelAt, baseOf, endsOf, railLine, plen, pointAt, centroid, offsetOutline, edgeDist } from './plan.js';
import { normPath, materialFields } from '../model/blueprint.js';
import { inside } from '../model/blueprint.js';
import { stampRailParts } from './stamprail.js';
import { skylineParts, crowdParts, holoParts } from './extras.js';
import { ARCH_MATERIALS } from '../arch/building.js';

const r4 = (v) => Math.round(v * 1e4) / 1e4;
const P3 = (p, y) => [r4(p[0]), r4(y), r4(p[1])];
/** Options of a zone passed through to its part (only the ones that part knows; the rest are the plan's own). */
const pick = (z, keys) => Object.fromEntries(keys.filter((k) => z[k] !== undefined).map((k) => [k, z[k]]));
const RELIEF_KEYS = ['pattern', 'pitch', 'depth', 'angle', 'profile', 'guide', 'origin', 'tile', 'joint', 'step', 'jitter', 'tilt', 'thickness', 'inlays', 'rise', 'seed', 'color', 'color2', 'levels'];
const RELIEF_SURFACES = ['ridges', 'follow', 'rings', 'tiles', 'panels', 'steps', 'noise'];

/** Openings (kerb / coping gaps) on a level: where a ramp or stair end meets its edge. */
function openingsOf(P, lvl) {
  const out = [];
  for (const z of P.zones) {
    if (z.kind !== 'ramp' && z.kind !== 'stairs') continue;
    for (const p of [z.path[0], z.path[z.path.length - 1]]) if (edgeDist(p, lvl.pts) < 0.8) out.push([r4(p[0]), r4(p[1]), r4(z.w + 0.1)]);
  }
  return out;
}
/** The top of whatever a point stands on: a planter's soil, else its level. */
function groundAt(P, at, on) {
  for (const z of P.zones) if (z.kind === 'planter' && inside(at, z.pts)) return baseOf(P, z) + z.h - 0.07;
  return levelAt(P, at, on)?.h ?? 0;
}

/**
 * Parts of a plan (metres). -> {parts, counts:{kind: n}, fills:[{zone, base}], notes}
 */
export function placeParts(bp) {
  const P = normPlan(bp.plan);
  const parts = [], counts = {}, notes = [], fills = [], arch = [];
  const add = (z, part) => { parts.push(part); counts[z.kind] = (counts[z.kind] ?? 0) + 1; };
  for (const z of P.zones) {
    const base = baseOf(P, z);
    switch (z.kind) {
      case 'level': {
        let h = z.h - base, at = base;
        const onLevel = P.zones.some((q) => q.kind === 'level' && q !== z && q.h <= z.h + 1e-9 && inside(centroid(z.pts), q.pts));
        if (h < 0.03 && !onLevel) { at = z.h - 0.15; h = 0.15; } // a ground-level level: a 15 cm slab whose top is h
        else if (h < 0.03) { at = z.h - 0.03 - Math.max(0, -h); h = 0.03 + Math.max(0, -h); notes.push(`level "${z.id}" is level with what is under it: built as a 3 cm inlay`); }
        add(z, { type: 'terrace', id: z.id, points: z.pts.map((p) => p.map(r4)), h: r4(h), at: [0, r4(at), 0], edge: z.edge, openings: openingsOf(P, z), ...pick(z, ['bevel', 'kerb_h', 'kerb_w', 'clad_w', 'clad_t', 'color', 'side_color', 'edge_color']) });
        const s = z.surface;
        if (s === 'paving' || s === 'deck') parts.push({ type: s, id: `${z.id}_surface`, points: offsetOutline(z.pts, -(z.edge === 'kerb' ? 0.3 : 0.05)).map((p) => p.map(r4)), at: [0, r4(z.h), 0], ...(s === 'paving' ? { slab_t: 0.02, ...pick(z, ['pattern', 'pitch']) } : {}), ...(z.surface_color ? { color: z.surface_color } : {}) });
        else if (RELIEF_SURFACES.includes(s)) parts.push({ type: 'relief', id: `${z.id}_surface`, points: offsetOutline(z.pts, -(z.edge === 'kerb' ? 0.3 : 0.04)).map((p) => p.map(r4)), at: [0, r4(z.h - 0.02), 0], ...pick(z.relief ?? {}, RELIEF_KEYS), pattern: s, ...(z.surface_color ? { color: z.surface_color } : {}) });
        else if (s !== undefined && s !== 'plain') throw new Error(`level "${z.id}": surface must be plain, paving, deck or a relief pattern (${RELIEF_SURFACES.join(', ')})`);
        break;
      }
      case 'ramp': case 'stairs': {
        const e = endsOf(P, z), L = plen(z.path);
        let acc = 0;
        const path = z.path.map((p, i) => { if (i) acc += Math.hypot(p[0] - z.path[i - 1][0], p[1] - z.path[i - 1][1]); return P3(p, e.h0 + (e.h1 - e.h0) * (acc / Math.max(L, 1e-9))); });
        add(z, { type: z.kind === 'ramp' ? 'ramp_path' : 'stair_path', id: z.id, path, w: z.w, curve: z.curve ?? 'linear', railing: z.railing ?? 'none', ...pick(z, ['color', 'rail_h', 'riser', 'tread', 'kerbs', 'edge_color', 'infill']) });
        break;
      }
      case 'wall': {
        let y0 = base, h = z.h;
        if (z.retaining) {
          // a retaining wall: from the lowest level at its line to the highest, plus a parapet of h (default 0.1 m)
          const mid = pointAt(z.path, plen(z.path) / 2).p, hs = P.zones.filter((q) => q.kind === 'level' && (inside(mid, q.pts) || edgeDist(mid, q.pts) < 0.35)).map((q) => q.h);
          const lo = Math.min(0, ...hs), hi = Math.max(lo, ...hs);
          y0 = lo; h = hi - lo + (z.parapet ?? 0.1);
        }
        const ev = bp.elevations?.[z.id];
        if (ev) { for (const p of elevationParts(z, ev, y0, bp.materials)) add(z, p); break; }
        add(z, { type: 'curved_wall', id: z.id, path: z.path.map((p) => P3(p, 0)), h: r4(h), thickness: z.w, windows: false, curve: z.curve ?? 'linear', at: [0, r4(y0), 0], ...pick(z, ['color', 'coping', 'edge_color']) });
        break;
      }
      case 'railing': {
        const L = railLine(P, z), y = L.host ? (L.host.kind === 'level' ? L.host.h : baseOf(P, L.host) + (L.host.h ?? 0)) : base;
        const path = L.path.map((p) => P3(p, 0)), metal = z.material === 'metal';
        if (z.stamp !== undefined) { // T3 (P9): posts + handrail, a stamp in every bay
          const every = z.post_every ?? 1.5, post_w = metal ? 0.05 : 0.09, rail_w = metal ? 0.035 : 0.05;
          add(z, { type: 'fence', id: z.id, path, closed: L.closed, h: z.h, style: 'rails', rails: 0, kind: metal ? 'metal' : 'timber', at: [0, r4(y), 0], ...(metal ? { material: { metal: 0.75, rough: 0.35 } } : {}), ...pick(z, ['post_every', 'color', 'post_color']) });
          const sr = stampRailParts(z, L.path, L.closed, y, { every, post_w, rail_w, h: z.h, stamps: bp.stamps, materials: { ...ARCH_MATERIALS, ...(bp.materials ?? {}) } });
          for (const p of sr.parts) add(z, p);
        } else if (['rails', 'slats', 'panel'].includes(z.style))add(z, { type: 'fence', id: z.id, path, closed: L.closed, h: z.h, style: z.style, kind: metal ? 'metal' : 'timber', at: [0, r4(y), 0], ...(metal ? { material: { metal: 0.75, rough: 0.35 } } : {}),...pick(z, ['post_every', 'color', 'post_color', 'slat_w', 'gap', 'rails']) });
        else add(z, { type: 'railing', id: z.id, path, closed: L.closed, h: z.h, infill: z.style, curve: 'linear', at: [0, r4(y), 0], ...pick(z, ['post_every', 'glass_color']) });
        break;
      }
      case 'planter': add(z, { type: 'planter_bed', id: z.id, points: z.pts.map((p) => p.map(r4)), h: z.h, at: [0, r4(base), 0], ...pick(z, ['color', 'soil_color', 'kerb_w', 'bench']) }); break;
      case 'water': add(z, { type: 'pool', id: z.id, points: z.pts.map((p) => p.map(r4)), depth: z.depth, at: [0, r4(base), 0], ...pick(z, ['sunk', 'color', 'water_color', 'rim_w']) }); break;
      case 'walk': {
        const type = z.surface === 'deck' ? 'deck' : 'paving';
        add(z, { type, id: z.id, ...(z.pts ? { points: z.pts.map((p) => p.map(r4)) } : { path: z.path.map((p) => P3(p, 0)), w: z.w }), at: [0, r4(base), 0], ...(type === 'paving' ? { slab_t: 0.02, ...pick(z, ['pattern', 'pitch']) } : {}), ...pick(z, ['color']) });
        break;
      }
      case 'building': if (bp.buildings?.[z.building ?? z.id]) { arch.push({ zone: z, base }); counts.building = (counts.building ?? 0) + 1; break; } // B1: a drawn building (src/arch)
        add(z, { type: 'plate', id: z.id, points: z.pts.map((p) => p.map(r4)), plane: 'xz', t: z.h, grow: 'out', chamfer: 0.04, color: z.color ?? '#c9cdd2', at: [0, r4(base), 0] }); break;
      case 'relief': add(z, { type: 'relief', id: z.id, points: z.pts.map((p) => p.map(r4)), at: [0, r4(base), 0], ...pick(z, RELIEF_KEYS) }); break;
      case 'marking': add(z, { type: 'marking', id: z.id, ...(z.pts ? { points: z.pts.map((p) => p.map(r4)) } : { path: z.path.map((p) => p.map(r4)), w: z.w }), at: [0, r4(base), 0], ...pick(z, ['dash', 'color', 'lift', 'holes']) }); break;
      case 'fill': fills.push({ zone: z, base }); counts.fill = (counts.fill ?? 0) + 1; break;
      case 'skyline': { const s = skylineParts(z, bp, base); parts.push(...s.parts); counts.skyline = (counts.skyline ?? 0) + s.blocks; break; } // T3 (P8)
      case 'crowd': { const s = crowdParts(z, P); parts.push(...s.parts); counts.crowd = (counts.crowd ?? 0) + s.figures; if (s.figures < s.asked) notes.push(`crowd \"${z.id}\": ${s.figures} of ${s.asked} figures fit at gap ${z.gap ?? 0.8} m`); break; }
      default: break;
    }
  }
  for (const p of P.points) {
    const y = groundAt(P, p.at, p.on), at = P3(p.at, y), seed = p.seed ?? p.i + 1, over = p.part ?? {};
    const yaw = p.yaw ? { rotate: [0, p.yaw, 0] } : {};
    if (p.kind === 'tree') parts.push({ type: 'drawn_tree', id: p.id, h: p.size ?? 5, seed, at, ...yaw, ...over });
    else if (p.kind === 'rock') parts.push({ type: 'rock_stack', id: p.id, size: p.size ?? 1, count: p.count ?? 1, seed, at, ...yaw, ...over });
    else if (p.kind === 'grass') parts.push({ type: 'tufts', id: p.id, r: (p.size ?? 1.5) / 2, seed, at, ...over });
    else if (p.kind === 'light') {
      const h = p.size ?? 3.2;
      parts.push({ type: 'cylinder', id: `${p.id}_pole`, r: 0.05, h, segments: 8, color: '#3b424a', at: [at[0], r4(y + h / 2), at[2]] });
      parts.push({ type: 'cylinder', id: `${p.id}_lamp`, r: 0.16, h: 0.12, segments: 12, color: '#fff2c8', material: { emissive: { color: '#fff2c8', strength: 3 } }, at: [at[0], r4(y + h + 0.06), at[2]] });
      parts.push({ type: 'light', id: `${p.id}_light`, kind: 'point', color: '#ffe7b0', intensity: 1.2, range: 8, at: [at[0], r4(y + h - 0.1), at[2]] });
    } else if (p.kind === 'prop') { const s = p.size ?? 0.6; parts.push({ type: 'box', id: p.id, w: s, h: s, d: s, color: p.color ?? '#b070d0', at: [at[0], r4(y + s / 2), at[2]], ...yaw, ...over }); }
    else if (p.kind === 'holo') parts.push(...holoParts(p, y)); // T3 (P8)
    else if (p.kind === 'model') parts.push({ type: 'model', id: p.id, model: p.model, at, ...(p.yaw ? { yaw: p.yaw } : {}), float: true });
    counts[p.kind] = (counts[p.kind] ?? 0) + 1;
  }
  return { parts: parts.map((q) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined))), counts, fills, notes, plan: P, arch };
}

/**
 * A straight wall from its elevation: u = metres along the wall from its first point, v = height above the wall's base;
 * add paths = plates of the wall (depth [d0, d1] across it, + toward the left of the wall's direction; default the wall
 * thickness), cut paths = openings through every add path that holds them.
 */
export function elevationParts(z, ev, y0, mats) {
  const [A, B] = z.path, L = Math.hypot(B[0] - A[0], B[1] - A[1]), d = [(B[0] - A[0]) / L, (B[1] - A[1]) / L], n = [-d[1], d[0]];
  const paths = (ev.paths ?? []).map((p, i) => normPath({ depth: z.w, ...p }, 'side', i));
  const cuts = paths.filter((p) => p.op === 'cut');
  const to3 = (q, off) => [r4(A[0] + d[0] * q[0] + n[0] * off), r4(y0 + q[1]), r4(A[1] + d[1] * q[0] + n[1] * off)];
  const out = [];
  for (const p of paths.filter((q) => q.op === 'add').sort((a, b) => a.layer - b.layer)) {
    const mid = (p.depth[0] + p.depth[1]) / 2, t = p.depth[1] - p.depth[0];
    // a cut well inside the plate is a hole; one that reaches its rim (a door down to the floor) is a boolean cutter
    const inner = (c) => c.pts.every((q) => inside(q, p.pts) && edgeD(q, p.pts) > 0.005), over = (c) => c.pts.some((q) => inside(q, p.pts)) || p.pts.some((q) => inside(q, c.pts));
    const holes = cuts.filter(inner).map((c) => c.pts.map((q) => to3(q, mid)));
    const cutters = cuts.filter((c) => !inner(c) && over(c));
    out.push({ type: 'plate', id: `${z.id}_${p.id}`, points: p.pts.map((q) => to3(q, mid)), t: r4(t), grow: 'center', toward: [r4(n[0]), 0, r4(n[1])], ...(holes.length ? { holes } : {}), ...(p.bevel > 0 ? { chamfer: p.bevel } : {}), ...materialFields(p.material, mats ?? {}) });
    for (const c of cutters) out.push({ type: 'plate', id: `${z.id}_${p.id}_${c.id}`, points: c.pts.map((q) => to3(q, mid)), t: r4(t * 1.5 + 0.02), grow: 'center', toward: [r4(n[0]), 0, r4(n[1])], boolean: 'subtract', target: `${z.id}_${p.id}` });
  }
  return out;
}
export { centroid };
const edgeD = (q, P) => edgeDist(q, P);
