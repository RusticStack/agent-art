// Shared material library (W3d): one set of physically plausible starting materials for every package
// (blueprint parts, hulls, characters, places). Each entry is a plain spec; libMaterial() returns it with
// overrides (a blueprint material role), libPart() turns it into art_model part fields (color, material
// {metal, rough}, glass / opacity, emissive, wear) for any part type that takes them.
// Wear keys (0..1): wear = smudged faces + worn bevels on plates; edges = convex edges lighter and more
// metallic; cavity = recesses darker and rougher; streaks = faint grime running down upright faces.
// Defaults are subtle on purpose (the clean, designed look); raise them for used or field gear.
export const MATERIAL_LIBRARY = {
  painted_metal: { color: '#8c949c', metal: 0.3, rough: 0.48, wear: 0.25, edges: 0.45, cavity: 0.35 },
  bare_metal: { color: '#a9afb6', metal: 0.95, rough: 0.3, edges: 0.25, cavity: 0.3 },
  polymer: { color: '#2c3036', metal: 0, rough: 0.7, cavity: 0.3 },
  rubber: { color: '#1c1f24', metal: 0, rough: 0.92, cavity: 0.2 },
  glass: { color: '#5c8fa8', glass: true, opacity: 0.45 },
  emissive: { color: '#5ee4ff', emissive: 5 },
  anodised: { color: '#3a6ea8', metal: 0.85, rough: 0.34, edges: 0.55, cavity: 0.25 },
};
const KEYS = ['color', 'metal', 'rough', 'wear', 'edges', 'cavity', 'streaks', 'seed', 'glass', 'opacity', 'emissive'];
/** A library entry with overrides: libMaterial("painted_metal", {color:"#6b7d5a", edges:0.6}). */
export function libMaterial(name, over = {}) {
  const base = MATERIAL_LIBRARY[name];
  if (!base) throw new Error(`material library has no "${name}" (${Object.keys(MATERIAL_LIBRARY).join(', ')})`);
  const out = { ...base };
  for (const k of KEYS) if (over[k] !== undefined) out[k] = over[k];
  return out;
}
/** art_model part fields of a library material (any package): {color, material?, glass?, opacity?, wear?}. */
export function libPart(name, over = {}) {
  const m = libMaterial(name, over);
  const out = { color: m.color };
  if (m.glass) { out.glass = true; out.opacity = m.opacity ?? 0.45; return out; }
  if (m.emissive) { out.material = { emissive: { color: m.color, strength: Number(m.emissive) || 4 } }; return out; }
  out.material = { metal: m.metal ?? 0.25, rough: m.rough ?? 0.5 };
  const w = { amount: m.wear ?? 0, seed: m.seed ?? 1, ...(m.edges ? { edges: m.edges } : {}), ...(m.cavity ? { cavity: m.cavity } : {}), ...(m.streaks ? { streaks: m.streaks } : {}) };
  if (w.amount || w.edges || w.cavity || w.streaks) out.wear = w;
  return out;
}
