// A finish on dense detail fits: the edges of texture cells, knurls, teeth and rings are left
// as cut by default and counted in one line, the rest is finished, the part stays closed, and
// the step stays under a time and library-memory ceiling (FINE_CEILING_S, FINE_CEILING_GB).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import {
  finishDetails,
  finishReport,
  fineLines,
} from "../../../src/core3d/hard/finish.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";

const CEILING_S = Number(process.env.FINE_CEILING_S ?? 150);
const CEILING_GB = Number(process.env.FINE_CEILING_GB ?? 2);

const cad = await loadCad();

const rect = (u0: number, u1: number, v0: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
const rod = (id: string, r: number, z0: number, z1: number, x: number) => ({
  id,
  kind: "body",
  params: {
    along: "z",
    stations: [
      {
        at: z0,
        name: "a",
        section: { circle: { center: [x, 0.025], radius: r } },
      },
      {
        at: z1,
        name: "b",
        section: { circle: { center: [x, 0.025], radius: r } },
      },
    ],
  },
});

type S = { id: string; kind: string; inputs?: string[]; params: unknown };
const STEPS: S[] = [
  {
    id: "block",
    kind: "profile",
    params: { outline: rect(0, 0.12, 0, 0.05), plane: "left", width: 0.03 },
  },
  {
    id: "grip",
    kind: "texture_cut",
    inputs: ["block"],
    params: {
      face: "block:side_left",
      outline: { rect: [0.05, 0.022] },
      cell: "diamond",
      pitch: 0.0025,
      depth: 0.0003,
    },
  },
  rod("rod_a", 0.005, 0, 0.02, 0.006),
  {
    id: "kn_a",
    kind: "knurl",
    inputs: ["rod_a"],
    params: { on: "rod_a:round", pitch: 0.0016, depth: 0.0003, length: 0.014 },
  },
  rod("rod_b", 0.005, 0, 0.02, -0.006),
  {
    id: "kn_b",
    kind: "knurl",
    inputs: ["rod_b"],
    params: { on: "rod_b:round", pitch: 0.0016, depth: 0.0003, length: 0.014 },
  },
  {
    id: "coil",
    kind: "body",
    params: {
      along: "z",
      stations: [
        {
          at: -0.14,
          name: "a",
          section: { circle: { center: [0, 0.025], radius: 0.013 } },
        },
        {
          at: -0.119,
          name: "b",
          section: { circle: { center: [0, 0.025], radius: 0.013 } },
        },
      ],
    },
  },
  {
    id: "gear",
    kind: "teeth",
    inputs: ["coil"],
    params: { on: "coil:round", count: 36, depth: 0.0008, length: 0.008 },
  },
  {
    id: "all",
    kind: "union",
    inputs: ["grip", "kn_a", "kn_b", "gear"],
    params: { union: "all" },
  },
  { id: "fin", kind: "finish", inputs: ["all"], params: {} },
];

test("a finish on a body with a 300-cell texture, two knurls and 36 teeth leaves the fine detail as cut and fits", async (t) => {
  const d0 = createDoc({
    name: "f",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    STEPS.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (s.kind === "finish"
        ? "finish"
        : s.kind === "profile" || s.kind === "body"
          ? "form"
          : "features") as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;
  const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const all = r.results.get("all") as Part;
  const cells = new Set(
    all
      .names()
      .filter((n) => n.startsWith("grip."))
      .map((n) => n.split(":")[0]),
  ).size;
  assert.ok(cells >= 250 && cells <= 300, `${cells} texture cells`);
  const p = r.results.get("fin") as Part;
  const rep = finishReport(p)!;
  const groups = new Map((rep.fine ?? []).map((g) => [g.group, g.count]));
  assert.ok((groups.get("texture grip") ?? 0) > 1000, JSON.stringify(rep.fine));
  assert.ok((groups.get("knurl kn_a") ?? 0) > 50, JSON.stringify(rep.fine));
  assert.ok((groups.get("knurl kn_b") ?? 0) > 50, JSON.stringify(rep.fine));
  assert.ok(
    (groups.get("teeth gear") ?? 0) >= 36 * 4,
    JSON.stringify(rep.fine),
  );
  const line = fineLines(rep).join("\n");
  t.diagnostic(line);
  assert.match(
    line,
    /^\d+ edges of fine detail left as cut: .*texture grip \d+/,
  );
  assert.match(line, /detail: "include" finishes them too/);
  assert.match(line, /finish took [\d.]+ s; library memory peak [\d.]+ GB/);
  assert.ok(finishDetails(rep).some((l) => l.includes("fine detail")));
  // the body itself is finished and stays one closed solid
  assert.ok(rep.done.length >= 12, `${rep.done.length} done`);
  assert.ok(rep.closed);
  assert.ok(
    rep.ms! / 1000 < CEILING_S,
    `finish ${(rep.ms! / 1000).toFixed(1)} s`,
  );
  assert.ok(
    rep.peak! / 2 ** 30 < CEILING_GB,
    `peak ${(rep.peak! / 2 ** 30).toFixed(2)} GB`,
  );
});

test('detail must be true, false or "include"', async () => {
  const d0 = createDoc({
    name: "g",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(d0, [
    {
      id: "block",
      kind: "profile",
      solid: "w",
      stage: "form" as never,
      params: STEPS[0].params as JsonObject,
      inputs: [],
      names: [],
    },
    {
      id: "fin",
      kind: "finish",
      solid: "w",
      stage: "finish" as never,
      params: { detail: "all" } as JsonObject,
      inputs: ["block"],
      names: [],
    },
  ]).doc;
  const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
  assert.ok(r.error);
  assert.match(r.error!.message, /detail "all" is not a detail choice/);
});
