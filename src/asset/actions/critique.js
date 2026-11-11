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
    full: { type: 'boolean', description: 'all issues (cap 24000 chars)' },
    offset: { type: 'integer', minimum: 0, description: 'page start' },
    part: { type: 'string', description: 'one part\'s issues' },
    style: { enum: ['pixel', 'smooth'], description: 'judge as (default the model\'s)' },
    class: { type: 'string', description: 'thresholds: weapon|character|prop|ship|structure' },
    max_triangles: { type: 'integer', minimum: 1, description: 'skip a check above (400000)' },
    budget_ms: { type: 'integer', minimum: 100, description: 'time budget (4000)' },
  },
  required: ['name'],
  help: `critique {name, checks?:[ids], full?, offset?, part?, style?:"pixel"|"smooth", class?, max_triangles?, budget_ms?}: geometry review of an art_model model (built without its UV atlas).
Reply: {model, style, class, thresholds, score 0-100|null, verdict pass|needs_work|fail|incomplete|not_scored, issues:[{id, severity error|warning|info, part?|parts?, copy?|copies?, where?, measure, message, fix, fix_kind, apply?, verified?:{score_after, issues_after}, unverified?, similar?:{count, parts}}], more?:{<check>: not shown}, progress:{<check>: {issues, amount}}, metrics, checked, skipped, incomplete?, next}.
FIXES ARE VERIFIED: each candidate edit is applied to a copy in memory, rebuilt and judged by every check; the first strictly better one (issue gone, nothing new, no other issue grows over 5%, score not lower) is fix_kind "command" (fix = the call in words then the exact call; apply = the same call; verified = what a re-critique shows). Else "advice" (what was tried, why refused; never a refused call); out of time: advice marked unverified. Moves keep the design: at most 25% of the part's size (a floating gap: its own size), a centred part stays centred, same face of the other part, rig nodes / socket / clip / pose targets never move. Mirror / array copies are judged one by one; a move maps back through mirror, array, assembly frames or on_hull lift; boolean parts joined to a moved part move with it.
CHECKS (the model's units: px for pixel models, 32 px = 1 m, also when judged as smooth):
- sharp_edges: per part: a part is sharp when over the class share (prop 30%) of its exposed hard-edge length is razor sharp (dihedral over the crease angle, split normals, no narrow bevel strip; concave and buried edges skipped). Other parts never dilute it; big parts are errors. Fix: bevel (box-like) or a chamfered revolve (cylinder, cone); else advice.
- interpenetration: solid parts overlapping in volume without a boolean, confirmed on the triangles; merge:true models too (merge only drops touching faces). Overlaps thinner than the class tolerance with a short way out are designed sinks. Each overlap is classified: graze (way out along the contact normal < 15% of the part and < 10 cm): warning, moved out along that normal; seated (inserted / passing through, contained on two axes): a rig joint, rig node or assembly part is info "kept separate", two free opaque parts a low warning fixed by a union ("B stops being a separate part"), see-through parts info or advice; clip (the rest): design-keeping moves, then a union, else advice. Copies of one part overlapping: one warning.
- floating: shells attached to nothing (exact triangle distance over the contact distance, prop 5 mm); lights, markers, cards, decals, neon, holograms may float. Fix: move the group to contact (or just past it); a gap wider than the group is advice.
- z_fighting: faces of different parts in one plane overlapping over the class area; same facing = error; back to back only with a see-through part. Fix: offset either part.
- open_mesh: parts that should be closed with open, non-manifold or flipped edges (T-junctions and merge-sealed edges are not holes). Fix: cap option, boolean_method:"robust", a whole revolve; remesh is advice.
STYLE: pixel (default) keeps hard edges on purpose: geometry issues are info, score null, verdict not_scored. smooth: scored. style:"smooth" judges a pixel model as smooth.
CLASSES: weapon, character, prop (default), ship (ship templates), structure, and the art_model budget classes (fighter, room, ...); an unknown class fails with the list.
SCORE: each issue weighs 15 (error), 5 (warning), 0 (info); a sharp part by its size, a seated overlap 2; score = 100 x 85 / (85 + total): one error = 85, never 0, adding a defect lowers it, fixing one raises it. Verdict = the worst issue: error fail, warning needs_work, else pass. A check over max_triangles, failed or out of time: incomplete, score null, partial_score; next says how to run it. KIT ASSEMBLIES (landing_gear, turret, ...): what lies inside one copy is one kit_internal info line per type, not scored.
SIZE: top 3 per check, alike issues grouped (x37 similar: names, one example fix), reply capped at 8000 chars (full:true 24000); offset:n pages, part:"name" filters; more counts the rest. budget_ms (4000) covers build, checks and verification.
LOOP: critique -> apply the first command -> critique again (next shows progress per check); stop at advice.`,
};
