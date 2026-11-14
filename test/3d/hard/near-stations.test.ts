// A turned body's stations read where a picture shows them: on its near surface. A generated
// turned body is rendered through a perspective camera (a depth-tested raster of its named
// faces); the section edges are read off that render along the axis' image; the same body is
// stated from those readings with on: "near" and rendered again: every edge lands within 1 px.
// Read as places on the axis plane (on: "centre") the same readings put the edges many pixels off.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { nearOnRound } from "../../../src/core3d/hard/near-stations.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";
import type { Basis } from "../../../src/core3d/ref/campairs.ts";
import { project } from "../../../src/core3d/ref/perspective.ts";
import type { V2, V3 } from "../../../src/core3d/ref/perspective.ts";
import { H0, W0, lookAt } from "../ref/perspective-scene.ts";

/** With PROOF set, a reply is printed (the proof run keeps the output). */
const show = (title: string, lines: string[]) => {
  if (process.env.PROOF) console.log([`== ${title}`, ...lines].join("\n"));
};

const cad = await loadCad();
// a camera on the left, high and in front, looking back along the body
const B = lookAt([0.32, 0.14, 0.34], [0, 0, 0.02], 0, 50);
const refs = {
  references: {
    pictures: [
      {
        name: "L",
        file: "L.png",
        view: "perspective",
        mirrored: false,
        kind: "photo",
        size_px: [W0, H0],
        perspective: {
          stands_for: "left",
          basis: B,
          on: { default: "centre", outlines: {} },
        },
      },
    ],
    outlines: [],
  },
};
const A: V3 = [0, 0, 0.15];
const Bx: V3 = [0, 0, -0.15];
// (place along the axis, diameter): a step up at 0.08, a step down at 0.18
const TRUE: [number, number][] = [
  [0, 0.04],
  [0.08, 0.04],
  [0.08, 0.07],
  [0.18, 0.07],
  [0.18, 0.05],
  [0.3, 0.05],
];

/** Face names per pixel of a render (2x supersampled), depth tested. */
function render(mesh: RegionMesh, K = 2): { at: (q: V2) => string } {
  const W = W0 * K;
  const H = H0 * K;
  const Bk: Basis = { ...B, F: B.F * K, cx: B.cx * K, cy: B.cy * K };
  const z = new Float64Array(W * H).fill(Infinity);
  const id = new Int32Array(W * H).fill(-1);
  const P = mesh.positions;
  const T = mesh.triangles;
  const pv: (V2 | null)[] = [];
  const dv: number[] = [];
  for (let i = 0; i < P.length / 3; i++) {
    const X: V3 = [P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!];
    pv.push(project(Bk, X));
    dv.push(
      (X[0] - B.P[0]) * B.f[0] +
        (X[1] - B.P[1]) * B.f[1] +
        (X[2] - B.P[2]) * B.f[2],
    );
  }
  for (let t = 0; t < T.length / 3; t++) {
    const [a, b, c] = [T[t * 3]!, T[t * 3 + 1]!, T[t * 3 + 2]!];
    const pa = pv[a];
    const pb = pv[b];
    const pc = pv[c];
    if (!pa || !pb || !pc) continue;
    const area =
      (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]);
    if (Math.abs(area) < 1e-12) continue;
    const x0 = Math.max(0, Math.floor(Math.min(pa[0], pb[0], pc[0])));
    const x1 = Math.min(W - 1, Math.ceil(Math.max(pa[0], pb[0], pc[0])));
    const y0 = Math.max(0, Math.floor(Math.min(pa[1], pb[1], pc[1])));
    const y1 = Math.min(H - 1, Math.ceil(Math.max(pa[1], pb[1], pc[1])));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const w0 =
          ((pb[0] - px) * (pc[1] - py) - (pb[1] - py) * (pc[0] - px)) / area;
        const w1 =
          ((pc[0] - px) * (pa[1] - py) - (pc[1] - py) * (pa[0] - px)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        // perspective-correct enough at this size: depth by the corners' weights
        const d = w0 * dv[a]! + w1 * dv[b]! + w2 * dv[c]!;
        const k = y * W + x;
        if (d < z[k]!) {
          z[k] = d;
          id[k] = mesh.region[t]!;
        }
      }
  }
  return {
    at: (q) => {
      const x = Math.floor(q[0] * K);
      const y = Math.floor(q[1] * K);
      if (x < 0 || y < 0 || x >= W || y >= H) return "";
      const r = id[y * W + x]!;
      return r < 0 ? "" : mesh.regions[r]!.name;
    },
  };
}

/**
 * The section edges as a reader sees them: along the axis' image from A to B, where each
 * segment's round face starts and ends (pixels, 1/8 px steps).
 */
function edges(mesh: RegionMesh, id: string): V2[] {
  const img = render(mesh);
  const a = project(B, A)!;
  const b = project(B, Bx)!;
  const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 8);
  const at = (i: number): V2 => [
    a[0] + ((b[0] - a[0]) * i) / n,
    a[1] + ((b[1] - a[1]) * i) / n,
  ];
  const first = new Map<number, number>();
  const last = new Map<number, number>();
  for (let i = 0; i <= n; i++) {
    const m = new RegExp(`^${id}:seg(\\d+)\\.round$`).exec(img.at(at(i)));
    if (!m) continue;
    const k = Number(m[1]);
    if (!first.has(k)) first.set(k, i);
    last.set(k, i);
  }
  // front end, the step up (seg1 starts), the step down (seg1 ends), the rear end
  return [
    at(first.get(0)! - 0.5),
    at(first.get(1)! - 0.5),
    at(last.get(1)! + 0.5),
    at(last.get(2)! + 0.5),
  ];
}

function docOf(params: unknown) {
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  return addOps(d0, [
    {
      id: "t",
      kind: "turned",
      solid: "w",
      stage: "form",
      params: params as JsonObject,
      inputs: [],
      names: [],
    },
  ]).doc;
}

test("a ray meets the round surface at its near crossing", () => {
  const h = nearOnRound([1, 0, 0.05], [-1, 0, 0], [0, 0, 0], [0, 0, 1], 0.02);
  assert.ok(h.met);
  assert.ok(Math.abs(h.X[0] - 0.02) < 1e-9 && Math.abs(h.s - 0.05) < 1e-9);
});

test("stations read on the near surface of a perspective render land within 1 px", async () => {
  const b = new HardBuilder(cad, { refs });
  const truth = await b.build(
    docOf({
      axis: [A, Bx],
      stations: TRUE.map(([at, d]) => ({ at, d })),
    }),
  );
  assert.ok(truth.ok, buildReply(truth).join("\n"));
  const seen = edges(
    partMesh(cad, truth.results.get("t") as Part, 0.0002),
    "t",
  );
  // the readings: front end, step up (twice), step down (twice), rear end
  const px = [seen[0]!, seen[1]!, seen[1]!, seen[2]!, seen[2]!, seen[3]!].map(
    (q): V2 => [Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10],
  );
  const stated = (on: string) =>
    docOf({
      axis: [A, Bx],
      stations: {
        on,
        view: "L",
        list: TRUE.map(([, d], i) => ({ at: px[i], d })),
      },
    });
  const off: Record<string, number> = {};
  for (const on of ["near", "centre"]) {
    const r = await b.build(stated(on));
    assert.ok(r.ok, buildReply(r).join("\n"));
    const p = r.results.get("t") as Part;
    if (on === "near") {
      const l = refLines(p).join("\n");
      show("near stations", refLines(p));
      assert.match(
        l,
        /station 1-2 \([\d.]+, [\d.]+\) px on the near surface \(r 35\.0 mm\): at [\d.]+ m along the axis; read on the axis plane it was [\d.]+ m/,
        l,
      );
    }
    const got = edges(partMesh(cad, p, 0.0002), "t");
    off[on] = Math.max(
      ...got.map((q, i) => Math.hypot(q[0] - seen[i]![0], q[1] - seen[i]![1])),
    );
  }
  assert.ok(off.near! < 1, `near: ${off.near!.toFixed(2)} px`);
  assert.ok(
    off.centre! > 10,
    `on the axis plane: ${off.centre!.toFixed(2)} px`,
  );
  console.log(
    `edges off: near ${off.near!.toFixed(2)} px, axis plane ${off.centre!.toFixed(1)} px`,
  );
  b.dispose();
});
