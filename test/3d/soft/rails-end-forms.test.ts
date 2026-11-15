// More ends of a rails body: a deep recess on a steeply raked mouth along the body axis (it cut its
// own hood along the cut's normal), a sweep in plan with a rake, a taper's point at its own length,
// a round end (a spoon nose) and a cut that reaches back past the next station refused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRails, type RailsSpec } from "../../../src/core3d/soft/rails.ts";
import type { RailsEnd } from "../../../src/core3d/soft/rails-ends.ts";
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";
import { hullSpec } from "./railshull.ts";

type V2 = [number, number];
const lerp = (t: V2[], z: number) => {
  if (z <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++)
    if (z <= t[i][0])
      return (
        t[i - 1][1] +
        ((t[i][1] - t[i - 1][1]) * (z - t[i - 1][0])) / (t[i][0] - t[i - 1][0])
      );
  return t[t.length - 1][1];
};

/**
 * A pod ring whose hood falls forward over a low mouth: its last station is the mouth's surround,
 * a narrow-topped trapezoid well below the hood (the case a use run could not build deep).
 */
function mouthPod(front: RailsEnd): RailsSpec {
  const Z = [-2.6, -1.5, 0.3, 1.2, 1.9, 2.4, 2.8, 3.65];
  const IN: V2[] = [
    [-2.6, 3.47],
    [1.2, 3.47],
    [2.8, 3.62],
  ];
  const OUT: V2[] = [
    [-2.6, 5.12],
    [1.2, 5.2],
    [2.8, 4.72],
  ];
  const TOP: V2[] = [
    [-2.6, 0.27],
    [1.2, 0.28],
    [2.8, 0.05],
  ];
  const BOT: V2[] = [
    [-2.6, -1.15],
    [1.2, -1.38],
    [2.8, -1.3],
  ];
  const ring: [string, number, number, number, number][] = [
    ["in_top", 0.04, 0.8, 3.95, -0.4],
    ["top_in", 0.28, 0.96, 4.02, -0.26],
    ["crest", 0.5, 1, 4.3, -0.24],
    ["top_out", 0.77, 0.92, 4.58, -0.26],
    ["out_top", 0.96, 0.71, 4.68, -0.38],
    ["out_mid", 1, 0.54, 4.75, -0.62],
    ["out_bot", 0.95, 0.3, 4.78, -0.9],
    ["bot_out", 0.77, 0.02, 4.68, -1.08],
    ["bot_in", 0.32, 0.11, 4.1, -1.06],
    ["in_low", 0.1, 0.22, 3.9, -0.92],
    ["in_bot", 0.01, 0.49, 3.88, -0.68],
  ];
  return {
    mirror: false,
    rails: ring.map(([name, u, v, mx, my]) => ({
      name,
      points: Z.map((z) => {
        if (z === 3.65) return [mx, my, z] as Vec3;
        const xi = lerp(IN, z);
        const yb = lerp(BOT, z);
        return [
          xi + u * (lerp(OUT, z) - xi),
          yb + v * (lerp(TOP, z) - yb),
          z,
        ] as Vec3;
      }),
    })),
    stations: Z,
    ends: { front, rear: "flat" },
  };
}

test("a deep recess on a steep raked mouth goes along the body and builds", () => {
  const cut = { kind: "flat", rake: 52.3, inset: 0.06, recess: 0.35 } as const;
  const normal = buildRails("pod", mouthPod({ ...cut, recess_dir: "normal" }));
  assert.ok(!normal.mesh.check?.ok, "along the cut's normal it cuts the hood");
  const axis = buildRails("pod", mouthPod(cut));
  assert.ok(axis.mesh.check?.ok, axis.mesh.check?.message ?? "");
  assert.match(
    axis.report.join("\n"),
    /front flat with a 0.06 m rim and a mouth 0.35 m deep inside it \(along the body\)/,
  );
  // the mouth's floor lies 0.35 m behind the rim along z
  const rim = axis.rails.at("crest", 3.65)!;
  const ri = axis.mesh.regions.findIndex((r) => r.name === "pod:front");
  let zmin = Infinity;
  let zmax = -Infinity;
  for (let t = 0; t < axis.mesh.region.length; t++)
    if (axis.mesh.region[t] === ri)
      for (let k = 0; k < 3; k++) {
        const z = axis.mesh.positions[axis.mesh.triangles[t * 3 + k] * 3 + 2];
        zmin = Math.min(zmin, z);
        zmax = Math.max(zmax, z);
      }
  assert.ok(zmax < rim[2] - 0.3, `floor top z ${zmax}, rim z ${rim[2]}`);
});

test("a sweep in plan with a rake: the cut leans in both views and stays one plane", () => {
  const b = buildRails(
    "pod",
    mouthPod({ kind: "flat", rake: 30, sweep: 20, inset: 0.05, recess: 0.2 }),
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const a = b.rails.at("out_mid", 3.65)!;
  const c = b.rails.at("in_bot", 3.65)!;
  // the outer side (farther from x 0) set back: lower z than the inner at about the same height
  const dz = a[2] - c[2];
  const want =
    (a[1] - c[1]) * Math.tan((30 * Math.PI) / 180) -
    (a[0] - c[0]) * Math.tan((20 * Math.PI) / 180);
  assert.ok(Math.abs(dz - want) < 1e-9, `${dz} vs ${want}`);
  assert.ok(dz < 0);
  assert.match(
    b.report.join("\n"),
    /front raked 30 deg \(its top leaning out\); front swept 20 deg in plan \(its side away from the middle set back\)/,
  );
  // a mirrored body sweeps both sides alike
  const h = buildRails(
    "hull",
    hullSpec({ ends: { front: { kind: "flat", sweep: 15 } } }),
  );
  assert.ok(h.mesh.check?.ok, h.mesh.check?.message ?? "");
  const e = h.rails.at("edge", h.rails.stations[8])!;
  assert.ok(
    Math.abs(e[2] - (4 - e[0] * Math.tan((15 * Math.PI) / 180))) < 1e-9,
  );
});

test("a taper closed by a point at its own length", () => {
  const b = buildRails(
    "hull",
    hullSpec({
      ends: {
        rear: {
          kind: "taper",
          length: 0.5,
          scale: 0.4,
          then: "point",
          tip: 1.2,
        },
      },
    }),
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  let zmin = Infinity;
  for (let i = 2; i < b.mesh.positions.length; i += 3)
    zmin = Math.min(zmin, b.mesh.positions[i]);
  assert.ok(Math.abs(zmin - (-4 - 0.5 - 1.2)) < 1e-6, `${zmin}`);
  assert.match(b.report.join("\n"), /then a point 1.2 m beyond/);
});

/** Least angle of each triangle and whether it touches a vertex at `apex`. */
function faceAnglesBy(m: ReturnType<typeof buildRails>["mesh"], apexZ: number) {
  let least = 180;
  let apexLeast = 180;
  for (let t = 0; t < m.triangles.length / 3; t++) {
    const P = [0, 1, 2].map((k) => {
      const v = m.triangles[t * 3 + k] * 3;
      return [m.positions[v], m.positions[v + 1], m.positions[v + 2]];
    });
    const ang = (o: number[], p: number[], q: number[]) => {
      const x = p.map((v, i) => v - o[i]);
      const y = q.map((v, i) => v - o[i]);
      const d = x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
      return (
        (Math.acos(
          Math.max(-1, Math.min(1, d / (Math.hypot(...x) * Math.hypot(...y)))),
        ) *
          180) /
        Math.PI
      );
    };
    const a = Math.min(
      ang(P[0], P[1], P[2]),
      ang(P[1], P[2], P[0]),
      ang(P[2], P[0], P[1]),
    );
    if (P.some((p) => Math.abs(p[2] - apexZ) < 1e-9))
      apexLeast = Math.min(apexLeast, a);
    else least = Math.min(least, a);
  }
  return { least, apexLeast };
}

test("a round end: a spoon nose wide in plan, thin in side view, no face under 10 deg but at its point", () => {
  const spec = (front: RailsEnd) => hullSpec({ ends: { front } });
  const b = buildRails(
    "hull",
    spec({ kind: "round", length: 0.6, steps: 4, plan: 2, side: 1.2 }),
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  let zmax = -Infinity;
  for (let i = 2; i < b.mesh.positions.length; i += 3)
    zmax = Math.max(zmax, b.mesh.positions[i]);
  assert.ok(Math.abs(zmax - 4.6) < 1e-6, `${zmax}`);
  const fa = faceAnglesBy(b.mesh, zmax);
  assert.ok(fa.least >= 10, `least ${fa.least} deg away from the point`);
  assert.match(
    b.report.join("\n"),
    /front round over 0.6 m in 4 steps \(profile in plan 2, in side view 1.2\), ending in a point/,
  );
  // its last ring before the point: wider in plan than high (against the end station's ring)
  const flat = buildRails(
    "hull",
    spec({ kind: "round", length: 0.6, steps: 3, flat: 0.2 }),
  );
  assert.ok(flat.mesh.check?.ok, flat.mesh.check?.message ?? "");
  assert.ok(flat.mesh.regions.some((r) => r.name === "hull:front"));
  const fb = faceAnglesBy(flat.mesh, Infinity);
  assert.ok(fb.least >= 10, `least ${fb.least} deg`);
});

test("a cut reaching back past the next station is refused with the station to move", () => {
  assert.throws(
    () =>
      buildRails(
        "hull",
        hullSpec({ ends: { front: { kind: "flat", rake: -70 } } }),
      ),
    (e: Error) =>
      /front cut \(rake -70 deg\) reaches z [\d.]+ at rail \w+, past the station at z 3/.test(
        e.message,
      ) &&
      /move the station at z 3 to z/.test(e.message) &&
      /"rake": -\d/.test(e.message),
  );
});
