// z_fighting: coplanar faces of different parts that overlap (they fight for the same depth).
//
// Every triangle queries the model BVH with its box padded by the class z-fight distance. A
// candidate from another part counts when the planes are parallel (within 3 deg), all its corners
// lie within that distance of the triangle's plane and the two triangles overlap in that plane
// (convex clip of the projections). Same-facing overlaps always flicker; opposite-facing ones only
// show when one part is see-through (glass, opacity, double_sided): otherwise they are the hidden
// contact faces of parts resting on each other and are not reported. A same-facing overlap with a
// closed solid part right in front of it (both faces covered, e.g. two parts standing on one deck)
// is hidden too (metrics.hidden_area). A see-through part (glass, water) resting flush on an opaque one,
// or a decal flush on its support, is an overlay (metrics.overlay_area), not a fight. Pairs whose total overlap area is below the class minimum are
// ignored. Pairs that interpenetrate (ctx.overlapping, from that check) are left to it unless it keeps
// them as designed (ctx.overlapKept: a socketed part flush with its seat still flickers), pairs inside
// one kit assembly are the kit's. Fix candidates offset either part when the move keeps the design
// (fixes.js moveCheck: no rig node / socket / clip / pose target, centred parts stay centred, an array
// only when every copy shares the plane); when none does, an unrotated box changes its size along the
// plane's normal instead (a socketed magazine, a clip-animated door panel). Each is verified before it
// is shown.
import { triNormal } from '../../../meshkit.js';
import { moveFix, setFix, advice, cand, nm, moveWords, landing, moveCheck, rigBound, allRigBound, copiesOf, copiesAlike, lenF, lenN, powF } from '../fixes.js';

const COS_PAR = Math.cos((3 * Math.PI) / 180);

export default {
  id: 'z_fighting',
  title: 'coplanar overlapping faces of different parts',
  geometry: true,
  cost: '~1 s per 100k triangles (time budget, see budget_ms)',
  applies: (ctx) => (ctx.parts.filter((q) => q.tris.length).length >= 2 ? true : 'fewer than two parts with geometry'),
  run(ctx) {
    const { soup: S, parts, spec } = ctx;
    const eps = spec.zfight;
    const bvh = ctx.bvh();
    const nrm = new Float64Array(S.nt * 3);
    for (let t = 0; t < S.nt; t++) { const n = triNormal(S.P, S.T, t), l = Math.hypot(n[0], n[1], n[2]) || 1; nrm[t * 3] = n[0] / l; nrm[t * 3 + 1] = n[1] / l; nrm[t * 3 + 2] = n[2] / l; }
    const pi = (t) => ctx.pi(t);
    const pairs = new Map();
    const topo = ctx.topology(), delta = Math.max(2 * spec.contact, 4 * eps);
    const covered = (c, n) => {
      const p = [c[0] + n[0] * delta, c[1] + n[1] * delta, c[2] + n[2] * delta];
      return ctx.boxes().at(p).some((j) => parts[j].solid && topo.get(j)?.closed && ctx.inside(parts[j], p, true));
    };
    let truncated = 0, t = 0, hiddenArea = 0, overlayArea = 0;
    for (; t < S.nt; t++) {
      if ((t & 1023) === 0 && performance.now() > ctx.deadline) { truncated = S.nt - t; break; }
      const pa = pi(t);
      if (pa < 0) continue;
      const A = [0, 1, 2].map((c) => ctx.point(S.T[t * 3 + c]));
      const mn = [0, 1, 2].map((k) => Math.min(A[0][k], A[1][k], A[2][k]) - eps), mx = [0, 1, 2].map((k) => Math.max(A[0][k], A[1][k], A[2][k]) + eps);
      const n = [nrm[t * 3], nrm[t * 3 + 1], nrm[t * 3 + 2]];
      for (const u of bvh.overlap(mn, mx)) {
        if (u <= t) continue;
        const pb = pi(u);
        if (pb === pa || pb < 0) continue;
        const c = n[0] * nrm[u * 3] + n[1] * nrm[u * 3 + 1] + n[2] * nrm[u * 3 + 2];
        if (Math.abs(c) < COS_PAR) continue;
        const B = [0, 1, 2].map((k) => ctx.point(S.T[u * 3 + k]));
        let far = 0;
        for (const p of B) far = Math.max(far, Math.abs(n[0] * (p[0] - A[0][0]) + n[1] * (p[1] - A[0][1]) + n[2] * (p[2] - A[0][2])));
        if (far > eps) continue;
        const same = c > 0;
        if (!same && !parts[pa].seeThrough && !parts[pb].seeThrough) continue;
        const { area, c: cc } = clipArea(A, B, n);
        if (area <= 1e-9) continue;
        // an overlay: a see-through surface (glass, water) resting flush on an opaque support (back to
        // back), or a decal flush on one (same facing): materials of different kinds, laid on (review 6 L2)
        if (overlay(parts[pa], parts[pb], same)) { overlayArea += area; continue; }
        // covered: a closed solid part sits right in front of the shared face (both faces hidden)
        if (same && covered(cc, n)) { hiddenArea += area; continue; }
        const key = pa < pb ? `${pa}|${pb}` : `${pb}|${pa}`;
        const r = pairs.get(key) || { a: Math.min(pa, pb), b: Math.max(pa, pb), area: 0, same: 0, opp: 0, dist: 0, at: null, best: 0, n: null, ta: -1, tb: -1, ks: new Map() };
        r.area += area; if (same) r.same += area; else r.opp += area;
        // the copies of each part in the shared plane (a move of a part's at moves them all)
        for (const [pp, tt] of [[pa, t], [pb, u]]) { const s = r.ks.get(pp) || new Set(); s.add(ctx.pieceOf(tt)?.k ?? 0); r.ks.set(pp, s); }
        r.dist = Math.max(r.dist, far);
        if (area > r.best) { r.best = area; r.at = cc; r.n = pa === r.a || same ? n : n.map((v) => -v); r.ta = pa === r.a ? t : u; r.tb = pa === r.a ? u : t; } // normal of part a's face
        pairs.set(key, r);
      }
    }
    const issues = [], kit = [];
    let suppressed = 0;
    const vb = (q) => [0, 1, 2].reduce((s, k) => s * Math.max(1e-9, q.bounds.max[k] - q.bounds.min[k]), 1);
    // strictly between the z-fight distance and the contact distance: no longer coplanar, still touching
    const offset = spec.zfight_offset;
    for (const r of [...pairs.values()].sort((x, y) => y.area - x.area || x.a - y.a || x.b - y.b)) {
      if (r.area < spec.zfight_area) continue;
      const A = parts[r.a], B = parts[r.b];
      // the faces of two overlapping parts: interpenetration reports (and fixes) the overlap itself;
      // not when it keeps the pair as designed (a socketed magazine flush with the receiver's top still
      // flickers there)
      const key = `${r.a}|${r.b}`;
      if (ctx.overlapping && ctx.overlapping.has(key) && !ctx.overlapKept?.has(key)) { suppressed++; continue; }
      if (A.kit && B.kit && A.kit.part === B.kit.part) { kit.push({ type: A.kit.type, part: A.kit.part, what: 'overlaps', n: 1 }); continue; }
      const small = vb(A) <= vb(B) ? A : B, other = small === A ? B : A;
      const same = r.same >= r.opp;
      // same facing: push a part out along its face normal (it leaves the shared plane);
      // back to back: pull it away from the other face (against its own normal)
      const nA = r.n, nB = same ? r.n : r.n.map((v) => -v);
      const out = (q) => { const n0 = q === A ? nA : nB; return (same ? n0 : n0.map((v) => -v)).map((v) => v * offset); };
      const tri = (q) => ctx.pieceOf(q === A ? r.ta : r.tb);
      const gen = () => {
        const cands = [], refused = [];
        for (const q of [small, other]) {
          const pc = tri(q);
          if (!pc) continue;
          // the move keeps the design (a rig node, socket / clip / pose target stays; a centred part
          // stays centred; an array moves only when every copy is in the shared plane)
          // (joints: false: a joint's contact is by design, its flicker is not; the free partner may change)
          const why = moveCheck(ctx, pc, out(q), { other: q === A ? B : A, copies: { n: r.ks.get(q.i)?.size || 1, of: pc.n || 1 }, joints: false });
          if (why) { refused.push(`${nm(q.label)}: ${why}`); continue; }
          const f = moveFix(ctx, [{ i: q.i, k: pc.k ?? (pc.n > 1 ? null : 0), d: out(q) }]);
          if (f) cands.push(copiesAlike(ctx, cand(f, `move ${nm(q.label)} ${moveWords(ctx, out(q))}${landing(f, q.target)} off the plane it shares with ${nm((q === A ? B : A).label)}: `), q, out(q), r.ks.get(q.i)?.size || 1));
        }
        // no move keeps the design: an unrotated box that is NOT rig-bound (the rig rule: a socketed,
        // parented or animated part is never resized) changes its size along the plane's normal instead.
        // A box stands on its at: along y only its top face moves (the bottom stays); along x / z it is
        // centred, so both side faces move. The text names the face that moves.
        if (!cands.length) for (const q of [small, other]) {
          if (rigBound(ctx, q)) continue;
          const sp = q.src !== null && q.src !== undefined ? ctx.def0.parts[q.src] : null;
          if (!sp || sp.type !== 'box' || sp.rotate || sp.transform || q.target === null || q.target === undefined) continue;
          const k = [0, 1, 2].reduce((a, j) => (Math.abs(r.n[j]) > Math.abs(r.n[a]) ? j : a), 0);
          if (Math.abs(r.n[k]) < 0.999) continue;
          const dim = 'whd'[k], v = Number(sp[dim]);
          if (!Number.isFinite(v) || !q.bounds) continue;
          // the face of q in the shared plane: its top / bottom (y) or a side (x, z)
          const plane = r.at[k], top = Math.abs(q.bounds.max[k] - plane) <= Math.abs(q.bounds.min[k] - plane);
          if (k === 1 && !top) continue; // the bottom face only moves with the box (a move, refused above)
          const n = copiesOf(ctx, q.target), every = n > 1 ? (r.ks.get(q.i)?.size || 1) >= n : true;
          if (!every) continue;
          for (const sg of [-1, 1]) {
            const dv = (k === 1 ? 1 : 2) * offset * sg, nv = Math.round((v + dv) * 1e4) / 1e4;
            if (nv <= 0) continue;
            const face = k === 1 ? `the top face moves ${sg < 0 ? 'down' : 'up'} ${lenF(ctx, offset, 3)} ${spec.unit}; the bottom stays` : `both ${'xyz'[k]} side faces move ${sg < 0 ? 'in' : 'out'} ${lenF(ctx, offset, 3)} ${spec.unit}; the centre stays`;
            const c = cand(setFix(ctx, q.target, { [dim]: nv }), `make ${nm(q.label)} ${dim} ${lenN(ctx, v)} -> ${lenN(ctx, nv)}${n > 1 ? ` (all ${n} copies)` : ''} (${face}) so its face leaves the plane it shares with ${nm((q === A ? B : A).label)}: `);
            if (c && n > 1) c.allCopies = true;
            cands.push(c);
          }
        }
        const words = refused.length === 2
          ? `change the size of ${nm(small.label)} by hand so its face sits ${lenF(ctx, offset, 3)} ${spec.unit} inside or outside ${nm(other.label)} (only one face shows there); no move keeps the design (${refused.join('; ')})`
          : `offset ${nm(small.label)} ${lenF(ctx, offset, 3)} ${spec.unit} off the shared plane, or sink / shrink it so only one face shows${refused.length ? ` (${refused.join('; ')})` : ''}`;
        return { cands, advice: advice(words) };
      };
      const rigAll = allRigBound(ctx, [A, B], { joints: false });
      if (rigAll) {
        issues.push({
          severity: 'info', parts: [A.label, B.label], where: { at: r.at },
          measure: { area: r.area, distance: r.dist, facing: same ? 'same' : 'opposite' },
          message: `${nm(A.label)} and ${nm(B.label)} share a plane over ${powF(ctx, r.area, 2)} ${spec.unit}^2: ${rigAll}`,
          fix: `nothing to do by the critique: ${rigAll}; offset or resize one of them by hand if the flicker shows`, fix_kind: 'advice',
          _key: `z_fighting|${[A.label, B.label].map(String).sort().join('|')}`, _labels: [A.label, B.label], _rank: r.area,
        });
        continue;
      }
      issues.push({
        severity: same ? 'error' : 'warning', parts: [A.label, B.label], where: { at: r.at },
        measure: { area: r.area, distance: r.dist, facing: same ? 'same' : 'opposite' },
        message: `${nm(A.label)} and ${nm(B.label)} share a plane over ${powF(ctx, r.area, 2)} ${spec.unit}^2 (${same ? 'same facing: flickers' : 'back to back, visible through the see-through part'})`,
        _key: `z_fighting|${[A.label, B.label].map(String).sort().join('|')}`, _labels: [A.label, B.label], _gen: gen,
        _rank: r.area,
      });
    }
    return { issues, kit, metrics: { distance: eps, min_area: spec.zfight_area, pairs: pairs.size, hidden_area: hiddenArea, ...(overlayArea ? { overlay_area: overlayArea } : {}), ...(suppressed ? { overlapping_pairs: suppressed } : {}), ...(truncated ? { truncated_triangles: truncated, why: `time budget ${spec.budget_ms} ms (budget_ms raises it)` } : {}) } };
  },
};

/** Overlap of two (near) coplanar triangles projected on the plane with normal n: {area, c (a point of the overlap, 3D)}. */
function clipArea(A, B, n) {
  const ax = Math.abs(n[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];
  const e1 = norm(cross(n, ax)), e2 = cross(n, e1);
  const pr = (p) => [p[0] * e1[0] + p[1] * e1[1] + p[2] * e1[2], p[0] * e2[0] + p[1] * e2[1] + p[2] * e2[2]];
  let poly = A.map(pr);
  const clip = B.map(pr);
  // counter-clockwise clip polygon
  if (signed(clip) < 0) clip.reverse();
  for (let i = 0; i < 3 && poly.length; i++) {
    const p = clip[i], q = clip[(i + 1) % 3];
    const side = (v) => (q[0] - p[0]) * (v[1] - p[1]) - (q[1] - p[1]) * (v[0] - p[0]);
    const out = [];
    for (let j = 0; j < poly.length; j++) {
      const c = poly[j], d = poly[(j + 1) % poly.length], sc = side(c), sd = side(d);
      if (sc >= 0) out.push(c);
      if ((sc >= 0) !== (sd >= 0)) { const k = sc / (sc - sd); out.push([c[0] + (d[0] - c[0]) * k, c[1] + (d[1] - c[1]) * k]); }
    }
    poly = out;
  }
  if (poly.length < 3) return { area: 0, c: null };
  let cx = 0, cy = 0;
  for (const p of poly) { cx += p[0]; cy += p[1]; }
  cx /= poly.length; cy /= poly.length;
  const h = n[0] * A[0][0] + n[1] * A[0][1] + n[2] * A[0][2];
  return { area: Math.abs(signed(poly)), c: [0, 1, 2].map((k) => e1[k] * cx + e2[k] * cy + n[k] * h) };
}
const signed = (P) => { let s = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** The kind of a surface: decal, clear (glass, water, opacity / transmission) or opaque. */
const kindOf = (q) => (q.type === 'decal' || q.p?.decal ? 'decal' : q.seeThrough ? 'clear' : 'opaque');
/** A laid-on overlay, not a fight: one opaque part and one clear part back to back, or a decal on the same facing as its support. */
function overlay(a, b, same) {
  const ka = kindOf(a), kb = kindOf(b);
  if (ka === kb || (ka !== 'opaque' && kb !== 'opaque')) return false;
  const k = ka === 'opaque' ? kb : ka;
  return same ? k === 'decal' : true;
}
