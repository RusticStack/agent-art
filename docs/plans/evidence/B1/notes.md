# B1 building and interior tools: notes and handover

## Handover (read first)
Branch `wp/B1-building-interior-tools` (from `wp/P1-place-tools`, `wp/W3c-blueprint-tools` merged in). Tools only; no target recreated.

Done (one pass, tests in `test/b1-arch.test.js`, help in art_help 3d sections `building` and `interior`, `src/arch/bdocs.js`):
- A. `blueprint.buildings` -> `build_place`. Tiers (footprint per storey range, inset setbacks, offset cantilevers, terraces with glass railings), facades as elevations on footprint edges (any blueprint paths: stamps, repeat, bevel, steps, pocket, revolve, decals; per_storey), auto walls with window holes and glass (no booleans for through cuts), slabs, dark core, roofs (flat + parapet solid / glass / rail + roof kit; gable, hip, shell, dome), columns and arcades (beam), far skyline version (`build_place {lod:"far"}` -> `<name>_far`, facades painted on one decal per wall). A plan `building` zone with the same id (or `building:"<id>"`) gets the real building. Files: `src/arch/facade.js` (elevation on a plan chain, part turning), `src/arch/building.js`.
- B. `blueprint.rooms` -> `build_place`. Inward shell (floor, ceiling, walls behind the inner outline), openings (doors = gap + lintel + sill + frame; windows = hole + frame + glass), openings copied onto a shared wall of the next room and the shared wall built once, panels / ribs / trims skipping openings, wall elevations, floor zones (dais / pit), floor relief (P1 relief part), ceiling grid, lights. File `src/arch/room.js`.
- C. Kit at plan points (`src/arch/kit.js`): seat (faceted cushions), stick, throttle, pedals, console (angled face, screens with text decals, button rows), screen, buttons, switches, handle, holo (+ beam card), desk, bench, locker, crate, roof kinds hvac vent tank antenna housing solar dish, model. Seat eye camera in the build_place reply (`cameras`, `next` = preview views:[camera]).
- D (part): lights are emissive fixtures + real `light` parts (area / point / spot; exported as light_<n>), `atmosphere {haze, bounce, shafts}` = beam fog cards per light, floor-tinted fill lights, god rays through windows. The runtime gets them from the glb (no packages/three change).

Shared files touched (small): `src/place/build.js` (building zone hook, `arch` list), `src/place/ops.js` (withArch, archSheets, build_place without a plan, lod:"far"), `src/blueprintops.js` (buildings / rooms count as a place), `src/model/blueprint.js` (normBlueprint guard), `src/model/style.js` (build_place lod / out not lengths), `src/mcp.js` (+54 chars), `src/docs.js` (2 sections), `test/quality.test.js` (cap 46161).

Not done / gaps:
- `inside_of: "<hull id>"` (a room fitted inside a build_hull mass with openings through both) is not built.
- No compare of a room against its plan yet (E).
- Gable / hip / shell roofs use the footprint's box along its first edge; non-box footprints get a box roof.
- Curved facades are split per straight segment; a path over a corner is clipped onto both walls (no mitre), revolve paths go to the segment holding their centre.
- Elevation `mirror` / `both` is ignored (one face). Groups in elevations are dropped (no moving facade parts).
- Kit pieces are general starting shapes, not tuned for looks; canopy frame hooks not made.
- Rooms that touch (no wall gap) get a warning, not a fix.

Smoke renders (looked at once, not committed): south facade with bays and glass, far version with painted windows, seat eye view of a panelled room with ribs, grid, door frame and haze.
