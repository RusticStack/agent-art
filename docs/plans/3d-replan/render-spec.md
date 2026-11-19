# Render spec: the Rust CPU renderer (`native/render`)

Every decision for the renderer in one page. Written by package B0 of `OPT18-plan.md` (section B) on 2026-11-19. Research notes are `R18-Q2.1` to `R18-Q2.10` in the OPT18 advice folder. Later packages change a row here only with a stated reason and a measure.

## Crate layout

- `native/render` is a second crate in one Cargo workspace with `native/kernels`, linked into the same addon and the same WASM file.
- `native/kernels` keeps zero dependencies and its rule at `lib.rs:5-8` word for word. Transcendentals live only in `native/render`, so Cargo enforces the kernel rule.

## Decisions

| item | decision | source |
|---|---|---|
| Coverage | 8 fractional bits; samples at pixel centres; integer edge functions in `i64`; top-left rule by a one-unit bias. Tiles binned by plane tests; a tile is taken by an atomic counter and runs its triangles in submission order, so output does not depend on thread count. Tile size **64 px**, fixed by B2: faster than 32 px at p50 in 8 of 10 rows on 4 and 24 threads and 3 of 5 rows on one thread (`docs/perf/baseline.md`, B2). Implemented in `native/render/src/raster.rs` | Q2.5 (llvmpipe); B2 measure |
| SIMD | none at first. Later only integer lanes through `std::arch`, with the scalar path as oracle. Never relaxed SIMD (`*_relaxed_*`, non-deterministic by the proposal), never `std::simd` | Q2.5, Q2.3 |
| Floats allowed | `+ - * /`, `sqrt`, `abs`, `neg`, `copysign`, `floor`, `ceil`, `trunc`, `round`, `round_ties_even`, comparisons, `as` casts; `%` on finite inputs only. Measured bit-equal native x86-64 against wasm32 on 20,784 rows including specials | Q2.3 section 3 |
| Floats banned | `mul_add`, `fmuladd`, `*_fast`, `*_algebraic`, `powi`, every std transcendental (`sin cos tan exp ln log powf atan2 cbrt hypot`): std documents them as non-deterministic and they differed in 22 to 6,135 of 20,784 rows. rustc never sets `contract`, so `a*b+c` is not fused (measured, also with `target-cpu=x86-64-v3`) | Q2.3; `std/src/num/f64.rs:301-303, 706` |
| Float min/max | through one own function (JS semantics, as `jsmath.rs`), since std leaves NaN bits and the order of `+0`/`-0` open | Q2.3; `core/src/num/f32.rs:1035-1084` |
| NaN | becomes 0 before any quantisation; no float bits leave the crate. WASM leaves NaN sign and payload unspecified | Q2.3; WebAssembly core spec, "NaN Propagation" |
| Sums | explicit loops in a fixed order; no iterator reductions split across threads | Q2.3 section 5 |
| Transcendentals | **`libm` 0.2.16** (MIT, no dependencies). Decided by the B0 math check below: on the renderer's inputs it is as accurate as `alice-det-math` 0.5.1 in five functions and far more accurate in `pow`, and its WASM cost is half | B0 check; Q2.3 section 4 |
| Toolchain | add `rust-toolchain.toml` pinning the toolchain the check ran on (rustc 1.100.0); rerun the B0 check on any toolchain or `libm` bump. The differential test also runs on linux arm64 (built, not tested today: `.github/workflows/native.yml:32`, `test: false`) | Q2.3 open points 1, 9 |
| Antialias | 4 samples at image-row offsets from the pixel's upper-left corner (y down): (0.375, 0.125), (0.875, 0.375), (0.125, 0.625), (0.625, 0.875), the standard Vulkan / D3D11 / Metal table. The present canvas uses this table mirrored top to bottom, so diagonal edges change on purpose. Id and mask passes use one sample | Q2.6 (Vulkan spec, Standard Sample Locations) |
| Resolve | mean of the four samples in linear light, then sRGB encode with round to nearest. The present ceiling on encoded bytes is not copied; one constant switches to encoded averaging if the owner prefers the old edge weight in B3 | OPT18 plan, call 3 |
| Tone curve | the present `studio.js` curve, ported as a stated formula, so old and new pairs differ in shading and not exposure. Alternative if the owner rejects pairs: KHR PBR Neutral | OPT18 plan, call 4 |
| Direct light | glTF 2.0 Appendix B: diffuse `(1 - F) * c / pi`; GGX with `alpha = roughness^2`; Smith height-correlated visibility; Schlick Fresnel; dielectric `f0 = 0.04`. Light intensity without `pi`. Roughness floor 0.0525 for direct highlights (as `src/core3d/surface/hardkey.ts:111`). Written new: `look/shading.ts` holds no BRDF terms | Q2.2, Q2.7 |
| Indirect light | split sum. GGX prefilter with `N = V = R` and `NdotL` weight; 256 px cube, five levels to 16 px, level `k` at perceptual roughness `k/4` (`alpha = (k/4)^2`); lookup `LOD = 4 * roughness`, linear; no reflection bend; no pre-blur. A separate cosine irradiance map. DFG table built once from a fixed sample set | Q2.7 (glTF-Sample-Renderer @ff40317, Apache-2.0; Karis 2013) |
| Multi-scatter | the Fdez-Agüera 2019 energy term on indirect specular only | Q2.2 |
| Occlusion | read from the R channel; scales indirect diffuse and indirect specular by `1 + strength * (ao - 1)`; direct light untouched (glTF `occlusionTexture`) | Q2.1, Q2.2 |
| Highlight size | no metric against three.js; parity is not a goal. The glTF kernel is the reference by construction and the owner judges pairs | Q2.7 |
| Shadows | rays against a BVH. Points from Owen-scrambled Sobol dimensions 1 and 2, seed hashed from pixel and light index, own integer code after Burley 2020 (hash-based Owen scrambling). Samples per sheet kind come from B1's table; renderer-own BVH (SAH, f32 boxes) only if B1 says S = 16 does not fit textured; `occl.rs` is not changed | Q2.8 |
| Clearcoat, glass | clearcoat drawn (two of three importers read it); transmission drawn as a stated thin-surface approximation; the sheet text notes "Godot: not imported" | Q2.1 |
| Labels | composed in Node with `src/base/vfont.js` sans, capitals, new degree and micro glyphs; a missing glyph is an error naming it | Q2.4; OPT18 plan, call 2 |
| Picture identity | hash of RGBA bytes, never of the PNG file | OPT18 advice |
| Identity gate | native, WASM and 1, 4, 24 threads give equal bytes; any difference stops the package | OPT18 plan, stop rules |

## Memory gate

`renderer delta` = the largest process-tree working set sampled between the sheet call and its return, minus the tree working set at the last sample before the sheet call. `treemon` is the sampler; private commit is reported beside it and is not the gate. Node's build before the call is not in it (package NB).

Present values (Q2.10): `look-textured` about 426 MB, `look-textured-2048` about 630 MB (490 private). B4 gate: `look-textured-2048` renderer delta at most 300 MB native. WASM is reported, not gated, because it copies the maps.

## B0 math check

Method: probe crate (scratch, not in the repo) `C:\dev-overflow\claude-tmp\B0\mathcheck`; crate sources `libm` 0.2.16 and `alice-det-math` 0.5.1 from the crates.io archives. One million f64 rows per function from an integer xorshift stream (same input bits on every target). Builds: `x86_64-pc-windows-msvc` release, and `wasm32-unknown-unknown` release run under Node v26.13.0; rustc 1.100.0 (0ef1bc386). Reference: Python `decimal` at 60 digits (exp and ln built in; sin, cos, atan by series with Machin's pi); error in ulp of the correctly rounded value.

Input ranges (what the renderer feeds each function):

| function | inputs |
|---|---|
| sin, cos | x uniform in [-8, 8) (Sobol azimuth `2*pi*u`, rotations, with margin) |
| atan2 | y, x uniform in [-1, 1]; one row in eight scaled by 2^-20..2^20 each |
| exp | x uniform in [-40, 10] (falloff, tone curve, transmittance) |
| ln | x log-uniform in [2^-40, 2^20) |
| pow | base log-uniform in [2^-20, 16), exponent uniform in [0.05, 8] (gamma 2.4 and 1/2.4, colour, roughness) |

Results (1,000,000 rows each; reference over all rows for exp, ln, pow and every tenth row for sin, cos, atan2):

| function | x64 vs wasm32 bits (both crates) | max rel. diff alice vs libm | max ulp libm | max ulp alice | correctly rounded libm / alice |
|---|---|---|---|---|---|
| sin | 0 of 4,000,000 words differ | 0 (identical) | 0.751 | 0.751 | 96.9% / 96.9% |
| cos | 0 | 0 (identical) | 0.747 | 0.747 | 96.9% / 96.9% |
| atan2 | 0 | 0 (identical) | 1.407 | 1.407 | 82.1% / 82.1% |
| exp | 0 | 0 (identical) | 0.873 | 0.873 | 90.2% / 90.2% |
| ln | 0 | 0 (identical) | 0.751 | 0.751 | 98.1% / 98.1% |
| pow | 0 | 1.94e-15 (17 ulp; 710,835 rows differ) | 0.838 | 16.592 | 90.2% / 28.8% |

Reading: for sin, cos, atan2, exp and ln, `alice-det-math` is a line-by-line port of the same musl/fdlibm code (`src/double/trig.rs:3-4`) and gives the same bits as `libm`. Only `pow` differs, and there `libm` is closer to the true value in 687,194 rows against 23,641. WASM size for the six functions (Q2.3): `libm` 13,448 B, `alice-det-math` 27,845 B.

Choice: `libm` 0.2.16. The plan's literal rule ("alice if its largest relative difference from libm is at most 1e-12 and the bits agree") is met by `alice-det-math` (1.94e-15, bits equal), but that rule measures agreement with `libm`, not accuracy; against the reference `alice-det-math` is never better and is 20 times worse in `pow`. Q2.3's argument for alice (no explicit `fma` to trust) is weak here: `libm`'s `fma` appears only in `cbrt` and in runtime-dispatched x86 paths, both exact, and the renderer does not call `cbrt`. Bit identity was measured on x86-64 and wasm32 only; aarch64 rests on the assembly scan of Q2.3 until the arm64 differential test runs.

`THIRD-PARTY.md` gets the `libm` row (MIT) in B6.

## B5 changes

- Backend: cpu, the only one since B6c (the browser page was removed; `AGENT_ART_RENDERER=browser` is refused).
- Probes: the value check and the light probe are drawn by the renderer on a square facing +z with the lights and surround turned into its frame (n = v = (0,0,1)); reference `src/core3d/look/probe.ts`, proven byte-equal in `test/3d/look/probe-identity.test.ts`.
- Cone shadow rule: `tan = clamp(soft / (4 R), 0.0005, 0.2)` (was reached at R / 4, eight times too wide).
- Mat: one-sided; the key shadow scales the encoded backdrop (`srgb(linear_to_srgb(bg) * f)`), as the page's ShadowMaterial blends.
- File tangents turn with the model; the back-side bitangent comes from the unturned tangent.
- Cut-outs that cast shadows go to the page.