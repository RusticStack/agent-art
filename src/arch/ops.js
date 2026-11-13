// Buildings and rooms in build_place, the blueprint report and the sheets (B1). build_place builds blueprint.buildings
// (standalone, or on a plan's building zone of the same id / building:"<id>") and blueprint.rooms with the plan.
// build_place {lod:"far"} writes the far versions of the buildings into <name>_far (or out).
import { normBuilding, buildingParts, checkBuilding, archMats } from './building.js';
import { normRoom, shareOpenings, roomParts } from './room.js';
import { normHullRoom, hullRoomParts } from './inhull.js';
import { normBlueprint, sheetImage, expandPts } from '../model/blueprint.js';
import { planSheet } from '../place/plan.js';
import { textPixels } from '../structures.js';

export const hasArch = (bp) => !!(bp && typeof bp === 'object' && (bp.buildings || bp.rooms));
const r3 = (v) => Math.round(v * 1000) / 1000;
/** The plan's building zones (raw: outline and height, base 0), for checks and sheets before a build. */
export const planZones = (bp) => (bp.plan?.zones ?? []).filter((z) => z && z.kind === 'building' && z.pts).map((z) => { try { return { zone: { ...z, pts: expandPts(z.pts) }, base: 0 }; } catch { return null; } }).filter(Boolean);

/** Normalised buildings (with plan zone footprints / bases) and rooms. */
export function normArch(bp, zones = [], hulls = new Map()) {
  const notes = [], B = [], R = [];
  if (bp.buildings !== undefined && (typeof bp.buildings !== 'object' || Array.isArray(bp.buildings))) throw new Error('blueprint.buildings must be {"<id>": {tiers:[{pts, storeys}], facades?, roof?}} (art_help {topic:"3d", section:"building"})');
  if (bp.rooms !== undefined && (typeof bp.rooms !== 'object' || Array.isArray(bp.rooms))) throw new Error('blueprint.rooms must be {"<id>": {pts, h?, openings?, items?}} (art_help {topic:"3d", section:"interior"})');
  for (const [id, b] of Object.entries(bp.buildings ?? {})) {
    const z = zones.find((q) => (q.zone.building ?? q.zone.id) === id);
    let src = z && !b.tiers && !b.pts ? { ...b, pts: z.zone.pts.map(([x, zz]) => [x - (b.at?.[0] ?? 0), zz - (b.at?.[1] ?? 0)]), h: b.h ?? z.zone.h } : b;
    // Z3 (P7): a building drawn with its own tiers and no `at` stands on the plan zone that names it (the middle of
    // its ground footprint on the middle of the zone), not at the plan origin. at:[0,0] keeps the drawn coordinates.
    if (z && b && src === b && b.at === undefined) {
      try {
        const mid = (P) => { const xs = P.map((p) => p[0]), zs = P.map((p) => p[1]); return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2]; };
        const own = mid(expandPts(b.tiers?.[0]?.pts ?? b.pts)), want = mid(z.zone.pts), at = [Math.round((want[0] - own[0]) * 1000) / 1000, Math.round((want[1] - own[1]) * 1000) / 1000];
        if (at[0] || at[1]) { src = { ...b, at }; notes.push(`building ${id}: placed on its plan zone (at:[${at}]); give at:[x, z] to place it yourself`); }
      } catch { /* a bad outline is reported by normBuilding */ }
    }
    B.push(normBuilding(id, z ? { ...src, base: src.base ?? z.base } : src));
  }
  for (const [id, r] of Object.entries(bp.rooms ?? {})) R.push(r && r.inside_of !== undefined ? normHullRoom(id, r, bp, hulls.get(r.inside_of)) : normRoom(id, r)); // T1: rooms inside a hull
  const plain = R.filter((m) => !m.hull);
  if (plain.length) notes.push(...shareOpenings(plain));
  return { B, R, notes };
}
/** Parts of every building and room. -> {parts, counts, notes, lights, cameras} */
export function archParts(bp, { zones = [], far = false, hulls = new Map() } = {}) {
  const { B, R, notes } = normArch(bp, zones, hulls), parts = [], counts = {}, lights = [], cameras = [];
  for (const b of B) {
    const r = buildingParts(b, bp, { far });
    parts.push(...r.parts); notes.push(...r.notes, ...checkBuilding(b));
    counts[`building ${b.id}`] = Object.fromEntries(Object.entries(r.counts).filter(([, v]) => v));
  }
  if (!far) for (const m of R) {
    const r = m.hull ? hullRoomParts(m, bp, { hulls }) : roomParts(m, bp);
    parts.push(...r.parts); notes.push(...r.notes); lights.push(...r.lights); cameras.push(...r.cameras);
    counts[`room ${m.id}`] = Object.fromEntries(Object.entries(r.counts).filter(([, v]) => v));
  }
  return { parts, counts, notes, lights, cameras };
}
/** The blueprint report with building / room checks merged in. */
export function withArch(rep, bp) {
  if (!hasArch(bp)) return rep;
  const problems = [], warnings = [], counts = {};
  try {
    const { B, R, notes } = normArch(bp, planZones(bp));
    for (const b of B) { counts[`building ${b.id}`] = { tiers: b.tiers.length, storeys: b.tiers.reduce((s, t) => s + t.storeys, 0), facades: b.facades.length, h_m: r3(b.tiers[b.tiers.length - 1].y1 - b.base) }; warnings.push(...checkBuilding(b)); }
    for (const m of R) counts[`room ${m.id}`] = m.hull ? { inside_of: m.inside_of, length_m: r3(m.zb - m.za), floor_y: m.floor, openings: m.openings.length, items: (m.raw.items ?? []).length } : { walls: m.chain.segs.length, openings: m.openings.length, items: (m.raw.items ?? []).length };
    warnings.push(...notes);
    // the facades and wall drawings must expand and normalise (stamps, ids)
    for (const b of B) for (const f of b.facades) { try { normBlueprint({ units: 'm', views: { front: { paths: f.paths.map((p) => (p && p.depth === undefined && !p.revolve ? { ...p, depth: [0, 0.06] } : p)) } }, stamps: bp.stamps }); } catch (e) { problems.push(`building "${b.id}" facade "${f.id}": ${e.message}`); } }
  } catch (e) { problems.push(e.message); }
  return { ...rep, ok: rep.ok && !problems.length, counts: { ...(rep.counts ?? {}), ...counts }, problems: [...(rep.problems ?? []), ...problems].slice(0, 20), ...(warnings.length || rep.warnings?.length ? { warnings: [...(rep.warnings ?? []), ...warnings].slice(0, 12) } : {}) };
}
/** Sheets: the buildings' and rooms' plan (footprints, rooms, items) and each facade elevation. -> {images, info} */
export function archSheets(bp, { width = 1024, views } = {}) {
  const images = [], info = [];
  if (!hasArch(bp)) return { images, info };
  let A;
  try { A = normArch(bp, planZones(bp)); } catch (e) { return { images, info: [{ view: 'buildings', error: e.message }] }; }
  if (!views || views.includes('plan') || views.includes('rooms')) {
    const zones = [], points = [];
    for (const b of A.B) b.tiers.forEach((t) => zones.push({ id: `${b.id}_${t.id}`, kind: 'building', pts: t.pts, h: t.y1 }));
    for (const m of A.R) {
      zones.push({ id: `room_${m.id}`, kind: 'level', pts: m.pts, h: m.floor });
      // DS1: items are drawn as built (their part boxes, labelled) in the rooms plan the blueprint sheet adds; no identical circles here
    }
    try { const im = planSheet({ plan: { zones, points } }, { width, textPixels }); images.push(im); info.push({ view: 'plan (buildings, rooms)', buildings: A.B.length, rooms: A.R.length, px_per_m: r3(im.scale_px_per_m) }); } catch (e) { info.push({ view: 'plan (buildings, rooms)', error: e.message }); }
  }
  for (const b of A.B) for (const f of b.facades) {
    if (views && !views.includes('elevations') && !views.includes(f.id)) continue;
    try {
      const N = normBlueprint({ units: 'm', views: { front: { paths: f.paths.map((p) => (p && p.depth === undefined && !p.revolve ? { ...p, depth: [0, 0.06] } : p)) } }, stamps: bp.stamps, materials: archMats(bp) });
      if (!N.views.front.length) continue;
      const im = sheetImage(N, 'front', { width: Math.round(width * 0.6) });
      images.push(im); info.push({ view: `facade ${b.id}.${f.id}`, paths: N.views.front.length, px_per_m: r3(im.scale_px_per_m) });
    } catch (e) { info.push({ view: `facade ${b.id}.${f.id}`, error: e.message }); }
  }
  return { images, info };
}
