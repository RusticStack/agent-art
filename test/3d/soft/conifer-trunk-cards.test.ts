// A conifer from statements: a lathe trunk (column, fluting, root swell, furrows) with a habit of
// swept limbs, twigs and a dead zone, and spray cards hung on the live lines. Tiling UVs on the
// column run unbroken.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { buildTrunk, trunkRadius } from "../../../src/core3d/soft/conifer.ts";
import { openShare } from "../../../src/core3d/soft/foliage.ts";
import { columnUVs, uvTurn } from "../../../src/core3d/surface/trunk-uv.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import { refsOf } from "../../../src/core3d/ref/refset.ts";

const kernel = await MeshKernel.load();
const refs = refsOf(createDoc({ name: "t" }).doc);

const trunk = {
  height: 30,
  radius: [
    [0, 0.55],
    [1.3, 0.4],
    [15, 0.25],
    [30, 0.03],
  ] as [number, number][],
  lean: [0.3, -0.2] as [number, number],
  flutes: { count: 4, depth: 0.06 },
  furrows: { width: 0.08, depth: 0.02 },
  swell: { height: 0.9, extra: 0.4, toes: 5, dive: 0.4 },
  habit: {
    crown: [0.45, 0.98] as [number, number],
    spacing: 0.6,
    length: [
      [0, 4],
      [0.2, 4.5],
      [1, 0.5],
    ] as [number, number][],
    dead: { from: 2, to: 12 },
  },
  seed: 3,
};

const r = buildCraft(
  "tree",
  {
    bodies: [
      { name: "wood", kind: "trunk", spec: trunk },
      {
        name: "foliage",
        kind: "foliage",
        spec: { on: "wood", clump: { shape: "cards", size: 0.7 }, cards: { density: 3 } },
      },
    ],
    join: false,
    compare: "none",
    walls: false,
  } as never,
  { refs, kernel },
);
const cards = r.craft.cards!.foliage;
const lines = r.craft.frames!.wood;

test("the trunk body: column, limbs and twigs as tubes, a dead zone of stubs and drooping dead branches", () => {
  const names = lines.map((l) => l.name);
  assert.equal(names[0], "trunk");
  const limbs = names.filter((n) => /^limb\d+$/.test(n));
  const twigs = names.filter((n) => /^limb\d+\./.test(n));
  const stubs = names.filter((n) => /^stub\d+$/.test(n));
  const dead = names.filter((n) => /^dead\d+$/.test(n));
  assert.ok(limbs.length >= 20, `limbs ${limbs.length}`);
  assert.ok(twigs.length >= limbs.length * 4, `twigs ${twigs.length}`);
  assert.ok(stubs.length >= 6 && dead.length >= 4);
  // the dead zone stays in its stated heights; live limbs in the crown
  for (const l of lines)
    if (/^(stub|dead)\d+$/.test(l.name)) assert.ok(l.path[0][1] >= 2 && l.path[0][1] <= 12);
    else if (/^limb\d+$/.test(l.name)) assert.ok(l.path[0][1] >= 30 * 0.45 - 1e-6);
  // dead branches droop: their tips are below their bases
  for (const l of lines.filter((l) => /^dead\d+$/.test(l.name)))
    assert.ok(l.path[l.path.length - 1][1] < l.path[0][1]);
  // every thin limb survives in the mesh: regions of limbs, twigs, dead and stubs exist
  const regions = r.mesh.regions.map((g) => g.name.split("~")[0]);
  for (const n of ["wood:trunk", "wood:limb", "wood:twig", "wood:dead", "wood:stub"])
    assert.ok(regions.includes(n), n);
});

test("limbs are longest low in the crown, droop, and lift their tips", () => {
  const limbs = lines.filter((l) => /^limb\d+$/.test(l.name));
  const reach = (l: (typeof limbs)[number]) => {
    const a = l.path[0], b = l.path[l.path.length - 1];
    return Math.hypot(b[0] - a[0], b[2] - a[2]);
  };
  const low = limbs.filter((l) => l.path[0][1] < 30 * 0.6);
  const high = limbs.filter((l) => l.path[0][1] > 30 * 0.85);
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
  assert.ok(mean(low.map(reach)) > 2 * mean(high.map(reach)));
  // a low limb sags below its base somewhere along it, and its last point is above its lowest
  const sagging = low.filter((l) => {
    const ys = l.path.map((p) => p[1]);
    return Math.min(...ys) < ys[0] - 0.2 && ys[ys.length - 1] > Math.min(...ys);
  });
  assert.ok(sagging.length >= low.length * 0.6, `${sagging.length} of ${low.length}`);
});

test("the root swell is confined to its height and its toes dive under the ground", () => {
  const b = buildTrunk("t", { ...trunk, habit: undefined });
  const P = b.mesh.positions;
  let at0 = 0, at05 = 0, at2 = 0, under = 0;
  for (let i = 0; i < P.length; i += 3) {
    const y = P[i + 1];
    const c = [0.3 * (Math.max(0, y) / 30) ** 2, -0.2 * (Math.max(0, y) / 30) ** 2];
    const d = Math.hypot(P[i] - c[0], P[i + 2] - c[1]);
    if (Math.abs(y) < 0.05) at0 = Math.max(at0, d);
    if (Math.abs(y - 0.5) < 0.05) at05 = Math.max(at05, d);
    if (Math.abs(y - 2) < 0.2) at2 = Math.max(at2, d);
    if (y < -0.3) under = Math.max(under, d);
  }
  assert.ok(at0 > trunkRadius(trunk as never, 0) * 1.15, `ground ${at0}`);
  assert.ok(at05 < at0 && at2 < at05, `${at0} ${at05} ${at2}`);
  assert.ok(at2 < trunkRadius(trunk as never, 2) * 1.12, `2 m ${at2}`);
  assert.ok(under > at0, `toes dive outward under the ground ${under} > ${at0}`);
});

test("cards: thousands of triangles, every corner clear of the trunk", () => {
  const T = cards.mesh.triangles.length / 3;
  assert.ok(T > 20000, `${T} triangles`);
  assert.equal(cards.uv.length, T * 6);
  assert.equal(cards.normals.length, T * 9);
  assert.equal(cards.colours.length, T * 9);
  assert.equal(cards.sway.length, T * 3);
  const P = cards.mesh.positions;
  const tr = lines[0];
  let worst = Infinity;
  for (let i = 0; i < P.length; i += 3) {
    const y = P[i + 1];
    let k = 1;
    while (k < tr.path.length - 1 && tr.path[k][1] < y) k++;
    const a = tr.path[k - 1], b = tr.path[k];
    const u = Math.max(0, Math.min(1, (y - a[1]) / (b[1] - a[1])));
    const cx = a[0] + (b[0] - a[0]) * u, cz = a[2] + (b[2] - a[2]) * u;
    const rr = tr.radius[k - 1] + (tr.radius[k] - tr.radius[k - 1]) * u;
    worst = Math.min(worst, Math.hypot(P[i] - cx, P[i + 2] - cz) - rr);
  }
  assert.ok(worst > 0, `a card corner ${worst} m from the trunk's surface`);
  // bent normals lean outward and up: most have a positive y
  let up = 0;
  for (let i = 1; i < cards.normals.length; i += 3) if (cards.normals[i] > 0) up++;
  assert.ok(up / (cards.normals.length / 3) > 0.9);
});

test("cards cover the crown from below and from the side, with gaps", () => {
  const below = openShare(cards.mesh.positions, cards.mesh.triangles, [0, 1, 0]);
  const side = openShare(cards.mesh.positions, cards.mesh.triangles, [1, 0, 0]);
  assert.ok(below < 0.35, `open from below ${below}`);
  assert.ok(side < 0.6, `open from the side ${side}`);
  assert.ok(below > 0.0 || side > 0.0);
});

test("the trunk's tiling UVs run unbroken: v turns little between neighbouring faces", () => {
  const wood = r.mesh;
  const uv = columnUVs(wood, {
    metres: 2,
    lines: lines.map((l) => ({ path: l.path, radius: l.radius })),
    trunk: (n) => /:trunk/.test(n),
  });
  const t = uvTurn(wood, uv.uv, (n) => /:trunk/.test(n));
  assert.ok(t.pairs > 10000);
  assert.ok(t.max < 30, `max ${t.max} deg`);
  assert.ok(t.p99 < 8, `p99 ${t.p99} deg`);
  assert.match(uv.words, /tiles for its whole height/);
});
