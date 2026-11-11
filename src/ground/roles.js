// Project style defaults of the ground and water parts (E3): which project role fills which colour option.
// Pure (no imports), read by projectstyle.js resolveDef. A colour the part sets itself always wins.
export const GROUND_PART_TYPES = new Set(['paving', 'deck', 'planter_bed', 'pool', 'channel', 'fountain']);
/** Parts with a bevel option: they take the project's bevel character where they set none. */
const BEVELLED = new Set(['planter_bed', 'pool', 'channel', 'fountain']);
/**
 * Colour option -> role, per part. paving: color (the slab's field) = base, band (border and bands) = secondary, line
 * (joints) = trim, accent = accent; deck: color and color2 (boards) = bark, dark (border and frame) = trim; planter_bed: color =
 * base, seat_color = bark; pool / channel / fountain: color = base, band (floor) = secondary, water_color = glass.
 */
const FILL = {
  paving: (r) => ({ color: r.base, band: r.secondary, line: r.trim, accent: r.accent }),
  deck: (r) => ({ color: r.bark, color2: r.bark, dark: r.trim }),   // one plank colour: the style asks for one material per role
  planter_bed: (r) => ({ color: r.base, seat_color: r.bark }),
  pool: (r) => ({ color: r.base, band: r.secondary, water_color: r.glass }),
  channel: (r) => ({ color: r.base, band: r.secondary, water_color: r.glass }),
  fountain: (r) => ({ color: r.base, band: r.secondary, water_color: r.glass }),
};
/**
 * A ground part in a styled project: colour options it leaves out take the project roles, and the project's bevel
 * character when it sets no bevel (sharp = square edges; paving and deck have no bevel). Returns the part itself
 * when nothing changes.
 */
export function groundDefaults(q, roles, bev, sharp) {
  let out = q;
  for (const [k, v] of Object.entries(FILL[q.type](roles))) if (q[k] === undefined && v && !(k === 'color' && q.texture !== undefined)) { if (out === q) out = { ...q }; out[k] = v; }
  if (BEVELLED.has(q.type) && q.bevel === undefined && (bev || sharp)) { if (out === q) out = { ...q }; out.bevel = sharp ? false : { ...bev }; }
  return out;
}
