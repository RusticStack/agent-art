// A bordered body with a swell is cut into flat strips only where its thickness bends: a straight
// taper needs no cut between its stations (its faces stay whole and mesh as few large triangles),
// a smooth swell takes as few strips as keep the faces within SWELL_CHORD of the curve.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { SWELL_CHORD, swellCuts } from "../../../src/core3d/hard/border.ts";
import { buildProfile } from "../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../src/core3d/hard/profile.ts";

const cad = await loadCad();

test("swellCuts: none inside a straight blend, a smooth blend within the chord", () => {
  const lin = (u: number) => 0.026 + ((0.0176 - 0.026) * u) / 0.4;
  assert.deepEqual(swellCuts([0, 0.4], [0, 0.4], lin), [0, 0.4]);
  // a bend at a station is kept
  const bent = (u: number) =>
    u < 0.2 ? 0.026 - 0.01 * u : 0.024 - 0.03 * (u - 0.2);
  assert.deepEqual(swellCuts([0, 0.4], [0, 0.2, 0.4], bent), [0, 0.2, 0.4]);
  // smooth: every strip within the chord of the faces (half the thickness)
  const sm = (u: number) => 0.02 + 0.008 * Math.sin((u / 0.4) * Math.PI);
  const cuts = swellCuts([0, 0.4], [], sm);
  assert.ok(cuts.length > 3 && cuts.length < 100, `${cuts.length} cuts`);
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i]!;
    const b = cuts[i + 1]!;
    for (let k = 1; k < 20; k++) {
      const u = a + ((b - a) * k) / 20;
      const line = sm(a) + ((sm(b) - sm(a)) * (u - a)) / (b - a);
      assert.ok(Math.abs(line - sm(u)) / 2 <= SWELL_CHORD * 1.05, `at ${u}`);
    }
  }
});

// a slanted frame far from the origin with a rounded opening, a traced polyline (a point every
// 5 mm), tapered 26 to 17.6 mm, bordered
const DX = 0.6;
const slant = (u: number, v: number) => [DX + u, v - 0.17 * u];
const traced = (pts: number[][]) => ({
  start: pts[0],
  segments: pts.slice(1).map((p) => ({ to: p })),
  close: true,
});
const outer: number[][] = [];
for (let u = 0; u <= 0.2; u += 0.005) outer.push(slant(u, 0));
for (let u = 0.2; u >= 0; u -= 0.005) outer.push(slant(u, 0.06));
const slot: number[][] = [];
for (let u = 0.02; u <= 0.18; u += 0.005) slot.push(slant(u, 0.02));
for (let k = 1; k < 20; k++) {
  const a = -Math.PI / 2 + (Math.PI * k) / 20;
  slot.push(slant(0.18 + 0.01 * Math.cos(a), 0.03 + 0.01 * Math.sin(a)));
}
for (let u = 0.18; u >= 0.02; u -= 0.005) slot.push(slant(u, 0.04));
const base = {
  outline: traced(outer),
  width: 0.026,
  loop: {
    inner: traced(slot),
    section: { border: { width: 0.003, drop: 0.001 } },
  },
};
const taper = {
  stations: [
    { at: DX, width: 0.026 },
    { at: DX + 0.2, width: 0.0176 },
  ],
  blend: "linear",
};

test("a straight taper on a bordered frame meshes as the untapered frame, at any rule", () => {
  const flat = buildProfile(cad, "f", base as unknown as ProfileSpec);
  const tap = buildProfile(cad, "t", {
    ...base,
    swell: taper,
  } as unknown as ProfileSpec);
  const counts = [
    [0.0006, 0.7],
    [0.0012, 1],
    [0.003, 1.5],
  ].map(([t, a]) => tap.mesh(t!, a!).triangles.length / 3);
  const flatN = flat.mesh(0.0012, 1).triangles.length / 3;
  // the same at every rule (flat faces), and no strips: within a tenth of the untapered frame
  assert.ok(
    counts.every((c) => c === counts[0]),
    counts.join(", "),
  );
  assert.ok(counts[0]! <= flatN * 1.1, `${counts[0]} vs untapered ${flatN}`);
  const m = tap.measure();
  assert.ok(m.closed);
  // its middle faces stay whole planes: the middle is one face a side (bar pieces)
  assert.ok(tap.names().length <= flat.names().length * 1.2);
  flat.dispose();
  tap.dispose();
});

test("a smooth swell on the bordered frame: strips only as the chord needs", () => {
  const sm = buildProfile(cad, "s", {
    ...base,
    swell: {
      stations: [
        { at: DX, width: 0.026 },
        { at: DX + 0.1, width: 0.022 },
        { at: DX + 0.2, width: 0.0176 },
      ],
    },
  } as unknown as ProfileSpec);
  const flat = buildProfile(cad, "f", base as unknown as ProfileSpec);
  const n = sm.mesh(0.0012, 1).triangles.length / 3;
  const flatN = flat.mesh(0.0012, 1).triangles.length / 3;
  assert.ok(n < flatN * 2, `${n} vs untapered ${flatN}`);
  assert.ok(sm.measure().closed);
  sm.dispose();
  flat.dispose();
});
