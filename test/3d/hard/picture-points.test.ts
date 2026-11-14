// A point read on a picture wherever a place is stated: { point: [px, py], view, on }. Bodies,
// bars, round bodies' stations, feature places and pattern ends from readings on a tilted
// perspective render (the generated scene of test/3d/ref), carried through its camera onto the
// stated plane, face or body side. A row by left-view points on a top face builds (it answered NaN).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";
import type { V2, V3 } from "../../../src/core3d/ref/perspective.ts";
import {
  BODIES,
  CAMERAS,
  H0,
  W0,
  nearCorners,
  reader,
} from "../ref/perspective-scene.ts";

const cad = await loadCad();
type S = [string, string, Stage, unknown, string[]];
function docOf(steps: S[]) {
  const d = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  return addOps(
    d,
    steps.map(([id, kind, stage, params, inputs]) => ({
      id,
      kind,
      solid: "w",
      stage,
      params: params as JsonObject,
      inputs,
      names: [],
    })),
  ).doc;
}
const B = CAMERAS.high_front!;
const read = reader(B, 11);
/** The tracing document: one perspective picture standing for the left view, its camera kept. */
const refs = {
  references: {
    pictures: [
      {
        name: "L",
        file: "L.png",
        view: "perspective",
        mirrored: false,
        kind: "photo",
        size_px: [W0, H0],
        perspective: {
          stands_for: "left",
          basis: B,
          on: { default: "centre", outlines: {} },
        },
      },
      {
        name: "F",
        file: "F.png",
        view: "left",
        mirrored: false,
        kind: "photo",
        size_px: [1000, 600],
        scale: { from: [0, 0], to: [1000, 0], metres: 1, metres_per_px: 0.001 },
      },
    ],
    outlines: [],
  },
};
const body = (n: string) => BODIES.find((b) => b.name === n)!;
const bbox = (p: Part) => {
  const m = partMesh(cad, p);
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k]!, m.positions[i + k]!);
      hi[k] = Math.max(hi[k]!, m.positions[i + k]!);
    }
  return { lo, hi };
};
const pp = (X: V3, on: unknown) => ({ point: read(X), view: "L", on });
/** A profile of a scene body from four picture points on its near side. */
const prof = (n: string): S => {
  const b = body(n);
  const [c0, ...cs] = nearCorners(b);
  return [
    n,
    "profile",
    "form",
    {
      outline: {
        start: pp(c0!, { offset: b.hw }),
        segments: cs.map((c) => ({ to: pp(c, { offset: b.hw }) })),
        close: true,
      },
      width: 2 * b.hw,
    },
    [],
  ];
};

test("bodies, a bar and a round body from picture points through a tilted camera land within 5 mm", async () => {
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad, { refs }));
  const rc = body("receiver");
  const bar = body("handle");
  const brl = body("barrel");
  const yc = (brl.y[0] + brl.y[1]) / 2;
  const r = await rb.rebuild(
    docOf([
      prof("receiver"),
      prof("magazine"),
      [
        "strap",
        "bar",
        "form",
        {
          section: { rect: [0.01, 0.006] },
          path: {
            points: [
              pp([0, bar.y[0], bar.z[0]], "centre"),
              pp([0, bar.y[0], bar.z[1]], "centre"),
            ],
          },
        },
        [],
      ],
      [
        "tube",
        "body",
        "form",
        {
          along: "z",
          stations: [
            {
              at: pp([0, yc, brl.z[0]], "centre"),
              section: {
                circle: {
                  center: pp([0, yc, brl.z[0]], "centre"),
                  radius: 0.012,
                },
              },
            },
            {
              at: pp([0, yc, brl.z[1]], "centre"),
              section: {
                circle: {
                  center: pp([0, yc, brl.z[1]], "centre"),
                  radius: 0.012,
                },
              },
            },
          ],
        },
        [],
      ],
    ]),
  );
  assert.ok(r.ok, r.error?.message ?? "");
  const box = bbox(r.results.get("receiver") as Part);
  const near = (a: number, b: number, what: string) =>
    assert.ok(
      Math.abs(a - b) < 0.005,
      `${what}: ${a.toFixed(4)} vs ${b.toFixed(4)}`,
    );
  near(box.lo[2], rc.z[0], "receiver rear");
  near(box.hi[2], rc.z[1], "receiver front");
  near(box.lo[1], rc.y[0], "receiver bottom");
  near(box.hi[1], rc.y[1], "receiver top");
  const mg = bbox(r.results.get("magazine") as Part);
  near(mg.lo[1], body("magazine").y[0], "magazine bottom");
  const st = bbox(r.results.get("strap") as Part);
  near(st.lo[2], bar.z[0], "strap rear");
  near(st.hi[2], bar.z[1], "strap front");
  const tb = bbox(r.results.get("tube") as Part);
  near(tb.lo[2], brl.z[0], "tube rear");
  near(tb.hi[2], brl.z[1], "tube front");
  near((tb.lo[1] + tb.hi[1]) / 2, yc, "tube axis height");
  assert.match(
    refLines(r.results.get("receiver") as Part).join(" "),
    /picture point\(s\) or span\(s\) carried/,
  );
});

test("a feature placed by a picture point on a named face, and its size as a span", async () => {
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad, { refs }));
  const rc = body("receiver");
  const at: V3 = [rc.hw, -0.02, 0.1];
  const r = await rb.rebuild(
    docOf([
      prof("receiver"),
      [
        "knob",
        "boss",
        "features",
        {
          face: "left",
          outline: {
            circle: {
              span: [read([rc.hw, -0.02, 0.09]), read([rc.hw, -0.02, 0.11])],
              view: "L",
              on: "face",
            },
          },
          at: { point: read(at), view: "L", on: "receiver:side_left" },
          height: 0.004,
        },
        ["receiver"],
      ],
    ]),
  );
  assert.ok(r.ok, r.error?.message ?? "");
  const k = r.results.get("knob") as Part;
  const m = partMesh(cad, k);
  // the boss's top lies 4 mm out; its centre within 3 mm of the picture place
  const top = m.regions.findIndex((g) => g.name === "knob:top.left");
  assert.ok(top >= 0, m.regions.map((g) => g.name).join(" "));
  let n = 0;
  const c: V3 = [0, 0, 0];
  for (let t = 0; t < m.triangles.length / 3; t++) {
    if (m.region[t] !== top) continue;
    for (let j = 0; j < 3; j++)
      for (let i = 0; i < 3; i++)
        c[i] += m.positions[m.triangles[t * 3 + j]! * 3 + i]!;
    n += 3;
  }
  const cc = c.map((v) => v / n);
  assert.ok(
    Math.abs(cc[0]! - (rc.hw + 0.004)) < 0.0005,
    `top x ${cc[0]} ${refLines(k).join(" | ")}`,
  );
  assert.ok(Math.hypot(cc[1]! - at[1], cc[2]! - at[2]) < 0.003, `centre ${cc}`);
});

test("a row by left-view points onto a top face: picture points and metres both build (no NaN)", async () => {
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad, { refs }));
  const rl = body("rail");
  const notch = {
    kind: "pocket",
    outline: { rect: [0.004, 0.008] },
    depth: 0.001,
  };
  const r = await rb.rebuild(
    docOf([
      prof("rail"),
      [
        "teeth",
        "pattern",
        "features",
        {
          on: "top",
          feature: notch,
          row: {
            first: {
              point: read([0, rl.y[1], rl.z[0] + 0.03]),
              view: "L",
              on: "face",
            },
            last: {
              point: read([0, rl.y[1], rl.z[1] - 0.03]),
              view: "L",
              on: "face",
            },
            count: 6,
          },
        },
        ["rail"],
      ],
      [
        "teeth2",
        "pattern",
        "features",
        {
          on: "top",
          feature: notch,
          row: {
            first: [-(rl.z[0] + 0.05), rl.y[1]],
            last: [-(rl.z[1] - 0.05), rl.y[1]],
            count: 4,
            view: "left",
          },
        },
        ["teeth"],
      ],
    ]),
  );
  assert.ok(r.ok, r.error?.message ?? "");
  const p = r.results.get("teeth2") as Part;
  const floors = (re: RegExp) =>
    new Set(
      p
        .names()
        .filter((n) => re.test(n))
        .map((n) => n.split(":")[0]),
    ).size;
  assert.equal(floors(/^teeth\.\d:floor/), 6);
  assert.equal(floors(/^teeth2\.\d:floor/), 4);
  assert.match(refLines(p).join(" "), /edge on/);
});

test("a flat picture's pixel, and a refusal that names the pictures", async () => {
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad, { refs }));
  const r = await rb.rebuild(
    docOf([
      [
        "b",
        "bar",
        "form",
        {
          section: { rect: [0.01, 0.01] },
          path: {
            points: [
              { point: [400, 300] as V2, picture: "F", on: { offset: 0.02 } },
              { point: [600, 300] as V2, picture: "F", on: { offset: 0.02 } },
            ],
          },
        },
        [],
      ],
      [
        "c",
        "bar",
        "form",
        {
          section: { rect: [0.01, 0.01] },
          path: {
            points: [{ point: [1, 2], view: "top", on: "centre" }, [0, 0, 0.1]],
          },
        },
        [],
      ],
    ]),
  );
  const box = bbox(r.results.get("b") as Part);
  // u = (x - 500) mm, left view u = -z: z from -0.1 to 0.1; on x = 0.02
  assert.ok(
    Math.abs(box.lo[2] + 0.1) < 1e-4 && Math.abs(box.hi[2] - 0.1) < 1e-4,
  );
  assert.ok(Math.abs((box.lo[0] + box.hi[0]) / 2 - 0.02) < 1e-4);
  assert.equal(r.error?.id, "c");
  assert.match(r.error!.message, /no picture is named or stands for "top"/);
  assert.match(r.error!.message, /L \(perspective, left\)/);
});
