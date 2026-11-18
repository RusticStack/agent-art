# OPT7 handover: grip, skin and crossing search shape

Same results, less work. Every output is byte-equal (corpus check `same` on all four cases, differential tests below).

## Numbers (median of 3, one at a time)

| case | before ms | after ms | speed-up |
|---|---|---|---|
| grip-compose (female support hand) | 11081 | 4147 | 2.67 x |
| grip-compose-male | 11108 | 4239 | 2.62 x |
| pistol-two-compose | 23479 | 8819 | 2.66 x |
| wear-fit | 3051 | 2750 | 1.11 x |

The target was 3 x on each grip case; it is not reached.

## Items

1. Incremental forward kinematics (`pose.ts`, `fparms.ts`, `grasp.ts`). `forwardWorld`, `skinOf`, `affectedBones`, `forwardWorldMoved` in `pose.ts`; `fpBase`, `fpForwardMoved` in `fparms.ts`. The finger search and the thumb search pose the rest of the skeleton once and then compute only the moved chain, its followers and descendants, with the same expressions. Per skeleton constants (rest relative to parent, rest inverse) are cached in a WeakMap checked against the bones' rest objects. `fpForward` computes the skin transforms once instead of twice.
2. Subset skinning (`corrective.ts`, `fparms.ts`, `grasp.ts`). `skinCorrectedAt` adds correctives and blends per listed vertex in the same order; `fpSkinAt` uses it. The seat, the skin rounds, the 80-step back-off and `graspReport` skin the hand vertices only, so the whole-mesh corrective copy is gone from the search.
3. Crossing counter (`validity.ts`, `measure.ts`). `selfCrossings` runs only checkMesh's self-intersection pass (same weld, same grid, same order, same one-partner rule, same list limit). `crossings` uses it, so every `crossPairs` call in wear and hair skips the edge, piece and volume passes.

Not done from item 3: reusing the body's grid cells across rounds. The cell size is the mean triangle extent of the joined mesh (body plus the piece that moves), and the pair order follows the Map's insertion order, so a body-only grid changes which pair claims a triangle's one partner slot. That order dependence is the P7.10 row; it waits for the package that fixes it.

## Identity

- `test/3d/rig/search-identity.test.ts`: FK on random angles and moved sets, subset skin on random poses, and the finger/thumb search and the seat on seeded random hands (arm scale 1 and 1.1) and random hand guards. Each runs the reference path (`FP_REFERENCE.full = true`: full skeleton, full mesh, as before) and the short path, compared bit for bit through JSON.
- `test/3d/kernel/self-crossings.test.ts`: `selfCrossings` against `checkMesh` on random soups, two list limits.
- `FP_REFERENCE` is exported from `fparms.ts` for these tests only.

## What is left (profile of the female grip after OPT7)

`sdf` of the part 16 %, `len` 9 %, the three `crossings` calls in the final frame check about 20 %, `qNorm` 6 %, GC 4 %. Next gains: the frame check's crossings (OPT8 kernel), and the sdf and capsule arithmetic without tuples (OPT10).

## Harness

`scripts/perf/run3d.mjs` ops `grip-male` and `pistol-two` (the H9 proof pistol from `handover/H9/weapons.ts`), cases in `test/perf/cases/`, corpus rows recorded once from the code before any change.

## Dependencies

None added.
