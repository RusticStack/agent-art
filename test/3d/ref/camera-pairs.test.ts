// Camera from part pairs: a craft-like body symmetric about x = 0 (so the silhouette alone has a
// mirror answer), rendered from a known perspective camera; its parts masked from that render.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  apart,
  fitCameraToMask,
  meshCentre,
  projectPoint,
  type CamPair,
  type CamParams,
  type FitMesh,
} from "../../../src/core3d/ref/camera.ts";
import { groupRender } from "../../../src/core3d/ref/campairs.ts";

type V3 = [number, number, number];

/** Named boxes as one triangle list with the part number per triangle. */
export function craft(): {
  mesh: FitMesh;
  part: Int32Array;
  names: string[];
  nose: V3;
} {
  const parts: [string, V3, V3][] = [
    ["hull", [-0.6, -0.3, -3], [0.6, 0.25, 2]],
    ["nose", [-0.35, -0.25, 2], [0.35, 0.1, 3.4]],
    ["canopy", [-0.3, 0.25, 0.4], [0.3, 0.6, 1.6]],
    ["pod.left", [1.3, -0.35, -2.4], [1.9, 0.15, 0.6]],
    ["pod.right", [-1.9, -0.35, -2.4], [-1.3, 0.15, 0.6]],
    ["wing.left", [0.6, -0.12, -2], [1.3, 0.02, -0.4]],
    ["wing.right", [-1.3, -0.12, -2], [-0.6, 0.02, -0.4]],
    ["tail", [-0.45, 0.25, -3], [0.45, 0.75, -2]],
  ];
  const pos: number[] = [];
  const idx: number[] = [];
  const part: number[] = [];
  parts.forEach(([, a, b], k) => {
    const o = pos.length / 3;
    for (let i = 0; i < 8; i++)
      pos.push(i & 1 ? b[0] : a[0], i & 2 ? b[1] : a[1], i & 4 ? b[2] : a[2]);
    const q = [
      [0, 2, 3, 1],
      [4, 5, 7, 6],
      [0, 1, 5, 4],
      [2, 6, 7, 3],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
    ];
    for (const [p, r, s, t] of q) {
      idx.push(o + p, o + r, o + s, o + p, o + s, o + t);
      part.push(k, k);
    }
  });
  return {
    mesh: { positions: Float64Array.from(pos), indices: Uint32Array.from(idx) },
    part: Int32Array.from(part),
    names: parts.map((p) => p[0]),
    nose: [0, -0.075, 3.4],
  };
}

const W = 640;
const H = 400;
const TRUTH: CamParams = {
  az: 50,
  el: 30,
  roll: 3,
  distance: 11,
  fov: 40,
  sx: 12,
  sy: -8,
};

function picture() {
  const C = craft();
  const { centre } = meshCentre(C.mesh);
  const { ids } = groupRender(C.mesh, C.part, TRUTH, centre, W, H, 1);
  const whole = new Uint8Array(W * H);
  for (let i = 0; i < ids.length; i++) whole[i] = ids[i] >= 0 ? 255 : 0;
  const partMask = (name: string) => {
    const k = C.names.indexOf(name);
    const m = new Uint8Array(W * H);
    for (let i = 0; i < ids.length; i++) m[i] = ids[i] === k ? 255 : 0;
    return m;
  };
  const tris = (name: string) => {
    const k = C.names.indexOf(name);
    const out: number[] = [];
    C.part.forEach((p, t) => {
      if (p === k) out.push(t);
    });
    return out;
  };
  const nosePx = projectPoint(TRUTH, centre, W, H, C.nose)!;
  return { C, whole, partMask, tris, nosePx };
}

const mirror = { az: 180 - TRUTH.az, el: -TRUTH.el };

function pairsOf(P: ReturnType<typeof picture>, swap = false): CamPair[] {
  const pair = (pic: string, model: string): CamPair => ({
    name: pic,
    picture: { mask: P.partMask(pic) },
    model: { tris: P.tris(model) },
  });
  return [
    pair("canopy", "canopy"),
    pair("pod.left", swap ? "pod.right" : "pod.left"),
    pair("pod.right", "pod.right"),
    pair("tail", "tail"),
    {
      name: "nose tip",
      picture: { point: P.nosePx },
      model: { point: P.C.nose },
    },
  ];
}

test("silhouette alone, started on the mirror side, ends on the mirror answer", () => {
  const P = picture();
  const fit = fitCameraToMask(
    P.C.mesh,
    { width: W, height: H, a: P.whole },
    { fov: [20, 70], from: mirror, within: 40 },
  );
  assert.ok(apart(fit.params, TRUTH) > 30, `off ${apart(fit.params, TRUTH)}`);
});

test("pairs bring the camera back, also from starts on the mirror side", () => {
  const P = picture();
  for (const from of [null, mirror]) {
    const fit = fitCameraToMask(
      P.C.mesh,
      { width: W, height: H, a: P.whole },
      {
        fov: [20, 70],
        pairs: pairsOf(P),
        ...(from ? { from, within: 180 } : {}),
      },
    );
    const off = apart(fit.params, TRUTH);
    const dist = Math.abs(fit.params.distance / TRUTH.distance - 1);
    assert.ok(
      off < 2,
      `direction ${off.toFixed(2)} deg off (from ${JSON.stringify(from)})`,
    );
    assert.ok(dist < 0.03, `distance ${(dist * 100).toFixed(1)} % off`);
    assert.ok(fit.pairs && fit.pairs.length === 5);
    for (const r of fit.pairs!)
      assert.ok(r.residualPx < 4, `${r.name} ${r.residualPx} px`);
    assert.deepEqual(fit.disagree, []);
  }
});

test("one wrong pair is named and does not carry the camera away", () => {
  const P = picture();
  const fit = fitCameraToMask(
    P.C.mesh,
    { width: W, height: H, a: P.whole },
    { fov: [20, 70], pairs: pairsOf(P, true) },
  );
  assert.deepEqual(fit.disagree, ["pod.left"]);
  assert.ok(apart(fit.params, TRUTH) < 2, `off ${apart(fit.params, TRUTH)}`);
});

test("op camera with pairs: masks and a point against regions and a landmark; a wrong pair named", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { encodePng } = await import("../../../src/core3d/backends/picture.ts");
  const { standIn } = await import("../../../src/core3d/backends/segment.ts");
  const { closePictureModels, run, usePictureModels } =
    await import("../../../src/core3d/ref/trace.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-campairs-"));
  const P = picture();
  const rgb = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++)
    rgb.fill(P.whole[i] ? 200 : 30, 3 * i, 3 * i + 3);
  const pic = path.join(dir, "pic.png");
  fs.writeFileSync(
    pic,
    await encodePng({ width: W, height: H, channels: 3, data: rgb }),
  );
  const meshFile = path.join(dir, "craft.json");
  fs.writeFileSync(
    meshFile,
    JSON.stringify({
      positions: Array.from(P.C.mesh.positions),
      triangles: Array.from(P.C.mesh.indices),
      region: Array.from(P.C.part),
      regions: P.C.names.map((n) => ({ name: `craft:${n}` })),
      hardEdges: [],
      landmarks: [{ name: "nose_tip", at: P.C.nose }],
    }),
  );
  const queue = [
    P.whole,
    P.partMask("canopy"),
    P.partMask("pod.left"),
    P.partMask("pod.right"),
  ];
  usePictureModels(standIn({ cut: () => queue.shift() ?? P.whole }));
  const state = path.join(dir, "s.json");
  try {
    let r = await run(state, { op: "open", picture: pic, view: "perspective" });
    assert.equal(r.ok, true, JSON.stringify(r));
    for (const n of ["craft", "canopy", "lpod", "rpod"]) {
      r = await run(state, { op: "cutout", name: n });
      assert.equal(r.ok, true, JSON.stringify(r));
    }
    const nose = P.nosePx.map((v) => Math.round(v));
    r = await run(state, {
      op: "camera",
      mesh: meshFile,
      mask: "craft",
      fov: [20, 70],
      pairs: [
        { picture: "canopy", model: "canopy" },
        { picture: "lpod", model: "pod.left" },
        { picture: "rpod", model: "craft:pod.right" },
        { picture: nose, model: "nose_tip" },
      ],
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    const a = r.angles_deg as { az: number; el: number };
    const off = apart({ ...TRUTH, az: a.az, el: a.el }, TRUTH);
    assert.ok(off < 2, `off ${off}`);
    assert.equal((r.pairs as string[]).length, 4);
    assert.match(
      (r.pairs as string[])[0],
      /^canopy: [\d.]+ px, overlap 0\.\d+/,
    );
    assert.equal(r.disagree, undefined);
    assert.equal(r.sure, "one direction fits clearly best");
    r = await run(state, {
      op: "camera",
      mesh: meshFile,
      mask: "craft",
      fov: [20, 70],
      pairs: [
        { picture: "canopy", model: "canopy" },
        { picture: "lpod", model: "pod.right" },
        { picture: "rpod", model: "pod.right" },
        { picture: nose, model: "nose_tip" },
      ],
    });
    assert.match(String(r.disagree), /^lpod: far off/);
    r = await run(state, {
      op: "camera",
      mesh: meshFile,
      mask: "craft",
      pairs: [{ picture: "canopy", model: "fin" }],
    });
    assert.equal(r.ok, false);
    assert.match(
      String(r.error ?? r.message ?? JSON.stringify(r)),
      /no region or landmark "fin"/,
    );
    assert.match(String(r.next), /craft:canopy/);
  } finally {
    await closePictureModels();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
