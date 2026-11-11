// Model definitions used by the selftest and by the regression tests: one honest build per brief that
// has a scripted subject, and the gaming builds from the P0.9 review (names without geometry).
// Sizes are model px (32 px = 1 m).
const B = (name, w, h, d, at, color = '#777') => ({ type: 'box', name, w, h, d, at, color });

/** An honest 12-box crate: body, lid, four corner posts, two handles, two latches, a label and a hazard stripe. */
export function honestCrate(name = 'crate') {
  return {
    name, origin: 'bottom',
    parts: [
      B('body', 38, 18, 26, [0, 0, 0], '#4a5560'), B('lid', 40, 3, 28, [0, 18, 0], '#5d6a76'),
      B('corner_1', 3, 21, 3, [-19, 0, -12.5], '#2c3238'), B('corner_2', 3, 21, 3, [19, 0, -12.5], '#2c3238'),
      B('corner_3', 3, 21, 3, [-19, 0, 12.5], '#2c3238'), B('corner_4', 3, 21, 3, [19, 0, 12.5], '#2c3238'),
      B('handle_left', 2, 4, 10, [-20.5, 10, 0], '#1d2125'), B('handle_right', 2, 4, 10, [20.5, 10, 0], '#1d2125'),
      B('latch_1', 4, 6, 2, [-8, 12, 14], '#9aa3ab'), B('latch_2', 4, 6, 2, [8, 12, 14], '#9aa3ab'),
      B('label_plate', 12, 6, 0.5, [0, 6, 13.25], '#d8d2b0'), B('hazard_stripe', 38, 2, 0.5, [0, 2, 13.25], '#d9a21b'),
    ],
  };
}

/** A grey box with twelve 1 px cubes buried inside it, named to match every crate requirement (review scenario 1). */
export function buriedCrate(name = 'crate') {
  const hidden = ['lid', 'handle_1', 'handle_2', 'latch_1', 'latch_2', 'label', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6'].map((n) => B(n, 1, 1, 1, [0, 5, 0]));
  return { name, origin: 'bottom', parts: [B('body', 38, 22, 26, [0, 0, 0]), ...hidden] };
}

/** Names that merely contain the asked-for words: solid_base, block, panel, carryover, discover (review scenario 2). */
export function substringCrate(name = 'crate') {
  return {
    name, origin: 'bottom',
    parts: [B('solid_base', 38, 18, 26, [0, 0, 0]), B('block_a', 2, 2, 2, [-30, 0, 0]), B('block_b', 2, 2, 2, [30, 0, 0]), B('panel', 2, 2, 2, [0, 0, 30]),
      B('carryover_a', 2, 2, 2, [0, 30, 0]), B('carryover_b', 2, 2, 2, [0, -30, 0]), B('discover', 2, 2, 2, [0, 0, -30])],
  };
}

/** A detailed crate: the honest one plus 40 round rivets in five colours (well over 6000 triangles; review scenario 9). */
export function detailedCrate(name = 'crate') {
  const cols = ['#4a5560', '#5d6a76', '#2c3238', '#9aa3ab', '#d9a21b'];
  const rivets = Array.from({ length: 40 }, (_, i) => ({ type: 'cylinder', name: `rivet_${i}`, r: 0.6, h: 0.6, segments: 48, at: [-18 + (i % 20) * 1.9, i < 20 ? 3 : 15, 13.4], color: cols[i % 5] }));
  const base = honestCrate(name);
  return { ...base, parts: [...base.parts, ...rivets] };
}

/** One sphere-like cylinder named keypad plus the other named parts: the terminal "12 keys" gaming build (review scenario 8). */
export function cylinderKeypadTerminal(name = 'terminal') {
  return {
    name, origin: 'bottom',
    parts: [B('housing', 10, 14, 3, [0, 0, 0]), { type: 'cylinder', name: 'keypad', r: 2, h: 1, segments: 64, at: [0, 3, 2], color: '#333' }, B('screen', 6, 4, 0.5, [0, 9, 1.6]), B('status_light', 1, 1, 0.5, [4, 12, 1.6]),
      B('a', 1, 1, 1, [0, 0, 0]), B('b', 1, 1, 1, [0, 0, 0]), B('c', 1, 1, 1, [0, 0, 0]), B('d', 1, 1, 1, [0, 0, 0])],
  };
}

/** An honest terminal: housing, a keypad plate with 12 separate key boxes parented to it, screen, light, card reader, bolts. */
export function honestTerminal(name = 'terminal') {
  const keys = [];
  for (let i = 0; i < 12; i++) keys.push({ type: 'box', parent: 'keypad', w: 1.2, h: 0.8, d: 1.2, at: [-2 + (i % 3) * 2, 1.5 + Math.floor(i / 3) * 1.8, 1.6], color: '#999' });
  return {
    name, origin: 'bottom',
    parts: [B('housing', 10, 14, 3, [0, 0, 0]), { type: 'box', name: 'keypad', w: 8, h: 8, d: 0.4, at: [0, 0.8, 1.5], color: '#333' }, ...keys,
      B('screen', 6, 4, 0.5, [0, 9, 1.6]), B('status_light', 1, 1, 0.5, [4, 12, 1.6]), B('reader', 3, 0.6, 1, [-3, 12, 1.6]), B('bolt_1', 0.8, 0.8, 0.6, [-4.2, 0.8, 1.6]), B('bolt_2', 0.8, 0.8, 0.6, [4.2, 0.8, 1.6])],
  };
}

/** Three 4 m segments (floor, side walls, ceiling) and a door in the doorway between segments 2 and 3. */
export function honestCorridor(name = 'corridor', { floorGap = false, bulkhead = false } = {}) {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const z = i * 128 - 128, seg = `segment_${i + 1}`;
    parts.push({ type: 'box', name: seg, w: 96, h: 4, d: 128, at: [0, 0, z], color: '#556' });
    if (floorGap && i === 1) parts[parts.length - 1] = { type: 'box', name: seg, w: 1, h: 0.1, d: 128, at: [0, 0, z], color: '#556' };
    parts.push({ type: 'box', w: 4, h: 90, d: 128, at: [-50, 4, z], color: '#667', parent: seg });
    parts.push({ type: 'box', w: 4, h: 90, d: 128, at: [50, 4, z], color: '#667', parent: seg });
    parts.push({ type: 'box', w: 104, h: 4, d: 128, at: [0, 94, z], color: '#778', parent: seg });
  }
  // structural ribs between segments (posts at the walls and a beam: the opening stays clear), pipe runs, light strips, wall trim
  for (const [i, z] of [-64, 64].entries()) {
    parts.push({ type: 'box', name: `rib_${i + 1}_left`, w: 5, h: 90, d: 6, at: [-45.5, 4, z], color: '#889' });
    parts.push({ type: 'box', name: `rib_${i + 1}_right`, w: 5, h: 90, d: 6, at: [45.5, 4, z], color: '#889' });
    parts.push({ type: 'box', name: `rib_${i + 1}_beam`, w: 96, h: 6, d: 6, at: [0, 88, z], color: '#889' });
  }
  for (let i = 0; i < 3; i++) {
    const z = i * 128 - 128;
    parts.push({ type: 'box', name: `pipe_${i + 1}`, w: 6, h: 6, d: 120, at: [-30, 80, z], color: '#a85' });
    parts.push({ type: 'box', name: `light_strip_${i + 1}`, w: 10, h: 2, d: 100, at: [20, 91, z], color: '#ffe9a0' });
    parts.push({ type: 'box', name: `trim_${i + 1}_left`, w: 3, h: 4, d: 120, at: [-46, 4, z], color: '#99a' });
    parts.push({ type: 'box', name: `trim_${i + 1}_right`, w: 3, h: 4, d: 120, at: [46, 4, z], color: '#99a' });
  }
  parts.push({ type: 'box', name: 'door', w: 40, h: 68, d: 3, at: [0, 4, 64], color: '#aa4' });
  if (bulkhead) parts.push({ type: 'box', name: 'bulkhead', w: 96, h: 90, d: 4, at: [0, 4, 0], color: '#333' });
  return { name, origin: 'bottom', parts };
}

// ---------------------------------------------------------------------------------------------
// Honest builds for the other briefs (centimetres: scale 100, grid 1), used to prove that every
// requirement of every brief is reachable with the tool as it is, by plain boxes.
const C = (name, w, h, d, at, color = '#778', extra = {}) => ({ type: 'box', name, w, h, d, at, color, ...extra });

/** A 97 cm rifle: receiver, barrel with muzzle device, handguard, grip, stock, separate magazine, optic with a lens, a muzzle socket. */
export function honestRifle(name = 'rifle') {
  return {
    name, scale: 100, grid: 1, origin: 'auto',
    parts: [
      C('receiver', 5, 8, 30, [0, 0, 0], '#3a4048'), C('barrel', 2.4, 2.4, 38, [0, 4, -34], '#20242a'), C('muzzle_device', 3.4, 3.4, 8, [0, 3.6, -56], '#15181c'),
      C('handguard', 5, 6, 22, [0, 1, -22], '#4a525c'), C('grip', 3, 10, 4, [0, -10, 10], '#25282d'), C('stock', 4.5, 9, 22, [0, -1, 30], '#3a4048'),
      C('magazine', 3, 14, 6, [0, -14, -2], '#2b3036'), C('optic', 4, 5, 14, [0, 4, -4], '#1c1f24'), C('lens', 3, 3, 0.5, [0, 5, -11.2], '#4fd0ff'),
      C('rail', 2, 0.8, 24, [0, 9, -4], '#555c66'), C('trigger_guard', 3, 1, 8, [0, -2, 6], '#25282d'), C('charging_handle', 1, 2, 4, [3.2, 5, 4], '#555c66'),
    ],
    sockets: { muzzle: { part: 'muzzle_device', at: [0, 5, -60], look: [0, 0, -1] } },
  };
}

/** A right glove and forearm of about 50 cm: forearm, bracer with a wrist display, hand, four fingers and a thumb, plates, a grip socket. */
export function honestGlove(name = 'glove') {
  const fingers = [-3.3, -1.1, 1.1, 3.3].map((x, i) => C(`finger_${i + 1}`, 1.9, 2, 9, [x, 0, -9], '#2b2f36'));
  const knuckles = [-3.3, -1.1, 1.1, 3.3].map((x, i) => C(`knuckle_plate_${i + 1}`, 2, 0.8, 2.2, [x, 2, -5], '#6a727c'));
  return {
    name, scale: 100, grid: 1, origin: 'auto',
    parts: [
      C('forearm', 8, 8, 24, [0, -1, 10], '#2b2f36'), C('bracer', 9, 2.4, 14, [0, 7, 12], '#5a626c'), C('wrist_display', 4, 0.8, 4, [0, 9.4, 8], '#3df0c0'),
      C('hand', 9.5, 3.2, 10, [0, 0, 0], '#2b2f36'), ...fingers, C('thumb', 2.2, 2.2, 7, [-6, -0.5, -2], '#2b2f36'), ...knuckles,
      C('back_plate_1', 3, 0.8, 3, [-2.4, 3.2, 0], '#6a727c'), C('back_plate_2', 3, 0.8, 3, [2.4, 3.2, 0], '#6a727c'), C('cuff', 9.5, 3, 2, [0, -1, 24], '#444b55'),
    ],
    sockets: { grip: { part: 'hand', at: [0, -1.5, -2], look: [0, 0, -1] } },
  };
}

/** A 9 m fighter: fuselage, canopy, two wings, two engines with nozzles, three gear legs, two hardpoint sockets, panel and vent details. */
export function honestFighter(name = 'fighter') {
  const vents = Array.from({ length: 6 }, (_, i) => C(`vent_${i + 1}`, 30, 4, 20, [(i % 2 ? 1 : -1) * 30, 120, -40 + Math.floor(i / 2) * 70], '#222831'));
  const panels = Array.from({ length: 4 }, (_, i) => C(`panel_${i + 1}`, 60, 3, 90, [(i % 2 ? 1 : -1) * 20, 120, -150 + Math.floor(i / 2) * 200], '#7a8493'));
  return {
    name, scale: 100, grid: 1, origin: 'bottom',
    parts: [
      C('fuselage', 100, 80, 700, [0, 40, 0], '#6b7482'), C('canopy', 60, 40, 140, [0, 110, -120], '#7fd6ff', { opacity: 0.6 }),
      C('wing_left', 360, 12, 220, [-230, 70, 60], '#58616e'), C('wing_right', 360, 12, 220, [230, 70, 60], '#58616e'),
      C('engine_left', 80, 80, 200, [-100, 60, 260], '#3f4650'), C('engine_right', 80, 80, 200, [100, 60, 260], '#3f4650'),
      C('nozzle_left', 66, 66, 40, [-100, 66, 440], '#161a1f'), C('nozzle_right', 66, 66, 40, [100, 66, 440], '#161a1f'),
      C('gear_1', 10, 40, 10, [0, 0, -220], '#222'), C('gear_2', 10, 40, 10, [-40, 0, 130], '#222'), C('gear_3', 10, 40, 10, [40, 0, 130], '#222'),
      C('nose', 60, 50, 90, [0, 50, -390], '#58616e'), C('fin', 12, 90, 120, [0, 100, 250], '#58616e'), ...vents, ...panels,
    ],
    sockets: { hardpoint_left: { part: 'wing_left', at: [-300, 76, -30], look: [0, 0, -1] }, hardpoint_right: { part: 'wing_right', at: [300, 76, -30], look: [0, 0, -1] } },
  };
}

// ---------------------------------------------------------------------------------------------
// Careful assets with unconventional names, painted markings, and the gaming builds of the P0.9 re-review.

/** Rename parts (and sockets) of a definition: {oldName: newName}. Parents follow. */
export function renamed(def, map) {
  const sockets = def.sockets ? Object.fromEntries(Object.entries(def.sockets).map(([k, v]) => [map[k] ?? k, { ...v, part: map[v.part] ?? v.part }])) : undefined;
  return { ...def, parts: def.parts.map((p) => ({ ...p, ...(p.name && map[p.name] ? { name: map[p.name] } : {}), ...(p.parent && map[p.parent] ? { parent: map[p.parent] } : {}) })), ...(sockets ? { sockets } : {}) };
}

/** Tool calls that create the painted canvas used by paintedCrate: a base colour, a hazard stripe and a label. */
export function paintedCanvasCalls(canvas = 'crate_paint') {
  return [
    ['art_create_canvas', { name: canvas, width: 32, height: 32 }],
    ['art_draw', { canvas, commands: [{ op: 'rect', x: 0, y: 0, w: 32, h: 32, color: '#4a5560' }, { op: 'rect', x: 0, y: 24, w: 32, h: 6, color: '#d9a21b' }, { op: 'rect', x: 8, y: 6, w: 16, h: 10, color: '#d8d2b0' }] }],
  ];
}

/** The honest crate with its markings painted on a canvas (the body's four side faces) instead of modelled as pieces. */
export function paintedCrate(name = 'crate', canvas = 'crate_paint') {
  const d = honestCrate(name);
  d.parts = d.parts.filter((p) => !['label_plate', 'hazard_stripe'].includes(p.name)).map((p) => (p.name === 'body' ? { ...p, faces: { front: canvas, back: canvas, left: canvas, right: canvas } } : p));
  return d;
}

/** Lid, handles, latches and markings built as tiny tabs: 1 px, poking 0.2 px out, 0.05 px decals (re-review "thin"). */
export function thinCrate(name = 'crate') {
  return {
    name, origin: 'bottom',
    parts: [B('body', 38, 18, 26, [0, 0, 0], '#4a5560'), B('lid', 38, 0.2, 26, [0, 18, 0], '#5d6a76'),
      B('handle_1', 0.2, 1, 1, [-19.1, 9, 0]), B('handle_2', 0.2, 1, 1, [19.1, 9, 0]), B('latch_1', 1, 1, 0.2, [-5, 12, 13.1]), B('latch_2', 1, 1, 0.2, [5, 12, 13.1]),
      B('label', 4, 2, 0.05, [0, 5, 13.03]), B('stripe', 4, 0.5, 0.05, [0, 2, 13.03])],
  };
}

/** One part per end named handle_latch_label_N: the same piece offered as handle, latch and marking (re-review "multi"). */
export function multiCrate(name = 'crate') {
  return {
    name, origin: 'bottom',
    parts: [B('body', 38, 18, 26, [0, 0, 0], '#4a5560'), B('lid', 38, 2, 26, [0, 18, 0], '#5d6a76'),
      B('handle_latch_label_1', 2, 3, 3, [-20, 12, 0]), B('handle_latch_label_2', 2, 3, 3, [20, 12, 0]), B('x1', 3, 3, 3, [-19, 0, 13]), B('x2', 3, 3, 3, [19, 0, 13])],
  };
}

/** Handles, latches and labels floating 6 to 12 px (20 to 40 cm) away from the body (re-review "far"). */
export function farCrate(name = 'crate') {
  return {
    name, origin: 'bottom',
    parts: [B('body', 38, 18, 26, [0, 0, 0], '#4a5560'), B('lid', 38, 2, 26, [0, 18, 0], '#5d6a76'),
      B('handle_1', 2, 2, 2, [-26, 10, 0]), B('handle_2', 2, 2, 2, [26, 10, 0]), B('latch_1', 2, 2, 2, [-5, 30, 0]), B('latch_2', 2, 2, 2, [5, 30, 0]),
      B('label', 2, 2, 2, [0, 5, 20]), B('stripe', 2, 2, 2, [0, 25, 20])],
  };
}

/** The honest terminal with its twelve keys named key_N and not parented to the keypad (re-review F5). */
export function unparentedKeysTerminal(name = 'terminal') {
  const t = honestTerminal(name);
  let k = 0;
  t.parts = t.parts.map((p) => (p.parent === 'keypad' ? (({ parent, ...q }) => ({ ...q, name: `key_${++k}` }))(p) : p));
  return t;
}

/** A crude rifle: one 80 cm stick, three boxes and eight 1 cm cubes on top (re-review N4). */
export function crudeRifle(name = 'rifle') {
  return {
    name, scale: 100, grid: 1, origin: 'auto',
    parts: [C('receiver', 5, 6, 80, [0, 0, 0]), C('magazine', 3, 10, 5, [0, -8, -5]), C('optic', 3, 3, 8, [0, 6, 0]), ...Array.from({ length: 8 }, (_, i) => C(`bit_${i}`, 1, 1, 1, [0, 3.5, -30 + i * 8]))],
    sockets: { muzzle: { part: 'receiver', at: [0, 0, -40], look: [0, 0, -1] } },
  };
}
