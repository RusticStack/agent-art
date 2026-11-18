// Paint and export of a dressed person. Each piece is unwrapped by the surface tools (`unwrap`,
// `cover`) and painted per texel from its material: a cloth weave, canvas, knit, leather grain,
// webbing ribs, painted metal, rubber, polymer or a tinted lens; tone noise, restrained wear on
// edges, dirt toward the ground, and a normal map for the weave and the stitch lines along each
// seam. The body keeps its own painted skin (with the hidden faces left out). Everything goes in
// one glb: one skin and its clips shared by the body and every piece, a material per piece.
import type { V3 } from "../../rig/math.ts";
import type { RegionMesh } from "../../kernel/mesh/types.ts";
import type { UVLayout } from "../../surface/unwrap.ts";
import { unwrap } from "../../surface/unwrap.ts";
import { cover } from "../../surface/raster.ts";
import { fbm3 } from "../../surface/effects.ts";
import type { Flattened } from "../../surface/layers.ts";
import { writeGlb, readGlb } from "../../backends/gltf.ts";
import type { GlbInput, GlbResult } from "../../backends/gltf.ts";
import { glbRig, poseGlb } from "../../rig/glb.ts";
import { buildClip, forward, solvePose } from "../../rig/pose.ts";
import type { PoseSpec } from "../../rig/pose.ts";
import { skinLinear } from "../../rig/corrective.ts";
import { INFLUENCES } from "../../rig/weights.ts";
import { paintSkin } from "../skin.ts";
import type { SkinSpec } from "../skin.ts";
import { toRegionMesh } from "../../soft/fixed/index.ts";
import type { WearPiece } from "./soft.ts";
import { ROLE } from "./soft.ts";
import type { Dressed } from "./dress.ts";
import { corner } from "./anchor.ts";
import { landmarkAt } from "../../soft/fixed/mesh.ts";

export type WearMaterial =
  | "cloth"
  | "canvas"
  | "knit"
  | "leather"
  | "webbing"
  | "painted_metal"
  | "rubber"
  | "polymer"
  | "lens";

export interface PaintSpec {
  material: WearMaterial;
  /** Base colour, #rrggbb. */
  colour: string;
  /** Edge wear 0..1 (default 0.2). */
  wear?: number;
  /** Dirt toward the ground 0..1 (default 0.2). */
  dirt?: number;
  /** Atlas side, texels (default from the piece's size: 128 to 512). */
  size?: number;
  seed?: number;
  /**
   * Rubbed patches where the cloth takes wear (knees, elbows, seat, the toe of a boot): a point in
   * metres (rest pose) and a radius; lighter, flatter, the weave worn down. `dressedGlb` fills
   * these from `scuffAt` landmarks when the paint names them.
   */
  scuffs?: { at: V3; radius: number }[];
  /** Landmarks of the scuffs, resolved on the dressed body ("left_knee", "right_elbow"). */
  scuffAt?: string[];
  /**
   * A printed pattern over the base colour: "digital" (pixels of `scale` metres gathered in patches
   * about 6 by 3 pixels, a smaller field per later colour) or "blotch"
   * (soft patches), in the stated colours (the base colour is the ground).
   */
  pattern?: { kind: "digital" | "blotch"; colours: string[]; scale?: number };
  /** Stitch lines along every opening (hems, cuffs, collars), metres in from the edge (default 0.006; 0 none). */
  hemStitch?: number;
}

/** Per material: roughness, metallic, weave period (m), weave height (normal strength), grain. */
const MAT: Record<
  WearMaterial,
  { rough: number; metal: number; period: number; amp: number; grain: number }
> = {
  cloth: { rough: 0.86, metal: 0, period: 0.0016, amp: 0.5, grain: 0.05 },
  canvas: { rough: 0.9, metal: 0, period: 0.0026, amp: 0.7, grain: 0.07 },
  knit: { rough: 0.92, metal: 0, period: 0.003, amp: 0.8, grain: 0.05 },
  leather: { rough: 0.55, metal: 0, period: 0, amp: 0, grain: 0.12 },
  webbing: { rough: 0.8, metal: 0, period: 0.0018, amp: 0.9, grain: 0.04 },
  painted_metal: { rough: 0.42, metal: 0, period: 0, amp: 0, grain: 0.03 },
  rubber: { rough: 0.95, metal: 0, period: 0, amp: 0, grain: 0.06 },
  polymer: { rough: 0.7, metal: 0, period: 0, amp: 0, grain: 0.04 },
  lens: { rough: 0.08, metal: 0.2, period: 0, amp: 0, grain: 0 },
};

const hex = (s: string): V3 => {
  const m = /^#?([0-9a-f]{6})$/i.exec(s);
  if (!m) throw new Error(`wear paint: colour "${s}" is not #rrggbb`);
  const n = parseInt(m[1], 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

export interface PaintedPiece {
  name: string;
  input: GlbInput;
  reply: string;
}

const ROLE_NAMES = ["outer", "inner", "rim", "band", "detail"];

/** A piece as a region mesh: one region per face role. */
export function pieceMesh(
  p: WearPiece,
  P: ArrayLike<number> = p.positions,
): RegionMesh {
  return {
    positions: Float64Array.from(P),
    triangles: Uint32Array.from(p.triangles),
    region: Uint32Array.from(p.role),
    regions: ROLE_NAMES.map((r) => ({ name: `${p.name}:${r}`, op: p.name })),
    hardEdges: new Uint32Array(0),
  } as RegionMesh;
}

function flattened(
  S: number,
  base: Uint8ClampedArray,
  orm: Uint8ClampedArray,
  normal: Uint8ClampedArray | null,
  regions: number,
  ms: number,
): Flattened {
  return {
    size: S,
    baseColor: base,
    metallicRoughness: orm,
    emissive: new Uint8ClampedArray(S * S * 4),
    applied: ["wear"],
    lost: [],
    materials: [],
    bare: [],
    materialOfRegion: new Int32Array(regions).fill(-1),
    touched: {},
    decals: [],
    height: null,
    normal,
    effects: [],
    notes: [],
    ms,
  } as unknown as Flattened;
}

/** Fills uncovered texels from covered neighbours (a few rings), so filtering never shows the gap. */
function dilate(
  S: number,
  maps: Uint8ClampedArray[],
  filled: Uint8Array,
  rings: number,
): void {
  for (let r = 0; r < rings; r++) {
    const add: number[] = [];
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const i = y * S + x;
        if (filled[i]) continue;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const X = x + dx,
            Y = y + dy;
          if (X < 0 || Y < 0 || X >= S || Y >= S) continue;
          const j = Y * S + X;
          if (!filled[j]) continue;
          for (const m of maps)
            for (let c = 0; c < 4; c++) m[i * 4 + c] = m[j * 4 + c];
          add.push(i);
          break;
        }
      }
    for (const i of add) filled[i] = 1;
  }
}

/** Unwraps and paints one piece (its rest positions). */
export function paintPiece(p: WearPiece, spec: PaintSpec): PaintedPiece {
  const t0 = performance.now();
  const mat = MAT[spec.material];
  if (!mat)
    throw new Error(
      `wear paint ${p.name}: no material "${spec.material}"; use ${Object.keys(MAT).join(", ")}`,
    );
  const mesh = pieceMesh(p);
  // atlas side from the outer area: about 1.5 texels per mm on a shirt-sized piece, capped
  let area = 0;
  for (let f = 0; f < p.role.length; f++) {
    if (p.role[f] === ROLE.inner) continue;
    const a = corner(p.positions, p.triangles[3 * f]),
      b = corner(p.positions, p.triangles[3 * f + 1]),
      c = corner(p.positions, p.triangles[3 * f + 2]);
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    area +=
      0.5 *
      Math.hypot(
        e1[1] * e2[2] - e1[2] * e2[1],
        e1[2] * e2[0] - e1[0] * e2[2],
        e1[0] * e2[1] - e1[1] * e2[0],
      );
  }
  const S = spec.size ?? (area > 0.4 ? 512 : area > 0.06 ? 256 : 128);
  const layout: UVLayout = unwrap(mesh, { size: S, margin: 4 });
  const cov = cover(layout);
  const n = S * S;
  const base = new Uint8ClampedArray(n * 4);
  const orm = new Uint8ClampedArray(n * 4);
  const h = new Float32Array(n);
  const filled = new Uint8Array(n);
  const col = hex(spec.colour);
  const wear = spec.wear ?? 0.2;
  const dirt = spec.dirt ?? 0.2;
  const seed = spec.seed ?? 7;
  // seams by face: segments within that face
  const segs = new Map<number, number[]>();
  for (const s of p.seams ?? [])
    s.face.forEach((f, i) => {
      const l = segs.get(f) ?? [];
      l.push(...s.seg.slice(6 * i, 6 * i + 6));
      segs.set(f, l);
    });
  // the openings' edges: the outer side of every rim face (for the hem stitching)
  const hemIn = spec.hemStitch ?? 0.006;
  const hemSegs: number[] = [];
  if (hemIn > 0)
    for (let f = 0; f < p.role.length; f++) {
      if (p.role[f] !== ROLE.rim) continue;
      const vs = [0, 1, 2].map((k) => p.triangles[3 * f + k]);
      // a rim face joins outer v to inner v + N: its outer corners are those below the shell size
      const outer = vs.filter((v) => p.shell !== undefined && v < p.shell);
      if (outer.length === 2)
        hemSegs.push(
          ...corner(p.positions, outer[0]),
          ...corner(p.positions, outer[1]),
        );
    }
  const hemGrid = new Map<string, number[]>();
  const cell = (q: V3) => q.map((x) => Math.floor(x / 0.02)).join(",");
  for (let i = 0; i < hemSegs.length; i += 6) {
    const m: V3 = [
      (hemSegs[i] + hemSegs[i + 3]) / 2,
      (hemSegs[i + 1] + hemSegs[i + 4]) / 2,
      (hemSegs[i + 2] + hemSegs[i + 5]) / 2,
    ];
    const key = cell(m);
    const l = hemGrid.get(key) ?? [];
    l.push(i);
    hemGrid.set(key, l);
  }
  const hemDistance = (q: V3): { d: number; along: number } => {
    let best = Infinity,
      along = 0;
    const c = q.map((x) => Math.floor(x / 0.02));
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++)
        for (let e = -1; e <= 1; e++)
          for (const i of hemGrid.get(`${c[0] + a},${c[1] + b},${c[2] + e}`) ??
            []) {
            const ab = [
              hemSegs[i + 3] - hemSegs[i],
              hemSegs[i + 4] - hemSegs[i + 1],
              hemSegs[i + 5] - hemSegs[i + 2],
            ];
            const L2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1e-12;
            const t = Math.max(
              0,
              Math.min(
                1,
                ((q[0] - hemSegs[i]) * ab[0] +
                  (q[1] - hemSegs[i + 1]) * ab[1] +
                  (q[2] - hemSegs[i + 2]) * ab[2]) /
                  L2,
              ),
            );
            const d = Math.hypot(
              q[0] - hemSegs[i] - ab[0] * t,
              q[1] - hemSegs[i + 1] - ab[1] * t,
              q[2] - hemSegs[i + 2] - ab[2] * t,
            );
            if (d < best) ((best = d), (along = q[0] + q[1] + q[2]));
          }
    return { d: best, along };
  };
  const scuffs = spec.scuffs ?? [];
  const patCols = (spec.pattern?.colours ?? []).map(hex);
  const patScale =
    spec.pattern?.scale ?? (spec.pattern?.kind === "digital" ? 0.012 : 0.06);
  /** The pattern colour index at a point (-1: the ground). */
  const patternAt = (q: V3): number => {
    if (!patCols.length) return -1;
    let c: V3 = q;
    if (spec.pattern!.kind === "digital") {
      // a pixel pattern: `scale` is one pixel; each colour is its own field of patches about six
      // pixels long and three high (wider than tall, as printed), read at the pixel's centre, so
      // the pixels gather into clusters with stepped edges; later colours are smaller patches
      const px = q.map((x) => (Math.floor(x / patScale) + 0.5) * patScale);
      for (let k = patCols.length - 1; k >= 0; k--) {
        const s = patScale * (6 - 1.5 * k);
        const f = fbm3(
          px[0] / s,
          px[1] / (s * 0.5),
          px[2] / s,
          seed + 17 + 13 * k,
        );
        if (f > 0.15 + 0.15 * k) return k;
      }
      return -1;
    }
    const f = fbm3(
      c[0] / patScale / 3,
      c[1] / patScale / 3,
      c[2] / patScale / 3,
      seed + 17,
    );
    const steps = patCols.length + 1;
    const i = Math.min(steps - 1, Math.floor(f * steps * 1.15 - 0.1));
    return i <= 0 ? -1 : i - 1;
  };
  const texelM = 1 / (layout.density || S); // metres per texel (density: texels per metre)
  const per = mat.period > 0 ? Math.max(2, mat.period / texelM) : 0;
  for (let i = 0; i < n; i++) {
    const t = cov.tri[i];
    if (t < 0) continue;
    filled[i] = 1;
    const b1 = cov.b1[i],
      b2 = cov.b2[i],
      b0 = 1 - b1 - b2;
    const A = corner(p.positions, p.triangles[3 * t]),
      B = corner(p.positions, p.triangles[3 * t + 1]),
      C = corner(p.positions, p.triangles[3 * t + 2]);
    const q: V3 = [0, 1, 2].map((k) => A[k] * b0 + B[k] * b1 + C[k] * b2) as V3;
    const role = p.role[t];
    const x = i % S,
      y = (i / S) | 0;
    // tone and grain
    const g = fbm3(q[0] * 40, q[1] * 40, q[2] * 40, seed) - 0.5;
    const fine = fbm3(q[0] * 900, q[1] * 900, q[2] * 900, seed + 3) - 0.5;
    let k = 1 + 0.12 * g + mat.grain * fine;
    let hh = 0;
    if (per) {
      // a twill: diagonal ribs, alternating
      const u = (x + y) / per,
        v = (x - y) / per;
      const w = Math.sin(u * Math.PI) * 0.6 + Math.sin(v * Math.PI * 2) * 0.4;
      hh += mat.amp * w * 0.5;
      k *= 1 + 0.04 * w;
    }
    if (spec.material === "leather") hh += 0.6 * fine;
    if (role === ROLE.rim || role === ROLE.band) k *= 0.9;
    if (role === ROLE.detail) k *= 0.95;
    // seams: a groove with a stitch line beside it
    const sl = segs.get(t);
    let stitch = 0;
    if (sl)
      for (let s = 0; s < sl.length; s += 6) {
        const a: V3 = [sl[s], sl[s + 1], sl[s + 2]],
          bb: V3 = [sl[s + 3], sl[s + 4], sl[s + 5]];
        const ab = [bb[0] - a[0], bb[1] - a[1], bb[2] - a[2]];
        const L2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1e-12;
        const tt = Math.max(
          0,
          Math.min(
            1,
            ((q[0] - a[0]) * ab[0] +
              (q[1] - a[1]) * ab[1] +
              (q[2] - a[2]) * ab[2]) /
              L2,
          ),
        );
        const d = Math.hypot(
          q[0] - a[0] - ab[0] * tt,
          q[1] - a[1] - ab[1] * tt,
          q[2] - a[2] - ab[2] * tt,
        );
        const along = (tt * Math.sqrt(L2) + q[0] + q[1] + q[2]) / 0.005;
        if (d < 0.0012) hh -= 1.2 * (1 - d / 0.0012);
        else if (d > 0.0025 && d < 0.0042 && along - Math.floor(along) < 0.55)
          stitch = 1;
      }
    // a hem's stitching: a dashed line (or two) a stated distance in from the opening
    if (hemSegs.length && role !== ROLE.inner) {
      const hd = hemDistance(q);
      const run = hd.along / 0.0045;
      if (
        (Math.abs(hd.d - hemIn) < 0.0007 ||
          Math.abs(hd.d - hemIn - 0.004) < 0.0007) &&
        run - Math.floor(run) < 0.6
      )
        stitch = 1;
    }
    if (stitch) {
      hh += 0.8;
      k *= 1.12;
    }
    // rubbed patches at the joints: lighter, flatter weave, a broken edge
    let rub = 0;
    for (const sc of scuffs) {
      const d = Math.hypot(q[0] - sc.at[0], q[1] - sc.at[1], q[2] - sc.at[2]);
      if (d >= sc.radius) continue;
      const fade = 1 - d / sc.radius;
      const brk = fbm3(q[0] * 60, q[1] * 60, q[2] * 60, seed + 11);
      rub = Math.max(
        rub,
        Math.max(0, Math.min(1, fade * 1.6 - 0.35 + (brk - 0.5))),
      );
    }
    if (rub > 0) {
      k *= 1 + 0.22 * rub * (0.5 + wear);
      hh *= 1 - 0.6 * rub;
    }
    // restrained wear on edges, dirt toward the ground
    if (role === ROLE.rim || role === ROLE.band || role === ROLE.detail)
      k *=
        1 +
        wear *
          0.25 *
          Math.max(
            0,
            fbm3(q[0] * 120, q[1] * 120, q[2] * 120, seed + 5) - 0.45,
          );
    if (q[1] < 0.45)
      k *=
        1 -
        dirt *
          0.35 *
          (1 - q[1] / 0.45) *
          (0.6 + 0.8 * fbm3(q[0] * 25, q[1] * 25, q[2] * 25, seed + 9));
    let rough = Math.min(1, mat.rough + 0.06 * rub);
    if (
      spec.material === "painted_metal" &&
      role === ROLE.rim &&
      fine > 0.25 * (1 - wear)
    ) {
      // chipped paint on turned edges: bare grey metal, shinier
      base[i * 4] = 150;
      base[i * 4 + 1] = 152;
      base[i * 4 + 2] = 150;
      rough = 0.35;
    } else {
      const pi = role === ROLE.inner ? -1 : patternAt(q);
      const cc = pi >= 0 ? patCols[pi] : col;
      for (let c = 0; c < 3; c++)
        base[i * 4 + c] = Math.round(255 * Math.min(1, cc[c] * k));
    }
    base[i * 4 + 3] = 255;
    orm[i * 4] = 255;
    orm[i * 4 + 1] = Math.round(255 * rough);
    orm[i * 4 + 2] = Math.round(
      255 *
        (spec.material === "painted_metal" && rough < 0.4 ? 0.6 : mat.metal),
    );
    orm[i * 4 + 3] = 255;
    h[i] = hh;
  }
  // normal map from the height, tangent space along the atlas axes
  const normal = new Uint8ClampedArray(n * 4);
  const at = (X: number, Y: number, i0: number) => {
    if (X < 0 || Y < 0 || X >= S || Y >= S) return h[i0];
    const j = Y * S + X;
    return cov.tri[j] === cov.tri[i0] || cov.tri[j] >= 0 ? h[j] : h[i0];
  };
  for (let i = 0; i < n; i++) {
    const x = i % S,
      y = (i / S) | 0;
    const dx = (at(x + 1, y, i) - at(x - 1, y, i)) * 0.5,
      dy = (at(x, y + 1, i) - at(x, y - 1, i)) * 0.5;
    const nx = -dx * 0.6,
      ny = -dy * 0.6,
      l = Math.hypot(nx, ny, 1);
    normal[i * 4] = Math.round(255 * (0.5 + (0.5 * nx) / l));
    normal[i * 4 + 1] = Math.round(255 * (0.5 + (0.5 * ny) / l));
    normal[i * 4 + 2] = Math.round(255 * (0.5 + 0.5 / l));
    normal[i * 4 + 3] = 255;
  }
  dilate(S, [base, orm, normal], filled, 4);
  const ms = Math.round(performance.now() - t0);
  return {
    name: p.name,
    input: {
      mesh,
      layout,
      maps: flattened(S, base, orm, normal, mesh.regions.length, ms),
      set: p.name,
      material: `${p.name}_${spec.material}`,
    },
    reply: `${p.name}: ${spec.material} ${spec.colour}, ${S} x ${S} maps, ${layout.charts?.length ?? "?"} charts, ${(p.seams ?? []).reduce((s, x) => s + x.face.length, 0)} seam segments, ${ms} ms`,
  };
}

/** The test clip of a dressed export: rest, then each stated pose one second apart. */
function posesClip(d: Dressed, names: string[]) {
  const keys: { t: number; pose: PoseSpec }[] = [
    { t: 0, pose: { name: "rest" } },
  ];
  names.forEach((nm, i) => {
    const fp = d.poses.find((p) => p.name === nm);
    if (!fp)
      throw new Error(
        `dressed glb: no test pose "${nm}"; poses are ${d.poses.map((p) => p.name).join(", ")}`,
      );
    keys.push({ t: i + 1, pose: fp.pose });
  });
  return buildClip(d.body.skeleton, { name: "fit_poses", keys }).clip;
}

export interface DressedGlb extends GlbResult {
  /** Read back: per checked pose, the largest distance between the file's and the toolset's vertex, mm. */
  check: { pose: string; mm: number }[];
  /** Painting replies per piece. */
  painted: string[];
  /** The map sets written: the body first, then each piece (mesh, layout, maps). */
  inputs: GlbInput[];
}

/**
 * The dressed person in one glb: the painted body without its hidden faces, then each piece with
 * its own maps and material, one skin (the body's skeleton) and a clip of the test poses. Read
 * back and compared in `check` poses (linear blend: the correctives stay in the toolset).
 */
export function dressedGlb(
  d: Dressed,
  paints: Record<string, PaintSpec>,
  opts: {
    skin?: SkinSpec;
    check?: string[];
    file?: string;
    skinSize?: number;
  } = {},
): DressedGlb {
  const body = d.body;
  const f = { ...body.base, positions: body.positions };
  const uv = body.base.carried.uv;
  if (!uv) throw new Error("dressed glb: the base has no stored UVs");
  const S = opts.skinSize ?? 1024;
  const skin = paintSkin(
    f,
    { size: S, uv } as never,
    opts.skin ?? {},
    body.positions,
  );
  const full = toRegionMesh(f);
  // the hidden faces are left out (their UVs with them)
  const keep: number[] = [];
  for (let t = 0; t < full.triangles.length / 3; t++)
    if (!d.mask.hidden[t]) keep.push(t);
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
  const inputs: GlbInput[] = [
    {
      mesh: bodyMesh,
      layout: bodyLayout,
      maps: flattened(
        S,
        skin.baseColor,
        skin.orm,
        null,
        bodyMesh.regions.length,
        skin.ms,
      ),
      set: "body",
      material: "skin",
    },
  ];
  const painted: string[] = [];
  for (const p of d.pieces) {
    const spec = paints[p.name] ?? paints[p.name.replace(/_r$/, "")];
    if (!spec)
      throw new Error(
        `dressed glb: no paint for "${p.name}"; give paints["${p.name}"] = { material, colour }`,
      );
    // scuffs named by landmark sit where that landmark is on this body
    const scuffs = [
      ...(spec.scuffs ?? []),
      ...(spec.scuffAt ?? []).map((name) => ({
        at: landmarkAt(d.body.base, name, d.body.positions) as V3,
        radius: /knee|elbow/.test(name) ? 0.07 : 0.05,
      })),
    ];
    const pp = paintPiece(p, scuffs.length ? { ...spec, scuffs } : spec);
    painted.push(pp.reply);
    inputs.push(pp.input);
  }
  // one skin: the body's weights, then each piece's, in the order of the sets
  const nv = inputs.reduce((s, i) => s + i.mesh.positions.length / 3, 0);
  const joints = new Int16Array(nv * INFLUENCES).fill(-1);
  const shares = new Float64Array(nv * INFLUENCES);
  let o = 0;
  for (const w of [body.weights, ...d.pieces.map((p) => p.weights)]) {
    joints.set(w.joints, o * INFLUENCES);
    shares.set(w.shares, o * INFLUENCES);
    o += w.joints.length / INFLUENCES;
  }
  const checkPoses =
    opts.check ??
    ["arms up", "squat", "rifle hold"].filter((x) =>
      d.poses.some((p) => p.name === x),
    );
  const clip = posesClip(d, checkPoses);
  const rig = glbRig(body.skeleton, { joints, shares }, { clips: [clip] });
  const r = writeGlb(inputs, {
    name: "dressed",
    rig,
    densityClass: "prop",
    texelFloor: 0,
    ...(opts.file ? { file: opts.file } : {}),
  });
  // read back: each file vertex is matched to its source vertex at rest, then compared posed
  const read = readGlb(r.glb);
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
    const fp = d.poses.find((p) => p.name === nm)!;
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
    painted,
    inputs,
    reply: `${r.reply}\nread back: ${check.map((c) => `${c.pose} ${c.mm.toFixed(2)} mm`).join(", ")} largest vertex difference from the toolset's linear blend${unmatched ? ` (${unmatched} file vertices not matched)` : ""}; correctives stay in the toolset (the file plays linear blend)`,
  };
}
