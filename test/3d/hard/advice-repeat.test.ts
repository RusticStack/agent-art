// Advice that changes something. A refusal never advises the place that was stated, nor
// off_face when it is given already; a centre over an opening says so; a row of copies on a
// narrow turned face is advised along the face's own long direction with the count that fits,
// never "count at most 1", and that advice builds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { docOf } from "./through-helpers.ts";
import type { S } from "./through-helpers.ts";

const show = (title: string, lines: string[]) => {
  if (process.env.PROOF) console.log([`== ${title}`, ...lines].join("\n"));
};
const cad = await loadCad();
const rect = {
  start: [-0.1, 0],
  segments: [{ to: [0.1, 0] }, { to: [0.1, 0.08] }, { to: [-0.1, 0.08] }],
  close: true,
};
const plate: S = {
  id: "p",
  kind: "profile",
  params: { outline: rect, width: 0.03 },
};
const at = (x: number, y = 0.04, z = 0) => [
  { rel: "offset_from", point: [x, y, z], by: [0, 0] },
];
const hole: S = {
  id: "h",
  kind: "opening",
  params: {
    face: "p:side_left",
    symmetry: "none",
    outline: { circle: 0.016 },
    at: at(0.015),
  },
};

async function build(steps: S[]) {
  const b = new HardBuilder(cad, {});
  const r = await b.build(docOf(steps));
  const lines = buildReply(r);
  b.dispose();
  return { r, lines };
}

test("a centre over an opening: said so, off_face not advised again", async () => {
  const { r, lines } = await build([
    plate,
    hole,
    {
      id: "k",
      kind: "boss",
      params: {
        face: "p:side_right",
        symmetry: "none",
        outline: { circle: 0.006 },
        height: 0.002,
        at: at(-0.015),
        off_face: true,
      },
    },
  ]);
  show("over an opening", lines);
  const x = r.refusals.find((q) => q.id === "k")!;
  assert.ok(x, lines.join("\n"));
  assert.match(x.cause, /over an opening/);
  assert.doesNotMatch(x.fix, /give off_face: true/);
  assert.match(x.fix, /off_face does not help/);
  assert.match(x.fix, /ring: true/);
});

test("a row on a narrow turned face: advised along the face's long direction, and the advice builds", async () => {
  const band: S = {
    id: "band",
    kind: "boss",
    params: {
      face: "p:side_left",
      symmetry: "none",
      outline: { rect: [0.07, 0.01] },
      turn: 60,
      height: 0.002,
      at: at(0.015),
    },
  };
  const row = (layout: unknown): S => ({
    id: "bars",
    kind: "pattern",
    params: {
      on: "band:top",
      feature: {
        kind: "boss",
        outline: { rect: [0.0015, 0.006] },
        height: 0.0006,
      },
      layout,
      symmetry: "none",
    },
  });
  const { r, lines } = await build([
    plate,
    band,
    row({ type: "row", from: [-0.025, 0], to: [0.025, 0], count: 8 }),
  ]);
  show("row on a turned band", lines);
  const x = r.refusals.find((q) => q.id === "bars");
  assert.ok(x, lines.join("\n"));
  assert.doesNotMatch(x!.fix, /count at most 1(\D|$)/, x!.fix);
  const m =
    /layout: (\{ type: "across", along: "(across|up)", count: (\d+) \})/.exec(
      x!.fix,
    );
  assert.ok(m, x!.fix);
  assert.ok(Number(m![3]) >= 2);
  const again = await build([
    plate,
    band,
    row({ type: "across", along: m![2], count: Number(m![3]) }),
  ]);
  show("the advice", again.lines);
  assert.deepEqual(
    again.r.refusals.filter((q) => q.class === "refused"),
    [],
    again.lines.join("\n"),
  );
});
