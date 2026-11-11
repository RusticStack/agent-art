// art_asset critique: spec (schema, help) only. The engine op is asset_critique in ../ops.js; the
// checks live in ../critique/checks/. Kept free of heavy imports: docs.js and mcp.js load it.
export default {
  action: 'critique',
  op: 'asset_critique',
  readOnly: true,
  summary: 'critique {name} = geometry score + issues, each with a fix',
  // (defaults, caps and the class list are in the help: the tool list stays short)
  params: {
    name: { type: 'string', description: 'art_model model' },
    checks: { type: 'array', items: { type: 'string' }, description: 'check ids' },
    full: { type: 'boolean', description: 'all issues' },
    offset: { type: 'integer', minimum: 0, description: 'page start' },
    part: { type: 'string', description: 'one part' },
    style: { enum: ['pixel', 'smooth'], description: 'judge as' },
    class: { type: 'string', description: 'asset class' },
    max_triangles: { type: 'integer', minimum: 1 },
    budget_ms: { type: 'integer', minimum: 100 },
  },
  required: ['name'],
  help: `critique {name, checks?:[ids], full?, offset?, part?, style?:"pixel"|"smooth", class?, max_triangles?, budget_ms?}: geometry review of an art_model model (built without its UV atlas). Defaults: every check, the top issues per check, style = the model's, class = the model's, max_triangles 400000 per check, budget_ms 8000.
UNITS: every length in the reply and in fix calls is in the model's own unit and names it: px for pixel models (scale px per metre, 32 by default), metres for style:"smooth" models. Tolerances are set in metres, so a model and its smooth twin get the same issues and the same fixes.
Reply: {model, style, class, thresholds, score 1-100|null, verdict pass|needs_work|fail|incomplete|not_scored, issues:[{id, severity error|warning|info, part?|parts?, copy?|copies?, where?, measure, message, fix, fix_kind, apply?, verified?:{score_after, issues_after}, similar?:{count, parts}}], more?:{<check>: after this page}, offset?, progress:{<check>: {issues, amount}}, metrics, checked, skipped, incomplete?, next}.
FIXES ARE VERIFIED: each candidate edit is applied to a copy in memory, rebuilt and judged by every check; the first strictly better one (issue gone, nothing new, no other issue or copy grows over 5%, score not lower) is fix_kind "command" (the change in words, then the exact call; apply = the same call). Else "advice" (what was tried, why refused, in words). Out of time: "unverified" (the edit in words, never a call) or "not_examined"; next says to raise budget_ms.
RIG RULE: a part is rig-bound when it or an ancestor is a clip, pose, constraint or mechanism target, it is a socket target or carries one, or it is a skeleton node or has its own pivot / joint; two parts that move against each other in a clip or pose (or hang on each other through a pivot) form a joint. A bare parent link is grouping, not rigging: such parts are judged and fixed normally, and moving a parent moves its children (refused when one is rig-bound). Rig-bound parts are never moved, resized, retyped or joined (looks-only edits such as bevel or colour are allowed and say so); a fix changes the free partner; an issue of rig-bound parts only is info, no penalty, with the reason. An arrayed / mirrored part is edited only when every copy changes alike, and the text says "all N copies". Moves keep the design: at most 25% of the part (a floating gap: its size), a centred part stays centred, same face of the other part.
CHECKS:
- sharp_edges: per part: sharp when over the class share (prop 30%) of its exposed hard-edge length is razor sharp (dihedral over the crease angle, no narrow bevel strip; concave and buried edges skipped); big parts are errors. Fix: bevel (box-like) or a chamfered revolve; else advice.
- interpenetration: solid parts overlapping in volume without a boolean, confirmed on the triangles (merge:true too). Thin overlaps with a short way out are designed sinks. Classified: graze (way out along the contact normal < 15% of the part and < 10 cm): warning, moved out along that normal; seated (inserted / passing through): a rig joint or assembly part is info "kept separate", two free opaque parts a low warning fixed by a union; clip (the rest): a union, else advice (never a move). Union of an array says how many copies merge and overlap.
- floating: shells attached to nothing (prop 5 mm); the largest group (volume) is the body, the smaller group owns a finding; a structure's groups on its floor are grounded; lights, cards, decals may float; a joint gap (own pivot / clip channel) is info, a rigid rider is judged against its parent. Fix: move to touch, or art_asset allow {name, floating:[parts]} (info; listed in replies; over 25% warns; null undoes); never a resize.
- z_fighting: faces of different parts in one plane over the class area; same facing = error; back to back only with a see-through part. Fix: offset or resize the non-rig part (the text names the face that moves).
- open_mesh: parts that should be closed with open, non-manifold or flipped edges. Fix: cap option, boolean_method:"robust", a whole revolve; remesh is advice.
- style (only a smooth model in an art_project with a style; measure.kind): off_palette (dE 25+ from every role colour), value_range (near a role, outside its L* / chroma / hue range), accent_missing / accent_overused (accent share of the surface), materials (draw calls over the class budget), material_range (metal / rough outside the project set), noise (small details per m2 over the class limit), wear (rust, grime, broken, wetness on a clean project), budget (triangles), bevel (two characters off the project's), texel (2x off). Fixes: "@role" colours, thinner greebles, bevel:null (project default), texel_density; verified like the rest. Errors: off-palette on 25%+ of the surface, 2x over a budget. allow {name, kinds:[..]} = info.
STYLE: pixel (default) keeps hard edges on purpose: geometry issues are info, score null, verdict not_scored. style:"smooth" judges as smooth (scored).
CLASSES: the art_model classes (fp_weapon, hero_prop, prop (default), character, vehicle_small, vehicle_large, structure, interior): crease angle, bevel width and viewing distance come from the class; the older names (weapon, ship, ...) still work; an unknown class fails with the list. Ship templates count as vehicles.
SCORE: each issue weighs 15 (error), 5 (warning), 0 (info); a sharp part by its size, a seated overlap 2; score = 100 x 85 / (85 + total), at least 1: adding a defect that changes no other issue never raises it, fixing one never lowers it. Verdict = the worst issue: error fail, warning needs_work, else pass. A check over max_triangles, failed or out of time: incomplete, score null, partial_score. KIT ASSEMBLIES: what lies inside one copy is a kit_internal info line, not scored.
PAGES: one ordered list of issue lines (alike issues grouped: x37 similar); a page holds the top 3 per check (full:true all that fit) within 8000 chars (full 24000); offset:n starts at line n, more counts the lines after the page, next gives the next offset until none is left; part:"name" filters. budget_ms (8000) covers build, checks, fix search and verification.
LOOP: critique -> apply the first command -> critique again (next shows progress per check); stop at advice.`,
};
