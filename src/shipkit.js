// Ship pass of the assembly expansion (kitparts.js expandDef calls it): the clean low-poly hull
// surface (livery colour roles instead of painted kit panels), named anchors every ship part reports
// (at:{anchor:"wing_l.tip"} places the next part on them), mirror:"x" on assemblies, livery regions
// on the main hull and the value / contrast check that keeps a ship readable at thumbnail size.
//
// Nothing here runs for a definition that uses none of it (shipNeeds), so older models expand and
// export exactly as before.
import { hullSurface } from './hull.js';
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
 * Livery of a model: {scheme, roles, regions}. livery: undefined (scheme ivory) | "<scheme>" |
 * {scheme?, base?, secondary?, accent?, marking?, emissive?, trim?, glass?, metal?, nose?, bands?,
 * spine?, tips?, cowls?}. A string that is not a scheme name (a template's livery canvas) counts as none.
 */
export function liveryOf(livery) {
  const o = livery && typeof livery === 'object' && !Array.isArray(livery) ? livery : typeof livery === 'string' && SCHEMES[livery] ? { scheme: livery } : {};
  const scheme = o.scheme ?? 'ivory';
  if (!SCHEMES[scheme]) throw new Error(`livery scheme "${scheme}" is unknown: ${SCHEME_NAMES.join('|')} (or give the roles: livery:{base:"#dcd8cc", secondary, accent, marking, emissive})`);
  const roles = { ...SCHEMES[scheme] };
  for (const k of ROLES) if (o[k] !== undefined) {
    if (typeof o[k] !== 'string' || !HEX.test(o[k])) throw new Error(`livery ${k} must be a colour "#rrggbb", got ${JSON.stringify(o[k])}`);
    roles[k] = o[k].toLowerCase();
  }
  const role = (v, d) => (v === false || v === null ? null : v === undefined ? d : String(v).replace(/^@/, ''));
  const regions = { nose: role(o.nose, 'accent'), bands: Array.isArray(o.bands) ? o.bands.map(Number).filter((t) => t > 0.02 && t < 0.98) : [], band_role: role(o.band_role, 'accent'), spine: role(o.spine, null), tips: role(o.tips, 'accent'), cowls: role(o.cowls, 'accent') };
  for (const [k, v] of Object.entries(regions)) if (typeof v === 'string' && !ROLES.includes(v)) throw new Error(`livery ${k} must be a role (${ROLES.join('|')}) or false, got "${v}"`);
  return { scheme, roles, regions };
}

/**
 * Value / contrast rules on the mid-grey backdrop (L* 50). Each problem comes with the fix: a role
 * colour of the same hue at a lightness that passes. [{role, text, fix:{role: hex}}]
 */
export function liveryCheck(roles) {
  const R = VALUE_RULES, out = [], L = (k) => lightness(roles[k]);
  const fmt = (k) => `${k} ${roles[k]} (L* ${r0(L(k))})`;
  const push = (role, why, hex) => out.push({ role, text: `livery ${fmt(role)}: ${why}. Fix: livery:{${role}:"${hex}"} (L* ${r0(lightness(hex))})`, fix: { [role]: hex } });
  const away = (k, from, gap) => { const l = L(k), up = Math.min(100, from + gap + 3), dn = Math.max(0, from - gap - 3); const pick = (l >= from && up <= 97) || dn < 3 ? up : dn; return withLightness(roles[k], pick); };
  if (Math.abs(L('base') - BACKDROP_L) < R.base_from_backdrop) push('base', `only ${r0(Math.abs(L('base') - BACKDROP_L))} from the mid-grey backdrop (L* ${BACKDROP_L}); the base covers most of the ship and must be at least ${R.base_from_backdrop} L* lighter or darker to read at thumbnail size`, away('base', BACKDROP_L, R.base_from_backdrop));
  const dB = Math.abs(L('secondary') - L('base')), dK = Math.abs(L('secondary') - BACKDROP_L);
  if (dB < R.secondary_from_base || dK < R.secondary_from_backdrop) {
    // candidates on both sides of the base, keep the first that clears both gaps
    const cands = [L('base') + R.secondary_from_base + 3, L('base') - R.secondary_from_base - 3, L('base') - 30, L('base') + 30, BACKDROP_L - R.secondary_from_backdrop - 5, BACKDROP_L + R.secondary_from_backdrop + 5].filter((v) => Math.abs(v - L('base')) >= R.secondary_from_base + 2).filter((v) => v >= 3 && v <= 97 && Math.abs(v - BACKDROP_L) >= R.secondary_from_backdrop + 2);
    const best = cands.sort((a, b) => Math.abs(a - L('secondary')) - Math.abs(b - L('secondary')))[0] ?? (L('base') > 50 ? 25 : 80);
    push('secondary', dB < R.secondary_from_base ? `only ${r0(dB)} from the base; secondary panels need ${R.secondary_from_base} L* to read as separate parts` : `only ${r0(dK)} from the backdrop; it needs ${R.secondary_from_backdrop} L* or the parts painted in it vanish`, withLightness(roles.secondary, best));
  }
  if (deltaE(roles.accent, roles.base) < R.accent_delta_e) {
    const hex = L('base') > 55 ? '#e5622b' : '#ffb000';
    out.push({ role: 'accent', text: `livery accent ${roles.accent} is only dE ${r0(deltaE(roles.accent, roles.base))} from the base; an accent needs dE ${R.accent_delta_e} (a saturated hue the base is not). Fix: livery:{accent:"${hex}"}`, fix: { accent: hex } });
  }
  if (Math.abs(L('marking') - L('base')) < R.marking_from_base) push('marking', `only ${r0(Math.abs(L('marking') - L('base')))} from the base; numbers and stencils need ${R.marking_from_base} L* to be legible`, withLightness(roles.marking, L('base') > 50 ? Math.max(5, L('base') - R.marking_from_base - 8) : Math.min(95, L('base') + R.marking_from_base + 8)));
  if (L('emissive') < R.emissive_min_l) push('emissive', `glow must be bright (L* ${R.emissive_min_l} or more) to read as light`, withLightness(roles.emissive, R.emissive_min_l + 8));
  return out;
}

// ---------- which definitions use the ship pass ----------
/** The ship part types (kitship.js) and the airfoil builder. */
export const SHIP_TYPES = new Set(['ship_wing', 'ship_fin', 'ship_gear', 'gear_set', 'ship_engine', 'ship_canopy', 'airfoil']);
/** Older ship assemblies whose kit textures turn into livery roles in the clean surface. */
export const KIT_SHIP = new Set(['canopy', 'engine', 'thruster', 'wing', 'fin', 'landing_gear', 'intake', 'vent', 'gun_pod', 'hardpoint', 'rcs_quad', 'antenna', 'sensor_dome', 'turret', 'rotary_cannon', 'fairing', 'armor_plate', 'hinge']);
const CLEAN_MAP = { kit_hull: '@base', kit_armor: '@base', kit_slab: '@base', kit_hull_dark: '@secondary', kit_metal: '@metal', kit_metal_dark: '@trim', kit_glass: '@glass', kit_glow: '@emissive', kit_accent: '@accent', kit_hazard: '@accent' };
const TEX_KEYS = ['texture', 'color', 'top', 'bottom', 'side', 'cap', 'front', 'back', 'left', 'right', 'groove', 'plate_texture', 'housing', 'nozzle', 'dark', 'frame', 'glass', 'piston', 'door', 'barrel', 'pad'];
const isAnchorAt = (at) => !!(at && typeof at === 'object' && !Array.isArray(at) && typeof at.anchor === 'string');
const hasRole = (p) => Object.values(p).some((v) => (typeof v === 'string' && ROLE_RE.test(v)) || (v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).some((x) => typeof x === 'string' && ROLE_RE.test(x))));
/** Clean low-poly surface: surface:"clean", or a smooth vehicle model that does not ask for surface:"kit". */
export const cleanSurface = (def) => def.surface === 'clean' || (def.surface !== 'kit' && isSmooth(def) && /^vehicle/.test(String(def.class ?? '')));
export function shipNeeds(def) {
  if (!def || !Array.isArray(def.parts)) return false;
  if ((def.livery && typeof def.livery === 'object') || (typeof def.livery === 'string' && SCHEMES[def.livery]) || cleanSurface(def)) return true;
  return def.parts.some((p) => p && (SHIP_TYPES.has(p.type) || isAnchorAt(p.at) || hasRole(p)));
}

// ---------- the pass ----------
const MIRROR_SWAP = (s) => s.replace(/_l(?=\.)/g, '\u0000').replace(/_r(?=\.)/g, '_l').replace(/\u0000/g, '_r');
/** mirror:"x" on an assembly: two parts, <name>_l (+x, the left side) and <name>_r. */
function mirrorPart(p) {
  const at = Array.isArray(p.at) ? p.at.map(Number) : isAnchorAt(p.at) ? p.at : [0, 0, 0];
  const left = Array.isArray(at) ? at[0] >= 0 : true;
  const sfx = (q, s) => { const o = { ...q }; if (o.name) o.name = `${o.name}_${s}`; if (o.id !== undefined) o.id = `${o.id}_${s}`; return o; };
  const a = { ...p }; delete a.mirror;
  const b = { ...a, _mirror: true };
  if (Array.isArray(at)) b.at = [-at[0], at[1] ?? 0, at[2] ?? 0];
  else b.at = { ...at, anchor: MIRROR_SWAP(at.anchor), ...(Array.isArray(at.offset) ? { offset: [-Number(at.offset[0] ?? 0), Number(at.offset[1] ?? 0), Number(at.offset[2] ?? 0)] } : {}) };
  if (Array.isArray(p.rotate)) b.rotate = [Number(p.rotate[0] ?? 0), -Number(p.rotate[1] ?? 0), -Number(p.rotate[2] ?? 0)];
  if (p.on_hull && typeof p.on_hull === 'object') { b.on_hull = { ...p.on_hull, u: 1 - Number(p.on_hull.u ?? 0) }; }
  return left ? [sfx(a, 'l'), sfx(b, 'r')] : [sfx(a, 'r'), sfx(b, 'l')];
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
 * Start the ship pass for a definition (null when it uses none of it). helpers: {rot(p) -> 3x3 rows}.
 * Returns {def (mirrors and regions applied), at(p, i), hull(q, i), collect(id, F, r, place), sub(type, part), finish(parts), info()}.
 */
export function shipBegin(def, helpers) {
  if (!shipNeeds(def)) return null;
  const L = liveryOf(def.livery);
  const clean = cleanSurface(def);
  let parts = [];
  for (const p of def.parts) parts.push(...(p && p.mirror === 'x' && ASSEMBLIES[p.type] && !(p.type === 'ship_wing' && (p.side ?? 'both') === 'both') ? mirrorPart(p) : [p]));
  parts = hullRegions(parts, L);
  const anchors = new Map(), reports = [];
  const resolve = (ref, i) => {
    const key = String(ref.anchor);
    if (!anchors.has(key)) {
      const pre = key.split('.')[0], near = [...anchors.keys()].filter((k) => k.startsWith(pre + '.'));
      throw new Error(`part ${i}: at.anchor "${key}" is not defined ${near.length ? `(${pre} has ${near.map((k) => k.slice(pre.length + 1)).join(', ')})` : `(anchors so far: ${[...new Set([...anchors.keys()].map((k) => k.split('.')[0]))].join(', ') || 'none'}; a part's anchors exist after it, so list the part it refers to first)`}`);
    }
    const off = Array.isArray(ref.offset) ? ref.offset.map(Number) : [0, 0, 0];
    return addV(anchors.get(key), [off[0] || 0, off[1] || 0, off[2] || 0]).map(r3);
  };
  return {
    def: parts === def.parts ? def : { ...def, parts },
    clean, livery: L,
    at(p, i) { return isAnchorAt(p.at) ? { ...p, at: resolve(p.at, i) } : p; },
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
    sub(type, s) {
      if (!clean || !KIT_SHIP.has(type)) return s;
      const o = { ...s }, map = (v) => (typeof v !== 'string' ? v : CLEAN_MAP[v] ?? (/^kit_(hull|armor|hull_dark|metal|metal_dark|accent)_([0-9a-fA-F]{6})$/.test(v) ? `#${v.slice(-6)}` : v));
      for (const k of TEX_KEYS) if (o[k] !== undefined) o[k] = map(o[k]);
      for (const k of ['faces', 'textures']) if (o[k] && typeof o[k] === 'object') o[k] = Object.fromEntries(Object.entries(o[k]).map(([a, v]) => [a, map(v)]));
      if (o.panel_lines && o.type === 'hull') delete o.panel_lines; // calm panels: no painted / grooved grid on kit pieces
      return o;
    },
    finish(out) {
      const res = (v) => (typeof v === 'string' && ROLE_RE.test(v) ? L.roles[v.slice(1)] : v);
      return out.map((p) => {
        if (!p || !hasRole(p) && !(Array.isArray(p.plates) && p.plates.some((q) => q && ROLE_RE.test(String(q.texture))))) return p;
        const o = {};
        for (const [k, v] of Object.entries(p)) {
          if (k === 'name' || k === 'id' || k === 'parent' || k === 'type' || k === 'text') o[k] = v;
          else if (k === 'plates' && Array.isArray(v)) o[k] = v.map((q) => (q && typeof q === 'object' ? { ...q, texture: res(q.texture) } : q));
          else if (v && typeof v === 'object' && !Array.isArray(v) && (k === 'faces' || k === 'textures' || k === 'glass')) o[k] = Object.fromEntries(Object.entries(v).map(([a, x]) => [a, res(x)]));
          else o[k] = res(v);
        }
        return o;
      });
    },
    info() {
      return { anchors: Object.fromEntries(anchors), reports, warnings: liveryCheck(L.roles), livery: L, clean };
    },
  };
}

// ---------- reply ----------
/**
 * The create / update / info block of a ship definition: {ship:{livery, anchors, gear?}, warnings:[..]}
 * (empty object when the ship pass did not run). unit(v) -> reply number (metres in smooth, px in pixel).
 */
export function shipReply(xdef, unit, { positions = false, label = '' } = {}) {
  const S = xdef && xdef._expanded && xdef._expanded.ship;
  if (!S) return { block: null, warnings: [] };
  const u = (v) => Math.round(unit(v) * 100) / 100, U = (v) => `${u(v)}${label}`;
  const groups = {};
  for (const k of Object.keys(S.anchors)) { const [p, ...rest] = k.split('.'); (groups[p] || (groups[p] = [])).push(rest.join('.')); }
  const block = {
    surface: S.clean ? 'clean' : 'parts',
    livery: `${S.livery.scheme}: ${['base', 'secondary', 'accent', 'marking', 'emissive'].map((k) => `${k} ${S.livery.roles[k]}`).join(', ')}`,
    anchors: positions ? Object.fromEntries(Object.entries(S.anchors).map(([k, v]) => [k, v.map((x) => Math.round(unit(x) * 1e4) / 1e4)])) : Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.join(' ')])),
  };
  if (!positions && Object.keys(S.anchors).length) block.anchor_use = 'at:{anchor:"<part>.<anchor>", offset?:[x,y,z]} places a later part there; info lists the positions';
  for (const r of S.reports) if (r.kind === 'gear') {
    const zs = r.points.map((q) => q[2]), xs = r.points.map((q) => q[0]);
    const level = r.points.every((q) => Math.abs(q[1] - r.ground) < 0.05);
    block[`stance_${r.id}`] = `${r.points.length} legs (${r.layout}): every foot at y ${U(r.ground)} (${level ? 'level' : 'NOT level'}); wheelbase ${U(Math.max(...zs) - Math.min(...zs))}, track ${U(Math.max(...xs) - Math.min(...xs))}; struts ${U(Math.min(...r.struts))}-${U(Math.max(...r.struts))} long, ${U(r.r * 2)} thick${r.cg === undefined ? '' : `; centre z ${U(r.cg)} ${r.cg_inside ? 'inside' : 'OUTSIDE (move the main legs toward the nose or the nose leg forward)'} the stance`}`;
  }
  return { block, warnings: S.warnings.map((w) => w.text) };
}
