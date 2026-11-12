# K1 leftover tool limits: notes and handover

## Handover (running; read first)
Branch `wp/K1-leftover-limits` (from `next/3d` e9a38c5). Tools only; tests on neutral shapes in `test/k1-limits.test.js`.

- A done (L13): `src/model/offsetloop.js` (`collapseOffset`: an inward miter offset run in steps; an edge that reaches zero length merges its two points, so no edge turns inside out; when nothing would fold the plain offset comes back unchanged, so existing plates keep their bytes). `src/model/facet.js` plate: rim and rounded-rim offsets use it, merged points are dropped from bands and caps (`uniqLoop`), and the rim chamfer is capped at 0.45 x the narrowest gap between the outline and a hole (a wider one pushed the hole's chamfer through the outer one). `src/model/layers.js`: `insetLoopSafe2` for layer insets (merged points leave the layer outline; per-point thickness keeps the old inset). Cause of the reported 16 open edges: the second layer's outline plus the chamfer offset was larger than the 45-degree corner edges could take, so they reversed and the cap crossed itself. Kit users of the combination: seat cushions (`src/arch/kit.js`).
