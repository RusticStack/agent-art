// Features on faces: every kind on a flat, a raked and a curved face, closed, with its own named
// regions; depth, slope and position measured on the result; mirrored twins; a feature on an
// earlier feature's floor; the checks before cutting, each answered with a number that works.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import {
  FeatureError,
  applyFeature,
} from "../../../src/core3d/hard/features.ts";
import type {
  FeatureKind,
  FeatureSpec,
} from "../../../src/core3d/hard/features.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";
import { block, cylinder, lofted } from "./features-bodies.ts";

const cad = await loadCad();
const TOP = "block:side.3";
const SLANT = "block:side.2";
const close = (a: number, b: number, what: string, tol = 1e-6) =>
  assert.ok(Math.abs(a - b) < tol, `${what}: ${a} vs ${b}`);
const roles = (p: Part, id: string) =>
  new Set(
    p
      .names()
      .filter((n) => n.startsWith(`${id}:`))
      .map((n) =>
        n
          .slice(id.length + 1)
          .replace(/#\d+$/, "")
          .replace(/\.(left|right)$/, "")
          .replace(/\.\d+$/, ".n"),
      ),
  );
const tan = (d: number) => Math.tan((d * Math.PI) / 180);

test("pocket on a flat face: floor at its depth, sloped walls, volume of the frustum, named regions", () => {
  const b = block(cad);
  const v0 = b.measure().volume;
  const r = applyFeature(cad, b, "p1", "pocket", {
    face: TOP,
    outline: { rect: [0.03, 0.04] },
    depth: 0.01,
    slope: 10,
  });
  const floor = b.faceMeasure("p1:floor");
  close(floor.centre[1], 0.04, "floor height");
  close(floor.normal[1], 1, "floor faces up");
  const t = tan(10);
  close(floor.area, (0.03 - 0.02 * t) * (0.04 - 0.02 * t), "floor area", 1e-9);
  const d = 0.01;
  const vol =
    0.03 * 0.04 * d - (0.03 + 0.04) * t * d * d + (4 / 3) * t * t * d * d * d;
  close(v0 - b.measure().volume, vol, "removed volume", 1e-10);
  assert.deepEqual([...roles(b, "p1")].sort(), ["floor", "wall.n"]);
  assert.equal(b.names().filter((n) => n.startsWith("p1:wall.")).length, 4);
  assert.ok(b.measure().closed);
  assert.equal(r.text.split("\n").length, 1);
  assert.match(
    r.text,
    /^pocket p1 on block:side\.3 at its centre, faces \+Y \(up\): 0\.030 x 0\.040 m, 0\.01 m deep, walls 10 deg; 0\.040 m left under it; faces of "p1": floor, wall\.<0-3>; closed/,
  );
});

const EXPECT: Record<FeatureKind, string[]> = {
  pocket: ["floor", "wall.n"],
  slot: ["floor", "wall.n"],
  step: ["floor", "wall.n"],
  opening: ["wall.n"],
  boss: ["top", "wall.n"],
  panel: ["floor", "panel.n", "top", "wall.n"],
  plate: ["floor", "plate.n", "top", "wall.n"],
  framed: ["rim", "rim.in.n", "rim.out.n", "wall.n"],
};
const SPECS: Record<FeatureKind, Omit<FeatureSpec, "face">> = {
  pocket: {
    outline: { rounded: [0.02, 0.015, 0.003] },
    depth: 0.004,
    slope: 15,
  },
  slot: { outline: { slot: [0.025, 0.008] }, depth: 0.003 },
  step: { width: 0.01, depth: 0.003 },
  opening: { outline: { polygon: 6, size: 0.015 } },
  boss: { outline: { circle: 0.012 }, height: 0.004, slope: 10 },
  panel: {
    outline: { rect: [0.03, 0.02] },
    depth: 0.003,
    corner: 0.002,
    gap: 0.002,
  },
  plate: {
    outline: { rounded: [0.025, 0.015, 0.003] },
    height: 0.002,
    gap: 0.001,
  },
  framed: {
    outline: { circle: 0.012 },
    rim: {
      width: 0.004,
      height: 0.002,
      depth: 0.002,
      slope_out: 30,
      slope_in: 30,
    },
  },
};
export const HOSTS = [
  {
    label: "flat",
    make: block,
    face: TOP,
    edge: "block:side.3|block:side.close",
  },
  {
    label: "raked",
    make: block,
    face: SLANT,
    edge: "block:side.1|block:side.2",
  },
  {
    label: "cylinder",
    make: cylinder,
    face: "cyl:side.0#1",
    edge: "cyl:cap.end|cyl:side.0#1",
  },
  {
    label: "lofted",
    make: lofted,
    face: "lofted:side.1",
    edge: "lofted:cap.end|lofted:side.1",
  },
] as const;

for (const h of HOSTS)
  test(`every kind on the ${h.label} face: closed, valid, its regions named`, () => {
    for (const kind of Object.keys(SPECS) as FeatureKind[]) {
      const b = h.make(cad);
      const spec = {
        ...SPECS[kind],
        face: h.face,
        ...(kind === "step" ? { edge: h.edge } : {}),
      } as FeatureSpec;
      const r = applyFeature(cad, b, "f", kind, spec);
      const m = b.measure();
      assert.ok(m.closed, `${kind} on ${h.label}: closed`);
      assert.equal(m.solids, 1, `${kind} on ${h.label}: one solid`);
      assert.equal(
        b.unnamedCount,
        0,
        `${kind} on ${h.label}: every face named`,
      );
      assert.deepEqual(
        [...roles(b, "f")].sort(),
        EXPECT[kind],
        `${kind} on ${h.label}: regions`,
      );
      assert.match(r.text, /closed, \d+ faces\.$/);
      b.dispose();
    }
  });

test("raked face: the floor is parallel to the face, one depth under it", () => {
  const b = block(cad);
  const slant = b.faceMeasure(SLANT);
  applyFeature(cad, b, "p", "pocket", {
    face: SLANT,
    outline: { rect: [0.02, 0.015] },
    depth: 0.004,
  });
  const f = b.faceMeasure("p:floor");
  const n = slant.normal;
  close(
    f.normal[0] * n[0] + f.normal[1] * n[1] + f.normal[2] * n[2],
    1,
    "parallel",
    1e-9,
  );
  const d = [0, 1, 2].reduce(
    (s, k) => s + (slant.centre[k]! - f.centre[k]!) * n[k]!,
    0,
  );
  close(d, 0.004, "depth along the normal");
});

const radiusOf = (p: Part, region: string) => {
  const m = partMesh(cad, p);
  const r = m.regions.findIndex((x) => x.name === region);
  assert.ok(r >= 0, `region ${region}`);
  const rs: number[] = [];
  for (let t = 0; t < m.region.length; t++) {
    if (m.region[t] !== r) continue;
    for (let k = 0; k < 3; k++) {
      const v = m.triangles[t * 3 + k]!;
      rs.push(Math.hypot(m.positions[v * 3]!, m.positions[v * 3 + 1]!));
    }
  }
  return { min: Math.min(...rs), max: Math.max(...rs) };
};

test("curved face: a flat floor at the centre's depth, or a floor that follows the face", () => {
  const a = cylinder(cad);
  const ra = applyFeature(cad, a, "p", "pocket", {
    face: "cyl:side.0#1",
    outline: { rect: [0.02, 0.03] },
    depth: 0.005,
  });
  const f = a.faceMeasure("p:floor");
  assert.ok(f.planar);
  close(f.centre[1], 0.025, "flat floor height");
  assert.match(ra.text, /floor flat/);
  const b = cylinder(cad);
  const rb = applyFeature(cad, b, "q", "pocket", {
    face: "cyl:side.0#1",
    outline: { rect: [0.02, 0.03] },
    depth: 0.005,
    floor: "follow",
  });
  assert.ok(!b.faceMeasure("q:floor").planar);
  const r = radiusOf(b, "q:floor");
  close(r.min, 0.025, "follow floor radius (min)", 2e-4);
  close(r.max, 0.025, "follow floor radius (max)", 2e-4);
  assert.match(rb.text, /floor follows the face/);
  assert.ok(b.measure().closed);
});

test("off the symmetry plane: a mirrored twin, roles ending .left and .right", () => {
  const b = block(cad);
  const r = applyFeature(cad, b, "b", "boss", {
    face: "block:cap.end",
    outline: { circle: 0.012 },
    height: 0.003,
    at: [{ rel: "centred_on", face: "block:cap.end" }],
  });
  const L = b.faceMeasure("b:top.left");
  const R = b.faceMeasure("b:top.right");
  close(L.centre[0], 0.033, "left top x");
  close(R.centre[0], -0.033, "right top x");
  close(L.centre[1], R.centre[1], "same height");
  close(L.centre[2], R.centre[2], "same z");
  assert.match(r.text, /mirrored \(b:\*\.left and b:\*\.right\)/);
  const one = block(cad);
  applyFeature(cad, one, "b", "boss", {
    face: "block:cap.end",
    outline: { circle: 0.012 },
    height: 0.003,
    one_side: true,
  });
  assert.ok(one.names().includes("b:top"));
  assert.ok(!one.names().some((n) => n.endsWith(".right")));
});

test("position by relations: inset from an edge, gap to an earlier feature, a turn", () => {
  const b = block(cad);
  applyFeature(cad, b, "p", "pocket", {
    face: TOP,
    outline: { rect: [0.02, 0.01] },
    depth: 0.003,
    at: [
      { rel: "centred_on", edge: "block:side.3|block:side.close" },
      { rel: "inset_from", edge: "block:side.3|block:side.close", by: 0.01 },
    ],
  });
  // the back end is at Z = -0.15; the pocket's nearest side 0.01 in, its height (0.01) along Z
  const f = b.faceMeasure("p:floor");
  close(f.centre[2], -0.15 + 0.01 + 0.005, "inset from the back edge");
  close(f.centre[0], 0, "centred across");
  applyFeature(cad, b, "q", "pocket", {
    face: TOP,
    outline: { rect: [0.02, 0.01] },
    depth: 0.003,
    turn: 90,
    at: [
      { rel: "centred_on", edge: "block:side.3|block:side.close" },
      { rel: "gap_to", neighbour: "p", side: "front", by: 0.004 },
    ],
  });
  const q = b.faceMeasure("q:floor");
  // turned 90 degrees: 0.02 along Z now; its back side 0.004 in front of p's front wall
  close(q.centre[2], -0.15 + 0.02 + 0.004 + 0.01, "gap to p");
  assert.ok(b.measure().closed);
});

test("a feature on an earlier feature's floor; earlier names survive later features", () => {
  const b = block(cad);
  applyFeature(cad, b, "p", "pocket", {
    face: TOP,
    outline: { rect: [0.03, 0.05] },
    depth: 0.008,
  });
  const area = b.faceMeasure("p:floor").area;
  applyFeature(cad, b, "s", "boss", {
    face: "p:floor",
    outline: { circle: 0.01 },
    height: 0.004,
  });
  close(
    b.faceMeasure("s:top").centre[1],
    0.05 - 0.008 + 0.004,
    "boss top on the floor",
  );
  applyFeature(cad, b, "o", "opening", {
    face: "s:top",
    outline: { circle: 0.004 },
  });
  applyFeature(cad, b, "x", "pocket", {
    face: TOP,
    outline: { rect: [0.02, 0.02] },
    depth: 0.004,
    at: [
      { rel: "centred_on", edge: "block:side.3|block:side.close" },
      { rel: "inset_from", edge: "block:side.3|block:side.close", by: 0.005 },
    ],
  });
  close(
    b.faceMeasure("p:floor").area,
    area - Math.PI * 0.005 * 0.005,
    "p:floor keeps its name, less the boss's foot",
    1e-9,
  );
  assert.ok(
    b.names().some((n) => n.startsWith("o:wall.0")),
    b
      .names()
      .filter((n) => n.startsWith("o:"))
      .join(" "),
  );
  assert.ok(b.measure().closed);
});

const refuse = (fn: () => unknown, re: RegExp): string => {
  try {
    fn();
  } catch (e) {
    assert.ok(
      e instanceof FeatureError,
      `a FeatureError, got ${(e as Error).message}`,
    );
    assert.match(e.message, re);
    return e.message;
  }
  assert.fail("not refused");
};
const num = (msg: string, re: RegExp) => Number(re.exec(msg)![1]);

test("checks before cutting, each with the number that works", () => {
  // outline larger than the face
  let m = refuse(
    () =>
      applyFeature(cad, block(cad), "p", "pocket", {
        face: TOP,
        outline: { rect: [0.08, 0.02] },
        depth: 0.003,
      }),
    /outline is larger than face "block:side\.3".*Fix: make the outline at most ([\d.]+) x ([\d.]+) m/,
  );
  const w = num(m, /at most ([\d.]+) x/);
  assert.ok(w < 0.06 && w > 0.055, `fits at ${w}`);
  applyFeature(cad, block(cad), "p", "pocket", {
    face: TOP,
    outline: { rect: [w, 0.02 * (w / 0.08)] },
    depth: 0.003,
  });
  // depth through the far side
  m = refuse(
    () =>
      applyFeature(cad, block(cad), "p", "pocket", {
        face: TOP,
        outline: { rect: [0.02, 0.02] },
        depth: 0.06,
      }),
    /goes through the far side; the solid under it is 0\.050 m.*give depth at most ([\d.]+)/,
  );
  applyFeature(cad, block(cad), "p", "pocket", {
    face: TOP,
    outline: { rect: [0.02, 0.02] },
    depth: num(m, /at most ([\d.]+)/),
  });
  // a wall slope that closes the floor
  m = refuse(
    () =>
      applyFeature(cad, block(cad), "p", "pocket", {
        face: TOP,
        outline: { rect: [0.02, 0.02] },
        depth: 0.02,
        slope: 30,
      }),
    /slope 30 deg over .* closes the outline.*give slope at most ([\d.]+)/,
  );
  applyFeature(cad, block(cad), "p", "pocket", {
    face: TOP,
    outline: { rect: [0.02, 0.02] },
    depth: 0.02,
    slope: num(m, /at most ([\d.]+)/),
  });
  // overlap with an earlier feature
  const b = block(cad);
  applyFeature(cad, b, "p", "pocket", {
    face: TOP,
    outline: { rect: [0.02, 0.02] },
    depth: 0.005,
  });
  m = refuse(
    () =>
      applyFeature(cad, b, "q", "pocket", {
        face: TOP,
        outline: { rect: [0.02, 0.02] },
        depth: 0.005,
        at: [
          { rel: "centred_on", edge: "block:side.3|block:side.close" },
          { rel: "gap_to", neighbour: "p", side: "front", by: -0.005 },
        ],
      }),
    /overlaps feature "p": its face p:\S+ reaches ([\d.]+) m inside the outline/,
  );
  close(num(m, /reaches ([\d.]+) m/), 0.005, "overlap amount", 2e-4);
  applyFeature(cad, b, "q", "pocket", {
    face: TOP,
    outline: { rect: [0.02, 0.02] },
    depth: 0.005,
    at: [
      { rel: "centred_on", edge: "block:side.3|block:side.close" },
      { rel: "gap_to", neighbour: "p", side: "front", by: 0.001 },
    ],
  });
  assert.ok(b.measure().closed);
  // unknown face
  refuse(
    () =>
      applyFeature(cad, block(cad), "p", "pocket", {
        face: "block:sid.3",
        outline: { circle: 0.01 },
        depth: 0.001,
      }),
    /no face is named "block:sid\.3".*block:side\.3/,
  );
});
