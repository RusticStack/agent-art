# SE: build a place with today's tool

Spike SE of `docs/plans/3d-fidelity.md` (Phase E). Branch `wp/SE-scene-spike` from `next/3d` at `2c76650`.
Nothing under `src/`, `packages/`, `web/`, `scripts/` or `test/` was edited. Evidence is in `docs/plans/spikes/SE/`:
`defs/` (every model definition and preview call as JSON), `build.sh` (the command log as a script),
`build.log` (its replies), `iterations.log` (every command run while iterating), `sheets/` (the images).

## Verdict in six lines

1. **Today's tool can make a small Orison-style plaza.** Through the CLI alone, in 30 calls and 334 lines
   of JSON, I built a rounded floating platform with an under-structure, a five-ribbon swept canopy, a
   curved shelter on columns, a glass tower with white fins, a wooden terrace with a pool and fountain,
   four planters with flowers, three kinds of tree, benches, lamps, an info totem and kiosk, a lit
   "GARDEN DISTRICT" arch, glowing rocks, a bridge to a landing platform with the fighter template parked
   in a white / teal / orange livery, five distant platforms, three 1.8 m figures. 116k triangles, one
   2.8 MB glb with shared meshes per kit piece.
2. **At eye level it reads as a clean stylised low-poly plaza at dusk; it does not yet read as Orison.**
   The palette, the silhouettes (ribbons, rounded platform, blossom clumps) and the pink sky are right.
   Missing: haze and depth, shadows, density, layered architectural detail, water that reads as water.
3. **Every element needed hand-made geometry.** There is no tree, bench, lamp, planter, pool, paving,
   ribbon, platform or tower part. 18 component models, 2 to 12 parts each, every coordinate in pixels
   (32 px = 1 m) chosen by hand, overlaps found only by looking at sheets.
4. **The preview is the weakest link for places**: no shadows, no fog, a screen-fixed horizon, big ground
   planes silently dropped, placed cameras undocumented for static models, and `walk_check` says "ok"
   on a plaza with no walkable area.
5. **The interfaces below (E1-E8) are mostly about removing hand work**: metres, snapping, groups,
   scatter, path-aware parts, and a scene-aware preview. About half of Phase E can start now; ribbons with
   varying width and swept roofs need P1.4, and the agent's view of atmosphere needs P0.3.
6. **Milestone E is reachable.** The biggest risk is composition by a mid-tier model at place scale, not
   geometry: E1 and E8 must give placement feedback in numbers, or Sonnet will produce clutter or emptiness.

## 1. Method

- References: ten of the 23 images in `C:\Users\KellHect\Desktop\orison` (03, 05, 07, 09, 14, 17, 19, 24,
  28, the villa panorama), read only.
- Help read as an agent would: `art_help` topics 3d (core plus sections parts, textures, rounded-2d,
  assemblies, ship-kits, render-cost, hard-surface-recipes), scenes, planets, materials; `agent-art tools`.
  Then the code behind what I used: `src/model/` (registry, build, placement, architecture),
  `src/kitrooms.js`, `src/layoutgen.js`, `src/greeble.js`, `src/impostor.js`, `src/structures.js`,
  `src/raster3d.js`, `src/modelkit.js` (mood), `src/space/` (skybox, terrain), `packages/three/src/lighting.js`.
- All calls through `node bin/agent-art.js tool art_model @defs/<file>.json [--out sheet.png]`, the CLI
  bridge an agent without MCP uses. `AGENT_ART_HOME` under `C:\dev-overflow\claude-tmp\se-spike\home`;
  `~/.agent-art` was never touched.
- Style: pixel (the default), flat `#rrggbb` colours, `unwrap:false` on every model (see gap G11).
- Renderer: the software preview (`preview {views:[{pos, look, fov}], mood:{sky, key, fill, rim}}`).
  The three.js headless preview (P0.3) is not on `next/3d` yet, and the worktree has no `three` or
  Playwright installed, so no three.js image was made.
- Validation: `build.sh` was run on four fresh homes (`home\run1` to `run4`). Run 3 and run 4 produce
  byte-identical sheets and a byte-identical `se_plaza.glb`. The sheets in `sheets/` are run 4's.

Rebuild: `bash docs/plans/spikes/SE/build.sh 'C:\dev-overflow\claude-tmp\se-spike\home\run5'` (the
directory must be empty or absent; about 30 s, 27 s of it inside the 30 tool calls).

## 2. Inventory: what exists that helps make a place

| Feature | What it can do for a place | Limit hit in this spike |
|---|---|---|
| Layouts (`type:"model"` parts) | Place other models with `at`, `rotate`, `scale`, `turn`, `cell`; nesting (plaza inside scene); resolved by name at build time, so editing a component updates every layout | Pixels only; no groups with their own transform, no snapping to a surface, no overlap or floating report; every placement typed by hand (35 in the plaza) |
| `export {instances:true}` | One shared mesh per placed model, one node per placement | Works (17 meshes for 72 nodes); shared meshes, not `EXT_mesh_gpu_instancing`; 76 materials and 73 one-colour textures from flat colours (I did not try `atlas:true`) |
| `generate {kind:"mining_colony"\|"market"}` (`layoutgen.js`) | Seeded layouts of instanced kit pieces with walk areas, lights, haze, cull zones | Fixed programmes (colony, underground market); the code is the right precedent for E1 scatter but is not reusable for a garden |
| Room kit (`kitrooms.js`) | Rooms, corridors, doors, stairs, lifts, `stair_run`, `ladder`, `figure`, `terminal`, `market_stall`, `sign_frame`, `landing_pad`, `rock_platform`, `bridge_walk`, `tower` (lattice) | Industrial sci-fi only; nothing for a garden (no bench, lamp post, planter, bin, bollard, banner) |
| `architecture.js` | arch, vault, stairs, roof (gable, shed), pillar, column, balustrade, rubble | Gothic and ruin vocabulary; straight runs only; no curved wall, railing along a path, kerb or ramp |
| `shape` / `loft` / `revolve` with rounded 2D input (P1.3) | Rounded outlines by spline or corner radius: the platform, planters, pool, info totem, tower crown | No holes (a pool is a slab on a slab); `loft` only scales one far section, so a tapered under-structure is drawn small and scaled up 2.6x |
| `tube` / `sweep` with a custom profile | Ribbon canopies, the curved shelter roof, railings, the sign arch, tree trunks and branches | Profile orientation depends on the first path segment (a path that starts vertical turns the profile 90 degrees); constant section only (no taper, no twist curve); one texture per tube (white top and orange underside need two tubes); 8.1k triangles for 5 ribbons at `segments:4` |
| `greeble` with `kinds:{"model:<name>"}` | A seeded, non-overlapping scatter of a user model in a rectangle: the only scatter there is | Rectangle only; meant for hull detail; each copy of the planter carries its own 17.8k triangles of flowers (61 % of the plaza); scales pieces into its size range, so flowers became mushroom-sized until shrunk |
| `rock` | Faceted low-poly blobs: blossom and broadleaf crowns, glowing rocks | Fine for the look; a tree is 9 hand-placed parts |
| `hull` + templates + `livery` | A parked ship in one call; livery recolours it in the plaza palette | The template fighter (D11's problem): generic; livery leaves the wings grey |
| `decal`, `sign`, `neon`, `holo`, `light`, `fog_card` | Text on signs, emissive strips, lamp lights, fake volumetrics | Text unreadable past about 10 m at pixel scale; emissive at strength 5 renders white in the preview |
| `art_planet terrain` / `rocks` / `skybox` | Ground patches with shrubs, boulders, erosion; space skyboxes (ember, tide, verdigris, void) | Built for planet surfaces, not decks; no atmospheric sky (no dusk gradient, no clouds seen from inside an atmosphere) |
| `impostor` (`impostor.js`) | Octahedral or ring billboards for far LOD | Not used: the software preview has no LOD switching, so a vista impostor cannot be seen by the agent |
| `packages/three` lighting rigs | `studio`, `exterior_day`, `interior`, fitted shadows, tone mapping | No dusk or night, no fog, no bloom preset for places; the agent cannot see it until P0.3 |
| `preview` (software) | Placed cameras `{pos, look, fov, label}` in `views` (also on static models), `mood` lighting from light markers, a sky gradient, `size` up to 1024 | No shadows, no fog, horizon fixed at `horizon_y` of the image, triangles with a vertex behind the near plane are dropped (`raster3d.js:144`), placed cameras for static models not in the help |
| `walk_check` | Player metrics, doors, stairs, reachability for ships and rooms | On the plaza: `ok:true, problems:0` with zero walk areas (the baseline 0.1 bug); a deck is not a walk area unless kit markers say so |
| `budget {class:"district"}` | 150k triangle budget, draw-call estimate, top parts | `size_m:[38.88, 2.17, 5.74]` for a 67 x 54 x 32 m layout (wrong); reports 3 materials where the export has 76 |

## 3. Build evidence

Definitions: `defs/*.json`. Final build: 30 calls, 18 component models, 2 layouts (`se_plaza`, `se_scene`
= plaza plus five far platforms) and a kit line-up. Triangles per component (from `build.log`):

| Component | Parts | Lines | Triangles | Component | Parts | Lines | Triangles |
|---|---:|---:|---:|---|---:|---:|---:|
| platform | 4 | 16 | 636 | tree_blossom | 9 | 14 | 976 |
| canopy (5 ribbons) | 4 | 17 | 16,288 | tree_round | 3 | 8 | 264 |
| shelter (curved roof) | 5 | 20 | 1,764 | tree_cypress | 2 | 8 | 110 |
| tower | 9 | 15 | 3,136 | bench | 3 | 9 | 272 |
| terrace + pool + fountain | 12 | 22 | 2,080 | lamp | 5 | 10 | 360 |
| planter (with flowers) | 4 | 12 | 17,818 | info totem + kiosk | 5 | 11 | 190 |
| flower | 2 | 7 | 60 | sign arch | 4 | 12 | 1,294 |
| landing platform + bridge | 8 | 13 | 930 | glow rock | 3 | 8 | 448 |
| far platform | 6 | 13 | 548 | ship (template + livery) | 2 calls | 8 | 9,972 |
| **plaza layout** | 35 | 45 | 116,034 | **scene layout** | 6 | 11 | 118,774 |

Effort: 334 lines and 23 KB of JSON in total; about 60 tool calls while iterating (`iterations.log`),
four component rebuilds after looking at sheets, two rounds of moving things that overlapped.

### Sheets, described honestly next to the references

- `sheets/sheet_eye.png` (**the best sheet**), three placed cameras 1.7 m above the deck.
  Eye 1 (south edge, looking north under the shelter): the teal underside of the curved roof frames
  blossom trees, the ribbon canopy with its orange underside, benches, a lamp, the info totem and a
  figure, the tower at the left. This is the frame closest to Orison image 19 in composition. Eye 2 (on
  the terrace): blossom tree, ribbon canopy, a far platform floating under the arch, railings, the pool
  edge in bright cyan; the lower half is flat orange decking, too saturated. Eye 3 (landing pad): the tower,
  the shelter, the sign arch and cypresses across the bridge, the parked fighter's engine and wing
  looming at the right; the pad markings are blocky pixel texture at this distance.
  Next to the references: the colour script (white, teal, orange, blossom pink, pink-to-peach sky) and
  the curved silhouettes match. Everything is lit evenly, nothing casts a shadow, distant platforms have
  the same contrast as near ones, and there is no haze; Orison's depth comes almost entirely from those.
- `sheets/sheet_aerial.png`: the whole place from above at about 45 degrees. Reads as a tidy diorama: the
  oval platform with its teal rim, tower, ribbon canopy, shelter arc, terrace with a cyan pool, landing
  platform with the ship, one far platform overhead. The centre of the plaza is empty floor: 35 objects
  on about 1,100 m2 is sparse next to Orison's dense beds and crowds, and the props are tiny against the tower.
- `sheets/sheet_plan.png`: top and 38-degree game view on the default dark backdrop. Useful as a plan,
  the only one there is (no labels, no footprints, no paths).
- `sheets/sheet_close.png`: left, a planter with a blossom tree, flowers and a glowing rock: the faceted
  pink crown reads well and close to the reference's stylisation; the flowers look like small mushrooms;
  the glowing rock is a dark lump with a yellow disc. Right, the pool and fountain: the water is an opaque
  cyan slab with a rounded edge, the fountain a white post; it does not read as water. This is the
  weakest frame.
- `sheets/sheet_kit.png`: the 10 dressing pieces in two rows (game and iso views): blossom, broadleaf and
  cypress trees, planter, sign arch, glowing rock, bench, lamp, info totem with kiosk, 1.8 m figure. Small
  in frame because the preview fits the whole row.

Overall: a coherent "clean mobile-game" low-poly plaza. Not yet the low-poly counterpart of Orison. My
estimate of the gap, by eye: about 60 % atmosphere and light, 25 % density and layering, 15 % individual
parts (water, flowers, ship).

## 4. Gaps: what I could not do or what took unreasonable effort

| # | Wanted | Had to do instead | Result | Cost |
|---|---|---|---|---|
| G1 | Positions and sizes in metres | Multiply every number by 32 (eye height 54 px, platform 1,408 x 1,000 px) | Correct, error-prone | Every line |
| G2 | Put a tree in a planter, a lamp on the terrace | Compute y by hand (planter soil top = 23 px, terrace deck = 12 px) | Works; no check when wrong | 12 placements |
| G3 | Know when two things overlap | Look at the top view, move, rebuild (tower base shrunk, canopy moved, figure moved, cameras moved) | Found by eye only | 2 extra rounds, about 10 calls |
| G4 | Scatter flowers in beds, trees along a path | `greeble` with `kinds:{"model:se_flower":2, dome:3}` in a rectangle; trees one by one | Rectangular beds only; 71k of 116k triangles are flowers repeated per planter copy | 1 hack, 8 hand placements |
| G5 | A sweeping ribbon canopy (Orison image 17) | `tube` with a flat profile, `array` with a 2-degree fan, a second thinner orange tube for the underside | Reads as ribbons; uniform width, no taper or twist, ends cut square | 3 iterations (profile turned 90 degrees by a vertical start; 39.8k triangles at segments 10) |
| G6 | A floating platform with a tapered under-structure | `shape` (spline outline) + teal band shape + `loft` drawn at 0.38 scale with `scale_end:2.6` | Good silhouette | 4 parts, outline typed three times |
| G7 | A pool with depth and water | Solid rim slab, water slab on top, a transparent sheen slab (invisible) | Opaque cyan slab; first try hid the water inside the rim | 5 parts, 1 rebuild |
| G8 | A fountain jet | Transparent emissive cone | Invisible against the white | 2 parts |
| G9 | Paving and deck patterns following the outline | Deck in one colour; terrace planks as 20 thin boxes | Plaza floor is a flat plane; planks read | 1 part, but no curved paving at all |
| G10 | Trees (blossom, broadleaf, conifer) | Trunk tube + 3 branch tubes + 5 `rock` crowns; revolve for the cypress | Blossom tree reads well; 9 parts per kind | 30 lines for three kinds |
| G11 | One texture atlas per piece | `unwrap:false` everywhere: the default atlas refused ("7850737 texels do not fit 1024x1024 at texel 1 px") | Per-part flat colours, 76 materials | One flag, but the default fails on any place-sized piece |
| G12 | Bench, lamp, bin, bollard, planter, totem, banner | Built each from 3-5 primitives | Plain but acceptable | 5 models, 47 lines |
| G13 | Pink dusk sky, haze, sun | `mood:{sky:{top,horizon,ground,horizon_y}, key, fill, rim, ambient}` repeated in every preview call | Nice gradient; horizon does not follow camera pitch; no fog; no shadows | 8 lines per preview call |
| G14 | A cloud sea below the platforms | A 30,000 px disc at y = -4,200 | Never drawn: any triangle with a vertex behind the near plane is skipped (`src/raster3d.js:144`) | Removed |
| G15 | Distant platforms | Placed a low-poly far platform 245 to 325 m away, colours pre-mixed toward the sky by hand | Visible only when raised above eye level; no haze, so they read as near objects | 6 placements |
| G16 | Eye-level shots | `views:[{pos, look, fov, label}]` with hand-computed positions; found in `raster3d.js`, not in the 3d help (only clip previews mention `{pos,look,fov}`) | Works well | 4 rounds of camera moves |
| G17 | A scale reference | Three `figure` assemblies placed by hand | Works; shows in the export as geometry | 3 placements |
| G18 | Check that the place is walkable | `walk_check` | `ok:true`, `problems:0`, `areas:[]`: wrong | Not usable for places |
| G19 | Know the place's size and cost | `budget {class:"district"}` | `size_m` wrong for layouts; materials 3 versus 76 in the export | Misleading |
| G20 | An original small ship | Fighter template + livery | Generic silhouette (D11 / SV) | 2 calls |

## 5. Interface proposal

Principles: additive only. Every new field is optional; layouts without it build byte-identical (pixel
goldens untouched). Templates and presets are overridable defaults with seeds, never fixed outputs (D11).
`units:"m"` follows P0.1's metres; in the pixel style it is a scene-level conversion (x32) applied before
building, so pixel output for existing definitions does not change.

### Where things live

| Home | What goes there |
|---|---|
| `art_model` | Scene fields on layout models (E1), the new builders (E2 platform / ribbon / canopy / tower / railing / kerb, E3 pool / bed / paving / fountain, E4 tree / shrub / hedge / flowers), the `water` material preset, preview additions (eye shots, fog, camera-aware horizon, near-plane clipping) |
| `art_asset` | `scene` block-out from a brief (zones, focal structure, paths), set-dressing archetypes with seeds (E5), tree kinds as archetypes over the E4 builder, `critique {kind:"scene"}` (E8), the place-making skill (E10) |
| `art_planet` | Atmospheric sky presets as equirect or cube maps (pink dusk, golden hour, noon, night) with cloud layers; a cloud-sea texture; nothing about decks |
| `packages/three` | Atmosphere presets (sky dome, sun, hemisphere fill, height fog, bloom, exposure) as a lighting rig per time of day, water material, foliage wind, vista backdrop, instancing at runtime (R3); the headless preview (P0.3) renders with them |

### E1 Scene document (art_model, on the layout model)

```json
{ "action": "create", "name": "garden", "units": "m",
  "scene": { "figure": [2, 0, 6], "ground": "deck", "seed": 4 },
  "paths": [ { "id": "main", "points": [[-18, 6], [0, 2], [20, 0]], "width": 3 } ],
  "parts": [
    { "type": "model", "model": "platform_a", "id": "deck" },
    { "type": "model", "model": "tower_a", "at": [-15.6, 0, -1.2], "on": "deck" },
    { "group": "east", "at": [8, 0, -3], "yaw": 25, "parts": [
      { "type": "model", "model": "planter_a", "at": [0, 0, 0], "on": "deck", "id": "bed1" },
      { "type": "model", "model": "tree_blossom", "at": [-1.4, 0, 0], "on": "bed1" } ] },
    { "scatter": { "models": { "tree_blossom": 3, "tree_round": 1 }, "count": 8,
      "on": "deck", "within": { "polygon": [[-20, -14], [20, -14], [20, 14], [-20, 14]] },
      "keep_clear": ["main", { "circle": [0, 0, 4] }], "min_gap": 3,
      "yaw": [0, 360], "scale": [0.85, 1.15], "seed": 7 } },
    { "scatter": { "models": { "lamp_a": 1 }, "along": { "path": "main", "spacing": 6, "offset": 2.2, "side": "both" } } }
  ] }
```

- `at` in metres when `units:"m"`; `yaw` degrees (sugar for `rotate:[0,yaw,0]`); `on:"<id>"|"ground"`
  drops the object onto the top surface of that part at its x, z (ray down), `at[1]` becomes an offset.
- `group` = a transform node for its children (move a whole corner in one edit).
- `scatter` expands at build, seeded and deterministic: `count` or `density` (per 100 m2), `within`
  (polygon, a part's top, or a bed id), `along` a path, `keep_clear` (path ids, circles, polygons),
  `min_gap` metres, `yaw` and `scale` ranges, `align:"normal"|"up"`. Scatter of a model is always one
  shared mesh (fixes G4's per-copy flowers).
- `paths` = walkable strips (feed `walk_check` and E8) and keep-clear zones.
- `scene.figure` = a 1.8 m figure shown in previews and critique, left out of the export by default.
- Reply adds: `placements` (count per model), `scatter:[{id, placed, rejected:{keep_clear, gap, outside}}]`,
  `overlaps:[{a, b, depth_m}]` (footprint boxes), `floating:[{id, gap_m}]`, `size_m`, `plan` (path of a
  plan image, see E8). Export defaults to `instances:true` for scenes; `zones:[{id, polygon}]` splits
  into per-zone files later (R3).
- Done criterion from the plan (300 objects under 100 lines) is realistic: this plaza's 35 hand placements
  plus four planters of flowers would be about 25 lines with groups and two scatters.
- Can start as soon as P0.1 is merged (metres). Nothing in it needs P1.4.

### E2 Curved architecture (art_model builders)

| Part | Arguments (metres) | Today's equivalent in this spike |
|---|---|---|
| `platform` | `outline:[[x,z,r?],..]` or `shape:"oval"\|"pill"\|"ring"`, `w`, `d`, `thickness:0.8`, `rim:{h:0.3, color}`, `underside:{depth:6, taper:0.4, style:"cone"\|"stepped"\|"ribs"}`, `holes` | 4 parts, 16 lines |
| `ribbon` | `path`, `width:1.6` or `[w0..wn]`, `thickness:0.25`, `up:"world"\|[x,y,z]` (fixes the start-direction flip), `twist`, `count:5`, `spacing:1.8`, `fan:-2`, `accent:{side:"inner"\|"outer"\|"edge", color, width}`, `end:"round"\|"taper"\|"cut"` | 2 tubes, 10 lines, 16k triangles |
| `canopy` | `path` (plan curve), `width:4.5`, `height:4`, `section:"wing"\|"flat"\|"shell"`, `columns:{every:5, r:0.2}`, `edge_light`, `underside` colour | 5 parts, 20 lines |
| `tower` | `plan:"round"\|"rounded_rect"\|outline`, `h`, `r`, `floors:{every:3.5, slab:0.3}`, `glass:{color, opacity}`, `fins:{count:8}`, `crown`, `taper` | 9 parts, 15 lines |
| `curved_wall`, `railing`, `kerb`, `ramp`, `stair_path` | `path`, `h`, `thickness`, `window_band:{from, to, mullion}`, `posts:1.5`, `rise` | railing = posts array + tube |
| `column`, `arch_span` | `from`, `to`, `curve` | not needed here |

Constant-section parts (platform, canopy, tower, railing, kerb, curved wall, stairs, ramp) can be built
now on `shape`, `loft`, `revolve` and `tube` with P1.3's rounded input. Ribbons with varying width, twist
and tapered ends, and roofs whose section changes along the path, need P1.4 (sections along a spline).
Bevels and smooth shading in the smooth style need P1.1 / P1.2.

### E3 Ground and water (art_model builders, water shader in packages/three)

- `shape` gains `holes:[[[x,y,r?],..]]` (needed for pools, ring platforms, planters with soil inset).
- `pool {outline, depth:0.6, rim:{w:0.3, h:0.1, color}, water:{color:"#3fb9cf", preset:"water"}}` and
  `fountain {style:"bowl"|"tier"|"jets", jets:3, h:1.4}`; `channel {path, w, depth}`.
- `bed {outline, kerb:{h:0.45, w:0.25, color}, soil:"#4f8a3c", fill:{scatter...}}` = planter / flower bed,
  with `fill` reusing E1 scatter so flowers follow curved outlines.
- `paving {outline, pattern:"herringbone"|"planks"|"tiles"|"bands", size:[0.6, 0.3], colors:[..], follow:"outline"|"axis", border:{w, color}}`:
  pixel style paints a world-UV texture, smooth style may emit strips.
- Material preset `water`: KHR transmission + ior 1.33, low roughness, `extras.water {flow, ripple}`; the
  runtime shader lives in packages/three, the software preview shows a tinted, slightly reflective
  surface. Can start now except the runtime shader view (P0.3).

### E4 Vegetation (art_model builder, archetype ranges in art_asset, wind in packages/three)

```json
{ "type": "tree", "kind": "blossom", "h": 5.5, "seed": 3,
  "trunk": { "r": 0.28, "lean": 8, "bend": 0.3, "branches": 3 },
  "crown": { "w": 3.2, "clumps": 5, "facets": 1, "colors": ["#f2a6c4", "#e98bb3", "#f7bfd5"] } }
```

Kinds: `blossom`, `broadleaf`, `conifer`, `cypress`, `palm`, plus `shrub`, `hedge {path}`, `flowers {density, colors, h}`
(tiny instanced heads, not greeble domes), `grass {tufts}`. What this spike's hand-built trees prove: trunk
tube + faceted `rock` clumps already reads as the reference's stylisation; the builder only packages it
with seeds. Every tree kind is one shared mesh per variant; far LOD via `impostor {layout:"ring"}`;
wind as a vertex-colour weight read by a packages/three shader. Can start now (no P1.4 or P0.1 needed).

### E5 Set-dressing archetypes (art_asset, after A1)

Bench, lamp post, bollard, sign, wayfinding totem, kiosk, info screen (`screen:{text}|{image:<canvas>}`,
emissive), planter, bin, banner on a pole, glowing rock, parasol table, drinking fountain, railing
section. Each with `seed`, `style:"rounded"|"angular"|"industrial"|"sleek"`, `palette` from the scene,
and sockets for lights. Until A1 lands, a plain parametric version of the first six (no style languages)
is a small package on its own.

### E6 Sky, light and air (packages/three presets, mirrored in the software preview)

```json
{ "sky": "pink_dusk" }
{ "sky": { "preset": "pink_dusk", "sun": { "elevation": 8, "azimuth": 250, "color": "#ffb48a", "intensity": 2.2 },
  "gradient": { "zenith": "#c98aa8", "horizon": "#ffc9a3", "below": "#f2cfcb" },
  "fog": { "color": "#f6c9c0", "near": 40, "far": 600, "height_falloff": 0.02 },
  "bloom": { "threshold": 0.85, "strength": 0.6 }, "exposure": 1.0, "emissive_boost": 1.0 } }
```

- Presets: `noon`, `golden_hour`, `pink_dusk`, `night` (emissives carry the scene). One JSON shared by
  `packages/three` (`createLightingRig("pink_dusk")` plus an atmosphere helper) and the preview.
- Software preview, can be done now: horizon from the camera's pitch (not a fixed image row), linear
  depth fog toward the fog colour, near-plane clipping of triangles instead of skipping them (G14), a key
  light shadow map (already planned as P0.4), emissive tone-mapped instead of clipped to white.
- `art_planet skybox` gains atmospheric presets that bake the same gradient plus a cloud layer to an
  equirect for the runtime background.
- The agent seeing the three.js version needs P0.3.

### E7 Vista (art_model scene field; textures from art_planet)

`vista:{layers:[{kind:"platforms", count:6, distance:[150, 600], height:[-40, 120], seed}, {kind:"cloud_sea", y:-150, color}, {kind:"skyline", distance:900}]}`:
far pieces built as low LODs and ring impostors, faded by E6 fog; the cloud sea as a large plane (needs
the near-plane fix). Depends on E6.

### E8 Scene critique and eye-level previews (art_asset critique, art_model preview)

- `preview {name, eye:true}`: four shots 1.7 m above the walk surface from path points or the compass
  edges, looking at the focal structure; `eye:[{at:[x,z], look:[x,z]}]` for explicit ones, in metres;
  document `views:[{pos, look, fov}]` for every model in the 3d help.
- `preview {plan:true}`: top orthographic map with footprints, ids, paths, the figure, keep-clear zones.
- `art_asset critique {name, kind:"scene"}` checks, each with a failing and a passing fixture:
  `walkable` (deck and paths found, reachable, slopes; "no walkable area" is a problem), `overlap` and
  `floating`, `scale` (bench seat 0.45 m, door 2.1 m, railing 1.05 m against the figure), `empty_area`
  (largest walkable cell with nothing within 6 m), `repetition` (same model, same yaw, regular spacing),
  `focal` (one structure dominant from most eye shots), `palette` (area share of declared colours in eye
  shots, for example white, teal, orange, green, pink), `cost` (triangle share by category: this plaza
  would report "flowers 61 %").
- Needs P0.6 (critique framework) and E1 (ids, paths). The preview parts can start now.

### E9 and E10

E9 can start now: this spike is the expected-poor baseline for "garden plaza" and "landing platform
with a parked ship". E10 (skill) after E5 and E8.

## 6. Recommendation

| Order | Package | Size | Model | Can start | Note |
|---|---|---|---|---|---|
| 1 | **E0 (new) preview fixes for places**: near-plane clipping, depth fog, camera-aware horizon, documented placed cameras, `eye` and `plan` previews, `budget` size for layouts | S | sonnet | now | Cheap and unblocks every later sheet; fold into P0.4 if preferred |
| 2 | E9 scene briefs | S | sonnet | now (with Q2) | Baseline before E1 lands |
| 3 | E1 scene document | L | opus | after P0.1 | The package that matters most for mid-tier models |
| 4 | E4 vegetation | M | sonnet | now, merges after E1 for scatter | This spike shows the recipe |
| 5 | E2a constant-section architecture (platform, canopy, tower, railing, kerb, curved wall, stairs, ramp) | M | opus | now | With P1.3 |
| 6 | E3 ground and water (shape holes, pool, bed, paving, water preset) | M | sonnet | after E2a | Runtime water shader with E6 |
| 7 | E6 sky, light and air | M | opus | after P0.3 | Software-preview half lives in E0 |
| 8 | E8 scene critique | L | opus | after P0.6 and E1 | |
| 9 | E2b ribbons and swept roofs with varying section | M | opus | after P1.4 | The Orison signature shape |
| 10 | E5 set-dressing archetypes | M | sonnet | after A1 (a plain S version earlier) | |
| 11 | E7 vista | S | sonnet | after E6 | |
| 12 | E10 place-making skill | S | sonnet | after E5, E8 | |

**Is Milestone E reachable?** Yes. A place with every element the milestone lists exists today, built by
hand in about 60 calls; the remaining distance is atmosphere, density and authoring effort, all of which
the packages above address with known techniques. The plan's E2 should be split (E2a now, E2b after P1.4),
and an E0 preview package should run first, because every acceptance in Phase E is judged from sheets
and today's sheets cannot show haze, shadows or a cloud sea.

**Biggest risk:** composition at place scale by a mid-tier model. Opus needed two rounds of moving
things and four rounds of camera moves, judged entirely by eye, with no overlap report, no plan map and
no notion of "empty" or "cluttered". Sonnet will either clutter or leave the plaza empty unless E1 and E8
turn placement into numbers it can act on (overlaps, floating, empty area, focal point, scatter reports)
and E10 gives it a block-out order. Second risk: the agent's preview (software, then P0.3 headless three.js
on Windows) not matching what the owner sees for light and haze, which is where most of Orison's look
comes from.

## 7. Files

- `docs/plans/spikes/SE.md`: this verdict.
- `docs/plans/spikes/SE/build.sh`: the command log as a script; `build.log`: its replies (run 4).
- `docs/plans/spikes/SE/iterations.log`: every command run while iterating, with outcomes.
- `docs/plans/spikes/SE/defs/`: 18 component definitions, `plaza.json`, `scene.json`, `kit.json`, the
  ship livery, budget, walk check, export and five preview calls.
- `docs/plans/spikes/SE/sheets/`: `sheet_eye.png`, `sheet_aerial.png`, `sheet_plan.png`,
  `sheet_close.png`, `sheet_kit.png`.
- Not committed: `se_plaza.glb` (2.8 MB) and its meta, rebuilt by `build.sh` under `<home>\exports\`.
