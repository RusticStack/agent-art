// Round parts: a body of circle stations is one true cylinder (or cone) face named round, with
// ends end_a and end_b; grooved rings, teeth and a knurl go round it.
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

type S = {
  id: string;
  kind: string;
  inputs?: string[];
  params: unknown;
  stage?: string;
};
async function build(steps: S[]) {
  const d0 = createDoc({
    name: "r",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (s.stage ?? (s.kind === "body" ? "form" : "features")) as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
  const r = await rb.rebuild(doc);
  return r;
}

const rod = (id: string, r: number, z0: number, z1: number, r1 = r) => ({
  id,
  kind: "body",
  params: {
    along: "z",
    stations: [
      { at: z0, name: "a", section: { circle: { center: [0, 0], radius: r } } },
      {
        at: z1,
        name: "b",
        section: { circle: { center: [0, 0], radius: r1 } },
      },
    ],
  },
});

test("a body of circle stations is one true cylinder face with two ends", async () => {
  const r = await build([rod("rod", 0.005, 0, 0.04)]);
  assert.equal(r.error, undefined);
  const p = r.results.get("rod") as Part;
  const faces = p.faces({}).items;
  assert.deepEqual(faces.map((f) => `${f.name} ${f.surface}`).sort(), [
    "rod:end_a PLANE",
    "rod:end_b PLANE",
    "rod:round CYLINDRE",
  ]);
  // a true cylinder: volume pi r^2 L to 1e-9 m3
  assert.ok(Math.abs(p.measure().volume - Math.PI * 0.005 ** 2 * 0.04) < 1e-9);
  const lines = refLines(p).join("\n");
  assert.match(lines, /round: "rod:round" \(cylinder, exact\)/);
  assert.match(lines, /0\.0002 m chord/);
  // a cone when the radii differ
  const c = await build([rod("cone", 0.006, 0, 0.03, 0.004)]);
  const cf = (c.results.get("cone") as Part)
    .faces({})
    .items.find((f) => f.name === "cone:round");
  assert.equal(cf?.surface, "CONE");
});

test("a body along x says which way its section axes run", async () => {
  const r = await build([
    {
      id: "pin",
      kind: "body",
      params: {
        along: "x",
        stations: [
          {
            at: -0.01,
            name: "a",
            section: { circle: { center: [0.02, 0.01], radius: 0.002 } },
          },
          {
            at: 0.01,
            name: "b",
            section: { circle: { center: [0.02, 0.01], radius: 0.002 } },
          },
        ],
      },
    },
  ]);
  const p = r.results.get("pin") as Part;
  const line = refLines(p).find((l) => l.startsWith("sections in the"))!;
  assert.match(
    line,
    /left plane: section x runs along -Z, section y along \+Y/,
  );
  // the centre lands where the line says: x 0.02 along -Z, y 0.01 along +Y
  const b = p.bounds();
  assert.ok(Math.abs((b.min[2] + b.max[2]) / 2 + 0.02) < 1e-4);
  assert.ok(Math.abs((b.min[1] + b.max[1]) / 2 - 0.01) < 1e-4);
});

test("groove rings, teeth and a knurl go round a round face", async () => {
  const r = await build([
    rod("coil", 0.012, 0, 0.03),
    {
      id: "rings",
      kind: "groove_rings",
      inputs: ["coil"],
      params: { on: "coil:round", count: 3, depth: 0.0006, profile: "v" },
    },
    {
      id: "gear",
      kind: "teeth",
      inputs: ["rings"],
      params: {
        on: "coil:round",
        count: 24,
        depth: 0.0008,
        length: 0.008,
        at: 0.01,
      },
    },
    rod("grip", 0.006, 0.04, 0.06),
    {
      id: "kn",
      kind: "knurl",
      inputs: ["grip"],
      params: { on: "grip:round", pitch: 0.0015, depth: 0.0003 },
    },
  ]);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const rings = r.results.get("rings") as Part;
  const gear = r.results.get("gear") as Part;
  const kn = r.results.get("kn") as Part;
  for (const p of [rings, gear, kn]) {
    const m = p.measure();
    assert.ok(m.closed && m.solids === 1, `${p.id} closed`);
  }
  // three V rings: three floors' worth of new faces, the volume a little under the cylinder's
  const v0 = Math.PI * 0.012 ** 2 * 0.03;
  assert.ok(rings.measure().volume < v0 && rings.measure().volume > v0 * 0.97);
  const ringFaces = new Set(
    rings
      .names()
      .filter((n) => n.startsWith("rings."))
      .map((n) => n.split(":")[0]),
  );
  assert.equal(ringFaces.size, 3);
  // 24 teeth all round: their floors face every way round the axis
  const floors = gear
    .faces({})
    .items.filter((f) => /^gear\.\d+:floor/.test(f.name));
  assert.equal(new Set(floors.map((f) => f.name.split(":")[0])).size, 24);
  const angles = floors.map((f) => Math.atan2(f.normal[1], f.normal[0]));
  assert.ok(Math.max(...angles) - Math.min(...angles) > 5.5);
  assert.match(refLines(gear).join("\n"), /24 \w+ teeth round "coil:round"/);
  assert.match(
    refLines(kn).join("\n"),
    /knurl on "grip:round": 25 V grooves round and 13 V rings/,
  );
});

test("a knurl too fine for one cut says the pitch that fits", async () => {
  const r = await build([
    rod("grip", 0.01, 0, 0.05),
    {
      id: "kn",
      kind: "knurl",
      inputs: ["grip"],
      params: { on: "grip:round", pitch: 0.0002 },
    },
  ]);
  assert.ok(r.error);
  assert.match(r.error!.message, /over the 240 one knurl cuts/);
  assert.match(r.error!.message, /give pitch at least 0\.000[0-9]+ m/);
});
