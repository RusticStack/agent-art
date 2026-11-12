# W3 gaps, ops and handover

## HANDOVER W3d (read first; branch wp/W3d-volume-tools from wp/W3c-blueprint-tools, wp/V3c-target-look merged)

Tools only (no target recreation). Tests: test/w3d-volume.test.js (neutral shapes). Help: art_help 3d section
blueprint (VOLUMES, PLACEMENT, decals, wear, material library, from_image) and the materials topic.
Done, closing the W3c gap list:
- A. Shaped cross-sections (gap 1): path `profile` (presets chamfer, chamfer_top, chamfer_bottom, wedge, crowned,
  hex, octagon, d; per-edge sizes top / bottom / front / back as m or {w, h, n}; per-face d0 / d1 overrides or
  false; explicit stations [[f, inset]]), `taper:[s_back, s_front]`, `intersect:"top"|"front"` (same id in that
  view trims the part by the robust boolean; that path needs no depth and is not built on its own). Built as part
  type bp_shape (src/model/bpshapemesh.js; profile maths and blueprint side in src/model/bpshape.js): station loops
  with edge-wise insets lofted and capped, closed, flat facets (shade:"smooth" for sleek). Plain paths unchanged.
- B. Placement (gaps 5, 6): `on:"<host>"` + side "+"|"-"|"both" + proud / sunk on the host's actual face (slab,
  steps, profile, taper, revolve); stamp instances take on / side / sunk (whole stamp moved, layering kept);
  cut `through_to:"<inner id>"` (window down to that part's face, not cutting it), pocket + through_to.
  Cuts and pockets now leave the cut part's colour on their walls (darker with cavity wear), not default grey.
- D. Wear by form (gap 4): material role keys edges / cavity / streaks (src/model/wearform.js: faces classified by
  convex / concave creases, scale free; plate, bp_shape and revolve parts). Shared material library
  src/model/matlib.js (painted_metal, bare_metal, polymer, rubber, glass, emissive, anodised; libMaterial,
  libPart for other packages); blueprint material:"bare_metal" or role {lib, ..overrides}.
- C. Decals (gaps 3, 7): on revolved / profiled / tapered hosts a decal is a grid projected along the view axis
  (relief heights, lifted by the chord sag); linework {atlas:true} packs every decal of a view into one
  power-of-two texture (one material; separate glow atlas), one part per moving group.
- E. from_image (gap 2): box:[x0,y0,x1,y1] + seed:[x,y] px + tolerance + edge: backdrop fitted as a quadratic
  colour field outside the box (vignettes and gradients), Sobel edges, seed component, pinholes filled, real holes
  kept (src/model/bptrace.js). Every trace returns reliable / solid / border / contrast; an unreliable box / seed
  trace is not stored (force:true stores it) and the reply says perspective photos are out of scope.
- F. art_fp sweep with a blueprint-built shaped handheld via the documented wrapper: works (grip anchored on one
  pixel in every cell). What broke: the help showed sockets as bare names; fixed the help ({grip:{at:[..]}}) and the
  socket error now gives the fix (src/modelrig.js, one line).
Cannot do / remaining gaps (next tool round):
1. A part on a sloped face sits flat at the deepest point under it (not tilted to the slope).
2. Profile insets are per edge direction of the drawing; a part whose top edge is curved gets a uniform-direction
   chamfer, not one normal to the local edge on strongly curved outlines; big insets on narrow outlines are eased
   (the reply notes it).
3. intersect uses the robust boolean (crisp, exact) but costs time on parts with many points; taper is linear only.
4. Decals project along the view axis only: no wrap past the silhouette (bands round a tube need two decals or
   the other view); no decals across several parts in one piece.
5. Cavity wear is per face (a whole pocket floor darkens), not a gradient toward the corner; true AO stays the
   preview ao / export bake_ao option. Booleans after the build (cut paths) are not classified by form wear;
   their walls take a darker tone of the cut part instead.
6. from_image still traces silhouettes only (no inner edges as geometry); perspective photos are out of scope.

## HANDOVER W3c (read first; branch wp/W3c-blueprint-tools, merged next/3d and wp/V3c-target-look)

Done (tools only, general, tested in test/w3c-stamps.test.js, help in art_help 3d section blueprint, format in
the spec under "W3c additions"):
- Stamps: blueprint.stamps (user stamps, "$param" expressions, d0 / d1), instances (at, rot, scale, mirror,
  params, id_prefix, depth, material, layer, both, group, shade), repeat {n, step} | {along, n, orient}, and a
  built-in library of 14 (bolt, vent, grille, rail, ribs, knurl, panel, hinge, cable, label, readout, ring,
  spring, truss): src/model/stamps.js, expanded at the top of normBlueprint(). All produce geometry.
- Geometry: revolve paths (true round parts and bores, chamfered profile, smooth with crease 50 or flat),
  round = a real rounded rim (plate rim_segments), gap (seams), steps (raised plate steps), pocket (recess
  with floor material); groups shared across views in one build_layers call.
- Decals: op "decal" (fill, hazard pattern, stroke-font text, both faces read correctly, 6000 px/m, linear
  filtered): src/model/bpdecal.js, part type bp_decal. Material wear (role wear 0..1): smudged faces, worn
  bevels (plate wear).
- from_image for photos: crop, flip, backdrop, select dark|light + threshold, keep, fill_holes_px, bands.
- First person: documented wrapper (model part turned 180 degrees, grip at the origin). Not run through
  art_fp sweep in this package.
- Ops board: w3c-ops.mjs (every stamp). Kestrel pistol (original, ops test): w3c-pistol.mjs, 122 expanded
  paths from 22 stamp instances + plain paths, 25.7k triangles, 3 build calls, request 11,130 chars
  (blueprint 10,975 with stamps vs 38,604 as plain paths: 3.5x smaller), replies 1,053 chars.
- Tool list growth: 0 (cap stays 46035 from V3c).

NOT done (owner changed the test asset twice late in the package): the fidelity benchmark of the green LMG in
low-poly-reference\csr22-lmg-green-lowpoly.jpg. Only a first trace was run (files under
C:\dev-overflow\claude-tmp\w3c\benchmark\, never commit). Finding: the target is a 3/4 PERSPECTIVE photo of a
dark object on a dark vignetted backdrop. Colour-distance and luma tracing merges the backdrop gradient into
the silhouette and drops the dark grip and stock, and no orthographic side shape can be traced from it.
Next agent: trace the flat side photo demeco-lmg-atv.jpg (Downloads\convert image\jpg) with crop, flip and
keep:1 for the true side outline at about 1.1 m, then draw the inner layout by hand with stamps, build, and
compare a look:"studio" render at the target's camera against the target image.

Tool gaps found (for the next tool round, most important first):
1. Cross-section shaping in build_layers: every side-view path is a slab of constant section (bevel or round
   rim only). The targets' parts are faceted volumes: chamfered top edges, tapered sides, multi-plane
   receivers. Needs a per-path section ({profile across depth: chamfer top/bottom by w, taper}) or a combination
   with build_hull sections. This is the largest visible difference.
2. from_image cannot separate a dark object from a dark gradient backdrop (needs edge or region-growing
   segmentation from a seed point) and cannot use perspective photos.
3. Decals sit only on flat faces at the host's top depth (or top step); not on revolved, rounded or chamfered
   surfaces, and not projected across several parts.
4. Wear is a tiling noise plus bevel tint; no curvature- or cavity-based edge wear, no AO-driven grime.
5. Thin one-sided parts (depth proud of a face) must be placed by hand at the host's half width; a
   "sit on host face" depth mode (depth:{on:"<path id>", h}) would remove most depth arithmetic.
6. Cut windows: the pocket floor hides inner parts unless the cut depth reaches past them; a "through to the
   inner parts" cut mode would help.
7. Many materials (24 on the pistol): decals each have their own texture; an atlas of decals per model.

## HANDOVER W3 (older)

My context is well past 60 %, so I stopped after the ops and hand the hero blueprints to a fresh agent.

Branch `wp/W3-hero-weapons` (from `next/3d`, with `wp/V3-hero-ships` round one merged in). Done:
- The three blueprint ops this package owns: `blueprint`, `build_layers`, `linework` (art_model actions),
  with tests (`test/w3-blueprint.test.js`, 4 tests) and help (`art_help {topic:"3d", section:"blueprint"}`).
- General hard-surface ops from the earlier round, still useful under the blueprint method for curved or
  station-built bodies: `shell` part + facet `shells`, facet / shell `smooth` + `sharp`, plate `layers`,
  plate `round` (`test/w3-shell.test.js`, 9 tests).
- Tool list +137 characters (cap 45721 -> 45858). llms-full.txt regenerated.

SCOPE NOW (coordinator, after the owner's scope cut; see blueprint-spec.md "foundation before hero assets"):
only (1) blueprint, build_layers, linework AND STAMPS with tests and help, (2) one original pistol proof at
>= 120 expanded paths using stamps (report expanded count and request characters with / without stamps;
sheet judged by eye before building; plain orthographic sheet + one presentation render), (3) the weak-model
trial (Haiku and Sonnet, about 30 calls each, unseen design, help text only; save their sheets and renders),
(4) report. Items 1-7 below that are not in this list are DROPPED until the owner has seen (2) and (3).

TARGET LOOK (coordinator, latest; overrides every triangle guide above; see blueprint-spec.md "TARGET LOOK"
and the 11 owner images in `low-poly-reference\` at the repo root, read-only, never committed; I have NOT
looked at them): no triangle cap (30k-150k per weapon); every panel, plate step, bolt, vent, rail tooth,
spring, cable, trigger and sight is real bevelled geometry from the blueprint and stamps (`line` paths only
for decals, lettering, hazard stripes, wear: so `linework` needs a texture / decal path, which it does not
have yet: today it makes thin geometry); curved parts deliberately faceted with flat shading; PBR materials
with subtle wear and crisp high-res decals; presentation render from V3b's general preview option (do not
duplicate). Then the one proof pistol, side by side with the closest target image (outside the repo), with
a plain statement of how far it is; then the weak-model trial.

ORDER (owner, LATEST, overrides the SKILL and trial items below): tools first. Scope = the ops (blueprint,
stamps, build_layers, linework, per-surface shading, materials / decals) with tests and help, plus the one
pistol ONLY as the working test that the ops reach the target look (no polish beyond proving or disproving
the ops). Do NOT write the skill or run the Haiku / Sonnet trials now. Report what the ops can and cannot
do against the target images, and every tool gap hit.

SKILL (deferred by ORDER; spec "Skills are a deliverable"): write skill `blueprint-weapon` served by
`art_help {skill}` (steps, what to draw first, proportions in metres, which stamp for which detail, shading
and materials, reading compare output, common mistakes, one compact worked example; under ~6,000 chars).
Run the Haiku / Sonnet trial once with the skill and once without; report both. Not started (it needs
stamps first). Shading per path is DONE: `shade:"flat"|"smooth"|"auto"` + `crease` (test in w3-blueprint).

Not done, in this order:
A. Stamps (spec lines 46-52): `blueprint.stamps = {name: {paths, params}}`; instances in a view
   `{stamp, at, rot, scale, mirror, params, id_prefix, depth?, material?}`; `repeat: {n, step} | {along, n}`
   on any path or instance; a built-in library (bolt head, vent slot row, grille, rail segment, rib row, knurl
   band, chamfered panel, hinge, cable run between two points, label plate, readout window, emissive ring,
   spring, truss bay). Where: expand stamps to plain paths at the top of `normBlueprint()` in
   `src/model/blueprint.js` (everything after it already works on plain paths); params as numbers
   substituted in the stamp's paths (a library stamp can be a function of its params). Validation reports
   the expanded count. Tests in `test/w3-blueprint.test.js`, help in the `blueprint` section of src/docs.js.
B. `from_image` round trip proof (spec: render one of your own models orthographically -> trace -> rebuild
   -> compare). The trace itself is tested (sheet -> trace -> width within 1 cm, holes kept).
C. The pistol proof, then the weak-model trial.

Older list (mostly dropped for now):
1. Three hero weapons as blueprints at reference complexity (pistol; SMG or rifle with a skeletal stock and
   exposed mechanism; sniper or LMG): side view >= 120 paths each plus a top view. Render the sheet
   (`blueprint {name, blueprint}` returns it), judge the 2D drawing alone, iterate, then `build_layers` +
   `linework {rims:true}`. Write them as scripts under `docs/plans/evidence/W3/` using `lib.mjs`
   (`session()` counts calls and request / reply characters; `view`, `silhouetteOf`, `grid`, `savePNG`).
2. Compare: use the ship package's `compare` op when it lands on `wp/V3b-hero-ships`; until then overlay
   the three.js side render on `sheetImage()` by hand.
3. Groups and animation on one weapon: magazine, slide or bolt, trigger, stock as `group` paths, sockets in
   the blueprint (`sockets`), fire and reload clips (art_model animate), two attachments and a magazine
   variant (separate blueprints built into their own models, placed at the sockets).
4. First person: the art_fp pipeline works with a smooth workspace model (verified on the Harrier
   prototype: `art_fp sweep {out, guns:[name]}`, `batch {out, classes:["rifle"], clips:["idle","ads_idle"]}`,
   `composite {out, class, clip, frame, gun}`; worst hand miss 0 px). Give the model `fp:{kind:"gun",
   class, mag}` and sockets grip, support, mag_well, muzzle, muzzle_mount, sight, optic, stock,
   underbarrel (kit gun space: grip at the origin, -Z = muzzle, so a blueprint built forward +Z needs a
   180 degree turn or a wrapper model). Hide the stock in sweeps with `fp.sweep_hide:["stock"]` (a named part).
   The aimed view through the weapon's own sights is not done.
5. Presentation render (dark backdrop, reflections, contact shadow): `preview {renderer:"three", env}` gives
   sky and shadows; a studio beauty preset is planned on V3b ("beauty render option"); not done here.
6. The Sonnet trial (Sonnet writes a blueprint for an unseen weapon from the help text and builds it).
7. Ratings, path counts, triangles, call counts per hero weapon; the per-weapon sheets.

Validation state: see "Tests" below.

## Ops added (all general: no weapon assumptions)

| op | file | what | tests |
| --- | --- | --- | --- |
| `blueprint` action | src/blueprintops.js, src/model/blueprint.js | store + validate a blueprint on a model (closed paths, self-crossings, holes inside, depth, bevel vs depth, cuts with nothing below), return the sheet PNG; `from_image` traces an orthographic image's silhouette (outlines + holes) into paths | w3-blueprint |
| `build_layers` action | same | every add path a bevelled plate over its depth in the view's plane (round >= 0.35 shades smooth), cuts subtract from every earlier overlapping add path, groups become nodes (pivot from `groups`), path ids become part ids and face tags; sockets from the blueprint; a rebuild replaces only its own parts | w3-blueprint |
| `linework` action | same | line paths as thin plates on the outer face of the topmost part under them (both faces of a centred part), emissive glows, sink cuts a groove; `rims` adds a seam ring inside every flat part's rim | w3-blueprint |
| `shell` part, facet `shells` | src/model/shell.js | cover panels lifted off a station body: gap, thickness, inset seams, chamfered rim, `rake` (diagonal panel ends), defaults scale with the body | w3-shell |
| facet / shell `smooth`, `sharp` | src/model/shell.js | Catmull-Rom stations and outline points from a few given ones; sharp points and stations stay feature lines; strips remap | w3-shell |
| plate `layers` | src/model/layers.js | stepped layers from one outline (inset + rise per layer; holes grow) | w3-shell |
| plate `round`, `round_holes` | src/model/layers.js | corner fillets (one radius or one per point) | w3-shell |

Edits in files I do not own (smallest possible): `src/model/registry.js` (register shell, wrap facet /
plate), `src/model/style.js` (metre conversion of the new lengths), `src/modelops.js` (spread
BLUEPRINT_OPS, `blueprint` model key), `src/mcp.js` (3 actions, `blueprint` param, one clause),
`src/docs.js` (help section), `test/quality.test.js` (cap).

## Wished for, not built

- Texture baking of linework into the UV atlas (today linework is thin geometry; a trim / atlas path would
  carry grip texture and small labels with no triangles).
- `from_image` traces outer silhouettes and holes only; strong inner edges are not traced.
- A `round` cross-section that is a true lens (today: a large chamfer + smooth shading).
- Rounded plate outlines with `layers` plus smooth shading rendered torn on the sniper stock (not root-caused).
- Anchor placement of attachments on sockets (V3b plans anchor placement; use theirs).

## Coordinate-built prototypes (superseded by the blueprint method; kept as scripts)

| weapon | script | language | triangles | calls | request chars | reply chars | rating vs references |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Wren pistol | w1-pistol.mjs | sculpted (smooth + sharp) | 8.7k | 1 | 5,391 | 2,495 | 3/10: reads as a designed pistol shape, but a handful of parts, no mechanism, no linework; frame nose cover had spikes (fixed in the op) |
| Harrier rifle | w2-rifle.mjs | hard facets + shells | 2.2k | 1 | 6,359 | 3,030 | 3.5/10: best silhouette rhythm (tall receiver, open glowing waist, nose block); still about 30 shapes against 150+ |
| Mako SMG | w3-smg.mjs | hard facets + shells | 4.8k | 1 | 5,636 | 3,130 | 3.5/10: handguard loop is a real idea; flat, few details |
| Longbow sniper | w4-sniper.mjs | sculpted | 15.1k | 1 | 6,083 | 2,978 | 2/10: torn stock, toy-like scope, thin "long bar" profile |

Against A2 (4-6/10 self-rated on its own bar) these are better at silhouette and layering, but measured
against the owner's references none is close: the gap is detail density and drawn design, which the
blueprint method addresses. Sheet: `coordinate-prototypes.png` (3/4 front, 3/4 rear, left, right each).

## What a weaker model (Sonnet) would fail at, and a procedure

Likely failures: coordinate arithmetic in 3D (stations, rotated grips), consistent depths across layers,
cuts placed below instead of above the parts they cut, forgetting holes are a separate list, ids that are
not snake_case. The blueprint validation names each of these with the fix.

Procedure for any hard-surface object (weapon, tool, panel, facade):
1. Side view first: the big silhouette as 5-10 add paths (core material), with one negative-space idea.
2. Shell plates over the core as add paths at a larger depth, layer 1, bevel 0.0015; leave seams between them.
3. Windows: cut paths at layer 2, depth [0.018, 0.03] mirror:true; mechanism add paths inside at layer 3.
4. Small parts: bolts, pins, buttons, rails as add paths at depth [0.026, 0.029] mirror:true.
5. Line paths: seams, vent slots, labels, glow strips, grip ribs (strokeLine for strokes).
6. blueprint -> look at the sheet -> fix -> build_layers -> linework {rims:true} -> preview -> fix the drawing.
7. Groups for moving parts and attachments; sockets in the blueprint; then pose / animate.

## Tests

Run on this branch after the last op change: see the final report (suite log
`C:\dev-overflow\claude-tmp\w3\suite.log`).
