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
import { resolveThrough } from "../../../src/core3d/soft/through.ts";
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

test("lines that meet in one point make a point end there: a pointed nose with a keel, a canopy pointed at both ends", () => {
  const nose: V3 = [0, 0.1, 3];
  const lines = {
    spine: [nose, [0, 0.5, 1], [0, 0.55, -2]] as V3[],
    chine: [nose, [0.6, 0.1, 1], [0.7, 0.1, -2]] as V3[],
    keel: [nose, [0, -0.4, 1], [0, -0.45, -2]] as V3[],
  };
  const b = buildSkin("hull", {
    through: ["spine", "chine"],
    lines,
    under: { keel: "keel" },
    sections: [],
  } as unknown as SkinSpec);
  assert.equal(b.mesh.check?.ok, true);
  assert.ok(
    b.report.some((l) =>
      /front station at z 3\.000 m: every line meets at \(0\.000, 0\.100\) m, made a point end 2 m long/.test(
        l,
      ),
    ),
    b.report.join("\n"),
  );
  // the tip is the meeting point
  const P = b.mesh.positions;
  let tip = Infinity;
  for (let i = 0; i < P.length; i += 3)
    tip = Math.min(
      tip,
      Math.hypot(P[i] - nose[0], P[i + 1] - nose[1], P[i + 2] - nose[2]),
    );
  assert.ok(tip < 1e-6, String(tip));
  const canopy = buildSkin("canopy", {
    through: ["ridge", "waist"],
    lines: {
      ridge: [
        [0, 0.6, 0.4],
        [0, 0.9, 1.0],
        [0, 0.6, 1.6],
      ] as V3[],
      waist: [
        [0, 0.6, 0.4],
        [0.3, 0.6, 1.0],
        [0, 0.6, 1.6],
      ] as V3[],
    },
    under: "flat",
    sections: [],
  } as unknown as SkinSpec);
  assert.equal(canopy.mesh.check?.ok, true);
  assert.equal(
    canopy.report.filter((l) => /made a point end/.test(l)).length,
    2,
  );
});

test("automatic stations take every point of every line: a gently bent spine is not cut across", () => {
  // bends of about 3 degrees, under the old 8 degree bend rule
  const spine: V3[] = Array.from(
    { length: 7 },
    (_, i) => [0, 0.5 + 0.05 * Math.sin(i * 0.9), i * 1.5 - 4] as V3,
  );
  const chine: V3[] = [
    [0.6, 0, -4],
    [0.6, 0, 5],
  ];
  const b = buildSkin("hull", {
    through: ["spine", "chine"],
    lines: { spine, chine },
    under: 0.5,
    sections: [],
  } as unknown as SkinSpec);
  const P = b.mesh.positions;
  for (const q of spine) {
    let d = Infinity;
    for (let i = 0; i < P.length; i += 3)
      d = Math.min(
        d,
        Math.hypot(P[i] - q[0], P[i + 1] - q[1], P[i + 2] - q[2]),
      );
    assert.ok(d < 1e-3, `spine point ${q.join(", ")} ${d} m off`);
  }
});

test("corners_from snaps a point to the nearest line station within the snap distance, and says how far", () => {
  const lines = {
    top: [
      [0.6, 0.25, -3],
      [0.6, 0.25, 2],
    ] as V3[],
  };
  const points = {
    low_rear: [0.6, -0.3, -2.56] as V3,
    low_front: [0.6, -0.3, 2] as V3,
  };
  const spec = {
    through: ["top"],
    lines,
    corners_from: ["low_rear", "low_front"],
    points,
    sections: [],
  };
  const a = buildSkin("hull", spec as unknown as SkinSpec);
  assert.equal(a.mesh.check?.ok, true);
  assert.ok(
    a.report.some((l) =>
      /snap to the nearest station within 0\.5 m \(10 % of the body's length.*snapped low_rear 0\.44 m/.test(
        l,
      ),
    ),
    a.report.join("\n"),
  );
  assert.match(a.report[0], /2 sections/);
  // a smaller snap: the point makes a station of its own (three stations)
  const b = resolveThrough("hull", { ...spec, snap: 0.2 });
  assert.equal(b.spec.sections.length, 3);
  assert.ok(
    b.report.some((l) =>
      /within 0\.2 m; 1 farther made stations of their own/.test(l),
    ),
    b.report.join("\n"),
  );
});

test("crown and flank: a spine band and side facets stated as heights, each a named chine", () => {
  const b = buildSkin("hull", {
    through: ["chine"],
    lines: {
      chine: [
        [0.6, 0.3, -2],
        [0.6, 0.3, 2],
      ] as V3[],
    },
    under: 0.5,
    crown: 0.15,
    flank: [{ at: 0.5, out: 0.1 }],
    sections: [],
  } as unknown as SkinSpec);
  assert.equal(b.mesh.check?.ok, true);
  const P = b.mesh.positions;
  let top = -Infinity;
  let wide = 0;
  for (let i = 0; i < P.length; i += 3) {
    top = Math.max(top, P[i + 1]);
    wide = Math.max(wide, P[i]);
  }
  assert.ok(Math.abs(top - 0.45) < 1e-6, String(top));
  assert.ok(Math.abs(wide - 0.7) < 1e-6, String(wide));
  const names = b.lines.map((l) => l.name);
  for (const n of [
    "hull:chine.crown",
    "hull:chine.flank1_l",
    "hull:chine.flank1_r",
  ])
    assert.ok(names.includes(n), names.join(", "));
  // a traced centre line on top is kept as traced, and the reply says the crown was left out
  const s = buildSkin("hull", {
    through: ["spine", "chine"],
    lines: {
      spine: [
        [0, 0.3, -2],
        [0, 0.3, 2],
      ] as V3[],
      chine: [
        [0.6, 0.3, -2],
        [0.6, 0.3, 2],
      ] as V3[],
    },
    under: 0.5,
    crown: 0.15,
    sections: [],
  } as unknown as SkinSpec);
  assert.ok(
    s.report.some((l) => /crown left out where spine already lies/.test(l)),
    s.report.join("\n"),
  );
  assert.throws(
    () =>
      buildSkin("pod", {
        through: ["chine"],
        lines: {
          chine: [
            [1.6, 0.3, -2],
            [1.6, 0.3, 2],
          ] as V3[],
        },
        mirror: false,
        crown: 0.1,
        sections: [],
      } as unknown as SkinSpec),
    /a crown lies on the centre plane/,
  );
});
