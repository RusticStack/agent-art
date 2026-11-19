# Output identity

Same input, same output (rule 6). This file lists the runtime decisions that keep output bytes fixed, and how each one is proven. Later packages (OPT8 and on, the native kernels) extend it.

## Runtime

Node.js 26.13 or later is the only runtime that ships. The corpus (`test/perf/corpus.json`) stores a `runtime` block next to the hashes: `node`, `v8`, `zlib`, `icu`, `brotli`, `platform`, `arch` of the build it was written on. `node scripts/perf/corpus.mjs --check` prints one line before any case runs when the running build differs from it. That line is the first place to look when a Node update moves a byte.

## `Math.pow`

- From Node 24, `Math.pow` and `**` call the C library's `pow` (`std::pow`). V8's own fdlibm code is behind the flag `--no-use-std-math-pow`. On Windows x64 about 10% of general-exponent results differ between the two, each by 1 ULP. Exponents 2 and 0.5 are equal in both.
- Decision: keep the Node default. The product sets no V8 flag. The flag costs about 30 ms on every process start, is refused in `NODE_OPTIONS` and in a worker's `execArgv`, and is undocumented.
- Gate: `node scripts/perf/corpus.mjs --check --pow-legacy` runs every case with the legacy `pow` in every process (the preload `scripts/perf/pow-legacy.mjs`, passed as `NODE_OPTIONS=--import=<file URL>`; it checks itself with `Math.pow(10, -4) === 9.999999999999999e-5`) and compares with the same stored hashes. Every case must say "same". A new case is recorded with `--write` under the default and must pass this mode before it is accepted.
- Meaning: if moving 10% of all `pow` results by 1 ULP changes no byte, a C library whose `pow` differs from ours by 1 ULP changes no byte either. This is a proof by perturbation, run on Windows x64 so far, not a guarantee by construction.
- If a case fails the gate, that call site lets the last bit of a transcendental reach a file. Fix it at that site (a fixed routine in `src/base`), never with a process-wide flag.
- Native kernels compute no general power: `x * x` and `sqrt` only; any other power is computed in JS and passed in.
- `v8.setFlagsFromString` appears only in `scripts/perf/pow-legacy.mjs` (guard in `test/quality.test.js`).

## Locale

- Every sort or comparison that can reach an output names its locale: `a.localeCompare(b, 'en')`. `'en'` is the root collation with no tailoring. On a machine with an `en-*` or `pt-*` default locale it gives the same order as the default (proven in `test/base/locale.test.js`).
- No `toLocale*()` and no `new Intl.*()` without a locale. Timestamps are written with `toISOString()` only. Guard: `test/quality.test.js` scans `src/`, `bin/` and `scripts/`.
- ICU: what we use is the root collation for names and `normalize('NFD')`. Both are stable for assigned characters. ICU is recorded in the runtime block and not pinned.

## zlib

- PNG layers are deflate level 9 from Node's zlib (Chromium's fork; no other encoder gives the same bytes). Its bytes can move between Node releases. The floor is 26.13.0 for this reason, and the corpus records the zlib version.
- Rule for a Node update: if only PNG or zip bytes move and the decoded pixels are equal, the corpus is re-recorded with a note. That is not an output change of ours.
- `crc32` in `src/base/png.js` uses `zlib.crc32` for byte arrays; the table loop is kept for other input and as the reference (`test/base/crc32.test.js`).
- zstd and brotli are never used for anything hashed or exported (zstd bytes differ between library versions). Caches may use them.

## Buffers

- From Node 26.3 the `Buffer` pool is 64 KiB. A view made from `x.buffer` alone reads pool memory when `x` is a small pooled `Buffer`. Always pass `x.byteOffset` and `x.byteLength`. Guard: no one-argument `Buffer.from(<name>.buffer)` in `src/`, `bin/` and `scripts/`.

## Compile cache

The entry turns on Node's compile cache. It holds compiled code only and cannot change a result; the corpus runs with it on (cold, then warm).

## Native kernels

The kernel library `native/kernels` (Rust) runs three ways: a Node addon per platform, one WASM module, and the TypeScript beside each caller, kept as the reference. The loader is `src/core3d/backends/kernels.ts`: native, else WASM, else TypeScript. `AGENT_ART_KERNELS=native|wasm|js` forces one (a forced mode that cannot load throws). No Node version guard: the addon uses N-API 4, which every supported Node loads. No `node:ffi`.

Rules every kernel keeps, so the three modes give the same bits:

- The same f64 operations in the same order as the TypeScript. No `mul_add` (stable Rust never fuses `a * b + c` on its own; R9). No fast-math, no SIMD, no relaxed SIMD (WASM arithmetic is IEEE exact; R10).
- No general power. `x * x` and `sqrt` only; any other power is computed in JS and passed in (see `Math.pow` above).
- No transcendental (`sin`, `cos`, `atan2`, `acos`, `exp`, `log`). The Rust `libm` crate is not V8's code (R8). A kernel that needs one takes the values from JS, or calls a port proven bit-equal to V8 on a large sample.
- JavaScript semantics where Rust's differ, in `native/kernels/src/jsmath.rs`: `Math.min` and `Math.max` (NaN wins, -0 below +0), `Math.hypot` (V8's scaled compensated sum), `Math.round` (ceil, then one down), ToInt32 for stores into an `Int32Array`, and `Map` keys compared as SameValueZero.
- Iteration order is part of the result. The crossing kernel visits grid cells in first-insertion order and each cell in triangle order, and keeps `checkMesh`'s one-partner rule: a triangle reports only the first pair that crosses it. That rule is a known wart; changing it changes outputs and is a separate decision.
- Threads (later kernels) split only independent items and write by index; reductions stay in sequence order.
- Sines and cosines (the grip cost, OPT10b): JavaScript computes `Math.sin` and `Math.cos` of every half angle with the TypeScript's own expressions (`x * DEG`, then `/ 2`) and writes them into the kernel's input. The kernel does the rest of the forward kinematics. No fdlibm or libm port: V8's trig code is not one fixed library across builds, and a port would need its own 10-million-input proof. The search loop (grid and pattern search) stays in TypeScript and calls the kernel once per evaluation; a crossing costs about 0.4 microseconds (measured), under 10% of one evaluation on a joined part.
- The occlusion bake (OPT9, kernel ABI 3): `surface/bake.ts` builds the ray tree (`surface/bvh.ts`) and, per texel, the ray frame in JavaScript (origin, normal, tangent, bitangent, and the `cos` and `sin` of the texel's turn, so `Math.hypot`, `Math.cos` and `Math.sin` stay in V8), and hands the kernel the tree's arrays, the frames and the spiral directions. The kernel computes each ray direction with the TypeScript's expressions and walks the tree. Whether a ray hits anything does not depend on the order the tree is visited in, so both walks take the child on the ray's side first, and threads split the texel list into runs written by index: 1, 4 and 24 threads give the same counts. `Bvh.firstHit` keeps its old visiting order, because there the order breaks ties. The tree's indices are range-checked once per call (`occl.rs`, `check` and `depth`), so the walk reads without bounds checks.
- `x ** 2` in the TypeScript is `x * x` in a kernel: `Math.pow(x, 2)` is exact in both the default and the legacy `pow`.

Proof: `test/3d/kernel/native-kernels.test.ts` runs TypeScript, WASM and native on seeded inputs and compares every number by its bits (weld map, crossing pairs with flags and points, `checkMesh` and `selfCrossings` reports, two-set crossings, subset and whole-mesh skinning); `test/3d/surface/occlusion-kernels.test.ts` compares the ray tree with the one it replaced (`bvh-reference.ts`) and the occlusion counts and every baked map in TypeScript, WASM and native on 1, 4 and 24 threads. A mode whose file is not built is skipped with its reason; `AGENT_ART_KERNELS_REQUIRE=1` makes that a failure (the native workflow sets it). The corpus passes in the default mode (native when built).

## The cpu renderer of record (B5)

From package B5 the look sheets are drawn by the Rust CPU renderer (`native/render`), and from B6c only by it: the browser backend and its studio page are gone (`AGENT_ART_RENDERER=browser` is refused). References and the overlay (B6c) are composed in `src/core3d/look/compose.ts` and `overlay.ts`; the reference crop is scaled by a Mitchell-Netravali cubic in TypeScript, so its bytes are the same on every machine. Native, WASM and 1, 4, 24 threads give the same RGBA (`test/3d/look/lit-identity.test.ts`, `surface-identity.test.ts`, `probe-identity.test.ts`, `overlay-identity.test.ts`).

One approved corpus update (the owner accepted the cpu pictures in B3 and B4): the eleven lit-sheet rows below changed; every other row is the same, also with `--pow-legacy`. Replies did not change, only the sheet PNGs.

| row | reason |
|---|---|
| look-clay, look-colors, look-three (its three sheets) | drawn by the cpu backend (B3 lighting, linear resolve, vector labels) |
| look-textured, look-textured-2048 | cpu backend (B4 maps, prefilter, split sum) |
| look-glass | cpu backend (thin glass, clear coat, stated surround) |
| look-weapon, look-head, look-place | cpu backend; with shadows they also take the B5 shadow changes (the mat's key shadow darkened on encoded values as the page does; cone penumbra = the softness over 2 R) |
| look-maps, look-maps-tiled (new in B5, first recorded on the browser) | cpu backend; tiled also takes the file-tangent fix (tangents turn with the model) |

## CAD mesh triangles (OPT11d)

A part read back from its bytes (`cad.toBytes` / `cad.fromBytes`: the build store, later the workers) is the same shape, and the library places the same vertices for it, but its triangulation breaks near ties differently: the last digits of the geometry move in the round trip, and a diagonal flips. One round trip flips some, a second others, a third can flip them back, so meshing the read-back shape is no fix. Measured on the compact weapon: 4-sided flat faces, flat polygons with up to 44 border nodes, cylinder strips and torus faces of the cable.

Decision: `cad.mesh` keeps the library's vertices and each face's border, and sets the inside edges itself (`src/core3d/backends/cad.ts`, from `flipFace`):

- A flat face is flipped in space on the welded positions (the same bits after a round trip) to the Delaunay triangulation: each inside edge takes the diagonal whose two opposite angles add up to less (cotangents, no trigonometry), never a split that folds or leaves a degenerate triangle.
- A curved face is flipped only in its own parameters (the library's (u, v) per node, scaled by the surface's stretch along u and v fitted by least squares on the face's border edges, sorted, so a seam jump does not count), before the weld, so seams stay apart. A face with nodes inside its border takes the full flips; a face whose nodes are all on its border (strips, holed faces) is changed only at ties, and never by a flip that would cut off an ear (a chord the neighbouring face could share). No flip where two corners of the quad are the same point in space (cusps).
- A near tie (1e-6 relative for the sine of the angle sum in (u, v) and for the cotangent sums in space) takes the shorter diagonal in space, then the diagonal through the quad's first vertex (x, then y, then z): Delaunay under a fixed symbolic perturbation, unique, so the flips reach it from any start.
- Then each face's triangles are sorted, and each triangle starts at the corner with the lowest hash of its position bits (same winding), so neither the output order nor the first corner follows the library, and the first corners carry no spatial bias (`roundFrame` samples them).

History: the first version (merged and reverted 2026-11-19) flipped strips in space and broke 7 tests in `test/3d/hard` (swell, ribs, through, open check, round features): ear chords shared by two faces, a stretch fitted across a seam, a cocircular floor fanned through its centre, and first corners on the lowest x. The rules above fix each cause.

Proof: `test/3d/kernel/canonical-mesh.test.ts` (in memory, after one and after two round trips, same arrays; same triangles from different starts and orders). The compact weapon's stored build equals its cold build byte for byte (private runner), and every part meshed after 0, 1, 2 and 3 round trips gives the same mesh.

Corpus update (owner approval 2026-11-19, one update): the rows below changed, each because a CAD mesh in the case now has other triangles (same vertices, same triangle count). Every other row is unchanged.

| row | why |
|---|---|
| hard-build-cold, hard-build-store | `result.json` holds the meshed build: positions equal, same triangle count, some split on the other diagonal, sorted and rotated |
| bake-1024, bake-2048, bake-occlusion | the baked maps raster the same CAD mesh: other triangles move texels on their edges (same reply text) |
| look-textured, look-textured-2048, look-three | the textured sheet renders a CAD-meshed part (its bake); the clay and colour sheets of look-three are unchanged |

Rows with no CAD mesh (2D, audio, kits, rigs, wear, the mesh-library loop, look-weapon, look-clay and the rest) are the same. Cost: see the OPT11d handover (compact weapon mesh step about 10-14 % slower).

## B6: rows re-recorded after merging B5 with OPT11d

look-textured, look-textured-2048 and look-three were changed by both B5 (cpu backend) and OPT11d (canonical CAD mesh in the textured case's bake). They are recorded once on the merged code, so they carry both changes. Every other row is the one from the side that changed it. B6's moved sheet kinds (cameras, shadow length, marks, faults, fit, hard edges, seams) appear in no corpus case, so no row changed because of them.

## B6b: rows changed by the moved kinds

| row | why |
|---|---|
| look-glass | the see-through material is drawn in two layers (back faces, then front faces), as the page's double-sided transmission is; the pane is darker and bluer, closer to the page |

Every other row is the same on `--check` and `--check --pow-legacy` (all cases, including the two 2000 cases). No other corpus case uses glass regions, a blurred surround backdrop, detail maps, a bump, a cut-out with shadows or a .glb's own textures.
