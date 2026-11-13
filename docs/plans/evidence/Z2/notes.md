# Z2: figure and HUD limits, notes and handover

## Handover (read first)
Branch `wp/Z2-limits-figures-hud` from `next/3d` 211b057. Tests on neutral made-up shapes: `test/z2-figures.test.js` (C12, C10), `test/z2-fp3d.test.js` (C7, C1), `test/z2-verify.test.js` (C2 to C6), `test/z2-hud.test.js` (U2 to U6). Fixtures: `test/fixtures/z2-trooper.js` (armoured figure), `z2-carbine.js` (drawing-built weapon), `z2-parts.js` (head, hand, arms). HUD notes: `hud/notes-hud.md`.

### Characters
- C12 helmet form: `shells[].form:"<path id>"` (figure.js shellForm): that id drawn in front + side (+ top = angular section) is the shell's outside; the wall goes inward. A mass drawn in the top view also takes that outline as its section (`section:false` = rounded ring). Measured: helmet 0.27 x 0.32 m as drawn (head 0.19 x 0.22), flat front facet 0.003 m2.
- C12 visor and C10 rim: `src/model/shellclip.js`. Keep planes and the visor outline cut the host triangles exactly (convex pieces, T-junctions welded, one point object per place). Opening area within 5 % of the drawn outline; a rim on a 6-sided 2-section head and on a 16-sided 12-section head within 3 mm. `clip:false` = the old whole-face choice. Rim directions are now square to the edge.
- C12 hands: `src/model/handform.js` blockHand is the default (`form:"tube"` = before; `knuckles:0..1.5`). Finger across 20 mm or more, radius 1.3 x the tube's, knuckle 6 % or more wider than the shaft. Before / after: `c12-hand-tube-before.png`, `c12-hand-block.png`.
- C12 back light: `web/preview/page.js`: a camera more than 100 degrees from the front turns the rig with it (`light_follow:false` = fixed). Back within 20 % of the front's brightness on a grey slab.
- C10 plates: `src/model/armor.js` standHit: when the plain projection misses, the plate is laid on a slope-limited tent over the body samples (`overhang:<slope>` default 0.35, `0` flat, `false` = left out). model_figure reply `plates` says which stand off (`reply:"full"` lists them). On the test figure 12 of 14 plates had been dropped before this.
- C7 / C1: `src/fp3dops.js` `art_fp arms3d {figure, weapon}` (or `{arms}`): figure {fp} + the frame from the eye, transparent outside. figurefp.js: elbows down by default (`fp.elbows:"rest"` = before), pixel-style weapons read through their scale.
- C6: `figureViewLoops` (figure.js) adds limbs, hands, feet, lames, attachments and mirrored twins to the drawing's silhouette in compare (hook `setFigureLoops` in compare.js, set by figureops.js; no import cycle). Front IoU 0.51 -> 0.93 on the test figure.
- C2 to C5 verified with tests and smokes (`c3-grip.png`, `c4-head.png`, `c5-arms.png`, `c6-compare.png`).

### Neutral proof
`node docs/plans/evidence/Z2/proof.mjs` writes `proof-turnaround.png` (front, back, three-quarter; the figure holds the carbine, both grips 0 m miss; 22 222 triangles) and `proof-first-person.png` (1280 x 720, 35 % covered, both grips 0 m miss).

What the reference look has that these lack: surface breakup (panel lines, vents, bolts, decals, a second trim colour), a painted visor pattern, straps and hoses, sculpted glove fingers with finger pads, scene lighting with coloured rim light and haze, a weapon with real part detail (the carbine is eight plain plates), and a first-person composition with the weapon large on one side and a visible trigger hand. The helmet is angular but simple (one section shape scaled along the height).

### Defaults changed (old behaviour)
- Shell keep / visor cuts are exact (`clip:false`).
- Hands are block hands (`form:"tube"`).
- A plate that leaves the body is built (`overhang:false`).
- Back / left turnaround views turn the light (`light_follow:false`).
- fp arms: elbows down (`fp.elbows:"rest"`).
- compare of a figure counts the whole drawing (no switch; it was a scoring fault).
- A mass with a top-view path of its id uses it as section (`section:false`).

### Open / not done
- Plates on a stand-off tent are dense (a figure with 11 plates is about 22 000 triangles, build 4 to 9 s).
- No sprite strips from the 3D arms; no shoulder shift for reach.
- The software preview fallback does not turn its light for back views.
- Tool list cap 47147 -> 47229 (+82: art_fp arms3d action and description 64, art_hud model / t 18).
