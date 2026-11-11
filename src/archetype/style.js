// The project-style seam (A1 <-> G1). One function reads a project's style for the archetype engine, so
// when G1 (the project style package) lands nothing else changes. Field names are G1's contract:
//   project.style.roles {base, secondary, accent, dark, trim, metal, marking, glass, emissive, warning}
//   project.style.shape {language (angular | rounded | industrial | sleek), bevel (soft | crisp | chamfer | sharp)}
//   project.style.budgets {triangles: {<class>: n}, ...}
//   project.style.revision (grows on every change; the recipe stores the one it was designed with)
// Precedence in a styled project: the project's shape language is the DEFAULT language (an explicit
// choices.language wins for form, never for palette); its bevel character and class budgets override the
// language's; the project's roles are the palette: "@role" strings for the eight ship kit roles, resolved by
// the model's livery (filled from the project roles), and the colours of dark and warning (the model
// builder has no such livery roles until G1 resolves "@dark" / "@warning" from the project). A project
// without a style (or no project) is the neutral default: the language's own bevels, the neutral palette
// as the model's livery.
import { languageId, ALL_ROLES } from './languages.js';
import { CLASSES } from '../model/style.js';

const HEX = /^#[0-9a-fA-F]{6}$/;
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
/** Bevel characters (G1 style.shape.bevel) as a scale of the language's bevel width and a segment count. */
export const BEVEL_CHARACTER = { soft: { scale: 1.6, segments: 3 }, crisp: { scale: 1, segments: 2 }, chamfer: { scale: 1, segments: 1 }, sharp: { scale: 0.5, segments: 1 } };

/**
 * The archetype view of a project: null (no project, or no style: the neutral default) or
 * {project, revision, styled:true, roles, language, bevel, budgets}.
 */
export function styleFor(project) {
  const st = project?.style;
  if (!isObj(st)) return null;
  const roles = isObj(st.roles) ? Object.fromEntries(Object.entries(st.roles).filter(([k, v]) => ALL_ROLES.includes(k) && typeof v === 'string' && HEX.test(v)).map(([k, v]) => [k, v.toLowerCase()])) : null;
  const shape = isObj(st.shape) ? st.shape : {};
  const bevel = BEVEL_CHARACTER[shape.bevel] ? { name: shape.bevel, ...BEVEL_CHARACTER[shape.bevel] } : null;
  return { project: project.name ?? null, revision: Number.isFinite(st.revision) ? st.revision : 0, styled: true, roles: roles && Object.keys(roles).length ? roles : null, language: languageId(shape.language), bevel, budgets: isObj(st.budgets) ? st.budgets : null };
}

/** Detail scale for a class from the project's triangle budget (1 = the class's own budget; 0.25..1.5). */
export function detailBudget(style, cls) {
  const t = Number(style?.budgets?.triangles?.[cls]);
  const own = CLASSES[cls]?.triangle_budget?.[1];
  if (!Number.isFinite(t) || !own) return 1;
  return Math.max(0.25, Math.min(1.5, t / own));
}
