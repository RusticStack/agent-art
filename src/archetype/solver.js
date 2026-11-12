// Constraint solver between slots (A1). Small and deterministic: each constraint measures one number
// on the archetype's layout (anchors, boxes, normals, centre of mass, support area) and must keep it in
// [min, max]. A violated constraint is repaired by moving ONE free parameter (one the agent did not set)
// the least distance (as a share of its range) that satisfies it without breaking another constraint;
// several passes run in a fixed order. What moved is reported. A constraint that cannot be met names its
// measure, the agent's own choices it depends on, and the nearest values of those choices that work.
//
// Constraint: {id, kind, about, when?(choices) -> bool, free:[param ids that change it], slots?:[slot ids
// it depends on], ...kind fields}. Kinds:
//   reach      a, b anchors: distance in [min, max] (m)                    grip web to trigger
//   clearance  a, b boxes: gap >= min (m; negative = overlap)              fingers between grip and cell
//   align      a, b anchors, axis 0|1|2: |a - b| <= max (m)                sight line height
//   fit        a (inner box) INSIDE b (outer box) on axes: the smallest margin from a face of a to the
//              matching face of b, min(b.max - a.max, a.min - b.min), >= min (m; negative = it pokes
//              out by that much)                                         magazine in its well
//   fit_size   a's size against b's size on axes (wherever a sits): smallest spare >= min (m)   a part
//              that must be able to go in, placed elsewhere
//   sight      eye, target anchors, target normal (normals[target]), block:[boxes]: angle (deg) between the
//              normal and the way to the eye <= max; 180 when a block box is in the way   screen sight line
//   support    the centre of mass (com) over the support area (support {min:[x,z], max:[x,z]}): distance
//              inside the edge divided by the com height >= min (a tip-over ratio)   rack on its feet
//   symmetry   a, b anchors mirrored across x = 0: |a.x + b.x| <= max (m)
//   value      value(layout, params) -> number in [min, max]               any other measure
// Layout: {anchors:{n:[x,y,z]}, boxes:{n:{min:[..], max:[..]}}, normals:{n:[x,y,z]}, com:[x,y,z], support}.

export const KINDS = ['reach', 'clearance', 'align', 'fit', 'fit_size', 'sight', 'support', 'symmetry', 'value'];
const EPS = 1e-6;
const sub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(...a);

/** Gap between two boxes: the largest separation along an axis (> 0 apart), else minus the smallest overlap. */
export function boxGap(A, B) {
  let sep = -Infinity, pen = Infinity;
  for (let k = 0; k < 3; k++) {
    const s = Math.max(B.min[k] - A.max[k], A.min[k] - B.max[k]);
    sep = Math.max(sep, s);
    pen = Math.min(pen, -s);
  }
  return sep > 0 ? sep : -pen;
}
// (to 10 micrometres: a sub-assembly sized to its bay sits flush on a side, and the residue of its numbers
// being snapped to 6 decimals, then placed, is not a poke out)
const nm = (v) => Math.round(v * 1e5) / 1e5 + 0;
/** Containment margin of box I in box O on axes: min over the axes of min(O.max - I.max, I.min - O.min) (< 0: I pokes out). */
export function fitMargin(I, O, axes = [0, 1, 2]) { return nm(Math.min(...axes.map((k) => Math.min(O.max[k] - I.max[k], I.min[k] - O.min[k])))); }
/** Size spare of box I against box O on axes: min over the axes of (O size - I size), wherever I sits. */
export function fitSpare(I, O, axes = [0, 1, 2]) { return Math.min(...axes.map((k) => (O.max[k] - O.min[k]) - (I.max[k] - I.min[k]))); }
/** Does the segment p -> q pass through box B (slab test)? */
export function segmentHitsBox(p, q, B) {
  let t0 = 0, t1 = 1;
  for (let k = 0; k < 3; k++) {
    const d = q[k] - p[k];
    if (Math.abs(d) < 1e-12) { if (p[k] < B.min[k] || p[k] > B.max[k]) return false; continue; }
    let a = (B.min[k] - p[k]) / d, b = (B.max[k] - p[k]) / d;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    if (t0 > t1) return false;
  }
  return true;
}
const need = (L, group, key, c) => {
  const v = L[group]?.[key];
  if (v === undefined) throw new Error(`archetype constraint ${c.id}: layout has no ${group.replace(/s$/, '')} "${key}"`);
  return v;
};

/** Measure a constraint on a layout. -> {value, min, max, unit} */
export function measure(c, L, P) {
  switch (c.kind) {
    case 'reach': return { value: len(sub(need(L, 'anchors', c.a, c), need(L, 'anchors', c.b, c))), min: c.min ?? 0, max: c.max ?? Infinity, unit: 'm' };
    case 'clearance': return { value: boxGap(need(L, 'boxes', c.a, c), need(L, 'boxes', c.b, c)), min: c.min ?? 0, max: Infinity, unit: 'm' };
    case 'align': return { value: Math.abs(need(L, 'anchors', c.a, c)[c.axis] - need(L, 'anchors', c.b, c)[c.axis]), min: 0, max: c.max ?? 0.001, unit: 'm' };
    case 'fit': case 'fit_size': {
      const I = need(L, 'boxes', c.a, c), O = need(L, 'boxes', c.b, c);
      return { value: (c.kind === 'fit' ? fitMargin : fitSpare)(I, O, c.axes), min: c.min ?? 0, max: Infinity, unit: 'm' };
    }
    case 'sight': {
      const eye = need(L, 'anchors', c.eye, c), t = need(L, 'anchors', c.target, c), n = need(L, 'normals', c.target, c);
      const to = sub(eye, t);
      let ang = Math.acos(Math.max(-1, Math.min(1, dot(to, n) / (len(to) * len(n) || 1)))) * 180 / Math.PI;
      for (const b of c.block || []) if (L.boxes?.[b] && segmentHitsBox(t, eye, L.boxes[b])) ang = 180;
      return { value: ang, min: 0, max: c.max ?? 45, unit: 'deg' };
    }
    case 'support': {
      const com = L.com, S = L.support;
      if (!com || !S) throw new Error(`archetype constraint ${c.id}: layout needs com and support`);
      const inside = Math.min(com[0] - S.min[0], S.max[0] - com[0], com[2] - S.min[1], S.max[1] - com[2]);
      return { value: inside / Math.max(1e-6, com[1]), min: c.min ?? 0.1, max: Infinity, unit: 'ratio' };
    }
    case 'symmetry': return { value: Math.abs(need(L, 'anchors', c.a, c)[0] + need(L, 'anchors', c.b, c)[0]), min: 0, max: c.max ?? 0.001, unit: 'm' };
    case 'value': return { value: c.value(L, P), min: c.min ?? -Infinity, max: c.max ?? Infinity, unit: c.unit ?? '' };
    default: throw new Error(`archetype constraint ${c.id}: unknown kind "${c.kind}" (kinds: ${KINDS.join(', ')})`);
  }
}
const outside = (m) => (m.value < m.min ? m.min - m.value : m.value > m.max ? m.value - m.max : 0);
// a fixed scale per constraint (never the current value: a partial repair must read as progress)
const scaleOf = (m) => Math.max(1e-3, Number.isFinite(m.max) ? Math.abs(m.max) : 0, Number.isFinite(m.min) ? Math.abs(m.min) : 0);

const snap = (spec, v) => {
  let x = Math.max(spec.min, Math.min(spec.max, v));
  if (spec.step) x = spec.min + Math.round((x - spec.min) / spec.step) * spec.step;
  return Math.round(x * 1e6) / 1e6;
};

/**
 * Solve. params: {id: {min, max, step?}}; P0: starting values; fixed: Set of ids the agent set (never
 * moved); constraints: the active ones (soft:true = tried, never a failure); layout(P) -> layout.
 * Stages, all deterministic (fixed orders, fixed grids, ties go to the smaller move):
 *   1. repair one constraint at a time by the least move of one free number that breaks nothing else;
 *   2. joint descent: every free number, coordinate by coordinate, minimising the total violation;
 *   3. bounded backtracking: grids over pairs, then triples, of the free numbers of the failing
 *      constraints and of the constraints that share a number with them (several numbers move
 *      together); the satisfying point nearest the start wins; then stage 1 again to tidy up.
 * -> {P, moved:[{param, from, to, for}], failures:[{id, about, value, min, max, unit}], soft:[ids missed]}
 */
export function solve({ params, P0, fixed, constraints, layout, passes = 6, samples = 48 }) {
  let P = { ...P0 };
  const errs = (Q) => { const L = layout(Q); return constraints.map((c) => { const m = measure(c, L, Q); const e = outside(m); return { m, e, n: e / scaleOf(m) * (c.soft ? 0.1 : 1) }; }); };
  const why = new Map(); // param -> constraint id that moved it last
  const hardBad = (E) => E.some((x, i) => x.e > EPS && !constraints[i].soft);
  const hardTotal = (E) => E.reduce((s, x, i) => s + (constraints[i].soft ? 0 : x.n), 0);
  const total = (E) => E.reduce((s, x) => s + x.n, 0);
  const usable = (p) => !fixed.has(p) && params[p];
  const repair = () => {
    for (let pass = 0; pass < passes; pass++) {
      let changed = false, ok = true;
      for (let ci = 0; ci < constraints.length; ci++) {
        const c = constraints[ci];
        const cur = errs(P);
        if (cur[ci].e <= EPS) continue;
        ok = false;
        const others = (E) => E.reduce((s, x, i) => (i === ci ? s : s + x.n), 0);
        const base = others(cur);
        let best = null, partial = null;
        for (const p of c.free || []) {
          if (!usable(p)) continue;
          const spec = params[p], span = spec.max - spec.min || 1;
          const feasible = (v) => { const E = errs({ ...P, [p]: v }); return E[ci].e <= EPS && others(E) <= base + EPS ? E : null; };
          let near = null;
          for (let s = 0; s <= samples; s++) {
            const v = snap(spec, spec.min + span * s / samples);
            const E = errs({ ...P, [p]: v });
            if (E[ci].e <= EPS && others(E) <= base + EPS) { if (near === null || Math.abs(v - P[p]) < Math.abs(near - P[p])) near = v; }
            else { const score = E[ci].n + others(E); if (!partial || score < partial.score - EPS) partial = { p, v, score }; }
          }
          if (near === null) continue;
          // refine toward the current value (the feasible set next to it is an interval)
          let a = P[p], b = near;
          if (!spec.step) for (let k = 0; k < 24; k++) { const m = (a + b) / 2; if (feasible(m)) b = m; else a = m; }
          b = snap(spec, b);
          if (!feasible(b)) b = near;
          const d = Math.abs(b - P[p]) / span;
          if (!best || d < best.d - EPS) best = { p, v: b, d };
        }
        if (best) { P[best.p] = best.v; why.set(best.p, c.id); changed = true; }
        else if (partial && partial.score < cur[ci].n + others(cur) - 1e-4) { P[partial.p] = partial.v; why.set(partial.p, c.id); changed = true; }
      }
      if (ok || !changed) break;
    }
  };
  repair();
  // 2. joint descent over every free number the constraints name
  if (hardBad(errs(P))) {
    const free = [...new Set(constraints.flatMap((c) => c.free || []))].filter(usable);
    for (let sweep = 0; sweep < 8; sweep++) {
      let improved = false;
      for (const p of free) {
        const spec = params[p], span = spec.max - spec.min || 1, cur = total(errs(P));
        let bestV = P[p], bestT = cur;
        for (let s = 0; s <= 32; s++) {
          const v = snap(spec, spec.min + span * s / 32), t = total(errs({ ...P, [p]: v }));
          if (t < bestT - 1e-9 || (Math.abs(t - bestT) <= 1e-9 && Math.abs(v - P[p]) < Math.abs(bestV - P[p]))) { bestT = t; bestV = v; }
        }
        if (bestT < cur - 1e-9) { P[p] = bestV; why.set(p, why.get(p) ?? 'joint'); improved = true; }
      }
      if (!improved || !hardBad(errs(P))) break;
    }
    if (hardBad(errs(P))) repair();
  }
  // 3. bounded backtracking: pairs, then triples, on grids; the satisfying point nearest the start wins
  for (const k of [2, 3]) {
    const E = errs(P);
    if (!hardBad(E)) break;
    const bad = constraints.filter((c, i) => E[i].e > EPS && !c.soft);
    const near1 = new Set(bad.flatMap((c) => c.free || []));
    const ring = constraints.filter((c) => (c.free || []).some((p) => near1.has(p)));
    const S = [...new Set([...bad, ...ring].flatMap((c) => c.free || []))].filter(usable);
    if (S.length < k) continue;
    const g = k === 2 ? 12 : 6;
    const dist = (Q) => S.reduce((s, p) => s + Math.abs(Q[p] - P0[p]) / ((params[p].max - params[p].min) || 1), 0);
    let best = { t: hardTotal(E), d: Infinity, Q: null };
    const combos = [];
    for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) {
      if (k === 2) combos.push([S[i], S[j]]); else for (let l = j + 1; l < S.length; l++) combos.push([S[i], S[j], S[l]]);
    }
    for (const ps of combos) {
      const steps = ps.map((p) => Array.from({ length: g + 1 }, (_, s) => snap(params[p], params[p].min + (params[p].max - params[p].min) * s / g)));
      const walk = (idx, Q) => {
        if (idx === ps.length) {
          const t = hardTotal(errs(Q)), d = dist(Q);
          if (t < best.t - 1e-9 || (t <= best.t + 1e-9 && d < best.d - 1e-9)) best = { t, d, Q: { ...Q }, ps };
          return;
        }
        for (const v of steps[idx]) { Q[ps[idx]] = v; walk(idx + 1, Q); }
      };
      walk(0, { ...P });
    }
    if (!best.Q) continue;
    P = best.Q; for (const p of best.ps) why.set(p, bad[0].id);
    repair();
  }
  const fin = errs(P);
  const failures = constraints.map((c, i) => ({ c, ...fin[i] })).filter((x) => x.e > EPS && !x.c.soft).map(({ c, m }) => ({ id: c.id, about: c.about, value: m.value, min: m.min, max: m.max, unit: m.unit }));
  const soft = constraints.filter((c, i) => c.soft && fin[i].e > EPS).map((c) => c.id);
  const moved = Object.keys(P0).filter((k) => Math.abs(P[k] - P0[k]) > 1e-9).map((k) => ({ param: k, from: P0[k], to: P[k], for: why.get(k) }));
  return { P, moved, failures, soft };
}
/**
 * Nearest values of a fixed param that let every constraint be met (the others free params re-solved).
 * -> value | null. Scans the range from the current value outwards.
 */
export function nearestValid({ params, P, fixed, constraints, layout }, p) {
  const spec = params[p];
  if (!spec) return null;
  const n = 64, span = spec.max - spec.min;
  const cands = Array.from({ length: n + 1 }, (_, s) => snap(spec, spec.min + span * s / n)).sort((a, b) => Math.abs(a - P[p]) - Math.abs(b - P[p]) || a - b);
  const works = (v) => solve({ params, P0: { ...P, [p]: v }, fixed, constraints, layout, passes: 4, samples: 24 }).failures.length === 0;
  for (const v of cands) {
    if (!works(v)) continue;
    if (spec.step) return v;
    let a = P[p], b = v; // tighten toward the current value
    for (let k = 0; k < 16; k++) { const m = (a + b) / 2; if (works(m)) b = m; else a = m; }
    return snap(spec, b);
  }
  return null;
}
