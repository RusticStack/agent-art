// Shared material library (W3d): one set of physically plausible starting materials for every package
// (blueprint parts, hulls, characters, places). Each entry is a plain spec; libMaterial() returns it with
// overrides (a blueprint material role), libPart() turns it into art_model part fields (color, material
// {metal, rough, ...}, glass / opacity, emissive, wear) for any part type that takes them.
// Wear keys (0..1): wear = smudged faces + worn bevels on plates; edges = convex edges lighter and more
// metallic; cavity = recesses darker and rougher; streaks = faint grime running down upright faces.
// Defaults are subtle on purpose (the clean, designed look); raise them for used or field gear.
// RL1: entries may carry the materials v2 fields (clearcoat, anisotropy, transmission, ior, sheen) so a material reads
// as what it is through its reflection, not only its colour; emissive may be {strength, holo} (a screen with a graphic).
export const MATERIAL_LIBRARY = {
  painted_metal: { color: '#8c949c', metal: 0.3, rough: 0.48, wear: 0.25, edges: 0.45, cavity: 0.35 },
  bare_metal: { color: '#a9afb6', metal: 0.95, rough: 0.3, edges: 0.25, cavity: 0.3 },
  // X6: dark materials keep a dark base and a tight specular (a thin clear coat on polymer), so bevels catch a bright
  // streak under a key while the faces stay dark (they read as mid-grey with a broad, rough highlight before)
  polymer: { color: '#272b30', metal: 0, rough: 0.5, clearcoat: { factor: 0.3, rough: 0.16 }, cavity: 0.3 },
  // X7: rubber #1c1f24 rough 0.92 -> #22262b rough 0.82 (still matte: over 0.8): its bevels caught no highlight under dusk (chamfer 8.7 = face 8.7)
  rubber: { color: '#22262b', metal: 0, rough: 0.82, cavity: 0.2 },
  glass: { color: '#5c8fa8', glass: true, opacity: 0.45 },
  emissive: { color: '#5ee4ff', emissive: 5 },
  anodised: { color: '#3a6ea8', metal: 0.85, rough: 0.34, edges: 0.55, cavity: 0.25 },
  // RL1: materials that read through their reflection
  satin_white: { color: '#e4e6e8', metal: 0.05, rough: 0.34, clearcoat: { factor: 0.45, rough: 0.22 }, wear: 0.2, edges: 0.35, cavity: 0.3 },
  // X7: base lifted from #24282d (metal 0.88, rough 0.3): its faces read 0.0-1.7 / 255 on a lit face under every look (a
  // near-black mirror of the dark room); #40454c, metal 0.75, rough 0.36 holds 9-11 there and stays far under the card
  // X13: metal 0.75 -> 0.68: with the looks' contrast 2.2 its lit face under showroom read 7.7 / 255 (under 8, crushed)
  dark_anodised: { color: '#40454c', metal: 0.68, rough: 0.36, anisotropy: { strength: 0.35, pattern: 'flat' }, edges: 0.6, cavity: 0.25 },
  // INT6: base lifted from #3e434a: with the looks' neutral shadow fill a gunmetal face away from the key read 3.9 / 255
  // (crushed to black) on a mid-grey card under showroom; #50565e reads 9.7 there and stays dark (card 113)
  gunmetal: { color: '#50565e', metal: 0.85, rough: 0.32, edges: 0.5, cavity: 0.3 },
  gold_metal: { color: '#c9a24a', metal: 1, rough: 0.27, edges: 0.3, cavity: 0.3 },
  chrome: { color: '#dde2e8', metal: 1, rough: 0.07 },
  matte_polymer: { color: '#34383d', metal: 0, rough: 0.82, sheen: { color: '#5a5f66', rough: 0.6 }, cavity: 0.3 },
  tinted_glass: { color: '#2e3a40', metal: 0, rough: 0.04, clearcoat: { factor: 1, rough: 0.02 }, transmission: { factor: 0.82, ior: 1.5, thickness: 0.01, attenuation: { color: '#d9a35a', distance: 0.08 } } },
  screen: { color: '#58d6ff', emissive: { strength: 2.4, holo: { content: 'glyphs', flicker: 0, scroll: 0 } }, rough: 0.12, clearcoat: { factor: 1, rough: 0.04 } },
  lamp: { color: '#ffd9a0', emissive: 6 },
  // X12: cool painted white for hulls: a touch of metal and a satin clear coat, so facets step in value under a key
  // and catch a soft sheen (satin_white is warmer and flatter)
  painted_white: { color: '#e6ebf1', metal: 0.3, satin: 0.85, wear: 0.15, edges: 0.35, cavity: 0.3 },
};
const V2 = ['clearcoat', 'anisotropy', 'transmission', 'ior', 'sheen', 'reflect'];
const KEYS = ['color', 'metal', 'rough', 'satin', 'wear', 'edges', 'cavity', 'streaks', 'seed', 'glass', 'opacity', 'emissive', ...V2, 'grime', 'dust', 'flank', 'scuffs', 'scale'];
/** A library entry with overrides: libMaterial("painted_metal", {color:"#6b7d5a", edges:0.6}). */
export function libMaterial(name, over = {}) {
  const base = MATERIAL_LIBRARY[name];
  if (!base) throw new Error(`material library has no "${name}" (${Object.keys(MATERIAL_LIBRARY).join(', ')})`);
  const out = { ...base };
  for (const k of KEYS) if (over[k] !== undefined) out[k] = over[k];
  return satinFields(out, over);
}
/**
 * X12: satin 0..1 on a painted material: 0 = matte (rough 0.62, a faint coat), 1 = glossy paint (rough 0.22, a tight
 * clear coat). It sets rough and clearcoat unless they are given explicitly (over = the explicit fields).
 */
export function satinFields(m, over = m) {
  if (m.satin === undefined || m.satin === null) return m;
  const v = Number(m.satin);
  if (!(v >= 0 && v <= 1)) throw new Error(`satin must be 0..1 (0 = matte paint, 0.5 = satin, 1 = gloss), got ${JSON.stringify(m.satin)}`);
  const out = { ...m };
  if (over.rough === undefined) out.rough = +(0.62 - 0.4 * v).toFixed(3);
  if (over.clearcoat === undefined) out.clearcoat = { factor: +(0.15 + 0.7 * v).toFixed(3), rough: +(0.3 - 0.22 * v).toFixed(3) };
  delete out.satin;
  return out;
}
/** The v2 fields of a library material (only those it has), for a part's material object. */
export const libV2 = (m) => Object.fromEntries(V2.filter((k) => m[k] !== undefined && m[k] !== null && m[k] !== false).map((k) => [k, m[k]]));
/** Emissive of a library material: a strength number or {strength, holo}. -> part material emissive. */
export const libEmissive = (m) => (typeof m.emissive === 'object' ? { color: m.color, ...m.emissive } : { color: m.color, strength: Number(m.emissive) || 4 });
/** The wear keys of a material (RL1 adds grime, dust, flank, scuffs, scale) -> part wear or null. */
export function libWear(m) {
  const w = { amount: m.wear ?? 0, seed: m.seed ?? 1 };
  for (const k of ['edges', 'cavity', 'streaks', 'grime', 'dust', 'flank', 'scuffs', 'scale']) if (m[k]) w[k] = m[k];
  return w.amount || w.edges || w.cavity || w.streaks || w.grime || w.dust || w.flank || w.scuffs ? w : null;
}
/** art_model part fields of a library material (any package): {color, material?, glass?, opacity?, wear?}. */
export function libPart(name, over = {}) {
  const m = libMaterial(name, over);
  const out = { color: m.color };
  if (m.glass) { out.glass = true; out.opacity = m.opacity ?? 0.45; return out; }
  if (m.emissive) { out.material = { emissive: libEmissive(m), ...(m.rough !== undefined ? { rough: m.rough } : {}), ...libV2(m) }; return out; }
  out.material = { metal: m.metal ?? 0.25, rough: m.rough ?? 0.5, ...libV2(m) };
  const w = libWear(m);
  if (w) out.wear = w;
  return out;
}
/** One line for a reply: what a set of part fields applies ("#e4e6e8 metal 0.05 rough 0.34 clearcoat 0.45; wear 0.2 edges 0.35"). */
export function describeFields(f) {
  const parts = [f.color];
  const m = f.material || {};
  if (f.glass) parts.push(`glass opacity ${f.opacity}`);
  if (m.metal !== undefined) parts.push(`metal ${m.metal}`);
  if (m.rough !== undefined) parts.push(`rough ${m.rough}`);
  if (m.emissive) parts.push(`emissive ${m.emissive.strength ?? 1}${m.emissive.holo ? ` + ${m.emissive.holo.content ?? 'glyphs'} graphic` : ''}`);
  if (m.clearcoat) parts.push(`clearcoat ${m.clearcoat.factor ?? m.clearcoat}`);
  if (m.anisotropy) parts.push(`anisotropy ${m.anisotropy.strength ?? m.anisotropy}`);
  if (m.transmission) parts.push(`transmission ${m.transmission.factor ?? m.transmission}${m.transmission.attenuation ? ` tint ${m.transmission.attenuation.color}` : ''}`);
  if (m.sheen) parts.push('sheen');
  const w = f.wear;
  const wear = w ? ['amount', 'edges', 'cavity', 'streaks', 'grime', 'dust', 'flank', 'scuffs'].filter((k) => w[k]).map((k) => `${k === 'amount' ? 'wear' : k} ${k === 'grime' && typeof w[k] === 'object' ? `${w[k].style ?? 'speckle'} ${w[k].amount ?? 0.5}` : w[k]}`) : [];
  return `${parts.join(' ')}${wear.length ? `; ${wear.join(' ')}${w.scale ? ` (grime scale ${w.scale} m)` : ''}` : '; no wear'}`;
}
