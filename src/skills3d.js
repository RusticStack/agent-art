// The polish skill of the new 3D tools (art_solid, art_surface, art_look), merged into SKILLS by src/skills.js.
// Every call below follows the fixed beta-2 schemas (art_help {topic:"solid"|"surface"|"look"}).

const J = (o) => JSON.stringify(o);
const rect = (x0, y0, x1, y1) => ({ start: [x0, y0], segments: [{ to: [x1, y0] }, { to: [x1, y1] }, { to: [x0, y1] }], close: true });
const at = (x, y, z) => [{ rel: 'offset_from', point: [x, y, z], by: [0, 0] }];

const MOUND = { id: 'mound', kind: 'profile', params: { plane: 'left', outline: { start: [-2, 0], segments: [{ to: [4, 0] }, { to: [3.4, 2.4] }, { to: [1.5, 3.8] }, { to: [-1, 3.4] }], close: true }, width: 8, across: { chamfer: 0.6 } } };
const FRAME = { id: 'frame', kind: 'profile', params: { plane: 'front', outline: { start: [-1.4, 0], segments: [{ to: [-1.05, 0] }, { to: [-1.05, 2.4] }, { to: [1.05, 2.4] }, { to: [1.05, 0] }, { to: [1.4, 0] }, { to: [1.4, 2.85] }, { to: [-1.4, 2.85] }], close: true }, width: 0.4, centre: 2.1 } };
const CUTS = [
  { add: { id: 'adit', kind: 'opening', inputs: ['mound'], params: { face: 'front', outline: { rect: [1.8, 2.2] }, at: at(0, 1.1, 2) } } },
  { add: { id: 'bed', kind: 'profile', params: { plane: 'front', outline: rect(-0.9, 0, 0.9, 0.15), width: 7 } } },
  { add: { id: 'rail_l', kind: 'profile', params: { plane: 'front', outline: rect(-0.56, 0.15, -0.44, 0.27), width: 7 } } },
  { add: { id: 'rail_r', kind: 'profile', params: { plane: 'front', outline: rect(0.44, 0.15, 0.56, 0.27), width: 7 } } },
  { add: { id: 'all', kind: 'union', inputs: ['adit', 'frame', 'bed', 'rail_l', 'rail_r'], params: {} } },
];
const DETAIL = [
  { add: { id: 'sleepers', kind: 'pattern', inputs: ['all'], params: { on: 'bed:top', feature: { kind: 'pocket', outline: { rect: [1.8, 0.35] }, depth: 0.06 }, layout: { type: 'across', count: 8 } } } },
  { add: { id: 'fin', kind: 'finish', inputs: ['sleepers'], params: { clamp: true, rules: [{ chamfer: 0.06, edges: 'outer' }] } } },
];
const SURFACE = {
  action: 'set',
  asset: 'mine',
  unwrap: { density: 64 },
  bake: { occlusion: true, curvature: true },
  materials: { rock: { colour: '#a89a86', roughness: 0.95, metallic: 0 }, timber: { colour: '#b8743f', roughness: 0.9, metallic: 0 }, iron: { colour: '#5f6670', roughness: 0.8, metallic: 0 } },
  assign: [{ id: 'a_rock', material: 'rock', name: 'mound:*|adit:*' }, { id: 'a_bed', material: 'timber', name: 'bed:*|sleepers:*' }, { id: 'a_wood', material: 'timber', name: 'frame:*' }, { id: 'a_iron', material: 'iron', name: 'rail_l:*|rail_r:*' }],
  layers: [
    { id: 'grass', kind: 'fill', colour: '#7fb04a', mask: { facing: { direction: [0, 1, 0], from_deg: 20, to_deg: 40, noise: { degrees: 6, scale_mm: 1500 } } } },
    { id: 'shade', kind: 'fill', colour: '#8a7c6a', mask: { facing: { direction: [0, -1, 0], from_deg: 30, to_deg: 90 } } },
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
1. Read. Old asset: art_model ${J({ action: 'info', name: 'mine' })} (or the brief). Write a parts ledger: part, size in metres, colour, how it attaches. Mine: mound 8 x 4 x 6 m stone with grass on top; adit 1.8 x 2.2 m; chunky frame (posts 0.35 m, lintel 2.8 m) timber; two rails on a timber bed. Exaggerate thickness a little: thin parts vanish under the outline.
   Done when: every part has a size and a palette colour.
2. Block out the main bodies only:
   art_solid ${J({ action: 'create', asset: 'mine', recipe: [MOUND, FRAME] })}
   then art_look ${J({ action: 'sheet', asset: 'mine', mode: 'clay' })} and open the PNG. Judge the silhouette: big readable masses, no spindly bits. Fix by op id, never by re-creating: art_solid ${J({ action: 'edit', asset: 'mine', patch: [{ id: 'mound', params: { ...MOUND.params, width: 9 } }] })}
   Done when: bounds_m match the ledger within 10 % and the silhouette reads at a glance.
3. Cuts and one mesh: the adit through the mound, the rails on their bed, the union.
   art_solid ${J({ action: 'edit', asset: 'mine', patch: CUTS })}
   then art_solid ${J({ action: 'check', asset: 'mine' })}
   Done when: 0 refusals and bodies is 1 (one_mesh stays on by default).
4. Medium detail, few and chunky: sleeper grooves across the bed, then a big soft bevel over everything.
   art_solid ${J({ action: 'edit', asset: 'mine', patch: DETAIL })}
   Face names (bed:top) come from the reply's faces. Stylized sizes: bevel 0.04-0.1, plank 0.25-0.4, groove 0.04-0.08; skip anything under 5 cm.
   Done when: check is clean and the clay sheet shows frame, rails and sleepers as soft chunky shapes.
5. Flat colours, soft gradients, light edge wear (no grime, no grain noise):
   art_surface ${J(SURFACE)}
   grass = the up-facing top of the mound; shade = a darker tone under overhangs (a soft gradient, not dirt); rims = light worn edges.
   Done when: maps base, orm and normal are written and skipped is empty (a skipped layer says why: fix its selector or widen it).
6. Look and fix, at most 4 rounds:
   art_look ${J({ action: 'check', asset: 'mine' })} (fix every item first), then art_look ${J({ action: 'turntable', asset: 'mine', mode: 'textured' })}, then for the 3 weakest regions art_look ${J({ action: 'sheet', asset: 'mine', mode: 'textured', close: { region: ['frame'] } })}
   Open every PNG. Per crop write: shape (chunky, clean?), edges (soft bevels?), colour (on palette, flat, no noise?), missing. Fix with art_solid edit or art_surface set (the same layer id patches it). Stop after round 4 or when the findings are empty.
7. Export for Unity: art_look ${J({ action: 'export', asset: 'mine', origin: 'base', lod: [0.5, 0.25] })}
   Done when: roundtrip is "same", problems is empty, nodes is 1. In Unity (glTFast, URP): keep the default axes (never forward "-Z"); use the game's toon/outline material on the base map; put a LODGroup over mine, mine_LOD1, mine_LOD2 and add a MeshCollider.
Common refusals: a feature centre off its face (move "at" by the stated amount, or name the face it lands on); a chamfer too big for an edge (clamp:true or a smaller chamfer); a failed union names the losing body (fix that body's outline or its overlap).`,
  },
};
