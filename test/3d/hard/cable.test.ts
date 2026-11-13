// Cables between parts: length, radius, end directions, sag, tight-bend and clearance
// refusals, collars and clips as regions, names kept after a later finish.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import type { Vec3 } from "../../../src/core3d/backends/cad.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { buildCable } from "../../../src/core3d/hard/cable.ts";
import type { CableSpec } from "../../../src/core3d/hard/cable.ts";
import { formKinds } from "../../../src/core3d/hard/forms.ts";
import { runFinish, finishReport } from "../../../src/core3d/hard/finish.ts";

const cad = await loadCad();
const forms = formKinds(cad);

/** A box `id` of w (x) by h (y) by d (z) m standing on y = 0, centred at x = at. */
function box(id: string, at: number, w = 0.04, h = 0.03, d = 0.04): Part {
  const params = {
    blocks: [
      {
        name: "box",
        outline: { rect: [d, h], centre: [0, h / 2] },
        plane: "left",
        depth: w,
        at,
      },
    ],
  };
  return forms.stack({
    op: {
      id,
      kind: "stack",
      solid: "s",
      stage: "form",
      params: params as JsonObject,
      inputs: [],
      names: [],
    },
    params: params as JsonObject,
    inputs: [],
  }).value;
}

const near = (a: number, b: number, tol: number, what: string) =>
  assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
const nearV = (a: Vec3, b: Vec3, tol: number, what: string) =>
  a.forEach((v, k) => near(v, b[k], tol, `${what}[${k}]`));
const refusal = (fn: () => unknown): Error => {
  try {
    fn();
  } catch (e) {
    return e as Error;
  }
  assert.fail("expected a refusal");
};

const A = box("a", 0.06);
const B = box("b", -0.06);
const base: CableSpec = {
  from: { face: "a:box.top" },
  to: { face: "b:box.top" },
  radius: 0.003,
  lead: 0.012,
};

test("straight cable: ends on the face centres, leaving along the normals; length and radius", () => {
  const r = buildCable(cad, "c", base, [A, B]);
  const p = r.part;
  nearV(p.faceMeasure("c:end_a").centre, [0.06, 0.03, 0], 1e-6, "end a");
  nearV(p.faceMeasure("c:end_b").centre, [-0.06, 0.03, 0], 1e-6, "end b");
  nearV(r.dirs[0], [0, 1, 0], 1e-9, "leaves a up");
  nearV(r.dirs[1], [0, 1, 0], 1e-9, "leaves b up");
  // the end cap is the section: a disk of radius 0.003 m
  near(
    Math.sqrt(p.faceMeasure("c:end_a").area / Math.PI),
    0.003,
    1e-6,
    "radius",
  );
  // up 12 mm, across 120 mm, down 12 mm; the two corners round off a little of it
  assert.ok(r.length < 0.144 && r.length > 0.13, `length ${r.length}`);
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1);
  assert.deepEqual(
    [...new Set(p.names().map((n) => n.replace(/#\d+$/, "")))].sort(),
    ["c:end_a", "c:end_b", "c:skin"],
  );
  assert.match(
    r.text,
    /^cable c: 0\.1\d+ m from "a:box\.top" to "b:box\.top", radius 0\.003 m/,
  );
  p.dispose();
});

test("sag hangs the span along -Y and makes it longer; the lowest point is the sag below the leads", () => {
  const r = buildCable(cad, "c", { ...base, sag: 0.02 }, [A, B]);
  const b = r.part.measure().bounds;
  // leads end at y = 0.042; the centre hangs 0.02 m lower; the skin is a radius below that
  near(b.min[1], 0.042 - 0.02 - 0.003, 0.0015, "lowest skin");
  const straight = buildCable(cad, "s", base, [A, B]);
  assert.ok(
    r.length > straight.length + 0.003,
    `${r.length} vs ${straight.length}`,
  );
  r.part.dispose();
  straight.part.dispose();
});

test("a bend tighter than the section is refused with where", () => {
  const e = refusal(() =>
    buildCable(cad, "c", { ...base, bend: 0.002 }, [A, B]),
  );
  assert.equal((e as { code?: string }).code, "cable.tight");
  assert.match(
    e.message,
    /cable "c": the bend at point 1 has radius 0\.002 m, too tight/,
  );
  assert.match(e.message, /Where: at \(0\.06, 0\.042, 0\) m/);
});

test("through another part: refused naming the part and the place; a waypoint round it clears", () => {
  const C = box("mid", 0, 0.03, 0.06, 0.03);
  const e = refusal(() => buildCable(cad, "c", base, [A, B, C]));
  assert.equal((e as { code?: string }).code, "cable.clash");
  assert.match(e.message, /passes through part "mid"/);
  assert.match(
    e.message,
    /Where: near \(0, 0\.042, 0\) m, 0\.0\d+ m from end a/,
  );
  const r = buildCable(cad, "c", { ...base, via: [[0, 0.075, 0]] }, [A, B, C]);
  assert.ok(r.part.measure().closed);
  r.part.dispose();
  C.dispose();
});

test("collars and a clip are regions of one closed solid; names kept after a later finish", () => {
  const r = buildCable(
    cad,
    "c",
    { ...base, sag: 0.02, collar: true, clips: [{ at: 0.07 }] },
    [A, B],
  );
  const p = r.part;
  const names = new Set(p.names().map((n) => n.replace(/#\d+$/, "")));
  for (const n of [
    "c:skin",
    "c:end_a",
    "c:end_b",
    "c:collar_a",
    "c:collar_b",
    "c:clip_0",
  ])
    assert.ok(names.has(n), `${n} in ${[...names].join(", ")}`);
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1);
  // the clip sits round the cable 0.07 m from end a: at the middle of the span, near x = 0
  const clip = p.faces().items.filter((x) => x.base === "c:clip_0");
  const cx =
    clip.reduce((s, x) => s + x.centre[0] * x.area, 0) /
    clip.reduce((s, x) => s + x.area, 0);
  near(cx, 0, 0.01, "clip x");
  const f = runFinish(cad, "fin", p, {
    clamp: true,
    rules: [{ chamfer: 0.0003, edges: { face: "c:collar_*" } }],
  });
  assert.ok(finishReport(f)!.done.length > 0);
  const after = new Set(f.names().map((n) => n.replace(/#\d+$/, "")));
  for (const n of names) assert.ok(after.has(n), `${n} kept after the finish`);
  p.dispose();
  f.dispose();
});

test("flat section and stated points", () => {
  const r = buildCable(
    cad,
    "f",
    {
      from: { point: [0.06, 0.05, 0.02], normal: [0, 1, 0] },
      to: { point: [-0.06, 0.05, 0.02], normal: [0, 1, 0] },
      flat: [0.01, 0.002],
      lead: 0.012,
      sag: 0.01,
    },
    [],
  );
  const m = r.part.measure();
  assert.ok(m.closed && m.solids === 1);
  near(
    r.part.faceMeasure("f:end_a").area,
    0.01 * 0.002 - (4 - Math.PI) * 0.001 ** 2,
    2e-7,
    "flat end area",
  );
  r.part.dispose();
});
