// interpenetration: solid parts (or mirror / array copies of one part) whose shells overlap in
// volume with no boolean / merge relation between them.
//
// Broad phase: sweep and prune of the piece boxes (a piece = a part, or one mirror / array copy of
// it); a pair whose box intersection is thinner than the class tolerance on any axis can only touch,
// so it is dropped. Narrow phase per pair: points in the box intersection (a grid of up to G cells,
// G shrinking as pairs grow) plus surface points of each piece inside it are tested against the
// other (winding ray on its BVH: one ray for closed shells, a three-ray majority otherwise). The
// points inside both give the overlap region: the grid share times the box volume is the VOLUME;
// the thinnest side of the region's box is MAX_DEPTH and DEPTH, the mean thickness, is volume / the
// region's two larger sides (at most max_depth). Overlaps whose depth is under the class tolerance
// are designed (sunk-in seams) and ignored. Every reported pair is confirmed on the real triangles
// (surfaces crossing, or one piece wholly inside the other; touching is not an overlap). Fix
// candidates (generated only for shown issues, verified by index.js before one is emitted) are
// measured on the triangles too: short axis moves to true face contact (geom.js separation), then a
// union when both parts are opaque and free. Pairs inside one kit assembly copy are the kit's (info).
// Open shells make the inside test approximate: such pairs are at most warnings.
// Copies of one part overlapping each other are one issue per part. Consumed boolean cutters have no
// shell (their faces belong to the target); def.merge models are not checked.
import { moveFix, unionFix, setFix, advice, cand, nm, rnd } from '../fixes.js';
import { piecesOverlap, separation, enclosed } from '../geom.js';

export default {
  id: 'interpenetration',
  title: 'parts overlapping in volume without a union',
  geometry: true,
  cost: '~1-4 s for a 600-part ship (time budget, see budget_ms)',
  applies(ctx) {
    if (ctx.def.merge && (ctx.def.merge === true || ctx.def.merge.internal !== false)) return 'merge:true drops the hidden triangles of overlapping parts (the overlap is resolved at build)';
    return ctx.pieces().filter((pc) => pc.q.solid).length >= 2 ? true : 'fewer than two solid parts';
  },
  run(ctx) {
    const { spec, soup: S } = ctx;
    const pieces = ctx.pieces().filter((pc) => pc.q.solid && pc.bounds);
    const topo = ctx.topology();
    const closed = (pc) => !!topo.get(pc.q.i)?.closed;
    const inside = (pc, p) => ctx.inside(pc, p, closed(pc));
    const eps = Math.max(1e-6, 1e-7 * ctx.diag), skin = spec.contact / 2;
    // boolean relations: target <-> joined part (by part index)
    const rel = new Set();
    for (const r of ctx.built.parts || []) if (r.boolean) { rel.add(`${r.i}|${r.boolean.target}`); rel.add(`${r.boolean.target}|${r.i}`); }
    const tol = spec.interpen;
    const order = [...pieces].sort((a, b) => a.bounds.min[0] - b.bounds.min[0] || a.id - b.id);
    const pairs = [];
    for (let x = 0; x < order.length; x++) {
      const A = order[x];
      for (let y = x + 1; y < order.length; y++) {
        const B = order[y];
        if (B.bounds.min[0] > A.bounds.max[0] - tol) break;
        if (A.q === B.q && (A.k === null || B.k === null)) continue;
        if (rel.has(`${A.q.i}|${B.q.i}`)) continue;
        const mn = [0, 1, 2].map((k) => Math.max(A.bounds.min[k], B.bounds.min[k])), mx = [0, 1, 2].map((k) => Math.min(A.bounds.max[k], B.bounds.max[k]));
        if ([0, 1, 2].some((k) => mx[k] - mn[k] <= tol)) continue;
        const vol = (mx[0] - mn[0]) * (mx[1] - mn[1]) * (mx[2] - mn[2]);
        pairs.push({ A, B, mn, mx, vol });
      }
    }
    // biggest candidate overlaps first, so a time-budget stop drops the least important pairs
    pairs.sort((a, b) => b.vol - a.vol || a.A.id - b.A.id || a.B.id - b.B.id);
    const G = Math.max(27, Math.min(512, Math.floor(400000 / Math.max(1, pairs.length))));
    let tested = 0, truncated = 0, unconfirmed = 0, selfCompared = 0;
    const hits = new Map();
    for (const pr of pairs) {
      if (performance.now() > ctx.deadline) { truncated = pairs.length - tested; break; }
      tested++;
      if (pr.A.q === pr.B.q) selfCompared++;
      const r = overlap(ctx, pr, G, topo);
      if (!r || r.depth <= tol) continue;
      // confirm on the real triangles: sampled inside tests on open or touching shells can be fooled
      const deep = r.grid.some((p) => !pr.A.bvh.closest(p, skin) && !pr.B.bvh.closest(p, skin));
      if (!deep && !piecesOverlap(S, pr.A, pr.B, [0, 0, 0], inside, eps, skin)) { unconfirmed++; continue; }
      const key = pr.A.q === pr.B.q ? `self|${pr.A.q.i}` : `${Math.min(pr.A.q.i, pr.B.q.i)}|${Math.max(pr.A.q.i, pr.B.q.i)}`;
      const h = hits.get(key) || { list: [] };
      h.list.push({ ...pr, r });
      hits.set(key, h);
    }
    const issues = [], kit = [];
    ctx.overlapping = new Set();
    const vb = (b) => [0, 1, 2].reduce((s, k) => s * Math.max(1e-9, b.max[k] - b.min[k]), 1);
    const size = (pc) => (closed(pc) ? shellVolume(S, pc) : vb(pc.bounds));
    for (const [key, h] of hits) {
      h.list.sort((a, b) => b.r.volume - a.r.volume || a.A.id - b.A.id);
      const w = h.list[0], { r } = w;
      ctx.overlapping.add(`${w.A.q.i}|${w.B.q.i}`); ctx.overlapping.add(`${w.B.q.i}|${w.A.q.i}`);
      // two pieces of one kit assembly: the kit's business (one info line per kit type, not scored)
      if (w.A.q.kit && w.B.q.kit && w.A.q.kit.part === w.B.q.kit.part && (w.A.k ?? 0) === (w.B.k ?? 0)) { kit.push({ type: w.A.q.kit.type, part: w.A.q.kit.part, what: 'overlaps', n: 1 }); continue; }
      if (key.startsWith('self|')) { issues.push(selfIssue(ctx, w, h.list.length)); continue; }
      // the smaller piece moves (shell volume when closed: a rotated thin beam has a big box)
      const [big, small] = size(w.A) >= size(w.B) ? [w.A, w.B] : [w.B, w.A];
      const smallDim = Math.min(...[0, 1, 2].map((k) => small.bounds.max[k] - small.bounds.min[k]).filter((v) => v > 1e-9));
      const sev = r.depth > 0.25 * smallDim && !r.open ? 'error' : 'warning';
      const contained = enclosed(S, big, small, [0, 0, 0], inside, skin);
      issues.push({
        severity: sev, parts: [big.label, small.label], ...(big.k !== null || small.k !== null ? { copies: [big.k, small.k] } : {}), where: { bbox: { min: r.min, max: r.max } },
        measure: { depth: r.depth, max_depth: r.max_depth, axis: 'xyz'[r.axis], volume: r.volume, of_smaller: Math.min(1, r.volume / size(small)), ...(contained ? { contained: true } : {}), ...(h.list.length > 1 ? { piece_pairs: h.list.length } : {}), ...(r.open ? { open_shell: true } : {}) },
        message: `${nm(small.label)} ${contained ? 'sits wholly inside' : `sinks ${r.depth.toFixed(2)} ${spec.unit} into`} ${nm(big.label)} (~${r.volume.toFixed(0)} ${spec.unit}^3, no boolean between them): crossing shells show a hard seam`,
        _key: `interpenetration|${[big.label, small.label].map(String).sort().join('|')}`, _labels: [big.label, small.label],
        _gen: () => fixCandidates(ctx, { big, small, r, contained, inside, eps, skin }),
        _rank: r.volume,
      });
    }
    const uncompared = ctx.parts.filter((q) => q.solid && (ctx.built.parts || []).find((x) => x.i === q.i)?.copies > 1 && q.pieces.length === 1).length;
    return { issues, kit, metrics: { tolerance: tol, candidate_pairs: pairs.length, tested, ...(truncated ? { truncated, why: `time budget ${spec.budget_ms} ms (budget_ms raises it)` } : {}), grid: G, overlapping: issues.length, ...(unconfirmed ? { unconfirmed } : {}), copies_compared: selfCompared, ...(uncompared ? { copies_not_compared: uncompared } : {}) } };
  },
};

const vecText = (ctx, v) => `by [${v.map((x) => rnd(ctx, x)).join(',')}]`;

/**
 * Candidate edits for an overlap, in the order of preference (each is verified before it is shown):
 * short moves to contact (under half the part's size along the move: the small part, then the big
 * one back), each also at the z-fight offset beyond contact; then a union when both parts are opaque
 * and free (no rig node, socket, clip or pose); the advice says what is left when none verifies.
 */
function fixCandidates(ctx, { big, small, r, contained, inside, eps, skin }) {
  const { spec, soup: S } = ctx;
  const sep = separation(S, big, small, { inside, eps, skin, prec: spec.contact / 8, overlapping: true, deadline: ctx.deadline });
  const cands = [];
  // a part's size: its largest extent (a short move is under half of it)
  const size = (pc) => Math.max(...[0, 1, 2].map((k) => pc.bounds.max[k] - pc.bounds.min[k]));
  const longMoves = [];
  for (const c of sep.candidates) {
    const d = c.dir.map((v) => v * c.s), dOff = c.dir.map((v) => v * (c.s + spec.zfight_offset));
    if (c.s >= 0.5 * size(small)) { longMoves.push({ c, d }); continue; }
    for (const dd of c.contact ? [d, dOff] : [d]) {
      const f = moveFix(ctx, [{ i: small.q.i, k: small.k, d: dd }]);
      if (f) cands.push(cand(f, `move ${nm(small.label)} out of ${nm(big.label)} (to contact, ${rnd(ctx, Math.hypot(...dd))} ${spec.unit}): `));
      const back = moveFix(ctx, [{ i: big.q.i, k: big.k, d: dd.map((v) => -v) }]);
      if (back && c.s < 0.5 * size(big)) cands.push(cand(back, `move ${nm(big.label)} off ${nm(small.label)} (to contact, ${rnd(ctx, Math.hypot(...dd))} ${spec.unit}): `));
    }
  }
  const u = !r.open ? unionFix(ctx, big.q, small.q) : { f: null, why: 'an open shell cannot be joined' };
  if (u.f) cands.push(cand(u.f, `${nm(small.label)} ${contained ? 'sits wholly inside' : 'passes deep into'} ${nm(big.label)}: merge it: `, ` (merges ${nm(small.label)} into ${nm(big.label)}: ${nm(small.label)} stops being a separate part)`, { [small.label]: big.label }));
  const best = longMoves[0];
  const adv = `${nm(small.label)} ${contained ? 'sits wholly inside' : 'overlaps'} ${nm(big.label)}`
    + `${best ? `; the shortest clear move is ${vecText(ctx, best.d)} ${spec.unit} (more than half its size)` : ''}`
    + `${u.f ? '' : `; no union: ${u.why}`}`
    + `${small.q.assembly ? `; it is ${small.q.assembly.on_hull ? `placed on_hull by part ${JSON.stringify(small.q.assembly.part)} (its lift moves it)` : `generated by ${small.q.assembly.type} assembly ${JSON.stringify(small.q.assembly.part)}`}` : ''}`
    + '; shorten or reshape one of them, or delete the hidden one';
  return { cands: cands.filter(Boolean).slice(0, 8), advice: advice(adv), measure: { clear_move: sep.s } };
}

/** Copies of one part overlapping each other (mirror copies across their plane, array copies). */
function selfIssue(ctx, w, n) {
  const { A, r } = w, q = A.q, p = q.p, spec = ctx.spec;
  const axes = p.mirror === undefined || p.mirror === null || p.mirror === false ? [] : [...new Set([].concat(p.mirror).map((v) => String(v).toLowerCase()))];
  const gen = () => {
    const cands = [];
    if (axes.length === 1 && !p.array && q.target !== null && q.target !== undefined) {
      const a = 'xyz'.indexOf(axes[0]), c0 = q.pieces[0], plane = (ctx.built.shift || [0, 0, 0])[a];
      const lo = c0.bounds.min[a] - plane, hi = c0.bounds.max[a] - plane;
      if (Math.abs(lo + hi) <= spec.contact) cands.push(cand(setFix(ctx, q.target, { mirror: null }), '', ' (the copies coincide: one is enough)'));
      const d = [0, 0, 0];
      d[a] = lo + hi > 0 ? -lo : -hi;
      const f = moveFix(ctx, [{ i: q.i, k: 0, d }]);
      if (f) cands.push(cand(f, '', ` (the copies then meet at the ${axes[0]} = 0 plane)`));
    }
    return { cands, advice: advice(`${p.array ? 'widen array.step (or the radius about the centre) so the copies stop overlapping, or use fewer copies' : 'move the part off its mirror plane so the copies stop overlapping'}${q.assembly ? ` (generated by ${q.assembly.type} assembly ${JSON.stringify(q.assembly.part)})` : ''}`) };
  };
  return {
    severity: 'warning', part: q.label, copies: [w.A.k, w.B.k], where: { bbox: { min: r.min, max: r.max } },
    measure: { depth: r.depth, max_depth: r.max_depth, axis: 'xyz'[r.axis], volume: r.volume, piece_pairs: n },
    message: `${n} pair${n === 1 ? '' : 's'} of ${p.array ? 'array' : 'mirror'} copies of ${nm(q.label)} overlap each other (worst ${r.depth.toFixed(2)} ${spec.unit} deep): doubled faces and seams`,
    _key: `interpenetration|self|${q.label}`, _labels: [q.label], _gen: gen,
    _rank: r.volume,
  };
}

/** Overlap region of a candidate pair: {depth (mean thickness), max_depth (thinnest side of its box), axis, volume, open, min, max} | null. */
function overlap(ctx, { A, B, mn, mx, vol }, G, topo) {
  const S = ctx.soup;
  const cA = !!topo.get(A.q.i)?.closed, cB = !!topo.get(B.q.i)?.closed;
  const ext = [0, 1, 2].map((k) => mx[k] - mn[k]);
  const s = Math.cbrt(vol / G);
  const n = ext.map((e) => Math.max(1, Math.min(64, Math.round(e / s))));
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  let both = 0, total = 0, gridIn = 0;
  const grid = [];
  const hit = (p, pad) => { for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k] - pad[k]); hi[k] = Math.max(hi[k], p[k] + pad[k]); } };
  const half = ext.map((e, k) => e / n[k] / 2), zero = [0, 0, 0];
  for (let i = 0; i < n[0]; i++) for (let j = 0; j < n[1]; j++) for (let k = 0; k < n[2]; k++) {
    const p = [mn[0] + (i + 0.5) * ext[0] / n[0], mn[1] + (j + 0.5) * ext[1] / n[1], mn[2] + (k + 0.5) * ext[2] / n[2]];
    total++;
    if (ctx.inside(A, p, cA) && ctx.inside(B, p, cB)) { both++; gridIn++; hit(p, half); if (grid.length < 32) grid.push(p); }
  }
  // surface points of each piece (vertices and centroids) inside the other: exact region edges
  const surf = (P, Q, cQ) => {
    const ts = P.bvh.overlap(mn, mx);
    const step = Math.max(1, Math.floor(ts.length / 200));
    for (let x = 0; x < ts.length; x += step) {
      const t = ts[x];
      const v = [0, 1, 2].map((c) => [S.P[S.T[t * 3 + c] * 3], S.P[S.T[t * 3 + c] * 3 + 1], S.P[S.T[t * 3 + c] * 3 + 2]]);
      const pts = [...v, [0, 1, 2].map((k) => (v[0][k] + v[1][k] + v[2][k]) / 3)];
      for (const p of pts) if ([0, 1, 2].every((k) => p[k] > mn[k] && p[k] < mx[k]) && ctx.inside(Q, p, cQ)) { both++; hit(p, zero); }
    }
  };
  surf(A, B, cB); surf(B, A, cA);
  if (!both) return null;
  const size = [0, 1, 2].map((k) => Math.max(0, Math.min(hi[k], mx[k]) - Math.max(lo[k], mn[k])));
  let axis = 0;
  for (let k = 1; k < 3; k++) if (size[k] < size[axis]) axis = k;
  const volume = vol * Math.min(1, gridIn / Math.max(1, total));
  // the region's box overstates a sparse or curved overlap: the depth is at most volume / (its two
  // larger sides), and below one grid cell when no grid point is inside both
  const sides = [...size].sort((a, b) => a - b);
  const depth = gridIn ? Math.min(size[axis], volume / Math.max(1e-12, sides[1] * sides[2])) : Math.min(size[axis], Math.max(...half) * 2);
  return { depth, max_depth: size[axis], axis, volume, grid, open: !cA || !cB, min: [0, 1, 2].map((k) => Math.max(lo[k], mn[k])), max: [0, 1, 2].map((k) => Math.min(hi[k], mx[k])) };
}

/** Volume enclosed by a closed piece (divergence theorem over its triangles). */
function shellVolume(S, pc) {
  let v = 0;
  for (const t of pc.tris) {
    const a = S.T[t * 3] * 3, b = S.T[t * 3 + 1] * 3, c = S.T[t * 3 + 2] * 3, P = S.P;
    v += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return Math.abs(v) / 6;
}
