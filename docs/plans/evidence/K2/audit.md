# K2 help audit: art_model 3D actions and part types

Measured with `docs/plans/evidence/K2/audit.mjs` (run it with `AGENT_ART_HOME` set to a scratch folder). It
calls the ops through the engine on small neutral inputs (a 0.4 x 0.1 m box drawn in a side and a top view)
and reads the help text through `helpText`. "Before" = `next/3d` at `e9a38c5`; "after" = this branch.

Checks:
1. Reach: the name is in the 3d landing reply (1 call) or in a section the landing index names (2 calls).
   "2, not indexed" = only inside a section whose index line does not name it (a model has to guess).
2. Options: every key the code reads (the tables in `src/model/style.js`: `LENGTHS`, `NOT_LENGTH`,
   `ACTION_ARGS`) is named in a help line that names the part type or action. A name check; units are given
   where the help line gives them (lengths: px in style "pixel", metres in style "smooth").
3. Errors: a part with an unknown key, a part with no args, an action with no args and an action on a missing
   model. The error (or note) must name the fix.
4. Next step: the drawing path (blueprint, review, expand, build_layers, linework, compare, build_hull,
   budget, export) must say what to call next.

## Summary

| Check | Found | Fixed | Left |
|---|---|---|---|
| 1. Part types reachable in 2 calls with the index naming them | 20 of 89 not indexed | 20 (parts / plants / place index lines name every type) | 0 |
| 1. Actions reachable, indexed | 6 of 36 not indexed (info, delete, check, budget, damage, fracture) | 6 (new `basics` section; the route names the damage topic) | 0 |
| 2. Part options named in help | 171 of 1233 keys unnamed, on 53 types | 171 (`ALSO READ` block in the parts section, grouped by family) | 0 by name; defaults are not given for most of them |
| 2. Action options named in help | 15 of 243 | 13 (an `Actions:` line in the same block) | 2 false positives (export lod_mode / stats are in render-cost; blueprint expand_summary is internal, set by expand accept) |
| 3. Unknown key on a part | 49 of 89 types ignored it in silence | 49 now reply with a note naming the nearest option and the help section | 0 |
| 3. Errors on missing args | 4 named no fix: build_layers / linework / build_place with no name said `no model "undefined"`; create with no parts did not mention the drawing path | 4 | 0 |
| 3. `No model "x". Existing: ...` | printed every model (2,882 chars in a 178-model workspace) | the 12 nearest names by edit distance + "(+N more: art_model list)", about 260 chars | 0 |
| 4. Next step on success | the review reply (blueprint {name, review}) and the linework reply had none; a stored figure blueprint pointed at build_layers | review and linework state it; figure blueprints point to figure {name} | budget (gives advice) and export (the last step) still have no next |

## Aliases (the same word on every part type)

`src/model/aliases.js`: when a part type does not read a key but reads its synonym, the key is stored as the
synonym and the reply notes it (`part 0 (box): width read as w ...`). Old names keep working; a type that
reads both names is left alone.

| Common name | Accepted aliases |
|---|---|
| w | width |
| h | height |
| d | depth (only where the type has no depth option of its own; box / inset keep their inset depth) |
| r | radius |
| r_end / r_top / r_bottom | radius_end / radius_top, top_r / radius_bottom, bottom_r |
| thick | thickness |
| l | len, length |
| bevel | chamfer |
| color | colour |
| shade / normals | each other and shading, for the values flat and smooth (shade:"auto" has no normals twin and is left alone) |

Aliases that were already in the code and are now in the help: stairs step_h = rise, step_d = run; greeble
lod_drop = drop_lod; tube / sweep radius = r, radius_end = r_end, segments_around = sides; truss bracing =
style; beam s = size.

Words that differ by package and were documented, not merged (different meanings or value sets):
- material roles: blueprint roles (shell, shell2, core, mid, steel, rubber, accent, glass, emissive, warning,
  label) and project-style roles (base, secondary, accent, dark, trim, metal, marking, glass, emissive,
  warning) overlap on accent, glass, emissive and warning only; a mapping would guess intent.
- gap (blueprint path seam), sink / lift (linework, plates), t (linework thickness, fx time): kept as they are.
- ids: blueprint paths use id, parts use name (id is also read on parts). Units: style "smooth" = metres,
  blueprint units:"m".

## Help and reply sizes

| Text | Before | After |
|---|---|---|
| `art_help {topic:"3d"}` (landing) | 11,597 chars, 3,108 tok | 9,347 chars, 2,533 tok (now leads with the route) |
| 3d core (text before the index) | 4,473 chars (pixel-style basics) | 2,912 chars (the route); the old core is section `basics`, 4,473 chars |
| section `parts` | 23,739 chars | 25,717 chars (with the `ALSO READ` block) |
| `full:true` | 212,461 chars | 218,525 chars |
| `No model` error, 178 models | 2,882 chars | about 260 chars |
| blueprint review reply | 1,351 bytes | 1,565 bytes (+ next) |
| linework reply | 78 bytes | 209 bytes (+ next) |
| tool list | cap 47060 | unchanged (growth 0) |

Repeated text: no sentence of 60+ characters and no 10-word run appears in two 3d sections, except one
clause shared by `assemblies` and `ship-parts`; nothing to fold. Typical replies were already compact
(images go out as image content, expand proposals only with list); nothing was moved behind a flag.

## Per part type (before -> after)

| Type | Reach | Keys read | Unnamed keys | Unknown key |
|---|---|---|---|---|
| platform | landing -> landing | 32 | 3: tolerance spline arc_segments -> 0 | error -> error |
| arc_beam | landing -> landing | 11 | 3: bevel edge_color glass_color -> 0 | error -> error |
| colonnade | landing -> landing | 18 | 0 -> 0 | error -> error |
| canopy_roof | landing -> landing | 27 | 1: closed -> 0 | error -> error |
| curved_wall | landing -> landing | 15 | 1: bevel -> 0 | error -> error |
| glass_tower | landing -> landing | 22 | 6: bevel corner_radius tolerance edge_color spline arc_segments -> 0 | error -> error |
| railing | landing -> landing | 13 | 0 -> 0 | error -> error |
| kerb | landing -> landing | 10 | 0 -> 0 | error -> error |
| ramp_path | landing -> landing | 21 | 3: bevel instanced glass_color -> 0 | error -> error |
| stair_path | landing -> landing | 24 | 3: bevel instanced glass_color -> 0 | error -> error |
| paving | landing -> landing | 30 | 4: tolerance closed spline arc_segments -> 0 | error -> error |
| deck | landing -> landing | 25 | 3: tolerance spline arc_segments -> 0 | error -> error |
| planter_bed | landing -> landing | 24 | 4: tolerance closed spline arc_segments -> 0 | error -> error |
| pool | landing -> landing | 25 | 5: tolerance curve closed spline arc_segments -> 0 | error -> error |
| channel | landing -> landing | 18 | 0 -> 0 | error -> error |
| fountain | landing -> landing | 16 | 0 -> 0 | error -> error |
| extrude | landing -> landing | 9 | 1: alpha_threshold -> 0 | error -> error |
| lathe | landing -> landing | 5 | 0 -> 0 | error -> error |
| plane | landing -> landing | 3 | 0 -> 0 | silent -> note |
| cylinder | landing -> landing | 11 | 1: center -> 0 | silent -> note |
| arch | landing -> landing | 13 | 0 -> 0 | silent -> note |
| vault | 2, not indexed -> landing | 13 | 6: w h res simplify holes voxel -> 0 | silent -> note |
| stairs | landing -> landing | 8 | 2: step_h step_d -> 0 | silent -> note |
| roof | landing -> landing | 3 | 0 -> 0 | silent -> note |
| corner | 2, not indexed -> landing | 21 | 14: res broken insets rect greeble greebles .. -> 0 | silent -> note |
| rubble | 2, not indexed -> landing | 5 | 0 -> 0 | silent -> note |
| shape | landing -> landing | 11 | 1: arc_segments -> 0 | error -> error |
| balustrade | 2, not indexed -> landing | 5 | 0 -> 0 | silent -> note |
| wedge | landing -> landing | 6 | 0 -> 0 | silent -> note |
| box | landing -> landing | 21 | 4: res simplify panel_tile inset_texture -> 0 | silent -> note |
| inset | landing -> landing | 21 | 6: res broken simplify panel_tile inset_texture voxel -> 0 | silent -> note |
| wall | landing -> landing | 21 | 6: rect simplify taper panel_tile inset_side inset_texture -> 0 | silent -> note |
| floor | landing -> landing | 21 | 5: res simplify panel_tile inset_texture voxel -> 0 | silent -> note |
| slab | 2, not indexed -> landing | 21 | 8: res broken rect simplify panel_tile inset_side .. -> 0 | silent -> note |
| ledge | 2, not indexed -> landing | 21 | 12: res bevel broken rect depth simplify .. -> 0 | silent -> note |
| pillar | 2, not indexed -> landing | 7 | 2: cap_h flat -> 0 | silent -> note |
| column | 2, not indexed -> landing | 7 | 1: cap_h -> 0 | silent -> note |
| sweep | landing -> landing | 25 | 5: radius radius_end segments_around smooth_profile arc_segments -> 0 | error -> error |
| tube | landing -> landing | 25 | 4: radius_end segments_around smooth_profile arc_segments -> 0 | error -> error |
| greeble | landing -> landing | 13 | 1: lod_drop -> 0 | silent -> note |
| hull | landing -> landing | 43 | 2: patch plateau -> 0 | silent -> note |
| truss | landing -> landing | 16 | 4: l bracing caps up -> 0 | silent -> note |
| beam | 2, not indexed -> landing | 6 | 2: size up -> 0 | silent -> note |
| revolve | landing -> landing | 10 | 1: arc_segments -> 0 | silent -> note |
| dome | landing -> landing | 14 | 8: corner_radius tolerance arc inside wrap profile .. -> 0 | silent -> note |
| rock | landing -> landing | 6 | 0 -> 0 | silent -> note |
| wing_panel | landing -> landing | 11 | 2: chord root_cap -> 0 | silent -> note |
| catwalk | 2, not indexed -> landing | 12 | 3: grate_color rail rail_texture -> 0 | silent -> note |
| landing_pad | 2, not indexed -> landing | 8 | 0 -> 0 | silent -> note |
| neon | landing -> landing | 6 | 2: backing_color spacing -> 0 | error -> error |
| sign | landing -> landing | 5 | 0 -> 0 | silent -> note |
| holo | landing -> landing | 2 | 0 -> 0 | silent -> note |
| fog_card | landing -> landing | 6 | 0 -> 0 | silent -> note |
| light | landing -> landing | 8 | 0 -> 0 | silent -> note |
| marker | landing -> landing | 2 | 0 -> 0 | silent -> note |
| container | 2, not indexed -> landing | 3 | 0 -> 0 | silent -> note |
| decal | landing -> landing | 6 | 0 -> 0 | silent -> note |
| tree | 2, not indexed -> landing | 15 | 0 -> 0 | error -> error |
| shrub | landing -> landing | 11 | 0 -> 0 | error -> error |
| hedge | landing -> landing | 13 | 0 -> 0 | error -> error |
| flower_bed | landing -> landing | 15 | 1: variants -> 0 | error -> error |
| grass | landing -> landing | 11 | 0 -> 0 | error -> error |
| potted_plant | landing -> landing | 12 | 1: variants -> 0 | error -> error |
| facet | landing -> landing | 9 | 0 -> 0 | silent -> note |
| plate | landing -> landing | 13 | 0 -> 0 | silent -> note |
| sculpt | landing -> landing | 10 | 1: relax -> 0 | silent -> note |
| build_hull | landing -> landing | 25 | 3: chine lens feature_angle -> 0 | silent -> note |
| shell | landing -> landing | 9 | 0 -> 0 | silent -> note |
| figure_piece | 2, not indexed -> landing | 2 | 0 -> 0 | silent -> note |
| fx | landing -> landing | 21 | 3: radius_spawn range loop -> 0 | silent -> note |
| rock_scatter | 2, not indexed -> landing | 11 | 0 -> 0 | silent -> note |
| terrace | landing -> landing | 14 | 0 -> 0 | error -> error |
| fence | landing -> landing | 12 | 0 -> 0 | error -> error |
| relief | landing -> landing | 22 | 0 -> 0 | error -> error |
| marking | landing -> landing | 12 | 0 -> 0 | error -> error |
| branching | landing -> landing | 13 | 0 -> 0 | error -> error |
| foliage | landing -> landing | 14 | 0 -> 0 | error -> error |
| drawn_tree | landing -> landing | 31 | 0 -> 0 | error -> error |
| rock_stack | landing -> landing | 7 | 0 -> 0 | error -> error |
| tufts | landing -> landing | 8 | 1: d -> 0 | error -> error |
| liner | 2, not indexed -> landing | 3 | 0 -> 0 | silent -> note |
| bp_decal | 2, not indexed -> landing | 10 | 0 -> 0 | silent -> note |
| bp_shape | landing -> landing | 8 | 0 -> 0 | error -> error |
| god_ray | 2, not indexed -> landing | 6 | 5: w h cross dir steps -> 0 | silent -> note |
| prism | 2, not indexed -> landing | 11 | 6: r_top r_bottom center u_offset wrap repeat -> 0 | silent -> note |
| cone | 2, not indexed -> landing | 11 | 1: center -> 0 | silent -> note |
| airfoil | landing -> landing | 20 | 3: le_radius te_radius crease -> 0 | silent -> note |
| loft | landing -> landing | 30 | 3: cap_length arc_segments samples -> 0 | error -> error |
| ribbon | landing -> landing | 13 | 4: bevel rings samples edge_segments -> 0 | error -> error |

## Per action (before -> after)

| Action | Reach | Keys read | Unnamed keys |
|---|---|---|---|
| create | landing -> landing | 5 | 0 -> 0 |
| update | landing -> landing | 3 | redo -> 0 |
| info | 2, not indexed -> landing | 0 | 0 -> 0 |
| list | landing -> landing | 0 | 0 -> 0 |
| delete | 2, not indexed -> landing | 0 | 0 -> 0 |
| preview | landing -> landing | 32 | 0 -> 0 |
| export | landing -> landing | 35 | lod_mode stats -> lod_mode stats |
| ctm | landing -> landing | 0 | 0 -> 0 |
| pose | landing -> landing | 13 | 0 -> 0 |
| animate | landing -> landing | 6 | 0 -> 0 |
| render | landing -> landing | 19 | 0 -> 0 |
| check | 2, not indexed -> landing | 8 | visibility -> 0 |
| trim | landing -> landing | 0 | 0 -> 0 |
| skeleton | landing -> landing | 1 | 0 -> 0 |
| skin | landing -> landing | 1 | 0 -> 0 |
| weights | landing -> landing | 2 | views -> 0 |
| material | landing -> landing | 3 | 0 -> 0 |
| boolean | landing -> landing | 4 | 0 -> 0 |
| remesh | landing -> landing | 13 | iterations -> 0 |
| decimate | landing -> landing | 7 | attr_weight -> 0 |
| cluster_lod | landing -> landing | 14 | seams -> 0 |
| visibility | landing -> landing | 6 | 0 -> 0 |
| kit | landing -> landing | 0 | 0 -> 0 |
| livery | landing -> landing | 1 | 0 -> 0 |
| generate | landing -> landing | 15 | street -> 0 |
| budget | 2, not indexed -> landing | 2 | 0 -> 0 |
| walk_check | landing -> landing | 0 | 0 -> 0 |
| damage | 2, not indexed -> landing | 2 | 0 -> 0 |
| fracture | 2, not indexed -> landing | 3 | 0 -> 0 |
| unwrap | landing -> landing | 1 | 0 -> 0 |
| blueprint | landing -> landing | 10 | expand_summary -> expand_summary |
| build_layers | landing -> landing | 4 | sockets -> 0 |
| linework | landing -> landing | 8 | sink_all -> 0 |
| compare | landing -> landing | 14 | edge_angle tolerance -> 0 |
| figure | landing -> landing | 5 | class -> 0 |
| build_place | landing -> landing | 6 | 0 -> 0 |
