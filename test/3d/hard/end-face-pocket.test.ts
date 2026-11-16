// A pocket on the end face of a round body that lies off X = 0 lands on the stated end (its
// mirrored twin would meet nothing there, or the body's other end: it is left out and said); a
// body across X = 0 still gets its twin. Inside a border a hard step of the swell is a short ramp,
// and the reply says so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder } from "../../../src/core3d/hard/build.ts";
import { featureReply } from "../../../src/core3d/hard/features.ts";
import { buildProfile } from "../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../src/core3d/hard/profile.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();
const builder = new HardBuilder(cad, {});

type S = {
  id: string;
  kind: string;
  stage: string;
  inputs: string[];
  params: unknown;
};
async function build(steps: S[]) {
  const d0 = createDoc({
    name: "e",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    steps.map((x) => ({
      ...x,
      solid: "w",
      stage: x.stage as never,
      params: x.params as JsonObject,
      names: [],
    })),
  ).doc;
  return builder.build(doc);
}

/** A round body along X from x0 to x1, radius 4 mm, centred at y 20 mm, z -10 mm. */
const bolt = (x0: number, x1: number): S => ({
  id: "bolt",
  kind: "body",
  stage: "form",
  inputs: [],
  params: {
    along: "x",
    stations: [
      {
        at: x0,
        name: "a",
        section: { circle: { center: [0.01, 0.02], radius: 0.004 } },
      },
      {
        at: x1,
        name: "b",
        section: { circle: { center: [0.01, 0.02], radius: 0.004 } },
      },
    ],
  },
});
const hex = (face: string): S => ({
  id: "sock",
  kind: "pocket",
  stage: "features",
  inputs: ["bolt"],
  params: {
    face,
    outline: { polygon: 6, size: 0.004 },
    depth: 0.001,
    at: [{ rel: "centred_on", face }],
  },
});
/** The x extent of the pocket's floor. */
const floorX = (p: Part) => {
  const f = p.faces({}).items.filter((x) => /^sock(\.\w+)?:floor/.test(x.name));
  assert.ok(f.length, p.names().join(" "));
  return f;
};

test("a hex pocket on either end of a round body off X = 0 lands on that end; the twin is left out and said", async () => {
  for (const [face, want] of [
    ["bolt:end_b", 0.0183 - 0.001],
    ["bolt:end_a", 0.0165 + 0.001],
  ] as const) {
    const r = await build([bolt(0.0165, 0.0183), hex(face)]);
    assert.deepEqual(r.refusals, [], JSON.stringify(r.refusals));
    const p = r.results.get("sock") as Part;
    const fl = floorX(p);
    assert.equal(fl.length, 1, "one floor: no twin");
    const c = fl[0]!.centre;
    assert.ok(Math.abs(c[0] - want) < 1e-5, `${face}: floor at x ${c[0]}`);
    assert.match(
      featureReply(p) ?? "",
      /no mirrored twin: the part has no face at the mirror image .* across X = 0 .*; placed on "bolt:end_[ab]" only/,
    );
  }
});

test("a body across X = 0 keeps its mirrored twin", async () => {
  const plate: S = {
    id: "bolt",
    kind: "profile",
    stage: "form",
    inputs: [],
    params: {
      plane: "left",
      outline: {
        start: [0, 0],
        segments: [{ to: [0.06, 0] }, { to: [0.06, 0.03] }, { to: [0, 0.03] }],
        close: true,
      },
      width: 0.02,
    },
  };
  const r = await build([plate, { ...hex("bolt:side_left") }]);
  assert.deepEqual(r.refusals, [], JSON.stringify(r.refusals));
  const p = r.results.get("sock") as Part;
  const floors = floorX(p);
  assert.equal(floors.length, 2, floors.map((f) => f.name).join(" "));
  assert.doesNotMatch(featureReply(p) ?? "", /no mirrored twin/);
});

test("a bordered body with a hard step of the swell says the step is a true step (P2.37; was a short ramp)", () => {
  const p = buildProfile(cad, "pl", {
    plane: "left",
    outline: {
      start: [0, 0],
      segments: [{ to: [0.12, 0] }, { to: [0.12, 0.04] }, { to: [0, 0.04] }],
      close: true,
    },
    width: 0.03,
    border: { width: 0.003, drop: 0.001 },
    swell: {
      stations: [
        { at: 0, width: 0.026 },
        { at: 0.06, width: 0.022 },
        { at: 0.06, width: 0.02 },
        { at: 0.12, width: 0.0176 },
      ],
      blend: "linear",
    },
  } as unknown as ProfileSpec);
  const line = refLines(p).find((l) => l.startsWith("border:")) ?? "";
  assert.match(
    line,
    /Each hard step of the swell \(at 0\.06 m along u\) is a true step, the border round each run; faces pl:swell\.step<k>/,
  );
  p.dispose();
});
