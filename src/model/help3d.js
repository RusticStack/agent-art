// K2: the one entry path of art_help {topic:"3d"} (what a model reads first) and the option names the help did
// not list before (found by docs/plans/evidence/K2/audit.mjs against the style tables in src/model/style.js).

/** The default 3d help: route by what is being made to the exact calls, each with the one section to read. */
export const ROUTE_3D = `3D (art_model -> .glb). Find what you make, run its calls in order, read only the named section: art_help {topic:"3d", section:"<id>"}. Replies end with next = the next call.
- Reference pictures, first: every view into refs, block in from outlines, compare {name, refs:"all"} every round; bodies first, parts second; model before scene. Read: refs, then bodies.
- Any asset, first: paint the design at any angle (blueprint sheet:{views}), build until review shows no unbuilt paint, compare views:["sheet:<id>"]; iterate: blueprint {name, patch}. Read: sheet.
- Handheld prop / weapon (metres): blueprint {name, blueprint:{units:"m", views:{side:{paths}, top?, front?}}} -> review -> expand -> depth -> build_layers {name} -> linework {name} -> compare {name} -> surface -> rig, animate -> export {name}. Read: blueprint (FULL ROUTE there).
- Vehicle / ship: blueprint side + top (+ front), one path id per mass, body sections -> review -> expand {masses:true} -> create {name, style:"smooth", parts:[{type:"build_hull", blueprint, path:"<id>"}]} -> compare {name} (fix the lowest IoU view) -> hull layers -> colours + grime -> export (FULL ROUTE in blueprint). Read: hulls (then blueprint, ship-parts, render-look).
- Character / creature / animal: blueprint front + side views + figure:{joints, limbs, masses} -> review -> figure {name} -> compare {name} -> pose {name, pose:"<name>", sheet:{joints}} (a drawn key pose) -> animate -> export. Read: figures (then skinning).
- Place (plaza, terrace, park, street): blueprint {name, blueprint:{units:"m", plan:{zones, points}}} -> review -> build_place {name} -> compare {name, views:["plan"]} -> preview {name, shots:["eye","plan"]} -> export. Read: place (then plants, ground, time-of-day).
- Building: blueprint {buildings:{<id>:{tiers, facades, roof}}} (+ plan zones) -> build_place {name} -> compare -> preview. Read: building.
- Room / cockpit / interior: blueprint {rooms:{<id>:{pts, openings, panels, lights, items}}} -> build_place {name} -> preview {name, shots:["eye"], light:[{at, color, range}]}. Read: interior, sheet (rooms from inside).
- Form (ridges, tilted facets the views cannot say: nose, receiver, seat, lining): draw for proportions, then form {name, form:{mirror:"x", points, masses:[{id, faces, ridges}]}}; overlay:{cam} checks it; edit; to_form converts any part. Read: form.
- Effect (smoke, flash, exhaust, sparks, tracer): a part {type:"fx", kind} -> preview {name, fx_time} -> export. Read: fx3d. 2D flipbook sprites: art_fx.
- HUD / UI: art_hud (art_help {topic:"hud"}).
- Pixel-art kit piece, HD-2D diorama (style "pixel", px): create {name, parts} -> preview -> update -> export. Read: basics, then parts, textures.
- Damage states, fracture: art_help {topic:"damage"}. Materials editor, export profiles: {topic:"materials"}.
Quick starts (presets to override, not finished assets): art_asset design (section design), set dressing (dressing), ship templates (ship-kits). Draw the blueprint when the look matters.
Look at any step: preview {name, renderer:"three"}; final look: preview {look:"showroom"|"bay"} (section render-look).`;

/** Options the code reads that the per-type help did not name (grouped by family; lengths are px, metres in style "smooth"). */
export const LESS_USED_3D = `ALSO READ (less used; lengths in px, metres in style "smooth"):
- Outlines (platform, paving, deck, planter_bed, pool, glass_tower, dome, shape, revolve, loft, tube / sweep profiles): spline, tolerance, arc_segments, closed, corner_radius, curve (section rounded-2d).
- box, inset, wall, floor, slab, ledge, corner, vault: res and simplify (sampling and simplify of broken / holes outlines, px), voxel:true (the old blocky ruin look), broken, holes, taper, depth, bevel, greeble / greebles, rect + face + panel_tile + inset_texture + inset_side (an inset recess: its rect on a face, the panel texture tiled, the textures of its floor and sides); vault also w, h. stairs: step_h = rise, step_d = run. pillar / column: cap_h (capital height); pillar flat:true = faceted shaft.
- arc_beam, glass_tower, curved_wall, ramp_path, stair_path: bevel (edge bevel, m), edge_color, glass_color, instanced (repeated pieces as GPU instances); canopy_roof: closed.
- tube / sweep: radius = r, radius_end = r_end, segments_around = sides, smooth_profile; flat:true = faceted. cylinder, cone, prism: center:true = centred on y = 0 instead of standing on it; prism: r_top, r_bottom, u_offset, wrap, repeat (as cylinder).
- truss: l (length), bracing (= style), caps:false, up; beam: size (= s), up, caps; wing_panel: chord, root_cap:false; catwalk: grate_color, rail, rail_texture; neon: backing_color, spacing; greeble: lod_drop (= drop_lod); hull: patch {t:[a,b], u:[a,b]} (build only that patch of the skin), plateau 0..0.9 (flat top share); extrude: alpha_threshold.
- build_hull: chine, lens (per path or on the part), feature_angle (deg); sculpt: relax (0..20 smoothing passes); airfoil: le_radius, te_radius, crease (deg); loft: cap_length (round / point cap length), samples; ribbon: bevel, rings, samples, edge_segments (1..16).
- fx: radius_spawn (spawn sphere, m), range (m), loop; god_ray: w, h, cross (1..6 crossed cards), dir, steps; tufts: d; flower_bed / potted_plant: variants. dome: arc (deg, 1..360), inside:true | "only" (inward faces), wrap, profile; corner: insets (as box).
- Actions: update redo (refused: there is no redo; undo:n steps back); check visibility; weights views; remesh iterations (quad method passes); decimate attr_weight (1 = UV and normal error weight); decimate / cluster_lod seams:false (seams may move); generate street (market street width, px, default 160); linework sink_all:true (every line sunk into its face); compare edge_angle (deg), tolerance (plan metres, views:["plan"]); figure class (the asset class).
Same words on every part: w = width, h = height, d = depth, r = radius, thick = thickness, l = len = length, bevel = chamfer, color = colour, normals = shade (flat | smooth); replies name the one read.`;
