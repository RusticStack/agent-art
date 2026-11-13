# The targets, and what they demand of the tools

Part of the 3D toolset replan. Written 2026-11-13 by the orchestrator after opening all ten target pictures in the private folder `low-poly-reference` (and the source views in `original-reference`), the renders of the last batch of packages, and after using the current tools by hand (section 5). The pictures are private benchmarks: never committed, never named here; the labels below are neutral. The label-to-file mapping is in `C:\dev-overflow\claude-tmp\replan\targets-files.md`.

The owner's standard: the tools must let an agent reach these pictures 1:1. A picture is a scene, but we make assets, so each picture is read here as a list of assets, and each asset as a list of things a tool must be able to do.

## 1. What the look is

Seen across all ten pictures:

1. Hard surfaces are crisp flat planes with clean chamfers. Large forms are simple; quality comes from many medium and small formed features: steps, recessed panels, raised plates with a gap round them, slots, vents, rib rows, bosses, bolts, rails, cut-outs, framed openings.
2. Curved surfaces (hull noses, pods, seat cushions, helmets, faces, hoods, rocks, trees, smoke) are broken into large irregular triangular facets, and each facet has its own slightly different tone. This is the signature of the style. A smooth-shaded or evenly tessellated curve is wrong.
3. Parts are thick connected volumes that share walls. Nothing is a thin plate that merely touches its neighbour.
4. Colour is blocked in panels: a base colour, one or two accent colours following panel edges, dark mechanical recesses.
5. The surface carries texture work on top of the geometry: soft smudges and edge scuffs on paint, panel lines, small lettering and labels, warning stripes and triangles, numbers, camouflage patterns, stencils.
6. Light-emitting details: strips, screens, indicator lights, holograms, engine glow.
7. Glass: canopies and visors as faceted transparent panes in frames, with what is inside visible.
8. Small flexible things: cables and hoses running between parts.

## 2. The targets as assets

| Target (neutral label) | Assets in it | What makes it hard |
|---|---|---|
| White fighter in a hangar | Fighter (hull, two outboard pods on arms, canopy, intakes, tail block) | Long tapering hull with faceted curvature; pods joined by shaped arms; inset panels and vents on curved skin; canopy glass in a frame; accent colour panels; smudge wear on white |
| Compact weapon with magazines on a mat | Weapon, magazine | Thick sculpted frame stock with a seated butt pad; stacked housings and tubes sharing walls; polygonal through-openings; cables; many small plates and steps; a different, fully built far side |
| Cockpit, seen from above | Cockpit interior (seat, side consoles, sticks, throttle, screens, hologram, sill, hull edge) | Faceted cushion volumes; dense small controls; screens and lights; vents and slot rows; stencil lettering, hazard stripes, labels on many faces |
| Bomber on a bombing run | Bomber (flying wing), missile, escort craft, smoke puffs, exhaust flame, tracer beams | Thin faceted wing with deep cut-outs and layered plates; effects as faceted meshes |
| Transport landed on a pad | Transport (hull, cockpit glazing, side door, stairs, landing gear, fins, engine nacelle), standing figures, tree, shrubs | Large hull with panel colour blocking and stripes; openable door, deployable stairs, gear legs; humans for scale |
| Transport firing, close | Same transport close up (chin gun, cockpit with seated pilot, hull panels), muzzle flash, rocks | Close-range detail density; glass canopy with a rigged pilot inside; faceted flash and rock assets |
| Troop bay with armoured soldiers | Armoured humans (suits, helmets with painted faces), restraint harnesses, bay interior with branching ribs | Humans in full armour standing in a row; organic branching structure; mechanical harness |
| Prone marksman in grass | Human (face, hood, jacket, gloves, shoulder and arm plates), helmet, long rifle with scope, grass tufts, ground | A real face in facets; cloth over the body; separate fingers gripping; a rifle with a long shaped barrel shroud |
| First-person view on a platform | Hand and forearm in a glove holding a weapon, weapon; background: trees, rocks, fences, paving, props | Hand closed round a grip from the eye; weapon lettering and wear at close range |
| Green machine gun, floating | Weapon | Cylindrical barrel assembly inside a frame; a circular through-opening in a thick body; rails with triangular cut-outs; a boxed magazine well; labels |

Structure targets, added by the owner on 2026-11-13 (four pictures shown in conversation; to be placed in the private reference folder before phase 6). They are source pictures, not yet in the low-poly look; the goal is the same subjects in the target look:

| Target (neutral label) | Assets in it | What makes it hard |
|---|---|---|
| Atrium with planters | Hall on several levels: stairs, landings, railings with glass, planters with benches, perforated ceiling panels with light strips, columns, a sign panel; trees and plants | Large clean concrete masses with chamfers and seams; long railings and stairs as runs; many modules that must line up |
| Industrial checkpoint interior | Hall with a framed gate, turnstiles, a counter with a window, ceiling pipework and ducts, floor markings, signs, hazard stripes, railings | Dense pipe and duct runs with bends and brackets; framed openings; lettering and markings everywhere |
| Facility from the air | A central block with radial arms, pipe bridges, pads, towers, tank fields | Scale: hundreds of metres; repetition; a readable silhouette from far away |
| Cantilevered industrial building | A slab-like tower on a wide overhanging deck over lower blocks; stacks, tanks, pipe racks | Huge plain faces broken by panel seams and few openings; overhangs; layered blocks |

Also in the pictures and outside what we make: HUD overlays, skies, lighting moods, fog, the composition of the shot.

## 3. Capability list (each row is something a tool must do)

Grouped by core layer. "Now" is what the current tools do, from the renders and from use.

### Shape
| # | Capability | Needed by | Now |
|---|---|---|---|
| S1 | Thick bodies made of several volumes that become one closed solid | every hard-surface target | exists (joined bodies), slow and fragile with chamfers |
| S2 | A volume whose section, slope and taper change along its length (a housing with a sloped top, a tapering barrel shroud, an arm that swells into a pod) | fighter, both weapons, rifle | missing: housings are straight prisms |
| S3 | A frame bar with a drawn section that flows into a grip or a mount | compact weapon stock, harnesses | missing: rect / octagon / round only |
| S4 | Free curved volume shaped against front, side, top silhouettes, then turned into large irregular facets | fighter hull and pods, helmets, cushions, rocks, the human | missing as one tool: three partial builders, blocky or lumpy |
| S5 | Control of the faceting itself: where facets are big, where small, which edges are hard, keep a plane planar | every curved surface | partial (facet guides on one builder only) |
| S6 | Thin shells with thickness (wings, fins, plates, cloth) that stay closed | bomber, armour plates, hood | partial |
| S7 | Cables and hoses between two named points with sag and clips | compact weapon, cockpit | exists (rods / tubes) |
| S8 | Glass panes in a frame, with an interior behind them | fighter, transports, helmets | partial (glass material, no framed pane feature on curved skin) |

### Detail
| # | Capability | Needed by | Now |
|---|---|---|---|
| D1 | Features cut into or raised from any face along that face's normal: pocket, step, slot, through-opening (round, polygon, drawn), boss, recessed panel with walls and floor, raised plate with a gap, framed opening | all | exists on flat-sided bodies along a view axis only; skewed on raked faces; not on curved skin |
| D2 | Rows and patterns: rib row, slot row, vent louvres, bolt circle, rail teeth, triangular lightening holes along a bar, repeated along an edge or a path | weapons, cockpit, hulls | partial (rib row, rail) |
| D3 | Chamfered rims on features; a small chamfer on every hard edge that catches light | all | body chamfer exists but is costly; feature rims have none |
| D4 | "Same feature again here, here and mirrored": copy detail between similar regions | all | missing |
| D5 | Seating one part in another with a visible gap line (pad in mount, tube in collar, magazine in well, canopy in sill) | all | exists (seat) |
| D6 | Dense small controls: buttons, switches, knobs, screens as a grid on a face | cockpit | exists only as fixed kit pieces |

### Surface
| # | Capability | Needed by | Now |
|---|---|---|---|
| T1 | Per-facet tone variation on faceted curves, controllable in strength | all curved surfaces | partial (facet tone on one builder) |
| T2 | Colour blocking by region and by drawn panel outline; stripes that follow an edge | hulls, weapons | partial (materials per part; livery in removed generator code) |
| T3 | Lettering, numbers, labels, warning triangles, hazard stripes, stencils, placed on a face by name and wrapped over edges | all | exists (decals, vector fonts, badges, wrap) with resolution and clipping faults |
| T4 | Soft wear as paintable texture layers: smudges, edge scuffs, dust in recesses, kept subtle | hulls, weapons | exists as calibrated procedural styles; heavy end unusable; not layer-based |
| T5 | Patterns: camouflage, fabric, grip texture | marksman, soldiers | missing |
| T6 | Emissive strips, screens with content, indicator lights, holograms | cockpit, hulls, weapons | exists (emissive, screens), holo is a kit piece |
| T7 | A layered texture per asset that an agent can paint and stamp by region and landmark (skin, scars, face paint on a helmet) | human, helmets | 2D layer engine exists; not tied to 3D regions |

### Humans and what they wear
| # | Capability | Needed by | Now |
|---|---|---|---|
| H1 | One continuous body with a real faceted face, hands with fingers, correct size | marksman, soldiers, pilots, standing figures, first-person hand | missing: figures are stacked pieces (to be removed) |
| H2 | Pose from a skeleton, including a hand closed round a grip and a seated or prone body | marksman, pilot, first-person | skeleton and weights exist; no good body to use them on |
| H3 | Cloth wearables that follow the body (hood, jacket, trousers, gloves) | marksman | missing |
| H4 | Rigid wearables (armour plates, helmets with visors, packs) seated on the body | soldiers, marksman | plates exist on the old figure only |
| H5 | Hair as a separate faceted asset | humans without hoods | missing |

### Motion
| # | Capability | Needed by | Now |
|---|---|---|---|
| M1 | Mechanical joints on hard-surface assets: hinge, slide, rotate, with limits (door, stairs, landing gear, canopy, turret, magazine, bolt, stock) | transports, fighter, weapons | exists (named parts with pivots, clips) but joined bodies have no joints |
| M2 | Skinned animation for humans, retargetable | humans | exists |
| M3 | Sockets by name so assets attach to each other (weapon in hand, helmet on head, magazine in well, pilot in seat) | all | exists |

### Environment and effect assets (later phases, in scope as assets)
| # | Capability | Needed by | Now |
|---|---|---|---|
| E1 | Trees with faceted trunks and clustered faceted foliage, shrubs, grass tufts | landed transport, platform, marksman | exists as place dressing; quality unjudged against the pictures |
| E2 | Rocks and asteroids as faceted volumes | transport firing, platform | exists (rock scatter); same sculpt need as S4 |
| E3 | Ground and terrain patches (faceted sand, paving, mountains) as tiles | several | exists as place ground |
| E4 | Effect meshes: faceted muzzle flash, smoke puffs, flame, tracer beams, petals, as animated assets | bomber, transport firing | partial (3D effects) |
| E5 | Structures as kits and whole assets (`art_structure`, phase 6): modules on a grid (walls, floors, ceilings, columns, beams, frames), rooms from a plan, storeys, stairs, ramps, railings, pipe and cable runs, large building masses with seams, signage | the four structure targets; pad, bay interior, platform pieces | archive has a place builder (frozen, not carried over); to be built on the kernel |

### Seeing and judging
| # | Capability | Needed by | Now |
|---|---|---|---|
| J1 | One sheet per look: the model from the reference's angle beside the reference, plus the other rotations, large enough to read small features | every build step | views are small with wide empty margins; several calls needed |
| J2 | Compare per reference view and per part region, in metres, with what changed since last time | every build step | exists, clay view only, regions unreliable |
| J3 | Close-ups by region name ("show me the stock", "the face from three-quarter") | detail passes | missing |
| J4 | A studio whose key light can be turned to match a reference's light direction, so a faceted surface can be compared with the picture | final comparison | many looks and sets instead |
| J5 | Reference pictures readable at part level: the agent traces, the tool snaps and stores | every target | automatic separation, wrong on real pictures |

## 4. What this changes in the plan

Checked against the first version of `README.md` and `architecture.md`; both are corrected to match.

1. Environment assets and effect assets are in scope. The pictures are full of them. What is frozen is the place builder (layout, dressing, critique), not trees, rocks, ground tiles or effect meshes as standalone assets. They get their own phases after the three main targets and the human.
2. The detail layer is the centre of gravity, not an add-on. Most of the visible gap to the targets is rows D1 to D4. It must work on every face of every body, including sculpted curved skin.
3. Sculpted volume plus controlled faceting (S2, S4, S5, T1) is the second centre. One tool, used by hulls, pods, grips, helmets, cushions, rocks and the human.
4. Surface work is not optional polish. Colour blocking, lettering and soft wear are a large share of why the targets read as finished. Wear stays, but as subtle paintable layers.
5. Mechanical joints must survive joining. A joined body cannot swallow the parts that have to move (M1): the asset document needs "these parts are one solid; this solid hinges on that one".
6. The studio needs a settable key light (J4), nothing more.
7. Hands closed round grips matter in three targets; grip poses belong to the human and the socket system.

## 5. Using the current tools by hand (2026-11-13)

The orchestrator built the help page's own "one body" example through the tool and looked at it.

- The help's worked example does not produce what it promises. It returns "2 separate pieces: some parts do not touch": the grip hangs below the receiver. The example was never looked at.
- The warning that matters is buried mid-way in a reply of about 1,900 characters, between unwrap statistics, budget advice and origin advice. The reply ends by suggesting an origin change, not by saying the body is in two pieces.
- Placement is by absolute coordinates in a part-specific convention (`path` points here are [z, y]; `at` is [x, y, z]; features are [u, v] in a named view). To make the grip touch the receiver I have to do the arithmetic. There is no "attach to the underside of segment 1".
- The preview of three views at the requested size puts the model in about a third of each tile; the rest is empty. A dark model on a dark backdrop. Small features (the window, the ribs) are a few pixels. I could not judge detail from it.
- The window cut into the housing shows nothing inside, and nothing in the reply says so.
- There is no way to make the receiver's top slope or taper, short of rebuilding it from other part types.
- Building took 4.6 s and the look 3.5 s, which is fine. Speed is not the problem; saying the right thing and showing the right thing is.

Each of these is a design rule in `architecture.md` section 2 (facts first, names not numbers, relations not arithmetic, one readable sheet, examples that are tested by looking).
