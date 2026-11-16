// H2 proof (not product code): a faceted mannequin made with the toolset's soft bodies, the
// humanoid skeleton from landmarks, automatic weights, weight pictures, bends at elbow, knee,
// shoulder, hip, wrist and neck as close-ups from two sides, a sleeve shell that follows the arm,
// and one clip written to a .glb and read back.
// Usage: node docs/plans/3d-replan/handover/H2/proof.ts <out dir> [build|weights|bends|sleeve|clip|all]
import fs from "node:fs";
import path from "node:path";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import {
  meshFromJSON,
  meshToJSON,
} from "../../../../../src/core3d/kernel/mesh/types.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { buildBlend } from "../../../../../src/core3d/soft/blend.ts";
import { seededFacetBody } from "../../../../../src/core3d/soft/join.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import {
  autoWeights,
  boneColours,
  buildSkeleton,
  combineLooks,
  editWeights,
  faceColours,
  humanoidSkeleton,
  lookOf,
  skinPositions,
  solvePose,
  transferWeights,
  weightPicture,
} from "../../../../../src/core3d/rig/index.ts";
import type {
  LookMesh,
  PoseSpec,
  Skeleton,
  V3,
  Weights,
  WeightEdit,
} from "../../../../../src/core3d/rig/index.ts";
import {
  buildClip,
  forward,
  glbRig,
  poseGlb,
  sampleClip,
} from "../../../../../src/core3d/rig/index.ts";
import {
  compareGlbFacts,
  readGlb,
  writeGlb,
} from "../../../../../src/core3d/backends/gltf.ts";
import { unwrap } from "../../../../../src/core3d/surface/unwrap.ts";
import { bake } from "../../../../../src/core3d/surface/bake.ts";
import { compose } from "../../../../../src/core3d/surface/layers.ts";
import { TriTree, vertexNormals } from "../../../../../src/core3d/rig/geom.ts";
import {
  landmarksT,
  mannequinPrimitives,
} from "../../../../../test/3d/rig/rigshapes.ts";

const [outDir, stage = "all"] = process.argv.slice(2);
if (!outDir)
  throw new Error(
    "usage: proof.ts <out dir> [build|weights|bends|sleeve|clip|all]",
  );
fs.mkdirSync(outDir, { recursive: true });
const log = (o: object) => console.log(JSON.stringify(o));
const studio = new Studio();
const save = async (
  name: string,
  mesh: LookMesh,
  opts: Record<string, unknown>,
) => {
  const s = await studio.sheet(mesh, { colors: true, ...opts });
  const f = path.join(outDir, name);
  fs.writeFileSync(f, s.png);
  log({ sheet: f, width: s.width, height: s.height });
};
const CLAY: V3 = [0.74, 0.72, 0.7];
const SHELL: V3 = [0.86, 0.55, 0.26];
const cache = path.join(outDir, "mannequin.json");

/** The mannequin: blended soft body, then seeded facets (small at hands, face and joints). */
async function build(k: MeshKernel): Promise<RegionMesh> {
  const t0 = performance.now();
  const soft = buildBlend(k, "man", {
    primitives: mannequinPrimitives(),
    detail: 0.01,
  });
  log({ blend: soft.report[0] });
  const lm = landmarksT();
  const joints: V3[] = [
    "elbow",
    "wrist",
    "knee",
    "shoulder",
    "hip",
    "ankle",
  ].flatMap((n) => [
    lm[`${n}.L`],
    [-lm[`${n}.L`][0], lm[`${n}.L`][1], lm[`${n}.L`][2]] as V3,
  ]);
  const size = (p: V3) => {
    if (Math.abs(p[0]) > 0.68) return 0.016; // hands
    if (p[1] > 1.5) return 0.022; // head and neck
    let s =
      (Math.abs(p[0]) > 0.17 && p[1] > 1.3) || p[1] < 0.88 ? 0.026 : 0.036; // limbs finer than the trunk
    for (const j of joints)
      s = Math.min(
        s,
        0.018 + 0.2 * Math.hypot(p[0] - j[0], p[1] - j[1], p[2] - j[2]),
      );
    return s;
  };
  const f = seededFacetBody(k, soft, {
    size,
    uneven: 0.25,
    seed: 7,
    method: "seeded",
    symmetry: true,
    findTubes: false,
    creaseDeg: 80,
  });
  log({ facet: f.facet.message, ms: Math.round(performance.now() - t0) });
  fs.writeFileSync(cache, JSON.stringify(meshToJSON(f.mesh)));
  return f.mesh;
}

async function body(k: MeshKernel): Promise<RegionMesh> {
  if (fs.existsSync(cache))
    return meshFromJSON(JSON.parse(fs.readFileSync(cache, "utf8")));
  return build(k);
}

function rig(m: RegionMesh): { sk: Skeleton; w: Weights; edits: string } {
  const { skeleton: sk, reply } = buildSkeleton(humanoidSkeleton(landmarksT()));
  log({ skeleton: reply });
  const a = autoWeights(m, sk);
  log({ weights: a.reply });
  // widen the blend at elbow and knee (heat leaves a band about one facet wide on thin limbs),
  // then copy the left side onto the right
  const lm = landmarksT();
  const edits: WeightEdit[] = [
    {
      op: "smooth",
      where: { sphere: { centre: lm["elbow.L"], radius: 0.07 } },
      passes: 4,
    },
    {
      op: "smooth",
      where: { sphere: { centre: lm["knee.L"], radius: 0.09 } },
      passes: 4,
    },
    {
      op: "smooth",
      where: { sphere: { centre: lm["hip.L"], radius: 0.13 } },
      passes: 4,
    },
    {
      op: "smooth",
      where: { sphere: { centre: lm["shoulder.L"], radius: 0.09 } },
      passes: 3,
    },
    { op: "mirror", from: "left" },
  ];
  const e = editWeights(m, sk, a.weights, edits);
  log({ edits: e.reply });
  return { sk, w: e.weights, edits: e.reply };
}

const posedLook = (
  m: RegionMesh,
  P: ArrayLike<number>,
  colour: V3 | Float32Array = CLAY,
) => lookOf(m, P, colour);

async function stageWeights(m: RegionMesh) {
  const { sk, w } = rig(m);
  const all = lookOf(m, m.positions, faceColours(m, boneColours(w)));
  await save("weights-all.png", all, {
    views: ["front", "back", "left", "front_left"],
    columns: 2,
    tile: 900,
    edges: false,
  });
  const groups: [string, string[], [V3, V3], string][] = [
    [
      "weights-trunk.png",
      ["hips", "spine", "chest", "upper_chest", "neck", "head"],
      [
        [-0.3, 0.75, -0.3],
        [0.3, 1.8, 0.3],
      ],
      "front",
    ],
    [
      "weights-arm.png",
      [
        "shoulder.L",
        "upper_arm.L",
        "forearm.L",
        "forearm_twist.L",
        "hand.L",
        "thumb_1.L",
      ],
      [
        [0.0, 1.2, -0.3],
        [0.95, 1.6, 0.3],
      ],
      "front",
    ],
    [
      "weights-hand.png",
      [
        "forearm_twist.L",
        "hand.L",
        "thumb_1.L",
        "thumb_2.L",
        "fingers_1.L",
        "fingers_3.L",
      ],
      [
        [0.6, 1.35, -0.3],
        [0.95, 1.5, 0.3],
      ],
      "top",
    ],
    [
      "weights-leg.png",
      ["hips", "upper_leg.L", "lower_leg.L", "foot.L", "toes.L", "upper_leg.R"],
      [
        [-0.25, -0.05, -0.3],
        [0.25, 1.15, 0.3],
      ],
      "front",
    ],
  ];
  for (const [file, bones, box, view] of groups) {
    const pic = weightPicture(m, sk, w, bones, {
      gap: 0.06,
      columns: view === "top" ? 6 : 3,
      box,
    });
    await save(file, pic.look, {
      views: [view],
      columns: 1,
      tile: 1800,
      edges: false,
      marks: { landmarks: pic.marks },
    });
  }
}

/** The bends of the brief, each a close-up from two sides; linear blend, then dual quaternion with the correction. */
const BENDS: {
  name: string;
  pose: PoseSpec;
  box: [V3, V3];
  views: [
    string | { az: number; el: number },
    string | { az: number; el: number },
  ];
}[] = [
  {
    name: "elbow-90",
    pose: { name: "elbow-90", bones: { "forearm.L": { x: 90 } } },
    box: [
      [0.3, 1.25, -0.12],
      [0.62, 1.55, 0.3],
    ],
    views: ["top", { az: 0, el: -60 }],
  },
  {
    name: "elbow-140",
    pose: { name: "elbow-140", bones: { "forearm.L": { x: 140 } } },
    box: [
      [0.3, 1.3, -0.12],
      [0.6, 1.55, 0.3],
    ],
    views: ["top", { az: 0, el: -60 }],
  },
  {
    name: "knee-120",
    pose: { name: "knee-120", bones: { "lower_leg.L": { x: 120 } } },
    box: [
      [-0.05, 0.3, -0.45],
      [0.25, 0.75, 0.15],
    ],
    views: ["left", { az: 135, el: 10 }],
  },
  {
    name: "shoulder-side",
    pose: {
      name: "shoulder-side",
      bones: { "upper_arm.L": { z: 70 }, "shoulder.L": { x: 15 } },
    },
    box: [
      [0.0, 1.2, -0.2],
      [0.5, 1.85, 0.2],
    ],
    views: ["front", "back"],
  },
  {
    name: "shoulder-forward",
    pose: {
      name: "shoulder-forward",
      bones: { "upper_arm.L": { x: 85 }, "shoulder.L": { x: 10 } },
    },
    box: [
      [-0.05, 1.15, -0.2],
      [0.4, 1.65, 0.75],
    ],
    views: ["left", "top"],
  },
  {
    name: "hip-90",
    pose: {
      name: "hip-90",
      bones: { "upper_leg.L": { x: 90 }, "lower_leg.L": { x: 90 } },
    },
    box: [
      [-0.15, 0.55, -0.2],
      [0.3, 1.2, 0.55],
    ],
    views: ["left", { az: 45, el: -20 }],
  },
  {
    name: "wrist",
    pose: { name: "wrist", bones: { "hand.L": { x: 60, y: 70 } } },
    box: [
      [0.55, 1.25, -0.15],
      [0.95, 1.55, 0.15],
    ],
    views: ["front", { az: 0, el: -70 }],
  },
  {
    name: "neck",
    pose: {
      name: "neck",
      bones: { neck: { y: 35, x: 15 }, head: { y: 30, x: 10 } },
    },
    box: [
      [-0.2, 1.35, -0.2],
      [0.2, 1.85, 0.2],
    ],
    views: ["front_left", "back_right"],
  },
];

async function stageBends(m: RegionMesh) {
  const { sk, w } = rig(m);
  for (const b of BENDS) {
    const r = solvePose(sk, b.pose);
    if (r.held.length) log({ pose: b.name, held: r.held });
    const lin = skinPositions(m, sk, w, r.posed);
    const dq = skinPositions(m, sk, w, r.posed, {
      method: "dual_quaternion",
      keepVolume: 1,
    });
    const dqPlain = skinPositions(m, sk, w, r.posed, {
      method: "dual_quaternion",
    });
    log({
      bend: b.name,
      radiusKeptLinear: +lin.radiusKept.toFixed(3),
      radiusKeptDual: +dqPlain.radiusKept.toFixed(3),
      radiusKeptDualCorrected: +dq.radiusKept.toFixed(3),
      corrected: dq.corrected,
    });
    // the stated method of the proof body: dual quaternions with the correction
    await save(`bend-${b.name}.png`, posedLook(m, dq.positions), {
      views: b.views,
      columns: 2,
      tile: 900,
      close: { box: b.box },
    });
    if (b.name === "elbow-140" || b.name === "knee-120") {
      // linear blend (left) beside dual quaternions with the correction (right), seen from the bend's first view
      const shift = b.name === "elbow-140" ? 0.4 : 0.35;
      const axis = b.name === "elbow-140" ? 0 : 2; // across the view: x from the top, z from the left
      const off: V3 = [0, 0, 0];
      off[axis] = axis === 2 ? -shift : shift;
      const look = combineLooks([
        { look: posedLook(m, lin.positions), offset: [0, 0, 0] },
        { look: posedLook(m, dq.positions, [0.66, 0.74, 0.8]), offset: off },
      ]);
      const lo = [...b.box[0]] as V3,
        hi = [...b.box[1]] as V3;
      if (off[axis] > 0) hi[axis] += off[axis];
      else lo[axis] += off[axis];
      await save(`compare-${b.name}.png`, look, {
        views: [b.views[0]],
        columns: 1,
        tile: 1400,
        close: { box: [lo, hi] },
      });
    }
  }
}

/** A sleeve shell: the arm's surface pushed out 12 mm, cut to the upper arm and forearm. */
function sleeveOf(m: RegionMesh): {
  positions: Float64Array;
  triangles: Uint32Array;
} {
  const vn = vertexNormals(m);
  const keep = new Int32Array(m.positions.length / 3).fill(-1);
  const pos: number[] = [];
  for (let v = 0; v < keep.length; v++) {
    const x = m.positions[3 * v],
      y = m.positions[3 * v + 1];
    if (x > 0.17 && x < 0.66 && y > 1.3) {
      keep[v] = pos.length / 3;
      pos.push(
        ...[0, 1, 2].map((a) => m.positions[3 * v + a] + 0.012 * vn[3 * v + a]),
      );
    }
  }
  const tri: number[] = [];
  for (let t = 0; t < m.triangles.length; t += 3) {
    const a = keep[m.triangles[t]],
      b = keep[m.triangles[t + 1]],
      c = keep[m.triangles[t + 2]];
    if (a >= 0 && b >= 0 && c >= 0) tri.push(a, b, c);
  }
  return {
    positions: Float64Array.from(pos),
    triangles: Uint32Array.from(tri),
  };
}

async function stageSleeve(m: RegionMesh) {
  const { sk, w } = rig(m);
  const sl = sleeveOf(m);
  const tr = transferWeights(m, w, sl, sk, { reach: 0.05 });
  log({ transfer: tr.reply, shellVertices: sl.positions.length / 3 });
  const parts: { look: LookMesh; offset: V3 }[] = [];
  const poses = BENDS.filter((b) =>
    [
      "elbow-90",
      "elbow-140",
      "shoulder-side",
      "shoulder-forward",
      "wrist",
    ].includes(b.name),
  );
  let col = 0;
  for (const b of poses) {
    const r = solvePose(sk, b.pose);
    const pb = skinPositions(m, sk, w, r.posed).positions;
    const ps = skinPositions(sl, sk, tr.weights, r.posed).positions;
    // body vertices under the sleeve (at rest) that end up outside it when posed
    const tree = new TriTree({ positions: ps, triangles: sl.triangles });
    const sn = vertexNormals({ positions: ps, triangles: sl.triangles });
    let poke = 0,
      under = 0,
      worst = 0;
    const out = new Uint8Array(m.positions.length / 3);
    for (let v = 0; v < out.length; v++) {
      const x = m.positions[3 * v],
        y = m.positions[3 * v + 1];
      if (!(x > 0.2 && x < 0.63 && y > 1.32)) continue;
      under++;
      const p: V3 = [pb[3 * v], pb[3 * v + 1], pb[3 * v + 2]];
      const c = tree.closest(p, 0.08);
      if (c.tri < 0) continue;
      const k0 = sl.triangles[3 * c.tri];
      const n: V3 = [sn[3 * k0], sn[3 * k0 + 1], sn[3 * k0 + 2]];
      const d =
        (p[0] - c.point[0]) * n[0] +
        (p[1] - c.point[1]) * n[1] +
        (p[2] - c.point[2]) * n[2];
      if (d > 0.0005) {
        poke++;
        out[v] = 1;
        worst = Math.max(worst, d);
      }
    }
    log({
      sleevePose: b.name,
      bodyVerticesUnderSleeve: under,
      pokingThrough: poke,
      deepestMm: +(worst * 1000).toFixed(1),
    });
    const body = posedLook(
      m,
      pb,
      faceColours(m, (v) => (out[v] ? [0.95, 0.1, 0.1] : CLAY)),
    );
    const shell = posedLook(sl as unknown as RegionMesh, ps, SHELL);
    // body faces poking through in red; one sheet per bend, the bend's own close-up from two sides
    await save(
      `sleeve-${b.name}.png`,
      combineLooks([
        { look: body, offset: [0, 0, 0] },
        { look: shell, offset: [0, 0, 0] },
      ]),
      { views: b.views, columns: 2, tile: 900, close: { box: b.box } },
    );
    parts.push({ look: shell, offset: [0, 0, 0] });
    col++;
  }
}

/** One clip (raise a hand to aim) written into a .glb, read back, posed from the file and laid beside the toolset's pose. */
async function stageClip(m: RegionMesh) {
  const { sk, w } = rig(m);
  const aim: PoseSpec = {
    name: "aim",
    reach: [
      { bone: "hand.L", target: [0.12, 1.42, 0.48], pole: [0.3, -1, -0.2] },
    ],
    look: { at: [0.12, 1.45, 3] },
    bones: { "hand.L": { y: 60 } },
    curl: { "fingers.L": 0.4 },
  };
  const { clip, reply } = buildClip(sk, {
    name: "raise_to_aim",
    keys: [
      { t: 0, pose: "rest" },
      {
        t: 0.4,
        pose: {
          name: "lift",
          bones: { "upper_arm.L": { x: 45, z: -20 }, "forearm.L": { x: 50 } },
        },
      },
      { t: 0.8, pose: aim },
    ],
    ease: "smooth",
    fps: 30,
  });
  log({ clip: reply });
  const layout = unwrap(m, { size: 512 });
  const maps = compose(
    m,
    layout,
    bake(m, layout, { occlusion: false }),
    [],
    {},
    {},
    {
      assign: [
        {
          id: "skin",
          material: { colour: "#b8b0a8", roughness: 0.7, metallic: 0 },
        },
      ],
    },
  );
  const file = path.join(outDir, "mannequin-aim.glb");
  const res = writeGlb(
    { mesh: m, layout, maps },
    { name: "mannequin", rig: glbRig(sk, w, { clips: [clip] }), file },
  );
  log({ glb: res.reply });
  const back = readGlb(fs.readFileSync(file));
  log({
    readBack: back.reply,
    problems: back.problems.length,
    factsDiffer: compareGlbFacts(res.facts, back.facts),
  });
  const parts: { look: LookMesh; offset: V3 }[] = [];
  const times = [0, 0.4, 0.8];
  let worstMm = 0,
    matched = 0;
  times.forEach((t, i) => {
    const mine = skinPositions(
      m,
      sk,
      w,
      forward(sk, sampleClip(sk, clip, t)),
    ).positions;
    const loaded = poseGlb(back, "raise_to_aim", t);
    // match file vertices to mesh vertices by rest place
    const key = (a: ArrayLike<number>, v: number) =>
      `${Math.round(a[3 * v] * 1e5)},${Math.round(a[3 * v + 1] * 1e5)},${Math.round(a[3 * v + 2] * 1e5)}`;
    const at = new Map<string, number>();
    for (let v = 0; v < m.positions.length / 3; v++)
      at.set(key(m.positions, v), v);
    for (let v = 0; v < loaded.positions.length / 3; v++) {
      const u = at.get(key(back.rig!.positions, v));
      if (u === undefined) continue;
      matched++;
      for (let c = 0; c < 3; c++)
        worstMm = Math.max(
          worstMm,
          Math.abs(loaded.positions[3 * v + c] - mine[3 * u + c]) * 1000,
        );
    }
    // top row: the toolset's pose; bottom row: the loaded file posed from the file alone
    parts.push({ look: posedLook(m, mine), offset: [i * 1.0, 0, 0] });
    parts.push({
      look: lookOf(
        { positions: loaded.positions, triangles: loaded.triangles },
        loaded.positions,
        [0.66, 0.74, 0.8],
      ),
      offset: [i * 1.0, -2.0, 0],
    });
  });
  log({
    clipRoundTrip: {
      times,
      fileVertices: back.rig!.positions.length / 3,
      matchedVertexSamples: matched,
      worstMm: +worstMm.toFixed(3),
    },
  });
  await save("clip-aim-roundtrip.png", combineLooks(parts), {
    views: ["front_left"],
    columns: 1,
    tile: 1800,
  });
  await save(
    "clip-aim-loaded-close.png",
    lookOf(
      {
        positions: poseGlb(back, "raise_to_aim", 0.8).positions,
        triangles: Uint32Array.from(back.rig!.indices),
      },
      poseGlb(back, "raise_to_aim", 0.8).positions,
      [0.66, 0.74, 0.8],
    ),
    {
      views: ["front_left", "left"],
      columns: 2,
      tile: 900,
      close: {
        box: [
          [-0.3, 1.1, -0.2],
          [0.45, 1.8, 0.7],
        ],
      },
    },
  );
}

const k = await MeshKernel.load();
try {
  const m = stage === "build" ? await build(k) : await body(k);
  log({
    mannequin: {
      triangles: m.triangles.length / 3,
      vertices: m.positions.length / 3,
      valid: m.check?.ok ?? "n/a",
    },
  });
  if (stage === "build" || stage === "all")
    await save("mannequin.png", lookOf(m, m.positions, CLAY), {
      views: ["front", "left", "back", "front_left"],
      columns: 2,
      tile: 900,
    });
  if (stage === "weights" || stage === "all") await stageWeights(m);
  if (stage === "bends" || stage === "all") await stageBends(m);
  if (stage === "sleeve" || stage === "all") await stageSleeve(m);
  if (stage === "clip" || stage === "all") await stageClip(m);
} finally {
  await studio.close();
}
