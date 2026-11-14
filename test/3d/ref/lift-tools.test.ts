// Tools for marking and lifting by symmetry on the generated craft: planes from many lifted points
// (least squares, refused over a tolerance), planes parallel to the ground through a point, hidden
// twins lifted by one rule, the marks picture with its twin check, marks in crop pixels, and the
// lifted model as a mesh.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { meshCentre, type CamParams } from "../../../src/core3d/ref/camera.ts";
import { camBasis, groupRender } from "../../../src/core3d/ref/campairs.ts";
import {
  liftNearLine,
  liftSame,
  planeFit,
  projectB,
  type Px,
} from "../../../src/core3d/ref/symmetry.ts";
import { pairChecks } from "../../../src/core3d/ref/marks.ts";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import { run } from "../../../src/core3d/ref/trace.ts";
import { craft } from "./craft.ts";

type V3 = [number, number, number];
const W = 1200;
const H = 700;
const TRUTH: CamParams = {
  az: 50,
  el: 30,
  roll: 3,
  distance: 11,
  fov: 40,
  sx: 0,
  sy: 0,
};
const C = craft();
const B = camBasis(TRUTH, meshCentre(C.mesh).centre, W, H);
const d3 = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test("a plane through five points by least squares; the residual per point; one point off is seen", () => {
  const pts: V3[] = [
    [0.6, 0.02, -2],
    [1.3, 0.021, -2],
    [1.3, 0.019, -0.4],
    [0.6, 0.02, -0.4],
    [1.0, 0.02, -1.2],
  ];
  const f = planeFit(pts);
  assert.ok(Math.abs(f.normal[1]) > 0.999, `${f.normal}`);
  assert.ok(Math.max(...f.residual.map(Math.abs)) < 0.002);
  const off = pts.slice();
  off[4] = [1.0, 0.3, -1.2];
  const g = planeFit(off);
  const worst = g.residual.reduce(
    (a, r, i) => (Math.abs(r) > Math.abs(g.residual[a]) ? i : a),
    0,
  );
  assert.equal(worst, 4);
});

test("hidden twins: a point by the height of a lifted point, and nearest a lifted line", () => {
  // the far pod's bottom rear corner seen alone; its height is that of the pod's bottom front
  const X: V3 = [1.9, -0.35, -2.4];
  const p = projectB(B, X)!;
  const a = liftSame(B, p, { 1: -0.35 })!;
  // one statement leaves the point free along the ray only where the ray is level: here it is not
  assert.ok(d3(a.at, X) < 1e-6, `${a.at}`);
  const b = liftSame(B, p, { 1: -0.35, 0: 1.9 })!;
  assert.ok(d3(b.at, X) < 1e-6 && b.missM < 1e-6);
  // a point on the pod's outer top edge, nearest that lifted edge
  const Y: V3 = [1.9, 0.15, -1];
  const q = liftNearLine(B, projectB(B, Y)!, [
    [1.9, 0.15, -2.4],
    [1.9, 0.15, 0.6],
  ])!;
  assert.ok(d3(q.at, Y) < 1e-6 && q.missM < 1e-6, `${q.at} ${q.missM}`);
});

test("twin lines all meet in the vanishing point; a wrong twin is named", () => {
  const pairs: Record<string, { left: Px; right: Px }> = {};
  const P: [string, V3][] = [
    ["hull_top_front", [0.6, 0.25, 2]],
    ["hull_top_rear", [0.6, 0.25, -3]],
    ["pod_top_front", [1.9, 0.15, 0.6]],
    ["pod_top_rear", [1.9, 0.15, -2.4]],
    ["tail_top_rear", [0.45, 0.75, -3]],
  ];
  for (const [n, X] of P)
    pairs[n] = {
      left: projectB(B, X)!,
      right: projectB(B, [-X[0], X[1], X[2]])!,
    };
  // without a camera: the meeting point by least squares
  let r = pairChecks(pairs, null);
  assert.ok(
    r.checks.every((c) => !c.bad && c.missPx < 0.01),
    JSON.stringify(r.checks),
  );
  pairs.pod_top_front.right = pairs.pod_top_rear.right;
  r = pairChecks(pairs, B);
  assert.deepEqual(
    r.checks.filter((c) => c.bad).map((c) => c.name),
    ["pod_top_front"],
  );
});

/** The craft rendered flat, one grey per part, as the picture to mark. */
async function picture(dir: string): Promise<string> {
  const { ids } = groupRender(
    C.mesh,
    C.part,
    TRUTH,
    meshCentre(C.mesh).centre,
    W,
    H,
    1,
  );
  const data = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const v = ids[i] < 0 ? 40 : 110 + ((ids[i] * 37) % 120);
    data[i * 3] = v;
    data[i * 3 + 1] = v;
    data[i * 3 + 2] = v + 10;
  }
  const file = path.join(dir, "craft.png");
  fs.writeFileSync(
    file,
    await encodePng({ width: W, height: H, channels: 3, data }),
  );
  return file;
}

test("trace ops: crop marks, camera, lift with planes and hidden twins, the marks picture and the lifted mesh", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-lifttools-"));
  const keep = process.env.LIFT_TOOLS_OUT;
  try {
    const pic = await picture(dir);
    const state = path.join(dir, "s.json");
    let r = await run(state, { op: "open", picture: pic, view: "perspective" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const PAIRS: [string, V3][] = [
      ["hull_top_front", [0.6, 0.25, 2]],
      ["hull_top_rear", [0.6, 0.25, -3]],
      ["canopy_top_front", [0.3, 0.6, 1.6]],
      ["canopy_top_rear", [0.3, 0.6, 0.4]],
      ["pod_top_front", [1.9, 0.15, 0.6]],
      ["pod_bottom_front", [1.9, -0.35, 0.6]],
      ["nose_top_front", [0.35, 0.1, 3.4]],
      ["tail_top_rear", [0.45, 0.75, -3]],
      ["tail_top_front", [0.45, 0.75, -2]],
      ["pod_top_rear", [1.9, 0.15, -2.4]],
    ];
    const pts: Record<string, Px> = {};
    for (const [n, X] of PAIRS) {
      pts[`${n}_l`] = projectB(B, X)!;
      pts[`${n}_r`] = projectB(B, [-X[0], X[1], X[2]])!;
    }
    pts.nose_mid = projectB(B, [0, 0.1, 3.4])!;
    pts.canopy_mid = projectB(B, [0, 0.6, 1.6])!;
    pts.tail_mid = projectB(B, [0, 0.75, -3])!;
    r = await run(state, { op: "points", points: pts });
    assert.equal(r.ok, true, JSON.stringify(r));
    // a named crop round the near pod; one mark given in the crop's own pixels
    const wingTip = projectB(B, [1.3, 0.02, -0.4])!;
    r = await run(state, {
      op: "crop",
      name: "pod",
      rect: [
        Math.round(wingTip[0]) - 60,
        Math.round(wingTip[1]) - 50,
        160,
        120,
      ],
      zoom: 4,
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    const rect = r.rect as number[];
    const inCrop: Px = [
      (wingTip[0] - rect[0]) * 4 + 46,
      (wingTip[1] - rect[1]) * 4 + 20,
    ];
    r = await run(state, {
      op: "points",
      in: "pod",
      points: { wing_tip_front: inCrop },
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    r = await run(state, { op: "list" });
    r = await run(state, {
      op: "camera",
      mirror: PAIRS.map(([n]) => ({
        name: n,
        left: `${n}_l`,
        right: `${n}_r`,
      })),
      centre: ["nose_mid", "canopy_mid", "tail_mid"],
      along: [
        { from: "hull_top_rear", to: "hull_top_front", axis: "z" },
        { from: "pod_bottom_front", to: "pod_top_front", axis: "y" },
        { from: "tail_top_rear", to: "tail_top_front", axis: "z" },
      ],
      length: { from: "hull_top_rear", to: "hull_top_front", m: 5 },
      origin: "nose_mid",
      shift: false,
      show: true,
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(fs.existsSync(String(r.marks_picture)));
    assert.match(String(r.twins), /all 10 twin lines meet/);
    // the wing's top plane: by least squares through four lifted pod and hull points is refused
    // (they are not on one plate); parallel to the ground through the crop-marked tip is accepted
    const tipName = "wing_tip_front";
    r = await run(state, {
      op: "lift",
      planes: {
        bad: {
          through: [
            "pod_top_front",
            "pod_top_rear",
            "hull_top_front",
            "pod_bottom_front",
          ],
          tolerance: 0.02,
        },
      },
    });
    assert.equal(r.ok, false);
    assert.match(
      String(r.error ?? r.message ?? JSON.stringify(r)),
      /not on one plane/,
    );
    // the truth's frame: origin at the nose mark's y and z
    const o: V3 = [0, 0.1, 3.4];
    const toSolver = (X: V3): V3 => [X[0], X[1] - o[1], X[2] - o[2]];
    r = await run(state, {
      op: "lift",
      planes: {
        wing_top: {
          parallel_to: "ground",
          through: "pod_top_front",
        },
      },
      hidden: [
        // the far pod's bottom rear corner: no twin seen; same height as the bottom front
        {
          point: projectB(B, [1.9, -0.35, -2.4])!,
          name: "pod_bottom_rear",
          same: { y: "pod_bottom_front" },
        },
        // a point along the pod's top edge
        {
          point: projectB(B, [1.9, 0.15, -1])!,
          name: "pod_top_mid",
          on_line: ["pod_top_rear", "pod_top_front"],
        },
        // the wing tip's mark on a stated plane (pod top height: 0.13 m above the wing, an assumption)
        { point: tipName, plane: "wing_top" },
      ],
      chains: {
        pod_edge: ["pod_top_rear", "pod_top_mid", "pod_top_front"],
        pod_front: [
          "pod_top_front",
          "pod_bottom_front",
          "pod_bottom_rear",
          "pod_top_rear",
          "pod_top_front",
        ],
      },
      show: true,
      show3d: true,
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    const lifted = JSON.parse(
      fs.readFileSync(path.join(dir, "s-lifted.json"), "utf8"),
    ) as { points: Record<string, V3>; assumed: Record<string, string> };
    const scale = 1; // length stated as the truth's
    for (const [n, X] of [
      ["pod_bottom_rear", [1.9, -0.35, -2.4]],
      ["pod_top_mid", [1.9, 0.15, -1]],
    ] as [string, V3][]) {
      const e = d3(lifted.points[n], toSolver(X).map((v) => v * scale) as V3);
      assert.ok(e < 0.05, `${n} ${e.toFixed(3)} m off: ${lifted.points[n]}`);
    }
    assert.deepEqual(Object.keys(lifted.assumed).sort(), [
      "pod_bottom_rear",
      "pod_top_mid",
      tipName,
    ]);
    // the tip at the pod top's height: 0.13 m above its true height, as stated
    assert.ok(
      Math.abs(lifted.points[tipName][1] - lifted.points.pod_top_front[1]) <
        1e-3,
    );
    assert.ok(
      (r.assumed as string[]).some((a) => /same y of pod_bottom_front/.test(a)),
    );
    assert.ok(fs.existsSync(String(r.marks_picture)));
    const mesh = JSON.parse(fs.readFileSync(String(r.model), "utf8")) as {
      positions: number[];
      triangles: number[];
      regions: { name: string }[];
    };
    assert.ok(mesh.triangles.length > 0);
    assert.ok(
      mesh.regions.some((g) => g.name === "marks:pod_bottom_rear.assumed"),
    );
    assert.ok(mesh.regions.some((g) => g.name === "marks:pod_top_front.m"));
    assert.ok(mesh.regions.some((g) => g.name === "marks:pod_front.m"));
    const ch = JSON.parse(
      fs.readFileSync(path.join(dir, "s-lifted.json"), "utf8"),
    ).lines.pod_edge as V3[];
    assert.equal(ch.length, 3);
    // a close marks picture on the named crop
    r = await run(state, { op: "points", points: {}, show: true, crop: "pod" });
    assert.equal(r.ok, true, JSON.stringify(r));
    if (keep) {
      fs.mkdirSync(keep, { recursive: true });
      for (const f of fs.readdirSync(dir, { recursive: true }) as string[])
        if (/marks.*\.png$|craft\.png$|lifted-mesh\.json$/.test(f))
          fs.copyFileSync(path.join(dir, f), path.join(keep, path.basename(f)));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
