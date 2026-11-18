# OPT10b handover: grip search, step 2 (packed base per call, data-only depth, native cost)

Branch `wp/OPT10c-grip-native` (the brief's `wp/OPT10b-grip-native` was left empty at 7f4e0a8d). Every step gives the same bits; every compose is not yet under 2 s (the two-handed pistol is not).

## What changed

1. `graspFingers` (`rig/grasp.ts`) keeps one packed base per call: `fpPack(fpBase)` once, then the hand's own bones (the only angles the function changes) posed again in place with `fpForwardPacked` before each finger or thumb search. It was `fpBase` plus `fpPack` per `closeFinger`.
2. Data instead of closures:
   - `keepOut` boxes packed (min x y z, max x y z) and read inline in `capGapP`.
   - `objectDepth` (`rig/grip.ts`): `depthData(o)` (a cylinder's numbers with its unit axis, or a mesh's `TriTree` and face normals) and `objectDepth3(data)` on scalars. `objectDepth` wraps it; the old tuple form is `objectDepthTuple`, the test's reference.
   - `TriTree` (`rig/geom.ts`): `closest3(x, y, z, reach)` on scalars (result in `TriTree.hit`: x y z dist; `closestOnTriS` is `closestOnTri`'s expressions on scalars), and `data()`, the tree's arrays as one record (positions, triangles, items, boxes, first, count, second, nodes) for a kernel.
   - `unionDepth` (`rig/grasp.ts`): `unionData` and `unionDepth3`; `unionDepthTuple` is the reference. `closeHands` builds the depth once and hands the scalar form to `triggerInRange`.
3. Measured (below): still over 2 s for the pistol, so step 4 ran.
4. Native: `native/kernels/src/grip.rs`, `grip_cost`: one evaluation of the finger cost's gap terms (`costGaps`) or the thumb cost (`evalTP`): the chain's forward kinematics from the parent's packed frame, the capsule gaps against the prism distance, the other hand's capsules and the keep-out boxes, the overlap with closed fingers and the top plane, or the thumb's pointing and index terms. One input array (layout in the file header). `PartShape.kernel` carries the prism and capsules as data; `chainConsts` (`rig/pose.ts`) gives a bone's packed constants or null (a root, or a bone with follower adjustments: the TypeScript runs). Kernel ABI 2.
5. Sines and cosines: computed in JavaScript with the TypeScript's own expressions and passed in (see `docs/architecture/identity.md`). No trig port.

## Why one evaluation per call, not the whole search

The brief asked to measure a single-evaluation prototype first. One `gripCost` call costs 0.43 us native and 0.37 us WASM with an empty part, against 5.7 us and 4.2 us with 24 edges and 16 capsules (`kernels-bench`-style loop, 200,000 calls). One evaluation of the pistol's second-hand cost is tens of microseconds of arithmetic, so the crossing is a few percent. Keeping the grid and pattern search in TypeScript keeps the angles, the trig and the search's control flow in one place, with no callback into JavaScript.

## Measure

Median of 3, one case at a time, `PERF_DIR=C:/dev-overflow/claude-tmp/OPT10b/perf`. The machine was shared and loaded: free memory moved between 8 and 16 GB, and the same build's compose moved by up to 20 % between runs an hour apart.

| case | wall ms before | after | node peak RSS MB before | after | allocated MB before | after | CPU user ms before | after |
|---|---|---|---|---|---|---|---|---|
| grip-compose | 2482 (2431-2522) | 2047 (2023-2093) | 132.4 | 133.0 | 3885 | 2092 | 2765 | 2343 |
| grip-compose-male | 3180 (2510-3505) | 2155 (2142-2217) | 127.3 | 128.3 | 3821 | 2072 | 3453 | 2531 |
| pistol-two-compose | 4159 (3930-4767) | 4631 (4503-4697) | 130.0 | 130.5 | 8066 | 4530 | 4531 | 4906 |

The compose alone (run3d's `compose + report` line, median of 3 or 5), pairs run back to back:

| step | grip ms | grip-male ms | pistol two-hand ms |
|---|---|---|---|
| before (next/core3d) | 1336 | 1203 | 2818 |
| step 1 (one packed base) | 1184 | 1310 | 2682 |
| step 2 (data depth), and step 1 again right after it | 1137 / 1135 | 1138 / 1143 | 3077 / 3081 |
| step 4 native | 856 to 917 | 873 to 925 | 2627 to 2910 |
| last pair: `AGENT_ART_KERNELS=js` / native | 1197 / 1099 | 1180 / 1132 | 3720 / 3857 |

The pistol's wall-time row is worse: that run was under the heavier load. In the back-to-back pair the pistol's native and js runs are within noise, and the grip gains 8 to 25 %. Allocation (independent of load) halved on every case. The native step gives the pistol under 20 % over step 3. That is the brief's stop rule: stopped there.

## Proof

- `test/3d/rig/search-identity.test.ts`: object depth as data against the tuple form (cylinder, the carbine body, a box, a 7-sided cylinder mesh; 6,000 points each, near and beyond the 0.2 m reach) and the union over the body's parts; the finger search with keep-out boxes, short path against reference path; the grip cost kernel: the whole finger and thumb search in TypeScript, WASM and native on 4 seeded guards (keep-out boxes, a part joined with capsules), every number by its bits.
- Corpus: `--check` and `--check --pow-legacy` all same on the 26 cases (the two 2000-canvas cases not run); `AGENT_ART_KERNELS=wasm` and `=js` all same on grip-compose, grip-compose-male, pistol-two-compose and wear-fit.

## What is left

- The pistol's compose is about 2.6 s. Where its time goes now (profile, native): the grip cost kernel about 2.1 s of it is still the prism and capsule distances (16 capsules, the hull section) at 5 samples per bone; native arithmetic is no faster than V8's JIT here (WASM was faster than the addon in the loop above). The next gain is algorithmic, and keeps the bits: skip a capsule whose bounding distance is above the least already found (the value is a min, so only candidates that can be the least need their hypot), and the same for prism edges.
- `triggerInRange`'s second call (`fpCompose`, the weapon-space `wDepth` closure) still goes through a tuple: about 0.4 s on the pistol.
- WASM copies the whole input per call; it is the fallback, not tuned.
