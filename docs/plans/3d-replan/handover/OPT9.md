# OPT9 handover: occlusion bake kernel

The occlusion bake's rays run over a whole texel list in one kernel call: native on threads, WASM on one thread, TypeScript as the reference. Every baked map is byte-equal in every mode and for 1, 4 and 24 threads. Kernel ABI 3.

## What changed

1. Perf cases `bake-1024` and `bake-2048` (`scripts/perf/run3d.mjs`): the grooved rod (`test/3d/surface/solids.ts` `round`, 1,184 triangles), 16 rays, every map hashed by its bytes. Recorded on unchanged code.
2. TypeScript (`surface/bvh.ts`): each leaf's triangles are stored flat in leaf order (corner a, b - a, c - a), with a typed stack and no allocation per ray. `anyHit` visits the child on the ray's side of the split first: the answer does not depend on the order. `firstHit` keeps its old order, because there the order breaks ties. `data()` hands the arrays to the kernel. Gain in TypeScript alone: none worth reporting (occlusion 4776 to 4755 ms at 1024).
3. `surface/bake.ts`: it lists the texels that get rays (each covered texel, or with step > 1 one per chart and block, mapped back by index). `occlusionOpen` writes 14 numbers per texel in chunks of 131,072 texels: origin, n, a, b, and the cos and sin of the turn. The hypot and the trig stay in JavaScript. Then the kernel runs, or the TypeScript loop on the same frames.
4. Native (`native/kernels/src/occl.rs`): the direction expressions and `anyHit` operation for operation. `check` and `depth` validate the tree once per call, then the walk reads without bounds checks. Threads use `std::thread::scope` over runs taken from a shared list (no new crate). `any_hit` is `#[inline(never)]`: V8 promotes a WASM function to its optimising tier only between calls, so the inlined loop stayed in the baseline tier. That one change took WASM occlusion from 3.6 s to 2.5 s at 1024.
5. Loader (`backends/kernels.ts`): `occlusion(tree, frames, dirs, dist, open, threads?)`, `kernelThreads()` (AGENT_ART_THREADS, else `os.availableParallelism()`), `KERNEL_ABI = 3`.

## Numbers

See `docs/perf/baseline.md`, "OPT9". Bake alone at 1024 / 2048 (run3d stderr): js 5062 / 25801 ms, wasm 2550 / 17186 ms, native with 24 threads 396 / 1447 ms. Native occlusion with 1, 4 and 24 threads at 1024: 1229, 485, 267 ms.

- Native: the case wall drops 6.4 times at 1024 and 10.7 times at 2048. Occlusion alone drops about 18 to 32 times. What is left is process start (about 0.5 s), the curvature (130 to 490 ms, not in scope) and the JS frames.
- WASM: occlusion alone drops about 2 times at 1024. The case wall drops 1.68 times at 1024 and 1.56 times at 2048. That is short of the 2 times target on the wall.
- Cold look round: not run. It is minutes of work and gigabytes. `look-textured` (no occlusion) is unchanged within noise.

## Proof

- `test/3d/surface/occlusion-kernels.test.ts`: the ray tree against the tree it replaced (`test/3d/surface/bvh-reference.ts`), 60,000 rays with axis-aligned and flat-box cases, any and nearest hit. Occlusion counts in TS, WASM and native on 1, 4 and 24 threads. Full bake maps (rod at 256 px; block at 192 px with step 2) hashed in every mode and thread count.
- Corpus: `--check` and `--check --pow-legacy` all same (every case but the two 2000-canvas ones). `AGENT_ART_KERNELS=wasm` and `=js` all same on bake-1024, bake-2048, bake-occlusion and look-textured.

## For later packages

- OPT15: rebuild `dist/native` (ABI 3). Old ABI 2 files are refused and the loader falls back to TypeScript.
- WASM copies the tree into its memory once per chunk. Real weapon meshes will have much larger trees. Keep the tree resident if that shows up in a profile.
- The test meshes are small (about 1,200 triangles). On the weapon meshes the walk is deeper, and the native share should grow.
