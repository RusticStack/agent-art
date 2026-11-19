# OPT11b2: CAD worker pool, retry

Branch `wp/OPT11b2-pool` from `next/core3d` 7d2db756. It takes the pool of the first attempt (`wp/OPT11b-pool` 2c8717f4: `src/core3d/backends/host.ts`, the statements computed ahead in `src/core3d/hard/build.ts`, the ref context in `refs.ts` and `evaluator.ts`, the shared compiled module in `cad.ts`, the `pool-start` case) and adds two changes.

## Result

The compact weapon's cold build (fresh store, P2.38 w4 settings, private runner outside the repo). Three runs alternated, `next/core3d` export against this branch's export, sibling folders under `C:\dev-overflow`, free memory about 25 GB at each start.

| run | next/core3d wall s | branch wall s | next/core3d tree peak MB | branch tree peak MB |
|---|---|---|---|---|
| 1 | 198.4 | 115.5 | 2622 | 3205 |
| 2 | 200.3 | 115.2 | 2633 | 3203 |
| 3 | 198.2 | 116.2 | 2637 | 3151 |
| median | 198.4 | 115.5 (1.72x) | 2633 | 3203 |

Peak limit: in-process peak plus 8 x 200 MB = 4233 MB; measured 3203 MB (8 workers, about 71 MB each over the in-process peak).

Byte identity: every output file (high and plain `weapon.json`, `recipe.json`, `tris.json`) is the same in all three pairs, and in a first pair on the worktree (8 workers against `AGENT_ART_CAD_WORKERS=0`). The difference the first attempt saw is gone with OPT11d's canonical triangles.

## Where the time goes now

Statement time in the build is 165 s in process and 88 s with workers. One statement, `stitch` (66 s), runs from start to end in one worker: it is the critical path. The knurls (about 14.5 s each) run beside it. The union "gun" takes 13.8 s against 6.9 s in process (it reads every part, many unpacked from worker bytes). Meshing (high and plain, about 15 s) and the plain build stay in the main thread.

## Changes over the first attempt

- `poolSize(env, freeMb, cores)`: at most 8, one core left for the main thread, and (free memory less 4 GB reserve) / `WORKER_BUDGET_MB` (256 MB; NB2 measured about 175 MB per instance). The first attempt counted 2 GB per worker. Free memory and cores are arguments so the test can set them.
- Largest first: the pool's queue is sorted by expected cost, stable for ties. Cost is the time the statement took when it last ran on this builder (warm builds), else its params' size. Order never changes output: a worker's result is used only under the statement's key.
- Kept from the first attempt: workers stay warm for the builder's life (one pool per `HardBuilder`, `dispose` closes it), one compiled `WebAssembly.Module` posted to every worker, parts cross as transferred store records (bytes), workers do not mesh (they return parts; meshing happens once, in the main thread), library memory reported per task and the worker replaced past 1536 MB.

## Tests

- `test/3d/hard/build-workers.test.ts`: reply, names and mesh equal with 2, 4 and recycled workers; stored build after a worker build; no pool under `aheadMin`; new: pool size against cores and free memory.
- `test/3d/hard`, `test/3d/kernel`, `test/base/boundary.test.js`, `test/base/modules.test.js`: 517 pass, 0 fail.
- `npm run check`, `npm run fmt -- --check`: pass.

## Private runner

`C:\dev-overflow\claude-tmp\OPT11b2\run.sh`, `cmp.sh`, `pairs.sh`; outputs under `C:\dev-overflow\claude-tmp\OPT11b2\private\m\`.
