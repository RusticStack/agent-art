// Blends: closed and valid over a sweep, regions from primitives, hard joins as named lines,
// skins and meshes as fields. Sculpt statements: reports, symmetry kept, refusal on crossing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { buildBlend } from "../../../src/core3d/soft/blend.ts";
import type { BlendPrimitive } from "../../../src/core3d/soft/blend.ts";
import { buildSkin } from "../../../src/core3d/soft/skin.ts";
import { sculpt, sculptAll } from "../../../src/core3d/soft/sculpt.ts";
import { isKernelError } from "../../../src/core3d/kernel/exact/errors.ts";
import { rng } from "../kernel/cases.ts";

const k = await MeshKernel.load();

test("blend sweep: add, subtract and blend radii stay closed and valid", () => {
  const r = rng(11);
  for (let run = 0; run < 10; run++) {
    const v = () => (r() - 0.5) * 0.4;
    const prims: BlendPrimitive[] = [
      {
        kind: "ellipsoid",
        name: "core",
        center: [0, 0, 0],
        radii: [0.3 + 0.1 * r(), 0.15 + 0.05 * r(), 0.25],
      },
      {
        kind: "capsule",
        name: "arm",
        a: [v(), v(), v()],
        b: [v(), v(), v()],
        radius: 0.06 + 0.05 * r(),
        blend: r() * 0.08,
      },
      {
        kind: "box",
        name: "block",
        center: [v(), v(), v()],
        size: [0.2, 0.15, 0.2],
        rounding: 0.03,
        blend: run % 2 ? 0 : 0.05,
      },
      {
        kind: "sphere",
        name: "dent",
        center: [0.3 * r(), 0.15, 0],
        radius: 0.08,
        mode: "subtract",
        blend: 0.02 * r(),
      },
    ];
    const b = buildBlend(k, `b${run}`, { primitives: prims, detail: 0.025 });
    const c = b.mesh.check!;
    assert.equal(
      c.counts.open +
        c.counts.winding +
        c.counts["self-intersection"] +
        c.counts["zero-area"],
      0,
      `run ${run}: ${c.message}`,
    );
    assert.ok(b.mesh.regions.every((x) => x.name.startsWith(`b${run}:`)));
  }
});

test("blend 0 gives a join line between the two primitives; a blend radius gives none", () => {
  const hard = buildBlend(k, "seat", {
    primitives: [
      {
        kind: "box",
        name: "base",
        center: [0, 0, 0],
        size: [0.5, 0.1, 0.5],
        rounding: 0.02,
      },
      {
        kind: "box",
        name: "back",
        center: [0, 0.25, -0.2],
        size: [0.5, 0.5, 0.1],
        rounding: 0.02,
        blend: 0,
      },
    ],
    detail: 0.02,
  });
  assert.ok(hard.mesh.check?.ok, hard.mesh.check?.message ?? "");
  assert.deepEqual(
    hard.lines.map((l) => l.name),
    ["seat:join.back.base"],
  );
  assert.ok(hard.mesh.hardEdges.length > 0);
  const soft = buildBlend(k, "seat", {
    primitives: [
      {
        kind: "box",
        name: "base",
        center: [0, 0, 0],
        size: [0.5, 0.1, 0.5],
        rounding: 0.02,
      },
      {
        kind: "box",
        name: "back",
        center: [0, 0.25, -0.2],
        size: [0.5, 0.5, 0.1],
        rounding: 0.02,
        blend: 0.08,
      },
    ],
    detail: 0.02,
  });
  assert.equal(soft.lines.length, 0);
});

test("a skin and a closed mesh work as fields", () => {
  const fin = buildSkin("fin", {
    spine: { start: [0, 0.05, 0.1] },
    sections: [
      { at: 0, w: 0.04, h: 0.3 },
      { at: 0.3, w: 0.02, h: 0.1 },
    ],
    detail: 0.02,
  });
  const b = buildBlend(k, "mix", {
    primitives: [
      {
        kind: "skin",
        name: "pod",
        skin: {
          sections: [
            { at: 0, w: 0.3, h: 0.2 },
            { at: 0.6, w: 0.3, h: 0.2 },
          ],
          detail: 0.03,
        },
      },
      { kind: "mesh", name: "fin", mesh: fin.mesh, blend: 0.03 },
      {
        kind: "sphere",
        name: "hole",
        center: [0, -0.1, 0.45],
        radius: 0.08,
        mode: "subtract",
      },
    ],
    detail: 0.015,
  });
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  assert.deepEqual(b.mesh.regions.map((r) => r.name).sort(), [
    "mix:fin",
    "mix:hole",
    "mix:pod",
  ]);
  // the box of the blend: the pod's width, the fin's height
  let ymax = -Infinity;
  for (let i = 1; i < b.mesh.positions.length; i += 3)
    ymax = Math.max(ymax, b.mesh.positions[i]);
  assert.ok(Math.abs(ymax - 0.2) < 0.02, `top at ${ymax} m`);
});

function cushion() {
  return buildBlend(k, "cushion", {
    primitives: [
      {
        kind: "box",
        name: "pad",
        center: [0, 0, 0],
        size: [0.5, 0.14, 0.45],
        rounding: 0.06,
      },
    ],
    detail: 0.015,
  });
}

test("flatten and crease report movement and keep the body valid; crease marks a line", () => {
  const c = cushion();
  const f = sculpt(c, "cushion", {
    op: "flatten",
    where: { point: [0, -0.1, 0] },
    radius: 0.15,
    plane: { point: [0, -0.05, 0], normal: [0, -1, 0] },
  });
  assert.ok(f.mesh.check?.ok, f.mesh.check?.message ?? "");
  assert.ok(f.moved.max > 0.01 && f.moved.mean > 0, JSON.stringify(f.moved));
  const cr = sculpt(f, "cushion", {
    op: "crease",
    where: {
      stroke: [
        [-0.2, 0.07, 0],
        [0.2, 0.07, 0],
      ],
    },
    radius: 0.03,
    amount: 0.015,
    name: "seam",
  });
  assert.ok(cr.mesh.check?.ok, cr.mesh.check?.message ?? "");
  assert.ok(cr.lines.some((l) => l.name === "cushion:crease.seam"));
  assert.ok(cr.mesh.hardEdges.length > f.mesh.hardEdges.length);
});

test("symmetry x keeps mirrored vertex pairs equal", () => {
  const b = buildSkin("pod", {
    sections: [
      { at: 0, shape: "ellipse", w: 0.4, h: 0.3 },
      { at: 1, shape: "ellipse", w: 0.4, h: 0.3 },
    ],
    between: "smooth",
    detail: 0.03,
  });
  const s = sculptAll(b, "pod", [
    {
      op: "inflate",
      where: { point: [0.2, 0, 0.5] },
      radius: 0.15,
      amount: 0.04,
      symmetry: "x",
    },
    {
      op: "move",
      where: { point: [0.15, 0.1, 0.3] },
      radius: 0.1,
      by: [0.02, 0.01, 0],
      symmetry: "x",
    },
  ]);
  const P = s.mesh.positions;
  const O = b.mesh.positions;
  let worst = 0;
  for (let v = 0; v < O.length / 3; v++)
    for (let u = 0; u < O.length / 3; u++) {
      if (
        Math.abs(O[v * 3] + O[u * 3]) > 1e-9 ||
        Math.abs(O[v * 3 + 1] - O[u * 3 + 1]) > 1e-9 ||
        Math.abs(O[v * 3 + 2] - O[u * 3 + 2]) > 1e-9
      )
        continue;
      worst = Math.max(
        worst,
        Math.abs(P[v * 3] + P[u * 3]),
        Math.abs(P[v * 3 + 1] - P[u * 3 + 1]),
        Math.abs(P[v * 3 + 2] - P[u * 3 + 2]),
      );
    }
  assert.ok(worst < 1e-12, `asymmetry ${worst} m`);
  assert.ok(s.moved.max > 0.015, JSON.stringify(s.moved));
});

test("a move that would cross the surface is refused with where and the largest share that works", () => {
  const b = buildSkin("slab", {
    sections: [
      { at: 0, w: 0.6, h: 0.1 },
      { at: 0.6, w: 0.6, h: 0.1 },
    ],
    detail: 0.03,
  });
  assert.throws(
    () =>
      sculpt(b, "slab", {
        op: "move",
        where: { region: "span1.top" },
        radius: 0.05,
        falloff: "sharp",
        by: [0, -0.3, 0],
      }),
    (e) =>
      isKernelError(e, "sculpt.crossing" as never) &&
      /Where: slab, region/.test(String(e)) &&
      /largest by/.test(String(e)),
  );
});
