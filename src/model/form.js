// FM1 form modelling: the author states the surface directly. Named 3D points (metres), faces as lists of point ids,
// ridges that decide where facets meet sharp (hard) or blend (soft), several closed masses per model, mirror:"x".
//
// form = {mirror?:"x", points:{id:[x,y,z]}, masses:[{id, faces, ridges?, loft?, fan?, strip?, grid?, ops?, shade?,
//   crease?, material?, group?, thickness?, wire?, boolean?, hidden?}], cameras?, picks?, edits?}
// Pipeline per mass: generators -> faces -> ops (extrude / inset / subdivide / bevel) -> edits -> mirror -> winding
// (consistent, outward) -> checks (open / non-manifold edges, self-intersections, non-planar faces) -> thickness ->
// triangles with custom normals (hard / soft ridges, flat / smooth faces) -> booleans between masses -> wire tubes.
import { marksToShapes } from './marks.js';
import { vfontWidth, VFONTS } from './vfont.js';
import { Mesh } from './mesh.js';
import { joinFormBodies } from './formjoin.js';
import { UNITS_PER_METRE } from './style.js';
import { uvFace } from './faces.js';
import { robustBoolean } from '../meshbool.js';
import { applyEdit } from './formedit.js';
import { genSolids, closeMass, facetMass, expandUses } from './formgen.js';
import { bpDecal, decalBasis } from './bpdecal.js';
import { formSurface, finishSurface, toneOf } from './formsurf.js';
import { formSkinDetail } from './formskin.js';
import { normTrace, applyTrace } from './formtrace.js';
import { safeRecessDepth } from './formsafe.js';
import { genSculpt } from './formsculpt.js';
import { normFormRod, rodMeshes } from './formrod.js';

const EPS_X = 5e-4; // |x| under this (metres) is on the mirror plane
export const MIRROR_TOL = 1e-5;
const WELD = 0.002; // X5: a -x point this close (metres) to the mirror of a +x point is its twin (snapped onto the exact mirror)

// ---------- small vector helpers ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > 1e-15 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const r4 = (x) => Math.round(x * 1e4) / 1e4;
/** Newell normal (not normalised: its length is twice the area). */
export function newell(P) {
  const n = [0, 0, 0];
  for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); }
  return n;
}

// ---------- names ----------
/** Mirror twin of a point id: "<base>_l" <-> "<base>_r", anything else "<id>_m". */
export function twinId(id) {
  if (id.endsWith('_l')) return `${id.slice(0, -2)}_r`;
  if (id.endsWith('_r')) return `${id.slice(0, -2)}_l`;
  return `${id}_m`;
}
const ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
function closest(id, names) {
  let best = null, bd = Infinity;
  for (const n of names) {
    const d = lev(id, n);
    if (d < bd) { bd = d; best = n; }
  }
  return best && bd <= Math.max(2, id.length / 3) ? best : null;
}
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 6) return 99;
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length];
}

// ---------- normalise ----------
/**
 * Points of a form with their mirror twins: {P: Map id -> [x,y,z] (metres), twin: Map id -> twin id, mirror}.
 * extra: points solved elsewhere (picks), merged before the twins are made.
 */
export function formPoints(form, extra = null) {
  if (!form || typeof form !== 'object') throw new Error('form must be an object {points:{id:[x,y,z]}, masses:[{id, faces}]} (metres; art_help {topic:"3d", section:"form"})');
  const mirror = form.mirror === undefined || form.mirror === null || form.mirror === false ? null : form.mirror;
  if (mirror !== null && mirror !== 'x') throw new Error(`form mirror must be "x" (points with x > 0 get a twin at -x) or left out; got ${JSON.stringify(form.mirror)}`);
  const pts = form.points ?? {};
  if (typeof pts !== 'object' || Array.isArray(pts)) throw new Error('form points must be an object {"<id>": [x, y, z], ..} in metres');
  const P = new Map(), notes = [];
  const put = (id, v, where) => {
    if (!ID_RE.test(id)) throw new Error(`${where}: point id ${JSON.stringify(id)} must be 1-64 letters, digits or _ . : -`);
    if (!Array.isArray(v) || v.length !== 3 || v.some((x) => typeof x !== 'number' || !Number.isFinite(x))) throw new Error(`${where} "${id}" must be [x, y, z] in metres; got ${JSON.stringify(v)}`);
    const q = v.slice();
    if (mirror && Math.abs(q[0]) < EPS_X) q[0] = 0;
    else if (mirror && Math.abs(q[0]) < WELD) { notes.push(`point "${id}" x ${q[0]} m snapped onto the mirror plane x = 0 (closer than ${WELD * 1000} mm)`); q[0] = 0; }
    P.set(id, q);
  };
  // FM2: a point may be relative to a named anchor: {from:"<id>", by:[dx,dy,dz]} (chains allowed, no loops)
  const rel = (id, seen = new Set()) => {
    const v = pts[id];
    if (!v || Array.isArray(v) || typeof v !== 'object') return v;
    if (typeof v.from !== 'string' || !Object.hasOwn(pts, v.from)) throw new Error(`form points "${id}": {from, by} needs from = another point id (got ${JSON.stringify(v.from)})`);
    if (seen.has(id)) throw new Error(`form points "${id}": its from chain loops (${[...seen, id].join(' > ')})`);
    seen.add(id);
    const b = rel(v.from, seen), by = v.by ?? [0, 0, 0];
    if (!Array.isArray(b) || !Array.isArray(by) || by.length !== 3 || by.some((x) => typeof x !== 'number' || !Number.isFinite(x))) throw new Error(`form points "${id}": by must be [dx, dy, dz] metres`);
    return [b[0] + by[0], b[1] + by[1], b[2] + by[2]];
  };
  for (const [id, v] of Object.entries(pts)) put(id, v && typeof v === 'object' && !Array.isArray(v) ? rel(id) : v, 'form points');
  if (extra) for (const [id, v] of extra) put(id, v, 'solved point');
  const twin = new Map();
  twin.notes = notes;
  if (mirror) makeTwins(P, twin);
  sameSpot(P, form.points, notes);
  return { P, twin, mirror };
}
/** X5: points the author gave that sit on the same spot: named in a note (a face then uses whichever id it names). */
function sameSpot(P, given, notes) {
  const by = new Map();
  for (const id of Object.keys(given || {})) { const p = P.get(id); if (!p) continue; const k = p.map((x) => Math.round(x / MIRROR_TOL)).join(','); const L = by.get(k); if (L) L.push(id); else by.set(k, [id]); }
  for (const L of by.values()) if (L.length > 1) notes.push(`points ${L.slice(0, 4).map((x) => `"${x}"`).join(' and ')} are at the same place ${JSON.stringify(P.get(L[0]).map((x) => Math.round(x * 1e4) / 1e4))}: faces naming either are not joined to each other; keep one id`);
}
/** Twins of every point with x > 0: an existing point at the mirrored position, else a new "<twinId>". */
function makeTwins(P, twin) {
  const key = (p) => `${Math.round(p[0] / MIRROR_TOL)},${Math.round(p[1] / MIRROR_TOL)},${Math.round(p[2] / MIRROR_TOL)}`;
  const at = new Map();
  for (const [id, p] of P) if (!at.has(key(p))) at.set(key(p), id);
  for (const [id, p] of [...P]) {
    if (twin.has(id)) continue;
    if (p[0] === 0) { twin.set(id, id); continue; }
    if (p[0] < 0) continue;
    const m = [-p[0], p[1], p[2]], hit = at.get(key(m));
    let t = hit;
    if (t === undefined) {
      // X5: a hand-typed -x point a little off the exact mirror is the twin (snapped), not a second point beside it
      let best = null, bd = WELD;
      for (const [q, Q] of P) { if (Q[0] >= 0 || twin.has(q) || q === id) continue; const d = Math.hypot(Q[0] - m[0], Q[1] - m[1], Q[2] - m[2]); if (d < bd) { bd = d; best = q; } }
      if (best !== null) { P.set(best, m); at.set(key(m), best); t = best; (twin.notes ??= []).push(`point "${best}" moved ${Math.round(bd * 1e4) / 10} mm onto the exact mirror of "${id}" (welded as its twin)`); }
    }
    if (t === undefined) {
      t = twinId(id);
      while (P.has(t)) t = `${t}_m`;
      P.set(t, m); at.set(key(m), t);
      (twin.made ??= new Set()).add(t);
    }
    twin.set(id, t); twin.set(t, id);
  }
}

/** A mass id as stored: letters folded to lower case (ids are case-insensitive). */
export const massIdOf = (id) => (typeof id === 'string' && /^[A-Za-z0-9_]{1,48}$/.test(id) ? id.toLowerCase() : id);
const SHADES = ['flat', 'smooth', 'auto'];
function shadeOf(v, where) {
  if (v === undefined || v === null) return undefined;
  if (!SHADES.includes(v)) throw new Error(`${where} shade must be "flat" (facets), "smooth" (blended, hard ridges stay sharp) or "auto" (sharp where faces meet steeper than crease); got ${JSON.stringify(v)}`);
  return v;
}
function idList(v, where, P, min = 2) {
  if (!Array.isArray(v) || v.length < min) throw new Error(`${where} must be a list of at least ${min} point ids`);
  for (const id of v) if (typeof id !== 'string' || !P.has(id)) {
    const c = typeof id === 'string' ? closest(id, P.keys()) : null;
    throw new Error(`${where} uses ${JSON.stringify(id)}: no such point${c ? ` (did you mean "${c}"?)` : ''}; add it to form.points (metres) or fix the id`);
  }
  return v.slice();
}

/**
 * One mass as polygons: {id, polys:[{ids, id, mat, group, shade}], ridges:[{ids, crease, id}], ...options}.
 * P is extended in place by generated points (grid rows, ops). Mirroring is NOT done here (mirrorMass).
 */
export function massPolys(M, P, mi = 0) {
  if (!M || typeof M !== 'object') throw new Error(`form masses[${mi}] must be an object {id, faces:[[ids], ..]}`);
  // FM2: mass ids are case-insensitive ("n_lowL" is stored and built as "n_lowl"; massIdOf says so in the reply)
  const mid = massIdOf(M.id ?? (mi === 0 ? 'form' : `mass${mi}`));
  if (typeof mid !== 'string' || !/^[a-z0-9_]{1,48}$/.test(mid)) throw new Error(`form masses[${mi}].id must be snake_case (a-z 0-9 _, up to 48); got ${JSON.stringify(M.id)}`);
  const where = `mass "${mid}"`;
  const polys = [], ridges = [];
  let auto = 0;
  const addPoly = (ids, o = {}, src) => {
    const clean = ids.filter((x, i) => x !== ids[(i + 1) % ids.length]);
    if (clean.length < 3 || new Set(clean).size < clean.length) throw new Error(`${where} ${src}: a face needs 3+ different points in order; got [${ids.join(', ')}]`);
    polys.push({ ids: clean, id: o.id ?? `${mid}.f${auto++}`, mat: o.material ?? M.material, group: o.group ?? M.group, shade: shadeOf(o.shade, `${where} ${src}`), ...(o.facet_tone !== undefined ? { tone: o.facet_tone } : {}), ...(o.wear !== undefined ? { wear: o.wear } : {}), ...(o.tstep !== undefined ? { tstep: o.tstep } : {}), ...(o.wkind ? { wkind: o.wkind } : {}) });
  };
  // FM2 C: closed primitives from named points (box / prism / wedge / tub); they add points <mass>_<gen><i>_<k>
  const genNotes = genSolids(M, P, mid, where, addPoly);
  const extruded = genNotes.extruded;
  const sculpted = genSculpt(M, P, mid, where, addPoly);   // X8: a faceted solid from a side drawing
  (M.faces ?? []).forEach((f, i) => {
    const src = `faces[${i}]`;
    if (Array.isArray(f)) addPoly(idList(f, `${where} ${src}`, P, 3), {}, src);
    else if (f && typeof f === 'object') addPoly(idList(f.pts, `${where} ${src}.pts`, P, 3), f, src);
    else throw new Error(`${where} ${src} must be [ids] or {pts:[ids], id?, material?, group?, shade?}`);
  });
  (M.loft ?? []).forEach((L, i) => {
    const src = `loft[${i}]`;
    if (!L || !Array.isArray(L.loops) || L.loops.length < 2) throw new Error(`${where} ${src} must be {loops:[[ids], [ids], ..]} (2+ loops with the same point count)`);
    const loops = L.loops.map((lp, j) => idList(lp, `${where} ${src}.loops[${j}]`, P, 2));
    const n = loops[0].length, closed = L.closed ?? true;
    if (loops.some((lp) => lp.length !== n)) throw new Error(`${where} ${src}: every loop needs the same point count (${loops.map((lp) => lp.length).join(' / ')}); use strip for different counts`);
    for (let j = 0; j + 1 < loops.length; j++) for (let q = 0; q < (closed ? n : n - 1); q++) {
      const a = loops[j], b = loops[j + 1], q1 = (q + 1) % n;
      addPoly([a[q], a[q1], b[q1], b[q]], { material: L.material, shade: L.shade, group: L.group }, src);
    }
    if (L.caps && closed && n >= 3) { addPoly(loops[0].slice().reverse(), { material: L.material }, `${src} cap`); addPoly(loops[loops.length - 1].slice(), { material: L.material }, `${src} cap`); }
  });
  (M.fan ?? []).forEach((F, i) => {
    const src = `fan[${i}]`;
    if (!F || typeof F.c !== 'string') throw new Error(`${where} ${src} must be {c:"<centre id>", loop:[ids], closed?}`);
    idList([F.c], `${where} ${src}.c`, P, 1);
    const lp = idList(F.loop, `${where} ${src}.loop`, P, 2), n = lp.length;
    for (let q = 0; q < (F.closed ? n : n - 1); q++) addPoly([F.c, lp[q], lp[(q + 1) % n]], { material: F.material, shade: F.shade }, src);
  });
  (M.strip ?? []).forEach((S, i) => {
    const src = `strip[${i}]`;
    const a = idList(S && S.a, `${where} ${src}.a`, P, 1), b = idList(S && S.b, `${where} ${src}.b`, P, 1);
    let x = 0, y = 0;
    while (x < a.length - 1 || y < b.length - 1) {
      const advA = y >= b.length - 1 || (x < a.length - 1 && len(sub(P.get(a[x + 1]), P.get(b[y]))) <= len(sub(P.get(a[x]), P.get(b[y + 1]))));
      if (advA) { addPoly([a[x], a[x + 1], b[y]], { material: S.material, shade: S.shade }, src); x++; } else { addPoly([a[x], b[y + 1], b[y]], { material: S.material, shade: S.shade }, src); y++; }
    }
  });
  (M.grid ?? []).forEach((G, i) => {
    const src = `grid[${i}]`;
    const a = idList(G && G.a, `${where} ${src}.a`, P, 2), b = idList(G && G.b, `${where} ${src}.b`, P, 2);
    if (a.length !== b.length) throw new Error(`${where} ${src}: a and b need the same point count (${a.length} / ${b.length})`);
    const n = Math.max(1, Math.min(32, Math.round(Number(G.n ?? 1)))), bulge = Number(G.bulge ?? 0);
    const cen = centroidOf(P);
    const rows = [a];
    for (let r = 1; r <= n; r++) {
      const t = r / (n + 1), row = [];
      for (let q = 0; q < a.length; q++) {
        const A = P.get(a[q]), B = P.get(b[q]);
        let p = lerp(A, B, t);
        if (bulge) p = add(p, mul(unit(sub(p, cen)), bulge * Math.sin(Math.PI * t)));
        const id = `${a[0]}_${b[0]}_g${r}_${q}`;
        P.set(id, p); row.push(id);
      }
      rows.push(row);
    }
    rows.push(b);
    for (let r = 0; r + 1 < rows.length; r++) for (let q = 0; q + 1 < a.length; q++) addPoly([rows[r][q], rows[r][q + 1], rows[r + 1][q + 1], rows[r + 1][q]], { material: G.material, shade: G.shade }, src);
  });
  (M.ridges ?? []).forEach((R, i) => {
    const src = `ridges[${i}]`;
    const ids = Array.isArray(R) ? idList(R, `${where} ${src}`, P) : idList(R && R.pts, `${where} ${src}.pts`, P);
    const crease = Array.isArray(R) ? 'hard' : R.crease ?? 'hard';
    if (crease !== 'hard' && crease !== 'soft') throw new Error(`${where} ${src}.crease must be "hard" (sharp) or "soft" (smooth across); got ${JSON.stringify(crease)}`);
    ridges.push({ ids, crease, id: (!Array.isArray(R) && R.id) || `${mid}.r${i}` });
  });
  const out = { id: mid, polys, ridges, shade: shadeOf(M.shade, where) ?? 'flat', crease: Number(M.crease ?? 30), material: M.material, group: M.group, thickness: M.thickness ?? M.thicken, wire: M.wire, boolean: M.boolean ? { ...M.boolean, with: massIdOf(M.boolean.with) } : M.boolean, hidden: !!M.hidden, mirror: M.mirror, join: M.join,
    // FM2: surface (wear, facet_tone, emissive), closing and faceting, holo / canopy presets
    wear: M.wear, facet_tone: M.facet_tone, emissive: M.emissive, facet: M.facet, close: M.close, holo: M.holo, canopy: M.canopy, decals: M.decals,
    ground: M.ground === true ? true : undefined, trace: M.trace ? normTrace(M.trace, where) : undefined }; // INT5: a mat / floor under the object (thin on purpose: no facade warning)
  if (out.holo) Object.assign(out, holoPreset(out, where));
  if (out.canopy) Object.assign(out, canopyPreset(out, where));
  if (out.holo || out.canopy) for (const p of polys) if (p.mat === undefined) p.mat = out.material;
  if (!(out.crease >= 0 && out.crease <= 180)) throw new Error(`${where} crease must be 0..180 degrees`);
  (M.ops ?? []).forEach((op, i) => applyOp(out, P, op, `${where} ops[${i}]`));
  // E: detail on named faces: recess (walls + floor), plate (raised, with its own rim), frame (a bevelled frame round a
  // recessed pane: glazing, screens, vents behind); shell / pipe / rail / groove are added after the mass is built (formMesh)
  out.detail = [];
  if (genNotes && genNotes.length) out.notes = [...genNotes];
  if (extruded.length) out.extruded = extruded;   // Y3: which way each prism / wedge depth went
  if (sculpted) out.sculpted = sculpted;
  (M.detail ?? []).forEach((d, i) => {
    const w = `${where} detail[${i}]`;
    if (!d || typeof d !== 'object') throw new Error(`${w} must be {recess|plate|frame:"<face id>", ..} or {shell:[face ids] | pipe | rail | groove:[point ids], ..}`);
    if (d.skin !== undefined) { out.detail.push(d); return; }   // X7: hull skin detail on a face / drawn region (formskin.js; frame there is a width)
    const face = d.recess ?? d.plate ?? d.frame;
    if (face !== undefined) {
      const inset = Number(d.w ?? d.inset ?? 0.02);
      let depth = Number(d.d ?? d.depth ?? d.rise ?? 0.02);
      if (!(inset > 0) || !(depth > 0)) throw new Error(`${w}: w (inset from the face edge) and d (depth / rise) must be > 0 metres`);
      // X8: a recess / frame on a raked face keeps its floor inside the mass (it used to poke through the face at the acute edge)
      if (d.plate === undefined) { const sd = safeRecessDepth(out, P, face, inset, depth, polyNormal); if (sd.reduced) { (out.notes ??= []).push(`detail[${i}] ${d.frame !== undefined ? 'frame' : 'recess'} on ${face}: depth ${depth} m would come out through a neighbouring face; ${sd.d} m keeps it inside (a raked face: give w more or d less)`); depth = sd.d; } }
      applyOp(out, P, { inset: face, w: inset, ...(d.frame_material ? { rim_material: d.frame_material } : {}) }, w);
      applyOp(out, P, { extrude: face, d: d.plate !== undefined ? depth : -depth, ...(d.wall_material ? { side_material: d.wall_material } : {}) }, w);
      const f = faceOf(out.polys, face);
      f.mat = d.material ?? (d.plate !== undefined ? f.mat : d.frame !== undefined ? 'glass' : 'dark');
      return;
    }
    if (d.shell || d.pipe || d.rail || d.groove || d.skin !== undefined) { out.detail.push(d); return; }   // X7: skin = hull skin detail on a face / drawn region (formskin.js)
    // FM2 (3): a trench / intake from a face set: every face recessed, rails along its long sides
    if (d.trench) { out.detail.push(...trenchDetail(out, P, d, w)); return; }
    throw new Error(`${w}: use recess / plate / frame:"<face id>", trench:[face ids], skin:"<face id>" | {view, pts} | {cam, pts} or shell:[face ids] / pipe / rail / groove:[point ids]`);
  });
  // FM2: face_set:{"<face id>":{material?, shade?, group?, facet_tone?, wear?}} sets fields on any face (generated ones too)
  if (M.face_set !== undefined) {
    if (!M.face_set || typeof M.face_set !== 'object' || Array.isArray(M.face_set)) throw new Error(`${where} face_set must be {"<face id>": {material?, shade?, group?, facet_tone?, wear?}}`);
    for (const [fid, o] of Object.entries(M.face_set)) {
      const p = out.polys.find((x) => x.id === fid);
      if (!p) { const c = closest(fid, out.polys.map((x) => x.id)); throw new Error(`${where} face_set: no face "${fid}"${c ? ` (did you mean "${c}"?)` : ''}; the form reply lists face ids (report:true)`); }
      if (!o || typeof o !== 'object') throw new Error(`${where} face_set["${fid}"] must be {material?, shade?, group?, facet_tone?, wear?}`);
      if (o.material !== undefined) p.mat = o.material;
      if (o.shade !== undefined) p.shade = shadeOf(o.shade, `${where} face_set["${fid}"]`);
      if (o.group !== undefined) p.group = o.group;
      if (o.facet_tone !== undefined) p.tone = o.facet_tone;
      if (o.wear !== undefined) p.wear = o.wear;
    }
  }
  return out;
}
/** holo:true | {color?, strength?, r?, opacity?}: thin glowing tubes on every edge + faint additive faces. */
function holoPreset(m, where) {
  const h = m.holo === true ? {} : m.holo;
  if (!h || typeof h !== 'object') throw new Error(`${where} holo must be true or {color?, strength?, r?:m, opacity?:0..1}`);
  const color = h.color ?? '#5ee4ff', strength = Number(h.strength ?? 4), op = Number(h.opacity ?? 0.12);
  return { wire: { r: Number(h.r ?? 0.004), material: { color, emissive: { strength, color }, holo_wire: true } }, material: m.material ?? { color, emissive: { strength: strength * 0.3, color }, opacity: op, additive: true }, shade: 'flat' };
}
/**
 * canopy:true | {tint?, reflect?, clarity?, frame?:{ridges?:[ids], w?, material?}}: tinted glass you see the interior
 * through (X13: amber by default, clarity 0..1 = how clear, reflect 0..1 = the set's reflection and a strip light's
 * streak), a frame only on the chosen ridges. material:{lib:"tinted_glass"} = the old dark smoked pane.
 */
function canopyPreset(m, where) {
  const c = m.canopy === true ? {} : m.canopy;
  if (!c || typeof c !== 'object') throw new Error(`${where} canopy must be true or {tint?:"#rrggbb", reflect?:0..1, clarity?:0..1, frame?:{ridges?:[ridge ids], w?:m, material?}}`);
  const fr = c.frame === false ? null : c.frame ?? {};
  const num01 = (v, d, k) => { const x = v === undefined ? d : Number(v); if (!(x >= 0 && x <= 1)) throw new Error(`${where} canopy.${k} must be 0..1, got ${JSON.stringify(v)}`); return x; };
  const tint = c.tint ?? '#d9a35a', clarity = num01(c.clarity, 0.75, 'clarity'), reflect = num01(c.reflect, 0.7, 'reflect');
  if (!/^#[0-9a-f]{6}$/i.test(tint)) throw new Error(`${where} canopy.tint must be "#rrggbb", got ${JSON.stringify(tint)}`);
  // clearer glass: its colour nearer white, a longer tint distance and a smoother surface
  const mix = (h, k) => `#${[1, 3, 5].map((i) => Math.round(parseInt(h.slice(i, i + 2), 16) * (1 - k) + 255 * k).toString(16).padStart(2, '0')).join('')}`;
  const glass = { lib: 'tinted_glass', color: mix(tint, 0.3 * clarity), rough: +(0.08 - 0.06 * clarity).toFixed(3), transmission: { factor: +(0.75 + 0.2 * clarity).toFixed(3), ior: 1.5, thickness: 0.01, attenuation: { color: tint, distance: +(0.04 + 0.16 * clarity).toFixed(3) } }, reflect: reflect > 0 ? { amount: reflect } : false };
  return { material: m.material ?? glass, ...(fr ? { wire: { r: Number(fr.w ?? 0.02) / 2, ridges: true, only_ridges: fr.ridges ?? null, material: fr.material ?? 'dark', square: true } } : {}) };
}
/** trench:[face ids] + d, w, rails?: each face recessed (walls + dark floor); rails = n raised rails along the floor. */
function trenchDetail(m, P, d, where) {
  const ids = Array.isArray(d.trench) ? d.trench : [d.trench];
  const depth0 = Number(d.d ?? 0.05), w0 = Number(d.w ?? 0.02), out = [];
  if (!(depth0 > 0) || !(w0 > 0)) throw new Error(`${where}: trench needs d (depth) and w (rim width) > 0 metres`);
  m.trench_fixed = m.trench_fixed ?? [];
  for (const fid of ids) {
    // X7: valid input never makes faces cross: the rim is kept under 40 % of the face's narrowest width and the floor
    // above 25 % of the way to the mass's far side (a deeper trench met or passed the opposite faces)
    let w = w0, depth = depth0;
    const f0 = faceOf(m.polys, fid);
    if (f0) {
      const Q0 = f0.ids.map((id) => P.get(id)), n0 = unit(newell(Q0)), c0 = mul(Q0.reduce(add, [0, 0, 0]), 1 / Q0.length);
      let narrow = Infinity;
      for (let k = 0; k < Q0.length; k++) { const e = unit(sub(Q0[(k + 1) % Q0.length], Q0[k])), acr = cross(n0, e); narrow = Math.min(narrow, Math.max(...Q0.map((q) => dot(sub(q, Q0[k]), acr)))); }
      if (Number.isFinite(narrow) && w > narrow * 0.4) { m.trench_fixed.push(`${fid}: rim w ${w} m -> ${r4(narrow * 0.4)} m (the face is ${r4(narrow)} m across)`); w = narrow * 0.4; }
      const far = rayToFar(m, P, c0, mul(n0, -1), fid);
      if (far !== null && depth > far * 0.75) { m.trench_fixed.push(`${fid}: d ${depth} m -> ${r4(far * 0.75)} m (the mass is ${r4(far)} m deep under it)`); depth = far * 0.75; }
    }
    applyOp(m, P, { inset: fid, w, ...(d.frame_material ? { rim_material: d.frame_material } : {}) }, where);
    applyOp(m, P, { extrude: fid, d: -depth, ...(d.wall_material ? { side_material: d.wall_material } : {}) }, where);
    const f = faceOf(m.polys, fid);
    f.mat = d.material ?? 'dark';
    // rails along the floor's longest edge direction, standing on the floor (its normal, any face direction), bright
    // (a light satin metal: chrome mirrors the dark room and read black) and sized to the trench: about 6 % of the floor's width, 45 % of its depth
    const n = Math.max(0, Math.min(8, Math.round(Number(d.rails ?? 2))));
    const Q = f.ids.map((id) => P.get(id));
    let bi = 0, bl = 0; Q.forEach((q, k) => { const l = len(sub(Q[(k + 1) % Q.length], q)); if (l > bl) { bl = l; bi = k; } });
    const A = Q[bi], B = Q[(bi + 1) % Q.length], dir = unit(sub(B, A)), nn = unit(newell(Q));
    const across = cross(nn, dir), c = mul(Q.reduce(add, [0, 0, 0]), 1 / Q.length);
    const width = Math.max(...Q.map((q) => Math.abs(dot(sub(q, c), across)))) * 2;
    const span = width * 0.7;
    const half = Math.max(...Q.map((q) => dot(sub(q, c), dir))) * 0.95;
    const rw = Number(d.rail_w ?? Math.max(0.004, width * 0.06)), rh = Number(d.rail_h ?? depth * 0.45);
    for (let i = 0; i < n; i++) {
      const off = n === 1 ? 0 : -span / 2 + (span * i) / (n - 1);
      const a = `${fid}_rl${i}a`, b = `${fid}_rl${i}b`;
      P.set(a, add(add(c, mul(across, off)), mul(dir, -half))); P.set(b, add(add(c, mul(across, off)), mul(dir, half)));
      out.push({ rail: [a, b], w: rw, h: rh, up: nn, material: d.rail_material ?? { color: '#d4d8dc', metal: 0.35, rough: 0.28 }, _no_mirror: false });
    }
    // X7: plates:n = layered ledges along both long walls of the floor (n layers, each narrower and higher)
    const np = d.plates === true ? 2 : Math.max(0, Math.min(4, Math.round(Number(d.plates ?? 0))));
    for (let s = 0; s < 2 && np; s++) for (let l = 0; l < np; l++) {
      const pw = width * (0.2 - 0.06 * l), ph = depth * 0.18 * (l + 1), off = (s ? 1 : -1) * (width / 2 - pw / 2 - 0.001);
      const a = `${fid}_pl${s}${l}a`, b = `${fid}_pl${s}${l}b`;
      P.set(a, add(add(c, mul(across, off)), mul(dir, -half))); P.set(b, add(add(c, mul(across, off)), mul(dir, half)));
      out.push({ rail: [a, b], w: pw, h: ph, up: nn, bevel: Math.min(pw, ph) * 0.15, material: d.plate_material ?? m.material ?? 'trim', _no_mirror: false });
    }
  }
  if (!m.trench_fixed.length) delete m.trench_fixed;
  return out;
}
/** X7: distance from o along dir to the nearest face of mass m other than face skip (fanned triangles), or null. */
function rayToFar(m, P, o, dir, skip) {
  let best = null;
  for (const p of m.polys) {
    if (p.id === skip) continue;
    const X = p.ids.map((id) => P.get(id));
    for (let k = 1; k + 1 < X.length; k++) {
      const e1 = sub(X[k], X[0]), e2 = sub(X[k + 1], X[0]), h = cross(dir, e2), a = dot(e1, h);
      if (Math.abs(a) < 1e-12) continue;
      const s = sub(o, X[0]), u = dot(s, h) / a; if (u < -1e-9 || u > 1 + 1e-9) continue;
      const q = cross(s, e1), v = dot(dir, q) / a; if (v < -1e-9 || u + v > 1 + 1e-9) continue;
      const t = dot(e2, q) / a;
      if (t > 1e-6 && (best === null || t < best)) best = t;
    }
  }
  return best;
}
function centroidOf(P) { const c = [0, 0, 0]; for (const p of P.values()) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; } return mul(c, 1 / Math.max(1, P.size)); }

// ---------- ops (also used by direct edits) ----------
function findPoly(m, fid, where) {
  const i = m.polys.findIndex((p) => p.id === fid);
  if (i < 0) {
    const c = closest(String(fid), m.polys.map((p) => p.id));
    throw new Error(`${where}: no face "${fid}" in mass "${m.id}"${c ? ` (did you mean "${c}"?)` : ''}; give the face an id ({pts, id}) or use the ids the form reply lists`);
  }
  return i;
}
const polyNormal = (P, ids) => unit(newell(ids.map((id) => P.get(id))));
let opSeq = 0;
function freshId(P, base) { let id = base, k = 0; while (P.has(id)) id = `${base}_${++k}`; return id; }
/** Apply one op ({extrude|inset|subdivide|bevel|..}) to a mass in place. */
export function applyOp(m, P, op, where) {
  if (!op || typeof op !== 'object') throw new Error(`${where} must be an object, e.g. {extrude:"<face id>", d:0.05}`);
  if (op.extrude !== undefined) {
    const i = findPoly(m, op.extrude, where), f = m.polys[i], d = Number(op.d ?? op.distance);
    if (!Number.isFinite(d)) throw new Error(`${where}: extrude needs d (metres along the face normal; negative = into the mass)`);
    const n = polyNormal(P, f.ids), top = f.ids.map((id, k) => { const nid = freshId(P, `${f.id}_x${k}`); P.set(nid, add(P.get(id), mul(n, d))); return nid; });
    const sides = f.ids.map((a, k) => { const b = f.ids[(k + 1) % f.ids.length]; return { ids: [a, b, top[(k + 1) % top.length], top[k]], id: `${f.id}_s${k}`, mat: op.side_material ?? f.mat, group: f.group, shade: f.shade }; });
    m.polys.splice(i, 1, { ...f, ids: top }, ...sides);
    if (op.ridge !== false) m.ridges.push({ ids: [...f.ids, f.ids[0]], crease: 'hard', id: `${f.id}_rb` }, { ids: [...top, top[0]], crease: 'hard', id: `${f.id}_rt` });
    return m;
  }
  if (op.inset !== undefined) {
    const i = findPoly(m, op.inset, where), f = m.polys[i], w = Number(op.w ?? op.width), d = Number(op.d ?? 0);
    if (!(w > 0)) throw new Error(`${where}: inset needs w > 0 (metres in from the face edge)`);
    const Q = f.ids.map((id) => P.get(id)), n = polyNormal(P, f.ids), N = Q.length;
    const inner = f.ids.map((id, k) => {
      const a = Q[(k + N - 1) % N], b = Q[k], c = Q[(k + 1) % N];
      const e1 = unit(sub(b, a)), e2 = unit(sub(c, b));
      const in1 = unit(cross(n, e1)), in2 = unit(cross(n, e2));
      const bis = unit(add(in1, in2)), s = Math.max(0.2, dot(bis, in1));
      const nid = freshId(P, `${f.id}_i${k}`);
      P.set(nid, add(add(b, mul(bis, w / s)), mul(n, -d)));
      return nid;
    });
    const ring = f.ids.map((a, k) => ({ ids: [a, f.ids[(k + 1) % N], inner[(k + 1) % N], inner[k]], id: `${f.id}_w${k}`, mat: op.rim_material ?? f.mat, group: f.group, shade: f.shade }));
    m.polys.splice(i, 1, { ...f, ids: inner, mat: op.material ?? f.mat }, ...ring);
    if (op.ridge !== false) m.ridges.push({ ids: [...inner, inner[0]], crease: 'hard', id: `${f.id}_ri` });
    return m;
  }
  if (op.subdivide !== undefined || op.split !== undefined) {
    const fid = op.subdivide ?? op.split, i = findPoly(m, fid, where), f = m.polys[i];
    const a = f.ids.indexOf(op.from), b = f.ids.indexOf(op.to);
    if (a < 0 || b < 0 || a === b || (a + 1) % f.ids.length === b || (b + 1) % f.ids.length === a) throw new Error(`${where}: subdivide needs from / to = two corners of face "${fid}" that are not neighbours (corners: ${f.ids.join(', ')})`);
    const ring = (s, e) => { const o = []; for (let k = s; ; k = (k + 1) % f.ids.length) { o.push(f.ids[k]); if (k === e) break; } return o; };
    m.polys.splice(i, 1, { ...f, ids: ring(a, b), id: `${f.id}a` }, { ...f, ids: ring(b, a), id: `${f.id}b` });
    m.ridges.push({ ids: [op.from, op.to], crease: op.crease ?? 'hard', id: `${f.id}_rs` });
    return m;
  }
  if (op.bevel !== undefined) return bevelEdge(m, P, op, where);
  throw new Error(`${where}: unknown op ${JSON.stringify(Object.keys(op))}; ops are extrude {extrude:"<face>", d}, inset {inset:"<face>", w, d?}, subdivide {subdivide:"<face>", from, to}, bevel {bevel:["a","b"], w}`);
}
/** Chamfer the edge a-b between its two faces by w: each face loses a strip of width w, a new face fills the gap. */
function bevelEdge(m, P, op, where) {
  const e = op.bevel, w = Number(op.w ?? op.width);
  if (!Array.isArray(e) || e.length !== 2) throw new Error(`${where}: bevel must be ["a", "b"] (the two point ids of one edge)`);
  if (!(w > 0)) throw new Error(`${where}: bevel needs w > 0 (metres)`);
  const [a, b] = e;
  const fs = m.polys.map((p, i) => [p, i]).filter(([p]) => { const k = p.ids.indexOf(a); return k >= 0 && (p.ids[(k + 1) % p.ids.length] === b || p.ids[(k + p.ids.length - 1) % p.ids.length] === b); });
  if (fs.length !== 2) throw new Error(`${where}: edge ${a}-${b} must sit between exactly two faces (found ${fs.length})`);
  const A = P.get(a), B = P.get(b), dir = unit(sub(B, A));
  // new corner of face F at point v: along F's other edge at v when it leaves the a-b line, else in-plane perpendicular
  const moved = (F, v) => {
    const k = F.ids.indexOf(v), nb = [F.ids[(k + 1) % F.ids.length], F.ids[(k + F.ids.length - 1) % F.ids.length]].find((x) => x !== a && x !== b);
    const V = P.get(v);
    if (nb) {
      const t = sub(P.get(nb), V), perp = sub(t, mul(dir, dot(t, dir))), pl = len(perp);
      if (pl > 1e-9) return add(V, mul(t, Math.min(0.95, w / pl)));
    }
    const n = polyNormal(P, F.ids), inw = unit(cross(n, dir));
    const c = centroidOf(new Map(F.ids.map((id) => [id, P.get(id)])));
    return add(V, mul(dot(sub(c, V), inw) > 0 ? inw : mul(inw, -1), w));
  };
  const nid = {};
  fs.forEach(([F], s) => { for (const v of [a, b]) { const id = freshId(P, `${v}_b${s}_${opSeq++}`); P.set(id, moved(F, v)); nid[`${s}${v}`] = id; } });
  fs.forEach(([F, i], s) => { m.polys[i] = { ...F, ids: F.ids.map((x) => (x === a ? nid[`${s}${a}`] : x === b ? nid[`${s}${b}`] : x)) }; });
  // faces at the ends: a (or b) becomes the two new points, ordered to follow the faces they border
  for (const v of [a, b]) {
    for (let i = 0; i < m.polys.length; i++) {
      const p = m.polys[i];
      if (fs.some(([, j]) => j === i)) continue;
      const k = p.ids.indexOf(v);
      if (k < 0) continue;
      const prev = p.ids[(k + p.ids.length - 1) % p.ids.length];
      const f0has = fs[0][0].ids.includes(prev);
      const pair = f0has ? [nid[`0${v}`], nid[`1${v}`]] : [nid[`1${v}`], nid[`0${v}`]];
      m.polys[i] = { ...p, ids: [...p.ids.slice(0, k), ...pair, ...p.ids.slice(k + 1)] };
    }
  }
  m.polys.push({ ids: [nid[`0${a}`], nid[`0${b}`], nid[`1${b}`], nid[`1${a}`]], id: `${fs[0][0].id}_bv${opSeq++}`, mat: op.material ?? fs[0][0].mat, group: fs[0][0].group, shade: op.shade });
  m.ridges = m.ridges.map((r) => ({ ...r, ids: r.ids.filter((x) => x !== a && x !== b) })).filter((r) => r.ids.length >= 2);
  return m;
}

// ---------- mirror ----------
/** Mirror the polygons and ridges of a mass across x = 0 (twins made on demand); duplicates are dropped. */
export function mirrorMass(m, P, twin) {
  makeTwins(P, twin);
  // X5: a twin is looked for among the mass's own points first: another mass with a point at the mirrored spot (copies
  // that coincide, touching masses) must not lend its point, or the mirrored faces join the wrong mass (non-manifold)
  const own = new Map(), pk = (p) => `${Math.round(p[0] / MIRROR_TOL)},${Math.round(p[1] / MIRROR_TOL)},${Math.round(p[2] / MIRROR_TOL)}`;
  for (const p of m.polys) for (const id of p.ids) { const q = P.get(id); if (q && !own.has(pk(q))) own.set(pk(q), id); }
  // X5: a mass already authored on both sides (every +x point has its own -x partner within 3 % of the mass size) is
  // not mirrored again: its mirror would lie on its own -x faces (non-manifold, self-crossing)
  const ownIds = [...new Set(m.polys.flatMap((p) => p.ids))].filter((id) => P.get(id));
  const pos = ownIds.filter((id) => P.get(id)[0] > 0), neg = ownIds.filter((id) => P.get(id)[0] < 0);
  if (pos.length && neg.length >= pos.length) {
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const id of ownIds) { const q = P.get(id); lo = lo.map((v, k) => Math.min(v, q[k])); hi = hi.map((v, k) => Math.max(v, q[k])); }
    const tol = Math.max(WELD, 0.03 * Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]));
    let worst = 0;
    for (const id of pos) { const q = P.get(id); let d = Infinity; for (const n of neg) { const r = P.get(n); d = Math.min(d, Math.hypot(r[0] + q[0], r[1] - q[1], r[2] - q[2])); } worst = Math.max(worst, d); }
    if (worst <= tol) { if (worst > 1e-6) (twin.notes ??= []).push(`mass "${m.id}" is given on both sides of x = 0 already: not mirrored again (largest left / right mismatch ${Math.round(worst * 1e4) / 10} mm)`); return m; }
  }
  const twinOf = (id) => { const q = P.get(id); if (q && q[0] !== 0) { const h = own.get(pk([-q[0], q[1], q[2]])); if (h !== undefined) return h; } return twin.get(id) ?? id; };
  const key = (ids) => [...ids].sort().join('|');
  const seen = new Set(m.polys.map((p) => key(p.ids)));
  const out = [];
  for (const p of m.polys) {
    // X5: a face across the plane (points on both sides) is whole already: its mirror would lie on it
    if (p.ids.some((id) => P.get(id)?.[0] > WELD) && p.ids.some((id) => P.get(id)?.[0] < -WELD)) continue;
    const t = p.ids.map(twinOf);
    if (t.every((x, i) => x === p.ids[i])) continue;
    const k = key(t);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ ...p, ids: t.reverse(), id: `${p.id}_m` });
  }
  m.polys.push(...out);
  const rk = new Set(m.ridges.map((r) => key(r.ids)));
  for (const r of [...m.ridges]) {
    const t = r.ids.map(twinOf), k = key(t);
    if (rk.has(k)) continue;
    rk.add(k); m.ridges.push({ ...r, ids: t, id: `${r.id}_m` });
  }
  return m;
}

// ---------- topology: winding, edges, checks ----------
const ek = (a, b) => (a < b ? `${a}\u0001${b}` : `${b}\u0001${a}`);
/** Edge -> [{p (poly index), a, b (directed as in the poly)}]. */
function edgeMap(polys) {
  const E = new Map();
  polys.forEach((p, pi) => p.ids.forEach((a, k) => { const b = p.ids[(k + 1) % p.ids.length], key = ek(a, b); const L = E.get(key); const r = { p: pi, a, b }; if (L) L.push(r); else E.set(key, [r]); }));
  return E;
}
/**
 * Make the winding consistent across shared edges (flood fill), then outward per closed shell (signed volume).
 * Returns {flipped (faces turned), components, open, nonManifold}.
 */
export function orient(m, P) {
  const polys = m.polys, E = edgeMap(polys), n = polys.length;
  const nb = Array.from({ length: n }, () => []);
  for (const L of E.values()) if (L.length === 2) { nb[L[0].p].push([L[1].p, L[0].a === L[1].a]); nb[L[1].p].push([L[0].p, L[0].a === L[1].a]); }
  const flip = new Int8Array(n).fill(-1), comp = new Int32Array(n).fill(-1);
  let nc = 0, conflicts = 0;
  for (let s = 0; s < n; s++) {
    if (flip[s] >= 0) continue;
    flip[s] = 0; comp[s] = nc;
    const st = [s];
    while (st.length) {
      const i = st.pop();
      for (const [j, same] of nb[i]) {
        const want = same ? 1 - flip[i] : flip[i];
        if (flip[j] < 0) { flip[j] = want; comp[j] = nc; st.push(j); } else if (flip[j] !== want) conflicts++;
      }
    }
    nc++;
  }
  polys.forEach((p, i) => { if (flip[i]) p.ids.reverse(); });
  // outward: positive signed volume per component (open shells: majority facing away from the centroid)
  const vol = new Float64Array(nc), cen = centroidOf(P);
  polys.forEach((p, i) => {
    const Q = p.ids.map((id) => P.get(id));
    for (let k = 1; k + 1 < Q.length; k++) vol[comp[i]] += dot(Q[0], cross(Q[k], Q[k + 1]));
    void cen;
  });
  let turned = 0;
  polys.forEach((p, i) => { const f = flip[i] ^ (vol[comp[i]] < 0 ? 1 : 0); if (vol[comp[i]] < 0) p.ids.reverse(); if (f) turned++; });
  const E2 = edgeMap(polys), open = [], nonManifold = [];
  for (const [key, L] of E2) { if (L.length === 1) open.push(key.split('\u0001')); else if (L.length > 2) nonManifold.push(key.split('\u0001')); }
  return { flipped: turned, components: nc, open, nonManifold, conflicts: conflicts / 2 };
}

/** Triangles of a polygon (indices into ids): quads on the shorter diagonal, n-gons ear-clipped from ids[0]. */
export function triangulatePoly(Q) {
  const N = Q.length;
  if (N === 3) return [[0, 1, 2]];
  if (N === 4) return len(sub(Q[0], Q[2])) <= len(sub(Q[1], Q[3])) * (1 + 1e-9) ? [[0, 1, 2], [0, 2, 3]] : [[0, 1, 3], [1, 2, 3]];
  const n = unit(newell(Q)), ax = Math.abs(n[0]) > Math.abs(n[1]) ? (Math.abs(n[0]) > Math.abs(n[2]) ? 0 : 2) : Math.abs(n[1]) > Math.abs(n[2]) ? 1 : 2;
  const u = (ax + 1) % 3, v = (ax + 2) % 3, sg = n[ax] >= 0 ? 1 : -1;
  const p2 = Q.map((q) => [q[u], q[v] * sg]);
  const idx = Array.from({ length: N }, (_, i) => i), out = [];
  const cr = (a, b, c) => (p2[b][0] - p2[a][0]) * (p2[c][1] - p2[a][1]) - (p2[b][1] - p2[a][1]) * (p2[c][0] - p2[a][0]);
  let guard = 0;
  while (idx.length > 3 && guard++ < N * N) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length], b = idx[i], c = idx[(i + 1) % idx.length];
      if (cr(a, b, c) <= 1e-14) continue;
      let inside = false;
      for (const q of idx) {
        if (q === a || q === b || q === c) continue;
        if (cr(a, b, q) >= 0 && cr(b, c, q) >= 0 && cr(c, a, q) >= 0) { inside = true; break; }
      }
      if (inside) continue;
      out.push([a, b, c]); idx.splice(i, 1); cut = true; break;
    }
    if (!cut) break;
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  else for (let i = 1; i + 1 < idx.length; i++) out.push([idx[0], idx[i], idx[i + 1]]); // degenerate fallback: fan
  return out;
}

/** Segment p-q against triangle a,b,c (strict interior). */
function segTri(p, q, a, b, c) {
  const e1 = sub(b, a), e2 = sub(c, a), d = sub(q, p), h = cross(d, e2), det = dot(e1, h);
  if (Math.abs(det) < 1e-14) return false;
  const f = 1 / det, s = sub(p, a), u = f * dot(s, h);
  if (u <= 1e-7 || u >= 1 - 1e-7) return false;
  const qq = cross(s, e1), v = f * dot(d, qq);
  if (v <= 1e-7 || u + v >= 1 - 1e-7) return false;
  const t = f * dot(e2, qq);
  return t > 1e-7 && t < 1 - 1e-7;
}
/** Pairs of triangles (no shared point) that cross each other: [{a: face id, b: face id}], at most max. */
export function selfIntersections(tris, max = 12) {
  // tris: [{ids:[3], P:[3 pts], face}]
  if (!tris.length) return [];
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const t of tris) for (const p of t.P) for (let c = 0; c < 3; c++) { if (p[c] < mn[c]) mn[c] = p[c]; if (p[c] > mx[c]) mx[c] = p[c]; }
  const cell = Math.max(1e-6, Math.cbrt(((mx[0] - mn[0]) * (mx[1] - mn[1]) * (mx[2] - mn[2]) || 1e-9) / Math.max(1, tris.length)) * 1.5, Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / 128);
  const G = new Map(), out = [], seen = new Set();
  tris.forEach((t, i) => {
    const lo = [0, 1, 2].map((c) => Math.floor((Math.min(t.P[0][c], t.P[1][c], t.P[2][c]) - mn[c]) / cell));
    const hi = [0, 1, 2].map((c) => Math.floor((Math.max(t.P[0][c], t.P[1][c], t.P[2][c]) - mn[c]) / cell));
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) { const k = `${x},${y},${z}`; const L = G.get(k); if (L) L.push(i); else G.set(k, [i]); }
  });
  for (const L of G.values()) {
    for (let x = 0; x < L.length; x++) for (let y = x + 1; y < L.length; y++) {
      const i = L[x], j = L[y], A = tris[i], B = tris[j];
      if (A.ids.some((id) => B.ids.includes(id))) continue;
      const pk = i < j ? `${i},${j}` : `${j},${i}`;
      if (seen.has(pk)) continue;
      seen.add(pk);
      const hit = [0, 1, 2].some((k) => segTri(A.P[k], A.P[(k + 1) % 3], B.P[0], B.P[1], B.P[2])) || [0, 1, 2].some((k) => segTri(B.P[k], B.P[(k + 1) % 3], A.P[0], A.P[1], A.P[2]));
      if (hit) { out.push({ a: A.face, b: B.face }); if (out.length >= max) return out; }
    }
  }
  return out;
}

// ---------- thickness ----------
/** An open shell becomes a closed solid t metres thick (pushed against the face normals); the rim is closed. */
function thicken(m, P, t, open) {
  if (!open.length) return 0;
  const vn = new Map();
  for (const p of m.polys) { const n = newell(p.ids.map((id) => P.get(id))); for (const id of p.ids) vn.set(id, add(vn.get(id) ?? [0, 0, 0], n)); }
  const back = new Map();
  for (const [id, n] of vn) { const bid = freshId(P, `${id}_t`); P.set(bid, sub(P.get(id), mul(unit(n), t))); back.set(id, bid); }
  const inner = m.polys.map((p) => ({ ...p, ids: p.ids.map((id) => back.get(id)).reverse(), id: `${p.id}_t` }));
  const E = edgeMap(m.polys), rim = [];
  for (const L of E.values()) if (L.length === 1) { const { a, b, p } = L[0]; rim.push({ ids: [b, a, back.get(a), back.get(b)], id: `${m.id}.rim${rim.length}`, mat: m.polys[p].mat, group: m.polys[p].group }); }
  m.polys.push(...inner, ...rim);
  return rim.length;
}

// ---------- shading + mesh ----------
/** Which polygon edges are hard: ridges, flat faces, auto crease. -> function(edgeKey, pi, pj) */
function hardness(m, P, normals) {
  const ridge = new Map();
  for (const r of m.ridges) for (let k = 0; k + 1 < r.ids.length; k++) ridge.set(ek(r.ids[k], r.ids[k + 1]), r.crease);
  const cc = Math.cos((m.crease * Math.PI) / 180);
  return (key, pi, pj) => {
    const r = ridge.get(key);
    if (r === 'hard') return true;
    const si = m.polys[pi].shade ?? m.shade, sj = m.polys[pj].shade ?? m.shade;
    if (r === 'soft') return !!(m.polys[pi].shade === 'flat' || m.polys[pj].shade === 'flat');
    if (si === 'flat' || sj === 'flat') return true;
    if (si === 'auto' || sj === 'auto') return dot(normals[pi], normals[pj]) < cc;
    return false;
  };
}
/**
 * Triangles with custom normals for one oriented mass, into mesh (internal units k). texOf(mat) -> texture.
 * Returns the triangle list [{ids, P, face}] (metres) for the checks.
 */
function emitMass(m, P, mesh, texOf, k, tag) {
  const normals = m.polys.map((p) => unit(newell(p.ids.map((id) => P.get(id)))));
  const hard = hardness(m, P, normals), E = edgeMap(m.polys);
  // corner smoothing groups: union-find over (poly, corner)
  const base = []; let nCorner = 0;
  for (const p of m.polys) { base.push(nCorner); nCorner += p.ids.length; }
  const par = Int32Array.from({ length: nCorner }, (_, i) => i);
  const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  const cornerOf = (pi, id) => base[pi] + m.polys[pi].ids.indexOf(id);
  for (const [key, L] of E) {
    if (L.length !== 2) continue;
    const [x, y] = L;
    if (hard(key, x.p, y.p)) continue;
    for (const id of [x.a, x.b]) { const a = find(cornerOf(x.p, id)), b = find(cornerOf(y.p, id)); if (a !== b) par[a] = b; }
  }
  const gsum = new Map(), gsize = new Map();
  m.polys.forEach((p, pi) => p.ids.forEach((id, c) => {
    const Q = p.ids.map((q) => P.get(q)), a = Q[(c + Q.length - 1) % Q.length], b = Q[c], d = Q[(c + 1) % Q.length];
    const ang = Math.acos(Math.max(-1, Math.min(1, dot(unit(sub(a, b)), unit(sub(d, b))))));
    const r = find(base[pi] + c);
    gsum.set(r, add(gsum.get(r) ?? [0, 0, 0], mul(normals[pi], ang || 1e-6)));
    gsize.set(r, (gsize.get(r) ?? 0) + 1);
  }));
  const tris = [];
  m.polys.forEach((p, pi) => {
    const Q = p.ids.map((id) => P.get(id)), T = triangulatePoly(Q), tex = texOf(p.mat, p);
    // FM2: mesh may be a function of the face (one mesh per resolved material)
    const g = (typeof mesh === 'function' ? mesh(p) : mesh).group(tex), v0 = g.pos.length / 3, i0 = g.idx.length, n0 = normals[pi];
    const flat = (p.shade ?? m.shade) === 'flat';
    const UVs = uvFace(Q.map((q) => mul(q, k)), n0, tex);
    let vc = 0;
    for (const t of T) {
      const tn = unit(cross(sub(Q[t[1]], Q[t[0]]), sub(Q[t[2]], Q[t[0]])));
      if (len(tn) < 0.5) continue;
      for (const c of t) {
        const r = find(base[pi] + c), grouped = gsize.get(r) > 1;
        const nn = grouped ? unit(gsum.get(r)) : flat ? tn : n0;
        g.pos.push(Q[c][0] * k, Q[c][1] * k, Q[c][2] * k); g.nrm.push(nn[0], nn[1], nn[2]); g.uv.push(UVs[c][0], UVs[c][1]);
      }
      g.idx.push(v0 + vc, v0 + vc + 1, v0 + vc + 2); vc += 3;
      tris.push({ ids: t.map((c) => p.ids[c]), P: t.map((c) => Q[c]), face: p.id });
    }
    const ft = p.tone !== undefined ? toneOf(p.tone, `face "${p.id}" facet_tone`) : m.toneN;
    g.faces.push({ v: v0, vc, i: i0, ic: g.idx.length - i0, n: n0.slice(), mode: 0, nm: 'source', form: tag, form_face: p.id, ...(p.group ? { group: p.group } : {}), ...(ft ? { ftone: ft } : {}), ...(p.tstep !== undefined ? { tstep: p.tstep } : {}), ...(p.wkind ? { wkind: p.wkind } : {}) });   // INT7: wkind:'edge' = a designed edge band (sculpt crown) for wear
  });
  return tris;
}
/** Every unique edge of a mass (or only its ridges) as 6-sided tubes of radius r (metres). */
function wireMesh(m, P, r, tex, k, ridgesOnly, pick = null, sides = 6) {
  const out = new Mesh(), seen = new Set(), segs = [];
  const addSeg = (a, b) => { const key = ek(a, b); if (!seen.has(key)) { seen.add(key); segs.push([P.get(a), P.get(b)]); } };
  // FM2: pick = ridge ids (or indices) to frame; their mirror twins (<id>_m) come along
  const want = pick ? new Set(pick.flatMap((x) => (typeof x === 'number' ? [`${m.id}.r${x}`, `${m.id}.r${x}_m`] : [x, `${x}_m`]))) : null;
  if (want) { const ids = new Set(m.ridges.map((x) => x.id)); const miss = [...want].filter((x) => !/_m$/.test(x) && !ids.has(x)); if (miss.length) throw new Error(`form mass "${m.id}" frame ridges: no ridge ${miss.map((x) => `"${x}"`).join(', ')} (ridges: ${[...ids].filter((x) => !/_m$/.test(x)).slice(0, 12).join(', ')}); give ridges an id ({pts, id})`); }
  if (ridgesOnly) for (const rd of m.ridges) { if (want && !want.has(rd.id)) continue; for (let i = 0; i + 1 < rd.ids.length; i++) addSeg(rd.ids[i], rd.ids[i + 1]); }
  else for (const p of m.polys) p.ids.forEach((a, i) => addSeg(a, p.ids[(i + 1) % p.ids.length]));
  const S = sides;
  for (const [A, B] of segs) {
    const d = unit(sub(B, A));
    if (len(d) < 0.5) continue;
    const t1 = unit(cross(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), t2 = cross(d, t1);
    const ring = (C) => Array.from({ length: S }, (_, i) => { const a = (2 * Math.PI * i) / S; return add(C, add(mul(t1, Math.cos(a) * r), mul(t2, Math.sin(a) * r))); });
    const RA = ring(A), RB = ring(B);
    for (let i = 0; i < S; i++) {
      const j = (i + 1) % S, Q = [RA[i], RA[j], RB[j], RB[i]].map((q) => mul(q, k));
      const mid = mul(add(RA[i], RA[j]), 0.5), n = unit(sub(mid, A));
      const Nv = [RA[i], RA[j], RB[j], RB[i]].map((q, x) => unit(sub(q, x < 2 ? A : B)));
      const f = out.face(tex, Q, Nv, uvFace(Q, n, tex), n);
      f.nm = 'source';
    }
  }
  return { mesh: out, segments: segs.length };
}


/**
 * Build a whole form: {masses:[{id, polys, ridges, mesh, tris, report}], P, twin}. opts: {only (mass ids), extraPoints,
 * edits (fn(model) applied after ops, before mirror), checks (default true)}.
 */
export function buildForm(form0, opts = {}) {
  const form = expandUses(form0);   // FM2: sub-forms (defs + use, repeat) become plain masses
  const { P, twin, mirror } = formPoints(form, opts.extraPoints);
  // X10 item 9: rod masses (cables, hoses) are built from their points in formMesh, not as faces
  const rods = Array.isArray(form.masses) ? form.masses.filter((M) => M && M.rod !== undefined && M.faces === undefined).map((M) => ({ id: massIdOf(M.id ?? 'rod'), rod: normFormRod(M.rod, `form mass "${M.id}"`), material: M.rod.material ?? M.material, hidden: !!M.hidden, mirror: M.mirror })) : [];
  const list0 = Array.isArray(form.masses) ? form.masses.filter((M) => !(M && M.rod !== undefined && M.faces === undefined)) : null;
  const list = list0 ? list0 : form.faces || form.loft || form.fan || form.strip || form.grid ? [{ id: 'form', ...pick(form, ['faces', 'ridges', 'loft', 'fan', 'strip', 'grid', 'ops', 'detail', 'shade', 'crease', 'material', 'thickness', 'wire']) }] : [];
  // X2: a form with only points, cameras and picks (a camera fit, plane picks) is fine where the caller allows it
  if (!list.length && !rods.length && !opts.allowEmpty) throw new Error('form needs masses:[{id, faces:[[ids], ..]}] (or faces at the top level for one mass)');
  const ids = new Set();
  const masses = list.map((M, i) => {
    const m = massPolys(M, P, i);
    if (ids.has(m.id)) throw new Error(`form mass id "${m.id}" is used twice`);
    ids.add(m.id);
    return m;
  });
  if (opts.edits) opts.edits({ masses, P, twin });
  // twins made from a point follow it (edits may have moved the point)
  if (mirror && twin.made) for (const t of twin.made) { const s = twin.get(t), p = s && P.get(s); if (p && p[0] > 0) P.set(t, [-p[0], p[1], p[2]]); }
  for (const m of masses) if (mirror && m.mirror !== false) mirrorMass(m, P, twin);
  for (const m of masses) {
    if (!m.polys.length) throw new Error(`form mass "${m.id}" has no faces: add faces:[[ids], ..], a loft / fan / strip / grid or a box / prism / wedge / tub`);
    if (m.facet) m.faceted = facetMass(m, P, mirror && m.mirror !== false && m.facet.guides ? { ...m.facet, guides: [...m.facet.guides, ...m.facet.guides.map((G) => (Array.isArray(G) ? G.map((id) => twin.get(id) ?? id) : G)).filter((G, i) => Array.isArray(G) && G.some((id, k) => id !== m.facet.guides[i][k]))] } : m.facet, `form mass "${m.id}"`, (polys) => selfIntersections(polys.flatMap((p) => { const Q = p.ids.map((id) => P.get(id)); return triangulatePoly(Q).map((t) => ({ ids: t.map((c) => p.ids[c]), P: t.map((c) => Q[c]), face: p.id })); }), 200));
    if (m.trace) m.traced = applyTrace(m, P, m.trace, mirror && m.mirror !== false);   // X8: facets traced on the reference
    let o = orient(m, P);
    if (m.close && o.open.length) { m.capped = closeMass(m, P, edgeMap); o = orient(m, P); }
    let rim = 0;
    if (m.thickness !== undefined && m.thickness !== null) {
      const t = Number(m.thickness);
      if (!(t > 0)) throw new Error(`form mass "${m.id}" thickness must be > 0 metres`);
      rim = thicken(m, P, t, o.open);
      if (rim) Object.assign(o, orient(m, P), { thickened: rim });
    }
    m.topo = o;
  }
  for (const R of rods) for (const q of R.rod.pts) if (typeof q === 'string' && !P.has(q)) throw new Error(`form mass "${R.id}" rod: no point "${q}" (points: ${[...P.keys()].slice(0, 12).join(', ')}..)`);
  return { masses, P, twin, mirror, ...((form.bodies ?? form0.bodies) !== undefined ? { bodies: form.bodies ?? form0.bodies } : {}), ...(rods.length ? { rods } : {}), ...(form.use_warnings ? { use_warnings: form.use_warnings } : {}), ...(twin.notes && twin.notes.length ? { point_warnings: [...new Set(twin.notes)] } : {}) };
}
function pick(o, keys) { const r = {}; for (const kk of keys) if (o[kk] !== undefined) r[kk] = o[kk]; return r; }

/** Non-planar faces: max distance of a corner from the best plane, over tol metres. */
function nonPlanar(m, P, tol = 0.002) {
  const out = [];
  for (const p of m.polys) {
    if (p.ids.length < 4 || /_m$/.test(p.id)) continue;
    const Q = p.ids.map((id) => P.get(id)), n = unit(newell(Q)), c = mul(Q.reduce(add, [0, 0, 0]), 1 / Q.length);
    const dev = Math.max(...Q.map((q) => Math.abs(dot(sub(q, c), n))));
    if (dev > tol) out.push({ face: p.id, off_m: r4(dev) });
  }
  return out;
}

/** The structured check of one built mass (the form action's reply). */
export function massReport(m, P, tris, checks = true) {
  const o = m.topo, fix = [];
  const rep = { mass: m.id, faces: m.polys.length, triangles: tris.length, ridges: m.ridges.length };
  if (o.open.length) { rep.open_edges = o.open.length; rep.open_sample = o.open.slice(0, 6).map((e) => e.join('-')); fix.push(`close the open edges (${rep.open_sample.slice(0, 3).join(', ')}..): add faces over them, or thickness:<m> for a deliberate open shell`); }
  if (o.nonManifold.length) { rep.non_manifold = o.nonManifold.length; rep.non_manifold_sample = o.nonManifold.slice(0, 6).map((e) => e.join('-')); fix.push(`edges shared by 3+ faces (${rep.non_manifold_sample.slice(0, 3).join(', ')}): remove the duplicate face or split the mass in two`); }
  if (o.conflicts) { rep.winding_conflicts = o.conflicts; fix.push('some faces cannot agree on a side (a Moebius-like fold or a duplicated face): check the faces around the open / non-manifold edges'); }
  if (o.flipped) rep.flipped = o.flipped;
  if (checks) {
    const si = selfIntersections(tris);
    if (si.length) { rep.self_intersections = si.map((x) => `${x.a} x ${x.b}`); fix.push(`faces cross each other (${rep.self_intersections.slice(0, 2).join('; ')}): move the points of one face or split the mass`); }
    const np = nonPlanar(m, P);
    if (np.length) rep.non_planar = np.slice(0, 6);
  }
  if (fix.length) rep.fix = fix;
  rep.closed = !o.open.length && !o.nonManifold.length;
  return rep;
}

/**
 * Y3: one skin detail's triangle cost against its budget. -> null | {line, warn, refuse}
 * A detail on a flat face costs a few hundred triangles; thousands mean the skin bends under it or its outline runs
 * off the face (it is then rebuilt on a grid of step metres).
 */
function skinBudget(d, r, grew) {
  const cap = Number.isFinite(Number(d.max_tris)) && d.max_tris !== null ? Number(d.max_tris) : 20000;
  const name = typeof d.skin === 'string' ? d.skin : d.skin.view ?? d.skin.cam ?? 'region';
  const cause = /clipped to the skin/.test(r.note || '') ? `its outline runs off the face or over a gap, so it was rebuilt on a ${r.step} m grid` : `the skin bends under it, so it was split every ${r.step} m`;
  if (grew > cap) return { refuse: true, line: `${name}: ${d.op ?? 'cut'} LEFT OUT (+${grew} triangles, budget ${cap})`, warn: `${name}: left out, it would add ${grew} triangles (budget ${cap}): ${cause}. Fix: keep the outline inside one flat face (inset it), or give step:${Math.min(1, +(r.step * 4).toFixed(3))} (coarser), or max_tris:${Math.ceil(grew / 1000) * 1000} to accept the cost` };
  if (grew > Math.min(cap, 6000)) return { refuse: false, line: null, warn: `${name}: adds ${grew} triangles: ${cause}; a coarser step or an outline inside one flat face costs less` };
  return null;
}

// ---------- E: detail on a built mass ----------
function vertexNormals(m, P) {
  const vn = new Map();
  for (const p of m.polys) { const n = newell(p.ids.map((id) => P.get(id))); for (const id of p.ids) vn.set(id, add(vn.get(id) ?? [0, 0, 0], n)); }
  for (const [id, n] of vn) vn.set(id, unit(n));
  return vn;
}
/** A profile swept along a point chain: rings framed by the surface normal (up) and the chain tangent; capped. */
function sweepChain(Q, N, profile, tex, k) {
  const out = new Mesh(), R = [];
  for (let i = 0; i < Q.length; i++) {
    const a = Q[Math.max(0, i - 1)], b = Q[Math.min(Q.length - 1, i + 1)], t = unit(sub(b, a));
    let up = sub(N[i], mul(t, dot(N[i], t)));
    if (len(up) < 1e-6) up = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    up = unit(up);
    const side = cross(t, up);
    R.push(profile.map(([s, u]) => add(Q[i], add(mul(side, s), mul(up, u)))));
  }
  const n = profile.length;
  for (let i = 0; i + 1 < R.length; i++) {
    const mid = mul(add(Q[i], Q[i + 1]), 0.5);
    for (let j = 0; j < n; j++) {
      const j1 = (j + 1) % n, F = [R[i][j], R[i][j1], R[i + 1][j1], R[i + 1][j]];
      const c = mul(F.reduce(add, [0, 0, 0]), 0.25), nn = unit(sub(c, mid));
      const S = F.map((p) => mul(p, k)), f = out.face(tex, S, nn, uvFace(S, nn, tex), nn);
      f.nm = 'source'; f.hard = true;
    }
  }
  for (const [ring, dir] of [[R[0], sub(Q[0], Q[1])], [R[R.length - 1], sub(Q[Q.length - 1], Q[Q.length - 2])]]) {
    const nn = unit(dir), S = ring.map((p) => mul(p, k)), f = out.face(tex, S, nn, uvFace(S, nn, tex), nn);
    f.nm = 'source';
  }
  return out;
}
function chainOf(m, built, ids, where) {
  if (!Array.isArray(ids) || ids.length < 2) throw new Error(`${where} needs a chain of 2+ point ids`);
  for (const id of ids) if (!built.P.has(id)) throw new Error(`${where}: no point "${id}"`);
  const chains = [ids];
  if (built.mirror) { const t = ids.map((id) => built.twin.get(id) ?? id); if (t.some((x, i) => x !== ids[i])) chains.push(t); }
  return chains;
}
/** One mesh-level detail on mass m's mesh. -> the new mesh */
function massDetail(m, built, mesh, d, texOf, k) {
  const P = built.P, vn = vertexNormals(m, P), where = `mass "${m.id}" detail`;
  if (d.shell) {
    const want = new Set((Array.isArray(d.shell) ? d.shell : [d.shell]).flatMap((id) => [id, `${id}_m`]));
    const sel = m.polys.filter((p) => want.has(p.id) || (p.of !== undefined && want.has(p.of)));   // X5: a faceted face by its source id
    if (!sel.length) throw new Error(`${where} shell: none of ${JSON.stringify(d.shell)} is a face of "${m.id}"`);
    const gap = Number(d.gap ?? 0.01), t = Number(d.t ?? 0.02);
    const sn = new Map();
    for (const p of sel) { const n = newell(p.ids.map((id) => P.get(id))); for (const id of p.ids) sn.set(id, add(sn.get(id) ?? [0, 0, 0], n)); }
    const map = new Map();
    for (const [id, n] of sn) { const nid = `${m.id}_sh_${id}`; P.set(nid, add(P.get(id), mul(unit(n), gap + t))); map.set(id, nid); }
    const sm = { id: `${m.id}_shell`, polys: sel.map((p) => ({ ...p, ids: p.ids.map((id) => map.get(id)), id: `${p.id}_sh`, mat: d.material ?? p.mat })), ridges: [], shade: m.shade, crease: m.crease };
    const o = orient(sm, P);
    thicken(sm, P, t, o.open);
    orient(sm, P);
    const add2 = new Mesh();
    emitMass(sm, P, add2, texOf, k, sm.id);
    return mesh.add(add2);
  }
  const along = d.pipe ?? d.rail ?? d.groove;
  const chains = chainOf(m, built, along, `${where} ${d.pipe ? 'pipe' : d.rail ? 'rail' : 'groove'}`);
  let out = mesh;
  for (const [ci, ids] of chains.entries()) {
    const up = d.up ? (ci ? [-d.up[0], d.up[1], d.up[2]] : d.up) : [0, 1, 0];
    const Q = ids.map((id) => P.get(id)), N = ids.map((id) => vn.get(id) ?? up);   // X7: a trench rail stands on its floor (up)
    if (d.pipe) {
      const r = Number(d.r ?? 0.02), n = Math.max(3, Math.min(32, Math.round(Number(d.sides ?? 8)))), lift = Number(d.lift ?? r);
      const prof = Array.from({ length: n }, (_, i) => [Math.cos((2 * Math.PI * i) / n) * r, lift + Math.sin((2 * Math.PI * i) / n) * r]);
      out = out.add(sweepChain(Q, N, prof, texOf(d.material ?? 'trim'), k));
    } else if (d.rail) {
      const w = Number(d.w ?? 0.03), h = Number(d.h ?? 0.02), b = Number(d.bevel ?? Math.min(w, h) * 0.2);
      const prof = [[-w / 2, -0.002], [w / 2, -0.002], [w / 2, h - b], [w / 2 - b, h], [-w / 2 + b, h], [-w / 2, h - b]];
      out = out.add(sweepChain(Q, N, prof, texOf(d.material ?? 'trim'), k));
    } else {
      const w = Number(d.w ?? 0.01), dd = Number(d.d ?? 0.01);
      const prof = [[-w / 2, -dd], [w / 2, -dd], [w / 2, dd], [-w / 2, dd]];
      // extend the cutter a little past both ends so the channel runs out cleanly
      const Q2 = [add(Q[0], mul(unit(sub(Q[0], Q[1])), w)), ...Q, add(Q[Q.length - 1], mul(unit(sub(Q[Q.length - 1], Q[Q.length - 2])), w))];
      const cutter = sweepChain(Q2, [N[0], ...N, N[N.length - 1]], prof, texOf(d.material ?? 'dark'), k);
      out = robustBoolean('subtract', out, cutter).mesh;
    }
  }
  return out;
}

/** Y3: a 2D polygon clipped to the rectangle |x| <= hw, |y| <= hh (Sutherland-Hodgman). */
function clipToRect(poly, hw, hh) {
  let P = poly;
  for (const [ax, sg, lim] of [[0, 1, hw], [0, -1, hw], [1, 1, hh], [1, -1, hh]]) {
    const out = [], inside = (p) => p[ax] * sg <= lim + 1e-12;
    for (let i = 0; i < P.length; i++) {
      const a = P[i], b = P[(i + 1) % P.length], ia = inside(a), ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) { const t = (lim * sg - a[ax]) / (b[ax] - a[ax]); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    P = out;
    if (P.length < 3) return [];
  }
  return P;
}

/**
 * One decal on a named face (and on its mirror twin unless mirror:false): {face, text?:[{s, box?, font?, color?, size?}] |
 * "TEXT", shapes?, screen?, size?:[w,h] m (default 80 % of the face), offset?:[right, up] m, up?:[x,y,z], px?, glow?, lift?,
 * clip?:false (Y3: the decal is cut to its face by default)}.
 * -> meshes (internal units).
 */
function faceDecal(m, built, d, k, where) {
  if (!d || typeof d.face !== 'string') throw new Error(`${where} needs face:"<face id>" (the form reply lists ids)`);
  const al = /^(.*)\.(\d+)$/.exec(d.face);
  const twinIds = d.mirror === false ? [] : [`${d.face}_m`, ...(al ? [`${al[1]}_m.${al[2]}`] : [])];
  const groups = [], seenG = new Set();
  for (const id of [d.face, ...twinIds]) { const L = polysById(m, id); const key = L.map((p) => p.id).join('|'); if (L.length && !seenG.has(key)) { seenG.add(key); groups.push(L); } }
  if (!groups.length) { const c = closest(d.face, [...m.polys.map((p) => p.id), ...new Set(m.polys.filter((p) => p.of).map((p) => p.of))]); throw new Error(`${where}: no face "${d.face}" in mass "${m.id}"${c ? ` (did you mean "${c}"?)` : ''}`); }
  const out = [];
  for (const L of groups) {
    // X5: a faceted face as a group: the decal is laid on the source face's plane, lifted clear of its highest facet
    const f = L.length === 1 && !(L[0].of !== undefined && L[0].of === d.face) ? L[0] : { ids: L[0].ofIds ?? L[0].ids };
    const Q = f.ids.map((id) => built.P.get(id)), c = mul(Q.reduce(add, [0, 0, 0]), 1 / Q.length);
    let n = unit(newell(Q));
    if (f !== L[0]) { const g = L.reduce((s, p) => add(s, newell(p.ids.map((id) => built.P.get(id)))), [0, 0, 0]); if (dot(g, n) < 0) n = mul(n, -1); }   // the facets are oriented, the source loop may not be
    let rise = 0;
    if (L.length > 1 || L[0].ofIds) for (const p of L) for (const id of p.ids) rise = Math.max(rise, dot(sub(built.P.get(id), c), n));
    const B = decalBasis(n, d.up);
    let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    for (const q of Q) { const s = sub(q, c), x = dot(s, B.r), y = dot(s, B.u); lo = [Math.min(lo[0], x), Math.min(lo[1], y)]; hi = [Math.max(hi[0], x), Math.max(hi[1], y)]; }
    const size = Array.isArray(d.size) ? d.size.map(Number) : [(hi[0] - lo[0]) * 0.8, (hi[1] - lo[1]) * 0.8];
    if (!size.every((x) => x > 0)) throw new Error(`${where}: size must be [w, h] > 0 metres`);
    // X4: marks (metres, the decal's own frame: origin at its centre, u to the reader's right, v up) and style:"stepped" + cell
    const stepped = d.style === 'stepped', mk = [...(Array.isArray(d.marks) ? d.marks : [])];
    if (d.marks !== undefined && !Array.isArray(d.marks)) throw new Error(`${where}: marks must be a list (art_help {topic:"3d", section:"cloth"})`);
    if (stepped && typeof d.text === 'string' && d.text) mk.push({ text: d.text, at: [0, 0], h: Math.min(size[1] * 0.8, VFONTS.includes(d.font) ? (size[0] * 0.92) / Math.max(0.3, vfontWidth(d.text, d)) : ((size[0] * 0.92) / Math.max(1, d.text.length * 6 - 1)) * 7), font: VFONTS.includes(d.font) ? d.font : d.font === 'stencil' ? 'stencil' : 'block', weight: d.weight, tracking: d.tracking, slant: d.slant, color: d.color ?? '#f0eee6' });
    const ms = mk.length ? marksToShapes(mk, [-size[0] / 2, -size[1] / 2, size[0] / 2, size[1] / 2], { style: d.style, cell: d.cell, color: d.color ?? '#f0eee6', origin: [-size[0] / 2, -size[1] / 2] }, `${where}.marks`).shapes : [];
    const text = stepped && typeof d.text === 'string' ? [] : typeof d.text === 'string' ? [{ s: d.text, box: [0.04, 0.1, 0.96, 0.9], font: d.font ?? 'block', color: d.color ?? '#f0eee6' }] : d.text;
    const px = d.px ?? [Math.max(32, Math.min(2048, Math.round(size[0] * 1500))), Math.max(16, Math.min(2048, Math.round(size[1] * 1500)))];
    const q = bpDecal({ size: size.map((x) => x * k), px, shapes: [...(d.shapes ?? []), ...ms], text, screen: d.screen, glow: d.glow, read_from: n, up: B.u });
    const off = Array.isArray(d.offset) ? d.offset : [0, 0], lift = Number(d.lift ?? 0.0006) + rise;
    const at = add(add(add(c, mul(B.r, (hi[0] + lo[0]) / 2 + off[0])), mul(B.u, (hi[1] + lo[1]) / 2 + off[1])), mul(n, lift));
    // Y3 item 6: the decal is clipped to its face (or the named face group); clip:false keeps the whole rectangle
    let dm = q;
    const g0 = q.groups.size === 1 ? [...q.groups.values()][0] : null;
    if (d.clip !== false && g0 && g0.pos.length === 12) {
      const V = [0, 1, 2, 3].map((i) => [g0.pos[i * 3] / k, g0.pos[i * 3 + 1] / k, g0.pos[i * 3 + 2] / k]);
      const ex = sub(V[1], V[0]), ey = sub(V[3], V[0]), w = len(ex), h = len(ey), r2 = mul(ex, 1 / w), u2 = mul(ey, 1 / h);
      const cD = add(add(c, mul(B.r, (hi[0] + lo[0]) / 2 + off[0])), mul(B.u, (hi[1] + lo[1]) / 2 + off[1]));
      const to2 = (X) => { const v = sub(X, cD); return [dot(v, r2), dot(v, u2)]; };
      const pieces = [];
      let area = 0;
      for (const p of f === L[0] ? [f] : L) {
        const X = p.ids.map((id) => built.P.get(id));
        for (const t of triangulatePoly(X)) {
          const poly = clipToRect(t.map((i) => to2(X[i])), w / 2, h / 2);
          let a2 = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; a2 += a[0] * b[1] - b[0] * a[1]; }
          if (poly.length >= 3 && Math.abs(a2) > 1e-12) { pieces.push(a2 < 0 ? poly.reverse() : poly); area += Math.abs(a2) / 2; }
        }
      }
      if (area < w * h * (1 - 1e-6)) {
        dm = new Mesh();
        for (const poly of pieces) {
          const P3 = poly.map(([x, y]) => add(add(V[0], mul(ex, (x + w / 2) / w)), mul(ey, (y + h / 2) / h)).map((v) => v * k));
          const fc = dm.face(g0.tex, P3, poly.map(() => n), poly.map(([x, y]) => [(x + w / 2) / w, 1 - (y + h / 2) / h]), n, 0);
          fc.hard = true;
        }
        dm.cut = 1 - area / (w * h);
      }
    }
    for (const g of dm.groups.values()) for (let i = 0; i < g.pos.length; i += 3) { g.pos[i] += at[0] * k; g.pos[i + 1] += at[1] * k; g.pos[i + 2] += at[2] * k; }
    out.push(dm);
  }
  return out;
}
const DEFAULT_FORM = { mirror: 'x', points: { nose: [0, 0.1, 0.5], top: [0, 0.25, -0.1], tail_t: [0, 0.2, -0.5], bot: [0, 0, -0.1], tail_b: [0, 0, -0.5], cheek_l: [0.2, 0.12, 0], hip_l: [0.24, 0.12, -0.5] },
  masses: [{ id: 'form', faces: [['nose', 'cheek_l', 'top'], ['top', 'cheek_l', 'hip_l', 'tail_t'], ['nose', 'bot', 'cheek_l'], ['bot', 'tail_b', 'hip_l', 'cheek_l'], ['tail_t', 'hip_l', 'tail_b']], ridges: [['nose', 'cheek_l', 'hip_l']] }] };
/** X5: the faces an id names: the face itself, every facet of a faceted face ("<face id>"), or one facet ("<face id>.<n>"). */
export function polysById(m, id) {
  const one = m.polys.find((p) => p.id === id);
  if (one) return [one];
  const L = m.polys.filter((p) => p.of === id);
  if (L.length) return L;
  const a = /^(.*)\.(\d+)$/.exec(id);
  const K = a ? m.polys.filter((p) => p.of === a[1] && p.k === Number(a[2])) : [];
  if (K.length || typeof id !== 'string') return K;
  // Y3: face ids keep the case they were written in; a reference in another case finds the one face it can mean
  const lc = id.toLowerCase(), same = [...new Set(m.polys.flatMap((p) => [p.id, p.of]).filter((x) => typeof x === 'string' && x !== id && x.toLowerCase() === lc))];
  return same.length === 1 ? polysById(m, same[0]) : [];
}
/** Y3: one face by id: the exact id, else the one face whose id differs only in case. */
export function faceOf(polys, id) {
  const f = polys.find((p) => p.id === id);
  if (f || typeof id !== 'string') return f;
  const L = polys.filter((p) => typeof p.id === 'string' && p.id.toLowerCase() === id.toLowerCase());
  return L.length === 1 ? L[0] : undefined;
}
/** The form part: {type:"form", form?|blueprint?, mass?:"<id>"|[ids], materials?, checks?}. */
export function formPart(a, ctx) {
  // with no form (and no blueprint) a small faceted wedge, like build_hull's default
  const form = a.form ?? (a.blueprint && typeof a.blueprint === 'object' ? a.blueprint.form ?? (a.mass === undefined ? DEFAULT_FORM : undefined) : a.blueprint === undefined ? DEFAULT_FORM : undefined);
  if (!form) throw new Error('form part needs form:{points, masses} or a model blueprint with a form (art_model form {name, form:{..}} stores it)');
  const only = a.mass === undefined ? null : new Set((Array.isArray(a.mass) ? a.mass : [a.mass]).map(massIdOf));
  // points solved from picks (the form action stores them in form.solved) and the stored direct edits replay here
  const built = buildForm(form, { allowEmpty: a.mass === undefined, extraPoints: form.solved ? new Map(Object.entries(form.solved)) : null, edits: Array.isArray(form.edits) && form.edits.length ? (F) => form.edits.forEach((e, j) => applyEdit(F, e, `form.edits[${j}]`)) : null });
  return formMesh(built, a, ctx, only);
}
/** X5: the wear each form mass really carries in the last full build (mass id | surface labels -> audit); the form reply reads it. */
export const WEAR_AUDIT = new Map();
/** Mesh of a built form (booleans and wires applied); notes carry the short report. */
export function formMesh(built, a, ctx, only = null) {
  const k = UNITS_PER_METRE, bp = a.blueprint && typeof a.blueprint === 'object' ? a.blueprint : null;
  // FM2 A: every face's material resolves like a blueprint part's (library, wear, glass, emissive); ctx.surface:false = colours only
  const resolve = formSurface(a, bp), finish = ctx.surface !== false;
  const texOf = (mat) => ctx.tex(resolve(mat).fields.color);
  /** Finished mesh of geometry built by fn(meshOf, texOf) with material resolution per face (or one material). */
  const surfaced = (m, fn, fixed) => {
    const subs = new Map(), used = new Map();
    const pickS = (mat, p) => { const S = resolve(fixed !== undefined ? fixed : mat, { wear: (p && p.wear) ?? m.wear, emissive: m.emissive }); used.set(S.label, S); return S; };
    const meshOf = (p) => { const S = pickS(p.mat, p); let e = subs.get(S.key); if (!e) subs.set(S.key, (e = { mesh: new Mesh(), S })); return e.mesh; };
    const tex2 = (mat, p) => ctx.tex(pickS(mat, p).fields.color);
    const r = fn(meshOf, tex2);
    const mesh = finish ? finishSurface(subs, ctx) : [...subs.values()].reduce((acc, e) => acc.add(e.mesh), new Mesh());
    return { mesh, r, used };
  };
  const finishOne = (mesh, mat, m) => {
    const S = resolve(mat, { wear: m.wear, emissive: m.emissive });
    if (!finish) return mesh;
    // the geometry was built with the plain colour texture: one sub-mesh of that material
    return finishSurface(new Map([[S.key, { mesh, S }]]), ctx);
  };
  const meshes = new Map(), reports = [], surfaceOf = new Map();
  for (const m of built.masses) {
    if (only && !only.has(m.id) && !built.masses.some((x) => x.boolean && x.boolean.with === m.id && only.has(x.id))) continue;
    if (m.facet_tone !== undefined) m.toneN = toneOf(m.facet_tone, `form mass "${m.id}" facet_tone`);
    const s = surfaced(m, (meshOf, tex2) => emitMass(m, built.P, meshOf, tex2, k, m.id)), tris = s.r;
    meshes.set(m.id, s.mesh);
    surfaceOf.set(m.id, s.used);
    const rep = massReport(m, built.P, tris, a.checks !== false && tris.length <= 20000);
    rep.surface = [...s.used.keys()];
    const notes = [...s.used.values()].map((S) => S.note).filter(Boolean);
    if (s.mesh.wearAudit) { rep.wear_drawn = s.mesh.wearAudit.line; notes.push(...s.mesh.wearAudit.warnings); WEAR_AUDIT.set(`${m.id}|${rep.surface.join('|')}`, s.mesh.wearAudit); }
    if (notes.length) rep.surface_warnings = [...new Set(notes)];
    if (m.faceted) rep.faceted = m.faceted;
    if (m.trench_fixed) rep.trench_fixed = m.trench_fixed;
    if (m.traced) rep.traced = m.traced;
    if (m.notes && m.notes.length) rep.notes = m.notes.slice(0, 6);
    if (m.extruded) rep.extruded = m.extruded.slice(0, 6);
    if (m.sculpted) rep.sculpted = m.sculpted;
    if (m.capped) rep.capped_loops = m.capped;
    reports.push(rep);
    m.tris = tris;
  }
  // E: mesh-level detail: shell (offset face set with a gap), pipe / rail along point chains, groove (cut channel)
  let detailN = 0;
  // X10: what detail each mass really built, by kind (the reply shows it without a render)
  const repOf = new Map(reports.map((r) => [r.mass, r]));
  const built1 = (id, kind, n = 1) => { const r = repOf.get(id); if (r) { r.detail = r.detail || {}; r.detail[kind] = (r.detail[kind] || 0) + n; } };
  for (const m of built.masses) {
    if (!meshes.has(m.id) || !(m.detail && m.detail.length)) continue;
    for (let d of m.detail) {
      built1(m.id, ['groove', 'rail', 'pipe', 'shell', 'frame', 'recess', 'trench', 'vent', 'slats'].find((x) => d[x] !== undefined) ?? 'other');
      // FM2: shell / pipe / rail geometry takes its material's full surface; a groove cuts the finished mass
      if (d.skin !== undefined) {
        // X7: hull skin detail (recess, vent slats, glazing, plates, grooves) on a face by id or a drawn region
        const L = typeof d.skin === 'string' ? polysById(m, d.skin) : m.polys;
        const wd = `form mass "${m.id}" detail skin`;
        if (!L.length) { const c = closest(String(d.skin), [...m.polys.map((p) => p.id), ...new Set(m.polys.filter((p) => p.of).map((p) => p.of))]); throw new Error(`${wd}: no face "${d.skin}" in mass "${m.id}"${c ? ` (did you mean "${c}"?)` : ''}`); }
        // Y3: a face named in another case is echoed (and built) under its stored id
        const d0 = d, sid = typeof d.skin === "string" && !L.some((p) => p.id === d.skin || p.of === d.skin) && !/.d+$/.test(d.skin) ? L[0].of ?? L[0].id : d.skin;
        if (sid !== d0.skin) d = { ...d0, skin: sid };
        const r = formSkinDetail(m, built, meshes.get(m.id), d, L, k, texOf, wd);
        // Y3: the triangle budget of one detail (max_tris, default 20000): over it the detail is left out, with the cause
        const was = meshes.get(m.id), grew = r.mesh.triangles - was.triangles + r.adds.reduce((n, e) => n + e.mesh.triangles, 0) + (r.glass ? r.glass.triangles : 0);
        const over = skinBudget(d, r, grew);
        if (over) { const rep = reports.find((x) => x.mass === m.id); if (rep) { if (over.line) rep.skin = [...(rep.skin ?? []), over.line]; rep.skin_warnings = [...(rep.skin_warnings ?? []), over.warn]; } if (over.refuse) { detailN++; continue; } }
        let mm = r.mesh;
        for (const e of r.adds) mm = mm.add(finishOne(e.mesh, e.mat, m));
        if (r.glass) mm = mm.add(finishOne(r.glass, (d.glaze && d.glaze.material) ?? 'glass', { ...m, wear: null }));
        meshes.set(m.id, mm);
        const rep = reports.find((x) => x.mass === m.id);
        if (rep) { rep.skin = [...(rep.skin ?? []), `${typeof d.skin === 'string' ? d.skin : d.skin.view ?? d.skin.cam}: ${d.op ?? 'cut'} placed ${r.placed} of ${r.frames}${grew > 2000 ? ` (+${grew} triangles)` : ''}`]; if (r.missed.length || r.note) rep.skin_warnings = [...(rep.skin_warnings ?? []), ...r.missed, ...(r.note ? [r.note] : [])]; }
      } else if (d.groove) meshes.set(m.id, massDetail(m, built, meshes.get(m.id), d, texOf, k));
      else meshes.set(m.id, meshes.get(m.id).add(finishOne(massDetail(m, built, new Mesh(), d, texOf, k), d.material ?? (d.shell ? m.material : 'trim'), m)));
      detailN++;
    }
  }
  // booleans between masses: {op, with:"<mass id>"} (the other mass is consumed when it is hidden)
  for (const m of built.masses) {
    if (!m.boolean || !meshes.has(m.id)) continue;
    const b = m.boolean, other = meshes.get(b.with);
    if (!other) throw new Error(`form mass "${m.id}" boolean.with must name another mass (got ${JSON.stringify(b.with)}; masses: ${built.masses.map((x) => x.id).join(', ')})`);
    if (!['subtract', 'union', 'intersect'].includes(b.op ?? 'subtract')) throw new Error(`form mass "${m.id}" boolean.op must be subtract, union or intersect`);
    meshes.set(m.id, robustBoolean(b.op ?? 'subtract', meshes.get(m.id), other).mesh);
  }
  // Y5: bodies = masses joined into one closed solid (form.bodies / mass.join; src/model/formjoin.js)
  const joinedBodies = joinFormBodies(built, meshes, k, (id) => { const m = built.masses.find((x) => x.id === id); return !m || (only ? !only.has(id) : m.hidden); }, (c) => texOf(typeof c === 'string' && c[0] === '#' ? { color: c } : c));
  for (const B of joinedBodies) for (const id of B.masses) { const r = repOf.get(id); if (r) r.body = B.id; }
  const out = new Mesh();
  let wires = 0;
  for (const m of built.masses) {
    if (!meshes.has(m.id) || (only ? !only.has(m.id) : m.hidden)) continue; // hidden: a cutter, or a mass placed by a room item / a part naming it
    const wireOnly = m.wire && typeof m.wire === 'object' && m.wire.only;
    if (!wireOnly) out.add(meshes.get(m.id));
    if (m.wire !== undefined && m.wire !== null && m.wire !== false) {
      const wr = typeof m.wire === 'object' ? m.wire : { r: m.wire };
      const r = Number(wr.r ?? 0.01);
      if (!(r > 0)) throw new Error(`form mass "${m.id}" wire must be a tube radius in metres (or {r, ridges?:true|[ridge ids], material?})`);
      const wmat = wr.material ?? 'emissive', pick = Array.isArray(wr.ridges) ? wr.ridges : wr.only_ridges ?? null;
      const w = wireMesh(m, built.P, r, texOf(wmat), k, !!wr.ridges, pick, wr.square ? 4 : 6);
      out.add(finishOne(w.mesh, wmat, { ...m, wear: null, emissive: null })); wires += w.segments;
      if (w.segments) built1(m.id, 'wire_tubes', w.segments);
    }
  }
  // FM2 D: decals on named faces (lettering, glyph stamps, screen graphics), read from outside
  let decalN = 0;
  for (const m of built.masses) {
    if (!m.decals || !meshes.has(m.id) || (only ? !only.has(m.id) : m.hidden)) continue;
    if (!Array.isArray(m.decals)) throw new Error(`form mass "${m.id}" decals must be a list [{face, text?, shapes?, screen?, size?, up?}]`);
    m.decals.forEach((d, i) => { for (const q of faceDecal(m, built, d, k, `form mass "${m.id}" decals[${i}]`)) { out.add(q); decalN++; built1(m.id, 'decals'); if (q.cut > 0.005) { const r = repOf.get(m.id); if (r) r.decals_clipped = [...(r.decals_clipped ?? []), `decals[${i}] on ${d.face}: ${q.cut >= 0.9995 ? 'all of it is' : `${Math.round(q.cut * 100)} % is`} outside the face and cut off (size / offset fit it; clip:false keeps the whole rectangle)`].slice(0, 6); } } });
  }
  // X10 item 9: rods / cables / hoses between form points (a twin on the other side when the form is mirrored)
  for (const R of built.rods || []) {
    if (only ? !only.has(R.id) : R.hidden) continue;
    const mat = R.material ?? 'trim', twins = [R.rod];
    if (built.mirror && R.mirror !== false) { const tw = { ...R.rod, pts: R.rod.pts.map((q) => (typeof q === 'string' ? built.twin.get(q) ?? q : [-q[0], q[1], q[2]])) }; if (JSON.stringify(tw.pts.map((q) => (typeof q === 'string' ? built.P.get(q) : q))) !== JSON.stringify(R.rod.pts.map((q) => (typeof q === 'string' ? built.P.get(q) : q)))) twins.push(tw); }
    let tris = 0, segs = 0;
    for (const N of twins) {
      const r = rodMeshes(N, built.P, k, texOf(mat), R.id);
      for (const q of r.meshes) { const f = finishOne(q, mat, { wear: null, emissive: null }); out.add(f); tris += q.triangles; }
      segs += r.segments;
    }
    reports.push({ mass: R.id, rod: true, wires: R.rod.wires * twins.length, segments: segs, triangles: tris, closed: true, surface: [String(typeof mat === 'string' ? mat : 'material')] });
  }
  out.tagFaces({});
  const bad = reports.filter((r) => r.fix);
  out.notes = [`form: ${reports.map((r) => `${r.mass} ${r.faces} faces / ${r.triangles} tris${r.closed ? '' : ' (OPEN)'}`).join(', ')}${wires ? `; ${wires} wire tubes` : ''}${detailN ? `; ${detailN} details` : ''}${decalN ? `; ${decalN} decals` : ''}${bad.length ? `; fix: ${bad.flatMap((r) => r.fix).slice(0, 2).join(' | ')}` : ''}`];
  if (joinedBodies.length) { out.formBodies = joinedBodies; out.notes.push(...joinedBodies.map((B) => `body ${B.id}: ${B.masses.length} masses are one solid, ${B.triangles} triangles, closed ${B.closed}, self-intersections ${B.self_intersections}, ${B.chamfered_edges} chamfered edges, ${B.fillets} fillets${B.notes ? `; ${B.notes.join('; ')}` : ''}`)); }
  out.formReport = reports;
  return out;
}
