// Style languages (A1): how a manufacturer shapes things, as data. A language never fixes a colour:
// it says which SURFACE ROLE a form gets (the ship kit's roles: base, secondary, accent, marking, emissive, trim, glass, metal); the colours of
// the roles come from a palette (the project style, package G1, or the neutral default below).
//
// Fields (every archetype reads them through the form kit in forms.js, never directly):
//   corner   profile corners: {kind:"chamfer"|"radius", size} (size = fraction of the shorter side of the
//            profile, clamped by the builder so arcs never overlap)
//   bevel    edge character: {rel, segments} (width = rel x the thinnest side of the part, at least the
//            class floor; 1 segment = a flat chamfer, 3 = a soft round)
//   sides    facets of a round part (an 8-sided angular emitter, a 20-sided rounded one)
//   taper    far-end scale of a tapering form (1 = straight, 0.6 = strong taper)
//   rake     degrees a front or top face leans back (0 = square-faced)
//   panels   panel-break rhythm: {split:"clamshell"|"segments"|"none", every} (every = fraction of the
//            main length between breaks; clamshell = upper and lower shells in two roles)
//   join     how parts meet: "blended" (sunk a few mm, no extra part), "stepped" (a collar plate between),
//            "clamped" (a band or clamp around the joint)
//   detail   forms per size tier (D10): {large, medium, small}, 0 = none, 3 = dense (small = fasteners,
//            ribs, vents; medium = plates, guards, lights; large = the housing breaks themselves)
//   roles    surface role of each kind of form: shell, lower, frame, grip, control, trim, detail, glass,
//            light (the archetype names the kind; the language picks the role)
//   finish   material preset per role (PBR roughness / metalness through art_model's material presets)
import { ROLES, SCHEMES, SCHEME_NAMES } from '../shipkit.js';

// The role names are the ship kit's (src/shipkit.js, V1/V3): a ship archetype and a prop share one palette.
export { ROLES };

/**
 * Neutral default palette (light warm grey, mid grey, one muted accent). G1 seam: the project style
 * replaces it through rolePalette(input, project); an agent may pass palette:{role:"#rrggbb"} on design.
 */
export const DEFAULT_PALETTE = { base: '#cfcbc2', secondary: '#6f7782', accent: '#d08a3a', marking: '#23272d', emissive: '#7fe3ff', trim: '#2f343b', glass: '#8cc3d6', metal: '#8c939c' };

export const LANGUAGES = {
  angular: {
    about: 'faceted planes, chamfered corners, raked faces, crisp narrow bevels',
    corner: { kind: 'chamfer', size: 0.2 },
    bevel: { rel: 0.05, segments: 1 },
    sides: 12,
    taper: 0.86,
    rake: 24,
    panels: { split: 'clamshell', every: 0.5 },
    join: 'stepped',
    detail: { large: 2, medium: 2, small: 1 },
    roles: { shell: 'base', lower: 'secondary', frame: 'secondary', grip: 'trim', control: 'accent', trim: 'trim', detail: 'secondary', glass: 'glass', light: 'emissive' },
    finish: { base: 'painted_metal', secondary: 'painted_metal', accent: 'painted_metal', trim: 'rubber', marking: 'painted_metal', metal: 'bare_metal', glass: 'glass', emissive: 'emissive_panel' },
  },
  rounded: {
    about: 'soft pebble forms, large corner radii, wide rolled bevels, few breaks',
    corner: { kind: 'radius', size: 0.42 },
    bevel: { rel: 0.2, segments: 3 },
    sides: 20,
    taper: 0.92,
    rake: 8,
    panels: { split: 'clamshell', every: 0.8 },
    join: 'blended',
    detail: { large: 1, medium: 1, small: 0 },
    roles: { shell: 'base', lower: 'base', frame: 'secondary', grip: 'secondary', control: 'accent', trim: 'secondary', detail: 'secondary', glass: 'glass', light: 'emissive' },
    finish: { base: 'plastic', secondary: 'plastic', accent: 'plastic', trim: 'rubber', marking: 'painted_metal', metal: 'bare_metal', glass: 'glass', emissive: 'emissive_panel' },
  },
  industrial: {
    about: 'square sections, exposed frames, bolted plates, clamps at joints, dense small detail',
    corner: { kind: 'chamfer', size: 0.07 },
    bevel: { rel: 0.045, segments: 1 },
    sides: 12,
    taper: 1,
    rake: 0,
    panels: { split: 'segments', every: 0.34 },
    join: 'clamped',
    detail: { large: 2, medium: 3, small: 3 },
    roles: { shell: 'secondary', lower: 'secondary', frame: 'trim', grip: 'trim', control: 'accent', trim: 'accent', detail: 'metal', glass: 'glass', light: 'emissive' },
    finish: { base: 'painted_metal', secondary: 'painted_metal', accent: 'painted_metal', trim: 'bare_metal', marking: 'painted_metal', metal: 'bare_metal', glass: 'glass', emissive: 'emissive_panel' },
  },
  sleek: {
    about: 'long tapering lens sections, strong rake, blended joins, few lines, one accent stripe',
    corner: { kind: 'radius', size: 0.5 },
    bevel: { rel: 0.14, segments: 2 },
    sides: 16,
    taper: 0.62,
    rake: 34,
    panels: { split: 'none', every: 1 },
    join: 'blended',
    detail: { large: 1, medium: 1, small: 0 },
    roles: { shell: 'base', lower: 'base', frame: 'base', grip: 'trim', control: 'accent', trim: 'accent', detail: 'secondary', glass: 'glass', light: 'emissive' },
    finish: { base: 'painted_metal', secondary: 'painted_metal', accent: 'painted_metal', trim: 'rubber', marking: 'painted_metal', metal: 'bare_metal', glass: 'glass', emissive: 'emissive_panel' },
  },
};
export const LANGUAGE_IDS = Object.keys(LANGUAGES);

const HEX = /^#[0-9a-fA-F]{6}$/;
/**
 * Colours of the roles. input: {role: "#rrggbb"} or a ship livery scheme name ("ivory", "navy" ...) from the agent (or null); project: the project
 * style's roles (G1 fills this: art_project style.roles, or null today). Order: default < project < input.
 * Unknown roles or bad colours throw with the fix.
 */
export function rolePalette(input = null, project = null) {
  const out = { ...DEFAULT_PALETTE };
  for (let src of [project, input]) {
    if (!src) continue;
    if (typeof src === 'string') { if (!SCHEMES[src]) throw new Error(`palette scheme "${src}" is unknown (schemes: ${SCHEME_NAMES.join(', ')}, or {role:"#rrggbb"})`); src = SCHEMES[src]; }
    if (typeof src !== 'object' || Array.isArray(src)) throw new Error(`palette must be an object {role:"#rrggbb"} (roles: ${ROLES.join(', ')})`);
    for (const [k, v] of Object.entries(src)) {
      if (!ROLES.includes(k)) throw new Error(`palette: unknown role "${k}" (roles: ${ROLES.join(', ')})`);
      if (typeof v !== 'string' || !HEX.test(v)) throw new Error(`palette.${k} must be a colour "#rrggbb" (got ${JSON.stringify(v)})`);
      out[k] = v.toLowerCase();
    }
  }
  return out;
}
