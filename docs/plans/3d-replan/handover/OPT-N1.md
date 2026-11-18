# OPT-N1 handover: the Node 26 floor

Node 26.13 or later is required. The entry turns on Node's compile cache. No output changed: the corpus passed in both `pow` modes, twice each. Measures are in `docs/perf/baseline.md` (section OPT-N1). The identity rules are in `docs/architecture/identity.md`.

## Released files touched, with the exact change

- `bin/agent-art.js`: now the entry (about 40 lines). Static imports of `node:module`, `node:os`, `node:path`, `node:fs` only. It checks the version (below 26.13: one line on stderr, exit 1), turns on the compile cache in `<user cache>/agent-art/compile-cache/<package version>` unless `NODE_COMPILE_CACHE` or `NODE_DISABLE_COMPILE_CACHE` is set, removes other version folders when it makes a new one, ignores any error there, then `await import('../src/main.js')`.
- `src/main.js`: the old body of `bin/agent-art.js`, moved with `git mv` and unchanged (its `../src/...` imports and `ROOT` still resolve).
- `src/assets.js` (4 lines), `src/cleanup.js`, `src/engine.js:140`, `src/fp2d.js:201` (two calls), `src/fp2darms.js`, and the 3D files `kernel/exact/errors.ts`, `place/geometry.ts`, `rig/weights.ts`: `localeCompare(x)` became `localeCompare(x, 'en')`. Nothing else on those lines.
- `src/fpops.js:597`: `Buffer.from(x.buffer, x.byteOffset, x.byteLength)` on both sides.
- `src/base/png.js`: `crc32` sends `Uint8Array` / `Buffer` / `Uint8ClampedArray` to `zlib.crc32`; other input (plain arrays, wider typed arrays, which the old loop read element by element) goes to the kept loop, kept as the internal `crc32Table`; the test carries its own copy of the loop as the reference.
- `package.json`: `engines.node` `>=26.13.0`; `files` gains `dist/main.js`; `test` uses the preload; new script `t`.
- `README.md`: badge and the "Zero dependencies" line say Node.js 26.13. `CHANGELOG.md`: Unreleased entry (breaking).
- `tsconfig.core3d.json`: `target` and `lib` `ESNext` (with `DOM`).
- `scripts/build.mjs`: bundles `src/main.js` to `dist/main.js` (esbuild gets `--target=esnext`); copies `bin/agent-art.js` to `dist/agent-art.js` with the program import pointed at `./main.js`, failing if that import is not found exactly once or if the entry gains a non-`node:` static import. Page-path rewrite and the no-`.ts` check stay on the bundle.
- `scripts/pack-proof.mjs`: checks both files are installed and the entry imports `./main.js`; uses a user cache folder under `--out`; fails when the cache holds no entries or a warm start is not faster than the first.
- `scripts/vite-notices.js:52`, `scripts/check-ui-build.js:171`: `'en'` locale.
- `scripts/perf/probe.mjs`: `allocated_mb`. `measure.mjs`: `NODE_COMPILE_CACHE=<PERF_DIR>/compile-cache` for children, cold run reported apart and not counted, "allocated MB" column, `runOnce(c, i, { env })`. `corpus.mjs`: `runtime` block, a one-line note on `--check` when the build differs, `--check --pow-legacy`.
- New: `scripts/perf/pow-legacy.mjs`, `scripts/preload.mjs`.
- Tests: new `test/base/locale.test.js`, `test/base/crc32.test.js`, `test/setup/bootstrap.test.js`; guard test added to `test/quality.test.js`; `test/v030.test.js` now reads `src/main.js` (it read the entry's source for `resolveHome`; edit outside the listed files, needed by the move).
- `test/perf/corpus.json`: only the `runtime` block was added (written with `--write empty-model-list`; its row is unchanged).
- Docs: `docs/architecture/identity.md` (new), a paragraph in `handover/OPT1.md`, rows in `docs/perf/baseline.md`.

## Store note

The hard build store key hashes `package.json` (`src/core3d/hard/build-store.ts:32-35`). The `engines` edit makes every stored hard build cold once. Expected, one time.

## Older-Node code paths

None found that exist only for Node below 26. `package-lock.json` still lists `bin/agent-art.js` as the bin and has no root `engines`; not edited (not in this package's files).

## Notes for other packages

- Tests: `npm run t -- <files>`. The preload sets `NODE_COMPILE_CACHE` for children.
- Running the entry creates `%LOCALAPPDATA%\agent-art\compile-cache\<version>` on this machine (about 4 MB).
- The `pow` flag is not set anywhere in the product (owner has not approved it).
- The version check is skipped under Bun (`process.versions.bun`): Bun reports its own Node version (v26.3.0), which failed `test/setup/server-start.test.ts` on bun.
- Not done here: tile and music corpus cases (section 8 of the advice).
