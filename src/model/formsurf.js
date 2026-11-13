// FM2 A: surface on form masses and faces. A face's material resolves like any blueprint part's: a role (blueprint or part
// materials, the hull roles), a library name (satin_white, tinted_glass, screen, lamp, ..), {lib, ..overrides}, an inline
// {color, metal, rough, emissive, glass, opacity, wear keys} or "#rrggbb". Faces that resolve alike are built together,
// then: painted-metal wear (amount), wear that follows the form (edges / cavity / streaks / grime / scuffs / dust / flank,
// classified on the whole mass so a recess in another material still reads as a cavity), glass / opacity, PBR / v2 /
// emissive. facet_tone per mass or face rides on the faces (build.js tones them).
import { MATERIALS, materialFields } from './blueprint.js';
import { describeFields } from './matlib.js';
import { applyWear } from './bpdecal.js';
import { formWear, classifyFaces } from './wearform.js';
import { applyMaterial, applySurface, partForSpec } from './surfaces.js';
import { normFacetTone } from './facettone.js';
import { Mesh } from './mesh.js';
import { wearAudit } from './wearaudit.js';
import { tileBasis } from './faces.js';
import { curTexelScale, UNITS_PER_METRE } from './style.js';
import { checkGrime, applyGrimePreset, grimeAmount } from './grimestyle.js';

const WEAR_KEYS = ['edges', 'cavity', 'streaks', 'grime', 'dust', 'flank', 'scuffs'];
const ROLE_EXTRA = { dark: '#1e2227', trim: '#8a9099' };

/** Wear given on a mass / face / part: a number (amount) or {amount?|wear?, edges, cavity, ..}. -> wear record or null. */
function normWear(w, where) {
  if (w === undefined || w === null || w === false) return null;
  if (typeof w === 'number') return { amount: w, seed: 1 };
  if (typeof w !== 'object' || Array.isArray(w)) throw new Error(`${where} wear must be 0..1 or {amount?, edges?, cavity?, streaks?, grime?, scuffs?, dust?, flank?, scale?, seed?}`);
  w = applyGrimePreset(w, `${where} wear.`);   // Y7: grime:{preset}
  const o = { amount: Number(w.amount ?? w.wear ?? 0), seed: Number(w.seed ?? 1) || 1 };
  for (const k of [...WEAR_KEYS, 'scale', 'gradient', 'reach', 'layers']) if (w[k] !== undefined) o[k] = w[k];
  if (o.grime !== undefined) o.grime = checkGrime(o.grime, `${where} wear.`);   // X9: a number or a styled {amount, style, ..}
  for (const k of ['amount', ...WEAR_KEYS]) if (k !== 'grime' && o[k] !== undefined && !(Number(o[k]) >= 0 && Number(o[k]) <= 1)) throw new Error(`${where} wear.${k} must be 0..1 (0.3 = subtle)`);
  return o;
}

/**
 * The resolver of a form part: resolve(mat, {wear, emissive}) -> {key, fields, label, note?}. a = the part (materials,
 * color / texture, wear), bp = the blueprint (materials).
 */
export function formSurface(a = {}, bp = null) {
  const mats = { ...MATERIALS, ...ROLE_EXTRA, ...((bp && bp.materials) || {}), ...(a.materials || {}) };
  const partWear = normWear(a.wear, 'form part');
  const cache = new Map();
  return (mat, extra = {}) => {
    const ck = JSON.stringify([mat ?? null, extra.wear ?? null, extra.emissive ?? null]);
    if (cache.has(ck)) return cache.get(ck);
    let fields, name, note = null;
    if (a.texture !== undefined || a.color !== undefined) { fields = { color: a.texture ?? a.color }; name = 'part colour'; if (mat !== undefined && mat !== 'shell') note = `material "${typeof mat === 'string' ? mat : 'inline'}" not applied: the form part's own color / texture overrides every face (drop it from the part)`; }
    else if (typeof mat === 'string' && /^kit_/.test(mat)) { fields = { color: mat }; name = mat; }
    else {
      const m = mat ?? 'shell';
      name = typeof m === 'string' ? m : m.lib ? `{lib:${m.lib}}` : 'inline';
      try {
        fields = typeof m === 'string' ? materialFields(m, mats) : materialFields('\u0001inline', { ...mats, '\u0001inline': m });
        if (m && typeof m === 'object' && m.opacity !== undefined && !fields.glass) { fields.opacity = Number(m.opacity); if (m.double_sided !== false) fields.double_sided = true; }
      } catch (e) {
        fields = materialFields('shell', mats);
        note = `material ${typeof m === 'string' ? `"${m}"` : JSON.stringify(m).slice(0, 60)} not applied (${e.message.split(';')[0]}): used shell`;
      }
    }
    fields = { ...fields };
    const w = normWear(extra.wear, 'form mass') ?? null;
    if (w) fields.wear = { ...(fields.wear || {}), ...w };
    else if (!fields.wear && partWear && !fields.material?.emissive && !fields.glass) fields.wear = partWear;
    if (fields.wear && !fields.material) fields.material = { metal: 0.25, rough: 0.5 };
    if (extra.emissive !== undefined && extra.emissive !== null && extra.emissive !== false) {
      const e = typeof extra.emissive === 'number' ? { strength: extra.emissive } : extra.emissive;
      fields.material = { ...(fields.material || {}), emissive: { color: e.color ?? fields.color, strength: Number(e.strength ?? 3), ...(e.holo ? { holo: e.holo } : {}), ...(e.glow_light === false ? { glow_light: false } : {}) } };
    }
    const r = { key: JSON.stringify(fields), fields, label: `${name}: ${describeFields(fields)}`, ...(note ? { note } : {}) };
    cache.set(ck, r);
    return r;
  };
}

/**
 * X5 item 1: form faces (mode 0) carry UVs tiled for the texture they were built in (a 1x1 colour). Wear moves them onto
 * N x N grime / scuff / edge textures, so the old UVs repeated each grime tile hundreds of times per metre and the render
 * averaged it to a flat colour. Re-tile every form face for the texture it now samples (the ramp faces keep their UVs).
 */
export function retile(mesh) {
  const ts = curTexelScale();
  for (const g of mesh.groups.values()) {
    if (g.overlay || !g.faces || g.tex.ramp) continue;
    const W = g.tex.width || 1, H = g.tex.height || 1;
    for (const f of g.faces) {
      if (f.mode !== 0 || !(f.form || f.nm === 'source')) continue;
      const { t, b } = tileBasis(f.n);
      for (let v = f.v; v < f.v + f.vc; v++) {
        const p = [g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]];
        g.uv[v * 2] = ((p[0] * t[0] + p[1] * t[1] + p[2] * t[2]) * ts) / W; g.uv[v * 2 + 1] = (-(p[0] * b[0] + p[1] * b[1] + p[2] * b[2]) * ts) / H;
      }
    }
  }
  return mesh;
}

/** facet_tone of a face / mass -> the face record field (or null). */
export const toneOf = (v, where) => { try { return normFacetTone(v); } catch (e) { throw new Error(`${where}: ${e.message}`); } };

/** Y7: any form wear key above 0 (a styled grime is an object: its amount counts; it drew nothing when it was the only key). */
const wearOn = (w) => WEAR_KEYS.some((k) => (k === 'grime' ? grimeAmount(w[k]) : Number(w[k])) > 0);
/**
 * Finish the per-material meshes of one mass: subs = Map key -> {mesh, S (resolved)}. -> one mesh.
 * ctx = the build context (tex, matCache, surfCache).
 */
export function finishSurface(subs, ctx) {
  for (const e of subs.values()) { const w = e.S.fields.wear; if (w && Number(w.amount) > 0) e.mesh = applyWear(e.mesh, w, null); }
  const formKeys = [...subs.values()].some((e) => e.S.fields.wear && wearOn(e.S.fields.wear));
  let kinds = null, sizeM = 0;
  if (formKeys) {
    const view = new Mesh();
    let n = 0;
    for (const e of subs.values()) for (const g of e.mesh.groups.values()) view.groups.set(`${n++}`, g);
    kinds = new Map(classifyFaces(view).map((r) => [r.f, r]));
    // X12: the whole mass's largest side (m) sizes a scattered grime's marks on every material of it
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const g of view.groups.values()) for (let i = 0; i < g.pos.length; i++) { lo[i % 3] = Math.min(lo[i % 3], g.pos[i]); hi[i % 3] = Math.max(hi[i % 3], g.pos[i]); }
    sizeM = Math.max(0, ...hi.map((h, k) => h - lo[k])) / UNITS_PER_METRE;
  }
  const out = new Mesh();
  for (const e of subs.values()) {
    const f = e.S.fields;
    let m = e.mesh;
    if (kinds && f.wear && wearOn(f.wear)) m = formWear(m, { ...f.wear, light: true, ...(sizeM ? { size_m: sizeM } : {}) }, kinds);
    if (f.wear) retile(m);
    const p = partForSpec({ type: 'form', ...f });
    applyMaterial(m, p, ctx);
    applySurface(m, p, ctx);
    out.add(m);
  }
  const audit = wearAudit(out, [...subs.values()].map((e) => e.S.fields.wear));
  if (audit) out.wearAudit = audit;
  return out;
}
