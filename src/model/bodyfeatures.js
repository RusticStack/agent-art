// Y5 detail IN the body: features cut into or raised from a closed solid by drawing in a view. Many per call; each
// keeps the solid closed (a feature that would open it is left out and named), each has its own region tag.
//
// features:[{id?, kind, view?:"side"|"top"|"front", side?:"+"|"-"|"both", color?, <shape>, <size>}]
//   view   side = drawn as [z, y] and pushed along x; top = [x, z] along y; front = [x, y] along z.
//   side   which face of the body the feature starts from: "+" (the +x / +y / +z face, default), "-", or "both".
//   shape  outline:[[u,v],..]  |  at:[u,v] + size:[a,b] (a box; `round` makes its ends round: a slot)
//          |  at:[u,v] + r + sides?:6 (a regular polygon: a hexagonal opening)  |  line:[[u,v],[u,v]] (rail, chamfer_edge)
//   kind   pocket | step  cut `depth` deep below the surface under the shape (step = the same, for a big area)
//          slot           a pocket with round ends (at + size)
//          through        an opening right through the body
//          boss           raised `height` above the surface
//          rib_row        `count` ribs across at + size, `rake` degrees, each `w` wide: `depth` cuts grooves (ribs are
//                         what stays), `height` raises bars
//          rail           a bar `w` wide and `height` high along `line`, with `slots` cross slots (slot_w, slot_depth)
//          chamfer_edge   the body cut flat along `line` (everything left of the line's direction goes): a raked end,
//                         a cut corner; `depth` limits it to a step
import { Mesh } from './mesh.js';
import { manifoldReport } from '../meshkit.js';
import { unionAll, subtractAll } from '../meshbool.js';
import { triangulateShape } from '../poly2d.js';
import { uvFace } from './faces.js';

export const FEATURE_KINDS = ['pocket', 'step', 'slot', 'through', 'boss', 'rib_row', 'rail', 'chamfer_edge'];
export const FEATURE_HELP = 'features:[{id?, kind:pocket|step|slot|through|boss|rib_row|rail|chamfer_edge, view?:"side"|"top"|"front", side?:"+"|"-"|"both", outline:[[u,v],..] | at:[u,v] + size:[a,b] | at + r + sides | line:[[u,v],[u,v]], depth | height, count?, rake?, w?, slots?, color?}]';
// view -> [axis index of the push direction, (u, v, d) -> [x, y, z]]
const VIEWS = { side: [0, (u, v, d) => [d, v, u]], top: [1, (u, v, d) => [u, d, v]], front: [2, (u, v, d) => [u, v, d]] };
const UV = { side: (p) => [p[2], p[1]], top: (p) => [p[0], p[2]], front: (p) => [p[0], p[1]] };

const area2 = (P) => P.reduce((s, a, i) => { const b = P[(i + 1) % P.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0);
const fin2 = (p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1]));

/** A closed prism: the 2D outline (in the view) between the depths d0 < d1 along the view axis. */
export function prism(view, outline, d0, d1, tex, tag) {
  const [, f3] = VIEWS[view];
  let P = outline.map((p) => [Number(p[0]), Number(p[1])]);
  if (area2(P) < 0) P = P.slice().reverse();
  const m = new Mesh(), n = P.length;
  const { pts, tris } = triangulateShape({ outer: P.map((p, i) => { const q = [p[0], p[1]]; q.vi = i; return q; }), holes: [] });
  if (tris.length !== n - 2) return null;
  const lo = pts.map((q) => f3(q[0], q[1], d0)), hi = pts.map((q) => f3(q[0], q[1], d1));
  const axis = f3(0, 0, 1);
  const capLo = axis.map((v) => -v);
  m.polygon(tex, lo, capLo, uvFace(lo, capLo, tex, true), tris, 1);
  m.polygon(tex, hi, axis, uvFace(hi, axis, tex, true), tris, 1);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, e = [P[j][0] - P[i][0], P[j][1] - P[i][1]];
    if (Math.hypot(e[0], e[1]) < 1e-9) continue;
    const Q = [f3(P[i][0], P[i][1], d0), f3(P[j][0], P[j][1], d0), f3(P[j][0], P[j][1], d1), f3(P[i][0], P[i][1], d1)];
    // the outline turns counter-clockwise, so the outward normal of an edge is (e_v, -e_u) in the view
    const sn = f3(e[1], -e[0], 0), sl = Math.hypot(...sn) || 1, use = sn.map((v) => v / sl);
    m.face(tex, Q, use, uvFace(Q, use, tex, true), use, 1);
  }
  if (tag !== undefined) m.tagFaces({ tag });
  return m;
}

/** Where the line through (u, v) along the view axis meets the solid: the outermost hit seen from side sg. */
function surfaceAt(mesh, view, u, v, sg) {
  const [ax] = VIEWS[view], uv = UV[view];
  let best = null;
  for (const g of mesh.groups.values()) {
    if (g.overlay) continue;
    for (let t = 0; t < g.idx.length; t += 3) {
      const P = [0, 1, 2].map((k) => { const i = g.idx[t + k] * 3; return [g.pos[i], g.pos[i + 1], g.pos[i + 2]]; });
      const [a, b, c] = P.map(uv), d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (Math.abs(d) < 1e-12) continue;
      const w1 = ((u - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (v - a[1])) / d, w2 = ((b[0] - a[0]) * (v - a[1]) - (u - a[0]) * (b[1] - a[1])) / d, w0 = 1 - w1 - w2;
      if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
      const h = P[0][ax] * w0 + P[1][ax] * w1 + P[2][ax] * w2;
      if (best === null || (sg > 0 ? h > best : h < best)) best = h;
    }
  }
  return best;
}

function shapeOf(f, where) {
  if (Array.isArray(f.outline)) {
    if (f.outline.length < 3 || !f.outline.every(fin2)) throw new Error(`${where}: outline must be 3+ points [[u,v],..] in the view`);
    return f.outline.map((p) => [Number(p[0]), Number(p[1])]);
  }
  if (!fin2(f.at)) throw new Error(`${where}: give the shape as outline:[[u,v],..], at:[u,v] + size:[a,b], or at:[u,v] + r (+ sides). usage: ${FEATURE_HELP}`);
  const [cu, cv] = f.at.map(Number);
  if (f.r !== undefined) {
    const r = Number(f.r), n = Math.max(3, Math.min(48, Math.round(Number(f.sides ?? 6)))), a0 = ((Number(f.turn ?? 0)) * Math.PI) / 180;
    if (!(r > 0)) throw new Error(`${where}: r must be > 0`);
    return Array.from({ length: n }, (_, i) => [cu + r * Math.cos(a0 + (i / n) * 2 * Math.PI), cv + r * Math.sin(a0 + (i / n) * 2 * Math.PI)]);
  }
  if (!fin2(f.size) || !(Number(f.size[0]) > 0) || !(Number(f.size[1]) > 0)) throw new Error(`${where}: size must be [a, b] > 0 (the box round at:[u,v])`);
  const a = Number(f.size[0]) / 2, b = Number(f.size[1]) / 2;
  const rd = f.kind === 'slot' ? Math.min(a, b) : Math.min(Number(f.round ?? 0), a, b);
  const rk = ((Number(f.kind === 'rib_row' ? 0 : f.rake ?? 0)) * Math.PI) / 180, co = Math.cos(rk), si = Math.sin(rk);
  let P;
  if (rd > 1e-9) {
    P = [];
    const n = 4;
    for (const [sx, sy, a0] of [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]]) for (let i = 0; i <= n; i++) { const t = ((a0 + (i / n) * 90) * Math.PI) / 180; P.push([sx * (a - rd) + rd * Math.cos(t), sy * (b - rd) + rd * Math.sin(t)]); }
    P = P.filter((p, i) => { const q = P[(i + P.length - 1) % P.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-9; });
  } else P = [[-a, -b], [a, -b], [a, b], [-a, b]];
  return P.map(([x, y]) => [cu + x * co - y * si, cv + x * si + y * co]);
}

/**
 * Apply features to a closed solid. o: {tex(color) -> texture, base: default texture}. Lengths are internal units.
 * -> {mesh, report:[{id, kind, built, triangles_added?, note?}]}
 */
export function applyFeatures(mesh0, features, o = {}) {
  if (!Array.isArray(features)) throw new Error(`features must be a list. usage: ${FEATURE_HELP}`);
  let mesh = mesh0;
  const bad = (m) => { const r = manifoldReport(m); return r.open + r.nonManifold + r.nonManifoldVertices + r.flipped; };
  const report = [];
  const b0 = mesh.bounds(), diag = Math.hypot(b0.max[0] - b0.min[0], b0.max[1] - b0.min[1], b0.max[2] - b0.min[2]) || 1;
  features.forEach((f, fi) => {
    const where = `features[${fi}]`;
    if (!f || typeof f !== 'object' || !FEATURE_KINDS.includes(f.kind)) throw new Error(`${where}: kind must be one of ${FEATURE_KINDS.join(', ')}. usage: ${FEATURE_HELP}`);
    const view = f.view ?? 'side';
    if (!VIEWS[view]) throw new Error(`${where}: view must be "side" ([z, y]), "top" ([x, z]) or "front" ([x, y])`);
    const sideKey = f.side ?? '+';
    if (!['+', '-', 'both'].includes(sideKey)) throw new Error(`${where}: side must be "+", "-" or "both" (which face of the body the feature starts from)`);
    const id = typeof f.id === 'string' && f.id ? f.id : `${f.kind}_${fi}`;
    const tex = f.color !== undefined && o.tex ? o.tex(f.color) : o.base;
    const [ax] = VIEWS[view];
    const num = (key, need) => { const v = Number(f[key]); if (f[key] === undefined) { if (need) throw new Error(`${where} (${f.kind}): needs ${key}`); return undefined; } if (!(v > 0)) throw new Error(`${where}: ${key} must be > 0`); return v; };
    const before = mesh.triangles, bd0 = bad(mesh);
    let built = 0, note = null;
    for (const sg of sideKey === 'both' ? [1, -1] : [sideKey === '-' ? -1 : 1]) {
      const b = mesh.bounds(), far = sg > 0 ? b.max[ax] + diag * 0.05 : b.min[ax] - diag * 0.05;
      const span = (dA, dB) => (dA < dB ? [dA, dB] : [dB, dA]);
      const surf = (P) => { const c = [P.reduce((s, p) => s + p[0], 0) / P.length, P.reduce((s, p) => s + p[1], 0) / P.length]; return surfaceAt(mesh, view, c[0], c[1], sg) ?? (sg > 0 ? b.max[ax] : b.min[ax]); };
      const adds = [], cuts = [];
      const mk = (P, dA, dB) => { const m = prism(view, P, ...span(dA, dB), tex, id); if (!m) throw new Error(`${where}: the outline crosses itself; draw it as one simple loop`); return m; };
      if (f.kind === 'pocket' || f.kind === 'step' || f.kind === 'slot') { const P = shapeOf(f, where), d = num('depth', true), s0 = surf(P); cuts.push(mk(P, s0 - sg * d, far)); }
      else if (f.kind === 'through') { const P = shapeOf(f, where); cuts.push(mk(P, b.min[ax] - diag * 0.05, b.max[ax] + diag * 0.05)); }
      else if (f.kind === 'boss') { const P = shapeOf(f, where), h = num('height', true), s0 = surf(P); adds.push(mk(P, s0 - sg * Math.min(h, diag * 0.01), s0 + sg * h)); }
      else if (f.kind === 'rib_row') {
        if (!fin2(f.at) || !fin2(f.size)) throw new Error(`${where} (rib_row): needs at:[u,v] and size:[a,b] (the patch the ribs cover), count, and depth (grooves) or height (raised bars)`);
        const n = Math.max(1, Math.min(64, Math.round(Number(f.count ?? 5)))), [cu, cv] = f.at.map(Number), [sa, sb] = f.size.map(Number);
        const pitch = sa / n, w = Math.min(num('w') ?? pitch * 0.5, pitch * 0.9), rk = Math.tan(((Number(f.rake ?? 0)) * Math.PI) / 180), sh = (rk * sb) / 2;
        const d = num('depth'), h = num('height');
        if (d === undefined && h === undefined) throw new Error(`${where} (rib_row): needs depth (grooves cut into the body) or height (bars raised from it)`);
        const s0 = surf([[cu - sa / 2, cv - sb / 2], [cu + sa / 2, cv - sb / 2], [cu + sa / 2, cv + sb / 2], [cu - sa / 2, cv + sb / 2]]);
        for (let i = 0; i < n; i++) {
          // grooves sit between the ribs when cutting; bars sit on the pitch when raising
          const c = cu - sa / 2 + pitch * (i + 0.5), P = [[c - w / 2 - sh, cv - sb / 2], [c + w / 2 - sh, cv - sb / 2], [c + w / 2 + sh, cv + sb / 2], [c - w / 2 + sh, cv + sb / 2]];
          if (d !== undefined) cuts.push(mk(P, s0 - sg * d, far)); else adds.push(mk(P, s0 - sg * Math.min(h, diag * 0.01), s0 + sg * h));
        }
      } else if (f.kind === 'rail' || f.kind === 'chamfer_edge') {
        if (!Array.isArray(f.line) || f.line.length !== 2 || !f.line.every(fin2)) throw new Error(`${where} (${f.kind}): needs line:[[u,v],[u,v]] in the view`);
        const [A, B] = f.line.map((p) => [Number(p[0]), Number(p[1])]), L = Math.hypot(B[0] - A[0], B[1] - A[1]);
        if (!(L > 1e-9)) throw new Error(`${where}: the line has no length`);
        const t = [(B[0] - A[0]) / L, (B[1] - A[1]) / L], nrm = [-t[1], t[0]];
        if (f.kind === 'rail') {
          const w = num('w', true), h = num('height', true), s0 = surf([A, B, [(A[0] + B[0]) / 2 + nrm[0] * 1e-6, (A[1] + B[1]) / 2 + nrm[1] * 1e-6]]);
          const bar = (l0, l1, hw) => [[A[0] + t[0] * l0 - nrm[0] * hw, A[1] + t[1] * l0 - nrm[1] * hw], [A[0] + t[0] * l1 - nrm[0] * hw, A[1] + t[1] * l1 - nrm[1] * hw], [A[0] + t[0] * l1 + nrm[0] * hw, A[1] + t[1] * l1 + nrm[1] * hw], [A[0] + t[0] * l0 + nrm[0] * hw, A[1] + t[1] * l0 + nrm[1] * hw]];
          adds.push(mk(bar(0, L, w / 2), s0 - sg * Math.min(h, diag * 0.01), s0 + sg * h));
          const n = Math.max(0, Math.min(64, Math.round(Number(f.slots ?? 0))));
          if (n) { const pitch = L / n, sw = Math.min(num('slot_w') ?? pitch * 0.4, pitch * 0.8), sd = Math.min(num('slot_depth') ?? h * 0.6, h); for (let i = 0; i < n; i++) { const c = pitch * (i + 0.5); cuts.push(mk(bar(c - sw / 2, c + sw / 2, w * 0.75), s0 + sg * (h - sd), s0 + sg * h * 3 + sg * diag * 0.02)); } }
        } else {
          const R = diag * 2, P = [[A[0] - t[0] * R, A[1] - t[1] * R], [B[0] + t[0] * R, B[1] + t[1] * R], [B[0] + t[0] * R + nrm[0] * R, B[1] + t[1] * R + nrm[1] * R], [A[0] - t[0] * R + nrm[0] * R, A[1] - t[1] * R + nrm[1] * R]];
          const d = num('depth');
          if (d === undefined) cuts.push(mk(P, b.min[ax] - diag * 0.05, b.max[ax] + diag * 0.05)); else cuts.push(mk(P, (sg > 0 ? b.max[ax] : b.min[ax]) - sg * d, far));
        }
      }
      // adds first (a rail's bar), then the cuts (its slots); a step that would open the solid is not taken
      let next = mesh;
      try {
        if (adds.length) next = unionAll([next, ...adds]).mesh;
        if (cuts.length) next = subtractAll(next, cuts).mesh;
      } catch { next = null; }
      if (next && next.triangles > 0 && bad(next) <= bd0) { mesh = next; built++; }
      else if (adds.length + cuts.length > 1) {
        // all at once left a defect: one tool at a time, and a tool that cannot be applied alone is left out
        let ok = 0;
        for (const [list, cut] of [[adds, false], [cuts, true]]) for (const tool of list) {
          let m1 = null;
          try { m1 = cut ? subtractAll(mesh, [tool]).mesh : unionAll([mesh, tool]).mesh; } catch { m1 = null; }
          if (m1 && m1.triangles > 0 && bad(m1) <= bd0) { mesh = m1; ok++; }
        }
        if (ok) built++;
        if (ok < adds.length + cuts.length) note = `${id}: ${adds.length + cuts.length - ok} of ${adds.length + cuts.length} pieces were not built on the ${sg > 0 ? '+' : '-'} side (they would leave the body open); move them off other features or make them shallower`;
      } else note = `${id}: not built on the ${sg > 0 ? '+' : '-'} side (it would leave the body open or empty); make it smaller, shallower, or keep it inside the body`;
    }
    report.push({ id, kind: f.kind, built: built > 0, triangles_added: mesh.triangles - before, ...(note ? { note } : {}) });
  });
  return { mesh, report };
}
