# O1 organic / character tools: notes

## Handover (read first)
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
