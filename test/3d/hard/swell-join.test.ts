// A smooth-swelled frame joins in a chain: where its width holds (before the first station,
// after the last, between stations of the same width) its sides are planes, so a neighbour's
// flat side at that width meets a plane and the across rounds there are rounds between planes.
// The chain: a block on top with the frame's width (sides in line), a block on the grip's
// front, a block flush with a side, one crossing a side where it narrows, through-rods at the
// full width and where it is narrow, a rod ending flush on a side, and a block welded over a
// gap. Swells of 2 to 6 stations. A join whose result is invalid is refused with the two
// parts, the place, and the bad faces and the input faces they lie on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import type { Cad } from "../../../src/core3d/backends/cad.ts";
import {
  buildProfile,
  smoothPieces,
} from "../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../src/core3d/hard/profile.ts";
import { KernelError } from "../../../src/core3d/kernel/exact/errors.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import type { LoopSpec } from "../../../src/core3d/kernel/exact/section.ts";

const cad = await loadCad();

// a bar with a grip below its front, an opening in the stock; sides a little off square and a
// small corner arc, as traced outlines are
const FRAME = {
  start: [0.0016, 0.03],
  segments: [
    { to: [0.2, 0.0312] },
    { to: [0.2, 0] },
    { to: [0.05, 0] },
    { to: [0.04, -0.01], through: [0.04293, -0.00293] },
    { to: [0.042, -0.08] },
    { to: [0.006, -0.08] },
    { to: [0.003, -0.076] },
    { to: [0, 0.0284] },
    { to: [0.0016, 0.03], through: [0.00047, 0.02953] },
  ],
  close: true,
} as LoopSpec;
const OPENING = {
  start: [0.125, 0.008],
  segments: [
    { to: [0.145, 0.008] },
    { to: [0.145, 0.022] },
    { to: [0.125, 0.022] },
  ],
  close: true,
} as LoopSpec;
// full width over the grip and the front, then narrower, then wider
const STATIONS = [
  { at: 0.08, width: 0.03 },
  { at: 0.1, width: 0.03 },
  { at: 0.12, width: 0.018 },
  { at: 0.15, width: 0.018 },
  { at: 0.17, width: 0.026 },
  { at: 0.19, width: 0.026 },
];

const frame = (n: number, c: Cad = cad) =>
  buildProfile(c, "frame", {
    outline: FRAME,
    plane: "left",
    width: 0.03,
    across: { round: 0.004 },
    swell: STATIONS.slice(0, n),
    holes: [OPENING],
  } as ProfileSpec);

/** A box x0..x1 across, u0..u1 along the bar (world z = -u), y0..y1 up. */
const box = (
  id: string,
  x: [number, number],
  u: [number, number],
  y: [number, number],
  c: Cad = cad,
) =>
  Part.extrude(c, {
    id,
    section: {
      start: [x[0], u[0]],
      segments: [
        { to: [x[1], u[0]] },
        { to: [x[1], u[1]] },
        { to: [x[0], u[1]] },
      ],
      close: true,
      plane: "top",
      at: y[0],
    } as never,
    distance: y[1] - y[0],
  });
/** A rod across the bar at (u, v), radius r, from x0 to x1. */
const rod = (
  id: string,
  u: number,
  v: number,
  r: number,
  x: [number, number],
) =>
  Part.extrude(cad, {
    id,
    section: { circle: { center: [u, v], radius: r }, plane: "left", at: x[0] },
    distance: x[1] - x[0],
  });

test("smoothPieces: a line where the width holds, one curve where it changes", () => {
  const half = STATIONS.map((s) => ({ at: s.at, v: s.width / 2 }));
  const p = smoothPieces(half, 0, 0.2);
  // held: 0..0.1, 0.12..0.15, 0.17..0.2; changing: 0.1..0.12, 0.15..0.17
  assert.deepEqual(
    p.map((x) => (x.knots ? "curve" : "line")),
    ["line", "curve", "line", "curve", "line"],
  );
  const ends = p.map((x) => [x.poles[0][0], x.poles[x.poles.length - 1][0]]);
  assert.deepEqual(ends, [
    [0, 0.1],
    [0.1, 0.12],
    [0.12, 0.15],
    [0.15, 0.17],
    [0.17, 0.2],
  ]);
  // the pieces meet: each starts where the last ended
  for (let i = 1; i < p.length; i++)
    assert.deepEqual(p[i].poles[0], p[i - 1].poles[p[i - 1].poles.length - 1]);
});

for (const n of [2, 3, 4, 5, 6]) {
  test(`swelled frame of ${n} stations: held widths are planes, the chain joins valid`, () => {
    const body = frame(n);
    assert.ok(body.measure().closed, "frame closed");
    // each held run of a swelled side lies on plane pieces only: no curved piece reaches into it
    const st = STATIONS.slice(0, n);
    const runs: [number, number][] = [[0, st[0].at]];
    st.forEach((s, i) => {
      if (i + 1 < st.length && s.width === st[i + 1].width)
        runs.push([s.at, st[i + 1].at]);
    });
    runs.push([st[st.length - 1].at, 0.2]);
    for (const side of ["frame:side_left", "frame:side_right"]) {
      const pieces = body.faces({}).items.filter((f) => f.base === side);
      assert.ok(pieces.length >= 1, side);
      for (const f of pieces) {
        if (f.surface === "PLANE") continue;
        const b = body.bounds(f.name);
        const [u0, u1] = [-b.max[2], -b.min[2]];
        for (const [a, c] of runs)
          assert.ok(
            u1 <= a + 1e-4 || u0 >= c - 1e-4,
            `${side}: curved piece ${f.name} (${f.surface}, u ${u0.toFixed(3)}..${u1.toFixed(3)}) reaches into the held run ${a}..${c}`,
          );
      }
    }
    const tools: Part[] = [
      box("top_same", [-0.015, 0.015], [0.005, 0.07], [0.0302, 0.05]),
      box("grip_front", [-0.0125, 0.0125], [-0.03, 0.002], [-0.04, -0.01]),
      box("flush_side", [0.005, 0.015], [0.01, 0.03], [-0.05, -0.03]),
      box("cross_side", [0.004, 0.02], [0.105, 0.115], [0.01, 0.02]),
      rod("rod_full", 0.02, -0.06, 0.002, [-0.02, 0.02]),
      rod("rod_narrow", 0.135, 0.026, 0.0015, [-0.02, 0.02]),
      rod("rod_flush", 0.02, -0.04, 0.002, [-0.015, 0.015]),
    ];
    for (const t of tools) {
      body.join(t);
      const m = body.measure();
      assert.ok(m.closed && m.solids === 1, `after ${t.id}`);
      assert.ok(cad.isValid(body.shape), `valid after ${t.id}`);
    }
    // a block over a 1.5 to 2 mm gap in front of the grip, welded as a union welds
    const gap = box(
      "gap_block",
      [-0.01, 0.01],
      [-0.04, 0.0005],
      [-0.06, -0.05],
    );
    const w = gap.weldInto(body, 0.002, 0.0008, "weld");
    assert.ok(w.length >= 1, "a weld face");
    body.join(gap);
    assert.ok(
      body.measure().closed && cad.isValid(body.shape),
      "after the weld",
    );
    body.dispose();
  });
}

test("an invalid join is refused with both parts, the place and the bad face", () => {
  // the library's check is made to fail once after a join, and to name the first face
  let poison = false;
  const fake = new Proxy(cad, {
    get(t, k) {
      const v = (t as unknown as Record<string, unknown>)[k as string];
      if (k === "fuse")
        return (...a: unknown[]) => {
          poison = true;
          return (v as (...x: unknown[]) => unknown).apply(t, a);
        };
      if (k === "isValid")
        return (s: never) =>
          poison ? ((poison = false), false) : t.isValid(s);
      if (k === "invalidParts")
        return (s: never) => ({ faces: t.faces(s).slice(0, 1), edges: [] });
      return typeof v === "function" ? v.bind(t) : v;
    },
  }) as Cad;
  const a = box("base", [0, 0.02], [0, 0.02], [0, 0.01], fake);
  const b = box("lid", [0.005, 0.015], [0.005, 0.015], [0.01, 0.02], fake);
  assert.throws(
    () => a.join(b),
    (e: unknown) => {
      assert.ok(e instanceof KernelError && e.code === "boolean.failed");
      const m = (e as Error).message;
      assert.match(m, /join "lid" on part "base" made an invalid solid/);
      assert.match(m, /tool "lid" spans .* part "base" spans/);
      assert.match(
        m,
        /1 bad face\(s\), 0 bad edge\(s\): bad face \(plane, [\d.]+ mm2\) at \(.*\) m on (base|lid):/,
      );
      return true;
    },
  );
  a.dispose();
  b.dispose();
});
