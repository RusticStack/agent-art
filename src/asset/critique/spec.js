// Critique thresholds from the model's style and asset class.
//
// Package P0.1 adds style:"pixel"|"smooth", class and src/model/style.js classSpec(def) (crease_angle,
// bevel_width_m, reference_distance_m, triangle_budget, ...). Until it is merged this file keeps its
// own small table behind critiqueSpec(): at merge time, read classSpec(def) inside classDefaults()
// and keep the rest. Everything here is read defensively: a missing style is "pixel".

/** Classes the critique knows, with the art_model budget classes (modelkit SCALE_CLASSES) mapped onto them. */
const GROUPS = {
  weapon: ['weapon', 'fp_weapon', 'rifle', 'pistol', 'melee', 'attachment', 'tool', 'handheld'],
  character: ['character', 'creature', 'arms'],
  prop: ['prop', 'kit_piece', 'crate', 'furniture'],
  ship: ['ship', 'vehicle', 'snub', 'fighter', 'dropship', 'freighter', 'corvette', 'capital'],
  structure: ['structure', 'room', 'building', 'district', 'environment'],
};
const GROUP_OF = Object.fromEntries(Object.entries(GROUPS).flatMap(([g, list]) => list.map((c) => [c, g])));

/**
 * Per class, in metres (degrees for angles):
 * crease_angle   dihedral above which an edge with split shading normals is a hard edge
 * bevel_width    the class bevel (a strip up to 4x this wide, or 1/5 of the part, counts as a bevel)
 * contact        two parts closer than this touch (floating, buried edges)
 * interpen       overlaps thinner than this are designed (sunk-in seams), not interpenetration
 * zfight         coplanar faces closer than this fight for depth
 * zfight_area    overlap area (m^2) below which a coplanar overlap is ignored
 * sharp_share    smooth style: highest acceptable share of razor-sharp hard-edge length
 */
const TABLE = {
  weapon: { crease_angle: 30, bevel_width: 0.002, contact: 0.001, interpen: 0.002, zfight: 0.0005, zfight_area: 0.003 ** 2, sharp_share: 0.25, reference_distance: 0.6 },
  character: { crease_angle: 35, bevel_width: 0.003, contact: 0.002, interpen: 0.005, zfight: 0.0005, zfight_area: 0.005 ** 2, sharp_share: 0.3, reference_distance: 3 },
  prop: { crease_angle: 30, bevel_width: 0.01, contact: 0.005, interpen: 0.01, zfight: 0.001, zfight_area: 0.01 ** 2, sharp_share: 0.3, reference_distance: 3 },
  ship: { crease_angle: 30, bevel_width: 0.03, contact: 0.02, interpen: 0.04, zfight: 0.002, zfight_area: 0.03 ** 2, sharp_share: 0.35, reference_distance: 25 },
  structure: { crease_angle: 30, bevel_width: 0.05, contact: 0.02, interpen: 0.05, zfight: 0.002, zfight_area: 0.05 ** 2, sharp_share: 0.4, reference_distance: 10 },
};
const SHIP_TEMPLATES = new Set(['gunship', 'fighter', 'dropship', 'hauler', 'capital_ring']);

/** Every class name the critique knows (art_asset critique {class} must be one of them). */
export const CLASSES = Object.keys(GROUP_OF);
/**
 * Asset class of a definition: the override (must be a known class: the error lists them), def.class,
 * else a guess from the template / weapon flags (prop). An unknown def.class keeps its name and uses
 * the prop thresholds; the reply's thresholds field says so.
 */
export function classOf(def, override) {
  if (override !== undefined && override !== null) {
    if (!GROUP_OF[override]) throw new Error(`critique: unknown class ${JSON.stringify(override)} (classes: ${CLASSES.join(', ')})`);
    return override;
  }
  const c = def?.class;
  if (typeof c === 'string' && c) return c;
  if (SHIP_TEMPLATES.has(def?.template)) return 'ship';
  if (def?.template === 'fp_arms') return 'character';
  if (def?.weapon || def?.fp || String(def?.template || '').startsWith('melee_') || /^fp_(rifle|pistol)$/.test(def?.template || '')) return 'weapon';
  return 'prop';
}
/** Style of a definition (missing = "pixel"). */
export const styleOf = (def, override) => ((override ?? def?.style) === 'smooth' ? 'smooth' : 'pixel');

/** Class defaults in metres. Swap point for P0.1's classSpec(def). */
export function classDefaults(cls) {
  return { ...TABLE[GROUP_OF[cls] || 'prop'] };
}

/**
 * Model units per metre. Pixel style: def.scale px per unit, 1 unit = 1 m (32 px = 1 m). Smooth
 * style (P0.1, decision D7): geometry is in metres unless the definition says units:"px". Read from
 * the definition's own style: a critique {style} override changes the judgement, not the units.
 */
export function unitsPerMetre(def) {
  if (styleOf(def) === 'smooth' && def?.units !== 'px') return 1;
  return Number(def?.scale ?? 32) || 32;
}

/**
 * Thresholds for one critique run, in model units. opts: {style?, class?} overrides, diag (model
 * bounding-box diagonal, units) for the relative floors.
 */
export function critiqueSpec(def, { style: so, class: co, diag = 0 } = {}) {
  const style = styleOf(def, so), cls = classOf(def, co), m = classDefaults(cls), U = unitsPerMetre(def);
  const unit = U === 1 ? 'm' : 'px';
  return {
    style, class: cls, group: GROUP_OF[cls] || 'prop', known_class: !!GROUP_OF[cls], unit, units_per_metre: U,
    crease_angle: m.crease_angle,
    bevel_width: m.bevel_width * U,
    contact: Math.max(m.contact * U, 1e-4 * diag),
    interpen: Math.max(m.interpen * U, 1e-3 * diag),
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
