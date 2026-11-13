# Y3: form, trace, skin detail, camera fit (round five tester bugs)

## Handover (running, newest state first)

Branch `wp/Y3-form-trace-camera` from `next/3d` e6fa451. All six items have code, tests and a commit.
Items 3 and 4 (camera) were done by a second agent in the same worktree: see `notes-camera.md`.

| item | state | test file | commit |
| --- | --- | --- | --- |
| 1 skin detail mesh explosion | done | `test/y3-skin-budget.test.js` (4) | ad7158c |
| 2a clamp off-mass corners | done | `test/y3-trace.test.js` | 3cc0d23 + follow-up |
| 2b facet material | done | same | same |
| 2c one light per reference, retone | done | same | same |
| 2d non-planar faces, list / remove, stale hint | done | same | same |
| 2e visible on parts and placed models; trace on a part | done (trace = error with the one converting call) | same | same |
| 3 cue fit stability | done, with caveats in `notes-camera.md` | `test/y3-cuefit.test.js` (6) | c2ec9a4 |
| 4 fitted view at any size | done | `test/y3-fitview.test.js` (4) | d7d9369 |
| 5 geometry replies | done | `test/y3-replies.test.js` | this commit |
| 6 decals clipped to the face | done | `test/y3-replies.test.js` | this commit |

Tool list cap: unchanged, `size <= 47131` (no tool description or schema was touched; all new text is in the form help).

## Item 1: root cause and numbers

Repro (neutral): a 3.6 m two-ring half loft, mirrored, slats n:7 with frame 0.05 on one long face and glazing on the next.

- Cause A: `sheet2` split the whole outline 1-to-4 down to the sampling step (`step = min(0.25, short side / 4)`), so a
  3.6 m long slat 3 cm wide became 2 * 4^6 triangles on each of its two sheets. The split never looked at the skin.
- Cause B: the frame ring of a cut was laid on the mass after the cut. On a face that is not flat the recess wall leans
  past the ring's 1 mm margin, the ring then "spans two surfaces", and the fallback rebuilt it on the fine clip grid
  (17,716 triangles for one ring pair).
- Fix: the sheet splits only the edges the skin bends under (flat test at the quarter points, 0.5 mm, 14 deg); a
  triangle with 1 / 2 / 3 split edges becomes 2 / 3 / 4; the rim split choices are shared between a plate's bottom and
  bevelled top sheet. The ring is laid on the skin as it was before the cut. One detail over `max_tris` (default
  20000) is left out with the count, the cause and the fix; over 6000 it warns.
- Numbers on the repro: 127,780 triangles / build 1,968 ms before; 2,652 triangles / 82 ms after. Slats with frame
  alone: 2,500 or fewer. Stated bound in the test: under 4,000 triangles and a build under 2 s.
- The curved-hull path (`build_hull` layers) uses the same sheets: on a skin that bends everywhere the result is the old
  even split. The 65 existing tests that cover skin detail pass unchanged.
- Not changed: the clip fallback (`skinPieces`) still uses the even grid; it is what the budget guard reports as
  "rebuilt on a grid".

## Item 2: root causes

- 2a: any corner whose ray missed the mass dropped the polygon. Now a corner within `snap_px` (12) moves to the nearest
  outline point; a corner further off, in a polygon with at most half its corners off, is cut back along its two edges
  to where they enter the mass (the shape is kept; a first version that searched 4 x further for the nearest outline
  point twisted polygons and was replaced). `clamped:["<facet>: corner 0 4 px"]` in the trace report.
- 2b: the merged facet copied the first region face's record, and a thin band lying along the outside of the outline
  counted as inside (edge middles within 1.5 px). Now the face's middle must be inside and the facet takes the record
  of its largest face.
- 2c: the light was the brightness-weighted normal sum of one mass's facets (biased: on three box faces lit from
  [0.3, 0.8, 0.52] it returned x = -0.68). Now one least-squares fit of value = albedo(mass) * (0.35 + 0.65 n.l) over
  every mass traced through the camera; `light:[x,y,z]` accepted; `trace:{retone}` re-tones all. Stored in
  `form.trace_light`.
- 2d: a quad that is not flat was hit as fan triangles but cut in its mean plane, so cut points sat off the surface and
  the "visible" test failed. Faces under the drawing that are not flat are now cut as their triangles; a facet over a
  bend keeps flat pieces (`<facet>.<n>`). `trace:{list:true}`, `{remove}`. A problem on a mass the call did not touch
  goes to `known_issues` (one short line) and is no longer `next`.
- 2e: `visibility` only knew form masses. The built model's faces carry their part index; they are added as rows
  (`kind:"part"|"model"`). Trace on a blueprint part: the error gives the one `to_form` + `trace` call.

## Items 5 and 6

- prism / wedge: `extruded:["prism0: 0.3 m along [0, 1, 0] (up)"]` per mass; `dir:"up"|"down"|"+x".."-z"`, `both:true`.
- camera-drawn skin regions: every point off its mass in one error, each with the mass that pixel is on.
- face ids: found in any case (decals, skin detail, detail faces, ops, patch faces); replies echo the stored id.
- `wear_drawn` shared by 3+ listed masses is said once (`wear_drawn_shared`); `reply:"full"` keeps every line.
- decals: clipped to the face (or face group) by triangle-against-rectangle clipping; a decal wholly inside its face is
  the same single quad as before; `clip:false` opts out; `decals_clipped` says how much was cut.

## Smoke renders (opened)

- `skin-slats-glaze.png`: slats with a frame on the two top faces, framed glazing on the side; one diagonal shows in the
  glass where the twisted face's two triangles meet.
- `trace-nonplanar-clamp.png`: four facets on a top that is not flat; the left one was drawn past the outline and is cut
  back to it. The dotted gradients next to facets are the software preview's vertex tone blending, not new geometry.
- `decal-clip.png` / `decal-noclip.png`: a hazard fill sized to the bounding box of an L-shaped face, clipped and not.
- `fitview-letterbox.png`, `fitview-match.png`: item 4 (see `notes-camera.md`).

## Known limits left

- Cue fit: two cue sets of a nearly orthographic image still give different cameras (fov 10 against 14.95); the reply
  now gives the fov range and the cue that would pin it. A `length` list mixing `on:"ground"` and `on:"pair"` still
  depends on the centre.
- Trace onto a blueprint part is by conversion only.
- A facet merged across a real crease used to become one polygon; it now keeps its flat pieces, so `<facet>` names a
  group there (decals and skin detail already accept a group).
