// The rails body: a stated layout of lengthwise rails and stations, one panel (or two triangles)
// per cell, no triangulator. A generated hull of 7 rails and 9 stations; a rail rising out of its
// neighbour and merging back; all rails meeting at a tip; rails read from stated views.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRails, type RailsSpec } from "../../../src/core3d/soft/rails.ts";
import { faceAngles } from "../../../src/core3d/kernel/mesh/face-angles.ts";
import type {
  RegionMesh,
  Vec3,
} from "../../../src/core3d/kernel/mesh/types.ts";
import { SECTION, STATIONS, hullRail, hullSpec } from "./railshull.ts";

const edges = (m: RegionMesh) => {
  const s = new Set<string>();
  const T = m.triangles;
  for (let t = 0; t < T.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = T[t + e];
      const b = T[t + ((e + 1) % 3)];
      s.add(a < b ? `${a},${b}` : `${b},${a}`);
    }
  return s;
};

/** Vertex of a position (exact). */
const vertexAt = (m: RegionMesh, p: Vec3) => {
  const P = m.positions;
  for (let v = 0; v < P.length / 3; v++)
    if (
      Math.abs(P[v * 3] - p[0]) < 1e-9 &&
      Math.abs(P[v * 3 + 1] - p[1]) < 1e-9 &&
      Math.abs(P[v * 3 + 2] - p[2]) < 1e-9
    )
      return v;
  return -1;
};

test("7 rails and 9 stations: (rails - 1) x (stations - 1) cells a side, every fold an edge, closed", () => {
  const b = buildRails("hull", hullSpec());
  const m = b.mesh;
  assert.ok(m.check?.ok, m.check?.message ?? "");
  assert.equal(m.check?.pieces, 1);
  const R = SECTION.length;
  const S = STATIONS.length;
  assert.equal(b.rails.measure.cells, (R - 1) * (S - 1));
  assert.equal(b.rails.measure.merged, 0);
  // triangles: each quad one panel of two triangles or two triangles, both halves, and two caps
  const capTris = m.triangles.length / 3 - 2 * 2 * (R - 1) * (S - 1);
  assert.ok(capTris > 0 && capTris <= 2 * (2 * R - 4), `caps ${capTris}`);
  // every rail is an edge of the mesh over its whole length (both halves)
  const E = edges(m);
  for (const [name] of SECTION)
    for (let s = 0; s + 1 < S; s++)
      for (const sgn of [1, -1]) {
        const a = b.rails.at(name, STATIONS[s])!;
        const c = b.rails.at(name, STATIONS[s + 1])!;
        const va = vertexAt(m, [sgn * a[0], a[1], a[2]]);
        const vc = vertexAt(m, [sgn * c[0], c[1], c[2]]);
        assert.ok(va >= 0 && vc >= 0);
        assert.ok(
          E.has(va < vc ? `${va},${vc}` : `${vc},${va}`),
          `${name} ${s}`,
        );
      }
  // no flat face under 10 degrees (no merged cells here), on the whole mesh
  const fa = faceAngles(m.positions, m.triangles);
  assert.ok(fa.least >= 10, `least ${fa.least}`);
  assert.equal(b.rails.measure.under10, 0);
  // mirror seam closed: the centre rails' vertices lie on x 0, once
  for (const name of ["top_centre", "keel"])
    for (const z of STATIONS) {
      const p = b.rails.at(name, z)!;
      assert.equal(p[0], 0);
      assert.ok(vertexAt(m, p) >= 0);
    }
  // hard edges: every rail and station edge, no diagonal
  assert.ok(m.hardEdges.length / 2 >= 2 * (R - 1) * S);
  assert.match(
    b.report[0],
    /7 rails, 9 stations .* 48 cells a side.* closed and valid, 1 piece/,
  );
  assert.match(
    b.report.join("\n"),
    /folds \(dihedral along each rail, least \/ median \/ most\): top_centre/,
  );
  assert.match(
    b.report.join("\n"),
    /panels: 48 quads \(\d+ flat, one panel each; \d+ split/,
  );
  assert.match(
    b.report.join("\n"),
    /largest [\d.]+ m2 at .* smallest [\d.]+ m2/,
  );
});

test("a rail rising out of its neighbour and merging back: cells become triangles or vanish, valid", () => {
  const rails = hullSpec().rails;
  const spine = {
    name: "spine",
    points: [
      [0.2, 0.56, -1],
      [0.2, 0.56, 1],
    ] as Vec3[],
    with: [
      { rail: "top_centre", from: -4, to: -2 },
      { rail: "top_centre", from: 2, to: 4 },
    ],
  };
  const spec: RailsSpec = {
    ...hullSpec(),
    rails: [rails[0], spine, ...rails.slice(1)],
  };
  const b = buildRails("hull", spec);
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const R = 8;
  const S = 9;
  const ms = b.rails.measure;
  // strip top_centre-spine: 2 cells merged (where it rises and where it falls back), 4 vanished
  assert.equal(ms.merged, 2);
  assert.equal(ms.vanished, 4);
  assert.equal(ms.cells, (R - 1) * (S - 1) - 4);
  assert.equal(ms.quads, (R - 1) * (S - 1) - 4 - 2);
  // no zero-area face, nothing under 10 degrees outside merged cells
  const fa = faceAngles(b.mesh.positions, b.mesh.triangles);
  assert.ok(fa.least > 1, `least ${fa.least}`);
  assert.equal(ms.under10, 0);
  const text = b.report.join("\n");
  assert.match(
    text,
    /rails run together: top_centre with spine z -4 to -2, z 2 to 4/,
  );
  assert.match(
    text,
    /2 merged into triangles where rails run together, 4 vanished/,
  );
});

test("all rails meeting at a tip: the front is a point, no cap, valid", () => {
  const tip: Vec3 = [0, 0.05, 5.5];
  const spec: RailsSpec = {
    rails: SECTION.map(([n, x, y]) => {
      const r = hullRail(n, x, y);
      return { ...r, points: [...(r.points as Vec3[]), tip] };
    }),
    stations: [...STATIONS, 5.5],
    ends: { front: "point" },
  };
  const b = buildRails("hull", spec);
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const text = b.report.join("\n");
  assert.match(text, /all rails meet at z 5.5 \(a point\)/);
  assert.match(text, /ends: rear flat; front a point \(the rails meet there\)/);
  // the last row of cells are triangles (merged), none vanish
  assert.equal(b.rails.measure.merged, SECTION.length - 1);
  assert.equal(b.rails.measure.vanished, 0);
  assert.ok(!b.mesh.regions.some((r) => r.name === "hull:front"));
});

test("auto stations where the rails bend, at most max; soft folds kept apart from hard edges", () => {
  const spec = hullSpec({ stations: { auto: true, max: 5 } });
  spec.rails = spec.rails.map((r) =>
    r.name === "crease" ? { ...r, fold: "soft" as const } : r,
  );
  const b = buildRails("hull", spec);
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  assert.equal(b.rails.stations.length, 5);
  assert.deepEqual([b.rails.stations[0], b.rails.stations[4]], [-4, 4]);
  const text = b.report.join("\n");
  assert.match(
    text,
    /stations: 5 auto \(where the rails bend most, at most 5\)/,
  );
  assert.match(text, /rails straightened between stations by at most [\d.]+ m/);
  assert.match(text, /soft folds: crease: \d+ edges, kept in rails.soft/);
  const hard = new Set<string>();
  for (let i = 0; i < b.mesh.hardEdges.length; i += 2) {
    const a = b.mesh.hardEdges[i];
    const c = b.mesh.hardEdges[i + 1];
    hard.add(a < c ? `${a},${c}` : `${c},${a}`);
  }
  assert.equal(b.rails.soft.length / 2, 2 * 4);
  for (let i = 0; i < b.rails.soft.length; i += 2) {
    const a = b.rails.soft[i];
    const c = b.rails.soft[i + 1];
    assert.ok(!hard.has(a < c ? `${a},${c}` : `${c},${a}`));
  }
});

test("rails from views: x from a top polyline, height from a side polyline or a number", () => {
  const plan: [number, number][] = [
    [0, 4],
    [0.8, 2],
    [1.2, -2],
    [1, -4],
  ];
  const spec: RailsSpec = {
    rails: [
      {
        name: "top_centre",
        views: {
          x: 0,
          side: [
            [-4, 0.3],
            [0, 0.5],
            [4, 0.2],
          ],
        },
      },
      { name: "edge", views: { top: plan, y: 0 } },
      { name: "keel", views: { x: 0, y: -0.3, from: -4, to: 4, at: [-4, 4] } },
    ],
    stations: { auto: true, max: 6 },
  };
  const b = buildRails("v", spec);
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const e = b.rails.at("edge", 2)!;
  assert.ok(Math.abs(e[0] - 0.8) < 1e-9 && e[1] === 0);
  assert.match(
    b.report.join("\n"),
    /rail edge: \d+ points read from the views \(x: a polyline of 4 points, outermost; height: stated 0\)/,
  );
});

test("a ring whose strip is one plane over several stations is valid (no false crossing)", () => {
  // a box ring whose belly ramps over three stations: its chamfer strip is one plane there
  const zs = [-2.8, -2.2, -1.5, -0.6, 0.3, 1.2];
  const xin = (z: number) =>
    2.5 + 0.1 * Math.min(1, Math.max(0, (-0.6 - z) / 1.6));
  const bot = (z: number) => -0.65 + 0.1 * Math.max(0, (-1.5 - z) / 1.3);
  const rail = (name: string, f: (z: number) => [number, number]) => ({
    name,
    points: zs.map((z) => [...f(z), z] as Vec3),
  });
  const b = buildRails("pod", {
    mirror: false,
    rails: [
      rail("inner", (z) => [xin(z), -0.12]),
      rail("in_top", (z) => [xin(z), 0.13]),
      rail("top_in", (z) => [xin(z) + 0.07, 0.2]),
      rail("top_out", () => [3.43, 0.2]),
      rail("out_top", () => [3.5, 0.13]),
      rail("out_bot", (z) => [3.5, bot(z) + 0.1]),
      rail("bot_out", (z) => [3.4, bot(z)]),
      rail("bot_in", (z) => [xin(z) + 0.1, bot(z)]),
      rail("in_bot", (z) => [xin(z), bot(z) + 0.1]),
      rail("inner_low", (z) => [xin(z) - 0.04, -0.22]),
    ],
    stations: zs,
  });
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
});
