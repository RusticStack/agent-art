// @ts-check
// Presentation stages (RL1) as plain data: a set (what the model stands on or in front of) and a light rig (named
// extra lights), validated with the errors a weak model can act on. Pure (no three import): the tool's Node side
// (src/preview3/stagepresets.js is a byte-identical copy), an exported model's extras and a game read the same numbers.
// Lengths are metres; angles degrees (azimuth 0 = +Z, 90 = +X, like sun.js); colours '#rrggbb'.

/** @typedef {'hangar_floor' | 'studio' | 'pad' | 'void'} SetKind */
/**
 * @typedef {object} Marking A painted floor marking (metres, floor plane x / z, centred on the model's footprint).
 * @property {'line' | 'box' | 'ring' | 'stripe' | 'pad' | 'hazard' | 'text'} kind line = a straight stripe from..to; box = a
 *   rectangle outline (at, size [w, d]); ring = a circle outline (at, r); stripe / hazard = hazard stripes inside a box
 *   (at, size, color2); pad = a filled rectangle (size) or disc (r); text = painted letters (text, h, rotate).
 * @property {string} [text] @property {number} [h] @property {number} [rotate]
 * @property {number[]} [from] @property {number[]} [to] @property {number[]} [at] @property {number[]} [size]
 * @property {number} [r] @property {number} [w] Line width (m). @property {string} [color] @property {string} [color2]
 */
/**
 * @typedef {object} SetParams
 * @property {SetKind} kind
 * @property {string} color Floor / backdrop colour.
 * @property {string} seam Panel seam colour (hangar_floor) or the backdrop's far colour (studio: the gradient's dark end).
 * @property {number} panel Floor panel size (m; hangar_floor, pad).
 * @property {number} rough Floor roughness 0..1 (lower = sharper reflections of the lights).
 * @property {number} metal Floor metalness 0..1.
 * @property {number} size Floor or backdrop radius (m); 0 = fitted (8 x the model's radius, at least 12 m).
 * @property {boolean} shadow The floor takes the model's shadow (false = no floor shadow).
 * @property {number} contact Contact darkening under the model 0..1 (a soft dark pool, the ground AO).
 * @property {Marking[]} markings Painted markings ([] = none; null in the input = the kind's defaults).
 * @property {number} [seams] Seam contrast 0..1 (hangar_floor, pad; 1 = the seam colour, 0 = no seams).
 * @property {{ sides: string[], distance: number, height: number, color: string, fixtures: number | Fixture[], panel?: number }} [walls] Hangar walls.
 * @property {number} [insets] X11: floor panel insets 0..1 (a recessed inner panel on every floor panel).
 * @property {number} [bolts] X11: bolts per floor panel side (0..8; 0 = the corner bolts only).
 * @property {{ size: number[], facet: number, fold: number, seed: number, color: string, mesh?: { pos: number[], idx: number[], col?: number[], unit?: boolean } }} [cloth] X11: a cloth ground.
 */
/**
 * @typedef {object} Fixture X11: a simple faceted kit piece on a hangar wall (never in the model's bounds).
 * @property {'console' | 'pillar' | 'pipe_run' | 'light_strip' | 'panel' | 'vent' | 'door' | 'crate'} kind
 * @property {string} wall Which wall (one of walls.sides).
 * @property {number[]} at [u, y]: metres along the wall (0 = its middle, + to the right seen from the model) and height above the floor.
 * @property {number[]} size [w, h, d] metres.
 * @property {string} color @property {string} glow Emissive colour (light_strip, console screen, door light).
 * @property {number} intensity Emissive strength (light_strip; 1 = default). @property {number} n Pipes (pipe_run) or slats (vent).
 */
/**
 * @typedef {object} LightParams One extra light of a light rig.
 * @property {string} name
 * @property {'directional' | 'point' | 'spot' | 'pool'} kind
 * @property {number} azimuth Direction toward a directional light (deg).
 * @property {number} elevation
 * @property {number[] | null} at Position of a point / spot light, metres in model space.
 * @property {number[] | null} aim What a spot light points at (default the model centre).
 * @property {string} color
 * @property {number} intensity Directional: like the env sun (2-4 = a key). Point / spot: candela-like (10-200).
 * @property {number} range Point / spot falloff distance (m; 0 = no limit).
 * @property {number} cone Spot cone (deg, full angle).
 * @property {boolean} shadow Casts soft shadows (at most two lights of the rig do, of any kind; the look's sun has its own).
 * @property {boolean} [key] Y4: a spot / point / pool light that replaces the look's sun as the key.
 * @property {string} [tint] Y4: the colour this light's shadow lets through (one tint per render).
 * @property {number} softness Shadow softness (PCF radius, texels).
 * @property {number} [strength] X9: how much of this light the shadow blocks, 0..1 (default 1).
 * @property {boolean} [sun] X9: false = a shadow-casting directional light does not take the look's sun direction.
 * @property {boolean} [bulb] Draw a small glowing bulb at a point / spot light.
 * @property {boolean} [peak] false = no cap on the hot spot of a light very close to a surface.
 * @property {number} [falloff] X13: how fast a point / spot / pool light fades with distance (the decay exponent, 0..4; 2 =
 *   physical). A pool takes 2 by default and shines down as a soft cone (a pool on the seat, far corners dark); falloff 0 =
 *   the old even fill.
 */

export const SET_KINDS = /** @type {readonly SetKind[]} */ (['hangar_floor', 'studio', 'pad', 'void']);
/** Each set kind's defaults. markings null = the kind's default markings (fitted to the model footprint). */
export const SET_PRESETS = {
  hangar_floor: { color: '#2a2d31', seam: '#141618', panel: 2, rough: 0.45, metal: 0, size: 0, shadow: true, contact: 0.55, markings: null },
  studio: { color: '#3a3d42', seam: '#121315', panel: 0, rough: 0.85, metal: 0, size: 0, shadow: true, contact: 0.45, markings: [] },
  pad: { color: '#25282c', seam: '#16181a', panel: 1, rough: 0.45, metal: 0, size: 0, shadow: true, contact: 0.5, markings: null },
  void: { color: '#000000', seam: '#000000', panel: 0, rough: 1, metal: 0, size: 0, shadow: false, contact: 0, markings: [] },
};
const SET_FIELDS = ['kind', 'color', 'seam', 'panel', 'rough', 'metal', 'size', 'shadow', 'contact', 'markings', 'seams', 'walls', 'insets', 'bolts', 'cloth', 'floor'];
const MARK_FIELDS = ['kind', 'from', 'to', 'at', 'size', 'r', 'w', 'color', 'color2', 'text', 'h', 'rotate', 'cut', 'dash', 'gap', 'cell', 'style', 'loops', 'font', 'weight', 'marks', 'stripe', 'union'];
const MARK_KINDS = ['line', 'box', 'ring', 'stripe', 'pad', 'hazard', 'text', 'poly', 'marks'];
const WALL_FIELDS = ['sides', 'distance', 'height', 'color', 'fixtures', 'panel'];
export const FIXTURE_KINDS = ['console', 'pillar', 'pipe_run', 'light_strip', 'panel', 'vent', 'door', 'crate'];
const FIXTURE_FIELDS = ['kind', 'wall', 'at', 'size', 'color', 'glow', 'intensity', 'n'];
/** X11: each fixture kind's default size [w, h, d] (m) and height of its bottom above the floor. */
export const FIXTURE_SIZE = { console: [1.4, 1.1, 0.7, 0], pillar: [0.6, 0, 0.5, 0], pipe_run: [4, 0.5, 0.3, 2.2], light_strip: [2.4, 0.12, 0.1, 2.6], panel: [1.6, 1.8, 0.12, 0.6], vent: [1.2, 0.8, 0.15, 1.2], door: [2.4, 2.8, 0.3, 0], crate: [1.2, 1, 1, 0] };
const CLOTH_FIELDS = ['size', 'facet', 'fold', 'seed', 'color', 'mesh'];
const WALL_SIDES = ['back', 'left', 'right', 'front'];
const LIGHT_KINDS = ['directional', 'point', 'spot', 'pool'];
const LIGHT_FIELDS = ['name', 'kind', 'azimuth', 'elevation', 'dir', 'at', 'aim', 'color', 'intensity', 'range', 'cone', 'shadow', 'softness', 'bulb', 'peak', 'sun', 'strength', 'falloff', 'key', 'tint', 'level'];
export const MAX_LIGHTS = 8;
const HEX = /^#[0-9a-f]{6}$/i;
const isObj = (/** @type {unknown} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** @param {string} what @param {unknown} v @param {number} lo @param {number} hi */
const num = (what, v, lo, hi) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new Error(`${what} must be a number ${lo}..${hi}, got ${JSON.stringify(v)}`); return v; };
/** @param {string} what @param {unknown} v */
const hex = (what, v) => { if (typeof v !== 'string' || !HEX.test(v)) throw new Error(`${what} must be a colour like "#2a2d31", got ${JSON.stringify(v)}`); return v.toLowerCase(); };
/** @param {string} what @param {unknown} v @param {number} n */
const vec = (what, v, n) => { if (!Array.isArray(v) || v.length !== n || v.some((x) => typeof x !== 'number' || !Number.isFinite(x))) throw new Error(`${what} must be [${n === 2 ? 'x, z' : 'x, y, z'}] in metres, got ${JSON.stringify(v)}`); return v.slice(); };
/** @param {string} what @param {Record<string, unknown>} o @param {string[]} fields */
const known = (what, o, fields) => { for (const k of Object.keys(o)) if (!fields.includes(k)) throw new Error(`${what} has no "${k}"; fields: ${fields.join(', ')}`); };

/** The default markings of a kind, fitted to a footprint half-size [hx, hz] (metres). @param {SetKind} kind @param {number[]} half */
export function defaultMarkings(kind, half) {
  const hx = Math.max(0.5, half[0]), hz = Math.max(0.5, half[1]);
  if (kind === 'hangar_floor') return [
    { kind: 'box', at: [0, 0], size: [hx * 2.6, hz * 2.6], w: Math.max(0.06, hx * 0.04), color: '#c9a640' },
    { kind: 'line', from: [-hx * 1.9, hz * 1.55], to: [hx * 1.9, hz * 1.55], w: Math.max(0.1, hx * 0.07), color: '#a3302b' },
    { kind: 'stripe', at: [0, -hz * 1.55], size: [hx * 1.4, Math.max(0.25, hz * 0.12)], color: '#c9a640', color2: '#1b1c1e' },
  ];
  if (kind === 'pad') { const r = Math.max(hx, hz) * 1.35; return [{ kind: 'ring', at: [0, 0], r, w: Math.max(0.06, r * 0.03), color: '#c9a640' }, { kind: 'ring', at: [0, 0], r: r * 0.55, w: Math.max(0.04, r * 0.02), color: '#d8dade' }]; }
  return [];
}

/**
 * A set: a kind name or {kind, ...overrides}; null / false = none. Unknown kinds and fields throw with the valid ones.
 * @param {unknown} input @returns {SetParams | null}
 */
export function resolveSet(input) {
  if (input === undefined || input === null || input === false) return null;
  const o = typeof input === 'string' ? { kind: input } : isObj(input) ? /** @type {Record<string, any>} */ ({ ...input }) : null;
  if (!o) throw new Error(`set must be ${SET_KINDS.join(' | ')} or {kind, ...}, got ${JSON.stringify(input)}`);
  known('set', o, SET_FIELDS);
  const kind = o.kind ?? 'hangar_floor';
  if (!SET_KINDS.includes(kind)) throw new Error(`set kind must be one of ${SET_KINDS.join(', ')}, got ${JSON.stringify(kind)}`);
  const p = /** @type {any} */ ({ kind, ...JSON.parse(JSON.stringify(SET_PRESETS[/** @type {SetKind} */ (kind)])) });
  if (o.color !== undefined) p.color = hex('set.color', o.color);
  if (o.seam !== undefined) p.seam = hex('set.seam', o.seam);
  if (o.panel !== undefined) p.panel = num('set.panel (m)', o.panel, 0, 100);
  if (o.rough !== undefined) p.rough = num('set.rough', o.rough, 0, 1);
  if (o.metal !== undefined) p.metal = num('set.metal', o.metal, 0, 1);
  if (o.size !== undefined) p.size = num('set.size (m)', o.size, 0, 5000);
  if (o.contact !== undefined) p.contact = num('set.contact', o.contact, 0, 1);
  if (o.seams !== undefined) p.seams = num('set.seams (seam contrast)', o.seams, 0, 1);
  if (o.walls !== undefined && o.walls !== false) p.walls = resolveWalls(o.walls);
  if (o.insets !== undefined) p.insets = num('set.insets (floor panel inset 0..1)', o.insets, 0, 1);
  if (o.bolts !== undefined) p.bolts = Math.round(num('set.bolts (per floor panel side)', o.bolts, 0, 8));
  if (o.cloth !== undefined && o.cloth !== false && o.cloth !== null) p.cloth = resolveCloth(o.cloth);
  // X10: floor: "lowest" (the model's lowest point, the default), "y0" (world y = 0) or a height in metres
  if (o.floor !== undefined && o.floor !== null) {
    if (o.floor === 'y0') p.floor = 0;
    else if (o.floor === 'lowest') p.floor = 'lowest';
    else p.floor = num('set.floor (m; or "y0" | "lowest")', o.floor, -10000, 10000);
  }
  if (o.shadow !== undefined) { if (typeof o.shadow !== 'boolean') throw new Error('set.shadow must be true or false (false = no floor shadow)'); p.shadow = o.shadow; }
  if (o.markings !== undefined) {
    if (o.markings === false) p.markings = [];
    else if (o.markings !== null) {
      if (!Array.isArray(o.markings)) throw new Error('set.markings must be a list like [{kind:"line", from:[-3,2], to:[3,2], w:0.15, color:"#c9a640"}] (or false for none)');
      if (o.markings.length > 400) throw new Error(`set.markings takes at most 400 markings, got ${o.markings.length}`);
      p.markings = o.markings.map((/** @type {any} */ m, /** @type {number} */ i) => {
        const w = `set.markings[${i}]`;
        if (!isObj(m)) throw new Error(`${w} must be {kind:"line"|"box"|"ring"|"stripe"|"pad"|"hazard"|"text", ...}`);
        known(w, m, MARK_FIELDS);
        if (!MARK_KINDS.includes(m.kind)) throw new Error(`${w}.kind must be one of ${MARK_KINDS.join(', ')}, got ${JSON.stringify(m.kind)}`);
        const out = /** @type {any} */ ({ kind: m.kind, w: m.w === undefined ? 0.12 : num(`${w}.w (m)`, m.w, 0.005, 20), color: m.color === undefined ? '#c9a640' : hex(`${w}.color`, m.color) });
        // X11: corner cuts (box, pad), dashes (line, box), stepped edges (any kind: style "stepped" + cell m)
        if (m.cut !== undefined) out.cut = num(`${w}.cut (m, corner cut)`, m.cut, 0, 500);
        if (m.dash !== undefined) { out.dash = num(`${w}.dash (m)`, m.dash, 0.01, 500); out.gap = m.gap === undefined ? out.dash : num(`${w}.gap (m)`, m.gap, 0, 500); }
        if (m.style !== undefined && m.style !== 'stepped' && m.style !== 'smooth') throw new Error(`${w}.style must be "stepped" (with cell, m) or "smooth"`);
        if (m.style === 'stepped' || m.cell !== undefined) { if (m.cell === undefined) throw new Error(`${w}: style "stepped" needs cell (the step size, m, e.g. 0.05)`); out.cell = num(`${w}.cell (m)`, m.cell, 0.002, 50); }
        if (m.kind === 'poly') {   // filled outlines [[x, z], ..] (a union), hazard stripes when color2 is given
          if (!Array.isArray(m.loops) || !m.loops.length || m.loops.length > 4000 || m.loops.some((/** @type {any} */ L) => !Array.isArray(L) || L.length < 3 || L.some((/** @type {any} */ q) => !Array.isArray(q) || q.length !== 2 || !q.every(Number.isFinite)))) throw new Error(`${w}.loops must be 1..4000 outlines of 3+ points [[x, z], ..] (metres)`);
          out.loops = m.loops.map((/** @type {number[][]} */ L) => L.map((q) => [q[0], q[1]]));
          if (m.union !== undefined) out.union = !!m.union;   // true = every outline filled on its own (letters); else even-odd (holes)
          if (m.color2 !== undefined) { out.color2 = hex(`${w}.color2`, m.color2); out.stripe = m.stripe === undefined ? 0.2 : num(`${w}.stripe (m)`, m.stripe, 0.005, 50); }
          return out;
        }
        if (m.kind === 'marks') {  // X4 / X11 marks in [x, z] (text, badges, stamps..): the preview turns them into poly markings
          if (!Array.isArray(m.marks)) throw new Error(`${w}.marks must be a list of marks (art_help 3d section blueprint: MARKS)`);
          out.marks = m.marks; return out;
        }
        if (m.kind === 'line') { out.from = vec(`${w}.from`, m.from, 2); out.to = vec(`${w}.to`, m.to, 2); }
        else { out.at = m.at === undefined ? [0, 0] : vec(`${w}.at`, m.at, 2); }
        // X3: pad = a filled rectangle (size) or disc (r), outlined in color2 when given; hazard = stripe; text = painted
        // letters (h = letter height m, rotate deg; the preview draws them as strokes, a game's createSet skips them)
        const round = m.kind === 'pad' && m.r !== undefined;
        if (m.kind === 'ring' || round) out.r = num(`${w}.r (m)`, m.r, 0.01, 2000);
        if (m.kind === 'box' || m.kind === 'stripe' || m.kind === 'hazard' || (m.kind === 'pad' && !round)) out.size = vec(`${w}.size [w, d]`, m.size, 2);
        if (m.kind === 'stripe' || m.kind === 'hazard') out.color2 = m.color2 === undefined ? '#1b1c1e' : hex(`${w}.color2`, m.color2);
        if (m.kind === 'pad' && m.color2 !== undefined) out.color2 = hex(`${w}.color2`, m.color2);
        if (m.kind === 'text') {
          if (typeof m.text !== 'string' || !m.text.length || m.text.length > 40) throw new Error(`${w}.text must be 1..40 characters, like "BAY 04"`);
          out.text = m.text; out.h = m.h === undefined ? 0.6 : num(`${w}.h (m, letter height)`, m.h, 0.02, 50);
          out.rotate = m.rotate === undefined ? 0 : num(`${w}.rotate (deg)`, m.rotate, -360, 360);
          if (m.font !== undefined) { if (m.font !== 'stroke' && m.font !== 'sans' && m.font !== 'sans_stencil') throw new Error(`${w}.font must be "stroke", "sans" or "sans_stencil"`); out.font = m.font; }
          if (m.weight !== undefined) out.weight = num(`${w}.weight`, m.weight, 0, 1);
          if (m.w === undefined) out.w = +(out.h * 0.14).toFixed(4);
        }
        return out;
      });
    }
  }
  return p;
}

/**
 * X3: hangar walls: true = back and side walls, or {sides:["back"|"left"|"right"|"front"], distance m (0 = fitted),
 * height m (0 = fitted), color, fixtures 0..8 per wall}. back = the -z side of the model. @param {unknown} v
 */
function resolveWalls(v) {
  const o = v === true ? {} : isObj(v) ? /** @type {Record<string, any>} */ (v) : null;
  if (!o) throw new Error('set.walls must be true or {sides:["back","left","right"], distance, height, color, fixtures} (or false)');
  known('set.walls', o, WALL_FIELDS);
  const sides = o.sides === undefined ? ['back', 'left', 'right'] : o.sides;
  if (!Array.isArray(sides) || !sides.length || sides.some((x) => !WALL_SIDES.includes(x))) throw new Error(`set.walls.sides must list ${WALL_SIDES.join(', ')}`);
  const out = /** @type {any} */ ({ sides: [...new Set(sides)], distance: o.distance === undefined ? 0 : num('set.walls.distance (m)', o.distance, 0, 2000), height: o.height === undefined ? 0 : num('set.walls.height (m)', o.height, 0, 500), color: o.color === undefined ? '#24272b' : hex('set.walls.color', o.color), fixtures: o.fixtures === undefined ? 3 : Array.isArray(o.fixtures) ? resolveFixtures(o.fixtures, sides) : num('set.walls.fixtures', o.fixtures, 0, 8) });
  if (o.panel !== undefined) out.panel = num('set.walls.panel (m, wall panel width)', o.panel, 0.2, 50);
  return out;
}
/** X11: wall fixtures [{kind, wall, at:[u, y] | u, size?:[w, h, d], color?, glow?, intensity?, n?}]. @param {any[]} list @param {string[]} sides */
function resolveFixtures(list, sides) {
  if (list.length > 64) throw new Error(`set.walls.fixtures takes at most 64 fixtures, got ${list.length}`);
  return list.map((f, i) => {
    const w = `set.walls.fixtures[${i}]`;
    if (!isObj(f)) throw new Error(`${w} must be {kind:"${FIXTURE_KINDS.join('"|"')}", wall, at:[u, y], size?:[w, h, d]}`);
    known(w, f, FIXTURE_FIELDS);
    if (!FIXTURE_KINDS.includes(f.kind)) throw new Error(`${w}.kind must be one of ${FIXTURE_KINDS.join(', ')}, got ${JSON.stringify(f.kind)}`);
    const wall = f.wall ?? sides[0];
    if (!sides.includes(wall)) throw new Error(`${w}.wall must be one of the walls' sides (${sides.join(', ')}), got ${JSON.stringify(f.wall)}`);
    const d = FIXTURE_SIZE[/** @type {'console'} */ (f.kind)];
    const at = typeof f.at === 'number' ? [f.at, d[3]] : f.at === undefined ? [0, d[3]] : (() => { if (!Array.isArray(f.at) || f.at.length !== 2 || !f.at.every(Number.isFinite)) throw new Error(`${w}.at must be [u, y] (m along the wall from its middle, height above the floor) or u`); return f.at.slice(); })();
    const size = f.size === undefined ? d.slice(0, 3) : vec(`${w}.size [w, h, d]`, f.size, 3);
    if (size.some((/** @type {number} */ x) => x < 0 || x > 500)) throw new Error(`${w}.size must be 0..500 m each (h 0 = full wall height for a pillar)`);
    const out = /** @type {any} */ ({ kind: f.kind, wall, at, size });
    if (f.color !== undefined) out.color = hex(`${w}.color`, f.color);
    if (f.glow !== undefined) out.glow = hex(`${w}.glow`, f.glow);
    if (f.intensity !== undefined) out.intensity = num(`${w}.intensity`, f.intensity, 0, 10);
    if (f.n !== undefined) out.n = Math.round(num(`${w}.n`, f.n, 1, 40));
    return out;
  });
}
/** X11: a cloth ground {size:[w, d] m (0 = fitted), facet, fold, seed, color}; mesh = filled by the preview. @param {unknown} v */
function resolveCloth(v) {
  const o = v === true ? {} : isObj(v) ? /** @type {Record<string, any>} */ (v) : null;
  if (!o) throw new Error('set.cloth must be true or {size:[w, d], facet, fold, seed, color} (metres)');
  known('set.cloth', o, CLOTH_FIELDS);
  const out = /** @type {any} */ ({ size: o.size === undefined ? [0, 0] : vec('set.cloth.size [w, d]', o.size, 2), facet: o.facet === undefined ? 0 : num('set.cloth.facet (m)', o.facet, 0.01, 50), fold: o.fold === undefined ? -1 : num('set.cloth.fold (m)', o.fold, 0, 5), seed: o.seed === undefined ? 1 : num('set.cloth.seed', o.seed, 0, 1e9), color: o.color === undefined ? '#5a4a3c' : hex('set.cloth.color', o.color) });
  if (o.mesh !== undefined) {
    if (!isObj(o.mesh) || !Array.isArray(o.mesh.pos) || !Array.isArray(o.mesh.idx) || o.mesh.pos.length > 3 * 20000) throw new Error('set.cloth.mesh must be {pos, idx} (filled by the preview)');
    out.mesh = { pos: o.mesh.pos, idx: o.mesh.idx, ...(Array.isArray(o.mesh.col) ? { col: o.mesh.col } : {}), ...(o.mesh.unit ? { unit: true } : {}) };
  }
  return out;
}

/** Direction toward azimuth / elevation (deg) as a unit [x, y, z]. @param {number} az @param {number} el */
export const dirOf = (az, el) => { const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180; return [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)]; };

/**
 * A light rig: one light or a list. Each light {name?, kind?:"directional"|"point"|"spot", azimuth?, elevation? |
 * dir?:[x,y,z] (toward the light), at?:[x,y,z] m (point / spot), aim?, color?, intensity?, range? m, cone? deg,
 * shadow?, softness?}. -> LightParams[] (names filled: key, fill, rim, light3 ..).
 * @param {unknown} input @returns {LightParams[]}
 */
export function resolveLights(input) {
  if (input === undefined || input === null || input === false) return [];
  const list = Array.isArray(input) ? input : [input];
  if (list.length > MAX_LIGHTS) throw new Error(`light takes at most ${MAX_LIGHTS} lights, got ${list.length}`);
  const names = new Set();
  return list.map((l, i) => {
    const w = `light[${i}]`;
    if (!isObj(l)) throw new Error(`${w} must be {kind:"directional"|"point"|"spot", azimuth, elevation | at:[x,y,z], color, intensity}`);
    const o = /** @type {Record<string, any>} */ (l);
    known(w, o, LIGHT_FIELDS);
    const kind = o.kind ?? (o.at !== undefined && o.at !== null ? 'point' : 'directional');
    if (!LIGHT_KINDS.includes(kind)) throw new Error(`${w}.kind must be one of ${LIGHT_KINDS.join(', ')}, got ${JSON.stringify(kind)}`);
    const name = o.name === undefined ? ['key', 'fill', 'rim'][i] ?? `light${i + 1}` : String(o.name);
    if (names.has(name)) throw new Error(`${w}: two lights are named "${name}"; give each its own name`);
    names.add(name);
    let az = 0, el = 45;
    if (o.dir !== undefined) {
      const d = vec(`${w}.dir`, o.dir, 3), L = Math.hypot(d[0], d[1], d[2]);
      if (!(L > 0)) throw new Error(`${w}.dir must not be [0,0,0]`);
      el = (Math.asin(d[1] / L) * 180) / Math.PI; az = ((((Math.atan2(d[0], d[2]) * 180) / Math.PI) % 360) + 360) % 360;
    }
    if (o.azimuth !== undefined) az = num(`${w}.azimuth (deg)`, o.azimuth, -720, 720);
    if (o.elevation !== undefined) el = num(`${w}.elevation (deg)`, o.elevation, -90, 90);
    const at = o.at === undefined || o.at === null ? null : vec(`${w}.at`, o.at, 3);
    if (kind !== 'directional' && !at) throw new Error(`${w}: a ${kind} light needs at:[x,y,z] (metres, model space)`);
    return {
      name, kind, azimuth: +az.toFixed(3), elevation: +el.toFixed(3), at, aim: o.aim === undefined || o.aim === null ? null : vec(`${w}.aim`, o.aim, 3),
      // X4: pool = a warm local fill for a cavity (cockpit, pit): no inverse-square falloff (decay 0) inside its range, so it
      // fills without a hot spot on the nearest wall; range 0 = fitted to the cavity (3 x the nearest surface)
      color: o.color === undefined ? (kind === 'pool' ? '#ffb070' : '#ffffff') : hex(`${w}.color`, o.color),
      intensity: o.intensity === undefined ? (kind === 'directional' ? 1.5 : kind === 'pool' ? 1.5 : 40) : num(`${w}.intensity`, o.intensity, 0, 10000),
      range: o.range === undefined ? 0 : num(`${w}.range (m)`, o.range, 0, 10000),
      cone: o.cone === undefined ? (kind === 'pool' ? 110 : 40) : num(`${w}.cone (deg)`, o.cone, 1, 179),
      ...shadowOf(w, o.key === true && o.shadow === undefined ? { ...o, shadow: true } : o),
      // Y4: key:true on a spot / point / pool light = this lamp is the key: the preview turns the look's sun off, so one
      // near light gives both the falloff across the ground and the dark cast shadows (its shadow is on by default)
      ...(o.key === true && kind !== 'directional' ? { key: true } : {}),
      // Y4: level = how strong a spot / point / pool light is where it is aimed, on the scale of a directional light
      // (2-4 = a key): its intensity comes from the distance to the aim point, and the hot-spot cap does not apply. A
      // key with no intensity of its own has level 3.
      ...(kind !== 'directional' && (o.level !== undefined || (o.key === true && o.intensity === undefined)) ? { level: o.level === undefined ? 3 : num(`${w}.level`, o.level, 0, 20) } : {}),
      // X3: bulb = a small glowing bulb at a point / spot light (nothing visible otherwise); peak:false = no cap on the
      // hot spot of a light very close to a surface (the cap keeps it under the bloom threshold: no glow blob)
      ...(o.bulb ? { bulb: true } : {}), ...(o.peak === false ? { peak: false } : {}),
      // X9: sun:false = a shadow-casting directional light leaves the look's sun where it is (two shadow directions, the old
      // behaviour); by default the first one takes the sun's direction so there is one dark shadow, not two faint ones
      ...(o.sun === false ? { sun: false } : {}),
      // X13: falloff (decay exponent) on point / spot / pool lights; a pool defaults to 2 (a pool of light, not a fill)
      ...(o.falloff !== undefined ? { falloff: num(`${w}.falloff`, o.falloff, 0, 4) } : kind === 'pool' ? { falloff: 2 } : {}),
    };
  });
}

/**
 * X9: shadow: true | false | {strength 0..1 (how much of this light the shadow blocks; default 1), soft 0..20 (PCF
 * radius in texels; the old softness), tint "#rrggbb" (Y4: the colour the shadow lets through of its light; black =
 * none)}. Every kind of light takes it (directional, spot, point, pool). -> {shadow, softness, strength?, tint?}
 * @param {string} w @param {Record<string, any>} o
 */
function shadowOf(w, o) {
  const s = o.shadow;
  if (isObj(s)) {
    known(`${w}.shadow`, s, ['strength', 'soft', 'tint']);
    return { shadow: true, softness: s.soft !== undefined ? num(`${w}.shadow.soft`, s.soft, 0, 20) : o.softness === undefined ? 3 : num(`${w}.softness`, o.softness, 0, 20), ...(s.strength !== undefined ? { strength: num(`${w}.shadow.strength`, s.strength, 0, 1) } : {}), ...(s.tint !== undefined ? { tint: hex(`${w}.shadow.tint`, s.tint) } : {}) };
  }
  if (s !== undefined && typeof s !== 'boolean') throw new Error(`${w}.shadow must be true, false or {strength:0..1, soft:0..20} (also tint:"#rrggbb"), got ${JSON.stringify(s)}`);
  // strength / tint on the light itself: the resolved form (a resolved light list resolves to itself)
  return { shadow: s === undefined ? false : s, softness: o.softness === undefined ? 3 : num(`${w}.softness`, o.softness, 0, 20), ...(o.strength !== undefined ? { strength: num(`${w}.strength`, o.strength, 0, 1) } : {}), ...(o.tint !== undefined ? { tint: hex(`${w}.tint`, o.tint) } : {}) };
}

/** The set and lights a look brings when the call names none (look:"bay" stands the model on a hangar floor). */
export const LOOK_STAGES = /** @type {Record<string, { set?: string, light?: object[] }>} */ ({
  showroom: { set: 'studio', light: [{ name: 'kicker', azimuth: 110, elevation: 12, color: '#b2b4b7', intensity: 0.9 }] },
  bay: { set: 'hangar_floor', light: [{ name: 'bounce', azimuth: 200, elevation: -25, color: '#7c7f85', intensity: 0.5 }] },
});

/**
 * A presentation block for an exported model or scene manifest: {look?, set?, light?} with each part validated
 * (look is checked by the caller against the look names). -> {look, set, light} with resolved set and lights.
 * @param {unknown} input
 */
export function resolvePresentation(input) {
  if (input === undefined || input === null) return null;
  if (!isObj(input)) throw new Error('presentation must be {look?:"bay", set?:"hangar_floor"|{..}, light?:[..]}');
  const o = /** @type {Record<string, any>} */ (input);
  known('presentation', o, ['look', 'env', 'set', 'light']);
  return { ...(o.look !== undefined ? { look: o.look } : {}), ...(o.env !== undefined ? { env: o.env } : {}), ...(o.set !== undefined ? { set: resolveSet(o.set) } : {}), ...(o.light !== undefined ? { light: resolveLights(o.light) } : {}) };
}
