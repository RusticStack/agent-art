// Armour by the method: the under-suit (the body's own faces, its weights), forms bound to one
// bone, plates placed on a form's chart, the helmet form fitted through landmarks, and the
// trooper set clear of the body and of itself at rest.
import { test } from "node:test";
import assert from "node:assert/strict";
import { wearBody } from "../../../src/core3d/human/wear/body.ts";
import { buildSuit } from "../../../src/core3d/human/wear/armour/suit.ts";
import { buildForm } from "../../../src/core3d/human/wear/armour/form.ts";
import { dressArmour } from "../../../src/core3d/human/wear/armour/sets.ts";
import { buildStack } from "../../../src/core3d/human/wear/armour/stack.ts";
import {
  back_blade,
  chest_plates,
  cuirass,
  cuirass_back,
  side_plates,
  spine_plates,
} from "../../../src/core3d/human/wear/armour/trooper.ts";
import { TriTree } from "../../../src/core3d/rig/geom.ts";

const male = wearBody("male");
const dressed = dressArmour(male, "trooper", { poses: [], fix: false });
const piece = (name: string) => {
  const p = dressed.armour.find((x) => x.name === name);
  assert.ok(p, `piece ${name}`);
  return p;
};

test("the under-suit is the body's own faces 3 mm out, with the body's weights; the head stays bare", () => {
  const { piece: suit, hidden } = buildSuit(male);
  assert.equal(suit.positions.length, male.positions.length);
  assert.deepEqual(
    Array.from(suit.weights.joints),
    Array.from(male.weights.joints),
  );
  male.weights.shares.forEach((s, i) =>
    assert.ok(Math.abs(suit.weights.shares[i] - s) < 1e-6, `share ${i}`),
  );
  for (let i = 0; i < 50; i++) {
    const v = i * 25;
    const d = Math.hypot(
      suit.positions[3 * v] - male.positions[3 * v],
      suit.positions[3 * v + 1] - male.positions[3 * v + 1],
      suit.positions[3 * v + 2] - male.positions[3 * v + 2],
    );
    assert.ok(Math.abs(d - 0.003) < 1e-6, `vertex ${v} ${d} m off the skin`);
  }
  const nf = male.triangles.length / 3;
  let headHidden = 0,
    hiddenN = 0;
  const head = new Set([
    "head",
    "jaw",
    "face",
    "nose",
    "left_ear",
    "right_ear",
    "scalp",
  ]);
  for (let f = 0; f < nf; f++)
    if (hidden[f]) {
      hiddenN++;
      if (head.has(male.leafNames[male.leafOfFace[f]])) headHidden++;
    }
  assert.ok(hiddenN > nf * 0.6, `${hiddenN} of ${nf} skin faces hidden`);
  assert.equal(headHidden, 0);
});

test("a form is bound wholly to its bone and refuses node angles that do not increase", () => {
  const f = buildForm(male, cuirass);
  const bi = male.skeleton.byName.get("upper_chest");
  const IN = f.weights.joints.length / (f.positions.length / 3);
  for (let v = 0; v < f.positions.length / 3; v++) {
    assert.equal(f.weights.joints[v * IN], bi);
    assert.equal(f.weights.shares[v * IN], 1);
  }
  assert.match(
    f.reply,
    /armour form cuirass: 8 stations x 7 nodes on upper_chest/,
  );
  const bad = {
    ...cuirass,
    stations: cuirass.stations.map((s) => ({
      ...s,
      ring: [...s.ring].reverse(),
    })),
  };
  assert.throws(() => buildForm(male, bad), /node angles must increase/);
  // a fold over the limit is allowed only where a rule states it, and the reply names it
  assert.match(
    f.reply,
    /more where stated: the ribs swelling into the pectorals \d+ deg/,
  );
  assert.throws(
    () => buildForm(male, { ...cuirass, folds: [] }),
    /bands fold over 8 deg/,
  );
});

test("plates on a form stand on it: the wall's foot 1.5 mm off the form, walls 10 mm up on the trunk", () => {
  const forms = buildStack(male, [
    { spec: cuirass },
    { spec: cuirass_back },
    { spec: chest_plates, over: ["cuirass"] },
    { spec: side_plates, over: ["cuirass"] },
    { spec: back_blade, over: ["cuirass_back"] },
    { spec: spine_plates, over: ["cuirass_back"] },
  ]);
  const built = (name: string) => {
    const p = forms.find((x) => x.name === name);
    assert.ok(p, `piece ${name}`);
    return p;
  };
  for (const [name, on, wall] of [
    ["chest_plates", "cuirass", 0.015],
    ["back_blade", "cuirass_back", 0.015],
    ["spine_plates", "cuirass_back", 0.015],
    ["side_plates", "cuirass", 0.01],
  ] as const) {
    const p = built(name),
      host = built(on);
    const tree = new TriTree({
      positions: host.positions,
      triangles: host.triangles,
    });
    const hs: number[] = [];
    for (let v = 0; v < p.positions.length / 3; v++) {
      const x: [number, number, number] = [
        p.positions[3 * v],
        p.positions[3 * v + 1],
        p.positions[3 * v + 2],
      ];
      const c = tree.closest(x, 0.3).point;
      hs.push(Math.hypot(x[0] - c[0], x[1] - c[1], x[2] - c[2]));
    }
    hs.sort((a, b) => a - b);
    assert.ok(hs[0] < 0.003, `${name}: foot ${hs[0]} m off ${on}`);
    assert.ok(
      hs[hs.length - 1] >= wall,
      `${name}: top ${hs[hs.length - 1]} m off ${on}`,
    );
  }
});

test("the trooper helmet: long over wide, a chin point, clear of the head, within 1,200 triangles", () => {
  const h = piece("helmet_trooper") as ReturnType<typeof piece> & {
    helmetFacts: { W: number; L: number; drop: number; dmin: number };
  };
  assert.ok(
    h.helmetFacts.L / h.helmetFacts.W >= 1.25,
    `L/W ${h.helmetFacts.L / h.helmetFacts.W}`,
  );
  assert.ok(h.helmetFacts.drop >= 0.03, `chin drop ${h.helmetFacts.drop}`);
  assert.ok(
    h.helmetFacts.dmin >= 0.008,
    `nearest head point ${h.helmetFacts.dmin}`,
  );
  const tris = dressed.armour
    .filter(
      (p) =>
        p === h ||
        (p.spec as unknown as { on?: string }).on === "helmet_trooper" ||
        (p.spec as unknown as { stated?: { host?: string } }).stated?.host ===
          "helmet_trooper",
    )
    .reduce((a, p) => a + p.triangles.length / 3, 0);
  assert.ok(tris <= 1200, `${tris} helmet triangles`);
});

test("the trooper set at rest crosses neither the body nor the pieces under it", () => {
  const rest = dressed.totals.find((t) => t.pose === "rest");
  assert.ok(rest);
  assert.equal(rest.body, 0, dressed.reply);
  assert.equal(rest.layers, 0, dressed.reply);
});
