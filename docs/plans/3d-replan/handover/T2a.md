# T2a handover: second pass on the scrap-built pan pistol (use package)

Branch `wp/T2a-gun-pass-2` from `next/core3d`, `next/core3d` merged in (with P5.1). Nothing under
`src/` or `test/` changed. No library added. Outputs under `C:\dev-overflow\claude-tmp\T2a\`; the
deliverables in `final\`. An original design (T1a's); no reference pictures used.

Files in `handover/T2a/` (T1a's scripts copied and continued):

- `build.ts <out>`: the pistol as hard statements. New: the carved grip, wound wrap turns, rag knot
  and ends, strap screws, washers, the bent-channel receiver, more welds, a finer chord on the pan,
  shroud holes baked.
- `look.ts <build> <out> pass` (`FINAL=1`): surface, `paint.ts` pass, sheets with smooth shading,
  eight views, six close-ups, hero, the game glb (own writer), its first-person render, before |
  after against T1a's glb.
- `paint.ts`: the texture work the layer statements cannot state (list under "Stops").
- `peek.ts`: a quick clay sheet of a build, smooth shaded. `glbcheck.ts`: reads the glb with the
  toolset's `readGlb` and prints nodes, places and problems.
- `design.ts`, `target.ts`: unchanged copies (the target sheet is still T1a's).

## What changed per part

| part          | first pass                                                                             | second pass                                                                                                                                                                                                                                                                                                                                         |
| ------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| grip          | egg polygons lofted straight between stations (faceted); its larger depth lay in front | one `body` with `smooth: true` through 12 stations of a squared oval drawn as 12 arcs each: palm swell behind (19.4 mm), flatter finger side (exponent 2.9), thumb flat on the left (exponent up to 3.8 at t 0.3), waist, flared butt, bevel, flat end (end grain). Measured on the mesh: front 15.4, back 19.5, left 14.3, right 15.3 mm at t 0.42 |
| grip sections | (not noticed)                                                                          | a section on a spine in the yz plane has its x toward -X and its y toward the back: found by measuring the built mesh, sections turned to match                                                                                                                                                                                                     |
| tape          | one sleeve                                                                             | four turns, each a 7.5 mm sleeve on its own spine tilted 4 degrees (a helix), 6 mm pitch, each 0.22 mm prouder (overlap shows as a step), a tail strip lying on the left side with its end lifted                                                                                                                                                   |
| rag           | one sleeve                                                                             | three turns of thicker cloth tilted -5 degrees, a flattened knot on the left front, two flat ends hanging                                                                                                                                                                                                                                           |
| strap         | bar on 4 points                                                                        | bar on 8 points following the palm swell, two dome-head screws                                                                                                                                                                                                                                                                                      |
| grip bolts    | hex heads standing on the wraps                                                        | moved to bare wood (t 0.2, 0.6), seated on washers sunk 0.6 mm into the curve, nuts and threaded ends on the right                                                                                                                                                                                                                                  |
| receiver      | bordered slab, raised zones                                                            | `across: { section }`: a channel whose sides fold round the bottom on a 3 mm bend, a top plate 2.4 mm thick standing 0.6 mm over the sides; rear and front cuts with a jog; welds under the top plate both sides, along the bottom, where the throat meets the top (baked). 558 triangles (31,296 before)                                           |
| pan           | 1,526 triangles, facets in the rim outline                                             | chord 0.06 mm / 0.12 rad: 5,857 triangles; no facets in the rim in the close-ups                                                                                                                                                                                                                                                                    |
| shroud        | blind holes as geometry (18,702 charts, 1.86 texels per mm)                            | holes baked from the detailed build with a 1.4 mm cage (rays stay in the 1.5 mm wall), dark insides by a `baked: { detail: true }` mask; 1,647 charts                                                                                                                                                                                               |
| shading       | flat facets in every sheet and normals smoothed under 35 degrees in the glb            | sheets `shading: { angle: 40, border: 40, least: 40 }`; the glb's normals from `documentNormals` with the same numbers: smooth across 75,975 edges, hard across 10,554                                                                                                                                                                              |

Textures (layers, then `paint.ts`): wood rings round a pith line 34 mm behind the handle leaning 3
degrees (cathedral figure on the sides), warped, pores along the grain, three knots in the bare
wood, end grain and a check on the butt, the hand's oil darker and glossier on palm and finger
sides, the thumb flat polished, chips and dents to pale wood, dirt in the late wood, a grain relief
into the normal map; paint chips on the pan and receiver rims (red primer ring, bare steel core,
old ones rusted); rust by recess and concavity, orange to dark brown, pitted, with runs below 37
sources (patch bolts, top welds, end nut, clamp screws, union, collar); scratches along z; soot
round the brake's ports and muzzle stretched forward; heat tint straw to blue on the barrel past
the shroud; grease along the charging slot; frayed thread ends on the rag; stamp engraved and
readable (`HOLLOW-9 / No 7`, nothing clipped).

Texel density: one 2048 set is enough. Near-camera bodies (grip, wraps, receiver, patch, pan, strap,
bridge, rear post, end nut, handle, knob, throat) at factor 1.6: 4.77 texels per mm; the rest 2.98;
wire and two weld rings 0.6. 58 % coverage.

## Rounds (`C:\dev-overflow\claude-tmp\T2a\rounds\r1..r6`)

- r1 (build r2): worst: rust an orange camouflage over every metal face; wood rings drawn as even
  dark contour lines, too orange; white chip flecks all over the pan's flats. Also the glb 12.1 MB.
- r2: rust by recess and concavity, darker; chips on rims only, scratches fewer; base colour JPEG
  (9.8 MB). Worst: the brake clean and bright (soot dabs did not show); knots invisible; the rag
  knot a ball on a pin.
- r3 (build r3): soot as a paint pass stretched forward; knot as a flattened bun; tape tail longer.
  Worst: knots still invisible; grain low contrast; soot faint.
- r4: knots larger, rings wider and stronger, soot stronger, brake darker. Worst: knots lay under
  the tape and the rag; shroud holes read as flat dark dots; JPEG not read by `readGlb`.
- r5: knots moved to bare wood. Worst: as below.
- r6 (final): maps as RGB PNG (10.3 MB, `readGlb`: sound, no problems).

Still wrong in the final: the shroud holes are dark dots with no depth in the outline (baked, not
cut); the grain reads as wavy rings more than long straight grain on the narrow faces; a faint
vertical seam on the pan's side in the first-person picture (a chart border); the tape tail is
barely visible; from the brief's first-person camera (0.08 m over the grip) the pan blocks the
sight line, which sits 62 mm over the bore.

## The glb (`final\pan-pistol.glb`)

Own writer in `look.ts` (P5.1's `writeGlb` landed during this package; not used, see below).
58,091 triangles, 56,700 vertices, 10.27 MB, three 2048 RGB PNG maps (base colour,
occlusion-roughness-metallic, normal), one material. Root `pan_pistol` with nodes `body`, `pan`
(pivot on the spindle), `bolt_handle` (pivot at the rod's root in the slot), `trigger` (pivot at its
top), empties `muzzle` [0, 0.0532, -0.2212] m and `eject` [0.0135, 0.0582, -0.0582] m. Origin at
the grip 40 % down its spine (where the hand holds), -Z forward along the barrel, +Y up, metres
(the model turned half round about Y). Normals smooth from the document (hard past 40 degrees),
tangents from the UVs. No glass and no glow on this gun, so no glass material and no emissive map.
Loaded back by the studio (`glb-loaded.png`, `first-person.png`) and by `readGlb` (`glbcheck.ts`:
sound, nodes as stated, muzzle on -Z).

What P5.1's `writeGlb` lacked for this use: flat normals only (the brief asks for smooth), the
toolset's axes only (+Z front, origin at the box centre: no origin at the grip or -Z forward), no
empty nodes, pivots at each body's box centre. `readGlb` takes PNG only (a JPEG base colour,
valid glTF, was reported as a problem). The baked normal map was baked against flat facets; on the
smoothed bodies no faceting came back through the map in the first-person and glb views (the
plain and detailed builds share their tessellation except at the baked welds, ribs and holes).

## Costs (final)

- Build r3: detailed 80,145 triangles, plain 58,091; 109 / 71 statements; from the store 16.3 s +
  2.3 s (cold first build 56.5 s). Finish: 985 edges asked, 688 done, 297 refused.
- Surface: unwrap 9.7 s, bake 100 s, detail bake 114 s (first time 260 s; 26 s from the store);
  paint pass 3.3 s; sheets 8.7 s; close-ups 19.9 s; glb 5.5 s; a look round from the store 76 s.
- Store use 0.71 GB under `C:\dev-overflow\claude-tmp\T2a\` (surface and build stores, rounds).

## Stops (call, reply, what was wanted, what was done)

1. Wood grain with knots, end grain, oil where held: the `pattern` layer has stripes (regular),
   camo, ribs, weave, knurl; no noise-warped rings, no knot, no field by a body's own axis. Wanted
   `{ kind: "pattern", pattern: { type: "wood", pith: [...], ring_mm, knots: [...] } }`. Done in
   `paint.ts` on the bake's texel positions.
2. Rust runs and pitting: masks have occlusion, curvature, height, band, near; no gravity streak
   below a point, no pits. Wanted a `runs` mask term from points with a length. Done in `paint.ts`.
3. Paint chips with a primer ring and bare core: no noise term in masks, so a chip pattern cannot
   be cut out of a curvature mask. Done in `paint.ts`.
4. Soot: four `paint` dabs of 9 to 13 mm touched about 4,900 texels each but did not show on the
   bright brake at the studio's light. Done in `paint.ts`, stretched forward.
5. Directional scratches: `wear.scuffs` follow edges only. Done in `paint.ts`.
6. Body section frame on a spine: x runs to -X and y to the back for a spine in the yz plane; the
   reply does not say it (it says it only for `along: "x" | "y" | "z"`). Cost a measuring script.
7. `writeGlb` and `readGlb` as above. Own writer kept.
8. The unwrap's per-region density works (`regions: [{ body, factor }]`), but needs bodies named
   by hand; a "seen from" weighting (behind and above) would state it in one line.

## Deliverables

`C:\dev-overflow\claude-tmp\T2a\final\`: `pan-pistol.glb`, `hero.png`, `views.png`, `closeups.png`
(handle first), `first-person.png`, `before-after.png`, and `glb-loaded.png`, `sheet.png`,
`closeups-before.png`.
