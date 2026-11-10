// path2d (P1.3): the compact rounded / curved 2D point grammar -> polyline + per-vertex data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expandPath2D, isPlain2D, arcSegments, curveSegments, defaultTolerance, reversePath2D, MAX_SEGMENTS } from '../src/path2d.js';

const L = 20, R = 3;
const SQ = [[0, 0], [L, 0], [L, L], [0, L]];
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const fails = (fn, re) => assert.throws(fn, (e) => re.test(e.message) && /Fix: /.test(e.message), `error with a fix matching ${re}`);

test('plain [x,y] lists are plain (callers keep their old path); any grammar use is not', () => {
  assert.ok(isPlain2D(SQ, {}));
  assert.ok(isPlain2D(SQ, { corner_radius: 0, spline: false, tolerance: 0.1 }));
  assert.deepEqual(expandPath2D(SQ, {}), { plain: true });
  assert.ok(!isPlain2D([[0, 0], [1, 0, 0.2], [1, 1]], {}));
  assert.ok(!isPlain2D(SQ, { corner_radius: 1 }));
  assert.ok(!isPlain2D(SQ, { spline: true }));
});

test('square with r on every corner: arc centres, tangent continuity, perimeter', () => {
  const ex = expandPath2D(SQ, { corner_radius: R }, { closed: true });
  assert.ok(!ex.plain && ex.closed);
  const centres = [[R, R], [L - R, R], [L - R, L - R], [R, L - R]];
  // every smooth (arc) vertex lies on one of the four circles; each circle gets the whole quarter arc
  for (const c of centres) {
    const on = ex.pts.filter((p, i) => ex.smooth[i] && near(dist(p, c), R, 1e-9));
    assert.ok(on.length >= 3, `arc around ${c}: ${on.length} vertices`);
    assert.ok(on.some((p) => near(p[0], c[0] < L / 2 ? 0 : L, 1e-9) || near(p[1], c[1] < L / 2 ? 0 : L, 1e-9)), 'arc touches the outer edge lines');
  }
  assert.ok(ex.smooth.every(Boolean), 'with r on all corners every vertex is tangent-continuous');
  // tangent continuity: at each arc end the analytic tangent equals the flat edge direction (1e-9)
  const m = ex.pts.length;
  let ends = 0;
  for (let i = 0; i < m; i++) {
    const p = ex.pts[i], q = ex.pts[(i + 1) % m], prev = ex.pts[(i + m - 1) % m];
    const edge = [q[0] - p[0], q[1] - p[1]], el = Math.hypot(...edge);
    if (el > 2 * R * 0.4 && ex.tan[i]) { // a long straight edge: both its end tangents are the edge direction
      assert.ok(near(ex.tan[i][0], edge[0] / el, 1e-9) && near(ex.tan[i][1], edge[1] / el, 1e-9), `tangent at flat-edge start ${i}`);
      const tq = ex.tan[(i + 1) % m];
      assert.ok(near(tq[0], edge[0] / el, 1e-9) && near(tq[1], edge[1] / el, 1e-9), `tangent at flat-edge end ${i}`);
      ends++;
    }
    void prev;
  }
  assert.equal(ends, 4, 'four straight edges');
  const exact = 4 * (L - 2 * R) + 2 * Math.PI * R;
  assert.ok(near(ex.total, exact, 1e-9), `analytic perimeter ${ex.total} vs ${exact}`);
  let chord = 0;
  for (let i = 0; i < m; i++) chord += dist(ex.pts[i], ex.pts[(i + 1) % m]);
  assert.ok(chord <= exact + 1e-9 && exact - chord < 0.01 * exact, `chord perimeter ${chord} within the tolerance of ${exact}`);
  assert.ok(near(ex.s[m - 1] + ex.len[m - 1], ex.total, 1e-9), 's and len add up');
});

test('clamping: arcs on neighbouring corners never overlap, and the clamp is noted', () => {
  const ex = expandPath2D(SQ, { corner_radius: 100 }, { closed: true });
  // half an edge each: r = 10 (a stadium of two full circles' worth: a circle)
  assert.ok(ex.notes.length === 4 && /radius 100 reduced to 10/.test(ex.notes[0]), ex.notes.join('|'));
  const xs = ex.pts.map((p) => p[0]), ys = ex.pts.map((p) => p[1]);
  assert.ok(near(Math.min(...xs), 0) && near(Math.max(...xs), L) && near(Math.min(...ys), 0) && near(Math.max(...ys), L));
  for (const p of ex.pts) assert.ok(near(dist(p, [L / 2, L / 2]), L / 2, 1e-9), 'all vertices on the inscribed circle');
  // a lone rounded corner next to sharp corners may use the whole adjacent edge
  const one = expandPath2D([[0, 0, 100], [10, 0], [10, 5], [0, 5]], {});
  assert.ok(one.notes.length === 1 && /reduced to 5\b/.test(one.notes[0]), one.notes.join('|'));
  // neighbouring rounded corners share an edge: r1 + r2 tangent lengths <= the edge
  const two = expandPath2D([[0, 0, 4], [10, 0, 4], [10, 10], [0, 10]], {});
  const flat = two.pts.filter((p, i) => !two.smooth[i] || (near(p[1], 0) && two.smooth[i]));
  assert.ok(flat.length > 0 && two.notes.length === 0, 'two r=4 corners on a 10 edge fit (4 + 4 <= 10)');
  const fat = expandPath2D([[0, 0, 8], [10, 0, 8], [10, 10], [0, 10]], {});
  assert.equal(fat.notes.length, 2);
});

test('chamfer cuts a flat corner; {r:0} keeps a corner sharp under corner_radius', () => {
  const ch = expandPath2D([[0, 0, { chamfer: 2 }], [10, 0], [10, 10], [0, 10]], {});
  assert.equal(ch.pts.length, 5);
  const cut = ch.pts.filter((p) => (near(p[0], 2) && near(p[1], 0)) || (near(p[0], 0) && near(p[1], 2)));
  assert.equal(cut.length, 2, 'cut points 2 along both edges');
  assert.ok(ch.smooth.every((s) => !s), 'a chamfer is a hard edge');
  const mix = expandPath2D([[0, 0, { r: 0 }], [10, 0], [10, 10], [0, 10]], { corner_radius: 2 });
  assert.ok(mix.pts.some((p) => near(p[0], 0) && near(p[1], 0)), 'the {r:0} corner is still there');
  assert.equal(mix.smooth.filter((s) => !s).length, 1, 'exactly the one sharp vertex');
  // an explicit radius beats the default
  const big = expandPath2D([[0, 0, 4], [20, 0], [20, 20], [0, 20]], { corner_radius: 1 });
  assert.ok(big.pts.some((p) => near(dist(p, [4, 4]), 4, 1e-9)));
});

test('open profiles: ends are not rounded; interior corners are', () => {
  const ex = expandPath2D([[0, 0], [8, 0], [8, 24], [0, 24]], { corner_radius: 2 }, { closed: false, name: 'profile' });
  assert.deepEqual(ex.pts[0], [0, 0]);
  assert.deepEqual(ex.pts[ex.pts.length - 1], [0, 24]);
  assert.ok(!ex.smooth[0] && !ex.smooth[ex.pts.length - 1]);
  assert.ok(ex.pts.length > 4 && ex.len.length === ex.pts.length - 1);
  fails(() => expandPath2D([[0, 0, 1], [8, 0], [8, 8]], {}, { closed: false, name: 'profile' }), /end of the open path/);
});

test('spline passes through its points; closed splines are periodic', () => {
  const P = [[0, 0], [10, 8], [20, -2], [30, 6], [40, 0]];
  const ex = expandPath2D(P, { spline: true }, { closed: false, name: 'profile' });
  for (const p of P) assert.ok(ex.pts.some((q) => dist(p, q) < 1e-9), `passes through ${p}`);
  assert.ok(ex.pts.length > P.length * 3, 'sampled');
  // smooth through the interior points (tangent continuous)
  for (const k of [1, 2, 3]) { const i = ex.pts.findIndex((q) => dist(P[k], q) < 1e-9); assert.ok(ex.smooth[i], `point ${k} smooth`); }
  const only = expandPath2D(P, { spline: [1, 2, 3] }, { closed: false, name: 'profile' });
  assert.ok(only.pts.length > P.length);
  const closed = expandPath2D([[0, 0], [10, 0], [10, 10], [0, 10]], { spline: true }, { closed: true });
  for (const p of [[0, 0], [10, 0], [10, 10], [0, 10]]) assert.ok(closed.pts.some((q) => dist(p, q) < 1e-9));
  assert.ok(closed.smooth.every(Boolean), 'a closed spline has no corner');
  // a single flagged point on a polygon: the curve leaves from the neighbours, other corners stay sharp
  const mixed = expandPath2D([[0, 0], [10, 0], [14, 6, { spline: true }], [10, 12], [0, 12]], {});
  assert.ok(mixed.smooth.some(Boolean) && mixed.smooth.some((s) => !s));
});

test('bezier segments: end tangents follow the control points, endpoints are exact', () => {
  const A = [0, 0], B = [20, 0], c1 = [5, 12], c2 = [18, 9];
  const ex = expandPath2D([[0, -5], A, [20, 0, { bezier: [c1, c2] }], [20, -5]], {});
  const i0 = ex.pts.findIndex((p) => dist(p, A) < 1e-12), i1 = ex.pts.findIndex((p) => dist(p, B) < 1e-12);
  assert.ok(i0 >= 0 && i1 > i0 + 2, 'both Bezier ends are vertices');
  const dir = (a, b) => { const d = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(...d); return [d[0] / l, d[1] / l]; };
  const t0 = dir(A, c1), t1 = dir(c2, B);
  // chord leaving A is close to the c1 direction, chord arriving at B to the c2 -> B direction
  const out = dir(ex.pts[i0], ex.pts[i0 + 1]), inn = dir(ex.pts[i1 - 1], ex.pts[i1]);
  assert.ok(out[0] * t0[0] + out[1] * t0[1] > 0.97, 'leaves A towards c1');
  assert.ok(inn[0] * t1[0] + inn[1] * t1[1] > 0.97, 'arrives at B from c2');
  // the analytic tangent at the end vertex is exactly c2 -> B
  assert.ok(near(ex.tan[i1][0], t1[0], 1e-12) && near(ex.tan[i1][1], t1[1], 1e-12) || !ex.smooth[i1], 'the end vertex tangent is c2 -> B when the join is smooth');
  assert.ok(near(ex.tan[i0][0], t0[0], 1e-12) && near(ex.tan[i0][1], t0[1], 1e-12), 'the start vertex tangent is A -> c1');
  const quad = expandPath2D([[0, 0], [20, 0, { quad: [10, 10] }], [20, -4], [0, -4]], {});
  assert.ok(Math.max(...quad.pts.map((p) => p[1])) > 4.9 && Math.max(...quad.pts.map((p) => p[1])) <= 5 + 1e-9, 'quadratic peaks at half the control height');
  // a tangent-aligned join counts as smooth (G1), a kink does not
  const g1 = expandPath2D([[0, 0], [10, 0, { bezier: [[3, 0], [6, 4]] }], [10, 10], [0, 10]], {}); // arrives going +y? c2 -> end = (4,-4)
  assert.ok(g1.smooth.some(Boolean));
});

test('tolerance drives the segment count monotonically, with a hard cap; small radii stay cheap', () => {
  let prev = 0;
  for (const tol of [2, 1, 0.5, 0.2, 0.1, 0.05, 0.01, 0.001]) {
    const n = arcSegments(20, Math.PI / 2, tol);
    assert.ok(n >= prev && n <= MAX_SEGMENTS, `arc ${tol}: ${n}`);
    prev = n;
  }
  assert.equal(arcSegments(20, Math.PI / 2, 1e-12), MAX_SEGMENTS, 'capped');
  assert.equal(arcSegments(0.5, Math.PI / 2, 0.1), 6, 'small radius: the 15 deg floor, 6 segments per 90 deg');
  for (const r of [0.5, 2, 8, 32, 90]) assert.ok(arcSegments(r, Math.PI / 2, 0.5) >= 6, `r=${r}: at least 6 per quarter turn`);
  assert.ok(arcSegments(50, Math.PI / 2, 0.05) > arcSegments(5, Math.PI / 2, 0.05), 'large radius: more');
  // chord error really is below the tolerance
  for (const [r, tol] of [[10, 0.05], [3, 0.2], [40, 0.1]]) {
    const n = arcSegments(r, Math.PI / 2, tol), sag = r * (1 - Math.cos(Math.PI / 2 / n / 2));
    assert.ok(sag <= tol + 1e-12, `sagitta ${sag} <= ${tol}`);
  }
  let pc = 0;
  for (const tol of [5, 1, 0.3, 0.05, 0.005]) { const n = curveSegments([0, 0], [10, 20], [20, 20], [30, 0], tol); assert.ok(n >= pc && n <= MAX_SEGMENTS); pc = n; }
  assert.equal(curveSegments([0, 0], [10, 0], [20, 0], [30, 0], 0.01), 1, 'a straight Bezier is one segment');
  // end to end: a smaller tolerance gives more vertices; arc_segments fixes the count
  const count = (o) => expandPath2D(SQ, { corner_radius: R, ...o }).pts.length;
  assert.ok(count({ tolerance: 0.001 }) > count({ tolerance: 0.1 }) && count({ tolerance: 0.1 }) >= count({ tolerance: 5 }));
  assert.equal(count({ arc_segments: 5 }), 4 * 6, 'arc_segments:5 = 6 vertices per corner');
  assert.equal(expandPath2D([[0, 0, { r: 3, n: 2 }], [10, 0], [10, 10], [0, 10]], {}).pts.length, 3 + 3, 'per-corner n: 3 arc vertices + 3 sharp corners');
  assert.equal(expandPath2D([[0, 0, { r: 3, segments: 2 }], [10, 0], [10, 10], [0, 10]], {}).pts.length, 3 + 3, '"segments" stays accepted as an alias of n');
  assert.equal(expandPath2D([[0, 0, { r: 3, n: 4, segments: 2 }], [10, 0], [10, 10], [0, 10]], {}).pts.length, 5 + 3, 'n wins over the alias');
  assert.ok(near(defaultTolerance([[0, 0], [100, 40]]), 0.25), 'default tolerance is 0.25 % of the outline size');
  // the hook for another tessellation rule (P1.5): cfg.arcSegments replaces the count function
  const hooked = expandPath2D(SQ, { corner_radius: R }, { arcSegments: () => 7 });
  assert.equal(hooked.pts.length, 4 * 8);
});

test('reversePath2D flips a path (clockwise -> counter-clockwise) keeping flags, tangents and arc length', () => {
  const ex = expandPath2D([[0, 0, 2], [0, 10], [10, 10, 2], [10, 0]], {}); // clockwise
  const r = reversePath2D(ex);
  assert.equal(r.pts.length, ex.pts.length);
  assert.ok(near(r.total, ex.total, 1e-9) && near(r.s[r.pts.length - 1] + r.len[r.pts.length - 1], r.total, 1e-9));
  const m = r.pts.length;
  for (let i = 0; i < m; i++) {
    const p = r.pts[i], q = r.pts[(i + 1) % m];
    assert.ok(near(dist(p, q), r.len[i], 0.01 * r.len[i] + 1e-9) || r.len[i] > dist(p, q) - 1e-9, `len[${i}] is the (arc) length of edge ${i}`);
  }
  assert.deepEqual(r.smooth, ex.smooth.slice().reverse());
});

test('errors carry a fix: points, numbers, radii, crossings, options', () => {
  fails(() => expandPath2D([[0, 0, 1], [5, 5]], {}), /at least 3 points/);
  fails(() => expandPath2D([[0, 0], [NaN, 0, 1], [5, 5]], {}), /non-finite/);
  fails(() => expandPath2D([[0, 0], [Infinity, 3], [5, 5, 1]], {}), /non-finite/);
  fails(() => expandPath2D([[0, 0], [10, 0, 2], [20, 0], [10, 10]], {}), /collinear/);
  fails(() => expandPath2D([[0, 0], [10, 0], [0, 0.0000001, 1]], {}), /doubles back|collinear|collapsed|zero area/);
  fails(() => expandPath2D(SQ, { corner_radius: -1 }), /corner_radius/);
  fails(() => expandPath2D([[0, 0], [10, 0, -2], [10, 10]], {}), /r must be a number >= 0/);
  fails(() => expandPath2D([[0, 0], [10, 0, { radius: 2 }], [10, 10]], {}), /unknown option "radius"/);
  fails(() => expandPath2D([[0, 0], [10, 0, { r: 1, chamfer: 1 }], [10, 10]], {}), /both r and chamfer/);
  fails(() => expandPath2D([[0, 0], [10, 0, { bezier: [[1, 1]] }], [10, 10]], {}), /exactly two control points/);
  fails(() => expandPath2D([[0, 0], [10, 0, { spline: true, r: 1 }], [10, 10]], {}), /no corner to round/);
  fails(() => expandPath2D(SQ, { spline: [9] }), /not a point index/);
  fails(() => expandPath2D(SQ, { tolerance: 0, corner_radius: 1 }), /tolerance must be/);
  fails(() => expandPath2D(SQ, { corner_radius: 1, arc_segments: 500 }), /arc_segments/);
  fails(() => expandPath2D([[0, 0], [0, 0], [5, 5, 1], [0, 5]], {}), /identical/);
  // a bow-tie after rounding / an overshooting Bezier loop crosses itself
  fails(() => expandPath2D([[0, 0], [10, 10], [10, 0], [0, 10]], { corner_radius: 1 }), /crosses itself/);
  fails(() => expandPath2D([[0, 0], [20, 0, { bezier: [[40, 30], [-20, 30]] }], [20, -10], [0, -10]], {}), /crosses itself/);
  // a radius on a point that touches a curve
  fails(() => expandPath2D([[0, 0], [10, 0, { bezier: [[3, 4], [7, 4]], r: 1 }], [10, 10], [0, 10]], {}), /touches a curved segment/);
  // the last point may repeat the first
  assert.equal(expandPath2D([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], { corner_radius: 1 }).closed, true);
});

test('P1.3 review: options on a repeated closing point move to point 0; conflicts fail', () => {
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const a = expandPath2D([...sq, [0, 0, 3]], {}), b = expandPath2D([[0, 0, 3], ...sq.slice(1)], {});
  assert.deepEqual(a.pts, b.pts, 'a radius on the repeated closing point rounds point 0');
  assert.ok(a.pts.length > 4 && a.smooth.some(Boolean));
  assert.deepEqual(expandPath2D([[0, 0, 3], ...sq.slice(1), [0, 0, 3]], {}).pts, b.pts, 'the same option twice is fine');
  fails(() => expandPath2D([[0, 0, 2], ...sq.slice(1), [0, 0, 3]], {}), /closing point repeats point 0.*different r/);
  assert.equal(expandPath2D([...sq, [0, 0, { chamfer: 2 }]], {}).pts.length, 5);
});

test('P1.3 review: tessellation floor is 15 degrees (a 90 degree corner gets >= 6 segments)', () => {
  for (const r of [0.5, 2, 8, 18, 32]) {
    const ex = expandPath2D([[0, 0], [200, 0], [200, 200], [0, 200]], { corner_radius: r });
    assert.ok(ex.pts.length >= 4 * 7, `r=${r}: ${ex.pts.length} vertices (4 corners, n + 1 each)`);
  }
});

test('P1.3 review: notes for a pasted 3D list and for a corner_radius that meets a spline run', () => {
  const pasted = expandPath2D([[0, 0, 5], [10, 0, 5], [10, 10, 5], [0, 10, 5]], {});
  assert.ok(pasted.notes.some((n) => /third value 5.*corner radius/.test(n)), pasted.notes.join('|'));
  assert.ok(!expandPath2D([[0, 0, 5], [10, 0, 4], [10, 10, 5], [0, 10, 5]], {}).notes.some((n) => /third value/.test(n)), 'different values: no note');
  assert.ok(!expandPath2D([[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], {}).notes.some((n) => /third value/.test(n)), 'z = 0 is harmless');
  const mixed = expandPath2D([[0, 0], [10, 0], [14, 6, { spline: true }], [10, 12], [0, 12]], { corner_radius: 1.5 });
  const note = mixed.notes.find((n) => /corner_radius was not applied at points 1, 3/.test(n));
  assert.ok(note && /stay sharp/.test(note), mixed.notes.join('|'));
  assert.ok(!expandPath2D([[0, 0], [10, 0], [10, 10], [0, 10]], { corner_radius: 1 }).notes.length, 'no note when nothing was skipped');
});
