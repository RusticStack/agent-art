// The picture-camera sheet: a generated craft rendered through a known camera is the picture (its
// mask the craft's outline); a changed craft is the model. The sheet's numbers name the changed
// body, through the perspective camera and through a flat view with the same call.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  makeMesh,
  type RegionMesh,
} from "../../../src/core3d/kernel/mesh/types.ts";
import type { Basis } from "../../../src/core3d/ref/campairs.ts";
import { shadedRender } from "../../../src/core3d/ref/depth.ts";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import {
  fillTriangles,
  orthoProjector,
  type P2,
} from "../../../src/core3d/compare/project.ts";
import { pictureSheet } from "../../../src/core3d/compare/picture-sheet.ts";

type V3 = [number, number, number];

/** Named boxes (a mirrored pair named once): faces as regions `<body>:<face>~<material>`. */
function craft(change: { podGrow?: number } = {}): RegionMesh {
  const g = change.podGrow ?? 0;
  const boxes: [string, string, V3, V3][] = [
    ["hull", "paint", [-0.6, -0.4, -4], [0.6, 0.5, 3]],
    ["nose", "paint", [-0.35, -0.3, 3], [0.35, 0.2, 4.5]],
    ["canopy", "glass", [-0.3, 0.5, 0], [0.3, 0.85, 1.6]],
    ["fin", "red", [-0.05, 0.5, -4], [0.05, 1.6, -2.6]],
    ["pod", "paint", [2.0, -0.5 - g, -2.2], [2.8, 0.3 + g, 1.4]],
    ["pod", "paint", [-2.8, -0.5 - g, -2.2], [-2.0, 0.3 + g, 1.4]],
    ["wing", "paint", [0.6, -0.1, -1.8], [2.0, 0.05, 0.8]],
    ["wing", "paint", [-2.0, -0.1, -1.8], [-0.6, 0.05, 0.8]],
  ];
  const pos: number[] = [];
  const tri: number[] = [];
  const reg: number[] = [];
  const names: string[] = [];
  const F: [number, number, number, number, string][] = [
    [0, 1, 3, 2, "x0"],
    [4, 6, 7, 5, "x1"],
    [0, 4, 5, 1, "y0"],
    [2, 3, 7, 6, "y1"],
    [0, 2, 6, 4, "z0"],
    [1, 5, 7, 3, "z1"],
  ];
  for (const [b, mat, lo, hi] of boxes) {
    const v0 = pos.length / 3;
    for (let i = 0; i < 8; i++)
      pos.push(
        i & 4 ? hi[0] : lo[0],
        i & 2 ? hi[1] : lo[1],
        i & 1 ? hi[2] : lo[2],
      );
    for (const [a, c, d, e, f] of F) {
      const name = `${b}:${f}~${mat}`;
      let r = names.indexOf(name);
      if (r < 0) ((r = names.length), names.push(name));
      tri.push(v0 + a, v0 + c, v0 + d, v0 + a, v0 + d, v0 + e);
      reg.push(r, r);
    }
  }
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: names,
  });
}

const MATERIALS = {
  paint: { colour: "#c8ccd2", roughness: 0.4, metallic: 0.3 },
  red: { colour: "#b3262d", roughness: 0.4, metallic: 0 },
  glass: {
    colour: "#c07a2a",
    roughness: 0.05,
    metallic: 0,
    glass: { transmission: 0.9, tint: "#c98a3a" },
  },
};

const W = 900;
const H = 560;

function basis(): Basis {
  const P: V3 = [9, 7, 10];
  const T: V3 = [0, 0, 0];
  const n = (v: V3): V3 => {
    const l = Math.hypot(...v);
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const f = n([T[0] - P[0], T[1] - P[1], T[2] - P[2]]);
  const r = n([-f[2], 0, f[0]]);
  const u: V3 = [
    r[1] * f[2] - r[2] * f[1],
    r[2] * f[0] - r[0] * f[2],
    r[0] * f[1] - r[1] * f[0],
  ];
  return {
    P,
    r,
    u,
    f,
    F: H / 2 / Math.tan((30 * Math.PI) / 360),
    cx: W / 2,
    cy: H / 2,
  };
}

/** The craft's outline through any projection of points to picture px. */
function maskOf(m: RegionMesh, px: (p: V3) => P2): Uint8Array {
  const tris: P2[][] = [];
  for (let t = 0; t < m.triangles.length / 3; t++)
    tris.push(
      [0, 1, 2].map((k) => {
        const v = m.triangles[3 * t + k]!;
        return px([
          m.positions[3 * v]!,
          m.positions[3 * v + 1]!,
          m.positions[3 * v + 2]!,
        ]);
      }),
    );
  const c = fillTriangles({ x0: 0, y0: 0, k: 1, w: W, h: H }, tris);
  return Uint8Array.from(c, (v) => (v ? 255 : 0));
}

const REGIONS = [
  { name: "hull", body: "hull" },
  { name: "pod", body: "pod" },
  { name: "fin", body: "fin" },
  { name: "nose", body: "nose" },
];

test("picture sheet, perspective: the grown pod is the worst region, the rest sit on the picture", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "picsheet-"));
  const B = basis();
  const truth = craft();
  const picFile = path.join(dir, "truth.png");
  await encodePng(shadedRender(truth, B, W, H), picFile);
  const proj = (p: V3): P2 => {
    const v = [p[0] - B.P[0], p[1] - B.P[1], p[2] - B.P[2]];
    const z = v[0]! * B.f[0] + v[1]! * B.f[1] + v[2]! * B.f[2];
    return [
      B.cx + (B.F * (v[0]! * B.r[0] + v[1]! * B.r[1] + v[2]! * B.r[2])) / z,
      B.cy - (B.F * (v[0]! * B.u[0] + v[1]! * B.u[1] + v[2]! * B.u[2])) / z,
    ];
  };
  const outline = maskOf(truth, proj);
  const model = craft({ podGrow: 0.15 });
  const r = await pictureSheet(model, {
    picture: picFile,
    camera: { basis: B },
    materials: MATERIALS,
    outline,
    regions: REGIONS,
    earlier: { mesh: truth, label: "truth" },
    out: dir,
  });
  for (const f of r.files) assert.ok(fs.existsSync(f), f);
  assert.equal(r.files.length, 2 + REGIONS.length);
  const by = (n: string) => r.regions.find((x) => x.name.startsWith(n))!;
  assert.match(r.lines[0]!, /worst pod/);
  const pod = by("pod").gap!;
  assert.ok(
    pod.largestM > 0.1 && pod.largestM < 0.25,
    `pod largest ${pod.largestM} m`,
  );
  assert.equal(pod.way, "out");
  for (const n of ["hull", "fin", "nose"])
    assert.ok(by(n).gap!.median < pod.median, `${n} ${by(n).gap!.median} px`);
  assert.ok(by("fin").gap!.median < 1.5);
  // the nearer pod copy is the one cropped
  assert.match(by("pod").name, /copy, nearer the camera/);
  // the earlier build (the truth itself) sits on the picture
  assert.ok(by("pod").earlierGap!.median < 1);
  assert.ok(r.whole.gap!.overlap < r.whole.earlierGap!.overlap);
});

test("picture sheet, flat view: the same call over a front picture names the pod", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "picsheet-flat-"));
  const truth = craft();
  const mpp = 0.01;
  const origin: P2 = [450, 300];
  const pr = orthoProjector(0, 0, mpp, origin, false);
  const outline = maskOf(truth, (p) => pr.px(p));
  const raster = {
    width: W,
    height: H,
    channels: 3,
    data: Uint8Array.from({ length: W * H * 3 }, (_, i) =>
      outline[Math.floor(i / 3)] ? 200 : 40,
    ),
  };
  const picFile = path.join(dir, "front.png");
  await encodePng(raster, picFile);
  const r = await pictureSheet(craft({ podGrow: 0.15 }), {
    picture: picFile,
    camera: { view: "front", mpp, origin },
    materials: MATERIALS,
    outline,
    regions: [
      { name: "hull", body: "hull" },
      { name: "pod", body: "pod", side: "+x" },
    ],
    out: dir,
    name: "front",
  });
  const pod = r.regions.find((x) => x.name.startsWith("pod"))!.gap!;
  const hull = r.regions.find((x) => x.name.startsWith("hull"))!.gap!;
  assert.match(r.lines[0]!, /worst pod/);
  assert.ok(
    Math.abs(pod.largestM - 0.15) < 0.03,
    `pod largest ${pod.largestM} m`,
  );
  assert.ok(hull.median < 0.75, `hull ${hull.median} px`);
});
