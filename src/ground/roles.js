// Project style defaults of the ground and water parts (E3): which project role fills which colour option.
// Pure (no imports), read by projectstyle.js resolveDef and by the paving builder. A colour the part sets itself always wins.
export const GROUND_PART_TYPES = new Set(['paving', 'deck', 'planter_bed', 'pool', 'channel', 'fountain']);
/** Parts with a bevel option: they take the project's bevel character where they set none. */
const BEVELLED = new Set(['planter_bed', 'pool', 'channel', 'fountain']);

// ---------- colour contrast ----------
/**
 * The least contrast (WCAG ratio of relative luminances, 1 = identical, 21 = black on white) a paving band or joint line
 * has against its field: below it the pattern disappears (a pale grey band on a white plaza). A role that does not reach
 * it is not used for the band or the lines; they take a derived tone of the field instead (a darker or lighter shade).
 */
export const MIN_CONTRAST = 1.6;
const isHex = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
/** Relative luminance 0..1 of a #rrggbb colour. */
export const luminance = (c) => { const [r, g, b] = rgb(c); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
/** Contrast ratio of two #rrggbb colours (1 .. 21); 1 for anything that is not a plain colour. */
export function contrast(a, b) {
  if (!isHex(a) || !isHex(b)) return 1;
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** A colour scaled by f (< 1 darker, > 1 lighter), clamped. */
export const shadeHex = (c, f) => (isHex(c) ? `#${rgb(c).map((v) => Math.max(0, Math.min(255, Math.round(v * f))).toString(16).padStart(2, '0')).join('')}` : c);
/** A tone of the field with at least min contrast against it: darker for a light field, lighter for a dark one. */
export function deriveTone(field, min = MIN_CONTRAST) {
  if (!isHex(field)) return field;
  const dark = luminance(field) > 0.18;
  for (let k = 1; k <= 24; k++) { const c = shadeHex(field, dark ? 1 - k * 0.04 : 1 + k * 0.12); if (contrast(c, field) >= min) return c; }
  return dark ? '#2a2a2a' : '#e0e0e0';
}
/**
 * The band and the joint line of a paving over a field: of the candidate roles the stronger contrast is the band, the
 * other one the lines when it also reaches MIN_CONTRAST; a role under it is replaced by a derived tone of the field.
 */
export function pavingPair(field, cands) {
  const ok = cands.filter(isHex).map((c) => ({ c, k: contrast(c, field) })).sort((a, b) => b.k - a.k);
  const band = ok[0] && ok[0].k >= MIN_CONTRAST ? ok[0].c : deriveTone(field, MIN_CONTRAST * 1.35);
  const line = ok[1] && ok[1].k >= MIN_CONTRAST ? ok[1].c : deriveTone(field, MIN_CONTRAST);
  return { band, line };
}

/**
 * Colour option -> role, per part. paving: color (the field) = base, band (border and bands) and line (joints) = the
 * stronger and the weaker of secondary / trim by contrast against the field (MIN_CONTRAST, else a derived tone of the field),
 * accent = accent; deck: color (boards) = bark, color2 (the other boards) and dark (border and frame) = one darker shade of it
 * (two wood materials; never the trim colour: dark is a wood tone from the plant role meant for it); planter_bed: color = base, seat_color = bark;
 * pool / channel / fountain: color = base, band (floor) = secondary, water_color = glass.
 */
const FILL = {
  paving: (r) => { const { band, line } = pavingPair(r.base, [r.secondary, r.trim]); return { color: r.base, band, line, accent: r.accent }; },
  deck: (r) => { const d = shadeHex(r.bark, 0.76); return { color: r.bark, color2: d, dark: d }; },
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
  // a paving whose field colour the part sets itself judges the contrast against that field
  const fill = FILL[q.type](q.type === 'paving' && isHex(q.color) ? { ...roles, base: q.color } : roles);
  for (const [k, v] of Object.entries(fill)) if (q[k] === undefined && v && !(k === 'color' && q.texture !== undefined)) { if (out === q) out = { ...q }; out[k] = v; }
  if (BEVELLED.has(q.type) && q.bevel === undefined && (bev || sharp)) { if (out === q) out = { ...q }; out.bevel = sharp ? false : { ...bev }; }
  return out;
}
