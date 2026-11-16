// Branching bodies: a trunk with thin buttress fins and roots that dive under the ground, joined
// by blended unions into one closed body; a branch that starts off its parent named in the reply;
// displacement in the branch's own frame; foliage clumps on the limbs of a branches body.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import { refsOf } from "../../../src/core3d/ref/refset.ts";

const kernel = await MeshKernel.load();
const refs = refsOf(createDoc({ name: "t" }).doc);
const craft = (bodies: object[]) =>
  buildCraft("t", { bodies, compare: "none", walls: false } as never, {
    refs,
    kernel,
  });

const trunk = {
  name: "tree",
  kind: "branches",
  spec: {
    branches: [
      {
        name: "trunk",
        path: [
          [0, -0.4, 0],
          [0, 1.5, 0],
          [0, 4, 0],
        ],
        radius: [0.9, 0.6, 0.45],
        flutes: { count: 10, depth: 0.12 },
        fins: [
          { angle: 0, reach: [1.6, 0.3, 0], thickness: 0.16 },
          { angle: 140, reach: [1.4, 0.2, 0], thickness: 0.16 },
        ],
      },
      {
        name: "root1",
        from: "trunk",
        path: [
          [0, 0.3, 0.6],
          [0.3, 0.05, 1.8],
          [0.5, -0.3, 2.6],
        ],
        radius: [0.3, 0.2, 0.12],
      },
    ],
    ground: { y: 0, depth: 0.2 },
    facets: { size: 0.2 },
  },
};

test("a trunk with thin fins and a root: one closed body, fins, joint and dive in the reply", () => {
  const r = craft([trunk]);
  const m = r.mesh;
  assert.ok(m.check?.ok, m.check?.message ?? "");
  const head = r.report.join("\n");
  assert.match(head, /branches tree: 2 branches \(trunk, root1\), 2 fins/);
  assert.match(head, /thinnest wall 0\.08 m \(fin 0 of trunk\)/);
  assert.match(head, /joints blended: root1 from trunk/);
  assert.match(head, /root1 dives under the ground/);
  // the fins reach out: the box is wider than the trunk's own 1.8 m
  let xmax = -Infinity,
    ymin = Infinity;
  for (let i = 0; i < m.positions.length; i += 3) {
    xmax = Math.max(xmax, m.positions[i]);
    ymin = Math.min(ymin, m.positions[i + 1]);
  }
  assert.ok(xmax > 2.2, `fin reaches x ${xmax}`);
  assert.ok(
    Math.abs(ymin + 0.2) < 0.06,
    `cut flat 0.2 m under the ground: ${ymin}`,
  );
  // regions name the branches and fins
  const names = m.regions.map((x) => x.name).join(",");
  assert.match(names, /tree:trunk/);
  assert.match(names, /tree:trunk\.fin0/);
  assert.match(names, /tree:root1/);
});

test("a branch that starts off its parent is named, not stuck on", () => {
  const spec = structuredClone(trunk);
  (spec.spec.branches[1] as { path: number[][] }).path[0] = [0, 2, 3];
  const r = craft([spec]);
  assert.match(
    r.report.join("\n"),
    /not blended: root1 starts .* m off trunk's surface/,
  );
});

test("displacement in the branch frame moves the surface by real metres", () => {
  const plain = craft([{ ...trunk, spec: { ...trunk.spec, facets: false } }]);
  const disp = craft([
    {
      ...trunk,
      spec: {
        ...trunk.spec,
        facets: false,
        displace: { kind: "furrows", depth: 0.1, wavelength: 0.4, stretch: 6 },
      },
    },
  ]);
  assert.match(disp.report.join("\n"), /displaced: furrows, 0\.1 m deep/);
  // the furrowed trunk is smaller in volume (grooves cut in)
  const vol = (m: typeof plain.mesh) => {
    let v = 0;
    const P = m.positions,
      T = m.triangles;
    for (let t = 0; t < T.length; t += 3) {
      const a = T[t] * 3,
        b = T[t + 1] * 3,
        c = T[t + 2] * 3;
      v +=
        (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) -
          P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) +
          P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) /
        6;
    }
    return v;
  };
  assert.ok(
    vol(disp.mesh) < vol(plain.mesh) * 0.99,
    `${vol(disp.mesh)} vs ${vol(plain.mesh)}`,
  );
});

test("foliage fills a crown from the limbs of a branches body", () => {
  const r = craft([
    {
      name: "crown",
      kind: "branches",
      spec: {
        branches: [
          {
            name: "stem",
            path: [
              [0, 0, 0],
              [0, 3, 0],
            ],
            radius: [0.25, 0.15],
          },
          {
            name: "l1",
            from: "stem",
            path: [
              [0, 2, 0],
              [1.8, 2.8, 0],
            ],
            radius: [0.1, 0.05],
          },
          {
            name: "l2",
            from: "stem",
            path: [
              [0, 2.4, 0],
              [-1.5, 3.2, 0.6],
            ],
            radius: [0.1, 0.05],
          },
        ],
      },
    },
    {
      name: "leaves",
      kind: "foliage",
      spec: { on: "crown", clump: { size: 0.5, gaps: 0.3 }, seed: 4 },
    },
  ]);
  const head = r.report.join("\n");
  assert.match(head, /foliage leaves: \d+ clumps on 2 limbs of crown/);
  const names = r.mesh.regions.map((x) => x.name).join(",");
  assert.match(names, /leaves:l1/);
  assert.match(names, /leaves:l2/);
});

test("displace on a plain body splits and moves it", () => {
  const r = craft([
    {
      name: "pole",
      kind: "tube",
      spec: {
        path: [
          [0, 0, 0],
          [0, 2, 0],
        ],
        radius: 0.3,
        facets: 12,
      },
      displace: { kind: "lumps", depth: 0.05, wavelength: 0.3 },
    },
  ]);
  assert.match(
    r.report.join("\n"),
    /displace pole: lumps, wavelength 0\.3 m, depth 0\.05 m; moved/,
  );
});
