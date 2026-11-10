// art_asset critique: spec (schema, help) only. The engine op is asset_critique in ../ops.js; the
// checks live in ../critique/checks/. Kept free of heavy imports: docs.js and mcp.js load it.
export default {
  action: 'critique',
  op: 'asset_critique',
  readOnly: true,
  summary: 'critique {name, checks?, full?, style?} = 3D geometry report: score 0-100 + issues, each with a fix (command + apply, or advice)',
  params: {
    name: { type: 'string', description: 'art_model model' },
    checks: { type: 'array', items: { type: 'string' }, description: 'check ids (default all)' },
    full: { type: 'boolean', description: 'all issues (default top 3 per check)' },
    style: { enum: ['pixel', 'smooth'], description: 'judge as (default the model\'s)' },
    class: { type: 'string', description: 'thresholds: weapon|character|prop|ship|structure' },
    max_triangles: { type: 'integer', minimum: 1, description: 'skip a check above (400000)' },
    budget_ms: { type: 'integer', minimum: 100, description: 'sampling checks time budget (4000)' },
  },
  required: ['name'],
  help: `critique {name, checks?:[ids], full?, style?:"pixel"|"smooth", class?, max_triangles?, budget_ms?}: geometry review of an art_model model (built without its UV atlas).
Reply: {model, style, class, thresholds, score 0-100|null, verdict pass|needs_work|fail|incomplete|not_scored, issues:[{id, severity error|warning|info, part?|parts?, copy?|copies?, where?:{at:[x,y,z]}|{bbox:{min,max}}, measure:{numbers}, message, fix, fix_kind, apply?}], more?:{<check>: issues not shown}, metrics:{<check>: {numbers, ms}, model:{triangles, parts, unit, size, ms}}, checked:[ids], skipped:[{id, why}], incomplete?:[ids], next}.
FIXES: fix_kind "command": fix holds one exact call and apply:{tool, args} is the same call (art_model update {name, set:{<part>:{..}}} | art_model remesh {..}); applying it as written clears the issue. fix_kind "advice": no single call does it today (assemblies, parts without a bevel option, copies that cannot move apart): fix says what to do. Parts are named by name, else index; parts made by an assembly read "<assembly>/<type>#<i>". Mirror / array copies are judged one by one (copy / copies = copy index): a move of one copy is mapped back through its mirror or array onto the part's at, so the other copies move with it.
CHECKS (units: px in pixel style, 32 px = 1 m; m in smooth):
- sharp_edges: share of the hard-edge length that is razor sharp. Hard = dihedral above the class crease angle (30 deg) with split shading normals (smooth-shaded facets are not edges). Bevelled = one of the two faces is a strip no wider than max(4 x class bevel width, 1/5 of the part's smallest side) and the angle is <= 60 deg. Edges buried in or touching other parts do not count. Worst parts first; fix: bevel (box, wall, floor, slab, ledge); cylinders, cones and revolves become a revolve whose profile corners are chamfered (no turn over 58 deg, smooth shaded); prisms, hulls, shapes: advice (bevel on every part type is planned). Boundary edges: metrics.boundary_len.
- interpenetration: solid parts (and copies of one part) overlapping in volume with no boolean between them, confirmed on the real triangles (crossing surfaces or a point deep inside both; touching, resting and coincident walls are fine). depth = thinnest side of the overlap region (sampled), volume estimated. Overlaps thinner than the class tolerance (prop 1 cm, ship 4 cm) are designed seams and ignored; a boolean cutter's faces belong to its target; merge:true models skip the check. Fix: a part wholly inside another (contained) or passing through it is joined (boolean:"union") or deleted first; otherwise the shortest axis move that clears it, measured on the triangles, landing in contact (measure.clear_move). Copies of one part that overlap each other: one warning per part (move it off the mirror plane, or drop a mirror whose copies coincide).
- floating: groups of parts attached to nothing (exact triangle distance above the class contact distance, prop 5 mm; crossing or resting counts as attached). Lights, markers, fog cards, god rays, decals, neon and holograms may float. Fix: the move that closes the gap, for every part of the group.
- z_fighting: faces of different parts in one plane (within 1 mm for props) that overlap by more than the class minimum area; same facing = error; back-to-back only when one part is see-through. Fix: offset the smaller part halfway between the z-fight and contact distances (it stops fighting and still touches).
- open_mesh: parts that should be closed (not planes, decals, cards, greebles) with open, non-manifold or flipped edges (T-junctions are not holes). Fix: the part's cap option, boolean_method:"robust", or remesh {method:"cleanup"} (a new model, out).
STYLE: pixel (the art_model default) keeps hard edges and kit overlaps on purpose: geometry issues come back as info and nothing is scored (score null, scored:false, verdict not_scored). smooth: warnings and errors, scored. style:"smooth" judges a pixel model as smooth would.
CLASSES: weapon, character, prop (default), ship (ship templates), structure; also the art_model budget classes (fighter, dropship, room, building, ...). class:"ship" sets the thresholds (an unknown class fails with the list); thresholds names the group used.
SCORE: 100 - sum over checks of min(35, 15 per error + 5 per warning); sharp_edges instead loses 35 x (share - limit) / (1 - limit) (limit: prop 0.3, ship 0.35). verdict: fail = any error or score < 50; needs_work = any warning or score < 85; else pass. A check over max_triangles, failed or stopped at budget_ms: verdict incomplete, score null (partial_score = the checks that ran), next names the checks and the call that runs them.
SIZE + COST: top 3 issues per check (errors first), trimmed to about 8000 characters, and more:{check:n}; full:true lists all. Each check's ms is in metrics; interpenetration and z_fighting stop at budget_ms and report truncated.
LOOP: critique -> apply the first issue's apply (or its fix text) -> critique again (next says what to do).`,
};
