// Y5 joined bodies of a form: several masses become ONE closed solid (joinbody.js), so a seat made of boxes, a console
// stack, a hull section with its coaming or a pod on its arm is one body with chamfers across the joins.
//
//   form.bodies: [{id, of:[mass ids], chamfer?, fillet?, angle?:30, materials?:"keep"|"one", min_facet?}]  (or {<id>:{..}})
//   mass.join:   "<body id>"   (the same thing written on the masses; a body with no entry takes the defaults)
//
// The join runs on the finished meshes of the masses (after ops, mirror, skin detail and mass booleans), so every face
// keeps its mass id as its region tag, its material, its facet tone and its traced tone step. Decals, wires and rods
// are placed afterwards from the masses' own faces, as before. A mirrored form joins both sides: the body is whole.
import { Mesh } from './mesh.js';
import { joinSolid, solidReport } from './joinbody.js';
import { applyFeatures } from './bodyfeatures.js';
import { scaleFeatures } from './featurescale.js';
import { massIdOf } from './form.js';

const KEYS = ['id', 'of', 'chamfer', 'fillet', 'angle', 'materials', 'min_facet', 'features'];
export const FORM_BODY_HELP = 'bodies:[{id, of:[mass ids], chamfer?, fillet?, angle?:30, materials?:"keep"|"one", min_facet?, features?:[..]}] (metres) or join:"<body id>" on the masses';

/** The bodies of a built form: [{id, of:[mass ids], ..options}] from form.bodies and the masses' join fields. */
export function formBodies(built) {
  const raw = built.bodies, list = [];
  if (raw !== undefined && raw !== null) {
    if (typeof raw !== 'object') throw new Error(`form bodies must be a list. usage: ${FORM_BODY_HELP}`);
    const L = Array.isArray(raw) ? raw : Object.entries(raw).map(([id, b]) => ({ ...(b && typeof b === 'object' ? b : {}), id }));
    L.forEach((b, i) => {
      if (!b || typeof b !== 'object' || typeof b.id !== 'string' || !b.id) throw new Error(`form bodies[${i}] needs an id. usage: ${FORM_BODY_HELP}`);
      for (const k of Object.keys(b)) if (!KEYS.includes(k)) throw new Error(`form body "${b.id}": unknown field "${k}" (fields: ${KEYS.join(', ')})`);
      if (b.of !== undefined && !Array.isArray(b.of)) throw new Error(`form body "${b.id}": of must list mass ids, e.g. of:["seat_base", "seat_back"]`);
      if (b.materials !== undefined && !['keep', 'one'].includes(b.materials)) throw new Error(`form body "${b.id}": materials must be "keep" (every face keeps its mass's material) or "one" (the first mass's)`);
      for (const k of ['chamfer', 'fillet', 'min_facet']) if (b[k] !== undefined && !(Number(b[k]) >= 0)) throw new Error(`form body "${b.id}": ${k} must be a length in metres >= 0 (got ${JSON.stringify(b[k])})`);
      list.push({ ...b, of: (b.of ?? []).map(massIdOf) });
    });
  }
  const ids = new Set(built.masses.map((m) => m.id));
  for (const b of list) for (const id of b.of) if (!ids.has(id)) throw new Error(`form body "${b.id}": of "${id}" is not a mass (masses: ${[...ids].slice(0, 16).join(', ')})`);
  for (const m of built.masses) {
    if (m.join === undefined || m.join === null || m.join === false) continue;
    if (typeof m.join !== 'string' || !m.join) throw new Error(`form mass "${m.id}": join must be a body id, e.g. join:"seat" (masses with the same id become one solid)`);
    let b = list.find((x) => x.id === m.join);
    if (!b) list.push((b = { id: m.join, of: [] }));
    if (!b.of.includes(m.id)) b.of.push(m.id);
  }
  const seen = new Map();
  for (const b of list) for (const id of b.of) { if (seen.has(id) && seen.get(id) !== b.id) throw new Error(`form mass "${id}" is in body "${seen.get(id)}" and in body "${b.id}"; a mass joins one body`); seen.set(id, b.id); }
  return list.filter((b) => b.of.length);
}

/**
 * Join the bodies of a form. meshes: Map mass id -> finished mesh (replaced in place: the first member holds the body,
 * the others an empty mesh). k = internal units per metre. skip(m) = a mass that is not drawn. -> body records.
 */
export function joinFormBodies(built, meshes, k, skip, texOf = null) {
  const out = [];
  for (const b of formBodies(built)) {
    const mem = b.of.filter((id) => meshes.has(id) && !skip(id) && meshes.get(id).triangles > 0);
    if (!mem.length) continue;
    // the mass id is the region tag of its faces (tags survive the union; the form id is put back after it)
    for (const id of mem) for (const g of meshes.get(id).groups.values()) for (const f of g.faces || []) if (f.tag === undefined) f.tag = f.form ?? id;
    const first = meshes.get(mem[0]);
    const g0 = [...first.groups.values()].filter((g) => !g.overlay && g.idx.length).sort((x, y) => y.idx.length - x.idx.length)[0];
    const r = joinSolid(mem.map((id) => meshes.get(id)), { chamfer: Number(b.chamfer ?? 0) * k, fillet: Number(b.fillet ?? 0) * k, angle: b.angle, one: b.materials === 'one' ? g0?.tex ?? null : null, min_facet: Number(b.min_facet ?? 0) * k });
    let m = r.mesh, feats = null;
    // features drawn on the body (metres), each a region of its own
    if (b.features !== undefined) { const fr = applyFeatures(m, scaleFeatures(b.features, k), { tex: texOf, base: g0?.tex }); m = fr.mesh; feats = fr.report; Object.assign(r.stats, solidReport(m)); }
    for (const g of m.groups.values()) for (const f of g.faces || []) if (f.form === undefined && mem.includes(f.tag)) f.form = f.tag;
    // overlay quads of the members (skin decals) ride along untouched
    for (const id of mem) for (const [key, g] of meshes.get(id).groups) if (g.overlay) m.add({ groups: new Map([[key, g]]) });
    mem.forEach((id, i) => meshes.set(id, i ? new Mesh() : m));
    const s = r.stats;
    out.push({ id: b.id, masses: mem, triangles: s.triangles, closed: s.closed, manifold: s.manifold, shells: s.shells, self_intersections: s.self_intersections, chamfered_edges: s.chamfered_edges, fillets: s.fillets, ...(feats ? { features: feats } : {}), ...(s.notes || (feats && feats.some((f) => f.note)) ? { notes: [...(s.notes ?? []), ...(feats ?? []).filter((f) => f.note).map((f) => f.note)] } : {}) });
  }
  return out;
}
