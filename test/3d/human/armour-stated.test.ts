// Stated models: named corners in a frame fitted by landmarks or laid along a bone, faces stated by
// hand, quads flattened to planes, mirrored across the midline, bends inside a zone only where a
// rule (by zone or by edge) states them, ratio corners carried from the male base to the female,
// a tucked piece nested inside the piece over it, raised pieces standing on their host, and the
// trooper set clear of the body and of itself on both bases.
import { test } from "node:test";
import assert from "node:assert/strict";
import { wearBody } from "../../../src/core3d/human/wear/body.ts";
import {
  buildStated,
  type StatedPiece,
  type StatedSpec,
} from "../../../src/core3d/human/wear/armour/stated.ts";
import { buildStack } from "../../../src/core3d/human/wear/armour/stack.ts";
import { dressArmour } from "../../../src/core3d/human/wear/armour/sets.ts";
import { crossPairs } from "../../../src/core3d/human/wear/cross.ts";
import {
  back_unit,
  cuirass,
  lames,
  pauldron,
} from "../../../src/core3d/human/wear/armour/trooper-torso.ts";
import {
  helmet_ear,
  helmet_trooper,
} from "../../../src/core3d/human/wear/armour/trooper-helmet.ts";

const male = wearBody("male");
const female = wearBody("female");

test("a stated piece: planes flat within 8 mm, the mirror doubles the side corners, the reply names its rules", () => {
  const p = buildStated(male, cuirass, []);
  const m = p.reply.match(
    /(\d+) corners stated \((\d+) with the mirror\), (\d+) planes/,
  );
  assert.ok(m, p.reply);
  const [stated, all] = [Number(m[1]), Number(m[2])];
  const mid = Object.keys(cuirass.stated.points).filter((n) =>
    n.startsWith("m_"),
  ).length;
  assert.equal(all, mid + 2 * (stated - mid));
  const flat = Number(p.reply.match(/planes flat within ([\d.]+) mm/)![1]);
  assert.ok(flat <= 8, p.reply);
  assert.match(p.reply, /more where stated: .*the pectoral plates turn/);
  assert.match(p.reply, /nearest body point 1\d\.\d mm/);
  // mirrored corners are true mirrors across x = 0 of the frame
  const at = (n: string) => p.stated.P[p.stated.names.indexOf(n)];
  const [a, b] = [at("P3"), at("R.P3")];
  const ox = (at("m_P0")[0] + at("m_N0")[0]) / 2; /* the midline in world x */
  assert.ok(Math.abs(a[0] - ox + (b[0] - ox)) < 0.004, `${a} ${b}`);
  assert.ok(Math.abs(a[1] - b[1]) < 0.004 && Math.abs(a[2] - b[2]) < 0.004);
});

test("every trooper piece lies in planes flat within 8 mm on both bases", () => {
  for (const body of [male, female]) {
    const d = dressArmour(body, "trooper", { poses: [], fix: false });
    for (const p of d.armour) {
      const f = p.reply.match(/planes flat within ([\d.]+) mm/);
      assert.ok(f, p.reply);
      assert.ok(Number(f[1]) <= 8, p.reply);
    }
  }
});

test("a bend over 8 deg inside a zone is refused unless a rule states it; an edge rule wins over its zone", () => {
  assert.throws(
    () => buildStated(male, { ...cuirass, folds: [] }, []),
    /bends over 8 deg inside a zone/,
  );
  assert.throws(
    () => buildStated(male, { ...helmet_trooper, folds: [] }, []),
    /bends over 8 deg inside a zone/,
  );
  // the socket's steep outer wall is allowed by its own edge rule only, not by the socket zone
  const zoneOnly = (helmet_trooper.folds ?? []).filter((r) => !r.edges);
  assert.throws(
    () => buildStated(male, { ...helmet_trooper, folds: zoneOnly }, []),
    /S2-eS2 in socket \d+\.\d deg \(over \d+ for the socket's walls/,
  );
  const h = buildStated(male, helmet_trooper, []);
  const e = h.stated.bends.find((b) => b.edge.join("-") === "S2-eS2");
  assert.ok(e && e.deg > 80, JSON.stringify(e));
  assert.match(e.why ?? "", /outer brow corner/);
});

test("a push that would fling a corner past its limit is refused with the nearest body point", () => {
  const bad: StatedSpec = {
    ...cuirass,
    clear: { mm: 60, by: "push", regions: ["chest", "upper_back"], most: 30 },
  };
  assert.throws(
    () => buildStated(male, bad, []),
    /would be pushed \d+ mm out to keep 60 mm from the body \(at most 30\)/,
  );
});

test("raised pieces stand on their host; a pauldron's frame lies along its arm bone, mirrored for the right", () => {
  const out = buildStack(male, [
    { spec: helmet_trooper },
    { spec: helmet_ear, over: ["helmet_trooper"] },
    { spec: cuirass },
    { spec: back_unit, over: ["cuirass"] },
    { spec: pauldron("left"), over: ["cuirass"] },
    { spec: pauldron("right"), over: ["cuirass"] },
  ]);
  assert.match(out[1].reply, /raised on helmet_trooper/);
  assert.match(out[3].reply, /raised on cuirass/);
  assert.match(out[4].reply, /frame along upper_arm\.L/);
  assert.match(out[5].reply, /frame along upper_arm\.R/);
  // the right pauldron mirrors the left across the body's midline
  const [c, l, r] = [out[2], out[4], out[5]] as StatedPiece[];
  const mid = c.stated.P[c.stated.names.indexOf("m_P0")][0];
  const ln = l.stated.names.indexOf("d04");
  const rn = r.stated.names.indexOf("d04");
  assert.ok(
    Math.abs(l.stated.P[ln][0] - mid + (r.stated.P[rn][0] - mid)) < 0.02,
  );
  assert.ok(Math.abs(l.stated.P[ln][1] - r.stated.P[rn][1]) < 0.02);
  // corners in a bone frame are [along, front, up] mm: rays and ratio corners are refused
  const pl = pauldron("left");
  const ray = {
    ...pl,
    stated: {
      ...pl.stated,
      points: { ...pl.stated.points, d00: { front: [0, 0], off: 10 } },
    },
  } as StatedSpec;
  assert.throws(
    () => buildStated(male, ray, []),
    /corner d00 is a ray; a frame along a bone/,
  );
  const rel = {
    ...pl,
    stated: {
      ...pl.stated,
      points: { ...pl.stated.points, d00: { rel: [1, 0, 0] } },
    },
  } as StatedSpec;
  assert.throws(
    () => buildStated(male, rel, []),
    /corner d00 is a ratio corner; a frame along a bone/,
  );
});

test("ratio corners: the same corners on the male base, carried to the female base by its own width and depth", () => {
  const plain = buildStated(
    male,
    { ...cuirass, stated: { ...cuirass.stated, fit: undefined } },
    [],
  );
  const fit = buildStated(male, cuirass, []);
  const at = (p: typeof fit, n: string) =>
    p.stated.P[p.stated.names.indexOf(n)];
  for (const n of ["P3", "N2", "E5", "U5"]) {
    const [a, b] = [at(plain, n), at(fit, n)];
    const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    assert.ok(
      d < 0.004,
      `${n} moved ${(d * 1000).toFixed(1)} mm on its own base`,
    );
  }
  const f = buildStated(female, cuirass, []);
  const fm = buildStated(
    female,
    { ...cuirass, stated: { ...cuirass.stated, fit: undefined } },
    [],
  );
  const [a, b] = [at(f, "P3"), at(fm, "P3")];
  assert.ok(
    Math.hypot(a[0] - b[0], a[2] - b[2]) > 0.003,
    "the female's flank corner follows her own width",
  );
  // a seated corner takes its share at its seat's height: the gorget's top stays behind its
  // middle band on the female, whose neck front swells above the gorget's foot
  const [h1, j1, g1] = [at(f, "H1"), at(f, "J1"), at(f, "G1")];
  assert.ok(
    j1[2] <= h1[2] + 0.002 && h1[2] <= g1[2] + 0.002,
    `${g1} ${h1} ${j1}`,
  );
  assert.throws(
    () =>
      buildStated(
        female,
        { ...cuirass, stated: { ...cuirass.stated, seat: { J1: "nope" } } },
        [],
      ),
    /corner J1 is seated on "nope", which is not stated/,
  );
});

test("a tucked piece nests inside the piece over it: the first lame under the cuirass", () => {
  const out = buildStack(female, [
    { spec: cuirass },
    { spec: lames, over: ["cuirass"] },
  ]);
  assert.match(out[1].reply, /nested in cuirass by 9 mm/);
  assert.equal(
    crossPairs(
      out[0].positions,
      out[0].triangles,
      out[1].positions,
      out[1].triangles,
    ).count,
    0,
  );
});

test("the trooper set at rest crosses neither the female body nor itself, every pair of pieces", () => {
  const d = dressArmour(female, "trooper", {
    poses: [],
    fix: false,
  });
  const rest = d.totals.find((t) => t.pose === "rest");
  assert.ok(rest);
  assert.equal(rest.body, 0, d.reply);
  assert.equal(rest.layers, 0, d.reply);
  const A = d.armour;
  const host = (p: (typeof A)[number]) =>
    (p.spec as { stated?: { host?: string } }).stated?.host;
  let n = 0;
  const hits: string[] = [];
  for (let i = 0; i < A.length; i++)
    for (let j = i + 1; j < A.length; j++) {
      if (host(A[i]) === A[j].name || host(A[j]) === A[i].name) continue;
      const c = crossPairs(
        A[i].positions,
        A[i].triangles,
        A[j].positions,
        A[j].triangles,
      ).count;
      if (c) hits.push(`${A[i].name} x ${A[j].name}: ${c}`);
      n += c;
    }
  assert.equal(n, 0, hits.join("; "));
});
