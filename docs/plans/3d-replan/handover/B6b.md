# B6b handover: six more sheet kinds on the cpu path (the browser stays)

Package B6b of the OPT18 plan (section B, finishing B6). Branch `wp/B6b-render` from `wp/B6-render`; `next/core3d` was already merged into it (merge: up to date).

## Result in one line

Six of the seven remaining kinds now draw on the cpu, plus the two fixes B6 drew worse. References and overlay were not ported, so the browser backend, the set-up browser step, the playwright and three rows of `setup3d.json` and the browser rows of `THIRD-PARTY.md` were **not** removed.

## Moved (one commit each)

| kind | how | worse than the page |
|---|---|---|
| glass regions without materials (`glass`) | a pane material (`pbr.rs`: base source 3 or 4): studio tint (or the face colour, or the base map), roughness 0.15, the surround at 1.5 times, blended at opacity 0.28 (0.22 in colours) with its diffuse kept; it casts a shadow, as the page's does | the pane's edge seen from straight above reads lighter |
| glass second pass (B5's open difference) | see-through parts in two layers: the nearest back faces, then the nearest front faces (`shade.rs`, two coverage passes with front and back culling) | none seen; the material pane now reads as dark and blue as the page's |
| blurred surround backdrop | `pbr::Extra` 35: per pixel, the prefiltered surround at the blur, in the direction from the camera to three's unit background box (perspective: the ray) | none seen |
| detail maps (`detail`) | the normal map in the fourth slot; its occlusion through the metallic-roughness slot with G and B set to 255, so roughness and metalness stay | none seen |
| bump without a normal map | `pbr::Extra` 36: the height map in the normal slot, three's surface-gradient bump (forward differences over one pixel, normalised sigma vectors), scale 1.5 | none seen |
| cut-outs casting shadows | renderer-own BVH walk in `shade.rs` (`occlusion_cut`): a hit counts only where the base colour's alpha passes the test; `kernels/occl.rs` unchanged. The tree's item order comes from `Bvh.data().items`; `SurfaceScene.shadowOf` is a new array in the napi and WASM `shade_surface` (44 table entries) | light through the holes onto the mat differs a little in shape |
| .glb with its own textures and materials | `glbLookMesh(...).surface`: TEXCOORD_0, NORMAL and TANGENT through the node matrices, material per triangle, images from the binary chunk. `sheet.ts` decodes the images with sharp (any format) before `cpuSheet`. Each glTF material is one cpu material (factors, clear coat and transmission factors, emissive strength). Occlusion is merged into R of the metallic-roughness map. MASK becomes the alpha test | **one map set only**: the first textured material's maps are drawn on every material with the same textures; another textured material gets its base image's mean colour times its factor. BLEND is drawn opaque. KHR_texture_transform and normal scale are not read |

## Fixes

- Disc numbers: 14 px capitals at weight 0.55 (were 11 px at 0.7). The 8 now shows its middle bar, and the 0 its slash.
- Hard edges and seams: antialiased with the four-sample table (`overlay.ts` `aaLines`). Seams still read darker than the page's.

## Still on the page

- **references and overlay** (`reference`, `referenceExtra`): not started. It is the largest port: crop and scale of the picture (the page uses canvas high-quality smoothing), the reference row layout above the grid, the model view at the reference's scale and shift, the picture mask, the gap and outline (cpu kernels exist), near and far overlay edges, the opacity mode and the outline labels.

## Pictures (browser left, cpu right)

`C:\dev-overflow\claude-tmp\B6b-render\compare\`: glass-clay, glass-colours, glass-material, backdrop-blur, detail, bump, cutout-shadow, glb, hard-seams, marks, disc-digits (cpu only, with an x4 copy). The scripts are in `C:\dev-overflow\claude-tmp\B6b-render\scripts\` (`compare.ts` draws one wire request on both backends; `reqs.ts` holds the requests).

## Identity

`test/3d/look/surface-identity.test.ts` (new cases: pane, pane in colours, detail on clay, detail on materials, bump, cut-out, surround backdrop with a perspective view) and the new `test/3d/look/glb-surface-identity.test.ts`: native 1, 4 and 24 threads equal WASM in every case. Corpus: see the report and `docs/architecture/identity.md`.

## Memory, `npm run t3d -- test/3d/look` (treepeak, 3 runs each, alternated, about 30.9 GB free)

| run | wall s | tree peak MB | failures |
|---|---|---|---|
| before (wp/B6-render) | 32.7, 32.1, 31.8 | 5,587, 5,449, 5,666 | the 2 known (renderer-backend refusal; light-marks speed) |
| after | 31.6, 31.1, 31.0 | 6,129, 6,044, 5,991 | the 2 known, plus 2 fixed after these runs (glb nearest sampler, surround backdrop text) |

The peak rose by about 480 MB (median 5,587 to 6,044): the kinds now drawn on the cpu add native work while the browser is still opened by the reference sheets. Not separated further.
