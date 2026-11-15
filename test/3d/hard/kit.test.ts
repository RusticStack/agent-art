// The hardware kit on a generated plate: fasteners in counterbores, on bosses and in a window,
// a bracket of lobes with a border, knuckles and a pin, a pin through two faces, a clip over a
// bar, a ribbed button in its recess, a toothed ring. Each item is a separate closed body of few
// faces; a seat that does not fit is refused with numbers; check mode agrees with the build.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { kitMaterials } from "../../../src/core3d/hard/kit.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();

type Step = { id: string; kind: string; inputs?: string[]; params: object };
const docOf = (steps: Step[]) =>
  addOps(
    createDoc({ name: "t", solids: [{ name: "w", kind: "exact" }] }).doc,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (s.kind === "profile" ? "form" : "features") as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;
const build = (steps: Step[]) =>
  new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(docOf(steps));

// a plate 120 x 60 mm, 10 mm thick, its faces side_left (x = -5 mm) and side_right (x = +5 mm)
const PLATE: Step = {
  id: "plate",
  kind: "profile",
  params: {
    plane: "left",
    outline: {
      start: [-0.06, 0],
      segments: [
        { to: [0.06, 0], name: "low" },
        { to: [0.06, 0.06], name: "back" },
        { to: [-0.06, 0.06], name: "top" },
      ],
      close: true,
    },
    width: 0.01,
  },
};

const F = (id: string, params: object, input = "plate"): Step => ({
  id,
  kind: "fastener",
  inputs: [input],
  params: {
    face: `${input === "plate" ? "plate" : input}:side_left`,
    ...params,
  },
});
const lines = (r: Awaited<ReturnType<typeof build>>, id: string) =>
  refLines(r.results.get(id) as Part).join("\n");

test("fasteners: socket heads in counterbores, separate closed bodies, places in mm", async () => {
  const r = await build([
    PLATE,
    F("bolts", {
      kind: "socket",
      d: 0.005,
      head_h: 0.003,
      washer: { d: 0.008, h: 0.0006 },
      seat: "counterbore",
      at: {
        type: "row",
        from: [0.005, 0.03, -0.04],
        to: [0.005, 0.03, 0.04],
        count: 3,
      },
    }),
  ]);
  assert.ok(r.ok, r.error?.message ?? "");
  const g = r.results.get("bolts") as Part;
  const bodies = g.bodies();
  assert.equal(bodies.length, 4, lines(r, "bolts"));
  for (const b of bodies) assert.ok(b.measure().closed, b.names()[0]);
  const head = bodies.find((b) =>
    b.names().some((n) => n.startsWith("bolts.1:")),
  )!;
  const m = head.measure();
  assert.ok(m.faces <= 48, `${m.faces} faces`);
  assert.ok(
    head.names().some((n) => /^bolts\.1:socket_floor/.test(n)),
    head.names().join(" "),
  );
  // the seat is cut into the plate: its floor 1.8 mm under the face
  const plate = bodies.find((b) =>
    b.names().some((n) => n.startsWith("plate:")),
  )!;
  const floor = plate
    .faces({})
    .items.find((q) => q.base === "bolts_seat.1:floor")!;
  assert.ok(
    Math.abs(floor.point[0] - (0.005 - 0.0018)) < 1e-6,
    String(floor.point),
  );
  const box = head.box();
  assert.ok(
    Math.abs(box.min[0] - (0.005 - 0.0018)) < 1e-6 &&
      Math.abs(box.max[0] - (0.005 - 0.0018 + 0.0036)) < 1e-6,
    JSON.stringify(box),
  );
  const l = lines(r, "bolts");
  assert.match(l, /places \(mm.*1 \(5\.0, 30\.0, 0\.0\)/);
  for (const b of bodies) b.dispose();
  // materials: the heads steel, the plate's seat not the kit's
  const mats = kitMaterials(
    [{ id: "bolts", kind: "fastener", params: {} }],
    g.names(),
  );
  assert.equal(mats["bolts.1:head_top"], "steel");
  assert.equal(mats["bolts_seat.1:floor"], undefined);
});

test("fasteners: hex on bosses, slot flush, a plug in a window", async () => {
  for (const [kind, seat] of [
    ["hex", "boss"],
    ["slot", "flush"],
    ["plug", { window: [0.009, 0.009], depth: 0.002 }],
  ] as const) {
    const r = await build([
      PLATE,
      F("f", { kind, d: 0.005, head_h: 0.0025, seat, at: [0.005, 0.03, 0.01] }),
    ]);
    assert.ok(r.ok, `${kind}: ${r.error?.message}`);
    const bodies = (r.results.get("f") as Part).bodies();
    assert.equal(bodies.length, 2, kind);
    const head = bodies[1]!;
    assert.ok(head.measure().closed, kind);
    const top = head.box().max[0];
    const want =
      seat === "boss"
        ? 0.005 + 0.001 + 0.0025
        : seat === "flush"
          ? 0.005
          : 0.005 - 0.002 + 0.0025;
    assert.ok(Math.abs(top - want) < 1e-6, `${kind} top at ${top}`);
    for (const b of bodies) b.dispose();
  }
});

test("fasteners: a seat that does not fit, a washer under the head, refused with numbers", async () => {
  const off = await build([
    PLATE,
    F("f", { d: 0.005, head_h: 0.003, at: [0.005, 0.058, 0] }),
  ]);
  assert.equal(off.ok, false);
  assert.match(
    off.error!.message,
    /fastener "f": its seat \(a counterbore [\d.]+ mm across, [\d.]+ mm deep.*\) does not fit/,
  );
  assert.match(off.error!.message, /mm/);
  const w = await build([
    PLATE,
    F("f", {
      kind: "hex",
      d: 0.005,
      head_h: 0.003,
      washer: { d: 0.0055, h: 0.0005 },
      at: [0.005, 0.03, 0],
    }),
  ]);
  assert.equal(w.ok, false);
  assert.match(
    w.error!.message,
    /washer \(5\.5 mm across\) is not wider than the head \(5\.8 mm across its corners\)/,
  );
});

test("bracket: lobes in a hull with a border, a fastener per lobe, a knuckle with its pin", async () => {
  const r = await build([
    PLATE,
    {
      id: "br",
      kind: "bracket",
      inputs: ["plate"],
      params: {
        face: "plate:side_left",
        lobes: [
          {
            at: [0.005, 0.02, -0.02],
            r: 0.006,
            fastener: { kind: "hex", d: 0.004, head_h: 0.002 },
          },
          {
            at: [0.005, 0.04, 0.02],
            r: 0.005,
            fastener: { d: 0.004, head_h: 0.002 },
          },
          { at: [0.005, 0.02, 0.02], r: 0.004 },
        ],
        thickness: 0.003,
        border: { width: 0.001, drop: 0.001 },
        knuckles: [
          {
            at: [0.008, 0.046, 0.02],
            axis: [0, 0, 1],
            d: 0.006,
            length: 0.008,
            pin: { d: 0.003 },
          },
        ],
      },
    },
  ]);
  assert.ok(r.ok, r.error?.message ?? "");
  const bodies = (r.results.get("br") as Part).bodies();
  // plate, bracket, two fasteners, one pin
  assert.equal(bodies.length, 5, lines(r, "br"));
  for (const b of bodies) assert.ok(b.measure().closed, b.names()[0]);
  const br = bodies.find((b) =>
    b.names().some((n) => n.startsWith("br:plate_top")),
  )!;
  assert.ok(
    br.names().some((n) => n.startsWith("br:border")),
    br.names().join(" "),
  );
  assert.ok(br.measure().faces < 120, `${br.measure().faces} faces`);
  assert.match(
    lines(r, "br"),
    /3 lobe\(s\) joined by their hull, a chamfer border 1\.0 mm wide falling 1\.0 mm, 1 knuckle/,
  );
  for (const b of bodies) b.dispose();
  const thin = await build([
    PLATE,
    {
      id: "br",
      kind: "bracket",
      inputs: ["plate"],
      params: {
        face: "plate:side_left",
        lobes: [{ at: [0.005, 0.03, 0], r: 0.002 }],
        thickness: 0.003,
        border: { width: 0.002, drop: 0.001 },
      },
    },
  ]);
  assert.equal(thin.ok, false);
  assert.match(
    thin.error!.message,
    /border \(2\.0 mm wide\) takes the smallest lobe \(2\.0 mm radius\)/,
  );
});

test("pin through two faces, clip over a bar, ribbed button, toothed ring", async () => {
  const r = await build([
    PLATE,
    {
      id: "p",
      kind: "pin",
      inputs: ["plate"],
      params: {
        faces: ["plate:side_left", "plate:side_right"],
        at: [0.005, 0.03, 0.05],
        d: 0.003,
        ends: "clips",
      },
    },
    {
      id: "c",
      kind: "clip",
      inputs: ["p"],
      params: {
        face: "plate:side_left",
        at: [0.005, 0.01, 0],
        along: [0, 0, 1],
        r: 0.002,
        width: 0.004,
        thickness: 0.0008,
      },
    },
    {
      id: "b",
      kind: "button",
      inputs: ["c"],
      params: {
        face: "plate:side_left",
        at: [0.005, 0.045, -0.03],
        size: [0.008, 0.005],
        depth: 0.0015,
        height: 0.0008,
        ribs: 3,
      },
    },
    {
      id: "t",
      kind: "toothed_ring",
      params: {
        d: 0.03,
        width: 0.006,
        teeth: 24,
        tooth_h: 0.0015,
        slant: 20,
        axis: [
          [0, 0.1, 0],
          [0, 0.1, 1],
        ],
      },
    },
  ]);
  assert.ok(r.ok, r.error?.message ?? "");
  const bodies = (r.results.get("b") as Part).bodies();
  assert.equal(bodies.length, 4, lines(r, "b"));
  for (const b of bodies) assert.ok(b.measure().closed, b.names()[0]);
  const pin = bodies.find((b) => b.names().some((n) => n.startsWith("p:")))!;
  const pb = pin.box();
  assert.ok(pb.min[0] < -0.005 && pb.max[0] > 0.005, JSON.stringify(pb));
  const ring = r.results.get("t") as Part;
  const rm = ring.measure();
  assert.ok(rm.closed && rm.solids === 1, JSON.stringify(rm));
  assert.ok(
    ring.faces({}).items.filter((q) => q.base === "t:tooth_top").length >= 24,
  );
  for (const b of bodies) b.dispose();
});

test("check mode and the build agree on kit statements, refusals in plain numbers", async () => {
  const steps: Step[] = [
    PLATE,
    F("ok", {
      kind: "hex",
      d: 0.005,
      head_h: 0.0025,
      seat: "boss",
      at: [0.005, 0.03, -0.02],
    }),
    F("off", { d: 0.005, head_h: 0.003, at: [0.005, 0.058, 0.03] }, "ok"),
    {
      id: "br",
      kind: "bracket",
      inputs: ["ok"],
      params: {
        face: "plate:side_left",
        lobes: [
          {
            at: [0.005, 0.03, 0.03],
            r: 0.005,
            fastener: { d: 0.004, head_h: 0.002 },
          },
        ],
        thickness: 0.002,
      },
    },
  ];
  const b = new HardBuilder(cad);
  const c = await b.build(docOf(steps), { check: true });
  const r = await b.build(docOf(steps));
  const ids = (x: typeof r) =>
    x.refusals
      .filter((q) => q.class !== "caution")
      .map((q) => `${q.id}: ${q.cause}`)
      .sort();
  assert.deepEqual(
    ids(c),
    ids(r),
    [...buildReply(c), "---", ...buildReply(r)].join(" | "),
  );
  assert.deepEqual(
    r.refusals.filter((q) => q.class !== "caution").map((q) => q.id),
    ["off"],
  );
  assert.match(ids(r)[0]!, /mm/);
  for (const id of ["ok", "br"])
    assert.deepEqual(
      refLines(c.results.get(id) as Part),
      refLines(r.results.get(id) as Part),
      id,
    );
  b.dispose();
});
