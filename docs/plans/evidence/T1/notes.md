# T1 interiors and places: notes and handover

## Handover (running; read first)
Branch `wp/T1-interiors-places` (from `next/3d`). Tools only; tests on neutral shapes in `test/t1-interiors.test.js`.

- A (B2) done: `rooms.<id>.inside_of:"<hull path id>"` (`src/arch/inhull.js`, new `liner` part `src/arch/liner.js`, registered via `src/arch/t1parts.js`). Lights moved to `src/arch/lights.js` (shared by plan rooms and hull rooms; behaviour unchanged).
