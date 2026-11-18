# OPT5 handover: `art_model` render path

No output changed. Corpus `--check` and `--check --pow-legacy` pass (33 of 33). Numbers are in `docs/perf/baseline.md` (OPT5 section).

## What changed

- `src/raster3d.js`: `renderScratch()` lets the frames of one render share the z-buffer and screen arrays (`renderCamera(groups, cam, W, H, opts, scratch)`, `rasterCore(..., opts, scratch)`). Cameras from `makeCamera` have `projectTo(x, y, z, r)`, so no array is made per vertex. The edge terms of the pixel loop are hoisted, with the same operations in the same order. The lit normal is kept in scalars. The background fill copies by doubling.
- `src/modelrig.js`: `posedWorld(..., {mesh: 'packed'})` gives the posed mesh in typed arrays (exact size, no per-node copy). `{mesh: 'bounds'}` gives only the bounds. Both use the same arithmetic as `Mesh.transform` and `Mesh.add`. The packed mesh is read-only and is used only for rendering.
- `src/modelops.js` `model_render`: one build per render (the atlas-check build is kept when the atlas is current and `expandDef(def) === def`). Rigid frames get a bounds pass, then each frame is posed packed, rendered and released. The contact sheet does not copy frames at scale 1, and it widens rows at scale 2 or more. Clip previews use the packed mesh and the shared buffers.
- `src/uvops.js` and `src/skin3d.js` are not changed. Skinned and hold frames still use `Mesh`. Their meshes are dropped after each frame is rendered.
- node26 5.2: the posed buffers are typed arrays with an exact size, worked out first, so `ArrayBuffer.prototype.transfer` growth is not needed. The allocated-MB column is in the rows.

## Cases added (recorded on the unchanged code)

`kit-render-owner` (16 frames 520 x 480), `kit-render-lit` (PBR, normal map, v2 clearcoat, blend, additive holo, emissive, light colour), `kit-render-quant` (quantize + dither + outline), `kit-render-near` (perspective near-plane clip), `kit-preview-mood` (mood with point lights, rim, fill, sky).

These branches of `rasterCore` are not hit from any `art_model` case: AO (vertex and texture), metal/rough maps, overlay alpha shells, vertex point lights without mood, parallax, glow, aux.

## Tests

`test/render-path.test.js` compares packed against Mesh (including mirrored transforms), and renders with reused buffers against `test/fixtures/raster3d-ref.js` (the rasterizer before this package) over 6 cameras and 4 lighting setups, byte for byte.

## Open

The target was not reached: the owner call takes 666 ms and 210 MB. What remains is `packImages` in `src/sheet.js` (about 240 ms, with arrays made per pixel) and PNG deflate plus the canvas save (`src/doc.js`, OPT4). Making `packImages` byte-equal and allocation-free is the next step. It needs a rule 4 exception for `src/sheet.js`.
