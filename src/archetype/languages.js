// Style languages (A1): how a manufacturer shapes things, as data. A language never fixes a colour:
// it says which SURFACE ROLE a form gets (the project style roles: base, secondary, accent, marking,
// emissive, trim, glass, metal, dark, warning); the colours of the roles come from a palette (the project
// style, package G1, or the neutral default below).
//
// Fields (every archetype reads them through the form kit in forms.js, never directly):
//   corner   profile corners: {kind:"chamfer"|"radius", size} (size = fraction of the shorter side of the
//            profile, clamped by the builder so arcs never overlap)
//   bevel    edge character: {rel, segments, tiers:{large, medium, small}} (width = rel x tier x the
//            thinnest side of the part, at least the class floor: a chamfer FAMILY, big forms get big
//            chamfers, small parts small ones; 1 segment = a flat chamfer, 3 = a soft round)
//   sides    facets of a round part (a 12-sided angular emitter, a 20-sided rounded one)
//   taper    far-end scale of a tapering form (1 = straight, 0.6 = strong taper)
//   plan     plan-view taper of a body toward its nose: width at the nose / width (1 = parallel sides)
//   section  cross-section of a shell: {kind:"chamfer"|"radius", size (share of the shorter side), crown
//            (top arch, share of the height)}
//   rake     degrees a front or top face leans back (0 = square-faced)
//   panels   panel-break rhythm: {split:"clamshell"|"segments"|"none", every, reveal} (every = fraction of
//            the main length between breaks; reveal = the step at a seam, share of the thinnest side)
//   join     how parts meet: "blended" (a flared collar, no step), "stepped" (a collar plate between),
//            "clamped" (a band or clamp around the joint)
//   profile  frame and furniture shapes: post (chamfer | round | channel | lens), cap (chamfer | pillow |
//            plate | swept), foot (frustum | dome | pad | blade), front (module front rhythm: bands |
//            well | bolted | reveal)
//   detail   forms per size tier (D10): {large, medium, small}, 0 = none, 3 = dense (small = fasteners,
//            ribs, vents; medium = plates, guards, lights; large = the housing breaks themselves)
//   roles    surface role of each kind of form: shell, lower, frame, grip, control, trim, detail, glass,
//            light, recess, hazard; weapons (A2) add barrel, mag, rail, furniture (stock, lower frame) and
//            switch (levers and knobs that are not the line's accent) (the archetype names the kind; the language picks the role)
//   finish   material preset per role (PBR roughness / metalness through art_model's material presets)
import { ROLES, SCHEMES, SCHEME_NAMES } from '../shipkit.js';

// The ship kit's role names (src/shipkit.js, V1/V3): a ship archetype and a prop share one palette.
export { ROLES };
/** Every project-style role (G1): the eight ship roles plus dark (recesses, rubber) and warning (hazard marks). */
export const ALL_ROLES = [...ROLES, 'dark', 'warning'];
/** Roles the ship kit cannot resolve as "@role" outside a styled project: written as colours there. */
export const LOCAL_ROLES = ALL_ROLES.filter((r) => !ROLES.includes(r));

/**
 * Neutral default palette (light warm grey, mid grey, one muted accent). G1 seam: the project style
 * replaces it through rolePalette(input, project); an agent may pass palette:{role:"#rrggbb"} on design.
 */
export const DEFAULT_PALETTE = { base: '#cfcbc2', secondary: '#6f7782', accent: '#d08a3a', marking: '#23272d', emissive: '#7fe3ff', trim: '#2f343b', glass: '#8cc3d6', metal: '#8c939c', dark: '#1e2227', warning: '#e0a526' };

const FINISH = { marking: 'painted_metal', metal: 'bare_metal', glass: 'glass', emissive: 'emissive_panel', dark: 'rubber', warning: 'painted_metal' };
export const LANGUAGES = {
  angular: {
    about: 'faceted planes, chamfered corners, raked faces, crisp narrow bevels',
    corner: { kind: 'chamfer', size: 0.2 },
    bevel: { rel: 0.05, segments: 1, tiers: { large: 1.4, medium: 1, small: 0.7 } },
    sides: 12,
    taper: 0.86,
    plan: 0.8,
    section: { kind: 'chamfer', size: 0.2, crown: 0 },
    rake: 24,
    panels: { split: 'clamshell', every: 0.5, reveal: 0.05 },
    join: 'stepped',
    profile: { post: 'chamfer', cap: 'chamfer', foot: 'frustum', front: 'bands' },
    detail: { large: 2, medium: 2, small: 1 },
    roles: { shell: 'base', lower: 'secondary', frame: 'secondary', grip: 'dark', control: 'accent', trim: 'trim', detail: 'secondary', glass: 'glass', light: 'emissive', recess: 'dark', hazard: 'warning', barrel: 'metal', mag: 'secondary', rail: 'trim', furniture: 'secondary', switch: 'trim' },
    finish: { base: 'painted_metal', secondary: 'painted_metal', accent: 'painted_metal', trim: 'rubber', ...FINISH },
  },
  rounded: {
    about: 'soft pebble forms, large corner radii, wide rolled bevels, few breaks',
    corner: { kind: 'radius', size: 0.42 },
    bevel: { rel: 0.2, segments: 3, tiers: { large: 1.3, medium: 1, small: 0.8 } },
    sides: 20,
    taper: 0.92,
    plan: 0.88,
    section: { kind: 'radius', size: 0.45, crown: 0.08 },
    rake: 8,
    panels: { split: 'clamshell', every: 0.8, reveal: 0.06 },
    join: 'blended',
    profile: { post: 'round', cap: 'pillow', foot: 'dome', front: 'well' },
    detail: { large: 1, medium: 1, small: 0 },
    roles: { shell: 'base', lower: 'base', frame: 'secondary', grip: 'secondary', control: 'accent', trim: 'secondary', detail: 'secondary', glass: 'glass', light: 'emissive', recess: 'dark', hazard: 'warning', barrel: 'metal', mag: 'secondary', rail: 'secondary', furniture: 'secondary', switch: 'secondary' },
    finish: { base: 'plastic', secondary: 'plastic', accent: 'plastic', trim: 'rubber', ...FINISH },
  },
  industrial: {
    about: 'square sections, exposed frames, bolted plates, clamps at joints, dense small detail',
    corner: { kind: 'chamfer', size: 0.07 },
    bevel: { rel: 0.045, segments: 1, tiers: { large: 1.6, medium: 1, small: 0.6 } },
    sides: 12,
    taper: 1,
    plan: 1,
    section: { kind: 'chamfer', size: 0.08, crown: 0 },
    rake: 0,
    panels: { split: 'segments', every: 0.34, reveal: 0.04 },
    join: 'clamped',
    profile: { post: 'channel', cap: 'plate', foot: 'pad', front: 'bolted' },
    detail: { large: 2, medium: 3, small: 3 },
    roles: { shell: 'base', lower: 'secondary', frame: 'trim', grip: 'dark', control: 'accent', trim: 'metal', detail: 'metal', glass: 'glass', light: 'emissive', recess: 'dark', hazard: 'warning', barrel: 'metal', mag: 'secondary', rail: 'trim', furniture: 'secondary', switch: 'metal' },
    finish: { base: 'painted_metal', secondary: 'painted_metal', accent: 'painted_metal', trim: 'bare_metal', ...FINISH },
  },
  sleek: {
    about: 'long tapering lens sections, strong rake, blended joins, few lines, one accent stripe',
    corner: { kind: 'radius', size: 0.5 },
    bevel: { rel: 0.14, segments: 2, tiers: { large: 1.2, medium: 1, small: 0.8 } },
    sides: 16,
    taper: 0.62,
    plan: 0.62,
    section: { kind: 'radius', size: 0.5, crown: 0.12 },
    rake: 34,
    panels: { split: 'none', every: 1, reveal: 0.05 },
    join: 'blended',
    profile: { post: 'lens', cap: 'swept', foot: 'blade', front: 'reveal' },
    detail: { large: 1, medium: 1, small: 0 },
    roles: { shell: 'base', lower: 'base', frame: 'base', grip: 'dark', control: 'accent', trim: 'accent', detail: 'secondary', glass: 'glass', light: 'emissive', recess: 'dark', hazard: 'warning', barrel: 'metal', mag: 'dark', rail: 'secondary', furniture: 'dark', switch: 'secondary' },
    finish: { base: 'painted_metal', secondary: 'painted_metal', accent: 'painted_metal', trim: 'rubber', ...FINISH },
  },
};
export const LANGUAGE_IDS = Object.keys(LANGUAGES);
/** A language id from the agent's spelling (case and outer spaces do not matter), or null. */
export const languageId = (v) => (typeof v === 'string' && LANGUAGES[v.trim().toLowerCase()] ? v.trim().toLowerCase() : null);

const HEX = /^#[0-9a-fA-F]{6}$/;
/**
 * Colours of the roles. input: {role: "#rrggbb"} or a ship livery scheme name ("ivory", "navy" ...) from
 * the agent (or null); project: the project style's roles (G1: project.style.roles, or null). Order:
 * default < project < input. Unknown roles or bad colours throw with the fix.
 */
export function rolePalette(input = null, project = null) {
  const out = { ...DEFAULT_PALETTE };
  for (let src of [project, input]) {
    if (!src) continue;
    if (typeof src === 'string') { if (!SCHEMES[src]) throw new Error(`palette scheme "${src}" is unknown (schemes: ${SCHEME_NAMES.join(', ')}, or {role:"#rrggbb"})`); src = SCHEMES[src]; }
    if (typeof src !== 'object' || Array.isArray(src)) throw new Error(`palette must be an object {role:"#rrggbb"} or a scheme name (roles: ${ALL_ROLES.join(', ')})`);
    for (const [k, v] of Object.entries(src)) {
      if (!ALL_ROLES.includes(k)) throw new Error(`palette: unknown role "${k}" (roles: ${ALL_ROLES.join(', ')})`);
      if (typeof v !== 'string' || !HEX.test(v)) throw new Error(`palette.${k} must be a colour "#rrggbb" (got ${JSON.stringify(v)})`);
      out[k] = v.toLowerCase();
    }
  }
  return out;
}
