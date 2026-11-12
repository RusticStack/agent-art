# V3 gaps: the general operation set, design guidance, costs, the weak-model trial, ratings

> Round two (V3b) changed method to blueprints (design in 2D, build_hull, compare): see `docs/plans/evidence/V3b/notes.md`.
> The `*-vs-reference.jpg` sheets were removed (third-party images); `sbs.py` now writes them outside the repository.

Branch: `wp/V3-hero-ships` (from `next/3d` 74243ec).

The four ships are built only from general modelling operations. No ship-specific code was added to the
engine. The four scripts (`ship-*.mjs`) build a parts list and call the real `art_model` actions (create,
preview, export) through the engine, the same calls an agent makes through MCP or the `agent-art tool` bridge.

## 1. Operations added to the engine (general, any object)

| Operation | What it does | Where | Tests |
|---|---|---|---|
| `facet` part | A body of flat faces ruled between station outlines. Each station holds the +x half outline at one z, mirrored by default. A station may shrink to a point (a nose). Faces are hard by default. Colour by facing (`top` / `side` / `bottom`) or by index range (`panels`). | `src/model/facet.js` | `test/facet.test.js`, style twin `facet_plate` |
| `facet.plates` | A raised, chamfered plate on every face in a station / point range, inset from the face edges. The gaps between plates show the darker body, so panel breaks follow the creases. This is the "plate layer offset from a surface" op, in one line. | same | same |
| `facet.frame` | Bars on the edges instead of the solid. A canopy frame fits glazing built from the same stations exactly; `lines` / `stations` pick which bars. | same | same |
| `plate` part | A slab cut from a 3D outline (or a 2D outline on xz / xy / zy). Options: thickness per point (wings thinner at the tip), a chamfered top rim, `grow` out / in / center, `holes` (cutouts through wings, rings), and `toward` to pick the side. It covers wings, fins, armour plates, frames and nozzle rings. | same | same |
| `paint_zones` on any part | Recolours faces whose centre lies inside half-space bounds (`y_below`, `z_above`, ...). Use it for a dark belly under a chine or a coloured tail without splitting the part. | `src/model/facet.js` (`paintZones`), applied in `src/model/build.js` | `test/facet.test.js` |
| Help `art_help {topic:"3d", section:"forms"}` | The 7-step "how to design a form" procedure and the syntax of the operations above. | `src/docs.js` | quality / docs tests |

Lengths are classified in `src/model/style.js`: facet `stations` / `frame` / `plates`, plate `points` / `t` /
`chamfer` / `holes`, and the common `paint_zones`. The static scan and the twin tests cover them. The pixel
style is untouched. The tool-list text did not change (the quality cap stays at 45,721).

Existing operations the ships rely on, unchanged:
- `boolean:"subtract"` on parts: nozzles, intakes, a cockpit opening, the walkable cabin, a spine recess, gun
  slots.
- loft v2: sections with sharp or rounded points, so feature lines sit on curves; `crease` for smooth shading
  with hard feature lines.
- `mirror`, `truss`, `greeble`, `stair_path`, `ship_gear`, `light`, `decal`.
- emissive materials; canvases painted with `art_draw` as textures (world-tiled at `texel_density`).
- named parts and pivots for nodes; sockets, poses and clips; export with `atlas:true`.

## 2. Operations still missing or painful (wished for)

1. **Booleans on curved lofts blow up the triangle count.** The Heron's body loft is 1.2k triangles. After
   three subtracts (cockpit, spine recess, tail nozzle) it is about 22k, and the whole ship is 28.7k. Running
   `decimate {max_error:0.002}` afterwards brings the ship to 7.0k with no visible change, but it bakes the
   model and loses the rig nodes. Wanted: an opt-in post-boolean simplify of the cut part that keeps its
   features (the existing QEM decimator, scoped to the cut part).
2. **A mirrored copy cannot be a boolean target.** A part with `mirror:"x"` gets no id for its copy. The
   workaround is two explicit parts, or targeting the original (that works, because the copy is in the same
   part).
3. **Plates on a curved surface.** `facet.plates` handles facets. For a loft or hull, a plate needs its
   outline projected onto the surface (`plate {on:"body", lift}`). The Heron has no raised plates for this
   reason.
4. **Fillet / blend between volumes.** The Heron's arms "blend" only because each arm loft starts as a wide
   flat section buried in the body. A real fillet op (or a loft branch with a blend radius) would make the
   arm and boom roots read like the reference's sculpted transitions.
5. **Recessed nozzle in one call.** Every engine is: a cutter, a glow disc, vanes or a cone, and a frame ring
   plate, which is 4-6 parts. A `nozzle {shape:"rect"|"round", w, h|r, depth, glow, vanes}` cutter-plus-
   insert op would save most of the engine lines.
6. **Texture kit and decal areas.** The plate textures (seams, sub-panels, fasteners, grille, deck, hazard,
   screen) are 8 canvases painted with `art_draw` rect lists (16 calls) per ship. A
   `texture_kit {base, dark, accent}` action, and plates that take a `decal` area (number, stencil) laid on
   their top face, would save those calls and put markings where the reference has them.
7. **Interior helpers.** The cabin is a box cut from the hull plus about 90 small boxes (ribs, drop seats,
   strips). A `room_from_hull {hull, box, ribs, seats}` op would let a weak model do this in one line.
8. **Sockets by anchor.** Socket positions were typed by hand. `facet` and `plate` could expose anchors (tip,
   root, the centre of station k) the way ship parts do.

## 3. Cost of each final build

Measured by `measure.mjs` (writes `stats.json`): the final reproducible build of each ship. Request and reply
characters are the JSON of the create, preview and export calls. The preview image is not counted (an image
block). For the textured ships, the 16 texture calls (8 x art_canvas create + art_draw) are counted in the
call totals; their request characters (about 6k) are not in the column.

| Ship | Calls (final) | Request chars | Reply chars | Parts in the list | Triangles | Export materials / nodes | glb |
|---|---:|---:|---:|---:|---:|---|---:|
| A Kite (flying wing) | 19 (16 texture + create, preview, export) | 11,280 | 6,866 | 65 | 10,955 | 9 / 29 | 597 KB |
| B Bulwark (dropship) | 19 | 22,093 | 5,429 | 194 | 13,416 | 10 / 15 | 713 KB |
| C Tern (prong hauler) | 3 | 10,806 | 7,701 | 54 | 7,699 | 2 / 33 | 547 KB |
| D Heron (smooth) | 3 | 11,440 | 7,013 | 53 | 28,659 | 2 / 26 | 815 KB |

Iterations it took me (create + preview rounds, before the final): Kite 6, Bulwark 5, Tern 3, Heron 5. Each
also had one finishing round (sockets / poses / clips) and one texture round (Kite, Bulwark).

**Minimum realistic call count with these ops** for a weak model:
- help: 2 (3d index, forms);
- create: 1, plus 2-3 update rounds;
- preview: 3-4, export: 1;
- that is about 10 calls for a grey-but-designed ship.
- Textured with a texture-kit action (wish 6), about 12. Today it is about 26 (the 16 texture calls).

## 4. Which operations each ship used (one set covers all four)

| Operation | Kite | Bulwark | Tern | Heron |
|---|:-:|:-:|:-:|:-:|
| facet (body) | x | x | x | |
| facet plates (layer) | x | x | x | |
| facet frame (canopy) | x | x | x | |
| plate (wing, fin, armour, ring, frame) | x | x | x | x |
| plate holes (cutouts) | x | x | x | |
| loft v2 with feature points | | | | x |
| boolean subtract (nozzle, intake, bay, cabin, recess) | x | x | x | x |
| paint_zones | | | | x |
| truss / greeble (exposed structure) | x | x | x | |
| textures painted with art_draw | x | x | | |
| emissive strips, nav lights | x | x | x | x |
| ship_gear, stair_path | x | x | x | x |
| named nodes, sockets, poses, clips | x | x | x | x |

**What I could not build from the references:**
- Real sculpted fillets (wolf arm roots).
- Chrome reflections with an environment: the glossy look is a PBR material, with no tuned env map.
- The gunship's articulated legs and racked troop seats at reference fidelity.
- Rotating VTOL fans with blades as separate nodes. Possible, but not done.
- Decal-quality stencils and logos on the plates. The decal part makes small text only.

## 5. A form grammar, not a generator

The owner's direction is that the tools are the product, not archetypes. The procedure below is in the help
(`forms` section). It is what I did for all four ships, and it is what a weak model needs to be told:

1. **Big idea.** One shape you can draw in black from top, side and front (fork, wedge, kite, W).
2. **Block.** The main volume as facet stations (creased) or loft sections (curved). The silhouette comes
   before any detail.
3. **Layer.** A dark structure colour on the body and light plates on top with gaps (`facet.plates`, `plate`).
4. **Cut.** Recesses and holes (`boolean`, `holes`) for nozzles, intakes, bays and the cockpit, with
   mechanism inside (truss, greeble, cylinders).
5. **Integrate.** Glowing cores deep in the cuts, seats and screens under framed glazing, gear under the body.
6. **Colour by form.** 2-3 tones plus an accent, emissive strips, nav lights (red left, green right),
   `paint_zones`.
7. **Look and fix.** Preview, compare with the reference, fix the biggest problem first.

Archetypes can exist only as optional starting presets, written in these same operations (a preset is a
parts list).

What V2 (`wp/V2-ship-archetype`) has that is reusable (read, not modified):
- the kit assemblies `gear_set` / `ship_gear` with bays, doors and retract clips (this branch already uses
  `ship_gear`);
- `ship_canopy`'s cockpit interior and hinge;
- `ship_engine`'s `ring_r` fix;
- the socket naming scheme (pilot_seat, hp_*, engine_*, gear_contact_*, nav_light_*);
- the styled-material role mapping;
- the walk-check rules for a cabin.

Its loft bodies, branch pods and station-based liveries are tied to the rejected form and should not come
back.

## 6. Weak-model trial (Sonnet, one attempt)

Setup: a Sonnet subagent with only the tool help (through `agent-art tool art_help`) and a two-paragraph
brief for a ship it had not seen: "marten", a 14 m hammerhead gunship. Its brief asked for:
- a crossbar nose with pods;
- down-angled stub wings with engine blocks;
- a framed canopy with two seats, recessed glowing nozzles and gear;
- a recess, nav lights, and a named canopy.

It was told not to read source code.

- **Calls:** 17 tool calls of the 40 allowed: 4 help, 10 art_model (4 create, one refused for a missing
  `overwrite:true`; 5 preview; 1 export) and 4 image reads.
- **Result:** 31 parts (facet 2, plate 3, box 15, cylinder 9, ship_wing 1, ship_engine 1), 4,330
  triangles, exported glb 259 KB. Render: `trial-sonnet-marten.jpg`. Definition: `trial/marten.create.json`.
- **What worked:** it used facet with plates, plate and a boolean recess from the `forms` help without seeing
  any example ship. The hammerhead idea reads at once from the iso view, and the plate layering over the dark
  body is there.
- **Weak points:**
  - It fell back to `ship_wing` / `ship_engine` for the wings and engines, which look bulbous next to the
    faceted body.
  - The canopy frame came out bright cyan: the frame bars take the part colour when `frame.color` is not
    given, and it gave the glazing's colour.
  - The fuselage is long and plain.
- **Its help complaints (fix these next):**
  - how plain parts take an emissive colour;
  - whether facet `span` / `strip` ranges are inclusive (they are);
  - that `create` on an existing name needs `overwrite:true`;
  - which part a `boolean` cuts by default (the previous part);
  - that `frame` replaces the solid, so glazing and frame are two parts.
- **My verdict:** a clean, readable prototype with the right construction language. At about 4/10 against
  the references it is clearly better than the V2 ships, but not finished. With the wish-list ops (nozzle,
  texture kit) and the help fixes above, a weak model could get to the level of my Kite in about 12 calls.

## 7. Ratings against the references (honest, 1-10)

Feature counts (deliberate form features: silhouette, layer groups, cutouts / recesses, integrated systems):

| Reference / ship | Silhouette | Layers | Cutouts / recesses | Systems | Total |
|---|---:|---:|---:|---:|---:|
| Reference flying wing (eclipse-*: torpedo-launch, carrier-deck, hangar views) | 5 | ~14 | ~12 | ~8 | ~39 |
| A Kite | 5 | 19 | 9 | 8 | 41 |
| B Bulwark | 6 | 24 | 14 (incl. cabin, door, 4 fans, trench, 8 vents) | 12 | 56 |
| C Tern | 4 | 7 | 3 | 7 | 21 |
| D Heron | 4 | 4 (paint zones, trim) | 7 | 7 | 22 |

The counts show that Kite and Bulwark reach the references' number of deliberate features. They do not reach
the references' finish: the bevels, the material variation, the decal density, and the rhythm of panel
shapes at many scales.

- **A Kite: 5/10.**
  - Reads at once as a designed stealth flying wing: a cranked kite planform, sawtooth trailing edge, drooped
    tip fins, cutouts with truss, plates with gaps, textured seams, a real cockpit (seat, stick, three
    screens, side consoles, framed glazing).
  - Weakest: the thin front view; the plates are all one height, where the reference steps them in 2-3
    levels; the pilot view is basic; no decal markings.
- **B Bulwark: 6/10.**
  - The most complete:
    - a strong wedge with layered sponsons, stern engines, VTOL fans, a dorsal machinery trench, skids,
      stairs and a door;
    - a walkable cabin with ribs, drop seats, light strips and a hatch;
    - a two-seat cockpit with screens;
    - textured plates.
  - Weakest: the flat stern wall; the chisel nose is plain from the front; the interior is boxes only (no
    curved trim, no props beyond crates); the cockpit has no glare shield or HUD.
- **C Tern: 4/10.**
  - The fork silhouette is clear, with cargo pod and truss, round sunk engines and a dorsal blade.
  - Weakest: few layers and plain prong flanks; the tan is close to the backdrop value; no textures; the
    cargo pod is a plain box. It reads as designed, but simpler than the references.
- **D Heron: 4/10.**
  - The smooth language works: changing sections, a chine feature line, gull arms in a W, raised nacelles, a
    cut-open spine with an engine core, a copper tail zone, glossy metal.
  - Weakest:
    - no real fillets at the arm roots;
    - nacelles are plain tubes;
    - shading blotches where the booleans retriangulated the body;
    - 28.7k triangles because of the boolean blow-up (7.0k after decimate, which loses the rig).
  - Next to the wolf references it reads as a toy version of that idea, not the same class.

## 8. What a "final" asset still lacks

- Unwrap atlas with baked AO: the ships use per-part world-tiled textures (`unwrap:false`) and
  `atlas:true` at export.
- Normal or height maps on the plate textures.
- Decal sheets: numbers, stencils and logos on plates.
- LODs and a collision mesh: the export supports both, but they were not generated here.
- Gear retract with doors closing: the `gear_up` pose only lifts and shrinks the legs.
- Engine plume markers.
- A walk-check on the cabin.
- Animated VTOL fans.
- Damage states.

## Handover

Not done:
- No VTOL fan rotation clips.
- The Heron is not decimated in the shipped glb (wish 1).
- Tern and Heron have no painted textures.
- The interior of Kite, Tern and Heron is the cockpit only.

## 9. Against the survey's priority list (`claude-tmp/research/3d-mcp-survey.md`)

The V3 op names say nothing about sci-fi: facet, plate, holes, paint_zones. A Civilization-style building
(stepped roof facets, timber plates, window holes, a coloured base zone) uses the same calls.

| Survey item | State after V3 | Next step |
|---|---|---|
| 1. Multi-station loft along a spine | Existed (loft v2). `facet` adds its creased twin, with the stations given as z plus a half outline. | Allow `facet` stations along a bent spine (now z only). |
| 2. Selector-based inset / extrude / bevel on faces | Partly: `facet.plates` and `facet.panels` select faces by station and point range, but only on facets. | A general `faces:{where:"top"\|"normal>0.7"\|"largest"}` selector feeding plate / inset / extrude on any part. This would retire most hand-placed plates (Kite wing plates). |
| 3. Bevel plus custom normals | facet and plate faces are hard by default, and `crease` / `normals` exist. Plate chamfers are geometric. | Chamfer weights into face-weighted normals for plate rims. |
| 4. Panel lines carried by trim strips | Done by hand here: painted plate textures with seams, world-tiled at 64 px/m. The breaks between plates are real gaps. | A `texture_kit` action plus seams aligned to each plate's own outline (UVs per plate, not world tiling). |
| 5. Anchor and relation placement | Not done for facet / plate: every socket and plate point was computed in the scripts. This is the biggest token sink for a weak model. | Expose anchors on facet stations (`body.station2.chine`) and allow plate points given as anchors, so the engine does the arithmetic. |
| 6. Spatial lint after create / update | Not done. The Sonnet trial would have caught its wing size from it ("ship_wing span measured from root_x"). | A short lint in the create reply: floating parts, parts buried more than 90 %, a gear contact not at y = 0, a canopy over solid with nothing seen inside. |
| 10. Edit by id | Exists (update set by index or id). | Accept part names in `set`. |
| 14. Consolidated vocabulary | The new ops reuse common names: `color`, `side`, `top`, `bottom`, `holes`, `mirror`. | Document facet span / strip as inclusive and say in the help that `frame` replaces the solid (glazing and frame are two parts). |
