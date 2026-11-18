# OPT8 handover: kernel crate, loader, build, first two kernels

Rust kernel library `native/kernels`, loaded native, else WASM, else TypeScript. The first two kernels are the crossing pass (with `triTri` and the weld map) and linear blend skinning with correctives and a vertex subset. Every output is byte-equal in all three modes.

## Numbers

Median of 3, one case at a time (OPT1 harness). "js" is the same code with `AGENT_ART_KERNELS=js`, run right after native, to separate machine load from the change.

| case | before ms | after native ms | after js ms | node peak RSS MB before / native / js | allocated MB before / native / js |
|---|---|---|---|---|---|
| wear-fit | 2408 (2407-2673) | 1786 (1779-1813) | 2634 (2552-2773) | 227.5 / 180.0 / 204.7 | 7801 / 1903 / 7763 |
| grip-compose | 4770 (4524-5065) | 4294 (4263-4396) | 4398 (4338-4599) | 199.9 / 127.8 / 190.1 | 18703 / 15249 / 18674 |

Kernel alone (`node scripts/perf/kernels-bench.mjs`, median of 7, ms):

| mode | crossings, 30,720 triangles | subset skin, 3,000 of 20,000 vertices, 6 correctives | whole skin, 20,000 vertices |
|---|---|---|---|
| js | 85.9 | 0.502 | 2.08 |
| wasm | 36.3 | 0.531 | 0.63 |
| native | 27.7 | 0.198 | 0.41 |

Skinning is a small share of the grip compose after OPT7 (subset skinning): the grip case gains only 2 to 10% wall. Most of its remaining time is `sdf` and the capsule arithmetic (OPT10). Binary sizes: Windows addon 317.5 KiB, WASM 36.2 KiB, Linux x64 480.7 KiB, Linux arm64 439.7 KiB.

## Files

- `native/kernels/` (Rust, MIT): `src/cross.rs` (weld map, grid, `triTri`, two-set join), `src/skin.rs`, `src/jsmath.rs` (JS `Math.min`, `max`, `hypot`, `round`, ToInt32), `src/node.rs` (napi-rs exports), `src/wasm.rs` (plain pointer exports, no wasm-bindgen), `Cargo.lock`.
- `src/core3d/backends/kernels.ts`: the loader. `kernels()`, `kernelStatus()`, `loadKernels(mode)`, `useKernels(k)` (tests only).
- `scripts/build-native.mjs`: `node scripts/build-native.mjs` builds the host addon and the WASM file into `dist/native/`. `--target <triple> --zig` cross-builds with cargo-zigbuild.
- `.github/workflows/native.yml`: Windows, Linux x64 and arm64 (zig, glibc 2.17), macOS arm64 and x64, the differential test on Windows, Linux x64 and macOS arm64, and one gathered `dist-native` artifact. Written, not run.
- Callers: `kernel/mesh/validity.ts` (`selfIntersections` and `weldMap` call the kernel; the TypeScript stays as `selfIntersectionsTs` and the old body of `weldMap`; new `crossingHits` for the test), `rig/corrective.ts` (`skinLinear` and `skinCorrectedAt` call the kernel; the TypeScript loops stay).
- `test/3d/kernel/native-kernels.test.ts`, `scripts/perf/kernels-bench.mjs`, `docs/architecture/identity.md` ("Native kernels"), `THIRD-PARTY.md`.

## Layout and loading

- Files: `dist/native/kernels.<tag>.node` with napi-rs tags (`win32-x64-msvc`, `linux-x64-gnu`, `linux-arm64-gnu`, `darwin-x64`, `darwin-arm64`) and `dist/native/kernels.wasm`. Flat folder (R1). `dist/` is git-ignored: the files are build output.
- The loader looks in `<root>/dist/native` (sources) and `<dist>/native` (beside the bundle), or `AGENT_ART_NATIVE_DIR`. It loads the addon with `createRequire` on a computed path (bundlers leave it alone), and the WASM with a synchronous `WebAssembly.Module`. Both report `abi()`; a different version is refused.
- No napi CLI: cargo builds the `cdylib`, the script copies it to the `.node` name. N-API 4 (napi-rs default), so no Node version guard.
- Native takes typed arrays as borrowed views, no copy (R4). WASM copies inputs into its memory and outputs back, per call.

## Identity

- Rules in `docs/architecture/identity.md`, "Native kernels".
- `test/3d/kernel/native-kernels.test.ts` compares every number by its bits across TypeScript, WASM and native: weld map, crossing hits (pairs, coplanar flags, points) on seeded soups with welds, signed zeros and coplanar overlaps and on folded spheres, `checkMesh` and `selfCrossings` reports, two-set crossings against the joined mesh, subset and whole-mesh skinning with correctives (weights 0 and NaN included).
- `checkMesh`'s one-partner rule and the grid's insertion order are kept exactly (Map order replaced by first-insertion numbering and compressed lists in triangle order).

- Corpus: `--check` and `--check --pow-legacy` say "same" for all 26 cases (all but the two 2000-canvas cases, which this package does not touch). `AGENT_ART_KERNELS=wasm` and `=js` say "same" for grip-compose, grip-compose-male, pistol-two-compose, wear-fit and bake-occlusion.

## For the next packages

- OPT15: `package.json` `files` needs `dist/native/`; `scripts/build.mjs` must not delete `dist/native` (it removes only its own outputs today, so it does not); `pack:proof` should check the Windows and WASM files and the fallback with each removed. The Linux files build here with zig (below); macOS only from the workflow.
- OPT9 and OPT10 add kernels: one Rust module, one export in `node.rs` and `wasm.rs`, one method in `Kernels`, bump `ABI` in `lib.rs` and `KERNEL_ABI` together.
- Two-set mode (`crossingsTwo`) is in the kernel and tested, but `wear/cross.ts` still joins in JS and calls `crossings` (the weld and the pass already run in the kernel there). Switching it saves one copy; it was left for a package that owns `cross.ts` edits.
- WASM subset skinning copies every corrective's offsets into WASM memory per call, so it is no faster than TypeScript; native is.

## Tools installed (all under `C:\dev-overflow\`, nothing on PATH)

- Rust targets `wasm32-unknown-unknown`, `x86_64-unknown-linux-gnu`, `aarch64-unknown-linux-gnu` (rustup, in `C:\dev-overflow\rustup`).
- `ziglang` 0.13.0 (pip `--target C:\dev-overflow\zig\ziglang-0.13.0`), `cargo-zigbuild` 0.24.1 (`cargo install --root C:\dev-overflow\zig\cargo-zigbuild`).
- Linux cross-build, per process: `PATH=C:\dev-overflow\zig\cargo-zigbuild\bin;%PATH%`, `PYTHONPATH=C:\dev-overflow\zig\ziglang-0.13.0`, `CARGO_ZIGBUILD_PYTHON_PATH=python`, then `node scripts/build-native.mjs --native --zig --target x86_64-unknown-linux-gnu.2.17`. Built: linux-x64-gnu 480.7 KiB, linux-arm64-gnu 439.7 KiB. Not run (no Linux Node 26 here).

## Dependencies

Build-time Rust crates compiled into the addon: napi 3.16.2, napi-derive 3.7.1, napi-build 2.6.0 (MIT) and what they pull (list in `THIRD-PARTY.md`). No wasm-bindgen. No npm dependency. Runtime: our own files, Windows addon 317.5 KiB, WASM 36.2 KiB.
