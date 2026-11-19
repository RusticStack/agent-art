# Third-party software

The released 2D install has no runtime dependencies. The 3D tool profile uses the libraries below. They are not installed with the package: `agent-art setup 3d` installs them into `<AGENT_ART_HOME>/setup3d` (the list is `src/setup3d.json`). Sizes are the unpacked npm package alone, without its own dependencies; a full set-up folder measured 591 MB on Windows before three and playwright left the set (package B6c: the look sheets are drawn by our CPU renderer, and no browser is downloaded).

| Library | Version | Licence | Source | Unpacked size | What it is for |
|---|---|---|---|---|---|
| replicad | 1.2.1 | MIT | https://github.com/sgenoud/replicad | 6.8 MB | Exact solid modelling (sketch, extrude, revolve, loft, chamfer, fillet, shell) on OpenCascade |
| replicad-opencascadejs | 1.2.1 | LGPL-2.1-only | https://github.com/sgenoud/replicad (package `replicad-opencascadejs`), built from https://github.com/Open-Cascade-SAS/OCCT | 48.8 MB | The OpenCascade CAD kernel as WebAssembly, used by replicad |
| manifold-3d | 3.5.5 | Apache-2.0 | https://github.com/elalish/manifold | 2.8 MB | Mesh solid modelling: booleans, hull, level sets, slice, ray cast |
| meshoptimizer | 1.3.0 | MIT | https://github.com/zeux/meshoptimizer | 0.3 MB | Simplify, facet budget, levels of detail |
| sharp | 0.35.5 | Apache-2.0 | https://github.com/lovell/sharp | 1.0 MB | Reading and writing pictures (references, crops, masks) |
| @huggingface/transformers | 4.3.2 | Apache-2.0 | https://github.com/huggingface/transformers.js | 10.0 MB (plus a model runtime of about 290 MB) | Model runtime (ONNX) for reading references: segmentation, depth, normals |

Model files, fetched only by `agent-art setup 3d picture` (sizes and sha256 in `src/setup3d.json`):

| Model | Files | Licence | Source | Size | What it is for |
|---|---|---|---|---|---|
| BiRefNet (fp32 ONNX export) | onnx-community/BiRefNet-ONNX | MIT | https://huggingface.co/onnx-community/BiRefNet-ONNX | 972.7 MB | Cut-out mask of the salient subject, no prompt |
| SAM 2.1 hiera large (ONNX export) | onnx-community/sam2.1-hiera-large-ONNX | Apache-2.0 | https://huggingface.co/onnx-community/sam2.1-hiera-large-ONNX | 911.1 MB | Part masks from a box and inside / outside points |

## OpenCascade (LGPL-2.1-only)

The OpenCascade WebAssembly build (`replicad-opencascadejs`) is licensed under LGPL-2.1-only. Agent Art uses it as an unmodified, separate npm package that is installed into its own folder and loaded at run time. Agent Art does not copy, bundle or change it. You can replace it with your own build of the same package: install it in `<AGENT_ART_HOME>/setup3d/node_modules/replicad-opencascadejs`. Its source is at https://github.com/sgenoud/replicad and the OpenCascade source at https://github.com/Open-Cascade-SAS/OCCT. Agent Art's own code stays MIT.

## Kernel library (`native/kernels`)

Our own Rust code (MIT), shipped as prebuilt files with no install step and no runtime dependency: `dist/native/kernels.<platform>.node` (Node addon) and `dist/native/kernels.wasm` (WebAssembly fallback). It holds the kernels and the CPU renderer of the look sheets (`native/render`). Built on Windows x64 (package B6c): `kernels.win32-x64-msvc.node` 578.5 KiB, `kernels.wasm` 148.2 KiB. The WASM file holds only our code, the Rust standard library and libm. The addon compiles these crates into itself (exact versions in `native/kernels/Cargo.lock`):

| Crate | Version | Licence | Source | What it is for |
|---|---|---|---|---|
| napi, napi-sys | 3.16.2, 3.4.1 | MIT | https://github.com/napi-rs/napi-rs | Node-API bindings of the addon |
| napi-derive, napi-derive-backend, napi-build | 3.7.1, 7.0.1, 2.6.0 | MIT | https://github.com/napi-rs/napi-rs | Build time only: the export macro and link settings |
| libloading | 0.9.1 | ISC | https://github.com/nagisa/rust_libloading | Finds the Node-API symbols in the running Node (used by napi-sys) |
| ctor, futures, bitflags, nohash-hasher, rustc-hash, memchr, slab, pin-project-lite, semver, windows-link | see `Cargo.lock` | MIT or Apache-2.0 (memchr: MIT or Unlicense) | crates.io | Pulled in by napi |
| libm | 0.2.16 | MIT or Apache-2.0 | https://github.com/rust-lang/libm | The renderer's (`native/render`) sine, cosine, arc tangent, exponent, logarithm and power: the same bits in the addon and in the WASM file (`docs/plans/3d-replan/render-spec.md`) |
