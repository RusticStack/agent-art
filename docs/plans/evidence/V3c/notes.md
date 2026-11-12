# V3c: tools for the target look

## Handover (context limit reached; tools only, per the owner's latest order)

Branch `wp/V3c-target-look` (from `wp/V3b-hero-ships`, `next/3d` merged; up to date at the start). `wp/W3c-blueprint-tools`
had no commits beyond V3b when I checked, so nothing was merged from it. There are no stamps, decals or wear yet.

### Done (committed, tested)
| Op / option | What it does | Where | Tests |
|---|---|---|---|
| preview `look:"studio"\|"hangar"\|"dusk"` | A presentation look: dark neutral backdrop, a key light with soft shadows, a fill, a rim light, softbox panels in the IBL (reflections), contact catcher, GTAO, bloom only on HDR highlights. A look is an env preset, so `env:{...}` overrides apply on top. | `packages/three/src/envpresets.js` (LOOK_PRESETS, new env fields `rim`, `softbox`), `environment.js` (rim light, softboxes in the PMREM scene), `src/preview3/options.js` (withLook), `src/modelops.js` | `packages/three/test/studio.test.js`, `test/preview3-look.test.js` |
| runtime `createStudio(look)` | The same setup for a game: `@rusticstack/agent-art-three/studio` (stage, attach(fx), update, dispose). | `packages/three/src/studio.js`, README "Studio looks" | vitest |
| build_hull `mode:"facets"` + `facet` (m) | The sculpted skin (sections, blends, cuts) decimated to big irregular flat-shaded facets: about one triangle per facet-sized patch, never further than 8 % of a facet from the smooth form, with feature lines kept by `feature_angle`. Also on `sculpt` (`facet`). | `src/model/sculpt.js`, `src/model/buildhull.js` | `test/blueprint-v3c.test.js` |
| `shade:"flat"\|"smooth"\|"auto"` + `crease` | Per part on sculpt / build_hull (smooth and facets): flat = the face's own plane; smooth = field normals with hard creases (as before); auto = smoothing groups by the crease angle. | `src/model/sculpt.js` | same |
| build_hull `form:"views"` + `soften` | The mass is the visual hull of its outlines (each view's outline pushed through the others' extents) as sculpt prisms, so it can blend, be cut and be faceted. Only on the first path. | `src/model/buildhull.js` | same |
| blueprint `from_image` `size_m`, `flip`, `holes:false`, `simplify_px`, `min_area_px` | Scale from a known object length (ignoring the image margins), centred on 0; mirror; drop false holes. | `src/model/blueprint.js`, `src/blueprintops.js` | same |

Tool list: +18 characters (`look?:"hangar"` in the art_model description), cap 46017 -> 46035.

### Not done (the next agent's list, in the owner's priority order)
1. **A: real depth.** `src/model/hulllayers.js` still lays flat slabs (plates 3-5 cm, vertical walls). A "cut" layer is still a dark sheet with a lip, not a sunk recess. Plan:
   - Sunk recess: turn each cut layer path into a sculpt `prism` cut (depth = recess depth along the view axis, from the skin) with a small blend, before facets/contour. The blend gives a filleted rim, and the recess gets walls and a floor. The floor material is the path's material. The cost is contour time.
   - Plates: offset the top loop inward by `bevel` and add the chamfer band; use `t` per path.
   - Grooves: a `groove` path op = a thin cut prism with a V (blend) along the path.
   - Vents: a recess plus `repeat` slats, once W3c stamps land.
2. **B: remaining shading.** Per-path `shade` inside hull layers. Also the loft path (non-blended smooth hull) ignores a part's `normals`; `shade` now routes such a part through sculpt instead. The lumpy blended skin is not measured. `shade:"auto"` with crease 25-35 deg is the candidate fix: test it on a blended skin and compare by eye.
3. **compare extensions:** inner-edge score; perspective render against a perspective photo with a camera fit. Not started. Against orthographic photos it already works (auto-fit). The fit is a little off when JPEG shadows are dark, which costs about 0.02-0.05 IoU.
4. **blueprint review (E):** not started. The spec is in the owner's brief: counts per view and per kind, empty views, share of boxy paths, size hierarchy, silhouette complexity, masses with no layers, symmetry, "add X here" hints.
5. **from_image:** inner edges and multiple masses (one path per separated region already works; a ship photo is one region) are not done.
6. **D: build time.** Not cut.
   - The blended 16 m skin (V3b test asset, voxel 0.06) took 22-50 s here, depending on load and caches.
   - A traced 21 m outline with `form:"views"` at voxel 0.07 took 67-78 s; contouring dominates.
   - Candidates: coarse field + refinement near the surface (narrow band), caching the per-shape distance, workers.

### What the tools can and cannot do (from the private benchmark trial, files only under C:\dev-overflow\claude-tmp\v3c\benchmark\)
- Can:
  - trace orthographic photos at true scale (3 views, about 240 points each);
  - build the visual hull and cut it into big flat facets (about 1,900 triangles at facet 1 m);
  - render it in `look:"hangar"` with a clear facet-to-facet value change.
  - Photo IoU after facets: top 0.89, side 0.84, front 0.86 (this includes the auto-fit error).
- Cannot:
  - **Visual hull.** It has no cross-section curvature: a straight side outline gives a flat top. Sculpted masses need per-mass paths with sections, drawn by hand from the trace; from_image does not split masses.
  - **Surface detail.** No recesses, grooves, vents or inset hatches as geometry yet (item A).
  - **Materials.** No wear texture or decals (W3c).
  - **Perspective compare.** No compare against the perspective target image.
  - **Build time.** Slow (above).

## Validation
See the final report (suite log `C:\dev-overflow\claude-tmp\v3c\suite.log`).
