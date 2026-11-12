// Box-family builders: box / inset / wall / floor / slab / ledge (block), face greebles, wedge,
// plane (moved from model3d.js).
import { greeble } from '../greeble.js';
import { matMul } from './math.js';
import { Mesh } from './mesh.js';
import { num, pos, texSize, isVoxel } from './args.js';
import { uvFace, faceTexer, boxFaces, hexaFaces, bevelBoxFaces, boxFaceFrame, normInsets, insetBoxFaces, prismShapes, FACE_NAMES } from './faces.js';
import { bevelSpec, fitBevel, bevelHexa, hexaMaxBevel } from './bevel.js';
import { ruinShapes, rectSDF, slab, voxelSolid, XY, toXZ } from './ruins.js';

/**
 * greeble / greebles:[{face?:"top", ...greeble options}] on a box-like piece: the pieces are
 * scattered over that face (the inset frame: top-left as seen from outside) and stand out of it.
 */
function faceGreebles(m, a, ctx, w, h, d, y0, bevel = 0) {
  const list = [].concat(a.greebles ?? [], a.greeble ? [a.greeble === true ? {} : a.greeble] : []);
  for (const spec of list) {
    if (!spec || typeof spec !== 'object') throw new Error('greeble must be {face?, seed?, density?, size?, kinds?, ...}');
    const face = spec.face ?? 'top';
    const fr = boxFaceFrame(face, w, h, d, y0);
    const tex = spec.texture ?? a.faces?.[face] ?? a[face] ?? a.texture ?? a.color;
    const g = greeble({ ...spec, w: fr.fw, d: fr.fh, margin: spec.margin ?? Math.max(1, bevel), texture: tex }, ctx);
    const o = fr.at(fr.fw / 2, fr.fh / 2), r = fr.r, n = fr.n, dn = fr.dn;
    const M = [r[0], n[0], dn[0], o[0], r[1], n[1], dn[1], o[1], r[2], n[2], dn[2], o[2]];
    if (g.gpu) m.gpu = [...(m.gpu || []), ...g.gpu.map((p) => ({ ...p, mats: p.mats.map((x) => matMul(M, x)) }))];
    else m.add(g.transform(M));
    m.greebleStats = m.greebleStats ? { pieces: m.greebleStats.pieces + g.greebleStats.pieces, coverage: g.greebleStats.coverage, kinds: [...new Set([...m.greebleStats.kinds, ...g.greebleStats.kinds])] } : g.greebleStats;
  }
}

/** Box-like kit pieces: box, wall, floor/slab, ledge. Ruins (broken/holes) = smooth polygon outlines. */
function block(defaults) {
  return (a, ctx) => {
    const t = defaults.fromTexture ? texSize(a, ctx) : null;
    const w = pos(a.w, defaults.w ?? t?.width ?? 16, 'w'), h = pos(a.h, defaults.h ?? t?.height ?? 16, 'h'), d = pos(a.d, defaults.d ?? t?.width ?? 16, 'd');
    const ft = faceTexer(a, ctx, defaults.color);
    const y0 = defaults.topAtZero ? -h : 0;
    const m = new Mesh();
    if (!a.broken && !a.holes) {
      const tile = a.tile !== false, insets = normInsets(a), bev = bevelSpec(a.bevel);
      // (A1: a chamfer is the rim of a recess; on a raised panel it does nothing: say so in the reply)
      const chNotes = insets.filter((s) => s.depth < 0 && s.chamfer > 0).map((s) => `inset chamfer does nothing on a raised panel (${s.face} face, depth ${s.depth} < 0): it cuts the rim of a recess (depth > 0). Fix: drop chamfer, or give the panel its own bevel as a separate part`);
      const noted = (mm) => { if (chNotes.length) mm.notes = [...(mm.notes || []), ...chNotes]; return mm; };
      const taper = a.taper === undefined || a.taper === null ? null : [].concat(a.taper, a.taper).slice(0, 2).map((v) => num(v, 1, 'taper'));
      if (taper && insets.length) throw new Error('taper and insets cannot be combined on one box (use separate parts; bevel combines with either)');
      // P1.2: {width, segments} / "auto", and a bevel on a tapered or inset box (the number-only chamfer below stays as it was)
      if (bev && (!bev.legacy || taper || insets.length)) return noted(bevelBlock(m, a, ctx, { w, h, d, y0, ft, tile, insets, taper, bev }));
      const bevel = bev ? bev.width : 0;
      if (taper) {
        if (taper.some((v) => v < 0)) throw new Error('taper scales must be >= 0');
        const [sx, sy] = taper, yc = y0 + h / 2;
        const C = [[-w / 2, y0, -d / 2], [w / 2, y0, -d / 2], [w / 2, y0, d / 2], [-w / 2, y0, d / 2], [-w / 2, y0 + h, -d / 2], [w / 2, y0 + h, -d / 2], [w / 2, y0 + h, d / 2], [-w / 2, y0 + h, d / 2]];
        for (const i of [2, 3, 6, 7]) C[i] = [C[i][0] * sx, yc + (C[i][1] - yc) * sy, C[i][2]];
        hexaFaces(m, C, ft, tile);
      } else if (bevel > 0) {
        const e = Math.min(bevel, Math.min(w, h, d) / 2 - 1e-3);
        bevelBoxFaces(m, [-w / 2, y0, -d / 2], [w / 2, y0 + h, d / 2], e, ft, tile);
      } else if (insets.length) insetBoxFaces(m, w, h, d, y0, ft, insets, ctx, tile);
      else boxFaces(m, [-w / 2, y0, -d / 2], [w / 2, y0 + h, d / 2], ft, tile);
      if (a.greeble || a.greebles) faceGreebles(m, a, ctx, w, h, d, y0, bevel);
      return noted(m);
    }
    const plane = a.plane ?? (h <= d && h <= w ? 'xz' : 'xy');
    const [PW, PH, thick, edges] = plane === 'xz' ? [w, d, h, ['top', 'bottom', 'left', 'right']] : [w, h, d, ['top']];
    const [fp, fn] = plane === 'xz' ? toXZ(y0 + h / 2, d) : [(p) => [p[0], p[1] + y0, p[2]], XY[1]];
    if (isVoxel(a)) {
      const res = pos(a.res, 4, 'res');
      slab(m, PW, PH, thick, res, voxelSolid(a, ctx, PW, PH, res, () => true, edges), ft, fp, fn);
      return m;
    }
    const shapes = ruinShapes(a, ctx, PW, PH, rectSDF(PW, PH), edges);
    const tmp = prismShapes(new Mesh(), shapes, -thick / 2, thick / 2, (nl) => ft(fn(nl)), true);
    return m.add(tmp.map(fp, fn));
  };
}

/**
 * P1.2 bevelled box: plain, tapered (convex hexahedron) or with inset panels. Edges become `segments`
 * strips on a quarter circle (1 = chamfer), corners spherical patches; inset panels stay inside the flat
 * part of their face. Too-wide bevels are clamped with a note; a box that cannot take a geometric bevel
 * (a collapsed or twisted taper, a panel touching the edge) keeps sharp edges and says so.
 */
function bevelBlock(m, a, ctx, { w, h, d, y0, ft, tile, insets, taper, bev }) {
  const notes = [];
  const C = [[-w / 2, y0, -d / 2], [w / 2, y0, -d / 2], [w / 2, y0, d / 2], [-w / 2, y0, d / 2], [-w / 2, y0 + h, -d / 2], [w / 2, y0 + h, -d / 2], [w / 2, y0 + h, d / 2], [-w / 2, y0 + h, d / 2]];
  if (taper) {
    if (taper.some((v) => v < 0)) throw new Error('taper scales must be >= 0');
    const [sx, sy] = taper, yc = y0 + h / 2;
    for (const i of [2, 3, 6, 7]) C[i] = [C[i][0] * sx, yc + (C[i][1] - yc) * sy, C[i][2]];
  }
  const thin = Math.min(w * (taper ? Math.min(1, taper[0]) : 1), h * (taper ? Math.min(1, taper[1]) : 1), d);
  let max = Math.min(thin / 2 - 1e-3, taper ? hexaMaxBevel(C) * 0.9 : Infinity);
  // inset panels must stay on the flat part of their face
  const fr = new Map();
  if (insets.length) {
    for (const s of insets) {
      const f = boxFaceFrame(s.face, w, h, d, y0);
      const r = s.rect || [f.fw / 4, f.fh / 4, f.fw / 2, f.fh / 2];
      const c = s.depth > 0 && s.chamfer > 0 ? Math.min(s.chamfer, 0.9 * s.depth, 0.45 * Math.min(r[2], r[3])) : 0; // a chamfered rim takes its width of the face
      const room = Math.min(r[0], r[1], f.fw - r[0] - r[2], f.fh - r[1] - r[3]) - c;
      if (room < max) max = room - 1e-3;
      fr.set(s.face, true);
    }
  }
  const fit = max > 1e-4 ? fitBevel(bev, thin, max, notes) : null;
  const emit = (P, N, nominal, soft) => { const t = ft(nominal); const f = m.face(t, P, N, uvFace(P, nominal, t, tile), nominal, tile ? 1 : 0); if (soft) f.soft = true; return f; };
  const faceIdx = new Set(insets.length ? FACE_NAMES.map((n, k) => (fr.has(n) ? k : -1)).filter((k) => k >= 0) : []);
  let done = false;
  if (fit) done = bevelHexa(C, fit.e, fit.seg, emit, faceIdx);
  if (!done) {
    const collapsed = taper && hexaMaxBevel(C) === 0;
    const why = (collapsed ? 'no geometric bevel on this taper (a face collapses to a line or point): the edges stay sharp; use taper > 0, or a shape / loft with bevel' : insets.length && max <= 1e-4 ? 'no geometric bevel: an inset panel touches the box edge, so the edges stay sharp (move the panel in, or bevel a separate frame part)' : taper && fit ? 'no geometric bevel on this taper (a face collapses to a line or twists): the edges stay sharp; use taper > 0, or a shape / loft with bevel' : notes.length ? '' : 'bevel too small for this part: edges stay sharp');
    if (why) notes.push(why);
    m.groups.clear();
    if (insets.length) insetBoxFaces(m, w, h, d, y0, ft, insets, ctx, tile);
    else if (taper) hexaFaces(m, C, ft, tile);
    else boxFaces(m, [-w / 2, y0, -d / 2], [w / 2, y0 + h, d / 2], ft, tile);
  } else if (insets.length) insetBoxFaces(m, w, h, d, y0, ft, insets, ctx, tile, fit.e, new Set(fr.keys()));
  if (a.greeble || a.greebles) faceGreebles(m, a, ctx, w, h, d, y0, done ? fit.e : 0);
  m.bevel = { width: done ? fit.e : 0, segments: done ? fit.seg : 0, ...(notes.length ? { notes } : {}) };
  return m;
}

/** Wedge: box whose top face is resized (top_w, top_d; 0 = a ridge) and moved (shift:[x,z]). Default = ramp rising to the back. */
function wedge(a, ctx) {
  const w = pos(a.w, 32, 'w'), h = pos(a.h, 16, 'h'), d = pos(a.d, 32, 'd');
  const tw = num(a.top_w, w, 'top_w'), td = num(a.top_d, 0, 'top_d');
  if (tw < 0 || td < 0) throw new Error('top_w / top_d must be >= 0');
  if (a.shift !== undefined && !Array.isArray(a.shift)) throw new Error('shift must be [x, z] px');
  // default shift: top centred on x and flush with the back face (a ramp / nose sloping down to the front)
  const sh = [num(a.shift?.[0], 0, 'shift'), num(a.shift?.[1] ?? -(d - td) / 2, 0, 'shift')];
  const C = [[-w / 2, 0, -d / 2], [w / 2, 0, -d / 2], [w / 2, 0, d / 2], [-w / 2, 0, d / 2],
    [sh[0] - tw / 2, h, sh[1] - td / 2], [sh[0] + tw / 2, h, sh[1] - td / 2], [sh[0] + tw / 2, h, sh[1] + td / 2], [sh[0] - tw / 2, h, sh[1] + td / 2]];
  const m = new Mesh();
  hexaFaces(m, C, faceTexer(a, ctx), a.tile !== false);
  return m;
}

function plane(a, ctx) {
  const img = a.texture ?? a.canvas;
  const t = ctx.tex(img ?? a.color ?? '#8a8a94');
  const w = pos(a.w, img ? t.width : 32, 'w'), h = pos(a.h, img ? t.height : 32, 'h');
  const up = a.facing === 'up';
  const P = up ? [[-w / 2, 0, -h / 2], [w / 2, 0, -h / 2], [w / 2, 0, h / 2], [-w / 2, 0, h / 2]] : [[-w / 2, h, 0], [w / 2, h, 0], [w / 2, 0, 0], [-w / 2, 0, 0]];
  const n = up ? [0, 1, 0] : [0, 0, 1];
  const uv = a.tile ? uvFace(P, n, t, true) : [[0, 0], [1, 0], [1, 1], [0, 1]];
  const m = new Mesh();
  m.face(t, P, n, uv, null, a.tile ? 1 : 0);
  if (a.double_sided) m.face(t, P, n.map((v) => -v), uv, null, a.tile ? 1 : 0); // back shows the mirrored image, like a card
  return m;
}

export { faceGreebles, block, wedge, plane };
