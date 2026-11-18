# OPT10 handover: grip search kernel, step 1 (TypeScript)

Step 1 is done: the grip search runs on packed frames and scalars, the same bits as before. Step 2 (the Rust port into `native/kernels`) is not started.

## What changed

- `src/core3d/rig/pose.ts`: packed frames (7 doubles per bone: q x y z w, t x y z). `packFrames`, `forwardPackedMoved` (forwardWorldMoved in place on a `Float64Array`), `forwardPackedBone` (one bone's chain from its root), scalar `rotAddS` and `rotS` writing to a shared scratch (`packedOut()`). Every expression is the tuple form's, in the same order (qOfAngles through qAxis on unit axes, including the `0 * s` terms; rMul's constant translation term per bone is cached).
- `src/core3d/rig/fparms.ts`: `fpPack`, `fpForwardPacked` (fpForwardMoved in place, root moves applied), `fpWorldOf` (fpForward(...).world[i] alone). `armFrom` reads the hand frame with `fpWorldOf` (it posed the whole skeleton and its skin transforms 4 to 6 times per evaluation). `triggerInRange` poses the index chain in place.
- `src/core3d/rig/grasp.ts`: the finger closing cost and the thumb cost on packed frames, angles set in place on fresh objects owned by the search; the prism distance as data (`PartShape.sdf3`, packed edges; hypot only for the nearest-edge candidates; leaves the inside loop at the first outside edge); the hand capsules of `partWithHand` as data (hypot only for the nearest candidates); capsule pairs whose bounding spheres are far apart skip the segment distance (callers only use distances under the radius sum). `sdfOf(ps)` gives a scalar distance for any PartShape.
- `FP_REFERENCE.full` still runs the tuple forms: the differential tests compare against it.

Why the pruning keeps the bits: a minimum of hypot values is the same value whichever order it is taken in; the squared or square-root forms only pick which edges or capsules can be the least (margins 1e-6 relative or 1e-9 m, far wider than the rounding of either form), and hypot is taken for every one that can. A NaN anywhere falls back to taking every hypot.

## Proof

- `test/3d/rig/search-identity.test.ts`: added packed frames and `fpWorldOf` against fpForward for every seventh bone; the prism distance against the old closure (8 seeds, random and stated sections, 4,000 points each); the capsules against the old per-segment form; a whole `long.ready` compose on the short path and the reference path.
- Corpus `--check` and `--check --pow-legacy`: all same (2000-canvas cases not run).

## Measure

See `docs/perf/baseline.md`, section OPT10. The compose itself: grip 2.5 to 1.15 s, pistol two-handed 5.4 to 2.66 s. Case wall (with 1.4 s of base load and rig build): 4.1 to 2.5 s and 8.1 to 4.0 s. Allocated: 18.6 to 7.3 GB and 47.5 to 11.5 GB.

## What is left (for step 2)

- The pistol compose is still over 2 s, so the brief's stop rule for step 1 is not met. Profile after step 1 (pistol two-handed): the prism and capsule distance about 1.1 s of 2.7 s, packed forward kinematics about 0.3 s, the trigger search's `depth` closure about 0.4 s, `fpBase` once per finger close and the skin rounds about 0.4 s.
- A port must carry `sin`, `cos` (forward kinematics) bit-equal to V8's: see `docs/architecture/identity.md`. `depth` (grip.ts `objectDepth`) and `keepOut` boxes are closures today and would need to be data first.
- The remaining allocation (7.3 GB on the grip) is in the seat loop, the skin rounds, `solveArm`'s turn search and the rig build.
