// Teeth and texture that read: teeth are even round the axis with a stated profile (square,
// trapezoid, saw), flank angle and root round; diamond cells are diamonds in staggered rows;
// the margin is honoured on every side; cells that would leave the outline are dropped and the
// reply says how many; a feature placed on a textured face afterwards is refused with advice
// that works.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();

type S = { id: string; kind: string; inputs?: string[]; params: unknown };
async function build(steps: S[]) {
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (s.kind === "body" || s.kind === "profile"
        ? "form"
        : "features") as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;
  return new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
}

const coil = {
  id: "coil",
  kind: "body",
  params: {
    along: "z",
    stations: [
      {
        at: 0,
        name: "a",
        section: { circle: { center: [0, 0], radius: 0.012 } },
      },
      {
        at: 0.01,
        name: "b",
        section: { circle: { center: [0, 0], radius: 0.012 } },
      },
    ],
  },
};

/** Angle (degrees, 0..360) round the z axis of each groove's faces, by groove. */
function grooveAngles(p: Part, id: string): number[] {
  const by = new Map<string, number[][]>();
  for (const f of p.faces({}).items) {
    const m = new RegExp(`^${id}\\.(\\d+):`).exec(f.name);
    if (!m) continue;
    by.set(m[1], [...(by.get(m[1]) ?? []), [f.centre[0], f.centre[1]]]);
  }
  return [...by.values()]
    .map((pts) => {
      const x = pts.reduce((s, q) => s + q[0], 0);
      const y = pts.reduce((s, q) => s + q[1], 0);
      return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
    })
    .sort((a, b) => a - b);
}

for (const profile of ["square", "trapezoid", "saw", "v"] as const) {
  test(`teeth, ${profile}: 36 grooves evenly round the axis`, async () => {
    const r = await build([
      coil,
      {
        id: "gear",
        kind: "teeth",
        inputs: ["coil"],
        params: {
          on: "coil:round",
          count: 36,
          depth: 0.0008,
          profile,
          flank: 25,
        },
      },
    ]);
    assert.equal(r.error, undefined, r.error?.message ?? "");
    const p = r.results.get("gear") as Part;
    assert.ok(p.measure().closed);
    const a = grooveAngles(p, "gear");
    assert.equal(a.length, 36);
    // even: every step 10 degrees to within half a degree (saw grooves are lopsided, so their
    // face centres sit off the tooth's middle by the same amount on every groove)
    for (let i = 1; i < a.length; i++)
      assert.ok(
        Math.abs(a[i] - a[i - 1] - 10) < 0.5,
        `${profile}: ${a[i - 1]} -> ${a[i]}`,
      );
    const line = refLines(p).join("\n");
    assert.match(line, new RegExp(`36 ${profile} teeth .* 10 degrees apart`));
    if (profile === "trapezoid") assert.match(line, /walls 25 degrees/);
  });
}

test("teeth: a root round rounds each groove's floor corners; a wrong profile is refused", async () => {
  const r = await build([
    coil,
    {
      id: "gear",
      kind: "teeth",
      inputs: ["coil"],
      params: {
        on: "coil:round",
        count: 24,
        depth: 0.001,
        profile: "trapezoid",
        root: 0.0002,
      },
    },
  ]);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const p = r.results.get("gear") as Part;
  assert.ok(p.measure().closed);
  assert.match(refLines(p).join("\n"), /root round 0\.0002 m on 48 edges/);
  assert.ok(p.names().some((n) => n.startsWith("gear:fillet")));
  const bad = await build([
    coil,
    {
      id: "gear",
      kind: "teeth",
      inputs: ["coil"],
      params: { on: "coil:round", count: 24, depth: 0.001, profile: "round" },
    },
  ]);
  assert.ok(bad.error);
  assert.match(bad.error!.message, /profile "round" is not a tooth profile/);
});

const plate = {
  id: "plate",
  kind: "profile",
  params: {
    outline: {
      start: [0, 0],
      segments: [{ to: [0.1, 0] }, { to: [0.1, 0.05] }, { to: [0, 0.05] }],
      close: true,
    },
    plane: "left",
    width: 0.02,
  },
};
const tex = (cell: string, extra: Record<string, unknown> = {}) => ({
  id: "tex",
  kind: "texture_cut",
  inputs: ["plate"],
  params: {
    face: "plate:side_left",
    outline: { rect: [0.04, 0.02] },
    cell,
    pitch: 0.003,
    depth: 0.0003,
    ...extra,
  },
});

/** The cells' floors as (u, v) on the side: world -z is u, world y is v (left plane). */
function cellFloors(p: Part) {
  return p
    .faces({})
    .items.filter((f) => /^tex\.\d+:floor/.test(f.name))
    .map((f) => ({ name: f.name, u: -f.centre[2], v: f.centre[1] }));
}

test("diamond cells are diamonds in staggered rows; the margin holds on every side", async () => {
  const r = await build([plate, tex("diamond", { margin: 0.002 })]);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const p = r.results.get("tex") as Part;
  const cells = cellFloors(p);
  assert.ok(cells.length > 20, `${cells.length} cells`);
  // a diamond: its floor's box is wider along u than a square of the same area would be, and
  // its corners lie on the box's middles (four edges, none along u or v)
  const one = p
    .faces({})
    .items.filter((f) =>
      f.name.startsWith(`${cells[0].name.split(":")[0]}:wall`),
    );
  assert.equal(one.length, 4);
  for (const w of one) {
    const n = w.normal;
    // a wall of a diamond faces diagonally in the side's plane: both its u and v parts show
    assert.ok(
      Math.abs(n[2]) > 0.3 && Math.abs(n[1]) > 0.3,
      `${w.name} normal ${n}`,
    );
  }
  // staggered: rows alternate their u offset by half the pitch
  const rows = new Map<number, number[]>();
  for (const c of cells) {
    const k = Math.round(c.v * 1e5);
    rows.set(k, [...(rows.get(k) ?? []), c.u]);
  }
  const vs = [...rows.keys()].sort((a, b) => a - b);
  assert.ok(vs.length >= 3);
  const minU = (k: number) => Math.min(...rows.get(k)!);
  assert.ok(Math.abs(Math.abs(minU(vs[1]) - minU(vs[0])) - 0.0015) < 2e-4);
  // the margin on every side: the cells' reach from the outline's centre (0.05, 0.025) m
  const reach = 0.003 * 0.42;
  const us = cells.map((c) => c.u);
  const vv = cells.map((c) => c.v);
  const gap = {
    left: Math.min(...us) - reach - (0.05 - 0.02),
    right: 0.05 + 0.02 - (Math.max(...us) + reach),
    bottom: Math.min(...vv) - 0.003 * 0.3 - (0.025 - 0.01),
    top: 0.025 + 0.01 - (Math.max(...vv) + 0.003 * 0.3),
  };
  for (const [side, g] of Object.entries(gap))
    assert.ok(g >= 0.002 - 2e-4 && g < 0.002 + 0.003, `${side} gap ${g}`);
  // the two sides of each axis are within one pitch of each other
  assert.ok(Math.abs(gap.left - gap.right) < 0.0016, JSON.stringify(gap));
  assert.ok(Math.abs(gap.top - gap.bottom) < 0.0016, JSON.stringify(gap));
  assert.match(refLines(p).join("\n"), /cells cut as geometry/);
});

for (const cell of ["hex", "stipple", "bars"] as const)
  test(`${cell} cells are cut inside the outline, the dropped ones counted`, async () => {
    const r = await build([
      plate,
      tex(cell, { outline: { rounded: [0.04, 0.02, 0.008] } }),
    ]);
    assert.equal(r.error, undefined, r.error?.message ?? "");
    const p = r.results.get("tex") as Part;
    assert.ok(p.measure().closed);
    assert.ok(cellFloors(p).length > 5);
    assert.match(
      refLines(p).join("\n"),
      /\d+ (hex|stipple|bars) cells cut as geometry .*\d+ dropped at the outline/,
    );
  });

test("a feature on a textured face afterwards is refused with advice that works", async () => {
  const r = await build([
    plate,
    tex("diamond"),
    {
      id: "boss",
      kind: "boss",
      inputs: ["tex"],
      params: {
        face: "plate:side_left",
        outline: { circle: 0.006 },
        height: 0.001,
      },
    },
  ]);
  assert.ok(r.error);
  assert.match(r.error!.message, /texture/);
  assert.match(r.error!.message, /before "tex"|moveOp/);
});
