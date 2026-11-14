// A side in pieces acts as one face: on a housing whose width steps along the body (so its side
// stands at two heights, in pieces), a pocket, a panel line, a pattern and a row stated on the
// plain side name are carried onto every piece they cross, each at the stated depth under its
// own piece; shaped faces keep one name per meaning along the body.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { featureReply } from "../../../src/core3d/hard/features.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";

const cad = await loadCad();
type S = { id: string; kind: string; params: unknown };
// left plane: u = -z. Top 0.1 m for z > 0, 0.07 m then a slope to 0.05 m toward the rear
const stepped = {
  start: [-0.2, 0],
  segments: [
    { to: [0.2, 0] },
    { to: [0.2, 0.05] },
    { to: [0.1, 0.07] },
    { to: [0, 0.07] },
    { to: [0, 0.1] },
    { to: [-0.2, 0.1] },
  ],
  close: true,
};
const bevel = (w: number, b: number, t: number) => [
  [w, "bottom"],
  [w, -b],
  [t, "top"],
];
// 84 mm wide over the front half, 70 mm over the rear half: the side is at x = 0.042 and 0.035
const housing: S = {
  id: "housing",
  kind: "profile",
  params: {
    outline: stepped,
    width: 0.084,
    across: {
      stations: [
        { at: -0.2, shape: bevel(0.084, 0.012, 0.06) },
        { at: 0, shape: bevel(0.07, 0.01, 0.05) },
      ],
      follow: "top",
    },
  },
};
async function build(steps: S[]) {
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    [housing, ...steps].map((s, i, all) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (i === 0 ? "form" : "features") as never,
      params: s.params as JsonObject,
      inputs: i === 0 ? [] : [all[i - 1]!.id],
      names: [],
    })),
  ).doc;
  const b = new HardBuilder(cad);
  const r = await b.build(doc);
  return { r, last: r.results.get(r.last!) as Part, lines: buildReply(r) };
}
/** The x values (mm, rounded to 0.1) of the faces of `prefix` on the +x side. */
function floorX(p: Part, prefix: string): Set<number> {
  const m = partMesh(cad, p);
  const out = new Set<number>();
  for (let t = 0; t < m.region.length; t++) {
    const name = m.regions[m.region[t]!]!.name;
    if (!name.startsWith(prefix)) continue;
    const v = m.triangles[t * 3]!;
    const x = m.positions[v * 3]!;
    if (x > 0) out.add(Math.round(x * 1e4) / 10);
  }
  return out;
}

test("a pocket across the side's pieces is cut under each piece at its own depth", async () => {
  const { r, last, lines } = await build([
    {
      id: "pk",
      kind: "pocket",
      params: {
        face: "housing:side_left",
        outline: { rect: [0.12, 0.01] },
        depth: 0.003,
        at: [{ rel: "offset_from", point: [0.042, 0.03, 0], by: [0, 0] }],
      },
    },
  ]);
  assert.ok(r.ok, lines.join("\n"));
  // the floor 3 mm under the wide piece (42 mm) and under the narrow one (35 mm)
  const xs = floorX(last, "pk:floor");
  assert.ok(xs.has(39) && xs.has(32), [...xs].join(", "));
  assert.match(featureReply(last) ?? "", /over 2 pieces of the side/);
  const m = last.measure();
  assert.ok(m.closed && m.solids === 1);
});

test("a panel line, a pattern and a row on the plain side name cross the pieces", async () => {
  const { r, last, lines } = await build([
    {
      id: "pl",
      kind: "panel_line",
      params: {
        on: ["housing:side_left"],
        points: [
          [0.042, 0.02, 0.15],
          [0.042, 0.02, -0.15],
        ],
        width: 0.001,
        depth: 0.0006,
      },
    },
    {
      id: "vents",
      kind: "pattern",
      params: {
        on: "housing:side_left",
        feature: {
          kind: "pocket",
          outline: { rect: [0.006, 0.01] },
          depth: 0.001,
        },
        layout: { type: "grid", rows: 1, cols: 7, pitch: 0.04 },
        at: [{ rel: "offset_from", point: [0.042, 0.035, 0], by: [0, 0] }],
      },
    },
    {
      id: "row",
      kind: "pattern",
      params: {
        on: "housing:side_left",
        feature: { kind: "pocket", outline: { circle: 0.003 }, depth: 0.001 },
        row: {
          first: [-0.15, 0.01],
          last: [0.15, 0.01],
          count: 5,
          view: "left",
        },
      },
    },
  ]);
  assert.ok(r.ok, lines.join("\n"));
  // the groove: 0.6 mm under each piece
  const xs = floorX(last, "pl.");
  assert.ok(xs.has(41.4) && xs.has(34.4), [...xs].join(", "));
  // copies on both pieces
  const vx = floorX(last, "vents.");
  assert.ok(vx.has(41) && vx.has(34), [...vx].join(", "));
  const rx = floorX(last, "row.");
  assert.ok(rx.has(41) && rx.has(34), [...rx].join(", "));
  const m = last.measure();
  assert.ok(m.closed && m.solids === 1);
});

test("shaped faces keep one name per meaning along the body", async () => {
  // the rear half has a ledge where the front has its bevel: shape numbers differ in meaning
  const { r, last, lines } = await build([]);
  assert.ok(r.ok, lines.join("\n"));
  void last;
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(d0, [
    {
      id: "h2",
      kind: "profile",
      solid: "w",
      stage: "form",
      params: {
        outline: stepped,
        width: 0.084,
        across: {
          stations: [
            { at: -0.2, shape: bevel(0.084, 0.012, 0.06) },
            {
              at: 0,
              shape: [
                [0.07, "bottom"],
                [0.07, -0.01],
                [0.05, -0.01],
                [0.05, "top"],
              ],
            },
          ],
          follow: "top",
        },
      } as JsonObject,
      inputs: [],
      names: [],
    },
  ]).doc;
  const r2 = await new HardBuilder(cad).build(doc);
  assert.ok(r2.ok, buildReply(r2).join("\n"));
  const line = refLines(r2.results.get("h2") as Part).join(" ");
  const words = /shaped faces (.*?); widest/.exec(line)![1]!.split(", ");
  // each name stands for one kind of face on one side
  const byName = new Map<string, string>();
  for (const w of words) {
    const [name, ...rest] = w.split(" ");
    const kind = rest.join(" ");
    assert.ok(
      !byName.has(name!) || byName.get(name!) === kind,
      `${name} means ${byName.get(name!)} and ${kind}: ${line}`,
    );
    byName.set(name!, kind);
  }
  assert.ok(
    words.some((w) => / ledge /.test(w)),
    line,
  );
  assert.ok(
    words.some((w) => / slope /.test(w)),
    line,
  );
});
