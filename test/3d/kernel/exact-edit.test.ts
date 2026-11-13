// Part edits that keep names and history: rename of face roles, rigid transform, mirror (alone
// and joined with its half), tight bounds of a part and of a face, stable piece aliases and
// `name@op` names reported through the document rebuild.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import {
  joinMirror,
  mirrorPart,
  partBounds,
  renameFaces,
  transformPart,
} from "../../../src/core3d/kernel/exact/edit.ts";
import { KernelError } from "../../../src/core3d/kernel/exact/errors.ts";
import {
  exactEvaluator,
  sharedNames,
} from "../../../src/core3d/kernel/exact/evaluator.ts";
import { rect } from "./exact-cases.ts";

const cad = await loadCad();

/** A box 0.1 x 0.06 x 0.05 m: x 0..0.1, z 0..0.06 drawn in the top plane, y 0..0.05. */
const box = (id = "box", x0 = 0) =>
  Part.extrude(cad, {
    id,
    section: { ...rect(x0 + 0.05, 0.03, 0.1, 0.06), plane: "top" },
    distance: 0.05,
  });
const near = (a: number, b: number, tol = 1e-9) =>
  assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
const refuse = (fn: () => unknown, code: string): KernelError => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof KernelError, String(e));
    assert.equal(e.code, code, e.message);
    return e;
  }
  assert.fail(`expected ${code}`);
};

test("rename face roles by name, by role and by function; new part, history kept, names unique", () => {
  const p = box();
  const r1 = renameFaces(p, { "box:cap.end": "top" }, "names1");
  assert.ok(r1.names().includes("box:top"));
  assert.ok(!r1.names().includes("box:cap.end"));
  assert.ok(p.names().includes("box:cap.end"), "the input part is unchanged");
  assert.deepEqual(
    r1.log.map((l) => l.kind),
    ["extrude", "rename"],
  );
  assert.equal(r1.log[1].op, "names1");
  const r2 = renameFaces(r1, { "side.0": "front" });
  assert.ok(r2.names().includes("box:front"));
  const r3 = renameFaces(r2, (f) =>
    f.role.startsWith("side.") ? `wall.${f.role.slice(5)}` : null,
  );
  assert.ok(r3.names().includes("box:wall.1"));
  assert.ok(r3.names().includes("box:front"));
  // the op part can change too
  const r4 = renameFaces(r3, { "box:top": "lid:outer" });
  assert.ok(r4.names().includes("lid:outer"));
  assert.equal(r4.faces({ op: "lid" }).items.length, 1);
  assert.equal(r4.unnamedCount, 0);
  // edges follow the new names
  assert.ok(r4.edges({ of: "lid:outer" }).items.length === 4);
  // refusals: two names into one, an unknown name with the nearest ones, an empty name
  const clash = refuse(
    () => renameFaces(p, { "box:cap.end": "cap.start" }),
    "rename.clash",
  );
  assert.match(
    clash.message,
    /"box:cap.start" from "box:cap.end" and "box:cap.start"/,
  );
  const unknown = refuse(
    () => renameFaces(p, { "box:cap.edn": "x" }),
    "query.name",
  );
  assert.match(unknown.place, /"box:cap.end"/);
  refuse(() => renameFaces(p, () => ""), "rename.empty");
  for (const x of [p, r1, r2, r3, r4]) x.dispose();
});

test("transform with history: move and turn keep every name and the volume; a mirror or scale matrix is refused", () => {
  const p = box();
  const v0 = p.measure().volume;
  const b0 = p.bounds();
  const moved = transformPart(p, { move: [1, 2, 3] });
  const b = moved.bounds();
  near(b.min[0], b0.min[0] + 1);
  near(b.min[1], b0.min[1] + 2);
  near(b.min[2], b0.min[2] + 3);
  assert.deepEqual([...moved.names()].sort(), [...p.names()].sort());
  assert.equal(moved.unnamedCount, 0);
  assert.deepEqual(
    moved.log.map((l) => l.kind),
    ["extrude", "transform"],
  );
  // a quarter turn about Y: +X goes to -Z
  const turned = transformPart(p, { turn: [0, 90, 0] }, "turn");
  const tb = turned.bounds();
  near(tb.size[0], 0.06, 1e-9);
  near(tb.size[2], 0.1, 1e-9);
  near(tb.min[2], -b0.max[0], 1e-9);
  near(turned.measure().volume, v0, 1e-12);
  // the face that pointed +X now points -Z
  const before = p.faces({ facing: [1, 0, 0] }).items[0].name;
  assert.equal(turned.faces({ facing: [0, 0, -1] }).items[0].name, before);
  // a matrix
  const m = transformPart(p, [1, 0, 0, 0.5, 0, 1, 0, 0, 0, 0, 1, 0]);
  near(m.bounds().min[0], 0.5);
  refuse(
    () => transformPart(p, [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]),
    "transform.matrix",
  );
  refuse(
    () => transformPart(p, [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]),
    "transform.matrix",
  );
  for (const x of [p, moved, turned, m]) x.dispose();
});

test("mirror any part with history: names carry the suffix, a valid solid; joined with its half into one solid", () => {
  // a half from x 0 to 0.1, with a pocket, mirrored across X = 0
  const half = box();
  half.cut(
    Part.extrude(cad, {
      id: "pocket",
      section: { ...rect(0.05, 0.03, 0.02, 0.02), plane: "top", at: 0.04 },
      distance: 0.02,
    }),
  );
  const img = mirrorPart(half, "x");
  const ib = img.bounds();
  near(ib.min[0], -0.1);
  near(ib.max[0], 0);
  assert.ok(img.measure().closed);
  near(img.measure().volume, half.measure().volume, 1e-12);
  assert.equal(img.unnamedCount, 0);
  assert.deepEqual(
    img.names().sort(),
    half
      .names()
      .map((n) => n.replace(/(#\d+)?$/, (k) => `.m${k}`))
      .sort(),
  );
  assert.ok(img.names().includes("pocket:wall.0.m"));
  // a stated suffix and any plane
  const other = mirrorPart(
    half,
    { normal: [0, 1, 0], point: [0, 0.05, 0] },
    { suffix: ".low" },
  );
  near(other.bounds().min[1], 0.05);
  near(other.bounds().max[1], 0.1);
  assert.ok(other.names().includes("box:cap.end.low"));
  // joined: one solid of twice the volume, names of both halves
  const whole = joinMirror(half, "x");
  const wm = whole.measure();
  assert.equal(wm.solids, 1);
  assert.ok(wm.closed);
  near(wm.volume, 2 * half.measure().volume, 1e-9);
  assert.ok(whole.names().includes("pocket:wall.0"));
  assert.ok(whole.names().includes("pocket:wall.0.m"));
  near(whole.bounds().size[0], 0.2);
  assert.deepEqual(
    whole.log.map((l) => l.kind),
    ["extrude", "cut", "join"],
  );
  // a half away from the plane does not join
  const away = transformPart(half, { move: [0.01, 0, 0] });
  refuse(() => joinMirror(away, "x"), "boolean.pieces");
  refuse(() => mirrorPart(half, { normal: [0, 0, 0] }), "mirror.plane");
  for (const x of [half, img, other, whole, away]) x.dispose();
});

test("tight bounds: the exact box of the part and of one face, no padding", () => {
  const p = box("b", 0.2);
  const padded = p.measure().bounds;
  const tight = partBounds(p);
  near(tight.min[0], 0.2, 1e-12);
  near(tight.max[0], 0.3, 1e-12);
  near(tight.size[1], 0.05, 1e-12);
  near(tight.size[2], 0.06, 1e-12);
  assert.ok(padded.min[0] < tight.min[0], "the measure box stays padded");
  const top = partBounds(p, "b:cap.end");
  near(top.min[1], 0.05, 1e-12);
  near(top.size[1], 0, 1e-12);
  near(top.size[0], 0.1, 1e-12);
  // a curved part: the box of a cylinder of radius 0.02 is 0.04 across
  const cyl = Part.extrude(cad, {
    id: "rod",
    section: { circle: { center: [0, 0], radius: 0.02 }, plane: "front" },
    distance: 0.1,
  } as never);
  near(partBounds(cyl).size[0], 0.04, 1e-9);
  refuse(() => partBounds(p, "b:cap.edn"), "query.name");
  p.dispose();
  cyl.dispose();
});

test("pieces have a stable alias by the face only they touch; it survives a patch that reorders the pieces", () => {
  // a plate cut by two grooves of different ids: three pieces of the front face
  const piecesAt = (xa: number, xb: number) => {
    const plate = Part.extrude(cad, {
      id: "plate",
      section: { ...rect(0.05, 0.025, 0.1, 0.05), plane: "front" },
      distance: 0.02,
    });
    const groove = (id: string, x: number) =>
      Part.extrude(cad, {
        id,
        section: {
          ...rect(x, 0.025, 0.006, 0.07),
          plane: "front",
          at: 0.017,
        },
        distance: 0.006,
      });
    plate.cut(groove("ga", xa));
    plate.cut(groove("gb", xb));
    return plate;
  };
  const a = piecesAt(0.03, 0.07);
  const b = piecesAt(0.07, 0.03); // the grooves swap places
  const aliasesA = a.aliases();
  const aliasesB = b.aliases();
  assert.ok(Object.keys(aliasesA).length >= 2, JSON.stringify(aliasesA));
  // the piece touching only groove ga's wall keeps its alias; its positional name changes
  // the piece left of groove ga's wall.3 side: first at the left end, then in the middle
  const byGa = "plate:cap.end#ga:wall.3";
  assert.equal(aliasesA[byGa], "plate:cap.end#0", JSON.stringify(aliasesA));
  assert.equal(aliasesB[byGa], "plate:cap.end#1", JSON.stringify(aliasesB));
  near(a.faceMeasure(byGa).centre[0], 0.0135, 1e-9);
  near(b.faceMeasure(byGa).centre[0], 0.05, 1e-9);
  assert.deepEqual(Object.keys(aliasesA).length, 3);
  // queries take the alias too
  assert.equal(a.faces({ name: byGa }).items.length, 1);
  // and `name@op`: the op suffix is accepted where a name is
  assert.equal(
    a.faceMeasure("plate:side.0@plate").name,
    a.faceMeasure("plate:side.0").name,
  );
  a.dispose();
  b.dispose();
});

test("a name two operations report stays addressable as name@op; the rename, transform and mirror kinds rebuild", async () => {
  const d = addOps(
    createDoc({ name: "half", solids: [{ name: "h", kind: "exact" }] }).doc,
    [
      {
        id: "body",
        kind: "extrude",
        solid: "h",
        stage: "form",
        params: {
          section: { ...rect(0.05, 0.03, 0.1, 0.06), plane: "top" } as never,
          distance: 0.05,
        },
        inputs: [],
        names: [],
      },
      {
        id: "lift",
        kind: "transform",
        solid: "h",
        stage: "form",
        params: { move: [0, 0.01, 0] },
        inputs: ["body"],
        names: [],
      },
      {
        id: "relabel",
        kind: "rename",
        solid: "h",
        stage: "form",
        params: { map: { "body:cap.end": "deck" } },
        inputs: ["lift"],
        names: [],
      },
      {
        id: "both",
        kind: "mirror",
        solid: "h",
        stage: "form",
        params: { plane: "x", join: true },
        inputs: ["relabel"],
        names: [],
      },
    ],
  ).doc;
  const rb = new Rebuilder(exactEvaluator(cad));
  const r = await rb.rebuild(d);
  assert.equal(r.ok, true, r.error?.message ?? "");
  // "body:cap.start" is reported by all four steps: plain means the last, @op picks one
  assert.equal(r.names.get("body:cap.start"), "both");
  assert.equal(r.names.get("body:cap.start@body"), "body");
  assert.equal(r.names.get("body:cap.start@lift"), "lift");
  assert.equal(r.names.get("body:deck.m@both"), "both");
  const whole = r.results.get("both")!;
  assert.equal(whole.measure().solids, 1);
  near(whole.bounds().min[1], 0.01);
  near(whole.bounds().size[0], 0.2);
  assert.ok(whole.names().includes("body:deck"));
  // the reply line for shared names, from the names each op's result carries
  const perOp = new Map(
    ["body", "lift", "relabel", "both"].map((op) => [
      op,
      r.results.get(op)!.names(),
    ]),
  );
  const shared = sharedNames(perOp);
  assert.ok(
    shared.some((l) =>
      l.startsWith('"body:cap.start" is reported by body, lift, relabel, both'),
    ),
    shared.join("\n"),
  );
  rb.dispose();
});
