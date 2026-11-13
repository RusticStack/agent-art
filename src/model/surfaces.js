// Part materials and surfaces: opacity / glass / double_sided variants, PBR / bump / material v2,
// trim-sheet faces, GPU-instanced pieces flattened (moved from model3d.js).
import { normPBR, pbrKey, normBump, bumpKey, bumpNormal, mrTexture, normTrim, trimStrips, heightToNormal, autoHeight } from '../surface.js';
import { faceBasis } from '../ctm.js';
import { dot } from './math.js';
import { Mesh } from './mesh.js';
import { rebuildGroup } from './finalize.js';

// ---------- part materials: opacity / glass / double_sided ----------
/** Material options of a part -> null (plain) or {opacity, glass, double_sided}. */
export function materialSpec(p) {
  const glass = p.glass === true || (p.glass && typeof p.glass === 'object') ? (typeof p.glass === 'object' ? p.glass : {}) : null;
  const op = p.opacity ?? glass?.opacity ?? (glass ? 0.35 : 1);
  const opacity = Number(op);
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) throw new Error(`opacity must be a number 0..1 (got ${JSON.stringify(op)})`);
  const ds = p.double_sided ?? glass?.double_sided ?? (glass ? true : undefined);
  const doubleSided = ds === true && p.type !== 'plane'; // plane double_sided builds a real back face
  if (opacity >= 1 && !glass && !doubleSided) return null;
  return { opacity, glass: !!glass, double_sided: doubleSided, blend: opacity < 1 || !!glass };
}
/** Re-key a built part's base groups onto material variants of their textures (same image, own glTF material). */
function applyMaterial(mesh, p, ctx) {
  const spec = materialSpec(p);
  if (!spec) return mesh;
  const cache = ctx.matCache || (ctx.matCache = new Map());
  const groups = new Map();
  for (const [k, g] of mesh.groups) {
    if (g.overlay) { groups.set(k, g); continue; }
    // a group that is glass already (an architecture part's glass) stays as it is under glass:true
    if (spec.glass && g.tex.material?.glass) { groups.set(k, g); continue; }
    const key = `${g.tex.key}|mat:${spec.opacity}:${spec.glass ? 'g' : ''}${spec.double_sided ? 'd' : ''}`;
    if (!cache.has(key)) {
      const base = g.tex;
      const suffix = spec.glass ? '_glass' : spec.blend ? `_a${Math.round(spec.opacity * 100)}` : '_2s';
      cache.set(key, { ...base, key, name: `${base.name || base.key}${suffix}`, imageKey: base.imageKey ?? base.key, material: spec });
    }
    g.tex = cache.get(key);
    // base keys are unique per mesh, so the variant keys are too
    groups.set(key, g);
  }
  mesh.groups = groups;
  return mesh;
}

// ---------- part surfaces: PBR material / bump (normal map) variants, trim-sheet faces ----------
/** material:"glass" (or {preset:"glass"}) = the glass:true translucent material. */
function partForSpec(p0) {
  let p = p0;
  // X1: material:{color, emissive, ..} (the colour inside the material) = color on the part; an emissive with no colour glows in it
  if (p.material && typeof p.material === 'object' && !Array.isArray(p.material) && (p.material.color !== undefined || p.material.colour !== undefined)) {
    const { color, colour, ...rest } = p.material, c = color ?? colour;
    if (typeof c !== 'string') throw new Error(`material.color must be "#rrggbb" (or put it on the part: {color:"#ff8800", material:{emissive:3}}; got ${JSON.stringify(c)})`);
    if (p.color !== undefined && p.color !== c) throw new Error(`color is given twice (part color ${JSON.stringify(p.color)}, material.color ${JSON.stringify(c)}); keep one: {color:"#rrggbb", material:{emissive:{strength:3}}}`);
    p = { ...p, color: c, material: Object.keys(rest).length ? rest : undefined };
    if (p.material === undefined) delete p.material;
  }
  const m = p.material;
  const glassPreset = m === 'glass' || (m && typeof m === 'object' && m.preset === 'glass');
  return glassPreset && p.glass === undefined ? { ...p, glass: true } : p;
}
/** Re-key a built part's base groups onto PBR / bump variants of their textures (no-op without material / bump). */
function applySurface(mesh, p, ctx) {
  const named = ctx.materials || null;
  const pbr0 = p.material === undefined ? null : normPBR(p.material, named);
  const bump = p.bump === undefined ? null : normBump(p.bump);
  // model materials keyed by a canvas name apply to that canvas's faces on parts without material
  // FM2: a colour texture is matched by the name the build reply lists (art_model material {material:"color__c4782c"})
  const nameOf = (t) => t.canvas ?? (t.gen ? null : t.name);
  const byCanvas = !pbr0 && named && [...mesh.groups.values()].some((g) => !g.overlay && nameOf(g.tex) && Object.hasOwn(named, nameOf(g.tex))) ? named : null;
  if (!pbr0 && !bump && !byCanvas) return mesh;
  const cache = ctx.surfCache || (ctx.surfCache = new Map());
  const groups = new Map();
  for (const [k, g] of mesh.groups) {
    if (g.overlay) { groups.set(k, g); continue; }
    const base = g.tex;
    const pbr = pbr0 || (byCanvas && nameOf(base) && Object.hasOwn(byCanvas, nameOf(base)) ? normPBR(byCanvas[nameOf(base)], named) : null);
    if (!pbr && !bump) { groups.set(k, g); continue; }
    const key = `${base.key}|s:${pbr ? pbrKey(pbr) : ''}|${bump ? bumpKey(bump) : ''}`;
    if (!cache.has(key)) {
      const ik = base.imageKey ?? base.key;
      const v = { ...base, key, name: `${base.name || base.key}${pbr ? `_${pbr.preset || `m${Math.round(pbr.metal * 100)}r${Math.round(pbr.rough * 100)}`}` : ''}${bump ? '_bump' : ''}`, imageKey: ik };
      if (pbr) {
        v.pbr = { metal: pbr.metal, rough: pbr.rough };
        if (base.metalData || base.roughData) { v.mr = mrTexture(base.width, base.height, base.metalData, base.roughData, pbr); v.mrKey = `${ik}#mr${pbrKey(pbr)}`; }
        if (pbr.emissive && !base.emissive) { v.emissive = base.data; v.emissiveKey = `${ik}#self`; }
        if (pbr.v2) { v.v2 = pbr.v2; if (pbr.v2.detail) v.detail = detailOf(pbr.v2.detail, ctx); }
      }
      if (bump && base.width * base.height > 1) {
        const n = bumpNormal(base, bump);
        if (n) { v.normal = n; v.normalKey = `${ik}#n${bumpKey(bump)}`; }
      }
      cache.set(key, v);
    }
    g.tex = cache.get(key);
    groups.set(cache.get(key).key, g);
  }
  mesh.groups = groups;
  return mesh;
}
/** Detail map of a material v2 spec: tiling albedo + normal (given canvas, its own height normal, or derived from luminance). */
export function detailOf(d, ctx) {
  const t = ctx.tex(d.texture);
  if (!t || t.width * t.height <= 1) throw new Error(`material detail.texture "${d.texture}" must be an image canvas`);
  let normal = t.normal || null;
  if (d.normal) { const n = ctx.tex(d.normal); if (n.width !== t.width || n.height !== t.height) throw new Error(`detail.normal "${d.normal}" must be ${t.width}x${t.height} like the detail texture`); normal = n.data; }
  if (!normal) normal = heightToNormal(autoHeight(t.data, t.width, t.height, 'luminance', { levels: 4 }), t.width, t.height, { strength: 1, bevel: 1, wrap: true });
  return { key: t.key, name: t.name, width: t.width, height: t.height, data: t.data, normal, scale: d.scale, strength: d.strength };
}
/** Move the faces pick(g, f) of a mesh into the group of texture tex (mutate(f) adjusts each moved face). */
export function moveFaces(mesh, pick, tex, mutate) {
  const moved = new Mesh();
  for (const g of [...mesh.groups.values()]) {
    if (!g.faces || g.tex === tex) continue;
    const take = new Set(g.faces.filter((f) => pick(g, f)));
    if (!take.size) continue;
    const tg = moved.group(tex);
    for (const f of take) {
      const base = tg.pos.length / 3, i0 = tg.idx.length;
      for (let v = f.v; v < f.v + f.vc; v++) { tg.pos.push(g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]); tg.nrm.push(g.nrm[v * 3], g.nrm[v * 3 + 1], g.nrm[v * 3 + 2]); tg.uv.push(g.uv[v * 2], g.uv[v * 2 + 1]); }
      for (let i = f.i; i < f.i + f.ic; i++) tg.idx.push(g.idx[i] - f.v + base);
      const nf = { ...f, n: f.n.slice(), v: base, i: i0 };
      if (mutate) mutate(nf);
      tg.faces.push(nf);
    }
    rebuildGroup(g, take);
    if (!g.idx.length) for (const [k, x] of mesh.groups) if (x === g) mesh.groups.delete(k);
  }
  return mesh.add(moved);
}
/**
 * trim:"sheet:strip": faces of the part sample one strip of a trim-sheet canvas (u along the face
 * at world scale, v across the strip). faces "auto" = bevel chamfers + inset walls + thin faces
 * (narrower than the strip height, or trim.max px), "edges" = thin faces only, "all" = every face.
 */
function applyTrim(mesh, p, ctx) {
  const tr = normTrim(p.trim);
  if (!tr || p.type === 'sweep' || p.type === 'tube') return mesh;
  const sheet = ctx.tex(tr.sheet);
  const strips = trimStrips({ trim: sheet.trim }, sheet.width, sheet.height, tr.sheet);
  const st = strips[tr.strip];
  if (!st) throw new Error(`trim sheet "${tr.sheet}" has no strip "${tr.strip}" (strips: ${Object.keys(strips).join(', ')})`);
  const maxW = tr.max ?? Math.max(2, st[1] * tr.scale);
  const thin = (g, f) => {
    const { t, b } = faceBasis(f.n);
    let s0 = Infinity, s1 = -Infinity, q0 = Infinity, q1 = -Infinity;
    for (let v = f.v; v < f.v + f.vc; v++) { const P = [g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]], s = dot(P, t), q = dot(P, b); s0 = Math.min(s0, s); s1 = Math.max(s1, s); q0 = Math.min(q0, q); q1 = Math.max(q1, q); }
    return Math.min(s1 - s0, q1 - q0) <= maxW + 1e-6;
  };
  // greeble pieces keep their own textures (their small faces are not trim edges)
  const pick = tr.faces === 'all' ? (g, f) => f.greeble === undefined : tr.faces === 'edges' ? (g, f) => f.greeble === undefined && thin(g, f) : (g, f) => f.greeble === undefined && (!!f.edge || thin(g, f));
  return moveFaces(mesh, pick, sheet, (f) => { f.mode = 3; f.trim = { y0: st[0], h: st[1], W: sheet.width, H: sheet.height, scale: tr.scale, flip: tr.flip }; });
}
/** GPU-instanced pieces (greeble instanced:true) merged back into the mesh (nested builds, rig nodes). */
function flattenGpu(m) {
  if (!m.gpu) return m;
  for (const p of m.gpu) for (const M of p.mats) m.add(p.mesh.clone().transform(M));
  delete m.gpu;
  return m;
}

export { applyMaterial, partForSpec, applySurface, applyTrim, flattenGpu };
