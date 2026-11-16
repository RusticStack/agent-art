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

| part | what it is, where it came from | size (mm) | material, colour |
| --- | --- | --- | --- |
| receiver | square steel tube and plate, welded; top and bottom plates stand proud of the sides; front lower corner raked, rear lower corner cut | 106 long, 29 tall, 26 wide | blue-grey enamel #4b5b5e, chipped to bright steel, rust in the corners |
| patch | plate offcut welded on the left over an old hole, four odd bolts (hex, socket, slot, plug), maker stamp `HOLLOW-9 / No 7` (invented) | 50 x 23 x 1.6 | raw steel, rust, weld beads |
| ejection port, charging slot | right side, the bolt handle (bent rod, black knurled knob) runs in the slot | port 20 x 9, slot 50 x 5 | bright steel rod, black knob |
| feed throat, latch | block under the pan where the rounds drop into the breech; a lever latch on its left | 38 long, 18 wide, 8 tall | enamel; raw steel latch |
| pan | olive film-reel tin, rolled bottom bead and lid rim, crowned lid with eight stamped ribs, raised hub, a brass winding key with a folded wing; two tiers of 20 rounds lying radially, bullets inward (inner ring r 22 holds 20 tips at 6.9 mm pitch, outer ring r 52 the case heads at 16.3 mm): 40 rounds; sits 6 mm down on a spindle over the throat | 112 across, 26 tall | olive #46502f paint, worn at the rim, stencil `40 RDS / 9MM` |
| barrel | steel tube, 9 mm bore | 110 long, 14 across | blackened steel |
| union | octagonal galvanised pipe union joining barrel and receiver | 26 across flats, 12 long | galvanised grey |
| shroud | perforated exhaust pipe over the barrel, 24 holes of 5 mm in four staggered rings | 66 long, 24 across | rust brown over grey |
| hose clamps | two worm-drive clamps holding the shroud, housing on top, screw across | 8 wide | stainless |
| collar, front post | collar with a pinch bolt, the bridge's front leg on it, copper wire wound where they meet | post 10 x 4 x 40 | blackened steel, copper |
| brake | hex coupling nut bored 11 mm, two ports a side, welded on with a bead | 24 across flats, 32 long | bare worn steel, burnt weld |
| bridge and sights | flat bar over the pan on two legs (the pan lifts 10 mm then slides off sideways), a washer as the rear aperture, a blade front sight; sight line 62 mm over the bore, 182 mm radius | bar 196 x 16 x 3.5 | blackened steel, zinc washer |
| grip | a reused tool handle raked 16 degrees, steel ferrule at the top, palm swell behind, finger flat in front, flared butt; black tape and red cloth wraps; a steel strap down its back; two hex bolts through it | 98 along, 30 wide, 36 deep | wood #7b5332 with grain, black tape, red cloth |
| guard, trigger | bent flat bar from the receiver to the grip; a curved trigger blade 60 mm from the grip's back at the finger | guard 10 x 4.5 | raw steel, bright trigger |
| rear | a large hex nut welded on as the end cap, the buffer bolt's head through it | 21 across flats | zinc, bright bolt |

Three things that make it unique: (1) the pan made from a film-reel tin with a clock-key winder,
lying on top of a pistol; (2) the bridge over the pan, carrying both sights and serving as a
handle, because the pan blocks the top; (3) the brake made from a hex coupling nut, in front of a
hose-clamped exhaust-pipe shroud.

Target sheet: `C:\dev-overflow\claude-tmp\T1a\design\target.png` (side, top, front,
three-quarter; drawn by `target.ts` with its own rasteriser and an SVG label overlay through sharp,
not with the repository's 2D library and not in the browser).
