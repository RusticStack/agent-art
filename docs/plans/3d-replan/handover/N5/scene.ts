// N5 scene proof (not product code): a 30 x 30 m patch with two giant trunk feet (N3), a fallen
// log, rocks and ferns on a rust litter floor (a tile document baked by the tile tool), dressed by
// a stated scatter of the N5 pieces, rendered at eye height (1.7 m) from four sides and close at
// 0.5 m, with and without the pieces. Orchestration only: the ground is a craft call, the floor
// material a tile bake, the pieces kit files; this file states where they lie.
// Run: node docs/plans/3d-replan/handover/N5/scene.ts <round> [targetsList]
import fs from "node:fs";
import path from "node:path";
import * as L from "./lib.ts";
import {
  groundGlbMulti,
  placeGlb,
  trianglesOf,
  type Placement,
} from "./scene-lib.ts";

type V3 = [number, number, number];
const round = process.argv[2] ?? "s1";
const targets = process.argv[3]; // a list file of private target pictures (outside the repository)
const t0 = performance.now();
const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { bakeTileDoc, tilePngs } = await import(S("surface/tile/index.ts"));

// ---------------------------------------------------------------- the floor materials (tile tool)
// Three litter tiles in the same colours (rust leaves and needles), each its own seed, tile size and
// turn, laid over the ground in broad patches: no 2 m repeat lines up across the floor, and where
// one tile meets the next there is no step in tone (an earlier round's darker damp tile showed its
// borders). The broad tone shifts come from the vertex tint below.
const MAT = path.join(L.KIT, "mat");
fs.mkdirSync(MAT, { recursive: true });
const FLOORS = [
  {
    name: "litter_rust",
    seed: 11,
    tile: 2,
    turn: 0,
    leaves: [
      "#8a3c1c",
      "#a24a22",
      "#6e2e16",
      "#b0602e",
      "#5a2614",
      "#94502a",
      "#7a3a1e",
      "#c07038",
    ],
    needles: ["#9a4422", "#7e3518", "#b25a2c", "#6a2c14"],
    soil: ["#2a120a", "#3a1a0e", "#4a2412"],
    macro: ["#6a2e16", "#8a4422"],
    share: [0.45, 0.45],
  },
  {
    name: "litter_rust_b",
    seed: 14,
    tile: 2.3,
    turn: 2.1,
    leaves: [
      "#8a3c1c",
      "#a24a22",
      "#6e2e16",
      "#b0602e",
      "#5a2614",
      "#94502a",
      "#7a3a1e",
      "#c07038",
    ],
    needles: ["#9a4422", "#7e3518", "#b25a2c", "#6a2c14"],
    soil: ["#2a120a", "#3a1a0e", "#4a2412"],
    macro: ["#6a2e16", "#8a4422"],
    share: [0.5, 0.4],
  },
  {
    name: "litter_rust_c",
    seed: 15,
    tile: 1.7,
    turn: 4,
    leaves: [
      "#8a3c1c",
      "#a24a22",
      "#6e2e16",
      "#b0602e",
      "#5a2614",
      "#94502a",
      "#7a3a1e",
      "#c07038",
    ],
    needles: ["#9a4422", "#7e3518", "#b25a2c", "#6a2c14"],
    soil: ["#2a120a", "#3a1a0e", "#4a2412"],
    macro: ["#6a2e16", "#8a4422"],
    share: [0.4, 0.5],
  },
];
const matFile = (n: string, k: string) => path.join(MAT, `${n}_${k}.png`);
for (const f of FLOORS) {
  if (fs.existsSync(matFile(f.name, "c")) && !process.env.REBAKE) continue;
  const r = bakeTileDoc({
    size: 2,
    resolution: 2048,
    seed: f.seed,
    layers: [
      {
        id: "floor",
        kind: "litter",
        cover: 0.96,
        soil: { depth_mm: 14, colours: f.soil },
        leaves: { share: f.share[0], size_mm: [35, 90], colours: f.leaves },
        needles: { share: f.share[1], colours: f.needles },
        twigs: { share: 0.06 },
        stones: { share: 0.01 },
        patches: { scale_mm: 600, from: 0.05, to: 0.2 },
      },
    ],
    macro: { tone: 0.1, height_mm: 10, colours: f.macro, tint: 0.25 },
    bake: { occlusion: { radius_mm: 30, strength: 0.8 }, even: 1 },
  });
  for (const l of r.lines.slice(0, 12)) L.say(`  ${l.slice(0, 240)}`);
  const png = tilePngs(r.maps);
  fs.writeFileSync(matFile(f.name, "c"), png.base);
  fs.writeFileSync(matFile(f.name, "n"), png.normal);
  fs.writeFileSync(matFile(f.name, "orm"), png.orm);
  L.say(`${f.name} tile: ${matFile(f.name, "c")}`);
}

// ---------------------------------------------------------------- the ground (craft, rolling)
// The field surface stair-steps on its grid (rows of ridges seen at eye height), so it is faceted
// at 1 m (well above the 0.3 m grid, which irons the steps out), rolling 0.2 m over 7 m; normals
// averaged at shared corners so it shades smooth.
const g = L.craft("scene_ground", [
  {
    name: "ground",
    kind: "branches",
    spec: {
      branches: [
        {
          name: "disc",
          path: [
            [0, -0.8, 0],
            [0, -0.05, 0],
          ],
          radius: [22, 22],
          start: "cut",
          end: "cut",
        },
      ],
      resolution: 0.3,
      displace: { kind: "lumps", depth: 0.2, wavelength: 7, seed: 4 },
      facets: { size: 1 },
      material: "litter_rust",
    },
  },
]);
const GP = g.mesh.positions as Float64Array,
  GT0 = g.mesh.triangles as Uint32Array;
// the top surface's triangles (facing up) only: the ground file and the height look-ups
const up: number[] = [];
for (let t = 0; t < GT0.length / 3; t++) {
  const [a, b, c] = [GT0[t * 3], GT0[t * 3 + 1], GT0[t * 3 + 2]];
  const ny =
    (GP[b * 3 + 2] - GP[a * 3 + 2]) * (GP[c * 3] - GP[a * 3]) -
    (GP[b * 3] - GP[a * 3]) * (GP[c * 3 + 2] - GP[a * 3 + 2]);
  if (ny > 0 && GP[a * 3 + 1] > -0.4) up.push(t);
}
const GT = new Uint32Array(up.length * 3);
up.forEach((t, i) => GT.set(GT0.subarray(t * 3, t * 3 + 3), i * 3));
const cell = new Map<string, number[]>();
for (let t = 0; t < GT.length / 3; t++) {
  const a = GT[t * 3];
  const k = `${Math.floor(GP[a * 3] / 1)},${Math.floor(GP[a * 3 + 2] / 1)}`;
  (cell.get(k) ?? cell.set(k, []).get(k)!).push(t);
}
/** Height of the ground's top at (x, z): the triangle under the point. */
function heightAt(x: number, z: number) {
  for (let dx = -1; dx <= 1; dx++)
    for (let dz = -1; dz <= 1; dz++)
      for (const t of cell.get(`${Math.floor(x) + dx},${Math.floor(z) + dz}`) ??
        []) {
        const v = [0, 1, 2].map((k) => GT[t * 3 + k]);
        const p = v.map((i) => [GP[i * 3], GP[i * 3 + 1], GP[i * 3 + 2]]);
        const d =
          (p[1][2] - p[2][2]) * (p[0][0] - p[2][0]) +
          (p[2][0] - p[1][0]) * (p[0][2] - p[2][2]);
        const w0 =
          ((p[1][2] - p[2][2]) * (x - p[2][0]) +
            (p[2][0] - p[1][0]) * (z - p[2][2])) /
          d;
        const w1 =
          ((p[2][2] - p[0][2]) * (x - p[2][0]) +
            (p[0][0] - p[2][0]) * (z - p[2][2])) /
          d;
        const w2 = 1 - w0 - w1;
        if (w0 >= -1e-6 && w1 >= -1e-6 && w2 >= -1e-6)
          return w0 * p[0][1] + w1 * p[1][1] + w2 * p[2][1];
      }
  return -0.05;
}
// broad smooth fields (sums of waves 6 to 14 m long) for where each tile lies and the tint
const wave = (seed: number) => {
  const r = L.rng(seed);
  const w = Array.from({ length: 4 }, () => ({
    k: (2 * Math.PI) / (6 + r() * 8),
    a: r() * Math.PI,
    p: r() * 6.28,
  }));
  return (x: number, z: number) =>
    w.reduce(
      (s, q) =>
        s + Math.sin(q.k * (x * Math.cos(q.a) + z * Math.sin(q.a)) + q.p),
      0,
    ) / 4;
};
const wA = wave(21),
  wB = wave(22),
  wT = wave(23);
const groundFile = path.join(L.WORK, "scene-ground.glb");
const jpg = (f: string) =>
  L.sharp(f).resize(1024, 1024).jpeg({ quality: 88 }).toBuffer();
const gr = groundGlbMulti(
  { positions: GP, triangles: GT },
  // the scene file carries each tile as JPEG at 1024 (2 mm a texel) to keep the render light
  await Promise.all(
    FLOORS.map(async (f) => ({
      name: f.name,
      tile: f.tile,
      turn: f.turn,
      maps: {
        base: await jpg(matFile(f.name, "c")),
        normal: await jpg(matFile(f.name, "n")),
        orm: await jpg(matFile(f.name, "orm")),
      },
    })),
  ),
  (x, z) => (wA(x, z) > 0.2 ? 1 : wB(x, z) > 0.15 ? 2 : 0),
  (x, z) => {
    const t = 1 + wT(x, z) * 0.18;
    return [t, t * 0.97, t * 0.95];
  },
  groundFile,
);
L.say(
  `ground: ${gr.triangles} triangles (smooth), tiles ${FLOORS.map((f, i) => `${f.name} ${gr.perMaterial[i]}`).join(", ")}`,
);

// ---------------------------------------------------------------- layout
const N3 = (n: string) => path.join(L.N3KIT, `${n}.glb`);
const K = (n: string) => path.join(L.KIT, `${n}.glb`);
const TRUNKS: { at: [number, number]; file: string; turn: number }[] = [
  { at: [-6, -4], file: "giant_trunk", turn: 0.3 },
  { at: [8, 6.5], file: "giant_trunk_3", turn: 2.1 },
];
const LOG = {
  a: [-1, -11] as [number, number],
  b: [7, -9] as [number, number],
};
const ROCKS: [number, number][] = [
  [-11, 8],
  [-9, 9.5],
  [12, -4],
];
// the trail: left open (pieces kept off a 1.8 m band), trodden paler (earth patches along it)
const TRAIL: [number, number][] = [
  [-16, 4],
  [-8, 3.2],
  [-1, 1.6],
  [4, -1],
  [10, -1.5],
  [16, -3],
];
function trailDist(x: number, z: number) {
  let best = Infinity;
  for (let i = 1; i < TRAIL.length; i++) {
    const [ax, az] = TRAIL[i - 1],
      [bx, bz] = TRAIL[i];
    const vx = bx - ax,
      vz = bz - az;
    const t = Math.max(
      0,
      Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz)),
    );
    best = Math.min(best, Math.hypot(x - ax - vx * t, z - az - vz * t));
  }
  return best;
}
const trunkDist = (x: number, z: number) =>
  Math.min(...TRUNKS.map((t) => Math.hypot(x - t.at[0], z - t.at[1])));
function logDist(x: number, z: number) {
  const [ax, az] = LOG.a,
    [bx, bz] = LOG.b;
  const vx = bx - ax,
    vz = bz - az;
  const t = Math.max(
    0,
    Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz)),
  );
  return Math.hypot(x - ax - vx * t, z - az - vz * t);
}
const rockDist = (x: number, z: number) =>
  Math.min(...ROCKS.map((r) => Math.hypot(x - r[0], z - r[1])));

/** The stated scatter: per kind a base count per square metre, raised near trunks and logs. */
const SCATTER: {
  file: string;
  nodes: string[];
  perM2: number;
  near: number;
  sink: number;
  scale: [number, number];
  keepOff?: number;
  trail?: number;
}[] = [
  {
    file: "litter_patch_s",
    nodes: ["v1", "v2", "v3"],
    perM2: 0.2,
    near: 2,
    sink: 0.012,
    scale: [0.85, 1.2],
    keepOff: 3.2,
  },
  {
    file: "litter_patch_m",
    nodes: ["v1", "v2", "v3"],
    perM2: 0.12,
    near: 2,
    sink: 0.015,
    scale: [0.85, 1.2],
    keepOff: 3.2,
  },
  {
    file: "litter_patch_l",
    nodes: ["v1", "v2", "v3"],
    perM2: 0.05,
    near: 1.5,
    sink: 0.02,
    scale: [0.9, 1.15],
    keepOff: 3.5,
  },
  {
    file: "leaf_scatter",
    nodes: ["leaf_oval", "leaf_heart", "leaf_long", "cluster"],
    perM2: 1.2,
    near: 1,
    sink: 0.0,
    scale: [0.8, 1.3],
    trail: 0.5,
  },
  {
    file: "leaf_scatter",
    nodes: ["needles_a", "needles_b"],
    perM2: 0.8,
    near: 1,
    sink: 0.0,
    scale: [0.8, 1.3],
    trail: 0.5,
  },
  {
    file: "twig_scatter",
    nodes: ["v1", "v2", "v3"],
    perM2: 0.2,
    near: 1.5,
    sink: 0.004,
    scale: [0.8, 1.3],
  },
  {
    file: "branch_piece",
    nodes: ["short", "mid", "long"],
    perM2: 0.025,
    near: 2,
    sink: 0.01,
    scale: [0.9, 1.2],
  },
  {
    file: "bark_slab",
    nodes: ["flake", "slab", "long"],
    perM2: 0.05,
    near: 3,
    sink: 0.004,
    scale: [0.9, 1.2],
    keepOff: 3,
  },
  {
    file: "cone",
    nodes: ["one", "pair", "cluster"],
    perM2: 0.12,
    near: 1,
    sink: 0.0,
    scale: [0.9, 1.1],
  },
  {
    file: "stone_scatter",
    nodes: ["v1", "v2", "v3"],
    perM2: 0.02,
    near: 0,
    sink: 0.01,
    scale: [0.8, 1.2],
  },
  {
    file: "dead_stem",
    nodes: ["v1", "v2", "v3"],
    perM2: 0.04,
    near: 1,
    sink: 0.0,
    scale: [0.8, 1.2],
  },
  {
    file: "grass_tuft",
    nodes: ["short", "medium", "dry"],
    perM2: 0.04,
    near: 0,
    sink: 0.0,
    scale: [0.8, 1.2],
  },
  {
    file: "mushroom",
    nodes: ["single", "group"],
    perM2: 0.01,
    near: 4,
    sink: 0.0,
    scale: [0.9, 1.3],
  },
];

const rnd = L.rng(2024);
const P: Placement[] = [];
const placed: Record<string, number> = {};
const put = (
  file: string,
  node: string | undefined,
  x: number,
  z: number,
  o: { sink?: number; turn?: number; scale?: number; n3?: boolean } = {},
) => {
  P.push({
    file: o.n3 ? N3(file) : K(file),
    ...(node ? { node } : {}),
    at: [x, heightAt(x, z) - (o.sink ?? 0), z],
    turn: o.turn ?? rnd() * Math.PI * 2,
    scale: o.scale ?? 1,
  });
  placed[`${file}${node ? `:${node}` : ""}`] =
    (placed[`${file}${node ? `:${node}` : ""}`] ?? 0) + 1;
};

// the big things
const big: Placement[] = [];
for (const t of TRUNKS)
  big.push({
    file: N3(t.file),
    at: [t.at[0], heightAt(t.at[0], t.at[1]) - 0.25, t.at[1]],
    turn: t.turn,
  });
const la = Math.atan2(LOG.b[1] - LOG.a[1], LOG.b[0] - LOG.a[0]);
const lc: [number, number] = [
  (LOG.a[0] + LOG.b[0]) / 2,
  (LOG.a[1] + LOG.b[1]) / 2,
];
big.push({
  file: N3("fallen_log"),
  at: [lc[0], heightAt(...lc) - 0.12, lc[1]],
  turn: -la,
});
const rockFile = "C:\\dev-overflow\\claude-tmp\\N3\\work\\rock-apart.glb";
for (const [i, r] of ROCKS.entries())
  big.push({
    file: fs.existsSync(rockFile) ? rockFile : N3("rock"),
    at: [r[0], heightAt(...r) - 0.1, r[1]],
    turn: i * 1.7,
    scale: 0.9 + i * 0.15,
  });
for (const [x, z, s] of [
  [-2, -7, 1],
  [3, 9, 0.9],
  [-12, -2, 1.1],
] as [number, number, number][])
  big.push({
    file: N3("giant_fern"),
    at: [x, heightAt(x, z), z],
    turn: x,
    scale: s,
  });

// grounding pieces round the big things
for (const [i, t] of TRUNKS.entries())
  put("trunk_skirt", ["v1", "v2", "v3"][i], t.at[0], t.at[1], {
    sink: 0.05,
    turn: i * 1.1,
  });
for (const [i, t] of TRUNKS.entries())
  for (let k = 0; k < 3; k++) {
    const a = t.turn + k * 2.1 + 0.6;
    put(
      "surface_root",
      ["short", "mid", "long"][(i + k) % 3],
      t.at[0] + Math.cos(a) * 2.4,
      t.at[1] + Math.sin(a) * 2.4,
      { turn: -a + Math.PI, sink: 0.02 },
    );
  }
// drift wedges both sides of the log, moss collars round the rocks
for (const s of [-1, 1]) {
  const nx = -Math.sin(la) * s,
    nz = Math.cos(la) * s;
  for (const f of [0.25, 0.7]) {
    const x = LOG.a[0] + (LOG.b[0] - LOG.a[0]) * f + nx * 0.8,
      z = LOG.a[1] + (LOG.b[1] - LOG.a[1]) * f + nz * 0.8;
    put("drift_wedge", "log", x, z, {
      turn: -la + (s > 0 ? Math.PI : 0),
      sink: 0.02,
    });
  }
}
for (const r of ROCKS) {
  put("moss_collar", "rock", r[0], r[1], { sink: 0.03 });
  put("drift_wedge", "rock", r[0] + 0.9, r[1] + 0.5, { turn: 0.5, sink: 0.02 });
}
// moss on the log ends, cushions round trunk feet
for (const e of [LOG.a, LOG.b])
  put("moss_cushion", "cushion_l", e[0], e[1], { sink: 0.02 });
for (const t of TRUNKS)
  for (let k = 0; k < 4; k++) {
    const a = k * 1.6 + rnd();
    put(
      "moss_cushion",
      ["cushion_m", "sheet_m", "cushion_s", "sheet_l"][k],
      t.at[0] + Math.cos(a) * (5.5 + rnd()),
      t.at[1] + Math.sin(a) * (5.5 + rnd()),
      { sink: 0.02 },
    );
  }
// ground relief: hummocks and a bank; an exposed gully edge with stones by the log
put("dirt_mound", "hummock", -13, -9, { sink: 0.05 });
put("dirt_mound", "mound", 13, 11, { sink: 0.08 });
put("dirt_mound", "bank", -12, 12.5, { sink: 0.1, turn: 0.2 });
put("dirt_mound", "hummock", 2, 12, { sink: 0.05 });
// more relief: hummocks and mounds across the patch (the floor rolls, it is not a plane)
for (const [x, z, n, t] of [
  [-4, -1, "hummock", 0.3],
  [5, 4, "mound", 1.1],
  [-9, 4, "hummock", 2.0],
  [11, -8, "mound", 0.6],
  [-2, 9, "hummock", 2.6],
  [7, 13, "bank", 1.4],
  [-14, -5, "mound", 0.9],
  [14, 4, "hummock", 0.2],
  [-6, -13, "bank", 2.9],
  [3, -14, "hummock", 1.7],
] as [number, number, string, number][])
  if (trailDist(x, z) > 1.5)
    put("dirt_mound", n, x, z, { sink: 0.06, turn: t });
put("earth_patch", "v2", 10.5, -6.5, { turn: 0.4 });
put("mud_rim", "small", 11.5, -11, { sink: 0.03 });
// the trail trodden paler
for (let i = 0; i < 9; i++) {
  const s = i / 8;
  const k = Math.min(TRAIL.length - 2, Math.floor(s * (TRAIL.length - 1)));
  const f = s * (TRAIL.length - 1) - k;
  const x = TRAIL[k][0] + (TRAIL[k + 1][0] - TRAIL[k][0]) * f,
    z = TRAIL[k][1] + (TRAIL[k + 1][1] - TRAIL[k][1]) * f;
  put("earth_patch", i % 2 ? "v1" : "v2", x, z, {
    sink: 0.02,
    turn: Math.atan2(
      TRAIL[k + 1][1] - TRAIL[k][1],
      TRAIL[k + 1][0] - TRAIL[k][0],
    ),
  });
}
// sword-fern drifts of 5 to 20, gaps between them
const DRIFTS: [number, number, number][] = [
  [-10, -6, 20],
  [-2.5, -6.5, 12],
  [12, 2, 18],
  [4, 11, 16],
  [-7, 9, 12],
  [9, -13, 12],
  [-13, 2, 10],
  [1, 4, 8],
  [13, 12, 14],
  [-12, -13, 14],
  [6, -4, 7],
];
for (const [cx, cz, n] of DRIFTS)
  for (let i = 0; i < n; i++) {
    const r = Math.sqrt(rnd()) * (1.2 + n * 0.12),
      a = rnd() * 6.28;
    const x = cx + Math.cos(a) * r,
      z = cz + Math.sin(a) * r;
    if (trailDist(x, z) < 1.2 || trunkDist(x, z) < 3) continue;
    put(
      "sword_fern",
      ["young", "grown", "old", "grown"][Math.floor(rnd() * 4)],
      x,
      z,
      { scale: 0.85 + rnd() * 0.3 },
    );
  }
// the trunk feet dressed, not kept clear: in each foot's bays (between its flanges, 3.2 to 5.5 m
// out) a fern drift of 4 to 7, litter patches, a fallen branch and bark slabs shed from the trunk
for (const t of TRUNKS)
  for (let b = 0; b < 4; b++) {
    const a = t.turn + b * 1.57 + 0.4 + rnd() * 0.5;
    const n = 4 + Math.floor(rnd() * 4);
    for (let i = 0; i < n; i++) {
      const r = 3.3 + rnd() * 2.2,
        aa = a + (rnd() - 0.5) * 0.6;
      const x = t.at[0] + Math.cos(aa) * r,
        z = t.at[1] + Math.sin(aa) * r;
      if (trailDist(x, z) < 1.2) continue;
      put("sword_fern", ["grown", "old", "young"][i % 3], x, z, {
        scale: 0.9 + rnd() * 0.3,
      });
    }
    const pa = a + 0.7;
    put(
      "litter_patch_l",
      ["v1", "v2", "v3"][b % 3],
      t.at[0] + Math.cos(pa) * 3.6,
      t.at[1] + Math.sin(pa) * 3.6,
      { sink: 0.02 },
    );
    put(
      "litter_patch_m",
      ["v1", "v2", "v3"][(b + 1) % 3],
      t.at[0] + Math.cos(pa + 0.3) * 4.6,
      t.at[1] + Math.sin(pa + 0.3) * 4.6,
      { sink: 0.015 },
    );
    put(
      "bark_slab",
      ["slab", "long", "flake"][b % 3],
      t.at[0] + Math.cos(pa - 0.2) * 3.2,
      t.at[1] + Math.sin(pa - 0.2) * 3.2,
      { sink: 0.004, turn: -pa },
    );
    if (b % 2 === 0)
      put(
        "branch_piece",
        b ? "mid" : "long",
        t.at[0] + Math.cos(a + 0.4) * 4.4,
        t.at[1] + Math.sin(a + 0.4) * 4.4,
        { sink: 0.02, turn: -a + 1.2 },
      );
  }
// clover carpet in the damp corner by the puddle, saplings, ivy at the trunk feet
for (let i = 0; i < 9; i++)
  put(
    "clover_carpet",
    ["v1", "v2", "v3"][i % 3],
    9 + rnd() * 6,
    -14 + rnd() * 6,
  );
for (const [x, z, n] of [
  [-4, 6, "young"],
  [14, 8, "tall"],
  [-14, -12, "tall"],
  [5, -6, "seedling"],
  [-8, 12, "young"],
  [1, 6, "seedling"],
  [9, 9, "young"],
  [-11, 6, "tall"],
  [6, -10, "young"],
  [-3, -12, "tall"],
  [12, -6, "seedling"],
  [-6, 2, "young"],
  [2, -3, "seedling"],
  [15, 13, "tall"],
] as [number, number, string][])
  put("sapling", n, x, z);
for (const t of TRUNKS)
  put("ivy_runner", "climb", t.at[0] + 2.7, t.at[1], { turn: 0 });
put("sedge_clump", "v2", 12.8, -10, {});
put("sedge_clump", "v1", 10.2, -11.8, {});

// the stated scatter over the whole patch
for (const s of SCATTER) {
  // candidates at (1 + near) times the base count; kept at the base share away from trunks, the log
  // and rocks, all kept right beside them (near falls from 1 to 0 over 4 m)
  const n = Math.round(s.perM2 * 900 * (1 + s.near));
  for (let i = 0; i < n; i++) {
    const x = (rnd() - 0.5) * 30,
      z = (rnd() - 0.5) * 30;
    const near = Math.max(
      0,
      1 -
        Math.max(
          0,
          Math.min(trunkDist(x, z) - 3, logDist(x, z), rockDist(x, z)),
        ) /
          4,
    );
    if (rnd() > (1 + s.near * near) / (1 + s.near)) continue;
    if (trailDist(x, z) < 0.9 && rnd() > (s.trail ?? 0)) continue;
    if (s.keepOff && trunkDist(x, z) < s.keepOff) continue;
    if (logDist(x, z) < 0.5) continue;
    put(s.file, s.nodes[Math.floor(rnd() * s.nodes.length)], x, z, {
      sink: s.sink,
      scale: s.scale[0] + rnd() * (s.scale[1] - s.scale[0]),
    });
  }
}
L.say(
  `placed: ${Object.entries(placed)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ")}`,
);
fs.writeFileSync(
  path.join(L.FINAL, "scene-placed.json"),
  JSON.stringify(placed, null, 1),
);

const bare = placeGlb(
  [{ file: groundFile, at: [0, 0, 0] }, ...big],
  path.join(L.WORK, "scene-bare.glb"),
);
const full = placeGlb(
  [{ file: groundFile, at: [0, 0, 0] }, ...big, ...P],
  path.join(L.WORK, "scene-full.glb"),
);
L.say(
  `scene files: bare ${bare.placed} placements; dressed ${full.placed} placements of ${full.files} files (${full.missing} missing nodes)`,
);

// ---------------------------------------------------------------- renders
const EYE = 1.7;
const VIEWS: { name: string; pos: V3; at: V3 }[] = [
  { name: "eye 1.7 m from the south", pos: [1, EYE, 15], at: [-1, 1.2, -2] },
  { name: "eye 1.7 m from the north", pos: [-1, EYE, -15], at: [2, 1.2, 3] },
  { name: "eye 1.7 m from the east", pos: [15, EYE, 0], at: [-2, 1.2, 1] },
  { name: "eye 1.7 m from the west", pos: [-15, EYE, 1], at: [3, 1.2, 0] },
  {
    name: "close 0.5 m at a trunk foot",
    pos: [-1.2, 0.5, 0.2],
    at: [-5, 0.3, -3],
  },
  { name: "close 0.5 m on the floor", pos: [6, 0.5, -3], at: [3, 0.0, -8] },
];
const studio = L.getStudio();
const W = 1200,
  H = 675;
// The studio renders about 350 000 triangles at most, so each view gets its own file: the pieces
// in its sight (inside the view's width plus a margin, not behind the camera), small litter only
// within 9 m (patches, earth and clover 16 m), as a game culls and drops small things with distance. The big things
// and the grounding pieces are always in.
const TRI_CAP = 320000;
const SMALL =
  /leaf_scatter|twig_scatter|cone|stone_scatter|mushroom|dead_stem|grass_tuft/;
const PATCH = /litter_patch/;
function inSight(v: { pos: V3; at: V3 }, p: Placement, close: boolean) {
  const dx = p.at[0] - v.pos[0],
    dz = p.at[2] - v.pos[2];
  const fx = v.at[0] - v.pos[0],
    fz = v.at[2] - v.pos[2];
  const fl = Math.hypot(fx, fz) || 1;
  const ahead = (dx * fx + dz * fz) / fl;
  const side = Math.abs(dx * fz - dz * fx) / fl;
  const d = Math.hypot(dx, dz);
  if (ahead < -2.5) return false;
  if (side > Math.max(0, ahead) * 1.35 + 3) return false; // 70 deg across 16:9, plus a margin
  const far = SMALL.test(p.file)
    ? close
      ? 5
      : 9
    : PATCH.test(p.file) || /earth_patch|clover/.test(p.file)
      ? close
        ? 8
        : 16
      : Infinity;
  return d <= far;
}
async function render(withPieces: boolean) {
  const out: Buffer[] = [];
  for (const [i, v] of VIEWS.entries()) {
    const close = v.name.startsWith("close");
    let parts = withPieces ? P.filter((p) => inSight(v, p, close)) : [];
    // still over the studio's reach: the farthest pieces go first (as a game's far cull)
    const base =
      trianglesOf(groundFile) +
      big.reduce((s, p) => s + trianglesOf(p.file, p.node), 0);
    const dist = (p: Placement) =>
      Math.hypot(p.at[0] - v.pos[0], p.at[2] - v.pos[2]);
    parts.sort((a, b) => dist(a) - dist(b));
    let sum = base;
    const kept: Placement[] = [];
    for (const p of parts) {
      const t = trianglesOf(p.file, p.node);
      if (sum + t > TRI_CAP) break;
      sum += t;
      kept.push(p);
    }
    if (withPieces)
      L.say(
        `view ${i + 1}: ${kept.length} of ${parts.length} in sight kept, ${sum} triangles${kept.length < parts.length ? `, cut beyond ${dist(parts[kept.length]).toFixed(1)} m` : ""}`,
      );
    parts = kept;
    const f = placeGlb(
      [{ file: groundFile, at: [0, 0, 0] }, ...big, ...parts],
      path.join(L.WORK, `scene-${withPieces ? "full" : "bare"}-v${i + 1}.glb`),
    );
    const m = await studio.readMesh(f.out);
    const png = await L.shotCam(
      m,
      { name: v.name, camera: { position: v.pos, target: v.at, fov: 70 } },
      { tile: W },
    );
    out.push(
      await L.sharp(png)
        .extract({ left: 0, top: Math.round((W - H) / 2), width: W, height: H })
        .png()
        .toBuffer(),
    );
  }
  return out;
}
const withP = await render(true);
const without = await render(false);
const tiles: Buffer[] = [];
for (let i = 0; i < VIEWS.length; i++) {
  tiles.push(await L.label(without[i], `without the pieces: ${VIEWS[i].name}`));
  tiles.push(await L.label(withP[i], `with the pieces: ${VIEWS[i].name}`));
}
const sheet = path.join(L.SHEETS, `scene-${round}.png`);
await L.grid(tiles, 2, sheet);
L.publish(sheet);
for (const [i, b] of withP.entries()) {
  const f = path.join(L.SHEETS, `scene-${round}-view${i + 1}.png`);
  fs.writeFileSync(f, b);
  L.publish(f);
}
L.say(`scene sheet ${sheet}`);

// the judge: our eye-height view beside the closest target picture (private, never in the repository)
if (targets && fs.existsSync(targets)) {
  const pics = fs.readFileSync(targets, "utf8").split(/\r?\n/).filter(Boolean);
  const pairs: Buffer[] = [];
  for (const [i, p] of pics.entries()) {
    const ours = withP[[0, 2, 1, 3][i % 4]];
    const t = await L.sharp(p)
      .resize({ width: W, height: H, fit: "cover" })
      .png()
      .toBuffer();
    pairs.push(await L.label(t, `target ${i + 1}`));
    pairs.push(await L.label(ours, `ours: ${VIEWS[[0, 2, 1, 3][i % 4]].name}`));
  }
  const pf = path.join(L.PRIVATE, `scene-${round}-vs-target.png`);
  await L.grid(pairs, 2, pf);
  L.say(`private judge sheet ${pf}`);
}
await L.closeStudio();
L.saveLog(`scene-${round}`);
console.log(
  `done scene ${round} in ${((performance.now() - t0) / 1000).toFixed(0)} s`,
);
