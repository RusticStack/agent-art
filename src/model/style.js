// Model style switch (pixel | smooth), asset classes and units. Every later 3D-fidelity package
// imports its style questions from here (styleOf, isSmooth, classSpec, unit helpers).
import { scaleFeatures, scaleStack, scaleCuts } from './featurescale.js'; // Y5: body features, housing stacks (no imports of its own)
//
// style "pixel" (the default, byte-identical to before): one model px = one texel, 32 px per unit
// (def.scale), NEAREST textures, palette bakes, low-poly guidance.
// style "smooth": the agent writes METRES; texture resolution is a separate number, texel_density
// (texels per metre, default from the asset class); textures are LINEAR with mipmaps; budgets come
// from the class.
//
// Internal unit in smooth = 1/32 m (UNITS_PER_METRE, the pixel equivalent), FIXED: it never depends
// on texel_density. toInternal() converts the metre fields of a smooth definition once, at the
// definition boundary (expandDef), so a smooth model is geometrically what a pixel model of the same
// real size is: every pixel-tuned default, heuristic, limit and epsilon of the builders behaves the
// same at any density, and missing sizes default to their pixel-equivalent real size. Texture density
// enters only through the texel scale (texel_density / 32 texels per internal unit): world UVs, tiled
// textures in the builders, trims, overlays, the unwrap texel and the bake pattern coordinates.
// The glb is written with scale 32, i.e. in metres.

/** Internal units per metre in smooth (fixed; = the pixel style's default px per unit). */
export const UNITS_PER_METRE = 32;
/** Pixel style: px per unit (= per metre) when def.scale is unset. */
export const PIXEL_PPU = 32;

/**
 * Asset classes (smooth). texel_density px per metre; triangle_budget [low, high] for LOD0;
 * size_m [min, max] = plausible largest dimension (size sanity warning).
 */
export const CLASSES = {
  fp_weapon: { texel_density: 2048, triangle_budget: [30000, 80000], crease_angle: 35, bevel_width_m: 0.0008, reference_distance_m: 0.6, size_m: [0.05, 2.5], note: 'first-person weapon / viewmodel item' },
  hero_prop: { texel_density: 1024, triangle_budget: [5000, 20000], crease_angle: 35, bevel_width_m: 0.002, reference_distance_m: 2, size_m: [0.05, 6], note: 'hero prop seen up close (terminal, door panel, crate of note)' },
  prop: { texel_density: 512, triangle_budget: [1000, 8000], crease_angle: 35, bevel_width_m: 0.003, reference_distance_m: 5, size_m: [0.03, 8], note: 'ordinary prop (crate, barrel, chair)' },
  character: { texel_density: 1024, triangle_budget: [20000, 60000], crease_angle: 40, bevel_width_m: 0.0015, reference_distance_m: 3, size_m: [0.2, 8], note: 'character / creature / armour' },
  vehicle_small: { texel_density: 512, triangle_budget: [100000, 300000], crease_angle: 35, bevel_width_m: 0.005, reference_distance_m: 10, size_m: [0.5, 40], note: 'car, fighter, drone, mech' },
  vehicle_large: { texel_density: 512, triangle_budget: [500000, 1500000], crease_angle: 35, bevel_width_m: 0.01, reference_distance_m: 30, size_m: [5, 800], note: 'dropship, hauler, capital section' },
  structure: { texel_density: 256, triangle_budget: [100000, 1000000], crease_angle: 30, bevel_width_m: 0.01, reference_distance_m: 30, size_m: [1, 3000], note: 'building, station module, megastructure' },
  interior: { texel_density: 512, triangle_budget: [100000, 500000], crease_angle: 35, bevel_width_m: 0.004, reference_distance_m: 5, size_m: [1, 500], note: 'walkable interior / room set' },
};
export const STYLES = ['pixel', 'smooth'];
export const CLASS_NAMES = Object.keys(CLASSES);
/** Default class of a smooth model without one. */
export const DEFAULT_CLASS = 'prop';
/** texel_density limits (px per metre). */
export const DENSITY_RANGE = [16, 8192];
const INTERNAL = '_internal_units'; // marker on a converted (internal) definition

/** "pixel" | "smooth" of a model definition (stored or internal). */
export function styleOf(def) { return def && def.style === 'smooth' ? 'smooth' : 'pixel'; }
export function isSmooth(def) { return styleOf(def) === 'smooth'; }
/** True for a definition already converted by toInternal (internal units). */
export function isInternal(def) { return !!(def && def[INTERNAL]); }

/**
 * Class spec of a definition: {name, texel_density, triangle_budget:[low, high], crease_angle,
 * bevel_width_m, reference_distance_m, size_m:[min, max], note}. texel_density = the model's own
 * value when set. Pixel models get the class they name (or "prop") with texel_density = px per unit.
 */
export function classSpec(def) {
  const name = def && def.class && CLASSES[def.class] ? def.class : DEFAULT_CLASS;
  const C = CLASSES[name];
  const td = isSmooth(def) ? Number(def.texel_density ?? C.texel_density) : Number(def?.scale ?? PIXEL_PPU);
  return { name, texel_density: td, triangle_budget: [...C.triangle_budget], crease_angle: C.crease_angle, bevel_width_m: C.bevel_width_m, reference_distance_m: C.reference_distance_m, size_m: [...C.size_m], note: C.note };
}
/** Internal units per metre: 32 in smooth (fixed), scale (px per unit) in pixel. */
export function unitsPerMetre(def) {
  if (isSmooth(def)) return UNITS_PER_METRE;
  return Number(def?.scale ?? PIXEL_PPU);
}
/** Texels per internal unit: texel_density / 32 in smooth, 1 in pixel (1 px = 1 texel). */
export function texelScale(def) { return isSmooth(def) ? classSpec(def).texel_density / UNITS_PER_METRE : 1; }
/** Metres -> internal units of def. */
export function fromMetres(def, m) { return Number(m) * unitsPerMetre(def); }
/** Internal units of def -> metres. */
export function toMetres(def, v) { return Number(v) / unitsPerMetre(def); }
/** Per-part texel density weight (default 1; consumed by the unwrap, package T1). greeble parts keep density = coverage, so their weight is texel_weight. */
export function partDensity(p) {
  if (!p) return 1;
  const v = p.type === 'greeble' ? p.texel_weight : p.density ?? p.texel_weight;
  return v === undefined || v === null ? 1 : Number(v);
}

// ---------- texel scale while building ----------
// Builders compute world-tiled UVs (1 texel = 1 internal unit in pixel). buildModel sets the current
// texel scale around its own builds; the UV sites multiply by it (exactly 1 in pixel: unchanged).
let CURRENT_TS = 1;
/** Texels per internal unit of the model being built (1 outside smooth builds). */
export function curTexelScale() { return CURRENT_TS; }
/** Run fn with the texel scale ts (restored afterwards, also on throw). */
export function withTexelScale(ts, fn) {
  const prev = CURRENT_TS;
  CURRENT_TS = ts;
  try { return fn(); } finally { CURRENT_TS = prev; }
}
// asset class of the model being built (P1.4: default segment counts of loft v2 / ribbon). Read from
// def.class in both styles (pixel models default to "prop" like smooth ones), so pixel and smooth
// twins pick the same counts.
let CURRENT_CLASS = DEFAULT_CLASS;
/** Asset class name of the model being built ("prop" outside builds or without a class). */
export function curClass() { return CURRENT_CLASS; }
/** Run fn with the asset class of def (restored afterwards, also on throw). */
export function withBuildClass(def, fn) {
  const name = def && def.class && CLASSES[def.class] ? def.class : DEFAULT_CLASS;
  if (name === CURRENT_CLASS) return fn();
  const prev = CURRENT_CLASS;
  CURRENT_CLASS = name;
  try { return fn(); } finally { CURRENT_CLASS = prev; }
}

// ---------- validation (create / update) ----------
const fixUnits = 'smooth parts are in metres (a 30 cm box: {type:"box", w:0.3, h:0.2, d:1.0})';
/**
 * Validate and normalise the style keys of a definition about to be stored. Returns notes (strings)
 * for the reply. Throws with a fix on bad values. Pixel definitions without style keys are untouched.
 */
export function normStyle(def, { prev = null } = {}) {
  const notes = [];
  if (def.style !== undefined && !STYLES.includes(def.style)) throw new Error(`style must be "pixel" (default: px units, nearest textures) or "smooth" (metres, texel_density, linear textures); got ${JSON.stringify(def.style)}`);
  if (def.style === 'pixel') delete def.style; // the default is not stored (pixel definitions stay as before)
  if (def.class !== undefined && !CLASSES[def.class]) throw new Error(`class must be one of ${CLASS_NAMES.join(', ')} (got ${JSON.stringify(def.class)})`);
  const smooth = isSmooth(def);
  if (!smooth) {
    for (const k of ['class', 'texel_density']) if (def[k] !== undefined) { delete def[k]; notes.push(`${k} applies to style:"smooth" only (pixel: 1 px = 1 texel, ${PIXEL_PPU} px per unit): ignored, not stored`); }
    if (prev && isSmooth(prev) && prev.scale !== undefined && Number(def.scale) === Number(prev.scale)) delete def.scale; // leaving smooth: no stale scale
    // P1.1: the normal pass runs in smooth only (kept, so a later switch to smooth uses them)
    for (const k of ['normals', 'crease']) if (def[k] !== undefined && def[k] !== null && !(prev && prev[k] === def[k])) notes.push(`${k} applies to style:"smooth" only (the pixel style keeps each part's own normals): stored, used once the model is smooth`);
    const dens = (def.parts || []).map((p, i) => (p && typeof p === 'object' && p.type !== 'greeble' && p.density !== undefined ? i : -1)).filter((i) => i >= 0);
    if (dens.length) {
      def.parts = def.parts.map((p, i) => (dens.includes(i) ? (({ density, ...rest }) => rest)(p) : p));
      notes.push(`part ${dens.join(', ')}: density (texel density weight) applies to style:"smooth" only (pixel: 1 px = 1 texel): ignored, not stored`);
    }
  } else {
    if (def.texel_density !== undefined) {
      const td = Number(def.texel_density);
      if (typeof def.texel_density === 'boolean' || !Number.isFinite(td) || td < DENSITY_RANGE[0] || td > DENSITY_RANGE[1]) throw new Error(`texel_density must be a number ${DENSITY_RANGE[0]}..${DENSITY_RANGE[1]} px per metre (got ${JSON.stringify(def.texel_density)}; class ${def.class ?? DEFAULT_CLASS} default ${classSpec({ ...def, texel_density: undefined }).texel_density})`);
      def.texel_density = td;
    }
    // smooth: internal units are fixed at 32 per metre, so scale is never stored
    if (def.scale !== undefined && Number(def.scale) !== UNITS_PER_METRE && !(prev && Number(def.scale) === Number(prev.scale))) throw new Error(`scale is not set in style:"smooth" (the glb is in metres; texture resolution is texel_density, now ${classSpec(def).texel_density} px per metre): remove scale, or set texel_density`);
    delete def.scale;
    if (def.grid !== undefined && !(Number(def.grid) > 0)) throw new Error(`grid must be > 0 metres in style:"smooth" (cell size; default 1; got ${JSON.stringify(def.grid)})`);
    for (const [i, p] of (def.parts || []).entries()) {
      if (!p) continue;
      for (const k of p.type === 'greeble' ? ['texel_weight'] : ['density', 'texel_weight']) {
        if (p[k] === undefined) continue;
        const v = Number(p[k]);
        if (!Number.isFinite(v) || v <= 0 || v > 64) throw new Error(`part ${i}: ${k} must be a texel density weight > 0 and <= 64 (1 = the model's texel_density, 2 = twice the texels); got ${JSON.stringify(p[k])}`);
      }
      if (p.px_size !== undefined && !(Number(p.px_size) > 0)) throw new Error(`part ${i}: px_size must be > 0 metres per canvas pixel (got ${JSON.stringify(p.px_size)})`);
    }
  }
  if (prev && styleOf(prev) !== styleOf(def)) notes.push(`style changed ${styleOf(prev)} -> ${styleOf(def)}: every stored length was converted, the real size is kept (${styleOf(def) === 'smooth' ? `px / ${Number(prev.scale ?? PIXEL_PPU)} = metres; ${fixUnits}` : 'metres x 32 = px'}); parts / set / add given in the same update are read as ${styleOf(def) === 'smooth' ? 'metres' : 'px'}`);
  if (isSmooth(def) && isNum(def.grid) && Number(def.grid) > 16) notes.push(`grid ${def.grid} is metres in style:"smooth" (a ${def.grid} m cell): if it is px, use ${+(Number(def.grid) / UNITS_PER_METRE).toFixed(4)} (px / 32)`);
  return notes;
}
/** Size sanity (smooth): bounds implausible for the class -> warning text with a fix, or null. */
export function sizeWarning(def, sizeM) {
  if (!isSmooth(def)) return null;
  const c = classSpec(def), big = Math.max(...sizeM);
  if (!(big > 0)) return null;
  // X2: the class that fits the size is named with the call that sets it
  const fits = CLASS_NAMES.filter((n) => CLASSES[n].size_m && big >= CLASSES[n].size_m[0] && big <= CLASSES[n].size_m[1]);
  if (big > c.size_m[1]) return `${+big.toFixed(3)} m across is implausible for class ${c.name} (expected up to ${c.size_m[1]} m): smooth parts are in METRES; if these are px numbers, divide them by 32${fits.length ? `; if the size is right, set the class: update {name:"${def.name}", class:"${fits[0]}"}${fits.length > 1 ? ` (or ${fits.slice(1, 3).join(', ')})` : ''}` : ' (or pick a larger class)'}`;
  if (big < c.size_m[0]) return `${+big.toFixed(4)} m across is implausibly small for class ${c.name} (expected at least ${c.size_m[0]} m): smooth parts are in metres (1 = 1 m, 0.01 = 1 cm)`;
  return null;
}

/**
 * Plausibility of every stored length of a smooth definition against the model's size (sizeM, metres)
 * and class: a part dimension (w, r, bevel, depth, ...) larger than 1.5x the whole model, or a
 * position / offset (at, pivot, sockets, poses, clips, bones, targets) farther than
 * max(4x the model size, the class's largest plausible size) reads as px typed as metres.
 * Reaches (light range, sag, travel, spacing) are left out. -> warning text or null.
 */
const OFFSET_KEYS = new Set(['at', 'pivot', 'translate', 'about', 'head', 'tail', 'target', 'look', 'pos', 'from', 'to', 'path', 'points', 'plan', 'profile', 'min', 'max', 'origin', 'uv_origin', 'shift', 'shift_end', 'move', 'box', 'sphere', 'ground', 'below', 'above', 'step']);
const REACH_KEYS = new Set(['range', 'sag', 'travel', 'spacing', 'grid', 'distance', 'falloff', 'noise', 'detail']);
export function lengthWarning(def, sizeM) {
  if (!isSmooth(def)) return null;
  const size = Math.max(...sizeM);
  if (!(size > 0)) return null;
  const c = classSpec(def), farMax = Math.max(4 * size, c.size_m[1]), dimMax = 1.5 * size;
  const bad = [];
  // helpers outside the visible model: hidden parts and boolean cutters (a cutter may run through and
  // past the part it cuts); unwrap options (bake reaches: AO distance, grime height, courses) are judged
  // like offsets: farther than the far limit reads as px
  const helper = (i) => { const p = def.parts?.[i]; return !!(p && typeof p === 'object' && (p.hidden || (p.boolean !== undefined && p.boolean !== null))); };
  // the lengths are exactly the numbers scaleLengths changes (every stored length: DEF_LENGTHS)
  const walk = (x, y, path) => {
    if (bad.length >= 3) return;
    if (path.length === 2 && path[0] === 'parts' && helper(path[1])) return;
    if (typeof x === 'number' && typeof y === 'number') {
      if (x === y || x === 0) return;
      const keys = path.filter((p) => typeof p === 'string'), key = keys[keys.length - 1];
      const bake = keys[0] === 'unwrap';
      if (REACH_KEYS.has(key) && !bake) return;
      const offset = bake || keys.some((p) => OFFSET_KEYS.has(p) || ['sockets', 'poses', 'clips', 'skeleton', 'weapon', 'cull', 'morphs'].includes(p)); // morph targets may grow the model
      if (Math.abs(x) > (offset ? farMax : dimMax)) bad.push(`${path.map((p) => (typeof p === 'number' ? `[${p}]` : `.${p}`)).join('').slice(1)} = ${x}`);
      return;
    }
    if (Array.isArray(x) && Array.isArray(y)) { x.forEach((v, i) => walk(v, y[i], [...path, i])); return; }
    if (isObj(x) && isObj(y)) for (const k of Object.keys(x)) walk(x[k], y[k], [...path, k]);
  };
  const { grid: _g, ...d } = def;
  walk(d, scaleLengths(d, 2, { all: true }), []);
  if (!bad.length) return null;
  return `${bad.join(', ')} m on a ${+size.toFixed(3)} m ${c.name}: smooth lengths are METRES; if these are px numbers, divide them by 32`;
}

// ---------- metres -> internal units ----------
// Length-valued options per part type and per assembly (everything else: counts, degrees, seeds,
// factors, fractions, textures, canvas pixels, stays as given). n = number, v = list of numbers,
// vv = list of lists of numbers, [i..] = only those indices of each inner list (hull plan [t, half_w]).
// NOT_LENGTH lists the options known NOT to be lengths: test/style.test.js fails when a builder or
// assembly reads an option that is in neither list, so a new length cannot slip in unconverted.
const BOXLIKE = { w: 'n', h: 'n', d: 'n', res: 'n', bevel: 'bevel', broken: 'broken', insets: 'insets', rect: 'v', depth: 'n', greeble: 'greeble', greebles: 'greeble', simplify: 'n' };
const GREEBLE = { w: 'n', d: 'n', size: 'v', height: 'v', grid: 'n', gap: 'n', margin: 'n', avoid: 'vv' };
const CYL = { r: 'n', radius: 'n', h: 'n', r_top: 'n', r_bottom: 'n', bevel: 'bevel' }; // bevel: P1.2 rim bevel (width | {width, segments} | "auto")
// path2d: a rounded / curved 2D point list (P1.3: [x,y,r] | [x,y,{r, chamfer, bezier, quad, n, spline}]); corner_radius / tolerance: lengths
const ROUND2D = { corner_radius: 'n', tolerance: 'n' };
const SWEEP = { path: 'vv', from: 'v', to: 'v', sag: 'n', r: 'n', r_end: 'n', radius: 'n', radius_end: 'n', profile: 'path2d', bevel: 'bevel', ...ROUND2D };
const PILLAR = { w: 'n', h: 'n', base: 'n', capital: 'n', flare: 'n', cap_h: 'n' };
const ROOM = { h: 'n', openings: 'room_openings', core_r: 'n', cell: 'n' }; // cell: the room's cell size (a number), not the [gx,gy,gz] placement
const ENGINE = { r: 'n', len: 'n', length: 'n', nozzle_len: 'n' };
const WING = { span: 'n', root: 'n', chord: 'n', tip: 'n', sweep: 'n', thick: 'n', tip_thick: 'n', root_x: 'n', pod_r: 'n' };
const TURRET = { r: 'n', h: 'n', barrel_len: 'n', barrel_r: 'n' };
// V1 ship parts (shipwing.js airfoil, kitship.js ship_*): chord / le knots [[s, length]] (s = span fraction)
const AIRFOIL = { span: 'n', root: 'n', tip: 'n', chord: [1], le: [1], tip_size: 'n' };
const LADDER = { h: 'n', w: 'n' };
// scene documents (src/scene/expand.js normPlace / normRepeat / repeatFrames / normScatter / normSceneSpec):
// gap, offsets, steps, radii, spacing, distances, polygons and path points are lengths; counts, degrees
// (yaw, turn, slope_max, start of a ring), factors (scale_range), densities (per 100 m2) and names are not
// X4: a mark (src/model/marks.js): shape points, line width / dashes, frame box, text position and cap height, step cell
// X11: badge size / border / stripes, stamp size and gap, barcode box, loops, hazard stripe (a stamp's own outline is scaled to size: not converted)
export const MARK_FIELDS = { pts: 'vv', holes: 'vvv', line: 'vv', w: 'n', dash: 'n', gap: 'n', frame: 'v', cut: 'n', at: 'v', h: 'n', cell: 'n', size: 'nv', box: 'v', loops: 'vvv', stripe: 'n', border: { w: 'n', stripe: 'n' }, stripes: { w: 'n', gap: 'n', band: 'v' } };
const SCENE_REPEAT = { row: { step: 'nv' }, grid: { step: 'nv' }, ring: { r: 'n' }, along: { spacing: 'n', offset: 'n', start: 'n' }, jitter: 'n' };
// overrides:{<copy name>:{move, at, gap, facing, ..}}: one copy of a repeat edited on its own
const SCENE_OVERRIDE = { at: 'v', move: 'v', gap: 'n', facing: 'v' };
const SCENE_PLACE = { gap: 'n', facing: 'v', repeat: SCENE_REPEAT, overrides: 'scene.overrides' };
const SCENE_GROUP = { parts: 'parts', repeat: SCENE_REPEAT, overrides: 'scene.overrides' };
const SCENE_SCATTER = { min_distance: 'n', clearance: 'n', within: 'vv', avoid: 'scene.avoid', lift: 'n' };
const SCENE_SPEC = { paths: 'scene.path', regions: 'scene.region', zones: 'scene.region', open: 'scene.open' };
export const LENGTHS = {
  // builders
  box: BOXLIKE, inset: BOXLIKE, wall: BOXLIKE, floor: BOXLIKE, slab: BOXLIKE, ledge: BOXLIKE, corner: BOXLIKE,
  pillar: PILLAR, column: PILLAR,
  arch: { span: 'n', spring: 'n', border: 'n', w: 'n', h: 'n', d: 'n', res: 'n', broken: 'broken', simplify: 'n' },
  vault: { span: 'n', border: 'n', d: 'n', spring: 'n', w: 'n', h: 'n', res: 'n', broken: 'broken', simplify: 'n' },
  stairs: { rise: 'n', run: 'n', w: 'n', step_h: 'n', step_d: 'n' },
  balustrade: { w: 'n', h: 'n', d: 'n', rail: 'n' },
  roof: { w: 'n', d: 'n', h: 'n' },
  rubble: { w: 'n', d: 'n', size: 'v' },
  wedge: { w: 'n', h: 'n', d: 'n', top_w: 'n', top_d: 'n', shift: 'v' },
  // V3 faceted hard surface (src/model/facet.js)
  facet: { stations: 'facetstations', frame: 'facetframe', plates: 'facetplates' },
  plate: { points: 'vv', t: 'nv', thickness: 'nv', chamfer: 'chamfer', holes: 'vvv' },
  // V3b sculpt: shapes joined by smooth unions and cuts (src/model/sculpt.js)
  sculpt: { shapes: 'sculptshapes', voxel: 'n', max_error: 'n', facet: 'n' },
  build_hull: { voxel: 'n', max_error: 'n', facet: 'n', soften: 'n', blend: 'n', cut_blend: 'n', sections: 'hullsections', path: 'hullpaths', paths: 'hullpaths' },
  facet: { stations: 'facetstations', frame: 'facetframe', plates: 'facetplates', shells: 'shellpanels' },
  shell: { stations: 'facetstations', panels: 'shellpanels', gap: 'n', t: 'n', inset: 'n', chamfer: 'n' }, // W3 (src/model/shell.js)
  plate: { points: 'vv', t: 'nv', thickness: 'nv', chamfer: 'chamfer', holes: 'vvv', layers: 'platelayers', round: 'nv', round_holes: 'nv' }, // layers, round: W3 (src/model/layers.js)
  housing: { stack: 'housingstack', chamfer: 'n', fillet: 'n', windows: 'housingcuts', ribs: 'housingcuts', features: 'bodyfeatures' }, // Y5 (src/model/housing.js)
  web: { w: 'n', h: 'n', chamfer: 'n', from_at: 'v', to_at: 'v' }, // Y5 (src/model/seat.js)
  body: { chamfer: 'n', fillet: 'n', min_facet: 'n', features: 'bodyfeatures' }, // Y1 joined body (src/model/joinbody.js); Y5 min_facet
  limb: { path: 'vv', paths: 'limbpaths', w: 'n', h: 'n', chamfer: 'n', r: 'n', corner: 'n', section_at: 'limbsections', tip: 'n', min_facet: 'n', collars: 'limbcollars' }, // Y1 (src/model/limb.js); Y5 tip, min_facet, collars
  cloth: { size: 'v', points: 'vv', facet: 'n', fold: 'n', t: 'n', mark_cell: 'n', mark_lift: 'n', lines: 'clothlines', curl: { h: 'n', w: 'n' }, tone: { from: 'v', to: 'v' }, marks: 'marks' }, // X4 faceted ground sheet (src/model/cloth.js)
  wrap_decal: { size: 'nv', depth: 'n', reach: 'n', lift: 'n' }, // Z1 (L11): a decal laid on the built parts (src/model/decalwrap.js)
  bp_decal: { size: 'nv', relief: { h: 'nv' }, quads: 'bpquads' }, // W3c: blueprint decal quad (shapes / text are unit 0..1 fractions); W3d: relief heights, atlas quads
  bp_loft: { rings: 'vv', fit: 'bpfits', points: 'vv', length: 'n' }, // HS1: lofted cross-sections (rings: [u, x0, y0, ..] all lengths)
  bp_shape: { points: 'vv', holes: 'vvv', depth: 'v', stations: 'vv', fit: 'bpfits' }, // W3d: shaped volume (stations: [x, insets..] all lengths)
  cylinder: CYL, cone: CYL, prism: CYL,
  plane: { w: 'n', h: 'n' },
  shape: { points: 'path2d', d: 'n', shift_end: 'v', about: 'v', bevel: 'bevel', ...ROUND2D },
  // bevel: P1.2 cap-rim bevel on the two-section loft; on loft v2 (sections / spine) and ribbon a note says it is not built
  loft: { points: 'path2d', d: 'n', shift_end: 'v', about: 'v', bevel: 'bevel', ...ROUND2D, spine: 'spine', sections: 'loftsections', length: 'n', w: 'n', h: 'n', r: 'n', cap_length: 'n' },
  ribbon: { path: 'spine', spine: 'spine', width: 'ncurve', thickness: 'ncurve', corner_radius: 'n', bevel: 'bevel' },
  extrude: { depth: 'canvas', min_depth: 'canvas', bevel: 'bevel' }, // bevel: shading-only soft edge (no width used)
  lathe: { simplify: 'canvas' },
  tube: SWEEP, sweep: SWEEP,
  greeble: GREEBLE,
  hull: { length: 'n', width: 'n', height: 'n', plan: [1], profile: [1, 2], panel_lines: { every: 'n', width: 'n', depth: 'n' }, plates: 'plates', carve: { depth: 'n' }, inset: 'n', shell: 'n', plan_left: [1], spine: 'spine', camber: 'n', branches: 'branches', bevel: 'bevel' }, // bevel: groove walls soft (shading only)
  truss: { from: 'v', to: 'v', length: 'n', l: 'n', w: 'n', h: 'n', bay: 'n', chord: 'n', brace: 'n' },
  beam: { from: 'v', to: 'v', s: 'n', size: 'n' },
  revolve: { profile: 'path2d', ...ROUND2D },
  dome: { r: 'n', h: 'n', ...ROUND2D }, // corner_radius / tolerance reach its computed profile (dome builds through revolve)
  rock: { w: 'n', h: 'n', d: 'n' },
  wing_panel: { span: 'n', root: 'n', chord: 'n', tip: 'n', sweep: 'n', thick: 'n', tip_thick: 'n', bevel: 'bevel' },
  airfoil: AIRFOIL,
  catwalk: { len: 'n', d: 'n', w: 'n', deck: 'n', rail_h: 'n', post_every: 'n' },
  landing_pad: { w: 'n', h: 'n' },
  decal: { px: 'n' },
  neon: { px: 'n', r: 'n' },
  sign: { w: 'n', h: 'n', d: 'n' },
  holo: { w: 'n', h: 'n' },
  fog_card: { w: 'n', h: 'n' },
  fx: { path: 'vv', speed: 'n', gravity: 'n', size: 'nv', length: 'n', radius: 'n', radius_spawn: 'n', range: 'n' }, // F1 faceted 3D effects (src/fx3d/part.js)
  rock_scatter: { size: 'nv', r: 'nv', box: 'v', h: 'n' }, // T2 (F1) src/fx3d/scatter.js
  god_ray: { w: 'n', h: 'n' },
  container: { w: 'n', h: 'n', d: 'n' },
  light: { range: 'n', size: 'v', bulb: 'n' },
  // marker data: the lengths walk_check and the place previews read (walk / room / collider / trigger / door / ladder / lift / screen areas, plume radius); other data keys are names and flags
  marker: { data: { w: 'n', d: 'n', h: 'n', r: 'n', len: 'n', rise: 'n', headroom: 'n', travel: 'n' } },
  // assemblies (kitparts.js, kitship.js, kitrooms.js)
  canopy: { len: 'n', length: 'n', w: 'n', h: 'n', sill: 'n' },
  engine: ENGINE, thruster: ENGINE,
  wing: WING, fin: WING,
  landing_gear: { h: 'n', r: 'n', door_w: 'n', door_d: 'n' },
  ramp: { w: 'n', len: 'n', length: 'n', thick: 'n' },
  cargo_door: { w: 'n', d: 'n', len: 'n', thick: 'n' },
  turret: TURRET, rotary_cannon: TURRET,
  hardpoint: { len: 'n', missile_r: 'n' },
  antenna: { h: 'n' },
  sensor_dome: { r: 'n' },
  rcs_quad: { s: 'n', size: 'n' },
  intake: { w: 'n', h: 'n', d: 'n', depth: 'n' },
  vent: { w: 'n', d: 'n' },
  armor_plate: { w: 'n', d: 'n', h: 'n' },
  container_rack: { size: 'v', gap: 'n', frame_size: 'n' },
  corridor: ROOM, room: ROOM, airlock: ROOM, bridge: ROOM, engine_room: ROOM, quarters: ROOM, cargo_bay: ROOM, hangar: ROOM, med_bay: ROOM, armoury: ROOM,
  door: { w: 'n', h: 'n', thick: 'n' },
  ladder: LADDER, ladder_cage: LADDER,
  lift: { w: 'n', d: 'n', travel: 'n' },
  seat: {}, stool: {}, chair: {}, terminal: {}, pilot_seat: {},
  console: { w: 'n' },
  tower: { h: 'n', w: 'n' },
  dish: { r: 'n', depth: 'n', mount_h: 'n' },
  tank: { r: 'n', h: 'n', leg_h: 'n' },
  silo: { r: 'n', h: 'n' },
  crane: { h: 'n', boom: 'n' },
  gantry: { span: 'n', h: 'n', trolley: 'n' },
  pipeline: { path: 'vv', r: 'n', supports: 'n' },
  scaffold: { w: 'n', d: 'n', h: 'n' },
  hangar_shell: { w: 'n', d: 'n', h: 'n', thick: 'n' },
  hab_module: { len: 'n', r: 'n' },
  rock_platform: { w: 'n', d: 'n', h: 'n' },
  shaft: { r: 'n', depth: 'n', walk_w: 'n' },
  atrium: { w: 'n', d: 'n', h: 'n', balcony: 'n' },
  bridge_walk: { len: 'n', w: 'n' },
  lift_shaft: { h: 'n', w: 'n', ride: 'n' },
  cable_web: { from: 'v', to: 'v', sag: 'n', spread: 'n' },
  pipe_wall: { w: 'n', h: 'n' },
  market_stall: { w: 'n', d: 'n', h: 'n' },
  sign_frame: { w: 'n', h: 'n', px: 'n', hang: 'n' },
  gun_pod: { len: 'n', r: 'n', barrel_len: 'n' },
  fairing: { len: 'n', w: 'n', h: 'n' },
  hinge: { len: 'n', r: 'n' },
  stair_run: { h: 'n', w: 'n', max_rise: 'n', going: 'n' },
  crate: { size: 'n', h: 'n' },
  barrel: { size: 'n' },
  figure: { h: 'n' },
  glazing: { inset: 'n', mullion: 'n', frame: 'n' },
  ring_door: { r: 'n' },
  screen_arm: { reach: 'n', w: 'n', h: 'n' },
  locker_wall: { w: 'n', h: 'n', d: 'n', y: 'n' },
  portal_arch: { w: 'n', h: 'n', chamfer: 'n', frame: 'n', d: 'n' },
  ship_wing: { ...AIRFOIL, root_x: 'n' }, ship_fin: { ...AIRFOIL, root_x: 'n' },
  ship_gear: { h: 'n', r: 'n', ground: 'n', ship_len: 'n', foot_size: 'n', door_w: 'n', door_d: 'n' },
  gear_set: { ground: 'n', ship_len: 'n', r: 'n', legs: 'vv', cg: 'n' },
  ship_engine: { r: 'n', len: 'n', nozzle_len: 'n', standoff: 'n' },
  ship_canopy: { len: 'n', w: 'n', h: 'n', frame: 'n', sill: 'n', tub_depth: 'n' },
  // scene documents (src/scene, package E1): placements, groups, scatter (at / cell: COMMON)
  model: SCENE_PLACE, group: SCENE_GROUP, scatter: SCENE_SCATTER,
  // curved architecture (src/arch, package E2): radii, spans, heights, widths, thicknesses, paths, window bands
  platform: { bevel: 'bevel', r: 'n', w: 'n', d: 'n', inner: 'n', points: 'path2d', ...ROUND2D, thickness: 'n', kerb_h: 'n', kerb_w: 'n', lip: 'n', depth: 'n', rail_h: 'n', post_every: 'n' },
  arc_beam: { bevel: 'bevel', r: 'n', span: 'n', rise: 'n', w: 'n', h: 'n', d: 'n' },
  colonnade: { bevel: 'bevel', path: 'vv', r: 'n', h: 'n', spacing: 'n', column_r: 'n', beam_w: 'n', beam_h: 'n' },
  canopy_roof: { bevel: 'bevel', path: 'vv', r: 'n', span: 'n', h: 'n', width: 'n', thickness: 'n', rise: 'n', camber: 'n', bow: 'n', roll: 'n', rib_every: 'n', rib_h: 'n' },
  curved_wall: { bevel: 'bevel', path: 'vv', r: 'n', length: 'n', h: 'n', thickness: 'n', windows: 'vv', mullion_every: 'n', mullion_w: 'n' },
  glass_tower: { bevel: 'bevel', w: 'n', d: 'n', h: 'n', points: 'path2d', ...ROUND2D, floor_h: 'n', slab: 'n', fin_depth: 'n' },
  railing: { bevel: 'bevel', path: 'vv', r: 'n', h: 'n', post_every: 'n' },
  kerb: { bevel: 'bevel', path: 'vv', r: 'n', w: 'n', h: 'n' },
  ramp_path: { bevel: 'bevel', path: 'vv', r: 'n', length: 'n', rise: 'n', w: 'n', thickness: 'n', rail_h: 'n', post_every: 'n' },
  stair_path: { bevel: 'bevel', path: 'vv', r: 'n', h: 'n', w: 'n', riser: 'n', tread: 'n', landing: 'n', thickness: 'n', rail_h: 'n', post_every: 'n' },
  // E3 ground and water (src/ground): the platform outline (r, w, d, inner, points), cells, joints, boards, depths
  paving: { path: 'vv', r: 'n', w: 'n', d: 'n', inner: 'n', points: 'path2d', ...ROUND2D, pitch: 'n', joint: 'n', border: 'n', inset: 'n', bands: 'vv', slab_t: 'n', fine: 'n' },
  deck: { path: 'vv', r: 'n', w: 'n', d: 'n', inner: 'n', points: 'path2d', ...ROUND2D, plank_w: 'n', gap: 'n', board_len: 'n', border: 'n', inset: 'n', plank_h: 'n', slab_t: 'n' },
  planter_bed: { bevel: 'bevel', path: 'vv', r: 'n', w: 'n', d: 'n', inner: 'n', points: 'path2d', ...ROUND2D, h: 'n', kerb_w: 'n', soil_drop: 'n', bench_w: 'n', seat_h: 'n' },
  pool: { bevel: 'bevel', path: 'vv', r: 'n', w: 'n', d: 'n', inner: 'n', points: 'path2d', ...ROUND2D, depth: 'n', freeboard: 'n', rim_w: 'n', floor_t: 'n', rim_h: 'n' },
  channel: { bevel: 'bevel', path: 'vv', r: 'n', length: 'n', w: 'n', depth: 'n', freeboard: 'n', rim_w: 'n', floor_t: 'n', rim_h: 'n' },
  fountain: { bevel: 'bevel', r: 'n', h: 'n', jet_h: 'n', depth: 'n', freeboard: 'n', rim_w: 'n', floor_t: 'n', rim_h: 'n' },
  // E4 vegetation (src/plants): heights, widths, radii, ground lines and outlines
  // (height / width: aliases of h / w)
  tree: { h: 'n', w: 'n', r: 'n', height: 'n', width: 'n' },
  shrub: { h: 'n', w: 'n', height: 'n', width: 'n' },
  hedge: { h: 'n', w: 'n', height: 'n', width: 'n', path: 'vv' },
  flower_bed: { h: 'n', w: 'n', d: 'n', r: 'n', height: 'n', width: 'n', outline: 'vv', kerb: { h: 'n', w: 'n', bevel: 'n' } },
  grass: { h: 'n', w: 'n', height: 'n', width: 'n' },
  potted_plant: { h: 'n', height: 'n', pot: { h: 'n', r: 'n' } },
  // P1 place parts (src/place): outlines, paths, heights, widths, pitches, radii, drawn centrelines and branches
  terrace: { points: 'path2d', w: 'n', d: 'n', h: 'n', bevel: 'n', kerb_h: 'n', kerb_w: 'n', clad_w: 'n', clad_t: 'n', openings: 'vv' },
  fence: { path: 'vv', h: 'n', post_every: 'n', post_w: 'n', rail_w: 'n', slat_w: 'n', gap: 'n', slat_t: 'n' },
  relief: { points: 'path2d', w: 'n', d: 'n', pitch: 'n', depth: 'n', guide: 'vv', origin: 'v', tile: 'nv', joint: 'n', step: 'n', thickness: 'n', inlays: 'vvv', rise: 'n' },
  marking: { path: 'vv', w: 'n', d: 'n', points: 'path2d', holes: 'vvv', r: 'n', dash: 'nv', size: 'n', lift: 'n', t: 'n' },
  branching: { paths: 'vvv', r: 'n', r_tip: 'n', length: 'n' },
  foliage: { points: 'vv', size: 'nv', card_size: 'n' },
  drawn_tree: { trunk: 'vv', h: 'n', r: 'n', r_top: 'n', limbs: 'vvv', length: 'n', r_tip: 'n', crown: 'n', card_size: 'n' },
  rock_stack: { size: 'n', sizes: 'nv' },
  tufts: { points: 'path2d', r: 'n', h: 'n', w: 'n', d: 'n' },
  liner: { stations: 'facetstations', t: 'n' }, // T1: a hull room's lining (src/arch/liner.js)
};
/** Options read by every builder / assembly that are not lengths. */
// (clip / deploy_clip: clip names; duration: seconds)
export const NOT_LENGTH_COMMON = ['type', 'name', 'id', 'parent', 'texture', 'textures', 'color', 'faces', 'top', 'bottom', 'side', 'cap', 'front', 'back', 'left', 'right', 'seed', 'segments', 'tile', 'style', 'glass', 'opacity', 'double_sided', 'hidden', 'canvas', 'frame', 'layer', 'region', 'overlay', 'sides', 'count', 'kind', 'dark', 'accent', 'glow', 'text', 'font', 'open', 'open_angle', 'pivot', 'at', 'density', 'texel_weight', 'px_size', 'clip', 'deploy_clip', 'duration', 'rotate', 'turn', 'scale', 'mirror', 'normals', 'crease', 'hard']; // normals: a mode; crease: degrees; hard: flag (P1.1)
/** Per-type options that are not lengths (counts, degrees, factors, fractions, flags, textures, canvas pixels). */
export const NOT_LENGTH = {
  extrude: ['alpha_threshold', 'center', 'depth_map', 'mode', 'levels', 'invert'],
  lathe: ['axis', 'smooth', 'wrap', 'profile'], // profile: canvas / texture name
  plane: ['facing'],
  housing: ['axis', 'angle'], web: ['from', 'to', 'shape', 'up'], // Y5
  body: ['of', 'angle', 'materials', 'wear', 'keep_edges'], // Y1: part ids, degrees, "keep", a flag
  limb: ['sides', 'up', 'collars.t', 'collars.path', 'plane', 'closed', 'shape', 'blend', 'angle', 'section_at.t', 'section_at.shape', 'paths.closed', 'paths.shape', 'paths.section_at.t', 'paths.section_at.shape'], // Y1: t = a share of the length
  cloth: ['plane', 'seed', 'flip_text', 'read_from', 'mark_style', 'ground', 'curl.edges', 'tone.amount'], // X4 (src/model/cloth.js): edge names, a 0..0.9 share
  facet: ['half', 'caps', 'panels', 'smooth', 'sharp'], // V3: half = flag, panels = station / point index ranges + colours
  plate: ['plane', 'grow', 'toward', 'rim_segments', 'wear'], // V3: toward = a direction; W3c: rim_segments = a count, wear = 0..1 + seed
  bp_loft: ['view', 'soft', 'wear'], // HS1: soft = 0 / 1 flags per section point
  bp_shape: ['view', 'taper', 'wear', 'fit_method'], // W3d: taper = depth scale factors; wear = 0..1 + seed
  wrap_decal: ['px', 'shapes', 'text', 'glow', 'read_from', 'up', 'screen', 'on', 'wrap', 'angle'], // Z1: directions, part ids, an axis name, degrees; shapes / text in 0..1 of the decal
  bp_decal: ['plane', 'px', 'flip', 'shapes', 'text', 'glow', 'atlas', 'read_from', 'up', 'screen'], // FM2: read_from / up = directions, screen = 0..1 graphics; // W3d: atlas = {px, shapes, text, glow} in 0..1 of the atlas // W3c: px = texture pixels; shapes / text in 0..1 of the quad
  figure_piece: ['blueprint', 'piece'], // O1: blueprint = metres by its own units, piece = an id
  sculpt: ['feature_angle', 'triangles', 'blueprint', 'shade', 'crease', 'relax'], // T2: relax = passes; // V3b: blueprint = metres by its own units
  form: ['form', 'blueprint', 'mass', 'checks', 'materials', 'wear'], // FM2: wear = 0..1 fractions (grime scale in metres stays as typed, like a blueprint material); FM1: form = metres by definition (like blueprint); mass = ids
  build_hull: ['blueprint', 'mode', 'cuts', 'round', 'chine', 'lens', 'materials', 'samples', 'around', 'section', 'triangles', 'feature_angle', 'layers', 'shade', 'crease', 'form'], // V3b: layers = blueprint metres: round / chine = fractions
  shell: ['half', 'smooth', 'sharp'], // W3: half = flag; smooth = counts; sharp = point indices
  cylinder: ['center', 'flat', 'u_offset', 'wrap', 'repeat'],
  arch: ['holes', 'point', 'solid', 'voxel'],
  vault: ['point', 'holes', 'solid', 'voxel'],
  stairs: ['riser', 'steps', 'tread'],
  rubble: ['flatness', 'tilt'],
  shape: ['plane', 'scale_end', 'spline', 'arc_segments'],
  loft: ['plane', 'scale_end', 'spline', 'arc_segments', 'around', 'rings', 'samples', 'caps', 'up', 'shape', 'n', 'thickness', 'camber', 'scale_along', 'twist', 'resample'], // P1.4 loft v2: counts, flags, factors, degrees; thickness / camber = airfoil ratios; resample = flag (A1)
  ribbon: ['bank', 'end', 'taper', 'up', 'rings', 'samples', 'edge_segments'], // crease: NOT_LENGTH_COMMON; bank: degrees; taper: fraction of the length
  balustrade: ['baluster'],
  box: ['holes', 'taper', 'panel', 'panel_tile', 'face', 'inset_side', 'inset_texture', 'plane', 'voxel'], // plane: "xz" | "xy"; voxel: ruins as voxels (flag)
  pillar: ['flat'], column: ['flat'],
  sweep: ['caps', 'closed', 'flat', 'segments_around', 'trim', 'twist', 'up', 'wrap', 'curve', 'smooth', 'smooth_profile', 'spline', 'arc_segments'],
  greeble: ['align', 'drop_lod', 'instanced', 'kinds', 'lod_drop'],
  hull: ['caps', 'groove', 'interp', 'openings', 'patch', 'plate_texture', 'rings', 'section', 'sections', 'uv', 'inner', 'rim', 'panel_lines.texture', 'panel_lines.from', 'panel_lines.to', 'panel_lines.rings', 'panel_lines.seams', 'panel_lines.mirror', 'carve.mask', 'carve.texture', 'nose', 'tail', 'max_at', 'belly', 'nose_y', 'tail_y', 'plateau', 'up'], // P1.4: preset shape words and fractions; inner / rim: textures; panel_lines from / to / rings / seams: fractions of the hull
  truss: ['axis', 'brace_texture', 'bracing', 'caps', 'frames', 'section', 'up'],
  beam: ['caps', 'up'],
  revolve: ['arc', 'inside', 'smooth', 'wrap', 'spline', 'arc_segments', 'wear'], // spline: point indices / flag; arc_segments: a count
  dome: ['rings', 'sphere', 'base', 'arc', 'inside', 'smooth', 'wrap', 'profile', 'spline', 'arc_segments'], // profile: computed by dome (its own r / h)
  rock: ['detail', 'flat_top', 'rough'],
  wing_panel: ['dihedral', 'root_cap', 'section'],
  catwalk: ['grate_color', 'kick', 'rail', 'rail_texture', 'rails', 'room'],
  landing_pad: ['hazard', 'light_color', 'lights', 'line', 'mark', 'round'],
  neon: ['backing', 'backing_color', 'spacing', 'strokes'],
  sign: ['bg', 'double'],
  fog_card: ['cross', 'dir', 'falloff', 'steps'],
  fx: ['life', 'loop', 't', 'dir', 'spread', 'drag', 'spin', 'hot', 'ramp', 'blend', 'shape', 'soft', 'socket'], // seconds, a direction, 0..1 amounts, colours, names
  rock_scatter: ['layout', 'kind', 'count', 'variants', 'spacing', 'colors', 'detail'], // T2: names, counts, colours, flags
  light: ['intensity', 'shadow', 'dir', 'cone', 'angle'],
  marker: ['dir'],
  decal: ['bg', 'color2', 'dir', 'len', 'stencil'],
  canopy: ['cockpit', 'hinge', 'ribs', 'rings', 'seat', 'seat_scale'],
  engine: ['housing', 'nozzle', 'petal_flare', 'petals', 'straps'],
  wing: ['dihedral', 'fold', 'fold_angle', 'nav_lights', 'section', 'side', 'vtol'],
  landing_gear: ['bay', 'deployed', 'door', 'foot', 'hull', 'piston', 'retract'],
  ramp: ['hazard', 'tread'],
  turret: ['barrel', 'barrels', 'scan'],
  hardpoint: ['missile', 'payload'],
  sensor_dome: ['dome'],
  vent: ['slats'],
  armor_plate: ['bolt', 'bolts', 'steps'],
  container_rack: ['colors', 'cols', 'fill', 'layers', 'rows'],
  corridor: ['cells', 'grate', 'greebles', 'len', 'shape', 'wall', 'cw', 'cd', 'ceiling', 'light_color', 'lights', 'pipes', 'ribs', 'room', 'trim'], // len: cell count
  room: ['room', 'cells', 'cw', 'cd', 'ribs', 'lights', 'pipes', 'light_color', 'trim', 'ceiling', 'seats', 'holo_text', 'core_color', 'metal', 'pipe', 'fabric', 'locker', 'rack', 'mark', 'inner_open', 'outer_open', 'floor', 'wall', 'grate'],
  door: ['hazard'],
  airlock: ['hazard'],
  ladder: ['grab'],
  lift: ['floor', 'rail'],
  seat: ['pad'], stool: ['pad'], chair: ['pad'],
  console: ['screen', 'screen_color', 'screens'],
  terminal: ['screen', 'small'],
  pilot_seat: ['leather'],
  tower: ['beacon', 'deck', 'platforms'],
  dish: ['mount', 'tilt'],
  tank: ['band', 'bands', 'ladder', 'legs'],
  silo: ['roof'],
  crane: ['cab'],
  pipeline: ['curve'],
  scaffold: ['levels'],
  hab_module: ['window'],
  rock_platform: ['deck', 'rock'],
  shaft: ['deck', 'levels'],
  atrium: ['deck', 'levels'],
  lift_shaft: ['floor'],
  cable_web: ['lamps', 'spread_seed', 'lamp_color'],
  pipe_wall: ['pipe'],
  market_stall: ['awning', 'counter', 'lamp', 'neon', 'sign', 'sign_color'],
  sign_frame: ['hang_color'],
  gun_pod: ['barrel', 'barrels'],
  fairing: ['groove', 'rings'],
  stair_run: ['rail', 'room'],
  crate: ['yaw'],
  figure: ['pose'],
  glazing: ['hull', 't', 'u', 'cols', 'rows'],
  screen_arm: ['angle', 'tilt', 'yaw', 'screen'],
  locker_wall: ['label', 'slots', 'covers', 'cols'],
  // E2 curved architecture: shape words, degrees (arc, gaps, bank, twist), fractions (taper, glass_ratio, setbacks), counts, flags, colours
  platform: ['shape', 'arc', 'edge', 'under', 'soffit', 'taper', 'ribs', 'railing', 'infill', 'gaps', 'rail_color', 'edge_color', 'walkable', 'instanced', 'glass_color', 'spline', 'arc_segments'],
  arc_beam: ['arc', 'section', 'edge_color', 'glass_color'],
  colonnade: ['arc', 'closed', 'curve', 'shaft', 'base', 'capital', 'beam', 'edge_color', 'instanced', 'glass_color'],
  canopy_roof: ['arc', 'closed', 'curve', 'taper', 'bank', 'end', 'panels', 'underside', 'edge_color', 'ribs', 'supports', 'side', 'support_every', 'glass_color'],
  curved_wall: ['arc', 'closed', 'curve', 'coping', 'edge_color', 'glass_color'],
  glass_tower: ['plan', 'glass_ratio', 'taper', 'twist', 'setbacks', 'crown', 'fins', 'core', 'edge_color', 'glass_color', 'spline', 'arc_segments'],
  railing: ['arc', 'closed', 'curve', 'infill', 'gaps', 'instanced', 'edge_color', 'glass_color'],
  kerb: ['arc', 'closed', 'curve', 'edge_color', 'glass_color'],
  ramp_path: ['arc', 'closed', 'curve', 'kerbs', 'edge_color', 'base', 'railing', 'infill', 'rail_color', 'walkable', 'instanced', 'glass_color'],
  stair_path: ['arc', 'closed', 'curve', 'max_steps', 'base', 'threshold', 'edge_color', 'railing', 'infill', 'rail_color', 'walkable', 'instanced', 'glass_color'],
  // E3 ground and water: shape words, degrees (arc, angle, dir), counts, flags, colours
  paving: ['shape', 'arc', 'curve', 'closed', 'pattern', 'angle', 'accent_line', 'slab', 'tint', 'walkable', 'color2', 'band', 'line', 'spline', 'arc_segments'],
  deck: ['shape', 'arc', 'curve', 'closed', 'dir', 'slab', 'walkable', 'color2', 'spline', 'arc_segments'],
  planter_bed: ['shape', 'arc', 'curve', 'closed', 'bench', 'collider', 'seat_color', 'soil_color', 'spline', 'arc_segments'],
  pool: ['shape', 'arc', 'curve', 'closed', 'sunk', 'collider', 'band', 'water_color', 'water_opacity', 'spline', 'arc_segments'],
  channel: ['arc', 'curve', 'closed', 'sunk', 'collider', 'band', 'water_color', 'water_opacity'],
  fountain: ['tiers', 'jets', 'sunk', 'collider', 'band', 'water_color', 'water_opacity'],
  // E4 vegetation: degrees, counts, fractions, names, colours, flags
  tree: ['lean', 'branches', 'age', 'fullness', 'blossom', 'detail', 'variants', 'palette', 'colors', 'shading'],
  shrub: ['fullness', 'detail', 'variants', 'palette', 'colors', 'shading', 'blossom'],
  hedge: ['fullness', 'detail', 'variants', 'palette', 'colors', 'shading', 'blossom', 'smooth'],
  flower_bed: ['fullness', 'detail', 'variants', 'palette', 'colors', 'shading', 'kerb.color'],
  grass: ['fullness', 'detail', 'variants', 'palette', 'colors', 'blades', 'shading'],
  potted_plant: ['plant', 'fullness', 'detail', 'variants', 'palette', 'colors', 'shading', 'pot.color', 'pot.shape'],
  // V1 ship parts: degrees, fractions of the chord / span, t/c ratios, counts, flags, role colours
  airfoil: ['sweep', 'thickness', 'tip_thickness', 'section', 'camber', 'le_radius', 'te_radius', 'twist', 'tip_shape', 'dihedral', 's', 'c', 'crease', 'caps'],
  ship_wing: ['sweep', 'thickness', 'tip_thickness', 'section', 'camber', 'le_radius', 'te_radius', 'twist', 'tip_shape', 'dihedral', 'tip_angle', 'tip_band', 'tip_color', 'surfaces', 'hinge', 'hardpoints', 'nav_lights', '_mirror'],
  ship_gear: ['mass', 'foot', 'bay', 'retract', 'deployed', 'strut', 'piston', 'door', 'marking', 'bay_patch'],
  gear_set: ['hull', 'layout', 'mass', 'foot', 'nose_foot', 'retract', 'deployed'],
  ship_engine: ['nacelle', 'intake', 'nozzle', 'mount', 'below', 'housing', 'cowl', 'trim', 'petals', 'detail', 'petal_flare'],
  ship_canopy: ['bars', 'hinge', 'cockpit', 'frame_color', 'glass_color', 'tub', 'seat', 'hull'],
  // P1 place parts: shape words, degrees (angle, spread, twist, rot, arc), counts, fractions and factors, ratios (tilt: rise per metre), flags, colours
  terrace: ['edge', 'walkable', 'side_color', 'edge_color'],
  fence: ['closed', 'style', 'rails', 'post_color'],
  relief: ['pattern', 'angle', 'profile', 'levels', 'jitter', 'tilt', 'inlay_color', 'color2', 'walkable'],
  marking: ['arc', 'rot'],
  branching: ['levels', 'split', 'spread', 'shrink', 'rise', 'section', 'twist', 'shading', 'plant'],
  foliage: ['blobs', 'tones', 'level', 'squash', 'role', 'color2', 'leaf', 'leaf2', 'shading', 'cards', 'card'],
  drawn_tree: ['flare', 'twist', 'lobes', 'levels', 'split', 'spread', 'shrink', 'rise', 'blobs', 'tones', 'level', 'squash', 'role', 'leaf', 'leaf2', 'moss', 'moss_color', 'foliage', 'shading', 'color2', 'cards', 'card'],
  rock_stack: ['shrink', 'squash', 'offset', 'detail', 'color2'],
  tufts: ['density', 'blades', 'color2'],
  liner: ['solid', 'true_normal'],
};
for (const [alias, base] of [['inset', 'box'], ['wall', 'box'], ['floor', 'box'], ['slab', 'box'], ['ledge', 'box'], ['corner', 'box'], ['tube', 'sweep'], ['cone', 'cylinder'], ['prism', 'cylinder'], ['god_ray', 'fog_card'], ['thruster', 'engine'], ['fin', 'wing'], ['rotary_cannon', 'turret'], ['ladder_cage', 'ladder'], ['ship_fin', 'ship_wing'], ...['airlock', 'bridge', 'engine_room', 'quarters', 'cargo_bay', 'hangar', 'med_bay', 'armoury'].map((k) => [k, 'room'])]) NOT_LENGTH[alias] = [...(NOT_LENGTH[alias] || []), ...NOT_LENGTH[base]];
/** Is option `key` of part type `type` classified (length or not length)? */
export function classified(type, key) {
  return !!(LENGTHS[type] && LENGTHS[type][key] !== undefined) || key in COMMON || NOT_LENGTH_COMMON.includes(key) || (NOT_LENGTH[type] || []).includes(key);
}
// ---------- lengths outside parts: model settings and action args ----------
// Scopes (dotted = nested objects). A kind that names a scope ("skeleton.bone") is converted by the
// matching converter below; "units" = already in model units (metres in smooth: the op multiplies by
// the model scale itself), listed so the static scan sees it classified.
export const SETTING_LENGTHS = {
  // skeleton request (art_model skeleton) and stored skeleton (def.skeleton)
  skeleton: { height: 'n', length: 'n', from: 'v', to: 'v', bones: 'skeleton.bone', constraints: 'skeleton.constraint', sockets: 'skeleton.socket', poses: 'skeleton.key', clips: 'skeleton.clip', cable: 'skeleton.cable' },
  'skeleton.bone': { head: 'v', tail: 'v' },
  'skeleton.constraint': { target: 'v' }, // [x,y,z]; a bone / key-target name stays
  'skeleton.socket': { at: 'v' },
  'skeleton.offset': { at: 'v' }, // pose / key / preview bone offsets {rot, at, scale}
  'skeleton.clip': { keys: 'skeleton.key', plant: 'skeleton.plant' },
  'skeleton.key': { bones: 'skeleton.offset', parts: 'skeleton.offset', ik: 'skeleton.key.ik', targets: 'v' },
  'skeleton.key.ik': { target: 'v', at: 'v' }, // [x,y,z] | {bone, at}
  'skeleton.plant': { ground: 'n', threshold: 'n' },
  'skeleton.cable': { r: 'n', r_end: 'n' },
  // skin (def.skin)
  skin: { blend: 'n', paint: 'skin.paint', shapes: 'skin.shape' },
  'skin.region': { box: 'vv', sphere: 'v', below: 'n', above: 'n' }, // sphere [x,y,z,r]: all four
  'skin.paint': { region: 'skin.region', box: 'vv', sphere: 'v', below: 'n', above: 'n' },
  'skin.shape': { sculpt: 'skin.sculpt' },
  'skin.sculpt': { move: 'v', inflate: 'n', about: 'v', box: 'vv', sphere: 'v', below: 'n', above: 'n' },
  // damage (def.damage)
  damage: { states: 'damage.state' },
  'damage.state': { regions: 'damage.region' },
  'damage.region': { at: 'v', r: 'n' },
  // art_model generate kind:"interior" (smooth ship: converted in kitops.js)
  'generate.interior': { cell: 'n', deck_h: 'n', margin: 'n', floor_y: 'n', window_gap: 'n' },
  // animate retarget: 3D length per 2D art_anim px
  'skeleton.retarget': { scale: 'n' },
  // export / bake / preview args
  'export.bake_ao': { distance: 'n', texel: 'n', bias: 'n' }, // texel = surface length per AO texel
  'export.lightmap': { texel: 'n' }, // surface length per lightmap texel
  'export.probes': { spacing: 'n' },
  'export.thickness': { distance: 'n' },
  'export.proxy': { cell: 'n' }, // collision / occluder box cell
  'export.cull': { rooms: 'export.cull.box', portals: 'export.cull.box', step: 'n', probe: 'n' },
  'export.cull.box': { min: 'v', max: 'v' },
  'export.damage': { texel: 'n' }, // surface length per damage mask texel
  // scene documents (src/scene/expand.js; converted through LENGTHS model / group / scatter and DEF_LENGTHS scene)
  scene: SCENE_SPEC,
  'scene.path': { points: 'vv', width: 'n' },
  'scene.region': { polygon: 'vv' },
  'scene.place': { at: 'v', ...SCENE_PLACE },
  'scene.transform': { at: 'v', cell: 'cell' },
  'scene.repeat': SCENE_REPEAT,
  'scene.repeat.kind': { step: 'nv', r: 'n', spacing: 'n', offset: 'n', start: 'n' },
  'scene.scatter': SCENE_SCATTER,
  'scene.override': SCENE_OVERRIDE,
  // remesh / decimate / boolean / cluster_lod / visibility: in model units already (x scale in meshops)
  mesh_op: { voxel: 'units', max_error: 'units', weld: 'units', step: 'units', probe: 'units', distances: 'units', cells: 'units', occluder: 'units' },
};
/** Settings / args that are not lengths (names, counts, degrees, factors, texels and pixels of an image, screen pixels). */
export const SETTING_NOT_LENGTH = {
  skeleton: ['template', 'fit', 'from_parts', 'library', 'ik', 'count', 'notes', 'k'],
  'skeleton.bone': ['parent', 'rotate', 'limits', 'name', 'children', 'rest', 'restQ'], // name..restQ: fields of the resolved bone (same variable)
  'skeleton.ik': ['bones', 'pole', 'orient', 'length'], // pole: a direction; length: of the bones list
  'skeleton.retarget': ['skeleton', 'clip', 'map', 'view'],
  'generate.interior': ['doors', 'seed', 'ship', 'textures', 'window_color', 'metres'], // metres: reply in metres (smooth ship)
  'skeleton.constraint': ['type', 'bone', 'from', 'weight', 'axis', 'up'], // axis / up: directions
  'skeleton.socket': ['bone', 'look', 'up'],
  'skeleton.offset': ['rot', 'scale'],
  'skeleton.clip': ['duration', 'loop', 'ease', 'close_ease', 'events', 'fps', 'retarget'],
  'skeleton.key': ['t', 'ease', 'pose', 'morphs'],
  'skeleton.key.ik': ['weight', 'pole', 'bone', 'q'],
  'skeleton.plant': ['chains'],
  'skeleton.cable': ['bones', 'chain', 'id', 'sides', 'texture', 'curve', 'segments'],
  skin: ['method', 'parts', 'rigid', 'smooth', 'falloff', 'exclude', 'subdivide', 'heat'], // falloff: an exponent
  'skin.region': ['all', 'part', 'falloff'], // region falloff: on / off
  'skin.paint': ['bone', 'mode', 'weight', 'canvas', 'iterations', 'view', 'channel', 'part', 'all', 'falloff'],
  'skin.shape': ['set', 'model', 'driver'], // set: a part patch in metres, converted where it is applied (variantOf)
  'skin.sculpt': ['scale', 'part', 'all', 'falloff'],
  'skin.driver': ['bone', 'axis', 'from', 'to', 'angle', 'weight'], // degrees
  damage: ['kind', 'seed', 'rigid', 'roles', 'inner', 'frame', 'sparks', 'palette', 'close'],
  'damage.state': ['name', 'amount', 'seed', 'features'],
  'damage.region': ['parts', 'amount'],
  'export.bake_ao': ['mode', 'samples', 'strength', 'levels', 'max_size', 'bent'], // max_size: image px
  'export.lightmap': ['padding', 'samples', 'bounce', 'direct', 'sun', 'sky', 'levels', 'dither', 'range', 'max_size', 'emissive'], // padding: lightmap texels
  'export.probes': ['samples', 'max'],
  'export.thickness': ['samples'],
  'export.impostor': ['layout', 'grid', 'angles', 'pitch', 'size', 'full'], // size: image px per cell
  'export.lod_screen': ['height', 'fov', 'px'], // screen pixels
  'export.proxy': ['type', 'max_boxes', 'hull_points'],
  'export.cull': ['depth'],
  'export.cull.box': ['name', 'cells', 'rooms'], // cells: grid cell indices
  'export.damage': ['mode', 'masks', 'vertex', 'profile', 'mask_channels', 'max_size', 'lods', 'max_bones'],
  scene: ['ground', 'seed', 'environment', 'vista', 'intent', 'leaves'], // intent (E8): what the place is meant to be (a word); environment (E6): a preset + overrides for the runtime; vista (E7): the far view (clouds, skyline, traffic): their lengths are metres in every style
  'scene.path': ['name', 'spline', 'walkable'],
  'scene.region': ['name', 'open'],
  'scene.place': ['model', 'name', 'side', 'align', 'on', 'next_to', 'float', 'walkable'], // on / next_to: names
  'scene.transform': ['rotate', 'scale', 'turn', 'yaw'],
  'scene.repeat': ['jitter_turn', 'skip', 'seed'],
  'scene.repeat.kind': ['count', 'angle', 'face', 'path', 'side'], // ring angle: degrees
  'scene.scatter': ['name', 'models', 'model', 'count', 'density', 'scale_range', 'on', 'slope_max', 'turn', 'seed', 'walkable'], // density: per 100 m2
  'scene.override': ['remove', 'on', 'model', 'yaw', 'turn', 'rotate', 'scale', 'float', 'next_to', 'side', 'align', 'walkable', 'cell'],
};
const SL = SETTING_LENGTHS;

/** Fields converted on every part (placement). */
// cell: [gx,gy,gz] grid cell index (times grid); kind "cell" = not converted (grid is). Room types
// read a NUMBER cell (their cell size, LENGTHS.room.cell), converted.
export const COMMON = { seat: { depth: 'n', gap: 'n', lip: 'n' }, paint_zones: 'paintzones', at: 'at', array: { step: 'nv', about: 'v' }, on_hull: { lift: 'n' }, transform: { translate: 'v', at: 'v', pivot: 'v' }, rotate_about: 'v', displace: 'displace', overlays: 'overlays', cell: 'cell', material: 'material', arc_wrap: { c: 'v', from: 'v', step: 'n' }, lining_wrap: { x0: 'n', step: 'n' } }; // T3 (B5): dir is a direction

const isNum = (x) => typeof x === 'number' || (typeof x === 'string' && x.trim() !== '' && Number.isFinite(Number(x)));
function conv(v, kind, k) {
  if (v === undefined || v === null) return v;
  const s = (x) => (isNum(x) ? Number(x) * k : x);
  if (kind === 'n') return isNum(v) ? Number(v) * k : v;
  if (kind === 'v' || kind === 'nv') return Array.isArray(v) ? v.map(s) : s(v);
  // a placement: [x,y,z] | {anchor:"wing_l.tip", offset?:[x,y,z]} (shipkit.js anchors; the offset is a length)
  if (kind === 'at') return Array.isArray(v) ? v.map(s) : v && typeof v === 'object' && Array.isArray(v.offset) ? { ...v, offset: v.offset.map(s) } : s(v);
  if (kind === 'vv') return Array.isArray(v) ? v.map((r) => (Array.isArray(r) ? r.map(s) : s(r))) : v;
  if (Array.isArray(kind)) return Array.isArray(v) ? v.map((r) => (Array.isArray(r) ? r.map((x, i) => (kind.includes(i) ? s(x) : x)) : r)) : v;
  if (kind === 'bevel') return isNum(v) ? Number(v) * k : v && typeof v === 'object' ? { ...v, ...(v.width !== undefined ? { width: s(v.width) } : {}) } : v;
  if (kind === 'broken') return v && typeof v === 'object' ? { ...v, ...(v.step !== undefined ? { step: s(v.step) } : {}), ...(v.amount !== undefined ? { amount: s(v.amount) } : {}) } : v;
  if (kind === 'insets') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? convFields(x, { rect: 'v', depth: 'n', chamfer: 'n' }, k) : x)) : v;
  if (kind === 'greeble') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? convFields(x, GREEBLE, k) : x)) : v && typeof v === 'object' ? convFields(v, GREEBLE, k) : v;
  if (kind === 'plates') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? convFields(x, { lift: 'n' }, k) : x)) : v;
  if (kind === 'boxes') return Array.isArray(v) ? v.map((o) => (o && typeof o === 'object' ? convFields(o, { min: 'v', max: 'v' }, k) : o)) : v;
  if (kind === 'overlays') return Array.isArray(v) ? v.map((o) => (o && typeof o === 'object' ? convFields(o, { falloff: 'n', detail: 'n', noise: 'n', lift: 'n' }, k) : o)) : v;
  if (kind === 'room_openings') return v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([side, list]) => [side, Array.isArray(list) ? list.map((o) => (o && typeof o === 'object' ? convFields(o, { w: 'n', h: 'n', sill: 'n' }, k) : o)) : list])) : v;
  if (kind === 'displace') {
    if (isNum(v)) return Number(v) * k;
    return v && typeof v === 'object' ? convFields(v, { scale: 'n', bias: 'n', tolerance: 'n' }, k) : v;
  }
  if (kind === 'path2d') return Array.isArray(v) ? v.map((pt) => (Array.isArray(pt) ? pt.map((x, i) => (i < 3 && isNum(x) ? Number(x) * k : i === 2 && x && typeof x === 'object' && !Array.isArray(x) ? convFields(x, PATH2D_POINT, k) : x)) : pt)) : v;
  if (kind === 'material') return v && typeof v === 'object' && !Array.isArray(v) ? materialLengths(v, k) : v;
  if (kind === 'parts') return Array.isArray(v) ? v.map((p) => partToInternal(p, k)) : v; // a scene group's own parts
  if (kind === 'scene.overrides') return isObj(v) ? Object.fromEntries(Object.entries(v).map(([n, o]) => [n, isObj(o) ? convFields(o, SCENE_OVERRIDE, k) : o])) : v;
  if (kind === 'scene.avoid') return Array.isArray(v) ? v.map((o) => (isObj(o) ? convFields(o, { circle: 'v', polygon: 'vv' }, k) : o)) : v;
  // P1.4: spine = [[x,y,z],..] or {points, tangents (directions, kept), curve, closed}
  if (kind === 'spine') return Array.isArray(v) ? conv(v, 'vv', k) : v && typeof v === 'object' ? { ...v, ...(v.points !== undefined ? { points: conv(v.points, 'vv', k) } : {}) } : v;
  // a length or a length curve [[t, v, v2?], ..] (t is a fraction)
  // three shapes: a number, a flat list of values evenly spaced along the spine (every value is a
  // length), rows [[t, v, v2?], ..] (t is a fraction, the rest lengths). Mixed lists stay as given
  // (the builder rejects them).
  if (kind === 'ncurve') {
    if (isNum(v)) return Number(v) * k;
    if (!Array.isArray(v)) return v;
    if (v.every((x) => isNum(x))) return v.map(s);
    if (v.every((r) => Array.isArray(r))) return v.map((r) => r.map((x, i) => (i > 0 ? s(x) : x)));
    return v;
  }
  if (kind === 'vvv') return Array.isArray(v) ? v.map((x) => conv(x, 'vv', k)) : v;
  if (kind === 'chamfer') return isNum(v) ? Number(v) * k : v && typeof v === 'object' ? convFields(v, { w: 'n', h: 'n' }, k) : v;
  if (kind === 'paintzones') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? convFields(x, { x_above: 'n', x_below: 'n', y_above: 'n', y_below: 'n', z_above: 'n', z_below: 'n' }, k) : x)) : v;
  // V3b: blueprint-style points ([u,v] or arcs {c, r, a0, a1, n}); sculpt shapes; build_hull sections and path entries
  if (kind === 'bppts') return Array.isArray(v) ? v.map((p) => (Array.isArray(p) ? p.map(s) : p && typeof p === 'object' ? convFields(p, { c: 'v', r: 'n' }, k) : p)) : v;
  if (kind === 'bpholes') return Array.isArray(v) ? v.map((h) => conv(h, 'bppts', k)) : v;
  if (kind === 'sculptstations') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? convFields(x, { z: 'n', w: 'n', top: 'n', bottom: 'n', h: 'n', x: 'n', y: 'n' }, k) : x)) : v;
  if (kind === 'hullsections') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? convFields(x, { z: 'n' }, k) : x)) : v;
  if (kind === 'hullpaths') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? convFields(x, { blend: 'n', sections: 'hullsections' }, k) : x)) : v && typeof v === 'object' ? convFields(v, { blend: 'n', sections: 'hullsections' }, k) : v;
  if (kind === 'sculptshapes') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? convFields(x, SCULPT_SHAPE, k) : x)) : v;
  if (kind === 'facetplates') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? convFields(x, { inset: 'n', t: 'n', chamfer: 'chamfer' }, k) : x)) : v;
  if (kind === 'marks') return Array.isArray(v) ? v.map((x) => (isObj(x) ? convFields(x, MARK_FIELDS, k) : x)) : v; // X4 markings (src/model/marks.js)
  if (kind === 'limbpaths') return Array.isArray(v) ? v.map((x) => (isObj(x) ? convFields(x, { pts: 'vv', w: 'n', h: 'n', chamfer: 'n', section_at: 'limbsections' }, k) : conv(x, 'vv', k))) : v; // Y1: a path is [[u,v],..] or {pts, w?, h?, ..}
  if (kind === 'bodyfeatures') return scaleFeatures(v, k); // Y5 (src/model/featurescale.js)
  if (kind === 'housingstack') return scaleStack(v, k);
  if (kind === 'housingcuts') return scaleCuts(v, k);
  if (kind === 'limbcollars') return Array.isArray(v) ? v.map((x) => (isObj(x) ? convFields(x, { w: 'n', len: 'n', chamfer: 'n' }, k) : x)) : v; // Y5
  if (kind === 'limbsections') return Array.isArray(v) ? v.map((x) => (isObj(x) ? convFields(x, { w: 'n', h: 'n', chamfer: 'n' }, k) : x)) : v; // Y1
  if (kind === 'clothlines') return Array.isArray(v) ? v.map((x) => (isObj(x) ? convFields(x, { from: 'v', to: 'v', h: 'n', w: 'n' }, k) : x)) : v;
  if (kind === 'bpquads') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? convFields(x, { size: 'nv', at: 'v', relief: { h: 'nv' } }, k) : x)) : v; // W3d: bp_decal atlas quads
  if (kind === 'bpfits') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? convFields(x, { points: 'vv', holes: 'vvv', depth: 'v', stations: 'vv' }, k) : x)) : v; // W3d: bp_shape fit
  if (kind === 'platelayers') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? convFields(x, { inset: 'n', rise: 'n', chamfer: 'chamfer', holes: 'vvv' }, k) : x)) : v;
  if (kind === 'shellpanels') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? convFields(x, { z: 'v', gap: 'n', t: 'n', inset: 'n', chamfer: 'n', rake: 'nv' }, k) : x)) : v;
  if (kind === 'facetframe') return isNum(v) ? Number(v) * k : v && typeof v === 'object' ? convFields(v, { w: 'n', size: 'n' }, k) : v;
  if (kind === 'facetstations') return Array.isArray(v) ? v.map((x) => (Array.isArray(x) ? [s(x[0]), conv(x[1], 'vv', k)] : x && typeof x === 'object' ? convFields(x, { z: 'n', points: 'vv' }, k) : x)) : v;
  if (kind === 'loftsections') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' && !Array.isArray(x) ? convFields(x, LOFT_SECTION, k) : x)) : v;
  if (kind === 'branches') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' && !Array.isArray(x) ? convFields(x, { ...LENGTHS.hull, at: 'v' }, k) : x)) : v;
  if (kind && typeof kind === 'object') return v && typeof v === 'object' && !Array.isArray(v) ? convFields(v, kind, k) : v;
  return v;
}
/** path2d point options: r / chamfer lengths, bezier / quad control points; n / segments (counts) and spline (flag) stay. */
const PATH2D_POINT = { r: 'n', chamfer: 'n', bezier: 'vv', quad: 'v' };
/** One loft v2 section: outline points and named-shape sizes, offset; at / scale / twist / n / thickness / camber are fractions, factors, degrees. */
/** V3b sculpt shape fields that are lengths (power, round, chine, normal, kind, op are not). */
const SCULPT_SHAPE = { at: 'v', blend: 'n', stations: 'sculptstations', r: 'nv', r_end: 'n', from: 'v', to: 'v', size: 'nv', radius: 'n', h: 'n', pts: 'bppts', holes: 'bpholes', depth: 'nv', sections: 'hullsections' };
const LOFT_SECTION = { points: 'path2d', w: 'n', h: 'n', r: 'n', offset: 'v', corner_radius: 'n', radius: 'n', tolerance: 'n' };
function convFields(o, table, k) {
  const out = { ...o };
  for (const [f, kind] of Object.entries(table)) if (out[f] !== undefined && kind !== 'canvas') out[f] = conv(out[f], kind, k);
  return out;
}
/**
 * One part, metres -> internal units (k = units per metre). extrude / lathe: one canvas pixel =
 * px_size metres (default 1/32 m, the pixel equivalent); their metre lengths (depth, min_depth,
 * simplify) become canvas pixels, and _canvas_scale (internal units per canvas pixel) is applied to
 * the built mesh when px_size is set.
 */
export function partToInternal(p, k) {
  if (!p || typeof p !== 'object') return p;
  let q = convFields(p, COMMON, k);
  if (Array.isArray(p.pivot) && p.pivot.length === 3) q.pivot = p.pivot.map((x) => (isNum(x) ? Number(x) * k : x));
  const t = LENGTHS[p.type];
  if (t) q = convFields(q, t, k);
  if (p.type === 'extrude' || p.type === 'lathe') {
    const perPx = p.px_size !== undefined ? Number(p.px_size) * k : 1; // internal units per canvas pixel
    for (const [f, kind] of Object.entries(t)) if (kind === 'canvas' && isNum(q[f])) q[f] = (Number(q[f]) * k) / perPx;
    if (perPx !== 1) q._canvas_scale = perPx;
    delete q.px_size;
  }
  return q;
}
const atOf = (o, k) => (o && typeof o === 'object' && Array.isArray(o.at) ? { ...o, at: o.at.map((x) => (isNum(x) ? Number(x) * k : x)) } : o);
const mapVals = (o, fn) => (o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([n, v]) => [n, fn(v)])) : o);
/** pose / clip-key {parts:{<node>:{at}}} offsets: metres -> internal (k = 32) or back (k = 1/32). */
export function partsOffsets(parts, k) { return mapVals(parts, (o) => atOf(o, k)); }
const partsAt = (x, k) => (x && typeof x === 'object' && x.parts && typeof x.parts === 'object' ? { ...x, parts: partsOffsets(x.parts, k) } : x);

/**
 * Smooth definition (metres) -> internal definition (32 units per metre). Pixel and
 * already-internal definitions are returned unchanged. The stored definition is never mutated.
 */
export function toInternal(def) {
  if (!def || !isSmooth(def) || isInternal(def)) return def;
  const spec = classSpec(def), k = UNITS_PER_METRE;
  const out = scaleLengths({ ...def, grid: def.grid ?? 1 }, k);
  Object.assign(out, { scale: k, class: spec.name, texel_density: spec.texel_density });
  Object.defineProperty(out, INTERNAL, { value: true, enumerable: true });
  return out;
}
/**
 * THE table of stored-definition fields that carry lengths: field -> {k: (value, k, def) -> value,
 * expand}. Every reader goes through it: toInternal (expand: true fields; the others stay metres in
 * the expanded definition and are converted where they are applied: morph set patches in variantOf,
 * unwrap options in uvops.js unwrapOpts), the style switch (all fields, scaleLengths(def, k, {all})),
 * the size warning, and DEF_FIELDS.converted (= its keys, checked by the definition-read scan). A field
 * listed here cannot be skipped by any of them.
 */
export const DEF_LENGTHS = {
  grid: { expand: true, k: (v, k) => (isNum(v) ? Number(v) * k : v) },
  uv_origin: { expand: true, k: (v, k) => conv(v, 'v', k) },
  origin: { expand: true, k: (v, k) => (Array.isArray(v) ? conv(v, 'v', k) : v) }, // origin: "parts" | [x,y,z]
  merge: { expand: true, k: (v, k) => (isObj(v) && v.weld !== undefined ? { ...v, weld: conv(v.weld, 'n', k) } : v) },
  overlays: { expand: true, k: (v, k) => conv(v, 'overlays', k) },
  parts: { expand: true, k: (v, k) => (Array.isArray(v) ? v.map((p) => partToInternal(p, k)) : v) },
  sockets: { expand: true, k: (v, k) => mapVals(v, (s) => atOf(s, k)) },
  poses: { expand: true, k: (v, k) => mapVals(v, (p) => partsAt(p, k)) },
  clips: { expand: true, k: (v, k) => mapVals(v, (c) => (c && Array.isArray(c.keys) ? { ...c, keys: c.keys.map((x) => partsAt(x, k)) } : c)) },
  weapon: { expand: true, k: (v, k) => (isObj(v) ? weaponToInternal(v, k) : v) },
  cull: { expand: true, k: (v, k) => cullK(v, k) },
  skeleton: { expand: true, k: (v, k) => skeletonLengths(v, k) },
  skin: { expand: true, k: (v, k) => skinLengths(v, k) },
  damage: { expand: true, k: (v, k) => damageLengths(v, k) },
  materials: { expand: true, k: (v, k) => mapVals(v, (m) => materialLengths(m, k)) },
  morphs: { expand: false, k: (v, k, def) => mapVals(v, (m) => (isObj(m) && isObj(m.set) ? { ...m, set: setLengths(def.parts || [], m.set, k) } : m)) },
  unwrap: { expand: false, k: (v, k) => unwrapLengths(v, k) },
  scene: { expand: true, k: (v, k) => sceneLengths(v, k) },
};
/** def.scene (package E1) lengths times k: path points and widths, region and zone polygons. */
export function sceneLengths(sc, k) {
  if (!isObj(sc)) return sc;
  const out = { ...sc };
  if (Array.isArray(sc.paths)) out.paths = sc.paths.map((p) => objK(p, SL['scene.path'], k));
  for (const f of ['regions', 'zones']) if (Array.isArray(sc[f])) out[f] = sc[f].map((r) => objK(r, SL['scene.region'], k));
  // open: names (kept) or polygons [[x,z],..] (lengths)
  if (Array.isArray(sc.open)) out.open = sc.open.map((o) => (Array.isArray(o) ? conv(o, 'vv', k) : o));
  return out;
}
/**
 * Every length of a definition times k (k = 32: metres -> internal units; k = 1/32: pixel px ->
 * metres). Driven by DEF_LENGTHS: by default the fields an expanded definition converts (expand:
 * true); {all: true} converts every stored length (the style switch). Returns a new definition; the
 * input is not mutated.
 */
export function scaleLengths(def, k, { all = false } = {}) {
  const out = { ...def };
  for (const [f, e] of Object.entries(DEF_LENGTHS)) if (def[f] !== undefined && def[f] !== null && (all || e.expand)) out[f] = e.k(def[f], k, def);
  return out;
}
/** Unwrap option lengths (metres in smooth) times k; joint widths in whole px when k >= 1 (at least 1). */
export const UNWRAP_LENGTHS = { max_island: 'n', cohesion: { ao: { distance: 'n' }, contact: { width: 'n' }, grime: { height: 'n', noise: 'n' }, overlays: 'list:noise', courses: { h: 'n', len: 'n', joint: 'int' } } };
export function unwrapLengths(spec, k, table = UNWRAP_LENGTHS) {
  if (!isObj(spec)) return spec;
  const out = { ...spec };
  const num = (v) => v !== undefined && v !== null && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v));
  for (const [f, kind] of Object.entries(table)) {
    const v = spec[f];
    if (kind === 'n' && num(v)) out[f] = Number(v) * k;
    else if (kind === 'int' && num(v)) out[f] = k >= 1 ? Math.max(1, Math.round(Number(v) * k)) : Number(v) * k;
    else if (kind === 'list:noise' && Array.isArray(v)) out[f] = v.map((x) => (isObj(x) && num(x.noise) ? { ...x, noise: Number(x.noise) * k } : x));
    else if (typeof kind === 'object') out[f] = unwrapLengths(v, k, kind);
  }
  return out;
}
/** weapon setting lengths: grip / attachment points {part, at}, carry state offsets at, standoff. */
function weaponToInternal(w, k) {
  const pt = (v) => atOf(v, k); // socket names stay as they are
  const out = { ...w };
  if (w.grips && typeof w.grips === 'object') out.grips = mapVals(w.grips, pt);
  if (w.attachments && typeof w.attachments === 'object') out.attachments = mapVals(w.attachments, (a) => (a && typeof a === 'object' ? { ...a, ...Object.fromEntries(['grip_support', 'muzzle', 'optic'].filter((f) => a[f] !== undefined).map((f) => [f, pt(a[f])])) } : a));
  if (w.states && typeof w.states === 'object') out.states = mapVals(w.states, pt);
  if (isNum(w.standoff)) out.standoff = Number(w.standoff) * k;
  return out;
}
const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
const objK = (o, table, k) => (isObj(o) ? convFields(o, table, k) : o);
const regionK = (r, k) => objK(r, SL['skin.region'], k);
/** bone offsets {<bone>: {rot, at, scale}} */
const offsetsK = (o, k) => (isObj(o) ? mapVals(o, (x) => atOf(x, k)) : o);
/** ik goal of a clip key: [x,y,z] | {target:[x,y,z] | {bone, at}, weight?, pole?} | {bone, at} */
function ikGoalK(s, k) {
  if (Array.isArray(s)) return conv(s, 'v', k);
  if (!isObj(s)) return s;
  if (s.target === undefined) return atOf(s, k);
  return { ...s, target: Array.isArray(s.target) ? conv(s.target, 'v', k) : atOf(s.target, k) };
}
/** One skeleton clip key / pose: bone (or parts) offsets, ik goals, named targets. */
function skelKeyK(key, k) {
  if (!isObj(key)) return key;
  const out = { ...key };
  for (const f of ['bones', 'parts']) if (isObj(key[f])) out[f] = offsetsK(key[f], k);
  if (isObj(key.ik)) out.ik = mapVals(key.ik, (s) => ikGoalK(s, k));
  if (isObj(key.targets)) out.targets = mapVals(key.targets, (p) => conv(p, 'v', k));
  return out;
}
/** A skeleton clip: keys + plant {ground, threshold}. */
export function skelClipLengths(c, k) {
  if (!isObj(c)) return c;
  const out = { ...c };
  if (Array.isArray(c.keys)) out.keys = c.keys.map((x) => skelKeyK(x, k));
  if (isObj(c.plant)) out.plant = convFields(c.plant, SL['skeleton.plant'], k);
  return out;
}
/**
 * Skeleton (request or stored) lengths times k: height / length / from / to (templates), bone head /
 * tail, constraint targets, sockets, poses, clips, cable radii. Degrees, limits, directions stay.
 */
export function skeletonLengths(sk, k) {
  if (!isObj(sk)) return sk;
  const out = convFields(sk, { height: 'n', length: 'n', from: 'v', to: 'v' }, k);
  if (isObj(sk.bones)) out.bones = mapVals(sk.bones, (b) => objK(b, SL['skeleton.bone'], k));
  if (Array.isArray(sk.constraints)) out.constraints = sk.constraints.map((c) => (isObj(c) && Array.isArray(c.target) ? { ...c, target: conv(c.target, 'v', k) } : c));
  if (isObj(sk.sockets)) out.sockets = mapVals(sk.sockets, (s) => atOf(s, k));
  if (isObj(sk.poses)) out.poses = mapVals(sk.poses, (p) => skelKeyK(p, k));
  if (isObj(sk.clips)) out.clips = mapVals(sk.clips, (c) => skelClipLengths(c, k));
  if (isObj(sk.cable)) out.cable = convFields(sk.cable, SL['skeleton.cable'], k);
  return out;
}
/** Skin lengths times k: blend, paint regions, sculpt regions + move / inflate / about. */
export function skinLengths(skin, k) {
  if (!isObj(skin)) return skin;
  const out = convFields(skin, { blend: 'n' }, k);
  if (Array.isArray(skin.paint)) out.paint = skin.paint.map((op) => (isObj(op) ? { ...regionK(op, k), ...(isObj(op.region) ? { region: regionK(op.region, k) } : {}) } : op));
  if (isObj(skin.shapes)) out.shapes = mapVals(skin.shapes, (s) => (isObj(s) && Array.isArray(s.sculpt) ? { ...s, sculpt: s.sculpt.map((o) => objK(o, SL['skin.sculpt'], k)) } : s));
  return out;
}
/** Damage lengths times k: state regions {at, r}. */
export function damageLengths(d, k) {
  if (!isObj(d) || !Array.isArray(d.states)) return d;
  return { ...d, states: d.states.map((s) => (isObj(s) && s.regions !== undefined ? { ...s, regions: [].concat(s.regions).map((r) => objK(r, SL['damage.region'], k)) } : s)) };
}
/**
 * Material spec lengths times k (model materials and part material objects): transmission thickness,
 * transmission attenuation distance, height scale / bias (a number height = its scale). Factors,
 * colours, degrees and detail.scale (detail texels per base texel) stay.
 */
export function materialLengths(m, k) {
  if (!isObj(m)) return m;
  const out = { ...m };
  if (isObj(m.transmission)) {
    out.transmission = convFields(m.transmission, { thickness: 'n' }, k);
    if (isObj(m.transmission.attenuation)) out.transmission.attenuation = convFields(m.transmission.attenuation, { distance: 'n' }, k);
  }
  if (isNum(m.height)) out.height = Number(m.height) * k;
  else if (isObj(m.height)) out.height = convFields(m.height, { scale: 'n', bias: 'n' }, k);
  return out;
}
/** cull {rooms, portals, step, probe} lengths times k (cells are grid indices). */
const cullK = (c, k) => (isObj(c) ? convFields(c, { rooms: 'boxes', portals: 'boxes', step: 'n', probe: 'n' }, k) : c);

/**
 * A part patch set {<part index|name>: {..fields}} written in metres -> internal units, resolved
 * against `parts` (the expanded part list the patch is applied to, as in pixel); the target part's
 * type (or the patch's own type) picks the length table. Used by morph / preview variants (set).
 */
export function setToInternal(parts, set) { return setLengths(parts, set, UNITS_PER_METRE); }
/** A part patch set's lengths times k (types resolved against parts, as setToInternal). */
export function setLengths(parts, set, k) {
  if (!set || typeof set !== 'object') return set;
  const out = {};
  for (const [key, patch] of Object.entries(set)) {
    if (!patch || typeof patch !== 'object') { out[key] = patch; continue; }
    const p = /^\d+$/.test(key) ? parts[Number(key)] : parts.find((x) => x && (x.name === key || x.id === key));
    const type = patch.type ?? p?.type;
    const { type: _t, ...q } = partToInternal({ ...patch, type }, k);
    out[key] = patch.type !== undefined ? { ...q, type } : q;
  }
  return out;
}
// ---------- action args ----------
// Every art_model / art_fp op that loads a model is listed (test/style.test.js discovers them from the
// op registry and fails on an op or an arg read missing here). lengths = metres in smooth, converted
// at the op boundary (modelops.js wraps every op) before the op runs: {key: kind}, kind = n | v |
// offsets ({<node|bone>: {rot, at, scale}}) | camera (a view name or {pos, look, fov}) | cameras (a
// list of them) | cull | a SETTING_LENGTHS scope. stored = kept in the definition as typed (metres,
// converted when the definition is expanded). units = already model units (= metres in smooth: the op
// multiplies by the model scale). self = the op converts it itself (named there). not = no length
// (names, counts, degrees, seconds, factors, flags, image / screen pixels).
const POSE_ARGS = { parts: 'offsets', bones: 'offsets', pivot: 'v' };
const BAKE_ARGS = { bake_ao: 'export.bake_ao', lightmap: 'export.lightmap', thickness: 'export.thickness' };
export const ACTION_ARGS = {
  _common: { not: ['name', 'out', 'overwrite', 'delete', 'size', 'path', 'preview', 'fps', 'frames', 'duration', 'loop', 'clip', 'clips', 'pose', 'morph', 'only', 'hide', 'columns', 'canvas', 'seed', 'kind', 'part', 'fov', 'damage'] },
  model_preview: { lengths: { ...POSE_ARGS, ...BAKE_ARGS, ao: 'export.bake_ao', view: 'camera', views: 'cameras', cull: 'cull', shots: 'shots', fog: 'fog', figure: 'vv', floor: 'n', at: 'v', cut: 'n', ground: 'n' }, not: ['bake', 'bump', 'channel', 'lod', 'lods', 'mood', 'pom', 'renderer', 'lighting', 'light_follow', 'background', 'sky', 'env', 'look', 'fx_time', 'post', 'facet_sky', 'set', 'light', 'match', 'width', 'height', 'aspect', 'frame'] }, // FM1: width / height / aspect = output pixels (size:[w,h] too), frame = part ids // set / light / match (RL1): a presentation set, extra lights and a reference image; their lengths are metres in every style (never converted, like env); // fx_time / post / facet_sky (F1): seconds, a camera look (dof focus in metres in every style, like env), a sky preset; look (V3c): a presentation look name (an env preset); env (E6): a preset name or {preset, ...overrides}, its lengths are metres in every style (never converted); damage: a state name; renderer / lighting / background: the three.js preview (P0.3); shots / fog / figure / sky / floor / at / cut: place previews (E0); ground (X3): the match's ground plane height (or true = the model's lowest point): shots {height}, fog {start, end (near, far), density per metre}, figure [[x, z] | [x, y, z]], floor, at [x, z], cut (a height) are lengths, sky is colours
  model_render: { lengths: { ...POSE_ARGS, ...BAKE_ARGS, camera: 'camera', view: 'camera', views: 'cameras', cull: 'cull' }, not: ['angles', 'animation', 'light', 'margin', 'outline', 'quantize', 'sweep', 'zoom'], self: ['hold'] }, // margin: frame px; hold: holdSetup works on unitDef
  model_export: { lengths: { ...POSE_ARGS, ...BAKE_ARGS, probes: 'export.probes', collision: 'export.proxy', occluder: 'export.proxy', cull: 'cull', damage: 'export.damage' }, not: ['atlas', 'budget', 'bump', 'impostor', 'instances', 'lod_mode', 'lod_screen', 'lods', 'max_bones', 'normal_maps', 'packing', 'profile', 'socket_prefix', 'split', 'static', 'stats', 'tangents', 'up', 'uv2', 'uv3', 'vertex_colors', 'walk', 'scale', 'wind'] }, // scale: refused in smooth; wind: a flag (E4 plants)
  model_check: { lengths: { ...POSE_ARGS }, not: ['carries', 'limit', 'visibility', 'page'], self: ['hold'] }, // page: scene check pages
  model_animate: { stored: ['keys', 'plant'], not: ['events'], self: ['hold', 'retarget', 'lock'] }, // retarget.scale: skelAnimate; O2: lock at = metres, read by figurehands.js withLocks (keys stay metres)
  model_pose: { stored: ['parts', 'bones'], not: ['base', 'views', 'pieces', 'skeleton', 'skin', 'class', 'reply'], self: ['sheet', 'grip', 'ik', 'hands', 'fp'] }, // O2: fp = model_figure's (reached through the shared file); hands {grip: r} = metres (figurehands.js); O1: sheet / grip / ik are metres converted in figureops.js (figurePose); views = names; pieces / skeleton / skin / class are model_figure's (same file)
  model_figure: { not: ['pieces', 'skeleton', 'skin', 'class', 'reply'], self: ['fp'] }, // O1: everything it reads is in the blueprint (metres by its own units); O2: fp at / eye / grips r = metres (figurefp.js), skin goes to model_skin
  model_boolean: { lengths: { view: 'camera' }, not: ['method', 'op', 'with'] },
  model_compare: { not: ['refs', 'bg', 'tol', 'inner', 'level', 'history', 'blueprint', 'image', 'views', 'size', 'path', 'edges', 'edge_angle', 'fit', 'perspective', 'yaw', 'pitch', 'pose', 'tolerance', 'edge_weight', 'all', 'box', 'seed', 'edge', 'backdrop', 'select', 'threshold', 'overlay', 'mask', 'roi', 'pairs', 'hint_tol', 'fov'] }, // FM1: mask = an image path, roi = fractions, pairs = image px + world metres (by definition), hint_tol / fov = degrees; X1: all flag; box / seed / overlay = image px, edge / threshold = gradient / luma levels, backdrop colour, select word; T2: edge_weight = a factor; // O2: pose = a stored pose name // V3b: blueprint / image = metres by their own units, size = px; V3d: edges flag, edge_angle / yaw / pitch = degrees, fit = box|search, perspective flag; P1: tolerance = plan metres (views:["plan"])
  model_build_place: { not: ['force', 'fills', 'prefix', 'lod', 'out', 'intent'] }, // T3: intent = the scene intent; // P1: the plan is metres by its own units
  model_remesh: { lengths: { view: 'camera' }, units: ['voxel', 'max_error', 'weld'], not: ['faces', 'feature_angle', 'holes', 'iterations', 'method', 'resolution', 'sharp', 'simplify', 'symmetry'] },
  model_decimate: { lengths: { view: 'camera' }, units: ['max_error'], not: ['attr_weight', 'feature_angle', 'ratio', 'seams', 'triangles'] },
  model_cluster_lod: { units: ['cells', 'distances', 'step', 'visibility'], not: ['bake_ao', 'lightmap', 'thickness', 'cluster_size', 'depth', 'group_size', 'levels', 'lod_screen', 'max_part_tris', 'seams'] }, // bake args are refused there
  model_visibility: { units: ['cells', 'step', 'visibility', 'occluder'], not: ['depth', 'pvs'] },
  model_damage: { lengths: { view: 'camera' }, stored: ['states'] },
  model_fracture: { lengths: { view: 'camera' }, stored: ['groups', 'parts'] },
  model_weights: { lengths: { views: 'cameras' }, not: ['bone'] },
  model_material: { stored: ['set'], not: ['material', 'preset'] },
  model_skeleton: { self: ['skeleton'] }, // converted in skinops.js model_skeleton
  // W3 blueprints are metres by their own units:"m" (blueprint, from_image.width_m, linework lift / t / sink / rims): the ops write metre parts on a smooth model
  model_form: { self: ['form', 'merge', 'patch', 'remove', 'edit', 'to_form', 'overlay'], not: ['undo', 'class', 'list', 'hide', 'only', 'trace', 'visible', 'reply'] }, // X10: reply = "full" // X8: trace / visible = a camera name + pixels // X6: list = "parts"; hide / only = part ids (overlay) // FM1: the form is metres by definition (like a blueprint), never scaled; overlay = a camera name + pixels
  model_blueprint: { self: ['blueprint', 'from_image'], not: ['force', 'sheet', 'size', 'views', 'class', 'review', 'expand', 'expand_summary', 'patch', 'patched', 'sheet_views_stored', 'reply'] }, // DS1: patch = blueprint edits (metres by the blueprint's own units), sheet = {view, size px, show, path} // T2: expand = proposals (blueprint metres by its own units); // V3d: review = flag
  model_build_layers: { not: ['view', 'views', 'materials', 'sockets'] },
  model_refs: { self: ['refs', 'outline', 'build', 'from_refs', 'overlay', 'regions'], not: ['compare', 'measure', 'turntable', 'remove', 'hide', 'only', 'bg', 'tol', 'holes', 'shift', 'limit', 'mask', 'inner', 'level', 'history'] }, // Y6: regions = {id, level, crop (picture px)}; mask = hints in picture px; inner / level / history = flags // Y2: refs are metres by definition (align lengths, outlines in blueprint metres)
  model_linework: { self: ['lift', 't', 'sink', 'rims'], not: ['view', 'materials', 'sink_all', 'atlas', 'contrast'] }, // W3d: atlas = a flag; RL1: contrast = 0..1 (seam tone)
  model_skin: { stored: ['skin'] },
  model_unwrap: { self: ['unwrap'] }, // uvops.js unwrapOpts
  model_create: { self: ['unwrap'], stored: ['parts', 'scene'], not: ['style', 'class'] }, // the definition itself is stored (metres); scenes: parts / scene read to pick defaults
  model_update: { self: ['unwrap'], stored: ['presentation', 'refs'], not: ['undo', 'redo', 'reply'] }, // Y2: refs {patch} merged then stored (align lengths are metres by definition) // X10: presentation {patch} merged then stored (metres like the stored presentation); reply = "full" // undo: steps (scene history); redo: refused with a note
  // interior: cell / deck_h / margin / floor_y / window_gap converted in kitops.js (SETTING_LENGTHS
  // generate.interior); mining_colony / market write pixel models (refused with style "smooth")
  model_generate: { not: ['style', 'class', 'texel_density'], self: ['hull', 'ship', 'merge', 'windows', 'textures', 'height', 'length', 'width', 'street', 'platforms', 'bridges', 'zones'] },
  model_budget: { not: ['class', 'lods'] },
  model_livery: { not: ['apply'] },
  model_info: {}, model_list: {}, model_delete: {}, model_walk_check: {},
  // art_asset (src/asset/ops.js): check ids, a page offset, a part name, the judgement style / class,
  // counts and a time budget; no lengths in (the critique's own lengths are in the model's unit)
  // (build_ms, deadline, previous, rebuild, started_at: the op's own internal options: times, the last
  // reply, the rebuild callback; never typed by the agent)
  asset_critique: { not: ['checks', 'full', 'offset', 'style', 'class', 'max_triangles', 'budget_ms', 'build_ms', 'deadline', 'previous', 'rebuild', 'started_at', 'projectStyle', 'plan'] }, // projectStyle: G1, the model's project style (internal)
  asset_allow: { not: ['floating', 'kinds'] }, // part names; style finding kinds (G1)
  // art_project brief / review (G1, src/projectreview.js): a project name, a class name, a page offset,
  // model names, a sheet flag; the review reads models but takes no lengths
  project_brief: { not: ['class', 'project'] },
  // project update / delete read the project's models only to count those using role colours (style removed)
  project_update: { not: ['description', 'notes', 'append_notes', 'meta', 'style', 'project'] },
  project_delete: { not: ['delete_canvases', 'project'] },
  project_review: { not: ['offset', 'models', 'sheet', 'project'] },
  // A1 archetypes (src/archetype/ops.js): names, a seed, flags, a palette, trait names, a count. choices are
  // converted by the archetype itself: its numbers are metres, degrees or ratios by definition (the
  // output is always style:"smooth"; style:"pixel" is refused), so nothing is scaled here
  asset_design: { self: ['choices'], not: ['archetype', 'seed', 'strict', 'palette', 'style', 'replace', 'project'] },
  asset_options: { not: ['archetype'] },
  asset_vary: { not: ['keep', 'count', 'seed', 'replace'] },
  // art_fp: names, degrees and flags; a smooth gun / item is converted to its cm twin in fpops.js fpDef
  fp_batch: { not: ['classes', 'contact', 'default_skin', 'guns', 'skins', 'variants'] },
  fp_check: { not: ['classes', 'limit'] },
  fp_kit: { not: ['attachments', 'guns', 'items', 'mags'] },
  fp_sweep: { not: ['attachments', 'guns', 'items', 'lens', 'mags', 'states'] },
  fp_sweep2d: { not: ['sources'] },
};
/**
 * Stored definition fields (test/style.test.js follows every op's loaded definition into the helpers
 * and fails on a field read that is in neither list). converted = carries lengths that scaleLengths
 * (or the named converter) turns from metres into internal units; not = no lengths.
 */
export const DEF_FIELDS = {
  converted: Object.keys(DEF_LENGTHS), // the one table (morphs / unwrap: converted where applied)
  not: ['name', 'notes', 'project', 'style', 'class', 'texel_density', 'normals', 'crease', 'template', 'fracture', 'rig', 'arms', 'greeble_kind', 'melee', 'created', 'updated', 'baked',
    'livery', 'surface', // colour roles and the surface look (shipkit.js; livery may name a G1 project livery): no lengths
    'refs_history', // Y6: compare scores per run (numbers, no lengths)
    'refs', // Y2: the reference set (pictures per view; align lengths are metres by definition, never converted)
    'blueprint', // V3b / W3: the design sheet, metres by its own units (read by compare and the build_hull / sculpt parts)
    '_expanded', // expansion report on an expanded definition (kitparts.js: anchors in internal units, read by shipReply)
    'scale', // the unit itself (px per unit; set by toInternal, dropped / restored by the style switch)
    'fp', // art_fp settings: kind, class, mag, states (pose names), slot, lens (a node), sweep_hide
    'blueprint', // W3: metres by its own units:"m" (blueprintops.js writes metre parts); never converted
    'critique', // art_asset allow: {allow:{floating:[part names], style:[finding kinds]}} (names, no lengths)
    'archetype', // art_asset design recipe: {id, version, language, seed, choices, palette, resolved}: always metres (smooth only), rebuilt by the archetype, never scaled
    '_project_roles', // G1: the active role table on a resolved definition (projectstyle.js; colours, no lengths)
    'presentation', // RL1: {look, env, set, light} for the preview and the glb extras: metres in every style (like env), never converted
    'facet_tone', // RL1: per-facet tone variation in vertex colour (0..0.6 or {amount, seed, normal}); no lengths
    'merge_materials', // X11: false keeps every wear variant (src/model/matmerge.js); a flag, no lengths
    'S', 'anchors', 'built', 'def'], // locals that shadow a definition variable in a helper (not model fields)
};
const cameraK = (c, k) => (isObj(c) ? convFields(c, { pos: 'v', look: 'v' }, k) : c);
const shotK = (s, k) => (isObj(s) ? convFields(s, { height: 'n' }, k) : s);
function argK(v, kind, k) {
  if (kind === 'offsets') return offsetsK(v, k);
  if (kind === 'camera') return cameraK(v, k);
  if (kind === 'cameras') return Array.isArray(v) ? v.map((c) => cameraK(c, k)) : cameraK(v, k);
  if (kind === 'cull') return cullK(v, k);
  if (kind === 'shots') return Array.isArray(v) ? v.map((s) => shotK(s, k)) : shotK(v, k); // shots:["eye", {shot:"eye", height}]
  if (kind === 'fog') return isObj(v) ? { ...convFields(v, { start: 'n', end: 'n', near: 'n', far: 'n' }, k), ...(isNum(v.density) ? { density: Number(v.density) / k } : {}) } : v; // density is per length: per metre -> per unit
  if (SL[kind]) { if (isNum(v)) { const f = Object.keys(SL[kind])[0]; return f ? Number(v) * k : v; } return objK(v, SL[kind], k); } // a number: the scope's first length (thickness: 0.02)
  return conv(v, kind, k);
}
/**
 * Args of op on a smooth model: the lengths of ACTION_ARGS[op] metres -> internal units (a new object;
 * pixel models and other ops are returned unchanged).
 */
export function argsToInternal(def, a, op) {
  if (!isSmooth(def) || !a) return a;
  const t = ACTION_ARGS[op];
  if (!t || !t.lengths) return a;
  const out = { ...a };
  for (const [key, kind] of Object.entries(t.lengths)) if (a[key] !== undefined && a[key] !== null) out[key] = argK(a[key], kind, UNITS_PER_METRE);
  return out;
}

/**
 * Reply / meta / manifest numbers of a smooth model that are world lengths in internal units, under
 * px-named keys: renamed <base>_m and divided by 32 (deep copy). Image pixels stay (impostor
 * atlas_px / cell_px, mask / atlas size). Pixel replies never go through this.
 */
const WORLD_PX = new Set(['distance_px', 'texel_px', 'error_px', 'max_error_px', 'root_error_px', 'weight_transfer_max_px', 'voxel_px', 'radius_px', 'center_px', 'grid_px', 'gap_px', 'cell_px']);
export function metresReply(x, ctx = '') {
  if (Array.isArray(x)) return x.map((v) => metresReply(v, ctx));
  if (!isObj(x)) return x;
  const out = {};
  for (const [k, v] of Object.entries(x)) {
    if (WORLD_PX.has(k) && !(ctx === 'impostor' && k === 'cell_px')) {
      const m = (n) => (typeof n === 'number' ? +(n / UNITS_PER_METRE).toFixed(6) : Array.isArray(n) ? n.map(m) : n);
      out[k.replace(/_px$/, '_m')] = m(v);
    } else out[k] = metresReply(v, k);
  }
  return out;
}
/** Reply fields of the style (create / update / info). */
export function styleReply(def) {
  if (!isSmooth(def)) return { style: 'pixel' };
  const c = classSpec(def);
  return { style: 'smooth', class: c.name, texel_density: c.texel_density, units: 'metres' };
}
/**
 * Triangle verdict against the class budget (smooth). -> {class, budget:[low, high], triangles, verdict, level}
 * level: "under" (room for detail), "within", "over". detail:false leaves the "room for detail (bevels, segments,
 * greebles)" advice out (plants and scenes have their own budgets).
 */
export function classBudget(def, tris, { detail = true } = {}) {
  const c = classSpec(def), [lo, hi] = c.triangle_budget;
  const level = tris > hi ? 'over' : tris < lo ? 'under' : 'within';
  const verdict = level === 'over' ? `over the ${c.name} budget by ${tris - hi} triangles (${Math.round((tris / hi) * 100)}% of ${hi})` : level === 'under' ? `under the ${c.name} range (${lo}-${hi})${detail ? ': room for detail (bevels, segments, greebles)' : ''}` : `within the ${c.name} budget (${lo}-${hi})`;
  return { class: c.name, budget: [lo, hi], triangles: tris, verdict, level };
}
