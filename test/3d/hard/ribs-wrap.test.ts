// Ribs that wrap: `ribs` with `wrap` follows the section round the host face onto the stated
// neighbours (or the whole ring), raised or cut, by count or pitch, with an end fade. Checked on
// a block, a raked block and a smooth swelled grip: one closed solid, every rib placed with its
// own faces, the band reaches the side faces (the part grows across), a cut keeps the bounds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();

const box = (top: number): JsonObject => ({
  outline: {
    start: [0, 0],
    segments: [{ to: [0.06, 0] }, { to: [top, 0.04] }, { to: [0, 0.04] }],
    close: true,
  },
  plane: "left",
  width: 0.03,
  across: { round: 0.003 },
});
const BODIES: Record<string, JsonObject> = {
  block: box(0.06),
  raked: box(0.045),
  grip: {
    outline: {
      start: [0, 0],
      segments: [{ to: [0.032, 0] }, { to: [0.036, 0.1] }, { to: [0, 0.1] }],
      close: true,
    },
    plane: "left",
    width: 0.032,
    across: { round: 0.004 },
    swell: [
      { at: 0.004, width: 0.024 },
      { at: 0.018, width: 0.032 },
      { at: 0.03, width: 0.026 },
    ],
  },
};

async function build(body: string, ribs?: JsonObject) {
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const ops: unknown[] = [
    {
      id: "b",
      kind: "profile",
      solid: "w",
      stage: "form",
      params: BODIES[body]!,
      inputs: [],
      names: [],
    },
  ];
  if (ribs)
    ops.push({
      id: "rb",
      kind: "pattern",
      solid: "w",
      stage: "features",
      params: ribs,
      inputs: ["b"],
      names: [],
    });
  const doc = addOps(d0, ops as never).doc;
  const res = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
  assert.ok(res.ok, res.error?.message ?? "");
  return res.results.get(ribs ? "rb" : "b") as Part;
}

function ribIndices(p: Part): Set<string> {
  const ks = new Set<string>();
  for (const n of p.names()) {
    const m = /^rb\.(\d+):(top|base|wall\.\d|end)/.exec(n);
    if (m) ks.add(m[1]!);
  }
  return ks;
}

const CASES: {
  name: string;
  body: string;
  ribs: JsonObject;
  count: number;
  cut?: boolean;
  text: RegExp;
}[] = [
  {
    name: "block raised onto both sides, by count, faded",
    body: "block",
    ribs: {
      preset: "ribs",
      on: "b:1",
      wrap: ["side_left", "side_right"],
      along: "up",
      count: 5,
      width: 0.002,
      height: 0.0012,
      fade: 0.006,
    },
    count: 5,
    text: /5 raised rib\(s\) 0\.002 m wide, 0\.0012 m high.*wrapped onto b:side_left, b:side_right, fading over 0\.006 m/,
  },
  {
    name: "block cut all round",
    body: "block",
    ribs: {
      preset: "ribs",
      on: "b:1",
      wrap: true,
      along: "up",
      count: 4,
      width: 0.0015,
      depth: 0.0006,
    },
    count: 4,
    cut: true,
    text: /4 cut rib\(s\) 0\.0015 m wide, 0\.0006 m deep.*wrapped onto every face round the section$/,
  },
  {
    name: "raked block raised, by pitch",
    body: "raked",
    ribs: {
      preset: "ribs",
      on: "b:1",
      wrap: ["side_left", "side_right"],
      along: "up",
      pitch: 0.006,
      width: 0.002,
      height: 0.001,
      fade: 0.004,
    },
    count: 6,
    text: /6 raised rib\(s\).*0\.006 m apart/,
  },
  {
    name: "smooth swelled grip raised",
    body: "grip",
    ribs: {
      preset: "ribs",
      on: "b:close",
      wrap: ["side_left", "side_right"],
      along: "up",
      count: 9,
      width: 0.003,
      height: 0.0012,
      fade: 0.008,
    },
    count: 9,
    text: /9 raised rib\(s\)/,
  },
];

for (const c of CASES) {
  test(`wrapped ribs: ${c.name}`, async () => {
    const body = (await build(c.body)).measure();
    const p = await build(c.body, c.ribs);
    const m = p.measure();
    assert.ok(m.closed, "closed");
    assert.equal(m.solids, 1);
    const reply = refLines(p).find((l) => l.startsWith('ribs "rb"')) ?? "";
    assert.match(reply, c.text);
    assert.doesNotMatch(reply, /left out/);
    assert.equal(
      ribIndices(p).size,
      c.count,
      `ribs placed: ${[...ribIndices(p)]}`,
    );
    const h = (c.ribs.height ?? c.ribs.depth) as number;
    if (c.cut) {
      assert.ok(m.volume < body.volume, "a cut rib takes material away");
      for (let i = 0; i < 3; i++)
        assert.ok(
          m.bounds.size[i]! - body.bounds.size[i]! < 1e-5,
          `a cut does not grow the part: ${i} ${m.bounds.size[i]} vs ${body.bounds.size[i]}`,
        );
    } else {
      assert.ok(m.volume > body.volume, "a raised rib adds material");
      // across (x) the band stands out on both side faces; out from the host face too
      assert.ok(
        m.bounds.size[0]! - body.bounds.size[0]! > 1.5 * h,
        `across grows ${m.bounds.size[0]! - body.bounds.size[0]!}`,
      );
      // a raked host face leans back, so its ribs stay inside the foot's reach
      if (c.body !== "raked")
        assert.ok(
          m.bounds.size[2]! - body.bounds.size[2]! > 0.5 * h,
          "out from the host face",
        );
    }
  });
}

test("wrapped ribs: a fade lowers the band ends", async () => {
  const base = {
    preset: "ribs",
    on: "b:1",
    wrap: ["side_left", "side_right"],
    along: "up",
    count: 3,
    width: 0.002,
    height: 0.0012,
  };
  const plain = (await build("block", base)).measure();
  const faded = (await build("block", { ...base, fade: 0.01 })).measure();
  assert.ok(faded.volume < plain.volume, "less rib where it fades");
  assert.ok(faded.closed && plain.closed);
});

test("wrapped ribs: a face name not on the part is refused with the names there", async () => {
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(d0, [
    {
      id: "b",
      kind: "profile",
      solid: "w",
      stage: "form",
      params: BODIES.block!,
      inputs: [],
      names: [],
    },
    {
      id: "rb",
      kind: "pattern",
      solid: "w",
      stage: "features",
      params: { preset: "ribs", on: "b:1", wrap: ["side_nope"], count: 2 },
      inputs: ["b"],
      names: [],
    },
  ] as never).doc;
  const res = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
  assert.equal(res.ok, false);
  assert.match(res.error!.message, /side_nope/);
});
