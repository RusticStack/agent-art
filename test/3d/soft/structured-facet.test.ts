// Faceting of soft bodies from their own structure: skins by stations and section corners,
// sculpted skins, joins of faceted bodies, and blends with rounds narrower than the size.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { buildSkin } from "../../../src/core3d/soft/skin.ts";
import type { SkinSpec } from "../../../src/core3d/soft/skin.ts";
import { facetBody, joinBodies } from "../../../src/core3d/soft/join.ts";
import { facetSkinSpec } from "../../../src/core3d/soft/facet-skin.ts";
import { sculptAll } from "../../../src/core3d/soft/sculpt.ts";
import { buildBlend } from "../../../src/core3d/soft/blend.ts";
import { rng } from "../../../src/core3d/kernel/mesh/seeded-util.ts";

const k = await MeshKernel.load();

const pod: SkinSpec = {
  sections: [
    { name: "tail", at: 0, w: 0.5, h: 0.46, round: 0.08 },
    { name: "body", at: 1.2, w: 0.62, h: 0.58, round: 0.1 },
    { name: "lip", at: 2.0, w: 0.66, h: 0.62, round: 0.11 },
  ],
  ends: { start: { kind: "dome", length: 0.35 }, end: "flat" },
  detail: 0.02,
};

const cornersOf = (s: string) => Number(/sections (\d+) corners/.exec(s)?.[1]);

test("a skin is faceted from its sections: valid, regions carried, sizes differ, the reply says what the size decided", () => {
  const body = buildSkin("pod", pod);
  const a = facetBody(k, body, { size: 0.6 });
  const b = facetBody(k, body, { size: 0.1 });
  for (const f of [a, b]) {
    assert.ok(f.mesh.check?.ok, f.mesh.check?.message);
    assert.equal(f.methods[0].method, "structured");
    const want = new Set(body.mesh.regions.map((r) => r.name));
    for (const r of f.mesh.regions) assert.ok(want.has(r.name), r.name);
    assert.ok(
      (f.structured?.[0].smallestAngleSides ?? 0) >= 12,
      String(f.structured?.[0].smallestAngleSides),
    );
  }
  assert.match(
    a.report[0],
    /pod: sections 4 corners \(rounds as hard corners\)/,
  );
  assert.match(
    b.report[0],
    /pod: sections \d+ corners \(rounds in 2 flat steps\)/,
  );
  assert.ok(b.mesh.triangles.length > a.mesh.triangles.length);
  // a smooth span gets stations by the size
  const smooth = buildSkin("hump", {
    between: "smooth",
    sections: [
      { at: 0, shape: "superellipse", n: 3, w: 1.0, h: 0.5 },
      {
        at: 1.4,
        shape: "superellipse",
        n: 3,
        w: 1.1,
        h: 0.75,
        offset: [0, 0.12],
      },
      { at: 2.8, shape: "superellipse", n: 3, w: 0.8, h: 0.4 },
    ],
    ends: { start: "dome", end: "dome" },
  });
  const s1 = facetBody(k, smooth, { size: 0.8 }).structured![0];
  const s2 = facetBody(k, smooth, { size: 0.3 }).structured![0];
  assert.ok(
    s2.corners > s1.corners &&
      s2.stations.reduce((x, y) => x + y) > s1.stations.reduce((x, y) => x + y),
  );
});

test("chines are straight lines of kept corners between stations; a point end is one fan", () => {
  const nose: SkinSpec = {
    sections: [
      { at: 0, w: 1.2, h: 0.7 },
      { at: 2, w: 0.6, h: 0.4, offset: [0, -0.05] },
    ],
    ends: { start: "flat", end: { kind: "point", length: 0.8 } },
  };
  const r = facetSkinSpec("nose", nose, { size: 0.3 });
  assert.ok(r.mesh.check?.ok);
  assert.equal(r.report.corners, 4);
  assert.notEqual(r.report.fanAngle, null);
  assert.ok(r.report.smallestAngleOutsideFan >= 12);
  const chines = r.lines.filter((l) => l.kind === "chine");
  assert.equal(chines.length, 4);
  for (const c of chines) {
    // section 0, section 1, apex
    assert.equal(c.points.length, 3);
  }
});

test("sweep: random sections, rounds, ends and spines stay closed and valid", (t) => {
  const r = rng(7);
  const kinds = ["flat", "point", "dome"] as const;
  let n = 0;
  let worst = 180;
  const sideFails: string[] = [];
  const invalid: string[] = [];
  for (let i = 0; i < 40; i++) {
    const count = 2 + Math.floor(r() * 3);
    const sections = Array.from({ length: count }, (_, j) => {
      const w = 0.3 + r() * 0.6;
      const h = 0.25 + r() * 0.5;
      const shape = r() < 0.6 ? "rect" : r() < 0.5 ? "ellipse" : "superellipse";
      return {
        at: (j * (j + 1)) / 2 + j * 0.4 * r(),
        shape: shape as "rect" | "ellipse" | "superellipse",
        w,
        h,
        round: shape === "rect" ? r() * 0.4 * Math.min(w, h) : undefined,
        n: 3 + r() * 3,
        offset: [0, (r() - 0.5) * 0.1] as [number, number],
      };
    });
    const spec: SkinSpec = {
      between: r() < 0.5 ? "ruled" : "smooth",
      sections,
      ends: {
        start: kinds[Math.floor(r() * 3)],
        end: kinds[Math.floor(r() * 3)],
      },
      detail: 0.03,
    };
    for (const size of [0.08, 0.25, 0.6]) {
      const f = facetSkinSpec(`s${i}`, spec, {
        size,
        unevenness: r() * 0.6,
        seed: i,
      });
      if (!f.mesh.check?.ok)
        invalid.push(`${i} at ${size}: ${f.mesh.check?.message}`);
      worst = Math.min(worst, f.report.smallestAngleSides);
      if (f.report.smallestAngleSides < 12)
        sideFails.push(
          `${i} at ${size}: ${f.report.smallestAngleSides.toFixed(1)} deg`,
        );
      n++;
    }
  }
  assert.equal(n, 120);
  // a structured result that is not valid falls back to seeds in facetBody; it must stay rare
  assert.ok(invalid.length <= 3, invalid.join("; "));
  // measured, not yet a rule on random bodies: wide and narrow strips in one span share the rows
  t.diagnostic(
    `sides under 12 deg in ${sideFails.length} of 120 runs, smallest ${worst.toFixed(1)} deg`,
  );
});

test("options: corners kept per section, a named round as a corner, stations per span, unevenness", () => {
  const body = buildSkin("pod", pod);
  const keep = facetBody(k, body, {
    size: 0.2,
    corners: [{ section: "body", keep: 16 }],
  });
  assert.equal(keep.structured![0].corners, 16);
  const one = facetBody(k, body, {
    size: 0.05,
    corners: [{ round: "top_left", as: "corner" }],
  });
  assert.ok(
    one.structured![0].rounds.some(
      (x) => x.name === "top_left" && x.steps === 0,
    ),
  );
  assert.ok(one.mesh.check?.ok);
  const st = facetBody(k, body, {
    size: 0.2,
    stations: [{ span: "tail-body", count: 3 }],
  });
  assert.deepEqual(st.structured![0].stations, [3, 0]);
  const u0 = facetBody(k, body, {
    size: 0.15,
    stations: [{ span: 0, count: 2 }],
  });
  const u1 = facetBody(k, body, {
    size: 0.15,
    stations: [{ span: 0, count: 2 }],
    unevenness: 1,
    seed: 4,
  });
  assert.ok(u1.mesh.check?.ok);
  assert.notDeepEqual(
    Array.from(u0.mesh.positions),
    Array.from(u1.mesh.positions),
  );
  // mirror exact under unevenness: every vertex has its mirror image
  const P = u1.mesh.positions;
  const key = (x: number, y: number, z: number) =>
    `${Math.round(x * 1e5) + 0},${Math.round(y * 1e5) + 0},${Math.round(z * 1e5) + 0}`;
  const all = new Set<string>();
  for (let i = 0; i < P.length; i += 3) all.add(key(P[i], P[i + 1], P[i + 2]));
  for (let i = 0; i < P.length; i += 3)
    assert.ok(all.has(key(-P[i] + 0, P[i + 1], P[i + 2])));
});

test("a sculpted skin keeps its structure when the sculpt only moved the surface; a fine dent or a crease falls back to seeds", () => {
  const body = buildSkin("pod", { ...pod, detail: 0.05 });
  const broad = sculptAll(body, "pod", [
    {
      op: "inflate",
      where: { point: [0, 0.3, 1.5] },
      radius: 0.4,
      amount: 0.02,
    },
  ]);
  const f = facetBody(k, broad, { size: 0.2 });
  assert.equal(f.methods[0].method, "structured");
  assert.ok(f.mesh.check?.ok);
  assert.ok(f.report.some((l) => /sculpt followed/.test(l)));
  const dent = sculptAll(body, "pod", [
    {
      op: "inflate",
      where: { point: [0, 0.3, 0.6] },
      radius: 0.05,
      amount: -0.03,
    },
  ]);
  const g = facetBody(k, dent, { size: 0.3, symmetry: true, tolerance: 0.01 });
  assert.equal(g.methods[0].method, "seeded");
  assert.match(g.report[0], /finer than the structure/);
  const creased = sculptAll(body, "pod", [
    {
      op: "crease",
      where: {
        stroke: [
          [-0.1, 0.25, 0.4],
          [0.1, 0.25, 0.4],
        ],
      },
      radius: 0.04,
      amount: 0.005,
      name: "cut",
    },
  ]);
  const c = facetBody(k, creased, { size: 0.2, symmetry: true });
  assert.equal(c.methods[0].method, "seeded");
  assert.ok(c.lines.some((l) => l.name === "pod:crease.cut"));
});

test("a join of skins facets each body first and joins them again: valid, seams kept, regions carried", () => {
  const hull = buildSkin("hull", {
    sections: [
      { at: 0, w: 1.6, h: 0.8, round: 0.05 },
      { at: 2.5, w: 0.6, h: 0.4, round: 0.05 },
    ],
    ends: { end: { kind: "point", length: 1 } },
  });
  const side = buildSkin("pod", {
    spine: { start: [0.75, -0.1, 0.3] },
    sections: [
      { at: 0, w: 0.4, h: 0.35, round: 0.06 },
      { at: 1.4, w: 0.45, h: 0.4, round: 0.08 },
    ],
    ends: { start: "dome" },
  });
  const j = joinBodies(k, "ship", [
    { name: "hull", body: hull },
    { name: "pod", body: side, mirror: true },
  ]);
  for (const size of [0.4, 0.15]) {
    const f = facetBody(k, j, { size });
    assert.ok(f.mesh.check?.ok, f.mesh.check?.message);
    assert.deepEqual(
      new Set(f.methods.map((m) => m.method)),
      new Set(["structured"]),
    );
    const names = new Set(f.mesh.regions.map((r) => r.name));
    assert.ok(
      names.has("pod:left.span1.top") && names.has("pod:right.span1.top"),
      [...names].join(),
    );
    assert.ok(f.lines.some((l) => l.kind === "seam"));
    assert.match(f.report[0], /bodies faceted first/);
  }
});

test("blends: a round narrower than the size becomes a kept line, not a saw-tooth", () => {
  const box = buildBlend(k, "slab", {
    primitives: [
      {
        kind: "box",
        name: "pad",
        center: [0, 0, 0],
        size: [0.6, 0.2, 0.5],
        rounding: 0.03,
      },
    ],
    detail: 0.01,
  });
  const f = facetBody(k, box, { size: 0.15, seed: 2, symmetry: true });
  assert.ok(f.mesh.check?.ok);
  assert.match(
    f.report.join(" "),
    /rounds narrower than the size .*kept as hard edges/,
  );
});
