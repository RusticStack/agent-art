// Ridges stated along a named side land on that side. Grooves (cut: true) open on the named
// edge even when an inset is given (the inset once moved them that far into the face, so slots
// meant for the top landed on a band lower down); the reply says where the first and last lie.
// Bars keep their inset.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { buildProfile } from "../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../src/core3d/hard/profile.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();

// a shell: top from u 4 to 112 mm at v 18 mm, a stepped nose low at the front
const PTS = [
  [4, 18],
  [112, 18],
  [112, -20],
  [26, -20],
  [16, -31],
  [-2, -31],
  [-9, -24],
  [-9, 4],
];
const OUTLINE = {
  start: [PTS[0]![0]! / 1000, PTS[0]![1]! / 1000],
  segments: PTS.slice(1).map((p, k) => ({
    to: [p[0]! / 1000, p[1]! / 1000],
    ...(k === 0 ? { name: "top" } : {}),
  })),
  close: true,
};
const RIDGES = {
  on: "both",
  along: ["top"],
  inset: 0.026,
  count: 7,
  width: 0.0032,
  height: 0.0025,
  length: 0.007,
  lean: 25,
};
const shell = (ridges: object) =>
  buildProfile(cad, "hg", {
    outline: OUTLINE,
    plane: "left",
    width: 0.038,
    panel: [
      {
        region: {
          below: [
            [-0.03, -0.011],
            [0.13, -0.011],
          ],
        },
        raise: 0.0016,
        edge: { chamfer: [0.0016, 0.0012] },
      },
    ],
    ridges,
  } as unknown as ProfileSpec);

/** Lowest and highest v (world y) of the faces whose name matches. */
function vSpan(p: Part, re: RegExp): [number, number] {
  const m = partMesh(cad, p);
  let lo = Infinity;
  let hi = -Infinity;
  for (let t = 0; t < m.region.length; t++) {
    if (!re.test(m.regions[m.region[t]!]?.name ?? "")) continue;
    for (let j = 0; j < 3; j++) {
      const y = m.positions[m.triangles[t * 3 + j]! * 3 + 1]!;
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
  }
  return [lo, hi];
}

test("grooves cut along the named top open on the top edge, not an inset lower down", () => {
  const p = shell({ ...RIDGES, cut: true });
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1);
  const [lo, hi] = vSpan(p, /groove_(wall|floor)/);
  // from the top edge (18 mm) down at most the groove's length
  assert.ok(Math.abs(hi - 0.018) < 1e-4, `top of the grooves ${hi}`);
  assert.ok(lo > 0.018 - 0.0075, `bottom of the grooves ${lo}`);
  const line = refLines(p).join(" ");
  assert.match(
    line,
    /ridges \(grooves\): 7 groove\(s\) .* cut into top .*the first at \([\d.-]+, 0\.018\) m and the last at \([\d.-]+, 0\.018\) m in the left plane/,
  );
  assert.match(line, /inset 0\.026 m left out: a groove opens on the edge/);
  p.dispose();
});

test("bars along the named top keep their inset and say where they lie", () => {
  const p = shell({ ...RIDGES, inset: 0.002, lean: 0, length: 0.006 });
  const [lo, hi] = vSpan(p, /ridge_(top|foot)/);
  // 2 mm in from the top edge, 6 mm long: v from 10 to 16 mm (round ends a little past)
  assert.ok(hi < 0.0165 && hi > 0.015, `top of the bars ${hi}`);
  assert.ok(lo > 0.009 && lo < 0.011, `bottom of the bars ${lo}`);
  assert.match(
    refLines(p).join(" "),
    /ridges: 7 round bar\(s\) .* 0\.002 m in from the edge, .*the first at \([\d.-]+, 0\.016\) m/,
  );
  p.dispose();
});
