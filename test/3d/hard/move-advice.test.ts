// A refusal for an overlap or for leaving the face says which way and how far to move: in the
// body's words, in the outline's own axes, and in the picture's pixels when the place was a
// picture point; and which feature it meets. The advised move, stated as asked, builds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";

/** With PROOF set, a reply is printed (the proof run keeps the output). */
const show = (title: string, lines: string[]) => {
  if (process.env.PROOF) console.log([`== ${title}`, ...lines].join("\n"));
};

const cad = await loadCad();
const refs = {
  references: {
    pictures: [
      {
        name: "F",
        file: "F.png",
        view: "left",
        mirrored: false,
        kind: "photo",
        size_px: [1000, 600],
        scale: {
          from: [0, 0],
          to: [1000, 0],
          metres: 1,
          metres_per_px: 0.001,
        },
      },
    ],
    outlines: [],
  },
};
type S = { id: string; kind: string; params: unknown };
// a slab 0.2 x 0.06 m, 0.04 m across: its left side at x = 0.02, z from -0.1 to 0.1
const slab: S = {
  id: "a",
  kind: "profile",
  params: {
    outline: {
      start: [-0.1, 0],
      segments: [{ to: [0.1, 0] }, { to: [0.1, 0.06] }, { to: [-0.1, 0.06] }],
      close: true,
    },
    plane: "left",
    width: 0.04,
  },
};
const p1: S = {
  id: "p1",
  kind: "pocket",
  params: {
    face: "a:side_left",
    outline: { rect: [0.04, 0.02] },
    depth: 0.003,
    at: [{ rel: "offset_from", point: [0.02, 0.03, 0], by: [0, 0] }],
  },
};
function docOf(steps: S[]) {
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  return addOps(
    d0,
    steps.map((s, i, all) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (i === 0 ? "form" : "features") as never,
      params: s.params as JsonObject,
      inputs: i === 0 ? [] : [all[i - 1]!.id],
      names: [],
    })),
  ).doc;
}
const pocketAt = (id: string, at: unknown, w = 0.02): S => ({
  id,
  kind: "pocket",
  params: {
    face: "a:side_left",
    outline: { rect: [w, 0.012] },
    depth: 0.002,
    at: [{ rel: "offset_from", point: at, by: [0, 0] }],
  },
});
const num = (s: string) => s.split(",").map(Number);

test("an overlap says which way, how far and with what; the advised centre builds", async () => {
  const b = new HardBuilder(cad, { refs });
  // p2 reaches 8 mm into p1 from the front (z = 0.022 m, half-width 10 mm, p1 ends at z = 0.02)
  const r = await b.build(
    docOf([slab, p1, pocketAt("p2", [0.02, 0.03, 0.022])]),
  );
  const all = buildReply(r).join("\n");
  show("an overlap", buildReply(r));
  const x = r.refusals.find((e) => e.id === "p2")!;
  assert.equal(x?.class, "refused", all);
  assert.match(x.cause, /overlaps feature "p1"/);
  assert.match(x.fix, /toward \+Z \(front\) \(away from "p1"\)/, all);
  assert.match(x.fix, /m in the outline's own axes \(u, v\)/);
  const mm = Number(/move its centre ([\d.]+) mm/.exec(x.fix)![1]);
  assert.ok(mm >= 8 && mm < 9, `${mm} mm`);
  const to = num(/, to \(([^)]+)\) m/.exec(x.fix)![1]!);
  const ok = await b.build(docOf([slab, p1, pocketAt("p2", to)]));
  assert.ok(ok.ok, buildReply(ok).join("\n"));
  b.dispose();
});

test("the same moves in the picture's pixels when the place was a picture point", async () => {
  const b = new HardBuilder(cad, { refs });
  // the overlap: a centre read on the plain left view (1 mm a pixel)
  const pp = (x: number, y: number) => ({
    point: [x, y],
    view: "F",
    on: "face",
  });
  const r = await b.build(docOf([slab, p1, pocketAt("p2", pp(478, 270))]));
  const all = buildReply(r).join("\n");
  const x = r.refusals.find((e) => e.id === "p2")!;
  assert.equal(x?.class, "refused", all);
  const m =
    /in picture "F" the centre moves from \(([^)]+)\) px to \(([^)]+)\) px \(by ([^)]+) px\)/.exec(
      x.fix,
    );
  assert.ok(m, x.fix);
  const [fx, fy] = num(m[1]!);
  const [tx, ty] = num(m[2]!);
  assert.ok(Math.abs(fx! - 478) < 0.5 && Math.abs(fy! - 270) < 0.5, m[1]);
  // 1 mm a pixel: the move in pixels is the move in millimetres
  const mm = Number(/move its centre ([\d.]+) mm/.exec(x.fix)![1]);
  assert.ok(Math.abs(Math.hypot(tx! - fx!, ty! - fy!) - mm) < 0.2, m[3]);
  const ok = await b.build(docOf([slab, p1, pocketAt("p2", pp(tx!, ty!))]));
  assert.ok(ok.ok, buildReply(ok).join("\n"));
  // past the face's border: the move in the outline's axes and in pixels too
  const r2 = await b.build(docOf([slab, pocketAt("p3", pp(410, 300), 0.03)]));
  show("an overlap from a picture point", buildReply(r));
  show("past the face from a picture point", buildReply(r2));
  const y = r2.refusals.find((e) => e.id === "p3")!;
  assert.equal(y?.class, "refused", buildReply(r2).join("\n"));
  assert.match(y.fix, /in the outline's own axes/);
  assert.match(y.fix, /in picture "F" the centre moves from/);
  b.dispose();
});
