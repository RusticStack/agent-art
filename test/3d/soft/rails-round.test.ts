// Rounded edges on a rails body: a fold replaced by a few facets across a band (one width, or a
// width along the body that is 0 where the fold stays crisp), an end's rim and a mouth's lip
// rounded over, and where bodies share rails a fillet across both and a rounded run-out where the
// shorter body's edge ends against the longer one's side.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildRails,
  buildRailsGroup,
  type RailsSpec,
} from "../../../src/core3d/soft/rails.ts";
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";
import {
  earClip,
  fanCap,
  insetSidesLoop,
  loopPlane,
} from "../../../src/core3d/soft/rails-ends.ts";
import { hullSpec, podSpec } from "./railshull.ts";

const line = (x: number, y: number, zs = [-2, 2]): Vec3[] =>
  zs.map((z) => [x, y, z] as Vec3);

/** A box-section body, mirrored: top centre, top corner, bottom corner, keel. */
const box = (extra: Partial<RailsSpec> = {}): RailsSpec => ({
  rails: [
    { name: "top_centre", points: line(0, 0.5) },
    { name: "corner_top", points: line(1, 0.5) },
    { name: "corner_bot", points: line(1, -0.5) },
    { name: "keel", points: line(0, -0.5) },
  ],
  stations: [-2, -1, 0, 1, 2],
  ...extra,
});

function bounds(m: { positions: Float64Array }) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], m.positions[i + k]);
      hi[k] = Math.max(hi[k], m.positions[i + k]);
    }
  return { lo, hi };
}

const dist = (a: Vec3, b: Vec3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test('round "all": a box-section body becomes a rounded one; valid, no face under 10 deg, the outline moves less than the stated cut', () => {
  const plain = buildRails("b", box());
  const b = buildRails(
    "b",
    box({ round: { rails: "all", width: 0.2, facets: 3 } }),
  );
  assert.ok(b.mesh.check?.ok, b.report[0]);
  assert.equal(b.mesh.check?.pieces, 1);
  const rep = b.report.join("\n");
  // the two corners each became 4 rails (3 facets); the flat centre lines are left as they are
  for (const c of ["corner_top", "corner_bot"])
    for (const k of [0, 1, 3])
      assert.ok(b.rails.names.includes(`${c}_r${k}`), b.rails.names.join());
  const m =
    /round corner_top: 3 facets across 0.2 m; the old corner cut in by at most ([\d.]+) m/.exec(
      rep,
    );
  assert.ok(m, rep);
  const cutIn = Number(m[1]);
  assert.ok(cutIn > 0.03 && cutIn < 0.1, `cut ${cutIn}`);
  // the band's chord is the stated width
  const a = b.rails.at("corner_top_r0", 0)!;
  const c = b.rails.at("corner_top_r3", 0)!;
  assert.ok(Math.abs(dist(a, c) - 0.2) < 1e-6, `chord ${dist(a, c)}`);
  // the outline (box in every axis) moves by less than the cut: here not at all (flat sides stay)
  const p0 = bounds(plain.mesh);
  const p1 = bounds(b.mesh);
  for (let k = 0; k < 3; k++) {
    assert.ok(Math.abs(p0.lo[k] - p1.lo[k]) <= cutIn + 1e-9);
    assert.ok(Math.abs(p0.hi[k] - p1.hi[k]) <= cutIn + 1e-9);
  }
  assert.ok(b.rails.measure.least >= 10, `least ${b.rails.measure.least}`);
  assert.equal(b.rails.measure.under10, 0);
  // the 90 deg fold is now four folds of 22.5 deg (the band's two edges and two between)
  const fold = /folds \(dihedral along each rail[^)]*\): (.*)$/m.exec(rep)![1];
  for (const r of [
    "corner_top_r0",
    "corner_top_r1",
    "corner_top",
    "corner_top_r3",
  ])
    assert.match(fold, new RegExp(`${r} 22.5 / 22.5 / 22.5 deg`), fold);
});

test("a shoulder crisp at one end and 0.3 m wide at the other: the added rails run together where the width is 0; valid", () => {
  const b = buildRails(
    "b",
    box({
      rails: [
        { name: "top_centre", points: line(0, 0.5) },
        {
          name: "corner_top",
          points: line(1, 0.5),
          round: [
            { z: -2, width: 0 },
            { z: 2, width: 0.3, facets: 2 },
          ],
        },
        { name: "corner_bot", points: line(1, -0.5) },
        { name: "keel", points: line(0, -0.5) },
      ],
    }),
  );
  assert.ok(b.mesh.check?.ok, b.report[0]);
  const at = (r: string, z: number) => b.rails.at(r, z)!;
  // crisp at z -2: the three rails are one point
  assert.ok(dist(at("corner_top_r0", -2), at("corner_top", -2)) < 1e-9);
  assert.ok(dist(at("corner_top_r2", -2), at("corner_top", -2)) < 1e-9);
  // 0.3 m wide at z 2, 0.15 m halfway
  assert.ok(
    Math.abs(dist(at("corner_top_r0", 2), at("corner_top_r2", 2)) - 0.3) < 1e-6,
  );
  assert.ok(
    Math.abs(dist(at("corner_top_r0", 0), at("corner_top_r2", 0)) - 0.15) <
      1e-6,
  );
  // the middle rail lies inside the old corner
  const p = at("corner_top", 2);
  assert.ok(p[0] < 1 && p[1] < 0.5);
  assert.equal(b.rails.measure.under10, 0, b.report.join("\n"));
  assert.match(
    b.report.join("\n"),
    /round corner_top: 2 facets across a width from 0 m at z -2 to 0.3 m at z 2/,
  );
});

test("a form named between a rounded rail and its neighbour lies between the round's nearer rail and that neighbour", () => {
  const b = buildRails(
    "b",
    box({
      round: { rails: ["corner_top"], width: 0.2, facets: 2 },
      forms: [
        {
          kind: "channel",
          name: "deck",
          between: ["top_centre", "corner_top"],
          from: -1,
          to: 1,
          width: 0.1,
          depth: 0.03,
          fade: 0.4,
        },
      ],
    }),
  );
  assert.ok(b.mesh.check?.ok, b.report[0]);
  assert.match(
    b.report.join("\n"),
    /form deck: a channel 0.1 m wide, 0.03 m deep, its floor flat between top_centre and corner_top_r0/,
  );
});

test("ends rounded over: a flat end's rim and a raked mouth's rim and lip; valid", () => {
  const plain = buildRails("b", box());
  const b = buildRails(
    "b",
    box({
      ends: { front: { kind: "flat", round: { width: 0.2, facets: 2 } } },
    }),
  );
  assert.ok(b.mesh.check?.ok, b.report[0]);
  const rep = b.report.join("\n");
  assert.match(
    rep,
    /front rim rounded over 0.141 m along the body and across the face in 2 facets/,
  );
  // the body still reaches z 2; its front face is smaller; the old rim corner (1, 0.5, 2) is gone
  const { hi } = bounds(b.mesh);
  assert.ok(Math.abs(hi[2] - 2) < 1e-9);
  assert.ok(Math.abs(bounds(plain.mesh).hi[2] - 2) < 1e-9);
  let corner = false;
  for (let i = 0; i < b.mesh.positions.length; i += 3)
    if (
      dist(
        [b.mesh.positions[i], b.mesh.positions[i + 1], b.mesh.positions[i + 2]],
        [1, 0.5, 2],
      ) < 1e-6
    )
      corner = true;
  assert.equal(corner, false);
  const mouth = buildRails(
    "b",
    box({
      ends: {
        front: {
          kind: "flat",
          rake: 30,
          inset: 0.15,
          recess: 0.3,
          round: { width: 0.1, facets: 2, mouth: 0.05 },
        },
      },
    }),
  );
  assert.ok(mouth.mesh.check?.ok, mouth.report.join("\n"));
  assert.match(
    mouth.report.join("\n"),
    /front mouth's lip rounded over 0.05 m in 2 facets/,
  );
});

test("a rounded corner under a wide inset side: the inset does not fold back, and a mouth on a rounded body with its rim rounded over is valid", () => {
  // a section with a short facet at its top corner; the top's inset is wider than the facets
  const loop: Vec3[] = [
    [-1, -0.5, 2],
    [1, -0.5, 2],
    [1, 0.3, 2],
    [0.96, 0.44, 2],
    [0.84, 0.5, 2],
    [-0.84, 0.5, 2],
    [-0.96, 0.44, 2],
    [-1, 0.3, 2],
  ];
  const ins = insetSidesLoop(
    loop,
    { top: 0.4, bottom: 0.05, sides: 0.05 },
    [0, 0, 1],
  );
  for (let i = 0; i < loop.length; i++) {
    const j = (i + 1) % loop.length;
    const e = [0, 1].map((k) => loop[j][k] - loop[i][k]);
    const f = [0, 1].map((k) => ins[j][k] - ins[i][k]);
    assert.ok(
      e[0] * f[0] + e[1] * f[1] >= -1e-12,
      `inset edge ${i} turned back`,
    );
  }
  // every inset point stays inside the section
  for (const p of ins)
    assert.ok(Math.abs(p[0]) <= 0.95 + 1e-9 && p[1] <= 0.1 + 1e-9);
  const b = buildRails(
    "b",
    box({
      rails: [
        { name: "top_centre", points: line(0, 0.5) },
        {
          name: "corner_top",
          points: line(1, 0.5),
          round: { width: 0.3, facets: 3 },
        },
        { name: "corner_bot", points: line(1, -0.5) },
        { name: "keel", points: line(0, -0.5) },
      ],
      ends: {
        front: {
          kind: "flat",
          rake: 20,
          inset: { top: 0.4, bottom: 0.05, sides: 0.05 },
          lip: { proud: 0.05 },
          recess: 0.3,
          round: { width: 0.1, facets: 2, mouth: 0.04 },
        },
      },
    }),
  );
  assert.ok(b.mesh.check?.ok, b.report.join("\n"));
  assert.match(
    b.report.join("\n"),
    /the inset is measured from the rim as it was, so each of its sides is 0.071 m less on the face/,
  );
});

test("a mouth floor the ear clip cannot cap (points in a line along its top, a slight dent) is capped by a fan from its middle", () => {
  // the front mouth's floor of the P3.3m generated pod (rounded shoulders, the rim rounded over)
  const ring: Vec3[] = [
    [2.586, -0.0108, 1.0608],
    [2.5977, -0.0042, 1.0608],
    [2.618, 0.0004, 1.0575],
    [2.6429, 0.0061, 1.0534],
    [2.6993, 0.0189, 1.0443],
    [2.7884, 0.0189, 1.0443],
    [3.2726, 0.0189, 0.8907],
    [3.3469, 0.0055, 0.8609],
    [3.354, 0.0055, 0.8609],
    [3.3597, 0.0055, 0.8609],
    [3.3638, 0.0055, 0.8609],
    [3.406, -0.0614, 0.8175],
    [3.4146, -0.408, 0.6536],
    [3.4037, -0.4544, 0.6349],
    [3.3807, -0.4982, 0.6206],
    [3.3329, -0.5524, 0.6081],
    [3.3138, -0.5646, 0.6076],
    [3.2914, -0.5711, 0.6106],
    [2.6953, -0.5711, 0.7703],
    [2.5841, -0.4451, 0.8588],
    [2.5841, -0.2164, 0.9655],
  ];
  const ids = ring.map((_, i) => i);
  const pl = loopPlane(ring, [0, 0, 1]);
  assert.equal(
    earClip(ids, (v) => ring[v], pl.n),
    null,
  );
  const pts = [...ring];
  const fan = fanCap(
    ids,
    (v) => pts[v],
    pl.n,
    (p) => pts.push(p) - 1,
  );
  assert.ok(fan);
  assert.equal(fan.length, ring.length);
  // each ring edge once, from the one new middle point, every triangle turning the same way
  fan.forEach(([m, a, b], i) => {
    assert.equal(m, ring.length);
    assert.deepEqual([a, b], [i, (i + 1) % ring.length]);
  });
  const signs = fan.map(([a, b, c]) => {
    const u = [0, 1, 2].map((k) => pts[b][k] - pts[a][k]);
    const w = [0, 1, 2].map((k) => pts[c][k] - pts[a][k]);
    const n = [
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    ];
    return Math.sign(n[0] * pl.n[0] + n[1] * pl.n[1] + n[2] * pl.n[2]);
  });
  assert.equal(new Set(signs).size, 1);
});

const pod = (
  share: Partial<NonNullable<RailsSpec["shares"]>> = {},
): RailsSpec => {
  const p = podSpec(-1, 1);
  return {
    ...p,
    shares: { ...(p.shares as object), ...share } as RailsSpec["shares"],
  };
};

/** The largest fold across the hull's edge (the pod's reply). */
const edgeFold = (rep: string) =>
  Number(/hull's edge [\d.]+ \/ [\d.]+ \/ ([\d.]+) deg/.exec(rep)?.[1] ?? NaN);

test("a fillet where a pod shares the hull's edge: a hollow across both bodies, run out at the stretch's ends; one valid piece", () => {
  const plain = buildRailsGroup([
    { op: "hull", spec: hullSpec() },
    { op: "pod", spec: pod() },
  ]);
  const g = buildRailsGroup([
    { op: "hull", spec: hullSpec() },
    {
      op: "pod",
      spec: pod({ fillet: { width: 0.15, facets: 3, runout: 0.5 } }),
    },
  ]);
  assert.ok(g.mesh.check?.ok, g.mesh.check?.message ?? "");
  assert.equal(g.mesh.check?.pieces, 1);
  const words = g.words.join("\n");
  assert.match(
    words,
    /fillet: hull's edge with pod's inner: a (hollow|bulge)[^]*3 facets over z -1 to 1, running out to nothing over 0.5 m at each end/,
  );
  const [h, p] = g.bodies;
  assert.ok(h.rails.names.includes("fillet_edge_1"), h.rails.names.join());
  assert.ok(p.rails.names.includes("fillet_inner_1"), p.rails.names.join());
  // full width at z 0, nothing at the stretch's ends (the run-out), the rails together outside it
  const a0 = h.rails.at("fillet_edge_1", 0)!;
  const b0 = p.rails.at("fillet_inner_1", 0)!;
  assert.ok(dist(a0, b0) > 0.1, `band ${dist(a0, b0)}`);
  assert.ok(
    dist(h.rails.at("fillet_edge_1", -1)!, h.rails.at("edge", -1)!) < 1e-9,
  );
  assert.ok(
    dist(h.rails.at("fillet_edge_1", 3)!, h.rails.at("edge", 3)!) < 1e-9,
  );
  assert.ok(h.rails.stations.includes(-0.5) && h.rails.stations.includes(0.5));
  const before = edgeFold(plain.bodies[1].report.join("\n"));
  const after = edgeFold(p.report.join("\n"));
  assert.ok(after < before - 5, `fold ${before} -> ${after} deg`);
  // the other shape is valid too
  const lip = buildRailsGroup([
    { op: "hull", spec: hullSpec() },
    {
      op: "pod",
      spec: pod({
        fillet: { width: 0.15, facets: 2, shape: "bulge", runout: 0.5 },
      }),
    },
  ]);
  assert.ok(lip.mesh.check?.ok, lip.mesh.check?.message ?? "");
  assert.match(
    lip.words.join("\n"),
    /fillet: hull's edge with pod's inner: a bulge/,
  );
});

test("a run-out where the pod runs on past the hull's edge: the edge carried along the pod's side to a point, no square face; one valid piece", () => {
  const g = buildRailsGroup([
    { op: "hull", spec: hullSpec() },
    {
      op: "pod",
      spec: pod({ runout: { length: 0.6, facets: 3, end: "point" } }),
    },
  ]);
  assert.ok(g.mesh.check?.ok, g.mesh.check?.message ?? "");
  assert.equal(g.mesh.check?.pieces, 1);
  const words = g.words.join("\n");
  assert.match(
    words,
    /run-out: hull's edge and chine carried on 0.6 m past z 1 along pod's side in 3 stations \(z 1.2, 1.4, 1.6\)/,
  );
  const [h, p] = g.bodies;
  // the two shared rails meet in one point at the run-out's end, on the pod's own side
  const e = h.rails.at("edge", 1.6)!;
  const c = h.rails.at("chine", 1.6)!;
  assert.ok(dist(e, c) < 1e-9);
  assert.ok(dist(p.rails.at("inner", 1.6)!, e) < 1e-9);
  // narrower on a round profile on the way
  const w1 = dist(h.rails.at("edge", 1)!, h.rails.at("chine", 1)!);
  const w2 = dist(h.rails.at("edge", 1.2)!, h.rails.at("chine", 1.2)!);
  assert.ok(w2 < w1 && w2 > 0.85 * w1, `${w1} -> ${w2}`);
  // with a fillet too
  const both = buildRailsGroup([
    { op: "hull", spec: hullSpec() },
    {
      op: "pod",
      spec: pod({
        runout: { length: 0.6, facets: 3 },
        fillet: { width: 0.12, facets: 2, runout: 0.4 },
      }),
    },
  ]);
  assert.ok(both.mesh.check?.ok, both.mesh.check?.message ?? "");
});

test("a hull, a wing ring and a pod: the wing filleted into both, one valid piece", () => {
  const zs = [-1, 1];
  const ln = (x: number, y: number): Vec3[] => zs.map((z) => [x, y, z] as Vec3);
  const podR: RailsSpec = {
    mirror: false,
    rails: [
      { name: "in_top", points: line(2.0, 0.1, [-2.5, 2.5]) },
      { name: "out_top", points: line(2.6, 0.3, [-2.5, 2.5]) },
      { name: "out_bot", points: line(2.6, -0.4, [-2.5, 2.5]) },
      { name: "in_bot", points: line(2.0, -0.2, [-2.5, 2.5]) },
    ],
    stations: [-2.5, -1.5, -1, 0, 1, 1.5, 2.5],
  };
  const fillet = { width: 0.12, facets: 2, runout: 0.4 };
  const wingR: RailsSpec = {
    mirror: false,
    rails: [
      { name: "root_top", points: ln(1.2, 0) },
      { name: "tip_top", points: ln(2.0, 0.1) },
      { name: "tip_bot", points: ln(2.0, -0.2) },
      { name: "root_bot", points: ln(0.9, -0.25) },
    ],
    stations: [-1, 0, 1],
    shares: [
      { rail: "edge", of: "hull", from: -1, to: 1, fillet },
      {
        rail: "in_top",
        of: "pod",
        and: "in_bot",
        from: -1,
        to: 1,
        own: ["tip_top", "tip_bot"],
        fillet,
      },
    ],
  };
  const g = buildRailsGroup([
    { op: "hull", spec: hullSpec() },
    { op: "pod", spec: podR },
    { op: "wing", spec: wingR },
  ]);
  assert.ok(g.mesh.check?.ok, g.mesh.check?.message ?? "");
  assert.equal(g.mesh.check?.pieces, 1);
  const words = g.words.join("\n");
  assert.match(words, /fillet: hull's edge with wing's root_top/);
  assert.match(words, /fillet: pod's in_top with wing's tip_top/);
});

test("a shared rail is not rounded by round: refused with the fillet to state", () => {
  assert.throws(
    () =>
      buildRailsGroup([
        {
          op: "hull",
          spec: hullSpec({ round: { rails: ["edge"], width: 0.1 } }),
        },
        { op: "pod", spec: pod() },
      ]),
    /rail edge is shared with pod[^]*fillet/,
  );
  // "all" leaves the shared rails out and says so
  const g = buildRailsGroup([
    {
      op: "hull",
      spec: hullSpec({ round: { rails: "all", width: 0.06, facets: 2 } }),
    },
    { op: "pod", spec: pod() },
  ]);
  assert.ok(g.mesh.check?.ok, g.mesh.check?.message ?? "");
  assert.match(
    g.bodies[0].report.join("\n"),
    /round: all rails but the shared ones \(edge, chine/,
  );
});
