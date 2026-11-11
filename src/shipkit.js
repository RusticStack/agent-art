// Ship pass of the assembly expansion (kitparts.js expandDef calls it): the clean low-poly hull
// surface (livery colour roles instead of painted kit panels), named anchors every ship part reports
// (at:{anchor:"wing_l.tip"} places the next part on them), mirror:"x" on ship parts, livery regions
// on the main hull and the value / contrast check that keeps a ship readable at thumbnail size.
//
// Nothing here runs for a definition that uses none of it (shipNeeds), so older models expand and
// export exactly as before.
import { hullSurface, hullBranches } from './hull.js';
import { partMatrix } from './model/placement.js';
import { applyP } from './model/math.js';
import { ASSEMBLIES } from './assemblies.js';
import { isSmooth } from './model/style.js';

// ---------- colour roles and schemes ----------
export const ROLES = ['base', 'secondary', 'accent', 'marking', 'emissive', 'trim', 'glass', 'metal'];
const ROLE_RE = /^@(base|secondary|accent|marking|emissive|trim|glass|metal)$/;
/** Named liveries (every one passes the value rules below on the mid-grey backdrop). */
export const SCHEMES = {
  ivory: { base: '#dcd8cc', secondary: '#3e4a5a', accent: '#e5622b', marking: '#1f242b', emissive: '#7fd8ff', trim: '#2a2f36', glass: '#9fd6ea', metal: '#8c939c' },
  sand: { base: '#d6c7a1', secondary: '#34507a', accent: '#f0b323', marking: '#1d2c44', emissive: '#ffb347', trim: '#24303f', glass: '#9fd6ea', metal: '#8f949a' },
  arctic: { base: '#eef1f3', secondary: '#176166', accent: '#f08a24', marking: '#1b2a30', emissive: '#6fe3ff', trim: '#22303a', glass: '#a8dcee', metal: '#9aa2aa' },
  navy: { base: '#1f2c42', secondary: '#9aa6b8', accent: '#ffb000', marking: '#e8ecf0', emissive: '#6fe3ff', trim: '#141b26', glass: '#8fc8e0', metal: '#7d8794' },
  graphite: { base: '#2c3036', secondary: '#9ea6b0', accent: '#3fd0c9', marking: '#e6e9ec', emissive: '#ffa070', trim: '#191c20', glass: '#8fc0d8', metal: '#7a828c' },
  olive: { base: '#323b28', secondary: '#b5ae94', accent: '#e0632b', marking: '#ece6cc', emissive: '#ffd27f', trim: '#1f241a', glass: '#9cc8d4', metal: '#7c8070' },
};
export const SCHEME_NAMES = Object.keys(SCHEMES);
/** Lightness of the neutral review backdrop (mid grey #777777). */
export const BACKDROP_L = 50;
/** The value rules (help text and warnings quote these numbers). */
export const VALUE_RULES = { base_from_backdrop: 25, secondary_from_base: 15, secondary_from_backdrop: 10, accent_delta_e: 30, marking_from_base: 35, emissive_min_l: 70 };

const HEX = /^#[0-9a-fA-F]{6}$/;
const rgbOf = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const fLab = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
const fInv = (t) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27));
const WP = [0.95047, 1, 1.08883];
/** CIE L*a*b* (D65) of a #rrggbb colour. */
export function labOf(hex) {
  const [r, g, b] = rgbOf(hex).map(lin);
  const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / WP[0], Y = 0.2126 * r + 0.7152 * g + 0.0722 * b, Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / WP[2];
  const fx = fLab(X), fy = fLab(Y), fz = fLab(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
const hexOfLab = ([L, a, b]) => {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const X = fInv(fx) * WP[0], Y = fInv(fy), Z = fInv(fz) * WP[2];
  const rgb = [3.2406 * X - 1.5372 * Y - 0.4986 * Z, -0.9689 * X + 1.8758 * Y + 0.0415 * Z, 0.0557 * X - 0.204 * Y + 1.057 * Z];
  return '#' + rgb.map((c) => Math.round(Math.max(0, Math.min(1, gam(Math.max(0, c)))) * 255).toString(16).padStart(2, '0')).join('');
};
export const lightness = (hex) => labOf(hex)[0];
export const deltaE = (h1, h2) => { const a = labOf(h1), b = labOf(h2); return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); };
/** The colour with the same hue at lightness L (gamut clipped, corrected until it lands within 0.5). */
export function withLightness(hex, L) {
  const [, a, b] = labOf(hex);
  let target = L, out = hex;
  for (let i = 0; i < 6; i++) { out = hexOfLab([target, a, b]); const got = lightness(out); if (Math.abs(got - L) < 0.5) break; target += L - got; }
  return out;
}
const r0 = (v) => Math.round(v);

/**
 * Livery of a model: {scheme, roles, regions, accept}. livery: undefined (scheme ivory) | "<scheme>" |
 * {scheme?, base?, secondary?, accent?, marking?, emissive?, trim?, glass?, metal?, nose?, bands?,
 * spine?, tips?, cowls?, contrast?:"check"|"accept"}. A string that is not a scheme name (a template's
 * livery canvas) counts as none.
 */
export function liveryOf(livery, project = null) {
  const o = livery && typeof livery === 'object' && !Array.isArray(livery) ? livery : typeof livery === 'string' && SCHEMES[livery] ? { scheme: livery } : {};
  // G1: in a styled art_project the project's roles (its livery applied) are the default; a named scheme and explicit role values still win
  const scheme = o.scheme ?? (project ? 'project' : 'ivory');
  if (!SCHEMES[scheme] && scheme !== 'project') throw new Error(`livery scheme "${scheme}" is unknown: ${SCHEME_NAMES.join('|')} (or give the roles: livery:{base:"#dcd8cc", secondary, accent, marking, emissive})`);
  const roles = scheme === 'project' ? Object.fromEntries(ROLES.map((k) => [k, project[k] ?? SCHEMES.ivory[k]])) : { ...SCHEMES[scheme] };
  for (const k of ROLES) if (o[k] !== undefined) {
    if (typeof o[k] !== 'string' || !HEX.test(o[k])) throw new Error(`livery ${k} must be a colour "#rrggbb", got ${JSON.stringify(o[k])}`);
    roles[k] = o[k].toLowerCase();
  }
  if (o.contrast !== undefined && o.contrast !== 'check' && o.contrast !== 'accept') throw new Error(`livery contrast must be "check" (default: warn when the ship will not read on a mid-grey backdrop) or "accept" (a deliberate dark or low-contrast scheme), got ${JSON.stringify(o.contrast)}`);
  const role = (v, d) => (v === false || v === null ? null : v === undefined ? d : String(v).replace(/^@/, ''));
  const regions = { nose: role(o.nose, 'accent'), bands: Array.isArray(o.bands) ? o.bands.map(Number).filter((t) => t > 0.02 && t < 0.98) : [], band_role: role(o.band_role, 'accent'), spine: role(o.spine, null), tips: role(o.tips, 'accent'), cowls: role(o.cowls, 'accent') };
  for (const [k, v] of Object.entries(regions)) if (typeof v === 'string' && !ROLES.includes(v)) throw new Error(`livery ${k} must be a role (${ROLES.join('|')}) or false, got "${v}"`);
  return { scheme, roles, regions, accept: o.contrast === 'accept' };
}

/** Accent candidates: saturated hues of different families; the fix picks the one farthest from the base and secondary. */
const ACCENTS = ['#e5622b', '#ffb000', '#2bb3e5', '#3fd0c9', '#e53b6a', '#8fd13f', '#f5f0e6', '#1d2733'];
const ACCEPT = ' (a deliberate dark or low-contrast scheme: livery:{contrast:"accept"})';
/**
 * Value / contrast rules on the mid-grey backdrop (L* 50). Each problem comes with the fix: a role
 * colour of the same hue at a lightness that passes (the accent: the candidate hue farthest from the
 * base). [{role, text, fix:{role: hex}}]. accept = the livery said contrast:"accept": no warnings.
 */
export function liveryCheck(roles, { accept = false } = {}) {
  if (accept) return [];
  const R = VALUE_RULES, out = [], L = (k) => lightness(roles[k]);
  const fmt = (k) => `${k} ${roles[k]} (L* ${r0(L(k))})`;
  const push = (role, why, hex) => out.push({ role, text: `livery ${fmt(role)}: ${why}. Fix: livery:{${role}:"${hex}"} (L* ${r0(lightness(hex))})${ACCEPT}`, fix: { [role]: hex } });
  const away = (k, from, gap) => { const l = L(k), up = Math.min(100, from + gap + 3), dn = Math.max(0, from - gap - 3); const pick = (l >= from && up <= 97) || dn < 3 ? up : dn; return withLightness(roles[k], pick); };
  if (Math.abs(L('base') - BACKDROP_L) < R.base_from_backdrop) push('base', `only ${r0(Math.abs(L('base') - BACKDROP_L))} from the mid-grey backdrop (L* ${BACKDROP_L}); the base covers most of the ship and must be at least ${R.base_from_backdrop} L* lighter or darker to read at thumbnail size`, away('base', BACKDROP_L, R.base_from_backdrop));
  const dB = Math.abs(L('secondary') - L('base')), dK = Math.abs(L('secondary') - BACKDROP_L);
  if (dB < R.secondary_from_base || dK < R.secondary_from_backdrop) {
    // candidates on both sides of the base and the backdrop: the nearest lightness that clears both gaps
    const cands = [L('base') + R.secondary_from_base + 3, L('base') - R.secondary_from_base - 3, L('base') - 30, L('base') + 30, BACKDROP_L - R.secondary_from_backdrop - 5, BACKDROP_L + R.secondary_from_backdrop + 5].filter((v) => Math.abs(v - L('base')) >= R.secondary_from_base + 2).filter((v) => v >= 3 && v <= 97 && Math.abs(v - BACKDROP_L) >= R.secondary_from_backdrop + 2);
    const best = cands.sort((a, b) => Math.abs(a - L('secondary')) - Math.abs(b - L('secondary')))[0] ?? (L('base') > 50 ? 25 : 80);
    push('secondary', dB < R.secondary_from_base ? `only ${r0(dB)} from the base; secondary panels need ${R.secondary_from_base} L* to read as separate parts` : `only ${r0(dK)} from the backdrop; it needs ${R.secondary_from_backdrop} L* or the parts painted in it vanish`, withLightness(roles.secondary, best));
  }
  if (deltaE(roles.accent, roles.base) < R.accent_delta_e) {
    const hex = ACCENTS.map((h) => [h, Math.min(deltaE(h, roles.base), deltaE(h, roles.secondary) + 10)]).sort((a, b) => b[1] - a[1])[0][0];
    out.push({ role: 'accent', text: `livery accent ${roles.accent} is only dE ${r0(deltaE(roles.accent, roles.base))} from the base; an accent needs dE ${R.accent_delta_e} (a hue the base is not). Fix: livery:{accent:"${hex}"} (dE ${r0(deltaE(hex, roles.base))})${ACCEPT}`, fix: { accent: hex } });
  }
  if (Math.abs(L('marking') - L('base')) < R.marking_from_base) push('marking', `only ${r0(Math.abs(L('marking') - L('base')))} from the base; numbers and stencils need ${R.marking_from_base} L* to be legible`, withLightness(roles.marking, L('base') > 50 ? Math.max(5, L('base') - R.marking_from_base - 8) : Math.min(95, L('base') + R.marking_from_base + 8)));
  if (L('emissive') < R.emissive_min_l) push('emissive', `glow must be bright (L* ${R.emissive_min_l} or more) to read as light`, withLightness(roles.emissive, R.emissive_min_l + 8));
  return out;
}

// ---------- which definitions use the ship pass ----------
/** The ship part types (kitship.js) and the airfoil builder. */
export const SHIP_TYPES = new Set(['ship_wing', 'ship_fin', 'ship_gear', 'gear_set', 'ship_engine', 'ship_canopy', 'airfoil']);
/** Older ship assemblies whose default kit textures turn into livery roles in the clean surface. */
export const KIT_SHIP = new Set(['canopy', 'engine', 'thruster', 'wing', 'fin', 'landing_gear', 'intake', 'vent', 'gun_pod', 'hardpoint', 'rcs_quad', 'antenna', 'sensor_dome', 'turret', 'rotary_cannon', 'fairing', 'armor_plate', 'hinge']);
export const SURFACES = ['clean', 'kit'];
const CLEAN_MAP = { kit_hull: '@base', kit_armor: '@base', kit_slab: '@base', kit_hull_dark: '@secondary', kit_metal: '@metal', kit_metal_dark: '@trim', kit_glass: '@glass', kit_glow: '@emissive', kit_accent: '@accent', kit_hazard: '@accent' };
const TEX_KEYS = ['texture', 'color', 'top', 'bottom', 'side', 'cap', 'front', 'back', 'left', 'right', 'groove', 'plate_texture', 'housing', 'nozzle', 'dark', 'frame', 'glass', 'piston', 'door', 'barrel', 'pad'];
/** Fields whose strings are never colours (names, text, kinds). */
const SKIP = new Set(['name', 'id', 'parent', 'type', 'text', 'label', 'anchor', 'canvas', 'model', 'mesh']);
const isAnchorAt = (at) => !!(at && typeof at === 'object' && !Array.isArray(at) && typeof at.anchor === 'string');
const AT_RE = /^@[A-Za-z_][A-Za-z0-9_]*$/;
/** Does a part carry a role string (any "@word", valid or not) in a colour field, nested lists of objects included? */
function walkRoles(v, fn, depth = 0) {
  if (typeof v === 'string') return AT_RE.test(v) ? fn(v) : v;
  if (depth > 3 || !v || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.some((x) => x && typeof x === 'object') ? v.map((x) => walkRoles(x, fn, depth + 1)) : v;
  let o = null;
  for (const [k, x] of Object.entries(v)) {
    if (SKIP.has(k) && typeof x === 'string') continue;
    const y = walkRoles(x, fn, depth + 1);
    if (y !== x) { o = o || { ...v }; o[k] = y; }
  }
  return o || v;
}
const hasRole = (p) => { let hit = false; walkRoles(p, (s) => { hit = true; return s; }); return hit; };
/** Clean low-poly surface: surface:"clean", or a smooth vehicle model that does not ask for surface:"kit". */
export const cleanSurface = (def) => def.surface === 'clean' || (def.surface !== 'kit' && isSmooth(def) && /^vehicle/.test(String(def.class ?? '')));
/**
 * Livery or clean-surface ships export with the palette atlas by default (one texture: a swatch per
 * colour; glass stays its own material). The implicit clean surface (smooth vehicle class) counts only
 * when the model uses the ship parts, so other smooth vehicles export as before.
 */
export const paletteExport = (def) => !!def.livery || def.surface === 'clean' || (cleanSurface(def) && Array.isArray(def.parts) && def.parts.some((p) => SHIP_TYPES.has(p?.type)));
/** Draw calls of a built model exported with the palette atlas: one for every plain colour together, one per other material. */
export function drawCalls(groups) {
  let flat = 0, other = 0;
  for (const g of groups) if (!g.overlay && !g.tex.material && g.tex.width * g.tex.height <= 1) flat++; else other++;
  return (flat ? 1 : 0) + other;
}
export function shipNeeds(def) {
  if (!def || !Array.isArray(def.parts)) return false;
  if ((def.livery && typeof def.livery === 'object') || (typeof def.livery === 'string' && SCHEMES[def.livery]) || def.surface !== undefined || cleanSurface(def)) return true;
  return def.parts.some((p) => p && (SHIP_TYPES.has(p.type) || isAnchorAt(p.at) || hasRole(p)));
}

// ---------- host surfaces (canopy sills, gear bays, engine mounts sit on the hull under them) ----------
/** A hull whose surface is not a straight extrusion along z at its at: bent (spine, camber), branched or rotated. */
export const bentHull = (H) => H.spine !== undefined || (H.camber !== undefined && Number(H.camber) !== 0) || Array.isArray(H.branches) || (Array.isArray(H.rotate) && H.rotate.some((v) => Number(v))) || H.scale !== undefined;
const SHEETS = new WeakMap();
/** World triangles of a hull's surface (main body and branches) sampled on a t x u grid, binned in x-z cells. */
function hullSheet(H) {
  if (SHEETS.has(H)) return SHEETS.get(H);
  let sheet = null;
  try {
    const top = partMatrix({ at: H.at, rotate: H.rotate, scale: H.scale, pivot: H.pivot });
    const bodies = [{ S: hullSurface(H), M: top }];
    if (Array.isArray(H.branches)) for (const b of hullBranches(H)) bodies.push({ S: hullSurface(b.def), M: mul34(top, b.M) });
    const tris = [], NT = 48, NU = 48;
    for (const { S, M } of bodies) {
      const P = [];
      for (let i = 0; i <= NT; i++) { const row = []; for (let j = 0; j <= NU; j++) row.push(applyP(M, S.point(i / NT, j / NU))); P.push(row); }
      for (let i = 0; i < NT; i++) for (let j = 0; j < NU; j++) tris.push([P[i][j], P[i + 1][j], P[i + 1][j + 1]], [P[i][j], P[i + 1][j + 1], P[i][j + 1]]);
    }
    const C = 8, cells = new Map(), key = (cx, cz) => `${cx},${cz}`;
    for (const T of tris) {
      const x0 = Math.floor(Math.min(T[0][0], T[1][0], T[2][0]) / C), x1 = Math.floor(Math.max(T[0][0], T[1][0], T[2][0]) / C), z0 = Math.floor(Math.min(T[0][2], T[1][2], T[2][2]) / C), z1 = Math.floor(Math.max(T[0][2], T[1][2], T[2][2]) / C);
      for (let a = x0; a <= x1; a++) for (let b = z0; b <= z1; b++) { const k = key(a, b); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(T); }
    }
    sheet = { cells, C, key };
  } catch { sheet = null; }
  SHEETS.set(H, sheet);
  return sheet;
}
const mul34 = (A, B) => { const o = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) o.push(A[r * 4] * B[c] + A[r * 4 + 1] * B[4 + c] + A[r * 4 + 2] * B[8 + c] + (c === 3 ? A[r * 4 + 3] : 0)); return o; };
/** Highest / lowest crossing of the vertical line through (x, z) with a sampled hull sheet. */
function sheetYAt(sh, x, z, side) {
  let best = null;
  for (const T of sh.cells.get(sh.key(Math.floor(x / sh.C), Math.floor(z / sh.C))) ?? []) {
    const [a, b, c] = T, d = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
    if (Math.abs(d) < 1e-12) continue;
    const u = ((x - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (z - a[2])) / d, v = ((b[0] - a[0]) * (z - a[2]) - (x - a[0]) * (b[2] - a[2])) / d;
    if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
    const y = a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]);
    if (best === null || (side > 0 ? y > best : y < best)) best = y;
  }
  return best;
}
/**
 * Highest (side > 0) or lowest (side < 0) surface point of a hull above / below (x, z); null when off
 * the hull. Straight hulls: the analytic section at that station. Bent, branched or rotated hulls (hull
 * v2): the sampled surface, branches included.
 */
export function hullYAt(H, x, z, side = 1) {
  if (bentHull(H)) { const sh = hullSheet(H); return sh ? sheetYAt(sh, x, z, side) : null; }
  let S;
  try { S = hullSurface(H); } catch { return null; }
  const at = (Array.isArray(H.at) ? H.at : [0, 0, 0]).map(Number), t = S.tOf(z - at[2]);
  if (!(t >= 0 && t <= 1)) return null;
  const lx = x - at[0], u0 = side > 0 ? 0.75 : 0.25;
  let best = null, prev = S.point(t, u0);
  for (let i = 1; i <= 64; i++) {
    const q = S.point(t, (u0 + (0.5 * i) / 64) % 1);
    if ((prev[0] - lx) * (q[0] - lx) <= 0 && Math.abs(q[0] - prev[0]) > 1e-9) { const f = (lx - prev[0]) / (q[0] - prev[0]), y = prev[1] + (q[1] - prev[1]) * f + at[1]; if (best === null || (side > 0 ? y > best : y < best)) best = y; }
    prev = q;
  }
  return best;
}
/**
 * The hull a part sits on: the hull whose top (side 1) or bottom (side -1) surface at the part's world
 * origin is nearest to it, within reach (px). null when none is.
 */
export function hostHull(hulls, o, side = 1, reach = 48) {
  let best = null, bd = reach;
  for (const H of hulls) { const y = hullYAt(H, o[0], o[2], side); if (y !== null && Math.abs(y - o[1]) <= bd) { bd = Math.abs(y - o[1]); best = H; } }
  return best;
}
/** World <-> assembly-local points for a frame {t, R (rows), s}. */
export const toWorld = (F, p) => [0, 1, 2].map((r) => F.t[r] + F.s * (F.R[r][0] * p[0] + F.R[r][1] * p[1] + F.R[r][2] * p[2]));
export const toLocal = (F, w) => { const d = [w[0] - F.t[0], w[1] - F.t[1], w[2] - F.t[2]]; return [0, 1, 2].map((c) => (F.R[0][c] * d[0] + F.R[1][c] * d[1] + F.R[2][c] * d[2]) / F.s); };

// ---------- the pass ----------
/**
 * mirror:"x" on a ship part (one behaviour with kitparts' mirror on assemblies, Q1): the part keeps its
 * name; the copy is a second, mirrored assembly named <name>_r when it lands on -x and <name>_l on +x
 * (+x = left), with a number when that name is taken. Here the copy also mirrors the part itself
 * (a left wing becomes a right wing) and lands on the mirror image of an anchor. Other assemblies and
 * other axes are mirrored by kitparts.
 */
const MIRROR_X = (m) => m === 'x' || m === true || (Array.isArray(m) && m.length === 1 && m[0] === 'x');
function mirrorPart(p, i, notes) {
  if (p.mirror === true) notes.push(`part ${i} (${p.type}${p.name ? ` "${p.name}"` : ''}): mirror:true is read as mirror:"x" (write the axis)`);
  const a = { ...p }; delete a.mirror;
  if (p.type === 'ship_wing' && (p.side ?? 'both') === 'both') { notes.push(`part ${i} (ship_wing${p.name ? ` "${p.name}"` : ''}): mirror x adds nothing: side "both" builds both sides already`); return [a]; }
  const at = Array.isArray(p.at) ? p.at.map(Number) : isAnchorAt(p.at) ? p.at : [0, 0, 0];
  const b = { ...a, _mirror: true, _mcopy: i };
  // the copy lands on the mirror image of the resolved point (an anchor is resolved first, then x is negated)
  b.at = Array.isArray(at) ? [-at[0], at[1] ?? 0, at[2] ?? 0] : { ...at, _flip: true };
  if (Array.isArray(p.rotate)) b.rotate = [Number(p.rotate[0] ?? 0), -Number(p.rotate[1] ?? 0), -Number(p.rotate[2] ?? 0)];
  if (p.on_hull && typeof p.on_hull === 'object') b.on_hull = { ...p.on_hull, u: 1 - Number(p.on_hull.u ?? 0) };
  return [a, b];
}
/** Livery regions (nose band, bands, spine stripe) as raised plates on the longest base-coloured hull. */
function hullRegions(parts, L) {
  const base = parts.map((p, i) => [p, i]).filter(([p]) => p && p.type === 'hull' && (p.color === '@base' || p.texture === '@base'));
  if (!base.length) return parts;
  const [main, mi] = base.sort((x, y) => Number(y[0].length ?? 320) - Number(x[0].length ?? 320))[0];
  const R = L.regions, plates = [...(main.plates || [])];
  const lift = Math.max(0.3, Number(main.length ?? 320) * 0.0025);
  if (R.nose) plates.push({ t: [0.86, 0.9], u: [0, 1], lift, texture: `@${R.nose}` });
  for (const t of R.bands) plates.push({ t: [t - 0.015, t + 0.015], u: [0, 1], lift, texture: `@${R.band_role ?? 'accent'}` });
  if (R.spine) plates.push({ t: [0.12, 0.84], u: [0, 0.035], lift, texture: `@${R.spine}` });
  if (plates.length === (main.plates || []).length) return parts;
  const out = parts.slice();
  out[mi] = { ...main, plates };
  return out;
}
const addV = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const r3 = (v) => { const x = Math.round(v * 1000) / 1000; return Object.is(x, -0) ? 0 : x; };

/**
 * Start the ship pass for a definition (null when it uses none of it). helpers: {rot(p) -> 3x3 rows,
 * metres (internal units of a smooth model: replies and errors in metres)}.
 * Returns {def (mirrors and regions applied), at(p, i), hull(q, i), collect(id, r, place), sub(type, part, assembly), finish(parts), info(), len(v)}.
 */
export function shipBegin(def, helpers) {
  if (!shipNeeds(def)) return null;
  if (def.surface !== undefined && !SURFACES.includes(def.surface)) throw new Error(`surface must be ${SURFACES.map((s) => `"${s}"`).join(' or ')} ("clean": livery colours, no panel grid; "kit": the painted kit textures), got ${JSON.stringify(def.surface)}`);
  const L = liveryOf(def.livery, def._project_roles ?? null); // (G1: the project's role table, set by projectstyle.js resolveDef)
  const clean = cleanSurface(def);
  const len = (v) => (helpers.metres ? `${r3(v / 32)} m` : `${Math.round(v * 100) / 100} px`);
  let parts = [];
  const notes = [], taken = new Set(def.parts.map((p) => p && p.name).filter(Boolean));
  def.parts.forEach((p, i) => parts.push(...(p && SHIP_TYPES.has(p.type) && ASSEMBLIES[p.type] && MIRROR_X(p.mirror) ? mirrorPart(p, i, notes) : [p])));
  /** Name the mirrored copy by the side it landed on (null: it sits on the mirror plane, no copy). */
  const nameCopy = (p) => {
    const i = p._mcopy, o = { ...p }; delete o._mcopy;
    const x = Array.isArray(o.at) ? Number(o.at[0]) : o.on_hull ? 0.5 - Number(o.on_hull.u ?? 0) : 0;
    const base = o.name ?? o.id ?? `${o.type}${i}`;
    if (Math.abs(x) < 1e-9) { notes.push(`part ${i} (${o.type} "${base}"): mirror x has no copy: the part sits on the mirror plane`); return null; }
    let n2 = `${base}${x < 0 ? '_r' : '_l'}`;
    for (let k = 2; taken.has(n2); k++) n2 = `${base}${x < 0 ? '_r' : '_l'}${k}`;
    taken.add(n2);
    if (o.name) o.name = n2; else o.id = n2;
    notes.push(`part ${i} (${o.type} "${base}"): mirror x builds a second ${o.type} "${n2}" at the mirrored position (mirrored, with its own anchors)`);
    return o;
  };
  parts = hullRegions(parts, L);
  const anchors = new Map(), reports = [];
  const resolve = (ref, i) => {
    const key = String(ref.anchor);
    if (!anchors.has(key)) {
      const pre = key.split('.')[0], near = [...anchors.keys()].filter((k) => k.startsWith(pre + '.'));
      throw new Error(`part ${i}: at.anchor "${key}" is not defined ${near.length ? `(${pre} has ${near.map((k) => k.slice(pre.length + 1)).join(', ')})` : `(anchors so far: ${[...new Set([...anchors.keys()].map((k) => k.split('.')[0]))].join(', ') || 'none'}; a part's anchors exist after it, so list the part it refers to first)`}`);
    }
    const off = Array.isArray(ref.offset) ? ref.offset.map(Number) : [0, 0, 0];
    const p = addV(anchors.get(key), [off[0] || 0, off[1] || 0, off[2] || 0]);
    if (ref._flip) p[0] = -p[0];
    return p.map(r3);
  };
  return {
    def: parts === def.parts ? def : { ...def, parts },
    clean, livery: L, len, notes,
    at(p, i) { const q = isAnchorAt(p.at) ? { ...p, at: resolve(p.at, i) } : p; return q._mcopy !== undefined ? nameCopy(q) : q; },
    hull(q, i) {
      // anchors of a hull part: nose, tail, top, bottom, left, right, top_front, top_rear, keel_front, keel_rear
      const id = q.name ?? q.id ?? `hull${i}`;
      let S;
      try { S = hullSurface(q); } catch { return; }
      const R = helpers.rot(q), at = Array.isArray(q.at) ? q.at.map(Number) : [0, 0, 0];
      const W = (p) => addV(at, [R[0][0] * p[0] + R[0][1] * p[1] + R[0][2] * p[2], R[1][0] * p[0] + R[1][1] * p[1] + R[1][2] * p[2], R[2][0] * p[0] + R[2][1] * p[1] + R[2][2] * p[2]]).map(r3);
      const mid = (t) => { const e = S.extentAt(t); return [0, (e.top + e.bottom) / 2, S.z(t)]; };
      const pts = { nose: mid(1), tail: mid(0), top: S.point(0.5, 0), bottom: S.point(0.5, 0.5), left: S.point(0.5, 0.25), right: S.point(0.5, 0.75), top_front: S.point(0.75, 0), top_rear: S.point(0.25, 0), keel_front: S.point(0.8, 0.5), keel_rear: S.point(0.3, 0.5) };
      for (const [k, v] of Object.entries(pts)) anchors.set(`${id}.${k}`, W(v));
    },
    collect(id, r, place) {
      for (const [k, v] of Object.entries(r.anchors || {})) anchors.set(`${id}${k}`, place(v).map(r3));
      if (r.report) reports.push({ id, ...r.report, ...(r.report.points ? { points: r.report.points.map((q) => place(q).map(r3)) } : {}) });
    },
    sub(type, s, q = {}) {
      if (!clean || !KIT_SHIP.has(type)) return s;
      // an explicit texture on the assembly wins over the livery: only the kit DEFAULTS turn into roles
      const given = new Set();
      for (const k of TEX_KEYS) if (typeof q[k] === 'string') given.add(q[k]);
      if (q.textures && typeof q.textures === 'object') for (const v of Object.values(q.textures)) if (typeof v === 'string') given.add(v);
      const o = { ...s }, map = (v) => (typeof v !== 'string' || given.has(v) ? v : CLEAN_MAP[v] ?? (/^kit_(hull|armor|hull_dark|metal|metal_dark|accent)_([0-9a-fA-F]{6})$/.test(v) ? `#${v.slice(-6)}` : v));
      for (const k of TEX_KEYS) if (o[k] !== undefined) o[k] = map(o[k]);
      for (const k of ['faces', 'textures']) if (o[k] && typeof o[k] === 'object') o[k] = Object.fromEntries(Object.entries(o[k]).map(([a, v]) => [a, map(v)]));
      if (o.panel_lines && o.type === 'hull' && !q.panel_lines) delete o.panel_lines; // calm panels: no grooved grid on kit pieces
      return o;
    },
    finish(out) {
      const res = (v) => {
        if (ROLE_RE.test(v)) return L.roles[v.slice(1)];
        throw new Error(`unknown livery role "${v}": use ${ROLES.map((r) => `@${r}`).join('|')} (or a colour "#rrggbb")`);
      };
      return out.map((p) => (p && typeof p === 'object' ? walkRoles(p, res) : p));
    },
    info() {
      return { anchors: Object.fromEntries(anchors), reports, warnings: liveryCheck(L.roles, { accept: L.accept }), livery: L, clean };
    },
  };
}

// ---------- reply ----------
/** Volume centroid of a built mesh (divergence theorem over its closed parts; glass included). */
export function meshCentroid(mesh) {
  let V = 0; const c = [0, 0, 0];
  for (const g of mesh.groups.values()) {
    if (g.overlay) continue;
    const P = g.pos, I = g.idx;
    for (let k = 0; k < I.length; k += 3) {
      const a = [P[I[k] * 3], P[I[k] * 3 + 1], P[I[k] * 3 + 2]], b = [P[I[k + 1] * 3], P[I[k + 1] * 3 + 1], P[I[k + 1] * 3 + 2]], d = [P[I[k + 2] * 3], P[I[k + 2] * 3 + 1], P[I[k + 2] * 3 + 2]];
      const v = (a[0] * (b[1] * d[2] - b[2] * d[1]) - a[1] * (b[0] * d[2] - b[2] * d[0]) + a[2] * (b[0] * d[1] - b[1] * d[0])) / 6;
      V += v; for (let q = 0; q < 3; q++) c[q] += (v * (a[q] + b[q] + d[q])) / 4;
    }
  }
  return Math.abs(V) > 1e-9 ? c.map((x) => x / V) : null;
}
/** Signed distance from (x, z) to the edge of the convex stance polygon (> 0 inside). */
function stanceMargin(pts, x, z) {
  const P = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]), cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of P.slice().reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  const H = [...lo.slice(0, -1), ...up.slice(0, -1)];
  if (H.length < 3) return -Infinity;
  let m = Infinity;
  for (let i = 0; i < H.length; i++) { const a = H[i], b = H[(i + 1) % H.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; m = Math.min(m, cr(a, b, [x, z]) / L); }
  return m;
}
/**
 * The create / update / info block of a ship definition: {block:{surface, livery, anchors, stance_*}, warnings:[..]}
 * (block null when the ship pass did not run). unit(v) -> reply number (metres in smooth, px in pixel);
 * mesh (the built model) gives the centre of mass and the lowest point for the stance.
 */
export function shipReply(xdef, unit, { positions = false, label = '', mesh = null } = {}) {
  const S = xdef && xdef._expanded && xdef._expanded.ship;
  if (!S) return { block: null, warnings: [] };
  const u = (v) => Math.round(unit(v) * 100) / 100, U = (v) => `${u(v)}${label}`;
  const groups = {}, warnings = S.warnings.map((w) => w.text);
  for (const k of Object.keys(S.anchors)) { const [p, ...rest] = k.split('.'); (groups[p] || (groups[p] = [])).push(rest.join('.')); }
  const block = {
    surface: S.clean ? 'clean' : 'parts',
    livery: `${S.livery.scheme}: ${['base', 'secondary', 'accent', 'marking', 'emissive'].map((k) => `${k} ${S.livery.roles[k]}`).join(', ')}${S.livery.accept ? ' (contrast accepted)' : ''}`,
    anchors: positions ? Object.fromEntries(Object.entries(S.anchors).map(([k, v]) => [k, v.map((x) => Math.round(unit(x) * 1e4) / 1e4)])) : Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.join(' ')])),
  };
  if (!positions && Object.keys(S.anchors).length) block.anchor_use = 'at:{anchor:"<part>.<anchor>", offset?:[x,y,z]} places a later part there; info lists the positions';
  const cg = mesh && S.reports.some((r) => r.kind === 'gear') ? meshCentroid(mesh) : null;
  let lowest = Infinity;
  if (mesh) for (const g of mesh.groups.values()) for (let i = 1; i < g.pos.length; i += 3) lowest = Math.min(lowest, g.pos[i]);
  for (const r of S.reports) if (r.kind === 'gear') {
    const zs = r.points.map((q) => q[2]), xs = r.points.map((q) => q[0]);
    const level = r.points.every((q) => Math.abs(q[1] - r.ground) < 0.05);
    let tail = '';
    const cz = r.cg !== undefined ? r.cg : cg ? cg[2] : undefined, cx = cg ? cg[0] : 0;
    if (cz !== undefined) {
      const m = stanceMargin(r.points.map((q) => [q[0], q[2]]), cx, cz), wb = Math.max(...zs) - Math.min(...zs) || 1;
      const mains = zs.filter((z) => z < Math.max(...zs) - 1e-6), mz = mains.length ? Math.max(...mains) : Math.min(...zs);
      tail = `; centre of mass ${r.cg !== undefined ? '(given) ' : ''}z ${U(cz)}, ${U(Math.abs(cz - mz))} ${cz >= mz ? 'ahead of' : 'BEHIND'} the main legs, ${m > 0 ? `${U(m)} inside` : `${U(-m)} OUTSIDE`} the stance`;
      if (m < 0.04 * wb) warnings.push(`gear ${r.id}: the centre of mass (z ${U(cz)}) is ${m > 0 ? `only ${U(m)} inside` : `${U(-m)} outside`} the stance; the ship would tip ${cz < mz ? 'onto its tail' : 'over'}. Fix: move the main legs ${cz < mz ? 'aft' : 'out'} (legs:[[x,z],..]) or the heavy parts ${cz < mz ? 'forward' : 'inboard'}`);
    }
    block[`stance_${r.id}`] = `${r.points.length} legs (${r.layout}): every foot at y ${U(r.ground)} (${level ? 'level' : 'NOT level'}); wheelbase ${U(wb0(zs))}, track ${U(Math.max(...xs) - Math.min(...xs))}; struts ${U(Math.min(...r.struts))}-${U(Math.max(...r.struts))} long, ${U(r.r * 2)} thick${tail}`;
    if (mesh && lowest < r.ground - 0.3) warnings.push(`gear ${r.id}: geometry reaches ${U(r.ground - lowest)} below the ground (y ${U(lowest)}) with the gear down: raise the hull, lengthen the legs (ground lower) or move the low part up`);
  }
  for (const r of S.reports) if (r.kind === 'canopy' && r.gap > r.tol) warnings.push(`canopy ${r.id}: ${r.why} leaves a gap of up to ${U(r.gap)} under the sill: ${r.fix}`);
  return { block, warnings };
}
const wb0 = (zs) => Math.max(...zs) - Math.min(...zs);
