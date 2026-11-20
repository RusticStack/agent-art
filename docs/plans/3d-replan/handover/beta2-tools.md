# beta2-WP1 handover: art_solid, art_surface, art_look

Branch `wp/beta2-tools` from `next/core3d` fb1677e1. Plan: `C:\dev-overflow\claude-tmp\beta2\plan.md` (WP1). Schemas: `C:\dev-overflow\claude-tmp\beta2\schemas.md`. No new capability: every step is an existing core3d call.

## What landed

- `src/tools3d/asset.ts`: store `<home>/projects3d/<project or _>/assets3d/<asset>.json` (`doc/store.ts`), history for undo (`doc/history.ts`, 40 entries, beside it in `assets3d-meta/`), the build (`HardBuilder` with its disk cache under the store, `partMesh`), the one-mesh union (tool layer: a `union` op `one_mesh` over the top-level bodies, added at build time, never stored), the surface pass (`evaluateSurface`, disk cache; with `surface.detail` the plain build and the detailed one baked onto it).
- `src/tools3d/solid.ts` `art_solid`: create / edit (patch by op id, add, remove) / check / info / undo. Kinds are the hard builder's, minus `place`.
- `src/tools3d/surface.ts` `art_surface`: set (unwrap, bake, defaults, materials, assign, layers patched by id or added, remove, detail) / info / undo; maps written as PNG.
- `src/tools3d/look.ts` `art_look`: sheet / turntable (8 azimuths) / check (refusals, open edges, texel density, glb problems and warnings) / export (`writeGlb`, read back with `readGlb` + `compareGlbFacts`; origin default `base` = centre bottom; `lod` writes `<asset>_LOD<n>.glb` via `lodCopy`).
- Left out (not reachable from the tools): heads, hair, clothing, armour, rig, animation, places (`place`), sculpt/soft, references and tracing (no `references` statement is ever written; `{ref}` outlines have nothing to read).

## Owner decision (mid-package): the tools are in the default profile

`src/profiles.js` `DEFAULT_HOMES` gains `3d`. Tool-list sizes (JSON chars), old -> new:

| profile | measured before | measured now | limit before | limit now |
|---|---|---|---|---|
| default | 44390 | 48756 | 44500 | 49000 |
| 3d | 2 | 4367 | 12000 | 4500 |
| all | ~44.4k | 49673 | 56500 | 50000 |

`test/toollist-snapshot.test.js`: RELEASED_NAMES + the three tools, RELEASED_CHARS 44390 -> 48756, sha f93e24d1... -> 34d280c8.... `test/profiles.test.js`, `test/quality.test.js`, `test/setup/server-start.test.ts` (29 -> 32 tools) follow.

## Tests

- `test/3d/tools/{solid,surface,look}.test.ts` (client `test/3d/tools/mcp.ts`): a real `agent-art mcp --profile 3d` over stdio with its own temp AGENT_ART_HOME. Recipe (box + door pocket + chamfer finish + separate lid) -> one mesh -> wood/painted_metal by body + wear layer -> bake -> clay and textured sheets -> check -> .glb + LOD, read back. About 3 to 5 s each.
- Guards: mcp-protocol, toollist-snapshot, profiles, quality, base/boundary, base/modules, setup/server-start; `npm run check`, `npm run fmt -- --check`; corpus `--check` (PERF_DIR C:/dev-overflow/claude-tmp/beta2/perf).

## Packaging

Two faults found by running the chain from the installed tarball, both fixed:

1. **The server did not start**: the bundle inlines the core3d modules the tools import lazily, so `backends/picture.ts`'s static `import sharp` became a top-level import of `dist/main.js`, and the package does not ship sharp. `picture.ts` now loads sharp on first use (`sharpLib()`); nothing else changed.
2. **The CAD library was not found after `agent-art setup 3d`**: the libraries live in `<home>/setup3d`, which a plain import from `dist/main.js` cannot reach. `src/mcp.js` now gives the tools `backend.load3d(name)` (`setup3d.js load3d`: the plain import, else the set-up folder; also on the CLI bridge's default backend). `asset.ts` passes it as the importer to `loadCad` and to `loadMesh` (LOD).

Proof (`npm run pack:proof -- --out C:/dev-overflow/claude-tmp/beta2/pack2`): passed; 81 files, `dist/native/kernels.wasm` and `kernels.win32-x64-msvc.node` in the installed package; default 32 tools with the new hash; 3d lists the 3 tools. Then, with replicad, replicad-opencascadejs, manifold-3d and meshoptimizer in `<home>/setup3d/node_modules` (as `setup 3d` lays them out), the installed package ran create -> surface -> textured sheet -> export with LOD through `agent-art tool` (script `C:/dev-overflow/claude-tmp/beta2/pkgchain.sh`): one node, 80 triangles, round trip same. Without the set-up libraries the reply says to run `agent-art setup 3d`.

Not checked: the hard build's worker pool in the package (`compileCadModule` resolves the CAD WebAssembly by plain import, and workers start from the bundle's own URL; the proof build was small and ran); `onnxruntime`/picture models are not needed by these tools.
