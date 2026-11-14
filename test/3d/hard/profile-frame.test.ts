// Thin frames: a profile with an opening (holes, as loops or traced refs) becomes a frame of
// the outline's bar width, and an across size larger than half the narrowest bar is reduced
// with a reply line instead of a collapsed body.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import {
  buildProfile,
  narrowestBar,
} from "../../../src/core3d/hard/profile.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";
import type { LoopSpec } from "../../../src/core3d/kernel/exact/section.ts";
import { MPP, ORIGIN_PX, tracedBody } from "./traced-body.ts";

const cad = await loadCad();

const rect = (x0: number, y0: number, x1: number, y1: number): LoopSpec =>
  ({
    start: [x0, y0],
    segments: [
      { to: [x1, y0] },
      { to: [x1, y1] },
      { to: [x0, y1] },
      { to: [x0, y0] },
    ],
  }) as LoopSpec;

const OUTER = rect(0, 0, 0.12, 0.05);
const BAR = 0.004;
const OPENING = rect(BAR, BAR, 0.12 - BAR, 0.05 - BAR);
const W = 0.02;

test("the narrowest bar: outline to opening, and a thin strut of one loop", () => {
  const b = narrowestBar(OUTER, [OPENING])!;
  assert.ok(Math.abs(b.width - BAR) < 1e-6, `${b.width}`);
  // a U-shaped strut 3 mm wide, no opening: two long sides facing each other
  const strut = {
    start: [0, 0],
    segments: [
      { to: [0.1, 0] },
      { to: [0.1, 0.003] },
      { to: [0.003, 0.003] },
      { to: [0.003, 0.05] },
      { to: [0, 0.05] },
      { to: [0, 0] },
    ],
  } as LoopSpec;
  assert.ok(Math.abs(narrowestBar(strut, [])!.width - 0.003) < 1e-6);
  // a cut corner (sides at right angles across a short side) is not a bar
  const cut = {
    start: [0, 0],
    segments: [
      { to: [0.1, 0] },
      { to: [0.1, 0.048] },
      { to: [0.098, 0.05] },
      { to: [0, 0.05] },
      { to: [0, 0] },
    ],
  } as LoopSpec;
  assert.ok(narrowestBar(cut, [])!.width > 0.04);
});

test("a frame with an opening: bar width kept, opening through, across reduced and said", () => {
  const p = buildProfile(cad, "fr", {
    outline: OUTER,
    holes: [OPENING],
    width: W,
    across: { chamfer: 0.003 },
  });
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1);
  const line = refLines(p).join("\n");
  assert.match(line, /narrowest bar is 0\.004 m wide/, line);
  assert.match(line, /0\.0018 m used/, line);
  // volume: the frame's area times the width, less the chamfers (4 per bar edge loop)
  const area = 0.12 * 0.05 - (0.12 - 2 * BAR) * (0.05 - 2 * BAR);
  const perim = 2 * (0.12 + 0.05) + 2 * (0.12 - 2 * BAR + 0.05 - 2 * BAR);
  const want = area * W - 2 * perim * (0.0018 ** 2 / 2);
  assert.ok(
    Math.abs(m.volume - want) / want < 0.01,
    `volume ${m.volume} want ${want}`,
  );
  // the opening's sides are faces of their own
  assert.ok(p.names().filter((n) => /^fr:hole0\./.test(n)).length >= 4);
  p.dispose();
});

test("a traced frame and its traced opening by ref", async () => {
  const refs = tracedBody();
  // a skeleton frame 240 x 160 px with a 16 px bar (4 mm at 0.25 mm/px)
  const seg = (pts: [number, number][]) =>
    pts.map((p, i) => {
      const q = pts[(i + 1) % pts.length]!;
      return [p[0], p[1], q[0], q[1]];
    });
  const add = (name: string, pts: [number, number][]) =>
    refs.outlines.push({
      ...refs.outlines[0]!,
      name,
      segments_px: seg(pts),
      bounds_px: [pts[0]![0], pts[0]![1], 0, 0],
    });
  add("stock", [
    [950, 300],
    [1190, 300],
    [1190, 460],
    [950, 460],
  ]);
  add("stock_opening", [
    [966, 316],
    [1174, 316],
    [1174, 444],
    [966, 444],
  ]);
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "t", kind: "exact" }],
  }).doc;
  const doc = addOps(d0, [
    {
      id: "stock",
      kind: "profile",
      solid: "t",
      stage: "form",
      params: {
        outline: { ref: "stock" },
        holes: [{ ref: "stock_opening" }],
        width: 0.024,
        across: { round: 0.005 },
      } as unknown as JsonObject,
      inputs: [],
      names: [],
    },
  ]).doc;
  const r = await new Rebuilder<HardValue>(
    buildEvaluator(cad, { refs, origin_px: ORIGIN_PX }),
  ).rebuild(doc);
  assert.equal(r.ok, true, r.error?.message ?? "");
  const p = r.results.get("stock") as Part;
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1);
  // a frame, not a slab: the volume is the bar area times the width (less the rounds)
  const bar = 16 * MPP;
  const area = 240 * 160 * MPP * MPP - (240 - 32) * (160 - 32) * MPP * MPP;
  assert.ok(
    m.volume < area * 0.024 && m.volume > area * 0.024 * 0.8,
    `${m.volume}`,
  );
  const line = refLines(p).join("\n");
  assert.match(line, /narrowest bar is 0\.004 m wide/, line);
  assert.match(line, /0\.0018 m used/, line);
  assert.ok(bar === 0.004);
});
