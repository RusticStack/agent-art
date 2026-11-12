# Plan: 3D fidelity (hard-surface, characters, ships, first person) for three.js

Version 4, 2026-11-12. Status: in progress (see `3d-fidelity-status.md`). Audited at `f2e23cd` (1.0.1).
Changes from version 3, after the owner rejected the version 2 ship generator output and set the
success test: section 2.8 (owner verdicts and success criteria), decisions D18-D23, Phase H (hero
assets: V3 hero ships, W3 hero weapons, O1 organic, SG1 strategy-style check, OP1 op-set
consolidation), V2 and A2b parked, G2 and G3 now depend on W3, and a new order of execution (8.5,
version 4 order). Nothing from version 3 is deleted; superseded items are marked where they stand.
Changes from version 2 (version 3), after the owner reviewed the baseline benchmark sheets: section 2.7 (what the
baseline showed), decisions D10-D14, new Phase Q (quick fixes), Phase V (vehicles, pulled forward),
Phase E (environments and scenery, new), benchmark version 0.2, and a new order of execution (8.5).
Changes from version 1: the owner delegated all open decisions
(section 4), three.js is the only target engine for this version (other engines are
deferred), runtime dependencies are allowed, and the plan is now cut into work packages for
Opus 5.5 and Sonnet 5.5 subagents under one orchestrator (sections 7 and 8).

Goal: an agent using the MCP tools, including a mid-tier model such as Sonnet 5.5, can make an
original rifle, gloved first-person arms, an armoured character, a ship with a walkable interior or a
large structure that holds up next to modern sci-fi game art when rendered in three.js, and every
asset reads as one object with one coherent surface even when it is built from separate parts.

Evidence base: four code audits (geometry, UV / texture / material, rigging / weapons / first
person, export / preview / ergonomics), one outside research pass, hands-on builds through the
`agent-art tool` CLI, and an npm registry check on 2026-11-10. Claims marked (unverified) were not
confirmed in code or in a primary source and are covered by a spike in section 7.

---

## 1. Where the tool is today

| Asset | Triangles | Notes |
|---|---|---|
| `fp_rifle` template | 148 | 10 boxes and one 8-sided cylinder, 27 px long |
| `fp_arms` template | 144 | 12 boxes; fingers are one slab per hand |
| Kit rifle (`fpkit.js`) | about 1-2k (unverified) | boxes plus 8-14 sided cylinders |
| Hero gunship (25 m) | 37,760 | 82 materials, 31 after atlas packing |
| Fighter / dropship / hauler | 11k / 19k / 22k | |

Default texture density is 32 texels per metre. The research found the reference game's ship exteriors at
about 512 px per metre and first-person weapons above 1000.

The character reference video (uIHuqFLa_X0) is Grant Abbitt's "Blender Low Poly Character: PS1 Style
Modeling for Beginners": one continuous mesh made by extruding and cutting faces under a mirror, with
one painted texture. Agent Art has no editable mesh, so it cannot do that workflow at any polygon
count.

## 2. Why the ceiling is where it is

Six design decisions that were right for HD-2D pixel art and are wrong for this goal.

### 2.1 Geometry is a soup of independent primitives

- `Mesh` stores per-face vertices grouped by texture (`model3d.js:66-98`). No shared topology.
- Agents can only place parametric parts. No raw mesh part, face extrude, loop cut, per-vertex edit
  or mesh import (`gltfvalidate.js:14` parses glb only to validate).
- Bevel exists only on `box`, as one flat chamfer, exclusive with `taper` and `insets`
  (`model3d.js:314-337`, `:820`). Cylinder rims, extrusions, sweeps, wings, hull grooves and every
  boolean cut are razor sharp. This is the main reason output reads as low poly.
- No normal pipeline. Each builder writes its own normals; nothing runs after assembly or after a
  boolean (`csg.js:16`, `hull.js:330-342`).
- Parts are never fused. `buildModel` concatenates interpenetrating shells (`model3d.js:1811`);
  `merge` only welds coincident vertices (`csg.js:309-372`). A true union exists but bakes the model
  and discards its parametric history (`meshops.js:138-145`, `:198-216`).
- One curved surface type: `hull`, a straight, x-symmetric, single tube (`hull.js:153-158`). `loft`
  has two sections. `sweep` has one constant profile.
- Hull panel lines, plates and openings must be rectangles on its (t,u) grid (`hull.js:284-319`).

### 2.2 Texture resolution is tied to the geometry unit

- One model px is one texel, 32 px per unit (`model3d.js:3-10`).
- Atlas capped at 2048 and 20,000 facets; automatic unwrap stops at 6000 triangles
  (`uvunwrap.js:18`, `uvops.js:85,103`). Over the limit the model silently falls back to per-part
  tiled textures (`uvops.js:435-436`). The gunship and fighter templates already fall back.
- One sampler for every texture: NEAREST, no mipmaps (`glb.js:195`). The bake snaps every texel to a
  palette and four shading bands (`uvbake.js:314-403`).

### 2.3 "One object, one texture" breaks where it matters

- Any part with a v2 material is ejected from the atlas (`uvops.js:38-46`).
- Skinned and morph models cannot be unwrapped (`uvops.js:313-317`, `skinops.js:27`).
- Separate models cannot share a texture set (`uvops.js:64,191`).
- Rigid-unfold unwrap with a 46 degree limit (`uvunwrap.js:261-376`); doubly curved surfaces shatter.
  Shelf packer, no rotation, 29-49 % fill (`uvunwrap.js:427-452`).
- Paint is keyed to absolute island position and is lost on any edit to that island
  (`uvunwrap.js:471-475`, `uvops.js:206-213`).
- No normal baking of any kind. Per-part normal maps are dropped in the atlas bake (`uvbake.js:58`).

### 2.4 Rigging stops at rigid boxes

- No generator for a hand, arm, torso, head or armour plate.
- No 3D finger skeleton. The 2D path has one (`fparms.js:24-40`, `fpkit.js:84-95`).
- `art_fp` output is 2D sprite strips. The 3D `hold` route is rigid-node only, exports arms and gun
  as two files, bypasses skinning (`modelops.js:654`) and rejects the kit guns (`modelops.js:942`).
- Linear-blend skinning, weights never cross part boundaries (`skin3d.js:240`), no twist bones.
- Mechanical motion is hand-keyed.

### 2.5 The agent cannot see what it made

- Agent preview is a CPU rasterizer: one Lambert light, no shadows, no environment, no anti-aliasing,
  192-384 px by default (`raster3d.js:1-20`, `:400`). `brushed_metal` rendered nearly black in test.
- The web viewer (three.js, shadows, GTAO, environment) is far better, but only the human sees it.
- No 3D critique (`critique.js` is 2D only), no reference images, no zoom on a part, no section cut.

### 2.6 The guidance tells agents to stay low poly

- Warnings at 20k triangles with "aim < 2000" (`modelops.js:233`); budgets top out at 200k
  (`modelkit.js:15-27`); skills hard-code "< 1000 tris" (`skills.js:197,216`).
- No variables, loops, parameters on `type: model`, model undo or diff. Every call rebuilds all.
- No stored 3D benchmark for weak models.

### 2.7 What the baseline showed (2026-11-11, 36 sheets, owner and orchestrator review)

Numbers are in `bench3d/baseline-0.1.md`. Looking at every sheet changed the diagnosis:

- **Low poly is not the problem.** The owner called the 740-triangle Sonnet glove "great", a
  terminal "good" and a corridor interior "not too bad". Small props assembled by hand from named
  parts, with two or three accent colours, already read as a deliberate low-poly style. The judges'
  "low-poly, blocky" complaint measures distance from a photoreal reference, not from the goal.
- **The fighters are the worst output, and it is the tool's fault.** All six are the same ship: the
  built-in template (7.4k-9.5k triangles) with a decal or stripe added. Flat paper wings, stick
  landing gear, a generic jet outline, a dark hull covered in dense noisy panel lines, on a dark
  sheet. A brief that asks for "a clear, original silhouette" got none. Judges still gave it the
  second-highest score, so the visual score rewards triangle count and misses sameness.
- **Quality tracks how much the subject designed, not how much the tool generated.** Hand-built
  glove, rifle, terminal: Sonnet good, Haiku crude but honest. Template ship: equally bad for both.
- **Interiors work from the kit, but nobody looks at them.** The corridor's inside (panels, hazard
  stripes, light strip, door) is decent; the sheet and the subject's own previews show the box
  outside.
- **Nothing in the plan or the benchmark makes a place.** The owner's reference for scenery is a
  city from the reference game: floating platforms, sweeping curved white roofs with teal and orange accents,
  glass towers, wooden decks, planters, blossom trees, flower beds, fountains, signs, kiosks, info
  screens, a pink-orange sky with haze and distant platforms. Version 2 had one line for this (H6)
  at the very end.
- **The sheets undersell everything**: dark asset on a dark backdrop, small in frame, no eye-level
  or interior camera, no sense of scale.

### 2.8 What the owner said on 2026-11-12 (version 4)

Verdicts on the work so far:

- **The V2 ship generator output is rejected.** The owner called the ships "random blobs with
  thrusters" and "very far ... even for a low poly version". Earlier, the E7 vista sheet was "nowhere
  close to the reference" and looked like tool testing (recorded in the status file). Evidence of the ship
  attempt: `docs/plans/evidence/V2/handover.md` on the parked branch `wp/V2-ship-archetype`.
- **The tools were being steered into archetypes.** The owner: "another problem is that it's making
  into specific archetypes"; "the tools can't be the constraint it should always be capable of hand
  building new things with high quality, not only via templates"; "we should spend less time on those
  templates".
- **Low poly was misread.** Low poly "doesn't mean they have less detail or are made of simple
  shapes". Ships should be as complex as the references, low poly, fully textured, "with proper
  cockpits and interiors". Weapons are fully animated, with attachments and customisation.
- **Direction.** On the hand-built hero approach the owner said "we are going on the correct
  direction now". Phase X should be "true eye candy close to the original but in low poly". Designs stay
  original, never replicas.

Success criteria added by the owner:

1. Weak models (Haiku and Sonnet class, and smaller) reach this quality on any asset kind (gun,
   character, ship, building, location, aliens, animals, worlds) with few tool calls and tokens.
2. The final test runs after Phase X: Haiku 5.5, Sonnet 5.5 and Opus 5.5 get the same prompts and
   build the same FINAL asset (textured, animated, exported), not a prototype.
3. A second planned game in a turn-based strategy art style must be covered by the same tools:
   terrain and tile sets, small readable units and animals, districts and wonders seen from a high
   camera, stylised water and vegetation, painted-look textures.
4. The MCP should beat existing 3D MCPs and modelling tools. A survey of them is running; its report
   will be at `C:\dev-overflow\claude-tmp\research\3d-mcp-survey.md` (pending, not yet read into this
   plan; copy its findings here when it lands).

What this changes: the plan had the right goal and a drifting method. Version 3 pulled archetypes
forward (A1, A2, V2, E5) because call budgets (D15) favour them. Some of what they produced reads as tool
testing (V2 ships, E7 vista sheet). Version 4 reverses the weight: general, hand-buildable operations are the product (D19),
archetypes are optional presets over them, and every look item is judged against the references (D23).

## 3. What is strong and is kept

- Robust boolean with exact predicates and `unionAll`; error-bounded QEM decimation; dual-contouring
  remesh; cluster LOD.
- The analytic hull API and `on_hull` placement. The assembly expander; about 70 assemblies.
- Skeleton solver (IK, limits, planting, corrective drivers), weight report and heat map.
- The `hold` solver and handling classes with standard anchor geometry.
- MikkTSpace tangents, KHR material extensions, validators.
- LODs with switch distances, impostors, collision and occluder proxies, PVS, navmesh.
- The `unwrap check` report format (issue, fix, score): the template for the 3D critique.
- Errors that carry a usage signature, `next` hints, sectioned help with a token test.
- The whole pixel-art path. It stays the default and stays byte-identical (golden tests untouched).

## 4. Decisions (made by the orchestrator on the owner's delegation)

| # | Decision | Reason |
|---|---|---|
| D1 | **three.js is the only target engine.** Other engines move to a later version. The existing export profiles are left as they are. | Owner's call. Removes the lowest-common-denominator constraint: custom shaders are allowed everywhere. |
| D2 | **The agent's preview is rendered by three.js itself**, headless, with the same runtime the game uses. The software rasterizer stays as the fast fallback and for the pixel style. | What the agent judges must be what the player sees. |
| D3 | **Runtime dependencies are allowed, lazily loaded.** The pixel path must keep working with none of them installed. Each one enters through a spike with a written verdict. | Keeps install light and existing users safe; buys years of work in unwrap, compression and rendering. |
| D4 | **`style:"pixel"` stays the default for `art_model create`; the new high-level tool defaults to `style:"smooth"`.** | Protects goldens and users; new work gets the new look without asking. |
| D5 | **A new tool, `art_asset`, carries the high-level workflow** (archetypes, detail passes, critique, reference, texture sets). `art_model` stays the low-level tool and gains only what must live there. | `art_model` already has 30 actions and about 120 properties; more knobs make weaker models worse. |
| D6 | **A new runtime package, `@rusticstack/agent-art-three`**, ships the loader, materials, lighting rigs, LOD and viewmodel helpers. The web viewer and the headless preview both use it. | One renderer for the human, the agent and the game. |
| D7 | **Geometry in metres, texture density as a separate number** (`texel_density`, px per metre, with per-part weights) in the smooth style. | Decouples modelling scale from texture resolution. |
| D8 | **First milestone is a first-person rifle** with magazine and optic sharing one texture set. | Proves the whole chain on a small asset before the expensive kernel work. |
| D9 | **Work lands on an integration branch `next/3d`**, one branch per work package, released as additive minor versions per milestone. | Keeps `main` shippable. |
| D10 | **Form before surface.** "The reference game in low poly" is an accepted look. Work that improves shape, silhouette, proportion, composition and originality (Phase 1 geometry, archetypes, Phase V, Phase E) runs before the texture-set and bake work (Phase 3a/3b), which is kept but moves later. Supersedes the ordering implied by D8. | Section 2.7: the good sheets are good because of design, the bad ones are bad because of shape. Better bakes would not have saved the fighter. |
| D11 | **No template may be a finished asset.** A template or archetype is a parametric starting point with a seed and visible, required design choices; two runs of the same brief must not produce the same silhouette. The benchmark measures sameness across runs and counts it against the tool. | Six identical fighters. Matches the standing rule that templates are overridable defaults. |
| D12 | **Environments are a first-class track (Phase E)** with their own milestone, not the tail of Phase 5. Reference: the owner's city references. | Owner's goal, absent from version 2 and from the benchmark. |
| D13 | **Assets are previewed and judged in context**: lit, against a readable backdrop, with a 1.8 m figure for scale, with interior and eye-level cameras where the asset has an inside or is a place. | The agent and the judge must see what a player sees. |
| D15 | **Call budgets are acceptance criteria.** The place spike needed about 60 calls and 334 lines for a plaza. Targets, measured by the benchmark: a prop or weapon in 6 calls or fewer, a ship in 8, a plaza-sized place in 10 for Opus 5.5 and 15 for Sonnet 5.5, each including at least one critique and one preview. A milestone that meets its look but not its budget is not met. | The owner makes a whole game with many mid-tier subagents; cost per asset decides whether that works. |
| D16 | **One project style, enforced.** A project owns a style: palette roles, liveries per manufacturer or faction, bevel and panel language, detail ratio, material set, texel density, triangle budgets per class. Archetypes read it, new assets inherit it, and critique reports departures from it. | Assets made by different subagents must look like one game (first consumer: the owner's low-poly sci-fi game, clean and designed, not rusted). |
| D17 | **Weapons and first-person arms run as their own lane in parallel with vehicles and places**, low-poly first, not after them. | The owner named weapons, their handling, effects, animation and arms as the main problem. |
| D14 | **The visual judge's reference is "a shipped stylised low-poly sci-fi game"**, with separate marks for silhouette, proportion, originality, detail hierarchy, colour and cohesion; pairwise comparison against the previous tool version is the headline number. | The single 1-10 mark against photoreal games rewarded triangle count. |

Version 4 decisions (2026-11-12, from the owner's statements in section 2.8). D18-D23 refine D5, D10,
D11 and D15; where they conflict, they win.

| # | Decision | Reason |
|---|---|---|
| D18 | **Target first, tool second.** For every asset kind, hand-build hero assets to the reference standard through the existing tools, compare them side by side with the references, then generalise what worked into operations. No new generator is written before a hand-built hero exists for its kind. Supersedes the order implied by D15 (budgets before quality) and by V2 (archetype before hero). | The V2 generator was built from a spec, not from a good ship, and produced "random blobs with thrusters". |
| D19 | **General operations are the product; archetypes and templates are optional presets** expressed in those operations and given minimal time. A tool may never be the constraint: an agent can always hand-build something new at high quality. Already merged archetype families (A1 handheld, equipment rack, power cell; E5 set dressing when it lands) are re-expressed as presets later (OP1). Parked and not merged: `wp/V2-ship-archetype` (handover at `docs/plans/evidence/V2/handover.md` on that branch) and `wp/A2b-weapons`. Extends D11. | "The tools can't be the constraint"; "we should spend less time on those templates". |
| D20 | **Form languages are plural**: faceted-and-plated, smooth sculpted with feature lines, skeletal / open frame, organic. None is the default rule, and a design picks one on purpose. | One look (plates and panel lines) made every ship the same. |
| D21 | **Every package reports tool calls and request / reply size per finished asset**, and includes one bounded weak-model trial (Haiku or Sonnet, fixed call cap, same brief). | Cost per asset decides whether the owner's many-subagent workflow works; D15 had targets but no per-package report. |
| D22 | **"Done" for an asset** = textured, moving parts separable, rigged or animated where relevant, exported as glTF. A prototype or a sheet of untextured parts is not done. | The final test builds the FINAL asset, not a prototype. |
| D23 | **Look gates are judged against the owner's references by an independent reviewer and shown to the owner side by side.** Test results, critique scores and benchmark numbers alone never close a look item. | Critique 100 means "no defect", not "good"; scores rewarded triangle count before. |

Candidate dependencies, checked on npm 2026-11-10 (version, licence):

| Package | Version | Licence | Intended use | Enters via |
|---|---|---|---|---|
| three | 0.187.0 (repo pins 0.170.0) | MIT | runtime package, viewer, headless preview | S1, S2 |
| playwright | 1.65.0 (already a dev dependency) | Apache-2.0 | headless Chromium for the preview | S3 |
| watlas (xatlas) | 1.0.1 | MIT | chart generation and packing for the smooth unwrap | S4 |
| manifold-3d | 3.5.4 | Apache-2.0 | booleans at high triangle counts, only if it beats the in-house one | S5 |
| meshoptimizer | 1.3.0 | MIT | `EXT_meshopt_compression`, vertex cache order | S7 |
| @gltf-transform/core, /functions | 4.5.1 | MIT | KTX2 texture output, post-processing | S7 |

## 5. Is three.js enough?

Yes for this plan's target, with conditions the plan builds in. It is not automatic.

What three.js gives: full PBR (clearcoat, anisotropy, transmission, sheen), custom node materials,
instancing and `BatchedMesh`, LOD objects, compressed textures (KTX2) and compressed geometry
(meshopt), shadows, post-processing, and a WebGPU renderer with WebGL 2 fallback (current status
unverified: spike S2).

What it does not give, and what the plan does instead:

| Missing versus a AAA engine | What the plan does |
|---|---|
| Virtual geometry (no automatic handling of millions of triangles) | LOD chains per piece, cluster LOD (already in the tool), impostors, strict per-class budgets |
| Dynamic global illumination | Baked lightmaps and probes (already in the tool) plus an environment map; screen-space AO |
| Automatic occlusion culling | Room and portal visibility (already in the tool) wired into the runtime (R3) |
| Asset streaming | Per-room and per-piece files with a streaming loader (R3) |
| A material editor | The runtime package's layer-blend and decal materials (R2) |

Performance target for the runtime, to be measured in spike S6 and work package R4, not assumed:
a walkable ship interior plus exterior at 60 fps on a mid-range desktop GPU, on the order of 2-4
million triangles and a few hundred draw calls in view. A seamless planet-to-space game at the reference
game's scale is an engine project beyond asset quality (floating origin, streaming worlds) and is
out of scope for this version.

Expectation on quality: assets that read as the same genre at gameplay distance: bevelled,
correctly shaded, PBR, consistent density, layered detail. Parity with a specific shipped AAA asset
is not promised.

## 6. Architecture

### 6.1 Two texturing modes, both give "one object"

The reference game's ships are not uniquely unwrapped: tiling materials at fixed density, trim strips, decal
polygons on a second UV, vertex colour for wear, bevelled edge loops with custom normals.

- **Texture set** (unique unwrap): weapons, arms, characters, props. A few atlases hold every part
  regardless of material, and the models of one kit (gun, magazine, optic) share the set.
- **Surface set** (tiling): ships, interiors, structures. One material library at fixed density,
  trims, decals, vertex-colour blend. Coherence comes from shared materials and density.

### 6.2 Pipeline in the smooth style

```
art_asset archetype / art_model parts
  -> polygon mesh with adjacency and tags (K1)      [Phase 2; Phase 1 works on the current mesh]
  -> modifiers: boolean, fuse, bevel, subdivide
  -> normal pass (weighted, creased)
  -> texturing: texture set (unwrap, bake, smart materials) or surface set (library, trims, decals)
  -> glb + sidecar (materials, LODs, portals, sockets, clips)
  -> @rusticstack/agent-art-three: loader, materials, lighting rig
  -> headless three.js render -> agent preview, inspect views, critique
```

### 6.3 Rules every change follows

1. `style:"pixel"` output is byte-identical to today. Golden tests are never re-recorded.
2. No capability ships without the view and the critique check that let an agent verify it.
3. Deterministic output: no `Math.random`, no dates in data. The headless render is the one place
   where pixel-exact determinism is not required; critique checks that use it compare with tolerance.
4. Optional dependencies are imported lazily and fail with a message that names the install command.
5. Agents describe intent; the tool does craft. Defaults (bevel width, segments, density, wear) come
   from the asset class.

## 7. Work packages

Model column: **O** = Opus 5.5, **S** = Sonnet 5.5. "Depends" lists packages that must be merged
first. Every package also has the standard done criteria of section 8.3.

### Phase S: spikes (short, answer a question, write a verdict in `docs/plans/spikes/<id>.md`)

| ID | Question | Model | Depends |
|---|---|---|---|
| S1 | Upgrade three 0.170 to current in the web viewer: what breaks, what does it cost? Do it if clean. | S | - |
| S2 | Renderer choice for the runtime: WebGPURenderer with node materials (WebGL 2 fallback) or WebGLRenderer with shader chunks? Build one layer-blend material both ways; decide on stability, headless support and effort. | O | S1 |
| S3 | Headless preview: Playwright Chromium rendering a glb with the viewer's shading rig. Measure cold and warm latency, GPU versus software GL on Windows, image stability between runs. Define the fallback order. | S | S1 |
| S4 | watlas versus the in-house unwrap on the UV corpus plus a curved hull and a hand mesh: island count, stretch, fill, time. Recommend charts, packing or both. | S | - |
| S5 | manifold-3d versus `meshbool.js` at 10k, 100k, 1M triangles: time, robustness, whether face tags and UVs survive. Adopt only on a clear win. | S | - |
| S6 | Performance baseline: build, unwrap, bake and export time and memory at 100k, 500k, 1M triangles today; three.js frame time for the same files. Names the bottlenecks for Phase 5. | S | - |
| S7 | Compressed output: meshopt geometry and KTX2 textures written from Node; size and load time versus plain glb. | S | - |

### Phase 0: eyes, measurement, groundwork

| ID | Work | Model | Depends | Done when |
|---|---|---|---|---|
| P0.0 | **Split `model3d.js`** (1980 lines, touched by most later packages) into builder modules behind the same exports. No behaviour change. | O | - | Full test suite and goldens pass unchanged; no file over about 600 lines in the split. |
| P0.1 | **Style switch and units.** `style:"smooth"`, metres, `texel_density`, asset `class`; LINEAR sampler with mipmaps in smooth; budgets and warnings per class; no palette snap in smooth bakes. | O | P0.0 | A smooth box exports with linear sampling at the requested density; pixel goldens unchanged. |
| P0.2 | **Runtime package skeleton** `packages/three/`: glb loader wrapper, standard material setup, three lighting rigs (studio, exterior day, interior), tone mapping. Web viewer switched to it. | S | S1, S2 | Viewer renders existing models identically through the package; unit tests. |
| P0.3 | **Headless three.js preview.** `preview {renderer:"three"}` (default in smooth) returns the image from P0.2's rig; warm render service; fallback to the software rasterizer with a note. | O | S3, P0.2 | Preview of a v2-material model shows shadows and reflections; fallback path tested with the browser absent. |
| P0.4 | **Software rasterizer upgrades** for the fallback: supersampling, bilinear sampling in smooth, key-light shadow map, up to 2048 px. | S | P0.1 | Before and after sheets; pixel-style previews unchanged by default. |
| P0.5 | **Inspect views** on `preview`: `focus:<part>`, `zoom`, `section:{axis,at}`, `wire`, `normals`, `uv_checker`, `density` heat map, `turntable:n`, `silhouette`. Both renderers where practical. | S | P0.3 | Each view has a test and an example in help. |
| P0.6 | **Critique framework and geometry checks.** `art_asset critique` in the `uvcheck.js` format: sharp unbevelled edge share, interpenetration without union, floating parts, coplanar z-fighting. | O | P0.0 | Each check has a failing and a passing fixture; every issue carries a fix. |
| P0.7 | **Critique surface checks.** Texel density level and variance, detail distribution (large, medium, small) per screen area, material and draw-call count, class budget, silhouette readability from canonical views. | S | P0.6, P0.3 | Same fixture rule; total score 0-100. |
| P0.8 | **Reference images.** `art_asset reference {image, view}` places blueprint planes; preview overlay; critique reports silhouette overlap per view. | S | P0.5 | Overlap score rises as a test model approaches its reference. |
| P0.9 | **3D benchmark harness** `scripts/bench3d/`: briefs (rifle, crate, door terminal, glove, fighter, corridor), a runner that drives a subagent through `agent-art tool`, critique score plus contact sheet per run, results stored as JSON. | S | P0.6 | A baseline run on today's tool is recorded for Haiku and Sonnet. |
| P0.10 | **`art_asset` tool shell**: registration, per-action typed schema, help topic, routing. | S | P0.6 | Tool listed; token test for its description. |

### Phase 1: surface quality on existing primitives

| ID | Work | Model | Depends | Done when |
|---|---|---|---|---|
| P1.1 | **Global normal pass** at finalize in smooth: weld by position, split by crease angle and material boundary, area-and-angle weighted normals, face-weighted mode. Runs after booleans. | O | P0.1 | Bevelled box shades as flat faces with soft edges; boolean result has no shading seams. |
| P1.2 | **Bevel everywhere.** `bevel:{width,segments}` on box (with taper and insets), cylinder and cone rims, shape / extrude / loft outlines, wing edges, sweep ends, hull groove walls. `bevel:"auto"` from class. | O | P1.1 | Critique sharp-edge share on the kit rifle drops below the class threshold. |
| P1.3 | **Rounded 2D input.** Corner radius `[x,y,r]` and spline segments in shape, revolve, lathe and sweep profiles. | S | P0.0 | Fixtures for each part type. |
| P1.4 | **Real loft and hull v2.** N sections along a spline spine with per-section outlines, twist and scale curves; hull gains bent spine, asymmetric sections, branches. | O | P1.1 | A curved, asymmetric fuselage builds watertight; `on_hull` still works. |
| P1.5 | **Segment counts from curvature error** in smooth, per class. | S | P0.1 | Silhouette error under a set pixel tolerance at the class's reference distance. |
| P1.6 | **Kit guns, magazines, attachments rebuilt in smooth** using P1.1-P1.5. | S | P1.2, P1.3 | Before and after sheets; pixel kit unchanged. |

### Phase 3a: texture sets

| ID | Work | Model | Depends | Done when |
|---|---|---|---|---|
| T1 | **Density and multiple atlases.** Per-part density weights, atlases up to 4096, grouped by region, no silent fallback. | O | P0.1 | A 60k-triangle model unwraps into N atlases at the requested density. |
| T2 | **Unwrap v2 for smooth**: conformal or xatlas charts per S4, cylindrical and explicit seams, rotation-aware packing, fill above 70 %. Rigid unfold stays for pixel. | O | S4, T1 | Curved hull and hand mesh unwrap with bounded stretch; fill target met on the corpus. |
| T3 | **Bake suite** at atlas resolution: rounded-edge normals, AO into ORM, curvature, thickness, position. Float pipeline. | O | T1 | A sharp-edged cube bakes to visibly rounded edges in the three.js preview. |
| T4 | **Materials stay in the atlas.** Material-ID mask per island; metal, roughness, clearcoat, emissive as atlas channels. Only true transparency leaves. | O | T1 | A rifle with four material kinds exports with one opaque material. |
| T5 | **Smart materials.** Procedural layers driven by T3: edge wear from curvature, dirt from AO, scratches, anodised metal, polymer, rubber, fabric, painted metal. Parameters and seeds. | O | T3, T4 | Each material has a preview sphere and a wear slider sheet. |
| T6 | **Shared texture sets.** `texture_set:"<kit>"` owned by a project; models reserve regions; same smart materials across the kit. | S | T4 | Gun, magazine and optic export referencing one set. |
| T7 | **Paint survives edits.** Part-local island keys and 3D reprojection from the previous atlas. | S | T2 | Moving and resizing a painted part keeps its paint within tolerance. |
| T8 | **Unwrap for skinned and morph models** in rest pose. | S | T2 | The exosuit demo model unwraps and animates with the atlas. |

### Phase A: archetypes and the build loop

| ID | Work | Model | Depends | Done when |
|---|---|---|---|---|
| A1 | **Archetype engine**: slots, proportion ranges, style languages (angular, rounded, industrial, sleek), seeds, constraint solving between slots (grip to trigger reach, sight line, magazine fit). | O | P0.10, P1.2 | Two seeds give two clearly different valid designs; invalid slot choices fail with a fix. |
| A2 | **Rifle family archetypes**: rifle, carbine, pistol, shotgun, launcher, magazines, optics, muzzle devices, with `weapon` blocks and sockets. | S | A1, P1.6 | Each builds across ten seeds with critique above threshold. **Version 4: parked (`wp/A2b-weapons`, not merged), superseded as the primary weapons path by W3 (D19); weapon families return later as presets (OP1).** |
| A3 | **Prop archetypes**: crate, barrel, terminal, door, locker, light, seat, console. | S | A1 | Same rule. |
| A4 | **Detail passes** `art_asset detail {pass}`: fasteners, vents, panel lines, grip texture, labels, placed from surface analysis; refused when the primary-form critique fails. | O | A1, T3 | A plain receiver gains ordered detail without overlaps; critique detail-distribution score rises. |
| A5 | **Build-loop skill and docs**: plan, block out, critique, refine, detail, texture, critique, export; updated `3d` help; old low-poly advice scoped to pixel. | S | A2, A4 | Benchmark run uses only the skill text as guidance. |

**Milestone A**: a Sonnet subagent, given only "design an original sci-fi rifle with magazine and
optic", produces the kit through `art_asset`; one shared texture set; rendered in three.js; critique
above threshold; reviewed by the owner.

### Phase 2: mesh kernel

| ID | Work | Model | Depends | Done when |
|---|---|---|---|---|
| K1 | **Polygon mesh with adjacency** under the builders; primitives tag faces and edges (`top`, `rim`, `cut`, `bevel`). Typed arrays. The old soup stays as the export form. | O | P0.0 | Every builder round-trips through the kernel; pixel goldens unchanged. |
| K2 | **`mesh` part with an op list** and query selections: `extrude`, `inset`, `loop_cut`, `bevel`, `bridge`, `move`, live `mirror`. | O | K1 | The reference video's character blockout can be written as an op list. |
| K3 | **Catmull-Clark subdivision** with creases. | S | K1 | Cube to sphere limit test; creased edges stay sharp. |
| K4 | **Non-destructive booleans** that keep the part parametric and tag intersection edges; bevel on `cut` edges; rounded-edge bake as fallback. | O | K1, S5 | A box with a cylindrical cut gets a bevelled rim and stays editable. |
| K5 | **Fusion** `fuse:[parts]` with optional junction fillet. | O | K4 | Wing root blends into a fuselage with no visible seam in shading. |
| K6 | **Surface-projected features**: cuts, seams, round ports and decals projected onto any surface. | O | K4 | A round port and a diagonal seam on a curved hull. |
| K7 | **Mesh import** `type:"import"` (glb, obj) with tagging by angle. | S | K1 | Imported mesh takes bevel, unwrap and smart materials. |
| K8 | **Components**: `type:"model"` with `params`; variables, expressions, `repeat`; per-component build cache; model undo; diff in update replies. | O | K1 | Changing one component rebuilds only it; a 300-part model is under 150 lines of definition. |

### Phase 4: arms, characters, mechanisms

| ID | Work | Model | Depends | Done when |
|---|---|---|---|---|
| C1 | **3D hand skeleton** with per-finger bones; 2D grasp presets ported; finger IK in `hold`. | S | - | Fingers wrap the standard grip anchors in every handling class. |
| C2 | **Body generators**: hand, arm, torso, head, leg as continuous meshes from section rings with proportion parameters. | O | K1, K3 | Parts join into one watertight body; unwraps with T8. |
| C3 | **Skinning upgrades**: weights across part boundaries, twist bones, smoothing subdivision. | O | C2 | Forearm twist of 90 degrees keeps volume within tolerance. |
| C4 | **Armour and clothing** as offset shells and plates bound to the same skeleton. | O | C2, K5 | A plated glove and a chest rig follow the body through a clip without poke-through. |
| C5 | **One viewmodel file**: skinned arms, gun, magazine and clips; kit and archetype guns usable by `hold`; fire, reload, inspect clips generated per handling class. | S | C1, C3, A2 | One glb plays reload in the three.js runtime with hands on the grips. |
| C6 | **Mechanical constraints** on rigid rigs: hinge limits, piston aim, driven parts, sequences. | S | - | Landing gear and a door defined by constraints instead of hand keys. |
| C7 | **3D clip library**, 3D-to-3D retarget, root motion. | S | C3 | A walk clip retargets between two proportions. |
| C8 | **Character archetypes**: body types, helmet, armour sets, undersuit, backpack. | S | C4, A1 | Ten seeds, critique above threshold. |

**Milestone B**: gloved arms holding the Milestone A rifle through fire and reload in one file; a
low-poly character in the style of the reference video; an armoured character walking.

### Phase 3b: surface sets

| ID | Work | Model | Depends | Done when |
|---|---|---|---|---|
| U1 | **Tiling material library** at fixed density: hull paint, bare metal, composite, rubber, deck plate, glass; tintable for liveries. | O | T5 | Preview tiles show no visible repetition at the class distance. |
| U2 | **Automatic trims** on bevels, frames and edges. | S | U1, P1.2 | Kit room edges take trims without manual UVs. |
| U3 | **Mesh decals** with normal and ORM on UV1, conforming to curved surfaces; surface detail passes for hulls. | O | K6, U1 | Panel lines, vents and labels on a curved hull. |
| U4 | **Vertex-colour layers** for wear, dirt and paint blending, generated from curvature and exposure. | S | U1 | Layers visible in the runtime material. |

### Runtime track (`packages/three/`)

| ID | Work | Model | Depends | Done when |
|---|---|---|---|---|
| R1 | **Viewmodel and character helpers**: sockets, clip playback with events, first-person camera layer. | S | P0.2 | Example page plays the Milestone A kit. |
| R2 | **Layer-blend and decal materials** per S2: tiling layers, vertex-colour blend, decal pass, liveries. | O | S2, U1 | The preview and the viewer both render surface-set models with them. |
| R3 | **Scale**: LOD selection, cluster LOD, portal culling from the tool's PVS, streaming of per-room files, instancing and batching. | O | P0.2 | Interior and exterior load progressively; draw calls reported. |
| R4 | **Performance scenes** and a frame-time test: the gunship in a landing-pad scene. | S | R3 | Meets the section 5 target or records the gap with causes. |
| R5 | **Compressed output**: meshopt and KTX2 in export for the three profile. | S | S7 | Size and load time improvement recorded. |

### Phase 5: ships with interiors and large structures

| ID | Work | Model | Depends | Done when |
|---|---|---|---|---|
| H1 | **Interior as part of the hull**: rooms carved or lined conformally, room-to-hull gap filled, windows as real openings with glass. | O | K4, P1.4 | Section view shows no void between room and hull. |
| H2 | **Interior kit in smooth** on the surface set: walls with trims, doors, consoles, seats, lockers. | S | U2, A3 | Kit sheet; walk check passes. |
| H3 | **Per-room export** with portals, LOD chains per piece. | S | R3 | The runtime streams it. |
| H4 | **Build performance** at 0.5-2M triangles from S6's findings: incremental rebuild, worker threads for bakes, progress reporting. | O | K8, S6 | Targets set by S6 met. |
| H5 | **Ship archetypes**: fighter, dropship, hauler, gunship, with hull language and interior programme. | S | A1, H1, U3 | Ten seeds each, critique above threshold. **Version 4: becomes presets over the general op set (OP1), after V3 hero ships; minimal time (D19).** |
| H6 | Moved to Phase E (E2, E5, E7). | - | - | - |

**Milestone C**: the gunship rebuilt in smooth with a walkable interior, in a landing-pad scene at
the performance target.

### Phase Q: quick fixes from the baseline (version 3)

| ID | Work | Model | Depends | Done when |
|---|---|---|---|---|
| Q1 | **Export and check fixes**: sockets exported under the exact requested name (old `socket_` form kept behind an option); `walk_check` reports "no walkable area found" as a problem; the texture-cohesion warning carries a one-call fix and the reply says so first. | S | P0.1 merged | A test per item; a Haiku run produces the requested socket name. |
| Q2 | **Benchmark 0.2**: readable sheets (neutral lit backdrop, tight framing, 1.8 m scale figure, interior and eye-level cameras); six-criterion rubric per D14; several judges per run kept side by side; a sameness measure across runs of one brief (silhouette overlap from canonical views); scene briefs (see E9). | S | - | Baseline 0.1 sheets re-rendered and re-judged under 0.2; the six fighters score as near-identical. |

### Phase G: project style and weapons lane (version 3)

| ID | Work | Model | Depends | Done when |
|---|---|---|---|---|
| G1 | **Project style** per D16: `art_project` style block (palette roles, liveries, shape language, material set, density and budgets per class); archetypes and kits read it; `art_asset critique` gains a style check (off-palette colour, wrong value range, noise density, missing accent, over budget) with fixes. | O | P0.1, P0.6 | Two subagents given different briefs in one project deliver assets a blind judge places in the same game; a third without the project does not. |
| G2 | **Weapons in the low-poly look, now**: A1 and A2 in a first form that needs no texture-set work: receiver, barrel, handguard, stock, grip, magazine, optic and muzzle device as shaped parts with bevels and panel breaks (not boxes), manufacturer languages from the project style, `weapon` blocks and sockets, moving parts (bolt, charging handle, magazine release, fire selector, dust cover, trigger) named and pivoted for animation. | O | A1, P1.2, G1, **W3 (v4)** | Ten seeds per family, ten distinct weapons, critique above threshold, 6 calls or fewer. **Version 4: the "low-poly look" and hand-built hero weapons come from W3; G2 is the preset layer over W3's operations and gets minimal time (D19).** |
| G3 | **Handling in 3D**: C1 (hand skeleton with fingers) and C5 (one viewmodel file) pulled forward in rigid-segment low-poly form: arms with gloves from the style, fingers on grip, trigger and controls; the arms are the arms of the full character rig (one skeleton for first and third person, so the game shows the player's own body and other players the same clips), with a first-person arms-only export as a subset; clips per handling class with events: draw, fire, staged reload (mag out, mag in, bolt), check magazine, fire-mode switch, inspect, malfunction clear; muzzle, eject and impact effect hooks for `art_fx`. | O | G2, **W3 (v4)** | One glb plays the full set in the runtime example with hands on the controls at every frame the checker samples. |

### Phase V: vehicles, pulled forward (version 3)

Low-poly first; the smooth-style and surface-set versions follow in Phase 5 (H5).

| ID | Work | Model | Depends | Done when |
|---|---|---|---|---|
| SV | **Spike: why the ship fails.** Take the template ship apart; build the best original fighter possible by hand with today's tool; list what the tool lacks; propose the archetype's parameters and hull languages. Verdict in `spikes/SV.md`. | O | - | Verdict with sheets. |
| V1 | **Ship parts with volume**: wings with an airfoil section, thickness, sweep, dihedral and tip shapes; landing gear as strut, piston, foot and bay door; engines with nacelle, intake and nozzle; canopy with frame. | O | SV, P1.4 | Each part has a sheet; none is a flat plate or a stick. |
| V2 | **Ship archetype** per D11: fuselage from sections (P1.4), a choice of layout (twin boom, flying wing, canard, asymmetric, pod and boom ...), hull language, seed; the agent must choose or the call says what is undecided. The old template stays for the pixel style, marked as a starting point. | O | V1, A1 | Ten seeds give ten silhouettes the sameness measure calls different. **Version 4: parked, not merged (`wp/V2-ship-archetype`; handover in `docs/plans/evidence/V2/handover.md` on that branch). Superseded by V3 hero ships (owner: "random blobs with thrusters"). Ten different silhouettes is not the same as ships that look designed (D23).** |
| V3s | **Hull surface in the low-poly look**: large calm panels, a livery (base, secondary, accent, markings), brighter value range, detail gathered at engines, cockpit and gear instead of spread as noise. | S | SV | Before and after sheets; the fighter reads at thumbnail size. |

**Milestone F**: fighter brief, Sonnet and Haiku, three runs each: every run a different ship, wins
the pairwise comparison against baseline 0.1, owner review. (Version 4: superseded by Milestone H in
Phase H; "different" alone does not meet the owner's bar, the ships must also read as designed, D23.)

### Phase E: environments and scenery (version 3)

| ID | Work | Model | Depends | Done when |
|---|---|---|---|---|
| SE | **Spike: build a place with today's tool.** Inventory what exists (layouts and dioramas, room kit, `architecture.js`, greeble, `art_planet` terrain and skybox, impostors, lighting rigs); build a small plaza in the reference style by hand through the CLI; list what is missing; propose the scene format and the Phase E interfaces. Verdict in `spikes/SE.md`. | O | - | Verdict with sheets and an interface proposal. |
| E0 | **Preview for places** (from the SE verdict): near-plane clipping in the software rasterizer (it drops any triangle with a vertex behind the camera), distance fog, horizon that follows the camera, named eye-level and plan shots, free cameras documented in help, `budget` size fixed for layouts. | S | P0.3 | The spike plaza's cloud plane renders; eye-level and plan shots in one call. |
| E1 | **Scene document**: free placement in metres on top of the existing layout model, groups, instancing, `scatter` with rules (along a path, on a surface, keep clear of paths, seeded), snapping to ground, a 1.8 m figure. One file out with instances, or per-zone files. | O | SE, P0.1 | A 300-object scene is under 100 lines and exports with instancing. |
| E2 | **Curved architecture**: arcs and rings, platforms with rounded outlines and an under-structure, roofs and canopies swept along a spline, curved walls with window bands, towers with glass, ramps, stairs, railings and kerbs along a path, columns. | O | P1.3, P1.4 | A sweeping canopy over a ring platform, sheet from eye level. |
| E3 | **Ground and water**: paving, deck planks and trim patterns that follow curved outlines; planter beds; pools, channels and fountains with a water material in the runtime. | S | E2 | A terrace with a pool and planters. |
| E4 | **Vegetation**: trunk-and-branch generator with low-poly canopies (blossom, broadleaf, conifer, palm), shrubs, hedges, flower beds, grass tufts; instanced; gentle wind in the runtime. | O | E1 | A blossom tree that reads at 50 m and at 2 m; 200 instances in one draw call per kind. |
| E5 | **Set-dressing archetypes**: bench, lamp, bollard, sign, wayfinding totem, kiosk, info screen (emissive, with text or an image), planter, bin, banner, glowing rock, parasol table. Seeds and style languages per A1. | S | A1 | Ten seeds each, critique above threshold. **Version 4: branch `wp/E5-set-dressing` in a fix round narrowed to scene-level items (avenues, lamps, benches); the archetype families become presets later (OP1).** |
| E6 | **Sky, light and air in the runtime**: gradient and cloud sky, sun, distance haze, bloom, time-of-day presets (noon, golden hour, pink dusk, night with emissives); used by the headless preview. | O | P0.2, P0.3 | The same plaza at four times of day. |
| E7 | **Vista**: distant platforms, skyline and cloud sea as impostors and low LODs; parallax-correct backdrop. | S | E6 | A view from a terrace with three depth layers. |
| E8 | **Scene critique and composition aids**: plan-view map; focal point and sightline check; empty-area and repetition measures; scale check against the figure; palette budget (for example white, teal, orange); walkability from E1 paths; eye-level walk shots in `preview`. | O | P0.6, E1 | Failing and passing fixture per check. |
| E9 | **Scene briefs in the benchmark**: garden plaza, landing platform with a parked ship, hangar interior, terrace vista. | S | Q2 | Baseline recorded on today's tool (expected poor). |
| E10 | **Place-making skill and help**: block out, paths, focal structure, secondary structures, dressing, vegetation, light, critique. | S | E5, E8 | A benchmark run uses only the skill text. |

**Milestone E**: a Sonnet subagent, given "a small garden district on a floating platform at dusk",
delivers a walkable scene (platform, one sweeping structure, tower, terrace with water, trees,
planters, signs, a parked ship) that the owner accepts next to the city references as its low-poly
counterpart.

### Phase X: showcase district (version 3, owner's request 2026-11-11)

Runs after Milestone E, once the tool work it depends on is in. The district is an original design
in the spirit of the owner's city references (same kind of place, mood and design language in low
poly); it does not copy that location's layout, names, logos or specific buildings.

Version 4 additions: the owner wants Phase X to be "true eye candy close to the original but in low
poly". The promised test-district gate stays: a small test district is shown to the owner side by side
with the references and accepted (D23) before X3 starts. The rule also stays that the showcase
skyline uses low-detail versions of real, designed architecture (the same pieces as the near
district), never generic filler blocks. Phase X now also waits for the hero packages of Phase H
(V3 hero ships, W3 hero weapons) for its ship and characters.

| ID | Work | Model | Depends | Done when |
|---|---|---|---|---|
| X0 | **Reference study** (owner's instruction: do not work from memory). The art lead may use web search and download reference images (wikis, official media, press screenshots) of the reference location and of comparable real architecture, as many as it needs, together with the owner's screenshots. Output: a reference board and a written study of what makes the place read the way it does: platform and district layout principles, circulation, sightlines, scale of spaces against a person, roof and canopy forms, materials and colour proportions, planting, signage and screen placement, lighting by time of day, cloud and sky behaviour, ambient motion. Every later brief cites it. Downloaded images are reference only: kept outside the repository, never committed, published or used as textures. | O | - | Study and board reviewed by the owner before X3 starts. |
| X1 | **Ambient effects in the runtime**: holograms and info screens (emissive, scanline and flicker, animated content), falling leaves and petals (instanced particles with wind, landing and fading), water motion, lamp and sign glow, birds or shuttles on paths. Authored through `art_fx` / the scene document, played by `packages/three`. | O | E6, R1 | Each effect on a test scene with a frame-time cost recorded. |
| X2 | **Clouds**: layered approach chosen for the browser: a shaded cloud sea below the platforms and soft impostor cloud banks at several depths (cheap, works on mobile), plus an optional ray-marched volumetric layer on desktop GPUs, switched by a quality setting. | O | E6, E7 | Dusk vista holds 60 fps on a mid desktop GPU with the volumetric layer and 30 fps on the stated mobile floor without it. |
| X3 | **The district, built by parallel subagents** under one project style (G1): an art lead agent writes the district plan and briefs; Sonnet subagents make set dressing, vegetation, signage, architecture pieces, a ship and characters; the lead assembles the scene, runs scene critique, and iterates. Records calls and tokens per asset against D15. | S (many), O lead | Milestone E, G1, V2 (**v4: V2 is parked; V3 hero ships replace it**), test-district gate | Scene critique passes; the owner accepts the eye-level sheets. |
| X4 | **Explorer web app** (three 0.187, `packages/three`): free camera (fly and walk with collision), quality settings, time-of-day switch, loading by zone, touch controls; deployable as a static site. | S | X3, R3 | Runs from a static build; frame-time targets met; link added to the README after the owner approves the deployment. |
| X5 | **Cinematic camera and capture**: spline camera path with eased cuts and focus targets, deterministic fixed-step playback, headless frame capture to mp4 and a short looping GIF. | S | X4 | A 20-40 s video and a GIF under 10 MB rendered by one command. |

**Milestone S**: the district online as a free-camera explorer, with the cinematic video and GIF,
every asset made through the MCP tools by subagents.

### Phase H: hero assets and the general operation set (version 4, owner's direction 2026-11-12)

Method (D18, D19): hand-build original hero assets to the reference standard with general operations,
write down which operations were missing or clumsy (`gaps.md` in each package's evidence folder), fix
those in the tools, and only then offer presets. Form languages are plural (D20). Every package
reports calls and request / reply size per finished asset and runs one bounded weak-model trial (D21);
done means D22; look gates follow D23.

ID note (made unique 2026-11-12, K2): the version 3 hull-surface row is now V3s (merged with V1 as
`2ff9b48`); V3 is the hero-ships package below (branch `wp/V3-hero-ships`, follow-ups V3b, V3c, V3d).
S1 stays the three.js upgrade spike (done) and R1 the runtime viewmodel helpers (not started); the
version 4 strategy-style check is SG1 and the op-set consolidation is OP1. The orchestrator's package
names T1-T3 (places and rooms, merged) and K1-K2 (leftover limits, help consolidation) are branch names,
not the T and K rows of this plan.

| ID | Work | Model | Depends | Done when |
|---|---|---|---|---|
| V3 (hero ships) | **Four original hero ships** in at least two form languages (D20), with cockpits and one walkable interior, detail carried by texture, built with general operations (not a generator). Writes `gaps.md` with the operation set used and a "how to design a form" procedure. Branch `wp/V3-hero-ships` (running). | per brief | SV, V1, P1.4 | Four ships a reviewer places next to the references (D23); thumbnail-readable; textured, exported (D22); `gaps.md`; a Sonnet trial with calls and sizes reported (D21). |
| W3 (hero weapons) | **Five original hero weapons** in two form languages: attachments on sockets, fire and reload animation, first person with arms. Shares its operation set with V3 hero ships. Branch `wp/W3-hero-weapons` (running). | per brief | G1, P1.2 | Five weapons side by side with references (D23); attachments swap on sockets; fire and reload play in the runtime with hands; calls and sizes reported; Sonnet trial. |
| O1 (organic heroes) | **Organic hero package**: sculpted forms, rig and skin. One human, one alien, one animal, hand-built, textured, rigged, skinned, with a walk and an idle animation. General organic operations: cross-section limbs with blended joints, sculpt-style deform, mirrored edit, auto-weights with correction, simplification rules for faces and hands. Planned; starts after the MCP survey and the first V3 / W3 results. | tbd | survey, V3 (hero ships), W3 | Three creatures a reviewer places next to references; skinned animation plays in the runtime (D22); `gaps.md`; weak-model trial. |
| SG1 (strategy-style check) | **One small diorama in a stylised strategy-game look** (turn-based strategy style): terrain tiles, a district, a unit and an animal, seen from a high camera, stylised water and vegetation, painted-look textures. Proves the same operations cover the second planned game. Planned. | tbd | V3 (hero ships), O1 (animal) | Diorama sheet from a high camera reviewed against references (D23); built only with the general operations; gaps listed. |
| OP1 (op-set consolidation) | **Merge the operations found by V3, W3 and O1 into one documented general set**, then re-express the existing archetype families (A1 handheld, equipment rack, power cell; E5 set dressing; G2 and H5 when they return) as presets over it. Parked V2 and A2b are mined for ideas, not merged. | tbd | V3 (hero ships), W3, O1 | One help topic lists the set; each preset is a short recipe in those operations; preset output unchanged or better against its goldens. |

Weapons low-poly style (G2) and 3D handling (G3) now depend on W3. Version 3 packages that remain
unchanged: E-series scene work, Phase X, runtime and texture tracks.

**Milestone H** (hero): V3 hero ships and W3 hero weapons accepted by the owner side by side with the
references.

**Milestone T** (final test, after Phase X): Haiku 5.5, Sonnet 5.5 and Opus 5.5 get the same prompts
and each builds the same FINAL asset for each asset kind in the test list (textured, animated,
exported; not a prototype). Calls, tokens and the owner's side-by-side verdict are recorded per model.
The MCP survey (`C:\dev-overflow\claude-tmp\research\3d-mcp-survey.md`, pending) sets the bar to beat.

### Deferred to a later version

Export profiles for other engines; bake-down of surface sets to atlases for engines without
the blend shader; engine skeleton naming profiles; optional generative mesh backends (TRELLIS.2 and
similar give dense, soft-edged meshes, need 24 GB-class GPUs and carry licence limits; mesh import
K7 leaves the door open).

## 8. Orchestration

### 8.1 Roles

- **Orchestrator** (the session's main model): owns this plan, writes each brief, sequences packages,
  merges into `next/3d`, runs the visual acceptance on every package that changes what an asset looks
  like, runs milestone benchmarks, keeps this file current. Does not write implementation code.
- **Opus 5.5** (`model: "opus"`): algorithmic and cross-cutting packages (kernel, bevel, normals,
  booleans, unwrap, bakes, shaders, skinning, archetype engine).
- **Sonnet 5.5** (`model: "sonnet"`): well-specified packages (views, checks with fixtures, archetype
  data, kit conversions, runtime helpers, docs, benchmark).
- **Reviewer**: a fresh Opus 5.5 agent per package, given the diff and the brief's done criteria,
  not the implementer's summary. Findings go back to the implementer once; unresolved items escalate
  to the orchestrator.
- **Benchmark subjects**: Sonnet 5.5 and Haiku 5.5 subagents with only the tool and its help.

### 8.2 Parallelism and file ownership

- One git worktree and one branch `wp/<id>-<slug>` per package, cut from `next/3d`.
- At most four packages in flight. Two packages that edit the same file never run together.
  `P0.0` runs alone first because it moves code every other package touches.
- Parallel lanes after Phase 0: geometry (P1.x, K), texturing (T, U), runtime (R), high level (A),
  rigging (C). `src/mcp.js`, `src/docs.js` and `src/skills.js` are shared: packages add their entries
  in a small per-package file that a registry imports, set up in P0.10.
- The orchestrator merges locally in dependency order and runs the full suite after each merge.

### 8.3 Standard done criteria (every package)

1. `node --test test/` passes, run in the background with output to a log file; golden digests
   untouched; `npm run test:ui` and `npm run check:ui` pass when `web/` or `packages/three/` changed.
2. New behaviour has tests with a failing and a passing fixture where it is a check.
3. `style:"pixel"` output unchanged unless the brief says otherwise.
4. Help text and, where relevant, a skill updated; token test still passes.
5. A before and after contact sheet attached for anything visual, rendered with the three.js preview
   once P0.3 exists.
6. Commits use the repository's global git identity `KelpHect <kellhect@gmail.com>`, include only the
   files the package changed, and never pass identity overrides.
7. A short report: what changed, what was verified and how, what was not done.
8. (Version 4, D21) The report states tool calls and request / reply size per finished asset and the
   result of one bounded weak-model trial. Look items are not closed by tests (D23).

### 8.4 Brief template

```
Package <id>: <title>            Model: <opus|sonnet>      Branch: wp/<id>-<slug> (from next/3d)
Goal: <one paragraph, the outcome and why it matters to the asset>
Read first: docs/plans/3d-fidelity.md sections 2.x, 6.3, and <files with line ranges>
You own: <files / directories>   Do not edit: <files owned by packages in flight>
Interfaces: <exact option names, reply fields, function signatures other packages rely on>
Out of scope: <the adjacent things this package must not attempt>
Validation: <commands, fixtures, the contact sheet to produce>
Done when: <the package's row in section 7 plus section 8.3>
Rules: improve, never remove; pixel output byte-identical; deterministic; lazy optional imports;
long commands in the background with a log; git identity KelpHect <kellhect@gmail.com>, commit only
your files; stop and report on conflicts or failures you did not cause.
```

### 8.5 Order of execution

Version 3 order (D10):

1. S1-S7 in parallel with P0.0. (done)
2. Phase 0 and the benchmark baseline. (baseline 0.1 recorded; P0.1, P0.3, P0.6 closing)
3. Now, in parallel: Q2, spikes SV and SE; Q1 once P0.1 is merged.
4. Form, three lanes in parallel: vehicles (P1.4, V1, V2, V3s), places (E0, E1, E2 in two parts: platforms,
   canopies, towers and railings now; swept roofs after P1.4; E5), weapons (P1.1, P1.2, A1, G1-G3).
   **Milestone F** (fighter) and **Milestone W** (a rifle with arms and the full handling set, in
   the low-poly look, within the D15 call budget).
5. Places: E3, E4, E6-E10, with A3 (props) and P0.5, P0.7. **Milestone E.** Then Phase X.
   **Milestone S** (showcase district, explorer app, cinematic).
6. Surface: Phase 3a, P1.6, A2, A4, A5. **Milestone A.**
7. Phase 2 alongside C1, C6 and R2 (once U1 exists).
8. Phase 4. **Milestone B.**
9. Phase 3b, R3-R5, Phase 5. **Milestone C.**

Version 4 order (D18-D23). Steps 1-3 of the version 3 order are done or merged (see the status file);
step 4 changes as follows and the rest is re-sequenced:

1. Now: V3 hero ships and W3 hero weapons (running, sharing one operation set); the MCP survey
   (running); the E5 fix round (scene-level items only). V2 and A2b stay parked.
2. After the survey and the first V3 / W3 results: O1 organic heroes, then SG1 strategy-style check.
3. OP1 op-set consolidation: one documented set, existing archetype families re-expressed as presets.
   **Milestone H.** G2 and G3 follow W3.
4. Places and surface work continue in the background as in version 3 (E-series, Phase 3a) but do not
   block Milestone H. The test-district gate (D23) precedes Phase X; Phase X is "true eye candy close
   to the original but in low poly". **Milestone S.**
5. **Milestone T**, the three-model final test, after Phase X.

Each milestone ends with the benchmark, a contact sheet for the owner, and an update to this file.
Look gates are closed only by the owner's side-by-side verdict (D23).

## 9. Risks

- **Bevel after boolean** is the hardest geometry problem. Tag-based bevel covers common cases;
  the rounded-edge normal bake covers the rest.
- **Headless rendering on Windows** may fall back to software GL and be slow. S3 decides the warm
  service design; the software rasterizer remains the fallback.
- **Build performance** in JavaScript at 1M triangles is unmeasured. S6 measures before Phase 5 is
  committed to; manifold-3d and worker threads are the levers.
- **WebGPU renderer maturity** is unverified. S2 decides, and the runtime keeps a WebGL 2 path.
- **Tool surface growth.** New capability goes into archetypes, passes and defaults before knobs.
- **Procedural material quality** (T5, U1) is an art problem, not only code. The owner reviews the
  material sheets; expect iteration.
- **Templates creeping back (version 4).** Presets are cheap and call budgets reward them. Rule: no
  preset is written before a hand-built hero of its kind passes the side-by-side gate (D18, D23).
- **Operation set sprawl (version 4).** Three hero packages find operations in parallel. OP1 merges
  them; until then V3 and W3 share one set and report gaps in `gaps.md`.
- **Weak-model reach.** Quality that only Opus reaches does not meet the success test. Every hero
  package runs a bounded weak-model trial (D21); Milestone T measures all three model classes.
- **Second game scope (version 4).** The strategy-style look (SG1) adds a camera, scale and texture
  style the city-reference work did not cover; SG1 is deliberately a small diorama to find the gaps early.
- **Plan size.** About 60 packages. The milestones are the checkpoints where scope is re-cut.
