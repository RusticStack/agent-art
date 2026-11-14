// Facets as panels on view-driven bodies of the generated craft: one or two flat faces per panel
// between two kept corner lines and two kept stations, the corner lines straight from station to
// station, both halves faceted the same, the deviation from the smooth body within the tolerance,
// and the reply with the count of flat faces and the largest deviation.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import { flatFaces } from "../../../src/core3d/soft/fvloft.ts";
import { craftReferences } from "./viewcraft.ts";

const set = craftReferences(fs.mkdtempSync(path.join(os.tmpdir(), "panels-")), {
  origin: true,
  v3: true,
});

const pod = (facets?: unknown) =>
  buildFromViews(
    "pod",
    {
      plan: "top_pod",
      profile: "left_pod",
      centre: "own",
      section: { front: "front_pod", rear: "back_pod" },
      ends: { front: { outline: "front_intake", depth: -0.3 } },
      ...(facets ? { facets } : {}),
    } as never,
    { refs: set.refs },
  );

const numbers = (report: string[]) => {
  const l = report.find((x) => x.startsWith("facets (panels"));
  assert.ok(l, report.join("\n"));
  const m =
    /(\d+) flat faces, (\d+) triangles; (\d+) of \d+ stations and (\d+) of \d+ corner lines.*deviation from the smooth body ([\d.]+) m/.exec(
      l,
    );
  assert.ok(m, l);
  return {
    faces: +m[1],
    triangles: +m[2],
    stations: +m[3],
    lines: +m[4],
    dev: +m[5],
  };
};

test("panels: valid, the reply gives flat faces and the largest deviation within the tolerance", () => {
  for (const [size, tolerance] of [
    [1.2, 0.05],
    [0.6, 0.02],
  ]) {
    const b = pod({ method: "panels", size, tolerance });
    assert.ok(b.mesh.check?.ok, b.report.slice(0, 2).join("\n"));
    const n = numbers(b.report);
    assert.ok(
      n.dev <= tolerance + 1e-3,
      `deviation ${n.dev} over ${tolerance}`,
    );
    assert.equal(n.faces, flatFaces(b.mesh));
    // one or two faces per panel along the sides: at most two triangles per panel, plus the ends
    const sideMax = 2 * (n.stations - 1) * n.lines;
    assert.ok(
      n.triangles <= sideMax + 4 * n.lines + 20,
      `${n.triangles} > ${sideMax}`,
    );
  }
  // larger panels: fewer faces than smaller ones, and fewer than the smooth loft's triangles
  const big = numbers(
    pod({ method: "panels", size: 1.2, tolerance: 0.05 }).report,
  );
  const small = numbers(
    pod({ method: "panels", size: 0.6, tolerance: 0.02 }).report,
  );
  assert.ok(big.faces < small.faces, `${big.faces} vs ${small.faces}`);
  assert.ok(small.triangles < pod().mesh.triangles.length / 3);
});

test("panels: each corner line is straight from kept station to kept station, both halves alike", () => {
  const b = pod({ method: "panels", size: 0.6, tolerance: 0.02 });
  const n = numbers(b.report);
  const chines = b.lines.filter(
    (l) => l.kind === "chine" || l.kind === "crease",
  );
  assert.ok(chines.length >= 2);
  // every corner line has one point per kept station (no zigzag between them), and each of its
  // stretches is an edge of the mesh
  const P = b.mesh.positions;
  const T = b.mesh.triangles;
  const key = (p: number[]) => p.map((x) => x.toFixed(5)).join(",");
  const vid = new Map<string, number>();
  for (let v = 0; v < P.length / 3; v++)
    vid.set(key([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]), v);
  const edges = new Set<string>();
  for (let t = 0; t < T.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = T[t + e];
      const c = T[t + ((e + 1) % 3)];
      edges.add(a < c ? `${a},${c}` : `${c},${a}`);
    }
  for (const l of chines) {
    assert.ok(
      l.points.length <= n.stations,
      `${l.name}: ${l.points.length} points`,
    );
    for (let i = 0; i + 1 < l.points.length; i++) {
      const a = vid.get(key(l.points[i]));
      const c = vid.get(key(l.points[i + 1]));
      if (a === undefined || c === undefined || a === c) continue;
      assert.ok(
        edges.has(a < c ? `${a},${c}` : `${c},${a}`),
        `${l.name} stretch ${i}`,
      );
    }
  }
  // both halves: every side triangle has a mirror image about the body's middle plane (the flat
  // caps at the ends are cut by ear clipping and are left out)
  const cap = (t: number) =>
    /:(nose|tail)$/.test(b.mesh.regions[b.mesh.region[t / 3]].name);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < P.length; i += 3) {
    lo = Math.min(lo, P[i]);
    hi = Math.max(hi, P[i]);
  }
  const c = (lo + hi) / 2;
  const cent = (t: number, mx: boolean) => {
    const q = [0, 1, 2].map(
      (k) => [0, 1, 2].reduce((s, j) => s + P[T[t + j] * 3 + k], 0) / 3,
    );
    if (mx) q[0] = 2 * c - q[0];
    return q.map((x) => x.toFixed(3)).join(",");
  };
  const all = new Set<string>();
  for (let t = 0; t < T.length; t += 3) all.add(cent(t, false));
  let miss = 0;
  for (let t = 0; t < T.length; t += 3)
    if (!cap(t) && !all.has(cent(t, true))) miss++;
  assert.equal(miss, 0, `${miss} triangles without a mirror image`);
});
