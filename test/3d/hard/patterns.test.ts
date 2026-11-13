// Patterns: many copies of a feature in one statement and one operation; copies named by index
// with a group name; layouts row, across, grid, circle, path, points; refusals answered with a
// count, pitch or radius that is then applied and builds; clip lists dropped copies; presets;
// copy_to; band and wrapped plate at constant height over a round face; patches through the
// document (count, pitch, a longer parent) with stable names.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import {
  addOps,
  createDoc,
  patchOps,
  Rebuilder,
} from "../../../src/core3d/doc/index.ts";
import type { Evaluator } from "../../../src/core3d/doc/rebuild.ts";
import type { AssetDoc, JsonObject } from "../../../src/core3d/doc/types.ts";
import { applyFeature } from "../../../src/core3d/hard/features.ts";
import {
  applyBand,
  applyPattern,
  applyWrappedPlate,
  groupFaces,
  patternKinds,
} from "../../../src/core3d/hard/patterns.ts";
import { exactEvaluator } from "../../../src/core3d/kernel/exact/evaluator.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";
import { BLOCK, block, blockSection, cylinder } from "./features-bodies.ts";

const cad = await loadCad();
const TOP = "block:side.3";
const EDGE = "block:side.3|block:cap.end";
const close = (a: number, b: number, what: string, tol = 1e-6) =>
  assert.ok(Math.abs(a - b) < tol, `${what}: ${a} vs ${b}`);
const ops = (p: Part, id: string) =>
  [...new Set(groupFaces(p, id).map((n) => n.split(":")[0]!))].sort();
const hole = {
  kind: "pocket" as const,
  outline: { circle: 0.004 },
  depth: 0.002,
};

test("row along an edge: count copies, inset from the edge, mirrored, one cut, named by index", () => {
  const b = block(cad);
  const v0 = b.measure().volume;
  const r = applyPattern(cad, b, "h", {
    on: TOP,
    feature: hole,
    layout: { type: "row", edge: EDGE, count: 8, inset: 0.003 },
    both_sides: true,
  });
  assert.deepEqual(
    ops(b, "h"),
    Array.from({ length: 8 }, (_, i) => `h.${i}`).sort(),
  );
  assert.ok(
    b.names().includes("h.0:floor.left") &&
      b.names().includes("h.7:floor.right"),
  );
  const v = Math.PI * 0.002 ** 2 * 0.002;
  close(v0 - b.measure().volume, 16 * v, "16 holes removed", 1e-10);
  // the copy's near side 3 mm in from the +X edge (x = 0.03): centre at 0.03 - 0.003 - 0.002
  close(b.faceMeasure("h.0:floor.left").centre[0], 0.025, "inset", 1e-6);
  assert.ok(b.measure().closed);
  assert.match(
    r.text,
    /^pattern h on block:side\.3, faces \+Y \(up\): 8 pocket .* row along block:side\.3\|block:cap\.end, pitch 0\.0\d\d m, turned to the path: h\.0 to h\.7; group h; mirrored .*; one cut for 16 copies/,
  );
});

test("a pattern acts on the stated face only unless both sides are stated", () => {
  const b = block(cad);
  const v0 = b.measure().volume;
  const r = applyPattern(cad, b, "h", {
    on: TOP,
    feature: hole,
    layout: { type: "row", edge: EDGE, count: 8, inset: 0.003 },
  });
  const v = Math.PI * 0.002 ** 2 * 0.002;
  close(v0 - b.measure().volume, 8 * v, "8 holes removed, no twins", 1e-10);
  assert.ok(b.names().includes("h.0:floor"));
  assert.ok(!b.names().some((n) => /\.(left|right)(#\d+)?$/.test(n)));
  assert.doesNotMatch(r.text, /mirrored/);
  const s = block(cad);
  applyPattern(cad, s, "h", {
    on: TOP,
    feature: hole,
    layout: { type: "row", edge: EDGE, count: 8, inset: 0.003 },
    symmetry: "x",
  });
  close(v0 - s.measure().volume, 16 * v, "symmetry x: 16 holes", 1e-10);
});

test("one operation: 40 copies against 40 single features (time stated)", () => {
  const b1 = block(cad);
  let t = performance.now();
  applyPattern(cad, b1, "g", {
    on: TOP,
    feature: hole,
    layout: { type: "grid", rows: 10, cols: 4, pitch: [0.012, 0.012] },
  });
  const one = performance.now() - t;
  const b2 = block(cad);
  t = performance.now();
  for (let r = 0; r < 10; r++)
    for (let c = 0; c < 4; c++)
      applyFeature(cad, b2, `f${r}_${c}`, "pocket", {
        face: TOP,
        outline: { circle: 0.004 },
        depth: 0.002,
        symmetry: "none",
        at: [
          {
            rel: "offset_from",
            face: TOP,
            by: [(c - 1.5) * 0.012, (r - 4.5) * 0.012],
          },
        ],
      });
  const many = performance.now() - t;
  close(b1.measure().volume, b2.measure().volume, "same solid", 1e-12);
  console.log(
    `40 copies: pattern ${one.toFixed(0)} ms, 40 features ${many.toFixed(0)} ms`,
  );
  assert.ok(one < many, `pattern ${one} ms vs ${many} ms`);
});

test("grid, circle with centre, path, points: positions measured", () => {
  const b = block(cad);
  applyPattern(cad, b, "g", {
    on: TOP,
    feature: { kind: "boss", outline: { rect: [0.004, 0.004] }, height: 0.002 },
    layout: {
      type: "grid",
      rows: 3,
      cols: 4,
      pitch: [0.01, 0.012],
      skip: [[1, 1]],
    },
  });
  assert.equal(ops(b, "g").length, 11);
  assert.ok(!ops(b, "g").includes("g.5"), "skipped [1,1] is index 5");
  // top face: across +X, up -Z; col 0 at x = -0.015, row 0 at z = +0.012
  const c0 = b.faceMeasure("g.0:top").centre;
  close(c0[0], -0.015, "grid x");
  close(c0[2], -0.023, "grid z (face centre z -0.035, row 0 at up -0.012)");
  close(c0[1], 0.052, "boss top");

  const c = cylinder(cad);
  applyPattern(cad, c, "bc", {
    on: "cyl:cap.end",
    feature: hole,
    layout: { type: "circle", count: 6, radius: 0.02, start: 90 },
    centre: { kind: "boss", outline: { circle: 0.01 }, height: 0.002 },
  });
  assert.deepEqual(ops(c, "bc"), [
    "bc.0",
    "bc.1",
    "bc.2",
    "bc.3",
    "bc.4",
    "bc.5",
    "bc.centre",
  ]);
  for (let i = 0; i < 6; i++) {
    const p = c.faceMeasure(`bc.${i}:floor`).centre;
    close(Math.hypot(p[0], p[1]), 0.02, `radius ${i}`);
  }
  close(
    c.faceMeasure("bc.0:floor").centre[1],
    0.02,
    "start 90 deg: first copy up",
  );

  const p = block(cad);
  applyPattern(cad, p, "pp", {
    on: TOP,
    feature: hole,
    layout: {
      type: "points",
      points: [
        [0, 0],
        [0.01, -0.02],
      ],
    },
  });
  close(
    p.faceMeasure("pp.1:floor").centre[2],
    -0.035 + 0.02,
    "point v -0.02 is +Z from the face centre",
  );
  const a = block(cad);
  applyPattern(cad, a, "pa", {
    on: TOP,
    feature: hole,
    layout: { type: "path", arc: { radius: 0.02, from: 0, to: 180 }, count: 5 },
  });
  for (let i = 0; i < 5; i++) {
    const q = a.faceMeasure(`pa.${i}:floor`).centre;
    close(
      Math.hypot(q[0], q[2] + 0.035),
      0.02,
      `arc radius ${i} about the face centre`,
      1e-5,
    );
  }
});

test("refusals give a count, pitch or radius that fits; applied, it builds; clip lists what it drops", () => {
  const spec = {
    on: TOP,
    feature: hole,
    layout: { type: "grid" as const, rows: 3, cols: 8, pitch: 0.012 },
  };
  let msg = "";
  try {
    applyPattern(cad, block(cad), "x", spec);
  } catch (e) {
    msg = (e as Error).message;
  }
  assert.match(
    msg,
    /copy x\.\d+ is off face block:side\.3.*pitch at most (0\.\d+) x/,
  );
  const pm = Number(/pitch at most (0\.\d+) x/.exec(msg)![1]);
  applyPattern(cad, block(cad), "x", {
    ...spec,
    layout: { ...spec.layout, pitch: pm },
  });

  const row = {
    type: "row" as const,
    edge: EDGE,
    count: 40,
    pitch: 0.01,
    inset: 0.002,
  };
  assert.throws(
    () =>
      applyPattern(cad, block(cad), "r", {
        on: TOP,
        feature: hole,
        layout: row,
      }),
    (e: Error) => {
      const n = Number(/count at most (\d+)/.exec(e.message)![1]);
      const b = block(cad);
      applyPattern(cad, b, "r", {
        on: TOP,
        feature: hole,
        layout: { ...row, count: n },
      });
      return n === 23 && ops(b, "r").length === 23;
    },
  );
  // copies overlapping each other
  assert.throws(
    () =>
      applyPattern(cad, block(cad), "o", {
        on: TOP,
        feature: hole,
        layout: { type: "row", edge: EDGE, count: 4, pitch: 0.003 },
      }),
    /copies o\.0 and o\.1 overlap/,
  );
  // onto an earlier feature
  const b = block(cad);
  applyFeature(cad, b, "p", "pocket", {
    face: TOP,
    outline: { rect: [0.02, 0.02] },
    depth: 0.005,
  });
  assert.throws(
    () =>
      applyPattern(cad, b.copy(), "q", {
        on: TOP,
        feature: hole,
        layout: { type: "grid", rows: 1, cols: 3, pitch: 0.012 },
      }),
    /copy q\.\d is on earlier feature p/,
  );
  const r = applyPattern(cad, b, "q", {
    on: TOP,
    feature: hole,
    clip: true,
    layout: { type: "grid", rows: 1, cols: 3, pitch: 0.012 },
  });
  assert.deepEqual(
    r.dropped.map((d) => d.name),
    ["q.1"],
  );
  assert.deepEqual(ops(b, "q"), ["q.0", "q.2"]);
  assert.match(r.text, /\ndropped 1: q\.1 \(on earlier feature p/);
});

test("presets: rail of 14 teeth at 10 mm, ribs raked 20 deg, louvres, lightening holes", () => {
  const b = block(cad);
  const r = applyPattern(cad, b, "rail", {
    on: TOP,
    preset: "rail",
    count: 14,
    pitch: 0.01,
  });
  assert.equal(ops(b, "rail").length, 14);
  const z = (i: number) => b.faceMeasure(`rail.${i}:top`).centre[2];
  close(Math.abs(z(1) - z(0)), 0.01, "pitch");
  close(
    b.faceMeasure("rail.0:top").area,
    0.005 * 0.06,
    "tooth top: half the pitch x the face width",
    1e-9,
  );
  assert.match(
    r.text,
    /14 boss 0\.005 m wide, 0\.060 to 0\.060 m long, 0\.002 m high, across the face, pitch 0\.010 m.*\(preset rail\)/,
  );

  const g = block(cad);
  const rg = applyPattern(cad, g, "rb", {
    on: "block:side.2",
    preset: "ribs",
    count: 12,
    angle: 20,
  });
  assert.equal(ops(g, "rb").length, 12);
  assert.match(rg.text, /raked 20 deg/);
  assert.ok(g.measure().closed);

  const v = block(cad);
  const rv = applyPattern(cad, v, "lv", {
    on: TOP,
    preset: "louvres",
    count: 6,
  });
  assert.match(
    rv.text,
    /6 pocket 0\.003 m wide, .* 0\.002 m deep, walls 30 deg/,
  );

  const l = block(cad);
  applyPattern(cad, l, "lh", {
    on: "block:cap.end",
    preset: "lightening",
    edge: "block:cap.end|block:side.0",
    count: 8,
  });
  assert.equal(ops(l, "lh").length, 8);
  assert.ok(
    l.names().includes("lh.0:wall.0.left") || l.names().includes("lh.0:wall.0"),
  );
  assert.ok(l.measure().closed);
});

test("copy_to: the same copies on the mirror-image face and a similar face, positions scaled", () => {
  const b = block(cad);
  const r = applyPattern(cad, b, "k", {
    on: "block:cap.end",
    feature: hole,
    layout: { type: "points", points: [[0.05, 0.005]] },
    symmetry: "none",
    copy_to: ["block:cap.start"],
  });
  const a = b.faceMeasure("k.0:floor").centre;
  const m = b.faceMeasure("k.c1.0:floor").centre;
  close(m[0], -a[0], "mirror x");
  close(m[1], a[1], "same y");
  close(m[2], a[2], "same z");
  assert.match(r.text, /\ncopied to block:cap\.start \(mirror image\)/);
});

test("band round a tube and a wrapped plate at constant height; named, closed", () => {
  const c = cylinder(cad);
  const r = applyBand(cad, c, "bd", {
    face: "cyl:side.0#0",
    width: 0.01,
    height: 0.002,
    at: 0.05,
  });
  assert.ok(c.measure().closed);
  assert.equal(c.measure().solids, 1);
  close(
    c.measure().volume - Math.PI * 0.03 ** 2 * 0.2,
    Math.PI * (0.032 ** 2 - 0.03 ** 2) * 0.01,
    "band volume",
    1e-9,
  );
  for (const n of ["bd:top", "bd:wall.0", "bd:wall.1"])
    assert.ok(
      c.names().some((x) => x.startsWith(n)),
      n,
    );
  const m = partMesh(cad, c);
  const ri = m.regions.findIndex((x) => x.name.startsWith("bd:top"));
  for (let v = 0; v < m.triangles.length; v++) {
    if (m.region[Math.floor(v / 3)] !== ri) continue;
    const k = m.triangles[v]! * 3;
    close(
      Math.hypot(m.positions[k]!, m.positions[k + 1]!),
      0.032,
      "top radius",
      2e-6,
    );
  }
  assert.match(
    r.text,
    /^band bd round cyl:side\.0#0 \(radius 0\.030 m, axis \+Z \(front\)\): 0\.010 m wide, 0\.002 m high/,
  );
  assert.throws(
    () =>
      applyBand(cad, cylinder(cad), "x", {
        face: "cyl:side.0#0",
        width: 0.01,
        height: 0.002,
        at: 0.098,
      }),
    /give at between -0\.095 and 0\.095/,
  );
  assert.throws(
    () =>
      applyBand(cad, block(cad), "x", {
        face: TOP,
        width: 0.01,
        height: 0.002,
      }),
    /not round/,
  );

  const w = cylinder(cad);
  const rw = applyWrappedPlate(cad, w, "wp", {
    face: "cyl:side.0#0",
    outline: { rect: [0.02, 0.03] },
    height: 0.002,
    gap: 0.001,
  });
  assert.ok(w.measure().closed);
  assert.equal(w.measure().solids, 1);
  const mw = partMesh(cad, w);
  const ti = new Set(
    mw.regions.map((x, i) => (x.name.startsWith("wp:top") ? i : -1)),
  );
  let n = 0;
  for (let t = 0; t < mw.triangles.length / 3; t++)
    if (ti.has(mw.region[t]!))
      for (let k = 0; k < 3; k++) {
        const v = mw.triangles[t * 3 + k]! * 3;
        close(
          Math.hypot(mw.positions[v]!, mw.positions[v + 1]!),
          0.032,
          "plate top radius",
          2e-6,
        );
        n++;
      }
  assert.ok(n > 0);
  assert.ok(
    w.names().some((x) => x.startsWith("wp:plate.")) &&
      w.names().some((x) => x.startsWith("wp:floor")),
  );
  assert.match(rw.text, /^wrapped_plate wp on cyl:side\.0#0/);
});

// ----- through the document -----

const evaluator = (): Evaluator<Part> => ({
  kinds: { ...exactEvaluator(cad).kinds, ...patternKinds(cad) },
  release: (p) => {
    p.dispose();
  },
});
function doc(length: number, pattern: JsonObject): AssetDoc {
  const d = createDoc({
    name: "pat",
    solids: [{ name: "b", kind: "exact" }],
  }).doc;
  const s = { ...BLOCK, length };
  return addOps(d, [
    {
      id: "block",
      kind: "extrude",
      solid: "b",
      stage: "form",
      params: {
        section: blockSection(s),
        distance: [s.width / 2, s.width / 2],
      } as unknown as JsonObject,
      inputs: [],
      names: [],
    },
    {
      id: "row",
      kind: "pattern",
      solid: "b",
      stage: "features",
      params: pattern,
      inputs: ["block"],
      names: [],
    },
  ]).doc;
}

test("patch through the document: count and pitch; a longer parent adds copies by pitch, spreads by count; names stable", async () => {
  const byPitch = {
    on: TOP,
    feature: hole,
    layout: {
      type: "row",
      edge: "block:side.3|block:side.close",
      pitch: 0.01,
      inset: 0.004,
    },
  } as unknown as JsonObject;
  const rb = new Rebuilder(evaluator(), { keep: 2 });
  // the row's edge (the top's back edge) runs across X: the parent patch widens the block
  const wide = (w: number) =>
    ({
      section: blockSection({ ...BLOCK, length: 0.3, width: w }),
      distance: [w / 2, w / 2],
    }) as unknown as JsonObject;
  const base = doc(0.3, byPitch);
  const ra = await rb.rebuild(base);
  const na = ops(ra.results.get("row")!, "row");
  const rbb = await rb.rebuild(
    patchOps(base, [{ id: "block", params: wide(0.09) }]).doc,
  );
  assert.ok(rbb.ok, rbb.error?.message ?? "");
  const nb = ops(rbb.results.get("row")!, "row");
  // copies of 4 mm at 10 mm pitch: floor((L - 0.004) / 0.01) + 1
  assert.equal(na.length, 6, "0.06 m edge: 6 copies");
  assert.equal(nb.length, 9, "0.09 m edge: 9 copies");
  for (const n of na) assert.ok(nb.includes(n), `name ${n} survives`);

  const byCount = {
    ...byPitch,
    layout: {
      type: "row",
      edge: "block:side.3|block:side.close",
      count: 4,
      inset: 0.004,
    },
  } as unknown as JsonObject;
  const c0 = await rb.rebuild(doc(0.3, byCount));
  const c1 = await rb.rebuild(
    patchOps(doc(0.3, byCount), [{ id: "block", params: wide(0.09) }]).doc,
  );
  const gap = (p: Part) =>
    Math.abs(
      p.faceMeasure("row.1:floor").centre[0] -
        p.faceMeasure("row.0:floor").centre[0],
    );
  close(gap(c0.results.get("row")!), 0.015, "count 4 over 0.06 m");
  close(gap(c1.results.get("row")!), 0.0225, "count 4 spread over 0.09 m");
  assert.deepEqual(ops(c1.results.get("row")!, "row"), [
    "row.0",
    "row.1",
    "row.2",
    "row.3",
  ]);

  // patch count and pitch: equals a fresh build
  const p = patchOps(doc(0.3, byCount), [
    {
      id: "row",
      params: {
        layout: {
          type: "row",
          edge: "block:side.3|block:side.close",
          count: 3,
          pitch: 0.012,
          inset: 0.004,
        } as unknown as JsonObject,
      },
    },
  ]).doc;
  const pr = await rb.rebuild(p);
  assert.ok(pr.ok, pr.error?.message ?? "");
  const fresh = await new Rebuilder(evaluator()).rebuild(p);
  const a = pr.results.get("row")!;
  const f = fresh.results.get("row")!;
  close(a.measure().volume, f.measure().volume, "patched vs fresh", 1e-12);
  assert.deepEqual(a.names().sort(), f.names().sort());
  close(gap(a), 0.012, "pitch 0.012");
});
