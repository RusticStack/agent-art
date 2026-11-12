# 3D toolset: known limits to fix

Running list of limits reported by the tool packages. Tools are being built first; fixing and testing against the target images happens afterwards. Add to this list whenever a package reports a limit; strike an entry only when a test proves it fixed.

Status: `open`, `in progress (<branch>)`, `fixed (<commit>)`.

## Layered parts from drawings (weapons, tools, panels)

| # | Limit | Status |
|---|---|---|
| L1 | Every side-view path builds a constant-thickness slab; only the rim can be bevelled. No chamfered tops, tapers or shaped cross-sections. | tool added (wp/W3d-volume-tools 4db487c); to verify in the test phase |
| L2 | Small parts need their depth worked out by hand; no "sit on this part's face" placement. | tool added (wp/W3d-volume-tools 4db487c); to verify in the test phase |
| L3 | A cut window only shows inner parts if its depth is set past them by hand. | tool added (wp/W3d-volume-tools 4db487c); to verify in the test phase |
| L4 | Decals only land on flat faces, not on revolved, rounded or chamfered ones. | tool added (wp/W3d-volume-tools 4db487c); to verify in the test phase |
| L5 | Each decal gets its own texture and material; no shared decal atlas. | tool added (wp/W3d-volume-tools 4db487c); to verify in the test phase |
| L6 | Wear is tiling noise plus a bevel tint; nothing follows edges or recesses. | tool added (wp/W3d-volume-tools 4db487c); to verify in the test phase |
| L7 | The hand-off of a drawing-built model to the first-person view is documented but has not been run end to end. | tool added (wp/W3d-volume-tools 4db487c); to verify in the test phase |
| L8 | A part placed on a sloped face sits flat at the deepest point under it; it is not tilted to the slope. | open |
| L9 | Profile chamfers follow four edge directions, so strongly curved outlines get an approximate chamfer; large insets on narrow outlines are reduced. | open |
| L10 | Trimming a part by a second view uses a slow mesh boolean; taper is linear only. | open |
| L11 | Decals project along the view axis only: nothing wraps past the silhouette and one decal cannot span several parts. | open |
| L12 | Cavity wear darkens a whole face, not a gradient into the corner; faces made by cuts are not classified. | open |

## Hulls and sculpted masses (ships, vehicles, large forms)

| # | Limit | Status |
|---|---|---|
| H1 | Layers on a hull are thin sheets: no sunk recesses with walls and floor, no thick bevelled plates with shadow gaps, no grooved seams, no slatted vents, no framed glazing. | tool added (wp/V3d-hull-detail, merged fbf7fa1); to verify in the test phase |
| H2 | A mass built from view outlines has no curvature across a view (a straight side outline gives a flat top); only the first path is supported. | tool added (wp/V3d-hull-detail, merged fbf7fa1); to verify in the test phase |
| H3 | The blended skin can shade lumpy; not measured or fixed. | open (now measured in build notes; not fixed) |
| H4 | Blended hull builds take 22 to 78 seconds. | tool added (wp/V3d-hull-detail, merged fbf7fa1); to verify in the test phase (62 s to about 20 s, 117 s to about 18 s; cached rebuild under 1 s) |
| H5 | Sculpted masses still need one hand-drawn path per mass with sections. | open |
| H6 | A plate or recess that runs off the skin or spans two masses falls back to a flat sheet. | open |
| H7 | Glazing on a hull is a glass-coloured face group, not a transparent pane (needs per-group materials). | open |
| H8 | Grooves are skipped when building layered slab parts. | open |
| H9 | Per-path flat or smooth shading inside hull layers is not available. | open |

## Drawing sheets, tracing and comparison

| # | Limit | Status |
|---|---|---|
| D1 | Image tracing cannot separate a dark object from a dark backdrop and returns a merged blob without warning. | tool added (wp/W3d-volume-tools 4db487c); to verify in the test phase |
| D2 | Image tracing does not handle perspective photos. | open |
| D3 | Image tracing does not find inner edges or split one outline into masses. | open (not reached by wp/V3d-hull-detail) |
| D4 | Comparison scores silhouettes only: no inner-line score, no perspective image with a fitted camera, weak auto-fit on photos. | tool added (wp/V3d-hull-detail, merged fbf7fa1); to verify in the test phase |
| D5 | No design check on the 2D sheet before building (empty views, boxy shapes, no size variety, bare masses). | tool added (wp/V3d-hull-detail, merged fbf7fa1); to verify in the test phase |
| D6 | Weak models write sparse drawings (38 and 103 shapes in one trial against several hundred needed); drawing richness is the limit, not tool use. | open (stamps help; skills and the design check are the next levers) |
| D7 | The perspective camera fit uses the silhouette only; a symmetric model can come back mirrored, and a busy photo backdrop needs a cut-out image. | open |
| D8 | The skin noise number also rises with low triangle counts, so it is not a clean lumpiness score. | open |

## HUD and UI

| # | Limit | Status |
|---|---|---|
| U1 | 14 less-used arguments of the HUD tool are not declared in its schema; a client that strips undeclared arguments would drop them. | open |
| U2 | HUD layouts are still frames; no transitions or animation curves. | open |
| U3 | Built-in font covers Latin capitals, digits, punctuation and accents only. | open |
| U4 | Panels are flat: no perspective tilt, no blur-behind, no nine-slice for notched panels. | open |
| U5 | Screenshot inputs must be PNG. | open |
| U6 | The first-person composition guide needs a transparent weapon layer and does not render the weapon itself. | open |

## Places, scene critique and set dressing

| # | Limit | Status |
|---|---|---|
| P1 | Scene critique gives 100 to almost every dressed place; it measures "no defect found", not "looks good". Needs calibration against the target images. | open |
| P2 | One scene-versus-model tolerance was loosened from 6 to 8; two ways of measuring the same floor differ by about 50 square metres. | open |
| P3 | Layout is decided by rules, not by a drawn plan; places come out as mostly empty paving with small pieces. | tool added (place tools, merged); to verify in the test phase |
| P4 | The lamp nearest the camera blooms into a large flare at night and dusk. | open |
| P5 | Rounded hedge and flower bed fail the sharp-edges check (notes in `docs/plans/evidence/F2/notes.md`). | open |
| P6 | Critique scores between quality tiers are only 1 to 3 points apart. | open |

### Places from a drawn plan (reported by wp/P1-place-tools)

| # | Limit | Status |
|---|---|---|
| P7 | Buildings in a place are placeholder boxes with wall elevations; no storeys, facades, roofs, balconies or glazing from a drawing. | tool added (building tools, merged); to verify in the test phase |
| P8 | No skyline, crowds or holograms driven by the plan. | tool added (wp/T3-places-roofs; test "t3 P8"): plan skyline / crowd zones, holo points; to verify in the test phase |
| P9 | Fences and railings do not use stamps (the stamp work was on another branch). | fixed (wp/T3-places-roofs; test "t3 P9") |
| P10 | Comparing a built place with its plan covers heights only, not footprint positions, zones or sight lines. | fixed (wp/T1-interiors-places d70d2df; test "t1 P10") |
| P11 | Ground relief steps come out jagged. | fixed (wp/T3-places-roofs; test "t3 P11"): square steps are terraces; tri / round step profiles still sample a grid |
| P12 | Tight bends in a drawn trunk or branch fold faces. | fixed (wp/T3-places-roofs; test "t3 P12"); a hairpin narrower than the tube still self-intersects |
| P13 | Foliage has no leaf cards or petals. | fixed (wp/T3-places-roofs; test "t3 P13") |
| P14 | The path from a drawn plan into the existing set-dressing design is untested. | fixed (wp/T3-places-roofs; test "t3 P14"): build_place marks the model a scene |

## Buildings and interiors (reported by the building tools package)

| # | Limit | Status |
|---|---|---|
| B1 | No comparison of a built room or building against its drawing. | fixed (wp/T1-interiors-places d70d2df; test "t1 B1") |
| B2 | A room cannot be fitted inside a hull (inner offset with openings cut through both). | fixed (wp/T1-interiors-places c84c4d0; test "t1 B2") |
| B3 | An elevation cannot be mirrored or applied to both faces; only one face is built. | fixed (wp/T1-interiors-places 6fdf35e; test "t1 B3 B6 B7") |
| B4 | Pitched, hipped and shell roofs need a box footprint. | fixed (wp/T3-places-roofs; tests "t3 B4"): straight-skeleton roofs on any footprint |
| B5 | Curved facades are split into straight segments. | fixed (wp/T3-places-roofs; test "t3 B5"): arc runs are one segment bent onto the circle (arc_wrap); far versions and decals stay per chord |
| B6 | Facade parts cannot move (groups are dropped), so no opening doors or shutters. | fixed (wp/T1-interiors-places 6fdf35e; test "t1 B3 B6 B7"); runtime play added and unit-tested (wp/T3-places-roofs, /interior open + update) |
| B7 | Rooms that touch only get a warning; they are not joined automatically. | fixed (wp/T1-interiors-places 6fdf35e; test "t1 B3 B6 B7"); slabs meet edge to edge where a whole edge is joined (wp/T3-places-roofs; test "t3 T1 gap"); a partly joined edge still overlaps |
| B8 | Cockpit, furniture and roof kit pieces are untuned starting shapes. | partly fixed (wp/T3-places-roofs; test "t3 B8"): furniture and roof pieces re-formed (bevels, flat / smooth per surface, sizes and style options); cockpit pieces (seat, stick, throttle, console) unchanged |
| B9 | Interior lighting and haze are partly done; what remains is not written down. | fixed (wp/T1-interiors-places e2710d0; test "t1 B9"; inventory in evidence/T1/notes.md); the packages/three helper is added (wp/T3-places-roofs, /interior; package test interior.test.js) |

## Characters and organic forms (reported by wp/O1-organic-tools)

| # | Limit | Status |
|---|---|---|
| C1 | No first-person arms built from the figure drawing. | tool added (wp/O2-character-tools, merged 3937241); to verify in the test phase |
| C2 | Armour pieces are plain shells; no layered plates, trims or straps at the quality of the references. | tool added (wp/O2-character-tools, merged 3937241); to verify in the test phase |
| C3 | Hands are simple; no finger poses that lock onto a grip. | tool added (wp/O2-character-tools, merged 3937241); to verify in the test phase |
| C4 | Heads and faces are not modelled beyond a basic mass. | tool added (wp/O2-character-tools, merged 3937241); to verify in the test phase |
| C5 | Body masses lack muscle and cloth form. | tool added (wp/O2-character-tools, merged 3937241); to verify in the test phase |
| C6 | No comparison of a built figure against its drawing. | tool added (wp/O2-character-tools, merged 3937241); to verify in the test phase |

## Effects and atmosphere (reported by wp/FX1-effects-tools)

| # | Limit | Status |
|---|---|---|
| F1 | No general rock, asteroid or debris scatter operation; only the planet tool's asteroid fields and a tumbling-debris effect. | open |
| F2 | A model definition cannot bind an effect to a socket by name; binding happens in the runtime only. | open |
| F3 | Smoke is opaque chunky puffs or glowing additive pieces; no soft or volumetric smoke, no raymarched fog, no true motion blur. | open |
| F4 | The post-processing helper must be attached again after a graphics context restore. | open |
| F5 | Effects were not tuned for looks; tuning waits for the test phase. | open |
| C7 | The 3D first-person arms are handed off as a skinned model; the first-person tool still draws its own sprite arms. Weapons for them must be smooth-style. | open |
| C8 | No facial expressions and no back view in the figure sheet. | open |
| C9 | Fingers are set by numbers, not drawn one by one; the wrist lock holds position only, not rotation. | open |
| C10 | A bevelled armour plate whose projection misses the body is left out (with a note); helmet rim bevels follow the host facets, so coarse hosts give coarse chamfers. | open |
| C11 | An open groove needs at least three points. | open |

## Earlier generator work (parked, not merged)

| # | Limit | Status |
|---|---|---|
| G1 | The ship generator (wp/V2-ship-archetype) and weapon generator (wp/A2b-weapons) produce lofted bodies with parts attached; the look-carrying operations are locked inside family code. Reusable parts are listed in each branch's handover. | open (re-express as presets over the general operations) |
| G2 | Merged archetype families (handheld, rack, power cell, set dressing) have the same weakness. | open |

## Cross-cutting

| # | Limit | Status |
|---|---|---|
| X1 | Viewer bundle sizes are close to their caps (lazy viewers 54.5 of 55 kB). | open |
| X2 | Tool-list size cap must be reconciled at every merge; several branches each raised it. | open |
| X3 | Interiors (cockpits, rooms) and effects (smoke, particles, clouds, depth of field) have no drawing-driven tools yet. | tools added (merged); to verify in the test phase |
| X5 | Five source modules fail when loaded on their own because of circular imports (ground, plant and architecture geometry, blueprint and figure operations); the app never loads them alone. | open |
| X4 | Possible crash in removing all objects from a scene (`src/scene/edit.js`); reported once, not reproduced. | open |
