// Section points in metres: a section stated with "unit": "m" and points { name, x, y } builds the
// same body as the same points turned into the guides' unit box by hand, and the reply says which
// was read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRails, type RailsSpec } from "../../../src/core3d/soft/rails.ts";

const guides = {
  inner: [
    [-2, 1.0],
    [2, 1.2],
  ] as [number, number][],
  outer: [
    [-2, 2.0],
    [2, 1.8],
  ] as [number, number][],
  top: [
    [-2, 0.3],
    [2, 0.2],
  ] as [number, number][],
  bottom: [
    [-2, -0.5],
    [2, -0.4],
  ] as [number, number][],
};
const box = (z: number) => {
  const t = (z + 2) / 4;
  const x0 = 1.0 + 0.2 * t;
  const w = 2.0 - 0.2 * t - x0;
  const y0 = -0.5 + 0.1 * t;
  const h = 0.3 - 0.1 * t - y0;
  return { x0, w, y0, h };
};
const PTS: [string, number, number][] = [
  ["a", 1.2, 0.1],
  ["b", 1.5, 0.25],
  ["c", 1.85, 0.0],
  ["d", 1.7, -0.4],
  ["e", 1.3, -0.35],
];

test('sections in metres ("unit": "m") build the same body as the same points in the unit box; the reply says which was read', () => {
  const ats = [-2, 0, 2];
  const metres: RailsSpec = {
    mirror: false,
    rails: [],
    guides,
    stations: ats,
    sections: ats.map((at, k) => ({
      at,
      unit: "m" as const,
      points: PTS.map(([name, x, y]) => ({ name, x: x + 0.02 * k, y })),
    })),
  };
  const unit: RailsSpec = {
    ...metres,
    sections: ats.map((at, k) => {
      const b = box(at);
      return {
        at,
        points: PTS.map(([name, x, y]) => ({
          name,
          u: (x + 0.02 * k - b.x0) / b.w,
          v: (y - b.y0) / b.h,
        })),
      };
    }),
  };
  const m = buildRails("pod", metres);
  const u = buildRails("pod", unit);
  assert.ok(m.mesh.check?.ok, m.mesh.check?.message ?? "");
  assert.equal(m.mesh.triangles.length, u.mesh.triangles.length);
  let most = 0;
  m.mesh.positions.forEach((v, i) => {
    most = Math.max(most, Math.abs(v - u.mesh.positions[i]));
  });
  assert.ok(most < 1e-9, `positions differ by ${most}`);
  // the body passes through the stated metres at each section's station
  const c = m.rails.at("c", 2)!;
  assert.ok(Math.abs(c[0] - 1.89) < 1e-9 && Math.abs(c[1]) < 1e-9, `[${c}]`);
  assert.match(
    m.report.join("\n"),
    /section points read in metres \(x, y\) at z -2, 0, 2, turned into the guides' box there/,
  );
  assert.match(
    u.report.join("\n"),
    /section points read in the guides' unit box \(u, v\)/,
  );
  // a point without x, y in a section in metres is refused
  const bad = structuredClone(metres);
  (
    (bad.sections![0] as unknown as { points: Record<string, unknown>[] })
      .points[0] as Record<string, unknown>
  ).x = undefined;
  assert.throws(
    () => buildRails("pod", bad),
    /section point "a" at z -2 has no x and y/,
  );
});
