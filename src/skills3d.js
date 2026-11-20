// The polish skill of the new 3D tools (art_solid, art_surface, art_look), merged into SKILLS by src/skills.js.
// Every call below follows the fixed beta-2 schemas (art_help {topic:"solid"|"surface"|"look"}).

const J = (o) => JSON.stringify(o);
const rect = (x0, y0, x1, y1) => ({ start: [x0, y0], segments: [{ to: [x1, y0] }, { to: [x1, y1] }, { to: [x0, y1] }], close: true });
const at = (x, y, z) => [{ rel: 'offset_from', point: [x, y, z], by: [0, 0] }];

// the mound: a side and a front outline intersected (a rock block that slopes on every side, not a ridge)
const MOUND = { id: 'mound', kind: 'profile', params: { plane: 'left', outline: { start: [-2.1, 0], segments: [{ to: [4.2, 0] }, { to: [3.6, 0.9] }, { to: [2.6, 2.4] }, { to: [1.6, 3.5] }, { to: [0.2, 4.3] }, { to: [-1, 3.9] }, { to: [-1.9, 3] }], close: true }, width: 9.6, across: { chamfer: 0.7 } } };
const MOUND_F = { id: 'mound_f', kind: 'profile', params: { plane: 'front', outline: { start: [-4.8, 0], segments: [{ to: [4.6, 0] }, { to: [4.3, 0.9] }, { to: [3.6, 2.3] }, { to: [2.3, 3.5] }, { to: [0.6, 4.4] }, { to: [-1.4, 4.2] }, { to: [-2.9, 3.6] }, { to: [-4.1, 2.2] }], close: true }, width: 7.4, centre: -0.9, across: { chamfer: 0.7 } } };
const ROCK = { id: 'rock', kind: 'intersect', inputs: ['mound', 'mound_f'], params: {}, stage: 'form' };
// centre 2.0: the frame sinks 0.2 m into the mound's front face (z about 2), so the union joins it
const FRAME = { id: 'frame', kind: 'profile', params: { plane: 'front', outline: { start: [-1.4, 0], segments: [{ to: [-1.05, 0] }, { to: [-1.05, 2.4] }, { to: [1.05, 2.4] }, { to: [1.05, 0] }, { to: [1.4, 0] }, { to: [1.4, 2.85] }, { to: [-1.4, 2.85] }], close: true }, width: 0.4, centre: 2 } };
// track: 5 m long from z = -1.5 (inside the adit) to 3.5 (out in front); form ops, so added before the first features op
const track = (id, x0, y0, x1, y1) => ({ add: { id, kind: 'profile', params: { plane: 'front', outline: rect(x0, y0, x1, y1), width: 5, centre: 1 } }, before: 'rock' });
const CUTS = [
  track('bed', -0.9, 0, 0.9, 0.15),
  track('rail_l', -0.56, 0.15, -0.44, 0.27),
  track('rail_r', 0.44, 0.15, 0.56, 0.27),
  { add: { id: 'adit', kind: 'pocket', inputs: ['rock'], params: { face: 'front', outline: { rect: [1.8, 2.2] }, depth: 1.4, at: at(0, 1.2, 2) } } },
  { add: { id: 'all', kind: 'union', inputs: ['adit', 'frame', 'bed', 'rail_l', 'rail_r'], params: {} } },
];
const DETAIL = [
  { add: { id: 'sleepers', kind: 'pattern', inputs: ['all'], params: { on: 'bed:2', feature: { kind: 'pocket', outline: { rect: [0.2, 1.8] }, depth: 0.06 }, layout: { type: 'across', count: 10 } } } },
  { add: { id: 'fin', kind: 'finish', inputs: ['sleepers'], params: { clamp: true, rules: [{ chamfer: 0.15, edges: 'outer' }] } } },
];
const SURFACE = {
  action: 'set',
  asset: 'mine',
  unwrap: { density: 64 },
  bake: { occlusion: true, curvature: true },
  materials: { rock: { colour: '#a89a86', roughness: 0.95, metallic: 0 }, timber: { colour: '#b8743f', roughness: 0.9, metallic: 0 }, iron: { colour: '#5f6670', roughness: 0.8, metallic: 0 } },
  assign: [{ id: 'a_rock', material: 'rock', name: ['mound:*', 'mound_f:*', 'adit:*'] }, { id: 'a_bed', material: 'timber', name: ['bed:*', 'sleepers:*'] }, { id: 'a_wood', material: 'timber', name: 'frame:*' }, { id: 'a_iron', material: 'iron', name: ['rail_l:*', 'rail_r:*'] }],
  layers: [
    { id: 'grass', kind: 'fill', colour: '#7fb04a', on: { name: ['mound:*', 'mound_f:*'] }, mask: { facing: { direction: [0, 1, 0], from_deg: 20, to_deg: 40, noise: { degrees: 6, scale_mm: 1500 } } } },
    { id: 'shade', kind: 'fill', colour: '#8a7c6a', mask: { facing: { direction: [0, -1, 0], from_deg: 30, to_deg: 90 } } },
    { id: 'dark', kind: 'fill', colour: '#3a2f28', on: { name: 'adit:*' } },
    { id: 'rims', kind: 'edges', edges: { convex: { width_mm: 30, strength: 0.25 }, concave: false } },
  ],
};

export const SKILLS3D = {
  'polish-3d': {
    title: 'Polish a 3D asset into one clean, stylized textured mesh for Unity (art_solid, art_surface, art_look)',
    when: 'An old art_model asset or a brief (building, mine, machine, crate, prop) must become a polished single-mesh .glb for Unity (glTFast, URP), in a stylized cel-shaded look (chunky bevelled forms, flat warm colours, outlines from the game shader).',
    desc: 'Rebuilds an old art_model asset or a brief as one polished, textured, single-mesh .glb for Unity glTFast / URP in a stylized cel-shaded look: chunky bevelled forms, warm flat palette, soft gradients, light edge wear; block out, cuts and union, detail, texture, up to 4 look-and-check rounds, export. Use for stylized hard-surface props and buildings.',
    body: `Style (the target): Zelda-like cel shading. Chunky friendly shapes with big bevels, clean silhouettes; the game's shader draws the dark outlines and the 2-tone light, so the texture stays flat and clean: one warm colour per material (terracotta roofs #c0583a, cream walls #efe3c4, grass #7fb04a, sand #d9c08a, water #4a90c8, timber #b8743f, stone #a89a86), soft large gradients, a little light edge wear, roughness 0.8-0.95, metal rare (metallic 0 even on iron). No grime, no noise, no photoreal detail; small details stay few and readable.
Realistic style instead: true-scale bevels (0.01-0.03), PBR colours, metallic 1 on metal, wood/rust finishes, wear {scuffs, dust} and grime layers, unwrap density 160+.
Worked example: a mine entrance (rock mound, timber frame, rails) as ONE textured mesh. Metres, Y up, front +Z, ground y = 0. Each step is one call: copy it, change the numbers. All options: art_help {topic:"solid"|"surface"|"look"}.
1. Read. Old asset: art_model ${J({ action: 'info', name: 'mine' })} (or the brief). Write a parts ledger: part, size in metres, colour, how it attaches. Mine: mound 9 x 4.3 x 7 m stone with grass on top; adit 1.8 x 2.2 m, 1.4 m deep; chunky frame (posts 0.35 m, lintel 2.8 m) timber; two rails on a timber bed. Exaggerate thickness a little: thin parts vanish under the outline.
   Done when: every part has a size and a palette colour.
2. Block out the main bodies only:
   art_solid ${J({ action: 'create', asset: 'mine', recipe: [MOUND, MOUND_F, ROCK, FRAME] })}
   then art_look ${J({ action: 'sheet', asset: 'mine', mode: 'clay' })} and open the PNG. Judge the silhouette: big readable masses, no spindly bits. One profile alone makes a long ridge or a bunker: intersect a side and a front outline (rock) so it slopes on every side. An op with inputs runs in the features stage, so give such a form op stage:"form" when form ops follow it. Fix by op id, never by re-creating: art_solid ${J({ action: 'edit', asset: 'mine', patch: [{ id: 'mound', params: { ...MOUND.params, width: 10 } }] })}
   Done when: bounds_m match the ledger within 10 % and the silhouette reads at a glance.
3. Cuts and one mesh: the adit into the mound (a pocket: an opening goes out the back), the rails on their bed (form ops, so they go before the first features op), the union.
   art_solid ${J({ action: 'edit', asset: 'mine', patch: CUTS })}
   then art_solid ${J({ action: 'check', asset: 'mine' })}
   Done when: 0 refusals and bodies is 1 (one_mesh stays on by default). A pocket or opening at ground level hits the base bevel: raise its centre by the amount the refusal states.
4. Medium detail, few and chunky: sleeper grooves across the bed, then a big soft bevel over everything.
   art_solid ${J({ action: 'edit', asset: 'mine', patch: DETAIL })}
   Face names come from the reply's faces: a profile's faces are numbered by outline segment (bed:2 is the top of the bed rect); rect is [along u, along v] of that face, so swap it when the copies overlap. Stylized sizes: bevel 0.04-0.1, plank 0.25-0.4, groove 0.04-0.08; skip anything under 5 cm.
   Done when: check is clean and the clay sheet shows frame, rails and sleepers as soft chunky shapes.
5. Flat colours, soft gradients, light edge wear (no grime, no grain noise):
   art_surface ${J(SURFACE)}
   grass = the up-facing top of the mound; dark = the inside of the adit; shade = a darker tone under overhangs (a soft gradient, not dirt); rims = light worn edges.
   Done when: maps base and orm are written (normal only with relief or detail) and skipped is empty (a skipped layer says why: fix its selector or widen it). Several names are a list, never "a|b"; give a layer on:{name:[...]} so grass stays on the rock.
6. Look and fix, at most 4 rounds:
   art_look ${J({ action: 'check', asset: 'mine' })} (fix every item first), then art_look ${J({ action: 'turntable', asset: 'mine', mode: 'textured' })}, then for the 3 weakest regions art_look ${J({ action: 'sheet', asset: 'mine', mode: 'textured', close: { region: ['frame'] } })}
   Open every PNG. Per crop write: shape (chunky, clean?), edges (soft bevels?), colour (on palette, flat, no noise?), missing. Fix with art_solid edit or art_surface set (the same layer id patches it). Stop after round 4 or when the findings are empty.
7. Export for Unity: art_look ${J({ action: 'export', asset: 'mine', origin: 'base', lod: [0.5, 0.25] })}
   Done when: roundtrip is "same", problems is empty, nodes is 1. A stylized prop at 64 texels/m gets a density warning against the realistic floor: expected. A hero close-up: sheet with views:["35:16"] and close:{box:[[x,y,z],[x,y,z]]} around the entrance. In Unity (glTFast, URP): keep the default axes (never forward "-Z"); use the game's toon/outline material on the base map; put a LODGroup over mine, mine_LOD1, mine_LOD2 and add a MeshCollider.
Common refusals: a feature centre off its face (move "at" by the stated amount, or name the face it lands on); a chamfer too big for an edge (clamp:true or a smaller chamfer); a failed union names the losing body (fix that body's outline or its overlap).`,
  },
};
