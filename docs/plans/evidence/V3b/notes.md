# V3b: blueprint hulls, compare, one proof ship, weak-model trial

## Handover (context limit reached; the TARGET LOOK rework is NOT started)

The owner's verdict on the Skua sheet was "still very far ... trying to do it way too much low poly". A new
TARGET LOOK section in the spec and 11 target images (`low-poly-reference/`, read-only) override the triangle
guide. That rework was not started in this branch. What the next agent should do, based on what I learned:
1. **No triangle cap (150k-600k).** Raise the layer detail: `layers:{step:0.1}` and a finer skin (`voxel` 0.03,
   `max_error` 0.003). Contouring cost grows as 1/voxel^2: about 80 s at 0.03 m. The `sculpt` cache keeps
   rebuilds cheap within one process.
2. **Panels, steps, vents, intakes, nozzles and the canopy frame must be bevelled geometry, not texture.**
   - Projected layers (`src/model/hulllayers.js`) are flat-topped slabs with vertical walls. They need a chamfered
     rim: offset the top loop inward by `bevel` before projecting, and add the bevel band.
   - They also need a height per path that reads at distance (0.05-0.3 m).
   - "cut" layers must sink. Option A: turn cut paths into sculpt `prism` cuts with a small blend (a real recess with
     filleted rims). Option B: inset the skin faces.
   - Use W3's `linework` only for the finest lines.
3. **Mixed shading per surface (owner correction).** Smooth with hard feature lines where a form should read sleek;
   flat facets on chosen surfaces (canopy, some hull panels); crisp planar hard-surface parts.
   - Add `shade:"flat"|"smooth"|"auto"` plus a crease angle per path, per build_hull part and per face group.
   - In the loft (`loftHull`) and sculpt emitters: flat means corner normal = face normal; smooth keeps the field /
     surface normal; auto splits at the crease angle. In the layers: per path.
   - Faceted mode is already flat.
   - Background for the item below:
   - The loft path is already a set of facets: `around` sets the facet count. Add a per-part `normals:"flat"`
     option in the loft / sculpt emitters. They now force `nm:"source"`, so a part's `normals` setting is ignored
     for them. That is the one-line fix to make next.
4. **PBR with subtle wear, crisp high-res decals.** Not started. The hull uses plain colours per role plus a
   `material {metal, rough}`.
5. **Presentation as a general preview option.**
   - The current beauty shot is an `env` override (`BEAUTY_ENV` in `skua.mjs`: dark sky dome for reflections, sun
     shadow, bloom) on a platform. It works through the existing preview `env`, but it is not a named preset.
   - Add a `hangar` preset in both `src/preview3/envpresets.js` and `packages/three/src/envpresets.js`, with tests,
     and an AO + contact-shadow check, so the three.js runtime gets it too.
6. **Side by side.** Compare with `white-fighter-hangar-lowpoly.jpg` OUTSIDE the repo
   (`C:/dev-overflow/claude-tmp/v3b/side-by-side/`), then the weak-model trial again (`trial/brief.md`, `at.mjs`).

Latest owner order ("ORDER": tools first). Next work is items 1-3 and 5 as ops with tests and help text (per-surface
shading, bevelled projected layers with sunk cuts, the hangar preview preset). Use the ship only to prove or disprove
the ops. Items 4, 6 and 7 are deferred.
7. **(Deferred) Skill `blueprint-vehicle` (spec "Skills are a deliverable"): NOT written.** Serve it through `art_help {skill}`
   (src/skills.js), under about 6,000 characters. Content:
   - the steps: masses, then sections, then layers / plates, then stamps, then decals;
   - proportion rules in metres;
   - shading and material choices;
   - how to read compare (fix the lowest IoU first; "extra" plates on an edge);
   - the common mistakes from both trials: build_hull is a part, overwrite / update after the blueprint action,
     equal crease counts, flank depth that hits a boom first, plates outside the outline;
   - one compact worked example.

   Then rerun the trial with and without the skill and report both.

How far the Skua is from that look (my estimate before any rework): the silhouette and layout are there, but the
surface is the opposite of the target:
- big smooth faces with thin painted-looking plates, where the target has dense bevelled geometry;
- matte single-colour roles, where the target has PBR with wear and crisp decals.

About 2-3/10 against the target images.

Branch `wp/V3b-hero-ships` (from `wp/V3-hero-ships`, merged `next/3d` and `wp/W3-hero-weapons`).
Method: `C:/dev-overflow/claude-tmp/briefs/blueprint-spec.md` (design in 2D, build from the drawing, compare).
Scope after the owner's cut: `compare`, `build_hull` with sections, one proof asset, the weak-model trial.
Dropped until the owner has seen this: the second ship, cockpits, moving parts and clips, cut cleanup, the old
help-gap fixes.

## 1. Operations (general; no ship code)

| Op | What it does | Where | Tests |
|---|---|---|---|
| `build_hull` part | A volume from one path id drawn in the top + side (+ front) views. `faceted`: the exact intersection of the views' extrusions (the bevel chamfers the rims). `smooth`: a section loft whose section at each z fills the top view's width and the side view's height. Several ids with `blend` > 0: one sculpted skin with fillets. `cuts`: op "cut" paths carved through their depth. | `src/model/buildhull.js` | `test/blueprint-hull.test.js` |
| sections | `blueprint.sections = {<hull id>: [{z, pts \| shape, crease}]}`: the section shape at stations; scaled into the outline box at its z, blended between stations; crease points are hard feature lines (one shared sample split, so the lines run the length), the rest smooth (custom normals). | `src/model/hullsec.js` | same |
| `build_hull` layers | Every other path of the views is laid onto the built skin along its view axis: plates (add), dark recess panels with a lip (cut), thin strips (line, emissive glows). The depth range picks the face; `mirror`, `layer` stacking, `on:<hull id>`. Plates take the skin's interpolated normal; no plate bridges two masses; misses are named in the reply. | `src/model/hulllayers.js` | same |
| `sculpt` part | The same skin from free shapes: body (stations), hull (blueprint path), prism (a view path through a depth), ellipsoid, capsule, box, cylinder, half; `op` add / cut / intersect with `blend` (fillet radius). Dual contouring with sharp features, simplified to `max_error`, corner normals from the field (smooth skins, hard creases, no blotches after a cut). Geometry cached by its inputs. | `src/model/sculpt.js` | same, style twin |
| `compare` action | The model's orthographic silhouette per view (software raster of its triangles, exact) against the blueprint's drawing or a PNG (auto-fitted, mirrored if better): IoU per view, up to 8 regions in metres ("model extra here" / "model missing here"), an overlay PNG, and the next step. | `src/model/compare.js`, `src/meshops.js` | same |
| help | `art_help {topic:"3d", section:"hulls"}`; build_hull / sculpt in the part docs. | `src/docs.js`, `src/model/registry.js` | quality |

Lengths are classified in `src/model/style.js` (sculpt shapes, build_hull sections / path entries / blend / voxel /
max_error; blueprint metres are not converted). Tool list: +114 characters (the `compare` action and one
description clause); cap 45,858 (after W3) -> 45,972.

Built on W3's `blueprint` action (stored blueprint, validation, sheet image). W3's `build_layers` / `linework` build
flat parts from one view; the projected layers above are the hull counterpart (plates that follow a curved skin).

## 2. Proof asset: Skua (original 16 m twin-boom interceptor)

- Blueprint: `skua-blueprint.mjs` -> `skua.blueprint.json`, sheet `skua-blueprint.png`.
  401 paths: top 225 (89 add, 8 cut, 128 line), side 102 (69 / 3 / 30), front 74 (27 / 4 / 43).
  Sections on 8 hulls (body: four chined stations; booms: hexagon intake -> superellipse -> round nozzle).
- Model: `skua.mjs`. Four `build_hull` parts: the blended skin (body + arms + booms + spine, fillets 0.12-0.55 m,
  layers on), the canopy (glass, its frame as layers), the fins (faceted), the gear (faceted).
- compare (final): side 0.984, top 0.973, front 0.951 (all >= 0.95). Overlay: `skua-compare.png`.
- 37,974 triangles; build about 35 s (contour 60 % of it); glb `glb/skua.glb` (3.3 MB).
- Request: one create of 65 k characters (the blueprint is 95 % of it), compare, preview, export: 4 calls.
  With stamps (W3, not yet landed) the 128 top-view lines and the rib / vent rows would be a few instances each.
- Sheets: `skua-sheet.png` (six orthographic and 3/4 views), `skua-beauty.png` (dark hangar dusk: env override with
  sky reflections, contact shadow, bloom on the emissive strips).

Iterations (by eye and by compare): 9 builds. What each fixed: side-view plates bridged the gap to the booms
(rays hit the boom first) -> flank depth limited + no-bridge rule; plates outside the hull outline (compare "missing")
-> plates clamped inside the outline; intakes and nozzles larger than the boom end caps -> wider caps, smaller rings;
front view drawn without the fillets -> drawn with them; faceted plate shading -> skin normals; stepped normals along
z -> interpolated hull field; triangle count 75 k -> 38 k (longest-edge split, coarser rims).

Ratings (honest):
- Mine: 5/10 against the references. The drawing and the silhouette are now designed and the build matches the
  drawing by construction. Weakest: the surface detail is thin plates and painted strips, not deep geometry (no real
  recesses, the "cut" panels are dark sheets); the booms read as canisters; the material is one light grey without
  texture variation; the fins are flat slabs.
- Sonnet fresh-eyes (an earlier, matte render of the same build; verbatim in section 4): 3/10.

## 3. Weak-model trial (spec step 3)

Same brief for both (`C:/dev-overflow/claude-tmp/v3b/trial/brief.md`): an unseen 13 m shuttle "Petrel", help text
only, about 30 calls, through the CLI bridge (`at.mjs` logs every call's request / reply size).

**Haiku:** 15 tool calls (2 help, 13 art_model), 4 failed (an action named build_hull; create on the model the
blueprint action had made; a stored blueprint name; a preview option). 19.7 k request / 24.2 k reply characters.
38 paths. IoU side 0.993, top 0.998, front 0.975. 9.9 k triangles. Images: `trial/haiku-*.jpg`.
Its own rating 6/10; mine 3/10: a smooth capsule with stub pods; the silhouette matches its drawing, but the drawing
is a placeholder (38 paths), so the result is too.
Help problems it reported, fixed in this branch: build_hull is a part type (said in the help now); a blueprint by
model name (now accepted); the blueprint action creates the model (help says: then update); with sections the front
outline does not shape the hull (said); crease lines need equal crease counts (said); the layers count (now "placed
of tried").

**Sonnet:** 21 tool calls, 7 failed (blueprint action given a file path; create on an existing name; a class name;
preview yaw / pitch; `blueprint {name}` before storing; 2 calls hit a syntax error in `bpread.js` while I was editing
it during the trial: my fault, not the tool's design). 26.9 k request / 41.7 k reply characters. 103 paths (14 hull
ids in three views, 41 layer paths). IoU side 0.985, top 0.999, front 0.963. 26.3 k triangles. Images:
`trial/sonnet-*.jpg`. Its own rating 7/10; mine 4/10: a clean, readable shuttle with a sectioned body, plates, seams
and glow strips; the pods are hexagonal boxes, the cockpit coarse, the recess panels ragged at their edges.
Help problems it reported: no create example (added to the help); the blueprint action does not take a file path
(W3's op: reported, not changed); preview options are only in the 3d help; crease lines need every station to use pts
with the same crease count (said); compare counts plates on silhouette edges (said); the sheet draws underside paths
over the top view (W3's sheet).

**What the trial says about the foundation:** both weak models reached IoU >= 0.95 in every view within the budget,
so build_hull + sections + compare are usable without source code. Neither came near reference density (38 and 103
paths against 401 in the proof), so the next lever is stamps and a richer layer vocabulary, not more hull options.

## 4. Fresh-eyes verdict (Sonnet, given only the beauty render and two reference renders)

> 1. Rating: 3/10 against the references (about 4/10 on concept and silhouette alone).
> 2. Biggest differences:
> - Form. The Wolf is one continuous sculpted fuselage. The wing, booms and nose blend into each other, and its
>   highlights run in long, smooth curves. The Skua is a faceted tube with a cone nose, and its two booms are plain
>   hex-ended canisters stuck on the sides. It reads as assembled parts, not as one designed shape, and it has no
>   flow, no tapered blending and no considered negative space.
> - Surface detail. The Wolf's detail is purposeful: a canopy with an interior, intakes and gun pods, red accent
>   panels, inset hatches and a rear engine bay. The Skua's detail is mostly thin dark outlines, shallow
>   rounded-rectangle panels, glow strips and a few window slots. These read as stickers or decals on a flat white
>   skin, not as geometry, and the panels have no depth or variation.
> - Finish and materials. The Wolf has glossy metal with reflections, tonal variation, grime-free craftsmanship and
>   strong colour blocking. The Skua is matte, flat white and grey with one thin orange stripe. Its lighting is flat,
>   the engines show as a blank fan disc, and the landing gear is dark and unclear. It looks like an untextured
>   prototype, not a finished asset.
> 3. What it does well: the overall layout is readable and sensible (twin booms, canopy, tail fins), and the accent
>    lines and cyan glow strips add a little life.

After it: a light metallic hull material and thicker plates (the committed render). Form and depth are unchanged.

## 5. What still blocks reference level

1. Real recesses: a "cut" layer is a dark sheet. A sunk panel (the skin pushed in along the path, with walls) needs a
   field cut in the sculpt (prism with blend) per recess, which costs contour time; or an inset of the skin faces.
2. Detail depth: plates are 3-5 cm; the references step 10-30 cm with chamfers. Layers need a chamfered rim and a
   per-path height profile.
3. Materials: one colour per role, no texture inside a plate (wear-free variation, decals, numbers). W3's linework
   bakes lines into textures for flat parts; the hull layers make geometry strips instead.
4. Time: a blended skin of a 16 m ship at 6 cm takes about 20 s to contour and 10 s to simplify.
5. Weak models draw too few paths (Haiku 38). Stamps (W3) are the planned answer; not tested here.
6. Not done (dropped by the scope cut): second ship, cockpit and pilot view, moving parts and clips, cut cleanup.
