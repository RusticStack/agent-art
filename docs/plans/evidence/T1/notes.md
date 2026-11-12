# T1 interiors and places: notes and handover

## Handover (running; read first)
Branch `wp/T1-interiors-places` (from `next/3d`). Tools only; tests on neutral shapes in `test/t1-interiors.test.js`.

- A (B2) done: `rooms.<id>.inside_of:"<hull path id>"` (`src/arch/inhull.js`, new `liner` part `src/arch/liner.js`, registered via `src/arch/t1parts.js`). Lights moved to `src/arch/lights.js` (shared by plan rooms and hull rooms; behaviour unchanged).
- B (B1, P10) done: `compare {name, views:["rooms"|"buildings"], only?}` (`src/arch/drawcheck.js`, routed in `src/meshops.js`): plan + every wall / facade segment per room / building, reusing `compareView`. Plan compare adds footprints, coverage, points, sights (`src/place/plancheck.js`). `loadBlueprint` accepts a rooms / buildings only blueprint (one-line edit in `src/model/bpread.js`).
