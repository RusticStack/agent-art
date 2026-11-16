# T1a handover: a new scrap-built 9 mm pan pistol, designed and built with the 3D toolset

Branch `wp/T1a-new-gun` from `next/core3d`. A use package: nothing under `src/` or `test/`
changed. No library added. Outputs under `C:\dev-overflow\claude-tmp\T1a\` (not private: an
original design, no reference pictures used).

Files in `handover/T1a/`:

- `design.ts`: the design in numbers (millimetres, world axes): every part as a primitive (side
  outline extruded, turned profile, swept section, ellipse loft) and the small marks (bolt heads,
  holes, ports). One source for the target drawing and the build.
- `target.ts <out>`: the target sheet. The primitives are drawn by a small depth-buffered
  rasteriser of its own (flat shading by one key light, ink lines where parts meet, light lines
  where facets meet), labelled through an SVG overlay rendered by sharp (librsvg). No browser, no
  3D library. Four views at 2.6 px per mm, the studio's own view conventions (side = `left`, top,
  front, three-quarter = `front_left`, orthographic).
- `build.ts <out>`: the whole pistol as hard statements, one union, one finish; `PART=` builds one
  group alone (rx, pan, front, top, grip) in about a second; writes the detailed and the plain
  build (shallow detail dropped by `plainDoc`, list in `detail.json`).
- `look.ts <build> <out> clay|pass`: the sheets through the target's four views (the target
  picture is each sheet's reference, at its scale and origin, so target and model line up pixel
  for pixel), the surface (materials, wear layers, decals, the detail bake), turntable; with
  `FINAL=1` the hero, the close-ups and the glb (own minimal writer, read back by the studio).

## 1. Design (one page)

A pistol a workshop could make from what lies around: a square-tube receiver, a barrel in a
perforated exhaust pipe, a coupling nut for a brake, a film-reel tin turned into a pan magazine, a
tool handle for a grip. Fires ordinary 9 x 19 mm (29.7 mm long, case 9.9 mm). Overall 270 mm long
(brake to buffer bolt), 175 mm tall (grip butt to rear sight), 112 mm wide at the pan. Axes: x left,
y up, z to the muzzle; bore on x = 0, y = 0; breech face at z = 0.

| part                         | what it is, where it came from                                                                                                                                                                                                                                                                                                                         | size (mm)                  | material, colour                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- | ---------------------------------------------------------------------- |
| receiver                     | square steel tube and plate, welded; top and bottom plates stand proud of the sides; front lower corner raked, rear lower corner cut                                                                                                                                                                                                                   | 106 long, 29 tall, 26 wide | blue-grey enamel #4b5b5e, chipped to bright steel, rust in the corners |
| patch                        | plate offcut welded on the left over an old hole, four odd bolts (hex, socket, slot, plug), maker stamp `HOLLOW-9 / No 7` (invented)                                                                                                                                                                                                                   | 50 x 23 x 1.6              | raw steel, rust, weld beads                                            |
| ejection port, charging slot | right side, the bolt handle (bent rod, black knurled knob) runs in the slot                                                                                                                                                                                                                                                                            | port 20 x 9, slot 50 x 5   | bright steel rod, black knob                                           |
| feed throat, latch           | block under the pan where the rounds drop into the breech; a lever latch on its left                                                                                                                                                                                                                                                                   | 38 long, 18 wide, 8 tall   | enamel; raw steel latch                                                |
| pan                          | olive film-reel tin, rolled bottom bead and lid rim, crowned lid with eight stamped ribs, raised hub, a brass winding key with a folded wing; two tiers of 20 rounds lying radially, bullets inward (inner ring r 22 holds 20 tips at 6.9 mm pitch, outer ring r 52 the case heads at 16.3 mm): 40 rounds; sits 6 mm down on a spindle over the throat | 112 across, 26 tall        | olive #46502f paint, worn at the rim, stencil `40 RDS / 9MM`           |
| barrel                       | steel tube, 9 mm bore                                                                                                                                                                                                                                                                                                                                  | 110 long, 14 across        | blackened steel                                                        |
| union                        | octagonal galvanised pipe union joining barrel and receiver                                                                                                                                                                                                                                                                                            | 26 across flats, 12 long   | galvanised grey                                                        |
| shroud                       | perforated exhaust pipe over the barrel, 24 holes of 5 mm in four staggered rings                                                                                                                                                                                                                                                                      | 66 long, 24 across         | rust brown over grey                                                   |
| hose clamps                  | two worm-drive clamps holding the shroud, housing on top, screw across                                                                                                                                                                                                                                                                                 | 8 wide                     | stainless                                                              |
| collar, front post           | collar with a pinch bolt, the bridge's front leg on it, copper wire wound where they meet                                                                                                                                                                                                                                                              | post 10 x 4 x 40           | blackened steel, copper                                                |
| brake                        | hex coupling nut bored 11 mm, two ports a side, welded on with a bead                                                                                                                                                                                                                                                                                  | 24 across flats, 32 long   | bare worn steel, burnt weld                                            |
| bridge and sights            | flat bar over the pan on two legs (the pan lifts 10 mm then slides off sideways), a washer as the rear aperture, a blade front sight; sight line 62 mm over the bore, 182 mm radius                                                                                                                                                                    | bar 196 x 16 x 3.5         | blackened steel, zinc washer                                           |
| grip                         | a reused tool handle raked 16 degrees, steel ferrule at the top, palm swell behind, finger flat in front, flared butt; black tape and red cloth wraps; a steel strap down its back; two hex bolts through it                                                                                                                                           | 98 along, 30 wide, 36 deep | wood #7b5332 with grain, black tape, red cloth                         |
| guard, trigger               | bent flat bar from the receiver to the grip; a curved trigger blade 60 mm from the grip's back at the finger                                                                                                                                                                                                                                           | guard 10 x 4.5             | raw steel, bright trigger                                              |
| rear                         | a large hex nut welded on as the end cap, the buffer bolt's head through it                                                                                                                                                                                                                                                                            | 21 across flats            | zinc, bright bolt                                                      |

Three things that make it unique: (1) the pan made from a film-reel tin with a clock-key winder,
lying on top of a pistol; (2) the bridge over the pan, carrying both sights and serving as a
handle, because the pan blocks the top; (3) the brake made from a hex coupling nut, in front of a
hose-clamped exhaust-pipe shroud.

Target sheet: `C:\dev-overflow\claude-tmp\T1a\design\target.png` (side, top, front,
three-quarter; drawn by `target.ts` with its own rasteriser and an SVG label overlay through sharp,
not with the repository's 2D library and not in the browser).

## 2. Statements per part (`build.ts`)

| part                         | statements                                                                                                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| receiver                     | `profile` (side outline, 26 wide, border), zones: top plate raised 0.8 mm, bottom 0.6 mm, chamfered edges; `pocket` ejection port and charging slot on the right; `finish` on the whole |
| patch                        | `profile` 1.6 mm plate; four `fastener` (hex, socket, slot, plug, seat boss); weld bead `bar` round its edge; stamp decal                                                               |
| throat, latch                | `profile` block, `profile` lever, `fastener` pivot                                                                                                                                      |
| pan                          | `revolve` of the tin section (rolled bead, lid rim, crowned lid, hub); eight lid ribs as `bar` (baked); key `turned` stem + `body` wing; stencil decal                                  |
| barrel, union, collar, brake | `turned` with stations, bore, facet segments (octagon union, hex brake), chamfered ends; brake ports `cut` by `profile` cutters; weld beads `revolve`                                   |
| shroud                       | `turned` tube with bore 21; 24 round `pocket` 5 mm, blind 2.5 mm into the 1.5 mm wall (round 7), mesh rule 0.3 mm / 0.5 rad                                                             |
| hose clamps                  | `turned` band + `profile` housing + `turned` screw, per clamp                                                                                                                           |
| bridge, posts, sights        | `profile` flat bar, `bar` legs, `turned` washer aperture, `profile` blade; copper wire `bar` helix (mesh rule 0.4 mm / 0.9 rad)                                                         |
| grip                         | `body` along a raked spine with egg sections (palm swell, finger flat, flared butt); `body` ferrule; tape and cloth wraps as thin `body` sleeves; strap `bar`; two hex `fastener`       |
| guard, trigger               | `bar` rect section along a bent path; trigger `profile` blade                                                                                                                           |
| rear                         | `turned` hex end nut, `fastener` buffer bolt                                                                                                                                            |
| bolt handle                  | `bar` bent rod, `turned` knob (knurl as pattern layer)                                                                                                                                  |
| whole                        | one `union` (weld 0.8 mm), one `finish` (chamfer outer edges, clamp)                                                                                                                    |

Detail kept out of the plain build by `plainDoc` (list in `detail.json`): weld and rolled beads,
lid ribs, wrap edges; baked into the normal map for the plain mesh.

## 3. Rounds (target | textured | clay, same four views, `rounds\r1..r7\sheet.png`)

- r1, first assembly: 17,150 triangles, no finish; clay lined up with the target in all four
  views. Worst: rust drawn as camouflage checks; pan pale and flat; wood grain as wide bands.
- r2: receiver zones, egg-section grip, ferrule, detail bake, finish. 45,605 / 42,279 triangles.
  Worst: rust band on the pan under the bridge; grain checkered; colours too light.
- r3: weld bead at the union, colours darker, grain as thin stripes. 46,889 / 43,569. Worst:
  shroud holes square (the shroud reads as a cage of bars); pan rust band still; brake too bright.
- r4 (look only): pan out of rust, olive and dark steel deepened. Worst: shroud cage; grain still
  regular lines; pan flat under the bench light.
- r5: shroud holes as 24 round through `pocket`. Holes right, but through holes cut both walls:
  the unwrap split into 41,561 charts at 1.1 texels per mm and the glb grew to 95,747 triangles.
- r6: the holes blind and baked: the bake through a 1.5 mm wall met the bore and drew streaks, no
  holes; texel density back to 3.45 per mm.
- r7 (final): holes blind, kept as geometry. 70,219 detailed / 66,899 plain triangles, 18,702
  charts, 1.86 texels per mm. Worst left: shroud texture density low (holes cost charts); grain
  still regular lines; the grip back strap and wraps read as stuck on.

## 4. Costs (final round r7)

- Build: detailed 70,219 triangles (receiver 31,296, shroud 16,122, wire 6,190), plain 66,899;
  89 statements detailed, 78 plain; 12.2 s from the store (cold whole build 21.7 to 29.7 s).
- Finish: 1,148 edges asked, 799 done, 221 clamped, 349 refused.
- Surface: 20 materials, 13 layers, one 2048 map each (base colour, ORM, normal); bake 35.9 s;
  surface 246.4 s; sheets 6.2 s, turntable 2.9 s, hero 1.8 s, glb 1.1 s; look total 269.6 s.
- glb: `pan-pistol.glb` 66,899 triangles, 115,013 vertices, three 2048 maps, 8.9 MB; read back by
  the studio (`glb-loaded.png`).
- Total wall time of the seven rounds' runs: about 26 minutes of builds and looks.

## 5. Tool stops

1. No glb export in core3d. Could be stated, costly because the export writer had to be written
   in `look.ts` (corner split, crease normals, PNG maps).
2. `closeSeams` in `src/core3d/hard/mesh-bodies.ts` overflows the stack (`tris.push(...keep)`) once
   mesh rules make large arrays. Could be stated, costly because every run needs
   `node --stack-size=50000`.
3. `windows` with `ends: "round"` cuts square openings and gives no reply. Could be stated, costly
   because 24 separate `pocket` statements stand in for one.
4. Through holes in a thin tube split the unwrap into tens of thousands of charts; blind holes in
   a thin wall cannot be baked (the cage meets the bore). Could be stated, costly because the
   holes stay geometry and halve the texel density.
5. `union` reports the lid ribs "buried" though they show. Truly cannot be stated by me: false
   report, only noted.
6. Stamp decal clipped 2 % on the patch, and lettering lightened unless `contrast: "keep"`. Could be
   stated, costly because the text had to be placed and coloured by trial.
7. Finish refused 349 edges (264 size refused by the library). Truly cannot be stated: the
   library's limit.
8. Mesh rules do not reduce the receiver (finish and union faces dominate, 31,296 triangles). Truly
   cannot be stated from a use package.

## 6. Deliverables

`C:\dev-overflow\claude-tmp\T1a\final\`: `hero.png`, `views.png`, `sheet.png`, `closeups.png`,
`pan-pistol.glb`, `glb-loaded.png`; target `C:\dev-overflow\claude-tmp\T1a\design\target.png`.
The hero is drawn on the studio's plain blue backdrop: the `dark-room` environment changed the
light, not the background.

## 7. A second pass should first

1. Fix `windows` round ends (or give `pocket` a pattern) so perforations are one statement and
   bake as dimples over a solid inner skin instead of geometry.
2. Unwrap: weight charts by visible area so a perforated tube does not halve the whole map.
3. Grain: a noise-warped stripe pattern; the stated stripes stay too regular.
4. Grip wraps and strap as `zones` raised on the grip body, not separate sleeves.
5. Export glb in core3d (`art_export3d`) and fix the `closeSeams` stack overflow.
