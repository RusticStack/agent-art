# OPT14 handover: fixture cache and test runs that fit in memory

Harness and test tooling only. No product file changed. Numbers in `docs/perf/baseline.md` (OPT14) and `docs/perf/test-memory.md`.

## Fixture cache

- `scripts/perf/fixture-cache.mjs`: `cachedFixture(spec, build)`. Folder `PERF_FIXTURE_CACHE` (default `C:/dev-overflow/claude-tmp/perf-fixtures`), one home per `<fixture>-<seed>[-<pre>]-<key>` with a `.json` manifest beside it. Treat a cached home as read-only: runs copy it.
- Key: fixture name, seed, `pre` calls and profile, package version, the harness files that build it, and the source files that decide its bytes (`keySources`). canvases-200 and canvases-2000 key on the document, PNG, save and index path (`src/engine.js`, `src/doc.js`, `src/png.js`, `src/base`, ...) and, for 2000, the model files of the kit part; every other home keys on all of `src` (they build in seconds). A change outside the narrow list that changes canvas bytes would not rebuild them: use `PERF_FIXTURE_REBUILD=1`, or add the file to the list.
- Build: temp folder, renamed into place; lock folder `<home>.lock` with `owner.json`; a waiter polls every 2 s; a lock whose pid is gone, or older than `PERF_FIXTURE_LOCK_MIN` minutes (180), is taken over.
- Runs: `PERF_DIR/runs/<pid>-<t>/<case>-<i>`, removed on pass (`PERF_KEEP_RUNS=1` keeps it), kept on failure.
- canvases-2000 builds in worker threads (`scripts/perf/fixture-worker.mjs`; `PERF_FIXTURE_WORKERS`, 0 = old sequential build): 155 s instead of about 16 min, same bytes (see baseline).
- `scripts/perf/treepeak.mjs -- <command>`: wall and peak tree memory of any command.

## Test runs

- `npm run t3d -- <paths>` (`scripts/test3d.mjs`), described in `docs/perf/test-memory.md`. The look folder runs in chunks of 6 per process with `--test-isolation=none` and one renderer held by `scripts/test3d-hold.mjs` (a silent reporter; a global setup cannot be used, because the held browser keeps the process alive and the run's end, which the teardown waits for, never comes).
- The whole folder in one process is worse (8.6 GB): the look tests close their Studio in a top-level `after()`, which with no isolation runs only at the end of the process. Wrapping each file's tests in a `describe` (so `after` is per file) would let one process serve the whole folder; not done here, to leave the 29 test files alone.

## Tests

`test/perf/fixture-cache.test.mjs`, `test/perf/test3d.test.mjs`, `test/perf/harness.check.mjs` (fixture list fixed to include canvases-2000).
