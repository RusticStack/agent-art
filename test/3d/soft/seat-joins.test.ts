// Seated bodies set into the skin they stand on: three blocks on the generated planform craft whose
// foot stands 2, 6 and 9 mm off the skin (on the hull, on the wing, on a pod's flat top) join with
// it into one closed piece, on the panel skin and on the smooth skin; the reply names each pair,
// its stand-off before and the overlap after.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { RayGrid } from "../../../src/core3d/kernel/mesh/raygrid.ts";
import type {
  RegionMesh,
  Vec3,
} from "../../../src/core3d/kernel/mesh/types.ts";
import type { References } from "../../../src/core3d/ref/refset.ts";
import { viewFrame } from "../../../src/core3d/ref/views.ts";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { buildPlanform } from "../../../src/core3d/soft/planform.ts";
import { seatInto } from "../../../src/core3d/soft/seat.ts";
import { planformReferences, planformSpec } from "./planformcraft.ts";

const set = planformReferences(fs.mkdtempSync(path.join(os.tmpdir(), "seat-")));

/** Blocks on the skin: plan box [x0, x1] by [z0, z1] and the stand-off of their foot, metres. */
export const BLOCKS = [
  { name: "hullblock", x: [0.22, 0.52], z: [-2.4, -1.6], off: 0.002 },
  { name: "wingblock", x: [1.35, 1.75], z: [-1.9, -1.1], off: 0.006 },
  { name: "podblock", x: [2.8, 3.2], z: [-1.2, -0.2], off: 0.009 },
];

/** A closed outline added to the reference set, from world points through its picture's frame. */
function addOutline(
  refs: References,
  name: string,
  picture: string,
  world: Vec3[],
) {
  const f = viewFrame(refs, picture);
  const px = world.map((w) => f.projector.px(w) as [number, number]);
  const xs = px.map((p) => p[0]);
  const ys = px.map((p) => p[1]);
  refs.outlines.push({
    name,
    picture,
    closed: true,
    made_by: "polygon",
    bounds_px: [
      Math.min(...xs),
      Math.min(...ys),
      Math.max(...xs) - Math.min(...xs),
      Math.max(...ys) - Math.min(...ys),
    ],
    segments_px: px.map((p, i) => [...p, ...px[(i + 1) % px.length]]),
  } as never);
}

/** The blocks' top and side outlines, standing over the skin's top (from the smooth field). */
function blockRefs(top: (x: number, z: number) => number): References {
  const refs = structuredClone(set.refs);
  for (const b of BLOCKS) {
    const [x0, x1] = b.x;
    const [z0, z1] = b.z;
    let hi = -Infinity;
    for (let i = 0; i <= 4; i++)
      for (let j = 0; j <= 4; j++)
        hi = Math.max(
          hi,
          top(x0 + ((x1 - x0) * i) / 4, z0 + ((z1 - z0) * j) / 4),
        );
    addOutline(refs, `top_${b.name}`, "pic_top", [
      [x0, 0, z0],
      [x1, 0, z0],
      [x1, 0, z1],
      [x0, 0, z1],
    ]);
    addOutline(refs, `left_${b.name}`, "pic_left", [
      [0, hi - 0.15, z0],
      [0, hi - 0.15, z1],
      [0, hi + 0.2, z1],
      [0, hi + 0.2, z0],
    ]);
  }
  return refs;
}

const blocks = () =>
  BLOCKS.map((b) => ({
    name: b.name,
    kind: "from_views" as const,
    spec: {
      plan: `top_${b.name}`,
      profile: `left_${b.name}`,
      centre: "own",
      section: { family: "hex" },
      // the base follows the skin standing `off` above it (a negative depth into it)
      on: { body: "body", into: -b.off },
    },
  }));

/** A box with outward faces, metres. */
function box(lo: Vec3, hi: Vec3, name: string): RegionMesh {
  const pos: number[] = [];
  for (let v = 0; v < 8; v++)
    pos.push(
      v & 1 ? hi[0] : lo[0],
      v & 2 ? hi[1] : lo[1],
      v & 4 ? hi[2] : lo[2],
    );
  return {
    positions: Float64Array.from(pos),
    triangles: Uint32Array.from([
      0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0,
      2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6,
    ]),
    region: new Uint32Array(12),
    regions: [{ name: `${name}:all`, op: name }],
    hardEdges: new Uint32Array(0),
  };
}

test("a foot standing off a skin is seated into it: its height over the skin before and after", () => {
  const skin = box([-1, -1, -1], [1, 0, 1], "skin");
  const g = new RayGrid(skin, [0, -1, 0]);
  assert.ok(Math.abs(g.height([0.5, 0.1, 0])! - 0.1) < 1e-9);
  assert.ok(Math.abs(g.height([0.5, -0.3, 0])! + 0.3) < 1e-9);
  assert.equal(g.height([3, 0.1, 0]), null);
  // a block whose foot stands 4 mm over the skin's flat top: they would only graze
  const block = box([-0.3, 0.004, -0.3], [0.3, 0.2, 0.3], "block");
  const r = seatInto("block", block, "skin", skin, {});
  assert.ok(r.ok, r.words);
  assert.ok(Math.abs(r.before - 0.004) < 1e-6, r.words);
  assert.ok(r.after >= 0.0199 && r.after < 0.021, r.words);
  assert.ok(Math.abs(block.positions[1] - (0.004 - 0.024 - 1e-4)) < 1e-6);
  assert.match(
    r.words,
    /^seat: block on skin: its foot stood off skin by up to 4 mm/,
  );
  // far off (5 cm): not seated
  const high = box([-0.3, 0.05, -0.3], [0.3, 0.2, 0.3], "high");
  assert.equal(seatInto("high", high, "skin", skin, {}).contact, 0);
});
for (const [label, facets] of [
  ["panel", { size: 0.25 }],
  ["smooth", undefined],
] as const) {
  test(`three blocks standing off 2, 6 and 9 mm join with the ${label} skin into one closed piece`, async () => {
    const body = buildPlanform("body", planformSpec(facets) as never, {
      refs: set.refs,
    });
    const refs = blockRefs((x, z) => body.planform.heights(x, z).top);
    const k = await MeshKernel.load();
    const r = buildCraft(
      "craft",
      {
        bodies: [
          { name: "body", kind: "planform", spec: planformSpec(facets) },
          ...blocks(),
        ],
        join: true,
        compare: "none",
        walls: false,
      } as never,
      { refs, kernel: k },
    );
    const text = r.report.join("\n");
    for (const b of r.craft.bodies) assert.ok(b.ok, `${b.name}: ${b.message}`);
    assert.ok(r.mesh.check?.ok, text);
    assert.match(text, /joined: one closed, valid piece/);
    for (const b of BLOCKS) {
      const line = r.report.find((l) =>
        l.startsWith(`seat: ${b.name} on body`),
      );
      assert.ok(line, `no seat line for ${b.name}:\n${text}`);
      const m = /stood off body by up to ([\d.]+) mm/.exec(line!);
      assert.ok(m, line);
      // the stand-off before is the stated one at the foot's corners, more over the skin's folds
      assert.ok(Number(m![1]) >= b.off * 1000 - 0.5, line);
      const a = /now inside body by at least ([\d.]+) mm/.exec(line!)!;
      assert.ok(Number(a[1]) >= 19.9, line);
    }
    if (label !== "panel") return;
    // the same blocks not seated: they float or graze, the craft is not one piece
    const r0 = buildCraft(
      "craft",
      {
        bodies: [
          { name: "body", kind: "planform", spec: planformSpec(facets) },
          ...blocks().map((b) => ({ ...b, seat: false })),
        ],
        join: true,
        compare: "none",
        walls: false,
      } as never,
      { refs, kernel: k },
    );
    assert.ok(
      r0.report.some((l) => l.startsWith("join failed")),
      r0.report.join("\n"),
    );
  });
}
