// Sections: drawing, naming and refusals (no library needed).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolveSection,
  planeFrame,
  to3,
} from "../../../src/core3d/kernel/exact/section.ts";
import type { Prim } from "../../../src/core3d/kernel/exact/section.ts";
import { KernelError } from "../../../src/core3d/kernel/exact/errors.ts";

const names = (l: Prim[]) => l.map((p) => p.name);
const refused = (fn: () => unknown, code: string, re?: RegExp) => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof KernelError, String(e));
    assert.equal(e.code, code, e.message);
    if (re) assert.match(e.message, re);
    return e;
  }
  assert.fail(`expected ${code}`);
};

const square = (s = 0.1) => ({
  start: [0, 0] as [number, number],
  segments: [
    { to: [s, 0] as [number, number], name: "bottom" },
    { to: [s, s] as [number, number], name: "right" },
    { to: [0, s] as [number, number] },
    { to: [0, 0] as [number, number] },
  ],
});

test("segments are named as given or by their number", () => {
  const r = resolveSection(square());
  assert.deepEqual(names(r.loops[0]), ["bottom", "right", "2", "3"]);
});

test("plane names follow the axis convention", () => {
  // front is XY seen from +Z, left is ZY seen from +X, top is XZ seen from +Y; y = normal x xDir
  assert.deepEqual(to3(planeFrame("front"), [1, 2]), [1, 2, 0]);
  const l = to3(planeFrame("left"), [1, 2]);
  assert.deepEqual(
    l.map((v) => v + 0),
    [0, 2, -1],
  );
  const t = to3(planeFrame("top", 0.5), [1, 2]);
  assert.deepEqual(
    t.map((v) => v + 0),
    [1, 0.5, -2],
  );
});

test("arcs: through a point, by radius, tangent", () => {
  const r = resolveSection({
    start: [0, 0],
    segments: [
      { to: [0.1, 0] },
      { to: [0.1, 0.1], radius: 0.05, name: "bulge" },
      // after the half circle the path heads -X; a tangent arc down to the left
      { to: [0.02, 0.06], tangent: true, name: "tan" },
      { to: [0, 0], through: [-0.005, 0.03], name: "back" },
    ],
  });
  const [, bulge, tan, back] = r.loops[0];
  assert.equal(bulge.kind, "arc");
  if (bulge.kind === "arc") assert.ok(Math.abs(bulge.r - 0.05) < 1e-12);
  assert.equal(tan.kind, "arc");
  assert.equal(back.kind, "arc");
  if (back.kind === "arc") assert.deepEqual(back.m, [-0.005, 0.03]);
  // a tangent arc whose end lies straight ahead is a line
  const s = resolveSection({
    start: [0, 0],
    segments: [
      { to: [0.1, 0] },
      { to: [0.2, 0], tangent: true },
      { to: [0, 0.1] },
      { to: [0, 0] },
    ],
  });
  assert.equal(s.loops[0][1].kind, "line");
});

test("corner fillet and chamfer add named segments", () => {
  const r = resolveSection({
    ...square(),
    corners: [
      { at: "bottom", fillet: 0.01 },
      { at: "right", chamfer: 0.02 },
    ],
  });
  assert.deepEqual(names(r.loops[0]), [
    "bottom",
    "bottom.fillet",
    "right",
    "right.chamfer",
    "2",
    "3",
  ]);
  const f = r.loops[0][1];
  assert.equal(f.kind, "arc");
  if (f.kind === "arc") assert.ok(Math.abs(f.r - 0.01) < 1e-12);
});

test("a corner too large names the corner and the size that fits", () => {
  refused(
    () =>
      resolveSection({
        ...square(0.01),
        corners: [{ at: "bottom", chamfer: 0.02 }],
      }),
    "section.corner",
    /too large.*\(0\.01, 0\) m.*chamfer: 0\.00999/,
  );
});

test("offset outward and inward moves every segment and keeps names", () => {
  const out = resolveSection({ ...square(), offset: 0.01 });
  const p = out.loops[0][0];
  assert.equal(p.kind, "line");
  if (p.kind === "line") {
    assert.ok(
      Math.abs(p.a[0] + 0.01) < 1e-12 && Math.abs(p.a[1] + 0.01) < 1e-12,
    );
    assert.ok(Math.abs(p.b[0] - 0.11) < 1e-12);
  }
  assert.deepEqual(names(out.loops[0]), ["bottom", "right", "2", "3"]);
  const inw = resolveSection({
    ...square(),
    offset: -0.01,
    corners: [{ at: "bottom", fillet: 0.02 }],
  });
  const arc = inw.loops[0][1];
  if (arc.kind === "arc") assert.ok(Math.abs(arc.r - 0.01) < 1e-9);
  refused(
    () => resolveSection({ ...square(), offset: -0.06 }),
    "section.offset",
    /vanishes/,
  );
});

test("a mirrored half closes over its axis", () => {
  const r = resolveSection({
    start: [0, 0],
    segments: [
      { to: [0.05, 0], name: "base" },
      { to: [0.03, 0.08], name: "flank" },
      { to: [0, 0.08], name: "top" },
    ],
    mirror: "y",
  });
  assert.deepEqual(names(r.loops[0]), [
    "base",
    "flank",
    "top",
    "top.m",
    "flank.m",
    "base.m",
  ]);
  const last = r.loops[0][5];
  if (last.kind === "line")
    assert.deepEqual(
      last.b.map((v) => v + 0),
      [0, 0],
    );
});

test("holes are named and must lie inside", () => {
  const r = resolveSection({
    ...square(),
    holes: [
      { circle: { center: [0.05, 0.05], radius: 0.01 } },
      {
        start: [0.02, 0.02],
        segments: [
          { to: [0.03, 0.02] },
          { to: [0.03, 0.03] },
          { to: [0.02, 0.02] },
        ],
      },
    ],
  });
  assert.deepEqual(names(r.loops[1]), ["hole0"]);
  assert.deepEqual(names(r.loops[2]), ["hole1.0", "hole1.1", "hole1.2"]);
  refused(
    () =>
      resolveSection({
        ...square(),
        holes: [{ circle: { center: [0.5, 0.5], radius: 0.01 } }],
      }),
    "section.hole",
  );
});

test("an open section names the last segment and the gap in metres", () => {
  const e = refused(
    () =>
      resolveSection({
        start: [0, 0],
        segments: [
          { to: [0.1, 0] },
          { to: [0.1, 0.1], name: "up" },
          { to: [0, 0.1], name: "back" },
          { to: [0, 0.003], name: "down" },
        ],
      }),
    "section.open",
    /gap of 0\.003 m.*"down"/,
  );
  assert.match(e.retry, /close: true/);
  // close: true adds the missing segment
  const r = resolveSection({
    start: [0, 0],
    segments: [{ to: [0.1, 0] }, { to: [0.1, 0.1] }, { to: [0, 0.1] }],
    close: true,
  });
  assert.equal(r.loops[0].at(-1)!.name, "close");
});

test("a crossing section names both segments and the point", () => {
  refused(
    () =>
      resolveSection({
        start: [0, 0],
        segments: [
          { to: [0.1, 0.1], name: "a" },
          { to: [0.1, 0], name: "b" },
          { to: [0, 0.1], name: "c" },
          { to: [0, 0], name: "d" },
        ],
      }),
    "section.crossing",
    /"a" crosses segment "c".*\(0\.05, 0\.05\) m/,
  );
});

test("a zero-length segment is refused by name", () => {
  refused(
    () =>
      resolveSection({
        start: [0, 0],
        segments: [
          { to: [0.1, 0] },
          { to: [0.1, 0], name: "dup" },
          { to: [0, 0.1] },
          { to: [0, 0] },
        ],
      }),
    "section.zero",
    /"dup"/,
  );
});

test("a traced outline is simplified to its smallest feature: tiny hooks and steps go, the form stays", () => {
  // a 0.1 m square traced with a 0.4 mm hook on the bottom edge and a near-collinear wobble on the right
  const traced = {
    start: [0, 0] as [number, number],
    segments: [
      { to: [0.05, 0] as [number, number], name: "bottom" },
      { to: [0.05, -0.0004] as [number, number] },
      { to: [0.0503, -0.0004] as [number, number] },
      { to: [0.0503, 0] as [number, number] },
      { to: [0.1, 0] as [number, number] },
      { to: [0.10002, 0.05] as [number, number], name: "right" },
      { to: [0.1, 0.1] as [number, number] },
      { to: [0, 0.1] as [number, number], name: "top" },
      { to: [0, 0] as [number, number], name: "left" },
    ],
  };
  assert.equal(resolveSection(traced).loops[0].length, 9);
  const r = resolveSection({ ...traced, simplify: 0.002 });
  assert.equal(r.loops[0].length, 4, names(r.loops[0]).join(","));
  assert.ok(
    names(r.loops[0]).includes("top") && names(r.loops[0]).includes("left"),
  );
  // no point moved more than the stated size from the traced outline
  for (const p of r.loops[0])
    if (p.kind === "line")
      assert.ok(
        Math.abs(p.a[1]) < 0.002 ||
          Math.abs(p.a[1] - 0.1) < 0.002 ||
          p.a[1] > 0.04,
      );
  // features larger than the size are kept
  assert.equal(
    resolveSection({ ...traced, simplify: 0.0001 }).loops[0].length,
    8,
  );
  refused(
    () => resolveSection({ ...traced, simplify: 0.2 }),
    "section.simplify",
    /0\.2 m/,
  );
});
