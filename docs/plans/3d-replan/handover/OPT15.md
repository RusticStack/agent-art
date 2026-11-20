# OPT15 handover: beta package proof

Branch `wp/OPT15-beta` from `next/core3d` c38d9e22. Node v26.13.0, npm 12.2.1, Windows x64. Nothing published or pushed.

## Packaging faults found and fixed

1. **The tarball had no program.** The server bundle was built by a `postbuild:ui` hook gated on `npm_command` being `pack` or `publish`. npm 12 sets `npm_command=run` inside the nested `npm run build:ui`, so the hook exited at once and `npm pack` produced a package of `dist/ui/`, README, LICENSE and THIRD-PARTY.md only: no `dist/agent-art.js` (the `bin`), no `dist/main.js`. Fix: `prepack` is now `npm run build:ui && npm run build`; the hook is gone; `scripts/check-ui-build.js` and `test/ui.test.js` check the new prepack.
2. **The native files did not ship.** `files` did not list `dist/native/`, although THIRD-PARTY.md says the addon and the WASM file ship. Fix: `dist/native/` added; `scripts/build.mjs` fails when `dist/native` lacks `kernels.wasm` or a `kernels.<platform>.node` (run `node scripts/build-native.mjs` first); `scripts/pack-proof.mjs` checks both files are in the installed package.
3. **The addon held the builder's folders.** Panic messages carried absolute paths of the cargo and rustup homes. Fix: `scripts/build-native.mjs` remaps the cargo home, the rustup home and the repository to `/cargo`, `/rustup`, `/agent-art` (`CARGO_ENCODED_RUSTFLAGS`). Kernel identity tests pass on the rebuilt files.

## Found, not fixed (not packaging)

- `agent-art tool art_project {"action":"where"}` fails with `Unknown op "project_where"` (sources and package alike, broker and in-process). Over MCP and as `agent-art project where` it works.
- The released code does not load the native files: the bundle holds no kernel loader, `TOOLS3D` is empty, and the 3d profile lists 0 tools. The files ship for the 3D tools to come.
- Only `win32-x64-msvc` has an addon; every other platform would use `kernels.wasm`. There is no CI matrix yet (R25).
- `npm install` under npm 12 blocks install scripts. In `setup 3d` that is onnxruntime-node and protobufjs. On Windows the onnxruntime binaries are inside the package; on Linux and macOS, check that the model runtime loads without its postinstall before `setup 3d picture` is relied on.
- The version is still 1.0.1, which is already published. Set a beta version before publishing.

## Proof

Tarball, install, measures and scripts: `C:\dev-overflow\claude-tmp\OPT15\`. The OPT15 report has the tables.
