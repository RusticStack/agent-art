// Faceted and round bodies: one pattern statement puts a panel on every flat (or on stated
// flats) of a faceted turned segment, each outline's u along the axis on every flat; fit takes a
// stated limit and says the limit that would do; an overreach under 1 mm onto a bevel is moved
// without asking; a centre on an earlier feature's face is told so, never "move 0 mm"; outline
// corners given as world points (what picture points resolve to) are taken in the face's metres.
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
const BODIES = new Set(["profile", "turned"]);
async function build(steps: S[]) {
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    steps.map((s, i, all) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (BODIES.has(s.kind) ? "form" : "features") as never,
      params: s.params as JsonObject,
      inputs: i === 0 ? [] : [all[i - 1]!.id],
      names: [],
    })),
  ).doc;
  const r = await new HardBuilder(cad).build(doc);
  return { r, lines: buildReply(r), last: r.results.get(r.last!) as Part };
}
/** Bounds of the faces whose names start with `prefix`. */
function boundsOf(p: Part, prefix: string) {
  const m = partMesh(cad, p);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < m.region.length; t++) {
    if (!m.regions[m.region[t]!]!.name.startsWith(prefix)) continue;
    for (let k = 0; k < 3; k++) {
      const v = m.triangles[t * 3 + k]!;
      for (let a = 0; a < 3; a++) {
        lo[a] = Math.min(lo[a]!, m.positions[v * 3 + a]!);
        hi[a] = Math.max(hi[a]!, m.positions[v * 3 + a]!);
      }
    }
  }
  return { lo, hi };
}
// a collar along z with 12 flats, 40 mm across flats (each flat about 10.7 mm wide)
const collar: S = {
  id: "c",
  kind: "turned",
  params: {
    axis: [
      [0, 0, 0],
      [0, 0, 0.1],
    ],
    stations: [
      { at: 0, d: 0.04 },
      { at: 0.1, d: 0.04 },
    ],
    segments: [{ facets: 12 }],
  },
};
const panel = {
  kind: "boss",
  outline: { rect: [0.05, 0.006] },
  height: 0.0015,
};

test("a panel on every flat in one statement, each along the axis", async () => {
  const { r, lines, last } = await build([
    collar,
    {
      id: "pan",
      kind: "pattern",
      params: { on: "c:seg0", feature: panel, layout: { type: "flats" } },
    },
  ]);
  assert.ok(r.ok, lines.join("\n"));
  for (let j = 0; j < 12; j++) {
    const b = boundsOf(last, `pan.${j}:top`);
    // 50 mm along the axis on every flat
    assert.ok(
      Math.abs(b.hi[2]! - b.lo[2]! - 0.05) < 2e-4,
      `flat ${j}: ${b.lo} ${b.hi}`,
    );
  }
  assert.match(
    refLines(last).join(" "),
    /12 boss copies on flat\(s\) 0, 1, .*u runs along the axis/,
  );
  const m = last.measure();
  assert.ok(m.closed && m.solids === 1);
  // stated flats, at a station
  const two = await build([
    collar,
    {
      id: "pan",
      kind: "pattern",
      params: {
        on: "c:seg0",
        feature: { ...panel, outline: { rect: [0.02, 0.006] } },
        layout: { type: "flats", flats: [0, 3, 6, 9], station: 0.03 },
      },
    },
  ]);
  assert.ok(two.r.ok, two.lines.join("\n"));
  const names = new Set(two.last.names().map((n) => n.split(":")[0]));
  assert.deepEqual([...names].filter((n) => n!.startsWith("pan.")).sort(), [
    "pan.0",
    "pan.3",
    "pan.6",
    "pan.9",
  ]);
  const b = boundsOf(two.last, "pan.3:top");
  assert.ok(
    Math.abs((b.lo[2]! + b.hi[2]!) / 2 - 0.03) < 2e-4,
    `${b.lo} ${b.hi}`,
  );
  // a flat that is not there
  const bad = await build([
    collar,
    {
      id: "pan",
      kind: "pattern",
      params: {
        on: "c:seg0",
        feature: panel,
        layout: { type: "flats", flats: [12] },
      },
    },
  ]);
  assert.match(
    bad.lines.join("\n"),
    /has no flat 12.*Fix: give flats from 0 to 11/,
  );
});

const box = {
  start: [-0.2, 0],
  segments: [{ to: [0.2, 0] }, { to: [0.2, 0.1] }, { to: [-0.2, 0.1] }],
  close: true,
};
const housing: S = {
  id: "housing",
  kind: "profile",
  params: {
    outline: box,
    width: 0.084,
    across: {
      shape: [
        [0.084, "bottom"],
        [0.084, -0.012],
        [0.06, "top"],
      ],
    },
  },
};
const nut = (y: number, fit?: unknown): S => ({
  id: "nut",
  kind: "boss",
  params: {
    face: "housing:side_left",
    outline: { circle: 0.01 },
    height: 0.002,
    at: [{ rel: "offset_from", point: [0.042, y, 0], by: [0, 0] }],
    ...(fit !== undefined ? { fit } : {}),
  },
});

test("fit with a stated limit, the limit that would do, and under 1 mm without asking", async () => {
  // 4 mm past the side's top edge (the side ends 12 mm under the top, at 0.088)
  const short = await build([housing, nut(0.087, true)]);
  assert.match(
    short.lines.join("\n"),
    /fit moves at most 3\.00 mm and this outline needs 4\.\d+ mm: give fit: \{ max_mm: 4\.\d \}/,
  );
  const ok = await build([housing, nut(0.087, { max_mm: 5 })]);
  assert.ok(ok.r.ok, ok.lines.join("\n"));
  assert.match(
    featureReply(ok.last) ?? "",
    /moved 4\.\d+ mm toward -Y \(down\) onto its face \(fit\)/,
  );
  // 0.5 mm over the bevel: moved without asking, and said
  const near = await build([housing, nut(0.0835)]);
  assert.ok(near.r.ok, near.lines.join("\n"));
  assert.match(
    featureReply(near.last) ?? "",
    /moved 0\.5\d* mm .*moved without asking/,
  );
  const no = await build([housing, nut(0.0835, false)]);
  assert.ok(!no.r.ok);
});

test("a centre on an earlier feature's face is told so, never move 0 mm", async () => {
  const { lines } = await build([
    housing,
    {
      id: "p1",
      kind: "pocket",
      params: {
        face: "housing:side_left",
        outline: { rect: [0.02, 0.02] },
        depth: 0.002,
        at: [{ rel: "offset_from", point: [0.042, 0.04, 0], by: [0, 0] }],
      },
    },
    {
      id: "p2",
      kind: "pocket",
      params: {
        face: "housing:side_left",
        outline: { rect: [0.03, 0.03] },
        depth: 0.004,
        at: [{ rel: "offset_from", point: [0.042, 0.04, 0], by: [0, 0] }],
        allow_overlap: true,
      },
    },
  ]);
  const t = lines.join("\n");
  assert.match(t, /refused "p2".*lies on face "p1:floor/);
  assert.match(t, /Fix: name face "p1:floor/);
  assert.doesNotMatch(t, /move its centre 0 mm/);
});

test("outline corners as world points are taken in the face's metres", async () => {
  // a triangle window on the side by its three corners (x = 0.042 is the side)
  const corners = [
    [0.042, 0.02, -0.05],
    [0.042, 0.02, 0.05],
    [0.042, 0.06, 0],
  ];
  const { r, lines, last } = await build([
    housing,
    {
      id: "tri",
      kind: "pocket",
      params: {
        face: "housing:side_left",
        outline: {
          loop: {
            start: { world: corners[0] },
            segments: [
              { to: { world: corners[1] } },
              { to: { world: corners[2] } },
            ],
            close: true,
          },
        },
        depth: 0.003,
      },
    },
  ]);
  assert.ok(r.ok, lines.join("\n"));
  const b = boundsOf(last, "tri:floor");
  // the floor's corners where the points are (the twin mirrored to -x is not counted: x > 0)
  const m = partMesh(cad, last);
  let hiY = -Infinity;
  for (let t = 0; t < m.region.length; t++) {
    const name = m.regions[m.region[t]!]!.name;
    if (!name.startsWith("tri:floor")) continue;
    for (let k = 0; k < 3; k++) {
      const v = m.triangles[t * 3 + k]!;
      if (m.positions[v * 3]! > 0) hiY = Math.max(hiY, m.positions[v * 3 + 1]!);
    }
  }
  assert.ok(Math.abs(hiY - 0.06) < 2e-4, `${hiY}`);
  assert.ok(
    Math.abs(b.hi[2]! - 0.05) < 2e-4 && Math.abs(b.lo[2]! + 0.05) < 2e-4,
    `${b.lo} ${b.hi}`,
  );
});
