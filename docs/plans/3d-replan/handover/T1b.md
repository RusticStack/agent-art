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

| part                | what it does                                                                                                                                                                                                | size (mm)                                                     | material, colour                                  |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------- |
| suppressor          | baffle can threaded on the barrel; grip rings at the front, an accent ring at the rear, front cap faceted                                                                                                   | dia 44, length 170 (u -184 to -14); collar dia 27             | graphite metal #3a3e45, steel collar, orange ring |
| barrel              | 9 mm barrel seen through the handguard window                                                                                                                                                               | dia 14 to 110                                                 | bright steel                                      |
| handguard           | polymer shell over the barrel: a slanted nose sunk 2.2 mm, a raised belt under v -11 that carries the orange stripe and the warning label, six slanted vents through the top, a long window onto the barrel | 121 x 49, 38 wide                                             | bone #d6cfbd                                      |
| receiver            | metal body, rail on top                                                                                                                                                                                     | 146 x 32, 30 wide                                             | graphite                                          |
| side plate          | layered bone shell over the receiver with a raised bezel round the bolt window (window through both sides: it is also the ejection port)                                                                    | 126 x 28, 34 wide                                             | bone                                              |
| bolt                | the exposed machined carrier: a turned body with rings every 7 mm and a lug block                                                                                                                           | dia 13, length 80                                             | bright steel                                      |
| rail                | top rail, slots 5 mm wide 2.5 mm deep at 10.5 mm pitch                                                                                                                                                      | 236 x 8, 21 wide                                              | graphite                                          |
| lower               | magwell and trigger group housing                                                                                                                                                                           | 218 x 36, 34 wide                                             | dark polymer #1d2024                              |
| trigger guard       | a loop with a 3 mm round section                                                                                                                                                                            | 70 x 29, 14 wide                                              | dark polymer                                      |
| trigger             |                                                                                                                                                                                                             | 10 x 17, 7 wide                                               | orange #ff5418                                    |
| grip                | full pistol grip for a large hand, 15 degrees back, finger bumps on the front, pillow section (22 mm at the edge, 32 in the middle), a sunk rubber panel with stipple                                       | 97 deep, 64 long                                              | dark polymer, rubber panel                        |
| feed tower and drum | 50 rounds of 9 x 19 (case 9.9, length 29.7) in two lanes; the face sunk 2 mm inside an orange bezel, a steel hub with an orange winding key, two grip grooves round it, a cyan round-count window           | dia 94, 44 thick                                              | graphite, orange bezel and key, cyan count        |
| stock               | skeleton stock, one piece with a triangular opening, a broad chamfered border; bone cheek riser; rubber butt pad; hinge block with an orange pin                                                            | 222 long, butt 106 tall; length of pull 335 from the trigger  | dark polymer, bone, rubber                        |
| controls            | charging handle (left, forward), selector (left, over the grip), round magazine release (behind the magwell)                                                                                                |                                                               | orange                                            |
| holo sight          | base on the rail, an open window frame with a glass pane and a cyan ring reticle, a spine bar to the rear emitter housing with a cyan status light                                                          | frame 38 x 42 at u 140 to 148; sight line 57 mm over the bore | graphite frame, bone housing, glass, cyan         |

The three things that make it unique: the bolt carrier machined and exposed through a bezelled
window in a layered bone shell; the side-face drum with its sunk face, orange bezel and lit
round count; the open holo frame tied back to its emitter by a raking spine bar.

Target sheet: `C:\dev-overflow\claude-tmp\T1b\design\target.png` (top, side, front, three-quarter
at 2 px per mm), each view also alone as `target-<view>.png`.

## 2. Statements per part

Every part is one statement in `build.ts`; the numbers live in `shape.ts`.

| part                  | statement                                                                                                                                                                                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| suppressor            | `turned` along the bore, 20 stations: front cap 12 facets (r3), grip rings as 8 alternating radius steps, accent ring segment `seg3`, rear collar; muzzle bore r 5.5 mm through the cap segment (r6)                                                                   |
| barrel                | `turned`, two stations                                                                                                                                                                                                                                                 |
| handguard             | `profile` left plane, 38 mm, `across` chamfer; zones `belt` (raised 0.8 mm under v -11) and `nose` (sunk 2.2 mm, chamfered edge) (r2); `swell` 30 to 38 mm toward the receiver (r5); window and six slanted vents as `cut`s with flat 0.1 m profiles (`windowCut`, r3) |
| receiver              | `profile`, 30 mm                                                                                                                                                                                                                                                       |
| side plate            | `profile`, 34 mm, zone `bezel` round the window raised 1 mm with a chamfered edge (r2); window `cut` through plate and receiver                                                                                                                                        |
| bolt                  | `turned` with rings every 7 mm (r3), lug block `profile`, unioned                                                                                                                                                                                                      |
| rail                  | `profile` with `ridges` across the top (slots)                                                                                                                                                                                                                         |
| lower, guard, trigger | `profile`s; guard as a `loop` with a round section                                                                                                                                                                                                                     |
| grip                  | `profile`, `across` pillow; zone `panel` sunk 1 mm (r2); knurl pattern layer on `grip:panel_*`                                                                                                                                                                         |
| drum                  | `turned` along x (44 mm) with two grooves (r3); `pocket` 2 mm into `drum:seg4.end_b`; bezel, hub and key as `turned` and `profile`                                                                                                                                     |
| feed tower            | `profile`                                                                                                                                                                                                                                                              |
| stock                 | `profile` with `loop` (the triangular hole) and a border chamfer (r2); `swell` 22 to 30 mm (r5); cheek, butt pad, hinge, pin                                                                                                                                           |
| controls              | `profile`s (charging handle, selector), `turned` (mag release)                                                                                                                                                                                                         |
| holo sight            | base, rear housing and spine as `profile`s; frame in the front plane with an inner opening; `glass` in `sight_frame:side_front`, 2 mm, inset 1 mm; the reticle and the status light are emissive decals                                                                |
| whole                 | `union` `gun` (weld 0.8 mm), then `finish` `fin`: chamfer 0.6 mm on the outer edges                                                                                                                                                                                    |

## 3. Rounds (compare over the picture, worst three each)

Sheets: `C:\dev-overflow\claude-tmp\T1b\sheets\r1` to `r4`, the clay peeks `peek-r3*.png` and
`peek-r5.png`, and the finals `final-r5\` and `final\`.

- r1, the first whole build. Worst: (1) the handguard and plate were flat slabs; the target's
  layered shells (raised belt, sunk nose, plate bezel) were missing; (2) the grip was plain where
  the target shows a sunk panel; (3) the drum face was flush with no bezel step.
  Fixed in r2 with zones, the grip panel, the stock border and the drum face pocket.
- r2. Worst: (1) the vents, stated as `ridges along` a named side, landed on the belt line and
  not on the top; (2) the bolt read as a plain rod; the target shows a machined carrier;
  (3) the windows were `opening`s: the build reported the bolt and barrel "buried" and the
  windows showed nothing.
  Fixed in r3: vents as six slanted cuts, a turned bolt with rings and lugs, windows as cuts
  through the plate and receiver.
- r3. Worst: (1) the suppressor was a smooth tube against the target's faceted cap and grip
  rings; (2) the drum sides were plain; (3) the ejection pocket was refused, because the window
  splits the right face.
  Fixed in r3/r4: a 12-facet cap, 8-facet rings, two drum grooves. The through window now serves
  as the port.
- r4 (texture pass). Worst: (1) decals on faces renamed by the facets and zones vanished;
  (2) `faces` lists put one copy of a decal on every face; (3) the plain bake build dropped the
  grip panel, which lost the stipple.
  Fixed: decals moved to the right face names, resolved to the nearest face, and `PLAIN` is now
  the union before the finish.
- r5. Worst: (1) the handguard read as thin as the receiver from the top; the target is fuller
  toward the receiver; (2) the stock read as a flat plate from the top; (3) the muzzle was a
  closed octagon.
  Fixed: handguard swell 30 to 38 mm and stock swell 22 to 30 mm in r5; muzzle bore in r6.
- r6, the final. The hero was reframed: a close box and a dark backdrop.
  Remaining differences are listed under "What is wrong".

## 4. Costs

- Triangles: detailed (finish, mesh 0.3 mm, 0.5 rad) 36,085; plain (the bake source and the
  `.glb`) 9,546. The suppressor takes 22,873 of the detailed count, because the finish strips
  its 8 and 12 facet rings.
- Maps: one set at 2048 x 2048: base colour, normal, metallic-roughness and emissive. That is
  2.94 texels per mm (0.34 mm a texel), 822 charts, 61 % coverage.
- `.glb`: 4.9 MB, 9,546 triangles, 2 materials (body and glass), 4 textures.
- Seconds:
  - build: first cold build 2.7 s; the finish 37 to 42 s cold, 10.7 s warm (r6);
  - surface 203.4 (unwrap 15.5, detail bake 88.7, layers and the rest);
  - sheets 6.8, turntable 1.7, hero 1.5, close-ups 5.3, glb 1.5;
  - look total 223.4.
- Finish: 1,265 edges asked, 1,082 done, 165 clamped, 183 refused; 141 of the refusals were
  because the library refused the size there.

## 5. Tool stops

- No `.glb` export in core3d. Could be stated, but at a cost: I used the released `src/glb.js`
  `writeGLB` and patched its NEAREST samplers to LINEAR by hand. Core3d needs its own exporter
  that writes the PBR maps it bakes.
- `ridges along` a named side landed on another side (the belt line). It could be stated with six
  cuts instead, at the cost of six statements and six flat tool profiles.
- `opening` through a shell does not expose the bodies inside it; the build reports them
  "buried". This can be stated with `cut` and a flat tool profile (`windowCut`), at the cost of
  one more body per window.
- A `pocket` is refused where a window splits the face. It truly cannot be stated on that face
  (the ejection pocket); dropped.
- A decal with `faces` places one copy per face, not one decal across the faces. It could be
  stated by resolving to the nearest face in the script, at the cost that a decal over a seam is
  clipped.
- Renamed faces after facets and zones (`seg4.flatN`, `panel_top#N`) silently drop decals that
  name the old face: a reply should say a decal found no face.
- The sheet `environment` does not set the backdrop: the views keep a blue backdrop, and only
  `look.backdrop` changes it.
- One 2048 map for a 657 mm gun gives 2.9 texels per mm. Text under 8 texels warns, and small
  labels ("S A", "9X19 AUTO") are soft. It could be stated with a second map set at a cost the
  brief caps at 2048.
- "lower" leaves a vertex 0.27 mm loose. Kept: it did not block a finish.

## 6. Result

Pictures: `C:\dev-overflow\claude-tmp\T1b\final\` (`hero.png`, cropped from `hero-full.png`;
`views.png`, `sheet.png`, `closeups.png`, `target.png`), the `.glb` `nk9_smg.glb` and its
maps `nk9_*.png`. The `.glb` was read back: glTF 2, 1 mesh, 2 primitives, 16,841 vertices,
4 images, LINEAR samplers, validateGLB ok.

What reads well: the silhouette and stance match the target in all four views. The colour
blocking reads: bone shells, graphite metal, orange accents, cyan lights. The machined bolt
shows through the bezelled window. The drum face (sunk face, orange bezel, steel hub with the
key, lit count, "50 RND") reads. The suppressor rings, the faceted cap and the bore read. The
stock has a rubber pad, hazard stripes and its labels.

What is wrong, worst first:

1. The grip and the stock are dark and plain beside the busy receiver. The grip stipple reads
   only in close-ups, and the grip has no colour block.
2. In the hero, the holo glass reads as a dark grey slab: the reticle shows only in the
   close-up and the front view.
3. Small decals are soft or clipped at 2.9 texels per mm. The "9" of "NK-9" is partly cut, and
   "S A" and "9X19 AUTO" are barely legible in the views.
4. The front row of `sheet.png` is tiny: the sheet keeps the 2 px per mm scale, so the front
   view is only 44 mm wide.
5. The vents and the rail are blocky: the top reads as a stack of slots, not shaped vents.
6. The handguard window shows a dark cavity; the barrel inside barely reads.

A second pass should first:

- give the grip a bone or orange insert and colour the stock spine;
- light the glass and the reticle more strongly (an emissive ring of larger size);
- use a second map set, or a trim sheet, for the labels.
