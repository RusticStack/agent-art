// Run-ins between bodies: a plate whose root stands off a body grows onto its surface over a
// stated length (no gap), a flare widens the root; two skins end to end get the same end section.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSkin } from "../../../src/core3d/soft/skin.ts";
import { continueInto, runIn } from "../../../src/core3d/soft/runin.ts";
import { isKernelError } from "../../../src/core3d/kernel/exact/errors.ts";
import { craftParts } from "./viewcraft.ts";

const box = (op: string, z0: number, z1: number, w: number, h: number, x = 0) =>
  buildSkin(op, {
    spine: { start: [x, 0, z0], dir: [0, 0, 1], length: z1 - z0 },
    sections: [
      { at: 0, w, h },
      { at: z1 - z0, w, h },
    ],
    detail: 0.05,
  });

const xs = (pos: Float64Array) => {
  const out: number[] = [];
  for (let i = 0; i < pos.length; i += 3) out.push(pos[i]);
  return out;
};

test("a wing whose root stands off the hull runs in onto its surface", () => {
  const hull = craftParts().hull;
  const wing = buildSkin("wing", {
    sections: [],
    plate: {
      outline: [
        [1.6, -0.15, 0.8],
        [3.0, -0.15, 0.2],
        [3.0, -0.15, -2.4],
        [1.6, -0.15, -2.8],
      ],
      thickness: 0.18,
      edge: { taper: 0.04 },
    },
  });
  const r = runIn("wing_root", wing, hull, { length: 0.7 });
  assert.ok(r.mesh.check?.ok, r.mesh.check?.message ?? "");
  assert.match(
    r.report[0],
    /grows -x over 0\.7 m to the other body's surface; \d+ vertices moved, most 0\.\d+ m; closed and valid/,
  );
  // the root is now on the hull: its innermost x is the hull's half width at the wing's height
  const minX = Math.min(...xs(r.mesh.positions));
  assert.ok(minX < 1.3 && minX > 1.0, `root x ${minX}`);
  // the tip did not move
  assert.equal(
    Math.max(...xs(r.mesh.positions)),
    Math.max(...xs(wing.mesh.positions)),
  );
  const f = runIn("wing_root", wing, hull, { length: 0.7, flare: 0.3 });
  assert.ok(f.mesh.check?.ok);
  assert.match(f.report[0], /flare 0\.3/);
});

test("a run-in toward a body it already reaches leaves it there", () => {
  const a = box("a", -1, 1, 1, 1);
  const b = box("b", -0.5, 0.5, 0.4, 0.4, 0.3);
  const r = runIn("b_in", b, a, { length: 0.3, dir: [-1, 0, 0] });
  assert.ok(r.mesh.check?.ok);
  assert.match(r.report[0], /already inside it/);
});

test("continue: the first skin's end section becomes the next one's start, no step", () => {
  const a = box("a", -2, 0, 1.0, 1.0);
  const b = box("b", 0.3, 2, 0.6, 0.4);
  const r = continueInto("a_cont", a, b, { length: 0.8 });
  assert.ok(r.mesh.check?.ok, r.mesh.check?.message ?? "");
  const P = r.mesh.positions;
  let x = 0;
  let y = 0;
  let z = -Infinity;
  for (let i = 0; i < P.length; i += 3) z = Math.max(z, P[i + 2]);
  for (let i = 0; i < P.length; i += 3)
    if (P[i + 2] > z - 1e-6) {
      x = Math.max(x, Math.abs(P[i]));
      y = Math.max(y, Math.abs(P[i + 1]));
    }
  assert.ok(Math.abs(z - 0.3) < 1e-6, `end z ${z}`);
  assert.ok(
    Math.abs(x - 0.3) < 0.02 && Math.abs(y - 0.2) < 0.02,
    `end ${x} ${y}`,
  );
  // the rear of the first body is unchanged
  let x0 = 0;
  for (let i = 0; i < P.length; i += 3)
    if (P[i + 2] < -1.9) x0 = Math.max(x0, Math.abs(P[i]));
  assert.ok(Math.abs(x0 - 0.5) < 1e-6);
});

test("a run-in without a length says what to give", () => {
  const a = box("a", -1, 1, 1, 1);
  assert.throws(
    () => runIn("x", a, a, { length: 0 }),
    (e: unknown) =>
      isKernelError(e) && /needs a length over 0 m/.test((e as Error).message),
  );
});
