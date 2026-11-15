// Hard-surface forms: body from sections, bar along a path, stacked housings, union, mirror;
// refusals that say what to change; a patch through the document equals a fresh build.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import type { Vec3 } from "../../../src/core3d/backends/cad.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { exactEvaluator } from "../../../src/core3d/kernel/exact/evaluator.ts";
import {
  addOps,
  createDoc,
  patchOps,
  Rebuilder,
} from "../../../src/core3d/doc/index.ts";
import type {
  AssetDoc,
  JsonObject,
  Operation,
} from "../../../src/core3d/doc/index.ts";
import { formKinds, formLine } from "../../../src/core3d/hard/forms.ts";

const cad = await loadCad();
const kinds = formKinds(cad);

const op = (
  id: string,
  kind: string,
  params: unknown,
  inputs: string[] = [],
): Operation => ({
  id,
  kind,
  solid: "s",
  stage: "form",
  params: params as JsonObject,
  inputs,
  names: [],
});

type K = keyof typeof kinds;
function run(
  kind: K,
  id: string,
  params: unknown,
  inputs: { ref: string; value: Part }[] = [],
): Part {
  return kinds[kind]({
    op: op(
      id,
      kind,
      params,
      inputs.map((i) => i.ref),
    ),
    params: params as JsonObject,
    inputs,
  }).value;
}

const throwsWith = (fn: () => unknown, ...parts: RegExp[]) => {
  let msg = "";
  try {
    fn();
  } catch (e) {
    msg = (e as Error).message;
  }
  assert.ok(msg, "expected a refusal");
  for (const p of parts) assert.match(msg, p);
  return msg;
};

const closedOne = (p: Part) => {
  const m = p.measure();
  assert.ok(m.closed, "closed");
  assert.equal(m.solids, 1);
  assert.equal(p.unnamedCount, 0);
  return m;
};

const near = (a: number, b: number, tol = 1e-6) =>
  assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test("body: a rectangle into a circle, straight spans, faces named by span and side", () => {
  const p = run("body", "shroud", {
    along: "z",
    stations: [
      { at: 0, name: "rear", section: { rect: [0.04, 0.03] } },
      {
        at: 0.1,
        name: "mid",
        section: { rect: [0.03, 0.03], corner: { fillet: 0.005 } },
      },
      {
        at: 0.2,
        name: "muzzle",
        section: { circle: { center: [0, 0.002], radius: 0.01 } },
      },
    ],
  });
  const m = closedOne(p);
  near(m.bounds.size[2], 0.2, 5e-4);
  near(m.bounds.size[0], 0.04, 5e-4);
  const names = new Set(p.names());
  for (const n of [
    "shroud:start",
    "shroud:end",
    "shroud:rear-mid.top",
    "shroud:mid-muzzle.top",
  ])
    assert.ok(names.has(n), `missing ${n}: ${[...names].join(" ")}`);
  assert.ok(![...names].some((n) => n.includes("inner")), "no inner caps");
  assert.match(
    formLine("shroud", p),
    /^shroud: 0\.04 x 0\.03 x 0\.2 m, closed, \d+ named faces$/,
  );
  p.dispose();
});

test("body: along a spine, and smooth through equal sections", () => {
  const p = run("body", "arm", {
    along: {
      spine: [
        [0, 0, 0],
        [0, 0, 0.1],
        [0, 0.06, 0.16],
      ],
    },
    stations: [
      { at: 0, section: { rect: [0.02, 0.02] } },
      { at: 0.1, section: { rect: [0.02, 0.016] } },
      { at: 0.1 + Math.hypot(0.06, 0.06), section: { rect: [0.016, 0.012] } },
    ],
  });
  const m = closedOne(p);
  near(m.bounds.max[1], 0.06 + 0.006 * Math.SQRT1_2, 0.002);
  assert.ok(p.names().includes("arm:s1-s2.top"));
  p.dispose();
  const s = run("body", "pod", {
    along: "x",
    smooth: true,
    stations: [
      { at: 0, section: { rect: [0.02, 0.02] } },
      { at: 0.05, section: { rect: [0.04, 0.03] } },
      { at: 0.1, section: { rect: [0.02, 0.02] } },
    ],
  });
  closedOne(s);
  assert.ok(s.names().includes("pod:top"));
  s.dispose();
});

test("body: refusals name the station and what to change", () => {
  throwsWith(
    () =>
      run("body", "b", {
        along: "z",
        stations: [{ at: 0, section: { rect: [0.01, 0.01] } }],
      }),
    /at least two stations/,
  );
  throwsWith(
    () =>
      run("body", "b", {
        along: "z",
        stations: [
          { at: 0.1, name: "a", section: { rect: [0.01, 0.01] } },
          { at: 0.05, name: "b", section: { rect: [0.01, 0.01] } },
        ],
      }),
    /"b" at 0\.05 m does not come after "a"/,
    /Fix: list stations in increasing order/,
  );
  throwsWith(
    () =>
      run("body", "b", {
        along: "z",
        stations: [
          {
            at: 0,
            section: {
              start: [0, 0],
              segments: [
                { to: [0.01, 0.01] },
                { to: [0.01, 0] },
                { to: [0, 0.01] },
              ],
              close: true,
            },
          },
          { at: 0.05, section: { rect: [0.01, 0.01] } },
        ],
      }),
    /station "s0"/,
    /cross/i,
  );
  throwsWith(
    () =>
      run("body", "b", {
        along: "z",
        stations: [
          { at: 0, section: { rect: [0.01, 0.01], corner: { fillet: 0.006 } } },
          { at: 0.05, section: { rect: [0.01, 0.01] } },
        ],
      }),
    /below 0\.0049/,
  );
});

const PATH: Vec3[] = [
  [0, 0, 0],
  [0, 0, 0.2],
  [0, 0.12, 0.3],
];

test("bar: a drawn section along a polyline with a bend radius; faces by side and piece", () => {
  const p = run("bar", "rail", {
    section: { rect: [0.02, 0.022], corner: { chamfer: 0.003 } },
    path: { points: PATH, radius: 0.04 },
  });
  const m = closedOne(p);
  near(m.bounds.size[0], 0.02, 2e-4);
  const names = new Set(p.names());
  for (const n of [
    "rail:top.leg0",
    "rail:top.bend1",
    "rail:top.leg1",
    "rail:start",
    "rail:end",
  ])
    assert.ok(names.has(n), `missing ${n}: ${[...names].join(" ")}`);
  p.dispose();
});

test("bar: a bend too tight or too large is refused with the size that works", () => {
  const tight = throwsWith(
    () =>
      run("bar", "rail", {
        section: { rect: [0.02, 0.022] },
        path: { points: PATH, radius: 0.008 },
      }),
    /too tight/,
    /at least 0\.01155 m/,
    /at most 0\.01524 m high/,
  );
  assert.match(tight, /point 1/);
  throwsWith(
    () =>
      run("bar", "rail", {
        section: { rect: [0.02, 0.022] },
        path: { points: PATH, radius: 0.5 },
      }),
    /straight path/,
    /radius of at most 0\.\d+ m at point 1/,
  );
});

const block = (id: string, x0: number, x1: number, y0 = 0, y1 = 0.05) =>
  Part.extrude(cad, {
    id,
    section: {
      plane: "left",
      at: -0.01,
      start: [-x1, y0],
      segments: [
        { to: [-x0, y0], name: "bottom" },
        { to: [-x0, y1], name: "back" },
        { to: [-x1, y1], name: "top" },
        { to: [-x1, y0], name: "front" },
      ],
    },
    distance: 0.02,
  });

test("bar: start flowing into a face of a grip, end into another, joined with a blend", () => {
  // two blocks in z: [0, 0.05] and [0.25, 0.3]; the bar runs between their facing sides
  const g = block("grip", 0, 0.05);
  const b = block("butt", 0.25, 0.3);
  const names = (p: Part) => p.names().filter((n) => n.includes("front"));
  assert.ok(names(g).length);
  const p = run(
    "bar",
    "frame",
    {
      section: { rect: [0.012, 0.012] },
      path: {
        points: [
          [0, 0.02, 0.05],
          [0, 0.02, 0.15],
          [0, 0.03, 0.25],
        ],
        radius: 0.05,
      },
      start: { into: "grip:side.front", blend: 0.002 },
      end: { into: "butt:side.back" },
    },
    [
      { ref: "grip", value: g },
      { ref: "butt", value: b },
    ],
  );
  const m = closedOne(p);
  near(m.bounds.size[2], 0.3, 2e-4);
  assert.ok(p.names().some((n) => n.startsWith("frame:fillet[")));
  assert.match(formLine("frame", p), /joins grip, butt$/);
  p.dispose();
  // an end that is far from its face
  throwsWith(
    () =>
      run(
        "bar",
        "frame",
        {
          section: { rect: [0.012, 0.012] },
          path: {
            points: [
              [0, 0.02, 0.1],
              [0, 0.02, 0.2],
            ],
          },
          start: { into: "grip:side.front" },
        },
        [{ ref: "grip", value: g }],
      ),
    /start is 0\.05 m from face "grip:side\.front"/,
  );
  g.dispose();
  b.dispose();
});

const STACK = {
  blocks: [
    {
      name: "base",
      outline: { rect: [0.3, 0.05], centre: [0, 0.025] },
      plane: "left",
      depth: 0.04,
    },
    {
      name: "cover",
      outline: {
        start: [-0.12, 0],
        segments: [
          { to: [0.05, 0], name: "bottom" },
          { to: [0.05, 0.03], name: "rear" },
          { to: [-0.09, 0.03], name: "top" },
          { to: [-0.12, 0], name: "slope" },
        ],
      },
      depth: 0.044,
      seat: "base.top",
    },
    {
      name: "strip",
      on: "cover.top",
      outline: { rect: [0.02, 0.08] },
      offset: [0, 0.01],
      height: 0.004,
    },
  ],
};

test("stack: blocks seated and stood on named faces, one part, names per block", () => {
  const p = run("stack", "recv", STACK);
  const m = closedOne(p);
  near(m.bounds.min[1], 0);
  near(m.bounds.max[1], 0.05 + 0.03 + 0.004 - 0.0001, 1e-6);
  near(m.bounds.size[0], 0.044);
  const names = new Set(p.names().map((n) => n.replace(/#\d+$/, "")));
  for (const n of [
    "recv:base.top",
    "recv:cover.slope",
    "recv:strip.end",
    "recv:base.start",
  ])
    assert.ok(names.has(n), `missing ${n}: ${[...names].join(" ")}`);
  p.dispose();
  throwsWith(
    () =>
      run("stack", "recv", {
        blocks: [
          STACK.blocks[0],
          {
            name: "far",
            outline: { rect: [0.02, 0.02], centre: [0, 0.2] },
            depth: 0.02,
          },
        ],
      }),
    /block "far" does not touch/,
    /seat it on a face/,
  );
  throwsWith(
    () =>
      run("stack", "recv", {
        blocks: [STACK.blocks[0], { ...STACK.blocks[1], seat: "base.roof" }],
      }),
    /names face "base\.roof", which does not exist/,
    /base\.top/,
  );
});

test("union: many parts in one step, names kept by source; a part that does not touch is named", () => {
  const a = block("a", 0, 0.05);
  const b = block("b", 0.1, 0.15);
  const c = block("c", 0.04, 0.11);
  const p = run("union", "all", { union: "all" }, [
    { ref: "a", value: a },
    { ref: "b", value: b },
    { ref: "c", value: c },
  ]);
  closedOne(p);
  for (const n of ["a:", "b:", "c:"])
    assert.ok(p.names().some((x) => x.startsWith(n)));
  assert.match(formLine("all", p), /joins a, b, c$/);
  p.dispose();
  const far = block("far", 0.5, 0.6);
  throwsWith(
    () =>
      run("union", "all", { union: "all" }, [
        { ref: "a", value: a },
        { ref: "far", value: far },
      ]),
    /"far" does not touch the rest/,
  );
  for (const x of [a, b, c, far]) x.dispose();
});

test("mirror: a half body from x = 0 outward, mirrored and joined into one", () => {
  const params = {
    along: "z",
    stations: [
      { at: 0, section: { rect: [0.02, 0.02], centre: [0.0099, 0] } },
      { at: 0.1, section: { rect: [0.03, 0.01], centre: [0.0149, 0.004] } },
    ],
  };
  const half = run("body", "cheek", params);
  const p = run("mirror", "both", {}, [{ ref: "cheek", value: half }]);
  const m = closedOne(p);
  near(m.bounds.min[0], -m.bounds.max[0], 1e-6);
  near(m.bounds.max[0], 0.0299, 2e-4);
  const base = p.names().map((n) => n.replace(/#\d+$/, ""));
  assert.ok(base.includes("cheek:s0-s1.top.m"), base.join(" "));
  assert.ok(base.includes("cheek:s0-s1.top"));
  near(m.volume, 2 * half.measure().volume - 0.0002 * 0.015 * 0.1, 1e-9);
  p.dispose();
  half.dispose();
  const off = run("body", "cheek", {
    along: "z",
    stations: [
      { at: 0, section: { rect: [0.02, 0.02], centre: [0.03, 0] } },
      { at: 0.1, section: { rect: [0.02, 0.02], centre: [0.03, 0] } },
    ],
  });
  throwsWith(
    () => run("mirror", "both", {}, [{ ref: "cheek", value: off }]),
    /do not touch/,
    /x 0\.02 to 0\.04 m/,
  );
  off.dispose();
});

// ---------- through the document: patch equals fresh ----------

function docOf(stations: unknown, radius: number): AssetDoc {
  let d = createDoc({
    name: "frame",
    solids: [{ name: "s", kind: "exact" }],
  }).doc;
  d = addOps(d, [
    {
      id: "grip",
      kind: "body",
      solid: "s",
      stage: "form",
      params: { along: "z", stations } as unknown as JsonObject,
    },
    {
      id: "bar",
      kind: "bar",
      solid: "s",
      stage: "form",
      inputs: ["grip"],
      params: {
        section: { rect: [0.012, 0.012] },
        path: {
          points: [
            [0, 0.0, 0.08],
            [0, 0.0, 0.2],
            [0, 0.1, 0.25],
          ],
          radius,
        },
        start: { into: "grip:end" },
      } as unknown as JsonObject,
    },
  ]).doc;
  return d;
}

const ST1 = [
  { at: 0, section: { rect: [0.03, 0.03] } },
  { at: 0.04, name: "mid", section: { rect: [0.025, 0.03] } },
  { at: 0.08, section: { rect: [0.02, 0.025] } },
];
const ST2 = [
  ST1[0],
  {
    at: 0.04,
    name: "mid",
    section: { rect: [0.03, 0.036], centre: [0, 0.002] },
  },
  ST1[2],
];

const evaluator = (): ConstructorParameters<typeof Rebuilder<Part>>[0] => ({
  kinds: { ...exactEvaluator(cad).kinds, ...kinds } as never,
  release: (p: Part) => {
    p.dispose();
  },
});

test("patch: one station's section and the bar's radius; the rebuilt part equals a fresh build, names stable", async () => {
  const r = new Rebuilder<Part>(evaluator());
  const d1 = docOf(ST1, 0.03);
  const first = await r.rebuild(d1);
  assert.ok(first.ok, String(first.error?.message));
  const names1 = [...new Set(first.results.get("bar")!.names())].sort();
  const d2 = patchOps(d1, [
    { id: "grip", params: { stations: ST2 as unknown as JsonObject[] } },
    {
      id: "bar",
      params: {
        path: {
          points: [
            [0, 0.0, 0.08],
            [0, 0.0, 0.2],
            [0, 0.1, 0.25],
          ],
          radius: 0.045,
        } as unknown as JsonObject,
      },
    },
  ]).doc;
  const patched = await r.rebuild(d2);
  assert.ok(patched.ok, String(patched.error?.message));
  assert.deepEqual(patched.ran, ["grip", "bar"]);
  const fresh = await new Rebuilder<Part>(evaluator()).rebuild(
    docOf(ST2, 0.045),
  );
  assert.ok(fresh.ok);
  const a = patched.results.get("bar")!;
  const b = fresh.results.get("bar")!;
  const ma = a.measure();
  const mb = b.measure();
  near(ma.volume, mb.volume, 1e-12);
  assert.deepEqual(ma.bounds, mb.bounds);
  assert.deepEqual(a.names().slice().sort(), b.names().slice().sort());
  assert.deepEqual([...new Set(a.names())].sort(), names1);
  assert.ok(a.names().includes("grip:s0-mid.top"));
  closedOne(a);
  r.dispose();
});
