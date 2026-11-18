// Angular armour: shells built from large flat panels on a stated lattice (sharp creases, no soft
// bends), helmets at head scale with a stated clearance, chest armour as centre and side plates
// over a carrier with a back plate, abdomen lames and boxy pauldrons, built as a stack.
import { test } from "node:test";
import assert from "node:assert/strict";
import { wearBody } from "../../../src/core3d/human/wear/body.ts";
import { allPoses, fitCheck } from "../../../src/core3d/human/wear/fit.ts";
import {
  buildArmour,
  FACE,
  mirrorArmour,
} from "../../../src/core3d/human/wear/armour/plate.ts";
import type { ArmourPiece } from "../../../src/core3d/human/wear/armour/plate.ts";
import { ARMOUR } from "../../../src/core3d/human/wear/armour/library.ts";
import { ANGULAR } from "../../../src/core3d/human/wear/armour/angular.ts";
import { fixArmour } from "../../../src/core3d/human/wear/armour/fix.ts";
import {
  buildStack,
  fixStack,
} from "../../../src/core3d/human/wear/armour/stack.ts";
import { HEAVY } from "../../../src/core3d/human/wear/armour/sets.ts";

const male = wearBody("male", { correctives: false });
const REST = {
  name: "rest",
  pose: { name: "rest", bones: {} },
  driver: "hips",
};

function closed(T: Uint32Array): boolean {
  const seen = new Map<string, number>();
  for (let f = 0; f < T.length / 3; f++)
    for (let k = 0; k < 3; k++) {
      const key = `${T[3 * f + k]},${T[3 * f + ((k + 1) % 3)]}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  for (const [key, n] of seen) {
    const [a, b] = key.split(",");
    if (n !== 1 || seen.get(`${b},${a}`) !== 1) return false;
  }
  return true;
}

/** Top faces grouped into flat planes: neighbours within 0.5 degrees join one plane. */
function planes(p: ArmourPiece): {
  faces: number;
  planes: number;
  area: number;
} {
  const T = p.triangles;
  const top: number[] = [];
  for (let f = 0; f < T.length / 3; f++)
    if (p.faceKind[f] === FACE.top) top.push(f);
  const parent = new Map<number, number>(top.map((f) => [f, f]));
  const find = (x: number): number => {
    while (parent.get(x) !== x) x = parent.get(x)!;
    return x;
  };
  const bends = topBends(p);
  for (const b of bends) if (b.angle < 0.5) parent.set(find(b.f), find(b.g));
  let area = 0;
  for (const f of top) {
    const c = [0, 1, 2].map((k) => 3 * T[3 * f + k]);
    const P = p.positions;
    const u = [0, 1, 2].map((j) => P[c[1] + j] - P[c[0] + j]);
    const v = [0, 1, 2].map((j) => P[c[2] + j] - P[c[0] + j]);
    area +=
      Math.hypot(
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      ) / 2;
  }
  return { faces: top.length, planes: new Set(top.map(find)).size, area };
}

/** Angles between neighbouring top faces, degrees. */
function topBends(p: ArmourPiece): { f: number; g: number; angle: number }[] {
  const P = p.positions,
    T = p.triangles;
  const nrm = (f: number) => {
    const c = [0, 1, 2].map((k) => 3 * T[3 * f + k]);
    const u = [0, 1, 2].map((j) => P[c[1] + j] - P[c[0] + j]);
    const v = [0, 1, 2].map((j) => P[c[2] + j] - P[c[0] + j]);
    const n = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    return n.map((x) => x / l);
  };
  const by = new Map<string, number[]>();
  for (let f = 0; f < T.length / 3; f++) {
    if (p.faceKind[f] !== FACE.top) continue;
    for (let k = 0; k < 3; k++) {
      const a = T[3 * f + k],
        b = T[3 * f + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      by.set(key, [...(by.get(key) ?? []), f]);
    }
  }
  const out: { f: number; g: number; angle: number }[] = [];
  for (const l of by.values())
    if (l.length === 2) {
      const a = nrm(l[0]),
        b = nrm(l[1]);
      out.push({
        f: l[0],
        g: l[1],
        angle:
          (Math.acos(
            Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])),
          ) *
            180) /
          Math.PI,
      });
    }
  return out;
}

test("an angular shell is flat panels with sharp creases, not a smoothed copy of the body", () => {
  const h = buildArmour(male, ANGULAR.helmet_heavy);
  assert.ok(h.angular, "facts of the angular shell");
  assert.ok(h.angular!.panels >= 60, `panels ${h.angular!.panels}`);
  assert.ok(
    h.angular!.panelMax >= 0.06,
    `largest panel side ${h.angular!.panelMax}`,
  );
  assert.ok(
    h.angular!.creaseMedian >= 12,
    `crease median ${h.angular!.creaseMedian}`,
  );
  assert.match(h.reply, /angular shell: \d+ panels/);
  // the top faces fall into flat panels (no more planes than lattice panels) and the bends
  // between them are creases: their median is several times a faired dome's
  const a = planes(h);
  assert.ok(
    a.planes <= h.angular!.panels * 1.25,
    `planes ${a.planes} for ${h.angular!.panels} panels`,
  );
  // its flat planes are larger than a faired dome's at the same stated facet size
  const f = planes(buildArmour(male, ARMOUR.helmet_full));
  assert.ok(
    a.area / a.planes >= 1.5 * (f.area / f.planes),
    `plane ${a.area / a.planes} m2 vs faired ${f.area / f.planes} m2`,
  );
});

test("the heavy helmet is at head scale: stated clearance, no balloon", () => {
  const h = buildArmour(male, ANGULAR.helmet_heavy);
  const f = fitCheck(male, h, [], [REST]);
  assert.ok(f.poses[0].clearanceMin > 0.008, f.reply);
  // every outer vertex within 5 cm of the head
  let far = 0;
  for (let v = 0; v < h.positions.length / 3; v++) {
    const q: [number, number, number] = [
      h.positions[3 * v],
      h.positions[3 * v + 1],
      h.positions[3 * v + 2],
    ];
    const c = male.tree.closest(q, 0.3);
    far = Math.max(
      far,
      c.tri >= 0
        ? Math.hypot(q[0] - c.point[0], q[1] - c.point[1], q[2] - c.point[2])
        : 0.3,
    );
  }
  assert.ok(far < 0.05, `farthest shell point ${far} m from the head`);
});

test("the heavy set builds as a stack: every piece closed and clear of the body at rest", () => {
  const pieces = buildStack(male, HEAVY);
  assert.equal(pieces.length, HEAVY.length);
  for (const p of pieces) {
    assert.ok(closed(p.triangles), `${p.name} closed`);
    const f = fitCheck(male, p, [], [REST]);
    // glove plates are stated a little over the skin: they lie on the glove, clear of the body
    const min = p.name.startsWith("glove_") ? 0 : 0.002;
    assert.ok(f.poses[0].crossBody === 0, `${p.name}: ${f.reply}`);
    assert.ok(f.poses[0].clearanceMin > min, `${p.name}: ${f.reply}`);
  }
  // the carrier follows the body (more than one bone moves it); plates are rigid
  const carrier = pieces.find((p) => p.name === "carrier")!;
  assert.ok(new Set(carrier.weights.joints).size > 3, "carrier skinned");
  assert.throws(
    () =>
      buildStack(male, [{ spec: ANGULAR.cheek_heavy, over: ["helmet_heavy"] }]),
    /not built before it/,
  );
});

test("chest plates, back plate, pauldrons and helmet cross the body at most twice in any test pose", () => {
  const poses = allPoses(male);
  const names = [
    "carrier",
    "chest_centre",
    "back_plate",
    "pauldron_heavy",
    "helmet_heavy",
    "visor_heavy",
  ];
  const fixed = fixStack(male, buildStack(male, HEAVY), HEAVY, poses).pieces;
  for (const p of fixed) {
    if (!names.includes(p.name) || p.name === "carrier") continue;
    const f = fitCheck(male, p, [], poses);
    for (const r of f.poses)
      assert.ok(r.crossBody <= 2, `${p.name} ${r.pose}: ${f.reply}`);
  }
});

test("angular pieces mirror to the right side with the same lattice", () => {
  const l = buildArmour(male, ANGULAR.pauldron_heavy);
  const r = buildArmour(male, mirrorArmour(ANGULAR.pauldron_heavy));
  assert.equal(l.angular!.panels, r.angular!.panels);
  let sx = 0;
  for (let v = 0; v < r.positions.length / 3; v++) sx += r.positions[3 * v];
  assert.ok(sx < 0, "right pauldron on negative x");
  const fx = fixArmour(male, r, { poses: allPoses(male) });
  assert.match(fx.reply, /fixArmour pauldron_heavy_r/);
});
