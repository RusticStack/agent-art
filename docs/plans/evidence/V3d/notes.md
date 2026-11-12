# V3d: hull detail, build time, compare, review (tools only)

## Handover (running; newest first)

Branch `wp/V3d-hull-detail` from `wp/V3c-target-look`, `wp/W3c-blueprint-tools` merged (from_image keeps both
option sets: `flip:true` mirrors the image before tracing, `flip:"u"|"v"|"uv"` mirrors the traced paths).
`wp/W3d-volume-tools` had no commits when checked; nothing of its areas was touched.

### Done
| Item | Op / option | File |
|---|---|---|
| A | build_hull layers real depth: `cut` = sunk recess (sink, chamfer), `slats` = vent, `glaze` / material glass = framed glazing with interior volume, `add` = plate with thickness, bevel, `gap`, `steps`; op `groove` (V / U channel, closed or `open:true`); `layers:{detail:false}` = the V3b sheets | `src/model/skindetail.js`, `src/model/buildhull.js` |
| F | sculpt build time: packed polyDist, shared edge crossings in dual contouring, cheaper heap, opt-in sample cap in the simplifier, facets pass chained on the bounded result, disk cache `<home>/cache/sculpt` | `src/model/bpread.js`, `src/model/sculpt.js`, `src/simplify.js`, `src/modelops.js` (cacheDir) |
| C | compare: inner-edge score per view (`edges`), robust photo fit (clean mask + IoU search, `fit:"box"` = old), `perspective:true` camera fit | `src/model/compare2.js`, `src/model/compare.js`, `src/meshops.js` |
| D | blueprint `review:true` | `src/model/bpreview.js`, `src/blueprintops.js` |

### How A works (and limits)
- Every detail is built from the outline triangulated and split until edges are under `layers.step`, each point
  projected onto the skin along the view axis (point + skin normal). Recess / groove cutters are closed solids
  subtracted with the robust boolean (only the touched facets are split); plates, slats, frames are added solids.
- The hull is passed to the boolean as closed even with hairline cracks from an earlier boolean (`opts.closed` in
  `meshbool.js`): without it a second view's cut came out as a hole.
- A plate or recess that is partly off the skin or spans two masses falls back to the V3b sheets (old behaviour).
- Glass panes are added after every layer (later rays do not hit them). Glass is a colour role in the same part,
  not a transparent material: a transparent pane needs per-group materials (not done).
- Grooves in `build_layers` (slab parts) are skipped (counted only); they are hull-skin detail.

### B (done in part)
- `form:"views"` is one compound sculpt shape (kind `views`): any path can be a views mass and blend into the others.
- `crown:0..1` intersects the visual hull with the section loft (round sections, or `blueprint.sections` / the front
  outline): the top curves across the view. Test: top 0.05 m+ lower at 0.6 m off the centre line with crown 0.8.
- Normal noise (mean bend between neighbouring triangles under 40 deg) is in the sculpt notes: V3b blended skin
  9.55 deg at 2,824 triangles, views 20 m facets 14.06 deg. It mixes lumpiness with coarseness (few triangles bend
  more); a better measure compares the corner normals with the field gradient. The shade default was NOT changed:
  `shade:"auto"` + crease 25-35 needs the side-by-side look the owner asked to defer to the test phase.

### C limits
- Perspective fit: silhouette IoU only (24 yaw x 7 pitch x 2 fov grid at 128 px, then coordinate search at 320 px);
  a symmetric model has a mirror ambiguity in yaw; 3-4 s on a 13k-triangle model. Photo masks use the border colour
  (as before) plus clean-up: a busy photo backdrop still needs a cut-out PNG.
- Edge score: model creases over 30 deg (`edge_angle`) that are visible (depth tested) against the drawn outlines or
  the photo's Sobel edges (top 20 % inside the object), 2 px tolerance, the silhouette outline excluded.

### Not done
- E (`from_image` inner edges as layer candidates; splitting one silhouette into masses by concavity / hint boxes).
  W3c's `bands` (luminance regions as line paths) is the nearest existing tool.
- B: lumpy-skin fix (only measured), per-path `shade` inside hull layers.
- A: transparent glass needs per-group materials in one part (the pane is a glass-coloured face group); recess
  floors on very curved skins follow the skin at the layer step (a big recess on a tight curve needs a smaller step).
- No new dependencies. Tool list unchanged at 46035 (all detail is in help text).

### Build time (same input, same machine, under load from other agents; ms)
| Input | Before | After (cold) | After (cache) |
|---|---|---|---|
| V3b blended skin, voxel 0.06 | 61991 (contour 39568, simplify 21291) | 18903-20539 | 197 |
| form views 20 m, voxel 0.07, facets 1 m | 116660 (simplify 111147) | 16764-18139 | 15 |
