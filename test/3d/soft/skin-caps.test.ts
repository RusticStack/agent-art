// Flat caps on long thin outlines: a section that is not star-shaped about its box centre (a thin
// chevron, a thin plate with a pointed end) is closed by a polygon cap, not by shrunk rings that cross.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSkin, type SkinSpec } from "../../../src/core3d/soft/skin.ts";
import { earClip, starShaped } from "../../../src/core3d/soft/cap.ts";

type V2 = [number, number];

/** A thin chevron (a V of two arms), 4 m wide, 0.12 m thick, clockwise in u, v. */
const chevron: V2[] = [
  [-2, 0.6],
  [-1.94, 0.66],
  [0, 0.06],
  [1.94, 0.66],
  [2, 0.6],
  [0, -0.06],
];

test("ear clipping a thin chevron gives n - 2 triangles covering its area", () => {
  const t = earClip(chevron);
  assert.equal(t.length, chevron.length - 2);
  const area = (p: V2[]) =>
    Math.abs(
      p.reduce(
        (s, a, i) =>
          s + a[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * a[1],
        0,
      ) / 2,
    );
  const sum = t.reduce(
    (s, [a, b, c]) => s + area([chevron[a], chevron[b], chevron[c]]),
    0,
  );
  assert.ok(Math.abs(sum - area(chevron)) < 1e-9, `${sum} vs ${area(chevron)}`);
  assert.equal(starShaped(chevron, [0, 0.3]), false);
  assert.equal(
    starShaped(
      [
        [-1, -1],
        [-1, 1],
        [1, 1],
        [1, -1],
      ],
      [0, 0],
    ),
    true,
  );
});

for (const detail of [0.05, 0.25])
  test(`a thin wing outline of 120 uneven points extruded along its normal (flat caps are the wing faces), detail ${detail} m`, () => {
    // 8 m long, 0.5 to 1.2 m wide, 2 cm of noise as a lifted outline has: not star-shaped
    let s = 5;
    const rnd = () =>
      ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
    const corners = [
      [-4, 0.6],
      [4, 0.25],
      [4.05, -0.25],
      [-4, -0.6],
    ];
    const wing: number[][] = [];
    for (let i = 0; i < 4; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % 4];
      const m = Math.max(
        1,
        Math.round((120 * Math.hypot(b[0] - a[0], b[1] - a[1])) / 17),
      );
      for (let k = 0; k < m; k++)
        wing.push([
          a[0] + ((b[0] - a[0]) * k) / m + 0.02 * rnd(),
          a[1] + ((b[1] - a[1]) * k) / m + 0.02 * rnd(),
        ]);
    }
    assert.equal(starShaped(wing as [number, number][], [0, 0]), false);
    const sec = (at: number) => ({ at, shape: "polygon", points: wing });
    const b = buildSkin("wing", {
      sections: [sec(0), sec(0.12)],
      detail,
    } as unknown as SkinSpec);
    assert.equal(b.mesh.check?.ok, true, String(b.mesh.check?.message));
  });

test("a thin plate with a pointed end (a long thin triangle outline) builds with flat caps", () => {
  // a plate 6 m long, 0.08 m thick, tip 0.02 m wide: the cap sections are long and thin
  const sec = (at: number, w: number) => ({
    at,
    shape: "polygon",
    points: [
      [-w / 2, 0.04],
      [w / 2, 0.04],
      [w / 2 + 0.01, 0],
      [w / 2, -0.04],
      [-w / 2, -0.04],
      [-w / 2 - 0.01, 0],
    ],
  });
  const b = buildSkin("blade", {
    sections: [sec(0, 3), sec(6, 0.02)],
    detail: 0.05,
  } as unknown as SkinSpec);
  assert.equal(b.mesh.check?.ok, true, String(b.mesh.check?.message));
});
