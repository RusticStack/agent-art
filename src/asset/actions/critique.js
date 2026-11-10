// art_asset critique: spec (schema, help) only. The engine op is asset_critique in ../ops.js; the
// checks live in ../critique/checks/. Kept free of heavy imports: docs.js and mcp.js load it.
export default {
  action: 'critique',
  op: 'asset_critique',
  readOnly: true,
  summary: 'critique {name, checks?, full?, style?} = 3D geometry report: score 0-100 + issues, each with a fix',
  params: {
    name: { type: 'string', description: 'art_model model' },
    checks: { type: 'array', items: { type: 'string' }, description: 'ids (default all): sharp_edges interpenetration floating z_fighting open_mesh' },
    full: { type: 'boolean', description: 'all issues (default top 3 per check)' },
    style: { enum: ['pixel', 'smooth'], description: 'judge as (default the model\'s)' },
    class: { type: 'string', description: 'thresholds: weapon|character|prop|ship|structure' },
    view: { type: 'string', description: 'reserved' },
    max_triangles: { type: 'integer', minimum: 1, description: 'skip a check above (400000)' },
    budget_ms: { type: 'integer', minimum: 100, description: 'sampling checks time budget (4000)' },
  },
  required: ['name'],
  help: `critique {name, checks?:[ids], full?, style?:"pixel"|"smooth", class?, max_triangles?, budget_ms?}: geometry review of an art_model model (built without its UV atlas).
Reply: {model, style, class, score 0-100, verdict pass|needs_work|fail, issues:[{id, severity error|warning|info, part?|parts?, where?:{at:[x,y,z]}|{bbox:{min,max}}, measure:{numbers}, message, fix}], more?:{<check>: issues not shown}, metrics:{<check>: {numbers, ms}, model:{triangles, parts, unit, size, ms}}, checked:[ids], skipped:[{id, why}], next}.
Every fix is a call you can make now (art_model update {set:{<part>:{..}}}, remesh, ...) or says what to do today when the proper option is not there yet. Parts are named by name, else index; parts made by an assembly read "<assembly>/<type>#<i>" and their fix moves or edits the assembly.
CHECKS (units: px in pixel style, 32 px = 1 m; m in smooth):
- sharp_edges: share of the hard-edge length that is razor sharp. Hard = dihedral above the class crease angle (30 deg) with split shading normals (smooth-shaded facets are not edges). Bevelled = one of the two faces is a strip no wider than max(4 x class bevel width, 1/5 of the part's smallest side) and the angle is <= 60 deg. Edges buried in or touching other parts do not count. Worst parts first; fix: bevel (box, wall, floor, slab, ledge), a chamfered revolve for cylinders / cones, chamfered outlines for shape / hull (bevel on every part type is planned). Boundary edges: metrics.boundary_len.
- interpenetration: solid parts overlapping in volume with no boolean between them; depth = thinnest side of the overlap region (sampled), volume estimated. Overlaps thinner than the class tolerance (prop 1 cm, ship 4 cm) are designed seams and ignored; touching / resting is fine; boolean cutters and partners are skipped; merge:true models skip the check. Fix: move the smaller part by the vector given, or join it (boolean:"union").
- floating: groups of parts attached to nothing (farther than the class contact distance from the body, prop 5 mm). Lights, markers, fog cards, god rays, decals, neon and holograms may float. Fix: the move vector that closes the gap.
- z_fighting: faces of different parts in one plane (within 1 mm for props) that overlap by more than the class minimum area; same facing = error; back-to-back only when one part is see-through. Fix: offset the smaller part along the normal.
- open_mesh: parts that should be closed (not planes, decals, cards, greebles) with open, non-manifold or flipped edges (T-junctions are not holes). Fix: the part's cap option, boolean_method:"robust", or remesh {method:"cleanup"}.
STYLE: pixel (the art_model default) keeps hard edges and kit overlaps on purpose: geometry issues come back as info and do not lower the score. smooth: warnings and errors. style:"smooth" judges a pixel model as smooth would.
CLASSES: weapon, character, prop (default), ship (ship templates), structure; also the art_model budget classes (fighter, dropship, room, building, ...). class:"ship" or def.class sets the thresholds.
SCORE: 100 - sum over checks of min(35, 15 per error + 5 per warning); sharp_edges instead loses 35 x (share - limit) / (1 - limit) (limit: prop 0.3, ship 0.35). verdict: fail = any error or score < 50; needs_work = any warning or score < 85; else pass.
SIZE + COST: top 3 issues per check (errors first), trimmed to about 8000 characters, and more:{check:n}; full:true lists all. Each check's ms is in metrics; a check above max_triangles is skipped with the reason; interpenetration and z_fighting stop at budget_ms and report truncated.
LOOP: critique -> apply the first fix -> critique again (next says what to do).`,
};
