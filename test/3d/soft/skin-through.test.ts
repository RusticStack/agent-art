// Skins through lifted lines: the bodies of a generated craft of boxes rebuilt from its edges as
// traced on one perspective picture (1 px of noise on every traced point) and lifted by symmetry
// or onto a stated plane.
import { test } from "node:test";
import assert from "node:assert/strict";
import { meshCentre, type CamParams } from "../../../src/core3d/ref/camera.ts";
import { camBasis } from "../../../src/core3d/ref/campairs.ts";
import {
  liftLineOnPlane,
  liftLinePair,
  projectB,
  type Px,
} from "../../../src/core3d/ref/symmetry.ts";
import { buildSkin, type SkinSpec } from "../../../src/core3d/soft/skin.ts";
import { craft } from "../ref/craft.ts";

type V3 = [number, number, number];
const W = 1200;
const H = 700;
const TRUTH: CamParams = {
  az: 50,
  el: 30,
  roll: 3,
  distance: 11,
  fov: 40,
  sx: 0,
  sy: 0,
};
const B = camBasis(TRUTH, meshCentre(craft().mesh).centre, W, H);
const LENGTH = 6.4;

let seed = 3;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return (seed / 2 ** 32) * 2 - 1;
};
/** A straight edge traced as a few points, each 1 px off. */
const traced = (a: V3, b: V3, n = 4): Px[] =>
  Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    const p = projectB(
      B,
      [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * t) as V3,
    )!;
    return [p[0] + rnd(), p[1] + rnd()];
  });
const tw = (p: V3): V3 => [-p[0], p[1], p[2]];
/** A line and its twin, lifted. */
const pair = (a: V3, b: V3) =>
  liftLinePair(B, traced(a, b), traced(tw(a), tw(b))).points;

/** Largest distance from the rebuilt body to the box surface and from the box corners to the body. */
function offBox(
  spec: SkinSpec,
  lo: V3,
  hi: V3,
): { body: number; corners: number; report: string[] } {
  const b = buildSkin("t", spec);
  const P = b.mesh.positions;
  let body = 0;
  for (let i = 0; i < P.length; i += 3) {
    const p = [P[i], P[i + 1], P[i + 2]];
    const out = [0, 1, 2].map((k) => Math.max(lo[k] - p[k], 0, p[k] - hi[k]));
    const outside = Math.hypot(out[0], out[1], out[2]);
    const inside = Math.min(
      ...[0, 1, 2].flatMap((k) => [p[k] - lo[k], hi[k] - p[k]]),
    );
    body = Math.max(body, outside > 0 ? outside : inside);
  }
  let corners = 0;
  for (let c = 0; c < 8; c++) {
    const q = [
      c & 1 ? hi[0] : lo[0],
      c & 2 ? hi[1] : lo[1],
      c & 4 ? hi[2] : lo[2],
    ];
    let d = Infinity;
    for (let i = 0; i < P.length; i += 3)
      d = Math.min(
        d,
        Math.hypot(P[i] - q[0], P[i + 1] - q[1], P[i + 2] - q[2]),
      );
    corners = Math.max(corners, d);
  }
  return { body, corners, report: b.report };
}

test("the hull box through its four lifted long edges", () => {
  const lines = {
    top: pair([0.6, 0.25, -3], [0.6, 0.25, 2]),
    bottom: pair([0.6, -0.3, -3], [0.6, -0.3, 2]),
  };
  const r = offBox(
    { through: ["top", "bottom"], lines, sections: [] } as SkinSpec,
    [-0.6, -0.3, -3],
    [0.6, 0.25, 2],
  );
  console.log(
    `hull: body ${r.body.toFixed(3)} m, corners ${r.corners.toFixed(3)} m`,
  );
  assert.ok(
    r.body < 0.02 * LENGTH && r.corners < 0.02 * LENGTH,
    JSON.stringify(r),
  );
  assert.ok(
    r.report.some(
      (l) =>
        /^station 1 at z -3\.\d+ m: found top_l, /.test(l) ||
        /found .*top_l/.test(l),
    ),
    r.report.join("\n"),
  );
});

test("the canopy box with the underside mirrored from the top", () => {
  // top edge and the widest edge traced; what is below the widest edge mirrored up to down
  const lines = {
    top: pair([0.3, 0.6, 0.4], [0.3, 0.6, 1.6]),
    waist: pair([0.3, 0.425, 0.4], [0.3, 0.425, 1.6]),
  };
  const spec = {
    through: ["top", "waist"],
    lines,
    under: "mirror_top",
    sections: [],
  } as SkinSpec;
  const r = offBox(spec, [-0.3, 0.25, 0.4], [0.3, 0.6, 1.6]);
  console.log(
    `canopy: body ${r.body.toFixed(3)} m, corners ${r.corners.toFixed(3)} m`,
  );
  assert.ok(
    r.body < 0.02 * LENGTH && r.corners < 0.02 * LENGTH,
    JSON.stringify(r),
  );
  assert.ok(
    r.report.some((l) => /assumed .*top_l_under \(mirror_top\)/.test(l)),
    r.report.join("\n"),
  );
});

test("the pod off the centre plane: two top edges, not mirrored, a stated depth under them", () => {
  const lines = {
    outer: pair([1.9, 0.15, -2.4], [1.9, 0.15, 0.6]),
    inner: pair([1.3, 0.15, -2.4], [1.3, 0.15, 0.6]),
  };
  const spec = {
    through: ["outer", "inner"],
    lines,
    mirror: false,
    under: 0.5,
    sections: [],
  } as SkinSpec;
  const r = offBox(spec, [1.3, -0.35, -2.4], [1.9, 0.15, 0.6]);
  console.log(
    `pod: body ${r.body.toFixed(3)} m, corners ${r.corners.toFixed(3)} m`,
  );
  assert.ok(
    r.body < 0.02 * LENGTH && r.corners < 0.02 * LENGTH,
    JSON.stringify(r),
  );
  assert.ok(r.report.some((l) => /depth 0\.5 m/.test(l)));
});

test("a wing plate through its top outline lifted onto the stated plane y = 0.02", () => {
  const loop: V3[] = [
    [0.6, 0.02, -2],
    [1.3, 0.02, -2],
    [1.3, 0.02, -0.4],
    [0.6, 0.02, -0.4],
  ];
  const px = loop.map((p) => {
    const q = projectB(B, p)!;
    return [q[0] + rnd(), q[1] + rnd()] as Px;
  });
  const outline = liftLineOnPlane(
    B,
    px,
    { point: [0, 0.02, 0], normal: [0, 1, 0] },
    { step: 1000, closed: true },
  ).points;
  const spec = { plate: { outline, thickness: 0.14, face: "top" } } as SkinSpec;
  const r = offBox(spec, [0.6, -0.12, -2], [1.3, 0.02, -0.4]);
  console.log(
    `wing plate: body ${r.body.toFixed(3)} m, corners ${r.corners.toFixed(3)} m`,
  );
  assert.ok(
    r.body < 0.02 * LENGTH && r.corners < 0.02 * LENGTH,
    JSON.stringify(r),
  );
  // a taper makes the faces smaller than the mid outline
  const t = buildSkin("w", {
    plate: { outline, thickness: 0.14, taper: 0.05 },
  } as SkinSpec);
  assert.equal(t.mesh.check?.ok, true);
});

test("a missing line is refused with the known names", () => {
  assert.throws(
    () =>
      buildSkin("t", {
        through: ["nope"],
        lines: {
          top: [
            [0, 0, 0],
            [0, 0, 1],
          ],
        },
        sections: [],
      } as SkinSpec),
    /no lifted line "nope"[\s\S]*known: top/,
  );
});
