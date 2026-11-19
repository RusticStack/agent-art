# Test runs and memory

`npm run t3d -- <files or folders>` (`scripts/test3d.mjs`) runs test files with as many test processes at once as the free memory allows. `npm run t -- <files>` is unchanged: node's own runner, one process per file, as many at once as cores less one, whatever their memory.

## How it schedules

- Each file is one job (`node --import ./scripts/preload.mjs --test <file>`), with the memory class of its folder below.
- The look folder runs in chunks of 6 files per process (`TEST3D_LOOK_CHUNK`), with `--test-isolation=none` and one renderer held for the chunk (`scripts/test3d-hold.mjs`, a silent test reporter that takes `holdRenderer()` and releases it when every queued top-level test has completed). `renderer-warm.test.ts` runs alone: it tests the browser's own launch and close.
- Why chunks and not the whole folder in one process: the look tests close their Studio in a top-level `after()`. With no isolation that hook runs only when the whole process ends, so every file keeps its page (one renderer process of the browser, about 150 MB, and its share of the GPU process) until then. The whole folder in one process peaked at 8.6 GB and took 71 s; a chunk of 6 peaks at 2.6 GB at most.
- Budget: `--memory-mb`, else `TEST3D_MEMORY_MB`, else 75 % of the free memory at start less 1 GB. Jobs start heaviest first while their classes fit; a job also waits while the machine's free memory is below its class plus 1 GB (other agents). One job always runs. At most `--jobs` (default cores less one) at once.
- `--list` prints the jobs with their classes and the budget, and runs nothing.

## Memory classes

Peak working set of the whole process tree for one test process (`scripts/perf/treepeak.mjs`, Windows tree monitor sampled every ~25 ms; short runs can be missed, so these are rounded up). Measured 2026-11-19, Node 26.13.0, two files per folder.

| folder | files | uses the browser | measured peak MB (files sampled) | class MB |
|---|---|---|---|---|
| look, a chunk of 6 in one process | 29 | yes | 2,619 (largest chunk) | 2,700 |
| look, one file | 30 | yes | - | 900 |
| compare | 10 | 2 files | 776 (closeups), 155 | 900 |
| surface | 58 | 5 files | 378, 399 | 700 |
| hard | 89 | no | 339, 365 | 500 |
| kernel | 34 | no | 323 | 500 |
| soft | 93 | no | 252, 306 | 500 |
| human | 23 | no | 349, 327 | 500 |
| fit | 4 | no | 334, 326 | 500 |
| place | 5 | no | 352, 289 | 500 |
| rig | 22 | no | 384, 284 | 500 |
| ref | 45 | no | 285, 214 | 500 |
| fixed | 7 | no | 188 | 400 |
| export | 5 | no | 203 | 400 |
| doc | 3 | no | (under one sample) | 300 |

## The look folder, before and after

Whole folder (30 files, 97 tests), peak tree working set, one run each, free memory 11.9 to 13.3 GB at start.

| run | wall s | tree peak WS MB | sum of process peaks MB |
|---|---|---|---|
| before: `npm run t -- test/3d/look` (one process and one browser per file, 23 at once) | 29.5 | 10,208 | 17,264 |
| one process for the whole folder, one held renderer | 70.9 | 8,580 | 15,817 |
| after: `npm run t3d -- test/3d/look` (default budget, 8.8 GB) | 37.6 | 6,171 | 20,104 |
| after, `--memory-mb 3000` | 73.8 | 2,868 | 18,224 |

The default trades 8 s for 4 GB of peak; a small budget keeps the peak under it at the cost of running serially.
