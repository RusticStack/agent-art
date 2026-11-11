# SV: why the ship fails

Branch `wp/SV-ship-spike` (from `next/3d` 2c76650). Evidence files are in `docs/plans/spikes/SV/`:
the two hand-built fighters (`twinboom.create.json`, `manta.create.json`), their contact sheets
(`twinboom-sheet.png`, `manta-sheet.png`), the untouched template for comparison
(`template-seed1-sheet.png`), the rebuild script (`rebuild.ps1`, the command log in executable form) and
the two measuring scripts (`measure.mjs`, `sameness.mjs`). Nothing under `src/`, `packages/`, `web/`,
`scripts/` or `test/` was touched. The baseline run directories were only read.

## Verdict

**The fighter fails because the tool hands the subject a finished ship and every signal says it is
done.** The help calls the template "a complete ORIGINAL ship", the template satisfies every measured
requirement of the brief on its own (completion 97 with zero edits), its seed changes six numbers inside
narrow ranges, and all six subjects even chose the same seed (7). They then spent their budget on
names, sockets and engine plumbing. No subject touched the hull, the wings or the gear.

The template itself reads badly for reasons that sit in three places:

1. **Template parameters**: a fixed jet-dart plan and profile (body 1.0 m tall and 2.3 m wide on a 9 m
   ship), engines half sunk into the tail corners, everything scaled from one length.
2. **Builders**: `wing_panel` is a two-station extruded plate (6% thick at the root, 0.16 m); the tail
   fins are 0.06 m thick; `landing_gear` defaults to a 0.1 m strut whatever its length; the canopy frame
   bars are a hard-coded 0.7 px radius; `mirror` is silently ignored on assemblies.
3. **Texture step**: with no `textures` argument the template still uses the kit textures, and the
   painted hull tiles at one texel per model pixel. That gives a 1.0 x 0.5 m panel grid with seams,
   bolts and hatches, laid over geometric grooves every 1.28 m, with a dark default palette and no
   accent. On the sheet, the ship pixels have 3 to 4 times the edge density of a hand-built ship and a
   mean lightness of L* 29-32 against a background of L* 14.

With today's tool and no template I built two clearly different fighters (twin boom, and a manta
lifting body) that pass the brief at completion 100. They have thick wings, gear with real feet, framed
canopies, a three-colour livery and calm panels. Their silhouette overlap with the template is 0.34-0.48
(the six baseline fighters overlap each other at 0.80-1.00). Building them took knowledge a subject does
not have: I read `src/hull.js` and `src/structures.js` to learn that a hull rotated by [90, 0, 90] makes a
swept wing with an airfoil section. So the parts exist, but they are hidden.

The fix, in order: change what the help and the reply say about the template (now, cheap). Add ship
parts with volume as builder options (V1, mostly now). Add a flat-livery surface default (V3, now). Add an
archetype that refuses undecided design choices and draws an unrecorded seed at random (V2: assembled
layouts now, blended fuselages after P1.4). Add a sameness measure to the benchmark (Q2, now; the
prototype is here).

## 1. Trace: how every subject ended on the template

### What the six subjects called

Usage logs: `C:\dev-overflow\claude-tmp\bench3d\base{1,2,3}-fighter-{haiku,sonnet}-5.5\home\debug\usage-2026-11-11.jsonl`.

| Run | Help read | Create call | Edits after create |
|---|---|---|---|
| haiku 1 | 3d index, `ships,assemblies,ship-kits` | `template:"fighter", seed:7, length:288, textures:"kit", rigged:true` | renames, hardpoint markers and sockets (several tries), livery (2 failed, 1 ok) |
| sonnet 1 | 3d index, `ship-kits,ships,assemblies,rigs` | `template:"fighter", seed:7, length:288, rigged:true` | renames, engines removed and re-added, livery |
| haiku 2 | 3d index, `ships,ship-kits,assemblies`, `parts` | same, `textures:"kit"` | renames, engines replaced by plain cylinders, hardpoint markers (several tries) |
| sonnet 2 | 3d index, `ships,ship-kits,assemblies,parts` | same (created twice) | renames, engines replaced by cylinders, text decals |
| haiku 3 | 3d index, `ships,assemblies,ship-kits` | same, `textures:"kit"` | renames, canopy opacity, sockets (several tries) |
| sonnet 3 | help index, 3d index, `ships,assemblies,ship-kits,rigs` | same | renames, engines replaced by cylinders, unwrap |

Edits to the hull plan, profile or sections, to the wings, or to the gear geometry: **none in six runs**.
The 9 m brief became `length:288` because the help says 32 px = 1 m. Every run picked `seed:7`. The help
gives no example value for the seed and does not say what it changes, so this is the models' own default.

### The text that steers them

1. The 3d index (`art_help {topic:"3d"}`), the first page every subject read, offers the template next
   to the hull:
   > `- ships (~350 tok): hull {plan, profile, sections, panel_lines, plates}, on_hull placement`
   > `- ship-kits (~2050 tok): ship templates (fighter dropship hauler capital_ring gunship), kit textures, livery, ...`
2. The `ship-kits` section (`src/docs.js:326`) says the template is finished and original:
   > `- Templates: create {name, template:"fighter"|"dropship"|"hauler"|"capital_ring", seed, length?, ...}: a complete ORIGINAL ship (gear contact at y=0, +Z nose) to refine with set:{<part name>:{..}} / add / remove.`

   The brief asks for "a clear, original silhouette". The help answers that sentence word for word.
3. The tool description (`src/mcp.js:298`) lists `template:gunship (hero, walkable)|fighter|dropship|hauler|capital_ring`
   among the ship features. The skill (`src/skills.js:224`) says "Ship from a template (original, seeded), then
   refine by part name", with `seed: 7` in its example (the subjects did not read skills; the coincidence
   shows how strong the default is).
4. The create reply has `triangles: 9244`, `parts.count: 153`, `warnings: ["24 materials: ..."]`,
   `unwrap_note` and `next: "art_model preview {name:\"fighter\"} to look at it, update {set:{i:{..}}|add|remove} to iterate, export {name} for .glb ..."`.
   Nothing says the silhouette is fixed, that every seed gives the same outline, or that the 9.2k
   triangles are over the template's own class budget (`result.json` budget verdict: "over by 3244
   triangles (154%)" against snub 6000).
5. The `info` reply (5.5k tokens, read in 5 runs) repeats the model notes: `"fighter template (ORIGINAL design, seeded) ... Refine with set:{<part name>:{..}}, add, remove; livery: ..."`.

### Why the brief does not push back

Every measured requirement printed in the subject prompt (size, triangles, three gear pieces, a
transparent canopy, two engines, two sockets, 15 pieces) is met by the template alone. Built with no edits
at seeds 1, 42, 99 and 2026 (`rebuild.ps1 -Templates`), the template scores **completion 97, 7/7
requirements** each time. The only deduction is for near-miss names on the gear and the hardpoints (`gear_n` for `gear_1`). Originality is only in the brief's `soft` list, which no check reads. So the cheapest
way to a full score is the template plus renames, and that is exactly what the logs show. Three runs
replaced the template engines with plain cylinders to get named, separate engine pieces, which made the
ship look worse.

### What the template fixes that the subject does not change

- **Silhouette.** `fighterTemplate` (`src/shipgen.js:25`) hard-codes the plan knots
  `[[0,.3W],[.12,.42W],[.42,.5W],[.62,.36W],[.86,.16W],[1,.02W]]`, the profile, the sections
  (`hex`, `hex`, `wedge`), the canopy, engine, intake, chin gun, fin and gear stations. The seed draws
  only six numbers: width 0.20-0.26 L, the wing station, the span, the tip chord, the sweep and the dihedral
  (-6 to 8 deg). Measured on the sheets, four seeds overlap at 0.77-0.85 (side view 0.97-0.99).
- **Scale.** Every size is a fraction of `length`, so every 9 m brief gives the same ship at the same size.
- **Surface.** `shipSlots(undefined)` returns the kit slots (`src/shipgen.js:19`), so leaving out
  `textures` still gives the painted kit panels; `textures:"flat"` is only mentioned in the kit-textures
  paragraph.
- **Editing cost.** Changing the outline means rewriting `plan` / `profile` arrays in px read from a
  5.5k-token `info` reply, with no help text on how to design them. Renaming costs one call.

## 2. Teardown of the template ship

Seed 7, `length:288` (9.0 m), as all six subjects built it. Units: 32 px = 1 m.

| Part | What it is | Numbers | Why it reads badly | Cause |
|---|---|---|---|---|
| Fuselage | One `hull`: fixed plan and profile knots, `hex` to `wedge` sections, 18 rings x 14 segments | 9.0 m long, 2.29 m wide (W = 0.254 L at seed 7), height = 0.1 L = 0.9 m, profile top at most 1.1 H: **body at most 1.0 m tall**. Length to height about 9:1. 4076 triangles, 44% of the ship | A flat dart that tapers from 42% of the length to a needle nose: the generic jet outline. From the front it is a 2.3 x 1.0 m lozenge with a bubble on top. Too shallow to hold a seated pilot, so the canopy reads as stuck on | Template parameters |
| Wings | `wing` assembly of two `wing_panel`s: a two-station extrusion (root and tip only), `hex` section with a flat top | Root chord 0.3 L = 2.7 m, thickness 0.18 H = **0.16 m (t/c 6%)**, tip thickness 0.08 m, span 2.5 m per side, 142 triangles per wing | No airfoil, no crank, no blend into the body. In the front view the wing is a line 4-5 screen pixels thick, the "paper-thin wing" | Builder (no airfoil or thickness distribution) and template parameter (thick = 0.18 H) |
| Tail fins | Two `wing_panel`s canted 70 / 110 deg | **thick 2 px = 0.06 m** fixed, root 1.44 m (t/c 4%) | Two sheets of card | Template parameter |
| Landing gear | `landing_gear` assembly: one 8-sided cylinder strut, piston, torque links, a wheel | Main strut radius 2.46 px: **0.15 m diameter = 1.7% of the ship length**, nose strut 0.11 m; strut 1.27 m long (slenderness 8:1); wheels 0.46 m across. The builder's own default is r 1.6 px (0.1 m) whatever the strut length | Three sticks with buttons. The struts are thinner than the canopy frame looks from a distance, and nothing fairs them into the hull | Builder default (radius not scaled to length or ship) and template |
| Engines | `engine` assembly at `t 0.02, u 0.19 / 0.81, lift -0.18 H` | r = 0.34 H: 0.61 m diameter, 1.26 m long | Half sunk into the tail corners, so from the back they make a dark V and from the side they barely show. Housing `kit_metal` (L* 41), nozzle `kit_metal_dark` (L* 18): dark on dark | Template placement and texture slots |
| Canopy | `canopy` assembly: bubble hull, sill box, 3 ribs and a spine tube, seat and console inside | 1.53 x 0.96 x 0.5 m; **frame tubes radius 0.7 px (hard-coded)** = 4.4 cm bars; 680 triangles | Reads as glass with hairlines. The frame cannot be made heavier | Builder (frame size not a parameter) |
| Hull texture and panel lines | `kit_hull` (64 x 64 px, painted 32 x 16 px panels with seams, bevels, bolts, 22% hatches, chips, streaks) tiled at **one texel per model pixel**; geometric `panel_lines` every L/7 = 41 px; one seam pair; a 28-piece greeble strip (41% coverage) on the spine; the livery, when used, adds a 24 px panel grid and wear 0.35 | Texture panels every **1.0 m x 0.5 m**: about 100 panels on the hull. Texture lightness L* 50, sd 10.3; **16.8% of neighbouring texel pairs differ by more than 8 L***; grooves every 1.28 m; livery grid every 0.75 m. Three line grids at different pitches | At sheet scale (about 37 screen px per metre) there is a line every 9-18 screen pixels in two directions. The noise is spread evenly, so nothing leads the eye | Texture step (kit default, world-scale tiling, livery grid) and template parameters (`panel_lines.every`, greeble) |
| Palette and value | Slots `hull #7a8089`, `hull2 #5b616b`, `dark #24272c`, `metal #4b5059`; no accent unless the livery adds one | kit_hull L* 50, kit_hull_dark 33, kit_metal 41, kit_metal_dark 18; 24 materials. On the sheets: ship pixels L* 29-32 in the iso cell, 39-43 in the top cell, against a backdrop of L* 14; ship coverage 12-13% of the iso cell and **3.1-3.6% of the front cell** | A mid-dark grey ship on a dark backdrop, small in frame, with no colour to separate the parts | Texture slot defaults (and the sheet, which is Q2's job) |

Sheet measurements (`measure.mjs`; cells iso / front / side / back / top; "edge share" = share of
neighbouring ship pixels that differ by more than 12 L*):

| Sheet | Iso L* | Iso edge share | Top L* | Top edge share | Front coverage |
|---|---:|---:|---:|---:|---:|
| Baseline fighters (6 runs) | 29.1-32.1 | 0.176-0.233 | 39.0-42.9 | 0.146-0.200 | 3.1-3.6% |
| Template seed 1, untouched | 29.0 | 0.199 | 39.1 | 0.160 | 3.3% |
| Hand-built twin boom | 39.3 | 0.055 | 53.6 | 0.029 | 7.2% |
| Hand-built manta | 49.5 | 0.058 | 58.9 | 0.040 | 6.9% |
| Baseline terminal (Sonnet 1, "good") | 35.9 | 0.038 | 30.1 | 0.033 | - |
| Baseline glove (Sonnet 2, "great") | 28.3 | 0.116 | 35.7 | 0.090 | - |

## 3. Two original fighters built by hand with today's tool

Both use only `art_model create` with a parts list (no template), are scored as benchmark runs of
`fighter.json` with the same scorer and sheet as the baseline, and rebuild from `rebuild.ps1`.

| | Twin boom | Manta |
|---|---|---|
| Sheet | `SV/twinboom-sheet.png` | `SV/manta-sheet.png` |
| Definition | `SV/twinboom.create.json`: 48 lines, 21 parts | `SV/manta.create.json`: 40 lines, 17 parts |
| Layout | Central pod with the cockpit; two booms carry the engines; a straight thick wing through pod and booms; twin fins canted out, joined by a high tailplane; down-turned orange wingtips | A lens-section lifting body (delta-like planform, 8.2 m span); a dorsal spine carries the cockpit; two engines on the upper rear deck; tip fins canted down; forward canards |
| Wings | Hull loft laid along the span: chord 3.1 m to 1.0 m, swept leading edge with a crank at the boom, airfoil section, 0.44 m thick at the root (t/c 14%), 3 deg dihedral | The body is the wing (0.94 m thick at the centre, lens section); tip fins 0.25 m thick |
| Gear | Pad feet 0.85 m across, struts 0.22-0.25 m (2.7% of length), nose leg under the pod, mains under the booms | Same parts, mains 3.4 m apart |
| Engines | 1.0 m nacelles at the boom ends, intakes at the boom fronts | 1.06 m nacelles with intakes, amber glow |
| Canopy | Framed bubble (2 ribs, slate frame) on the pod | Framed bubble on the navy spine, yellow nose band |
| Livery | Base off-white `#dcd8cc`, secondary slate `#5f6d7d`, accent orange `#e5622b` (nose band, wingtips, fin caps, "K7") | Base sand `#d6c7a1`, secondary navy `#34507a`, accent yellow `#f0b323` (canards, fin caps, nose band); "M-2" stencil |
| Panels | Two grooves on the pod, one on each boom; detail at engines (straps, petals, vents), cockpit, gear | One groove ring and one seam pair on the body; detail at engines, intakes, cockpit, gear |
| Completion | 100 (7/7, gate pass) | 100 (7/7, gate pass) |
| Triangles / draw calls | 9268 / 42 | 8862 / 42 |
| Size | 10.4 x 3.8 x 9.4 m | 10.2 x 3.5 x 8.9 m |

### Iterations (preview contact sheets, then the benchmark sheet)

- Orientation experiment (`wingtest`): a hull with `plan` = half thickness and `profile` = leading / trailing
  edge, rotated `[90, 0, 90 + dihedral]`, gives a swept, tapered wing with an airfoil section. This trick
  is the key to every thick wing in both ships.
- Twin boom a1: layout read at once; problems were an all-orange tailplane (too much accent), a missing
  right gun pod, an intake hanging below the boom, a vent on one boom only. a2: tailplane to secondary
  with orange caps, second gun pod placed by hand, intake lowered. Benchmark try: on the real sheet the
  slate booms (`#3b4552`, L* about 28) vanished against the backdrop. a3: secondary lightened to
  `#5f6d7d`, pod tail tapered. Final: the second intake, vent and "K7" were added by hand after finding
  that `mirror:"x"` is silently ignored on assemblies (a test with gun_pod, intake, landing_gear and engine
  gave no mirrored copies; bounds stayed on one side).
- Manta b1: body and spine read well; the yellow fin caps floated in mid-air because I placed them by
  hand from a miscalculated fin tip. b2: caps moved to the computed tip (span x cos(dihedral), sweep, tip
  chord). b3: navy lightened to `#34507a` for the backdrop.

### Honest comparison with the template ships

Better: each has a silhouette you can name from the top view (an H-frame with a pod, a manta), and the
two differ from each other and from the template (table below). Wings, fins and gear have volume. The
surface is calm with detail where the eye expects it. The value range is two to three times wider than
the template's, and there is a single accent colour. The front views fill twice as much of the cell.

Not better, or worse: both still share the template's canopy, engine, gear and gun-pod assemblies, so the
parts look alike across all eight ships. Parts meet as intersecting solids with no fillets (wing through
boom, spine on body). The twin boom's pod ends in a blunt cap that is visible from the back, and its
tailplane is a flat bar. The look is clean but toy-like next to a shipped game, with no material
variation. Triangles are not lower (8.9-9.3k): the assemblies are heavy (in these sizes the canopy is 884
triangles, each engine 1076, each leg 188). Nobody has judged them blind; this is my reading of the sheets.

### Sameness (prototype, `sameness.mjs`)

Silhouette overlap from canonical views: front, side and top cells of the sheet, the ship mask cropped
to its box and fitted into 96 x 96 keeping the aspect, IoU per view, mean of the three (1 = same outline).

| Pairs | n | Mean IoU (range) |
|---|---:|---|
| Baseline fighters with each other | 15 | **0.86** (0.80-1.00) |
| Template seeds 1 / 42 / 99 / 2026 with each other | 6 | 0.82 (0.77-0.85); side view alone 0.97-0.99 |
| Baseline fighters against the template seeds | 24 | 0.76 (0.68-0.86) |
| Twin boom or manta against any baseline or template ship | 20 | 0.34-0.48 |
| Twin boom against manta | 1 | **0.52** |

The front view is the noisy one: thin wings and gear legs dominate it, so a few degrees of dihedral move
the template's front IoU between 0.49 and 0.70. Proposal in section 5.

## 4. What the tool lacks or makes hard

From the two builds (six create-and-preview rounds, one orientation test, one mirror test, one
benchmark try; 88 definition lines in total), with the smallest change that fixes each:

| # | Gap | Evidence | Smallest fix |
|---|---|---|---|
| G1 | No thick, swept wing with an airfoil section. `wing_panel` has two stations, a flat-topped hex, no crank, no twist | Each thick wing was a `hull` rotated `[90,0,90+d]`, with `plan` as half-thickness and `profile` as leading/trailing edge: 5 lines, found only by reading `src/hull.js` (`profile` is absolute top/bottom) | `wing` gains `chord:[[s,px]]`, `le:[[s,z]]`, `airfoil`, `thickness`, `tip`; built on the existing hull loft with the span as its axis (V1) |
| G2 | `mirror` is ignored on assemblies, without a warning | gun_pod, intake, landing_gear, engine and vent with `mirror:"x"`: no copies (bounds min x stayed at -5) | Expand the mirror after the assembly; until then, a warning in the reply |
| G3 | No anchors on parts: wing tips, fin tips, boom ends must be computed by hand | The manta's floating fin caps (b1); about 6 trigonometry lines per build | Parts expose named anchors (`tip`, `root`, `le`, `te`, `nose`, `tail`) usable as `at:{anchor:"fin_l.tip"}` |
| G4 | Gear does not reach the ground by itself, and its radius does not scale | `h` worked out per leg from the mount height and foot type (as `gear()` in `shipgen.js` does internally); default r 1.6 px | `landing_gear {ground:0}` derives `h`; `r:"auto"` = 2.5% of ship length |
| G5 | The canopy frame bar size is fixed (0.7 px) | Both canopies read as glass with hairlines | `frame` (px bar radius, default 0.06 x h) and `style` (bubble, faired, stepped) |
| G6 | No flat livery: `livery` paints one hull with a panel grid and wear; colour roles have to be written per part | 44 colour literals in the twin boom, 39 in the manta; changing the scheme means editing all of them | Model-level `palette:{base, secondary, accent, trim, glass, glow}` with `color:"@base"`, and `livery {style:"flat"}` over every hull |
| G7 | No backdrop contrast check | The twin boom's first secondary (L* 28) vanished on the sheet; I found out only after a benchmark score | The preview reports `value: {base_L, backdrop_L, contrast}` and warns under 15 L* |
| G8 | Hull caps are blunt; no tail cone or exhaust opening | The twin boom's pod end in the back view | `caps:{tail:"cone"\|"round"\|"open"}` (or P1.4 sections) |
| G9 | Parts cannot blend into each other | Wing through boom, spine on body, bubble on pod | Needs P1.4 (branches, fillets); low poly tolerates it for now |
| G10 | Sockets come out as `socket_<name>` | Both exports list `socket_hardpoint_left` (the bench accepts it) | Q1 |
| G11 | Assemblies are heavy for low poly | Canopy 884 triangles (seat and console inside), engine 1076 (petals, straps, rings), leg 188 | `detail:"low"` on assemblies (fewer tube sides, no interior) |

## 5. Proposal

Rules kept: improve, never remove (the template, kit textures, livery and every existing option stay
and stay byte-identical); templates and archetypes are overridable defaults, never fixed restrictions.
Units stay model px (32 px = 1 m) in `art_model`; every length option also accepts `<name>_m`.

### 5.0 Now, with no new geometry (one small package)

- Help (`src/docs.js` ship-kits) and skill: say what the template is. Example wording: "template:'fighter' is
  the stock fighter: every seed gives the same outline (only width, wing size, sweep and dihedral move).
  For an original ship, build from parts (see `ship-parts`) or use the archetype." Mention
  `textures:"flat"` next to the template.
- Create reply for a template: `template_note: "stock silhouette, shared by every seed"`; the existing
  class budget verdict when the template is over it.
- `mirror` on assemblies: a warning now, the fix in V1.

### 5.1 V1: ship parts with volume (no P1.4 needed for the first cut)

All four are options on the existing builders, so old definitions build the same. The wing is the hull
loft laid along the span, exactly what the hand builds did.

```json
{"type":"wing","name":"wing","side":"both","at":[0,50,0],"root_x":20,
 "span":135, "chord":[[0,100],[0.4,87],[1,40]], "le":[[0,40],[0.4,25],[1,-25]],
 "airfoil":"symmetric", "thickness":0.14, "tip_thickness":0.08,
 "dihedral":3, "twist":-2, "tip":"winglet", "tip_size":24, "tip_angle":-60,
 "surfaces":{"flap":[0.1,0.45],"aileron":[0.55,0.9]}}
```

- `chord` / `le`: chord and leading-edge position (px) along the span fraction s; sweep, cranks and
  forward sweep come from `le`. `airfoil`: `symmetric | cambered | wedge | lens | flat_plate | {points}`.
  `thickness` / `tip_thickness`: t/c ratios (default 0.12 / 0.08; refuse below 0.04 with a hint).
  `tip`: `cap | raked | rounded | winglet | fin | pod`. `surfaces`: split lines for control surfaces
  (panel lines with a purpose). Old `wing` options (`root`, `tip`, `sweep`, `thick`) map onto these.
- Gear: `{"type":"landing_gear","name":"gear_2","at":[72,35,-40],"ground":0,"r":"auto","strut":"oleo|lever|telescopic","foot":"pad|wheel|twin_wheel|skid","foot_size":"auto","fairing":true}`.
  `ground` derives the strut length; `r:"auto"` is 2.5% of the model length; the foot defaults to 3.5x
  the strut; `fairing` adds a leg fairing and a door that fits the bay.
- Engine: `{"type":"engine","nacelle":"round|square|flat|buried","intake":"front|chin|side|none","nozzle":"round|petal|vector_2d|ring","r":16,"len":44}`.
  `buried` builds only the intake and nozzle for a hull that already has a nacelle shape.
- Canopy: `{"type":"canopy","style":"bubble|faired|stepped|slit","frame":3,"bars":2,"sill":3}`; `frame`
  is the bar radius in px (default 0.06 x h), `faired` sinks the glass into the hull line.
- Done when (refines the plan's V1 row): each part has a sheet; at sheet scale no wing is under 6 screen
  px thick in the front view; a gear strut is at least 2% of the ship length; a hand-built fighter with
  these options needs no rotated hull and no hand trigonometry (anchors, G3).
- After P1.4 (V1b): wing roots that blend into the fuselage, gull and inverted-gull wings (bent spine),
  faired canopies cut into the hull surface.

### 5.2 V2: the ship archetype

Per D5 this lives in `art_asset` (or as `art_model create {archetype}` until that tool exists). The
template stays as it is for the pixel style, and its help says "starting point".

```json
{"action":"create","name":"fighter","archetype":"fighter","length_m":9,
 "layout":"twin_boom","hull_language":"rounded","engines":"in_booms","tail":"h_tail",
 "nose":"pointed","cockpit":"forward","livery":{"base":"#dcd8cc","secondary":"#5f6d7d","accent":"#e5622b"}}
```

- Layouts (each sets fuselage count, wing station, engine and tail placement and gear stance):
  `single` (one fuselage, wing mid or low), `twin_boom` (pod plus booms, H or twin tail), `flying_wing`
  (lifting body, spine cockpit), `canard_delta`, `forward_swept`, `pod_and_boom` (pod with a single tail
  boom, engines on pylons), `asymmetric` (offset cockpit pod, one boom), `ring_wing` (annular wing).
- Hull languages: `angular` (polygon sections, crease 25 deg, flat facets), `rounded` (superellipse
  n 2.4-3, crease 50 deg), `industrial` (chamfered boxes, exposed frames, bolted plates), `sleek` (lens
  sections, high fineness, few lines). The language sets sections, crease, the panel-line rule and the
  default greeble kinds.
- Required choices: `layout` and `hull_language`. Optional choices with seeded defaults: `engines`,
  `tail`, `nose`, `cockpit`, `wing` (planform family), proportions (fineness 3-7, span / length
  0.6-1.3, cockpit station 0.55-0.8 of the length), livery.
- Undecided choices refuse the call and list them, cheaply:
  ```json
  {"error":"undecided","undecided":{"layout":["single","twin_boom","flying_wing","canard_delta","forward_swept","pod_and_boom","asymmetric","ring_wing"],"hull_language":["angular","rounded","industrial","sleek"]},
   "hint":"Pick one of each (one line per option: art_help {topic:\"ships\", section:\"archetype\"}), or pass decide:\"seed\" and the seed picks; the reply lists what it picked."}
  ```
- Seed: optional. **When it is missing, the tool draws one at random, writes it into the definition and
  reports it** (`"seed":51873, "decided":{"engines":"in_booms (seed)", ...}`). Rebuilding from the saved
  definition stays deterministic, and six runs of one brief no longer all build seed 7.
- The reply carries `sameness` against the archetype's own default build for that layout (section 5.4)
  and the silhouette of the top, side and front views as a small image, so the agent sees what it chose.
- Done when (refines V2): ten seeds per layout give pairwise sameness under 0.6; six benchmark runs of the
  fighter brief give a mean pairwise sameness under 0.6 (baseline: 0.86).
- Now vs P1.4: the layouts above can be assembled now from separate hulls, wings and nacelles, as the
  two hand builds prove for `twin_boom` and `flying_wing`. A1 supplies the slot and constraint machinery
  (gear stance under the centre of mass, engines at the tail, canopy above 30% of the height). P1.4 is
  needed for the fuselage from sections with a bent spine, branches (booms that grow from the wing),
  asymmetric sections and fillets; that is V2b.

### 5.3 V3: low-poly hull surface and livery (now)

- Default surface for archetypes and new ship parts: `textures:"flat"` with colour roles. Kit textures
  stay available (`textures:"kit"`) and remain the template default.
- Model palette: `"palette":{"base":"#dcd8cc","secondary":"#5f6d7d","accent":"#e5622b","trim":"#2b323b","glass":"#9fd6ea","glow":"#7fd8ff"}`;
  parts use `color:"@secondary"`. The archetype assigns roles per part (body base, booms or spine
  secondary, tips, caps and nose band accent, gear and nozzles trim).
- `panel_lines:"auto"`: grooves only at part joins, control surfaces, hatches and about one ring per
  2 m on a major hull; none on fins. No texture panel grid.
- `detail_zones` default `["engines","cockpit","gear"]`: greebles, vents, bolts and stencils are placed
  only there (zones come from part roles); an `extra` zone list adds more.
- `livery {style:"flat"}` covers every hull of the model and adds stripes, bands, numbers and the seeded
  emblem as geometry or decals, with no wear unless asked.
- Value rules, reported by preview and the critique: base at least L* 60 or 25 L* above the backdrop;
  secondary at least 15 L* from the base; accent at most about 10% of the visible area.
- Done when (refines V3): before and after sheets; on the benchmark sheet the ship's iso lightness is at
  least L* 40 and its iso edge share at most 0.08 (template 29-32 and 0.18-0.23; hand builds 39-50 and
  0.055-0.058).

### 5.4 Sameness measure for the benchmark (Q2, now)

- Input: the contact sheet (or three renders) of each run: front, side and top, background removed.
- Each mask is cropped to its box and fitted, keeping the aspect, into 96 x 96 (3 x 3 supersampled
  majority). Compute IoU per view; sameness = 0.2 front + 0.4 side + 0.4 top (front down-weighted because
  thin parts dominate it), or dilate the masks by one cell before IoU. Report the per-view numbers too.
- Per brief: mean pairwise sameness across runs of one subject, and across subjects. Thresholds from this
  spike: at least 0.75 means the same ship (baseline 0.86, template seeds 0.82); under 0.6 means different
  (hand builds 0.34-0.52). The score counts sameness above 0.75 against the tool (D11).
- The prototype is `SV/sameness.mjs` (about 50 lines, no dependencies beyond `src/png.js`); it reads the
  existing sheet layout.

### 5.5 Plan rows, refined

- **V1** splits: V1a (wing with chord, leading edge, airfoil, thickness, tip; gear `ground` and auto radius;
  engine nacelle and nozzle variants; canopy frame and style; mirror on assemblies; part anchors) depends
  on nothing and can start now. V1b (blended roots, gull wings, faired canopies) depends on P1.4.
- **V2** splits: V2a (archetype with assembled layouts, required choices, random seed when missing,
  sameness in the reply) depends on V1a and A1. V2b (fuselage from sections, branches) depends on P1.4.
- **V3** depends on nothing; it can run in parallel with V1a.
- A help-and-reply package (5.0) should go first: it is a few lines and changes what subjects do.

## 6. Reproduce

```powershell
# from the repository root; writes C:/dev-overflow/claude-tmp/sv-spike/home/<run>/ (fresh AGENT_ART_HOME per run)
pwsh -NoProfile -File docs/plans/spikes/SV/rebuild.ps1 -CopySheets -Templates
node docs/plans/spikes/SV/measure.mjs . C:/dev-overflow/claude-tmp/sv-spike/home/sv-twinboom/sheet.png
node docs/plans/spikes/SV/sameness.mjs . a=<sheet.png> b=<sheet.png> ...
```

Per fighter the logged commands are: `prepare.mjs fighter --subject opus-5.5-hand --run sv-<name> --force`
(which wipes the run and its home), `aa.mjs tool art_model --file calls/create.json` (the definition file),
`aa.mjs tool art_model --file calls/export.json` (`{"action":"export","name":"fighter"}`), `aa.mjs done`,
`score.mjs`. The committed sheets are byte-identical to the sheets this produced (SHA-256 prefixes
`5F7BE0141A69` twin boom, `0A66ACB5C30F` manta, `91E287C35FF3` template seed 1).
