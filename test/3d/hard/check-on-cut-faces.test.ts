// Check mode agrees with the build for statements that stand on faces check mode does not cut:
// a boss on a pocket's floor that runs past the floor, a pocket on a boss's top that runs into
// its wall, and a boss next to a pocket that reaches into it. Check mode builds the body they
// stand on for real and checks them there: the same refusals, the same numbers, the same fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import type { Refusal } from "../../../src/core3d/hard/build.ts";
import { assemblyDoc, rect } from "./assembly-bodies.ts";

const show = (title: string, lines: string[]) => {
  if (process.env.PROOF) console.log([`== ${title}`, ...lines].join("\n"));
};
const cad = await loadCad();
// the housing's left side is the plane x = 0.015; a point (u, v) on it is (0.015, v, -u)
const on = (u: number, v: number, x = 0.015) => [
  { rel: "offset_from", point: [x, v, -u], by: [0, 0] },
];
const steps = [
  {
    id: "housing",
    kind: "profile",
    params: { plane: "left", width: 0.03, outline: rect(0, 0, 0.2, 0.08) },
  },
  // a recess, and a button on its floor 0.17 mm wider than the floor on each side
  {
    id: "rec",
    kind: "pocket",
    inputs: ["housing"],
    params: {
      face: "housing:side_left",
      outline: { rect: [0.02, 0.01] },
      depth: 0.002,
      symmetry: "none",
      at: on(0.05, 0.04),
    },
  },
  {
    id: "btn",
    kind: "boss",
    inputs: ["rec"],
    params: {
      face: "rec:floor",
      outline: { rect: [0.02034, 0.006] },
      height: 0.001,
      symmetry: "none",
      at: on(0.05, 0.04, 0.013),
    },
  },
  // a selector knob, and a recess on its top 1 mm longer than the top on each side
  {
    id: "sel",
    kind: "boss",
    inputs: ["btn"],
    params: {
      face: "housing:side_left",
      outline: { rect: [0.01, 0.01] },
      height: 0.003,
      symmetry: "none",
      at: on(0.1, 0.04),
    },
  },
  {
    id: "sel_rec",
    kind: "pocket",
    inputs: ["sel"],
    params: {
      face: "sel:top",
      outline: { rect: [0.012, 0.006] },
      depth: 0.001,
      symmetry: "none",
      at: on(0.1, 0.04, 0.018),
    },
  },
  // a window, and a lip beside it that reaches 0.9 mm into it
  {
    id: "win",
    kind: "pocket",
    inputs: ["sel_rec"],
    params: {
      face: "housing:side_left",
      outline: { rect: [0.02, 0.01] },
      depth: 0.002,
      symmetry: "none",
      at: on(0.15, 0.04),
    },
  },
  {
    id: "lip",
    kind: "boss",
    inputs: ["win"],
    params: {
      face: "housing:side_left",
      outline: { rect: [0.01, 0.01] },
      height: 0.001,
      symmetry: "none",
      at: on(0.1641, 0.04),
    },
  },
];

const mine = (rs: Refusal[], id: string) =>
  rs.filter((x) => x.id === id && x.class !== "skipped");
const strip = (s: string) =>
  s.replace(/ \(checked on the body as the build makes it\)/g, "");

test("check mode refuses what the build refuses on cut faces, with the same numbers", async () => {
  const b = new HardBuilder(cad);
  const c = await b.build(assemblyDoc(steps), { check: true });
  show("check", buildReply(c));
  const r = await b.build(assemblyDoc(steps));
  show("build", buildReply(r));
  for (const id of ["btn", "sel_rec", "lip"]) {
    const br = mine(r.refusals, id);
    const cr = mine(c.refusals, id);
    assert.equal(br.length, 1, `${id}: ${JSON.stringify(r.refusals)}`);
    assert.equal(br[0]!.class, "refused");
    assert.equal(cr.length, 1, `${id}: ${JSON.stringify(c.refusals)}`);
    assert.equal(cr[0]!.class, "refused", `${id}: ${cr[0]!.cause}`);
    assert.equal(cr[0]!.code, br[0]!.code);
    assert.equal(strip(cr[0]!.cause), br[0]!.cause);
    assert.equal(cr[0]!.fix, br[0]!.fix);
  }
  assert.ok(
    c.notes.some((n) =>
      /^check mode built \d+ statement\(s\) for real/.test(n),
    ),
    c.notes.join("\n"),
  );
  b.dispose();
});
