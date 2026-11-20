// Skills of the 3d profile (art_solid, art_surface, art_look). Served like SKILLS by art_help {skill}, the CLI and
// SKILL.md files, but kept out of SKILLS so the default art_help schema and prompt list keep their released text.
// Every call below follows the fixed beta-2 schemas (art_help {topic:"solid"|"surface"|"look"}).

const J = (o) => JSON.stringify(o);
const rect = (x0, y0, x1, y1) => ({ start: [x0, y0], segments: [{ to: [x1, y0] }, { to: [x1, y1] }, { to: [x0, y1] }], close: true });
const at = (x, y, z) => [{ rel: 'offset_from', point: [x, y, z], by: [0, 0] }];

const MOUND = { id: 'mound', kind: 'profile', params: { plane: 'left', outline: { start: [-2, 0], segments: [{ to: [4, 0] }, { to: [3.2, 2.6] }, { to: [1.5, 4] }, { to: [-1, 3.6] }], close: true }, width: 8, across: { chamfer: 0.4 } } };
const FRAME = { id: 'frame', kind: 'profile', params: { plane: 'front', outline: { start: [-1.3, 0], segments: [{ to: [-1.05, 0] }, { to: [-1.05, 2.4] }, { to: [1.05, 2.4] }, { to: [1.05, 0] }, { to: [1.3, 0] }, { to: [1.3, 2.7] }, { to: [-1.3, 2.7] }], close: true }, width: 0.3, centre: 2.1 } };
const CUTS = [
  { add: { id: 'adit', kind: 'opening', inputs: ['mound'], params: { face: 'front', outline: { rect: [1.8, 2.2] }, at: at(0, 1.1, 2) } } },
  { add: { id: 'bed', kind: 'profile', params: { plane: 'front', outline: rect(-0.9, 0, 0.9, 0.12), width: 7 } } },
  { add: { id: 'rail_l', kind: 'profile', params: { plane: 'front', outline: rect(-0.535, 0.12, -0.465, 0.22), width: 7 } } },
  { add: { id: 'rail_r', kind: 'profile', params: { plane: 'front', outline: rect(0.465, 0.12, 0.535, 0.22), width: 7 } } },
  { add: { id: 'all', kind: 'union', inputs: ['adit', 'frame', 'bed', 'rail_l', 'rail_r'], params: {} } },
];
const DETAIL = [
  { add: { id: 'sleepers', kind: 'pattern', inputs: ['all'], params: { on: 'bed:top', feature: { kind: 'pocket', outline: { rect: [1.8, 0.4] }, depth: 0.04 }, layout: { type: 'across', count: 12 } } } },
  { add: { id: 'fin', kind: 'finish', inputs: ['sleepers'], params: { clamp: true, rules: [{ chamfer: 0.02, edges: 'outer' }] } } },
];
const SURFACE = {
  action: 'set',
  asset: 'mine',
  unwrap: { density: 160 },
  bake: { occlusion: true, curvature: true },
  materials: { rock: { colour: '#6d6a66', roughness: 0.9, metallic: 0 }, timber: { colour: '#6b4a2e', roughness: 0.8, metallic: 0 }, iron: { colour: '#55575a', roughness: 0.5, metallic: 1 } },
  assign: [{ id: 'a_rock', material: 'rock', name: 'mound:*|adit:*|bed:*|sleepers:*' }, { id: 'a_wood', material: 'timber', name: 'frame:*' }, { id: 'a_iron', material: 'iron', name: 'rail_l:*|rail_r:*' }],
  layers: [
    { id: 'grain', kind: 'wood', on: { name: 'frame:*' }, wood: { species: 'oiled_dark', grain: { direction: [0, 1, 0] } } },
    { id: 'lines', kind: 'edges', edges: { convex: { width_mm: 8, strength: 0.5 }, concave: false } },
    { id: 'worn', kind: 'wear', wear: { strength: 0.3, scuffs: true, dust: true } },
    { id: 'dust', kind: 'fill', colour: '#4a4236', mask: { facing: { direction: [0, 1, 0], from_deg: 25, to_deg: 55, noise: { degrees: 12, scale_mm: 300 } } } },
  ],
};

export const SKILLS3D = {
  'polish-3d': {
    title: 'Polish a 3D asset into one textured mesh for Unity (art_solid, art_surface, art_look; 3d profile)',
    when: 'An old art_model asset or a brief (building, mine, machine, crate, prop) must become a polished, textured, single-mesh .glb for Unity (glTFast, URP). Needs the server started with --profile 3d (or default,3d).',
    desc: 'Rebuilds an old art_model asset or a brief as one polished, textured, single-mesh .glb for Unity glTFast / URP: block out, cuts and union, medium detail, materials, wear and bake, up to 4 look-and-check rounds, export. Use for hard-surface props and buildings with the 3d tool profile.',
    body: `Worked example: a mine entrance (rock mound, timber frame, rails) as ONE textured mesh. Metres, Y up, front +Z, ground y = 0. Each step is one call: copy it, change the numbers. All options: art_help {topic:"solid"|"surface"|"look"}.
1. Read. Old asset: art_model ${J({ action: 'info', name: 'mine' })} (or the brief). Write a parts ledger: part, size in metres, material, how it attaches. Mine: mound 8 x 4 x 6 m rock; adit 1.8 x 2.2 m; frame posts 0.25 m and lintel 2.6 m timber; two iron rails 1 m apart on a sleeper bed. Large form in geometry, fine detail by texture.
   Done when: every part has a size and a material.
2. Block out the main bodies only, at true size:
   art_solid ${J({ action: 'create', asset: 'mine', recipe: [MOUND, FRAME] })}
   then art_look ${J({ action: 'sheet', asset: 'mine', mode: 'clay' })} and open the PNG. Compare the silhouette with the old model's view or the brief. Fix by op id, never by re-creating: art_solid ${J({ action: 'edit', asset: 'mine', patch: [{ id: 'mound', params: { ...MOUND.params, width: 9 } }] })}
   Done when: bounds_m match the ledger within 10 % and the silhouette reads.
3. Cuts and one mesh: the adit through the mound, the rails on their bed, the union.
   art_solid ${J({ action: 'edit', asset: 'mine', patch: CUTS })}
   then art_solid ${J({ action: 'check', asset: 'mine' })}
   Done when: 0 refusals and bodies is 1 (one_mesh stays on by default).
4. Medium detail: sleepers as grooves across the bed, then a bevel finish over everything.
   art_solid ${J({ action: 'edit', asset: 'mine', patch: DETAIL })}
   Face names (bed:top) come from the reply's faces. Building sizes: bevel 0.01-0.03, plank 0.15-0.25, groove 0.01-0.04.
   Done when: check is clean and the clay sheet shows frame, rails and sleepers.
5. Materials, wood grain, edge lines, wear, dust, bake (fine detail lives here, not in geometry):
   art_surface ${J(SURFACE)}
   Done when: maps base, orm and normal are written and skipped is empty (a skipped layer says why: fix its selector or widen it).
6. Look and fix, at most 4 rounds:
   art_look ${J({ action: 'check', asset: 'mine' })} (fix every item first), then art_look ${J({ action: 'turntable', asset: 'mine', mode: 'textured' })}, then for the 3 weakest regions art_look ${J({ action: 'sheet', asset: 'mine', mode: 'textured', close: { region: ['frame'] } })}
   Open every PNG. Per crop write: shape, edges, missing, surface. Fix with art_solid edit or art_surface set (the same layer id patches it). Stop after round 4 or when the findings are empty.
7. Export for Unity: art_look ${J({ action: 'export', asset: 'mine', origin: 'base', lod: [0.5, 0.25] })}
   Done when: roundtrip is "same", problems is empty, nodes is 1. In Unity (glTFast, URP): keep the default axes (never forward "-Z"); put a LODGroup over mine, mine_LOD1, mine_LOD2 and add a MeshCollider.
Common refusals: a feature centre off its face (move "at" by the stated amount, or name the face it lands on); a chamfer too big for an edge (clamp:true or a smaller chamfer); a failed union names the losing body (fix that body's outline or its overlap).`,
  },
};
