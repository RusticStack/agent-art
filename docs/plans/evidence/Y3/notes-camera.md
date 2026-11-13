# Y3 camera handover (items 3 and 4)

## Item 3: cue fit stability (done)

Files: `src/model/cuefit.js`, one reply line in `src/formops.js`, one help line in `src/docs.js`, test `test/y3-cuefit.test.js` (6 tests).

Root causes
- The solve carried a floor penalty (pairs kept above the floor) and the floor came from the `centre` mark. A wrong or moved centre bent fov, direction and rms.
- One refinement path: the vanishing-point start, the grid only as a fallback. A near-orthographic image fits a camera and its mirror twin (depth reversed) equally; whichever the start reached was returned, also under the floor.
- With little perspective the fov runs along a flat valley. The tightest point of the valley was returned with no word about the valley.
- `principal:"solve"` added two unknowns that weak cues cannot set (lens centre 12 image widths off, or a refusal).
- `check_px` and `solved.floor_yaw_deg` were computed but the form reply dropped them. `floor_yaw_deg` was absent without mirror pairs.

What changed
- The solve does not read `centre`. It only places the floor afterwards (camera height, pair heights, the "under the floor" note).
- Multi-start: vanishing-point starts, the grid (always), and the mirror twins of the three tightest fits. Among fits within 2 px (or 3 x) of the tightest, the plausible one wins: fov 10-90, camera above the floor and upright, distance within 12 x the scene, lens centre within 1.5 image sizes.
- `fov_range_deg:[lo, hi]`: the best fit at each fixed fov, walked outward from the solution; the range is where rms stays within 1 px of the best. Over a factor 1.5 the note says the lens is poorly constrained and names the cue that pins it; confidence is at most medium. A solved fov outside 10-90 moves to the nearest plausible fov when that fits within 1 px (said in the note).
- `principal:"solve"` is dropped with a note when a centred lens fits within 1 px, when the solved centre is far outside the image, or when it leaves the focal length unset.
- Confidence: a camera under the floor is always low; a fov outside 10-90 is never high.
- Reply: `check_px` (per kind, with `rms_px`), `fov_range_deg`, `solved` (`principal`, `floor_yaw_deg` folded to -90..90 and present whenever ground lines are given, `floor_grid_deg` = the same folded to -45..45).

Not changed: a `length` list that mixes `on:"ground"` and `on:"pair"` still depends on the centre (the floor height links the two); single lengths and same-kind lists do not.

Replay of the round five calls (private data, read only, nothing copied)

| call | before | after |
| --- | --- | --- |
| ship fit 1 (first centre) | rms 5.05 px, fov 15.1, high | rms 1.59, fov 20.09, medium, range 16.4-23.9 |
| ship fit 2 (second centre) | rms 1.59, fov 20.09 | the same camera as fit 1 (only the height differs) |
| cockpit 4 (principal solve) | under the floor, fov 3.2, lens centre 12 widths off, medium | above the floor, fov 10, look down 32.2, medium, range 0.1-15.6, check 1.9 px |
| cockpit 5 | under the floor, fov 0.92, low | above the floor, fov 10, look down 37.9, medium, range 1-28.4 |
| cockpit 7 | fov 4.48, look down 37.5, medium | fov 10, look down 34.3, medium, range 2-13.7 |
| cockpit 8 | fov 14.95, look down 27.1, high | same camera, medium, range 2-29.7 (the note asks for a second length or a rect) |

Synthetic repro numbers (test file): two centres gave fov 21.03 and 22.27 before, 21.03 both after; a long-lens tub with `principal:"solve"` gave a camera 1214 m under the floor (seed 20) and refusals (seeds 2, 14) before, a camera above the floor at look down 26-27 deg after. Fit time 40-160 ms.

## Item 4: fitted view at any size (done)

Files: `src/preview3/fitframe.js` (new), `src/modelops.js` (`fitViews`, `model_preview`), one help phrase in `src/docs.js`, test `test/y3-fitview.test.js` (4 tests, one in three.js).

Root cause: `fitViews` used the camera's image size only when no size was given; `size:n` then meant a square, so the vertical-fov camera cropped the sides.

What changed
- One fitted view with `size:n`: the longer side is n px at the reference's shape (1568 x 875 reference, size 784 -> 784 x 438).
- `size:[w,h]` or `width` + `height` of another shape: the frame is rendered as large as it fits and centred between dark bars; the reply has `letterbox:{frame, at, bars, note}`.
- Several views in one call keep their cells; a turntable keeps its cell size.
- Match: the composite's cells already use the same camera and shape. The test measures it (crate box in the plain preview and in the match cell agree within 2 px). The round five "framed differently" was the model against the photo (placement shift), not the renderer: the tester's own preview and match sheet show the same framing.

Smoke renders (opened): `fitview-letterbox.png` (480 x 270 frame centred in 480 x 480, bars top and bottom), `fitview-match.png` (reference, before, after: the crate sits at the same place in each cell).

## For the integrator
- `src/docs.js` changed (two help lines): run `npm run docs:llms` before the llms test. `llms.txt` / `llms-full.txt` are not committed here.
- `src/formops.js`: one line, the camera reply gains `check_px`, `fov_range_deg`, `solved`.
- No tool description or schema change; the quality cap is untouched.

## Tests run
`test/y3-cuefit.test.js` 6, `test/y3-fitview.test.js` 4, with `int5-form-surface`, `int7-x7x8`, `x2-tester-bugs`, `int4-look-fit`, `x8-camera-trace`, `x5-form-surface`, `tokens`, `style`: 141 pass, 0 fail. Not run: the full suite, limits golden, quality, llms, build:ui / check:build (no runtime package or bundle change).
