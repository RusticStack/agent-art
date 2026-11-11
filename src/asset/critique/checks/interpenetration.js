// interpenetration: solid parts (or mirror / array copies of one part) whose shells overlap in
// volume with no boolean relation between them. merge:true models are judged on the geometry the
// build leaves: merge only drops faces where parts touch, so an overlap stays an overlap.
//
// Broad phase: sweep and prune of the piece boxes (a piece = a part, or one mirror / array copy of
// it); a pair whose box intersection is thinner than the class tolerance on an axis where both stick
// out of it can only touch, so it is dropped (a thin plate wholly inside that range is kept: it may
// pass through). Narrow phase per pair: points in the box intersection (a grid of up to G cells,
// G shrinking as pairs grow) plus surface points of each piece inside it are tested against the
// other (winding ray on its BVH: one ray for closed shells, a three-ray majority otherwise). The
// points inside both give the overlap region: the grid share times the box volume is the VOLUME;
// DEPTH, the mean thickness, is volume / the region's two larger sides (at most max_depth, the
// thinnest side of the region's box). Overlaps thinner than the class tolerance whose way out (along
// a contact normal; for an open surface, the axis separation) is short too are designed (sunk-in
// seams) and ignored. Every reported pair is confirmed on the real triangles (surfaces crossing, or
// one piece wholly inside the other; touching is not an overlap).
//
// Each overlap is classified before anything is proposed (geom.js contactMoves: the contact normals
// and the way out along each). THE RIG RULE comes first, for every kind (fixes.js rigBound): when both
// parts are rig-bound (a rig node, a part with a parent, a socket / clip / pose target) the overlap is
// info "left as it is", no score, no command; a part overlapping its own parent is a rig joint (info).
//   graze   the way out along the contact normal is under 15% of the part's extent along it and under
//           10 cm, and that move really frees it (a thin plate through a part is a clip): a warning,
//           fixed by moving the part out ALONG THAT NORMAL to contact. Only a graze is ever moved.
//   seated  one part is inserted into / passes through the other (contained on two axes, or wholly
//           inside): by design. A rig-bound or assembly part: info "seated, kept separate" (no score,
//           no command). Two opaque free parts: a low "hidden overlap" warning whose fix is a real union.
//           A see-through part: info when an opaque part shows through it as designed (a trophy in a
//           glass case), a warning with advice when it is hidden or a wall shows through it.
//   clip    anything else (a corner clipping another part): a union of two free opaque parts, else
//           advice; never a move (a shove that large changes the design).
// A graze move is proposed only when it keeps the design (fixes.js moveCheck): at most 25% of the
// part's extent along the move, a centred part stays centred, it stays on the same face of the other
// part, an array / mirror part moves only when all its copies are in the overlap (its at moves them
// all: "all N copies"). A union of an arrayed part says how many copies merge and how many overlap.
// Pairs inside one kit assembly copy are the kit's (info). Open shells make the inside test
// approximate: such pairs are at most warnings.
// Copies of one part overlapping each other are one issue per part. Consumed boolean cutters have no
// shell (their faces belong to the target).
import { moveFix, unionFix, unionCand, setFix, setCmd, advice, cand, nm, rnd, moveCheck, moveWords, dirName, landing, rigKind, seeThrough, allRigBound, copiesAlike, pairJoint, lenU, lenF, powF } from '../fixes.js';
import { piecesOverlap, separation, clearsWithin, enclosed, contactMoves, surfacesCross } from '../geom.js';
import { HOOKS } from '../hooks.js';

/** Score weight of a seated (hidden) overlap: low, it shows no seam. */
export const HIDDEN_WEIGHT = 2;

export default {
  id: 'interpenetration',
  title: 'parts overlapping in volume without a union',
  geometry: true,
  cost: '~1-4 s for a 600-part ship (time budget, see budget_ms)',
  applies(ctx) {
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
    const tol = HOOKS.mutant === 'blind' ? Math.max(spec.interpen, 2) : spec.interpen;
    const order = [...pieces].sort((a, b) => a.bounds.min[0] - b.bounds.min[0] || a.id - b.id);
    const pairs = [];
    for (let x = 0; x < order.length; x++) {
      ctx.tick();
      const A = order[x];
      for (let y = x + 1; y < order.length; y++) {
        const B = order[y];
        if (B.bounds.min[0] >= A.bounds.max[0]) break;
        if (A.q === B.q && (A.k === null || B.k === null)) continue;
        if (rel.has(`${A.q.i}|${B.q.i}`)) continue;
        const mn = [0, 1, 2].map((k) => Math.max(A.bounds.min[k], B.bounds.min[k])), mx = [0, 1, 2].map((k) => Math.min(A.bounds.max[k], B.bounds.max[k]));
        // thinner than the tolerance on an axis where both stick out of it: they can only touch (or
        // sink by design); a thin plate wholly within the other's extent may pass through it
        const within = (P, k) => P.bounds.min[k] >= mn[k] - 1e-9 && P.bounds.max[k] <= mx[k] + 1e-9;
        if ([0, 1, 2].some((k) => mx[k] - mn[k] <= tol && !within(A, k) && !within(B, k))) continue;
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
      if (!r) continue;
      // a thin overlap is a designed sink only when the way out is short too: a thin plate passing
      // through a thick part (a deck through a rib) is thin, but no short move frees it
      if (r.depth <= tol) {
        // an open surface (a plane, a card) has no inside: how far it must slide to stop crossing
        const open = !closed(pr.A) || !closed(pr.B);
        const cm = open ? [] : contactMoves(S, pr.A, pr.B, inside, eps, 60);
        let s = cm.length ? cm[0].s : 0;
        // (one overlap test per direction settles most: a short slide frees it; the full search only
        // for the rest)
        if (open && surfacesCross(S, pr.A, pr.B, [0, 0, 0], eps)) s = clearsWithin(S, pr.A, pr.B, { inside, eps, skin, dist: tol }) ? 0 : separation(S, pr.A, pr.B, { inside, eps, skin, prec: spec.contact / 4, overlapping: true, deadline: ctx.deadline, shortest: true }).s;
        if (s <= tol) continue;
        r.depth = s;
        r.thin = true;
      }
      // confirm on the real triangles: sampled inside tests on open or touching shells can be fooled
      const deep = r.grid.some((p) => !pr.A.bvh.near(p, skin) && !pr.B.bvh.near(p, skin));
      if (!deep && !piecesOverlap(S, pr.A, pr.B, [0, 0, 0], inside, eps, skin)) { unconfirmed++; continue; }
      const key = pr.A.q === pr.B.q ? `self|${pr.A.q.i}` : `${Math.min(pr.A.q.i, pr.B.q.i)}|${Math.max(pr.A.q.i, pr.B.q.i)}`;
      const h = hits.get(key) || { list: [] };
      h.list.push({ ...pr, r });
      hits.set(key, h);
    }
    const issues = [], kit = [];
    ctx.overlapping = new Set(); ctx.overlapKept = new Set();
    const vb = (b) => [0, 1, 2].reduce((s, k) => s * Math.max(1e-9, b.max[k] - b.min[k]), 1);
    const size = (pc) => (closed(pc) ? shellVolume(S, pc) : vb(pc.bounds));
    const kinds = { graze: 0, clip: 0, seated: 0, seated_kept: 0 };
    let hx = 0;
    for (const [key, h] of hits) {
      if (performance.now() > ctx.deadline) { truncated += hits.size - hx; break; }
      hx++;
      // the largest overlap stands for the pair; copies of an array overlapping alike (volumes within 1%)
      // tie on the lowest copy, so a rebuild with float noise (a bevel elsewhere) names the same copies
      const vmax = Math.max(...h.list.map((x) => x.r.volume)) || 1, bucket = (x) => Math.round(x.r.volume / (0.01 * vmax));
      h.list.sort((a, b) => bucket(b) - bucket(a) || (a.A.k ?? -1) - (b.A.k ?? -1) || (a.B.k ?? -1) - (b.B.k ?? -1) || b.r.volume - a.r.volume || a.A.id - b.A.id);
      const w = h.list[0], { r } = w;
      ctx.overlapping.add(`${w.A.q.i}|${w.B.q.i}`); ctx.overlapping.add(`${w.B.q.i}|${w.A.q.i}`);
      // two pieces of one kit assembly: the kit's business (one info line per kit type, not scored)
      if (w.A.q.kit && w.B.q.kit && w.A.q.kit.part === w.B.q.kit.part && (w.A.k ?? 0) === (w.B.k ?? 0)) { kit.push({ type: w.A.q.kit.type, part: w.A.q.kit.part, what: 'overlaps', n: 1 }); continue; }
      if (key.startsWith('self|')) { issues.push(selfIssue(ctx, w, h.list.length)); continue; }
      // the smaller piece moves (shell volume when closed: a rotated thin beam has a big box)
      const [big, small] = size(w.A) >= size(w.B) ? [w.A, w.B] : [w.B, w.A];
      const contained = enclosed(S, big, small, [0, 0, 0], inside, skin);
      const cl = classify(ctx, { big, small, r, contained, inside, eps });
      kinds[cl.kind === 'seated' && cl.kept ? 'seated_kept' : cl.kind]++;
      // kept as designed (not scored, no fix): their shared faces are still z_fighting's to judge
      if (cl.kept) { ctx.overlapKept.add(`${w.A.q.i}|${w.B.q.i}`); ctx.overlapKept.add(`${w.B.q.i}|${w.A.q.i}`); }
      const smallDim = Math.min(...[0, 1, 2].map((k) => small.bounds.max[k] - small.bounds.min[k]).filter((v) => v > 1e-9));
      const n = cl.best?.n, axis = n ? [0, 1, 2].reduce((a, k) => (Math.abs(n[k]) > Math.abs(n[a]) ? k : a), 0) : r.axis;
      const measure = {
        // depth: the way out along the contact normal when one is known (exact at the corners), else the
        // sampled mean thickness of the overlap region
        depth: n ? cl.best.s : r.depth, mean_depth: r.depth, max_depth: r.max_depth, axis: 'xyz'[axis], ...(n ? { normal: n } : {}), volume: r.volume, of_smaller: Math.min(1, r.volume / size(small)), kind: cl.kind,
        ...(contained ? { contained: true } : {}), ...(h.list.length > 1 ? { piece_pairs: h.list.length } : {}), ...(r.open ? { open_shell: true } : {}),
      };
      const base = {
        parts: [big.label, small.label], ...(big.k !== null || small.k !== null ? { copies: [big.k, small.k] } : {}), where: { bbox: { min: r.min, max: r.max } }, measure,
        _key: `interpenetration|${[big.label, small.label].map(String).sort().join('|')}`, _labels: [big.label, small.label], _rank: r.volume,
      };
      const merged = ctx.def.merge ? ' (merge:true only drops the faces where parts touch: this overlap stays in the mesh)' : '';
      if (cl.kind === 'seated' || cl.kept) {
        issues.push({
          ...base, severity: cl.severity, ...(cl.weight !== undefined ? { _weight: cl.weight } : {}),
          message: `${nm(small.label)} ${cl.kind === 'graze' ? 'grazes' : cl.kind === 'clip' ? 'clips into' : contained ? 'sits wholly inside' : 'is seated in'} ${nm(big.label)}${cl.best ? ` (${lenU(ctx, cl.best.s)} in, contact normal ${dirName(cl.best.n)})` : ''}: ${cl.why}${merged}`,
          _gen: () => seatedCandidates(ctx, { big, small, cl, n: new Set(h.list.map((x) => (x.A.q === small.q ? x.A.k : x.B.k) ?? 0)).size }),
        });
        continue;
      }
      const sev = cl.kind === 'graze' ? 'warning' : (cl.best ? cl.best.s > 0.25 * cl.best.width : r.depth > 0.25 * smallDim) && !r.open ? 'error' : 'warning';
      issues.push({
        ...base, severity: sev,
        message: `${nm(small.label)} ${cl.kind === 'graze' ? 'grazes' : 'clips into'} ${nm(big.label)}${cl.best ? ` (${lenU(ctx, cl.best.s)} deep along its contact normal)` : ` (${lenF(ctx, r.depth, 2)} ${spec.unit} deep)`}, ~${powF(ctx, r.volume, 3, 0)} ${spec.unit}^3, no boolean between them: crossing shells show a hard seam${merged}`,
        _gen: () => fixCandidates(ctx, { big, small, r, cl, inside, eps, skin, list: h.list }),
      });
    }
    const uncompared = ctx.parts.filter((q) => q.solid && (ctx.built.parts || []).find((x) => x.i === q.i)?.copies > 1 && q.pieces.length === 1).length;
    return { issues, kit, metrics: { tolerance: tol, candidate_pairs: pairs.length, tested, ...(truncated ? { truncated, why: `time budget ${spec.budget_ms} ms (budget_ms raises it)` } : {}), grid: G, overlapping: issues.length, kinds, ...(unconfirmed ? { unconfirmed } : {}), copies_compared: selfCompared, ...(uncompared ? { copies_not_compared: uncompared } : {}) } };
  },
};

/** Box of X inside box of Y on axis k (within tol). */
const within = (X, Y, k, tol) => X.bounds.min[k] >= Y.bounds.min[k] - tol && X.bounds.max[k] <= Y.bounds.max[k] + tol;
/** X passes into / through Y: inside Y's box on two axes, strictly narrower on at least one of them. */
function inserted(X, Y, tol) {
  const ax = [0, 1, 2].filter((k) => within(X, Y, k, tol));
  if (ax.length < 2) return false;
  return ax.some((k) => Y.bounds.max[k] - Y.bounds.min[k] - (X.bounds.max[k] - X.bounds.min[k]) > tol);
}

/**
 * Classify an overlap: {kind: graze|seated|clip, best (contact normal + way out), severity, weight,
 * kept, why, union?} (see the header).
 */
function classify(ctx, { big, small, r, contained, inside, eps }) {
  const { spec, soup: S } = ctx;
  // an open surface has no inside to leave: no contact normal (its way out is the axis separation)
  const moves = contained || r.open ? [] : contactMoves(S, big, small, inside, eps, 200);
  const best = moves[0] || null;
  // a rig joint: a part overlapping its own parent through a joint (fixes.js pairJoint) does so on
  // purpose (no gap opens when it turns); a bare parent link is grouping and is judged normally
  const child = (x, y) => x.q.p?.parent !== undefined && x.q.p?.parent !== null && y.q.p?.name !== undefined && x.q.p.parent === y.q.p.name;
  if ((child(small, big) || child(big, small)) && pairJoint(ctx, small.q, big.q)) {
    const [c, p] = child(small, big) ? [small, big] : [big, small];
    return { kind: 'seated', best, moves, severity: 'info', kept: true, why: `seated, kept separate: a rig joint (${nm(c.label)} hangs on ${nm(p.label)}; they overlap so no gap opens when it turns)` };
  }
  // seated a little into its support: inserted (inside its box on two axes) and its way out no deeper
  // than the class seat depth: by design, not a graze (a canopy set into the hull; review 6 L2)
  // (it rests on its support: its way out is up, it sits on the other's top)
  if (!r.open && !contained && best && best.n[1] > 0.7 && best.s <= spec.seat && inserted(small, big, spec.contact)) {
    return { kind: 'seated', best, moves, severity: 'info', kept: true, why: `seated by design: ${lenU(ctx, best.s)} into its support, within the ${spec.class} seat depth (${lenU(ctx, spec.seat)})` };
  }
  // (and the move frees it: a thin plate passing through a part leaves it at its crossing points and
  // enters it further along, so a short way out of the crossings is no graze)
  const graze = !contained && best && best.s < spec.graze_share * best.width && best.s < spec.graze
    && !piecesOverlap(S, big, small, best.n.map((v) => v * (best.s + spec.contact / 4)), inside, eps, spec.contact / 2, 400);
  const tol = spec.contact;
  // an open surface (a plane or card through a part) cannot be seated or joined: a clip
  const kind = graze ? 'graze' : r.open || !(contained || inserted(small, big, tol) || inserted(big, small, tol)) ? 'clip' : 'seated';
  // the rig rule (fixes.js rigBound), before anything else: both parts rig-bound -> left as it is
  const rigAll = allRigBound(ctx, [small.q, big.q]);
  if (rigAll) return { kind, best, moves, severity: 'info', kept: true, why: rigAll };
  if (kind === 'graze') return { kind: 'graze', best, moves };
  if (kind === 'clip') return { kind: 'clip', best, moves };
  // seated / inserted: by design; what (if anything) to do depends on the parts. Its axis is the
  // one it is inserted along (the axis it is not contained on), its normal the face it enters by
  const ins = [0, 1, 2].filter((k) => !within(small, big, k, tol) && !within(big, small, k, tol));
  const along = ins.length === 1 ? moves.filter((m) => [0, 1, 2].every((j) => Math.abs(m.n[ins[0]]) >= Math.abs(m.n[j]))) : [];
  const out = { kind: 'seated', best: along.length ? along.reduce((a, b) => (b.w > a.w ? b : a)) : best, moves };
  const glassBig = seeThrough(big.q), glassSmall = seeThrough(small.q);
  // a rig node, socket / clip / pose target stays a part; so does anything seated in an animated part
  const rs = rigKind(ctx, small.q), rb = rigKind(ctx, big.q);
  if (rs) return { ...out, severity: 'info', kept: true, why: `seated, kept separate: ${nm(small.label)} ${rs.why.replace(/^it /, '')}` };
  // (nothing is joined into a rig-bound part either: the rig rule)
  if (rb) return { ...out, severity: 'info', kept: true, why: `seated, kept separate: ${nm(big.label)} is rig-bound (${rb.why.replace(/^it /, '')}): nothing is joined into it` };
  if (small.q.target === null || small.q.target === undefined || big.q.target === null || big.q.target === undefined) {
    const a = small.q.assembly || big.q.assembly;
    return { ...out, severity: 'info', kept: true, why: `seated, kept separate: ${a ? (a.on_hull ? `placed on_hull by part ${JSON.stringify(a.part)} (an on_hull part cannot be joined; its lift sets how deep it sits)` : `made by ${a.type} assembly ${JSON.stringify(a.part)}`) : 'a generated part'}` };
  }
  if (glassSmall && !glassBig && contained) return { ...out, severity: 'warning', why: `hidden: see-through ${nm(small.label)} is wholly inside opaque ${nm(big.label)}, so it cannot be seen`, hidden: true };
  if (glassBig && !glassSmall && contained) return { ...out, severity: 'info', kept: true, why: `shows through see-through ${nm(big.label)} as designed (kept)` };
  if (glassBig || glassSmall) return { ...out, severity: 'warning', why: `${nm(glassBig ? small.label : big.label)} shows through see-through ${nm(glassBig ? big.label : small.label)} where they overlap`, cut: true };
  const emis = (q) => !!(q.p?.emissive || q.p?.emit || q.p?.glow);
  if (emis(big.q) !== emis(small.q)) return { ...out, severity: 'info', kept: true, why: 'seated, kept separate (one glows, the other does not: a union would mix them)' };
  return { ...out, severity: 'warning', weight: HIDDEN_WEIGHT, why: 'a hidden overlap: the faces inside stay in the mesh (extra triangles, overdraw)', union: true };
}

/** A seated pair: a union when both are opaque and free; what to do otherwise in words. */
function seatedCandidates(ctx, { big, small, cl, n = 1 }) {
  if (cl.kept) return { cands: [], advice: advice(`nothing to do: ${cl.why}`) };
  if (cl.hidden) return { cands: [], advice: advice(`${nm(small.label)} cannot be seen where it is: move it out of ${nm(big.label)} if it should show, or remove it if it is not needed`) };
  if (cl.cut) {
    const [glass, opaque] = seeThrough(big.q) ? [big, small] : [small, big];
    return { cands: [], advice: advice(`cut an opening in ${nm(opaque.label)} where ${nm(glass.label)} passes: add a part shaped like ${nm(glass.label)} with boolean:"subtract", target:${JSON.stringify(String(opaque.q.target))}, so ${nm(opaque.label)} does not show through it`) };
  }
  const u = unionFix(ctx, big.q, small.q);
  const cands = u.f ? [unionCand(ctx, u.f, `${nm(small.label)} is seated in ${nm(big.label)}: join them: `, ` (merges ${nm(small.label)} into ${nm(big.label)}: ${nm(small.label)} stops being a separate part; both keep their colours)`, { [small.label]: big.label }, small.q, n)] : [];
  // a part bridging two others (a beam through two posts): joining it to one leaves it clipping the
  // other; join every free part it overlaps at once
  if (u.f) {
    const others = [...(ctx.overlapping || [])].map((k) => k.split('|').map(Number)).filter(([a, b]) => a === small.q.i && b !== big.q.i).map(([, b]) => ctx.parts[b]);
    const set = { ...u.f.apply.args.set }, alias = { [small.label]: big.label }, names = [];
    for (const o of others) {
      const w = o && unionFix(ctx, big.q, o);
      if (!w?.f) continue;
      Object.assign(set, w.f.apply.args.set); alias[o.label] = big.label; names.push(nm(o.label));
    }
    if (names.length) cands.push(cand(setCmd(ctx, set), `${nm(small.label)} is seated in ${nm(big.label)} and overlaps ${names.join(', ')}: join them all: `, ` (merges ${[nm(small.label), ...names].join(', ')} into ${nm(big.label)}: they stop being separate parts; all keep their colours)`, alias));
  }
  return { cands, advice: advice(`${nm(small.label)} is seated in ${nm(big.label)} by design; ${u.f ? 'the union was refused' : `no union: ${u.why}`}: leave it (the inner faces only cost triangles)`) };
}

/**
 * Candidate edits for a graze or a clip, in the order of preference (each is verified before it is
 * shown): a graze moves out along its contact normal to contact (and at the z-fight offset beyond);
 * a clip tries the contact normals, then the axis moves to true face contact (geom.js separation);
 * every move must keep the design (moveCheck: the small part, then the big one back); then a union
 * when both parts are opaque and free. The advice says what is left when none verifies.
 */
function fixCandidates(ctx, { big, small, r, cl, inside, eps, skin, list = [] }) {
  const { spec, soup: S } = ctx;
  const cands = [], refused = [];
  // copies of a part in this overlap, of all its copies (a move of its at moves them all)
  const copiesOf = (pc) => {
    const of = (ctx.built.parts || []).find((x) => x.i === pc.q.i)?.copies || 1;
    const ks = new Set();
    for (const w of list) for (const x of [w.A, w.B]) if (x.q === pc.q) ks.add(x.k ?? 0);
    return { n: Math.max(1, ks.size), of };
  };
  const tryMove = (pc, other, d, how) => {
    const why = moveCheck(ctx, pc, d, { other, copies: copiesOf(pc) });
    if (why) { refused.push(`${moveWords(ctx, d)} for ${nm(pc.label)}: ${why}`); return; }
    const f = moveFix(ctx, [{ i: pc.q.i, k: pc.k, d }]);
    if (f) cands.push(copiesAlike(ctx, cand(f, `move ${nm(pc.label)} ${moveWords(ctx, d)}${landing(f, pc.q.target)} ${how} ${nm(other.label)}: `), pc.q, d, copiesOf(pc).n));
  };
  // a graze moves out along its contact normal; a clip keeps the axis moves to true face contact
  // first (exact, on the triangles), then the contact normals
  const normals = () => {
    for (const m of (cl.moves || []).slice(0, cl.kind === 'graze' ? 1 : 2)) for (const s of [m.s, m.s + spec.zfight_offset]) {
      const d = m.n.map((v) => v * s);
      tryMove(small, big, d, 'to rest against');
      tryMove(big, small, d.map((v) => -v), 'to rest against');
    }
  };
  let sep = null;
  const axes = () => {
    sep = separation(S, big, small, { inside, eps, skin, prec: spec.contact / 8, overlapping: true, deadline: ctx.deadline });
    for (const c of sep.candidates) for (const s of c.contact ? [c.s, c.s + spec.zfight_offset] : [c.s]) {
      const d = c.dir.map((v) => v * s);
      tryMove(small, big, d, 'out of');
      tryMove(big, small, d.map((v) => -v), 'off');
    }
  };
  // moves only for a shallow graze: a clip is joined or left to the author (a 25% shove changes the design)
  if (cl.kind === 'graze') { normals(); axes(); }
  const u = !r.open ? unionFix(ctx, big.q, small.q) : { f: null, why: 'an open shell cannot be joined' };
  // the moves first (at most 6), the union always among the candidates
  cands.splice(u.f ? 6 : 8);
  if (u.f) cands.push(unionCand(ctx, u.f, `${nm(small.label)} ${cl.kind === 'graze' ? 'grazes' : 'clips into'} ${nm(big.label)}: join them: `, ` (merges ${nm(small.label)} into ${nm(big.label)}: ${nm(small.label)} stops being a separate part; both keep their colours)`, { [small.label]: big.label }, small.q, copiesOf(small).n));
  // "remove it" only for a part that cannot be seen (wholly inside an opaque part): never a visible one
  const why = [...new Set(refused)].slice(0, 2);
  const adv = `${nm(small.label)} ${cl.kind === 'graze' ? 'grazes' : 'clips into'} ${nm(big.label)}`
    + `${why.length ? `; no move keeps the design (${why.join('; ')})` : ''}`
    + `${u.f ? '' : `; no union: ${u.why}`}`
    + `${small.q.assembly ? `; it is ${small.q.assembly.on_hull ? `placed on_hull by part ${JSON.stringify(small.q.assembly.part)} (its lift moves it)` : `generated by ${small.q.assembly.type} assembly ${JSON.stringify(small.q.assembly.part)}`}` : ''}`
    + `; ${cl.kind === 'clip' ? 'a clip is not moved by the critique (a shove that large changes the design): ' : ''}shorten, reshape or re-place one of them by hand`;
  // clear_move: the shortest way out found (contact normal, or axis)
  const ways = [cl.best?.s, sep?.s].filter((v) => typeof v === 'number');
  return { cands: cands.filter(Boolean).slice(0, 8), advice: advice(adv), measure: { clear_move: ways.length ? Math.min(...ways) : null } };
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
      if (Math.abs(lo + hi) <= spec.contact) cands.push(cand(setFix(ctx, q.target, { mirror: null }), `the two mirror copies of ${nm(q.label)} coincide: drop the mirror (one copy is enough): `, ''));
      const d = [0, 0, 0];
      d[a] = lo + hi > 0 ? -lo : -hi;
      const f = moveFix(ctx, [{ i: q.i, k: 0, d }]);
      // (both mirror copies are in this issue: they move alike, mirrored)
      if (f) cands.push(copiesAlike(ctx, cand(f, `move ${nm(q.label)} ${moveWords(ctx, d)}${landing(f, q.target)} so its mirror copies meet at the ${axes[0]} = 0 plane: `, ''), q, d, Infinity));
    }
    return { cands, advice: advice(`${p.array ? 'widen array.step (or the radius about the centre) so the copies stop overlapping, or use fewer copies' : 'move the part off its mirror plane so the copies stop overlapping'}${q.assembly ? ` (generated by ${q.assembly.type} assembly ${JSON.stringify(q.assembly.part)})` : ''}`) };
  };
  return {
    severity: 'warning', part: q.label, copies: [w.A.k, w.B.k], where: { bbox: { min: r.min, max: r.max } },
    measure: { depth: r.depth, max_depth: r.max_depth, axis: 'xyz'[r.axis], volume: r.volume, piece_pairs: n },
    message: `${n} pair${n === 1 ? '' : 's'} of ${p.array ? 'array' : 'mirror'} copies of ${nm(q.label)} overlap each other (worst ${lenF(ctx, r.depth, 2)} ${spec.unit} deep): doubled faces and seams`,
    _key: `interpenetration|self|${q.label}`, _labels: [q.label], _gen: gen,
    _rank: r.volume,
  };
}

/** Overlap region of a candidate pair: {depth (mean thickness), max_depth (thinnest side of its box), axis, volume, open, min, max} | null. */
function overlap(ctx, { A, B, mn, mx, vol }, G, topo) {
  const S = ctx.soup;
  const cA = !!topo.get(A.q.i)?.closed, cB = !!topo.get(B.q.i)?.closed;
  const ext = [0, 1, 2].map((k) => mx[k] - mn[k]);
  // (a flat shared box, a plane's: one cell across it)
  const s = Math.cbrt(Math.max(vol, 1e-30) / G);
  const n = ext.map((e) => (e < 1e-12 ? 1 : Math.max(1, Math.min(64, Math.round(e / s)))));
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
      // strictly inside the shared box, but on a flat axis (a plane's) on it
      for (const p of pts) if ([0, 1, 2].every((k) => (ext[k] < 1e-9 ? Math.abs(p[k] - mn[k]) <= 1e-9 : p[k] > mn[k] && p[k] < mx[k])) && ctx.inside(Q, p, cQ)) { both++; hit(p, zero); }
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
