// How a rails body's bent cells are split: along the diagonal its strip agrees on (as before), along
// the diagonal that folds least, made of four triangles round the middle where that still folds
// over the stated angle, or along a stated flow rail; the reply counts the diagonal folds.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildRailsGroup,
  type RailsSpec,
} from "../../../src/core3d/soft/rails.ts";

/** A body swelling in plan toward its rear and in height toward its front, from six sections. */
const swelling = (extra: Partial<RailsSpec> = {}): RailsSpec => {
  const ats = [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5];
  const N = 7;
  return {
    sections: ats.map((at) => ({
      at,
      points: Array.from({ length: N }, (_, k) => {
        const a = (Math.PI * k) / (N - 1);
        return {
          name: `p${k}`,
          u: Math.sin(a),
          v: 0.5 + 0.5 * Math.cos(a),
          fold: "soft" as const,
        };
      }),
    })),
    guides: {
      half_width: [
        [-2.5, 0.3],
        [-1.2, 0.95],
        [2.5, 0.55],
      ],
      top: [
        [-2.5, 0.15],
        [1.2, 0.75],
        [2.5, 0.4],
      ],
      bottom: [
        [-2.5, -0.15],
        [1.2, -0.6],
        [2.5, -0.35],
      ],
    },
    rails: [],
    stations: ats,
    ...extra,
  };
};

/** The largest fold inside any cell (between two of its own triangles), degrees. */
function largestDiagonalFold(g: ReturnType<typeof buildRailsGroup>): number {
  const P = g.mesh.positions;
  const nrm = (v: number[]) => {
    const p = v.map((i) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]]);
    const u = [0, 1, 2].map((q) => p[1][q] - p[0][q]);
    const w = [0, 1, 2].map((q) => p[2][q] - p[0][q]);
    const n = [
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]);
    return n.map((x) => x / l);
  };
  const byCell = new Map<number, number[][]>();
  for (const t of g.tris)
    if (t.cell !== undefined && t.row !== undefined && !t.mirrored && !t.drop)
      byCell.set(t.cell, [...(byCell.get(t.cell) ?? []), t.v]);
  let most = 0;
  for (const list of byCell.values())
    for (let a = 0; a < list.length; a++)
      for (let b = a + 1; b < list.length; b++) {
        const shared = list[a].filter((v) => list[b].includes(v));
        if (shared.length !== 2) continue;
        const na = nrm(list[a]);
        const nb = nrm(list[b]);
        const c = Math.max(
          -1,
          Math.min(1, na[0] * nb[0] + na[1] * nb[1] + na[2] * nb[2]),
        );
        const d = (Math.acos(c) * 180) / Math.PI;
        most = Math.max(most, d);
      }
  return most;
}

test('a swelling body from six sections: "split": "fold" leaves no diagonal fold over 8 deg where the strip\'s diagonal left several; the reply counts them', () => {
  const plain = buildRailsGroup([{ op: "b", spec: swelling() }]);
  const fold = buildRailsGroup([
    { op: "b", spec: swelling({ split: "fold" }) },
  ]);
  for (const g of [plain, fold])
    assert.ok(g.mesh.check?.ok, g.mesh.check?.message ?? "");
  const before = largestDiagonalFold(plain);
  const after = largestDiagonalFold(fold);
  assert.ok(before > 8, `before ${before}`);
  assert.ok(after <= 8, `after ${after}`);
  const r0 = plain.bodies[0].report.join("\n");
  const r1 = fold.bodies[0].report.join("\n");
  const n0 = Number(
    /split: [^;]*; (\d+) cells between stations fold more than 8 deg/.exec(
      r0,
    )?.[1],
  );
  assert.ok(n0 > 0, r0);
  assert.match(
    r0,
    /"split": "fold" splits each along the diagonal that folds least/,
  );
  assert.match(r1, /made of four triangles round their middle/);
  assert.match(r1, /; 0 cells between stations fold more than 8 deg/);
});

test('"split": "strip" (the default) builds the same mesh as no statement; a flow rail splits along its run; a flow rail that is not one is refused', () => {
  const a = buildRailsGroup([{ op: "b", spec: swelling() }]);
  const b = buildRailsGroup([{ op: "b", spec: swelling({ split: "strip" }) }]);
  assert.deepEqual([...a.mesh.triangles], [...b.mesh.triangles]);
  assert.deepEqual([...a.mesh.positions], [...b.mesh.positions]);
  const f = buildRailsGroup([
    { op: "b", spec: swelling({ split: { flow: "p3" }, split_angle: 5 }) },
  ]);
  assert.ok(f.mesh.check?.ok);
  assert.match(
    f.bodies[0].report.join("\n"),
    /split: each bent cell along the diagonal nearest rail p3's run; \d+ cells? between stations folds? more than 5 deg/,
  );
  assert.throws(
    () =>
      buildRailsGroup([
        { op: "b", spec: swelling({ split: { flow: "nope" } }) },
      ]),
    /"split" follows rail "nope", which is not one of p0/,
  );
});
