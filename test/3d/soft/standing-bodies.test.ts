// Bodies that stand on another body: a thin canted fin traced in the side view whose root follows
// the hull's surface (crease or run-in), and a nacelle whose base follows the wing's top surface
// under its plan. The generated third craft gives the views; the truth gives the numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { rayCast } from "../../../src/core3d/kernel/mesh/query.ts";
import { craftReferences, TRUTH3 } from "./viewcraft.ts";

const set = craftReferences(fs.mkdtempSync(path.join(os.tmpdir(), "stand-")), {
  origin: true,
  v3: true,
});
const hull = buildFromViews(
  "hull",
  { plan: "top_hull", profile: "left_hull", section: { family: "spine" } },
  { refs: set.refs },
);
const fin = (extra: Record<string, unknown>) =>
  buildFromViews(
    "fin",
    {
      along: "y",
      plan: "left_fin",
      thick: { root: 0.14, tip: 0.05 },
      section: { family: "wedge" },
      x: 0.55,
      envelope: "front_fin",
      on: "hull",
      ...extra,
    } as never,
    { refs: set.refs, bodies: { hull } },
  );

/** Least-squares lean of the fin's middle (mean x of its vertices per height) from upright, degrees. */
function lean(P: Float64Array): number {
  const rows = new Map<number, { s: number; n: number }>();
  for (let i = 0; i < P.length; i += 3) {
    const y = Math.round(P[i + 1] * 20) / 20;
    const r = rows.get(y) ?? { s: 0, n: 0 };
    r.s += P[i];
    r.n++;
    rows.set(y, r);
  }
  const pts = [...rows].map(([y, r]) => [y, r.s / r.n]);
  const my = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const mx = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  let sxy = 0;
  let syy = 0;
  for (const [y, x] of pts) {
    sxy += (y - my) * (x - mx);
    syy += (y - my) ** 2;
  }
  return (Math.atan(sxy / syy) * 180) / Math.PI;
}

test("a fin from the side view: stated thickness, cant in degrees or from the front view, foot on the hull", () => {
  const T = TRUTH3.fin;
  for (const cant of [T.cant, "front_fin"]) {
    const f = fin({ cant });
    assert.ok(f.mesh.check?.ok, f.report.join("\n"));
    const side = f.report.find((l) => l.startsWith("left left_fin"));
    const front = f.report.find((l) => l.startsWith("front front_fin"));
    assert.ok(side && front, f.report.join("\n"));
    assert.ok(Number(/median ([\d.]+) m/.exec(side)![1]) < 0.02, side);
    assert.ok(Number(/median ([\d.]+) m/.exec(front)![1]) < 0.02, front);
    assert.match(f.report.join("\n"), /thickness: stated, 0\.14 m at the root/);
    // stands up, leaning out by the cant
    const deg = lean(f.mesh.positions);
    assert.ok(Math.abs(deg - T.cant) < 3, `lean ${deg.toFixed(1)} deg`);
    // the root follows the hull's surface: no gap, buried no deeper than a few cm
    assert.match(
      f.report.join("\n"),
      /root after the move: no gap, at most 0\.0[0-5]\d* m inside it/,
    );
  }
});

test("the fin's root sits on the hull at every chord point: each root vertex is just inside it", () => {
  const f = fin({ cant: 15 });
  const P = f.mesh.positions;
  let lo = Infinity;
  for (let i = 1; i < P.length; i += 3) lo = Math.min(lo, P[i]);
  let n = 0;
  for (let i = 0; i < P.length; i += 3) {
    if (P[i + 1] > lo + 0.2) continue;
    // straight up from a root vertex: it is inside the hull (an odd count) and near its surface
    const up = rayCast(
      hull.mesh,
      [P[i], P[i + 1], P[i + 2]],
      [P[i], P[i + 1] + 5, P[i + 2]],
    );
    if (up.length % 2 === 1) {
      assert.ok(up[0].distance < 0.06, `root vertex ${up[0].distance} m deep`);
      n++;
    }
  }
  assert.ok(n >= 6, `${n} root vertices inside the hull`);
});

test("run in: the root widens over the stated length; the reply says so", () => {
  const f = fin({
    cant: 15,
    on: { body: "hull", join: "run_in", length: 0.3, flare: 1 },
  });
  assert.ok(f.mesh.check?.ok, f.report.join("\n"));
  assert.match(
    f.report.join("\n"),
    /run in: the section widens to 2 times its thickness at the root over 0\.3 m/,
  );
});

test("a nacelle stands on the wing: its base follows the wing's top, the reply gives its height above it", () => {
  const wing = buildFromViews(
    "wing",
    {
      along: "x",
      plan: "top_wing",
      thickness: "front_wing",
      section: { family: "lens" },
    } as never,
    { refs: set.refs },
  );
  const nac = buildFromViews(
    "nacelle",
    {
      plan: "top_nacelle",
      profile: "left_nacelle",
      centre: "own",
      section: { family: "lens" },
      on: "wing",
    } as never,
    { refs: set.refs, bodies: { wing } },
  );
  assert.ok(nac.mesh.check?.ok, nac.report.join("\n"));
  const h = nac.report.find((l) => l.startsWith("height above wing"));
  assert.ok(h, nac.report.join("\n"));
  const hi = Number(/highest ([\d.]+) m/.exec(h)![1]);
  assert.ok(
    Math.abs(hi - TRUTH3.nacelle.height) < 0.05,
    `highest ${hi} m (true ${TRUTH3.nacelle.height})`,
  );
  // the base lies on the wing: straight down from each lowest vertex the wing is within a few cm
  const P = nac.mesh.positions;
  let worst = 0;
  for (let i = 0; i < P.length; i += 3) {
    const down = rayCast(
      wing.mesh,
      [P[i], P[i + 1] + 2, P[i + 2]],
      [P[i], P[i + 1] - 2, P[i + 2]],
    );
    if (!down.length) continue;
    const top = P[i + 1] + 2 - down[0].distance;
    worst = Math.max(worst, top - P[i + 1]);
  }
  assert.ok(worst < 0.03, `a vertex ${worst} m under the wing's top`);
});

test("a top-view plate turned a few degrees is named as lying flat, with the side-view call", () => {
  const r = buildCraft(
    "c",
    {
      bodies: [
        {
          name: "fin",
          kind: "plate",
          spec: { outline: "top_fin", y: 0.5, dihedral: -22, thickness: 0.1 },
        },
      ],
      compare: "none",
    },
    { refs: set.refs },
  );
  assert.ok(
    r.report.some((l) =>
      /fin: warning: this plate is traced in the top view and turned -22 deg.*"along": "y"/.test(
        l,
      ),
    ),
    r.report.join("\n"),
  );
});

test("fit as a body option in the craft: the fin's root x fitted to the front view; per-body numbers say what they measure", () => {
  const r = buildCraft(
    "c",
    {
      bodies: [
        {
          name: "hull",
          kind: "from_views",
          spec: {
            plan: "top_hull",
            profile: "left_hull",
            section: { family: "spine" },
          },
        },
        {
          name: "fin",
          kind: "from_views",
          outlines: ["left_fin", "front_fin"],
          spec: {
            along: "y",
            plan: "left_fin",
            thick: { root: 0.14, tip: 0.05 },
            section: { family: "wedge" },
            cant: TRUTH3.fin.cant,
            x: 0.35,
            on: "hull",
          },
          fit: {
            handles: [
              { name: "fin.x", path: "x", value: 0.35, min: 0.2, max: 0.9 },
            ],
            outlines: ["front_fin"],
          },
        },
      ],
      compare: "none",
    } as never,
    { refs: set.refs },
  );
  const all = r.report.join("\n");
  const m = /fin\.x: 0\.35 -> ([\d.]+)/.exec(all);
  assert.ok(m, all);
  assert.ok(
    Math.abs(Number(m[1]) - TRUTH3.fin.x) < 0.05,
    `${m[1]} vs ${TRUTH3.fin.x}`,
  );
  const line = r.report.find((l) => l.startsWith("fin (from_views)"));
  assert.ok(line, all);
  assert.match(line, /% within [\d.]+ m, overlap/);
  assert.match(line, /this body's own triangles as finished in the craft/);
});
