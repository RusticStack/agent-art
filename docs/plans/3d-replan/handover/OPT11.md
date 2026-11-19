# OPT11 handover: CAD weld, store packing, store key and pruning (part a)

Branch `wp/OPT11-cad`. This is part a of OPT11. The worker pool (part b) was not started. The measured graph width is the reason, and the design is below.

## 1. Statement graph width of the weapon

Script: `docs/plans/3d-replan/handover/OPT11/graph-width.ts <recipe.json> <store/build>`. It reads the edges the build key uses (inputs, plus earlier statements whose faces a statement names). The weights are each statement's stored `ms`. The inputs are the compact weapon's final recipes (P2.38 round w3) and that run's store. Both are private and stay outside the repository.

| build | statements | levels | widest level | total s | critical path s | width (total / critical) | list schedule on 2 / 4 / 8 / 16 workers, s |
|---|---|---|---|---|---|---|---|
| detailed (w3 high) | 182 | 11 | 106 | 133.1 | 53.0 | 2.51 | 79.2 / 70.0 / 64.0 / 58.2 |
| plain (w3 plain) | 169 | 11 | 106 | 85.8 | 53.0 | 1.62 | 61.7 / 56.7 / 53.9 / 53.1 |

The critical path is `frame` (profile, 16.0 s), then `stitch` (panel line, 32.8 s, detailed only), then the `gun` union (12.6 s). The two fastener rows (12.4 s and 12.1 s) are the other heavy statements. On 8 workers the best case is 2.1 times faster for the detailed build and 1.6 times for the plain one, against the plan's guess of 4 to 6. Most of the remaining time is a few long statements in a row, not many statements side by side.

## 2. Done (part a)

- **Typed weld.** `PointWeld` in `backends/mesh.ts` is an open-addressing table on the bits of the coordinates. It replaces the string-keyed maps in `cad.mesh` and `meshBySetting`. It gives the same result as `${x}|${y}|${z}`: first-seen order, first-seen coordinates kept, 0 and -0 as one point, every NaN as one value. It hashes exact bits, not quantised values, because quantising would weld points the old code kept apart. Grid maps (`byHash`, `sharedEdges` buckets, `meets`, `takers`) use `getOrInsertComputed` instead of re-spreading arrays.
- **Packed records.** In `surface/store.ts`, records are written as `"AASURC1\n"`, then the codec name in 8 bytes (`zstd`), then the plain length as a u64, then the zstd level 3 stream. Plain `AASURF1` records still read. An unknown codec, a record cut short or a decode failure counts as a miss. `writeStore` still returns the plain size, so the "MB stored" reply lines do not change. `encodeRecord` and `decodeRecord` give the plain form in memory, as one buffer that can be transferred. This is the binary hand-off part b will use for parts and meshes. Temporary file names now carry `threadId`, which is safe for broker threads.
- **Level chosen on the real weapon store** (`OPT11/codec-probe.mjs`):

| store | raw MB | zstd-1 | zstd-3 | zstd-6 | zstd-9 | brotli-4 |
|---|---|---|---|---|---|---|
| hard build, 474 records | 163 | 0.311 (504 / 786 MB/s) | **0.271 (392 / 771)** | 0.258 (155 / 853) | 0.252 (103 / 838) | 0.278 (120 / 473) |
| surface, 5 of 20 records | 497 | 0.129 (968 / 1047) | **0.120 (729 / 1027)** | 0.107 (309 / 1048) | 0.105 (202 / 1090) | 0.122 (248 / 670) |

  Each cell is the size ratio, then encode / decode speed in MB/s. Level 3 is the knee. Level 6 saves 5 to 10 % more and encodes 2.4 times slower. Whole weapon store (`OPT11/store-roundtrip.ts`): 162.8 + 1993.2 = 2156 MB plain becomes 44.2 + 239.9 = 284 MB packed. That is 0.13 of the plain size.
- **Narrower store key.** `buildStamp()` no longer hashes the files that only store or list documents (`STAMP_SKIP`: `build-store.ts`, `surface/store.ts`, `doc/store.ts`, `doc/history.ts`, `doc/summary.ts`, `base/store.js`). These files are not hashed and the stamp does not follow their imports. From `package.json` it hashes only the versions of the four libraries the backends load. The release version is still in the version string. Every other file `build.ts` reaches is still hashed. I did not try a per-statement-module key: a statement's kind reaches most of `hard/` through shared helpers, and a missed file would serve stale parts.
- **Stale-version pruning.** `BuildStore.prune` runs on a store's first `put`, once per version. A `version` file in the folder names the last version that pruned. Pruning deletes the records of other versions, unreadable records, and parts with no record, but only those unused for `PRUNE_IDLE_MS` (1 hour; reads touch the file time). Two checkouts that share a home and take turns therefore do not wipe each other's warm records.
- **Leaks granted from OPT-N2.** `using _scope = lib.scope()` at the entries of `buildBlend`, `fieldBody` and `standInCap`.

## 3. Measures

Median of 3, `PERF_DIR=C:/dev-overflow/claude-tmp/OPT11/perf`, before = unchanged code (`next/core3d` 68a8baf9).

| case | wall ms before / after | node peak RSS MB before / after | tree peak WS MB before / after | allocated MB before / after |
|---|---|---|---|---|
| hard-build-cold | 474 (467-499) / 488 (461-498) | 212.2 (189.2-212.4) / 190.0 (189.1-202.5) | 201.5 / 190.2 | 215.7 / 220.6 |
| hard-build-store | 225 (222-229) / 227 (226-240); 5 runs after: 234 (224-283) | 164.8 (164-187.4) / 187.5 (187.5-188); 5 runs after: 189.2 (165.6-189.6) | 153.4 / 142.7 | 163.3 / 173.1 |

The node peak RSS of the store case is bimodal both before and after: about 165 MB or about 188 MB per run, with external memory 3 or 26 MB. Five runs after give both modes again, so this is spread, not a change. The perf hard case is a five-statement part, so neither weld nor packing shows in its wall time.

Store size after two code edits (`OPT11/two-edits.mjs`: the perf hard build three times, with an edit to `hard/profile.ts` before builds 2 and 3, each edit more than an hour apart): 11 files and 28 KB on disk, against 33 files and 443 KB that the old code keeps (all plain, nothing pruned). For the weapon that means one version at about 44 MB (build) instead of three at 163 MB each.

Not measured: a cold build and a stored build of the whole weapon (385 s and about 45 s in P2.38, with a 12 GB heap). Its store records are from older code, so a stored build needs a new cold build first, and there was not enough free memory (10 to 12 GB) for that next to the other agents. Decode cost on that store at zstd 3: 0.2 s for the 163 MB build store, 1.9 s for the 2 GB surface store.

## 4. Part b, the worker pool: not done, design for the next package

Do not run whole statements in workers by rewriting `HardBuilder.run`. It keeps cross-statement state that is not in a packed part:
- turned axes registered per Cad instance (`turnedAxis`, rebuilt by `makeAxes`);
- union pair caches (`joinedCache`, `gapCache`, `setHiddenStore`);
- reference lines and finish marks, re-added after `Part.unpack`;
- check mode's uncut and stand-in state.

The workable shape is a prefetch that runs alongside the main loop, with that loop still deciding everything in statement order:
1. Once a statement's inputs are all `Part`s in `results`, its speculative key can be computed: `opKey(op, inputKeys, false, readsOf(op, opts, earlier))`. This applies only to a statement that is not a union, finish, turned statement or its descendant, and not run in check mode.
2. Send it to a worker as `{op, opts (cloneable part), inputs: encodeRecord(Part.pack())}` with the buffers transferred. The worker returns the same fields a `StoredMeta` plus a `PackedPart` hold.
3. When the main loop reaches the statement, it uses the worker entry only if the key is equal. It consumes the entry the way the store path does (unpack, `addRefLine`, `markFinished`) and records the statement as "ran", so the reply stays the same. Any mismatch or worker error means the statement runs in process.

Identity then rests on the same property as "stored build equals cold build". Host (`backends/host.ts`, per node26 A2): `worker_threads`, one `WebAssembly.Module` compiled once and passed to the Emscripten factory through `instantiateWasm`, `resourceLimits.maxOldGenerationSizeMb`, `cad.memoryBytes()` reported after each task, the worker replaced past the limit, a test switch to recycle after every statement, and `AGENT_ART_CAD_WORKERS` (1 = today's behaviour). Measure `pool-start` as a new case file. Expected gain: at most 2.1 times on the detailed weapon and 1.6 times on the plain one (section 1).

## Proof

- `test/3d/kernel/point-weld.test.ts`: on 20 seeded soups with repeats, signed zeros, NaN and float32 input, the indices and the coordinate bits equal the string weld.
- `test/3d/surface/store-packed.test.ts`: every record of a store made by the perf fixture's hard build (`run3d.mjs` `hardBuild`) is packed with zstd and decodes to the same plain bytes (re-encoding the decoded value gives those bytes again). Written plain, it reads back alike. The test also covers every typed array kind, unaligned views, and that a record cut short, an unknown codec or a non-record is a miss.
- `OPT11/store-roundtrip.ts` on the weapon store: 494 of 494 records give the same plain bytes after packing.
- `test/3d/hard/build-store-stamp.test.ts`: the stamp formula, that skipped files are not hashed or followed, that library text counts, and that pruning happens once per version and only on idle records. The existing case "records of older code are not matched, nothing is deleted" still passes, because its records are fresh.

## Dependencies

None added. zstd is `node:zlib` (Node 26.13).
