// The project-style seam (A1 <-> G1, src/projectstyle.js). One function reads a project's style for the
// archetype engine; field names are G1's contract:
//   project.style.roles {base, secondary, accent, dark, trim, metal, marking, glass, emissive, warning}
//   project.style.shape {language, bevel (soft | crisp | chamfer | sharp), ...}: read through styleShape
//   project.style.materials {<set>: {metal:[a,b], rough:[a,b], roles:[..], glass?, emissive?}}
//   project.style.density / budgets / accent_share: the style check's limits (the fit pass in ops.js)
//   project.style.revision (grows on every change; the recipe stores the one it was designed with)
// Precedence in a styled project: the project's shape language is the DEFAULT language (an explicit
// choices.language wins for form, never for palette); its bevel character and budgets override the
// language's; every colour is an "@role" string (no livery, no hex) that G1's resolveDef colours at build,
// so a new project style re-skins the design; materials are taken from the project's material sets. A
// project without a style (or no project) is the neutral default: the language's own bevels, the palette
// (or the neutral one) as the model's livery.
import { languageId } from './languages.js';
import { CLASSES } from '../model/style.js';
import { styleShape } from '../projectstyle.js';

const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
/** Bevel characters (G1 style.shape.bevel) as a scale of the language's bevel width and a segment count. */
export const BEVEL_CHARACTER = { soft: { scale: 1.6, segments: 3 }, crisp: { scale: 1, segments: 2 }, chamfer: { scale: 1, segments: 1 }, sharp: { scale: 0.5, segments: 1 } };
/** Our finishes -> the G1 material set that usually holds them. */
const FINISH_SET = { rubber: 'rubber', bare_metal: 'metal', brushed_metal: 'metal', polymer: 'polymer', plastic: 'polymer' };

/**
 * The archetype view of a project: null (no project, or no style: the neutral default) or
 * {project, revision, styled:true, language, bevel:{name, scale, segments}, budgets, density, accent_share,
 * materials, style (the G1 style itself)}.
 */
export function styleFor(project) {
  const st = project?.style;
  if (!isObj(st)) return null;
  const sh = styleShape(st, 'prop');
  const bevel = BEVEL_CHARACTER[sh.bevel] ? { name: sh.bevel, ...BEVEL_CHARACTER[sh.bevel] } : null;
  return {
    project: project.name ?? null, revision: Number.isFinite(st.revision) ? st.revision : 0, styled: true,
    language: languageId(sh.language), bevel, budgets: isObj(st.budgets) ? st.budgets : null,
    density: isObj(st.density) ? st.density : null, accent_share: Array.isArray(st.accent_share) ? st.accent_share : [0.01, 0.15],
    materials: isObj(st.materials) ? st.materials : null, style: st,
  };
}

/**
 * The material a part of a role takes in a styled project: {metal, rough} in the middle of the project's
 * set for it (the set our finish usually is, if it holds the role; else the first set that does), or null
 * (glass / emissive keep their own, a role no set names keeps the finish).
 */
export function projectMaterial(style, role, finish) {
  const M = style?.materials;
  if (!M || role === 'glass' || role === 'emissive') return null;
  const sets = Object.entries(M).filter(([, m]) => !m.glass && !m.emissive && Array.isArray(m.roles) && m.roles.includes(role));
  if (!sets.length) return null;
  const pick = sets.find(([n]) => n === FINISH_SET[finish]) ?? sets[0];
  const m = pick[1], mid = (r) => Math.round(((r[0] + r[1]) / 2) * 100) / 100;
  return { metal: mid(m.metal), rough: mid(m.rough) };
}

/** Detail scale for a class from the project's triangle budget (1 = the class's own budget; 0.25..1.5). */
export function detailBudget(style, cls) {
  const t = Number(style?.budgets?.triangles?.[cls]);
  const own = CLASSES[cls]?.triangle_budget?.[1];
  if (!Number.isFinite(t) || !own) return 1;
  return Math.max(0.25, Math.min(1.5, t / own));
}
