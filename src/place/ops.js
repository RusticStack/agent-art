// art_model build_place (P1) and the plan hooks of the blueprint and compare actions. build_place turns the stored
// blueprint.plan into parts (src/place/build.js; ids "pl:<zone id>", a rebuild replaces exactly those and keeps every
// hand-made part), designs the pieces fill zones need (the E5 dress pieces, art_asset design) and places them along the
// drawn path or over the drawn area.
import fs from 'node:fs';
import { modelDefs } from '../modelstore.js'; // not from modelops.js: that import made a cycle (X5)
import { validatePlan, planSheet, normPlan, plen, pointAt, offsetOutline, levelAt } from './plan.js';
import { placeParts } from './build.js';
import { comparePlan } from './compare.js';
import { normPath, sheetImage, inside } from '../model/blueprint.js';
import { textPixels } from '../structures.js';
import { encodePNG } from '../png.js';
import { pieceOf, modelNameOf, PIECE_ORDER } from '../scene/dressing.js';
import { archetypeIds } from '../archetype/index.js';
import { hasArch, archParts, withArch, archSheets } from '../arch/ops.js';
import { hullsOf } from '../arch/inhull.js';

const PL = 'pl:';
const isPl = (p) => p && typeof p.id === 'string' && p.id.startsWith(PL);
const r3 = (v) => Math.round(v * 1000) / 1000;

/** The blueprint report with the plan's checks merged in. */
export function withPlan(rep, bp) {
  rep = withArch(rep, bp); // B1: buildings and rooms
  if (!bp || typeof bp !== 'object' || (!bp.plan && !bp.elevations)) return rep;
  const p = validatePlan(bp);
  return { ...rep, ok: rep.ok && p.ok, counts: { ...(rep.counts ?? {}), plan: p.counts }, ...(p.levels ? { levels: p.levels } : {}), problems: [...(rep.problems ?? []), ...p.problems].slice(0, 20), ...(p.warnings?.length ? { warnings: p.warnings } : {}) };
}
/** Sheets of the plan (top-down) and of each wall elevation. -> {images, info} */
export function planSheets(bp, { width = 1024, views } = {}) {
  const images = [], info = [];
  if (!bp || typeof bp !== 'object') return { images, info };
  if (bp.plan && (!views || views.includes('plan'))) {
    try { const im = planSheet(bp, { width, textPixels }); images.push(im); info.push({ view: 'plan', zones: (bp.plan.zones ?? []).length, points: (bp.plan.points ?? []).length, px_per_m: r3(im.scale_px_per_m) }); } catch (e) { info.push({ view: 'plan', error: e.message }); }
  }
  for (const [id, ev] of Object.entries(bp.elevations ?? {})) {
    if (views && !views.includes('elevations') && !views.includes(id)) continue;
    try {
      const paths = (ev?.paths ?? []).map((p, i) => ({ depth: 0.3, ...p })).map((p, i) => normPath(p, 'side', i)).map((p, k) => ({ ...p, k })).sort((a, b) => a.layer - b.layer || a.k - b.k);
      if (!paths.length) continue;
      const im = sheetImage({ views: { side: paths }, materials: bp.materials ?? null }, 'side', { width: Math.round(width * 0.6) });
      images.push(im); info.push({ view: `elevation ${id}`, paths: paths.length, px_per_m: r3(im.scale_px_per_m) });
    } catch (e) { info.push({ view: `elevation ${id}`, error: e.message }); }
  }
  const ar = archSheets(bp, { width, views }); // B1: buildings, rooms, facade elevations
  images.push(...ar.images); info.push(...ar.info);
  return { images, info };
}

/** Positions of a fill zone: along its path (spacing, offset to the left) or on a grid over its outline. */
export function fillPlacements(P, z, base) {
  const out = [], sp = z.spacing, off = Number(z.offset ?? 0);
  const facing = z.facing ?? (z.path ? (off > 0 ? 'right' : 'left') : 'in');
  if (z.path) {
    const L = plen(z.path), n = Math.max(1, Math.floor(L / sp + 1e-9) + (z.ends === false ? -1 : 1));
    const s0 = z.ends === false ? sp : (L - (n - 1) * sp) / 2;
    for (let k = 0; k < n; k++) {
      const s = s0 + k * sp;
      if (s < -1e-9 || s > L + 1e-9) continue;
      const q = pointAt(z.path, s), left = [-q.t[1], q.t[0]], at = [q.p[0] + left[0] * off, q.p[1] + left[1] * off];
      const dir = facing === 'along' ? q.t : facing === 'right' ? [-left[0], -left[1]] : Array.isArray(facing) ? [facing[0] - at[0], facing[1] - at[1]] : left;
      out.push({ at, dir });
    }
  } else {
    const inner = offsetOutline(z.pts, -Math.min(sp / 2, 0.5)), xs = z.pts.map((p) => p[0]), zs = z.pts.map((p) => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    for (let x = cx - Math.floor((cx - Math.min(...xs)) / sp) * sp; x <= Math.max(...xs); x += sp) for (let y = cz - Math.floor((cz - Math.min(...zs)) / sp) * sp; y <= Math.max(...zs); y += sp) {
      const at = [x, y];
      if (!inside(at, inner)) continue;
      const dir = facing === 'in' ? [cx - x, cz - y] : facing === 'out' ? [x - cx, y - cz] : Array.isArray(facing) ? [facing[0] - x, facing[1] - y] : [0, 1];
      out.push({ at, dir: Math.hypot(...dir) > 1e-6 ? dir : [0, 1] });
    }
  }
  return out.map((o) => ({ ...o, y: z.on || z.base !== undefined ? base : levelAt(P, o.at, z.on)?.h ?? base }));
}

export const PLACE_OPS = {
  /** build_place {name, force?, fills?:true, prefix?:"place"}: blueprint.plan -> parts (replaces the last build_place). */
  model_build_place(a) {
    const def = modelDefs(this).get(a.name);
    if (!a.name) throw new Error('build_place needs name (the model whose blueprint has a plan, buildings or rooms)'); // K2
    if (!def) throw new Error(`no model "${a.name}": blueprint {name, blueprint:{units:"m", plan:{zones:[..], points:[..]}}} creates it (art_help {topic:"3d", section:"place"})`);
    const bp = def.blueprint;
    if (!bp || (!bp.plan && !hasArch(bp))) throw new Error(`model "${a.name}" has no plan, buildings or rooms: blueprint {name, blueprint:{units:"m", plan:{zones:[{id:"plaza", kind:"level", pts:[[x,z],..], h:0}]}}} first (buildings: art_help {topic:"3d", section:"building"}; rooms: section "interior")`);
    if (def.style !== 'smooth') throw new Error(`model "${a.name}" is in the pixel style; a place plan builds in metres: use a new name`);
    const rep = withArch(bp.plan ? validatePlan(bp) : { ok: true, problems: [] }, bp);
    if (!rep.ok && !a.force) return { model: a.name, built: false, problems: rep.problems, next: 'fix the plan (blueprint {name, blueprint}) and build again; force:true builds it anyway' };
    if (a.lod === 'far') return buildFar(this, a, bp);
    if (a.lod !== undefined) throw new Error('lod must be "far" (the skyline version of the buildings, written to <name>_far)');
    const { parts, counts, fills, notes, plan, arch } = bp.plan ? placeParts(bp) : { parts: [], counts: {}, fills: [], notes: [], plan: null, arch: [] };
    const ar = hasArch(bp) ? archParts(bp, { zones: arch, hulls: hullsOf(def.parts) }) : null; // B1: buildings and rooms (T1: rooms inside a build_hull part)
    if (ar) { parts.push(...ar.parts); Object.assign(counts, ar.counts); notes.push(...ar.notes); }
    const made = parts.map(({ keep_target, ...p }) => ({ ...p, id: `${PL}${p.id}`, ...(p.target !== undefined ? { target: keep_target ? p.target : `${PL}${p.target}` } : {}), ...(p.lining_wrap ? { lining_wrap: { ...p.lining_wrap, liner: `${PL}${p.lining_wrap.liner}` } } : {}) })); // X1: the lining a wall part bends onto // keep_target: a cutter of a hand-made part (T1)
    // fills: design the dress pieces they need (once; reused after), then place them
    const fillNotes = [];
    const prefix = a.prefix ?? 'place', ids = new Set(archetypeIds());
    for (const { zone: z, base } of a.fills === false ? [] : fills) {
      let model = z.model;
      if (!model) {
        const pc = pieceOf(z.piece);
        if (!pc) { fillNotes.push(`fill "${z.id}": unknown piece "${z.piece}" (pieces: ${PIECE_ORDER.join(', ')}; or model:"<model name>")`); continue; }
        model = modelNameOf(prefix, z.piece);
        if (!modelDefs(this).get(model)) {
          if (!ids.has(pc.archetype)) { fillNotes.push(`fill "${z.id}": piece "${z.piece}" has no archetype here`); continue; }
          try { this.run('asset_design', { name: model, archetype: pc.archetype, choices: pc.choices ?? {}, seed: 1 + PIECE_ORDER.indexOf(z.piece), replace: true }); }
          catch (e) { fillNotes.push(`fill "${z.id}": designing ${z.piece} failed: ${e.message.slice(0, 140)}`); continue; }
        }
      } else if (!modelDefs(this).get(model)) { fillNotes.push(`fill "${z.id}": no model "${model}"`); continue; }
      const at = fillPlacements(plan, z, base);
      at.forEach((q, i) => made.push({ type: 'model', model, id: `${PL}${z.id}_${i + 1}`, name: `${z.id}_${i + 1}`, at: [r3(q.at[0]), r3(q.y), r3(q.at[1])], facing: [r3(q.at[0] + q.dir[0]), r3(q.at[1] + q.dir[1])], float: true }));
      fillNotes.push(`fill "${z.id}": ${at.length} x ${model}`);
    }
    const keep = (def.parts ?? []).filter((p) => !isPl(p) && !(p.hidden && p.id === 'bp:placeholder'));
    // T3 (P14): a plan-built place is a scene, so art_asset dress / critique take it (intent from the call, else plaza)
    const scene = bp.plan && !(def.scene && typeof def.scene === 'object') ? { scene: { intent: a.intent ?? 'plaza' } } : {};
    const r = this.run('model_update', { name: a.name, parts: [...keep, ...made], ...scene });
    return {
      model: a.name, built: counts, parts: made.length, triangles: r.triangles, ...(r.size_m ? { size_m: r.size_m } : {}),
      ...(notes.length || fillNotes.length ? { notes: [...notes, ...fillNotes].slice(0, 16) } : {}), ...(rep.warnings?.length ? { warnings: rep.warnings } : {}), ...(r.warnings ? { model_warnings: r.warnings } : {}),
      ...(ar?.lights.length ? { lights: { count: ar.lights.length, kinds: countBy(ar.lights.map((l) => l.kind)), runtime: 'light parts export as light_<n> nodes (extras.light); haze and shafts are additive cards in the glb' } } : {}),
      ...(ar?.cameras.length ? { cameras: ar.cameras.slice(0, 4) } : {}),
      next: ar?.cameras.length ? `preview {name:"${a.name}", renderer:"three", views:[${JSON.stringify(ar.cameras[0])}]} = the seat eye view` : bp.plan ? `preview {name:"${a.name}", renderer:"three", shots:["aerial","eye"]}; compare {name:"${a.name}", views:["plan"]} checks the heights against the plan` : `preview {name:"${a.name}", renderer:"three", shots:["aerial","eye"]}; build_place {name:"${a.name}", lod:"far"} = the skyline version`,
    };
  },
};
const countBy = (L) => L.reduce((o, k) => ((o[k] = (o[k] ?? 0) + 1), o), {});
/** build_place {lod:"far"}: the buildings' skyline version (masses, roofs, facades painted on decals) into <name>_far. */
function buildFar(engine, a, bp) {
  if (!bp.buildings) throw new Error('lod:"far" needs blueprint.buildings (rooms have no far version)');
  const P = bp.plan ? placeParts(bp) : { arch: [] };
  const r0 = archParts({ ...bp, rooms: undefined }, { zones: P.arch, far: true });
  const out = a.out ?? `${a.name}_far`, parts = r0.parts.map((p) => ({ ...p, id: `${PL}${p.id}` }));
  if (!modelDefs(engine).get(out)) engine.run('model_create', { name: out, style: 'smooth', class: 'structure', normals: 'flat', unwrap: false, parts });
  else engine.run('model_update', { name: out, parts: [...(modelDefs(engine).get(out).parts ?? []).filter((p) => !isPl(p)), ...parts] });
  const r = engine.run('model_info', { name: out });
  return { model: out, from: a.name, built: r0.counts, parts: parts.length, triangles: r.triangles ?? r.tris, next: `preview {name:"${out}", renderer:"three"}; export {name:"${out}"} for the skyline` };
}

/** compare {views:["plan"]} on a place: the height map check. Called by model_compare. */
export function comparePlace(engine, def, built, k, bp, a, exportPath) {
  const r = comparePlan(bp, built.mesh, k, built.shift || [0, 0, 0], { size: Math.max(64, Math.min(1024, Math.round(Number(a.size ?? 480)) || 480)), tolerance: a.tolerance ?? 0.1 });
  const png = encodePNG(r.img.width, r.img.height, r.img.data);
  const file = exportPath(engine, def, { path: a.path ?? `${def.name}.compare.png` }, '.png');
  fs.writeFileSync(file, png);
  const worst = r.zones[0];
  return {
    model: def.name, against: 'plan', views: [{ view: 'plan', score: r.score, tolerance_m: r.tolerance_m, zones: r.zones.slice(0, 16), regions: r.regions }],
    footprints: r.footprints.slice(0, 12), coverage: r.coverage.slice(0, 12), points: r.points, ...(r.sights.length ? { sights: r.sights } : {}), // T1 (P10)
    overlay: file, legend: 'grey = top height matches the plan, red = model higher or extra, blue = model lower or missing; plan outlines dark', image: png,
    next: r.score >= 0.95 ? `the heights match the plan (score >= 0.95)${r.footprints.some((f) => !f.found || Math.hypot(...(f.offset_m ?? [0, 0])) > 0.5) ? '; a footprint is off (footprints: offset_m)' : ''}${r.sights.some((s) => !s.clear) ? '; a sight line is blocked (sights: blocked_at)' : ''}: judge the look in a preview` : `fix ${worst ? `${worst.kind} "${worst.id}" (match ${worst.match})` : 'the plan'} first: the regions list says where the model is higher, lower or extra (x, z in metres)`,
  };
}
export { normPlan };
