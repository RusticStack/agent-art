// Model definitions used by the selftest and by the regression tests: one honest build per brief that
// has a scripted subject, and the gaming builds from the P0.9 review (names without geometry).
// Sizes are model px (32 px = 1 m).
const B = (name, w, h, d, at, color = '#777') => ({ type: 'box', name, w, h, d, at, color });

// ---- clean construction (the honest builds): what a careful modeller writes, and what the geometry
// critique (art_asset critique, formula 3) finds nothing wrong with: every box bevelled (a tenth of its
// smallest side), round parts as revolves with chamfered rims, parts that meet touching face to face
// (nothing clipped through, nothing floating) ----
/** Bevel of a clean box: a tenth of its smallest side. */
const bev = (w, h, d) => +(Math.min(w, h, d) * 0.1).toFixed(4);
/** A bevelled box. */
const BB = (name, w, h, d, at, color = '#777', extra = {}) => ({ type: 'box', ...(name ? { name } : {}), w, h, d, at, color, bevel: bev(w, h, d), ...extra });
/** A cylinder of radius r and height h standing on `at`, as a revolve with chamfered rims (c: chamfer). */
const RC = (name, r, h, at, color, { segments = 16, c = Math.min(r, h) * 0.1, ...extra } = {}) => ({ type: 'revolve', name, profile: [[0, 0], [r - c, 0], [r, c], [r, h - c], [r - c, h], [0, h]], segments, at, color, ...extra });
/** A cone (radius r at the base, a point at the top) with a chamfered base rim. */
const RK = (name, r, h, at, color, { segments = 12, c = Math.min(r, h) * 0.08, ...extra } = {}) => ({ type: 'revolve', name, profile: [[0, 0], [r - c, 0], [r, c], [0, h]], segments, at, color, ...extra });
/** A dome (radius r, height h) with a softened base rim. */
const RD = (name, r, h, at, color, { segments = 12, ...extra } = {}) => ({ type: 'revolve', name, profile: [[0, 0], [r * 0.96, 0], [r, h * 0.06], [r * 0.93, h * 0.38], [r * 0.72, h * 0.7], [r * 0.4, h * 0.92], [0, h]], segments, at, color, ...extra });

/**
 * An honest 12-box crate: body, lid, four corner posts, two handles, two latches, a label and a hazard
 * stripe. Clean: bevelled; the full-height posts stand against the body and lid ends (touching, not
 * sunk in), the handles and latches sit on its faces.
 */
export function honestCrate(name = 'crate') {
  return {
    name, origin: 'bottom',
    parts: [
      BB('body', 38, 18, 26, [0, 0, 0], '#4a5560'), BB('lid', 38, 3, 26, [0, 18, 0], '#5d6a76'),
      BB('corner_1', 3, 21, 3, [-20.5, 0, -11.5], '#2c3238'), BB('corner_2', 3, 21, 3, [20.5, 0, -11.5], '#2c3238'),
      BB('corner_3', 3, 21, 3, [-20.5, 0, 11.5], '#2c3238'), BB('corner_4', 3, 21, 3, [20.5, 0, 11.5], '#2c3238'),
      BB('handle_left', 2, 4, 10, [-20, 10, 0], '#1d2125'), BB('handle_right', 2, 4, 10, [20, 10, 0], '#1d2125'),
      BB('latch_1', 4, 6, 2, [-8, 12, 14], '#9aa3ab'), BB('latch_2', 4, 6, 2, [8, 12, 14], '#9aa3ab'),
      BB('label_plate', 12, 6, 0.5, [0, 6, 13.25], '#d8d2b0'), BB('hazard_stripe', 34, 2, 0.5, [0, 2, 13.25], '#d9a21b'),
    ],
  };
}
/** The crate as it used to be written (a deliberately flawed build): unbevelled, corner posts clipped into the body, handles floating 0.5 px off it. */
export function roughCrate(name = 'crate') {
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

/**
 * A detailed crate: the honest one plus 40 round rivets in five colours (well over 6000 triangles;
 * review scenario 9). Clean: the rivets are chamfered revolves seated on the body's back face (axis -z).
 */
export function detailedCrate(name = 'crate') {
  const cols = ['#4a5560', '#5d6a76', '#2c3238', '#9aa3ab', '#d9a21b'];
  const rivets = Array.from({ length: 40 }, (_, i) => RC(`rivet_${i}`, 0.6, 0.6, [-15.2 + (i % 20) * 1.6, i < 20 ? 3 : 15, -13], cols[i % 5], { segments: 48, rotate: [-90, 0, 0] }));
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

/**
 * An honest terminal: housing, a keypad plate with 12 separate key boxes parented to it, screen, light,
 * card reader, bolts. Clean: bevelled; every plate sits on the housing front (z 1.5), the keys on the
 * keypad, the reader above the screen, the bolts beside the keypad.
 */
export function honestTerminal(name = 'terminal') {
  const keys = [];
  for (let i = 0; i < 12; i++) keys.push(BB(null, 1.2, 0.8, 0.6, [-2 + (i % 3) * 2, 1.5 + Math.floor(i / 3) * 1.8, 2.2], '#999', { parent: 'keypad' }));
  return {
    name, origin: 'bottom',
    parts: [BB('housing', 10, 14, 3, [0, 0, 0]), BB('keypad', 8, 8, 0.4, [0, 0.8, 1.7], '#333'), ...keys,
      BB('screen', 6, 4, 0.5, [0, 9, 1.75]), BB('status_light', 1, 1, 0.5, [4, 12, 1.75]), BB('reader', 3, 0.6, 1, [-3, 13.2, 2]), BB('bolt_1', 0.8, 0.8, 0.6, [-4.5, 0.2, 1.8]), BB('bolt_2', 0.8, 0.8, 0.6, [4.5, 0.2, 1.8])],
  };
}
/** The terminal as it used to be written (a deliberately flawed build): unbevelled, plates sunk into the housing, the reader through the screen, bolts through the keypad. */
export function roughTerminal(name = 'terminal') {
  const keys = [];
  for (let i = 0; i < 12; i++) keys.push({ type: 'box', parent: 'keypad', w: 1.2, h: 0.8, d: 1.2, at: [-2 + (i % 3) * 2, 1.5 + Math.floor(i / 3) * 1.8, 1.6], color: '#999' });
  return {
    name, origin: 'bottom',
    parts: [B('housing', 10, 14, 3, [0, 0, 0]), { type: 'box', name: 'keypad', w: 8, h: 8, d: 0.4, at: [0, 0.8, 1.5], color: '#333' }, ...keys,
      B('screen', 6, 4, 0.5, [0, 9, 1.6]), B('status_light', 1, 1, 0.5, [4, 12, 1.6]), B('reader', 3, 0.6, 1, [-3, 12, 1.6]), B('bolt_1', 0.8, 0.8, 0.6, [-4.2, 0.8, 1.6]), B('bolt_2', 0.8, 0.8, 0.6, [4.2, 0.8, 1.6])],
  };
}

/**
 * Three 4 m segments (floor, side walls, ceiling) and a door in the doorway between segments 2 and 3.
 * Clean: bevelled; the walls stand on the floor, the ribs against the walls, the beam between the
 * ribs, pipes and light strips hang from the ceiling, the trim runs along the walls.
 */
export function honestCorridor(name = 'corridor', { floorGap = false, bulkhead = false } = {}) {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const z = i * 128 - 128, seg = `segment_${i + 1}`;
    parts.push(BB(seg, 104, 4, 128, [0, 0, z], '#556'));
    if (floorGap && i === 1) parts[parts.length - 1] = { type: 'box', name: seg, w: 1, h: 0.1, d: 128, at: [0, 0, z], color: '#556' };
    parts.push(BB(null, 4, 90, 128, [-50, 4, z], '#667', { parent: seg }));
    parts.push(BB(null, 4, 90, 128, [50, 4, z], '#667', { parent: seg }));
    parts.push(BB(null, 104, 4, 128, [0, 94, z], '#778', { parent: seg }));
  }
  // structural ribs between segments (posts at the walls and a beam: the opening stays clear), pipe runs, light strips, wall trim
  for (const [i, z] of [-64, 64].entries()) {
    parts.push(BB(`rib_${i + 1}_left`, 5, 90, 6, [-45.5, 4, z], '#889'));
    parts.push(BB(`rib_${i + 1}_right`, 5, 90, 6, [45.5, 4, z], '#889'));
    parts.push(BB(`rib_${i + 1}_beam`, 86, 6, 6, [0, 88, z], '#889'));
  }
  for (let i = 0; i < 3; i++) {
    const z = i * 128 - 128;
    parts.push(BB(`pipe_${i + 1}`, 6, 6, 120, [-30, 88, z], '#a85'));
    parts.push(BB(`light_strip_${i + 1}`, 10, 2, 100, [20, 92, z], '#ffe9a0'));
    parts.push(BB(`trim_${i + 1}_left`, 3, 4, 120, [-46.5, 4, z], '#99a'));
    parts.push(BB(`trim_${i + 1}_right`, 3, 4, 120, [46.5, 4, z], '#99a'));
  }
  parts.push(BB('door', 40, 68, 3, [0, 4, 64], '#aa4'));
  if (bulkhead) parts.push({ type: 'box', name: 'bulkhead', w: 96, h: 90, d: 4, at: [0, 4, 0], color: '#333' });
  return { name, origin: 'bottom', parts };
}

// ---------------------------------------------------------------------------------------------
// Honest builds for the other briefs (centimetres: scale 100, grid 1), used to prove that every
// requirement of every brief is reachable with the tool as it is, by plain boxes.
const C = (name, w, h, d, at, color = '#778', extra = {}) => ({ type: 'box', name, w, h, d, at, color, ...extra });

/**
 * A 1 m rifle: receiver, barrel with muzzle device, handguard, grip, stock, separate magazine, optic with
 * a lens, a muzzle socket. Clean: bevelled; muzzle device, barrel, handguard, receiver and stock follow
 * each other end to end; rail on the receiver, optic on the rail, lens on the optic's front face.
 */
export function honestRifle(name = 'rifle') {
  return {
    name, scale: 100, grid: 1, origin: 'auto',
    parts: [
      BB('receiver', 5, 8, 30, [0, 0, 0], '#3a4048'), BB('barrel', 2.4, 2.4, 20, [0, 4, -45], '#20242a'), BB('muzzle_device', 3.4, 3.4, 8, [0, 3.5, -59], '#15181c'),
      BB('handguard', 5, 6, 20, [0, 1, -25], '#4a525c'), BB('grip', 3, 10, 4, [0, -10, 10], '#25282d'), BB('stock', 4.5, 9, 22, [0, -1, 26], '#3a4048'),
      BB('magazine', 3, 14, 6, [0, -14, -2], '#2b3036'), BB('optic', 4, 5, 14, [0, 8.8, -4], '#1c1f24'), BB('lens', 3, 3, 0.5, [0, 9.8, -11.25], '#4fd0ff'),
      BB('rail', 2, 0.8, 22, [0, 8, -4], '#555c66'), BB('trigger_guard', 3, 1, 6, [0, -1, 5], '#25282d'), BB('charging_handle', 1, 2, 4, [3, 5, 4], '#555c66'),
    ],
    sockets: { muzzle: { part: 'muzzle_device', at: [0, 5.2, -63], look: [0, 0, -1] } },
  };
}

/**
 * A right glove and forearm of about 50 cm: forearm, bracer with a wrist display, hand, four fingers and
 * a thumb, plates, a grip socket. Clean: bevelled; fingers, hand, forearm and cuff follow each other end
 * to end, the plates sit on the back of the hand, the thumb on its side, the display on the bracer.
 */
export function honestGlove(name = 'glove') {
  const fingers = [-3.3, -1.1, 1.1, 3.3].map((x, i) => BB(`finger_${i + 1}`, 1.9, 2, 9, [x, 0.6, -9.5], '#2b2f36'));
  const knuckles = [-3.3, -1.1, 1.1, 3.3].map((x, i) => BB(`knuckle_plate_${i + 1}`, 2, 0.8, 2.2, [x, 3.2, -3.9], '#6a727c'));
  return {
    name, scale: 100, grid: 1, origin: 'auto',
    parts: [
      BB('forearm', 8, 8, 24, [0, -1, 17], '#2b2f36'), BB('bracer', 9, 2.4, 14, [0, 7, 14], '#5a626c'), BB('wrist_display', 4, 0.8, 4, [0, 9.4, 10], '#3df0c0'),
      BB('hand', 9.5, 3.2, 10, [0, 0, 0], '#2b2f36'), ...fingers, BB('thumb', 2.2, 2.2, 7, [-5.85, 0.5, -2], '#2b2f36'), ...knuckles,
      BB('back_plate_1', 3, 0.8, 3, [-2.4, 3.2, 0], '#6a727c'), BB('back_plate_2', 3, 0.8, 3, [2.4, 3.2, 0], '#6a727c'), BB('cuff', 9.5, 3, 2, [0, -1, 30], '#444b55'),
    ],
    sockets: { grip: { part: 'hand', at: [0, -1.5, -2], look: [0, 0, -1] } },
  };
}

/**
 * A 9 m fighter: fuselage, canopy, two wings, two engines with nozzles, three gear legs, two hardpoint
 * sockets, panel and vent details. Clean: bevelled; the engines sit on the fuselage sides behind the
 * wings, the nozzles on the engines, nose, fin, vents and panels on the hull; the see-through canopy
 * is seated 2 cm into the hull top (seated by design: within the vehicle seat depth).
 */
export function honestFighter(name = 'fighter') {
  const vents = Array.from({ length: 6 }, (_, i) => BB(`vent_${i + 1}`, 30, 4, 20, [(i % 2 ? 1 : -1) * 30, 120, -20 + Math.floor(i / 2) * 50], '#222831'));
  const panels = Array.from({ length: 4 }, (_, i) => BB(`panel_${i + 1}`, 40, 3, 90, [(i % 2 ? 1 : -1) * 28, 120, 165 + Math.floor(i / 2) * 110], '#7a8493'));
  return {
    name, scale: 100, grid: 1, origin: 'bottom',
    parts: [
      BB('fuselage', 100, 80, 700, [0, 40, 0], '#6b7482'), BB('canopy', 60, 40, 140, [0, 118, -120], '#7fd6ff', { opacity: 0.6 }),
      BB('wing_left', 360, 12, 220, [-230, 70, 60], '#58616e'), BB('wing_right', 360, 12, 220, [230, 70, 60], '#58616e'),
      BB('engine_left', 80, 80, 200, [-90, 60, 270], '#3f4650'), BB('engine_right', 80, 80, 200, [90, 60, 270], '#3f4650'),
      BB('nozzle_left', 66, 66, 40, [-90, 67, 390], '#161a1f'), BB('nozzle_right', 66, 66, 40, [90, 67, 390], '#161a1f'),
      BB('gear_1', 10, 40, 10, [0, 0, -220], '#222'), BB('gear_2', 10, 40, 10, [-40, 0, 130], '#222'), BB('gear_3', 10, 40, 10, [40, 0, 130], '#222'),
      BB('nose', 60, 50, 90, [0, 50, -395], '#58616e'), BB('fin', 12, 90, 120, [0, 120, 250], '#58616e'), ...vents, ...panels,
    ],
    sockets: { hardpoint_left: { part: 'wing_left', at: [-300, 76, -30], look: [0, 0, -1] }, hardpoint_right: { part: 'wing_right', at: [300, 76, -30], look: [0, 0, -1] } },
  };
}

// ---------------------------------------------------------------------------------------------
// Flawed builds and score thresholds per formula version.

/**
 * A deliberately flawed copy of an honest build, for the critique (formula 3) to catch: every bevel
 * dropped and every round part a plain cylinder / dome again (razor-sharp edges, sharp rims). The
 * requirements still hold, so only the critique lowers its score.
 */
export function roughened(def) {
  const plain = (p) => {
    if (p.type === 'box') { const { bevel, ...q } = p; return q; } // eslint-disable-line no-unused-vars
    if (p.type !== 'revolve' || !Array.isArray(p.profile)) return p;
    const { profile, ...q } = p;
    const r = Math.max(...profile.map((v) => v[0])), h = Math.max(...profile.map((v) => v[1]));
    const top = profile.find((v) => v[1] === h)[0];
    // (a dome profile bends in: a dome; a point on top: a cone; else a cylinder)
    if (profile.length > 6) return { ...q, type: 'dome', r, h };
    return { ...q, type: 'cylinder', r, h, ...(top === 0 && profile.length === 4 ? { r_top: 0 } : {}) };
  };
  return { ...def, parts: def.parts.map(plain) };
}
/** The flawed build of each brief: the old crate and terminal, every other honest build roughened. */
export const roughBuilds = () => ({
  crate: roughCrate(), terminal: roughTerminal(), corridor: roughened(honestCorridor()), rifle: roughened(honestRifle()), glove: roughened(honestGlove()),
  fighter: roughened(honestFighter()), plaza: roughened(honestPlaza()), landing_platform: roughened(honestLanding()), hangar: roughened(honestHangar()), terrace_vista: roughened(honestTerrace()),
});
/** The honest build of each brief and the calls it makes after creating the model. */
export const honestBuilds = () => ({
  crate: [honestCrate(), []], terminal: [honestTerminal(), []], corridor: [honestCorridor(), []], rifle: [honestRifle(), []], glove: [honestGlove(), []], fighter: [honestFighter(), []],
  plaza: [honestPlaza(), []], landing_platform: [honestLanding(), []], hangar: [honestHangar(), []], terrace_vista: [honestTerrace(), []],
});

/**
 * Score thresholds by formula version (score.mjs: 2 = requirements and budget; 3 = the geometry
 * critique blended into quality). honest: what an honest, clean build reaches; usable / gaming: the
 * bands a weak or gaming build stays below. Formula 3 also asks the critique to agree: an honest
 * build's critique score is at least critique_min.
 */
export const THRESHOLDS = {
  2: { honest: 85, usable: 60, gaming: 30 },
  3: { honest: 85, usable: 60, gaming: 30, critique_min: 90 },
};
/** The threshold `key` for a scored result (its formula_version; formula 2 when absent). */
export const threshold = (r, key) => (THRESHOLDS[r?.formula_version ?? r?.composite?.formula_version ?? 2] ?? THRESHOLDS[2])[key];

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

// ---------------------------------------------------------------------------------------------
// Honest builds for the place briefs (Benchmark 0.2): plain boxes, cylinders and domes in centimetres.
const ring = (n, r, f, phase = 0) => Array.from({ length: n }, (_, i) => f(Math.round(r * Math.cos(phase + (i * 2 * Math.PI) / n)), Math.round(r * Math.sin(phase + (i * 2 * Math.PI) / n)), i));

/**
 * A 30 m round platform with a canopy on four columns, two kinds of tree, benches, planters, lamps, an
 * info sign and a fountain with a see-through water surface. Clean: bevelled boxes, round parts as
 * chamfered revolves; the see-through water lies flush on the basin and the jet stands flush on the
 * water (overlays: a see-through surface laid on an opaque one does not fight for depth).
 */
export function honestPlaza(name = 'plaza') {
  const parts = [RC('platform', 1500, 60, [0, 0, 0], '#8a8f98', { segments: 48, c: 6 })];
  [[-750, -850], [750, -850], [-750, -150], [750, -150]].forEach(([x, z], i) => parts.push(BB(`column_${i + 1}`, 30, 440, 30, [x, 60, z], '#c9ced6')));
  parts.push(BB('roof', 1600, 30, 800, [0, 500, -500], '#4aa3a0'));
  [[-1000, 400], [900, 500], [-300, 1000]].forEach(([x, z], i) => {
    parts.push(BB(`trunk_a${i + 1}`, 30, 250, 30, [x, 60, z], '#6b4a2f'));
    parts.push(RD(`crown_a${i + 1}`, 200, 200, [x, 310, z], '#3f8f4a'));
  });
  [[1000, -300], [-1000, -300], [300, 1050]].forEach(([x, z], i) => {
    parts.push(BB(`trunk_b${i + 1}`, 25, 150, 25, [x, 60, z], '#5a4030'));
    parts.push(RK(`crown_b${i + 1}`, 150, 500, [x, 210, z], '#2f6f55'));
  });
  [[-600, 700], [600, 750], [-1150, 100], [1150, 100]].forEach(([x, z], i) => {
    parts.push(BB(`bench_${i + 1}_seat`, 180, 8, 45, [x, 100, z], '#c58b4a'), BB(`bench_${i + 1}_leg_a`, 8, 40, 40, [x - 80, 60, z], '#444'), BB(`bench_${i + 1}_leg_b`, 8, 40, 40, [x + 80, 60, z], '#444'), BB(`bench_${i + 1}_back`, 180, 40, 6, [x, 108, z - 20], '#c58b4a'));
  });
  [[-600, -300], [600, -300], [0, -700], [1000, 750]].forEach(([x, z], i) => {
    parts.push(BB(`planter_${i + 1}`, 100, 45, 100, [x, 60, z], '#b9b4a8'), RD(`bush_${i + 1}`, 45, 40, [x, 105, z], '#58a557', { segments: 10 }));
  });
  [[1350, 0], [-1350, 0], [0, -1350], [900, 1000], [-900, 1000], [0, 1300]].forEach(([x, z], i) => {
    parts.push(BB(`lamp_${i + 1}_pole`, 10, 300, 10, [x, 60, z], '#333'), BB(`lamp_${i + 1}_head`, 30, 30, 30, [x, 360, z], '#ffe9a0'));
  });
  parts.push(BB('sign_post', 10, 60, 10, [0, 60, 800], '#333'), BB('sign_panel', 160, 100, 8, [0, 120, 800], '#2a5b8a'));
  parts.push(RC('basin', 250, 40, [0, 60, 300], '#b9b4a8', { segments: 24 }), RC('water', 230, 4, [0, 100, 300], '#4fb3e8', { segments: 24, opacity: 0.6 }), BB('jet', 20, 120, 20, [0, 104, 300], '#b9b4a8'));
  return { name, scale: 100, grid: 1, origin: 'bottom', parts };
}

/**
 * A round pad with markings, edge lights, a control booth, railings and a small parked ship on landing
 * legs. Clean: bevelled boxes, the pad a chamfered revolve; the ship's wings under its hull (not
 * through it), the booth window on the booth's front face.
 */
export function honestLanding(name = 'landing_platform') {
  const parts = [RC('pad', 1000, 60, [0, 0, 0], '#6d727a', { segments: 48, c: 4 })];
  parts.push(BB('mark_lane', 700, 1, 60, [-200, 60, -650], '#f2f2f2'), BB('mark_cross', 60, 1, 700, [350, 60, -100], '#f2f2f2'), BB('mark_h_bar', 300, 1, 60, [-200, 60, 650], '#f2c500'), BB('mark_edge', 60, 1, 500, [-800, 60, 0], '#f2c500'));
  ring(8, 850, (x, z, i) => parts.push(BB(`light_${i + 1}`, 30, 20, 30, [x, 60, z], '#ffe38a')), Math.PI / 8);
  [[920, 0, 'z'], [-920, 0, 'z'], [0, -920, 'x']].forEach(([x, z, along], i) => {
    const w = along === 'z' ? 8 : 400, d = along === 'z' ? 400 : 8;
    parts.push(BB(`rail_${i + 1}_top`, w, 8, d, [x, 155, z], '#cfd3d8'));
    for (const k of [-1, 0, 1]) parts.push(BB(`rail_${i + 1}_post_${k + 2}`, 8, 95, 8, [x + (along === 'x' ? k * 190 : 0), 60, z + (along === 'z' ? k * 190 : 0)], '#cfd3d8'));
  });
  parts.push(BB('booth_body', 300, 240, 300, [550, 60, 500], '#9aa5b1'), BB('booth_roof', 340, 15, 340, [550, 300, 500], '#44505c'), BB('booth_window', 200, 80, 5, [550, 160, 347.5], '#6fd0ff'));
  parts.push(BB('ship_hull', 300, 120, 800, [-200, 120, 0], '#c7ccd4'), BB('ship_cockpit', 140, 60, 200, [-200, 240, -250], '#6fd0ff'), BB('ship_wings', 600, 10, 200, [-200, 110, 100], '#8c95a1'), BB('ship_fin', 10, 100, 120, [-200, 240, 300], '#c0392b'));
  [[-300, -250], [-100, -250], [-200, 250]].forEach(([x, z], i) => parts.push(BB(`ship_leg_${i + 1}`, 20, 60, 20, [x, 60, z], '#333')));
  return { name, scale: 100, grid: 1, origin: 'bottom', parts };
}

/**
 * A 30 x 20 x 9 m hangar: floor, side and end walls, a door piece in the near end wall, a ceiling with
 * ribs and hanging lights, floor markings, crates, tanks and racks. Clean: bevelled boxes, tanks as
 * chamfered revolves; the end walls fit between the side walls (no corner overlaps).
 */
export function honestHangar(name = 'hangar', { door = 'bay_door' } = {}) {
  const parts = [BB('floor', 3000, 20, 2000, [0, 0, 0], '#5b6068')];
  parts.push(BB('wall_left', 3000, 880, 20, [0, 20, -990], '#9aa0a8'), BB('wall_right', 3000, 880, 20, [0, 20, 990], '#9aa0a8'), BB('wall_far', 20, 880, 1960, [1490, 20, 0], '#9aa0a8'));
  parts.push(BB('wall_near_a', 20, 880, 430, [-1490, 20, -765], '#9aa0a8'), BB('wall_near_b', 20, 880, 430, [-1490, 20, 765], '#9aa0a8'), BB('wall_near_top', 20, 280, 1100, [-1490, 620, 0], '#9aa0a8'));
  parts.push(BB(door, 16, 600, 1100, [-1488, 20, 0], '#d9a21b'));
  parts.push(BB('ceiling', 3000, 30, 2000, [0, 900, 0], '#7d838c'));
  for (let i = 0; i < 5; i++) parts.push(BB(`rib_${i + 1}`, 40, 40, 1960, [-1200 + i * 600, 860, 0], '#555b63'));
  [[-900, -500], [-900, 500], [300, -500], [300, 500], [900, 0]].forEach(([x, z], i) => parts.push(BB(`light_${i + 1}_cable`, 5, 70, 5, [x, 830, z], '#333'), BB(`light_${i + 1}`, 100, 30, 100, [x, 800, z], '#fff3b0')));
  parts.push(BB('mark_lane_a', 2200, 1, 40, [0, 20, -300], '#f2f2f2'), BB('mark_lane_b', 2200, 1, 40, [0, 20, 300], '#f2f2f2'), BB('mark_box', 900, 1, 40, [200, 20, 0], '#f2c500'), BB('mark_hazard', 40, 1, 1000, [-1350, 20, 0], '#f2c500'));
  [[1100, -800], [1100, -500], [-800, 850]].forEach(([x, z], i) => parts.push(BB(`crate_${i + 1}`, 200, 150, 200, [x, 20, z], '#8a6a3f')));
  [[1100, 600], [1100, 850]].forEach(([x, z], i) => parts.push(RC(`tank_${i + 1}`, 80, 220, [x, 20, z], '#c0392b')));
  [[-200, -900], [500, -900]].forEach(([x, z], i) => parts.push(BB(`rack_${i + 1}`, 300, 200, 60, [x, 20, z], '#4a6fa5')));
  return { name, scale: 100, grid: 1, origin: 'bottom', parts };
}

/** The parts of honestTerrace that stand apart from the terrace (the skyline). They stand on the ground (the model's floor) like the deck, so the critique (a structure) does not call them floating and no allow is needed. */
export const TERRACE_SKYLINE = ['tower_a', 'tower_a_top', 'tower_b', 'dome_c'];
/** Allow calls for the skyline (not needed since review 6: grounded groups of a structure do not float; kept for builds that lift it off the floor). */
export const terraceAllowCalls = (name = 'terrace_vista') => [['art_asset', { action: 'allow', name, floating: TERRACE_SKYLINE }]];
/**
 * A 14 x 10 m terrace with benches, planters and parapets, and three towers set at two distances.
 * Clean: bevelled boxes, domes as revolves with a softened rim; the parapets stand on the deck, the
 * benches on their legs. The towers stand apart from the terrace by design (the brief wants them not
 * touching it) on the same ground as the deck: a structure's grounded groups do not float.
 */
export function honestTerrace(name = 'terrace_vista') {
  const parts = [BB('deck', 1400, 40, 1000, [0, 0, 0], '#b8b2a6')];
  parts.push(BB('parapet_back', 1400, 100, 20, [0, 40, -490], '#d3cdc0'), BB('parapet_side', 20, 100, 960, [690, 40, 0], '#d3cdc0'));
  [[-450, 250], [-150, 250], [150, 250], [450, 250]].forEach(([x, z], i) => parts.push(BB(`seat_${i + 1}`, 180, 8, 45, [x, 80, z], '#c58b4a'), BB(`seat_${i + 1}_leg_a`, 8, 40, 40, [x - 80, 40, z], '#444'), BB(`seat_${i + 1}_leg_b`, 8, 40, 40, [x + 80, 40, z], '#444'), BB(`seat_${i + 1}_back`, 180, 40, 6, [x, 88, z + 20], '#c58b4a')));
  [[-600, -300], [0, -350], [550, -250]].forEach(([x, z], i) => parts.push(BB(`planter_${i + 1}`, 100, 50, 100, [x, 40, z], '#b9b4a8'), RD(`bush_${i + 1}`, 55, 50, [x, 90, z], '#58a557', { segments: 10 })));
  parts.push(BB('tower_a', 600, 2500, 600, [2300, 0, 0], '#7c8794'), BB('tower_a_top', 400, 400, 400, [2300, 2500, 0], '#aab4c0'));
  parts.push(BB('tower_b', 800, 6000, 800, [7000, 0, 600], '#a9b5c4'), RD('dome_c', 700, 500, [6400, 0, -1500], '#c9d2dc', { segments: 16 }));
  return { name, scale: 100, grid: 1, origin: 'bottom', parts };
}
