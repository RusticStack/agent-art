// art_model preview options of package RL1 (pure, unit-tested): set (what the model stands on or in front of: a hangar
// floor, a seamless studio backdrop, a landing pad, nothing) and light (extra named lights: a kicker, a bounce, warm
// pools inside a cockpit). Drawn by packages/three/src/stage.js on the page; ./stagepresets.js is a byte-identical copy
// of packages/three/src/stagepresets.js (test/rl1-look.test.js keeps them equal). A model's stored
// presentation {look, set, light} is the preview default and is written to the exported glb (asset extras).
import { resolveSet, resolveLights, resolvePresentation, LOOK_STAGES, SET_KINDS } from './stagepresets.js';
import { LOOK_NAMES } from './envpresets.js';
import { textStrokes } from '../model/bpdecal.js';
import { vfontLoops } from '../model/vfont.js';
import { markLoops } from '../model/marks.js';
import { expandMark } from '../model/badges.js';
import { clothSurface } from '../model/cloth.js';
import { COOL, tintOf, DIR_PEAK } from './tint.js';

export { SET_KINDS, LOOK_STAGES };

/** The look a set brings when the call names no look or env. */
const SET_LOOK = { hangar_floor: 'bay', pad: 'bay', studio: 'showroom', void: 'showroom' };

/**
 * Fill set / light from the look's stage and from the model's stored presentation, and check them. Runs before
 * withLook (it needs the look name). def = the model definition (its presentation is the default).
 * -> the args with set / light resolved (or absent), and look added when a set needs one.
 */
export function withStage(a = {}, def = null) {
  const pres = def && def.presentation ? checkPresentation(def.presentation) : null;
  const none = (k) => a[k] === undefined;
  let out = a;
  // X3: the stored presentation fills every key the call leaves out (a call naming the stored look, or a set / light
  // only, kept the look's default floor and lights and dropped the stored env, set and light). A call with another
  // look or its own env keeps the old rule: the stored presentation is not used (presentationUse says so).
  if (pres && presentationUse(a, def).used) {
    out = { ...a, ...(none('look') && pres.look !== undefined ? { look: pres.look } : {}), ...(none('env') && pres.env !== undefined ? { env: pres.env } : {}), ...(none('set') && pres.set !== undefined ? { set: pres.set ?? false } : {}), ...(none('light') && pres.light ? { light: pres.light } : {}) };
  }
  const stage = typeof out.look === 'string' ? LOOK_STAGES[out.look] : null;
  if (stage && out.set === undefined && stage.set) out = { ...out, set: stage.set };
  if (stage && out.light === undefined && stage.light) out = { ...out, light: tintOf(out.env) === 'cool' && COOL[out.look] ? stage.light.map((l) => (COOL[out.look][l.name] ? { ...l, color: COOL[out.look][l.name] } : l)) : stage.light };   // X5: neutral by default, env.tint:"cool" = the old blue
  if (out.set === undefined && out.light === undefined) return out;
  const set = expandText(resolveSet(out.set)), lights = resolveLights(out.light).map((l) => (l.kind === 'directional' && l.peak !== false && l.intensity > DIR_PEAK ? { ...l, intensity: DIR_PEAK, capped_from: l.intensity } : l));   // X5: the peak cap for directional lights too
  const next = { ...out };
  if (set) next.set = set; else delete next.set;
  if (lights.length) next.light = lights; else delete next.light;
  // a set or rig is drawn with a look: the set's look when the call gives neither look nor env
  if ((set || lights.length) && next.look === undefined && (next.env === undefined || next.env === null)) next.look = set ? SET_LOOK[set.kind] : 'showroom';
  return next;
}

/**
 * X3: whether a preview call uses the model's stored presentation, and the reply line that says so.
 * Used when the call names no look and no env, or names the stored look without its own env; each key the call
 * gives wins. -> {used:boolean, note:string|null}
 */
export function presentationUse(a = {}, def = null) {
  const p = def && def.presentation;
  if (!p || typeof p !== 'object') return { used: false, note: null };
  const keys = ['look', 'env', 'set', 'light'].filter((k) => p[k] !== undefined && p[k] !== null);
  if (a.env !== undefined && a.env !== null) return { used: false, note: `stored presentation (${keys.join(', ')}) not used: the call gives its own env; leave env out to use it` };
  if (a.look !== undefined && a.look !== null && p.look !== undefined && a.look !== p.look) return { used: false, note: `stored presentation (look ${p.look}) not used: the call names look ${a.look}` };
  const from = keys.filter((k) => a[k] === undefined);
  return { used: true, note: from.length ? `stored presentation: ${from.join(', ')}${from.length < keys.length ? ` (from the call: ${keys.filter((k) => !from.includes(k)).join(', ')})` : ''}` : null };
}

/**
 * X3: text markings {text, at:[x,z], h (letter height m), rotate deg, w, color} become line strokes (the stroke font of
 * bp_decal), centred on at, reading along +x (rotate turns them; seen from +z the text reads left to right).
 */
export function expandText(set) {
  if (set && set.cloth && !set.cloth.mesh) set = { ...set, cloth: { ...set.cloth, mesh: clothMesh(set.cloth) } };
  if (!set || !Array.isArray(set.markings) || !set.markings.some((m) => m.kind === 'text' || m.kind === 'marks')) return set;
  const marks = [];
  const r4 = (x) => +x.toFixed(4);
  for (const m of set.markings) {
    if (m.kind === 'marks') {   // X11: marks in [x, z] (u = x, v = -z: seen from above, text reads along +x) -> poly markings
      m.marks.forEach((mk, i) => {
        const flat = expandMark(mk, `set.markings marks[${i}]`) ?? [mk];
        for (const q of flat) {
          const L = markLoops(q, `set.markings marks[${i}]`), loops = [...L.loops, ...(L.holes ?? [])].map((P) => P.map(([u, v]) => [r4(u), r4(-v)]));
          const one = { kind: 'poly', w: 0.12, color: q.color ?? m.color, ...(q.pattern === 'hazard' ? { color2: q.color2 ?? '#16181c', stripe: q.stripe ?? 0.2 } : {}), ...(m.cell ? { cell: m.cell } : (q.style === 'stepped' && q.cell) ? { cell: q.cell } : {}) };
          // a shape with holes stays one even-odd outline set; letters and bars are each their own outline (a union)
          marks.push({ ...one, loops, ...(L.separate ? { union: true } : {}) });
        }
      });
      continue;
    }
    if (m.kind !== 'text') { marks.push(m); continue; }
    if (m.font === 'sans' || m.font === 'sans_stencil') {   // X11: heavy smooth vector letters as filled outlines
      const r = (m.rotate * Math.PI) / 180, u = [Math.cos(r), -Math.sin(r)], v = [-Math.sin(r), -Math.cos(r)];
      marks.push({ kind: 'poly', w: m.w, color: m.color, union: true, ...(m.cell ? { cell: m.cell } : {}), loops: vfontLoops(m.text, { weight: m.weight, stencil: m.font === 'sans_stencil' }).map((P) => P.map(([x, y]) => [r4(m.at[0] + (u[0] * x + v[0] * y) * m.h), r4(m.at[1] + (u[1] * x + v[1] * y) * m.h)])) });
      continue;
    }
    const { strokes, w } = textStrokes(m.text), r = (m.rotate * Math.PI) / 180, u = [Math.cos(r), -Math.sin(r)], v = [-Math.sin(r), -Math.cos(r)];
    const at = (q) => { const x = (q[0] - w / 2) * m.h, y = (q[1] - 0.5) * m.h; return [+(m.at[0] + u[0] * x + v[0] * y).toFixed(4), +(m.at[1] + u[1] * x + v[1] * y).toFixed(4)]; };
    for (const st of strokes) for (let k = 1; k < st.length; k++) marks.push({ kind: 'line', from: at(st[k - 1]), to: at(st[k]), w: m.w, color: m.color, ...(m.cell ? { cell: m.cell } : {}) });
  }
  return { ...set, markings: marks };
}

/** X11: the cloth ground's mesh (the cloth part's faceted sheet, src/model/cloth.js): metres, y up; a unit sheet when no size is given. */
function clothMesh(c) {
  const unit = !(c.size[0] > 0 && c.size[1] > 0), size = unit ? [1, 1] : c.size, K = 32;
  const facet = c.facet > 0 ? c.facet : Math.max(size[0], size[1]) / 14, fold = c.fold >= 0 ? c.fold : facet * 0.15;
  const S = clothSurface({ size: size.map((x) => x * K), facet: Math.max(facet, Math.max(size[0], size[1]) / 120) * K, fold: fold * K, seed: c.seed });
  const pos = [], col = [];
  for (const [a, b, h] of S.verts) { pos.push(+(a / K).toFixed(4), +(h / K).toFixed(4), +(b / K).toFixed(4)); const k = 0.9 + 0.1 * Math.min(1, h / (fold * K || 1)); col.push(k, k, k); }
  const idx = [];
  for (const [i, j, k] of S.tris) idx.push(i, k, j);   // u = x, v = z: wind so the top faces +y
  return { pos, idx, col, ...(unit ? { unit: true } : {}) };
}

/** model.presentation {look?, env?, set?, light?}: checked (look against the look names). */
export function checkPresentation(p) {
  const r = resolvePresentation(p);
  if (r && r.look !== undefined && !LOOK_NAMES.includes(r.look)) throw new Error(`presentation.look must be one of ${LOOK_NAMES.join(', ')}, got ${JSON.stringify(r.look)}`);
  return r;
}

/** The page job fields: {set, lights} when asked. */
export function stageJob(a = {}) {
  return { ...(a.set ? { set: a.set } : {}), ...(a.light && a.light.length ? { lights: a.light } : {}) };
}

/** Reply fields: what set and lights were drawn (from the page's info when it came back). */
/**
 * Y4: what a glare warning calls a mesh: the part / mass ids whose middle lies in the mesh's box nearest its centre
 * (parts = [{id, c:[x,y,z]}] in the glb's units), its material role, and the mesh name last.
 */
function glareName(g, parts) {
  const near = Array.isArray(g.at) && parts && parts.length ? parts.map((p) => ({ id: p.id, d: Math.hypot(p.c[0] - g.at[0], p.c[1] - g.at[1], p.c[2] - g.at[2]) })).sort((x, y) => x.d - y.d)[0] : null;
  return near || g.material ? `; ${g.mesh} is ${[near ? `part "${near.id}"` : '', g.material ? `material ${g.material}` : ''].filter(Boolean).join(', ')}` : '';
}
export function stageReply(a = {}, info = null, rig = null, shots = null, parts = null) {
  const out = {};
  if (a.set) out.set = info ? `${info.kind}: floor at y ${info.floor_y} m, radius ${info.radius} m, ${info.markings} markings${info.walls ? `, ${info.walls} walls` : ''}${info.fixtures ? `, ${info.fixtures} wall fixtures` : ''}${info.cloth ? `, a cloth ground of ${info.cloth} facets` : ''}${a.set.shadow ? ', takes the shadow' : ', no floor shadow'}${a.set.contact ? `, contact ${a.set.contact}` : ''} (not in the bounds or compare)` : `${a.set.kind} (not drawn)`;
  if (a.light && a.light.length) out.light = a.light.map((l) => `${l.name} ${l.kind} ${l.kind === 'directional' ? `az ${l.azimuth} el ${l.elevation}` : `at [${l.at.join(', ')}] m${l.range ? ` range ${l.range} m` : ''}`} ${l.color} x${l.intensity}${l.shadow ? ` shadow${l.strength !== undefined ? ` ${l.strength}` : ''}` : ''}${l.bulb ? ' bulb' : ''}`).join('; ');
  if (a.key_sun) out.key_sun = a.key_sun;   // X9
  // Y4: a bloom threshold under 1.5 glows round every pale surface, not only lamps
  const bl = a.env && typeof a.env === 'object' && !Array.isArray(a.env) && a.env.bloom && typeof a.env.bloom === 'object' ? a.env.bloom : null;
  if (bl && bl.threshold !== undefined && bl.threshold < 1.5 && bl.strength !== 0) out.bloom_note = `bloom.threshold ${bl.threshold} is under 1.5: every pale surface glows (a halo round a white hull). The looks use 3.5 (only lamps and hot highlights); bloom:{strength:0} = off`;
  // Y4: which rig lights got a shadow map (bounded: at most 2 of the rig, 2048 px each, a point light 6 x 1024 px)
  if (rig && rig.shadowed && (rig.shadowed.length || (rig.unshadowed || []).length)) out.light_shadows = `${rig.shadowed.map((s) => `${s.name} (${s.kind}, ${s.kind === 'point' ? '6 x ' : ''}${s.map} px map)`).join(', ') || 'none'}${(rig.unshadowed || []).length ? `; no shadow (at most 2 rig lights cast one, the first two that ask): ${rig.unshadowed.join(', ')}` : ''}`;
  // X3: lights capped so a hot spot does not bloom into a glow blob
  if (rig && rig.ranged && rig.ranged.length) out.light_range = rig.ranged.map((r) => `${r.name}: reaches ${r.range} m (it lights the model and what is next to it; range:m sets it)`).join('; '); // X4
  const dirCap = (a.light || []).filter((l) => l.capped_from !== undefined).map((l) => `${l.name}: intensity ${l.capped_from} -> ${l.intensity} (a directional light over ${DIR_PEAK} clips pale glossy faces to white at grazing angles; peak:false keeps ${l.capped_from})`);
  if (dirCap.length) out.light_capped = dirCap.join('; ');
  // X11: the highlight guard: a mesh with more than GLARE_SHARE of its pixels clipped to white, and the light behind it
  const gl = [];
  (shots || []).forEach((sh, i) => { for (const g of (sh && sh.glare) || []) gl.push(`view ${i + 1}: ${g.mesh} ${Math.round(g.share * 100)} % of ${g.pixels} px clip to white${g.light ? `; brightest light "${g.light}" (${g.kind}${g.near !== null ? `, ${g.near} m away` : ''})` : ''}${glareName(g, parts)}`); });
  if (gl.length) out.glare_warning = `${gl.slice(0, 6).join('; ')}. Lower that light's intensity, move it back, set its range, or leave peak on (peak:false lifts the cap)`;
  if (rig && rig.capped && rig.capped.length) out.light_capped = (out.light_capped ? `${out.light_capped}; ` : '') + rig.capped.map((c) => `${c.name}: intensity ${c.from} -> ${c.to} (a surface ${c.near} m away; at most 3 there, or the hot spot blooms into a glow; peak:false keeps ${c.from})`).join('; ');
  return out;
}

/** The note when set / light reach the software preview. */
export const stageSoftwareNote = 'set and light are drawn by the three.js preview only (renderer:"three" with a browser); the software image has neither';
