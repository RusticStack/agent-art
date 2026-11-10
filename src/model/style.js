// Model style switch (pixel | smooth), asset classes and units. Every later 3D-fidelity package
// imports its style questions from here (styleOf, isSmooth, classSpec, unit helpers).
//
// style "pixel" (the default, byte-identical to before): one model px = one texel, 32 px per unit
// (def.scale), NEAREST textures, palette bakes, low-poly guidance.
// style "smooth": the agent writes METRES; texture resolution is a separate number, texel_density
// (texels per metre, default from the asset class); textures are LINEAR with mipmaps; budgets come
// from the class.
//
// Internal unit in smooth = one texel at the model's texel_density. toInternal() converts the
// metre fields of a smooth definition once, at the definition boundary (expandDef), into that
// unit and sets scale = texel_density, so every builder, world-UV, unwrap and bake path keeps its
// "1 unit = 1 texel" contract (texture density is honoured for free) and the glb writer divides by
// scale to write metres. Builder epsilons stay meaningful: one internal unit is 0.5-4 mm at the
// class densities (256-2048 px/m), never a sub-millimetre float.

/** Asset classes (smooth). texel_density px per metre; triangle_budget [low, high] for LOD0. */
export const CLASSES = {
  fp_weapon: { texel_density: 2048, triangle_budget: [30000, 80000], crease_angle: 35, bevel_width_m: 0.0008, reference_distance_m: 0.6, note: 'first-person weapon / viewmodel item' },
  hero_prop: { texel_density: 1024, triangle_budget: [5000, 20000], crease_angle: 35, bevel_width_m: 0.002, reference_distance_m: 2, note: 'hero prop seen up close (terminal, door panel, crate of note)' },
  prop: { texel_density: 512, triangle_budget: [1000, 8000], crease_angle: 35, bevel_width_m: 0.003, reference_distance_m: 5, note: 'ordinary prop (crate, barrel, chair)' },
  character: { texel_density: 1024, triangle_budget: [20000, 60000], crease_angle: 40, bevel_width_m: 0.0015, reference_distance_m: 3, note: 'character / creature / armour' },
  vehicle_small: { texel_density: 512, triangle_budget: [100000, 300000], crease_angle: 35, bevel_width_m: 0.005, reference_distance_m: 10, note: 'car, fighter, drone, mech' },
  vehicle_large: { texel_density: 512, triangle_budget: [500000, 1500000], crease_angle: 35, bevel_width_m: 0.01, reference_distance_m: 30, note: 'dropship, hauler, capital section' },
  structure: { texel_density: 256, triangle_budget: [100000, 1000000], crease_angle: 30, bevel_width_m: 0.01, reference_distance_m: 30, note: 'building, station module, megastructure' },
  interior: { texel_density: 512, triangle_budget: [100000, 500000], crease_angle: 35, bevel_width_m: 0.004, reference_distance_m: 5, note: 'walkable interior / room set' },
};
export const STYLES = ['pixel', 'smooth'];
export const CLASS_NAMES = Object.keys(CLASSES);
/** Default class of a smooth model without one. */
export const DEFAULT_CLASS = 'prop';
/** texel_density limits (px per metre). */
export const DENSITY_RANGE = [16, 8192];
/** Pixel style: px per unit (= per metre) when def.scale is unset. */
export const PIXEL_PPU = 32;
const INTERNAL = '_texel_units'; // marker on a converted (internal) definition

/** "pixel" | "smooth" of a model definition (stored or internal). */
export function styleOf(def) { return def && def.style === 'smooth' ? 'smooth' : 'pixel'; }
export function isSmooth(def) { return styleOf(def) === 'smooth'; }
/** True for a definition already converted by toInternal (internal texel units). */
export function isInternal(def) { return !!(def && def[INTERNAL]); }

/**
 * Class spec of a definition: {name, texel_density, triangle_budget:[low, high], crease_angle,
 * bevel_width_m, reference_distance_m, note}. texel_density = the model's own value when set.
 * Pixel models get the class they name (or "prop") with texel_density = their px per unit.
 */
export function classSpec(def) {
  const name = def && def.class && CLASSES[def.class] ? def.class : DEFAULT_CLASS;
  const C = CLASSES[name];
  const td = isSmooth(def) ? Number(def.texel_density ?? C.texel_density) : Number(def?.scale ?? PIXEL_PPU);
  return { name, texel_density: td, triangle_budget: [...C.triangle_budget], crease_angle: C.crease_angle, bevel_width_m: C.bevel_width_m, reference_distance_m: C.reference_distance_m, note: C.note };
}
/** Internal units per metre: texel_density in smooth, scale (px per unit) in pixel. */
export function unitsPerMetre(def) {
  if (isSmooth(def)) return isInternal(def) ? Number(def.scale) : classSpec(def).texel_density;
  return Number(def?.scale ?? PIXEL_PPU);
}
/** Metres -> internal units of def (smooth: texels; pixel: px). */
export function fromMetres(def, m) { return Number(m) * unitsPerMetre(def); }
/** Internal units of def -> metres. */
export function toMetres(def, v) { return Number(v) / unitsPerMetre(def); }
/** Per-part texel density weight (default 1; consumed by the unwrap, package T1). greeble parts keep density = coverage, so their weight is texel_weight. */
export function partDensity(p) {
  if (!p) return 1;
  const v = p.type === 'greeble' ? p.texel_weight : p.density ?? p.texel_weight;
  return v === undefined || v === null ? 1 : Number(v);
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
  } else {
    if (def.texel_density !== undefined) {
      const td = Number(def.texel_density);
      if (!Number.isFinite(td) || td < DENSITY_RANGE[0] || td > DENSITY_RANGE[1]) throw new Error(`texel_density must be ${DENSITY_RANGE[0]}..${DENSITY_RANGE[1]} px per metre (class ${def.class ?? DEFAULT_CLASS} default ${classSpec({ ...def, texel_density: undefined }).texel_density})`);
      def.texel_density = td;
    }
    const td = classSpec(def).texel_density;
    // scale mirrors texel_density in smooth (readers of def.scale get internal units per metre)
    if (def.scale !== undefined && Number(def.scale) !== td && !(prev && isSmooth(prev) && Number(def.scale) === Number(prev.scale))) throw new Error(`scale is not set in style:"smooth" (it is texel_density, ${td} px per metre): set texel_density instead, or remove scale`);
    def.scale = td;
    if (def.grid !== undefined && !(Number(def.grid) > 0)) throw new Error('grid must be > 0 metres in style:"smooth" (cell size; default 1)');
  }
  if (smooth) for (const [i, p] of (def.parts || []).entries()) {
    if (!p) continue;
    for (const k of p.type === 'greeble' ? ['texel_weight'] : ['density', 'texel_weight']) {
      if (p[k] === undefined) continue;
      const v = Number(p[k]);
      if (!Number.isFinite(v) || v <= 0 || v > 64) throw new Error(`part ${i}: ${k} must be a texel density weight > 0 and <= 64 (1 = the model's texel_density, 2 = twice the texels)`);
    }
  }
  if (prev && styleOf(prev) !== styleOf(def)) notes.push(`style changed ${styleOf(prev)} -> ${styleOf(def)}: part sizes are NOT converted (${styleOf(def) === 'smooth' ? fixUnits : 'pixel parts are in px, 32 px = 1 m'}); check bounds in this reply`);
  return notes;
}

// ---------- metres -> internal units ----------
// Length-valued fields per part type (everything else, e.g. segments, seed, degrees, factors,
// canvas pixels, stays as given). n = number, v = list of numbers, vv = list of lists of numbers,
// [i..] = only those indices of each inner list (hull plan [t, half_w]).
const BOXLIKE = { w: 'n', h: 'n', d: 'n', res: 'n', bevel: 'bevel', broken: 'broken', insets: 'insets', rect: 'v', depth: 'n', greeble: 'greeble', greebles: 'greeble' };
const GREEBLE = { w: 'n', d: 'n', size: 'v', height: 'v', grid: 'n', gap: 'n', margin: 'n', avoid: 'vv' };
const TYPE_LENGTHS = {
  box: BOXLIKE, inset: BOXLIKE, wall: BOXLIKE, floor: BOXLIKE, slab: BOXLIKE, ledge: BOXLIKE, corner: BOXLIKE,
  pillar: { w: 'n', h: 'n', base: 'n', capital: 'n', flare: 'n' },
  column: { w: 'n', h: 'n', base: 'n', capital: 'n', flare: 'n' },
  arch: { span: 'n', spring: 'n', border: 'n', w: 'n', h: 'n', d: 'n', res: 'n', broken: 'broken' },
  vault: { span: 'n', border: 'n', d: 'n', spring: 'n' },
  stairs: { rise: 'n', run: 'n', w: 'n' },
  balustrade: { w: 'n', h: 'n', d: 'n', rail: 'n' },
  roof: { w: 'n', d: 'n', h: 'n' },
  rubble: { w: 'n', d: 'n', size: 'v' },
  wedge: { w: 'n', h: 'n', d: 'n', top_w: 'n', top_d: 'n', shift: 'v' },
  cylinder: { r: 'n', h: 'n', r_top: 'n', r_bottom: 'n' },
  cone: { r: 'n', h: 'n', r_top: 'n', r_bottom: 'n' },
  prism: { r: 'n', h: 'n', r_top: 'n', r_bottom: 'n' },
  plane: { w: 'n', h: 'n' },
  shape: { points: 'vv', d: 'n', shift_end: 'v', about: 'v' },
  loft: { points: 'vv', d: 'n', shift_end: 'v', about: 'v' },
  tube: { path: 'vv', from: 'v', to: 'v', sag: 'n', r: 'n', r_end: 'n', profile: 'vv' },
  sweep: { path: 'vv', from: 'v', to: 'v', sag: 'n', r: 'n', r_end: 'n', profile: 'vv' },
  greeble: GREEBLE,
  hull: { length: 'n', width: 'n', height: 'n', plan: [1], profile: [1, 2], panel_lines: { every: 'n', width: 'n', depth: 'n' }, plates: 'plates', carve: { depth: 'n' } },
  truss: { from: 'v', to: 'v', length: 'n', w: 'n', h: 'n', bay: 'n', chord: 'n', brace: 'n' },
  beam: { from: 'v', to: 'v', s: 'n' },
  revolve: { profile: 'vv' },
  dome: { r: 'n', h: 'n' },
  rock: { w: 'n', h: 'n', d: 'n' },
  wing_panel: { span: 'n', root: 'n', tip: 'n', sweep: 'n', thick: 'n', tip_thick: 'n' },
  catwalk: { len: 'n', w: 'n', deck: 'n', rail_h: 'n', post_every: 'n' },
  landing_pad: { w: 'n', h: 'n' },
  decal: { px: 'n', len: 'n' },
  neon: { px: 'n', r: 'n' },
  sign: { w: 'n', h: 'n', d: 'n' },
  holo: { w: 'n', h: 'n' },
  fog_card: { w: 'n', h: 'n' },
  god_ray: { w: 'n', h: 'n' },
  container: { w: 'n', h: 'n', d: 'n' },
  light: { range: 'n', size: 'v', bulb: 'n' },
};
/** Fields converted on every part (placement). */
const COMMON = { at: 'v', array: { step: 'nv', about: 'v' }, on_hull: { lift: 'n' }, transform: { translate: 'v', at: 'v', pivot: 'v' }, rotate_about: 'v', displace: 'displace' };

const isNum = (x) => typeof x === 'number' || (typeof x === 'string' && x.trim() !== '' && Number.isFinite(Number(x)));
function conv(v, kind, k) {
  if (v === undefined || v === null) return v;
  const s = (x) => (isNum(x) ? Number(x) * k : x);
  if (kind === 'n') return isNum(v) ? Number(v) * k : v;
  if (kind === 'v') return Array.isArray(v) ? v.map(s) : s(v);
  if (kind === 'nv') return Array.isArray(v) ? v.map(s) : s(v);
  if (kind === 'vv') return Array.isArray(v) ? v.map((r) => (Array.isArray(r) ? r.map(s) : s(r))) : v;
  if (Array.isArray(kind)) return Array.isArray(v) ? v.map((r) => (Array.isArray(r) ? r.map((x, i) => (kind.includes(i) ? s(x) : x)) : r)) : v;
  if (kind === 'bevel') return isNum(v) ? Number(v) * k : v && typeof v === 'object' ? { ...v, ...(v.width !== undefined ? { width: s(v.width) } : {}) } : v;
  if (kind === 'broken') return v && typeof v === 'object' ? { ...v, ...(v.step !== undefined ? { step: s(v.step) } : {}), ...(v.amount !== undefined ? { amount: s(v.amount) } : {}) } : v;
  if (kind === 'insets') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? convFields(x, { rect: 'v', depth: 'n' }, k) : x)) : v;
  if (kind === 'greeble') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? convFields(x, GREEBLE, k) : x)) : v && typeof v === 'object' ? convFields(v, GREEBLE, k) : v;
  if (kind === 'plates') return Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? convFields(x, { lift: 'n' }, k) : x)) : v;
  if (kind === 'displace') {
    if (isNum(v)) return Number(v) * k;
    return v && typeof v === 'object' ? convFields(v, { scale: 'n', bias: 'n', tolerance: 'n' }, k) : v;
  }
  if (kind && typeof kind === 'object') return v && typeof v === 'object' && !Array.isArray(v) ? convFields(v, kind, k) : v;
  return v;
}
function convFields(o, table, k) {
  const out = { ...o };
  for (const [f, kind] of Object.entries(table)) if (out[f] !== undefined) out[f] = conv(out[f], kind, k);
  return out;
}
/** One part, metres -> internal units (k = units per metre). */
export function partToInternal(p, k) {
  if (!p || typeof p !== 'object') return p;
  let q = convFields(p, COMMON, k);
  if (Array.isArray(p.pivot) && p.pivot.length === 3) q.pivot = p.pivot.map((x) => (isNum(x) ? Number(x) * k : x));
  const t = TYPE_LENGTHS[p.type];
  if (t) q = convFields(q, t, k);
  return q;
}
const atOf = (o, k) => (o && typeof o === 'object' && Array.isArray(o.at) ? { ...o, at: o.at.map((x) => (isNum(x) ? Number(x) * k : x)) } : o);
const mapVals = (o, fn) => (o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([n, v]) => [n, fn(v)])) : o);
/** pose / clip-key {parts:{<node>:{at}}} offsets in metres -> internal. */
const partsAt = (x, k) => (x && typeof x === 'object' && x.parts && typeof x.parts === 'object' ? { ...x, parts: mapVals(x.parts, (o) => atOf(o, k)) } : x);

/**
 * Smooth definition (metres) -> internal definition (texel units, scale = texel_density). Pixel and
 * already-internal definitions are returned unchanged. The stored definition is never mutated.
 */
export function toInternal(def) {
  if (!def || !isSmooth(def) || isInternal(def)) return def;
  const spec = classSpec(def), k = spec.texel_density;
  const out = { ...def, scale: k, class: spec.name, texel_density: k };
  Object.defineProperty(out, INTERNAL, { value: true, enumerable: true });
  out.grid = Number(def.grid ?? 1) * k;
  if (Array.isArray(def.uv_origin)) out.uv_origin = def.uv_origin.map((x) => Number(x) * k);
  if (Array.isArray(def.origin)) out.origin = def.origin.map((x) => Number(x) * k);
  if (def.merge && typeof def.merge === 'object' && def.merge.weld !== undefined) out.merge = { ...def.merge, weld: Number(def.merge.weld) * k };
  if (Array.isArray(def.parts)) out.parts = def.parts.map((p) => partToInternal(p, k));
  if (def.sockets) out.sockets = mapVals(def.sockets, (s) => atOf(s, k));
  if (def.poses) out.poses = mapVals(def.poses, (p) => partsAt(p, k));
  if (def.clips) out.clips = mapVals(def.clips, (c) => (c && Array.isArray(c.keys) ? { ...c, keys: c.keys.map((x) => partsAt(x, k)) } : c));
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
 * level: "under" (room for detail), "within", "over".
 */
export function classBudget(def, tris) {
  const c = classSpec(def), [lo, hi] = c.triangle_budget;
  const level = tris > hi ? 'over' : tris < lo ? 'under' : 'within';
  const verdict = level === 'over' ? `over the ${c.name} budget by ${tris - hi} triangles (${Math.round((tris / hi) * 100)}% of ${hi})` : level === 'under' ? `under the ${c.name} range (${lo}-${hi}): room for detail (bevels, segments, greebles)` : `within the ${c.name} budget (${lo}-${hi})`;
  return { class: c.name, budget: [lo, hi], triangles: tris, verdict, level };
}
