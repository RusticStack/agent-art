# P1 place tools: notes and handover

## Handover (read first)
Branch `wp/P1-place-tools` (from `wp/V3b-hero-ships`, next/3d already merged in). Tools only; no target recreated.

Done (A-E, one pass, tests in `test/place.test.js`):
- A. Place blueprint: `blueprint.plan` (zones, points, landmarks, sights) + `blueprint.elevations` (straight walls). Normalise, validate, sheet: `src/place/plan.js`. Hooked into the `blueprint` action (`src/blueprintops.js`: `withPlan`, `planSheets`); a plan-only blueprint is allowed (`normBlueprint`, `loadBlueprint`). Spec text: "P1 additions" in `C:\dev-overflow\claude-tmp\briefs\blueprint-spec.md`.
- B. `build_place {name}` (`src/place/ops.js`, `src/place/build.js`): zones -> terrace (new), ramp_path, stair_path, curved_wall or elevation plates, fence (new) or railing, planter_bed, pool, paving / deck, plate volumes, relief, marking; points -> drawn_tree, rock_stack, tufts, pole + lamp + light, box, model. Ids `pl:<id>`; a rebuild replaces only those. `compare {name, views:["plan"]}` = height map from above vs the plan (`src/place/compare.js`).
- C. `relief` (ridges / follow / rings / tiles / panels / steps / noise / flat, profiles, tilt, inlays) and `marking` (lines, dashes, rings, arcs, shapes with holes, block text) in `src/place/relief.js`.
- D. `branching`, `foliage`, `drawn_tree`, `rock_stack`, `tufts` in `src/place/vegetation.js` (plant ramp materials: uv v = sway weight, works with export {wind:true} and packages/three /wind).
- E. `fill` zones: along a path (spacing, offset, facing) or a grid over an outline; the piece is a dress piece (designed once by art_asset design as `<prefix>_<piece>`) or any model. Placement math is unit-tested; the design call itself was not exercised in tests (it is the E5 code path).

Shared files touched (small): `src/model/registry.js` (imports, BUILDERS, PART_DOCS, GEN_TYPES), `src/model/style.js` (LENGTHS / NOT_LENGTH for the 9 parts, ACTION_ARGS build_place, compare tolerance), `src/mcp.js` (enum + one clause, +72 chars, cap 46089), `src/docs.js` (help section `place`), `src/modelops.js` (PLACE_OPS), `src/meshops.js` (compare plan hook), `src/model/blueprint.js` (plan-only blueprints), `src/model/bpread.js` (same), `src/scene/geom.js` (NON_WALK_TOP gets the new plant / fence types), `test/quality.test.js` (cap).

Not done / where the next agent plugs in:
- Buildings are placeholder volumes; facades only through a wall elevation (straight walls). No roofs, no building blueprint.
- No skyline, crowds, props library from the plan beyond dress pieces; no stamps (W3c stamps were not on this branch: fence / railing do not use them).
- Kerb and coping openings only where a ramp / stair END meets a level edge.
- Steps relief is sampled on a grid (stepped edges are slightly jagged). Tiles grooves are near-vertical walls of a heightfield, not true vertical faces.
- drawn_tree: a trunk bent tighter than its own radius can fold a few faces (seen with a 1 m lean in 2 m). Foliage clusters are blobs (no leaf cards, no petals).
- compare plan: heights only (levels, ramps, stairs, planters, buildings). Water, walls, plants and fences are not compared; kerbs show as "higher".
- Smoke renders (looked at once): `smoke-plan-sheet.png`, `smoke-place-preview.png`, `smoke-vegetation.png`, `smoke-compare-plan.png`. Not tuned for looks.
