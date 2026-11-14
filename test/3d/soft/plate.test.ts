// Plates through any simple outline: convex or not, either winding, lifted points off their plane,
// square, tapered or chamfered edges, a different thickness at root and tip.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSkin, type SkinSpec } from "../../../src/core3d/soft/skin.ts";
import { buildPlate, fitPlane } from "../../../src/core3d/soft/plate.ts";

type V3 = [number, number, number];

let seed = 11;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

/** A random simple outline: corners at rising angles round a centre, random radii (often concave). */
function randomOutline(n: number, noise: number): V3[] {
  const tilt = (rnd() - 0.5) * 0.6;
  const out: V3[] = [];
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.2 + 0.6 * rnd()) / n) * 2 * Math.PI;
    const r = 0.6 + 2.4 * rnd();
    const x = 2 + r * Math.cos(a);
    const z = r * Math.sin(a) * 1.5;
    out.push([x, 0.3 + tilt * x + (rnd() - 0.5) * 2 * noise, z]);
  }
  return rnd() < 0.5 ? out : out.reverse();
}

function area2(o: V3[]): number {
  // area seen from above (the tilt is small: the plane's own area is larger by 1 / cos)
  let a = 0;
  for (let i = 0; i < o.length; i++) {
    const p = o[i];
    const q = o[(i + 1) % o.length];
    a += p[0] * q[2] - q[0] * p[2];
  }
  return Math.abs(a) / 2;
}

test("plates through 200 random simple outlines (3 to 12 corners, either winding, off-plane noise) all build closed and valid", () => {
  let built = 0;
  let worstVol = 0;
  for (let k = 0; k < 200; k++) {
    const n = 3 + Math.floor(rnd() * 10);
    const outline = randomOutline(n, 0.02);
    const edge =
      k % 3 === 0
        ? undefined
        : k % 3 === 1
          ? { taper: 0.2 }
          : { chamfer: 0.05 };
    const b = buildPlate("w", {
      outline,
      thickness: 0.2,
      edge,
      warp: k % 2 === 0,
    });
    assert.equal(
      b.mesh.check?.ok,
      true,
      `outline ${k}: ${b.mesh.check?.message}`,
    );
    if (!edge) {
      const vol = Number(/volume ([\d.]+) m3/.exec(b.report[0])?.[1]);
      const want = area2(outline) * 0.2;
      worstVol = Math.max(worstVol, Math.abs(vol - want) / want);
    }
    built++;
  }
  console.log(
    `built ${built}/200, square-edge volume within ${(worstVol * 100).toFixed(1)} % of area x thickness`,
  );
  assert.equal(built, 200);
  // the tilt is under 17 degrees: the plane's area exceeds the area seen from above by under 5 %
  assert.ok(worstVol < 0.06, `volume off by ${worstVol}`);
});

test("a concave five-corner wing outline that the old chord method refused builds, in both windings", () => {
  const o: V3[] = [
    [0.6, 0.1, 1.5],
    [3.8, 0.4, -1.2],
    [4.0, 0.4, -2.6],
    [2.2, 0.25, -1.8],
    [0.6, 0.1, -2.4],
  ];
  for (const outline of [o, [...o].reverse()]) {
    const b = buildSkin("wing", {
      plate: { outline, thickness: 0.25, edge: { taper: 0.35 } },
      sections: [],
    } as unknown as SkinSpec);
    assert.equal(b.mesh.check?.ok, true);
    assert.ok(b.report.some((l) => /fitted plane: .*residual rms/.test(l)));
    assert.deepEqual(b.mesh.regions.map((r) => r.name).sort(), [
      "wing:bevel.bottom",
      "wing:bevel.top",
      "wing:bottom",
      "wing:edge",
      "wing:top",
    ]);
  }
});

test("a tapered edge is thin at the rim; a root and tip thickness are kept at each end", () => {
  const outline: V3[] = [
    [0.5, 0, -1],
    [4, 0, -1],
    [4, 0, 0],
    [0.5, 0, 0.5],
  ];
  const b = buildPlate("w", {
    outline,
    thickness: { root: 0.4, tip: 0.1 },
    edge: { taper: 0.25 },
  });
  assert.equal(b.mesh.check?.ok, true);
  const P = b.mesh.positions;
  // thickness at the root (x = 0.5) and the tip (x = 4) by the y extent of points near there
  const extent = (x0: number) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < P.length; i += 3)
      if (Math.abs(P[i] - x0) < 0.3) {
        lo = Math.min(lo, P[i + 1]);
        hi = Math.max(hi, P[i + 1]);
      }
    return hi - lo;
  };
  assert.ok(Math.abs(extent(0.75) - 0.4) < 0.05, `root ${extent(0.75)}`);
  assert.ok(Math.abs(extent(3.75) - 0.1) < 0.05, `tip ${extent(3.75)}`);
  // the rim (on the outline) is a fifth of the thickness
  const rim = b.lines.find((l) => l.name === "w:chine.rim_top")!;
  assert.ok(rim.points.every((p) => Math.abs(p[1]) <= 0.4 / 10 + 1e-9));
  assert.match(b.report[0], /0\.4 m at the root to 0\.1 m at the tip/);
});

test("warped outlines: the fitted plane reports its residuals; warp: true keeps the outline's own heights", () => {
  const outline: V3[] = [
    [1, 0, 0],
    [3, 0.08, 0],
    [3, 0, 2],
    [1, 0.08, 2],
  ];
  const f = fitPlane(outline);
  assert.ok(Math.abs(f.max - 0.04) < 1e-6, String(f.max));
  const flat = buildPlate("f", { outline, thickness: 0.1, face: "top" });
  const warp = buildPlate("g", {
    outline,
    thickness: 0.1,
    face: "top",
    warp: true,
  });
  const top = (b: ReturnType<typeof buildPlate>) =>
    b.lines.find((l) => l.name.endsWith("chine.top"))!.points;
  const near = (pts: V3[], q: V3) =>
    Math.min(
      ...pts.map((p) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])),
    );
  assert.ok(near(top(warp) as V3[], outline[1]) < 1e-6);
  assert.ok(Math.abs(near(top(flat) as V3[], outline[1]) - 0.04) < 1e-3);
  assert.match(flat.report[1], /largest 40 mm/);
});

test("an outline that crosses itself is refused with the two edges named", () => {
  assert.throws(
    () =>
      buildPlate("w", {
        outline: [
          [0, 0, 0],
          [2, 0, 2],
          [2, 0, 0],
          [0, 0, 2],
        ],
        thickness: 0.1,
      }),
    /crosses itself: its edge from corner 1 crosses the edge from corner 3/,
  );
});
