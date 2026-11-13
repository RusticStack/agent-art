fixed (wp/Z2-limits-figures-hud; test "U6: the first-person guide renders the weapon model itself (no hand-made transparent layer)"): guide {model} renders the model; layer still works
| # | Limit | Status |
|---|---|---|
| L1 | Every side-view path builds a constant-thickness slab; only the rim can be bevelled. No chamfered tops, tapers or shaped cross-sections. | tool added (wp/W3d-volume-tools 4db487c); to verify in the test phase |
| L2 | Small parts need their depth worked out by hand; no "sit on this part's face" placement. | tool added (wp/W3d-volume-tools 4db487c); to verify in the test phase |
| L3 | A cut window only shows inner parts if its depth is set past them by hand. | tool added (wp/W3d-volume-tools 4db487c); to verify in the test phase |
| L4 | Decals only land on flat faces, not on revolved, rounded or chamfered ones. | tool added (wp/W3d-volume-tools 4db487c); to verify in the test phase |
| L5 | Each decal gets its own texture and material; no shared decal atlas. | tool added (wp/W3d-volume-tools 4db487c); to verify in the test phase |
| L6 | Wear is tiling noise plus a bevel tint; nothing follows edges or recesses. | tool added (wp/W3d-volume-tools 4db487c); to verify in the test phase |
| L7 | The hand-off of a drawing-built model to the first-person view is documented but has not been run end to end. | tool added (wp/W3d-volume-tools 4db487c); to verify in the test phase |
| L8 | A part placed on a sloped face sits flat at the deepest point under it; it is not tilted to the slope. | tool added (wp/T2-hulls-fx-gaps: placed path tilt:true; test/t2-layers.test.js); to verify in the test phase |
| L9 | Profile chamfers follow four edge directions, so strongly curved outlines get an approximate chamfer; large insets on narrow outlines are reduced. | fixed (wp/K3-final-limits: a station that folds is offset edge by edge with merging (src/model/offsetweighted.js), so the chamfer keeps its full size along tight curves; easing only as the last resort; test "K3 B (L9)") |
| L10 | Trimming a part by a second view uses a slow mesh boolean; taper is linear only. | partly (wp/T2-hulls-fx-gaps): taper is now a smooth curve with 3+ stations or {at} (test/t2-layers.test.js). Partly (wp/Z1-limits-parts-hulls; test "L10: the clip trim gives the same solid as the robust boolean"): intersect trims by plane clips with caps when the trim outline is straight through its depth and needs 12 or fewer convex pieces, and the result is used only when it checks out closed and manifold: 0.3 to 18 ms against 3 to 24 ms and about half the triangles on 8 of 9 cases. Remains: a shaped or tapered trim outline, a long concave outline, and one rounded case that fails the check still use the boolean (timings in evidence/Z1/notes.md); intersect_method:"boolean" is the old way |
| L11 | Decals project along the view axis only: nothing wraps past the silhouette and one decal cannot span several parts. | fixed (wp/Z1-limits-parts-hulls; tests "L11: wrap \"up\" bends a stripe round a prism past the silhouette at its true width", "L11: one decal spans two parts of different height, a recess floor, and a joined body", "L11: a blueprint decal path with follow lands on the built faces" in test/z1-decalwrap.test.js): part wrap_decal and decal path follow / across lay the decal on the built faces after cuts and joins. Remains: the bend is round one axis (a doubly curved face is projected along the other), and it has not been run on a full hull skin |
| L12 | Cavity wear darkens a whole face, not a gradient into the corner; faces made by cuts are not classified. | fixed (wp/K1-leftover-limits: cavity faces rebuilt as a ramp gradient into their concave creases; wear runs again after a cut; test "K1 D (L12)") |
| L13 | A plate with both `layers` and `chamfer` could leave open edges (16 on an 8-point chamfered rectangle): the rim offset turned short edges inside out. | fixed (wp/K1-leftover-limits: offsets merge collapsing edges, chamfer capped by the hole gap; test "K1 A" in test/k1-limits.test.js, 480 outline x layers x chamfer x grow x rim cases) |

## Hulls and sculpted masses (ships, vehicles, large forms)

| # | Limit | Status |
|---|---|---|
| H1 | Layers on a hull are thin sheets: no sunk recesses with walls and floor, no thick bevelled plates with shadow gaps, no grooved seams, no slatted vents, no framed glazing. | tool added (wp/V3d-hull-detail, merged fbf7fa1); to verify in the test phase |
| H2 | A mass built from view outlines has no curvature across a view (a straight side outline gives a flat top); only the first path is supported. | tool added (wp/V3d-hull-detail, merged fbf7fa1); to verify in the test phase |
| H3 | The blended skin can shade lumpy; not measured or fixed. | partly (wp/T2-hulls-fx-gaps): measured (lumpiness) and relax:n lowers it about 15-20 % on a test skin; default unchanged |
| H4 | Blended hull builds take 22 to 78 seconds. | tool added (wp/V3d-hull-detail, merged fbf7fa1); to verify in the test phase (62 s to about 20 s, 117 s to about 18 s; cached rebuild under 1 s) |
| H5 | Sculpted masses still need one hand-drawn path per mass with sections. | tool added (wp/T2-hulls-fx-gaps: blueprint expand masses; test/t2-expand.test.js); to verify in the test phase |
| H6 | A plate or recess that runs off the skin or spans two masses falls back to a flat sheet. | fixed (wp/T2-hulls-fx-gaps: clipped to the skin, one piece per mass; test/t2-hull.test.js) |
| H7 | Glazing on a hull is a glass-coloured face group, not a transparent pane (needs per-group materials). | fixed (wp/T2-hulls-fx-gaps: glass material group; test/t2-hull.test.js) |
| H8 | Grooves are skipped when building layered slab parts. | fixed (wp/T2-hulls-fx-gaps: groove cutters on slab faces; test/t2-layers.test.js) |
| H9 | Per-path flat or smooth shading inside hull layers is not available. | fixed (wp/T2-hulls-fx-gaps: shade on hull layer paths; test/t2-hull.test.js) |

## Drawing sheets, tracing and comparison

| # | Limit | Status |
|---|---|---|
| D1 | Image tracing cannot separate a dark object from a dark backdrop and returns a merged blob without warning. | tool added (wp/W3d-volume-tools 4db487c); to verify in the test phase |
| D2 | Image tracing does not handle perspective photos. | tool added (wp/T2-hulls-fx-gaps: from_image perspective, marked or detected lines, confidence, refusal; test/t2-trace.test.js); line detection is weak (needs 3+ edges per family) |
| D3 | Image tracing does not find inner edges or split one outline into masses. | tool added (wp/T2-hulls-fx-gaps: from_image inner / split; test/t2-trace.test.js); to verify in the test phase |
| D4 | Comparison scores silhouettes only: no inner-line score, no perspective image with a fitted camera, weak auto-fit on photos. | tool added (wp/V3d-hull-detail, merged fbf7fa1); to verify in the test phase |
| D5 | No design check on the 2D sheet before building (empty views, boxy shapes, no size variety, bare masses). | tool added (wp/V3d-hull-detail, merged fbf7fa1); to verify in the test phase |
| D6 | Weak models write sparse drawings (38 and 103 shapes in one trial against several hundred needed); drawing richness is the limit, not tool use. | tool added (wp/T2-hulls-fx-gaps: blueprint expand recipes; test/t2-expand.test.js); weak-model effect not measured yet |
| D7 | The perspective camera fit uses the silhouette only; a symmetric model can come back mirrored, and a busy photo backdrop needs a cut-out image. | fixed for the mirror case (wp/T2-hulls-fx-gaps: mirror twins chosen by inner edges; test/t2-trace.test.js); busy backdrops still need a cut-out |
| D8 | The skin noise number also rises with low triangle counts, so it is not a clean lumpiness score. | fixed (wp/T2-hulls-fx-gaps: lumpiness measure; test/t2-hull.test.js) |

## HUD and UI

| # | Limit | Status |
|---|---|---|
| U1 | 14 less-used arguments of the HUD tool are not declared in its schema; a client that strips undeclared arguments would drop them. | fixed (wp/T2-hulls-fx-gaps: declared without types, tool list +160; test/t2-fx.test.js) |
| U2 | HUD layouts are still frames; no transitions or animation curves. | open |
| U3 | Built-in font covers Latin capitals, digits, punctuation and accents only. | open |
| U4 | Panels are flat: no perspective tilt, no blur-behind, no nine-slice for notched panels. | open |
| U5 | Screenshot inputs must be PNG. | open |
| U6 | The first-person composition guide needs a transparent weapon layer and does not render the weapon itself. | open |

## Places, scene critique and set dressing

| # | Limit | Status |
|---|---|---|
| P1 | Scene critique gives 100 to almost every dressed place; it measures "no defect found", not "looks good". Needs calibration against the target images. | fixed (wp/Z3-limits-places-fx; test "Z3 P1 P6: three richness tiers score at least 10 apart"): score = min(defects, 60 + 0.4 x richness); made-up tiers 51 / 76 / 94; calibrated on made-up cases and the eye-ranked set, not on the target images |
| P2 | One scene-versus-model tolerance was loosened from 6 to 8; two ways of measuring the same floor differ by about 50 square metres. | fixed (wp/Z3-limits-places-fx; test "F2.1" in test/e5-dressing.test.js, tolerance 6, floor within 2%); the solid share still differs (0.02 vs 0.18) |
| P3 | Layout is decided by rules, not by a drawn plan; places come out as mostly empty paving with small pieces. | verified (wp/Z3-limits-places-fx; test "Z3 P3: a drawn plan builds a filled place"): plan compare 0.93, used 0.78 vs 0.06 bare; fixed on the way: drawn buildings stood at the plan origin |
| P4 | The lamp nearest the camera blooms into a large flare at night and dusk. | fixed (wp/Z3-limits-places-fx; test "Z3 P4: the lamp nearest the camera" in packages/three/test/z3-near-lamp.test.js); a dressing piece that glows white hot is a separate fault, open |
| P5 | Rounded hedge and flower bed fail the sharp-edges check (notes in `docs/plans/evidence/F2/notes.md`). | partly (wp/Z3-limits-places-fx; test "Z3 P5: a rounded hedge and a flower bed pass the sharp-edges check"): foliage is not judged; a kerbed bed passes with kerb:{bevel:0.02}; the default square kerb is still flagged (the pixel and smooth twins must match) |
| P6 | Critique scores between quality tiers are only 1 to 3 points apart. | fixed (wp/Z3-limits-places-fx; test "Z3 P1 P6: three richness tiers score at least 10 apart"): 25 and 18 points apart |

### Places from a drawn plan (reported by wp/P1-place-tools)

| # | Limit | Status |
|---|---|---|
| P7 | Buildings in a place are placeholder boxes with wall elevations; no storeys, facades, roofs, balconies or glazing from a drawing. | verified (wp/Z3-limits-places-fx; test "Z3 P7: buildings from a drawing"): buildings compare 0.963 over 22 views, worst facade view 0.60; the look is still pale boxes with blank side walls |
| P8 | No skyline, crowds or holograms driven by the plan. | verified (wp/Z3-limits-places-fx; test "Z3 P8: the plan drives the skyline"); the skyline reads as identical pasted blocks, the figures as stacked boxes |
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
| B2 | A room cannot be fitted inside a hull (inner offset with openings cut through both). | fixed (wp/T1-interiors-places c84c4d0; test "t1 B2"); the wall and lining keep their thickness along the true skin normal where the hull slopes along its length, and compare views:["rooms"] covers hull rooms (wp/K1-leftover-limits; tests "K1 C") |
| B3 | An elevation cannot be mirrored or applied to both faces; only one face is built. | fixed (wp/T1-interiors-places 6fdf35e; test "t1 B3 B6 B7") |
| B4 | Pitched, hipped and shell roofs need a box footprint. | fixed (wp/T3-places-roofs; tests "t3 B4"): straight-skeleton roofs on any footprint |
| B5 | Curved facades are split into straight segments. | fixed (wp/T3-places-roofs; test "t3 B5"): arc runs are one segment bent onto the circle (arc_wrap); far versions and decals stay per chord |
| B6 | Facade parts cannot move (groups are dropped), so no opening doors or shutters. | fixed (wp/T1-interiors-places 6fdf35e; test "t1 B3 B6 B7"); runtime play added and unit-tested (wp/T3-places-roofs, /interior open + update) |
| B7 | Rooms that touch only get a warning; they are not joined automatically. | fixed (wp/T1-interiors-places 6fdf35e; test "t1 B3 B6 B7"); slabs meet edge to edge where a whole edge is joined (wp/T3-places-roofs; test "t3 T1 gap"); a partly joined edge still overlaps |
| B8 | Cockpit, furniture and roof kit pieces are untuned starting shapes. | fixed (wp/T3-places-roofs; test "t3 B8"): furniture and roof pieces re-formed (bevels, flat / smooth per surface, sizes and style options); cockpit pieces re-formed (wp/K1-leftover-limits; test "K1 B"): seat (pilot / simple, bolsters, headrest), stick (centre / side, grip), throttle (1-3 levers), pedals (pedals / bar), console (cheeks, padded lip, service panel), screen (bezel ring, recessed glass), buttons (square / round), switches (toggle / rocker), holo (faceted emitter) |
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
| F1 | No general rock, asteroid or debris scatter operation; only the planet tool's asteroid fields and a tumbling-debris effect. | tool added (wp/T2-hulls-fx-gaps: part rock_scatter; test/t2-fx.test.js) |
| F2 | A model definition cannot bind an effect to a socket by name; binding happens in the runtime only. | fixed (wp/T2-hulls-fx-gaps: fx socket:"<name>", runtime mounts on the socket; test/t2-fx.test.js, packages/three/test/t2-fx.test.js) |
| F3 | Smoke is opaque chunky puffs or glowing additive pieces; no soft or volumetric smoke, no raymarched fog, no true motion blur. | partly (wp/T2-hulls-fx-gaps: soft:0..1 faded core + shell, model and runtime); no raymarched fog or motion blur |
| F4 | The post-processing helper must be attached again after a graphics context restore. | fixed (wp/T2-hulls-fx-gaps: grade re-attaches on restore; packages/three/test/t2-fx.test.js) |
| F5 | Effects were not tuned for looks; tuning waits for the test phase. | open |
| C7 | The 3D first-person arms are handed off as a skinned model; the first-person tool still draws its own sprite arms. Weapons for them must be smooth-style. | open |
| C8 | No facial expressions and no back view in the figure sheet. | fixed (wp/K3-final-limits: views.back on any blueprint, folded into the front view, back panel in the sheet, joint back:[u,y]; figure.expressions = 7 skin shapes round the mouth and eyes; tests "K3 A (C8)" in test/k3-limits.test.js) |
| C9 | Fingers are set by numbers, not drawn one by one; the wrist lock holds position only, not rotation. | fixed (wp/K3-final-limits: lock holds the wrist rotation too, rotate:false = old; ik goal q; fingers.<f>.pts drawn in the hand sheet; tests "K3 A (C9)") |
| C10 | A bevelled armour plate whose projection misses the body is left out (with a note); helmet rim bevels follow the host facets, so coarse hosts give coarse chamfers. | open |
| C12 | Marine benchmark against prowler-marines-bay (K3, private, `C:\dev-overflow\claude-tmp\k3\benchmark\`): a helmet shell follows the head mass, so it reads as a round dome (no angular helmet form of its own); a visor cut shows streaky glass over the head inside; finger tubes read thin even with finger_r; the preview lights the back view so dark that back plates are hard to judge. | open |
| C13 | Worn paths were not mirrored _l -> _r and on:"<limb>" failed blueprint validation (placement read it as a host path). | fixed (wp/K3-final-limits; test "K3 A (benchmark gaps)") |
| C11 | An open groove needs at least three points. | fixed (wp/T2-hulls-fx-gaps: 2-point open grooves validate; test/t2-layers.test.js) |

## Earlier generator work (parked, not merged)

| # | Limit | Status |
|---|---|---|
| G1 | The ship generator (wp/V2-ship-archetype) and weapon generator (wp/A2b-weapons) produce lofted bodies with parts attached; the look-carrying operations are locked inside family code. Reusable parts are listed in each branch's handover. | open (re-express as presets over the general operations) |
| G2 | Merged archetype families (handheld, rack, power cell, set dressing) have the same weakness. | open |

## Cross-cutting

| # | Limit | Status |
|---|---|---|
| X1 | Viewer bundle sizes are close to their caps (lazy viewers 54.5 of 55 kB). | open; measured on wp/Z3-limits-places-fx: lazy viewers 54.5 of 55 kB gzip (ModelViewer 12.0, GraphViewer 10.6, LayersViewer 6.3, AudioViewer 6.0), no room made |
| X2 | Tool-list size cap must be reconciled at every merge; several branches each raised it. | fixed (wp/Z3-limits-places-fx; scripts/tool-list-size.js, npm run tools:size, test/tool-list-size.json; the cap test in test/quality.test.js stays exact) |
| X3 | Interiors (cockpits, rooms) and effects (smoke, particles, clouds, depth of field) have no drawing-driven tools yet. | verified for interiors (wp/Z3-limits-places-fx; test "Z3 X3: a cockpit from a drawing"): every item builds, room compare 0.969; it reads as a flat-walled booth, no curved canopy; effects part not verified |
| X5 | Five source modules fail when loaded on their own because of circular imports (ground, plant and architecture geometry, blueprint and figure operations); the app never loads them alone. | fixed (wp/K1-leftover-limits: leaf modules arch/units.js, plants/v3.js, modelstore.js; test/k1-imports.test.js loads all src modules alone) |
| X4 | Possible crash in removing all objects from a scene (`src/scene/edit.js`); reported once, not reproduced. | fixed (wp/Z3-limits-places-fx; test "Z3 X4" in test/z3-scene-remove.test.js): a name given twice in remove took a sibling out; removing every object is refused |
