// Windows with round ends on a bored tube: equal width and length cut round holes (a circle,
// not a square), a width over the length gives a slot round the axis with round ends, and the
// reply says which. An unknown ends word is refused with the words that work.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();

// a tube along +Z, 24 mm across, bored 21 mm (a 1.5 mm wall), 66 mm long
const TUBE = {
  axis: [
    [0, 0, 0],
    [0, 0, 0.066],
  ],
  stations: [
    { at: 0, d: 0.024 },
    { at: 0.066, d: 0.024 },
  ],
  segments: [{ bore: { d: 0.021 } }],
};

async function holes(win: Record<string, unknown>) {
  const doc = addOps(
    createDoc({ name: "t", solids: [{ name: "w", kind: "exact" }] }).doc,
    [
      {
        id: "tube",
        kind: "turned",
        solid: "w",
        stage: "form" as never,
        params: TUBE as unknown as JsonObject,
        inputs: [],
        names: [],
      },
      {
        id: "h",
        kind: "windows",
        solid: "w",
        stage: "features" as never,
        params: {
          on: "tube:seg0.round",
          count: 6,
          station: 0.033,
          ...win,
        } as JsonObject,
        inputs: ["tube"],
        names: [],
      },
    ],
  ).doc;
  const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
  return r;
}

test("windows with round ends and width equal to length cut round holes", async () => {
  const r = await holes({ width: 0.005, length: 0.005, ends: "round" });
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const p = r.results.get("h") as Part;
  const sq = await holes({ width: 0.005, length: 0.005, ends: "square" });
  const q = sq.results.get("h") as Part;
  const tube = (
    await holes({ width: 0.005, length: 0.005, depth: 0.0005 })
  ).results.get("tube") as Part;
  const v0 = tube.measure().volume;
  const lostRound = v0 - p.measure().volume;
  const lostSquare = v0 - q.measure().volume;
  // a circle has pi/4 of its square's area: the wall lost is in that ratio
  const ratio = lostRound / lostSquare;
  assert.ok(Math.abs(ratio - Math.PI / 4) < 0.03, `ratio ${ratio}`);
  // the hole walls are curved: no flat wall faces of the tool are left
  const walls = p.faces({}).items.filter((f) => /^h\.\d+:wall/.test(f.name));
  assert.ok(walls.length >= 6, `${walls.length} wall faces`);
  assert.ok(
    walls.every((f) => !f.planar),
    walls.map((f) => f.surface).join(),
  );
  const line = refLines(p).join(" ");
  assert.match(
    line,
    /6 windows on "tube:seg0\.round".*through the wall, round holes;/,
  );
  assert.match(refLines(q).join(" "), /square ends;/);
});

test("a window wider than long with round ends is a slot round the axis", async () => {
  const r = await holes({ width: 0.008, length: 0.004, ends: "round" });
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const p = r.results.get("h") as Part;
  assert.match(refLines(p).join(" "), /round ends \(round the axis\);/);
  const bad = await holes({ width: 0.005, length: 0.005, ends: "oval" });
  assert.match(
    bad.error?.message ?? "",
    /ends "oval" is not "round" or "square"/,
  );
});
