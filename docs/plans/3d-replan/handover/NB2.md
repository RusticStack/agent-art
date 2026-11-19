# NB2 handover: CAD library memory after use, bake held through compose

Package NB2 (follow-up to NB, OPT18 plan). Branch `wp/NB2-surface` from `wp/NB-surface`. `next/core3d` was already in it at the start: nothing to merge, and `test/perf/corpus.json` is unchanged.

## Result in one line

The OpenCascade instance can now be released (`releaseCad`, `cadBuilt` with an idle time), and a released instance is freed. The targets are not reached: `look-textured-2048` stays at about 584 MB, `look-textured` at about 315 MB and `bake-2048` at about 425 MB. Freeing the instance gives back only part of the 175 MB a build adds (see 1). Nothing in the run frees it before the bake. Cut 2 was not made (see 3).

## 1. What the CAD build costs, and what release gives back (probes)

Scripts: `C:\dev-overflow\claude-tmp\claude\...\scratchpad\occ-*.mjs`, `stages*.mjs` and `worker-probe.mjs` (scratch). The block fixture built five times in one process, `--expose-gc`:

| state | RSS MB | V8 heap total / used MB |
|---|---|---|
| modules loaded, no instance | 82 | 22 / 15 |
| after a build, instance kept | 230 | 81 / 17 |
| after a build, `releaseCad` and full GC | 175 | 77 / 13 |

- The instance's linear memory (100 MB here) is freed once it is dropped and a full GC runs. The FinalizationRegistry check in the new test proves the drop.
- Two things kept it alive, and both are cleared now. One is replicad's `setOC` pointer. The other is replicad's table of shape kinds (`cache` in `casting-*.js`), which kept the last instance.
- What stays after a release is about 93 MB, and about 64 MB of it is V8 heap pages that grew during the build and are not given back (heap total 77 MB against 13 MB used).
- A worker thread does no better. Terminating a worker that built the block took RSS from 266 to 164 MB, so 113 MB stayed above the start. Each cold build in a worker cost 700 to 755 ms against 530 ms in-process, plus 220 ms to terminate. On `look-textured` that would be about 12 % more wall time, over the 5 % budget. Not adopted.
- Without a forced GC, nothing frees the released instance before the bake: V8 runs no full collection there. Stage RSS in `look-textured-2048` is the same before and after (block 267, bake 419, compose 566, peak 585 MB).
- Even a forced GC right after the fixture moved the case peak by nothing (605 against 586 MB). The peak is in compose, and there the bake result (168 MB) and the maps are what count.

## 2. What changed

| change | file |
|---|---|
| `releaseCad()`: drops the cached instance, clears replicad's pointer and its shape-kind table. A `Cad` still held keeps working. The next `loadCad()` loads a new one (about 70 ms; its first build runs about 200 ms slower while the code warms up) | `src/core3d/backends/cad.ts` |
| `cadBuilt(cad, idleMs = CAD_IDLE_MS)`: the end of a build on the cached instance. It releases at once at `CAD_RELEASE_BYTES` (512 MB) or more, otherwise after `CAD_IDLE_MS` = 5000 ms with no `loadCad()` call (an unref'd timer). Consecutive builds within 5 s keep the warm instance | same |
| `rebuildHard` calls `cadBuilt` after a build (and after a restarted one) | `src/core3d/hard/evaluator.ts` |
| The test fixture releases right after building (`cadBuilt(cad, 0)`): its mesh is plain arrays | `test/3d/surface/solids.ts` |

Long MCP session: no MCP tool reaches the CAD path on this branch. Searching for `loadCad`, `rebuildHard` or `HardBuilder` outside `src/core3d` finds nothing. So there is no session to measure. When the tool is wired, its idle path is `rebuildHard` → `cadBuilt`, and the session must also drop its `HardBuilder` for the memory to go. In the probe that gives 230 to 175 MB after a GC.

## 3. Cut 2 (bake not held whole): not made

- `compose` reads the bake in every layer: face, position, normal, curvature and occlusion, through masks, distance fields and decals, until the end. After that, `reliefNormal` still reads filled, tri, covered, normal and tangent. A strip or tile compose would mean rewriting about 1,600 lines of neighbourhood passes. Not attempted.
- Dropping fields inside `compose` cannot free them. The caller's argument keeps the bake alive, and in the product `surface/statements.ts` keeps the bake on purpose (`cache.bake`) for warm rebuilds.
- Narrower types (face and region as i16) would change the `bake-*` corpus hashes, so they are not allowed.
- After `compose`, the bake is already garbage in the cases: `texturedMesh` starts at 385 MB.

## 4. Remaining breakdown at 2048 (`look-textured-2048`, unchanged)

| item | MB |
|---|---|
| Node, modules, addon | 92 |
| CAD build left in the process (instance or, after release, heap pages and code) | 175 (93 after a release plus GC) |
| bake result, live through compose | 168 |
| compose result (maps) | 80 |
| compose garbage and relief scratch at the peak | 50 to 70 |

300 MB at 2048 needs `compose` to work on a bake it can drop, or a bake re-made in strips. Either one is a redesign of `compose`, not a memory cut.

## 5. Measures

See `docs/perf/baseline.md`, "NB2". Wall: no case is worse beyond its spread. An earlier pass measured the worktree under `.claude\worktrees` against an export under `C:\dev-overflow` and showed after 5 to 20 % slower, even on `hard-build-store`, which no change reaches. That gap came from the folder: measured side by side in sibling exports it is gone, and the table uses that run. The warm consecutive build (`exact-memory`, `hard-build-store`) is unchanged: release only happens after 5 s idle or at 512 MB.

## Identity

- Corpus `--check` and `--check --pow-legacy`: all cases same.
- `test/3d/kernel/cad-release.test.ts` (new) checks four things. A released instance is collected and a new one builds the block with the same mesh bytes. A held instance keeps working after release. The idle time keeps the instance, then releases it. `cadBuilt` on an instance other than the cached one changes nothing.
- `test/3d/hard`, `test/3d/kernel` (including `canonical-mesh`, the OPT11d stored-equals-cold proof) and `test/3d/surface` pass. `values-from-look` failed its 60 s time assertion once (132 s with 23 jobs in parallel) and passes alone (111 s for the file). `test/3d/look`, which includes `surface-identity`, passes in all six tree-peak runs.
