// X6: built thickness against real widths. A side-view blueprint is easy to build as a thin plate (every path at the
// default 4 mm span): edge-on the object vanishes. After build_layers the reply states the object's thickness and
// names the parts thinner than the class expects. Ranges are real handheld-weapon widths (metres), by part role
// read from the path id; they are hints for a design, not limits.

const ROLES = [
  { role: 'magazine', re: /(^|_)mags?(_|$|\d)|magazine/, range: [0.018, 0.032] },
  { role: 'grip', re: /grip/, range: [0.024, 0.036] },
  { role: 'stock', re: /stock|butt/, range: [0.028, 0.05] },
  { role: 'handguard', re: /handguard|fore(grip|end)|guard/, range: [0.03, 0.06] },
  { role: 'barrel', re: /barrel|muzzle|suppress/, range: [0.012, 0.035] },
  { role: 'receiver', re: /receiver|upper|lower|body|frame|housing|core/, range: [0.025, 0.05] },
];
/** Real widths of a handheld weapon (the help text quotes these). */
export const WEAPON_WIDTHS = Object.fromEntries(ROLES.map((r) => [r.role, r.range]));
const WEAPON_OVERALL = [0.03, 0.08];
const WEAPON_CLASSES = new Set(['fp_weapon', 'weapon', 'hero_weapon']);
const r4 = (v) => Math.round(v * 1e4) / 1e4;

/**
 * Thickness review of a normalised blueprint's side view for a weapon class. -> {thickness_m, expected_m, thin:[..],
 * hint} | null (another class, or nothing built from the side view)
 */
export function widthReview(N, cls) {
  if (!WEAPON_CLASSES.has(cls)) return null;
  const P = (N.views?.side ?? []).filter((p) => p.op === 'add' && p.ground !== true && Array.isArray(p.depth) && p.depth.every(Number.isFinite));
  if (P.length < 2) return null;
  const lo = Math.min(...P.map((p) => p.depth[0])), hi = Math.max(...P.map((p) => p.depth[1])), overall = hi - lo;
  const roles = new Map();
  for (const p of P) {
    const r = ROLES.find((x) => x.re.test(p.id.toLowerCase()));
    if (!r) continue;
    const e = roles.get(r.role) ?? { r, lo: Infinity, hi: -Infinity, ids: [] };
    e.lo = Math.min(e.lo, p.depth[0]); e.hi = Math.max(e.hi, p.depth[1]); e.ids.push(p.id);
    roles.set(r.role, e);
  }
  const thin = [];
  for (const e of roles.values()) {
    const t = e.hi - e.lo, [a, b] = e.r.range;
    if (t < a * 0.8) thin.push(`${e.r.role} ${r4(t)} m thick (${e.ids.slice(0, 4).join(', ')}${e.ids.length > 4 ? ', ..' : ''}); a real ${e.r.role} is ${a}-${b} m: x:[${r4(-(a + b) / 4)}, ${r4((a + b) / 4)}] or section:{w:${r4((a + b) / 2)}, c:${r4((a + b) / 16)}}`);
  }
  const flat = overall < WEAPON_OVERALL[0] * 0.8;
  if (!thin.length && !flat) return { thickness_m: r4(overall), expected_m: WEAPON_OVERALL };
  return {
    thickness_m: r4(overall), expected_m: WEAPON_OVERALL, ...(thin.length ? { thin } : {}),
    hint: `${flat ? `the whole object is ${r4(overall)} m thick: edge-on (turntable 0 and 180 deg) it is a thin plate. ` : ''}Give the main parts real widths (x:[d0, d1] or section:{w, c}); parts that should read as one block share a span, details stand proud of it`,
  };
}
