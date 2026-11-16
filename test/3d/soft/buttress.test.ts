// Buttress roots and trunk ends: a flange that stands on a root and sweeps down from the trunk, a
// trunk cut flat on top, roots that taper and snake, hollows between flanges, a root plate region,
// the frame lines handed out for the bark; and the displacement and flute fixes that kept the
// grid's surface from crossing itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import { refsOf } from "../../../src/core3d/ref/refset.ts";
import { untangle } from "../../../src/core3d/soft/field-body.ts";

const kernel = await MeshKernel.load();
const refs = refsOf(createDoc({ name: "t" }).doc);
const craft = (bodies: object[]) =>
  buildCraft("t", { bodies, compare: "none", walls: false } as never, {
    refs,
    kernel,
  });

type V3 = [number, number, number];
const root = (name: string, a: number, flange: boolean): object => {
  const c = Math.cos(a),
    s = Math.sin(a);
  return {
    name,
    from: "trunk",
    path: [
      [c * 0.4, 0.5, s * 0.4],
      [c * 1.2, 0.25, s * 1.2],
      [c * 2.2, 0.1, s * 2.2],
      [c * 3, -0.3, s * 3],
    ] as V3[],
    radius: [0.3, 0.2, 0.14, 0.08],
    blend: 0.3,
    end: "taper",
    ...(flange
      ? { flange: { top: 1.8, thickness: 0.24, edge: 0.1, reach: 1.6 } }
      : {}),
  };
};
const tree = (extra: object = {}) => ({
  name: "tree",
  kind: "branches",
  spec: {
    branches: [
      {
        name: "trunk",
        path: [
          [0, -0.3, 0],
          [0, 1.5, 0],
          [0, 3, 0],
        ],
        radius: [0.8, 0.7, 0.65],
        end: "cut",
        hollows: { depth: 0.15, to: 2 },
      },
      root("root1", 0, true),
      root("root2", 2.1, true),
      root("root3", 4.2, false),
    ],
    ground: { y: 0, depth: 0.2 },
    facets: { size: 0.16 },
    seed: 2,
    ...extra,
  },
});

const ys = (m: { positions: Float64Array }) => {
  const y: number[] = [];
  for (let i = 1; i < m.positions.length; i += 3) y.push(m.positions[i]);
  return y;
};

test("flanges sweep down from the trunk into their roots; the top is cut flat; one valid body", () => {
  const r = craft([tree()]);
  const m = r.mesh;
  assert.ok(m.check?.ok, m.check?.message ?? "");
  const head = r.report.join("\n");
  assert.match(
    head,
    /flanges: root1 \(top [\d.]+ m, down to it [\d.]+ m out from the parent's surface/,
  );
  assert.match(
    head,
    /ends: trunk end cut flat at \[0, 3, 0\] m, radius 0\.65 m: a next piece or a crown joins there/,
  );
  assert.match(head, /root1 end tapers to a point/);
  assert.match(head, /hollows: trunk narrows by up to 15 %/);
  const names = m.regions.map((x) => x.name).join(",");
  assert.match(names, /tree:root1\.flange/);
  // the top is flat: many vertices sit at the cut height, none above it
  const y = ys(m);
  const top = Math.max(...y);
  assert.ok(Math.abs(top - 3) < 0.03, `top at ${top}`);
  assert.ok(
    y.filter((v) => Math.abs(v - top) < 0.01).length >= 6,
    "a flat cap, not a dome",
  );
  // the flange stands high above the root near the trunk: material over the root at 1 m out, 1 m up
  let high = 0;
  const P = m.positions;
  for (let i = 0; i < P.length; i += 3)
    if (P[i] > 0.85 && P[i] < 1.4 && Math.abs(P[i + 2]) < 0.3 && P[i + 1] > 0.9)
      high++;
  assert.ok(high > 0, "flange material above root1 at 1 m out");
  // frames: the lines as built, with the flange, for a bark pattern
  const fr = (
    r.craft as { frames?: Record<string, { name: string; flange?: object }[]> }
  ).frames;
  assert.ok(fr?.tree, "craft.frames.tree");
  assert.ok(fr!.tree.find((l) => l.name === "root1")?.flange);
  assert.equal(fr!.tree.find((l) => l.name === "root3")?.flange, undefined);
});

test("same seed, same body; another seed varies the flanges", () => {
  const a = craft([tree()]).mesh;
  const b = craft([tree()]).mesh;
  assert.deepEqual(Array.from(a.positions), Array.from(b.positions));
  const c = craft([tree({ seed: 9 })]).report.join("\n");
  const d = craft([tree()]).report.join("\n");
  assert.notEqual(c.match(/flanges: .*/)?.[0], d.match(/flanges: .*/)?.[0]);
});

test("a snaking root is resampled; a flange on an upright branch is refused with the call that works", () => {
  const t = tree();
  (t.spec.branches[3] as { wander?: object }).wander = {
    amplitude: 0.2,
    wavelength: 1,
    seed: 3,
  };
  const r = craft([t]);
  assert.match(r.report.join("\n"), /root3 snakes 0\.2 m either way over 1 m/);
  const fr = (
    r.craft as { frames?: Record<string, { name: string; path: V3[] }[]> }
  ).frames!;
  assert.ok(fr.tree.find((l) => l.name === "root3")!.path.length > 4);
  const bad = tree();
  (bad.spec.branches[0] as { flange?: object }).flange = {
    top: 3,
    thickness: 0.2,
  };
  assert.throws(
    () => craft([bad]),
    /a flange stands on a branch that leaves another/,
  );
});

test("a root plate: faces near the trunk's start that look back take their own region", () => {
  const r = craft([
    {
      name: "fallen",
      kind: "branches",
      spec: {
        branches: [
          {
            name: "trunk",
            path: [
              [0, 1, 0],
              [3, 1, 0],
            ],
            radius: 0.7,
            end: "torn",
            plate: { depth: 0.5, material: "soil" },
          },
          {
            name: "r1",
            from: "trunk",
            path: [
              [0.2, 1, 0.3],
              [-0.3, 1, 1.4],
            ],
            radius: [0.25, 0.1],
            end: "torn",
          },
        ],
        facets: { size: 0.12 },
        material: "wood",
      },
    },
  ]);
  assert.ok(r.mesh.check?.ok, r.mesh.check?.message ?? "");
  const head = r.report.join("\n");
  assert.match(
    head,
    /plate: \d+ triangles within 0\.5 m of trunk's start, facing back along it, are region fallen:trunk\.plate \(soil\)/,
  );
  assert.match(head, /trunk end torn into splinters/);
  assert.ok(r.mesh.regions.some((g) => g.name === "fallen:trunk.plate~soil"));
});

test("the root plate stays on the trunk's own end: no plate face on a root stub", () => {
  const r = craft([
    {
      name: "fallen",
      kind: "branches",
      spec: {
        branches: [
          {
            name: "trunk",
            path: [
              [0, 1.2, 0],
              [3, 1.2, 0],
            ],
            radius: 0.8,
            plate: { depth: 0.8, material: "soil" },
          },
          ...[0, 1, 2, 3].map((i) => {
            const a = (i / 4) * Math.PI * 2 + 0.4;
            return {
              name: `r${i}`,
              from: "trunk",
              path: [
                [0.3, 1.2 + Math.cos(a) * 0.5, Math.sin(a) * 0.5],
                [-0.5, 1.2 + Math.cos(a) * 1.6, Math.sin(a) * 1.6],
              ],
              radius: [0.25, 0.14],
              blend: 0.3,
              end: "torn",
            };
          }),
        ],
        facets: { size: 0.1 },
        material: "wood",
      },
    },
  ]);
  const m = r.mesh;
  const plate = m.regions.findIndex((g) => g.name.includes(".plate"));
  assert.ok(plate >= 0);
  // no plate face lies on a root stub: farther than the stub's start radius from the trunk's axis
  // and nearer to a root's centre line than to the trunk's end
  const P = m.positions;
  let onStub = 0;
  for (let t = 0; t < m.triangles.length / 3; t++) {
    if (m.region[t] !== plate) continue;
    const c = [0, 1, 2].map(
      (k) =>
        (P[m.triangles[t * 3] * 3 + k] +
          P[m.triangles[t * 3 + 1] * 3 + k] +
          P[m.triangles[t * 3 + 2] * 3 + k]) /
        3,
    );
    if (Math.hypot(c[1] - 1.2, c[2]) > 1.25) onStub++;
  }
  assert.equal(onStub, 0, `${onStub} plate faces out on the root stubs`);
});

test("a torn end breaks into low splinters, not a tall point", () => {
  for (const seed of [1, 2, 3, 4]) {
    const r = craft([
      {
        name: "log",
        kind: "branches",
        spec: {
          branches: [
            {
              name: "trunk",
              path: [
                [0, 1, 0],
                [3, 1, 0],
              ],
              radius: 0.8,
              end: "torn",
            },
          ],
          resolution: 0.05,
          facets: { size: 0.1 },
          seed,
        },
      },
    ]);
    const P = r.mesh.positions;
    let far = -Infinity,
      near = Infinity;
    for (let i = 0; i < P.length; i += 3)
      if (Math.hypot(P[i + 1] - 1, P[i + 2]) < 0.5) {
        if (P[i] > 2) far = Math.max(far, P[i]);
      }
    for (let i = 0; i < P.length; i += 3)
      if (P[i] > 2.5 && Math.hypot(P[i + 1] - 1, P[i + 2]) < 0.5)
        near = Math.min(near, P[i]);
    // the splinters stand at most 0.3 of the radius past the end, the end sinks at most as much
    assert.ok(
      far - 3 < 0.24,
      `seed ${seed}: a point ${(far - 3).toFixed(3)} m past the end`,
    );
    assert.ok(
      near > 2.7,
      `seed ${seed}: the end sinks to ${near.toFixed(3)} m`,
    );
  }
});

test("a stub's end grain stays on the stub: no trunk face beyond its end plane joins it", () => {
  const r = craft([
    {
      name: "log",
      kind: "branches",
      spec: {
        branches: [
          {
            name: "trunk",
            path: [
              [-4, 0.4, 0],
              [4, 0.4, 0],
            ],
            radius: 0.42,
            end: "cut",
          },
          {
            name: "stub",
            from: "trunk",
            path: [
              [-1.5, 0.6, 0.15],
              [-1.1, 0.95, 0.45],
            ],
            radius: [0.12, 0.08],
            blend: 0.08,
            end: "torn",
          },
        ],
        facets: { size: 0.1 },
        material: "bark",
      },
    },
  ]);
  const m = r.mesh;
  const end = m.regions.findIndex((g) => g.name.startsWith("log:stub.end"));
  assert.ok(end >= 0);
  const P = m.positions;
  let out = 0;
  for (let t = 0; t < m.triangles.length / 3; t++) {
    if (m.region[t] !== end) continue;
    const c = [0, 1, 2].map(
      (k) =>
        (P[m.triangles[t * 3] * 3 + k] +
          P[m.triangles[t * 3 + 1] * 3 + k] +
          P[m.triangles[t * 3 + 2] * 3 + k]) /
        3,
    );
    if (Math.hypot(c[0] + 1.1, c[1] - 0.95, c[2] - 0.45) > 0.25) out++;
  }
  assert.equal(out, 0, `${out} end-grain faces away from the stub's end`);
});

test("hollows with a steep wall: deeper right beside each flange", () => {
  const radiusNear = (wall?: number) => {
    const t = tree();
    (t.spec.branches[0] as { hollows: object }).hollows = {
      depth: 0.3,
      to: 2.5,
      ...(wall !== undefined ? { wall } : {}),
    };
    const r = craft([t]);
    if (wall !== undefined)
      assert.match(
        r.report.join("\n"),
        /full depth 30 % of the way from a flange/,
      );
    // least trunk radius at 0.3 to 1.2 m up, 20 to 50 degrees round from root1's flange (angle 0)
    const P = r.mesh.positions;
    let least = Infinity;
    for (let i = 0; i < P.length; i += 3) {
      const a = Math.atan2(P[i + 2], P[i]);
      if (P[i + 1] > 0.3 && P[i + 1] < 1.2 && a > 0.35 && a < 0.9)
        least = Math.min(least, Math.hypot(P[i], P[i + 2]));
    }
    return least;
  };
  const soft = radiusNear(),
    steep = radiusNear(0.3);
  assert.ok(
    steep < soft - 0.04,
    `steep ${steep.toFixed(3)} m, soft ${soft.toFixed(3)} m`,
  );
});

test("a fluted trunk with displacement and fins: the grid's surface no longer crosses itself", () => {
  const r = craft([
    {
      name: "foot",
      kind: "branches",
      spec: {
        branches: [
          {
            name: "trunk",
            path: [
              [0, -0.5, 0],
              [0, 1.5, 0],
              [0, 3, 0],
            ],
            radius: [1.2, 0.9, 0.8],
            flutes: { count: 9, depth: 0.08 },
            fins: [{ angle: 30, reach: [1.4, 0.4, 0], thickness: 0.25 }],
          },
        ],
        ground: { y: 0, depth: 0.3 },
        displace: {
          kind: "furrows",
          depth: 0.08,
          wavelength: 0.6,
          stretch: 6,
          seed: 2,
        },
        facets: false,
      },
    },
  ]);
  assert.ok(r.mesh.check?.ok, r.mesh.check?.message ?? "");
});

test("untangle smooths a fold out of a closed surface", () => {
  // a round ball with one vertex pushed through to the far side
  const nu = 12,
    nv = 8;
  const P: number[] = [0, 1, 0, 0, -1, 0];
  for (let j = 1; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const v = (j / nv) * Math.PI,
        u = (i / nu) * 2 * Math.PI;
      P.push(Math.sin(v) * Math.cos(u), Math.cos(v), Math.sin(v) * Math.sin(u));
    }
  const at = (j: number, i: number) => 2 + (j - 1) * nu + (i % nu);
  const T: number[] = [];
  for (let i = 0; i < nu; i++) {
    T.push(0, at(1, i + 1), at(1, i));
    T.push(1, at(nv - 1, i), at(nv - 1, i + 1));
    for (let j = 1; j + 1 < nv; j++)
      T.push(
        at(j, i),
        at(j, i + 1),
        at(j + 1, i + 1),
        at(j, i),
        at(j + 1, i + 1),
        at(j + 1, i),
      );
  }
  const pos = Float64Array.from(P);
  const k = at(4, 0) * 3;
  pos[k] = -1.4;
  const r = untangle(pos, Uint32Array.from(T), 8);
  assert.ok(r.crossed > 0, "it crossed itself");
  assert.equal(r.left, 0);
});
