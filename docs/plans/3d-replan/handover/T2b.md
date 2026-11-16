# T2b handover: the street SMG (NK-9), second pass for a small first-person game

Branch `wp/T2b-gun-pass-2` from `next/core3d` (merged again before the report). A use package:
nothing under `src/` or `test/` changed. No library added. Outputs: `C:\dev-overflow\claude-tmp\T2b\`
(builds `m\r1` to `m\r5`, sheets per round `sheets\r1` to `sheets\r5`, `final\`). The first pass's
outputs in `C:\dev-overflow\claude-tmp\T1b\` were only read. During the pass the owner gave three
pictures of his own (a moulded drum magazine, a compact open reflex sight seen from the side and
through its glass); they were looked at for kind and proportion only. The design stays our own:
invented maker marks (NK, Nemura Kinetic, Streetwire), no other maker's shape or lettering.

## Files in `handover/T2b/`

- `shape.ts`, `design.ts`, `peek.ts`, `decals.json`: from T1b. Changed: the old sight's emitter
  housing lowered (only the pre-r3 path uses it); decals moved to the new face names, the small ones
  raised to 3 to 3.2 mm, a moulded "NK" mark on the grip, a broken ring and a centre dot as the
  reticle, the drum's count and capacity marks on its new face.
- `soft.ts` (new): the soft bodies stated as cross-sections (rails bodies of a craft) in their own
  frames and moved into the gun's frame: the grip and the cheek rest.
- `build.ts <out>`: T1b's build with `R2` (the second pass's rounds 1 to 4; the final is `R2=4`).
  Writes `high/` and `plain/`; the soft bodies are concatenated after the hard ones into both
  (`softFrom` in the JSON).
- `look.ts <build> <out> clay|pass`: two map sets, corner normals, the layers; with `FINAL=1` the
  views, hero, close-ups, the `.glb`, the load-back, the first-person picture and before | after.
- `glb.ts` (new): the game `.glb` writer and its load-back check.

## What changed, per part

- Grip: one soft body from cross-sections every 3 mm (s -3 to 99 mm along the grip's axis): four
  finger grooves on the front strap, a palm swell (2.4 mm), a beavertail, a thumb shelf on the left,
  a flared base. Painted three ways from its rails: slate polymer sides, a bone backstrap, a rubber
  front strap. A stipple panel sunk 0.7 mm into each side (its own faces, a knurl baked into the
  normal map), a raised moulded "NK" on the bone heel.
- Stock: the underside and its opening swept (arcs, not straight bars), slate with an orange inner
  border, a fine tone mottle; a soft cheek rest (bone, from cross-sections, orange foot line) with the
  maker's name; a rubber butt pad with 13 cut ribs and a pad grain.
- Drum (owner, twice): r2 turned its axis along the barrel; the owner then showed a moulded drum and
  it went back across the gun in r4 as a moulded polymer drum: both faces sunk 3 mm inside a raised
  rim, eight radial ribs standing in each face, a hub with a steel pin, six lugs round the rim (none
  under the feed), an orange winding key on the left face, a lit round counter and "50" on it.
- Sight (owner, twice): r3 replaced T1b's open frame with an enclosed hooded sight; the owner found
  it far too big and asked for a compact open reflex sight usable as a real sight in the game. r4:
  a low clamp (52 x 24 mm), a short electronics housing at the rear (28 x 24 x 10.5 mm), one thin
  arched hoop 5 mm deep at the front holding a glass 23 x 25 mm, open at the sides; windage cap on
  the right, battery cap on the left, clamp knob, status light. Its top is 66 mm over the bore line
  (r3: 92). The reticle (13 mm broken ring, 2.6 mm dot, lit red) sits on the glass on the sight
  line, 97 mm over the grip.
- Suppressor, barrel, round parts: one smooth body each (corner normals by groups under 40 degrees,
  stated edges hard), finer meshes for round bodies (0.15 mm, 0.14 rad), the suppressor 0.2 mm,
  0.2 rad.
- Surface: satin polymer grain on all polymer, anodised machining lines on the metal, bare steel on
  edges and round the ejection window, a soot fade at the suppressor's front, handling polish at the
  controls and finger smudges on the receiver side, a large soft tone mottle on the bone and slate
  shells, knurled turret and stipple patterns, sharp decals (engraved serial, raised screws).

## Rounds (worst three faults each, fixed in the next)

1. r1: the glb was 16.95 MB (over 12); the first-person picture crashed (it was given the glb
   without positions); the carbon at the suppressor read as marble blotches. Fixed in r2: palette
   PNGs at deflate 9, a coarser bolt mesh, the glb read through `studio.readMesh`, one smooth soot
   fade.
2. r2: at the brief's camera (0.08 m over the grip) the cheek rest fills the view; the open sight
   read weakly (the owner asked for a better one); the drum's metal front face read as a mirror disc
   and the hero was small. Fixed in r3: a second first-person panel with the eye on the sight line,
   the enclosed sight, a slate drum face, the hero cut from its tile.
3. r3: the reticle in the glb read at a quarter strength (a blended material's alpha fades its
   emissive too); the two tone-mottle layers were lost (a query naming body and name together
   matches neither); map set A at 3.78 texels per mm (under 4). Owner: the sight far too big, the
   drum still wrong. Fixed in r4: the glass gets its own map with an alpha channel (the reticle
   texels opaque and lit); the mottle stated by names; the stock frame moved to set B (A 4.57); the
   compact sight and the moulded drum.
4. r4: small glass pieces stood out of the hoop's top corners (the glass operation fills an arched
   window's shoulders square); the glass map was a crop of the atlas, 1864 x 385 px, because the
   pane's edge strips lie far apart there (glb 11.98 MB, at the cap); the sight's "NK" mark was
   hidden behind the battery cap. Fixed in r5: the window stated as a 16-sided arch and glass
   triangles outside it dropped at load; the glass map a 512 x 568 px front projection of the pane;
   the mark moved in front of the battery.
5. r5 (the first final): the glass map sampled only the pane's rear face, but the reticle decal
   lands on the face its point is on (the front), so the glb lost the reticle; the drum's "50" and
   counter clipped 3 % and 2 % against the ribs. Fixed in the final: both faces sampled, brighter
   emissive wins; the two drum marks smaller (they still clip 3 %: the ribs stand close).

## Costs

| round | plain triangles | detailed | set A texels/mm | set B texels/mm | glb MB | seconds (surface A + B, total) |
| ----- | --------------- | -------- | --------------- | --------------- | ------ | ------------------------------ |
| r1    | 27 682          | 97 882   | 3.92            | 4.55            | 16.95  | 239 + 223                      |
| r2    | 23 752          | 86 304   | 3.92            | 4.47            | 12.45  | 228 + 175, 473                 |
| r3    | 25 106          | 93 874   | 3.78            | 4.47            | 10.51  | 264 + 188, 511                 |
| r4    | 23 770          | 92 550   | 4.57            | 3.91            | 11.98  | 272 + 211, 544                 |
| r5    | 23 774          | 92 422   | 4.56            | 3.91            | 11.57  | 280 + 222, 562                 |

Final (`final\`, the r5 geometry with the fixed glass map): 23 774 plain triangles, 92 422 detailed, set A 4.56 and set B 3.91 texels per mm, glb 11.66 MB (maps 8.58 MB), 58 120 vertices; 116 s with the surfaces from the cache (562 s cold).

Maps: two sets of 2048 px (base colour, occlusion-roughness-metallic, normal, emissive), every map a
256-colour palette PNG (the normal map undithered), plus the glass's own 512 x 568 px base colour
with alpha and emissive. Set A (receiver, plate, rail, bolt, controls, grip, cheek, the sight; what
the player sees) is over 4 texels per mm; set B (suppressor, barrel, handguard, drum, stock frame,
pad) is 3.91, under the 4 asked for "near parts": it holds no part near the first-person eye.
Building the geometry takes 18 to 22 s per round.

## The glb

- File `final\nk9_smg.glb`. Origin at the grip (the web of the hand under the beavertail, gun frame
  u 190, v -47 mm), -Z forward along the barrel, +Y up, +X the gun's right, metres.
- Nodes: root `nk9_smg`; `body`; `drum` (pivot at the drum's centre), `bolt`, `trigger` (pivot at
  its pin), `sight_glass` (pivot at the pane's centre); empties `muzzle` (the suppressor's front,
  z -0.374 m) and `eject` (the ejection window, x +0.017 m).
- Materials: per map set an opaque one and a glass one (alpha blended, double sided); the used glass
  material has its own base colour with alpha 0.2 on the plain pane and 1 on the reticle, and an
  emissive map at strength 3 (`KHR_materials_emissive_strength`). Emissive maps where there is glow
  (the status light, the drum counter, the reticle).
- Normals per corner, smooth by groups under 40 degrees (75 on the soft bodies), stated edges hard;
  tangents from the bake's own UV frame (`uvAxes` and `tangentFrame`) built round the smooth
  normal, so the baked normal map reads relative to the smoothed surface. The first-person and
  before | after pictures are rendered from the file as read back, and show no facet lines on the
  smoothed bodies.
- Loaded back with `readGlb` (sound, no structural problems) and `validateGLB` (no errors, no
  warnings); the check reads the node names, the box and the axes (muzzle at -Z, eject at +X).
- Why our own writer: the toolset's `writeGlb` (P5.1) writes flat facet normals only, node origins at
  each body's box centre and the front along +Z, with no empties and no pivots. The game needs the
  origin at the grip, -Z forward, pivots for the moving parts, the two empties and smooth normals.
  Post-processing its file would have meant rewriting every vertex and node anyway.

## Stops and limits met

- A round across edge over an arched outline makes a free-form face, and a part with one is meshed at
  half the angle everywhere (P4.13): r3's first build doubled every body's triangles. The hoop has
  no across edge; a chamfer there was refused at the arc's ends. A short slanted side under a round
  across edge did the same in r4 (the sight housing): removed.
- The glass operation squares an arched window's shoulders: pieces of glass outside the hoop. The
  window is now a polygon, and glass triangles outside it are dropped when the look loads the mesh.
- A pocket's `circle` is a diameter (r4's first drum faces were half size).
- Turret segments take one entry per segment (a three-entry list for two segments was refused).
- The craft mesh carries no soft edges into the hard pipeline; the soft bodies get their smooth
  normals from the 75-degree grouping.
- The brief's first-person camera (0.08 m over the grip) looks straight into the cheek rest, 4 mm
  under it; the picture keeps that panel and adds the eye on the sight line (0.097 m).
- Faults left: set B at 3.91 texels per mm; d_stock_haz clips 2 %, the drum's "50" and counter 3 %; a bright spot shows in the
  receiver window behind the bolt in the dark-room hero; the hoop is a plain profile (no chamfer).
