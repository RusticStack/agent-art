// Critique thresholds from the model's style and asset class.
//
// Classes, crease angle, bevel width and reference distance come from P0.1 (src/model/style.js
// CLASSES / classSpec). The critique adds its own per-class tolerances (contact, overlap, z-fight,
// sharp share), all in METRES, converted to the geometry's units here.
//
// Units: the critique works on built geometry. A pixel model is built in px (def.scale px per metre,
// 32 by default); a smooth model (P0.1) is built in internal units, 32 per metre, whatever its
// texel_density. So every tolerance is metres x units_per_metre, and a pixel model and its smooth twin
// get the same issues. What the agent reads is in the model's own unit: px for pixel, metres for
// smooth (spec.out converts geometry units to it: 1 for pixel, 1/32 for smooth).
import { CLASSES as STYLE_CLASSES, CLASS_NAMES, classSpec, isSmooth, UNITS_PER_METRE, PIXEL_PPU } from '../../model/style.js';

/**
 * The critique's own per-class tolerances, in metres:
 * contact        two parts closer than this touch (floating, buried edges)
 * interpen       overlaps thinner than this are designed (sunk-in seams), not interpenetration
 * zfight         coplanar faces closer than this fight for depth
 * zfight_area    overlap area (m^2) below which a coplanar overlap is ignored
 * sharp_share    smooth judgement: highest acceptable share of razor-sharp hard-edge length
 * seat           a part resting in its support no deeper than this is seated by design, not a graze (a few
 *                cm on vehicles and structures; the interpenetration tolerance on smaller classes)
 */
const TOL = {
  weapon: { contact: 0.001, interpen: 0.002, zfight: 0.0005, zfight_area: 0.003 ** 2, sharp_share: 0.25, seat: 0.002 },
  character: { contact: 0.002, interpen: 0.005, zfight: 0.0005, zfight_area: 0.005 ** 2, sharp_share: 0.3, seat: 0.005 },
  prop: { contact: 0.005, interpen: 0.01, zfight: 0.001, zfight_area: 0.01 ** 2, sharp_share: 0.3, seat: 0.01 },
  ship: { contact: 0.02, interpen: 0.04, zfight: 0.002, zfight_area: 0.03 ** 2, sharp_share: 0.35, seat: 0.06 },
  structure: { contact: 0.02, interpen: 0.05, zfight: 0.002, zfight_area: 0.05 ** 2, sharp_share: 0.4, seat: 0.1 },
};
/** P0.1 class -> the tolerance group above. */
const GROUP = { fp_weapon: 'weapon', hero_prop: 'prop', prop: 'prop', character: 'character', vehicle_small: 'ship', vehicle_large: 'ship', structure: 'structure', interior: 'structure' };
/** Older critique class names (still accepted) -> the P0.1 class they mean. */
const ALIASES = {
  weapon: 'fp_weapon', rifle: 'fp_weapon', pistol: 'fp_weapon', melee: 'fp_weapon', attachment: 'fp_weapon', tool: 'fp_weapon', handheld: 'fp_weapon',
  creature: 'character', arms: 'character',
  kit_piece: 'prop', crate: 'prop', furniture: 'prop',
  ship: 'vehicle_small', vehicle: 'vehicle_small', snub: 'vehicle_small', fighter: 'vehicle_small',
  dropship: 'vehicle_large', freighter: 'vehicle_large', corvette: 'vehicle_large', capital: 'vehicle_large',
  room: 'interior', building: 'structure', district: 'structure', environment: 'structure',
};
const SHIP_TEMPLATES = { gunship: 'vehicle_small', fighter: 'vehicle_small', dropship: 'vehicle_large', hauler: 'vehicle_large', capital_ring: 'vehicle_large' };

/** Every class name the critique accepts: P0.1's classes, then the older aliases. */
export const CLASSES = [...CLASS_NAMES, ...Object.keys(ALIASES)];
/**
 * Asset class of a definition (a P0.1 class name): the override (a P0.1 class or an older alias; an
 * unknown name throws with the list), def.class, else a guess from the template / weapon flags (prop).
 * An unknown def.class keeps its name and uses the prop thresholds; the reply's thresholds field says so.
 */
export function classOf(def, override) {
  if (override !== undefined && override !== null) {
    if (STYLE_CLASSES[override]) return override;
    if (ALIASES[override]) return ALIASES[override];
    throw new Error(`critique: unknown class ${JSON.stringify(override)} (classes: ${CLASS_NAMES.join(', ')})`);
  }
  const c = def?.class;
  if (typeof c === 'string' && c) return ALIASES[c] ?? c;
  if (SHIP_TEMPLATES[def?.template]) return SHIP_TEMPLATES[def.template];
  if (def?.template === 'fp_arms') return 'character';
  if (def?.weapon || def?.fp || String(def?.template || '').startsWith('melee_') || /^fp_(rifle|pistol)$/.test(def?.template || '')) return 'fp_weapon';
  return 'prop';
}
/** Judgement style of a definition (missing = "pixel"); a critique {style} override changes the judgement, not the units. */
export const styleOf = (def, override) => ((override ?? def?.style) === 'smooth' ? 'smooth' : 'pixel');

/** Class thresholds in metres: P0.1's crease angle, bevel width and reference distance, the critique's own tolerances. */
export function classDefaults(cls) {
  const known = !!STYLE_CLASSES[cls], c = classSpec({ style: 'smooth', class: known ? cls : 'prop' });
  return { crease_angle: c.crease_angle, bevel_width: c.bevel_width_m, reference_distance: c.reference_distance_m, ...TOL[GROUP[known ? cls : 'prop']] };
}

/**
 * Geometry units per metre: smooth (P0.1) builds in internal units, 32 per metre; pixel in px,
 * def.scale per metre (32 by default).
 */
export function unitsPerMetre(def) {
  if (isSmooth(def)) return UNITS_PER_METRE;
  return Number(def?.scale ?? PIXEL_PPU) || PIXEL_PPU;
}

/**
 * Thresholds for one critique run, in geometry units. opts: {style?, class?} overrides, diag (model
 * bounding-box diagonal, units) for the relative floors.
 */
export function critiqueSpec(def, { style: so, class: co, diag = 0 } = {}) {
  const style = styleOf(def, so), cls = classOf(def, co), m = classDefaults(cls), U = unitsPerMetre(def);
  const smooth = isSmooth(def);
  return {
    style, class: cls, group: STYLE_CLASSES[cls] ? cls : 'prop', known_class: !!STYLE_CLASSES[cls],
    // the unit the agent reads (the model's own: px | m) and geometry units -> it
    unit: smooth ? 'm' : 'px', out: smooth ? 1 / UNITS_PER_METRE : 1, units_per_metre: U,
    // geometry units per reference px (32 per metre): pixel-tuned steps scale with it (1 at 32 px/m)
    px: U / PIXEL_PPU,
    crease_angle: m.crease_angle,
    bevel_width: m.bevel_width * U,
    contact: Math.max(m.contact * U, 1e-4 * diag),
    interpen: Math.max(m.interpen * U, 1e-3 * diag),
    seat: Math.max(m.seat * U, 1e-3 * diag),
    zfight: Math.max(m.zfight * U, 1e-5 * diag),
    // the z_fighting fix offset: halfway between the z-fight distance and the contact distance, so the
    // moved face no longer fights and the part still touches (every class has contact >= 2 x zfight)
    zfight_offset: (Math.max(m.zfight * U, 1e-5 * diag) + Math.max(m.contact * U, 1e-4 * diag)) / 2,
    zfight_area: m.zfight_area * U * U,
    // a shallow graze: an overlap whose way out along its contact normal is under 15% of the part's
    // extent along it and under 10 cm (a few px): moved out along the normal
    graze: 0.1 * U, graze_share: 0.15,
    sharp_share: m.sharp_share,
    reference_distance: m.reference_distance * U,
    // a check skips (with the reason) above this many triangles; art_asset critique {max_triangles}
    max_triangles: 400000,
    // interpenetration / z_fighting stop sampling after this many ms and say so (truncated)
    budget_ms: 4000,
  };
}
