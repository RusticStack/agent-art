// Y5 housing: thick housings that share walls. Stacked boxes and tubes along one axis come out as ONE closed body with
// step faces between the segments; windows are cut into it and show an inner part; ribs and raked grips are repeated
// cuts in the body, not added plates.
//
// housing {axis?:"z"|"x"|"y", stack:[{shape?:"box"|"octagon"|"hex"|"round", len, w, h, chamfer?, offset?:[dx,dy], sides?,
//          color?, id?}], chamfer?, fillet?, angle?,
//          windows?:[{seg, side:"+x"|"-x"|"+y"|"-y", at?:0.5, len, h, depth, inner?:"tube"|"block"|false, inner_color?, color?}],
//          ribs?:[{seg, side, count, w?, depth, rake?:0, span?:[0.1,0.9], across?}], features?:[..] (bodyfeatures.js), color}
//   The stack starts at the part's `at` and runs along +axis; w is the size across (x for axis z), h the size up (y).
//   offset moves a segment's centre sideways [dx, dy]. Every segment is a region (tag = its id, default seg0, seg1, ..).
import { num } from './args.js';
import { joinSolid, solidReport } from './joinbody.js';
import { subtractAll, unionAll } from '../meshbool.js';
import { manifoldReport } from '../meshkit.js';
import { ringSolid } from './limb.js';
import { applyFeatures } from './bodyfeatures.js';

export const HOUSING_HELP = 'housing {axis?:"z", stack:[{shape?:box|octagon|hex|round, len, w, h, chamfer?, offset?:[dx,dy]}], chamfer?, fillet?, windows?:[{seg, side:"+x"|"-x"|"+y"|"-y", at?, len, h, depth, inner?:"tube"|"block"}], ribs?:[{seg, side, count, depth, w?, rake?, span?}], features?, color}';
const SHAPES = ['box', 'octagon', 'hex', 'round'];
// axis -> (along, across (w), up (h)) as unit vectors
const FRAMES = { z: [[0, 0, 1], [1, 0, 0], [0, 1, 0]], x: [[1, 0, 0], [0, 0, 1], [0, 1, 0]], y: [[0, 1, 0], [1, 0, 0], [0, 0, 1]] };
const SIDES = { '+x': [1, 0], '-x': [-1, 0], '+y': [0, 1], '-y': [0, -1] };
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];

/** The outline of a segment's section: [across, up] points round its centre. */
function sectionRing(s) {
  const a = s.w / 2, b = s.h / 2;
  if (s.shape === 'hex' || s.shape === 'round') {
    const n = s.shape === 'hex' ? 6 : s.sides, k = 1 / Math.cos(Math.PI / n), out = [];
    for (let i = 0; i < n; i++) { const t = ((i + 0.5) / n) * 2 * Math.PI; out.push([Math.sin(t) * a * k, Math.cos(t) * b * k]); }
    return out;
  }
  const c = s.shape === 'octagon' ? 0.2929 * Math.min(s.w, s.h) : Math.min(s.chamfer, Math.min(a, b) * 0.98);
  return c > 1e-9 ? [[a - c, b], [a, b - c], [a, -b + c], [a - c, -b], [-a + c, -b], [-a, -b + c], [-a, b - c], [-a + c, b]] : [[a, b], [a, -b], [-a, -b], [-a, b]];
}

export function housing(a, ctx) {
  const where = 'housing';
  const axis = a.axis ?? 'z';
  if (!FRAMES[axis]) throw new Error(`${where}: axis must be "z" (default: the stack runs forward), "x" or "y"`);
  if (!Array.isArray(a.stack) || !a.stack.length) throw new Error(`${where}: stack must list the segments along the axis. usage: ${HOUSING_HELP}`);
  const [AL, AC, UP] = FRAMES[axis];
  const tex0 = ctx.tex(a.color ?? a.texture ?? '#7c8794');
  const at3 = (l, x, y) => add(add(mul(AL, l), mul(AC, x)), mul(UP, y));
  // segments
  let l0 = 0;
  const segs = a.stack.map((s, i) => {
    const w = `${where}: stack[${i}]`;
    if (!s || typeof s !== 'object') throw new Error(`${w} must be {shape?, len, w, h, chamfer?, offset?}`);
    const shape = s.shape ?? 'box';
    if (!SHAPES.includes(shape)) throw new Error(`${w}.shape must be ${SHAPES.join(', ')}`);
    const o = { i, id: typeof s.id === 'string' && s.id ? s.id : `seg${i}`, shape, len: num(s.len, NaN, 'len'), w: num(s.w, NaN, 'w'), h: num(s.h ?? s.w, NaN, 'h'), chamfer: num(s.chamfer, 0, 'chamfer'), sides: Math.max(5, Math.min(48, Math.round(Number(s.sides ?? 12)))), off: Array.isArray(s.offset) ? [Number(s.offset[0]) || 0, Number(s.offset[1]) || 0] : [0, 0], tex: s.color !== undefined ? ctx.tex(s.color) : tex0 };
    if (!(o.len > 0) || !(o.w > 0) || !(o.h > 0)) throw new Error(`${w}: len (along the axis), w (across) and h (up) must be > 0`);
    o.l0 = l0; o.l1 = l0 + o.len; l0 = o.l1;
    return o;
  });
  const total = l0, eps = Math.min(total * 0.002, ...segs.map((s) => s.len * 0.2));
  const solids = segs.map((s, i) => {
    // a segment reaches a little into its bigger neighbour, so the two share a wall instead of only touching
    const prev = segs[i - 1], next = segs[i + 1];
    const b0 = prev && prev.w * prev.h >= s.w * s.h ? s.l0 - eps : s.l0, b1 = next && next.w * next.h > s.w * s.h ? s.l1 + eps : s.l1;
    const R = sectionRing(s), ring = (l) => R.map(([x, y]) => at3(l, x + s.off[0], y + s.off[1]));
    const m = ringSolid(ring(b0), ring(b1), s.tex);
    m.tagFaces({ tag: s.id });
    return m;
  });
  const J = joinSolid(solids, { chamfer: num(a.chamfer, 0, 'chamfer'), fillet: num(a.fillet, 0, 'fillet'), angle: a.angle ?? 30 });
  let mesh = J.mesh;
  const bad = (m) => { const r = manifoldReport(m); return r.open + r.nonManifold + r.nonManifoldVertices + r.flipped; };
  const notes = [...(J.stats.notes ?? [])];
  const segOf = (v, w) => { const s = segs[Number(v ?? 0)] ?? segs.find((q) => q.id === v); if (!s) throw new Error(`${w}.seg must be a segment index 0..${segs.length - 1} or id (${segs.map((q) => q.id).join(', ')})`); return s; };
  const sideOf = (v, w) => { const d = SIDES[v ?? '+x']; if (!d) throw new Error(`${w}.side must be "+x", "-x", "+y" or "-y" (the face of the segment, across or up)`); return d; };
  /** A box on a segment's side face: centre l along the axis, half sizes hl (along), ha (on the face), from `inside` below the face to `outside` above it. */
  const sideBox = (s, d, l, hl, ha, inside, outside, rake, tex, tag) => {
    const face = d[0] ? s.w / 2 : s.h / 2, nrm = add(mul(AC, d[0]), mul(UP, d[1])), tan = add(mul(AC, d[1]), mul(UP, -d[0])); // tan runs along the face
    const c = at3(l, s.off[0], s.off[1]), sh = Math.tan((rake * Math.PI) / 180) * ha;
    const ring = (dep) => [[-hl - sh, -ha], [hl - sh, -ha], [hl + sh, ha], [-hl + sh, ha]].map(([dl, dt]) => add(add(add(c, mul(AL, dl)), mul(tan, dt)), mul(nrm, face + dep)));
    const m = ringSolid(ring(-inside), ring(outside), tex);
    if (tag) m.tagFaces({ tag });
    return m;
  };
  let windows = 0, ribs = 0;
  const cutAll = (list, what) => {
    if (!list.length) return true;
    let next = null;
    try { next = subtractAll(mesh, list).mesh; } catch { next = null; }
    if (next && next.triangles && bad(next) <= bad(mesh)) { mesh = next; return true; }
    // one by one: a cut that cannot be made is left out and named
    let n = 0;
    for (const c of list) { let m1 = null; try { m1 = subtractAll(mesh, [c]).mesh; } catch { m1 = null; } if (m1 && m1.triangles && bad(m1) <= bad(mesh)) { mesh = m1; n++; } }
    if (n < list.length) notes.push(`${list.length - n} of ${list.length} ${what} could not be cut cleanly and were left out (keep them inside their segment, shallower than the body)`);
    return n > 0;
  };
  if (a.windows !== undefined) {
    if (!Array.isArray(a.windows)) throw new Error(`${where}: windows must be a list [{seg, side, at?, len, h, depth, inner?}]`);
    const cuts = [], inner = [];
    a.windows.forEach((w0, i) => {
      const w = `${where}: windows[${i}]`;
      if (!w0 || typeof w0 !== 'object') throw new Error(`${w} must be {seg, side, at?, len, h, depth, inner?}`);
      const s = segOf(w0.seg, w), d = sideOf(w0.side, w), face = d[0] ? s.h : s.w;
      const len = num(w0.len, s.len * 0.5, 'len'), hh = num(w0.h, face * 0.5, 'h'), half = d[0] ? s.w / 2 : s.h / 2, dep = Math.min(num(w0.depth, half * 0.5, 'depth'), half * 1.6);
      if (!(len > 0) || !(hh > 0) || !(dep > 0)) throw new Error(`${w}: len, h and depth must be > 0`);
      const l = s.l0 + Math.max(len / 2, Math.min(s.len - len / 2, Number(w0.at ?? 0.5) * s.len));
      const id = typeof w0.id === 'string' && w0.id ? w0.id : `window${i}`, wtex = w0.color !== undefined ? ctx.tex(w0.color) : ctx.tex('#2a2e34');
      cuts.push(sideBox(s, d, l, len / 2, hh / 2, dep, half, 0, wtex, id));
      const kind = w0.inner === undefined ? 'tube' : w0.inner;
      if (kind && !['tube', 'block'].includes(kind)) throw new Error(`${w}.inner must be "tube" (a round part lying in the window), "block" or false`);
      if (kind) {
        // the inner part lies on the window's floor, along the axis, a little shorter than the window
        const r = Math.min(num(w0.inner_r, Math.min(dep, hh) * 0.36, 'inner_r'), dep * 0.48, hh * 0.48), itex = ctx.tex(w0.inner_color ?? '#b9bec6');
        const nrm = add(mul(AC, d[0]), mul(UP, d[1])), tan = add(mul(AC, d[1]), mul(UP, -d[0]));
        const c0 = add(at3(l, s.off[0], s.off[1]), mul(nrm, half - dep + r * 0.82));
        const n = kind === 'tube' ? 10 : 4, k = 1 / Math.cos(Math.PI / n);
        const ring = (dl) => Array.from({ length: n }, (_, q) => { const t = ((q + 0.5) / n) * 2 * Math.PI; return add(add(add(c0, mul(AL, dl)), mul(nrm, Math.cos(t) * r * k)), mul(tan, Math.sin(t) * r * k)); });
        const m = ringSolid(ring(-len * 0.44), ring(len * 0.44), itex);
        m.tagFaces({ tag: `${id}_inner` });
        inner.push(m);
      }
      windows++;
    });
    if (cutAll(cuts, 'windows') && inner.length) {
      let next = null;
      try { next = unionAll([mesh, ...inner]).mesh; } catch { next = null; }
      if (next && bad(next) <= bad(mesh)) mesh = next; else notes.push('the inner parts of the windows could not be joined and were left out');
    }
  }
  if (a.ribs !== undefined) {
    if (!Array.isArray(a.ribs)) throw new Error(`${where}: ribs must be a list [{seg, side, count, depth, w?, rake?, span?}]`);
    const cuts = [];
    a.ribs.forEach((r0, i) => {
      const w = `${where}: ribs[${i}]`;
      if (!r0 || typeof r0 !== 'object') throw new Error(`${w} must be {seg, side, count, depth, w?, rake?, span?:[0.1, 0.9], across?}`);
      const s = segOf(r0.seg, w), d = sideOf(r0.side, w), face = d[0] ? s.h : s.w, half = d[0] ? s.w / 2 : s.h / 2;
      const n = Math.max(1, Math.min(64, Math.round(Number(r0.count ?? 5)))), sp = Array.isArray(r0.span) ? r0.span.map(Number) : [0.1, 0.9];
      if (!(sp[0] >= 0 && sp[1] <= 1 && sp[1] > sp[0])) throw new Error(`${w}.span must be [from, to] as shares of the segment's length, e.g. [0.1, 0.9]`);
      const run = (sp[1] - sp[0]) * s.len, pitch = run / n, gw = Math.min(num(r0.w, pitch * 0.45, 'w'), pitch * 0.85), dep = Math.min(num(r0.depth, half * 0.15, 'depth'), half * 0.9);
      if (!(gw > 0) || !(dep > 0)) throw new Error(`${w}: w and depth must be > 0`);
      const across = num(r0.across, face * 1.3, 'across'), rake = Math.max(-70, Math.min(70, Number(r0.rake ?? 0)));
      for (let q = 0; q < n; q++) cuts.push(sideBox(s, d, s.l0 + sp[0] * s.len + pitch * (q + 0.5), gw / 2, across / 2, dep, half * 0.5, rake, r0.color !== undefined ? ctx.tex(r0.color) : s.tex, typeof r0.id === 'string' && r0.id ? r0.id : `ribs${i}`));
      ribs += n;
    });
    cutAll(cuts, 'rib grooves');
  }
  let feats = null;
  if (a.features !== undefined) { const r = applyFeatures(mesh, a.features, { tex: (c) => ctx.tex(c), base: tex0 }); mesh = r.mesh; feats = r.report; for (const f of feats) if (f.note) notes.push(f.note); }
  const st = solidReport(mesh);
  mesh.notes = [`housing: ${segs.length} segments are one body, ${st.triangles} triangles, closed ${st.closed}, self-intersections ${st.self_intersections}${J.stats.chamfered_edges ? `, ${J.stats.chamfered_edges} chamfered edges` : ''}${windows ? `, ${windows} windows` : ''}${ribs ? `, ${ribs} rib grooves` : ''}${feats ? `, ${feats.filter((f) => f.built).length} of ${feats.length} features` : ''}${notes.length ? `; ${notes.join('; ')}` : ''}`];
  mesh.housingStats = { segments: segs.length, ...st, chamfered_edges: J.stats.chamfered_edges, fillets: J.stats.fillets, windows, rib_grooves: ribs, ...(feats ? { features: feats } : {}), length: total };
  return mesh;
}
