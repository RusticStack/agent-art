// P3.3n (not product code): the generated cases of the package's tests built and drawn through a
// perspective camera (CPU render in the materials' colours), one picture per case, to open.
//   node docs/plans/3d-replan/handover/P3.3n/cases.ts <out dir> [case ...]
// Metres; Y up, nose +Z, the body's left +X.
import fs from "node:fs";
import path from "node:path";
import {
  buildRails,
  buildRailsGroup,
  type RailsSpec,
} from "../../../../../src/core3d/soft/rails.ts";
import type {
  RegionMesh,
  Vec3,
} from "../../../../../src/core3d/kernel/mesh/types.ts";
import { renderModel } from "../../../../../src/core3d/compare/picture-sheet.ts";
import { encodePng } from "../../../../../src/core3d/backends/picture.ts";
import type { Basis } from "../../../../../src/core3d/ref/campairs.ts";

type V3 = [number, number, number];
const W = 900;
const H = 600;
function lookAt(P: V3, T: V3, fov = 35): Basis {
  const nn = (v: V3): V3 => {
    const l = Math.hypot(...v);
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const f = nn([T[0] - P[0], T[1] - P[1], T[2] - P[2]]);
  const r = nn([-f[2], 0, f[0]]);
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
    F: H / 2 / Math.tan((fov * Math.PI) / 360),
    cx: W / 2,
    cy: H / 2,
  } as Basis;
}

// the lip test's swept wing and pod
const ZS = [-3, -2, -1.5, -1, 0, 1, 1.5, 2, 3];
const half = (z: number) =>
  Math.abs(z) <= 1 ? 1.2 : Math.max(0.5, 1.2 - 0.9 * (Math.abs(z) - 1));
const wing: RailsSpec = {
  rails: [
    { name: "top", points: ZS.map((z) => [0, 0.25, z] as Vec3) },
    { name: "wing_top", points: ZS.map((z) => [half(z), 0.1, z] as Vec3) },
    { name: "wing_bot", points: ZS.map((z) => [half(z), -0.1, z] as Vec3) },
    { name: "keel", points: ZS.map((z) => [0, -0.25, z] as Vec3) },
  ],
  stations: ZS,
};
const ln = (x: number, y: number, zs = [-3, 3]): Vec3[] =>
  zs.map((z) => [x, y, z] as Vec3);
const pod = (share: object): RailsSpec => ({
  mirror: false,
  rails: [
    { name: "inner", points: ln(1.2, 0.1) },
    { name: "in_top", points: ln(1.25, 0.35) },
    { name: "out_top", points: ln(1.8, 0.35) },
    { name: "out_bot", points: ln(1.8, -0.5) },
    { name: "in_bot", points: ln(1.25, -0.5) },
    { name: "inner_low", points: ln(1.2, -0.1) },
  ],
  stations: [-3, -2, -1, 0, 1, 2, 3],
  material: "silver",
  shares: { rail: "wing_top", of: "hull", from: -1, to: 1, ...share },
});
const lipShare = {
  lip: {
    overhang: 0.06,
    radius: 0.04,
    recess: 0.05,
    length: 0.5,
    material: "dark",
  },
};
const box = (lobes: object[]): RailsSpec => ({
  mirror: false,
  rails: [
    { name: "in_mid", points: ln(0, 0, [-2, 2]) },
    { name: "in_top", points: ln(0, 0.4, [-2, 2]) },
    { name: "out_top", points: ln(1.6, 0.4, [-2, 2]) },
    { name: "out_mid", points: ln(1.6, -0.2, [-2, 2]) },
    { name: "out_bot", points: ln(1.6, -0.8, [-2, 2]) },
    { name: "in_bot", points: ln(0, -0.8, [-2, 2]) },
  ],
  stations: [-2, -1.6, -1.2, -0.6, 0, 2],
  material: "silver",
  paint: [{ material: "dark", end: "rear", part: "lobe" }],
  ends: { rear: { kind: "flat", lobes, lobe_blend: 0.8 } as never },
});
const mats = {
  silver: { colour: "#c8ccd2", roughness: 0.4, metallic: 0.8 },
  dark: { colour: "#26282c", roughness: 0.8, metallic: 0 },
  brass: { colour: "#c8a050", roughness: 0.4, metallic: 0.8 },
  red: { colour: "#8a1c1c", roughness: 0.6, metallic: 0 },
};

const CASES: Record<
  string,
  () => { mesh: RegionMesh; cam: Basis; lines: string[] }
> = {
  lip: () => {
    const g = buildRailsGroup([
      { op: "hull", spec: { ...wing, material: "silver" } },
      { op: "pod", spec: pod(lipShare) },
    ]);
    return {
      mesh: g.mesh,
      cam: lookAt([-0.6, 1.6, 4.2], [1.2, 0, 0.8]),
      lines: g.words,
    };
  },
  "lip-rear": () => {
    const g = buildRailsGroup([
      { op: "hull", spec: { ...wing, material: "silver" } },
      { op: "pod", spec: pod(lipShare) },
    ]);
    return {
      mesh: g.mesh,
      cam: lookAt([-0.8, 1.2, -4.2], [1.2, 0, -1]),
      lines: [],
    };
  },
  "runout-end": () => {
    const g = buildRailsGroup([
      { op: "hull", spec: { ...wing, material: "silver" } },
      { op: "pod", spec: pod({ runout: { length: 0.6, facets: 3 } }) },
    ]);
    return {
      mesh: g.mesh,
      cam: lookAt([-0.6, 1.6, 4.2], [1.2, 0, 1.2]),
      lines: g.words,
    };
  },
  lobes2: () => {
    const b = buildRails(
      "pod",
      box([
        { centre: [0.45, 0.0], radius: 0.38, depth: 0.2 },
        { centre: [1.15, 0.0], radius: 0.38, depth: 0.2, inset: 0.08 },
      ]),
    );
    return {
      mesh: b.mesh,
      cam: lookAt([2.6, 1.6, -5.2], [0.8, -0.2, -1.5]),
      lines: b.report,
    };
  },
  lobes3: () => {
    const b = buildRails(
      "pod",
      box([
        { centre: [0.3, 0.15], radius: 0.32 },
        { centre: [0.8, 0.15], radius: 0.32 },
        { centre: [1.3, 0.15], radius: 0.32 },
      ]),
    );
    return {
      mesh: b.mesh,
      cam: lookAt([2.6, 1.6, -5.2], [0.8, -0.2, -1.5]),
      lines: b.report,
    };
  },
};
const swell = (split?: string): RailsSpec => {
  const ats = [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5];
  const N = 7;
  return {
    sections: ats.map((at) => ({
      at,
      points: Array.from({ length: N }, (_, k) => {
        const a = (Math.PI * k) / (N - 1);
        return {
          name: `p${k}`,
          u: Math.sin(a),
          v: 0.5 + 0.5 * Math.cos(a),
          fold: "soft" as const,
        };
      }),
    })),
    guides: {
      half_width: [
        [-2.5, 0.3],
        [-1.2, 0.95],
        [2.5, 0.55],
      ],
      top: [
        [-2.5, 0.15],
        [1.2, 0.75],
        [2.5, 0.4],
      ],
      bottom: [
        [-2.5, -0.15],
        [1.2, -0.6],
        [2.5, -0.35],
      ],
    },
    rails: [],
    stations: ats,
    material: "silver",
    ...(split ? { split: split as "fold" } : {}),
  };
};
for (const s of ["strip", "fold"])
  CASES[`swell-${s}`] = () => {
    const b = buildRails("b", swell(s));
    return {
      mesh: b.mesh,
      cam: lookAt([3.2, 1.6, 3.6], [0, 0, 0]),
      lines: b.report,
    };
  };
CASES["lobes2-fold"] = () => {
  const sp = box([
    { centre: [0.45, 0.0], radius: 0.38, depth: 0.2 },
    { centre: [1.15, 0.0], radius: 0.38, depth: 0.2, inset: 0.08 },
  ]);
  const b = buildRails("pod", { ...sp, split: "fold" });
  return {
    mesh: b.mesh,
    cam: lookAt([2.6, 1.6, -5.2], [0.8, -0.2, -1.5]),
    lines: b.report,
  };
};
// a six-sided mouth on a raked, swept front (the shape the multi-view craft's pod mouth is stated
// with): flat top, slanted upper sides, upright outer and inner sides, flat bottom
const hexPod = (front: object, extra: Partial<RailsSpec> = {}): RailsSpec => {
  const hex: [string, number, number][] = [
    ["in_top", 0.3, 0.3],
    ["out_top", 0.9, 0.3],
    ["out_up", 1.15, 0.05],
    ["out_low", 1.15, -0.35],
    ["out_bot", 0.95, -0.5],
    ["in_bot", 0.2, -0.5],
    ["in_low", 0.05, -0.3],
    ["in_up", 0.05, 0.05],
  ];
  const zs = [-1, 0, 1, 1.6];
  // the body narrows and drops toward the mouth
  const at = (x: number, y: number, z: number): Vec3 => {
    const t = (z + 1) / 2.6;
    return [0.6 + (x - 0.6) * (1 - 0.15 * t), y * (1 - 0.1 * t) - 0.15 * t, z];
  };
  return {
    mirror: false,
    rails: hex.map(([name, x, y]) => ({
      name,
      points: zs.map((z) => at(x, y, z)),
    })),
    stations: zs,
    material: "silver",
    paint: [
      { material: "red", end: "front", part: "recess" },
      { material: "dark", end: "front", part: "cap" },
      { material: "brass", end: "front", part: "lip" },
    ],
    ends: { front: front as never },
    ...extra,
  };
};
const mouthOld = {
  kind: "flat",
  rake: 45,
  sweep: 8,
  inset: 0.05,
  recess: 0.3,
  lip: { proud: 0.03, sides: ["top", "inner", "outer"] },
  round: { width: 0.06, facets: 2, mouth: 0.03 },
};
const frontCam = lookAt([0.6, -0.1, 6], [0.6, -0.15, 1.6], 12);
const sideCam = lookAt([2.6, 0.9, 4.2], [0.6, -0.15, 1.4], 22);
CASES["mouth-old"] = () => {
  const b = buildRails("pod", hexPod(mouthOld));
  return { mesh: b.mesh, cam: frontCam, lines: b.report };
};
CASES["mouth-old-side"] = () => {
  const b = buildRails("pod", hexPod(mouthOld));
  return { mesh: b.mesh, cam: sideCam, lines: [] };
};
const mouthRim = {
  kind: "flat",
  rake: 45,
  sweep: 8,
  inset: 0.05,
  recess: 0.3,
  rim: { width: 0.02, flush: true, material: "brass" },
};
CASES["mouth-rim"] = () => {
  const b = buildRails("pod", hexPod(mouthRim));
  return { mesh: b.mesh, cam: frontCam, lines: b.report };
};
CASES["mouth-rim-side"] = () => {
  const b = buildRails("pod", hexPod(mouthRim));
  return { mesh: b.mesh, cam: sideCam, lines: [] };
};
CASES["mouth-old-low"] = () => {
  const b = buildRails("pod", hexPod(mouthOld));
  return {
    mesh: b.mesh,
    cam: lookAt([1.2, -1.2, 3.4], [0.6, -0.55, 1.6], 14),
    lines: [],
  };
};
CASES["mouth-noround-low"] = () => {
  const b = buildRails("pod", hexPod({ ...mouthOld, round: undefined }));
  return {
    mesh: b.mesh,
    cam: lookAt([1.2, -1.2, 3.4], [0.6, -0.55, 1.6], 14),
    lines: [],
  };
};
export { CASES, hexPod, lookAt, mats };

const out = process.argv[2] ?? "evidence/P3.3n/cases";
const want = process.argv.slice(3);
fs.mkdirSync(out, { recursive: true });
for (const [name, mk] of Object.entries(CASES)) {
  if (want.length && !want.includes(name)) continue;
  const c = mk();
  const pic = renderModel(c.mesh, {
    camera: { basis: c.cam },
    width: W,
    height: H,
    materials: mats as never,
  });
  const f = path.join(out, `${name}.png`);
  await encodePng(pic.raster, f);
  console.log(
    `${name}: ${c.mesh.triangles.length / 3} triangles, ${c.mesh.check?.ok ? "valid" : `NOT valid ${c.mesh.check?.message}`}; ${f}`,
  );
  for (const l of c.lines.filter((x) =>
    /lip|lobe|run-out|rim|split|fold/.test(x),
  ))
    console.log(`  ${l}`);
}
