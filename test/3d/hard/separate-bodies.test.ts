// A union keeps its bodies separate by default: every body finished alone and kept as its own
// closed solid (names kept, hidden faces inside overlaps counted), a late change of one shaped
// piece rebuilding that piece only; stated welds and `union: "all"` join only what they name;
// a cut after the union cuts the bodies it reaches, each alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { assembly, assemblyDoc, headsOf, rect } from "./assembly-bodies.ts";
import type { Step } from "./assembly-bodies.ts";

const cad = await loadCad();

test("separate bodies: finished one by one, valid body by body, a late change rebuilds one piece", async () => {
  const b = new HardBuilder(cad);
  const steps = assembly({ plain: 10, shaped: 3 });
  const heads = headsOf(steps);
  const r = await b.build(assemblyDoc(steps));
  const lines = buildReply(r);
  assert.ok(r.ok, lines.join("\n"));
  const p = r.results.get("fin") as Part;
  const m = p.measure();
  assert.ok(m.closed, JSON.stringify(m));
  assert.equal(m.solids, heads.length);
  assert.equal(p.bodyCount(), heads.length);
  // every body's own faces are there
  const names = new Set(p.names().map((n) => n.split(":")[0]));
  for (const h of ["base", "b0", "sh0", "sh1", "sh2", "pk1"])
    assert.ok(names.has(h), `${h} in ${[...names].join(",")}`);
  // each body alone is one closed solid
  for (const s of cad.solids(p.shape)) assert.ok(cad.isValid(s));
  const u = r.results.get("asm") as Part;
  const line = refLines(u).find((l) => /separate closed bodies/.test(l));
  assert.ok(
    line && /face\(s\) hidden inside overlaps/.test(line),
    refLines(u).join("\n"),
  );
  assert.match(line!, new RegExp(`${heads.length} separate closed bodies`));
  // the shaped pieces stand into their blocks: some of their faces are hidden there
  const hid = Number(
    /; (\d+) face\(s\) hidden inside overlaps/.exec(line!)?.[1],
  );
  assert.ok(hid > 0, line);
  assert.ok(
    lines.some((l) => /kept as separate bodies/.test(l)),
    lines.join("\n"),
  );
  // a late change of one shaped piece: that piece and its finish ran, nothing else
  const r2 = await b.build(
    assemblyDoc(assembly({ plain: 10, shaped: 3, ridges: 9 })),
  );
  const ran = r2.ran.map((x) => x.id).sort();
  assert.deepEqual(ran, ["asm", "fin[sh0]", "sh0"], JSON.stringify(r2.ran));
  const p2 = r2.results.get("fin") as Part;
  assert.equal(p2.measure().solids, heads.length);
  assert.ok(p2.measure().closed);
  b.dispose();
});

test('union: "all" joins every body into one solid and says the cost; a stated weld joins only its two', async () => {
  const steps: Step[] = [
    {
      id: "base",
      kind: "profile",
      params: { plane: "left", width: 0.03, outline: rect(0, 0, 0.2, 0.03) },
    },
    {
      id: "a",
      kind: "profile",
      params: {
        plane: "left",
        width: 0.02,
        outline: rect(0.02, 0.02, 0.05, 0.05),
      },
    },
    {
      id: "c",
      kind: "profile",
      params: {
        plane: "left",
        width: 0.02,
        outline: rect(0.1, 0.02, 0.13, 0.05),
      },
    },
  ];
  const all = await new HardBuilder(cad).build(
    assemblyDoc([
      ...steps,
      {
        id: "u",
        kind: "union",
        inputs: ["base", "a", "c"],
        params: { union: "all" },
      },
    ]),
  );
  const pa = all.results.get("u") as Part;
  assert.equal(pa.measure().solids, 1);
  assert.ok(
    refLines(pa).some((l) =>
      /joined into one solid \(union: "all"\) in [\d.]+ s/.test(l),
    ),
    refLines(pa).join("\n"),
  );
  const two = await new HardBuilder(cad).build(
    assemblyDoc([
      ...steps,
      {
        id: "u",
        kind: "union",
        inputs: ["base", "a", "c"],
        params: { union: [["base", "a"]] },
      },
    ]),
  );
  const pt = two.results.get("u") as Part;
  assert.equal(pt.measure().solids, 2);
  assert.ok(refLines(pt).some((l) => /joined as stated: base \+ a/.test(l)));
  // a body apart from the rest is kept and said
  const apart = await new HardBuilder(cad).build(
    assemblyDoc([
      ...steps,
      {
        id: "far",
        kind: "profile",
        params: {
          plane: "left",
          width: 0.02,
          outline: rect(0.3, 0, 0.32, 0.02),
        },
      },
      { id: "u", kind: "union", inputs: ["base", "a", "c", "far"], params: {} },
    ]),
  );
  const pf = apart.results.get("u") as Part;
  assert.equal(pf.measure().solids, 4);
  assert.ok(
    refLines(pf).some((l) =>
      /"far" stands [\d.]+ mm from every other body/.test(l),
    ),
    refLines(pf).join("\n"),
  );
  // a bad union value is refused with the forms to use
  const bad = await new HardBuilder(cad).build(
    assemblyDoc([
      ...steps,
      {
        id: "u",
        kind: "union",
        inputs: ["base", "a"],
        params: { union: [["a", "zz"]] },
      },
    ]),
  );
  assert.ok(
    bad.refusals.some(
      (x) => x.code === "union.union" && /union: "all"/.test(x.fix),
    ),
  );
});

test("a feature after the union runs on the body it names; naming two bodies is refused with the union to state", async () => {
  const base: Step[] = [
    {
      id: "base",
      kind: "profile",
      params: { plane: "left", width: 0.03, outline: rect(0, 0, 0.2, 0.03) },
    },
    // a block standing into the base's top, wider than the base, and one far along it
    {
      id: "a",
      kind: "profile",
      params: {
        plane: "left",
        width: 0.04,
        outline: rect(0.02, 0.02, 0.06, 0.05),
      },
    },
    {
      id: "c",
      kind: "profile",
      params: {
        plane: "left",
        width: 0.02,
        outline: rect(0.15, 0.02, 0.18, 0.05),
      },
    },
    { id: "u", kind: "union", inputs: ["base", "a", "c"], params: {} },
  ];
  const slot = (depth: unknown): Step => ({
    id: "slot",
    kind: "pocket",
    inputs: ["u"],
    params: {
      face: "a:side_left",
      // its floor lies inside the base: on the separate block it is the block's own pocket
      outline: { rect: [0.01, 0.012] },
      depth,
      at: [{ rel: "offset_from", point: [0.02, 0.028, -0.04], by: [0, 0] }],
    },
  });
  const r = await new HardBuilder(cad).build(
    assemblyDoc([...base, slot(0.008)]),
  );
  assert.ok(r.ok, buildReply(r).join("\n"));
  const p = r.results.get("slot") as Part;
  const m = p.measure();
  assert.ok(m.closed);
  assert.equal(m.solids, 3);
  assert.ok(
    p.names().some((n) => n.startsWith("slot:")),
    p.names().join(","),
  );
  // only the block lost volume (the pocket's own); the base and "c" are as they were
  const u = r.results.get("u") as Part;
  const vols = (q: Part) =>
    cad
      .solids(q.shape)
      .map((s) => cad.volume(s))
      .sort((x, y) => x - y);
  const before = vols(u);
  const after = vols(p);
  const lost = before.map((v, k) => v - after[k]!);
  assert.equal(
    lost.filter((d) => Math.abs(d) > 1e-9).length,
    1,
    JSON.stringify(lost),
  );
  // the pocket and its mirrored twin on the far side, both in the block
  assert.ok(
    Math.abs(Math.max(...lost) - 2 * 0.01 * 0.012 * 0.008) < 1e-8,
    JSON.stringify(lost),
  );
  // a statement naming faces of two bodies: refused, the union to state named
  const two = await new HardBuilder(cad).build(
    assemblyDoc([...base, slot({ up_to: "base:side_right" })]),
  );
  const x = two.refusals.find((q) => q.id === "slot");
  assert.ok(
    x &&
      x.code === "union.bodies" &&
      /union: \[\["(base|a)", "(base|a)"\]\]/.test(x.fix),
    JSON.stringify(two.refusals),
  );
});

test("inside: a point in a solid of a group is inside; outside and far are not", async () => {
  const b = new HardBuilder(cad);
  const r = await b.build(
    assemblyDoc([
      {
        id: "plate",
        kind: "profile",
        params: { plane: "left", width: 0.02, outline: rect(0, 0, 0.1, 0.04) },
      },
    ]),
  );
  const p = r.results.get("plate") as Part;
  const g = Part.group([p.copy()], "g");
  assert.deepEqual(
    cad.insideAll(g.shape, [
      [0, 0.02, -0.05],
      [0, 0.06, -0.05],
      [0.5, 0.02, -0.05],
    ]),
    [true, false, false],
  );
  g.dispose();
  b.dispose();
});
