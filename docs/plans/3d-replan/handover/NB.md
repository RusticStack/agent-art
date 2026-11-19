# NB handover: Node's textured build memory

Package NB (OPT18 plan, section B). Branch `wp/NB-surface` from `wp/B7-render`; `next/core3d` merged at the start and again at the end (up to date both times).

## Result in one line

`look-textured-2048` node peak RSS median 681.6 to 583.1 MB (minus 14 %), wall 4,659 to 4,537 ms. The 300 MB target is not reachable on this case: the CAD fixture alone holds 268 MB before the surface build starts (see 1). `look-textured` is unchanged at about 312 MB for the same reason.

## 1. Breakdown, measured before any change (2048 px with the raised decal)

Method: a worker thread samples RSS every 1 ms, `process.memoryUsage()` at each stage boundary (also after a forced GC, to tell live from garbage), a typed-array census of what each result holds, and a log of typed-array allocations of 2 MB or more by call site. Scripts: `C:\dev-overflow\claude-tmp\NB\scripts\` (`stages*.mjs`, `allocprobe.mjs`).

| stage | RSS peak MB | after it, RSS / ArrayBuffers MB | wall ms | what |
|---|---|---|---|---|
| imports | 93 | 93 / 1 | 348 | Node, modules, addon |
| block (test fixture) | 297 | 267 / 22 | 523 | **OpenCascade WASM memory, about 170 MB, never given back** (not under `surface/`) |
| unwrap | 336 | 281 / 23 | 132 | pack rasters 16 MB each, transient |
| bake | 462 | 465 / 240 | 902 | held: position 48, normal 48 (f32 x3), tri, face, region 16 each (i32), curvature 16, covered and filled 4 each = 168 MB; transient: coverage weights b1, b2 32 MB, a copy of tri 16, pad sources 16 |
| compose | 661 | 647 / 421 | 990 | four channel stacks kept every layer (16 MB each) until the end: four bottom layers (each also allocated twice: `new Layer` then `full`), one per material fill and decal ink, then four composites; relief normal 4 x 16 MB transient; result 80 MB (base colour, metal-roughness, emissive, normal RGBA8, height f32) |
| texturedMesh | 695 (case peak) | 535 / 309 | 234 | compose garbage not yet collected, plus PNG encode rows (16 MB each) and the height picture |
| sheet | 640 | 621 / 387 | 1,797 | renderer (B7 lane): map decode 3 x 16 MB and its own scratch |

No full-size f64 arrays exist in this path at 2048 (unwrap's uv is per triangle). The PNG encode is not where the peak is (it follows compose, and its buffers are 16 MB per map).

## 2. What was cut

| change | file | effect at 2048 |
|---|---|---|
| Channel stacks fold each layer into one running RGBA picture when it is pushed (`LayerFold`); the bottom layer is the fold's start colour; mid-way composites are a copy of the fold. Same per-pixel rule as `compositeLayers` and the same order, so the same bytes | `src/core3d/surface/fold.ts` (new), `src/core3d/surface/layers.ts` | compose no longer holds 4 + n layers; 8 x 16 MB fewer allocations |
| Layers made in compose share one scratch picture, cleared per layer (each is pushed before the next is made) | same | about 16 MB per layer less garbage |
| Bake: the coverage weights are dropped after the position stage; the triangle map is padded in place (padding reads only filled texels, whose source is themselves) | `src/core3d/surface/bake.ts` | minus 48 MB during occlusion, curvature and padding |

After (same probes): bake peak 442, compose 594, texturedMesh 616 MB. Compose 983 to 904 ms.

## 3. What is left, largest first (2048 case)

| item | MB | note |
|---|---|---|
| OpenCascade WASM (block fixture) | about 170 | WASM memory does not shrink; owned by the CAD lane / test fixture |
| bake result, live through compose | 168 | every field is read by compose; face and region could be i16 (16 MB) but the type is shared by many readers |
| Node, modules, addon | 93 | |
| compose result | 80 | the maps |
| compose and relief garbage at the peak | 50 to 70 | collected by V8 later; GC timing |

Stop rule check: the two cuts give 14 %, over the plan's 10 % line. The remaining floor, OCC plus bake plus Node, is about 430 MB before compose adds anything, so 300 MB needs the fixture's CAD memory released (CAD lane) or a bake that is not held whole.

## 4. Measures

`node scripts/perf/measure.mjs <case> --runs 1`, alternated before / after, 3 rounds, one case at a time, about 29.4 GB free, `PERF_DIR=C:/dev-overflow/claude-tmp/NB/perf`. Before = `wp/B7-render` exported (`git archive`), same node_modules and native build.

| case | wall ms before / after | node peak RSS MB before / after | tree peak MB before / after |
|---|---|---|---|
| look-textured | 1818 (1774-1949) / 1802 (1777-1805) | 313.0 (313-349) / 312.4 (311.8-345.8) | 319.5 / 315.9 |
| look-textured-2048 | 4659 (4633-4726) / 4537 (4507-4584) | 681.6 (677.4-682.2) / 583.1 (579.2-601.3) | 673.4 / 584.8 |
| bake-1024 | 935 (933-951) / 946 (943-950) | 269.9 (269.1-276.5) / 266.6 (261.1-266.8) | 276.4 / 269.9 |
| bake-2048 | 2339 (2315-2405) / 2375 (2350-2453) | 466.1 (465.4-476.9) / 423.3 (419.3-425.1) | 468.9 / 421.9 |

`npm run t3d -- test/3d/look` under `scripts/perf/treepeak.mjs`, alternated, 3 rounds: before 837.6, 829.7, 811.8 MB (median 829.7), wall 29.5, 28.3, 28.4 s; after 827.5, 799.1, 822.6 MB (median 822.6), wall 28.7, 28.3, 28.3 s. All 7 jobs passed in every run.

## Identity

- Corpus `--check` and `--check --pow-legacy`: all cases same.
- `test/3d/surface/layer-fold.test.ts` (new): the fold against `compositeLayers` (kept as it is in `src/base/layers.js`) after every push, all blend modes, opacity, hidden layers, rounded and unrounded start colours; scratch layers; the replaced `tri.slice()` then `padFrom` kept verbatim against padding in place.
- `test/3d/look/surface-identity.test.ts` (native, WASM, 1/4/24 threads) passes.
