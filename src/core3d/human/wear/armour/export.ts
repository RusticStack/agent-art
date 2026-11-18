// The armoured person in one glb: the painted body (hidden faces left out), each clothing piece
// with its own maps, each armour piece with its painted maps and, where it has them, a glass
// material (visors, lenses) and an emissive material (lit panels); one skin (the body's skeleton)
// and a clip of the test poses. Read back: the materials found again and every vertex compared
// posed against the toolset's linear blend.
import type { RegionMesh } from "../../../kernel/mesh/types.ts";
import type { UVLayout } from "../../../surface/unwrap.ts";
import type { Flattened } from "../../../surface/layers.ts";
import { writeGlb, readGlb } from "../../../backends/gltf.ts";
import type { GlbInput, GlbResult } from "../../../backends/gltf.ts";
import { glbRig, poseGlb } from "../../../rig/glb.ts";
import { buildClip, forward, solvePose } from "../../../rig/pose.ts";
import type { PoseSpec } from "../../../rig/pose.ts";
import { skinLinear } from "../../../rig/corrective.ts";
import { INFLUENCES } from "../../../rig/weights.ts";
import { paintSkin } from "../../skin.ts";
import type { SkinSpec } from "../../skin.ts";
import { toRegionMesh } from "../../../soft/fixed/index.ts";
import type { PaintSpec } from "../paint.ts";
import { paintPiece } from "../paint.ts";
import type { DressedArmour } from "./sets.ts";
import type { ArmourPaint } from "./paint.ts";
import { paintArmour } from "./paint.ts";

export interface ArmourGlb extends GlbResult {
  /** Read back: per checked pose, the largest distance between the file's and the toolset's vertex, mm. */
  check: { pose: string; mm: number }[];
  /** Materials read back from the file, by kind. */
  kinds: { opaque: number; glass: number; emissive: number };
  painted: string[];
}

/**
 * Writes the person, the clothing and the armour as one glb: `armourGlb(d, SET_PAINT.heavy,
 * PAINTS.shooter, { file })`. `clothing` paints each clothing piece by name (mirrored pieces use
 * the left one's paint).
 */
export function armourGlb(
  d: DressedArmour,
  paint: ArmourPaint,
  clothing: Record<string, PaintSpec>,
  opts: {
    skin?: SkinSpec;
    check?: string[];
    file?: string;
    skinSize?: number;
  } = {},
): ArmourGlb {
  const body = d.dressed.body;
  const f = { ...body.base, positions: body.positions };
  const uv = body.base.carried.uv;
  if (!uv) throw new Error("armour glb: the base has no stored UVs");
  const S = opts.skinSize ?? 1024;
  const skin = paintSkin(
    f,
    { size: S, uv } as never,
    opts.skin ?? {},
    body.positions,
  );
  const full = toRegionMesh(f);
  const keep: number[] = [];
  for (let t = 0; t < full.triangles.length / 3; t++)
    if (!d.dressed.mask.hidden[t]) keep.push(t);
  const T = new Uint32Array(keep.length * 3);
  const region = new Uint32Array(keep.length);
  const UV = new Float32Array(keep.length * 6);
  keep.forEach((t, i) => {
    for (let k = 0; k < 3; k++) T[3 * i + k] = full.triangles[3 * t + k];
    region[i] = full.region[t];
    for (let k = 0; k < 6; k++) UV[6 * i + k] = uv[6 * t + k];
  });
  const bodyMesh = { ...full, triangles: T, region } as RegionMesh;
  const bodyLayout = {
    size: S,
    density: 0,
    margin: 0,
    uv: UV,
    chartOf: new Uint32Array(keep.length),
    charts: [],
    regionNames: bodyMesh.regions.map((r) => r.name),
    stats: {
      charts: 1,
      coverage: 0,
      densityRange: [1e9, 1e9],
      worstStretch: 1,
      worstChart: 0,
      joined: 0,
    },
  } as unknown as UVLayout;
  const bodyMaps = {
    size: S,
    baseColor: skin.baseColor,
    metallicRoughness: skin.orm,
    emissive: new Uint8ClampedArray(S * S * 4),
    applied: ["skin"],
    lost: [],
    materials: [],
    bare: [],
    materialOfRegion: new Int32Array(bodyMesh.regions.length).fill(-1),
    touched: {},
    decals: [],
    height: null,
    normal: null,
    effects: [],
    notes: [],
    ms: skin.ms,
  } as unknown as Flattened;
  const inputs: GlbInput[] = [
    {
      mesh: bodyMesh,
      layout: bodyLayout,
      maps: bodyMaps,
      set: "body",
      material: "skin",
    },
  ];
  const painted: string[] = [];
  for (const p of d.dressed.pieces) {
    const spec = clothing[p.name] ?? clothing[p.name.replace(/_r$/, "")];
    if (!spec)
      throw new Error(
        `armour glb: no paint for the clothing piece "${p.name}"; give clothing["${p.name}"] = { material, colour }`,
      );
    const pp = paintPiece(p, spec);
    painted.push(pp.reply);
    inputs.push(pp.input);
  }
  for (const p of d.armour) {
    const pa = paintArmour(p, paint);
    painted.push(pa.reply);
    inputs.push(pa.input);
  }
  const pieces = [...d.dressed.pieces, ...d.armour];
  const nv = inputs.reduce((s, i) => s + i.mesh.positions.length / 3, 0);
  const joints = new Int16Array(nv * INFLUENCES).fill(-1);
  const shares = new Float64Array(nv * INFLUENCES);
  let o = 0;
  for (const w of [body.weights, ...pieces.map((p) => p.weights)]) {
    joints.set(w.joints, o * INFLUENCES);
    shares.set(w.shares, o * INFLUENCES);
    o += w.joints.length / INFLUENCES;
  }
  const poses = d.dressed.poses;
  const checkPoses =
    opts.check ??
    ["arms up", "squat", "rifle hold"].filter((x) =>
      poses.some((p) => p.name === x),
    );
  const keys: { t: number; pose: PoseSpec }[] = [
    { t: 0, pose: { name: "rest" } },
  ];
  checkPoses.forEach((nm, i) => {
    const fp = poses.find((p) => p.name === nm);
    if (!fp)
      throw new Error(
        `armour glb: no test pose "${nm}"; poses are ${poses.map((p) => p.name).join(", ")}`,
      );
    keys.push({ t: i + 1, pose: fp.pose });
  });
  const clip = buildClip(body.skeleton, { name: "fit_poses", keys }).clip;
  const rig = glbRig(body.skeleton, { joints, shares }, { clips: [clip] });
  const r = writeGlb(inputs, {
    name: "armoured",
    rig,
    densityClass: "prop",
    texelFloor: 0,
    ...(opts.file ? { file: opts.file } : {}),
  });
  const read = readGlb(r.glb);
  const kinds = { opaque: 0, glass: 0, emissive: 0 };
  for (const m of r.facts.materials) kinds[m.kind]++;
  const rest = poseGlb(read);
  const src = new Float64Array(nv * 3);
  o = 0;
  for (const i of inputs) {
    src.set(i.mesh.positions, o * 3);
    o += i.mesh.positions.length / 3;
  }
  const key = (x: number, y: number, z: number) =>
    `${Math.round(x * 2e4)},${Math.round(y * 2e4)},${Math.round(z * 2e4)}`;
  const byPos = new Map<string, number>();
  for (let v = 0; v < nv; v++)
    byPos.set(key(src[3 * v], src[3 * v + 1], src[3 * v + 2]), v);
  const match = new Int32Array(rest.positions.length / 3).fill(-1);
  for (let v = 0; v < match.length; v++)
    match[v] =
      byPos.get(
        key(
          rest.positions[3 * v],
          rest.positions[3 * v + 1],
          rest.positions[3 * v + 2],
        ),
      ) ?? -1;
  const check = checkPoses.map((nm, i) => {
    const posed = poseGlb(read, clip.name, i + 1);
    const fp = poses.find((p) => p.name === nm)!;
    const ours = skinLinear(
      src,
      { joints, shares },
      forward(body.skeleton, solvePose(body.skeleton, fp.pose).pose),
    );
    let worst = 0;
    for (let v = 0; v < match.length; v++) {
      const s = match[v];
      if (s < 0) continue;
      worst = Math.max(
        worst,
        Math.hypot(
          posed.positions[3 * v] - ours[3 * s],
          posed.positions[3 * v + 1] - ours[3 * s + 1],
          posed.positions[3 * v + 2] - ours[3 * s + 2],
        ),
      );
    }
    return { pose: nm, mm: worst * 1000 };
  });
  const unmatched = [...match].filter((x) => x < 0).length;
  return {
    ...r,
    check,
    kinds,
    painted,
    reply: `${r.reply}\narmour glb: ${d.armour.length} armour and ${d.dressed.pieces.length} clothing pieces, one skin; materials ${kinds.opaque} opaque, ${kinds.glass} glass, ${kinds.emissive} emissive\nread back: ${check.map((c) => `${c.pose} ${c.mm.toFixed(2)} mm`).join(", ")} largest vertex difference from the toolset's linear blend${unmatched ? ` (${unmatched} file vertices not matched)` : ""}; correctives stay in the toolset (the file plays linear blend)`,
  };
}
