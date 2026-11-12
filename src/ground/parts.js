// Ground and water part types for art_model (package E3): paving, deck, planter_bed, pool, channel, fountain.
// They share the outline of an E2 platform (shape / r / w / d / inner / arc / points / corner_radius, or a path
// + w for a strip) so a paving, a deck or a pool takes the outline of the platform it lies on. Every builder
// returns one Mesh of closed, outward-wound solids in a few role colours; the water is its own material
// (glTF extras.water; a basin's water carries its depth in the _WATER vertex attribute); lengths arrive in
// internal units (32 per metre in both styles, style.js converts metres).
import { Mesh } from '../model/mesh.js';
import { genTex } from '../structures.js';
import { parseColor, toHex } from '../color.js';
import { area2, pointInPoly } from '../poly2d.js';
import { bevelFmt } from '../model/bevel.js';
import { check, edgesOf, er, partPath, platformRegion } from '../arch/parts.js';
import { m3, num, numL, count, oneOf, arcSegs, arcPts, pathLength, layeredSolid, lathe, bbox2, centroid2, walkRects, finish, inRegion, UPM } from '../arch/geom.js';
import { stream, curtain, insets, bandSolid, rimSolid, slab, stripBox, clipSeg, clipOut, waterSlab, stripLoop, planAt, planLen, colliderRows, chamBand, plateSides, toneRings, toneStripes, stripeCutPts, capUp, isConvex, pairOf, selfGap, clipConvex, prism } from './geom.js';
import { contrast, deriveTone, shadeHex, luminance, MIN_CONTRAST } from './roles.js';
import { mT } from '../model/math.js';
import { curTexelScale } from '../model/style.js';
import { fineTex, fineSize, settsPerTile, FINE_SETT_M, FINE_AREA_M2 } from './fine.js';

const U = UPM;
const D2R = Math.PI / 180;
/** Default role colours (neutral, bright); a project style fills the same options from its roles. */
export const GROUND_COLORS = { color: '#e6e3dc', band: '#9aa8b0', line: '#8b949b', accent: '#2a9d98', wood: '#b98f63', soil: '#4a3a30', water: '#2fa9bd', floor: '#4f8f9c' };

// ---------- shared ----------
const hexOf = (c) => { try { return toHex(parseColor(c).slice(0, 3).map((x) => Math.round(x))); } catch { return null; } };
/** A colour shaded by a factor (< 1 darker, > 1 lighter); anything that is not a plain colour stays as it is. */
const shade = (c, f) => { try { return toHex(parseColor(c).slice(0, 3).map((x) => Math.max(0, Math.min(255, Math.round(x * f))))); } catch { return c; } };
/** The soil of a bed: the same plain-colour plant material E4 uses (plant_soil_<hex>), so a bed's soil is never a floor. */
function soilTex(ctx, color) {
  const h = hexOf(color) || GROUND_COLORS.soil, c = parseColor(h);
  return genTex(ctx, `plant_soil_${h.slice(1)}`, 1, 1, (d) => { d.set([c[0], c[1], c[2], 255]); }, { plant: 'soil' });
}
/** Water: a see-through material of its own (glTF extras.water). depth: its faces carry the depth factor in UV v (-> _WATER). */
export function waterTex(ctx, color, opacity, depth) {
  const base = ctx.tex(color), cache = ctx.matCache || (ctx.matCache = new Map());
  const key = `${base.key}|water:${opacity}:${depth ? 'd' : 'f'}`;
  if (!cache.has(key)) cache.set(key, { ...base, key, name: `water_${(hexOf(color) || 'c').replace('#', '')}${depth ? '' : '_flat'}`, imageKey: base.imageKey ?? base.key, material: { opacity, glass: false, double_sided: false, blend: true, water: depth ? 'depth' : true } });
  return cache.get(key);
}
const TOO_MANY = new Error('too many elements');
/** Build with a coarser grain until the mesh fits the triangle budget; says so in notes. */
function fit(build, v0, budget, notes, what, type) {
  let v = v0;
  for (let i = 0; i < 10; i++) {
    let m;
    try { m = build(v); } catch (e) { if (e !== TOO_MANY) throw e; v *= 1.5; continue; }
    if (m.triangles <= budget) {
      if (v > v0 * 1.001) notes.push(`${what} widened from ${fmt(v0)} to ${fmt(v)} to stay within ${budget} triangles`);
      return { m, v };
    }
    v *= Math.max(1.12, Math.sqrt(m.triangles / budget));
  }
  throw new Error(`${type}: this area needs more than ${budget} triangles at any ${what}. Fix: a smaller outline or a larger ${what}`);
}
const fmt = (v) => bevelFmt(v);
// ---------- outline ----------
/** The size options each outline shape reads; any other size option given is a note (it does nothing). */
const SIZE_USED = { circle: ['r'], oval: ['r', 'w', 'd'], rounded_rect: ['w', 'd', 'corner_radius'], ring: ['r', 'inner'], arc: ['r', 'inner', 'arc'], custom: ['corner_radius'] };
const SIZE_HINT = { r: ' (r sizes a circle, an oval, a ring or an arc; a rounded_rect takes w and d, corner_radius rounds it)', w: ' (w sizes a rounded_rect or an oval)', d: ' (d sizes a rounded_rect or an oval)', inner: ' (inner belongs to shape "ring" or "arc")', arc: ' (arc belongs to shape "arc")', corner_radius: ' (corner_radius rounds a rounded_rect or a custom outline)' };
/**
 * The plan region of a part: a platform outline (shape ...), or a strip along a path. -> {loops, shape, ring?, pts?, w?, yOff?, notes}.
 * Without shape or points: r alone is a circle (as on a platform), w and / or d a rounded rectangle, nothing the part's default
 * rectangle; a size option the outline does not read is a note.
 */
function regionOf(a, type, dflt, stripW) {
  if (a.path !== undefined) {
    if (a.shape !== undefined || a.points !== undefined) throw new Error(`${type}: give path + w (a strip) or an outline (shape / points), not both`);
    const P = partPath(a, type, null), notes = [];
    if (P.closed) throw new Error(`${type}: a closed path has no ends to strip along. Fix: shape:"ring" with r and inner for a ring, or an open path`);
    const ys = P.pts.map((p) => p[1]), span = Math.max(...ys) - Math.min(...ys);
    if (span > 0.03 * U) throw new Error(`${type}: the path climbs ${fmt(span)}, and a ${type} strip is level. Fix: ramp_path for a sloped walk, or give the path points one height (a bridge between two levels is a level ${type} at the height of its path)`);
    const pts = P.pts.map((p) => [p[0], p[2]]), w = numL(a.w, stripW, 'w', { gt: 0 }), loop = stripLoop(pts, w);
    if (!loop) throw new Error(`${type}: the strip folds over itself (the path turns tighter than ${fmt(w / 2)}). Fix: a narrower w, a smoother path or fewer points`);
    const gap = selfGap(pts);
    if (gap < w * 0.98) notes.push(`the strip overlaps itself where the path doubles back (the legs are ${fmt(gap)} apart, w is ${fmt(w)}): the two layers z-fight. Fix: a narrower w or a path whose legs are at least w apart`);
    return { shape: 'path', loops: [loop], pts, w, yOff: (Math.max(...ys) + Math.min(...ys)) / 2, notes };
  }
  let b = a;
  if (a.shape === undefined && a.points === undefined) b = a.r !== undefined && a.w === undefined && a.d === undefined ? { ...a, shape: 'circle' } : { ...dflt, ...a, shape: dflt.shape };
  const reg = platformRegion(b), used = SIZE_USED[reg.shape] || [], notes = [...reg.notes];
  for (const k of ['r', 'w', 'd', 'inner', 'arc', 'corner_radius']) if (a[k] !== undefined && !used.includes(k)) notes.push(`${k} does nothing on a ${reg.shape} outline${SIZE_HINT[k] || ''}`);
  return { ...reg, notes };
}
const OUTLINE = { shape: 'rounded_rect', w: 8 * U, d: 5 * U };
const areaOf = (loops) => loops.reduce((s, L, k) => s + (k === 0 ? 1 : -1) * Math.abs(area2(L)), 0);
const sizeOf = (loops) => { const b = bbox2(loops[0]); return [m3(b.w), m3(b.d)]; };
const hash = (i, j) => { let h = (Math.imul(i + 1013, 73856093) ^ Math.imul(j + 7919, 19349663)) >>> 0; h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0; return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };
/** Triangle budget of a surface part: grows with its area (16 per m2 on top of 2400), at most 36000. */
const budgetFor = (loops, base = 2400, per = 16, cap = 36000) => Math.round(Math.min(cap, base + (per * Math.max(0, areaOf(loops))) / (U * U)));
/** Raise a built mesh (and its markers) by y: a path at one height other than 0. */
const lift = (m, y) => { if (!y) return; m.transform(mT(0, y, 0)); for (const k of m.markers || []) k.pos = [k.pos[0], k.pos[1] + y, k.pos[2]]; };

// ---------- pattern frame ----------
/** A frame that maps (s, t) onto the plan: an affine frame about the centre (angle deg) or a path frame (s along, t across). */
function frameOf(reg, angle) {
  const base = reg.loops;
  if (reg.shape === 'path') {
    const pts = reg.pts, cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const nAt = (i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1; return [-dz / l, dx / l]; };
    const map = (s, t) => { const { p, t: tg } = planAt(pts, s); return [p[0] - tg[1] * t, p[1] + tg[0] * t]; };
    return { path: true, s0: 0, s1: cum[cum.length - 1], t0: -reg.w / 2, t1: reg.w / 2, sAt: cum, map, at: (i, t) => { const n = nAt(i); return [pts[i][0] + n[0] * t, pts[i][1] + n[1] * t]; }, c: centroid2(base[0]) };
  }
  const c = centroid2(base[0]), R = Math.max(...base[0].map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]))) + 1e-3, th = angle * D2R, u = [Math.cos(th), Math.sin(th)], v = [-Math.sin(th), Math.cos(th)];
  const map = (s, t) => [c[0] + u[0] * s + v[0] * t, c[1] + u[1] * s + v[1] * t];
  return { path: false, s0: -R, s1: R, t0: -R, t1: R, sAt: [-R, R], map, at: (i, t) => map(i ? R : -R, t), c, R, u, v };
}
/** Lattice positions in (a0, a1): step apart, shifted by off steps; centred on 0, or fitted between the ends on a path. */
function lat(a0, a1, step, off, fitted) {
  let st = step;
  if (fitted) st = (a1 - a0) / Math.max(1, Math.round((a1 - a0) / step));
  const first = fitted ? a0 + off * st : off * st, k0 = Math.ceil((a0 - first) / st + 1e-9), out = [];
  for (let x = first + k0 * st; x < a1 - 1e-6; x += st) out.push(x);
  return out;
}
/** Joint segments [{a, b, h}] (plan points; h 0 = long lines, 1 = cross joints) of a pattern in a frame. */
function jointSegs(fr, pattern, cell, cap) {
  const out = [], push = (a, b, h) => { out.push({ a, b, h }); if (out.length > cap) throw TOO_MANY; };
  const along = (t) => { for (let i = 0; i + 1 < fr.sAt.length; i++) push(fr.at(i, t), fr.at(i + 1, t), 0); };
  const sp = (off, step) => lat(fr.s0, fr.s1, step, off, fr.path);
  if (pattern === 'grid') {
    for (const t of lat(fr.t0, fr.t1, cell, 0, false)) along(t);
    for (const s of sp(0, cell)) push(fr.map(s, fr.t0), fr.map(s, fr.t1), 1);
  } else if (pattern === 'rungs') {
    for (const s of sp(0, cell)) push(fr.map(s, fr.t0), fr.map(s, fr.t1), 1);
  } else if (pattern === 'runs' || pattern === 'herringbone') {
    const herring = pattern === 'herringbone', rowH = herring ? cell / 3 : cell / 2, ts = lat(fr.t0, fr.t1, rowH, 0.5, false), T = [fr.t0, ...ts, fr.t1];
    for (const t of ts) along(t);
    for (let i = 0; i + 1 < T.length; i++) {
      if (T[i + 1] - T[i] < 0.02 * U) continue;
      if (herring) { sp(0.25 * (i & 1), cell / 2).forEach((s, k) => { const d = (k & 1 ? -1 : 1) * rowH; push(fr.map(s, T[i]), fr.map(s + d, T[i + 1]), 1); }); }
      else for (const s of sp(0.5 * (i & 1), cell)) push(fr.map(s, T[i]), fr.map(s, T[i + 1]), 1);
    }
  }
  return out;
}

// ---------- paving ----------
const PAVE_PATTERNS = ['fan', 'grid', 'runs', 'herringbone', 'rings', 'radial', 'rungs', 'none'];
/** Height of every pattern strip (border, bands, accent line, joints) above the surface: one height, strips never overlap. */
const PAT = 0.006 * U;
/** The second tone of a field is this far (a few percent) from the first; tint:0 = one tone. */
const TINT = 0.09;
/**
 * paving {outline (as platform) | path + w, pattern?, pitch?:1.2, joint?:0.03, angle?, border?:0.3, inset?, bands?, accent_line?,
 * slab?, slab_t?, tint?, walkable?, color?, color2?, band?, line?, accent?}
 *
 * A thin chamfered plate (slab) over the surface carries the field in two tones (alternate rings or rows, a few percent apart);
 * the border, the bands, the accent line and the joints are flat strips all at one height above it. Joints never run through a band.
 * The triangle budget grows with the area; the pitch widens (with a note) only past it. The pattern materials are marked (glTF
 * extras.pave) so a runtime can give them a polygon offset (packages/three applyPaving): no flicker at distance.
 */
export function paving(a, ctx) {
  const optNotes = check(a, 'paving'), notes = [...optNotes];
  const reg = regionOf(a, 'paving', OUTLINE, 2.4 * U), base = reg.loops, path = reg.shape === 'path';
  notes.push(...reg.notes);
  const roundy = ['circle', 'oval', 'ring', 'arc'].includes(reg.shape);
  const pattern = oneOf(a.pattern, path ? 'runs' : roundy ? 'fan' : 'grid', PAVE_PATTERNS, 'pattern');
  if (path && (pattern === 'radial' || pattern === 'fan')) throw new Error(`paving: pattern "${pattern}" fans out from a centre, so it needs an outline (shape), not a path. Fix: pattern "runs", "herringbone", "rungs" or "rings" on a path`);
  const slabOn = a.slab === undefined ? true : !!a.slab, walkSlab = a.slab === undefined ? path : !!a.slab;
  const slabT = numL(a.slab_t, (path ? 0.12 : 0.02) * U, 'slab_t', { gt: 0 });
  // an outline's plate sits on the surface (0 .. slab_t), a path's is sunk into the ground (its top at 0)
  const T0 = slabOn && !path ? slabT : 0, yPlate = slabOn && path ? -slabT : 0;
  const cell0 = numL(a.pitch, 1.2 * U, 'pitch', { min: 0.15 * U }), joint = Math.min(numL(a.joint, 0.03 * U, 'joint', { gt: 0 }), cell0 / 3);
  let border = numL(a.border, 0.3 * U, 'border', { min: 0 }), inset = numL(a.inset, slabOn ? 0.08 * U : 0.25 * U, 'inset', { min: 0 });
  const IN = insets(base), angle = num(a.angle, 0, 'angle'), tint = num(a.tint, TINT, 'tint', { min: 0, max: 0.3 });
  let accentLine = a.accent_line !== false && border > 0.1 * U;
  // default edge widths shrink to fit a small outline (given ones are an error below)
  const need = () => inset + border + (accentLine ? 0.25 * U : 0.1 * U);
  if (need() > 0.9 * IN.mi && (a.inset === undefined || a.border === undefined)) {
    const k = Math.max(0.2, (0.9 * IN.mi - (accentLine ? 0.25 : 0.1) * U) / Math.max(1e-9, inset + border));
    if (k < 1) {
      if (a.inset === undefined) inset *= k;
      if (a.border === undefined) border *= k;
      notes.push(`inset / border: the defaults shrink to ${fmt(inset)} / ${fmt(border)} to fit this small outline`);
    }
    if (need() > 0.9 * IN.mi && a.accent_line === undefined) { accentLine = false; notes.push('accent_line: dropped, this outline is too small for it'); }
  }
  // an outline too small for even the shrunk defaults: a plain slab (nothing given by the caller is overridden)
  let tiny = false;
  if (need() > 0.9 * IN.mi && a.inset === undefined && a.border === undefined && a.bands === undefined) { tiny = true; border = 0; inset = 0; notes.push('this outline is too small for a border and joints: a plain slab'); }
  if (!tiny && need() > 0.9 * IN.mi) throw new Error(`paving: ${fmt(IN.mi)} from the edge to the middle is too little for an inset of ${fmt(inset)} and a border of ${fmt(border)}. Fix: border:0, a smaller inset, or a larger outline`);
  // where the border and the accent line lie, and where the field starts
  let o = inset;
  const zone = [], bandsAsked = [];
  if (!tiny) {
    if (border > 0) {
      zone.push([o, o + border, 'band']); o += border;
      if (accentLine) { zone.push([o + 0.08 * U, o + 0.115 * U, 'accent']); o += 0.115 * U; }
      o += 0.1 * U;
    } else o += 0.05 * U;
  }
  const f0 = o;
  if (a.bands !== undefined) {
    if (!Array.isArray(a.bands)) throw new Error('bands must be [[from, width], ..] (metres in from the edge)');
    a.bands.forEach((b, i) => { if (!Array.isArray(b) || b.length < 2 || !(Number(b[1]) > 0) || !(Number(b[0]) >= 0)) throw new Error(`bands[${i}] must be [from, width] (from >= 0, width > 0)`); bandsAsked.push([Number(b[0]), Number(b[0]) + Number(b[1])]); });
  }
  // bands never overlap the border or each other (two materials on one plane flicker): the free part of the later one is kept
  const taken = zone.length ? [[inset, f0]] : [], pb = [];
  for (const [from, to] of bandsAsked.sort((x, y) => x[0] - y[0])) {
    let f = from, t = to, cut = false;
    for (const [x0, x1] of taken) if (f < x1 - 1e-6 && t > x0 + 1e-6) { cut = true; if (f >= x0) f = x1; else t = Math.min(t, x0); }
    if (cut) notes.push(`bands: [${fmt(from)}, ${fmt(to - from)}] overlaps the border or another band${t - f > 0.02 * U ? `, so it is trimmed to [${fmt(f)}, ${fmt(t - f)}]` : ' and is dropped'}`);
    if (t - f <= 0.02 * U) continue;
    if (t >= 0.9 * IN.mi) { notes.push(`bands: [${fmt(f)}, ${fmt(t - f)}] does not fit this outline (it ends ${fmt(IN.mi)} from the middle)`); continue; }
    taken.push([f, t]); pb.push({ from: f, to: t });
  }
  // colours: the field, its second tone, the band and the lines (a default that would vanish against the field takes a derived tone)
  const fieldC = a.color ?? GROUND_COLORS.color, fh = hexOf(fieldC);
  const pick = (v, d) => (v !== undefined ? v : fh && contrast(d, fh) < MIN_CONTRAST ? deriveTone(fh) : d);
  const toneB = a.color2 ?? (fh && tint > 0 ? shadeHex(fh, luminance(fh) > 0.2 ? 1 - tint : 1 + tint * 2) : null);
  // the fine pattern (setts in a tiling texture on the plate): on by default for a large plate (60 m2), fine:<m> / true asks for it, fine:false is off. The decision never depends on the texel density: the
  // same model has the same materials at every density, only the texture's resolution follows it (fineSize)
  const tpm = curTexelScale() * U, fineAsked = a.fine !== undefined && a.fine !== false && a.fine !== 0;
  let fineSett = null;
  if (a.fine === undefined || a.fine === true || a.fine === false || a.fine === 0 || typeof a.fine === 'number') {
    const want = a.fine === undefined ? areaOf(base) / (U * U) >= FINE_AREA_M2 : fineAsked;
    if (want && slabOn && !tiny && fh) fineSett = typeof a.fine === 'number' ? numL(a.fine, FINE_SETT_M * U, 'fine', { min: 0.08 * U, max: 1.5 * U }) : FINE_SETT_M * U;
    else if (fineAsked) notes.push(`fine: ${!slabOn ? 'slab:false has no plate to carry it' : tiny ? 'this outline is too small for a pattern' : !fh ? 'the field colour is a texture, not a colour' : 'nothing to draw'}`);
  } else throw new Error('fine must be a sett size (a length), true or false');
  const fineOf = (c) => {
    if (!fineSett || !hexOf(c)) return ctx.tex(c);
    const px = fineSize(tpm), tile = px / tpm, n = settsPerTile(fineSett / U, tile);   // tile: metres per texture tile (world UV: texels per metre = tpm)
    return fineTex(ctx, hexOf(c), n, 0.012 / (tile / n), px);   // 12 mm joints between setts
  };
  const T = { field: paveTex(ctx, fineOf(fieldC), 1), band: paveTex(ctx, ctx.tex(pick(a.band, GROUND_COLORS.band))), line: paveTex(ctx, ctx.tex(pick(a.line, GROUND_COLORS.line))), accent: paveTex(ctx, ctx.tex(a.accent ?? GROUND_COLORS.accent)) };
  const yb = slabOn ? T0 - 0.001 * U : -0.004 * U, yt = T0 + PAT, ch = 0.002 * U, cPlate = Math.min(0.005 * U, slabT * 0.3);
  const budget = budgetFor(base), toned = slabOn && !tiny && pattern !== 'none' && toneB && tint > 0;
  const bandRegions = pb.flatMap((b) => base.map((_, k) => pairOf(IN.at(b.from), IN.at(b.to), k)));
  const inBand = (q0, q1) => pb.some((b) => q0 < b.to + 1e-6 && q1 > b.from - 1e-6);
  let joints = 0, toneKind = 'none';
  const build = (cell) => {
    const m = new Mesh();
    joints = 0; toneKind = 'none';
    const field = IN.at(f0), fieldOk = !tiny && pattern !== 'none' && field.ok && f0 <= 0.92 * IN.mi;
    const polar = pattern === 'rings' || pattern === 'fan', stripes = toneStripesOf(pattern, path, reg, angle, cell);
    // the plate and its top: one tone, or alternate rings / rows
    if (slabOn) {
      const T2 = toned && fieldOk ? paveTex(ctx, fineOf(toneB), 1) : null;
      const striped = T2 && stripes && !polar && base.length === 1 && isConvex(base[0]);
      const top = plateSides(m, IN, base, yPlate, T0, cPlate, T.field, striped ? stripeCutPts(stripes.c, stripes.n, stripes.cuts) : null);
      if (!top) slab(m, T.field, base, yPlate, T0, T.field);
      else {
        let done = false;
        if (T2 && polar) {
          // ring i of the field (from f0 inwards) is bounded by the joint rings; even rings the field tone, odd rings the second
          const offs = [cPlate, f0];
          for (let k = 1, q = f0 + cell; q + joint < 0.92 * IN.mi; k++, q = f0 + k * cell) offs.push(q + joint / 2);
          const tx = offs.map((_, i) => (i === 0 || !((i - 1) & 1) ? T.field : T2));
          done = toneRings(m, IN, T0, offs, tx);
          if (done) toneKind = 'rings';
        } else if (T2 && stripes && top.length === 1 && isConvex(top[0])) {
          toneStripes(m, top[0], T0, stripes.c, stripes.n, stripes.cuts, (k) => (k & 1 ? T2 : T.field));
          done = true; toneKind = 'rows';
        }
        if (!done) capUp(m, T.field, top, T0);
      }
    }
    for (const [o0, o1, what] of zone) chamBand(m, IN, base, o0, o1, yb, yt, what === 'band' ? T.band : T.accent, ch);
    for (const b of pb) chamBand(m, IN, base, b.from, b.to, yb, yt, T.band, ch);
    if (!fieldOk) return m;
    const FL = field.loops, L = T.line, guard = () => { if (joints * 22 > budget * 1.15) throw TOO_MANY; };
    if (pattern === 'rings' || pattern === 'fan') {
      for (let k = 1, q = f0 + cell; q + joint < 0.92 * IN.mi; k++, q = f0 + k * cell) { if (!inBand(q, q + joint) && chamBand(m, IN, base, q, q + joint, yb, yt, L, ch)) { joints += 8; guard(); } }
    }
    const cutBands = (pieces) => (bandRegions.length ? clipOut(pieces, bandRegions, 0.1 * U) : pieces);
    if (pattern === 'radial' || pattern === 'fan') {
      const fr = frameOf(reg, 0), c = reg.ring ? [0, 0] : fr.c, R = Math.max(...base[0].map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]))), r0 = reg.ring && reg.ring.inner > 0 ? reg.ring.inner : 0.18 * R;
      const n = Math.max(6, Math.min(240, Math.round((2 * Math.PI * ((r0 + R) / 2)) / cell)));
      for (let k = 0; k < n; k++) {
        const th = (2 * Math.PI * k) / n, d = [Math.cos(th), Math.sin(th)];
        for (const [p, q] of cutBands(clipSeg([c[0] + d[0] * r0, c[1] + d[1] * r0], [c[0] + d[0] * (R + 0.5 * U), c[1] + d[1] * (R + 0.5 * U)], FL, 0.12 * U))) { if (stripBox(m, L, p, q, joint, yb, yt, ch)) { joints++; guard(); } }
      }
    }
    if (['grid', 'runs', 'herringbone', 'rungs'].includes(pattern)) {
      for (const sg of jointSegs(frameOf(reg, angle), pattern, cell, 12000)) for (const [p, q] of cutBands(clipSeg(sg.a, sg.b, FL, 0.1 * U))) { if (stripBox(m, L, p, q, joint, yb, yt, ch)) { joints++; guard(); } }
    }
    return m;
  };
  // a heavy outline (a ring with an accent line and bands) can cost the whole budget before any joint: drop the accent line, then the bands, and say so
  let fitted;
  for (let step = 0; ; step++) {
    try { fitted = fit(build, cell0, budget, notes, 'pitch', 'paving'); break; } catch (e) {
      if (step >= 2 || !/triangles at any pitch/.test(e.message)) throw e;
      if (step === 0 && zone.some((z) => z[2] === 'accent')) { zone.splice(zone.findIndex((z) => z[2] === 'accent'), 1); notes.push(`accent_line: dropped to stay within ${budget} triangles`); }
      if (step === 1 && pb.length) { pb.length = 0; bandRegions.length = 0; notes.push(`bands: dropped to stay within ${budget} triangles`); }
    }
  }
  const { m, v: cell } = fitted;
  if (walkSlab && a.walkable !== false) m.markers = walkRects(base, T0, { margin: 0.25 * U, room: 'plaza' });
  m.bodyStats = { kind: 'paving', shape: reg.shape, size_m: sizeOf(base), area_m2: Math.round((areaOf(base) / (U * U)) * 100) / 100, pattern, pitch_m: m3(cell), joint_m: m3(joint), border_m: m3(border), joints, slab: slabOn, tones: toneKind, field_from_edge_m: m3(f0), walk_areas: (m.markers || []).length, budget, triangles: m.triangles };
  lift(m, reg.yOff);
  if (notes.length) m.notes = [...new Set(notes)];
  return finish(m);
}
/** Tone stripes of a non-polar pattern on a plate: {c, n (unit axis), cuts} or null (a path, herringbone, radial, none). */
function toneStripesOf(pattern, path, reg, angle, cell) {
  if (path || !['grid', 'runs', 'rungs'].includes(pattern)) return null;
  const fr = frameOf(reg, angle);
  if (pattern === 'rungs') return { c: fr.c, n: fr.u, cuts: lat(fr.s0, fr.s1, cell, 0, false) };
  return { c: fr.c, n: fr.v, cuts: lat(fr.t0, fr.t1, pattern === 'runs' ? cell / 2 : cell, pattern === 'runs' ? 0.5 : 0, false) };
}
/** The material of a paving slab (level 1) or a pattern strip (level 2), marked (glTF extras.pave) so a runtime can give it a polygon offset. */
function paveTex(ctx, tex, level = 2) {
  const cache = ctx.matCache || (ctx.matCache = new Map()), key = `${tex.key}|pave${level}`;
  if (!cache.has(key)) cache.set(key, { ...tex, key, name: `${tex.name || 'pave'}_pave${level === 1 ? '_slab' : ''}`, imageKey: tex.imageKey ?? tex.key, material: { ...(tex.material || {}), pave: level } });
  return cache.get(key);
}

// ---------- deck ----------
/**
 * deck {outline (as platform) | path + w, dir?:0 | follow | across | along, plank_w?:0.18, gap?:0.012, board_len?:3.6, border?:0.2,
 * inset?, plank_h?:0.04, slab?, slab_t?, walkable?, color?, color2?, dark?}
 *
 * The boards lie on the surface (or on a plate: slab:true, the default on a path, where the gaps show its colour); the border is a raised frame. Every board is cut to the outline
 * (a plank end is never a square cut across a curve), so no wedge of plate shows at a rounded corner, and the boards of a ring or an arc
 * follow it. The triangle budget grows with the area: a larger deck gets longer boards, then wider ones (with a note); a deck never
 * fails for its size.
 */
export function deck(a, ctx) {
  const optNotes = check(a, 'deck'), notes = [...optNotes];
  const reg = regionOf(a, 'deck', OUTLINE, 2.2 * U), base = reg.loops, path = reg.shape === 'path';
  notes.push(...reg.notes);
  const ringy = reg.shape === 'ring' || reg.shape === 'arc';
  let dirMode, angle = 0;
  if (path) dirMode = oneOf(a.dir, 'across', ['across', 'along'], 'dir');
  else if (a.dir === 'follow') dirMode = 'follow';
  else if (a.dir === 'across' || a.dir === 'along') throw new Error('deck: dir "across" / "along" is for a path (boards across or along it); an outline takes dir in degrees or "follow"');
  else if (a.dir === undefined && ringy) dirMode = 'follow';   // the boards of a ring or an arc follow it
  else { dirMode = 'angle'; angle = num(a.dir, 0, 'dir'); }
  let slabOn = a.slab === undefined ? path : !!a.slab;
  const walkSlab = slabOn;
  const pw0 = numL(a.plank_w, 0.18 * U, 'plank_w', { min: 0.05 * U }), gap = numL(a.gap, 0.012 * U, 'gap', { min: 0 }), boardLen0 = numL(a.board_len, 3.6 * U, 'board_len', { min: 0 });
  if (boardLen0 > 0 && boardLen0 < 0.6 * U) throw new Error(`board_len must be 0 (boards run the whole length) or at least ${fmt(0.6 * U)} (got ${fmt(boardLen0)})`);
  let border = numL(a.border, 0.2 * U, 'border', { min: 0 }), inset = numL(a.inset, 0.1 * U, 'inset', { min: 0 });
  const ph = numL(a.plank_h, 0.04 * U, 'plank_h', { gt: 0 }), slabT = numL(a.slab_t, (path ? 0.25 : 0.012) * U, 'slab_t', { gt: 0 });
  // an outline's plate sits on the surface (0 .. slab_t), a path's is sunk into the ground (its top at 0)
  let T0 = slabOn && !path ? slabT : 0;
  const yPlate = slabOn && path ? -slabT : 0;
  const wood =a.color ?? GROUND_COLORS.wood, wood2 = a.color2 ?? shade(wood, 0.92);
  const T = { a: ctx.tex(wood), b: ctx.tex(wood2), border: ctx.tex(a.dark ?? shade(wood, 0.8)), sub: ctx.tex(a.dark ?? shade(wood, 0.55)) };
  const IN = insets(base);
  if (inset + border + 0.1 * U > 0.9 * IN.mi && (a.inset === undefined || a.border === undefined)) {
    const k = Math.max(0.2, (0.9 * IN.mi - 0.1 * U) / Math.max(1e-9, inset + border));
    if (k < 1) {
      if (a.inset === undefined) inset *= k;
      if (a.border === undefined) border *= k;
      notes.push(`inset / border: the defaults shrink to ${fmt(inset)} / ${fmt(border)} to fit this small outline`);
    }
  }
  let tinyDeck = false;
  if (inset + border + 0.1 * U > 0.9 * IN.mi && a.inset === undefined && a.border === undefined) { tinyDeck = true; inset = 0; border = 0; notes.push('this outline is too small for planks: a plain frame'); }
  if (tinyDeck && !slabOn) { slabOn = true; T0 = slabT; }   // nothing else would be left: the plate is the deck
  if (!tinyDeck && inset + border + 0.1 * U > 0.9 * IN.mi) throw new Error(`deck: ${fmt(IN.mi)} from the edge to the middle is too little for an inset of ${fmt(inset)} and a border of ${fmt(border)}. Fix: border:0, a smaller inset, or a larger outline`);
  const yb = slabOn ? T0 - 0.001 * U : -0.004 * U, ch = Math.min(0.012 * U, ph * 0.3), cPlate = Math.min(0.004 * U, slabT * 0.3);
  const f0 = inset + (border > 0 ? border : 0), fieldIn = f0 - 0.0005 * U;   // the boards reach just under the border's inner edge
  const budget = budgetFor(base, 4500, 14, 40000), area = Math.max(1, areaOf(base)), bb = bbox2(base[0]), ext = Math.max(bb.w, bb.d);
  const tris = (pw, bl) => {   // rough triangle estimate of the boards (a rectangular board costs about 26)
    if (dirMode === 'follow') return (Math.max(0, IN.mi - f0) / (pw + gap)) * base.reduce((s, L) => s + L.length, 0) * 8;
    const rows = ext / (pw + gap);
    return 28 * (bl > 0 ? area / ((pw + gap) * bl) + rows : rows);
  };
  let pw = pw0, bl = boardLen0;
  if (!tinyDeck) {
    if (tris(pw, bl) > budget && bl > 0) { bl = 0; notes.push(`board_len: the boards run the whole length (0) to stay within ${budget} triangles on this ${fmt(Math.sqrt(area))} wide deck`); }
    for (let i = 0; i < 40 && tris(pw, bl) > budget; i++) pw *= 1.15;
    if (pw > pw0 * 1.001) notes.push(`plank_w widened from ${fmt(pw0)} to ${fmt(pw)} to stay within ${budget} triangles`);
  }
  let boards = 0, rows = 0;
  const field = IN.at(fieldIn);
  const build = (pw1, bl1, withBoards) => {
    const m = new Mesh(), pitch = pw1 + gap;
    boards = 0; rows = 0;
    if (slabOn) {
      const top = plateSides(m, IN, base, yPlate, T0, cPlate, T.sub);
      if (!top) slab(m, T.sub, base, yPlate, T0, T.sub); else capUp(m, T.sub, top, T0);
    }
    if (border > 0) chamBand(m, IN, base, inset, inset + border, yb, ph + 0.004 * U, T.border, ch);
    const tone = (i, j) => (hash(i, j) < 0.38 ? T.b : T.a);
    if (!withBoards || tinyDeck || !field.ok || f0 > 0.92 * IN.mi) return m;
    if (dirMode === 'follow') {
      for (let k = 0, q = f0 + gap / 2; q + pw1 < 0.94 * IN.mi; k++, q = f0 + gap / 2 + k * pitch) { if (chamBand(m, IN, base, q, q + pw1, yb, ph, tone(k, 1), ch)) { boards++; rows++; } if (k > 600) throw TOO_MANY; }
      return m;
    }
    const fr = frameOf(reg, angle), outer = field.loops[0], holes = field.loops.length > 1;
    // one board: the quad (CCW) cut to the field. A quad wholly inside is a plain chamfered box; at the edge it is cut to the outline.
    const piece = (tex, quad) => {
      if (area2(quad) < 0) quad = quad.slice().reverse();
      if (!holes && quad.every((p) => inRegion(field.loops, p[0], p[1]))) { const mid = [(quad[0][0] + quad[2][0]) / 2, (quad[0][1] + quad[2][1]) / 2]; if (inRegion(field.loops, mid[0], mid[1])) { if (prism(m, tex, quad, yb, ph, ch)) boards++; return; } }
      const P = clipConvex(outer, quad);
      if (P.length >= 3 && Math.abs(area2(P)) > (0.02 * U) ** 2 && !(holes && field.loops.slice(1).some((h) => h.some((p) => pointInPoly(P, p[0], p[1]))))) { if (prism(m, tex, P, yb, ph, ch)) boards++; }
    };
    if (dirMode === 'across') {
      const L = fr.s1 - fr.s0, n = Math.max(1, Math.round(L / pitch)), st = L / n, pad = 0.05 * U;
      for (let k = 0; k < n; k++) {
        const s = fr.s0 + (k + 0.5) * st, h = Math.max(0.01 * U, st - gap) / 2, t0 = fr.t0 - pad, t1 = fr.t1 + pad;
        piece(tone(k, 2), [fr.map(s - h, t0), fr.map(s + h, t0), fr.map(s + h, t1), fr.map(s - h, t1)]);
        rows++;
        if (boards > 6000) throw TOO_MANY;
      }
      return m;
    }
    if (dirMode === 'along') {
      const ts = lat(fr.t0, fr.t1, pitch, 0, false);
      ts.forEach((t, k) => {
        rows++;
        for (let i = 0; i + 1 < fr.sAt.length; i++) for (const [p, q] of clipSeg(fr.at(i, t), fr.at(i + 1, t), field.loops, 0.1 * U)) if (stripBox(m, tone(k, 0), p, q, pw1, yb, ph, ch)) boards++;   // one tone per plank: the pieces of a bent plank overlap at the bend
        if (boards > 6000) throw TOO_MANY;
      });
      return m;
    }
    // rows at dir degrees: each row cut to the outline, then into boards with the joints staggered per row
    const ts = lat(fr.t0, fr.t1, pitch, 0, false), u = fr.u;
    ts.forEach((t, k) => {
      const A = fr.map(fr.s0, t), B = fr.map(fr.s1, t), spans = clipSeg(A, B, field.loops, 0.02 * U);
      if (spans.length) rows++;
      const off = hash(k, 5);
      for (const [p, q] of spans) {
        const s0 = (p[0] - fr.c[0]) * u[0] + (p[1] - fr.c[1]) * u[1], s1 = (q[0] - fr.c[0]) * u[0] + (q[1] - fr.c[1]) * u[1];
        const cuts = [];
        if (bl1 > 0) for (let j = Math.ceil(s0 / bl1 - off + 1e-9); (j + off) * bl1 < s1 - 0.15 * U; j++) { const s = (j + off) * bl1; if (s > s0 + 0.15 * U) cuts.push(s); }
        const edges = [s0, ...cuts, s1];
        for (let i = 0; i + 1 < edges.length; i++) {
          // the outer ends reach past the outline (they are cut to it); the joints between boards leave the gap
          const ea = i ? edges[i] + gap / 2 : edges[i] - 0.05 * U, eb = i + 2 < edges.length ? edges[i + 1] - gap / 2 : edges[i + 1] + 0.05 * U, h = pw1 / 2;
          piece(tone(k, i), [fr.map(ea, t - h), fr.map(eb, t - h), fr.map(eb, t + h), fr.map(ea, t + h)]);
        }
      }
      if (boards > 6000) throw TOO_MANY;
    });
    return m;
  };
  // the estimate can be off (a very curved outline): widen the boards until the mesh fits; past that, a frame without boards
  let m = null;
  for (let i = 0; i < 8 && !m && !tinyDeck; i++) {
    let r;
    try { r = build(pw, bl, true); } catch (e) { if (e !== TOO_MANY) throw e; r = null; }
    if (r && r.triangles <= budget) { m = r; break; }
    pw *= r ? Math.max(1.15, Math.sqrt(r.triangles / budget)) : 1.5;
    if (!notes.some((n) => n.startsWith('plank_w widened'))) notes.push(`plank_w widened from ${fmt(pw0)} to stay within ${budget} triangles`);
  }
  if (!m) { m = build(pw, bl, false); if (!tinyDeck) notes.push(`no boards: this deck is too large for planks within ${budget} triangles (a plate and a frame)`); }
  if (walkSlab && a.walkable !== false) m.markers = walkRects(IN.at(inset + 0.02 * U).loops, T0 + ph, { margin: 0.25 * U, room: 'deck' });
  m.bodyStats = { kind: 'deck', shape: reg.shape, size_m: sizeOf(base), area_m2: Math.round((areaOf(base) / (U * U)) * 100) / 100, dir: dirMode === 'angle' ? angle : dirMode, plank_w_m: m3(pw), board_len_m: m3(bl), border_m: m3(border), boards, rows, plank_h_m: m3(ph), slab: slabOn, walk_areas: (m.markers || []).length, budget, triangles: m.triangles };
  lift(m, reg.yOff);
  if (notes.length) m.notes = [...new Set(notes)];
  return finish(m);
}

// ---------- planter_bed ----------
/**
 * planter_bed {outline (as platform) | path + w, h?:0.45, kerb_w?:0.2, soil_drop?:0.07, bench?, bench_w?:0.42, seat_h?, bevel?,
 * color?, seat_color?, soil_color?}
 */
export function planter_bed(a, ctx) {
  const optNotes = check(a, 'planter_bed'), notes = [...optNotes], E = edgesOf(a);
  const reg = regionOf(a, 'planter_bed', { shape: 'rounded_rect', w: 3 * U, d: 1.2 * U }, 1.2 * U), base = reg.loops, bench = !!a.bench;
  notes.push(...reg.notes);
  const IN = insets(base);
  const h = numL(a.h, bench ? 0.55 * U : 0.45 * U, 'h', { gt: 0.1 * U }), drop = numL(a.soil_drop, 0.07 * U, 'soil_drop', { min: 0 });
  let kw = numL(a.kerb_w, 0.2 * U, 'kerb_w', { gt: 0.02 * U });
  if (kw > 0.8 * IN.mi) {
    if (a.kerb_w !== undefined) throw new Error(`planter_bed: kerb_w ${fmt(kw)} is too wide for a bed ${fmt(IN.mi * 2)} across. Fix: a thinner kerb or a larger bed`);
    notes.push(`kerb_w: the default ${fmt(kw)} kerb shrinks to ${fmt(IN.mi * 0.5)} to fit this narrow bed`);
    kw = IN.mi * 0.5;
  }
  if (drop >= h - 0.05 * U) throw new Error(`planter_bed: soil_drop ${fmt(drop)} leaves no soil in a bed ${fmt(h)} high. Fix: a smaller soil_drop or a taller h`);
  const bw = numL(a.bench_w, 0.42 * U, 'bench_w', { gt: 0.1 * U }), seatH = numL(a.seat_h, Math.min(0.44 * U, h - 0.06 * U), 'seat_h', { gt: 0.1 * U, max: h - 0.03 * U });
  const main = ctx.tex(a.color ?? GROUND_COLORS.color), seat = ctx.tex(a.seat_color ?? GROUND_COLORS.wood), soil = soilTex(ctx, a.soil_color ?? GROUND_COLORS.soil);
  const m = new Mesh(), c = Math.min(er(E, kw, 0.02 * U), kw * 0.3, h * 0.2), yb = -0.01 * U;
  const c0 = Math.min(c, 0.0016 * U);
  // the kerb: chamfered at the top and at the foot (no razor edge anywhere on it)
  rimSolid(m, IN, base, [{ y: h, o0: c, o1: kw - c, tex: main }, { y: h - c, o0: 0, o1: kw, tex: main }, { y: yb + c0, o0: 0, o1: kw, tex: main }, { y: yb, o0: c0, o1: kw - c0, tex: main }], { top: main, bottom: main });
  // soil: its outline runs down the middle of the kerb (so no edge of it meets an edge of the kerb); its own edges are chamfered too
  const yS = h - drop, sl = IN.at(kw / 2), slIN = insets(sl.loops), ts = plateSides(m, slIN, sl.loops, 0, yS, Math.min(c, drop * 0.4, 0.006 * U), soil);
  if (ts) capUp(m, soil, ts, yS); else slab(m, soil, sl.loops, 0, yS, soil);
  if (bench) {
    const cb = Math.min(c, bw * 0.2, seatH * 0.2);
    const cb0 = Math.min(cb, 0.0016 * U);
    if (!rimSolid(m, IN, base, [{ y: seatH, o0: -bw + cb, o1: kw * 0.5, tex: main }, { y: seatH - cb, o0: -bw, o1: kw * 0.5, tex: main }, { y: -0.006 * U + cb0, o0: -bw, o1: kw * 0.5, tex: main }, { y: -0.006 * U, o0: -bw + cb0, o1: kw * 0.5, tex: main }], { top: seat, bottom: main, only: [0] })) notes.push('bench: does not fit this outline');
  }
  const cen = centroid2(sl.loops[0]);
  if (a.collider !== false) m.markers = colliderRows(bench ? IN.at(-bw).loops : base, 0, h, 'planter');
  m.bodyStats = { kind: 'planter_bed', shape: reg.shape, size_m: sizeOf(base), h_m: m3(h), kerb_w_m: m3(kw), soil: { y_m: m3(yS), area_m2: Math.round((areaOf(sl.loops) / (U * U)) * 100) / 100, centre_m: [m3(cen[0]), m3(cen[1])] }, bench: bench ? { seat_h_m: m3(seatH), seat_w_m: m3(bw) } : false, triangles: m.triangles };
  if (notes.length) m.notes = [...new Set(notes)];
  return finish(m);
}

// ---------- basins: pool, channel, fountain ----------
const BASIN_COMMON = { depth: 0.4, freeboard: 0.1, rim_w: 0.28 };
/**
 * A basin of walls, floor and water over base loops (the outside of the wall). The part origin y = 0 is the surface the basin
 * stands on (sunk: the deck the rim barely clears). -> {yRim, yWater, yFloor, rw, wl: the water outline loops}
 */
function basin(m, ctx, a, base, o, type) {
  const IN = insets(base), E = o.E;
  const depth = numL(a.depth, BASIN_COMMON.depth * U, 'depth', { min: 0.1 * U }), fb = numL(a.freeboard, BASIN_COMMON.freeboard * U, 'freeboard', { min: 0.02 * U });
  const rw0 = numL(a.rim_w, (o.rimW ?? BASIN_COMMON.rim_w) * U, 'rim_w', { gt: 0.04 * U }), ft = numL(a.floor_t, 0.12 * U, 'floor_t', { gt: 0.02 * U });
  const sunk = !!a.sunk, rimUp = numL(a.rim_h, 0.05 * U, 'rim_h', { min: 0.01 * U });
  let rw = rw0;
  if (rw > 0.6 * IN.mi) {
    if (a.rim_w !== undefined) throw new Error(`${type}: rim_w ${fmt(rw)} is too wide for a ${type} ${fmt(IN.mi * 2)} across. Fix: a thinner rim or a larger ${type}`);
    rw = IN.mi * 0.4;
    o.notes.push(`rim_w: the default ${fmt(rw0)} rim shrinks to ${fmt(rw)} to fit this small ${type}`);
  }
  if (a.rim_h !== undefined && !sunk) o.notes.push('rim_h does nothing unless sunk:true (a raised basin has its rim at depth + freeboard)');
  const th = Math.min(0.03 * U, depth * 0.4);
  let base0, yFloor, yWater, yRim;
  if (sunk) { yRim = rimUp; yWater = yRim - fb; yFloor = yWater - depth; base0 = yFloor - ft - 0.01 * U; }
  else { base0 = -0.006 * U; yFloor = base0 + 0.01 * U + ft; yWater = yFloor + depth; yRim = yWater + fb; }
  const wall = o.wall ?? o.main, c = Math.min(er(E, rw, 0.015 * U), rw * 0.3, fb * 0.5);
  if (!rimSolid(m, IN, base, [{ y: yRim, o0: c, o1: rw - c, tex: o.main }, { y: yRim - c, o0: 0, o1: rw, tex: wall }, { y: base0, o0: 0, o1: rw, tex: wall }], { top: o.main, bottom: wall })) throw new Error(`${type}: the wall does not fit this outline. Fix: a thinner rim_w or a larger ${type}`);
  const fl = IN.at(rw / 2);
  slab(m, o.floor, fl.loops, base0 + 0.01 * U, yFloor, o.floor);
  const wl = IN.at(rw - 0.01 * U);
  waterSlab(m, o.water, wl.loops, yWater, th);
  return { yRim, yWater, yFloor, rw, depth, fb, wl: wl.loops, sunk };
}
const basinColors = (a, ctx) => ({ main: ctx.tex(a.color ?? GROUND_COLORS.color), floor: ctx.tex(a.band ?? GROUND_COLORS.floor), water: waterTex(ctx, a.water_color ?? GROUND_COLORS.water, num(a.water_opacity, 0.78, 'water_opacity', { min: 0.05, max: 1 }), true) });
const basinStats = (kind, reg, b, m, extra = {}) => ({ kind, shape: reg.shape, size_m: sizeOf(reg.loops), depth_m: m3(b.depth), water_y_m: m3(b.yWater), rim_y_m: m3(b.yRim), rim_w_m: m3(b.rw), freeboard_m: m3(b.fb), floor_y_m: m3(b.yFloor), sunk: b.sunk, water_area_m2: Math.round((areaOf(b.wl) / (U * U)) * 100) / 100, ...extra, triangles: m.triangles });
/**
 * pool {outline (as platform), depth?:0.4, freeboard?:0.1, rim_w?:0.28, floor_t?, sunk?, rim_h?, bevel?, color?, band?, water_color?, water_opacity?}
 */
export function pool(a, ctx) {
  const optNotes = check(a, 'pool'), notes = [...optNotes], E = edgesOf(a);
  if (a.path !== undefined) throw new Error('pool: give an outline (shape / points); a long thin water along a path is a channel');
  const reg = regionOf(a, 'pool', { shape: 'rounded_rect', w: 5 * U, d: 3 * U }), m = new Mesh();
  const b = basin(m, ctx, a, reg.loops, { ...basinColors(a, ctx), E, notes }, 'pool');
  if (!b.sunk && a.collider !== false) m.markers = colliderRows(reg.loops, 0, b.yRim, 'pool');
  m.bodyStats = basinStats('pool', reg, b, m);
  notes.push(...reg.notes);
  if (notes.length) m.notes = [...new Set(notes)];
  return finish(m);
}
/**
 * channel {path | r + arc (default 8 m along x) | length, w?:0.8 (water width), depth?, freeboard?, rim_w?:0.2, sunk?, bevel?, color?, band?, water_color?, water_opacity?}
 */
export function channel(a, ctx) {
  const optNotes = check(a, 'channel'), notes = [...optNotes], E = edgesOf(a);
  const len = numL(a.length, 8 * U, 'length', { gt: 0 });
  const P = partPath(a, 'channel', () => ({ pts: [[-len / 2, 0, 0], [len / 2, 0, 0]], closed: false }));
  if (P.closed) throw new Error('channel: a full circle or closed path has no ends. Fix: arc under 360 degrees, or a pool with shape:"ring"');
  const pts = P.pts.map((p) => [p[0], p[2]]), w = numL(a.w, 0.8 * U, 'w', { gt: 0.1 * U }), rimW = numL(a.rim_w, 0.2 * U, 'rim_w', { gt: 0.04 * U });
  const loop = stripLoop(pts, w + 2 * rimW);
  if (!loop) throw new Error(`channel: the path turns tighter than ${fmt((w + 2 * rimW) / 2)}, so its walls fold over. Fix: a narrower w, a smoother path or fewer points`);
  const reg = { shape: 'path', loops: [loop] }, m = new Mesh();
  const b = basin(m, ctx, { ...a, rim_w: rimW }, reg.loops, { ...basinColors(a, ctx), E, notes, rimW: rimW / U }, 'channel');
  if (!b.sunk && a.collider !== false) m.markers = colliderRows(reg.loops, 0, b.yRim, 'channel', 40);
  m.bodyStats = basinStats('channel', reg, b, m,{ length_m: m3(planLen(pts)), water_w_m: m3(w) });
  if (notes.length) m.notes = [...new Set(notes)];
  return finish(m);
}
/**
 * fountain {r?:2.5 (basin outer radius), tiers?:2, h?, jets?:5, jet_h?, depth?, freeboard?, rim_w?, sunk?, segments?, bevel?, color?, band?, water_color?, water_opacity?}
 */
export function fountain(a, ctx) {
  const optNotes = check(a, 'fountain'), notes = [...optNotes], E = edgesOf(a);
  const r = numL(a.r, 2.5 * U, 'r', { gt: 0.9 * U }), tiers = count(a.tiers, 2, 1, 4, 'tiers'), jets = count(a.jets, 5, 0, 16, 'jets');
  const base = [arcPts(r, [0, 360], arcSegs(r, 2 * Math.PI, a.segments))], m = new Mesh();
  const cols = basinColors(a, ctx);
  const b = basin(m, ctx, a, base, { ...cols, E, notes }, 'fountain');
  const rin = r - b.rw, hh = numL(a.h, Math.max(0.9 * U, Math.min(2.2 * U, rin * 0.7)), 'h', { gt: 0.3 * U }), yBot = b.yFloor - 0.01 * U, yTop = b.yWater + hh;
  // one lathe solid: foot, stem, then per tier a flared bowl with a concave top; the stem of the next tier rises out of it
  const rb = (k) => Math.max(0.28 * U, rin * (tiers > 1 ? 0.5 - (0.2 * k) / (tiers - 1) : 0.42)), step = (yTop - b.yWater) / (tiers + 0.35);
  const prof = [[0, yBot], [Math.min(rin * 0.3, 0.55 * U), yBot], [0.16 * U, b.yWater + 0.04 * U]];
  const bowls = [];
  for (let k = 0; k < tiers; k++) {
    const R = rb(k), yb = b.yWater + 0.18 * U + k * step, hb = Math.min(0.32 * U, step * 0.5), last = k + 1 === tiers;
    prof.push([0.13 * U, yb], [R * 0.4, yb + hb * 0.12], [R, yb + hb * 0.75], [R, yb + hb], [R - 0.05 * U, yb + hb], [R * 0.78, yb + hb * 0.62]);
    bowls.push({ R: R * 0.84, yw: yb + hb * 0.7, rimR: R, yRim: yb + hb });
    // the next tier's stem rises out of the bowl's inner floor; the last bowl closes on the axis
    if (last) prof.push([0, yb + hb * 0.5]);
    else prof.push([0.13 * U, yb + hb * 0.55], [0.13 * U, yb + step]);
  }
  const yMax = Math.max(...prof.map((p) => p[1])), L = yMax - yBot;
  lathe(m, cols.main, [0, yBot, 0], [0, yMax, 0], prof.map(([rr, y]) => [rr, (y - yBot) / L]), Math.max(12, arcSegs(r, 2 * Math.PI, a.segments)));
  // the water of the fountain is all the same marked material with the depth attribute (cols.water), so applyWater moves every
  // surface: a lens of water in each bowl, arcing tapered streams from the middle with a splash ring where they land, and a thin
  // curtain from each bowl's rim to the next one down
  const topBowl = bowls[bowls.length - 1], W = cols.water, T = Math.PI * 2, ring = (R, n = 24) => arcPts(R, [0, 360], Math.max(n, arcSegs(R, T, a.segments)));
  for (const bw of bowls) waterSlab(m, W, [ring(bw.R)], bw.yw, 0.02 * U);
  const jy = topBowl.yw, jh = numL(a.jet_h, Math.min(1.2 * U, hh * 0.9), 'jet_h', { gt: 0.1 * U }), rLand = topBowl.R * 0.74;
  for (let k = 0; k < jets; k++) {
    const centre = k === 0, th = (2 * Math.PI * (k - 1)) / Math.max(1, jets - 1) + 0.09, M = 8, pts = [], radii = [];
    for (let q = 0; q <= M; q++) {
      const s = q / M;
      if (centre) { pts.push([0, jy - 0.01 * U + (jh + 0.01 * U) * s, 0]); radii.push(0.045 * U - 0.03 * U * s); }
      else { const r = 0.12 * U + (rLand - 0.12 * U) * s, y = jy - 0.01 * U + 4 * jh * 0.62 * s * (1 - s) + 0.01 * U * s; pts.push([r * Math.cos(th), y, r * Math.sin(th)]); radii.push(0.034 * U - 0.014 * U * s); }
    }
    stream(m, W, pts, radii, 5, 0.15, 0.55);
  }
  if (jets > 0) waterSlab(m, W, [ring(0.12 * U, 16)], jy + 0.004 * U, 0.01 * U);   // where the middle column falls back
  if (jets > 1 && rLand > 0.25 * U) waterSlab(m, W, [ring(rLand + 0.07 * U), ring(rLand - 0.07 * U).reverse()], jy + 0.004 * U, 0.01 * U);   // where the arcs land
  for (let k = bowls.length - 1; k >= 0; k--) {
    const bw = bowls[k], low = k > 0 ? bowls[k - 1] : null, yLand = (low ? low.yw : b.yWater) + 0.006 * U;
    const r1 = low ? bw.rimR + Math.max(0.05 * U, 0.55 * (low.R - bw.rimR)) : bw.rimR + 0.22 * U;
    curtain(m, W, [bw.rimR - 0.012 * U, bw.yRim - 0.004 * U], [Math.max(bw.rimR, r1), yLand], 0.014 * U, Math.max(16, arcSegs(r1, T, a.segments)), 0.3);
  }
  if (!b.sunk && a.collider !== false) m.markers = colliderRows(base, 0, b.yRim, 'fountain');
  m.bodyStats = basinStats('fountain', { shape: 'circle', loops: base }, b, m,{ r_m: m3(r), tiers, jets, top_y_m: m3(yMax + jh) });
  if (notes.length) m.notes = [...new Set(notes)];
  return finish(m);
}
