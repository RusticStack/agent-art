// Whole rounds: "snap": false keeps a circle where stated; a small round with a strong highlight
// inside a weak rim snaps to the rim by default; a thin stated rectangle keeps its four sides.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gradient } from "../../../src/core3d/ref/edges.ts";
import { fitStated, statedFromShape } from "../../../src/core3d/ref/stated.ts";
import { parseArgs } from "../../../src/core3d/look/cli.ts";
import { paint, sdRoundRect } from "./synthetic.ts";

const common = { pref: "nearest" as const, step: "any" as const, search: 6 };

function pin(r: number) {
  return gradient(
    paint(60, 60, (x, y) => {
      const d = Math.hypot(x - 30, y - 30);
      return d < r * 0.5 ? 240 : d < r ? 120 : 150;
    }),
  );
}

test("a circle with snap off stays where stated", () => {
  const S = statedFromShape(
    { shape: "circle", centre: [30.5, 29.6], size: [8, 8] },
    common,
  );
  const F = fitStated(pin(5), { ...S, snap: false });
  const p = F.sides[0]!.prim as { kind: string; r: number; c: number[] };
  assert.equal(p.kind, "circle");
  assert.equal(p.r, 4);
  assert.deepEqual(p.c, [30.5, 29.6]);
  assert.equal(F.sides[0]!.kept, true);
});

test("a small round snaps to its rim, not to the highlight inside", () => {
  for (const r of [3, 4, 5, 7]) {
    const S = statedFromShape(
      { shape: "circle", centre: [30.5, 29.6], size: [r * 1.6, r * 1.6] },
      common,
    );
    const p = fitStated(pin(r), S).sides[0]!.prim as { r: number };
    assert.ok(Math.abs(p.r - r) < 0.8, `pin ${r}: fitted r ${p.r}`);
  }
});

test("a thin stated rectangle keeps four sides", () => {
  for (const [h, ang] of [
    [2, 0],
    [3, 0],
    [4, 12],
  ]) {
    const th = (ang * Math.PI) / 180;
    const G = gradient(
      paint(120, 60, (x, y) => {
        const u = (x - 60) * Math.cos(th) + (y - 30) * Math.sin(th);
        const v = -(x - 60) * Math.sin(th) + (y - 30) * Math.cos(th);
        return sdRoundRect([u, v], [0, 0], 30, h / 2, 0) < 0 ? 40 : 200;
      }),
    );
    const F = fitStated(
      G,
      statedFromShape(
        { shape: "rect", centre: [60.6, 30.4], size: [59, h + 1], angle: ang },
        common,
      ),
    );
    assert.equal(F.segments.length, 4, `bar ${h} px at ${ang} deg`);
  }
});

test("look: --camera takes roll", () => {
  const { opts } = parseArgs([
    "m.json",
    "o.png",
    "--camera",
    "fov=35,az=90,el=0,distance=0.25,roll=30",
  ]);
  const v = opts.views![0] as { camera: { roll: number } };
  assert.equal(v.camera.roll, 30);
});
