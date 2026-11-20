// Guides of the beta-2 3D tools (art_solid, art_surface, art_look), merged into TOPICS by src/docs.js:
// art_help {topic:"solid"|"surface"|"look"}. Plain text only: this file sits outside the 3D zones and imports nothing from them.

const J = (o) => JSON.stringify(o);

export const HELP3D = {
  solid: `ART_SOLID: a hard-surface asset as one mesh, built from a recipe
Units metres, Y up, front +Z. asset = a stored document name (letter first; letters, digits, _ -; at most 48).
create {asset, recipe:[{id, kind, params?, inputs?:[id], stage?:"form"|"features"|"finish"}], one_mesh?} replaces any doc of that name.
edit {asset, patch:[{id, params?|inputs?|kind?} | {add:<op>, after?|before?} | {remove:id}]}: fix by op id, never by rewriting the recipe.
check {asset}: refusals only, no mesh (fast). info: ids, kinds, last facts. undo {asset, steps?}.
one_mesh (default true) adds a final union "one_mesh" of every top-level body.
chord_mm (create or any later call; default 0.2): the mesh tolerance. A building-size low-poly asset takes 20-50: at the default, twisted and round faces become 100000+ triangles.
Reply: ok, bodies, tris, bounds_m {min,max,size}, ran, reused, refusals [{id, code, cause, place, fix}], notes, faces (top-level face names).
Kinds: extrude revolve loft sweep shell cut join intersect chamfer fillet rename transform mirror body bar stack union profile turned flutes windows pocket step slot opening boss panel plate framed pattern band wrapped_plate groove_rings teeth knurl texture_cut padded_rim panel_line cable glass fastener pin clip button bracket toothed_ring finish.
Stage default: finish for kind finish, features when the op has inputs, else form.
The ops a building-scale prop needs:
- profile: an outline drawn on a plane, pushed out by width. ${J({ id: 'wall', kind: 'profile', params: { plane: 'front', outline: { start: [-2, 0], segments: [{ to: [2, 0] }, { to: [2, 3] }, { to: [-2, 3] }], close: true }, width: 0.3, across: { chamfer: 0.05 } } })}
  plane: front|back|left|right|top|bottom. front: u = x, v = y, width along z. left: u = -z, v = y, width along x. across.chamfer bevels the outline's sides (faceted).
- opening (through) / pocket (depth) on a face of its input body: ${J({ id: 'door', kind: 'opening', inputs: ['wall'], params: { face: 'front', outline: { rect: [1, 2] }, at: [{ rel: 'offset_from', point: [0, 1, 0.15], by: [0, 0] }] } })}
  face: a name from the reply's faces ("wall:side_left") or a direction word ("front", "top"). outline: {rect:[w,h]} | {circle:d} | {slot:[l,w]}.
- pattern: one feature repeated over a face. ${J({ id: 'planks', kind: 'pattern', inputs: ['door'], params: { on: 'wall:front', feature: { kind: 'pocket', outline: { rect: [0.02, 2.8] }, depth: 0.01 }, layout: { type: 'across', count: 16 } } })}
- body: flat sections up an axis, straight between them (a faceted rock, a tapered block). ${J({ id: 'rock', kind: 'body', params: { along: 'y', stations: [{ at: 0, name: 'a', section: { start: [-1, -0.8], segments: [{ to: [0.9, -1] }, { to: [1.1, 0.7] }, { to: [-0.2, 1] }], close: true } }, { at: 1.4, name: 'b', section: { start: [-0.4, -0.3], segments: [{ to: [0.5, -0.4] }, { to: [0.3, 0.4] }], close: true } }] } })}
  along y: a section is [x, -z] seen from above; sections may differ in point count.
- turned: a round or N-sided body on an axis (wheel, keg, crystal, lamp). ${J({ id: 'wheel', kind: 'turned', params: { axis: [[0, 0.3, 0], [0.2, 0.3, 0]], stations: [{ at: 0, d: 0.6 }, { at: 0.2, d: 0.6 }], segments: [{ facets: 12 }] } })}
- transform: input 0 turned (degrees about x, y, z, round "about") and moved; its faces keep the source op's names. ${J({ id: 'rock_t', kind: 'transform', inputs: ['rock'], stage: 'form', params: { turn: [8, 0, -10], about: [0, 0, 0], move: [2, 0, 1] } })}
- cut / join / intersect: input 0 with input 1 as the tool (a tunnel: a profile as the tool, cut from the rock). ${J({ id: 'adit', kind: 'cut', inputs: ['rock', 'bore'], stage: 'form' })}
- union: ${J({ id: 'all', kind: 'union', inputs: ['wall', 'roof'], params: {} })}
- finish: bevel the edges. ${J({ id: 'fin', kind: 'finish', inputs: ['all'], params: { clamp: true, rules: [{ chamfer: 0.02, edges: 'outer' }] } })}
Building-scale sizes, stylized (chunky, outlines from the game shader): bevel 0.04-0.1, plank 0.25-0.4, groove 0.04-0.08, beam 0.3-0.4, wall 0.3-0.5; skip details under 5 cm. Realistic: bevel 0.01-0.03, plank 0.15-0.25, groove 0.01-0.02.
Large form in geometry; fine detail (grain, cracks, bolts under 2 cm) in art_surface layers and the bake.
Refusals carry a fix: apply it with edit. Common: a feature centre off its face (move "at" by the amount stated, or name the face it lands on); a chamfer larger than the edge allows (clamp:true or a smaller chamfer); a union that fails names the losing body (fix that body, or leave one_mesh:true off it).
A pocket or opening must fit inside one face and is mirrored across X = 0 unless symmetry:"none"; a profile's views cut works on a body built round the origin (transform it afterwards).
Not in beta 2: picture outlines {ref}, place, structures, sculpt, humans, rigs. Trees and soft organic props stay on art_model; faceted rocks: kind body.`,

  surface: `ART_SURFACE: texture an art_solid asset
set {asset, unwrap?, bake?, defaults?, materials?, assign?, layers?, remove?, detail?}: applies the statements, rebuilds, evaluates and writes the maps. info; undo {asset, steps?}.
unwrap {density?: texels per metre | size?: map side, margin?, angle?}. Props of 2-10 m: stylized flat colour density 48-96; realistic 128-256, size 2048.
materials {<name>: {colour, roughness, metallic, emissive?, glass?, coat?, from?}}.
assign [{id, material, body?|region?|face?|kind?|role?|name?}]: name takes globs, several as a list (["frame:*","lintel:*"]; "|" inside one string is not "or": finish faces use it in their names). Later rows win.
layers [{id, kind, on?, ...}]: kinds fill paint stamp mask decal edges wear pattern baked + finishes (wood rust coat deposit polymer marks ...). The same id patches that layer, a new id goes on top; remove:[ids] drops layers or assign rows.
- colour by facing (grass on tops, a darker tone under overhangs; grime in a realistic style): ${J({ id: 'dust', kind: 'fill', colour: '#4a4236', mask: { facing: { direction: [0, 1, 0], from_deg: 25, to_deg: 55, noise: { degrees: 12, scale_mm: 300 } } } })}
- wood grain (realistic; a stylized look keeps flat colour): ${J({ id: 'grain', kind: 'wood', on: { name: 'frame:*' }, wood: { species: 'oiled_dark', grain: { direction: [0, 1, 0] } } })}
- edge lines from curvature: ${J({ id: 'lines', kind: 'edges', edges: { convex: { width_mm: 8, strength: 0.5 }, concave: false } })}
- wear (needs scuffs, dust or smudges): ${J({ id: 'worn', kind: 'wear', wear: { strength: 0.3, scuffs: true, dust: true } })}
- lettering: kind decal with decal {face, text, height_mm}.
bake {occlusion?, curvature?, pad?}: true or options; occlusion darkens the recesses, curvature feeds edges and wear.
detail {features:["<op>"|"<op>.<key>"], cage_mm?}: those art_solid ops are baked into the normal/height map of the plain body instead of the mesh.
Reply: charts, size, materials, layers, skipped (layers that did not apply, with why), maps {base, orm, normal, emissive} paths, warnings.
A line under one texel wide does not read: widen it or raise unwrap.density.`,

  look: `ART_LOOK: look, check and export an asset
sheet {asset, mode?:"clay"|"colors"|"textured", views?:[name|"az:el"], close?:{region?:[names], box?:[[x,y,z],[x,y,z]]}, marks?}: PNG path + facts. Open the PNG and judge it before the next call.
turntable {asset, mode?}: 8 azimuths in one sheet.
check {asset}: build refusals, open edges, glb read problems, warnings (a list, no score). Read it first after every fix round.
export {asset, out?, origin?, axes?, nodes?, empties?, lod?, jpeg?, class?}: writes .glb, reads it back; reply file, bytes, triangles, materials, textures, nodes, box_mm, roundtrip ("same" or the diffs), problems, warnings, lods.
- origin: "base" (default, centre bottom: floor props stand on y = 0) | "centre" | "origin" | [x,y,z].
- nodes: "merged" (default, one mesh node) | "bodies". lod:[0.5,0.25] = extra <asset>_LOD1.glb, _LOD2.glb.
- empties: [{name, at:[x,y,z] | face name, axis?}] for spawn points, door pivots, lights.
Unity 6 (URP) + glTFast: metres = Unity units; keep axes default (+Z front, +Y up): glTFast mirrors X, so +Z stays Unity forward; never set forward "-Z". Base colour and emissive sRGB, ORM (R occlusion, G roughness, B metal) and normal linear, tangents written. glTFast builds no LODGroup and no collider: add a LODGroup over the LOD files and a MeshCollider (convex from the lowest LOD for moving props). KHR_materials_emissive_strength is not read, so strong emissives look dimmer.`,
};
