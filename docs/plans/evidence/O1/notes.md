# O1 organic / character tools: notes

## O2 handover (branch wp/O2-character-tools, read first)
Base: wp/O1-organic-tools + a merge of wp/V3d-hull-detail (its skin plate / recess / groove code and the W3c stamps are reused; names match: t, bevel, gap, steps, lift, sink, chamfer, groove). wp/W3d-volume-tools was NOT merged: it conflicts with V3d in blueprint.js / blueprintops.js / docs.js / registry.js / style.js (other packages' conflict; the W3d material library is not needed by these ops).
Done (tests: test/figure-o2.test.js, 4 tests on the neutral puppet + a block gun):
- A. figure {name, fp:{out, weapon, station|at+rot, forward, hands, grips, eye, pieces, pose}} (src/figurefp.js): arm pieces + arm bones up to the chains' common root, turned into art_fp eye space (metres), weapon as a model part placed at an art_fp handling station (fpclips STATIONS), both hands gripped on its sockets with the O1 grip + IK (pose "hold"). The copied blueprint carries figure.view_frame so later grips / hand shapes map the hand frames. Smoke: fp-arms.png (hands on the gun). art_fp hand-off checked once: the gun wrapped into art_fp gun space sweeps (84 cells), batch + composite run (fp-composite.png: art_fp's own sprite arms on the block gun). The 3D arms themselves are not art_fp sprite arms (art_fp has its own 2D-from-3D arm rig); export them as a skinned glTF in the same eye frame.
- B. src/model/armor.js + figure.js: worn paths with t / bevel / gap / steps / pocket / lift are real plates (skindetail skinPlate on the body; pocket = plate with a hole + a floor plate); figure.lames (bands round a joint split between the parent and child bone; strap = n:1 arc:360); figure.attach (chamfered box, rigid, + skeleton socket); shells bevel (chamfered outer rim) and visor {pts} (cut-out + <id>_glass part, glass:true). Smoke: armour.png.
- D. hands[].fingers {len, segs, spread, r} + spread (figure.js handJoints); pose {hands:{<hand>: open|relaxed|fist|point|trigger|{grip:r}|degrees}} and animate {lock:[{hand, at?, t?}]} (src/figurehands.js; lock = the arm chain's IK target on every key in t).
- C. carve:true paths on a piece (cut / groove / add on the mass itself via applySkinDetail), figure.eyes. Smoke: face-bulk.png.
- E. limbs[].bulk profile, limbs[].keep_volume (driven sculpt shape per inner joint), skin paint region {near:<bone>, falloff}.
- F. compare {name, pose} (meshops model_compare + modelops posedBuilt).
Not done / gaps: expressions (blend shapes by hand), a back view in the sheet, hand drawn finger by finger (numbers only), hand rotation in locks (position only), fp arms from pixel kit guns (smooth weapons only), worn bevel plates fall back to nothing where the ray misses (reported in the notes), open grooves need 3+ points (blueprint validation rejects a 2-point line as "no area"), the default art_fp hip station is out of reach for short-armed figures (the reply says so; use at / rot). Shell bevel uses the host's facets (coarse hosts give coarse chamfers).

## O1 handover
Done (branch wp/O1-organic-tools):
- A. Turnaround sheet: `blueprint.figure` (joints with parents in front / side / top views, mirroring _l -> _r, limbs, masses, hands, feet, shells, worn plates via `on:`). Validated by the `blueprint` action; the sheet draws joints and bones over the views. Format written into `blueprint-spec.md` under "O1 additions".
- B. Body build: part type `figure_piece` (src/model/figure.js). Limbs = swept superellipse sections through the joints with rounded (blended) joints, widths explicit or measured from same-id paths in front (w) and side (d). Masses = sections fitted into two outlines (upright: front + side; horizontal: top + side). Hands (five / three / mitten, generated finger joints), feet (heel to toe, toe joint). Flat (faceted) or smooth per piece. Closed meshes (tested). Joint graph only: no humanoid names are assumed (a four-legged creature with a tail is tested).
- C. Worn: shells (offset surface with gap, thickness and rims, clipped by keep) and worn plates (view paths with on: projected with the build_hull layers code). Separate parts, rigid-bound to a bone.
- D. Skeleton from joints (bone per joint, IK per limb chain, pole from the drawn bend), skin through the existing heat skinning (rigid for worn / shell). Correction = the existing skin.paint (regions box / sphere / part / below / above); glTF skin export tested.
- E. Pose from a drawn key pose (`pose {sheet}`), IK targets (`pose {ik}`), hand grip on a bar (`pose {grip}`), with joint-distance compare, optional silhouette IoU against outline paths and an overlay image. Stored as an ordinary skeleton pose, so animate / preview / export work unchanged.

Not done:
- F. Animation clips: the existing skeleton animate already does key poses + easing + loop + foot plant (plant). No hand lock (hold a hand at a world point across keys) yet.
- G. First-person arms from the same rig: not started. Plug-in point: a new branch of `model_figure` (or a new action) that copies the arm pieces + the bone subtree under the clavicle/chest into a new model, transformed into art_fp view space (eye at origin, -Z forward: rotate 180 deg about Y, move the eye joint to the origin), then `pose {grip}` per hand onto the weapon's grip_r / grip_l sockets (read the weapon's sockets from its rigInfo / skeleton sockets).
- Faces (eyes, mouth), cloth / hair simulation, a back view, finger spread by drawing, bevels on worn plates (projectLayers makes plates with straight walls).

Where things are: src/model/figure.js (format, geometry, skeleton), src/figureops.js (figure action, drawn pose / ik / grip, sheet overlay), help `art_help {topic:"3d", section:"figures"}`, tests test/figure.test.js (+ fixture test/fixtures/figure-puppet.js).

## Smoke render (looked at once)
- sheet.png: puppet front + side sheet with joint dots and bone lines; the side view is very tall because the sheet width is fixed (existing sheet behaviour).
- rest.png: the built puppet, front / side / iso: faceted body, limbs, hands with fingers, shoes, helmet shell, chest plate. Not broken.
- pose-compare.png / pose.png: a drawn knee-up pose plus a right-hand grip on a vertical bar; arm reaches forward, fingers curl. The ankle sits 4 cm from the drawn point (the drawn shin is shorter than the rig's; the reply says so).
