# T1b handover: a new street SMG (the NK-9), designed and built with the 3D toolset, textured

Branch `wp/T1b-new-gun` from `next/core3d`. A use package: nothing under `src/` or `test/`
changed. No library added. Outputs: `C:\dev-overflow\claude-tmp\T1b\` (design, builds `m\r1` to
`m\r<n>`, sheets per round, `final\`). No reference picture was used: the design is original.

Files in `handover/T1b/`:

- `shape.ts`: the design data in millimetres (side outlines, the holo window in the front plane,
  drum and suppressor sizes, colours), shared by the target sheet and the build.
- `design.ts <out>`: the target sheet. Every part of `shape.ts` as a prism, the four views
  rasterised by a small depth-buffer renderer in the script (flat shading, edges where parts meet
  or the surface turns), composed as SVG and turned into PNG by sharp (librsvg). Not the repository's
  2D canvas: the three-quarter view needs depth, which the 2D library has not.
- `build.ts <out>`: the whole gun, one script, `ROUND` picks each round's statements; `PLAIN` gives
  the plain build for the bake.
- `look.ts <build> <out> clay|pass`: materials, layers, decals, one unwrap and one 2048 map, the
  detail bake; sheets target | textured | clay with detail through the four views at the target's
  scale (2 px per mm); with `FINAL=1` the turntable, hero, close-ups and the `.glb`.
- `decals.json`: the decal layers (invented maker, model and warning text).
- `peek.ts <build> <out.png> <box mm> <az,el;...>`: a clay close-up for the short part rounds.

## 1. Design

NEMURA KINETIC NK-9 "STREETWIRE" (invented maker and name): a near-future street SMG, 9 x 19 mm,
open-bolt blowback with an exposed machined bolt, fed from a 50-round side-face drum, suppressed,
with an open-frame holographic sight and a fixed skeleton stock.

Coordinates: u along the gun toward the butt (0 at the handguard's front), v up (0 on the bore
axis), x across (+x the gun's left, the side the side view shows). Overall length 657 mm
(suppressor front u -184 to butt pad u 473), height 233 mm (sight top v 78 to drum bottom v -140),
width 44 mm (the drum).

| part | what it does | size (mm) | material, colour |
| ---- | ------------ | --------- | ---------------- |
| suppressor | baffle can threaded on the barrel; grip rings at the front, an accent ring at the rear, front cap faceted | dia 44, length 170 (u -184 to -14); collar dia 27 | graphite metal #3a3e45, steel collar, orange ring |
| barrel | 9 mm barrel seen through the handguard window | dia 14 to 110 | bright steel |
| handguard | polymer shell over the barrel: a slanted nose sunk 2.2 mm, a raised belt under v -11 that carries the orange stripe and the warning label, six slanted vents through the top, a long window onto the barrel | 121 x 49, 38 wide | bone #d6cfbd |
| receiver | metal body, rail on top | 146 x 32, 30 wide | graphite |
| side plate | layered bone shell over the receiver with a raised bezel round the bolt window (window through both sides: it is also the ejection port) | 126 x 28, 34 wide | bone |
| bolt | the exposed machined carrier: a turned body with rings every 7 mm and a lug block | dia 13, length 80 | bright steel |
| rail | top rail, slots 5 mm wide 2.5 mm deep at 10.5 mm pitch | 236 x 8, 21 wide | graphite |
| lower | magwell and trigger group housing | 218 x 36, 34 wide | dark polymer #1d2024 |
| trigger guard | a loop with a 3 mm round section | 70 x 29, 14 wide | dark polymer |
| trigger | | 10 x 17, 7 wide | orange #ff5418 |
| grip | full pistol grip for a large hand, 15 degrees back, finger bumps on the front, pillow section (22 mm at the edge, 32 in the middle), a sunk rubber panel with stipple | 97 deep, 64 long | dark polymer, rubber panel |
| feed tower and drum | 50 rounds of 9 x 19 (case 9.9, length 29.7) in two lanes; the face sunk 2 mm inside an orange bezel, a steel hub with an orange winding key, two grip grooves round it, a cyan round-count window | dia 94, 44 thick | graphite, orange bezel and key, cyan count |
| stock | skeleton stock, one piece with a triangular opening, a broad chamfered border; bone cheek riser; rubber butt pad; hinge block with an orange pin | 222 long, butt 106 tall; length of pull 335 from the trigger | dark polymer, bone, rubber |
| controls | charging handle (left, forward), selector (left, over the grip), round magazine release (behind the magwell) | | orange |
| holo sight | base on the rail, an open window frame with a glass pane and a cyan ring reticle, a spine bar to the rear emitter housing with a cyan status light | frame 38 x 42 at u 140 to 148; sight line 57 mm over the bore | graphite frame, bone housing, glass, cyan |

The three things that make it unique: the bolt carrier machined and exposed through a bezelled
window in a layered bone shell; the side-face drum with its sunk face, orange bezel and lit
round count; the open holo frame tied back to its emitter by a raking spine bar.

Target sheet: `C:\dev-overflow\claude-tmp\T1b\design\target.png` (top, side, front, three-quarter
at 2 px per mm), each view also alone as `target-<view>.png`.
