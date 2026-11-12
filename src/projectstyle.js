// Project style (G1, plan decision D16): one 3D style per art_project, read by every model in the
// project, so assets made by different agents look like one game.
//
// Stored on the project as `style` (art_project create / update {style}), fully resolved (a preset
// plus the project's overrides), with a schema version and a revision that grows on every change.
// Pixel projects never get one: a project without `style` stores and behaves exactly as before.
//
// What reads it (the seams other packages use; field names are the contract):
//   colour roles   style.roles {base, secondary, accent, dark, trim, metal, marking, glass, emissive, warning}
//                  ("#rrggbb"); a superset of V1's livery roles (shipkit.js ROLES). Liveries:
//                  style.liveries {<name>: {roles: {<role>: hex}, note}}; a model picks one with
//                  livery:"<name>". rolesFor(style, livery) gives the active table (A1: roles -> colour).
//   ranges         style.ranges {<role>: {L:[min,max], C:[min,max], hue}} (CIE L*, chroma, hue window
//                  in degrees around the role's hue; null = any hue), style.accent_share [min, max].
//   materials      style.materials {<name>: {metal:[a,b], rough:[a,b], roles:[..], glass?, opacity?, emissive?}}.
//   shape          style.shape {language (A1 style language: angular | rounded | industrial | sleek),
//                  bevel (soft | crisp | chamfer | sharp), corner_radius_m {<class>: m}, sections [..],
//                  taper (0..0.4: how much forms narrow toward the top / front)}.
//   per class      style.density {<class>: {small, medium, large}} (small details per m2 of bounding-box
//                  surface by size tier), style.budgets {triangles, materials, draw_calls: {<class>: n}},
//                  style.texel_density {<class>: px per m}.
//   other          style.wear ("none" | "light" | "any"), style.naming {parts, sockets}, style.notes.
//   plant roles    foliage, foliage_alt, blossom, bark (vegetation archetypes); a model's colours are matched
//                  against them only when it uses one (usesPlants: a plant part, a deck, a planter_bed with a bench), so a
//                  green prop is not a "foliage" shade.
//   helpers        rolesForKit(style, livery) = the 8 V1 ship roles (never throws on dark / warning);
//                  styleShape(style, cls) = {language, bevel, bevel_spec, corner_radius_m, sections, taper};
//                  NEUTRAL_ROLES = every role where there is no style. Archetypes and generators emit "@role"
//                  strings, never baked hex, so a project style (or a new one) colours them at build.
//   role caps      the style check's detail-role caps are class-aware (checks/style.js ROLE_CAPS /
//                  roleCaps(cls): glass may cover 70% of a structure, 30% of a prop).
//
// Models: a model with project:"<name>" (and the project has a style) gets, at every build (preview,
// critique, export), its "@role" / "@<livery>.<role>" colour strings resolved, the project's bevel
// character on smooth parts that set no bevel, and the project's texel density when it sets none
// (resolveDef). The stored definition keeps the role names, so a new project style re-skins it.
import fs from 'node:fs';
import path from 'node:path';
import { parseColor, toHex } from './color.js';
import { CLASSES, CLASS_NAMES, isSmooth, UNITS_PER_METRE } from './model/style.js';
import { AUTO_FLOOR_M, AUTO_REL, AUTO_SEGMENTS } from './model/bevel.js';
import { nearestOption } from './model/options.js';
import { SCHEMES, liveryCheck, VALUE_RULES } from './shipkit.js';
import { GROUND_PART_TYPES, groundDefaults } from './ground/roles.js';
import { checkLine, LINES } from './archetype/lines.js';

export const STYLE_VERSION = 1;
/** Colour roles (V1's livery roles base, secondary, accent, marking, emissive, trim, glass, metal are all here). */
export const ROLES = ['base', 'secondary', 'accent', 'dark', 'trim', 'metal', 'marking', 'glass', 'emissive', 'warning', 'foliage', 'foliage_alt', 'blossom', 'bark'];
/** Plant roles (vegetation archetypes): judged only on models that use one, so a green prop is not a "foliage" shade. */
export const PLANT_ROLES = new Set(['foliage', 'foliage_alt', 'blossom', 'bark']);
export const ROLE_USE = {
  base: 'large calm surfaces', secondary: 'frames, second panels', accent: 'small highlights (handles, a stripe, buttons)', dark: 'recesses, vents, rubber',
  trim: 'edges and rails', metal: 'bare metal: hinges, pistons', marking: 'labels, numbers', glass: 'glass, lenses (glass:true)', emissive: 'lights, screens', warning: 'hazard / safety marks',
  foliage: 'leaves', foliage_alt: 'second leaf tone', blossom: 'flowers', bark: 'trunks, stems',
};
/**
 * Role colours where a model has no project style (no project, a project without a style, or the style
 * deleted): V1's ivory ship scheme for its 8 roles (exactly what V1 resolves outside a project) plus
 * neutral dark, warning and plant colours, so a role name always resolves.
 */
export const NEUTRAL_ROLES = { base: '#dcd8cc', secondary: '#3e4a5a', accent: '#e5622b', dark: '#25282d', trim: '#2a2f36', metal: '#8c939c', marking: '#1f242b', glass: '#9fd6ea', emissive: '#7fd8ff', warning: '#f0b429', foliage: '#5f9e4a', foliage_alt: '#93c45a', blossom: '#f2a7c3', bark: '#6b5444' };
/** A1's style languages (the archetype engine reads style.shape.language). */
export const LANGUAGES = ['angular', 'rounded', 'industrial', 'sleek'];
/** Bevel characters, softest last: the default bevel a project gives smooth parts that set none. */
export const BEVELS = ['sharp', 'chamfer', 'crisp', 'soft'];
export const SECTIONS = ['box', 'rounded_box', 'chamfered_box', 'pill', 'round', 'hex', 'wedge', 'soft_box'];
export const WEAR = ['none', 'light', 'any'];
/** Size tiers of the detail density (largest dimension of the model): small < 1 m, medium < 8 m, large. */
export const TIERS = [['small', 1], ['medium', 8], ['large', Infinity]];
/** Part types that take the project's default bevel (P1.2 geometric bevels). */
export const BEVEL_PART_TYPES = new Set(['box', 'cylinder', 'cone', 'prism', 'shape', 'loft', 'wing_panel']);

// ---------- colour ----------
/** "#rrggbb" of any colour the tool accepts (alpha dropped); throws with the accepted forms. */
export function hexOf(v) {
  const c = parseColor(v);
  return toHex([c[0], c[1], c[2], 255]);
}
const lin = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const fLab = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
/** CIE L*a*b* (D65) of [r, g, b] (0..255) or a hex string. */
export function labOf(c) {
  const [r, g, b] = (typeof c === 'string' ? parseColor(c) : c).slice(0, 3).map(lin);
  const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, Y = 0.2126 * r + 0.7152 * g + 0.0722 * b, Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const fx = fLab(X), fy = fLab(Y), fz = fLab(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
/** [L*, chroma, hue degrees] of a colour. */
export function lchOf(c) { const [L, a, b] = labOf(c); return [L, Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360]; }
/** CIE76 colour distance (dE): about 2 is just visible, 10 a clearly different shade, 30 another colour. */
export const deltaE = (x, y) => { const a = labOf(x), b = labOf(y); return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); };
const hueGap = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const r0 = (v) => Math.round(v);

// ---------- presets ----------
/** Detail density table (small details per m2 of bounding-box surface) for a clean style; presets scale it. */
const DENSITY = {
  fp_weapon: [40, 10, 2], hero_prop: [12, 3, 0.8], prop: [8, 2, 0.5], character: [20, 4, 1],
  vehicle_small: [12, 1.5, 0.3], vehicle_large: [10, 1, 0.15], structure: [6, 0.8, 0.1], interior: [8, 1, 0.2],
};
const MATERIALS_PER_CLASS = { fp_weapon: 8, hero_prop: 8, prop: 6, character: 8, vehicle_small: 10, vehicle_large: 12, structure: 12, interior: 14 };
/** Corner radius per class (metres) of a soft style; angular styles use a quarter of it. */
const CORNER = { fp_weapon: 0.004, hero_prop: 0.012, prop: 0.02, character: 0.01, vehicle_small: 0.08, vehicle_large: 0.3, structure: 0.4, interior: 0.03 };
const perClass = (f) => Object.fromEntries(CLASS_NAMES.map((c) => [c, f(c)]));
const round3 = (v) => Math.round(v * 1000) / 1000;
const PAINT = ['base', 'secondary', 'accent', 'dark', 'trim', 'marking', 'warning'];
function preset(o) {
  return {
    roles: o.roles,
    ranges: {},
    accent_share: o.accent_share ?? [0.01, 0.15],
    liveries: o.liveries ?? {},
    materials: o.materials ?? {
      paint: { metal: [0, 0.3], rough: [0.35, 0.7], roles: PAINT },
      metal: { metal: [0.8, 1], rough: [0.25, 0.55], roles: ['metal'] },
      polymer: { metal: [0, 0.1], rough: [0.4, 0.85], roles: ['dark', 'secondary'] },
      rubber: { metal: [0, 0.05], rough: [0.8, 1], roles: ['dark'] },
      glass: { glass: true, opacity: [0.25, 0.6], metal: [0, 0.1], rough: [0, 0.2], roles: ['glass'] },
      emissive: { emissive: true, metal: [0, 0.1], rough: [0.3, 0.8], roles: ['emissive'] },
    },
    shape: { language: o.language, bevel: o.bevel, corner_radius_m: perClass((c) => round3(CORNER[c] * (o.corner ?? 1))), sections: o.sections, taper: o.taper },
    density: perClass((c) => Object.fromEntries(TIERS.map(([t], i) => [t, round3(DENSITY[c][i] * (o.density ?? 1))]))),
    budgets: {
      triangles: perClass((c) => CLASSES[c].triangle_budget[1]),
      materials: perClass((c) => MATERIALS_PER_CLASS[c]),
      draw_calls: perClass((c) => MATERIALS_PER_CLASS[c]),
    },
    texel_density: perClass((c) => CLASSES[c].texel_density),
    wear: o.wear ?? 'none',
    naming: { parts: 'snake_case nouns, sides as _l / _r: body, lid, handle_l', sockets: 'mount, grip, muzzle, attach_1..n, light_1..n' },
    notes: o.notes,
  };
}
/** Starting points (original; a project picks one and overrides any field). */
export const PRESETS = {
  clean_frontier: preset({
    roles: { base: '#e6e1d3', secondary: '#3b4048', accent: '#e8742a', dark: '#23272d', trim: '#6b727b', metal: '#9aa1a9', marking: '#2c323a', glass: '#4fb3bf', emissive: '#8ff0ff', warning: '#f2b632', foliage: '#5f9e4a', foliage_alt: '#93c45a', blossom: '#f2a7c3', bark: '#6b5444' },
    language: 'rounded', bevel: 'soft', sections: ['rounded_box', 'pill', 'chamfered_box'], taper: 0.1,
    notes: 'Clean, bright, manufactured frontier tech: large calm ivory panels, graphite frames, teal glass, one small orange accent. Never rusty or abandoned.',
  }),
  corporate_orbital: preset({
    roles: { base: '#f3f5f7', secondary: '#c3cad3', accent: '#d4a32c', dark: '#26324a', trim: '#2f6fc0', metal: '#b5bcc6', marking: '#1d4f9a', glass: '#7fb2e5', emissive: '#bfe4ff', warning: '#ff9f1a', foliage: '#4fa86a', foliage_alt: '#9ccf6e', blossom: '#f5c6d8', bark: '#7a6a5a' },
    language: 'sleek', bevel: 'soft', sections: ['pill', 'rounded_box', 'round'], taper: 0.2, density: 0.8, corner: 1.25, accent_share: [0.01, 0.1],
    notes: 'Premium orbital corporate design: white and pale grey shells, blue trim lines, a thin gold accent, sleek tapered forms, very little surface detail.',
  }),
  industrial_utility: preset({
    roles: { base: '#bdc1c5', secondary: '#2a2c2f', accent: '#f2c018', dark: '#1a1b1d', trim: '#7c8187', metal: '#8f959c', marking: '#111214', glass: '#8fb8c8', emissive: '#ffd35a', warning: '#e8611c', foliage: '#6b8f3e', foliage_alt: '#93a84f', blossom: '#e8c547', bark: '#5a4a3c' },
    language: 'industrial', bevel: 'chamfer', sections: ['chamfered_box', 'box', 'hex'], taper: 0, density: 1.6, corner: 0.25, accent_share: [0.01, 0.2], wear: 'light',
    notes: 'Clean working machinery: light grey housings, black frames, yellow safety accents, chamfered boxy forms, visible bolts and handles. Maintained, never rusty.',
  }),
  military_matte: preset({
    roles: { base: '#383c30', secondary: '#959a85', accent: '#c8321f', dark: '#1e2019', trim: '#5f6457', metal: '#6e7378', marking: '#d9d6c4', glass: '#5c7a7a', emissive: '#ffa860', warning: '#e0b23a', foliage: '#4b5a32', foliage_alt: '#6f7a45', blossom: '#b8a65a', bark: '#4a3f33' },
    language: 'angular', bevel: 'chamfer', sections: ['chamfered_box', 'wedge', 'hex'], taper: 0.15, density: 1.3, corner: 0.25, accent_share: [0.01, 0.08],
    materials: {
      paint: { metal: [0, 0.2], rough: [0.6, 0.95], roles: PAINT },
      metal: { metal: [0.7, 1], rough: [0.3, 0.75], roles: ['metal'] }, // (rough 0.3+: the ship kit's bare_metal nozzles, 0.35, are in the set)
      polymer: { metal: [0, 0.1], rough: [0.55, 0.95], roles: ['dark', 'secondary'] },
      rubber: { metal: [0, 0.05], rough: [0.8, 1], roles: ['dark'] },
      glass: { glass: true, opacity: [0.3, 0.7], metal: [0, 0.1], rough: [0, 0.25], roles: ['glass'] },
      emissive: { emissive: true, metal: [0, 0.1], rough: [0.3, 0.8], roles: ['emissive'] },
    },
    notes: 'Matte military hardware: dark olive-grey plates, lighter grey-green frames, a small red accent, angular chamfered forms, stencilled markings. Kept in service, not wrecked.',
  }),
};
export const PRESET_NAMES = Object.keys(PRESETS);

// ---------- validation ----------
const TOP_KEYS = ['preset', 'roles', 'ranges', 'accent_share', 'liveries', 'materials', 'shape', 'density', 'budgets', 'texel_density', 'wear', 'naming', 'notes', 'contrast', 'lines'];
const SHAPE_KEYS = ['language', 'bevel', 'corner_radius_m', 'sections', 'taper'];
const MATERIAL_KEYS = ['metal', 'rough', 'roles', 'glass', 'opacity', 'emissive'];
const RANGE_KEYS = ['L', 'C', 'hue'];
const LIVERY_KEYS = ['roles', 'note'];
const BUDGET_KEYS = ['triangles', 'materials', 'draw_calls'];
const NAMING_KEYS = ['parts', 'sockets'];
const NOTES_MAX = 400;
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const clone = (o) => JSON.parse(JSON.stringify(o));
/** Unknown keys of o at `where` -> error with the nearest name. */
function keysOk(o, keys, where) {
  for (const k of Object.keys(o)) {
    if (keys.includes(k)) continue;
    const near = nearestOption(k, new Set(keys));
    throw new Error(`style: unknown key "${k}"${where ? ` in ${where}` : ''}${near ? ` (did you mean "${near}"?)` : ''}; keys: ${keys.join(', ')}`);
  }
}
const nameOk = (k, list, what) => {
  if (list.includes(k)) return;
  const near = nearestOption(k, new Set(list));
  throw new Error(`style: unknown ${what} "${k}"${near ? ` (did you mean "${near}"?)` : ''}; ${what}s: ${list.join(', ')}`);
};
const pair = (v, what, lo, hi) => {
  if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === 'number' && Number.isFinite(x)) || v[0] > v[1] || v[0] < lo || v[1] > hi) throw new Error(`style: ${what} must be [min, max] with ${lo} <= min <= max <= ${hi} (got ${JSON.stringify(v)})`);
  return [v[0], v[1]];
};
const num = (v, what, lo, hi) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new Error(`style: ${what} must be a number ${lo}..${hi} (got ${JSON.stringify(v)})`);
  return v;
};
const colour = (v, what) => {
  try { if (typeof v !== 'string' && !Array.isArray(v)) throw new Error('x'); return hexOf(v); } catch { throw new Error(`style: ${what} must be a colour "#rrggbb" (got ${JSON.stringify(v)})`); }
};
/** Per-class table patch: {<class>: value} merged onto cur (class names checked). */
function classPatch(cur, patch, what, check) {
  if (!isObj(patch)) throw new Error(`style: ${what} must be {<class>: value} (classes: ${CLASS_NAMES.join(', ')})`);
  const out = { ...cur };
  for (const [c, v] of Object.entries(patch)) { nameOk(c, CLASS_NAMES, `${what} class`); out[c] = check(v, `${what}.${c}`, cur[c]); }
  return out;
}

/** The default range of a role from its colour: L* +-12, chroma +-14, hue +-25 deg when it has colour (chroma 15+). */
export function defaultRange(hex) {
  const [L, C, h] = lchOf(hex);
  return { L: [Math.max(0, r0(L - 12)), Math.min(100, r0(L + 12))], C: [Math.max(0, r0(C - 14)), r0(C + 14)], hue: C >= 15 ? r0(h) : null };
}
/** Range of a role: the project's own or the default from its colour. */
export const rangeOf = (style, role, hex = style.roles[role]) => ({ ...defaultRange(hex), ...(style.ranges?.[role] || {}) });

/**
 * Normalise a style request against the current style (null for a new one): a preset name, or
 * {preset?, <fields>}: preset starts again from it, the other fields patch (role colours, tables per
 * class, shape, materials, liveries merge key by key). Unknown keys fail with the nearest name. ->
 * the full stored style {version, revision, preset, ...}. last = the revision of a style deleted
 * before (project.style_revision): revisions never restart, so caches keyed by revision stay right.
 */
export function normProjectStyle(input, prev = null, last = 0) {
  if (typeof input === 'string') input = { preset: input };
  if (!isObj(input)) throw new Error(`style must be a preset name (${PRESET_NAMES.join(', ')}) or {preset?, roles?, liveries?, shape?, ...} (art_help {topic:"3d", section:"project-style"})`);
  keysOk(input, TOP_KEYS, '');
  if (input.preset !== undefined) nameOk(input.preset, PRESET_NAMES, 'preset');
  const base = input.preset !== undefined ? clone(PRESETS[input.preset]) : prev ? clone(prev) : clone(PRESETS.clean_frontier);
  const s = { ...base, version: STYLE_VERSION, revision: Math.max(prev?.revision ?? 0, Number(last) || 0) + 1, preset: input.preset ?? prev?.preset ?? 'clean_frontier' };
  if (input.roles !== undefined) {
    if (!isObj(input.roles)) throw new Error(`style: roles must be {<role>: "#rrggbb"} (roles: ${ROLES.join(', ')})`);
    for (const [k, v] of Object.entries(input.roles)) { nameOk(k, ROLES, 'role'); s.roles[k] = colour(v, `roles.${k}`); }
  }
  if (input.ranges !== undefined) {
    if (!isObj(input.ranges)) throw new Error('style: ranges must be {<role>: {L?:[min,max], C?:[min,max], hue?:degrees|null}}');
    for (const [k, v] of Object.entries(input.ranges)) {
      nameOk(k, ROLES, 'role');
      if (v === null) { delete s.ranges[k]; continue; }
      if (!isObj(v)) throw new Error(`style: ranges.${k} must be {L?, C?, hue?}`);
      keysOk(v, RANGE_KEYS, `ranges.${k}`);
      const r = { ...(s.ranges[k] || {}) };
      if (v.L !== undefined) r.L = pair(v.L, `ranges.${k}.L (L* lightness)`, 0, 100);
      if (v.C !== undefined) r.C = pair(v.C, `ranges.${k}.C (chroma)`, 0, 150);
      if (v.hue !== undefined) r.hue = v.hue === null ? null : num(v.hue, `ranges.${k}.hue (degrees)`, 0, 360);
      s.ranges[k] = r;
    }
  }
  if (input.accent_share !== undefined) s.accent_share = pair(input.accent_share, 'accent_share (share of the surface)', 0, 1);
  if (input.liveries !== undefined) {
    if (!isObj(input.liveries)) throw new Error('style: liveries must be {<name>: {roles:{<role>: "#rrggbb"}, note?}}');
    for (const [n, v] of Object.entries(input.liveries)) {
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(n)) throw new Error(`style: livery name "${n}" must be 1-32 lowercase letters, digits or _ (it is written @${n}.accent)`);
      if (ROLES.includes(n)) throw new Error(`style: livery name "${n}" is a role name; pick another (for example "${n}_line")`);
      if (v === null) { delete s.liveries[n]; continue; }
      if (!isObj(v)) throw new Error(`style: liveries.${n} must be {roles:{..}, note?}`);
      keysOk(v, LIVERY_KEYS, `liveries.${n}`);
      const L = { roles: { ...(s.liveries[n]?.roles || {}) }, ...(s.liveries[n]?.note ? { note: s.liveries[n].note } : {}) };
      if (v.roles !== undefined) {
        if (!isObj(v.roles)) throw new Error(`style: liveries.${n}.roles must be {<role>: "#rrggbb"}`);
        for (const [k, c] of Object.entries(v.roles)) { nameOk(k, ROLES, 'role'); L.roles[k] = colour(c, `liveries.${n}.roles.${k}`); }
      }
      if (v.note !== undefined) L.note = String(v.note).slice(0, 120);
      s.liveries[n] = L;
    }
  }
  // A2 manufacturer lines (src/archetype/lines.js): {<name>: {language, cut, rail, accent, bias?, prefer?, about?}};
  // null removes one; a style without lines stores none (the presets are unchanged)
  if (input.lines !== undefined) {
    if (!isObj(input.lines)) throw new Error('style: lines must be {<name>: {language, cut, rail, accent, bias?, prefer?, about?}} (art_help {topic:"3d", section:"weapons"})');
    const out = { ...(s.lines || {}) };
    for (const [n, v] of Object.entries(input.lines)) {
      if (v === null) { delete out[n]; continue; }
      if (LINES[n]) throw new Error(`style: "${n}" is a built-in line (${Object.keys(LINES).join(', ')}); give yours another name`);
      const bad = checkLine(n, v);
      if (bad.length) throw new Error(`style: ${bad.join('; ')}`);
      out[n] = clone(v);
    }
    if (Object.keys(out).length) s.lines = out; else delete s.lines;
  }
  if (input.materials !== undefined) {
    if (!isObj(input.materials)) throw new Error('style: materials must be {<name>: {metal:[a,b], rough:[a,b], roles?, glass?, opacity?, emissive?}}');
    for (const [n, v] of Object.entries(input.materials)) {
      if (v === null) { delete s.materials[n]; continue; }
      if (!isObj(v)) throw new Error(`style: materials.${n} must be an object`);
      keysOk(v, MATERIAL_KEYS, `materials.${n}`);
      const m = { ...(s.materials[n] || { metal: [0, 1], rough: [0, 1], roles: [] }) };
      if (v.metal !== undefined) m.metal = pair(v.metal, `materials.${n}.metal`, 0, 1);
      if (v.rough !== undefined) m.rough = pair(v.rough, `materials.${n}.rough`, 0, 1);
      if (v.opacity !== undefined) m.opacity = pair(v.opacity, `materials.${n}.opacity`, 0, 1);
      if (v.roles !== undefined) { if (!Array.isArray(v.roles)) throw new Error(`style: materials.${n}.roles must be a list of roles`); for (const r of v.roles) nameOk(r, ROLES, 'role'); m.roles = [...v.roles]; }
      for (const f of ['glass', 'emissive']) if (v[f] !== undefined) { if (v[f]) m[f] = true; else delete m[f]; }
      s.materials[n] = m;
    }
    if (Object.keys(s.materials).length > 8) throw new Error(`style: at most 8 materials (a small fixed set keeps assets coherent); got ${Object.keys(s.materials).length}`);
  }
  if (input.shape !== undefined) {
    if (!isObj(input.shape)) throw new Error(`style: shape must be {language?, bevel?, corner_radius_m?, sections?, taper?}`);
    keysOk(input.shape, SHAPE_KEYS, 'shape');
    const sh = input.shape;
    if (sh.language !== undefined) { nameOk(sh.language, LANGUAGES, 'shape language'); s.shape.language = sh.language; }
    if (sh.bevel !== undefined) { nameOk(sh.bevel, BEVELS, 'bevel character'); s.shape.bevel = sh.bevel; }
    if (sh.corner_radius_m !== undefined) s.shape.corner_radius_m = classPatch(s.shape.corner_radius_m, sh.corner_radius_m, 'shape.corner_radius_m', (v, w) => num(v, `${w} (metres)`, 0, 50));
    if (sh.sections !== undefined) { if (!Array.isArray(sh.sections) || !sh.sections.length) throw new Error(`style: shape.sections must be a list of ${SECTIONS.join(', ')}`); for (const x of sh.sections) nameOk(x, SECTIONS, 'section'); s.shape.sections = [...sh.sections]; }
    if (sh.taper !== undefined) s.shape.taper = num(sh.taper, 'shape.taper', 0, 0.4);
  }
  if (input.density !== undefined) s.density = classPatch(s.density, input.density, 'density', (v, w, cur) => {
    if (typeof v === 'number') return Object.fromEntries(TIERS.map(([t]) => [t, num(v, w, 0, 1000)]));
    if (!isObj(v)) throw new Error(`style: ${w} must be a number or {small, medium, large} (small details per m2)`);
    keysOk(v, TIERS.map(([t]) => t), w);
    return { ...cur, ...Object.fromEntries(Object.entries(v).map(([t, x]) => [t, num(x, `${w}.${t}`, 0, 1000)])) };
  });
  if (input.budgets !== undefined) {
    if (!isObj(input.budgets)) throw new Error('style: budgets must be {triangles?, materials?, draw_calls?: {<class>: n}}');
    keysOk(input.budgets, BUDGET_KEYS, 'budgets');
    for (const [k, v] of Object.entries(input.budgets)) s.budgets[k] = classPatch(s.budgets[k], v, `budgets.${k}`, (x, w) => Math.round(num(x, w, 1, 1e8)));
  }
  if (input.texel_density !== undefined) s.texel_density = classPatch(s.texel_density, input.texel_density, 'texel_density', (x, w) => num(x, `${w} (px per metre)`, 16, 8192));
  if (input.wear !== undefined) { nameOk(input.wear, WEAR, 'wear'); s.wear = input.wear; }
  if (input.contrast !== undefined) { nameOk(input.contrast, ['check', 'accept'], 'contrast'); if (input.contrast === 'accept') s.contrast = 'accept'; else delete s.contrast; }
  if (input.naming !== undefined) { if (!isObj(input.naming)) throw new Error('style: naming must be {parts?, sockets?} (short text)'); keysOk(input.naming, NAMING_KEYS, 'naming'); for (const [k, v] of Object.entries(input.naming)) s.naming[k] = String(v).slice(0, 160); }
  if (input.notes !== undefined) {
    const n = String(input.notes ?? '');
    if (n.length > NOTES_MAX) throw new Error(`style: notes is ${n.length} characters; keep art direction under ${NOTES_MAX} (the brief carries it to every agent)`);
    s.notes = n;
  }
  // every role colour must sit inside its own range (a range that excludes its own colour judges every use off)
  for (const role of ROLES) {
    const hex = s.roles[role], r = rangeOf(s, role), [L, C, h] = lchOf(hex);
    const bad = L < r.L[0] - 0.5 || L > r.L[1] + 0.5 ? `L* ${r0(L)} outside ${r.L.join('-')}` : C < r.C[0] - 0.5 || C > r.C[1] + 0.5 ? `chroma ${r0(C)} outside ${r.C.join('-')}` : r.hue !== null && r.hue !== undefined && C >= 15 && hueGap(h, r.hue) > 25 ? `hue ${r0(h)} more than 25 deg from ${r.hue}` : null;
    if (bad) throw new Error(`style: role ${role} ${hex} does not fit its own range (${bad}): change the colour or the range (ranges:{${role}:null} restores the default around the colour)`);
  }
  return s;
}

/**
 * V1's value / contrast rules (shipkit.js VALUE_RULES, the one source of the numbers) on the project roles
 * and on every livery: [text with the fix as a style patch]. Empty when style.contrast is "accept".
 */
export function styleWarnings(s) {
  if (s.contrast === 'accept') return [];
  const out = [];
  const tables = [[null, s.roles], ...Object.entries(s.liveries || {}).map(([n, L]) => [n, { ...s.roles, ...L.roles }])];
  for (const [n, roles] of tables) for (const w of liveryCheck(roles)) {
    const [role, hex] = Object.entries(w.fix)[0];
    out.push(`${n ? `livery ${n}: ` : 'project '}${w.text.replace(/^livery /, '').split('. Fix:')[0]}. Fix: art_project update {style:{${n ? `liveries:{${n}:{roles:{${role}:"${hex}"}}}` : `roles:{${role}:"${hex}"}`}}} (or style:{contrast:"accept"} for a deliberate low-contrast look; rules: ${Object.entries(VALUE_RULES).map(([k, v]) => `${k} ${v}`).join(', ')})`);
  }
  return out;
}
/** Active role table: the project's roles, with a livery's roles over them. */
export function rolesFor(style, livery = null) {
  return livery && style.liveries?.[livery] ? { ...style.roles, ...style.liveries[livery].roles } : { ...style.roles };
}
/**
 * Every colour the project names, for matching built colours to roles: [{hex, role, livery}] (active
 * table first, then every livery's own roles).
 */
export function paletteOf(style, livery = null, active = null, { plants = true } = {}) {
  const out = [];
  const seen = new Set();
  const push = (hex, role, lv) => { const k = `${hex}|${role}`; if (seen.has(k) || (!plants && PLANT_ROLES.has(role))) return; seen.add(k); out.push({ hex, role, livery: lv }); };
  for (const [role, hex] of Object.entries(active ?? rolesFor(style, livery))) push(hex, role, livery);
  for (const [n, L] of Object.entries(style.liveries || {})) for (const [role, hex] of Object.entries(L.roles)) push(hex, role, n);
  return out;
}

// ---------- the project of a model ----------
/** {name, style} of the model's project when that project has a 3D style, else null. */
export function projectOf(engine, def) {
  if (!def || typeof def.project !== 'string' || !engine?.projects) return null;
  const p = engine.projects.get(def.project);
  return p && isObj(p.style) ? { name: p.name, style: p.style } : null;
}

// ---------- resolving a model definition ----------
const ROLE_RE = /^@([a-z][a-z0-9_]*)(?:\.([a-z][a-z0-9_]*))?$/;
/** Fields whose strings are names or text, never colours. */
const SKIP = new Set(['name', 'id', 'parent', 'type', 'text', 'label', 'anchor', 'canvas', 'model', 'mesh', 'notes', 'tag', 'ctm_tag', 'target', 'clip', 'deploy_clip', 'font', 'kinds', 'models']);
/** Replace role strings in v (parts nest objects and lists). fn(str) -> replacement. */
function walk(v, fn, depth = 0) {
  if (typeof v === 'string') return v.startsWith('@') ? fn(v) : v;
  if (depth > 5 || !v || typeof v !== 'object') return v;
  if (Array.isArray(v)) { let o = null; v.forEach((x, i) => { const y = walk(x, fn, depth + 1); if (y !== x) { o = o || [...v]; o[i] = y; } }); return o || v; }
  let o = null;
  for (const [k, x] of Object.entries(v)) {
    if (SKIP.has(k) && typeof x === 'string') continue;
    const y = walk(x, fn, depth + 1);
    if (y !== x) { o = o || { ...v }; o[k] = y; }
  }
  return o || v;
}
/** The bevel a project gives a smooth part of class cls (null: sharp, none). Internal units (32 per metre). */
export function styleBevel(style, cls) {
  const ch = style.shape?.bevel ?? 'crisp';
  if (ch === 'sharp') return null;
  const floor = (AUTO_FLOOR_M[cls] ?? AUTO_FLOOR_M.prop) * UNITS_PER_METRE, rel = AUTO_REL[cls] ?? 0.05, seg = AUTO_SEGMENTS[cls] ?? 2;
  // soft: wider and rounder than the class auto bevel; chamfer: the class width as one flat cut
  const k = ch === 'soft' ? { f: 1.5, r: 1.6, s: Math.max(3, seg) } : ch === 'chamfer' ? { f: 1, r: 1, s: 1 } : { f: 1, r: 1, s: seg };
  return { _auto: true, _style: ch, floor: round3(floor * k.f), rel: round3(Math.min(0.12, rel * k.r)), segments: k.s, upm: UNITS_PER_METRE };
}
/** Role strings of a definition that are not roles of the style: [{at, ref, near}]. */
function badRole(ref, style, livery) {
  const m = ROLE_RE.exec(ref);
  const roles = ROLES, lvs = Object.keys(style.liveries || {});
  if (m && !m[2] && roles.includes(m[1])) return null;
  if (m && m[2] && lvs.includes(m[1]) && roles.includes(m[2])) return null;
  const word = m ? (m[2] ? m[2] : m[1]) : ref.slice(1);
  const near = nearestOption(word, new Set(roles));
  return `unknown colour role "${ref}"${near && near !== word ? ` (did you mean "@${m && m[2] ? `${m[1]}.` : ''}${near}"?)` : m && m[2] && !lvs.includes(m[1]) ? ` (no livery "${m[1]}"; liveries: ${lvs.join(', ') || 'none'})` : ''}; roles: ${roles.map((r) => `@${r}`).join(' ')}${lvs.length ? `, or @<livery>.<role> (liveries: ${lvs.join(', ')})` : ''}${livery ? '' : ''}`;
}
const MEMO = new WeakMap();
const SKEY = new WeakMap();
/** The style's content as a string (cached per stored style object). */
function styleKey(st) { let k = SKEY.get(st); if (!k) { k = JSON.stringify(st); SKEY.set(st, k); } return k; }
/** E4 plant part types (src/plants/plants.js PLANT_TYPES). */
export const PLANT_PART_TYPES = new Set(['tree', 'shrub', 'hedge', 'flower_bed', 'grass', 'potted_plant']);
/** Plant colors keys (src/plants: canonical name and its G1 alias) and the project role that fills each. */
const PLANT_COLOR_ROLES = [['trunk', 'bark', 'bark'], ['leaf', 'foliage', 'foliage'], ['leaf_alt', 'foliage_alt', 'foliage_alt'], ['blossom', null, 'blossom']];
/**
 * A plant part in a styled project: colors default to the project's plant roles (bark, foliage, foliage_alt,
 * blossom; a bed's second flower = the accent) unless the part names a palette or sets that colour itself
 * (either name); kerb / pot without a colour take @base. Returns the part itself when nothing changes.
 */
function plantDefaults(q, roles) {
  let out = q;
  const edit = () => (out === q ? (out = { ...q }) : out);
  if (q.palette === undefined) {
    const own = q.colors && typeof q.colors === 'object' && !Array.isArray(q.colors) ? q.colors : null;
    if (own || q.colors === undefined) {
      const c = { ...(own || {}) };
      for (const [k, alias, role] of PLANT_COLOR_ROLES) if (c[k] === undefined && (alias === null || c[alias] === undefined) && roles[role]) c[k] = roles[role];
      if (c.accent === undefined && own?.blossom === undefined && roles.accent) c.accent = roles.accent;
      edit().colors = c;
    }
  }
  if (q.type === 'flower_bed' && (q.kerb === true || (q.kerb && typeof q.kerb === 'object' && !Array.isArray(q.kerb) && q.kerb.color === undefined))) edit().kerb = { ...(q.kerb === true ? {} : q.kerb), color: roles.base };
  if (q.type === 'potted_plant' && (q.pot === undefined || (q.pot && typeof q.pot === 'object' && !Array.isArray(q.pot) && q.pot.color === undefined))) edit().pot = { ...(q.pot || {}), color: roles.base };
  return out;
}
/** E2 architecture part types (src/arch/parts.js) and the role behind each colour option. */
export const ARCH_PART_TYPES = new Set(['platform', 'arc_beam', 'colonnade', 'canopy_roof', 'curved_wall', 'glass_tower', 'railing', 'kerb', 'ramp_path', 'stair_path']);
const ARCH_RAIL = new Set(['platform', 'ramp_path', 'stair_path']);
/** Part types with an ordinary-edge colour (arch/parts.js roles().edge: lip, kerb, bases, feet, coping). */
const ARCH_EDGE = new Set(['platform', 'colonnade', 'canopy_roof', 'curved_wall', 'ramp_path', 'stair_path']);
/** A colour darkened by k (0..1) toward black, "#rrggbb". */
function darker(hex, k) {
  const c = parseColor(hex);
  return toHex([c[0], c[1], c[2]].map((v) => Math.round(v * (1 - k))).concat(255));
}
const luma = (hex) => { const c = parseColor(hex); return (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255; };
/**
 * Colour of a canopy underside (it hangs in shadow, so it reads darker than it is): a light or mid base darkened 12%
 * (never a dark secondary, which reads as a heavy lid); a dark base (military_matte: #383c30) is not darkened
 * further, it takes the secondary when that is lighter (a sage underside) and the base itself otherwise.
 */
function canopyUnderside(roles) {
  if (luma(roles.base) >= 0.35) return darker(roles.base, 0.12);
  return luma(roles.secondary) > luma(roles.base) ? roles.secondary : roles.base;
}
/**
 * An architecture part in a styled project: colour options it leaves out take the project roles (color =
 * base, or metal on a railing; dark = trim; rail_color = metal; glass_color = glass), and the project's bevel
 * character when it sets no bevel (sharp = square edges). Buildings read light and designed: a canopy
 * underside is the base darkened 12% (never the dark secondary: it reads as a heavy lid), ordinary edges
 * (platform lip and kerb, keel bottom, column and mast bases, coping, ramp kerbs) take @trim, and the accent
 * stays on the features that carry it (canopy edge roll, soffit beam, tower crown ring). A part that sets
 * accent itself keeps it on every edge as before. Returns the part itself when nothing changes.
 */
function archDefaults(q, roles, bev, sharp) {
  const fill = { color: q.type === 'railing' ? roles.metal : roles.base, accent: roles.accent, dark: roles.trim, glass_color: roles.glass };
  if (q.type === 'canopy_roof') fill.underside = canopyUnderside(roles);
  if (ARCH_EDGE.has(q.type) && q.accent === undefined) fill.edge_color = roles.trim;
  if (ARCH_RAIL.has(q.type)) fill.rail_color = roles.metal;
  let out = q;
  for (const [k, v] of Object.entries(fill)) if (q[k] === undefined && v && !(k === 'color' && q.texture !== undefined)) { if (out === q) out = { ...q }; out[k] = v; }
  if (q.bevel === undefined && (bev || sharp)) { if (out === q) out = { ...q }; out.bevel = sharp ? false : { ...bev }; }
  return out;
}/** Kit assemblies with a glow colour (kitparts.js: engine and thruster nozzles, wing pod lights). */
const GLOW_TYPES = new Set(['engine', 'thruster', 'wing']);
/**
 * The role table a model builds with: the project roles; a project livery (livery:"<name>" or
 * livery:{scheme:"<name>"}) over them; a V1 ship scheme named explicitly (livery:"navy") over them;
 * explicit V1 role values (livery:{accent:"#.."}) win over all. -> {roles, livery (project livery
 * name | null), scheme (a V1 scheme | null), dropScheme}.
 */
export function activeRoles(st, lv, { explicit = true } = {}) {
  const o = isObj(lv) ? lv : typeof lv === 'string' ? { scheme: lv } : {};
  const name = typeof o.scheme === 'string' ? o.scheme : null;
  const livery = name && st.liveries?.[name] ? name : null;
  const scheme = !livery && name && SCHEMES[name] ? name : null;
  const roles = { ...rolesFor(st, livery), ...(scheme ? SCHEMES[scheme] : {}) };
  // explicit:false = the project's table only (the style check judges explicit livery colours like raw colours)
  const own = {};
  if (isObj(lv)) for (const k of ROLES) if (typeof lv[k] === 'string' && /^#[0-9a-fA-F]{6}$/.test(lv[k])) own[k] = lv[k].toLowerCase();
  if (explicit) Object.assign(roles, own);
  return { roles, livery, scheme, explicit: own, dropScheme: !!(isObj(lv) && livery), shadows: !!(livery && SCHEMES[livery]) };
}
/** The 8 V1 ship-kit roles (shipkit.js ROLES) from a project style and livery, for kit code that knows only those. */
export function rolesForKit(style, livery = null) {
  const r = style ? activeRoles(style, livery).roles : NEUTRAL_ROLES;
  return Object.fromEntries(['base', 'secondary', 'accent', 'marking', 'emissive', 'trim', 'glass', 'metal'].map((k) => [k, r[k] ?? NEUTRAL_ROLES[k]]));
}
/**
 * The shape language of a project for a class in one call: {language, bevel (character), bevel_spec
 * (the bevel option smooth parts get, internal units; null = sharp), corner_radius_m, sections, taper}.
 */
export function styleShape(style, cls = 'prop') {
  const c = CLASSES[cls] ? cls : 'prop', sh = style.shape || {};
  return { language: sh.language, bevel: sh.bevel ?? 'crisp', bevel_spec: styleBevel(style, c), corner_radius_m: sh.corner_radius_m?.[c] ?? null, sections: sh.sections || [], taper: sh.taper ?? 0 };
}
/**
 * The definition as the build sees it in its project: role colours resolved (the model's livery,
 * livery:"<name>", over the project roles), the project's bevel on smooth bevel-able parts without
 * one, the project's texel density when the model sets none. The stored definition is not changed.
 * -> {def, info:{project, preset, revision, livery, roles, bevels, bevel, texel, raw}} | {def} (no style).
 * Throws on an unknown role with the nearest name.
 */
export function resolveDef(def, P) {
  if (!P || !def || !Array.isArray(def.parts)) return { def, info: null };
  const st = P.style;
  // keyed by the definition's content too: a stored definition mutated in place (create sets unwrap:false
  // after a failed atlas, update patches parts) never reads a stale resolution
  const key = `${P.name}|${st.revision}|${styleKey(st)}|${JSON.stringify(def)}`;
  const hit = MEMO.get(def);
  if (hit && hit.key === key) return hit.out;
  // (a definition resolved once keeps its table: its livery scheme was folded into _project_roles)
  const act = def._project_roles ? { ...activeRoles(st, def.livery), roles: { ...def._project_roles }, dropScheme: false } : activeRoles(st, def.livery);
  const { roles, livery } = act;
  let nRoles = 0;
  const used = new Set();
  const res = (s) => {
    const m = ROLE_RE.exec(s);
    const why = badRole(s, st, livery);
    if (why) throw new Error(`${why} (project "${P.name}" style ${st.preset})`);
    nRoles++;
    const role = m[2] ? m[2] : m[1];
    used.add(m[2] ? `${m[1]}.${role}` : role);
    return m[2] ? st.liveries[m[1]].roles[role] ?? st.roles[role] : roles[role];
  };
  const smooth = isSmooth(def), cls = def.class && CLASSES[def.class] ? def.class : 'prop';
  const bev = smooth ? styleBevel(st, cls) : null;
  let nBev = 0;
  const parts = def.parts.map((p) => {
    if (!isObj(p)) return p;
    let q = walk(p, res);
    // engine / thruster / wing-pod glow: the project's emissive (outside a project the kit's #7fd8ff stays)
    if (GLOW_TYPES.has(q.type) && (q.type !== 'wing' || q.vtol) && q.glow === undefined) { q = q === p ? { ...p } : q; q.glow = roles.emissive; }
    // E4 plants: without a palette of their own they take the project's plant roles (explicit colors win), and
    // a planter kerb / pot without a colour takes the base
    if (PLANT_PART_TYPES.has(q.type)) { const pq = plantDefaults(q, roles); if (pq !== q) q = pq; }
    // E2 architecture: role colours and the project bevel character where the part sets none
    if (ARCH_PART_TYPES.has(q.type)) { const aq = archDefaults(q, roles, bev, smooth && (st.shape?.bevel ?? 'crisp') === 'sharp'); if (aq !== q) { q = aq; if (aq.bevel !== p.bevel) nBev++; } }
    // E3 ground and water: role colours (paving band = secondary, deck boards = bark, water = glass) and the bevel character
    if (GROUND_PART_TYPES.has(q.type)) { const gq = groundDefaults(q, roles, bev, smooth && (st.shape?.bevel ?? 'crisp') === 'sharp'); if (gq !== q) { q = gq; if (gq.bevel !== p.bevel) nBev++; } }
    if (bev && BEVEL_PART_TYPES.has(q.type) && q.bevel === undefined && q.boolean === undefined && q.holes === undefined && q.broken === undefined && q.voxel === undefined && q.style === undefined && !q.hard) { q = q === p ? { ...p } : q; q.bevel = { ...bev }; nBev++; }
    return q;
  });
  // _project_roles: the active role table, read by V1's ship pass (shipkit.js liveryOf: the project as the
  // default livery) and by the style check; a V1 livery object naming a project livery as its scheme
  // keeps its explicit values without the scheme V1 does not know
  const out = { ...def, parts, _project_roles: roles };
  if (act.dropScheme) { const { scheme: _s, ...rest } = def.livery; out.livery = rest; } // eslint-disable-line no-unused-vars
  if (isObj(def.materials)) out.materials = walk(def.materials, res);
  let texel = null;
  if (smooth && def.texel_density === undefined && st.texel_density?.[cls] !== undefined && st.texel_density[cls] !== CLASSES[cls].texel_density) { out.texel_density = st.texel_density[cls]; texel = st.texel_density[cls]; }
  const r = { def: out, info: { project: P.name, preset: st.preset, revision: st.revision, livery: livery ?? act.scheme ?? null, roles: nRoles, used: [...used].sort(), bevels: nBev, bevel: smooth ? (st.shape?.bevel ?? 'crisp') : null, texel } };
  MEMO.set(def, { key, out: r });
  return r;
}
/**
 * Export option for the palette atlas of a model in a styled project: {palette:[hex]} = every project role
 * colour, then every livery's own colours, in a fixed order (glb.js puts each swatch at the same texel in
 * every model of the project), or {} outside one.
 */
export function atlasPalette(engine, def) {
  const P = projectOf(engine, def);
  if (!P) return {};
  return { palette: [...new Set(paletteOf(P.style).map((x) => x.hex))] };
}
/**
 * Every stored model carries a link to its engine's projects (an enumerable symbol: JSON never sees it,
 * copies and toInternal keep it), so the expansion (kitparts.js EXPAND_HOOKS: preExpand) resolves a model
 * in a styled project on every path, not only through modelops build: V1's ship pass then sees the
 * project roles (def._project_roles) and never an unresolved "@dark".
 */
export const PROJECTS = Symbol('agent-art.projects');
export function linkProjects(engine, def) { if (def && typeof def === 'object' && engine?.projects) def[PROJECTS] = engine.projects; return def; }
export function preExpand(def) {
  if (!def || typeof def !== 'object') return def;
  if (def[PROJECTS] && typeof def.project === 'string') {
    const p = def[PROJECTS].get(def.project);
    if (p && isObj(p.style)) return resolveDef(def, { name: p.name, style: p.style }).def;
  }
  return neutralDef(def);
}
/** V1's own livery roles: outside a styled project V1's ship pass resolves these with the model's livery. */
const KIT_ROLES = new Set(['base', 'secondary', 'accent', 'marking', 'emissive', 'trim', 'glass', 'metal']);
/** A role string V1 does not resolve (dark, warning, plant roles, a project livery's @<livery>.<role>). */
const NEUTRAL_RE = /"@(?:dark|warning|foliage|foliage_alt|blossom|bark|[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*)"/;
const NMEMO = new WeakMap();
/**
 * A definition without a project style: the role strings V1 does not know resolve to NEUTRAL_ROLES
 * (a @<livery>.<role> of a deleted style to the neutral role); V1's 8 roles stay for V1 (its ivory scheme,
 * the same colours, or the model's ship livery). Identity when there is nothing to resolve.
 */
export function neutralDef(def) {
  if (!def || !Array.isArray(def.parts)) return def;
  const js = JSON.stringify(def);
  if (!NEUTRAL_RE.test(js)) return def;
  const hit = NMEMO.get(def);
  if (hit && hit.key === js) return hit.out;
  const fn = (s) => {
    const m = ROLE_RE.exec(s);
    if (!m) return s;
    const role = m[2] ?? m[1];
    if (!m[2] && KIT_ROLES.has(role)) return s;
    return NEUTRAL_ROLES[role] ?? s;
  };
  const out = { ...def, parts: def.parts.map((p) => (isObj(p) ? walk(p, fn) : p)) };
  if (isObj(def.materials)) out.materials = walk(def.materials, fn);
  NMEMO.set(def, { key: js, out });
  return out;
}
/** Role strings ("@base", "@navy.accent") in a definition's parts and materials that name a known role. */
export function roleRefs(def) {
  let n = 0;
  const fn = (s) => { const m = ROLE_RE.exec(s); if (m && ROLES.includes(m[2] ?? m[1])) n++; };
  for (const p of def?.parts || []) if (isObj(p)) walkStrings(p, (s) => { if (s.startsWith('@')) fn(s); });
  if (isObj(def?.materials)) walkStrings(def.materials, (s) => { if (s.startsWith('@')) fn(s); });
  return n;
}
/** resolveDef for a model in the engine (identity when it is in no styled project). */
export function styledDef(engine, def) {
  const P = projectOf(engine, def);
  return P ? resolveDef(def, P).def : def;
}

/** Does the model use a plant role (then plant colours count as project colours for it)? */
export const usesPlants = (def) => (def?.parts || []).some((p) => p && (PLANT_PART_TYPES.has(p.type) || p.type === 'deck' || (p.type === 'planter_bed' && p.bench))) || /"@(?:[a-z][a-z0-9_]*\.)?(?:foliage|foliage_alt|blossom|bark)"/.test(JSON.stringify(def?.parts || []));
/** Raw colour strings of a definition's parts (not roles, not canvases): [{hex, part}]. */
export function rawColours(def) {
  const out = [];
  (def.parts || []).forEach((p, i) => {
    if (!isObj(p)) return;
    walkStrings(p, (s) => { if (/^(#|rgb|hsl)/i.test(s)) { try { out.push({ hex: hexOf(s), part: p.name ?? i }); } catch { /* a bad colour fails the build itself */ } } });
  });
  return out;
}
function walkStrings(v, fn, depth = 0) {
  if (typeof v === 'string') return fn(v);
  if (depth > 5 || !v || typeof v !== 'object') return;
  if (Array.isArray(v)) { for (const x of v) walkStrings(x, fn, depth + 1); return; }
  for (const [k, x] of Object.entries(v)) { if (SKIP.has(k) && typeof x === 'string') continue; walkStrings(x, fn, depth + 1); }
}

/** Farther than this (dE) from every role colour: off the palette (nearer but outside the role's range: a value / saturation finding). */
export const OFF_DE = 25;
/**
 * How a colour sits in the style: {role, livery, exact, variant, dE, why?}. exact = a role colour;
 * variant = inside the range of its nearest role (a lighter or darker shade of it); else why says
 * what is out (L*, chroma or hue) and dE the distance to the nearest role.
 */
export function placeColour(style, hex, livery = null, active = null, opts = {}) {
  const pal = paletteOf(style, livery, active, opts);
  const ex = pal.find((x) => x.hex === hex);
  if (ex) return { role: ex.role, livery: ex.livery, exact: true, variant: true, dE: 0 };
  let best = null;
  for (const x of pal) { const d = deltaE(hex, x.hex); if (!best || d < best.dE - 1e-9) best = { ...x, dE: d }; }
  const [L, C, h] = lchOf(hex);
  // a variant of any role whose range holds it (nearest first)
  for (const x of [...pal].sort((a, b) => deltaE(hex, a.hex) - deltaE(hex, b.hex))) {
    const r = rangeOf(style, x.role, x.hex);
    if (L >= r.L[0] && L <= r.L[1] && C >= r.C[0] && C <= r.C[1] && (r.hue === null || r.hue === undefined || C < 15 || hueGap(h, lchOf(x.hex)[2]) <= 25)) return { role: x.role, livery: x.livery, exact: false, variant: true, dE: deltaE(hex, x.hex) };
  }
  const r = rangeOf(style, best.role, best.hex);
  const why = best.dE > OFF_DE ? `not a project colour (nearest @${best.role} ${best.hex}, dE ${r0(best.dE)})` : L < r.L[0] ? `too dark for @${best.role} (L* ${r0(L)}, range ${r.L.join('-')})` : L > r.L[1] ? `too light for @${best.role} (L* ${r0(L)}, range ${r.L.join('-')})`
    : C > r.C[1] ? `too saturated for @${best.role} (chroma ${r0(C)}, range ${r.C.join('-')})` : C < r.C[0] ? `too grey for @${best.role} (chroma ${r0(C)}, range ${r.C.join('-')})` : `another hue than @${best.role} (${r0(h)} deg)`;
  return { role: best.role, livery: best.livery, exact: false, variant: false, dE: best.dE, why };
}

/** The one-line reply of create / update for a model in a styled project (null otherwise). */
export function styleLine(engine, def, triangles) {
  const P = projectOf(engine, def);
  if (!P) {
    // no project style: one note when the model names a project or uses a role V1 does not resolve
    const n = roleRefs(def), named = typeof def?.project === 'string';
    if (!n || (!named && !NEUTRAL_RE.test(JSON.stringify(def.parts || [])))) return null;
    return `${named ? `project "${def.project}" has no 3D style: ` : ''}${n} @role colour${n === 1 ? '' : 's'} use the neutral default palette (${named ? `art_project update {name:"${def.project}", style:"clean_frontier"} gives the project's roles; ` : ''}art_help {topic:"3d", section:"project-style"})`;
  }
  const { info } = resolveDef(def, P);
  const st = P.style, cls = def.class && CLASSES[def.class] ? def.class : 'prop';
  const bits = [];
  bits.push(info.roles ? `${info.roles} @role colour${info.roles === 1 ? '' : 's'}` : 'no @role colours');
  if (info.livery) bits.push(`livery ${info.livery}${st.liveries?.[info.livery] && SCHEMES[info.livery] ? ' (the project livery; it takes precedence over the ship scheme of the same name)' : ''}`);
  if (info.bevel) bits.push(info.bevels ? `bevel ${info.bevel} on ${info.bevels} part${info.bevels === 1 ? '' : 's'}` : `bevel ${info.bevel}`);
  if (info.texel) bits.push(`texel ${info.texel} px/m`);
  const budget = st.budgets.triangles[cls];
  if (isSmooth(def) && Number.isFinite(triangles)) bits.push(`${triangles}/${budget} triangles${triangles > budget ? ' (OVER the project budget)' : ''}`);
  const off = [];
  const plants = usesPlants(def);
  for (const c of rawColours(def)) { const pc = placeColour(st, c.hex, null, activeRoles(st, def.livery, { explicit: false }).roles, { plants }); if (!pc.variant && !off.some((o) => o.hex === c.hex)) off.push({ ...c, near: pc.role }); }
  if (typeof def.livery === 'string' && !info.livery) bits.push(`livery "${def.livery}" is neither a project livery (${Object.keys(st.liveries).join(', ') || 'none'}) nor a ship scheme`);
  const tail = off.length ? `; ${off.length} raw colour${off.length === 1 ? '' : 's'} off the palette (${off.slice(0, 3).map((o) => `${o.hex} on ${JSON.stringify(o.part)}, nearest @${o.near}`).join('; ')}): art_asset critique lists the fix` : '';
  return `project "${P.name}" style ${st.preset} r${st.revision}: ${bits.join(', ')}${tail}`;
}

/**
 * V1's contrast warning (shipkit.js liveryCheck: "livery <role> ... Fix: livery:{<role>:"#hex"}") for a model
 * in a styled project, saying where the colour comes from: the model's own livery value (fix the model) or
 * the project's roles / livery (fix the project for every model, or override this model). Other text as is.
 */
export function contrastWording(engine, def, text) {
  const P = projectOf(engine, def);
  if (!P || typeof text !== 'string' || !text.startsWith('livery ')) return text;
  const role = /^livery (\w+) /.exec(text)?.[1], fix = /Fix: livery:\{(\w+):"(#[0-9a-fA-F]{6})"\}/.exec(text);
  if (!role || !ROLES.includes(role)) return text;
  if (isObj(def.livery) && typeof def.livery[role] === 'string') return `${text} [the colour is this model's own livery value: change it on the model]`;
  const lv = activeRoles(P.style, def.livery).livery, hex = fix?.[2] ?? '#rrggbb';
  return `${text} [the colour comes from the project "${P.name}" ${lv ? `livery ${lv}` : 'roles'}: art_project update {name:"${P.name}", style:{${lv ? `liveries:{${lv}:{roles:{${role}:"${hex}"}}}` : `roles:{${role}:"${hex}"}`}}} fixes every model; the livery fix above overrides this model only]`;
}
/** The default unwrap of a new smooth model in a project whose style has wear "none": no grime, no edge wear. */
export function cleanUnwrap(unwrap) {
  if (!isObj(unwrap) || !isObj(unwrap.cohesion)) return unwrap;
  const c = unwrap.cohesion;
  return { ...unwrap, cohesion: { ...c, grime: false, ...(isObj(c.edges) ? { edges: { ...c.edges, wear: 0 } } : {}) } };
}

// ---------- critique notes (the set review lists models not critiqued since their last change) ----------
const noteFile = (engine, name) => path.join(engine.home, 'cache', 'critique', `${name}.json`);
/** Remember a full critique of a model in a styled project: {updated, score, verdict, style_penalty}. */
export function noteCritique(engine, def, r) {
  const rec = { updated: def.updated ?? null, score: r.score, verdict: r.verdict, style_penalty: r.metrics?.style?.penalty ?? 0, style_ran: (r.checked || []).includes('style'), revision: r.metrics?.style?.revision ?? null };
  if (!engine._critiqueNotes) engine._critiqueNotes = new Map();
  engine._critiqueNotes.set(def.name, rec);
  try { fs.mkdirSync(path.dirname(noteFile(engine, def.name)), { recursive: true }); fs.writeFileSync(noteFile(engine, def.name), JSON.stringify(rec)); } catch { /* the note is optional */ }
}
/** The last critique note of a model, or null. */
export function critiqueNote(engine, name) {
  if (engine._critiqueNotes?.has(name)) return engine._critiqueNotes.get(name);
  try { return JSON.parse(fs.readFileSync(noteFile(engine, name), 'utf8')); } catch { return null; }
}

// ---------- replies about the style ----------
const pct = (v) => `${Math.round(v * 100)}%`;
/** Text cut at a word boundary under n characters (with an ellipsis). */
const cut = (s, n) => (s.length <= n ? s : `${s.slice(0, s.lastIndexOf(' ', n - 3))}...`);
/** Compact view of a style for project info (the brief is the agent-facing text). */
export function styleSummary(st) {
  return {
    version: st.version, revision: st.revision, preset: st.preset,
    roles: st.roles, liveries: Object.fromEntries(Object.entries(st.liveries).map(([n, L]) => [n, L.roles])),
    accent_share: st.accent_share, shape: { language: st.shape.language, bevel: st.shape.bevel, sections: st.shape.sections, taper: st.shape.taper },
    materials: Object.keys(st.materials), wear: st.wear, notes: st.notes,
    per_class: 'art_project brief {name} (triangles, materials, details per m2, corner radius per class)',
  };
}
/** The classes the brief lists (the rest on request: brief {name, class}). */
const BRIEF_CLASSES = ['prop', 'hero_prop', 'fp_weapon', 'vehicle_small'];
/**
 * The style brief an orchestrator pastes into each subagent's prompt (under BRIEF_MAX characters):
 * roles, the numbers that matter per class, do and do not.
 */
export const BRIEF_MAX = 1200;
/** The wear rule in words (always in the brief). */
export const wearRule = (w) => (w === 'none' ? 'WEAR none: no rust, grime, dirt, broken edges, wear overlays, kit_rust / kit_grime / kit_scratches.'
  : w === 'light' ? 'WEAR light: light edge wear and scuffs only; no rust, corrosion, broken edges or heavy grime.' : 'WEAR any: weathering is allowed.');
/** Paint roles the brief lists with their colours, in order (plant roles by name). */
const BRIEF_ROLES = ['base', 'secondary', 'accent', 'dark', 'trim', 'metal', 'marking', 'glass', 'emissive', 'warning'];
/**
 * The brief, cut by priority until it fits BRIEF_MAX: the notes shorten first, then liveries go (the
 * count stays: "+N liveries: art_project info"), then classes beyond the first, then the notes go.
 * The roles, the do / wear / check rules and the asked class always stay.
 */
export function styleBrief(name, st, cls = null) {
  const R = st.roles, lv = Object.keys(st.liveries || {});
  const c0 = cls || 'prop', mat = st.budgets.materials[c0];
  const build = (notes, nLv, classes) => {
    const more = lv.length - nLv;
    return [
      `STYLE ${st.preset} r${st.revision} (${st.shape.language}).${notes ? ` ${cut(st.notes, notes)}` : ''}`,
      `Every model: art_model create {name, style:"smooth", class, project:"${name}", parts}; colour by role: texture:"@base".`,
      `ROLES: ${BRIEF_ROLES.map((r) => `@${r} ${R[r]}`).join(', ')}; plants @foliage @foliage_alt @blossom @bark.${nLv ? ` Liveries: livery:"${lv.slice(0, nLv).join('"|"')}".` : ''}${more > 0 ? ` +${more} liver${more === 1 ? 'y' : 'ies'}: art_project info.` : ''}`,
      `DO: @base on big calm surfaces (20%+), @secondary frames, @dark @trim @metal @marking @warning on details (each under 30%), @accent ${pct(st.accent_share[0])}-${pct(st.accent_share[1])} (one spot), @glass with glass:true, @emissive lights only. A ${c0}: ${mat} materials, so ${mat} roles at most. Few large forms; detail at 1-2 focal areas.`,
      `SHAPE: bevel ${st.shape.bevel} (automatic: leave bevel unset)${secs ? `; sections ${st.shape.sections.slice(0, 3).join(', ')}` : ''}; taper ${st.shape.taper}.`,
      `PER CLASS tris/materials/details per m2/corner r: ${classes.map((c) => `${c} ${st.budgets.triangles[c]}/${st.budgets.materials[c]}/${st.density[c].small}/${st.shape.corner_radius_m[c]} m`).join('; ')}${cls ? '' : ' (more: brief {name, class})'}.`,
      wearRule(st.wear),
      `DON'T: raw hex colours, greebles over big faces. CHECK: art_asset critique {name}.`,
    ].join('\n');
  };
  let secs = true;
  const classes = cls ? [cls] : BRIEF_CLASSES;
  const notes = st.notes ? 170 : 0;
  const tries = [[notes, Math.min(3, lv.length), classes], [notes ? 90 : 0, Math.min(3, lv.length), classes], [notes ? 90 : 0, Math.min(1, lv.length), classes], [notes ? 90 : 0, 0, classes],
    [notes ? 90 : 0, 0, classes.slice(0, 2)], [0, 0, classes.slice(0, 2)], [0, 0, classes.slice(0, 1)]];
  let out = '';
  for (const [n, l, c] of tries) { out = build(n, l, c); if (out.length <= BRIEF_MAX) return out; }
  secs = false;
  out = build(0, 0, classes.slice(0, 1));
  return out.length <= BRIEF_MAX ? out : out.slice(0, out.lastIndexOf(' ', BRIEF_MAX - 3)) + '...';
}
