// Sections in metres need no guides: a rails body stated only by `sections` ("unit": "m") builds,
// its guides taken from each section's box and its stations at the sections' z, the same mesh as
// stating those guides and stations by hand; the reply says so. Generated sections only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRails, type RailsSpec } from "../../../src/core3d/soft/rails.ts";

type Pt = { name: string; x: number; y: number; fold?: "soft" };
const half = (z: number): Pt[] => {
  const s = 1 - 0.04 * z * z;
  return [
    { name: "top", x: 0, y: 0.6 * s },
    { name: "crown", x: 0.3 * s, y: 0.55 * s, fold: "soft" },
    { name: "side", x: 0.5 * s, y: 0.1 },
    { name: "chine", x: 0.4 * s, y: -0.3 * s },
    { name: "keel", x: 0, y: -0.35 * s },
  ];
};
const ring = (z: number): Pt[] => {
  const s = 1 + 0.05 * z;
  return [
    { name: "in_mid", x: 1.0, y: 0 },
    { name: "in_top", x: 1.05, y: 0.3 * s },
    { name: "out_top", x: 1.5 * s, y: 0.32 * s },
    { name: "out_low", x: 1.55 * s, y: -0.2 },
    { name: "in_low", x: 1.05, y: -0.3 * s },
  ];
};
const ZS = [-2, -1, 0, 1.5, 2.5];
const sections = (f: (z: number) => Pt[]) =>
  ZS.map((z) => ({ at: z, unit: "m" as const, points: f(z) }));
/** The guides and stations a script wrote by hand: each section's box. */
const byHand = (
  f: (z: number) => Pt[],
  centre: boolean,
): Partial<RailsSpec> => {
  const box = (g: (p: Pt[]) => number) =>
    ZS.map((z) => [z, Math.round(g(f(z)) * 1000) / 1000] as [number, number]);
  const xs = (p: Pt[]) => p.map((q) => q.x);
  const ys = (p: Pt[]) => p.map((q) => q.y);
  return {
    guides: centre
      ? {
          half_width: box((p) => Math.max(...xs(p))),
          top: box((p) => Math.max(...ys(p))),
          bottom: box((p) => Math.min(...ys(p))),
        }
      : {
          inner: box((p) => Math.min(...xs(p))),
          outer: box((p) => Math.max(...xs(p))),
          top: box((p) => Math.max(...ys(p))),
          bottom: box((p) => Math.min(...ys(p))),
        },
    stations: ZS,
  };
};

for (const [what, f, centre] of [
  ["a centre body (half section, mirrored)", half, true],
  ["a ring off the centre line", ring, false],
] as const)
  test(`${what} stated only by sections in metres builds as with its guides stated by hand`, () => {
    const extra = centre ? {} : { mirror: false };
    const bare = buildRails("b", {
      ...extra,
      rails: [],
      sections: sections(f),
    } as RailsSpec);
    const hand = buildRails("b", {
      ...extra,
      rails: [],
      sections: sections(f),
      ...byHand(f, centre),
    } as RailsSpec);
    assert.ok(bare.mesh.check?.ok, bare.mesh.check?.message ?? "");
    assert.deepEqual([...bare.mesh.triangles], [...hand.mesh.triangles]);
    assert.equal(bare.mesh.positions.length, hand.mesh.positions.length);
    for (let i = 0; i < bare.mesh.positions.length; i++)
      assert.ok(
        Math.abs(bare.mesh.positions[i] - hand.mesh.positions[i]) < 1e-9,
      );
    const text = bare.report.join("\n");
    assert.match(
      text,
      centre
        ? /guides derived from the sections in metres: top, bottom, half_width from each section's box \(no "guides" needed\); stations at the 5 sections' z/
        : /guides derived from the sections in metres: top, bottom, inner, outer from each section's box \(no "guides" needed\); stations at the 5 sections' z/,
    );
    assert.doesNotMatch(hand.report.join("\n"), /guides derived/);
    // the body passes through the stated metres at each section
    for (const z of ZS)
      for (const p of f(z)) {
        const q = bare.rails.at(p.name, z)!;
        assert.ok(
          Math.abs(q[0] - p.x) < 2e-3 && Math.abs(q[1] - p.y) < 2e-3,
          `${p.name} at z ${z}`,
        );
      }
  });

test("guides stated in part are kept; the rest are derived", () => {
  const b = buildRails("b", {
    rails: [],
    sections: sections(half),
    guides: { top: ZS.map((z) => [z, 0.6 * (1 - 0.04 * z * z)]) },
  } as unknown as RailsSpec);
  assert.ok(b.mesh.check?.ok);
  assert.match(
    b.report.join("\n"),
    /guides derived from the sections in metres: bottom, half_width/,
  );
});
