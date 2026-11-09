# plan-fp.md — First-person viewmodels v3: physical 3D gun + hands, rendered to pixel art

Audience: the implementer (Claude Opus 5.5). Follow the steps in section 12 in order. Everything
above section 12 is the specification those steps refer to.

Worktree: `C:\Users\KellHect\orca\projects\Agent-Art-fp2d` (branch `feat/fp2d-v2`). Node ESM, zero
runtime dependencies (do not add any). Tests: `node --test test/`. Docs bundle: `npm run docs:llms`.
Git identity for every commit: `KelpHect <kellhect@gmail.com>` (global config; never pass
`-c user.email`, never `git add -A`; commit only files you changed; commit only when asked).
Scratch / proof output: `C:\dev-overflow\claude-tmp\fp3d\` (never write images into the repo).
CLI bridge for manual runs: `node bin/agent-art.js --home <tmp home> --port 1 tool <tool> '<json>' --out <png>`
(without `--port 1` the call goes to the live server on 7420 and ignores `--home`).

House rules that bind this work:
- Improve, never remove. Every existing `art_fp` / `art_model` action and parameter keeps working
  with the same replies. Existing tests stay green without edits, except the two deliberate
  budget numbers named in step 10.
- No fixed restrictions: every default below (camera, placement, class tables, materials) is an
  overridable default.
- Names in code: the new pipeline is "fp3" (files `src/fp3*.js`, internal ops `fp3_*`).

---------------------------------------------------------------------------------------------------

## 0. Verified facts about the current code (read these before coding)

| What | Where | Why it matters |
|---|---|---|
| FP frame + projection: `FRAME=[384,216]`, `F=180`, eye space cm, x right, y up, -z forward; `project`, `unproject`, `ypr`, `slerpR`, `frameOf`, `fromCols`, vector helpers | `src/fp.js:13-110` | Reuse the vector/matrix helpers. Do NOT change `F` (sweep goldens). fp3 has its own focal length. |
| Cm-scale gun models as ordinary art_model defs: `scale:100, grid:1, origin:'auto'`, gun space origin = grip, -Z = muzzle, +Y up, +X right; sockets `grip support mag_well muzzle muzzle_mount sight optic underbarrel charging pump bolt_handle`; `fp:{kind,class,mag,states,sweep_hide}` | `src/fpkit.js:1-116` (`gunModel`), part helpers `box`, `cyl`, `rail` at `:51-58` | fp3 guns are the same kind of def, so `art_fp sweep`, `art_model preview/export` work on them. |
| `GRASP` table (fingers dir, dorsal dir, palm offset per anchor, gun space) | `src/fpkit.js:84-95` | Seed for the fp3 grasp frames. |
| Build a def into `{def, built, info}`; `info.nodes[].mesh` are node-local meshes, `posedWorld(info, pose, {pre, only, hide})` returns `{world: Map node->3x4, sockets: Map 'socket_<k>' -> {pos, forward, up, matrix}, mesh}` | `src/fpsweep.js:26-32` (`buildRig`), `src/modelrig.js:98-135` (`rigInfo`), `:299-332` (`posedWorld`), `:153` (`resolveOffsets`) | fp3 poses guns with these. Moving parts = named nodes + `poses`. |
| Eye-space G-buffer rasterizer (depth, material id, normal) with NO near-plane clipping (z clamped to 0.5) | `src/fpsweep.js:38-82` (`rasterEye`) | Template for `rasterG`; fp3 adds real near clipping + more channels. |
| Cel paint from material/normal/depth: ramps, bands, spec, selective outline, Bayer dither | `src/fppaint.js:93-137` (`paint`), materials `:16-69` | Template for `stylize`. fp3 keeps its OWN material registry so `MATERIALS` ids and `fpPalette()` do not change. |
| Old FP arms: skeleton with index + three fused fingers + 2 thumb segments, drawn as cached rotated SDF sprites | `src/fparms.js:15-122` (`ARM`, `SHOULDER`, `twoBone`, `handFrame`, `solveArm`) | Reuse `twoBone`, `SHOULDER`. The fused-finger hand is the "stick fingers" source. |
| Clip library per handling class: keys `{f, gun:{st,d,r}, R, L, mag:'in'|'hand'|'hidden', state, e}`, stations, additive layers, events | `src/fpclips.js:17-38` (`STATIONS`), `:74-83` (key helpers), `:86-255` (`gunClips`, `itemClips`), `:257` (`classClips`), `:268-277` (`LAYERS`), `:282-310` | fp3 reuses `classClips(cls)` as default choreography and re-solves it in continuous 3D. |
| Old composition quantises the gun to 10 degree sweep cells and applies 2D anchor corrections | `src/fpclips.js:343-373`, `src/fpops.js:26-28` | Source of jank. fp3 never uses cells. |
| `art_model` render: generic textured raster, no cel pass, triangles with any vertex behind the near plane are dropped | `src/raster3d.js:66-314`, `:144`; `src/modelops.js:607-734` | Not reused for fp3 frames. |
| `art_model` fp templates: 32 px = 1 m, hand = one box, fingers = one box, thumb = one box | `src/modeltemplates.js:56-106` | Why the 3D path looked boxy. Untouched. |
| Hero (round 1) path: 2D pose canvases transformed by 2D similarity transforms | `src/fphero.js:410-560`, `src/fpheroanim.js:184-285` (`presetClip`, `framesOf`), fx `:312-343`, output `:399-416` (`writeSequence`), ops `:602-638` | Root cause of "2D paper". Reuse `writeSequence`, `backed`. |
| FX generators: `normFx(spec)`, `renderFx(o)` -> `{frames:[RGBA], meta:{pivot}}`, cell in `o.cell`; muzzle views `side|front|fp...`; casing, smoke | `src/fx/render.js:17,111`, `src/fx/effects.js:110-252` | fp3 uses `view:'side'` (points +x) and `view:'front'` sprites as textures on 3D cards. |
| Op registration | `src/engine.js:13-23`, `:1024` (`Object.assign(OPS, ...)`) | Add `FP3_OPS` + wrap `fp_animate`, `fp_critique`. |
| Tool schema + description for `art_fp` | `src/mcp.js:375-394` | Step 10. |
| Tool-list size budget `size < 44500` (44408 measured) | `test/quality.test.js:143` | Step 10 raises it deliberately. |
| Help topic `fp` and skill `fp-weapon` | `src/docs.js:417+` (`TOPICS.fp`), `src/skills.js:234` | Step 10 rewrites. |
| Test style: `new Engine({home: tmp})`, `e.run('<op>', args)` | `test/fp2d-v2.test.js:1-40` | Mirror it. |
| Canvas strips are capped at `MAX_SIZE = 8192` px | `src/doc.js:14` | fp3 writes frames as files, not as tall canvases. |
| `box`: `bevel`, `taper` and `insets` are mutually exclusive (throws) | `src/model3d.js:820` | A beveled receiver cannot carry an inset port: ports / seams / panels are SEPARATE parts (4.2). |
| `cylinder`: smooth side normals by default (`flat:true` = facets), `segments` default 12, kit uses 10 | `src/model3d.js:862-890` | Keep smooth normals on round parts; crease detection must not fire on facet edges (6.3.2). |
| `origin:'auto'` keeps part coordinates (shift 0) for colour-textured parts | `src/model3d.js:1671-1680` | Gun space == mesh space; still take every reference from sockets, never from literal `[0,0,0]`. |
| `model_update` REPLACES `def.fp` wholesale (`next[k] = a[k]`) | `src/modelops.js:448` | Always pass the merged `fp` object; `gun {set}` must carry `fp.view3` over (4.1). |
| Class clips use events `pump`, `bolt_up`, ... (not `pump_back` / `pump_fwd`), `layers:['recoil'|'recoil_ads']`, hand keys with `fingers:<preset>` from `FINGERS` and free hands in absolute eye space (`POUCH`, `LOW_L`) | `src/fpclips.js:76-127`, `:268-277`, `src/fparms.js:24-40` | fp3 needs an event map, drops the `recoil*` layers (springs replace them) and maps finger presets to 19 joints (8.2). |
| `ARM.fore` is 29 (not 27), `SHOULDER = {r:[16,-27,5], l:[-15,-22,-13]}` | `src/fparms.js:15-17` | Use the real constants; do not retype numbers. |
| FX: `normFx({size})` sets the cell; muzzle cells per class (`WEAPONS`: shotgun 40, sniper 56; `front` = 0.8x); sprite `blend` may be additive / premultiplied (glow pixels with alpha 0) | `src/fx/render.js:17-60`, `:147-150`, `src/fx/effects.js:30-41` | Flash cards must be generated near 1 texel : 1 px and converted to 1-bit alpha (7). |
| `art_fp` dispatch is `call('fp_' + action)`; `READ_ONLY` is keyed by op name | `src/mcp.js:393`, `src/activity.js:18` | `gun` / `hold` need ops named `fp_gun` / `fp_hold`; the wrapped `fp_critique` stays read-only without a new entry if the wrapper calls the fp3 function directly. |
| Help topics support a short core + on-demand sections (`{topic, section}` / `full:true`) | `src/docs.js:472-533` | `TOPICS.fp` must use it (10); do not ship one long text. |

Evidence of the failures (look at all of them before step 1):
`C:\dev-overflow\claude-tmp\showcase3\panel.png`, `...\showcase3\friction.md`,
`C:\dev-overflow\claude-tmp\fp2d-v2\proof\contact.png`, `...\proof\hero_hip_guides.png`, `...\proof\notes.md`.

---------------------------------------------------------------------------------------------------

## 1. Diagnosis: why attempts 1 and 2 failed (tool and workflow, not execution)

1. The source of truth was a drawing. Attempt 1: a hand-drawn side key extruded by an external
   script into views. Attempt 2: a side-view design canvas "stamped" through a 2D card map
   (`fphero.js:155 cardMap`) into the game frame. A side elevation contains no top face, no rear
   face and no depth, so no transform of it can show a gun going into the screen. The result is a
   side view on a slanted card: "2D paper", "drawn sideways". The tool asked the agent for the one
   thing an LLM cannot do reliably: keep the perspective of a rigid object consistent across views.
2. Animation was 2D similarity transforms of that card (`presetClip`: x, y, rot, scale). ADS was the
   hip drawing moved to the centre; inspect was a slide + rotation in the picture plane; reload
   switched between two drawings. Nothing ever changed viewing angle, so nothing read as 3D.
3. FX were placed from 2D anchors with an aim rounded to 10 degrees (`fpheroanim.js:316`), and the
   2D "bore" was a side-view axis, not the projected barrel axis. Flash direction and barrel
   direction were two unrelated numbers.
4. Hands were flat SDF blocks ("mitten" shapes, `fphero.js:226 handShapes`) split into `back` and
   `front` by convention, not by depth. There is no geometry to decide that the palm is behind the
   grip and the fingers are in front, so the layering was a guess. Fingers had no joints that stop
   on a surface, so they read as sticks.
5. The existing 3D pieces were never joined into one render: the kit gun exists in cm
   (`fpkit.js`), a G-buffer rasterizer and a cel painter exist (`fpsweep.js`, `fppaint.js`), a 3D
   clip solver exists (`fpclips.js`), but the output path quantises the gun to 10 degree cells,
   draws arms as rotated 2D sprites, and composites in 2D. And the only guns in that path were
   the class kit guns, so the result "looked like the stock rifle".
6. Critique measured what the 2D pipeline could measure (density, colour count, pops). It had no
   rule for "barrel points into the screen", "flash is on the bore axis", "palm behind grip", so
   attempt 2 passed with one warning while being wrong on every point the owner cares about.
7. Guns looked fake because nothing taught or enforced what makes a gun a gun: no bore line, no
   ejection port, no trigger guard, no fasteners, one material, no moving parts.

Conclusion (adopted): the gun and the hands are PHYSICAL 3D OBJECTS. The agent describes them as
parts and parameters (which LLMs do well); the tool renders every frame through one first-person
perspective camera and one z-buffer, then stylises the G-buffer into pixel art. Perspective,
layering, FX alignment and animation consistency become properties of the construction instead of
things the agent has to paint. This is the classic pre-rendered viewmodel technique (90s shooters
rendered or photographed a physical model per frame, then cleaned it up at low resolution; modern
retro shooters render low-poly viewmodels with nearest-texel textures at low resolution). What
keeps it from looking like a generic 3D render is section 6.

---------------------------------------------------------------------------------------------------

## 2. Pipeline overview

```
art_fp gun    blocks (receiver, barrel, mag, stock, action, sights, details) + materials + wear
              -> art_model def (cm) with sockets, moving-part nodes, state poses, fp.v3 meta
              -> realism report + preview sheet (side / top / 3-4 rear fp / 3-4 front)
art_fp hold   arms look + grasps + placement
              -> grip solver (contact march) per grasp, stored on the gun def (fp.view3)
              -> still of any pose (hip / ads / reload / inspect keys) with debug overlays
art_fp animate (name = an fp3 gun)
   per clip, per frame:
     solve pose (gun P/R, moving parts, hands on grasps, arm IK, fov)      src/fp3anim.js
     build scene meshes in eye space                                        src/fp3hand.js, fp3gun.js
     rasterG: gun-only and hands-only G-buffers (near-clipped)              src/fp3raster.js
     merge by depth -> combined G-buffer
     stylize (materials, wear in object space, bands, outlines)             src/fp3style.js
     fx from sockets (flash cards, flash light, casing mesh, smoke)         src/fp3fx.js
     split into layers back / gun / front / fx (+ depth, ids)               src/fp3ops.js
   -> PNG sequences, layer sequences, sheets, GIFs, manifest JSON, contact sheet
   -> critique (section 9) embedded; pass is required for "ship it"
art_fp critique (name = an fp3 gun)  -> the same rules, read-only
```

Coordinate conventions (all fp3 code):
- Eye space: cm, origin = eye, +x right, +y up, -z forward (same as `fp.js`).
- Gun space: cm, origin = trigger-hand grip anchor (web of the hand, top rear of the grip),
  -Z = muzzle, +Y = up, +X = right (same as `fpkit.js`).
- Screen: px, origin top-left, y down. `sx = W/2 + f*x/(-z)`, `sy = H/2 - f*y/(-z)`,
  `f = (H/2)/tan(fov/2)`, `fov` = vertical field of view in degrees.
- Agent-facing gun coordinates use `[fwd, up]` or `[fwd, up, right]` in cm: `fwd` = distance toward
  the muzzle from the grip anchor (model z = -fwd), `up` = model y, `right` = model x.

Defaults:
- Frame `[384, 216]`. Any `[w, h]` from 96x54 to 640x360 is allowed (`size`).
- Viewmodel `fov` 50 (f = 231.6 px at h 216). This is the viewmodel camera; the world camera is the
  game's business. The manifest writes `fov` per frame (it changes in ADS).
- Near plane 3 cm with real polygon clipping.
- Light: directional, fixed in eye space, start value `norm([-0.5, 0.8, 0.25])` (upper left, from
  behind the viewer; mirrored in x for `left_handed`), ambient 0.18. Fixed in eye space so shading
  changes as the gun turns. Contract (tested in step 2, tune the vector until it holds): at the
  default hip pose the three visible box planes (top, near side, rear) land on three DIFFERENT
  ramp indices, top brightest. `[-0.55, 0.7, 0.45]` from `fp.js` puts side and rear on one step
  (I = 0.64 / 0.55), which flattens the gun into a card.
- Hip placement: grip anchor at screen fraction `[0.70, 0.90]`, bore toe-in 4 deg, pitch up 3 deg,
  cant 7 deg, depth solved so the viewmodel extent is 0.40 (definition in 5.2).
- Coverage sampling `style.ss` 2 (G-buffer at 2x, resolved by coverage vote, 6.1): keeps thin
  parts and edges stable. Still no colour averaging anywhere.

---------------------------------------------------------------------------------------------------

## 3. Agent-facing workflow (target: 14-22 calls, hard ceiling 30)

```
 1  art_help {topic:"fp"}
 2  art_fp gun {name:"rattlepipe", class:"shotgun", blocks:[...], wear:{level:0.7}}       -> preview sheet + realism report
 3  art_fp gun {name:"rattlepipe", set:{...}}            (0-3 iterations on what the report lists)
 4  art_draw ... on a small canvas (optional decal: tally marks, stencil)                 (0-2 calls)
 5  art_fp gun {name:"rattlepipe", decals:[{canvas:"rp_tally", on:"receiver", face:"left", at:[6,1.5], size:3}]}
 6  art_fp hold {name:"rattlepipe", arms:{glove:"fingerless_leather", sleeve:"canvas_jacket", wraps:true}}  -> hip still + grip report
 7  art_fp hold {name:"rattlepipe", pose:"ads", debug:true}       (stills of ads / reload / inspect keys: 2-4 calls)
 8  art_fp animate {name:"rattlepipe", out:"fp/rattlepipe"}      -> GIFs, frames, layers, manifest, contact, critique
 9  art_view / Read the GIFs and contact sheet (2-4 calls)
10  fix what the critique lists (gun set / hold grips / animate clips overrides), animate again (1-3 calls)
```

Shortest valid path (what a weak model does first; must already produce a passing, shippable set):
```
art_fp gun {name:"x", class:"shotgun", archetype:"pipe_pump"}   -> full block list echoed in the reply (edit it)
art_fp animate {name:"x"}                                        -> solves the hold itself when fp.view3 is missing
```
- `archetype` (optional starter, never the result): `pipe_pump | scrap_bolt | tape_smg | slab_pistol |
  break_single | box_lmg | pipe_launcher | scrap_carbine` (one or two per class; `BLOCKS3.archetypes`).
  It only fills `blocks`; the reply returns the expanded `blocks` so the agent patches with `set` /
  `add` / `remove`. A gun that is still an unedited archetype gets warn R12b ("change >= 2 blocks").
  `seed` varies the archetype's free numbers (lengths, detail positions) inside the R ranges.
- `animate` without a stored hold runs the `hold` solve with defaults (and stores it); `hold` stays
  the call for looking at stills and tuning.
- Iteration is partial: `animate {name, clips:["fire"]}` re-renders only those clips and MERGES them
  into the existing manifest / contact sheet (other clips' files stay). A full run is only needed
  when the gun, the hold or `style` changed (the reply says `stale:[clips]` in that case).
- Replies stay small: `gun` returns only failing realism rules + `realism:{pass, passed:"12/13"}`;
  `animate` / `critique` group issues per rule and clip with frame ranges (`frames:"3-9"`), worst
  first, at most 12 lines + `more:n`; full detail is in the manifest file. Target reply sizes:
  gun <= 900 chars, hold <= 700, animate <= 1500 (plus the image).

The agent never draws a frame. It may draw decal canvases (texture space, step 4) and it tunes
numbers. Reference silhouettes: `gun {guide:"<canvas>"}` shows a side-view reference as a ghost
behind the side elevation in the preview only; it is never rendered into frames and the
originality rule (R12) still applies.

### 3.1 `art_fp gun`

```json
{"action":"gun","name":"rattlepipe","class":"shotgun",
 "blocks":[
  {"kind":"receiver","len":24,"h":6.2,"w":3.8,"at":[-4,-1.5],"bevel":0.4,"material":"paint_od",
   "port":{"at":[8,3.2],"len":6.5,"h":2.2},"pins":[[2,1],[9,0.6],[16,1]],"welds":[{"from":[19,-1.5],"to":[19,4.7]}]},
  {"kind":"barrel","len":46,"r":1.35,"profile":"pipe","material":"pipe_galv","crown":"sawn"},
  {"kind":"mag","type":"tube","len":36,"r":1.2,"material":"steel_blued"},
  {"kind":"shroud","type":"pump","len":15,"r":2.3,"at":[26],"material":"wood_pale","grooves":5},
  {"kind":"grip","type":"sawn","rake":22,"len":10.5,"w":3.3,"material":"wood_walnut"},
  {"kind":"stock","type":"none"},
  {"kind":"trigger","guard":"bent_rod"},
  {"kind":"action","type":"pump","travel":9},
  {"kind":"sights","type":"bead"},
  {"kind":"detail","type":"tape","on":"barrel","at":[30],"len":7,"material":"duct_tape"},
  {"kind":"detail","type":"clamp","on":"barrel","at":[44]},
  {"kind":"detail","type":"sling_mount","at":[2,-2.5]},
  {"kind":"detail","type":"rag","on":"grip","material":"rag_cloth"}],
 "wear":{"level":0.7,"rust":0.6,"edge":0.8,"grime":0.5,"scratches":0.5,"seed":7},
 "guide":null,"preview":true}
```
- `class` (default `rifle`): one of `GUN_CLASSES`; picks default clips, default block sizes, flash
  variant and class length ranges. It never forces a layout.
- `blocks`: full list (create) ; `set:{<block id>:{...}}`, `add:[...]`, `remove:[ids]` patch an
  existing gun. Block id = `kind`, or `kind#n` for repeats (`detail#2`), or an explicit `id`.
- Every block field has a class default; `{"kind":"barrel"}` alone is valid.
- Reply: `{gun, model, parts, sockets:[...], moving:[...], dims:{length, height, width},
  realism:{pass, score, rules:[{id, ok, measured, want, fix}]}, image, next}`.
  `image` = 2x2 sheet: side elevation with cm ruler + socket marks (+ guide ghost), top elevation,
  stylised 3/4 rear fp view at the default hip placement in a 384x216 frame, stylised 3/4 front.

Block catalogue (section 4 gives geometry): `receiver`, `barrel`, `shroud` (types `tube`,
`box`, `wood`, `pump`, `vented`, `none`), `mag` (`box`, `curved`, `drum`, `tube`, `internal`,
`none`), `grip` (`pistol`, `straight`, `sawn`, `wrapped`), `stock` (`fixed`, `skeleton`, `rebar`,
`wire`, `sawn`, `none`), `trigger` (guard `loop`, `bent_rod`, `none`), `action` (`bolt`,
`charging`, `pump`, `slide`, `hammer`, `break`), `sights` (`irons`, `notch_post`, `ghost_ring`,
`bead`, `scope`, `pipe_scope`, `none`), `detail` (`tape`, `wire`, `rag`, `clamp`, `weld`,
`rivets`, `screws`, `plate`, `sling_mount`, `rail`, `bayonet_lug`, `shell_holder`).

### 3.2 `art_fp hold`

```json
{"action":"hold","name":"rattlepipe",
 "arms":{"skin":"#c48a66","glove":"fingerless_leather","sleeve":"canvas_jacket","sleeve_color":"#5b5a3e","wraps":true,"scale":1.0},
 "grips":{"R":{"at":"grip"},"L":{"at":"pump","grasp":"pump"}},
 "place":{"grip":[0.70,0.90],"extent":0.40,"toe_in":4,"pitch":3,"cant":7,"fov":50},
 "pose":"hip","debug":true,"size":[384,216]}
```
- All fields optional. First call solves and stores `fp.view3 = {arms, grips, place, solved}` on
  the gun model. Later calls patch it.
- `grips.<R|L>`: `{at:<socket>, grasp?:<GRASP3 name>, off?:[fwd,up,right], roll?:deg, lean?:deg,
  trigger?:"indexed"|"on", curl?:0..1 (scales how far the fingers close; default 1 = to contact),
  joints?:{index:[mcp,spread,pip,dip], ...} (explicit angles for named fingers: the escape hatch
  when the solver result is wrong; skips the march for those fingers)}`. Default R = `grip` (trigger hand), L = `support` (or `pump` when an
  action block of type pump exists; `support_pistol` cup for class pistol).
- `pose`: `hip | ads | reload | reload_mag_out | inspect_left | inspect_right | inspect_top | fire_peak |
  <clip>@<frame>` -> a still of that pose.
- `debug:true` overlays: crosshair, bore line projected to its vanishing point, socket marks,
  contact points (green) and penetrations (red), joint dots, the extent box.
- Reply: `{gun, pose, grips:{R:{contacts, air, palm_gap, penetration, wrist}, L:{...}},
  placement:{grip_px, muzzle_px, extent, coverage, bore_deg}, checks:[...failing rule ids...],
  image, next}`. `image` = the still at zoom 2 over the preview backdrop.
- `hold {name, pose, canvas:"<name>"}` (fold-in of the hero path) also writes the still into a
  hero-compatible pose canvas (layers `back`, `gun`, `mag` (empty), `front`, anchors grip / muzzle /
  support / mag_well / eject / sight with axes, `meta.fphero` as `fp_hero` writes it,
  `fphero.js:433-487`). The 2D hero path can then paint over and animate that canvas.
  Name rule: the hero set name derived from `canvas` must differ from the gun name (error with a
  suggestion, e.g. `rattlepipe_paint_hip`), otherwise `animate {name}` could not reach the hero
  set (the fp3 gun wins the overload).

### 3.3 `art_fp animate` (overloaded: `name` is an fp3 gun)

```json
{"action":"animate","name":"rattlepipe","out":"fp/rattlepipe",
 "clips":["idle","walk","fire","reload","ads_in","ads_idle","fire_ads","inspect","draw","holster","turntable"],
 "style":{"palette":null,"colors":40,"dither":"texel","outline":"selective","texel":"auto","snap":"pixel"},
 "output":{"layers":true,"depth":false,"ids":false,"sheet":true,"gif":true,"zoom":2,"background":"#2b2f38"},
 "fx":true}
```
- `clips`: array of names (defaults per class), or an object `{<clip>:{...override...}}` (section 8.2).
- `fx`: `true` | `false` | `{flash:{variant, size, seed}|false, casing:{...}|false, smoke:{...}|false, light:true}`.
- Reply: `{set, root, manifest, contact, frame, clips:{<clip>:{frames, fps, gif, events, fx}},
  critique:{pass, summary, issues:[...], metrics}, image (contact sheet), next}`.
- When `name` is a hero set (round 1), the existing hero `fp_animate` runs unchanged.

### 3.4 `art_fp critique {name}` (overloaded the same way): renders in memory, returns section 9.

---------------------------------------------------------------------------------------------------

## 4. The gun: original designs from a real-component kit (`src/fp3gun.js`)

### 4.1 Output
`gunDef3(spec) -> art_model def`: `{name, parts, scale:100, grid:1, origin:'auto', sockets, poses,
fp:{kind:'gun', class, mag, states, v3:{blocks, wear, decals, dims, families, moving, scope?}}}`.
Created with `this.run('model_create', {...def, overwrite:true}, source)` exactly like `fp_kit`
does (`src/fpops.js:445-462`; `fp` is in `MODEL_KEYS`, `modelops.js:425`). Each block emits
ordinary art_model parts (`box` with `bevel`, `cylinder`, `shape` with `plane:'zy'` for side
profiles, `tube` for rods / guards / wire / welds, `lathe` not needed), using the part helpers
copied from `fpkit.js:51-58`. Part `texture` = the material's albedo hex (fp3 material registry,
section 6.2). Every part carries `name` = block id only for moving nodes (see 4.3); static parts
stay unnamed children of the root so the node tree stays small. A per-part material/family lookup
is kept by albedo hex (unique hex per fp3 material; registry enforces uniqueness by nudging the
blue channel by 1 on collision).
- `gun {set|add|remove}` rebuilds the def with `model_create {overwrite:true}`: copy the stored
  `fp.view3.{arms, grips, place}` into the new def and delete `fp.view3.solved` (grasps re-solve on
  the next `hold` / `animate`). Losing the hold on every gun edit would double the call count.
- Round parts: `segments` 16 for r >= 1 cm, 12 below, smooth normals (never `flat`), so barrels
  shade as one form instead of facet stripes.
- Thin-part floor (so details do not blink in and out at 384x216): every tube / cylinder / box
  thickness is raised at build time to `>= 1.3 px` at the default hip depth of its position:
  `t_min = 1.3 * (31 + max(0, fwd)) / 231.6` cm (0.17 cm at the grip, 0.43 cm at 46 cm forward).
  The reply lists what was thickened (`thickened:["detail#2 wire r 0.12 -> 0.2"]`).

### 4.2 Blocks -> geometry (cm; all numbers are defaults, override by field)

Bore line: `bore_up` = height of the barrel axis above the grip anchor. Default per class:
pistol 3.2, smg 4.6, rifle 5.2, dmr 5.2, shotgun 4.6, lmg 5.6, sniper 5.0, launcher 6.5.
The receiver's `at:[fwd, up]` is its rear-bottom corner; the bore must pass inside it (R1).

- `receiver` `{len 22, h 6, w 3.4, at [-4,-1.5], bevel 0.35, profile?, port?, pins?, welds?, seam?:true}`:
  beveled box, or `shape plane:'zy'` extruded to `w` when `profile:[[fwd,up],...]` is given.
  `port` = ejection port. `box` cannot combine `bevel` with `insets` (`model3d.js:820`), so build it
  from separate parts: a `steel_dark` floor panel 0.02 proud of the right face, framed by four
  0.12 proud lip strips of the receiver material (reads as a recess: lit lip, dark floor), with
  the `bolt` node's body visible on the floor; emits socket `eject`
  at the port centre on the right face, `look:[1,0.35,0]` (out and up). `pins`: short octagonal
  cylinders r 0.28, proud 0.12 on both sides. `seam:true`: a 0.12 deep, 0.15 wide groove line
  (thin dark box strip proud 0.02) along the receiver at 55% height on both sides.
  `welds`: `tube` paths with r 0.22 and radius noise (alternate r 0.18 / 0.26 every 0.5 cm), material `weld`.
- `barrel` `{len 40, r 0.9, profile 'round'|'octagon'|'pipe', crown 'flat'|'sawn'|'brake'|'threaded', material}`:
  cylinder along -Z from the receiver front at `bore_up`; `pipe` adds a hollow look: the muzzle
  face is a ring (outer cylinder + inner dark cylinder r*0.72, 0.6 deep, material `bore_dark`).
  `sawn` crown: the last segment ring is cut at 6 deg. `brake`: 3 slots. Emits socket `muzzle`
  at the muzzle face centre, `look:[0,0,-1]`, and `muzzle_mount`.
- `shroud` types: `tube` (cylinder r, optional `vents:{count,rows}` as dark inset boxes),
  `box`, `wood` (beveled box with a tapered underside), `pump` (cylinder + `grooves` rings; a
  moving node `pump`, socket `pump` at its bottom centre), `vented` (perforated: rows of dark
  discs). Emits socket `support` at bottom centre and `underbarrel`.
- `mag` types: `box {len(h) 12, w 2.4, d 6, at [fwd], rake 8}`, `curved` (3 box segments with 6 deg
  steps), `drum {r 6, w 5}`, `tube` (under-barrel tube, not removable; reload = shells),
  `internal` (no visible mag; reload = stripper clip or single rounds), `none`. Removable mags are
  the node `mag`; socket `mag_well` at the well mouth, `look:[0,-1,0]` (insertion axis reversed).
  A visible top cartridge (brass, r 0.45) sits in the mag lips when the mag is out.
- `grip` types: `pistol {rake 17, len 10, w 3.0, d 3.4}` (raked beveled box below the anchor),
  `straight` (wrist of a stock), `sawn` (cut-down stock: pistol grip shape with a raw sawn end,
  end face material `wood_raw`), `wrapped` (adds tape bands). The grip top-rear is the origin.
- `stock` types: `fixed {len 26, drop 3}`, `skeleton` (2 tubes + butt plate), `rebar` (bent
  ribbed rod: `tube` with ring bumps every 1.2 cm, + a welded butt plate), `wire` (folding wire),
  `sawn`, `none`. Named node `stock`; `fp.sweep_hide:['stock']` as the kit does.
- `trigger` `{guard:'loop'|'bent_rod'|'none', at?}`: node `trigger` (small curved box, pivot at
  its top, pose `trigger_pulled` rot -18 deg) at `[2.3, -0.2]` forward of the anchor by default;
  guard = `tube` path r 0.2 around it. Socket `trigger` at the trigger face centre.
- `action` types (each = a moving node + state poses + a socket for the operating hand):
  - `bolt` (turn-bolt): node `bolt` with a handle knob; poses `bolt_up` (rot 60 deg about the
    bore), `bolt_back` (up + back `travel` 8); socket `bolt_handle`.
  - `charging` (self-loader): node `bolt` (carrier visible in the port) + node `charging_handle`;
    poses `bolt_back` (travel 5.5), `charging_back`; socket `charging`.
  - `pump`: the `shroud` pump node slides back `travel` 9; pose `pump_back`; action bars
    (2 thin boxes) link pump and receiver; node `bolt` in the port moves back with it.
  - `slide` (pistol): node `slide` covering the barrel; poses `slide_back` (travel 4), `slide_locked`.
  - `hammer`: node `hammer` pivoting at the receiver rear; poses `hammer_cocked` (-40 deg), `hammer_down`.
  - `break`: barrel group pivots down 30 deg; pose `break_open`.
  `fp.states` lists the pose names, as the kit does.
- `sights`: `irons` / `notch_post` / `ghost_ring` / `bead` emit a rear element (not for `bead`) and
  a front post/bead, sockets `sight` (rear aperture/notch centre) and `front_sight` (post tip).
  Both lie on a line parallel to the bore, `sight_up` above it (default 3.4; bead 1.6).
  `scope {len 24, r_tube 1.3, r_ocular 1.9, r_objective 2.1, up 4.6, zoom 2.5, eye_relief 7,
  reticle:'cross'|'duplex'|'dot'|'chevron'|'<canvas>', rings:2}`: tube + ocular bell + objective
  bell (cylinders with `r_top/r_bottom`), two ring mounts, lens discs material `glass_lens`
  recessed 0.5; sockets `scope_eye` (on the scope axis, `eye_relief` behind the ocular lens,
  `look:[0,0,-1]`), `scope_ocular` (ocular lens centre), `sight` = `scope_eye`.
  `pipe_scope`: same sockets, built from a straight pipe + tape + hose clamps, cracked lens decal.
  `fp.v3.scope = {zoom, r_ocular, r_lens, reticle}`.
- `detail`: `tape {on, at:[fwd], len, material}` = a sleeve r+0.12 around a round block or a
  band box around a box block, with a diagonal edge step (two offset sleeves) and a loose tail
  (small box); `wire` = helical `tube` r 0.12, pitch 0.5; `rag` = 3 overlapping soft boxes with a
  hanging tail; `clamp` = hose clamp ring + screw housing box; `rivets` / `screws`
  `{on, row:[[fwd,up],[fwd,up]], count}`; `plate` = bolted patch (0.25 thick beveled box + 4
  screws); `sling_mount` = small `tube` loop; `rail`; `bayonet_lug`; `shell_holder` (side saddle
  with 4 shells, materials `shell_red` + `brass`).

Auto-added when absent (and reported): `eject` socket (receiver right, 40% along), `trigger`,
`sight`/`front_sight` (on the receiver top / barrel end), `support` (handguard or barrel bottom,
`[18, bore_up-2.6]`), `mag_well`.

### 4.3 Moving parts contract
Moving nodes: `trigger, bolt, charging_handle, pump, slide, hammer, mag, stock, break`. Each has
pose states. The clip solver (8.3) drives them per frame by blending state poses, never by
swapping drawings. Fire clips MUST move the action (rule A6).

### 4.4 Realism report (`realism3(def) -> {pass, score, rules}`), also part of critique
All measured on the built def (block table + mesh bounds), gun space cm. Fail = `ok:false`
with a concrete `fix` string naming the block and field.

| id | rule | pass condition |
|---|---|---|
| R1 | bore line | barrel axis passes inside the receiver box (chamber); barrel rear within 0.5 of the receiver front or inside it |
| R2 | thickness (not paper) | receiver `w` 2.6-4.5; total x extent >= 3.2; every block except `detail` has all three dimensions >= 0.3 |
| R3 | proportions | overall length inside the class range (pistol 16-28, smg 35-70, shotgun 45-110, rifle 60-105, dmr 85-120, lmg 90-125, sniper 90-130, launcher 60-110); barrel >= 25% of length (pistol >= 35% inside slide); receiver h 4.5-7.5; grip len 8.5-12, w 2.6-3.6 |
| R4 | trigger reach | trigger socket 1.5-4.5 forward and -1.5..1.5 up of the grip anchor; a guard exists unless `guard:'none'` was explicit (then warn) |
| R5 | ejection | an `eject` socket on the receiver side, within the bolt travel span; a visible port part exists (not just the auto socket) |
| R6 | feed | a mag / tube / internal feed exists; `mag_well` below the bore and within the receiver span (or tube under the barrel) |
| R7 | sights | `sight` and `front_sight` on a line within 0.5 deg of the bore, 1.2-7 above it (scope 3.5-7), front sight >= 12 forward of rear (not scopes) |
| R8 | moving parts | >= 1 action node with travel >= 1.5 cm or >= 25 deg; trigger node exists |
| R9 | material separation | >= 3 materials from >= 2 families, one of them `metal`; no single material covers > 70% of surface area |
| R10 | fasteners and seams | pins + rivets + screws + welds + clamps >= 6; >= 70% of box parts have bevel > 0; >= 1 seam / panel line / port inset |
| R11 | attachment | every block bounding box touches or overlaps another block's box within 0.3 (nothing floats) |
| R12 | originality | side-silhouette IoU (128x64 orthographic mask, bbox-normalised) against every kit gun of `GUN_CLASSES` (`gunModel(cls)`) < 0.80 |
| R13 | stock / length of pull | if stocked: trigger to butt 28-38; if `none` / `sawn`: grip must be `pistol` / `sawn` / `wrapped` |

| R12b | not the starter (warn only) | side-silhouette IoU against the unedited `archetype` output < 0.90, or >= 2 blocks differ from it |
| R14 | readable at game size (warn only) | no part needed the thin-part floor by more than 2x; >= 4 details (pins, port, clamp, tape, sights, guard) project to >= 3 px in the hip still |

`score` = passed / total. `gun` replies list only the failing rules (+ `passed:"n/13"`);
`pass:false` does not block creation, but `animate` critique fails while any R rule fails.

---------------------------------------------------------------------------------------------------

## 5. Hands, arms, grip solver, placement (`src/fp3hand.js`, placement in `src/fp3anim.js`)

### 5.1 Hand model (right hand; left = mirror in x). Units cm at `arms.scale` 1.0

Hand frame `Hf`: origin = palm centre; `f` = toward the fingers (wrist -> knuckles); `n` = palm
normal, out of the palm (toward the held object); `s = cross(f, n)` normalised (for the right
hand `s` points to the thumb side; verify in a test and flip the sign once if needed).

Bones:
- Palm: length 10.0 (wrist to middle MCP), width 8.6 at the knuckles, 7.2 at the wrist, thickness
  2.8 (gloved 3.2). Wrist point = origin - 5.0 f.
- Fingers, MCP origin relative to palm centre `(along s, along f, along n)`:
  index (3.0, 4.7, 0), middle (1.0, 5.0, 0), ring (-1.0, 4.6, 0), pinky (-2.9, 3.9, 0).
  Phalanx lengths [proximal, middle, distal]: index [4.6, 2.6, 2.2], middle [5.0, 3.0, 2.3],
  ring [4.6, 2.8, 2.3], pinky [3.6, 2.0, 2.0]. Radii base -> tip: index 0.95 -> 0.75,
  middle 1.0 -> 0.78, ring 0.92 -> 0.72, pinky 0.80 -> 0.62 (gloved segments +0.12).
  Joints: MCP flex -20..90 (rotation about `s`, positive toward `n`), MCP spread -12..12 (about
  `n`), PIP 0..105, DIP 0..75. Default coupling DIP = 0.67 * PIP unless the solver sets it.
- Thumb: CMC at palm centre + (2.9 s, -3.6 f, 0.9 n). Metacarpal 4.6 (r 1.25), proximal 3.4
  (r 1.05), distal 2.8 (r 0.95). CMC: abduction 0..60 (away from the palm plane, toward `n`),
  opposition -10..50 (swing across the palm, toward -s). MCP 0..55, IP -10..80.
- 19 joint angles per hand: 4 x (mcp, spread, pip, dip) + (abd, opp, mcp, ip) - stored as a flat
  object `{index:[mcp,spread,pip,dip], middle:[..], ring:[..], pinky:[..], thumb:[abd,opp,mcp,ip]}`.

Mesh (`handMesh(pose, look) -> drawables`), smooth normals:
- Phalanx = tapered capsule, 8 sides, 2 hemisphere rings per cap. A joint sphere (r = 1.06 x the
  larger radius) at every joint hides gaps. Distal phalanx: fingertip pad slightly flattened on
  the palmar side (scale n by 0.9).
- Palm = loft of 6 superellipse cross-sections (exponent 3.2) from wrist to knuckle line, plus
  thenar pad (ellipsoid 4.2 x 2.6 x 1.6 at the thumb base, palmar side), hypothenar pad, and 4
  knuckle bumps (spheres r 0.9, 60% sunk) on the dorsal side.
- Forearm = loft of 7 elliptical sections from the wrist (3.3 x 2.6) to the elbow (4.6 x 4.2),
  length 27; upper arm capsule 30 (r 5.4 -> 4.6), usually off-frame. Shoulders:
  `SHOULDER` from `fparms.js:17`, poles from `:18`; elbow from `twoBone` (`fparms.js:55`).
  Forearm sections are oriented by the elbow->wrist axis with the hand `n` as twist reference.
- Sleeve: forearm loft radius +0.5 with fold rings (radius +0.25 every 2.4 cm, sine profile), cuff
  ring at 4.5 cm from the wrist. `wraps:true`: bandage band 6 cm wide below the cuff with diagonal
  strips (material `bandage`).
- Per-triangle material by region (decided in the bone's local frame, so it is stable under pose):
  `glove` (palm, back of hand, proximal phalanx up to 55% of its length for fingerless gloves; the
  whole finger for `glove:"full"`), `glove_seam` (a 0.3 cm ring at the glove cut and across the
  knuckles), `skin` (the rest of the fingers, thumb past 50% of its proximal), `nail` (dorsal
  face of the last 45% of each distal phalanx: triangles whose local normal has dorsal component
  > 0.6), `sleeve`, `cuff`, `bandage`. `glove:"none"`: everything skin, knuckle creases as a
  `skin_dark` ring at PIP.
- Every vertex carries `rest` = its position in its own bone's local frame + a per-bone offset
  `(1000 * boneIndex, 0, 0)` so object-space detail never matches between bones.
- Drawable classes: `hand_r`, `hand_l` (palm + fingers + thumb), `arm_r`, `arm_l` (forearm, upper
  arm, sleeve). Segment ids per triangle: `palm, index1..3, middle1..3, ring1..3, pinky1..3,
  thumb1..3, fore, upper` (used by layering and critique).

Arm looks (`arms`): `skin` hex or `light|mid|dark`; `glove`: `fingerless_leather | fingerless_knit |
full_leather | wraps | none`; `sleeve`: `canvas_jacket | wool | hoodie | bare | rolled` (`rolled`
ends the sleeve 12 cm from the wrist, skin below); `sleeve_color`, `glove_color`; `wraps`; `scale`
0.85-1.2; `watch:true` adds a strap + face on the left wrist.

### 5.2 Placement (`placeHip(view) -> {P, R, fov}`)
- Hip orientation from angles: `b = norm([-tan(toe_in), tan(pitch), -1])` (bore direction in eye
  space for a right-hand hold; toe-in turns the muzzle toward the frame centre),
  `u0 = [-sin(cant), cos(cant), 0]` (top leans toward the centre), `Zg = -b`,
  `Xg = norm(cross(u0, Zg))`, `Yg = cross(Zg, Xg)`, `R = fromCols(Xg, Yg, Zg)`.
  Test (not the formula) is the contract: with `toe_in > 0` the projected muzzle is closer to the
  frame centre than with `toe_in = 0`; with `pitch > 0` it is higher; `cant > 0` moves the top of
  the receiver toward the centre.
- Grip ray: the eye ray through screen point `place.grip` (fractions of the frame). `P = ray * d`.
- Extent: bounding box of pixels of classes gun + hand_r + hand_l (not arm) in the hip still;
  `extent = max(bw / W, bh / H)`. Solve `d` by bisection in [20, 60] cm until
  `|extent - place.extent| <= 0.01` (default target 0.40). Store `d` in `fp.view3.solved.hip`.
- `left_handed:true` mirrors `place.grip` x, toe-in and cant signs, and swaps R / L roles.
- Every station other than hip and ads is defined relative to the hip (8.1).

### 5.3 Collision structure (`triGrid(tris) -> {dist(p, rmax) -> number}`)
- Per gun node (root + each moving node), node-local triangles in a uniform grid, cell 1 cm; each
  cell lists triangles whose box overlaps it. `dist(p, rmax)`: unsigned distance to the nearest
  triangle within `rmax` (search the cells within `ceil(rmax)`), else `Infinity`.
- `gunDist(p_gun, state, rmax, exclude?)`: min over nodes; `p` is transformed into each node's
  local frame with the inverse of that node's posed matrix for the state.
- Unsigned distance is enough because a contact test is `dist <= r` with r >= 0.6 cm and no step
  moves a sample farther than its own radius (a 2 deg joint step moves a fingertip ~0.35 cm, not
  0.12), so a sample sphere cannot jump over a surface. Two conditions make that true and are
  required: (a) samples along every phalanx and across the palm are spaced <= the local radius
  (5-6 per phalanx, not 3; otherwise a 0.4 cm guard rod passes between them); (b) no sample may
  START in contact unnoticed: see the start check in 5.4 step 4.
- The palm seat march and every finger march also record the last free pose; the result is the
  last pose with `dist >= r - 0.05`, never the first penetrating one.

### 5.4 Grip solver (`solveGrasp(gun, state, side, grip) -> {palm: 3x4 in the anchor node's local frame, joints, report}`)

GRASP3 table (gun space, right-hand values; mirror x for a left hand on a `*_l` grasp). Seed the
`f`, `n`, `palm` values from `GRASP` in `fpkit.js:84-95` (`fingers` = f, `dorsal` = -n, `palm`
offset) and store per grasp: `{f, n, palm, node (the node the hand rides: root | pump | bolt |
mag | charging_handle), thumb:'wrap'|'forward'|'over'|'pinch', index:'trigger'|'wrap',
curl_default:[mcp,pip,dip], expect:{front:[segment ids], palm_occluded:[min,max]}}`:
`grip` (trigger hand: node root, thumb wrap, index trigger, expect front `thumb3` + >= 2 of
`middle3 ring3 pinky3`, palm_occluded [0.25, 1]), `support` (under the handguard: thumb forward
along the near side, fingers wrap up the far side, expect front `thumb2|thumb3`, palm_occluded
[0.10, 1]), `pump` (as support, node `pump`), `support_pistol` (cup), `mag` (node `mag`: thumb on
the near face, fingers on the far face, palm under the base plate), `cradle` (open palm under
the receiver / mag well for inspect), `charging` and `bolt_handle` (pinch: thumb + index +
middle, node of the handle), `vgrip`, `over_top` (hand over the receiver top for a press check).

Algorithm (all in gun space for the given state; step sizes are constants at the top of the file):
1. Frame: `f`, `n` from the grasp (apply `grip.roll` about `f` and `grip.lean` about `s`);
   palm target `A = socket(at) + palm + grip.off`.
2. Palm seat: start `P = A - 6 n`. March `P += 0.1 n` until any of 9 palm pad samples (3x3 grid
   spanning 5.5 cm along `s` and 6.5 cm along `f`, lifted `thickness/2` along `n`) has
   `gunDist <= 0.15`, or until `P` passes `A + 1.5 n` (then keep `A`, flag `palm_air`).
3. Seat refine: try rotations about `f` and about `s` in {-10..10 step 2} deg (re-running step 2
   for each); keep the one with the most pad samples within 0.4 cm; ties -> smallest rotation.
4. Fingers pinky, ring, middle (and index when `index:'wrap'`): start `mcp -5, pip 5, dip 3`.
   Start check: if any sample of the open finger is already within `r - 0.1` of the gun (a mag,
   the guard or the receiver floor is in the way), first try `spread` -12..12 step 4 and `mcp`
   -20..-5 step 5 for a free start; if none is free, shift the palm seat 0.3 cm steps along `-n`
   (max 1.2 cm) and redo steps 2-3; if still blocked, mark the finger `blocked`, give it
   `curl_default` clamped to the last free pose, and report it (H2 decides). Never treat a
   blocked start as "touching".
   Close in order: raise `mcp` by 2 deg per step until any of 3 samples on the proximal axis has
   `dist <= r + 0.05`, or 90; then `pip` until the middle phalanx touches, or 105; then `dip`
   until the distal touches, or 70. A finger that never touches takes `curl_default` and is
   reported in `air`. After each finger, if its distal capsule is closer than `0.7 (r1 + r2)` to a
   previously placed finger's capsule (segment-segment distance), spread it away by 2 deg steps
   up to the limit.
5. Trigger finger (`index:'trigger'`), two stored variants:
   - `indexed` (rest): `mcp 10, pip 12, dip 6, spread +6` (laid along the frame above the guard);
     while any sample penetrates (`dist < r - 0.1`), straighten by 2 deg, then spread outward by
     2 deg, up to the limits.
   - `on` (fire frames): grid search `mcp` in [-10, 70] step 2, `pip` in [0, 100] step 2
     (`dip = 0.5 pip`), `spread` in {-8, -4, 0, 4, 8}: minimise the distance from the distal pad
     point (60% along the distal, offset `r` toward the palmar side) to the `trigger` socket,
     rejecting poses whose samples penetrate anything except the `trigger` node (excluded from
     collision for this finger). Fail the grasp (`report.trigger_miss`) if the best distance > 0.8.
6. Thumb by mode: `wrap`: `abd 35, opp 25`, then raise `opp` by 2 until the metacarpal or proximal
   touches or 50, then `mcp`, then `ip` until contact; `forward`: `abd 20, opp 5`, thumb axis along
   `f`, flex `mcp` then `ip` until the pad rests on the surface (contact) or default 15 / 10;
   `over`: `abd 55`; `pinch`: close thumb and index toward each other until both touch the handle.
7. Report: `contacts` (segments within 0.15 of the surface), `air`, `palm_gap` (median pad
   distance), `penetration` (max over all samples of `r - dist`, clamped at 0), `wrist` (filled in
   by the arm solve), `trigger` distance. The solve is deterministic.
8. Cache key: hash of `JSON.stringify(fp.v3.blocks)` + state + grasp + side + `arms.scale` +
   grip overrides. Typical cost: 6-10 solves per gun, each < 150 ms.
9. Overrides and fallback: `grips.<side>.joints` replaces solved fingers verbatim; `curl` scales
   the solved flexion. If a grasp ends with `penetration > 0.6` or fewer than 2 finger contacts
   after the start check, retry once with `palm` moved 0.4 cm along `-n` and `roll` +-6; the reply
   then says which retry was used. The solver must return a usable hand in every case (worst case
   `curl_default` on a clear palm seat + a warn), never throw.
10. Free hands and presets: class-clip hand keys carry `fingers:<FINGERS preset>`
   (`fparms.js:24-40`: `[flex1, flex2]` for index / group, 3 thumb angles). `presetJoints(name)`
   maps them to the 19 joints: `mcp = flex1, pip = flex2, dip = 0.67 pip` for index and for
   middle / ring / pinky (group, with pinky +6, ring +3 so the row is not a comb), thumb
   `[abd, opp, mcp, ip] = [t0, 0.5 t1, 0.5 t1, t2]`. Used for free poses (pouch, low, relaxed) and
   as the open pose during regrips.

A solved hand is rigid to its node: per frame, hand world matrix = gun eye pose x node posed
matrix x stored palm matrix. It therefore turns, foreshortens and re-lights with the gun.

### 5.5 Arm solve per frame
Wrist = palm origin - 5.0 f (eye space). `twoBone(SHOULDER[side] + clavicle, wrist, 30, 27, pole)`.
If `reach > 0.97`: move the shoulder toward the wrist by up to 6 cm (clavicle slide) before
clamping. Wrist angles: flexion = angle between the forearm axis and `f` in the plane normal to
`s`; deviation = in the plane normal to `n`. Pole search: if flexion > 45 or deviation > 25, try
poles rotated about the shoulder->wrist axis in {-40..40 step 10} deg and keep the smallest
`max(flexion/45, deviation/25)`.

### 5.6 Layering and masks (the owner's hand-masking requirement)
- One z-buffer decides visibility in the full frame; nothing is ordered by convention.
- Exported layers reproduce that z-buffer exactly and stay useful for games that composite:
  render two G-buffers per frame: `Gg` (gun + mag + casings) and `Gh` (hands + arms).
  Combined `Gc` = per pixel the nearer of the two. Stylise `Gc`, `Gg`, `Gh` (section 6).
  - `front` = stylised `Gc` pixels whose owner is a hand/arm AND (a gun fragment exists behind
    them at that pixel, OR the pixel's segment id has at least one such pixel in this frame).
  - `gun` = stylised `Gc` pixels owned by the gun, plus, where a `front` pixel covers gun
    geometry, the stylised `Gg` pixel (the gun under the fingers).
  - `back` = every other hand/arm pixel of stylised `Gc` (segments wholly not in front), plus,
    where the gun covers hand geometry, the stylised `Gh` pixel (the palm under the grip).
  - `fx` = flash cards, smoke (section 7), casings. Casings get their OWN G-buffer `Gk` (not the
    gun's), so `Gg` / `Gh` / `Gc` and the three layers never contain a casing and the pixels under
    a flying casing exist in `gun` / `back`. The `fx` layer holds the stylised casing pixels that
    survive the depth test against `Gc` (a shell passing behind the support hand is hidden).
  Invariants (tested): `back` under `gun` under `front` == the stylised `Gc` frame, pixel-exact;
  that plus `fx` on top == the full frame, pixel-exact.
- Cost: `Gg` / `Gh` are only stylised where they are needed (pixels where both buffers have a
  fragment, dilated by 2 px for the neighbour cues); elsewhere the layer pixel is the `Gc` pixel.
- Optional channels (`output.depth`, `output.ids`): `depth` = 8-bit PNG, value
  `255 * (1/z - 1/far) / (1/near - 1/far)` with near 3, far 150; `ids` = indexed PNG with
  0 empty, 1 arm, 2 hand back, 3 gun, 4 mag, 5 hand front, 6 fx. Games can mask with either.

---------------------------------------------------------------------------------------------------

## 6. Render and stylisation (`src/fp3raster.js`, `src/fp3style.js`)

### 6.1 `rasterG(drawables, cam, W, H) -> G`
- `cam = {f, cx: W/2, cy: H/2, near: 3}`. Drawable: `{pos Float32Array (eye space), nrm, idx,
  rest Float32Array (per vertex, object space), mat Int16Array (per triangle) | tex + uv (decal
  planes), seg Uint8Array (per triangle), cls (1 arm, 2 hand, 3 gun, 4 mag, 7 casing), part
  (Uint16 id)}`.
- Clip every triangle against the plane `z = -near` (Sutherland-Hodgman on the 3 vertices,
  interpolating `nrm`, `rest`, `uv`; emits 0, 1 or 2 triangles). Then project, back-face cull
  (same sign test as `fpsweep.js:53`), rasterise at pixel centres with perspective-correct
  interpolation (weights by 1/z as `fpsweep.js:63-67`).
- Buffers: `depth Float32 (cm, Infinity empty)`, `mat Int16 (-1 empty)`, `nrm Float32 x3 (eye)`,
  `rest Float32 x3`, `cls Uint8`, `seg Uint8`, `part Uint16`.
- Textured decals: sample nearest texel, skip alpha < 128, material = `decalMaterial(r,g,b)`
  (a flat-ish 3-step ramp built from the texel colour, cached; max 12 per gun, extra colours snap
  to the nearest existing decal material).
- `rasterCard(G, quad, sprite, blend)` for FX cards: perspective-correct textured quad, nearest
  texel, written to a separate RGBA buffer only where the card fragment is nearer than
  `G.depth` (section 7).
- No anti-aliasing anywhere. Alpha is 0 or 255 in every layer (fx included, see 7).
- Coverage resolve (`style.ss`, default 2; `1` = off): rasterise at `ss` x resolution, then per
  output pixel: the winner is the `part` id with the most covered subsamples (ties: the nearer
  one); the pixel is filled when >= half of the subsamples are covered, or >= 1 subsample for
  parts flagged thin (built thickness < 0.45 cm); all attributes (depth, normal, rest, mat, seg,
  cls) are copied from the winner's subsample nearest the pixel centre, never averaged. This is
  what a pixel artist does by hand (keep the 1 px wire, drop the half pixel of noise) and it
  removes most edge crawl. Pose snapping (6.4) works on output pixels. Step 1 measures the time
  for both settings; keep 2 unless the step 8 time budget fails.
- Posing: call `posedWorld(info, pose, {mesh:false, pre})` and transform the node-local vertex
  arrays yourself into reused typed arrays; the default path clones every node mesh per call.

### 6.2 Materials (fp3 registry, separate from `fppaint.js`)
`MAT3[name] = {hex, steps, spread, hue, family, metal?, spec?, soft?, flat?, wear_to?, rusts?}`;
ramps from `makeRamp` (`src/color.js`, as `fppaint.js:55`). Families: `metal wood polymer tape
cloth skin glass paint`. Minimum set (tune hexes by eye in step 2, keep the names):
`steel_bare #7b8088, steel_blued #2f343c, steel_dark #1f2227, steel_parkerized #4b4f4a,
pipe_galv #8a9096, iron_rusty #6a4a38, rust #8a4a26, rust_dark #5a2e1c, weld #5d5f62,
bore_dark #121315, brass #b08a3a, copper_wire #a8643a, wood_walnut #5a3a26, wood_pale #9a7a52,
wood_raw #b89a6c, wood_charred #2e2520, polymer_black #2a2b2a, bakelite #5a2a1c, rubber #242422,
duct_tape #8c9096, electrical_tape #1c1c20, cloth_tape #b9ab8a, rag_cloth #7a6a52, leather #5a3f2b,
paint_od #4b5a3c (family paint, wear_to steel_bare), paint_red_oxide #7a3a2c (wear_to steel_bare),
paint_hazard #c9a227 (wear_to steel_bare), shell_red #9c3226, glass_lens #2c5f7a, reticle #101010 (flat),
skin_light #d2a07c, skin_mid #c48a66, skin_dark #8a5a3e, nail #e0b89c, glove_leather #3d3631,
glove_knit #4a4a44, glove_seam #241f1c, sleeve_canvas #5b5a3e, sleeve_wool #4a4038, cuff #2d2824,
bandage #b9ab8a`. Steps (few on purpose: many bands on a 40 px part read as a gradient, i.e. as
a 3D render): metals `metal:true`, spec 0.7-1.0, 5 steps + 1 specular step used only by the
spec / edge-highlight terms; wood, paint, polymer, leather, tape 4; cloth, skin, bandage 4; tiny
materials (nail, seam, bore, reticle, brass) 3. Ramps are hue-shifted (shadows toward
blue-violet, lights toward yellow; `hue` 14-22) and the two darkest steps of every ramp are
snapped to a shared set of 3 global darks (`#15110f` ink, a cool dark `#23222b`, a warm dark
`#2e2520`) so all materials meet in the same shadows; that shared-shadow rule is what makes the
set look painted with one palette. Soft: cloth, tape (not electrical), skin, bandage. `rusts:true` on steel_*, pipe_galv, paint_* (through chips), weld.
Agents may pass any hex as a material: an anonymous 6-step material of family `paint`.
Global ink colour `#15110f` (outline). Global palette = union of the ramps actually used.

### 6.3 `stylize(G, opts) -> {rgba, mat, step}` (deterministic function of G + opts)
For each non-empty pixel, in this order:
1. Texel: `texel` size in cm (`style.texel`; `"auto"` = hip grip depth / f, rounded to 0.05,
   clamped to [0.15, 0.35]; about 1 screen px per texel at hip). `q = floor(rest / texel)` (3
   ints). `h(q, salt)` = integer hash -> [0,1). `vn(q / k)` = trilinear value noise of hashed
   lattice at period `k` texels.
   Texel LOD (required; without it the far barrel has 2-3 texels per pixel = random speckle that
   crawls, and ADS has 3-6 px blocks = mixed pixel sizes): per pixel
   `lod = round(log2((depth / f) / texel))` clamped to [-2, 3], `q = floor(rest / (texel * 2^lod))`.
   All detail terms (hash, noise, scratches, grain, dither parity) use this `q`, with the noise
   periods kept in cm (divide `k` by `2^lod`), so a texel is always 0.7-1.4 screen px and a rust
   blotch keeps its size in cm. LOD is constant per pixel row of a rigid hip clip, so loops stay
   stable; it changes only when the gun changes depth (ADS, inspect), where motion hides it.
2. Geometry cues from neighbours (4-neighbourhood, same class and depth within `edgeDepth`
   = 1.2 cm). A crease needs two different `part` ids OR two different flat faces of one part
   (both pixels' interpolated normals equal their face normals); smooth-shaded round parts never
   produce creases on their own surface. Convex crease if neighbour normal differs (`dot < 0.82`) and
   `dot(n_j - n_i, p_j - p_i) > 0` (positions reconstructed from depth); concave if `< 0`.
   Silhouette if the neighbour is empty or farther by > `edgeDepth`. Occlusion count `o` = number
   of the 8 pixels at radius 2 that are nearer by 0.3-3 cm.
3. Wear (changes material and adds an integer ramp offset `ds`), all in object space, scaled by
   `wear.level` x the specific factor:
   - Edge wear (`wear.edge`): on a convex crease or lit silhouette, family metal/paint:
     if `h(q,1) < 0.75 * edge` -> material `wear_to` (paint) or `ds += 1` (bare metal).
   - Paint chips: family paint, `vn(q/5) + 0.3 h(q,2) > 1.25 - 0.45 * level` -> `wear_to`.
   - Rust (`wear.rust`, `rusts` only): recess rust if concave crease or `o >= 3` and
     `vn(q/6) + 0.35 h(q,3) > 1.05 - 0.6 * rust`; blotch rust if `vn(q/14) > 1 - 0.38 * rust`.
     Rust -> material `rust`; where `vn(q/4) > 0.6` -> `rust_dark`.
   - Scratches (`wear.scratches`, metal + paint): along the part's longest rest axis `u`, across
     `v`: a scratch line exists at lattice row `floor(v)` if `h(row,4) < 0.07 * scratches`, spans
     `u` in a hashed interval; on it `ds += 1`.
   - Grime (`wear.grime`): `n_object.y < -0.3` or `o >= 4`: `ds -= 1` when `h(q,5) < 0.6 * grime`.
   - Family detail (independent of wear): wood grain `ds += [-1,0,0,1][floor(4 h(row along grain,6))]`
     with 3-texel-wide rows, knot = dark dot where `vn(q/9) > 0.93`; tape = dark line every 1.8 cm
     along the wrap axis and frayed edge `ds -= 1`; cloth / knit / bandage = `ds -= 1` on texel
     checker parity where `h(q,7) < 0.5`; leather = `ds -= 1` where `vn(q/3) > 0.72`; skin =
     `ds -= 1` in creases at joints (segment-local rest y within 0.25 cm of a joint), knuckle
     highlight `ds += 1` on dorsal joint bumps.
   `ds` is clamped to [-2, 2]. Because every term depends on `rest`, detail sticks to the object.
4. Light (as `fppaint.js:107-117`, restated): `ndl = dot(n, L)`. Non-metal:
   `I = 0.12 + 0.95 max(0, ndl) + 0.08 n.y`; soft: `I = 0.18 + 0.82 pow(max(0, 0.6 ndl + 0.4), 1.3)`;
   metal: `I = 0.12 + 0.7 max(0, ndl) + 0.18 n.y + spec * 0.75 pow(ndh, 28)`; non-metal spec
   `+ spec * 0.45 pow(ndh, 16)`. Convex crease facing the light: `I += 0.16` metal, `0.10` other
   (specular edge highlight: the main "this is machined metal" cue). Flash light (section 7):
   `I += flash`. AO: `o >= 4` -> `I -= 0.10`.
5. Band: `fband = clamp(I, 0, 1) * (steps - 1) + 0.9 * ds`. Dither (`style.dither`):
   `"texel"` (default): add `((qx + qy + qz) & 1 ? 0.22 : -0.22)` only when
   `|frac(fband) - 0.5| < 0.2` (a 2-level object-space checker on band edges);
   `"bayer"`: screen-space 4x4 as `fppaint.js:129`; `false`: none. `idx = round(fband)` clamped.
   Band thresholds are not uniform: in the formula above use `T(I)` instead of `clamp(I, 0, 1)`,
   `T` = the piecewise-linear map that sends I = 0.22, 0.42, 0.62, 0.86 to 0.125, 0.375, 0.625,
   0.875 (5-step ramp; the same fractions for other counts), so the mid tones own most of the
   area and the top step stays a narrow accent. Small-form cap: a part or hand segment whose
   built minor thickness is < 2 cm (fingers, pins, guard, wire, sights; a property of the
   geometry, so it never flips between frames) uses at most 3 adjacent ramp steps (shadow / base
   / light) plus the highlight: `idx` is clamped to `[base - 1, base + 1]` with `base` = the
   material's middle step, before the spec / edge terms.
6. Outlines (`style.outline`): `"selective"` (default): a silhouette pixel on the shadow side
   (`litEdge <= 0.15`, `fppaint.js:122-131`) takes the ink colour when the neighbour is empty,
   or `ramp[max(0, idx - 2)]` when the neighbour is a farther surface (interior depth edge); a
   lit silhouette pixel takes `min(steps - 1, idx + 1)`. `"full"`: ink on every silhouette pixel
   whose neighbour is empty. `false`: none. Outlines are drawn inside the shape, never added.
   Exceptions that keep small forms readable: a part or finger narrower than 4 px gets no ink on
   its own silhouette (it would become a black line) but `ramp[max(0, idx - 1)]`; between two
   fingers of one hand the separating line is `ramp[0]` of the skin / glove (a coloured line,
   not ink), 1 px, on the lower finger only; the hand / gun boundary always gets the darker
   treatment on the farther object (so the palm-behind / fingers-in-front order is drawn, not
   just implied).
7. Contact shadow: a gun pixel within 1 px of a nearer hand pixel whose depth is within 3 cm:
   `idx = max(0, idx - 1)`; a hand pixel within 1 px of a nearer gun pixel likewise.
8. Cluster cleanup (after all pixels; this is the difference between "rendered" and "pixelled"):
   (a) orphans: a pixel whose 4 neighbours all share one (material, idx) different from its own,
   same class, takes that value; (b) 2-pixel clusters: a 2-pixel region of one (material, idx)
   fully enclosed by a single other (material, idx) is absorbed, unless it is a wear / decal /
   highlight texel (flagged in step 3-4), which is meant to be small; (c) band-edge jaggies: on
   boundaries between two idx values of the SAME material and part, a pixel with exactly one
   4-neighbour of its own idx (a 1 px spike) takes the other idx. One pass each, in this order,
   reading from the unmodified buffer (deterministic, order-independent). Outline pixels and
   class boundaries are never modified.
9. Colour = `ramp[idx]` of the final material. If `style.palette` (array of hex, or `"project"`)
   is given, every ramp colour is snapped to the nearest palette colour once (as
   `fppaint.js:75-85 rampsFor`). If the frame set uses more than `style.colors` (default 40)
   colours, merge the nearest ramp colours globally (smallest redmean distance first) until it
   fits; the merge table is computed once per `animate` call from the hip, ads and inspect key
   stills and reused for every frame (palette stays constant across clips).

### 6.4 Frame-to-frame coherence rules (enforced by construction, verified in section 9)
- All surface detail is a function of object-space `rest`, never of screen position or frame index.
- Pose snapping (`style.snap`, default `"pixel"`): per frame, quantise the gun rotation to 0.25
  deg (quantise the quaternion's rotation vector) and shift `P` perpendicular to the view ray so
  the grip anchor projects to an exact pixel centre. In loops with motion under 1 px / 0.25 deg
  the frame is then bit-identical to the previous one (no shimmer). `false` disables.
- Slow loops move, they do not rotate (`style.idle`, default `"shift"`): for clips whose only
  motion is a `breathe` / `breathe_ads` layer, render the rest pose ONCE with 6 px of overscan on
  every side, then emit each frame as that image shifted by the rounded projected grip
  displacement of the breathe curve (translation part only; 1-3 px), cropped to the frame. Every
  idle frame is the same pixels moved by whole pixels, which is what a sprite artist does; a
  0.25 deg turn or a sub-centimetre 3D move re-rasterises every long edge and reads as crawl.
  Layers and manifest sockets get the same shift. `style.idle:"3d"` renders the breathing as real
  3D motion (translation + rotation, snapped) for engines that want parallax. `walk` and every
  other clip are always real 3D; `walk` rotation is quantised to 0.5 deg.
- Clean hip lines (`place.clean_slope`, default true): after the extent solve, search `toe_in` and
  `pitch` within +-1.5 deg (0.25 steps) for the pose whose projected bore slope is closest to one
  of 1:3, 1:2, 2:3, 1:1, 3:2, 2:1, 3:1 (px rise : run) and keep it; long barrel edges then step
  in a regular pattern instead of irregular jaggies. The hip pose is on screen most of the time,
  so this is the cheapest large visual win. Reported in the hold reply (`bore_slope:"1:2"`).
- Light and camera never jitter. Seeds: one `wear.seed` per gun; FX seed per shot index.
- Paint-over decision: there is NO per-frame paint-over in the fp3 path. Hand painting lives on
  the object: materials, wear parameters, and decal canvases mapped onto part faces
  (`gun.decals`), which the renderer projects with correct perspective in every frame. Stills for
  marketing can be painted over through `hold {canvas}` + the hero path (2D), where frame
  coherence is the agent's responsibility and the hero critique applies.

### 6.5 Why this reads as pixel art and not as a 3D render (the acceptance wording for images)
Native low resolution with hard edges; 3-5 step hue-shifted ramps per material and nothing
between them; light quantised to bands; ink outline on the shadow side and highlights on the
lit side; edge highlights on metal; texel-sized wear that sticks to the object; at most 40
colours in the whole set; no gradients, no alpha, no texture filtering.

The tells of a "generic 3D render at low resolution", and what removes each (all of these are
mandatory, each has a rule in section 9; the step 2 image gate checks them one by one):

| Tell of a render | What a hand-made sprite has | Where it is enforced |
|---|---|---|
| Many thin bands on a small form (gradient look) | 3-5 tones, wide mid tone, narrow accent | 6.2 step counts, 6.3.5 `T(I)` + small-form cap, S11 |
| Every material has its own unrelated darks | one shared set of shadow colours, hue-shifted ramps | 6.2 shared darks, S1 |
| Planes of a box differ by a hair | top / side / rear on clearly different steps | section 2 light contract, G3 |
| Speckle: isolated pixels, 2 px crumbs, spiky band edges | clean clusters; noise only where it means something (rust, chips) | 6.3.8, S4, S12 |
| Detail smaller or larger than a pixel (mixed pixel sizes) | one texel = one pixel everywhere | texel LOD 6.3.1, FX cards at 1:1 (7) |
| Thin parts flicker or vanish | every detail at least 1 px, drawn deliberately | thin-part floor 4.1, coverage resolve 6.1, R14 |
| Uniform outline or none | ink on the shadow side, light rim on the lit side, coloured inner lines, none on 1-3 px parts | 6.3.6, S5 |
| Irregular stair steps on long edges | regular slopes on the main lines | clean slope 6.4 |
| Sub-pixel drift and edge crawl in loops | whole-pixel moves, held frames, identical frames where nothing moves | 6.4, C1, C2 |
| Soft additive glow FX | opaque, banded, 1-bit alpha flash and smoke | 7 |
| Smooth interpolated motion everywhere | few strong poses, holds, snaps and overshoot | 8.3, 8.4, A7, A8 |

Reference check (step 2 and proof): put the hip still at 3x next to the two failure images of
section 0 and judge the table row by row; write one line per row in `notes.md`.

---------------------------------------------------------------------------------------------------

## 7. FX from sockets (`src/fp3fx.js`)

All FX are placed in 3D at gun sockets and projected with the frame's camera. Nothing is
positioned in 2D.

- Muzzle flash (event `shot` at frame k; visible on k and k+1, optional k+2 at 30% size):
  socket `muzzle` world position `M`, bore direction `b` (socket forward), both in eye space.
  Size `s` cm by class: pistol 9, smg 11, rifle 14, dmr 15, shotgun 22, lmg 16, sniper 18.
  Geometry: (1) star card: quad perpendicular to `b`, centre `M + 0.5 b`, size `s x s`, texture =
  `renderFx(normFx({type:'muzzle', variant, view:'front', seed}))` frame 0 / 1; (2) two cone
  cards: quads containing the axis, from `M` to `M + 1.6 s b`, width `0.7 s`, at 0 and 90 deg
  about `b` plus a seeded roll per shot, texture = the `view:'side'` sprite (points +x; map its
  pivot to `M`). Confirm cell size and pivot from `renderFx(...).meta` and `normFx(...).cell`
  (`src/fx/render.js:17-146`); mirror how `fpheroanim.js:289-293` reads them.
  Raster with `rasterCard` into the `fx` RGBA buffer, depth-tested against `Gc` (the gun's own
  muzzle occludes the flash core when seen from behind, which is correct).
  Pixel-art rules for the cards: (a) 1 texel : 1 px. Compute the star card's projected size
  first and request the sprite at that cell (`normFx({..., size: round(f * s / depth)})`, clamped
  16-96), so the card is drawn almost unscaled; the cone cards are foreshortened by the view
  (at hip the bore is 10-25 deg off the view ray, the cone is short and mostly hidden behind the
  star), request them at `round(projected length)` wide, minimum 8, and skip a cone card whose
  projected length is < 6 px. (b) 1-bit alpha and few colours: convert each sprite once to
  straight colour (premultiplied / additive sprites carry colour under alpha 0: use
  `renderFx().straight` when present, else un-premultiply), alpha >= 96 -> 255 else 0, colours
  snapped to a 5-colour flash ramp (white core, pale yellow, orange, red-brown, dark smoke grey)
  stored as `palette_fx` in the manifest. (c) Blend: `fx.blend` default `"opaque"`: the full
  frame draws the fx pixels over the stylised frame as plain opaque pixels (a flash is a sprite,
  not a glow; this keeps every full frame inside `palette` + `palette_fx`); the manifest still
  says `fx_blend:"opaque"` and notes that engines may draw the layer additively. `"additive"`
  keeps the old behaviour for previews only.
- Flash light: on flash frames add a point light at `M + 4 b`: for every pixel with eye position
  `p`: `flash = 0.55 * max(0, dot(n, norm(Lp - p))) / (1 + (|Lp - p| / 14)^2)`, frame k+1 x 0.4.
  It raises ramp indices on the barrel, the handguard, and the support hand.
- Casing (event `eject` at frame k): a 3D mesh in the gun G-buffer, class 7. Rifle: brass
  cylinder r 0.5, len 4.5; pistol r 0.48, len 1.9; shotgun shell r 1.0, len 6.5 (`shell_red`
  hull + `brass` base). Spawn at socket `eject`; initial velocity in gun space
  `[140, 90, 30] cm/s` (right, up, back) rotated into eye space, x (0.85 + 0.3 hash); gravity
  981 cm/s^2 along eye -y; spin 900 deg/s about a seeded axis; integrate with `dt = 1/fps` until
  off-frame or 20 frames. Stylised with the frame (it is shaded like the gun), exported in `fx`.
- Smoke (after `shot`, frames k+2 .. k+14): 3-5 puffs, each a camera-facing card at
  `M + b * 12 t + up * 25 t + seeded jitter` (t seconds), size `(3 + 14 t)` cm, texture = the
  smoke `muzzle` variant frames requested at the projected size (same 1:1 rule); alpha turned
  1-bit with a 4x4 ordered dither anchored to the puff (not to the screen), so the dither
  pattern travels with the smoke instead of swimming through it. Smoke positions are snapped to
  whole pixels per frame.
- Scope glint / none else.
- Per-frame manifest entry for every FX: `{type, f0, origin_px, axis_px, axis_deg, size_px}`.
- Self-check at render time (also rule F1/F2): `axis_deg` of the flash (PCA major axis of the
  cone-card pixels actually written) vs. the projected bore axis
  (`atan2` of `project(M + 1.6 s b) - project(M)`).

---------------------------------------------------------------------------------------------------

## 8. Animation (`src/fp3anim.js`)

### 8.1 Stations (gun pose targets, eye space)
- `hip` = `placeHip` (5.2).
- Relative stations as offsets from hip `{d:[x,y,z] cm, face?, muzzle?, mix?, r?:[yaw,pitch,roll]}`:
  `reload` (d [-4, 3, 2], roll the gun 35 deg toward the support hand, muzzle up 18),
  `low` (d [1, -7, 2], pitch -16), `sprint` (d [4, -6, 5], muzzle to the upper left 40),
  `under` (d [6, -34, 8], pitch -40: off-frame, for draw / holster), `melee`.
  Because `classClips` keys refer to station names (`hip sprint low reload inspect_l inspect_r
  melee under ads`), define every one of those names in `STATIONS3` so the class clips resolve.
- Face stations (used by inspect; robust against Euler sign mistakes): `{face:[x,y,z] gun-space
  unit vector that should point at the eye, muzzle: screen angle of the bore in degrees
  (0 = right, 90 = up), mix: 0..1, at:[sx,sy] screen fraction of the gun centre, depth cm}`.
  Build `R_face`: `Zc` = eye direction to the gun centre (unit, from the gun to the eye);
  rotate the gun so `R * face = Zc`, then spin about `Zc` until the projected bore points at
  `muzzle`. Final `R = slerp(R_hip, R_face, mix)`.
  `inspect_left {face:[-1,0.15,0.1], muzzle:155, mix:0.8, at:[0.52,0.58], depth:34}`,
  `inspect_right {face:[1,0.2,0.1], muzzle:150, mix:0.75, at:[0.50,0.56], depth:33}`,
  `inspect_top {face:[0,1,0.25], muzzle:105, mix:0.8, at:[0.50,0.62], depth:36}`.
  `inspect_l` / `inspect_r` (the class-clip names) alias `inspect_left` / `inspect_right`.
- `ads` (irons): `R` such that the line `sight -> front_sight` is exactly -Z and gun up is +Y;
  `P` such that socket `sight` is at `[0, 0, -ads_depth]`, `ads_depth` default 18 (pistol 42 at
  arm's length). Viewmodel fov 44; manifest `world_zoom` 1.2.
- `ads` (scope): `R` such that the scope axis is -Z; `P` such that `scope_eye` is at the eye
  (`[0,0,0]`), i.e. the ocular lens is `eye_relief` in front. Viewmodel fov 38; `world_zoom` =
  scope zoom.

### 8.2 Clip format (JSON; defaults come from the class, any field overridable in `animate.clips`)
```json
{"fps":15,"frames":36,"loop":false,
 "keys":[
  {"f":0,"gun":{"st":"hip"},"R":{"at":"grip"},"L":{"at":"pump","grasp":"pump"},"mag":"in"},
  {"f":5,"gun":{"st":"reload","d":[0,0,0],"r":[0,0,0]},"ease":"out","L":{"at":"mag_well","grasp":"mag"},"e":"mag_release"},
  {"f":8,"gun":{"st":"reload"},"L":{"at":"mag_well","grasp":"mag","off":[0,-12,3]},"mag":"hand","e":"mag_out","state":"bolt_back","fov":50}],
 "layers":["breathe"],"springs":{"gun":{"hz":5,"damp":0.6}},"events":[{"f":20,"e":"mag_in"}]}
```
- Key fields are the existing vocabulary of `fpclips.js:74-83` (`gun:{st,d,r,hidden}`,
  `R` / `L`: `{at, grasp, off, fingers}` or `{free:[x,y,z], fwd, dorsal, fingers}`, `mag`, `state`,
  `e`) plus fp3 additions: `ease` (`linear smooth in out inout back spring step`; default
  `smooth`; applies to the segment ending at this key), `fov`, `parts:{<node>:{at, rot}}` (extra
  moving-part offsets), `trigger:'indexed'|'on'`, `scope:0..1`.
- Default clips: start from `classClips(class)` (`fpclips.js:257`), then replace by name with the
  fp3 clips of 8.4 (`fire`, `fire_ads`, `ads_in`, `ads_out`, `ads_idle`, `inspect`, `draw`,
  `holster`, `turntable`); `idle`, `walk`, `sprint`, `reload*` keep the class keys but are solved
  by fp3. Read `fpclips.js:86-255` and list in a comment which class clip names exist.
- Adapting class clips (`adaptClassClip(clip, gun)`; they were written for the old solver):
  drop the layers `recoil` / `recoil_ads` (springs replace them, 8.3.4); rename events through
  one table (`pump` -> `pump_back` + an added `pump_fwd` at the next key where the state is
  released, `bolt_up` / `bolt_back` / `bolt_fwd` / `bolt_down` as named, `fire` -> `shot`;
  unknown names pass through); hand keys with `fingers:<preset>` use `presetJoints` (5.4.10) for
  free hands and are ignored for hands on a solved grasp; `free` positions (`POUCH`, `LOW_L`,
  `LOW_R`) are absolute eye-space points tuned for the old camera: keep x and z, and push y down
  until the hand's wrist projects >= 8 px below the frame at the clip's fov (they must be
  off-screen); a state name the gun does not have (`slide_locked` on a gun without a slide) is
  dropped with a note in the reply, never an error; a key that refers to a socket the gun lacks
  falls back to `support` (L) / `grip` (R).

### 8.3 Solver (`solveClip3(clip, view) -> {frames:[...], events}`)
Per frame f:
1. Key pair + eased weight `u` (ease table: `in u^2`, `out 1-(1-u)^2`, `inout` cubic,
   `smooth` smoothstep, `back` = overshoot 1.70158, `spring` = `1 - e^(-6u) cos(9u)` normalised to
   end at 1, `step`).
2. Gun: `P = lerp`, `R = slerp` between the two keys' station poses (+ `d`, `r`); fov `lerp`.
   Path arc: when both keys have different stations, add a perpendicular arc
   `0.06 * |P_b - P_a| * sin(pi u)` toward +y (guns move on arcs, not on rulers).
3. Additive layers (functions of loop phase t and frame f, in gun-local axes):
   `breathe` (d.y 0.35 sin, pitch 0.4 sin, roll 0.5 sin(t+1)); `walk` (figure-eight: d.x 1.2 sin,
   d.y -1.1 |cos| + 0.5, yaw -1.6 sin, roll 2 sin); `sprint`; `breathe_ads` (0.1 scale).
   Copy the numbers from `fpclips.js:268-277`.
4. Recoil (clips with a `shot` event; replaces the old exponential): impulse-driven damped
   springs integrated at `fps * 8` substeps: at the shot frame set velocities
   `v_back = 95 cm/s`, `v_pitch = 260 deg/s` (muzzle up), `v_roll = seeded +-60 deg/s`,
   `v_yaw = seeded +-30`; each channel `x'' = -w^2 x - 2 z w x'` with `w = 26 rad/s`, `z = 0.42`
   (visible overshoot and settle). Class scale: pistol 0.8, smg 0.6, rifle 0.8, shotgun 1.6,
   sniper 1.5, lmg 0.7; `fire_ads` x 0.55. `motion:{kick, rise}` multipliers stay available.
   Arms follow because the hands are rigid to the gun; the shoulders also take 15% of the back
   travel (clavicle offset).
   Mechanical impulses (same springs, smaller kicks; this is what gives the gun weight): every
   event of this table adds velocity at its frame, in gun-local axes `[back cm/s, up cm/s,
   pitch deg/s, roll deg/s]`: `pump_back [22, 0, 30, 0]`, `pump_fwd [-26, 0, -34, 0]`,
   `bolt_back [14, 0, 18, 6]`, `bolt_fwd [-18, 0, -22, -6]`, `mag_in [0, 16, 12, 10]`,
   `mag_out [0, -8, -6, -5]`, `shell_in [-6, 4, 0, 4]`, `charge [16, 0, 20, 0]`, slide / bolt
   return of self-loaders `[-8, 0, -10, 0]`. Each must move the gun by >= 1 px on screen for
   >= 1 frame (rule A8); scale per clip with `motion.impact` (default 1).
   Timing of manual actions (defaults; the stroke is fast, the stop is held): pump back 3
   frames ease `in`, hold 1, forward 2 ease `in` (faster than the pull), hold 1 before the hand
   relaxes; bolt up 2, back 3, hold 1-2 (the casing leaves here), forward 2, down 2; mag: out in
   2 frames along the well axis, in over 3 frames with ease `in`, then a 2-frame hold on the seated
   mag while the `mag_in` impulse plays out. No linear in-betweens through a stop.
5. Secondary motion (`springs.gun`, default on for non-loop clips): filter the gun rotation
   offsets relative to the key path through a critically-underdamped follower (`hz 5`, `damp
   0.6`) so the muzzle lags position changes and settles after stops. For loops, run two cycles
   and keep the second.
6. Pose snapping (6.4).
7. Moving parts: `state` blends pose offsets over the key segment (not a switch). Fire clips
   add an automatic action cycle unless keys already set states: trigger `on` + `trigger_pulled`
   from one frame before `shot` to one after; self-loaders / pistols: `bolt_back` / `slide_back`
   reached 1 frame after `shot`, closed by frame 3; event `eject` at the rearmost frame; pump:
   keys from the class clip (`pump_back`, `fpclips.js:100`), the support hand rides node `pump`;
   bolt guns: the class clip keys (`bolt_up`, `bolt_back`); hammer guns: `hammer_down` at the shot,
   re-cocked by the thumb key if present.
8. Hands: each hand key resolves to a solved grasp (5.4) on a node, or a free pose. Same grasp
   on both keys: rigid. Different grasps (`regrip`): palm path = cubic bezier from pose A to pose
   B lifted 2.5 cm along the departing palm normal at u = 0.5; joints go to 60% open at u = 0.5
   then to grasp B's solved joints; orientation slerp; event `regrip_l` / `regrip_r` at arrival.
   `mag:'hand'`: the `mag` node is parented to the left hand (grasp `mag`), moves with it;
   leaving the well, the first 2 cm follow the well axis (`mag_well` look) before the free path.
   `mag:'hidden'`: mag not drawn.
9. Arm IK per frame (5.5). Output per frame: `{f, fov, gun:{P, R, parts: Map}, hands:{R:{M,
   joints, node}, L:{...}}, arms, mag, sockets (eye space + projected), events, scope}`.

Events (names fixed, emitted in the manifest by frame): `shot, eject, trigger, bolt_back,
bolt_fwd, pump_back, pump_fwd, mag_release, mag_out, mag_in, shell_in, charge, regrip_l,
regrip_r, ads_start, ads_ready, scope_open, draw_ready, holster_done`.

### 8.4 fp3 default clips (frames at fps; numbers are defaults)
Timing principles applied to every non-loop clip (boomer-shooter feel: few strong poses, fast
transitions, clear holds; the solver adds them unless the clip sets `raw:true`):
- Anticipation: a clip that leaves the hip for another station (`reload`, `inspect`, `holster`,
  `ads_out`) starts with a 2-frame counter-move: 0.5 cm and 1.5 deg opposite to the coming move.
  `fire` has none (the shot is instant).
- Overshoot and settle: every arrival at a station overshoots by 4-8% of the travel and settles
  in 2-3 frames (ease `back` or the spring follower); the last frame of a clip that returns to
  hip equals the idle rest frame exactly (so clips chain without a pop; tested): fade the
  remaining spring and follower offsets to zero over the last 2 frames.
- Holds: every key pose that shows something (inspect sides, mag seated, bolt open, pump back)
  is held >= 2 frames; transitions between stations take 3-6 frames at 15-20 fps, not more.
- Spacing: at most 60% of a clip's frames are in motion faster than 2 px / frame; the rest are
  holds or settles. The frame counts below are ceilings, not targets: prefer fewer frames with
  stronger poses to more frames with even spacing.
- `idle` 16 @ 8, loop, layer `breathe`.
- `walk` 12 @ 12, loop, layer `walk`.
- `fire` 8 @ 24 (pump shotgun 22 @ 20 with the pump cycle; bolt gun 26 @ 16): `shot` at f 0 (frame
  0 is the flash frame), recoil springs, action cycle, `eject`.
- `ads_in` 8 @ 20: keys f0 hip; f3 = 55% of the way with the gun already rolled level (`R` at
  85% toward ads) and raised 2 cm above the straight path; f6 ads with ease `back` (0.4 cm
  overshoot toward the eye); f7 settled. fov eases 50 -> 44 (irons) or 50 -> 38 (scope).
  Events `ads_start` f0, `ads_ready` f6. Scoped: `scope` value 0 until f4, 1 at f6 (`scope_open`
  at f5).
- `ads_idle` 8 @ 8 loop (`breathe_ads`), `ads_out` = `ads_in` reversed with ease `in`,
  `fire_ads` = fire at the ads station with recoil x 0.55.
- `inspect` 52 @ 15: f0 hip; f8 `inspect_left` (ease `out`); f15 hold with 2 deg wobble;
  f18-f23 left hand regrips from the support grasp to `cradle` under the receiver; f28
  `inspect_right` (the gun rolls over the cradle hand; ease `inout`) with a press check: action
  node 25% open, held f28-f33 (`state` blend 0.25); f38 `inspect_top` (muzzle up and away; top of
  the receiver and the sights toward the eye), right-hand trigger finger `indexed`; f44 left hand
  regrips to the support grasp; f50 hip; f51 settle. If a wrist limit fails at a key, reduce that
  key's `mix` by 0.05 steps down to 0.55, then report the remaining violation.
- `reload`: class keys (mag out along the well axis, pouch, mag in; shotgun: shells one by one
  into the tube port with `shell_in` events; bolt gun: clip or single rounds) at the `reload`
  station, 36-44 @ 15.
- `draw` 9 @ 16: `under` -> hip with ease `back`, `draw_ready` at f7; `holster` 7 @ 16 reversed.
- `turntable` 16 @ 8 loop: the gun alone (no arms, no fx), camera fov 25, gun centre on the axis
  at the distance where its bounding sphere fills 80% of the frame height, pitch 15, yaw 0..337.5
  in 22.5 deg steps, same stylise pass; frame size `[192, 144]` unless `size` is given.

### 8.5 Scope picture (owner requirement: ADS must be a real 3D raise to the eye)
Rendered from the real scope geometry plus a lens pass (`scopePass(frame, style)` in `fp3anim.js`
or `fp3fx.js`):
- Lens window: the projected ocular lens disc (centre `c` = projection of `scope_ocular`,
  radius `r` = `f * r_lens / depth`). Vanishing point `v` = projection of the scope axis direction.
- `scope` value s (0..1 from keys): s < 1: the lens is drawn as `glass_lens` material with 3
  reflection bands (opaque). s crossing to 1 over 2 frames: ordered-dither dissolve to open.
- Open lens: pixels inside the disc become transparent (alpha 0) so the game's zoomed world
  shows through; then draw, in this order: (1) scope shadow: pixels inside the lens disc but
  outside the disc of radius `r` centred at `c + 2.2 (c - v)` are ink (a crescent that appears
  whenever the eye is off the scope axis: sway, recoil, the last frames of `ads_in`);
  (2) vignette: a 3-band ring at the lens edge, widths 0.05 r each, ordered-dither densities
  75% / 50% / 25% ink; (3) reticle centred at `v` (not at `c`): `cross` (1 px lines, gap 3 px at
  the centre, ticks every 8 px), `duplex` (3 px outer bars to 0.35 r, 1 px inner), `dot`,
  `chevron`, or a canvas blitted at its centre; reticle colour `reticle` material;
  (4) lens glint: a 2 px arc of `glass_lens` top ramp colours on the upper-left inner edge.
- Tube occlusion comes from the real geometry: at eye relief 7 cm the ocular housing covers
  most of the frame; everything outside the lens is the stylised scope body and gun.
- Manifest per frame: `scope:{open, center:[x,y], radius, reticle:[x,y], zoom}` and `fov`. Engines
  render the zoomed world in that circle and ease their world fov with `world_zoom`.
- Exported as layer `scope` (lens overlay: shadow, vignette, reticle, glint) in addition to
  being composited into the full frame, so engines can draw: world, `back`, `gun`, `front`,
  zoomed world masked to the circle, `scope`.
- Iron sights need no pass: the rear aperture close to the eye and the front post are real
  geometry under real perspective.
- Previews must SHOW the zoom (the sprite alone cannot: the lens is a hole). GIFs, the contact
  sheet and `hold` stills are composited over a procedural test range instead of a flat colour
  when `output.backdrop` is `"range"` (default for clips whose station is `ads` or that change
  fov; flat `background` otherwise): `rangeBackdrop(W, H, zoom)` = a deterministic pixel scene
  in <= 8 colours (sky band, horizon at H/2, ground with perspective stripes, three post targets
  of known size at 10 / 25 / 50 m), drawn directly at the requested zoom about the frame centre
  (drawn at that scale, not a scaled bitmap). Outside the lens it is drawn at `world_zoom` of
  the frame (eases 1 -> 1.2 for irons, so the world visibly pushes in); inside an open lens it is
  drawn at the scope `zoom`. The preview therefore shows the gun rising, the world pushing in,
  and the magnified target inside the reticle. Preview only; never written into frame PNGs or
  layers.

### 8.6 Outputs (`fp3_animate`)
Under `root = engine.resolvePath(a.out || 'fp3/<name>', engine.exportDir)` (as
`fpheroanim.js:609`):
- `<clip>/<clip>_NNN.png` full frames (transparent background, fx composited, scope composited).
- `<clip>/layers/<layer>_NNN.png` for `back gun front fx` (+ `scope`, `depth`, `ids` when present /
  asked) when `output.layers` (default true).
- `<clip>.gif` (zoom 2 over the backdrop with a crosshair; reuse `writeSequence` /
  `backed` from `fpheroanim.js:392-416`); `turntable.gif`.
- `<clip>.sheet.png` when `output.sheet`: frames in a grid, at most 1024 px a side, split into
  `<clip>.sheet.<n>.png` when needed (layout as `fp.js:132 sheetLayout`).
- `contact.png`: per clip the telling frames (first, peak / middle, 3/4) over the backdrop, labelled.
- `<name>.fp3.json` manifest:
```json
{"version":3,"kind":"fp3","name":"rattlepipe","class":"shotgun","frame":[384,216],
 "camera":{"fov":50,"near":3},"palette":["#15110f","..."],
 "palette_fx":["#fff6d8","..."],"layers":{"order":["back","gun","front","fx","scope"],"fx_blend":"opaque"},
 "realism":{"pass":true,"score":1},
 "clips":{"fire":{"fps":20,"loop":false,"frames":22,
   "files":{"full":["fire/fire_000.png"],"back":["..."],"gun":["..."],"front":["..."],"fx":["..."]},
   "sheet":{"file":"fire.sheet.png","columns":2,"cell":[384,216]},"gif":"fire.gif",
   "events":[{"f":0,"e":"shot"},{"f":9,"e":"pump_back"},{"f":9,"e":"eject"},{"f":13,"e":"pump_fwd"}],
   "frames":[{"fov":50,"world_zoom":1,
     "sockets":{"muzzle":{"px":[214.5,121.0],"depth":78.2,"dir_px":[-0.58,-0.81],"dir":[-0.07,0.05,-0.99]},
                "eject":{"px":[251,160],"depth":36.1,"dir_px":[0.9,-0.4],"dir":[0.94,0.33,0.02]},
                "grip":{"px":[268,194],"depth":31.4},"support":{"...":0},"sight":{"...":0},"mag_well":{"...":0}},
     "gun":{"p":[9.6,-10.4,-31.4],"q":[0.03,0.02,-0.06,0.99]},
     "fx":[{"type":"flash","origin_px":[214.5,121],"axis_deg":234.6,"size_px":38}]}]}},
 "critique":{"pass":true,"summary":"...","metrics":{}}}
```
  `px` are frame pixels (0.1 px), y down; `dir_px` = unit screen direction of the socket's forward
  axis; `dir` = eye-space unit vector.
- Reply `next`: when `critique.pass` is false: "fix what the critique lists ... then animate again";
  only when it passes: "ship it".

---------------------------------------------------------------------------------------------------

## 9. Critique (`src/fp3check.js`): rules that keep ugly frames from passing

`critique3(view, clips, frames) -> {pass, summary, issues:[{rule, level:'fail'|'warn', clip,
frame, measured, want, fix}], metrics}`. `pass` = no `fail`. 3D rules read the solver state
(exact); image rules read the stylised frames and G-buffers. Thresholds are constants in one
table `RULES3` at the top of the file, overridable with `thresholds:{<rule>:{...}}`.
Reply form (token budget): issues are merged per (rule, clip) with a frame range and the worst
measurement (`{rule:"H2", clip:"reload", frames:"12-17", measured:0.9, want:"<= 0.35 cm",
fix:"..."}`), fails first, at most 12 entries + `more:n`; `metrics` in the reply is one line per
group (G/H/F/A/S/C/R: passed / total). The per-frame detail goes to the manifest only.
Every `fix` string names a concrete parameter and a direction ("hold grips.R.off up by 0.4",
"gun set receiver.w 3.2"), never a description of the problem alone: a weak model must be able
to act on it without reading the help again.

Perspective and placement (frames of `idle`, `walk`, `fire`, and the hip still):
- G1 `bore_into_screen`: angle between the eye-space bore and -Z <= 25 deg (warn), fail > 35.
  Muzzle depth >= grip depth + 15 cm (pistol + 8). Fix text: "raise place.toe_in / lower cant ...".
- G2 `not_sideways`: `|bore.x| <= 0.45` and the projected barrel length <= 0.45 W. Fail text:
  "the gun is drawn side-on; a first-person gun points away from the eye".
- G3 `reads_3d`: among gun pixels of the hip still, classify the gun-space normal: top
  (`n.y > 0.7`), side (`|n.x| > 0.7`), rear (`n.z > 0.7`). Need top >= 6%, side >= 15%, and at
  least 3 orientation classes (of top, bottom, left, right, rear, front) each >= 4%. Fail =
  "reads as a flat card".
- G4 `placement`: grip pixel in `x [0.55, 0.92] W`, `y [0.62, 1.08] H` (mirrored when left-handed);
  extent 0.35-0.45 (warn outside), fail outside 0.30-0.52; viewmodel coverage 9-30% of the frame;
  the central box of 20% W x 20% H has <= 2% viewmodel pixels in hip clips.
- G5 `scale`: hand length (wrist to middle tip, cm) / grip block length in [1.5, 2.4]; palm
  width / grip width in [2.0, 3.4]; `arms.scale` in [0.85, 1.2]; gun length inside R3.
- G6 `arm_ends`: no elbow end or sleeve cut is visible: every arm's elbow projects outside the
  frame or lies behind the near plane in every frame; each forearm touches a frame edge.

Hands (hip still, every key frame, and every 2nd frame of every clip):
- H1 `layering`: per gripping hand, using its grasp's `expect`: every listed `front` segment
  (or the minimum count) has >= 3 visible pixels with gun geometry behind them; palm occluded
  fraction (palm pixels in `Gh` hidden by the gun in `Gc` / palm pixels in `Gh`) inside
  `palm_occluded`. Fail text: "palm must sit behind the grip with the fingers wrapping in front".
- H2 `no_penetration`: max over capsule samples of `r - gunDist` <= 0.35 cm (fail > 0.6); finger
  vs. finger capsule distance >= 0.7 (r1 + r2) for non-adjacent segments. During regrip travel
  the tolerance is the same (the lift keeps the hand clear).
- H3 `contact`: a gripping hand has palm gap <= 0.6 cm and >= 3 finger segments in contact
  (pinch grasps: thumb + >= 1 finger); `air` list empty or warn.
- H4 `joints`: all joints inside limits; wrist flexion <= 45, deviation <= 25 (warn at 30 / 18);
  reach <= 0.97.
- H5 `trigger`: on `shot` frames the index pad is within 0.8 cm of the `trigger` socket; on
  other frames it is either on the trigger or indexed outside the guard without penetration.

FX:
- F1 `flash_axis`: for every flash frame where the projected cone length >= 6 px:
  `|axis_deg(pixels) - axis_deg(projected bore)| <= 4` (fail > 6). Shorter: the flash pixel
  centroid is within `0.6 * size_px` of the projected muzzle.
- F2 `flash_origin`: some flash pixel within 2 px of the projected muzzle (or the muzzle is
  occluded by the gun in `Gc`, in which case flash pixels border the occluding gun pixels).
- F3 `flash_timing`: flash pixels exist exactly on shot frames k, k+1 (k+2 optional), nowhere else.
- F4 `casing`: first casing frame centroid within 4 px of the projected `eject` socket; its
  screen velocity over the first 2 frames has a positive component along the projected eject
  direction; guns with `action` of a type that ejects must have an `eject` event after each `shot`.
- F5 `smoke_origin`: first smoke frame centroid within 8 px of the projected muzzle.

Animation:
- A1 `recoil`: peak back travel within 2 frames of the shot (at 24 fps; scale by fps) inside
  `[1.5, 7] cm x class scale x (0.55 for fire_ads)` (the fixed 1.5 cm floor fails the smg and every
  `fire_ads` with the 8.3 defaults: 95 cm/s at w 26, z 0.42 peaks near 2.2 cm x scale), AND the
  peak is visible: the projected muzzle or grip moves >= 3 px (>= 2 px in `fire_ads`);
  peak muzzle rise 2-10 deg x the same scale; the pitch offset changes sign at least once (overshoot) or decays
  monotonically within 4 frames for `fire_ads`; the last frame is within 0.5 px / 0.3 deg of rest.
- A2 `loop_seam`: loops: frame N-1 -> frame 0 socket step <= the median in-loop step x 1.5.
- A3 `continuity`: grip socket step per frame <= 16 px at 15 fps (scaled by fps) and second
  difference <= 12 px, except on `shot` frames. Catches pops.
- A4 `not_2d_slide`: `reload`: gun rotation range (max geodesic angle between two frames) >= 12
  deg; mag travel >= 8 cm; the mag never penetrates the receiver by > 0.4 cm; a hand is in
  contact with the mag whenever `mag:'hand'`. `inspect`: >= 3 key orientations pairwise >= 35 deg
  apart; some frame with `|dot(gunX, toEye)| >= 0.7` (a side shown) and some frame with
  `dot(gunY, toEye) >= 0.55` (the top shown); each hand's palm-normal direction varies by >= 30
  deg over the clip; >= 1 `regrip_*` event; mask IoU between the hip frame and each inspect key
  frame (gun masks, bbox-normalised) < 0.6.
- A5 `ads`: last `ads_in` frame and all `ads_idle` frames: `sight` and `front_sight` (or the
  scope axis vanishing point) project within 1.5 px of the frame centre; bore within 1.5 deg of
  -Z; fov differs from hip fov by >= 4 deg; `ads_in` gun depth and roll change monotonically
  after f1 except the overshoot frame; hip and ads frames differ in gun rotation by >= 5 deg
  (not a translation). Scoped: lens radius >= 0.28 H; reticle within 1 px of the centre; the
  vignette ring exists (>= 60% of ring pixels are ink in the outer band); pixels outside the
  lens are >= 35% covered by the scope / gun; `world_zoom` >= 2; some `ads_in` frame shows the
  scope shadow crescent (>= 8 ink pixels inside the lens).
- A6 `mechanics`: `fire`: some action node moves >= 1.5 cm or >= 25 deg within the clip; the
  trigger node rotates; events contain `shot` and (ejecting actions) `eject`; pump guns:
  `pump_back` then `pump_fwd`, the support hand stays in contact with the pump (H3 on those
  frames). `reload`: `mag_out` before `mag_in` (or >= 1 `shell_in`).
- A7 `easing`: for clips with >= 3 keys: the per-frame speed of the grip socket inside each key
  segment is not constant (coefficient of variation >= 0.15), i.e. no linear tweens.
- A8 `weight`: every `pump_back, pump_fwd, bolt_back, bolt_fwd, mag_in, charge` event is followed
  within 2 frames by a gun displacement >= 1 px that decays again (impulse present); non-loop
  clips that leave the hip show the 2-frame anticipation (first motion opposite to the main
  move) and an overshoot at each station arrival (signed distance to the station changes sign
  once); each showing key pose is held >= 2 frames (grip step <= 1 px); a clip that ends at hip
  ends bit-identical to the idle rest frame; <= 60% of frames move faster than 2 px.

Style (stylised frames; gun mask and hand masks from the G-buffer):
- S1 `palette`: distinct colours of the `back` / `gun` / `front` layers over the whole set <=
  `style.colors`; fx colours <= 8 and listed in `palette_fx`; every full frame's colours are a
  subset of `palette` + `palette_fx` (+ scope overlay ink); the two darkest steps of every used
  ramp come from the 3 shared darks; every gun material covering >= 3% of gun pixels shows >= 3
  ramp steps in the hip still.
- S2 `flat_regions`: largest 4-connected single-colour region <= 9% of gun pixels (warn), fail
  > 14%; hands + arms: warn 16%, fail 24%.
- S3 `detail_density`: fraction of gun pixels whose right or lower neighbour (inside the mask)
  has a different colour: 0.16-0.55 (below = flat and fake, above = noise).
- S4 `orphans`: single-pixel islands (no 4-neighbour of the same colour) <= 2% of gun pixels.
- S5 `outline`: >= 80% of shadow-side silhouette pixels (viewmodel vs. empty) are ink.
- S6 `no_aa`: every alpha value in non-fx layers is 0 or 255.
- S7 `silhouette`: gun mask area / convex hull area <= 0.92 in the hip still, and in the
  turntable side frame (yaw 90) <= 0.80 (sights, grip, mag break the outline).
- S8 `value_range`: luminance span of the hip still (5th to 95th percentile of viewmodel pixels)
  >= 90; mean luminance of hand skin/glove vs. gun differs by >= 10.
- S9 `thin`: warn for parts whose projected width in the hip still is < 1.2 px.
- S10 `metal_edges`: at least 25% of convex-crease pixels on metal in the hip still are at ramp
  index >= steps - 2 (specular edge highlights present).
- S11 `bands`: no gradient look. In the hip still, along every row and column inside one part,
  runs of a single colour have median length >= 3 px (parts wider than 12 px); a part narrower
  than 14 px shows <= 4 colours; no part shows more than 6 colours excluding wear / decal texels.
- S12 `clusters`: connected regions of 1-2 px (same colour, 4-connected) that are not wear, decal,
  highlight or outline pixels are <= 1.5% of gun pixels and <= 1% of hand pixels; band-edge spikes
  (6.3.8c pattern) remaining: 0.
- S13 `planes`: in the hip still the mean ramp index of receiver pixels with gun-space normal up,
  toward the eye side, and rear differ pairwise by >= 0.8 steps, top highest (the box reads as
  a box).
- S14 `texel`: texel footprint (6.3.1 after LOD) is inside 0.7-1.4 px for >= 95% of viewmodel
  pixels in every checked frame; every fx card was drawn at 0.75-1.33 texel per px.

Coherence:
- C1 `static`: consecutive frames with identical snapped pose are bit-identical.
- C2 `flicker`: for consecutive frames with gun rotation delta < 1 deg: shift frame t+1 by the
  integer grip displacement; inside the gun mask eroded by 2 px, changed pixels <= 15%
  (rotation delta < 4 deg: <= 38%). Excludes flash-lit frames. `idle` / `ads_idle` with
  `style.idle:"shift"`: 0 changed pixels after the shift (viewmodel mask, no erosion).
- C5 `thin_stable`: every part flagged thin that is visible (>= 1 px) in frame t of a loop or of
  `fire` is visible in frame t+1 unless it left the frame or was occluded (no blinking details).
- C3 `palette_constant`: the same palette array for every clip.
- C4 `layers_exact`: `back` + `gun` + `front` recompose to the full frame minus fx, pixel-exact.

Realism: R1-R13 (4.4) included verbatim as `fail` rules.

Negative tests are mandatory (step 9): each of these constructed cases must FAIL its rule:
gun yawed 80 deg (G1, G2); gun with `w: 0.4` receiver (R2, G3); flash axis rotated 20 deg (F1);
flash moved 12 px (F2); right hand translated 1.5 cm into the grip (H2); hand moved 3 cm off
the grip (H3); hands rendered entirely in front of the gun (H1); single-material gun with wear 0
(S2, S3, R9); inspect replaced by a 2D translation of hip (A4); ads = hip pose moved to the
centre (A5); fire with a frozen action (A6); linear keys (A7); impulses and anticipation switched
off (A8); a material forced to 8 uniform steps on the finger capsules (S11); cluster cleanup
switched off on a wear-0.9 gun (S12); light set to `[0, 0.3, 1]` (S13); texel LOD switched off in
the ADS still and a flash card drawn at 2.5x (S14); `ss:1` with a 0.1 cm wire and the thin-part
floor off in `walk` (C5); idle rendered with a 0.2 deg rotation per frame and no snapping (C2).
Positive control: every negative case differs from the passing Rattlepipe set in ONE switch,
and the test asserts that exactly the named rules flip (so a rule cannot fail for the wrong
reason).

---------------------------------------------------------------------------------------------------

## 10. MCP surface, docs, skill (lean)

Schema changes in `src/mcp.js:375-394` only:
- `action` enum: add `'gun'`, `'hold'` (put them first). `animate` and `critique` are overloaded
  by name; no new action for them.
- New properties (all nested objects, no descriptions unless shown):
  `blocks: {type:'array', items:{type:'object'}}`, `wear: {type:'object'}`,
  `decals: {type:'array'}`, `guide: {type:'string'}`, `arms: {type:'object'}`,
  `grips: {type:'object'}`, `style: {type:'object'}`, `output: {type:'object'}`,
  `debug: {type:'boolean'}`, `add: {type:'array'}`.
  Reuse existing properties: `name, class, set, remove, place, pose, size, canvas, clips, fx, out,
  zoom, background, thresholds, motion`. Check each exists in the current schema before adding
  (`set`, `remove`, `place`, `pose`, `size`, `clips`, `fx`, `out`, `thresholds`, `motion` do).
  `archetype`, `seed`, `thickened`-style reply fields and the nested fields of `style` /
  `output` / `grips` are NOT schema properties (the schema does not forbid extra properties:
  `guide` already travels that way for `design`); name `archetype` in the description text only.
- Description: rewrite so the 3D path leads and the older paths are one clause each, e.g.:
  "First-person arms + gun. DEFAULT = physical 3D viewmodel rendered to pixel art (art_help
  {topic:"fp"}): gun {name, class?, blocks:[{kind:receiver|barrel|shroud|mag|grip|stock|trigger|
  action|sights|detail, ...}], wear?, decals?, set?|add?|remove?} = original gun model (cm,
  sockets, moving parts) + realism report; hold {name, arms?, grips?, place?, pose?, debug?,
  canvas?} = hands solved onto the grips + a still; animate {name, clips?, style?, output?, fx?,
  out?} = frames, layers (back/gun/front/fx), GIFs, sheets, manifest (sockets, events, fov per
  frame), critique; critique {name}. 2D HERO path (flat, painted): design, anchors, hero, arm,
  animate {name:<hero set>}. SWEEP path (runtime-composed): kit; sweep; template; sweep2d; trace;
  batch; composite; check; paint." Keep every existing action name and parameter in the text or
  in the help topic; anything trimmed from the description must be in `TOPICS.fp`.
- Budget: measure `JSON.stringify(tools).length` before and after (the test prints it on failure;
  or run the snippet in `test/quality.test.js:130-143` manually). Target: after <= 45200. Update
  the assertion to the measured value rounded up to the next 100 and prepend the comment with
  "NNNNN before the fp3 physical viewmodel path (art_fp gun / hold + blocks, wear, decals, guide,
  arms, grips, style, output, debug, add: A -> B measured);" following the existing comment
  format. If the measured size exceeds 45200, shorten the description (not the schema).
- `src/mcp.js:26` server instructions: change "First-person arms + gun/attachment sweeps: art_fp"
  to "First-person viewmodels (3D gun + hands rendered to pixel art; sweeps): art_fp".

Dispatch (`src/fp3ops.js`):
- `export const FP3_OPS = { fp_gun, fp_hold, fp3_animate, fp3_critique }`.
- `export function wrapFp3(OPS)`: replaces `OPS.fp_animate` and `OPS.fp_critique` with wrappers:
  `isFp3(this, a?.name)` (a model def with `fp?.v3`, looked up through `modelDefs(engine)`,
  `modelops.js:987`) -> the fp3 op, else the original function (`.call(this, a, source)`).
- `src/engine.js`: import, add `FP3_OPS` to the `Object.assign` at `:1024`, then call
  `wrapFp3(OPS)` on the next line.
- `src/activity.js` `READ_ONLY`: add `fp3_critique` wherever `fp_critique` is listed; `fp_hold`
  with no `arms/grips/place/canvas` is still a write (it stores the solve): do not list it.
  The wrappers must call the fp3 functions directly (`fp3Critique.call(this, a, source)`), not
  through `this.run('fp3_critique')`, so the op name the engine sees stays `fp_critique` /
  `fp_animate` and activity / graph / usage accounting is unchanged for the old paths.
- Overload order: `isFp3` first; if a hero set of the same name also exists, the fp3 gun wins
  and the reply adds one line saying so. A name that is neither -> the original error text.
- Graph / usage hooks: mirror what `mcp.js:511` does for `art_model` if `art_fp` has an entry;
  do not add new structures.

Docs:
- `src/docs.js` `TOPICS.fp`: rewrite using the core + sections mechanism (`docs.js:472-533`): the
  core (what `art_help {topic:"fp"}` returns; hard limit 2600 chars) = the shortest path of
  section 3, one minimal JSON per call (`gun` with an archetype + 2 edited blocks, `hold`,
  `animate`), the five most common critique fixes, and the section index. Everything else is a
  section fetched on demand (`blocks`, `realism`, `hands`, `clips`, `style`, `outputs`, `rules`,
  `hero2d`, `sweep`). Errors and replies point at the section that helps (`see art_help
  {topic:"fp", section:"blocks"}`), so an agent never needs `full:true`. Content, in sections:
  (1) the 3D viewmodel workflow of section 3 with one full JSON example per call; (2) block catalogue with fields and defaults, one line each;
  (3) "what makes a gun read as real" checklist (R1-R13 in plain words + the realism cues:
  bore line, port, trigger guard, mag well, sights on a line, fasteners, welds, seams, bevels,
  material separation, edge highlights, edge wear, recess rust, scratches, grime, moving parts);
  (4) hands: grasps, grips overrides, arm looks; (5) clips, events, clip override format, ADS and
  scope, inspect stations; (6) style options; (7) outputs + manifest fields + engine notes
  (layer order, additive fx, scope circle, fov per frame); (8) critique rule ids with one-line
  fixes; (9) the 2D hero path (existing text, shortened, re-scoped: "flat painted option; or
  paint over a 3D still with hold {canvas}"); (10) the sweep path (existing text kept).
  Existing help-size tests (`test/tokens.test.js`, `test/llms.test.js`): run them; if a size
  budget fails, tighten wording first, then raise the number with a comment.
- `src/skills.js:234` skill `fp-weapon`: rewrite as the 10-step recipe of section 3 with the
  proof weapon's JSON as the worked example and a "common critique failures -> fix" table.
- `README.md`: replace the fp hero paragraph lead with the 3D viewmodel path (keep the hero and
  sweep mentions); do not add images that do not exist in the repo.
- `CHANGELOG.md`: one entry under the unreleased / 1.0 heading.
- `npm run docs:llms` to regenerate `llms.txt` / `llms-full.txt`.

---------------------------------------------------------------------------------------------------

## 11. Proof specification

Output root: `C:\dev-overflow\claude-tmp\fp3d\proof\`. All calls through the CLI bridge with
`--home C:\dev-overflow\claude-tmp\fp3d\home --port 1`, logged to `calls.log` (one line per call:
index, tool, JSON). Write `notes.md` there (call count, critique, friction).

Weapon A, "Rattlepipe": scrap pump shotgun (class shotgun). Grounded realism cues, all required:
- Receiver: box-steel, chipped `paint_od`, bevel 0.4, weld bead where the pipe barrel meets it,
  two visible cross pins, a bolted repair `plate` on the left side with 4 screws, a seam line,
  an ejection port on the right with the dark bolt visible inside.
- Barrel: galvanised water pipe (`profile:"pipe"`, hollow muzzle, sawn crown), duct tape wrap
  with a loose tail, a hose clamp near the muzzle, bead front sight; under it a blued tube
  magazine held by a clamp.
- Pump: pale wood forend with 5 grooves, action bars to the receiver; it slides 9 cm.
- Grip: sawn-off walnut stock wrist with a raw sawn end and a rag wrap; trigger with a
  bent-rod guard; sling mount loop.
- Wear: level 0.7: bare steel on edges, rust in recesses and blotches on the pipe, scratches
  along the receiver, grime underneath; tally-mark decal on the left receiver face (one art_draw
  canvas).
- Moving parts animated: trigger, pump + bolt on fire, shells into the tube on reload.
- Arms: fingerless leather gloves, canvas jacket sleeves, bandage wrap on the left wrist.

Weapon B, "Ratbite": sawn-off bolt rifle (class sniper), rebar stock, cracked pipe scope
(`sights:{type:"pipe_scope", zoom:2.5, reticle:"duplex"}`), box mag, turn-bolt action,
`cloth_tape` on the grip, copper wire wrap on the scope mount. Purpose: scoped ADS and bolt
cycling. Clips: `idle`, `fire` (with the bolt cycle), `ads_in`, `ads_idle`, `fire_ads`, `turntable`.

Deliverables (A: all; B: as listed), each a GIF at zoom 2 plus PNG frames and layers:
`idle`, `walk`, `fire` (flash aligned, pump cycle, shell ejects), `reload` (shell by shell),
`ads_in` + `ads_idle` + `fire_ads` (bead sight picture), `inspect`, `draw`, `turntable`;
`contact.png`; `rattlepipe.fp3.json`; `hip_debug.png` (hold debug still); `layers_demo.png` (one
fire frame: back, gun, front, fx side by side + recomposed); for B additionally `scope_demo.png`
(ads_in frames 0, 3, 5, 7 side by side).

Proof acceptance (look at every image; all must hold; otherwise fix the tool, not the image):
1. Hip: the barrel recedes toward the crosshair; you see the top of the receiver, its left
   side and the rear face; the gun sits bottom-right at ~40% of the frame; it is unmistakably a
   solid object, not a card.
2. The right hand: thumb and fingertips in front of the grip, palm hidden behind it; fingers
   are separate, jointed, and stop on the surface. The left hand holds the pump from below with
   the thumb on the near side.
3. Fire: on frame 0 the flash starts at the pipe mouth and extends along the barrel direction
   (into the screen, toward the crosshair); the barrel and the left hand are lit by it; the gun
   kicks back and up, overshoots and settles; the pump goes back, a red shell leaves the port to
   the right, the pump returns.
4. Reload: the gun rolls toward the left hand; shells go into the tube one by one; the hand's
   angle changes with the gun.
5. ADS (A): the gun rises and rolls level to the eye; the bead ends on the crosshair; the view
   is down the top of the receiver. ADS (B): the scope comes up to the eye, the ocular fills the
   frame, a shadow crescent slides away as it centres, the lens opens with a vignette ring and a
   duplex reticle on the crosshair; the manifest shows fov 50 -> 38 and `world_zoom` 2.5.
6. Inspect: you see the left side, then the right side with the port and a press check, then
   the top with the sights; the support hand lets go and re-grips; forearms change angle.
7. Looks like pixel art: <= 40 colours, banded light, ink outline on the shadow side, bright
   edges on steel, rust and tape readable at 1x; nothing shimmers in idle.
8. Turntable: the gun reads as the same object from every angle and does not resemble the kit
   shotgun (`art_fp kit` preview for comparison in `notes.md`).
9. `critique.pass === true` for both weapons with zero `fail` and at most 3 `warn`, and every
   negative test of section 9 fails as specified.
10. Finished-set call count for weapon A (from `calls.log`, excluding views after the final
    animate): <= 30.
11. Weak-model benchmark (memory rule "prove with Haiku"): one Haiku subagent, given only
    `art_help {topic:"fp"}` and the CLI bridge, builds a different original weapon (e.g. a taped
    SMG with a drum) to `critique.pass` in <= 30 calls. Record its call log and contact sheet in
    `C:\dev-overflow\claude-tmp\fp3d\haiku\`. If it fails, the failure points go back into the
    help text / error messages / defaults, and the run is repeated once.
12. Look audit: the hip still, one fire frame and one inspect key at 1x and 3x pass every row of
    the 6.5 table (one line per row in `notes.md`), next to the two failure images of section 0.
    S11-S14 and C5 pass. Nothing blinks or crawls in `idle.gif` and `walk.gif` viewed at 1x.
13. Weight audit: in `fire.gif` and `reload.gif` the gun visibly reacts to the pump / bolt / shell
    / mag stops (A8), key poses are held, and every clip that returns to hip chains into `idle`
    without a pop (play `fire` -> `idle` -> `reload` -> `idle` as one GIF, `chain.gif`).
14. Scope audit (B): `ads_in.gif` over the range backdrop shows the world pushing in and the
    50 m target magnified inside the reticle (8.5 preview).

---------------------------------------------------------------------------------------------------

## 12. Ordered implementation steps

General: after every step run `node --test test/fp3d.test.js` (fast) and before step 10 and at the
end the full `node --test test/` in the background with output to
`C:\dev-overflow\claude-tmp\fp3d\test.log` (it can take minutes; read the tail of the log).
Dev images: write a throwaway script `scripts/fp3-dev.js <step>` that builds an `Engine` on a temp
home and writes PNGs to `C:\dev-overflow\claude-tmp\fp3d\steps\`; Read every acceptance image.
Tests use frame `[192, 108]` unless a rule needs 384x216, so the suite stays fast (< 20 s for the file).

Step 0. Baseline.
- Run the full suite, save the log. Record the tool-list size (temporarily lower the assertion
  locally or print it) in `C:\dev-overflow\claude-tmp\fp3d\baseline.txt`. Read section 0's files.
- Accept: suite green before any change.

Step 1. `src/fp3raster.js`: camera, near clipping, `rasterG`, `rasterCard`.
- Exports: `cam3(W, H, fov, near = 3)`, `proj3(cam, p)`, `unproj3(cam, sx, sy, depth)`,
  `clipNear(tri attrs, near)`, `rasterG(drawables, cam, W, H)`, `mergeG(Ga, Gb)`,
  `rasterCard(G, cam, quad:[4 eye-space corners], sprite:{width,height,data}, out RGBA)`,
  `drawableOfNodes(info, world: Map, eyeM: 3x4, classify)` (gun rig -> drawables with `rest` =
  node-local positions + `(0, 1000 * nodeIndex, 0)`, `mat` from the group's 1x1 texture colour
  through the fp3 registry, textured groups kept as decals).
- Tests (`test/fp3d.test.js`): a unit cube at z -30 projects to the analytic rectangle; depth
  equals the analytic distance within 0.05; a long box crossing the eye plane (z from -60 to +20)
  renders without holes or wrap-around and all drawn depths >= near; back faces are culled;
  `mergeG` picks the nearer fragment; a card behind a box writes no pixels.
- Accept image `s1_gbuffer.png`: the kit shotgun (`gunModel('shotgun')`, `fpkit.js:99`) at the hip
  placement as a false-colour normal map and a depth map, 384x216: a foreshortened gun receding
  into the frame, stock cleanly clipped at the near plane.

Step 2. `src/fp3style.js`: materials, wear, `stylize`, palette.
- Exports: `MAT3`, `mat3(nameOrHex)`, `decalMaterial`, `stylize(G, cam, {light, wear, texel,
  dither, outline, flash?, palette?})`, `paletteOf(frames)`, `mergePalette(colours, max)`.
- This step is the look gate for the whole project: do NOT start step 3 until the image passes
  every row of the 6.5 table. Budget three tuning rounds; render the sheet with each of these
  switched off in turn (texel LOD, cluster cleanup, small-form cap, shared darks, `ss`) as
  `s2_ablation.png` so the effect of each is seen, and keep the measured S1-S14 numbers of the
  final version in `steps\s2_metrics.json` (they become the regression baseline for step 9).
  Include a test object with fingers-sized capsules (r 0.9 cm) and a 40 cm pipe receding to
  80 cm depth: these are the two shapes that expose render-looking banding and far-end speckle.
- Tests: light contract (three box planes on three ramp indices at hip); texel footprint
  0.7-1.4 px at depths 20, 31, 60 and 100 cm; cluster cleanup is idempotent on its own output
  for (a) and leaves flagged wear texels; a capsule of r 0.9 shows <= 4 colours.
- Tests: output colours are a subset of the used ramps + ink; alpha only 0 / 255; `stylize` is
  deterministic; translating the object by an exact pixel multiple at constant depth gives the
  same image shifted (C4 basis); `wear.level 0` vs `0.8` changes >= 8% of gun pixels and adds the
  `rust` material; `dither:false` removes checker pixels; `mergePalette` reaches the cap.
- Accept image `s2_style.png`: the kit shotgun at hip, wear 0 and wear 0.7 side by side at 3x.
  Must show banded light, ink outline bottom/right, bright edges on steel, rust in recesses,
  texel-sized detail; must not show gradients or noise speckle. Tune `MAT3` hexes and the wear
  constants here until it does; this image sets the look for everything after.

Step 3. `src/fp3gun.js` + op `fp_gun`.
- Exports: `BLOCKS3` (catalogue with defaults per class), `gunDef3(spec)`, `patchBlocks(spec,
  {set, add, remove})`, `realism3(def, rig)`, `silhouetteIoU(defA, defB)`, `gunPreview(engine, def)`.
- `fp_gun(a, source)` in `src/fp3ops.js`: validate (`checkFpName` from `fpops.js:403`), build the
  def, `this.run('model_create', {...})`, build the rig (`buildRig`), compute realism, render the
  preview sheet (side / top orthographic through `rasterG` with an orthographic flag or a far
  camera with fov 4; the two stylised perspective views), reply as 3.1. Unknown block kind / type
  / field -> an error that lists the valid ones.
- Tests: the Rattlepipe spec builds; sockets `grip muzzle eject trigger sight front_sight support
  pump mag_well` exist; nodes `trigger pump bolt` exist with poses; `realism3` passes; a spec with
  `receiver.w 0.4` fails R2; a spec that is exactly the kit rifle's proportions fails R12; `set`
  patches one block and keeps the others and keeps `fp.view3.{arms,grips,place}`; every archetype
  x 3 seeds builds and passes R1-R13 (R12b warns until 2 blocks are edited); a 0.1 cm wire is
  thickened and reported; a beveled receiver with a port builds (no bevel + insets error); decals add a textured plane; the def works with the
  existing ops (`e.run('model_preview', {name})` returns an image, `e.run('fp_sweep', ...)` with
  `guns:[name]` if that parameter path exists; read `fpops.js:463-512` and skip this assertion
  with a comment if custom guns are not accepted there).
- Accept image `s3_gun.png` (the `fp_gun` preview of Rattlepipe): side elevation shows a
  believable pump shotgun layout with every cue of section 11; the 3/4 rear view shows top +
  left + rear faces.

Step 4. `src/fp3hand.js`: hand mesh, collision grid, grip solver, arms; op `fp_hold` (hip only).
- Exports: `HAND3`, `handPose(joints) -> bones`, `handMesh(bones, look, side)`, `armMesh(...)`,
  `triGrid`, `gunCollider(rig)`, `GRASP3`, `solveGrasp`, `solveArm3`, `armsLook(arms)`.
- `placeHip` (5.2) lives in `src/fp3anim.js` (create the file with it now).
- `fp_hold`: load the def, merge `arms/grips/place` into `fp.view3`, solve grasps for the rest
  state, place hip, render the still (two G-buffers, merge, stylise, debug overlay), store
  `fp.view3` with `this.run('model_update', {name, fp:{...}})` (verify `applyPatch`,
  `modelops.js:435-452`, keeps unrelated `fp` fields; if it replaces the object, pass the merged
  object), reply as 3.2.
- Tests: open hand joint positions match the bone lengths; mirror symmetry of left / right;
  on a test cylinder (r 2) the wrap grasp ends with >= 3 fingers and the thumb in contact,
  penetration <= 0.15, deterministic; on Rattlepipe: R hand `grip`: contacts >= 3 fingers + thumb,
  trigger `on` variant within 0.8 cm, `indexed` variant not penetrating; L hand `pump`: palm gap
  <= 0.6; H1 numbers: right palm occluded >= 25%, >= 2 fingertips + thumb tip visible in front of
  the grip; extent within 0.40 +- 0.02; G1-G4 pass at the default placement; forearms reach the
  frame edge.
- Solver robustness tests (the solver must never need a human): run `solveGrasp` for R `grip` and
  L `support` on all 8 archetypes x 3 seeds and on 6 hostile variants (grip `len` 8.5 and 12,
  `rake` 5 and 30, a mag 1 cm in front of the grip, no trigger guard): every run returns a hand,
  penetration <= 0.35, >= 2 finger contacts or an explicit `blocked` / `air` report, joints inside
  limits, and the hip H1 expectation holds for >= 90% of runs (print the failing ones). The
  guard-rod test: a finger closing onto a 0.4 cm rod stops on it (no pass-through).
- Accept images `s4_hip.png` (plain, 3x) and `s4_hip_debug.png`: proof acceptance points 1 and 2.
  If fingers look like sausages or sticks, adjust radii / joint spheres / knuckles / glove
  regions here. Also render `s4_hands_only.png` (hands without the gun) to check the wrap shape.

Step 5. Layers (`splitLayers` in `src/fp3ops.js`).
- Implement 5.6. Tests: C4 exact recomposition on the hip still and on a reload key; `back`
  contains palm pixels under the grip (count > 0 where the gun covers the hand); `gun` contains
  gun pixels under the front fingers; `ids` values match the classes.
- Accept image `s5_layers.png`: back / gun / front side by side + recomposed.

Step 6. `src/fp3anim.js`: stations, ADS solve, clip solver, easing, recoil, springs, moving
  parts, regrip, mag in hand; `fp_hold {pose}` for the other poses.
- Exports: `STATIONS3`, `faceStation`, `adsStation3`, `EASE3`, `CLIPS3(view)`, `solveClip3`,
  `renderFrame3(view, frameState, style) -> {full, layers, G, sockets}`.
- Tests: ADS: `sight` and `front_sight` project within 0.5 px of the centre (irons); scope axis
  at the centre (scoped test gun); `ads_in` passes A5; recoil passes A1 for every gun class
  default; `fire` on a pump gun emits `shot, pump_back, eject, pump_fwd` in order and moves the
  pump node >= 8 cm; inspect passes A4 (orientation separation, side and top shown, regrip
  event) and H2 / H4 on every frame; reload: mag leaves along the well axis, hand in contact
  while `mag:'hand'`; loops pass A2; A7 and A8 hold; `adaptClassClip` output for all 8 gun classes
  has only known events, no `recoil*` layer and off-screen free hands; every clip that returns to
  hip ends bit-identical to the idle rest frame; snapping makes idle frames with sub-pixel motion
  identical (C1).
- Accept images: `s6_ads.png` (ads_in frames 0, 3, 6, 7), `s6_inspect.png` (frames 0, 8, 22, 28,
  38, 50), `s6_reload.png` (6 frames), `s6_fire.png` (frames 0-5, no fx yet). Proof acceptance
  points 4, 5 (A), 6 judged here on stills.

Step 7. `src/fp3fx.js`: flash cards, flash light, casings, smoke; scope pass (8.5).
- Tests: F1-F5 on Rattlepipe `fire`; flash axis error < 1 deg at hip and at three other gun
  orientations (yaw 20, pitch 15, roll 30); flash-lit frame raises the mean ramp index of barrel
  pixels; the casing's first frame is at the eject socket and it leaves to the right; smoke
  alpha is 0 / 255; scope: lens radius, reticle at the vanishing point, shadow crescent present
  when the gun is offset by 1 deg, absent when aligned, manifest `scope` fields.
- Accept images `s7_fire_fx.png` (frames 0, 1, 3, 6, 10 at 3x) and `s7_scope.png` (Ratbite
  ads_in frames 0, 3, 5, 7): proof acceptance points 3 and 5 (B).

Step 8. Outputs: `fp3_animate` (8.6), turntable, contact sheet, manifest; `wrapFp3`; engine
  registration.
- Tests: files exist for every clip (full, layers, GIF, sheet <= 1024 px, contact, manifest);
  manifest validates (every frame has sockets with `px`, `depth`; events inside the clip;
  palette length <= 40; `layers.order`); `fp_animate` with a hero set name still returns the
  hero reply (run the existing helper pattern from `test/fp2d-v2.test.js:25-40`);
  `turntable` has 16 frames and no arm pixels; the render of all default clips for one gun at
  384x216 finishes in < 25 s (log the time; if slower, profile `stylize` and the collision
  queries first). Budget per frame at `ss:2`: raster <= 25 ms, stylise <= 20 ms, files <= 30 ms.
  Required savings before lowering quality: identical snapped poses reuse the rendered frame
  and its encoded PNG bytes (idle, holds, settles: 30-40% of all frames); `style.idle:"shift"`
  renders one image per idle clip; `Gg` / `Gh` are stylised only in the overlap region (5.6);
  GIFs are encoded from the palette indices (global palette, no per-frame quantisation). If the
  budget still fails: `ss:1` for clips other than `idle` / `fire` first, then report; do not
  drop layers or clips. A partial run (`clips:["fire"]`) must finish in < 5 s and leave the other
  clips' files and manifest entries untouched (test).
- Accept: `contact.png` and the GIFs of Rattlepipe in `steps\s8\` (view idle, fire, inspect).

Step 9. `src/fp3check.js`: `RULES3`, `critique3`, `fp3_critique`; embed in `fp3_animate`.
- Tests: Rattlepipe passes every rule; each negative case of section 9 fails exactly its rule
  (build the bad case by overriding the view / clip / fx through test-only hooks exported from
  the modules, e.g. `renderFrame3(..., {debugOverride})`; do not add agent-facing switches for
  them); `fp_critique` with a hero set name still runs the hero critique; `fp3_critique` writes
  no files and no model changes (compare the def before / after).
- Accept: the critique JSON of Rattlepipe saved as `steps\s9_critique.json`: `pass:true`.

Step 10. MCP schema, description, budget test, docs, skill, README, CHANGELOG, llms.
- As section 10. Tests: `test/quality.test.js` green with the new measured number; a new test
  that calls the MCP tool path (`art_fp` with `action:"gun"`, then `hold`, then `animate` at
  192x108 with `clips:["idle","fire"]`) through the same dispatch the server uses (see how
  `test/quality.test.js` or `test/fp.test.js` invokes tools); `art_help {topic:"fp"}` text
  contains `gun`, `hold`, `blocks`, `critique`, and still contains `design`, `hero`, `sweep`,
  `sweep2d`, `batch`, `paint`; `test/llms.test.js` green after `npm run docs:llms`.

Step 11. Proof run (section 11) with the CLI bridge, both weapons, then the Haiku benchmark.
- Everything in "Proof acceptance" 1-14. Fix the tool for every failed point and re-run; record
  each fix in `notes.md` as "friction found and fixed".

Step 12. Final verification.
- Full `node --test test/` green (log saved). No changes to existing test expectations other
  than the tool-list budget (and a help-size budget if step 10 needed it, with a comment).
- `git --no-pager status --short` lists only: `src/fp3raster.js`, `src/fp3style.js`,
  `src/fp3gun.js`, `src/fp3hand.js`, `src/fp3anim.js`, `src/fp3fx.js`, `src/fp3check.js`,
  `src/fp3ops.js`, `src/engine.js`, `src/mcp.js`, `src/docs.js`, `src/skills.js`,
  `src/activity.js`, `test/fp3d.test.js` (and `test/fp3d-check.test.js` if split),
  `test/quality.test.js`, `README.md`, `CHANGELOG.md`, `llms.txt`, `llms-full.txt`,
  `scripts/fp3-dev.js`, `plan-fp.md`. Anything else: stop and report.
- Do not commit or push unless asked.

---------------------------------------------------------------------------------------------------

## 13. What happens to the earlier paths (improve, never remove)

- 2D hero path (`design`, `anchors`, `hero`, `arm`, `animate {hero set}`, `critique {hero set}`):
  kept working unchanged; re-scoped in the docs as the flat, painted option (stylised 2D games,
  melee / tools without a 3D model, quick mock-ups) and as the paint-over stage for stills:
  `hold {canvas}` writes a 3D still into a hero pose canvas with real perspective and real
  layers, which the agent can then repaint and animate with the hero tools.
- Sweep path (`kit`, `sweep`, `batch`, `composite`, `check`, `paint`, `template`, `sweep2d`,
  `trace`): unchanged; it remains the answer for runtime-composed attachments and skins. fp3 guns
  are ordinary cm art_models with `fp.kind:'gun'` sockets, so they can be swept.
- `art_model` fp templates (`fp_arms`, `fp_rifle`, `fp_pistol`, `hold`, `check`): unchanged.
- No golden or existing expectation changes besides the budgets named in step 10.

---------------------------------------------------------------------------------------------------

## 14. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Hands still read as sticks / sausages at 8-9 px finger width | Step 4 has a dedicated image gate; joint spheres, knuckle bumps, pads, glove / skin / nail regions, contact shadows; `s4_hands_only.png` reviewed before moving on. |
| Stylised render still looks like a 3D render | Step 2 image gate sets the look before any other work; rules S1-S10; texel-snapped object-space detail; no gradients / AA by construction. |
| Shimmer when the gun moves slowly | Pose snapping (6.4), object-space dither and detail, rules C1 / C2. |
| Contact-march solver leaves a finger in the air or tunnels a thin part | Steps of <= 0.12 cm; `air` reported and failed by H3; per-gun `grips` overrides (`off`, `roll`, `lean`); thin-part test with the trigger guard. |
| Inspect poses exceed wrist limits | Automatic `mix` reduction (8.4) with the A4 separation still enforced; pole search (5.5). |
| Sign errors in orientation math | Contracts are behavioural tests (muzzle moves toward the centre, top leans in), face stations are built from "which face looks at the eye", not from Euler angles. |
| Near-plane artefacts in ADS / scoped views | Real polygon clipping (step 1 test with a box through the eye plane); near 3 cm; scope eye relief >= 5 enforced in the block. |
| Tool-list budget | Only 2 new actions and 10 nested properties; description rewritten; number raised deliberately with the measured value. |
| Render time in tests | 192x108 in tests; grasp cache; triangle grid; time assertion in step 8. |
| `model_update` replacing the `fp` object, losing `v3` | Verified in step 4; always pass the merged object. |
| FX sprite conventions (pivot, direction) assumed wrong | Step 7 reads `renderFx` metadata first and has a 4-orientation axis test. |
| Agents produce implausible guns | Block defaults per class, auto-added sockets, realism report with `fix` strings on every `gun` reply, help checklist, Haiku benchmark. |
| Scope picture needs the game's world render | Lens is transparent in the sprite; manifest gives circle, reticle, zoom, fov per frame; the `scope` layer is exported separately; preview GIFs show the backdrop through the lens. |
| Far end of the barrel turns into crawling speckle; ADS shows fat texel blocks | Texel LOD (6.3.1), rule S14, the receding-pipe test object in step 2. |
| Fingers show 5-6 thin bands (the clearest "this is a render" tell) | Step counts 3-5, non-uniform thresholds, small-form cap, rule S11, capsule test object in step 2. |
| Idle shimmer despite snapping (perspective re-rasterises edges even on pure translation) | `style.idle:"shift"`: one rendered image moved by whole pixels; C2 demands 0 changed pixels. |
| Thin details (wire, bead, guard) blink between frames | Thin-part floor at build, coverage resolve `ss:2` with the thin-part exception, rule C5. |
| Flash sprite is perspective-warped pixel art (mixed pixel sizes, soft additive colours) | Sprites requested at the projected size, 1-bit alpha, 5-colour ramp, opaque blend; rule S14. |
| `animate` exceeds the tool-call time budget | Frame reuse for identical poses, overlap-only layer stylise, index-based GIF, partial re-render by clip; measured budget in step 8. |
| Finger starts inside geometry and is reported as "touching" | Start check + palm back-off + `blocked` report (5.4.4); hostile-variant solver tests in step 4; `joints` / `curl` overrides. |
| Class clips assume the old solver (events, recoil layer, finger presets, free-hand positions) | `adaptClassClip` (8.2) with an event map, preset mapping and off-screen check; unknown states dropped with a note. |
| `gun {set}` wipes the stored hold | `fp.view3` carried over on rebuild, only `solved` cleared (4.1). |
| Help text grows past the token budgets and weak models stop reading | Core <= 2600 chars + sections; archetypes; `animate` self-solves the hold; replies capped and grouped. |

---------------------------------------------------------------------------------------------------

## 15. Definition of done

1. Steps 0-12 complete; every step's tests and image gates met.
2. `node --test test/` passes; `npm run docs:llms` output committed-ready; tool-list size within the
   new deliberate budget.
3. `art_fp gun / hold / animate / critique` work end to end through the MCP tool path; every
   pre-existing `art_fp` and `art_model` action behaves as before.
4. Proof folder contains both weapons' deliverables and `notes.md`; all 14 proof acceptance
   points hold; `critique.pass` true for both; the negative tests fail as specified.
5. The owner's verdict items are each tied to a passing rule and a proof image: real first-person
   perspective (G1-G3, point 1), gun as a physical object (R2, G3, point 8), not sideways (G2),
   flash on the barrel axis (F1-F2, point 3), proper animation (A1-A7, points 3-6), hand layering
   with the palm behind and fingers in front in frames and in exported layers (H1, C4, point 2),
   jointed fingers that stop on the surface (H2-H3), original gun (R12), ADS as a 3D raise with
   scope picture (A5, point 5), inspect through real angles with regrips (A4, point 6), guns
   that read as real (R1-R13, S10, point 7). Pixel art and not a render (S1-S14, C1-C5, the 6.5 table, point 12);
   weight and timing (A7, A8, point 13); scope zoom visible in the preview (point 14).
6. A finished set takes <= 30 calls (proof log) and the Haiku benchmark reaches `critique.pass`.

---------------------------------------------------------------------------------------------------

## Review 2 (Fable): changes

Verdict: the architecture (physical cm models, one camera, one z-buffer, sockets drive FX, rules
with negative tests) meets the owner's perspective, layering, FX-alignment, ADS, inspect and
realism requirements by construction. The weak points were the look (the stylise spec would
still have read as a cel-shaded render), temporal stability, a few facts about the existing code,
solver robustness, animation weight, and reply / help size. Changes made in place:

Code facts checked against the worktree (section 0, new rows):
1. `box` cannot combine `bevel` and `insets` (`model3d.js:820` throws). The port spec used
   both; 4.2 now builds the port from separate parts. Without this step 3 fails on the first gun.
2. `model_update` replaces `fp` wholesale (`modelops.js:448`), and `gun {set}` rebuilds with
   `overwrite`: 4.1 now carries `fp.view3` over. Otherwise every gun edit silently deletes the hold.
3. Class clips do not match the fp3 vocabulary (events `pump` / `bolt_up`, `recoil` layers,
   `FINGERS` presets with 2 flex values, absolute free-hand points): added `adaptClassClip` (8.2)
   and `presetJoints` (5.4.10). The plan said "reuse classClips" without the adapter.
4. Cylinders are smooth-shaded by default with 10-12 segments; the crease test (`dot < 0.82`)
   would have fired between facets or not, depending on the count: creases now need two parts or
   two flat faces (6.3.2), round parts use 16 / 12 segments (4.1).
5. FX sprites can be premultiplied / additive and have a fixed cell per class: cards are now
   requested at the projected size and converted to straight 1-bit colour (7).
6. Dispatch / accounting: ops must be named `fp_gun` / `fp_hold`; wrappers call fp3 functions
   directly so `READ_ONLY` and usage accounting of the old paths do not change (10).
7. `ARM.fore` is 29, not 27: use the constants.
8. Confirmed as cited: `fp.js` helpers, `gunModel` / `GRASP`, `buildRig`, `posedWorld` (sockets
   keyed `socket_<k>`, `pre`, `mesh:false`), `rasterEye` (no near clip), `twoBone`, `writeSequence` /
   `backed`, `normFx` / `renderFx`, `MODEL_KEYS` contains `fp`, budget line `size < 44500`.
   Not run: no tests or builds were executed for this review (read-only on source).

Pixel-art look (the owner's "must not look like a generic 3D render"):
9. Ramp steps cut from 5-8 to 3-5 with non-uniform band thresholds and a small-form cap (6.2,
   6.3.5). Reason: 7-8 bands on a 45 px receiver and 5 on a 14 px finger are a gradient; that is
   the main tell of a render. New rule S11 + negative test.
10. Shared darks across all ramps (6.2, S1). Reason: unrelated shadow colours per material look
    like a material library; one shared shadow set looks painted.
11. Light contract instead of a fixed vector (section 2, S13): the cited light put the side and
    rear planes on the same ramp step, which flattens the box.
12. Texel LOD (6.3.1, S14). Reason: a fixed object-space texel is 1 px only at the grip; the far
    barrel gets 2-3 texels per pixel (crawling speckle) and ADS gets 3-6 px blocks (mixed pixel
    sizes).
13. Cluster cleanup extended from single orphans to 2 px crumbs and band-edge spikes, with wear
    texels exempt (6.3.8, S12). Reason: clean clusters are what separates pixelled from rendered.
14. Outline exceptions for 1-3 px parts, coloured lines between fingers, darker treatment on the
    farther object at hand / gun boundaries (6.3.6). Reason: ink on thin parts turns them into
    black lines; the finger and layering reads depend on these lines.
15. Coverage resolve `ss:2` + thin-part floor at build + rule C5 (6.1, 4.1). Reason: wire, bead,
    guard rod and pins are 1-2 px at 384x216 and blink with centre sampling.
16. Clean hip slope search (6.4). Reason: regular stair steps on the long barrel edges in the
    pose that is on screen most of the time.
17. Idle as whole-pixel shifts of one rendered image (`style.idle:"shift"`, 6.4, C2 = 0 changed
    pixels). Reason: pose snapping alone does not stop edge crawl, because perspective
    re-rasterises edges even under pure translation.
18. Flash and smoke as opaque, 1-bit, 5-colour sprites drawn 1:1 (7, `palette_fx`). Reason: an
    additive, perspective-warped sprite breaks the palette and the pixel grid in the most
    watched frame of the set.
19. 6.5 rewritten as a tell-by-tell table tied to rules; step 2 is an explicit look gate with
    ablation images and two hard test objects (finger capsule, receding pipe).

Layers:
20. Casings moved to their own G-buffer (5.6). Reason: with casings inside the gun buffer but
    exported in `fx`, the recomposition invariant breaks and the gun layer has holes under a
    flying shell. Second invariant added (layers + fx == full frame).

Hands:
21. Sample spacing <= radius, start-in-contact check with palm back-off, last-free-pose result,
    one automatic retry, `curl` / `joints` overrides, solver never throws (5.3, 5.4). Reason: the
    "steps <= 0.12 cm" claim was wrong (a 2 deg step moves a fingertip 0.35 cm), 3 samples per
    phalanx let a guard rod through, and an open finger that starts inside a mag would have been
    reported as touching. Step 4 gets archetype x seed and hostile-variant solver tests.

Animation:
22. Mechanical impulses at pump / bolt / mag / shell stops and stroke timings (8.3), timing
    principles (anticipation, overshoot, holds, spacing, exact return to the idle frame) (8.4),
    rule A8 + negative test. Reason: the plan had recoil physics but everything else was eased
    interpolation; weight comes from the stops.
23. A1 thresholds scaled by class and ADS factor plus a visibility floor in pixels. Reason: with
    the stated spring constants the smg and every `fire_ads` fail the fixed 1.5 cm floor.
24. Scope preview over a procedural range backdrop drawn at `world_zoom` / scope `zoom` (8.5,
    proof point 14). Reason: with a flat backdrop the proof cannot show "zooming into a scope".

Workflow, cost, budgets:
25. Archetype starters with echoed blocks, `animate` self-solving the hold, partial re-render by
    clip with manifest merge (3). Reason: a weak model must get a passing set in 2 calls and
    iterate one clip in seconds; R12b keeps starters from shipping unedited.
26. Reply caps and grouped critique issues with actionable `fix` strings (3, 9); help topic as
    core <= 2600 chars + sections (10). Reason: 13 realism rows and per-frame issues per reply,
    and a 10-part help text, break the terse-reply rule.
27. Time budget itemised with required savings (frame reuse, overlap-only layer stylise,
    index GIFs) and a fallback order that never drops features (step 8).
28. `hold {canvas}` name rule and overload order (3.2, 10). Reason: a hero set named like the
    gun would become unreachable.
29. Negative tests extended (A8, S11-S14, C5, C2 idle) with a one-switch positive control so a
    rule cannot fail for the wrong reason. Proof points 12-14 and risk rows added.

Not changed: file layout, step order (the look gate stays at step 2, before any gun work), the
block catalogue, stations, ADS solve, scope pass, manifest shape, improve-never-remove section.

Remaining risks: (a) the 25 s full-run budget is tight with `ss:2` and ~210 frames x 5 PNGs +
GIFs: measure in step 1 and step 8, not at the end; (b) hands are the highest visual risk: the
step 4 image gate decides, expect two or three rounds on radii, pads and glove regions;
(c) inspect wrist limits may force `mix` down far enough to weaken the "different angles" read:
A4 keeps the floor, but look at the stills; (d) the tool-list budget rises by roughly 700-900
chars: keep nested fields out of the schema; (e) the new numeric thresholds (S11-S14, A8, impulse
velocities, band thresholds) are reasoned starting values, not measured: tune them at the step 2
and step 6 gates and record the final numbers.

## Owner decisions

1. Idle style: `"shift"` (one image moved by whole pixels, zero shimmer, no parallax; chosen as
   default) or `"3d"` (real breathing with parallax, some edge crawl).
2. Flash blend in the shipped full frames: `"opaque"` sprite (chosen: keeps the palette, classic
   boomer-shooter look) or `"additive"` glow (more modern, breaks the 40-colour claim).
3. Colour and band budget: 40 colours with 3-5 steps per material (chosen: reads clearly as
   pixel art) or a richer 56-64 colours with 5-6 steps (more "realistic", closer to a render).
4. Checkpoint: stop for the owner's look at the step 2 style sheet and the step 4 hip still
   before animation work starts (recommended after two failed attempts), or run through to the
   proof without stopping.
5. Tool-list budget increase (about +0.8 k chars for two actions and ten properties): accept, or
   trim further by moving the 2D hero / sweep action lists out of the description into help.
