# OPT1 handover: measuring harness and identity corpus

The harness for the optimization pass. Every later OPT package proves itself with it: no measure in `docs/perf/baseline.md` may get worse, and `corpus.mjs --check` must pass before and after.

No product code changed. No preload or flag was added to the product: the probe is a `--import` preload in `scripts/perf/`, and it does nothing unless `PROBE_OUT` is set.

## Files

- `scripts/perf/measure.mjs`: runs cases, prints the table. Exports `loadCases`, `runOnce`, `measure`, `summarize`, `tableOf`, `hashTree`, `normalize`.
- `scripts/perf/corpus.mjs`: identity corpus `--check` / `--write`.
- `scripts/perf/fixtures.mjs`: fixture homes from seeds: `empty`, `canvases-200`, `kit`, `hard-store`.
- `scripts/perf/run3d.mjs`: the 3D cases (look sheet clay / colors / textured, hard build, bake, wear fit, grip compose). The 3D core has no tool entry yet, so these call the modules the way their tests do, on test fixture solids.
- `scripts/perf/probe.mjs`: preload in the measured child: wall, peak RSS, peak heap / external / array buffers (20 ms samples), user and system CPU.
- `scripts/perf/treemon.ps1`: Windows tree monitor run with `-EncodedCommand` (no execution policy change): working set of the whole process tree sampled about every 25 ms, each process's own peak working set, and GPU counters.
- `test/perf/cases/*.json`: one case per file. `test/perf/corpus.json`: sha256 of every output. `test/perf/harness.check.mjs`: the harness test.

## How to run

```
npm run perf                                   # every case, 3 runs each, table on stdout
node scripts/perf/measure.mjs kit-render-clip look-clay --runs 3 --json out.json
node scripts/perf/corpus.mjs --check           # re-runs every case once, compares; exit 1 on a difference
node scripts/perf/corpus.mjs --check grip-compose
node --test test/perf/harness.check.mjs        # the harness test (empty case only)
node scripts/perf/corpus.mjs --check --pow-legacy   # same check with V8's legacy Math.pow in every process (OPT-N1)
```

Added by OPT-N1: every measured child gets `NODE_COMPILE_CACHE=<PERF_DIR>/compile-cache`. The first run after that folder is made is reported on its own line as "cold" and not counted in the median (one extra run is made). The table has an "allocated MB" column (V8 `total_allocated_bytes` at exit). `--write` stores a `runtime` block (node, v8, zlib, icu, brotli, platform, arch) in the corpus, and `--check` prints one line when the running build differs from it.

Work folders go under `PERF_DIR` (default `C:/dev-overflow/claude-tmp/OPT1/perf`): `fixtures/<fixture>-<seed>` is built once per invocation, and each run copies it to `runs/<case>-<i>/home`. Every run is a fresh child process with `AGENT_ART_HOME` set to that copy and `--port 1`, so it never reaches a running server. One case runs at a time; free memory is recorded at the start of each run.

## How to add a case

Add `test/perf/cases/<name>.json` (the name must match the file):

```
{ "name": "kit-render-clip", "fixture": "kit", "tool": "art_model",
  "args": { "action": "render", "name": "kit_rig", "canvas": "r_clip", "clip": "sway", "frames": 16, "camera": "side", "size": [160, 120] } }
```

Optional: `seed` (fixture seed, default 1), `profile` (tool profile, e.g. `"2d"` for `art_hud`), `pre: [{tool, args}]` (calls made into the fixture before measuring, not measured). For a 3D case use `"op3d": "<op>"` instead of `tool` / `args` and add the op to `run3d.mjs`. Then `node scripts/perf/corpus.mjs --write <name>` once to record its outputs, `--check <name>` twice to see it is stable, and add its row to `docs/perf/baseline.md`.

## What the corpus hashes

- The reply text, with the run's home and the repository folder replaced (`<HOME>`, `<ROOT>`, also JSON-escaped forms) and `"ms":N` / `"x_ms":N` replaced by `<T>`.
- Every file the call added or changed in its home. JSON files are hashed without wall-clock and timing keys (`created`, `updated`, `modified`, `ts`, `ms`, `timings`, `*_ms`). Other files are hashed as bytes (PNG, GLB, WAV).
- Not hashed: `cache/` (the hard build store writes bytes that differ per write; the build result itself is in `out/result.json`).

`--write` is only for a package whose brief says an output may change. In this plan that is none.

## Notes for later packages

- `tree peak WS` is sampled and can miss short peaks; `tree sum of peaks` adds each process's own peak working set (an upper bound). `node peak RSS` comes from the child itself.
- GPU: the counters `GPU Engine / Utilization Percentage` and `GPU Process Memory / Dedicated Usage` are read for the tree every 400 ms. They are readable on this machine; every case reads 0, as expected: the look renderer forces SwiftShader. R22 was not present when this was written.
- The hard build case is a small receiver-like part (profile, pocket, profile, union, chamfer finish), not a full weapon statement. The store case uses a store made by one cold build in the fixture. The store key carries a hash of the source, so a fixture is rebuilt per invocation and stays valid after edits.
- The `canvases200-model-list` case is the workspace-load cost (OPT2, OPT3).

## Dependencies

None added.
