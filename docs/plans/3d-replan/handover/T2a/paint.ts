// T2a use run (not product code): the texture work the layer statements cannot state, done on the
// surface's own bake (per texel: position, normal, body, curvature, occlusion) and written into the
// flattened maps (base colour, occlusion-roughness-metallic, normal). Each effect is listed in the
// handover note as a tool stop with the statement that was wanted.
//
// - wood: growth rings of a board round a pith line (cathedral grain where the surface cuts the
//   rings), warped by noise, two knots, end grain on the butt, oil darkening where the hand holds,
//   chips and dents with bare pale wood, dirt in the late wood; a grain relief into the normal map;
// - chips: painted bodies chipped on their edges (primer ring, bare steel core, a paint step);
// - rust: pitted patches (orange to dark brown) and runs below bolts and seams, tapered by gravity;
// - scratches: thin bright lines along the handling direction (z);
// - cloth: frayed thread ends at the wrap edges, grime.
import { createRequire } from "node:module";

const root = new URL("../../../../../", import.meta.url);
const { noise3, fbm3 } = await import(
  new URL("src/core3d/surface/effects.ts", root).href
);
void createRequire;

type V3 = [number, number, number];
export type PaintInput = {
  bake: {
    size: number;
    covered: Uint8Array;
    filled: Uint8Array;
    tri: Int32Array;
    region: Int32Array;
    bodies: string[];
    position: Float32Array;
    normal: Float32Array;
    occlusion: Float32Array;
    curvature: Float32Array;
  };
  maps: {
    baseColor: Uint8ClampedArray;
    metallicRoughness: Uint8ClampedArray;
    normal: Uint8ClampedArray | null;
  };
  chartOf: Uint32Array;
  /** Texels per metre. */
  density: number;
  /** Rust run sources, mm, with run length mm. */
  runs: { at: V3; len: number }[];
  grip: { top: V3; bottom: V3 };
  painted: string[];
  rusty: string[];
  scratched: string[];
  cloth: string[];
  /** Soot sources: body, centre mm, reach mm. */
  soot?: { body: string; at: V3; r: number }[];
};

const hex = (h: string): V3 => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
];
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const sstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const hash = (a: number, b: number, s: number) => {
  let h = (a * 374761393 + b * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};

export function paint(p: PaintInput): string[] {
  const { bake: b, maps } = p;
  const N = b.size * b.size;
  const C = maps.baseColor;
  const MR = maps.metallicRoughness;
  const H = new Float32Array(N); // relief added, metres
  const lines: string[] = [];
  const bodyIdx = (names: string[]) =>
    new Set(names.map((n) => b.bodies.indexOf(n)).filter((k) => k >= 0));
  const set = (i: number, c: V3, a: number) => {
    if (a <= 0) return;
    a = clamp01(a);
    for (let q = 0; q < 3; q++)
      C[i * 4 + q] = C[i * 4 + q]! * (1 - a) + c[q]! * a;
  };
  const mul = (i: number, f: number) => {
    for (let q = 0; q < 3; q++) C[i * 4 + q] = C[i * 4 + q]! * f;
  };
  const setRM = (i: number, rough: number, metal: number, a: number) => {
    if (a <= 0) return;
    a = clamp01(a);
    MR[i * 4 + 1] = MR[i * 4 + 1]! * (1 - a) + rough * 255 * a;
    MR[i * 4 + 2] = MR[i * 4 + 2]! * (1 - a) + metal * 255 * a;
  };
  const count: Record<string, number> = {};
  const hit = (k: string) => (count[k] = (count[k] ?? 0) + 1);

  // ------------------------------------------------------------ wood
  const gripB = bodyIdx(["grip"]);
  const A = p.grip.top,
    B = p.grip.bottom;
  const gl = Math.hypot(B[1] - A[1], B[2] - A[2]);
  const gd: V3 = [0, (B[1] - A[1]) / gl, (B[2] - A[2]) / gl];
  const gf: V3 = [0, gd[2], -gd[1]];
  // the board's pith: a line 34 mm behind and 9 mm left of the handle's axis, leaning 3 degrees
  const tilt = (3 * Math.PI) / 180;
  const pd: V3 = [
    Math.sin(tilt) * 0.3,
    gd[1] * Math.cos(tilt) + gf[1] * Math.sin(tilt),
    gd[2] * Math.cos(tilt) + gf[2] * Math.sin(tilt),
  ];
  const pl = Math.hypot(...pd);
  pd[0] /= pl;
  pd[1] /= pl;
  pd[2] /= pl;
  const p0: V3 = [9, A[1] - gf[1] * 34, A[2] - gf[2] * 34];
  // two knots: centre on the surface (mm) and size
  const at = (t: number, side: number, fwd: number): V3 => [
    side,
    A[1] + (B[1] - A[1]) * t + gf[1] * fwd,
    A[2] + (B[2] - A[2]) * t + gf[2] * fwd,
  ];
  const knots = [
    // T2a r5: in the bare wood between ferrule, bolts and wraps (r3, r4: under the tape and rag)
    { c: at(0.11, 12.8, 4), r: 2.6 },
    { c: at(0.93, -15.4, -4), r: 3.0 },
    { c: at(0.52, 12, -10), r: 1.9 },
  ];
  const early = hex("#7e5534"),
    late = hex("#4a2c17"),
    pale = hex("#c09868"),
    endc = hex("#5a3820"),
    dirt = hex("#2a1a0e");
  for (let i = 0; i < N; i++) {
    if (!b.filled[i] || !gripB.has(b.region[i]!)) continue;
    const x = b.position[i * 3]! * 1000,
      y = b.position[i * 3 + 1]! * 1000,
      z = b.position[i * 3 + 2]! * 1000;
    const nx = b.normal[i * 3]!,
      ny = b.normal[i * 3 + 1]!,
      nz = b.normal[i * 3 + 2]!;
    // distance to the pith line
    const dx = x - p0[0],
      dy = y - p0[1],
      dz = z - p0[2];
    const s = dx * pd[0] + dy * pd[1] + dz * pd[2];
    let r = Math.hypot(dx - s * pd[0], dy - s * pd[1], dz - s * pd[2]);
    // warp: slow waves along the board and a little wander
    r +=
      1.7 * fbm3(x / 14, y / 14, z / 14, 41) +
      0.5 * noise3(s / 5, x / 7, 0, 43);
    // knots: rings swirl round each, a dark core
    let core = 0;
    for (const k of knots) {
      const d = Math.hypot(x - k.c[0], y - k.c[1], z - k.c[2]);
      r += 5 * Math.exp(-((d / (k.r * 2.6)) ** 2));
      core = Math.max(
        core,
        1 - sstep(k.r * 0.55, k.r, d),
        0.6 * Math.exp(-(((d - k.r * 1.25) / (k.r * 0.18)) ** 2)),
      );
    }
    // a ring: early wood fading into late wood, then a sharp boundary (T2a r2: r1 drew even dark
    // lines like contour lines)
    const ring = (r / 1.9) % 1;
    const lw = ring ** 2.2 * (1 - sstep(0.94, 1, ring));
    // fine streaks of open pores along the grain
    const t = (s - 0) / gl;
    const pores = sstep(0.35, 0.75, noise3(s / 6, r / 0.3, 0, 47));
    const tint = 1 + 0.1 * fbm3(x / 22, y / 22, z / 22, 49);
    const c: V3 = [0, 1, 2].map(
      (q) =>
        (early[q]! +
          (late[q]! - early[q]!) * Math.min(1, lw * 0.85 + pores * 0.25)) *
        tint,
    ) as V3;
    for (let q = 0; q < 3; q++) C[i * 4 + q] = c[q]!;
    let h = -0.00005 * lw - 0.00002 * pores;
    let rough = 0.74;
    // end grain on the butt (faces looking along the length): darker, rings sharper, a check
    const along = Math.abs(nx * gd[0] + ny * gd[1] + nz * gd[2]);
    if (along > 0.85 && t > 0.9) {
      set(i, endc, 0.5);
      set(i, late, lw * 0.6);
      const ang = Math.atan2(dy - s * pd[1], dx - s * pd[0]);
      const check =
        Math.exp(-((((ang - 0.6) * r) / 0.35) ** 2)) * sstep(4, 14, r);
      set(i, dirt, check * 0.85);
      h -= check * 0.0002;
      rough = 0.85;
      hit("end grain");
    }
    // the hand's oil: the back (palm) and the front (fingers) from under the ferrule to the waist
    const across = dx * 0 + (x - 0) * 0;
    void across;
    const cy = (y - A[1]) * gf[1] + (z - A[2]) * gf[2]; // + front, - back (mm from the axis)
    const handZone = sstep(0.06, 0.14, t) * (1 - sstep(0.9, 0.97, t));
    const held =
      handZone * Math.max(sstep(6, 14, -cy), sstep(8, 13, cy) * 0.8, 0.35);
    if (held > 0) {
      mul(i, 1 - 0.38 * held);
      rough = rough - 0.3 * held;
      hit("oil");
    }
    // the thumb's worn flat on the left: lighter, polished
    const thumb = sstep(10, 13, x) * Math.exp(-(((t - 0.3) / 0.12) ** 2));
    if (thumb > 0) {
      set(i, hex("#a57a4c"), thumb * 0.35);
      rough -= 0.15 * thumb;
    }
    // knot cores
    if (core > 0.02) {
      set(i, hex("#2a170b"), core * 0.95);
      h -= core * 0.00008;
      hit("knot");
    }
    // dirt in the grain where closed in
    const occ = b.occlusion.length ? b.occlusion[i]! : 1;
    set(i, dirt, (1 - occ) * 0.6 * (0.5 + lw));
    // chips and dents: more on the edges (butt rim, under the ferrule), a few anywhere
    const edge = clamp01(b.curvature[i]! * 2);
    const n1 = noise3(x / 2.2, y / 2.2, z / 2.2, 53);
    const chip = sstep(0.7 - 0.3 * edge, 0.76 - 0.3 * edge, n1) * (0.3 + edge);
    if (chip > 0.05) {
      set(i, pale, chip * 0.85);
      h -= chip * 0.00025;
      rough = rough * (1 - chip) + 0.85 * chip;
      hit("chips");
    }
    const dent = sstep(0.7, 0.78, noise3(x / 1.3, y / 1.3, z / 1.3, 59));
    if (dent > 0) {
      mul(i, 1 - 0.25 * dent);
      h -= dent * 0.00012;
    }
    H[i] += h;
    setRM(i, Math.max(0.3, rough), 0, 1);
  }

  // ------------------------------------------------------------ chipped paint
  const paintB = bodyIdx(p.painted);
  const primer = hex("#7d3a22"),
    steel = hex("#a39f97");
  for (let i = 0; i < N; i++) {
    if (!b.filled[i] || !paintB.has(b.region[i]!)) continue;
    const x = b.position[i * 3]! * 1000,
      y = b.position[i * 3 + 1]! * 1000,
      z = b.position[i * 3 + 2]! * 1000;
    const edge = clamp01(b.curvature[i]! * 1.6);
    const n =
      fbm3(x / 2.6, y / 2.6, z / 2.6, 61) +
      0.25 * noise3(x / 0.7, y / 0.7, z / 0.7, 63);
    // T2a r2: chips mostly on the rims and edges (r1: flecks all over the flats)
    const th = 0.8 - 0.62 * edge;
    const chip = sstep(th, th + 0.05, n);
    if (chip <= 0) continue;
    const core = sstep(th + 0.12, th + 0.18, n);
    set(i, primer, chip * 0.9);
    set(i, steel, core);
    setRM(i, 0.42, 0.85, core);
    setRM(i, 0.8, 0.05, chip * (1 - core));
    H[i] -= chip * 0.00004;
    // old chips have rusted at their middle
    const old = sstep(0.2, 0.5, noise3(x / 5, y / 5, z / 5, 67)) * core;
    set(i, hex("#6e3415"), old * 0.7);
    setRM(i, 0.9, 0.2, old * 0.7);
    hit("paint chips");
  }

  // ------------------------------------------------------------ rust: pits, patches, runs
  const rustB = bodyIdx(p.rusty);
  const orange = hex("#8a4519"),
    brown = hex("#3d1d0d"),
    runc = hex("#7a3c14");
  const R = p.runs.map((s, k) => ({ ...s, k }));
  for (let i = 0; i < N; i++) {
    if (!b.filled[i] || !rustB.has(b.region[i]!)) continue;
    const x = b.position[i * 3]! * 1000,
      y = b.position[i * 3 + 1]! * 1000,
      z = b.position[i * 3 + 2]! * 1000;
    const occ = b.occlusion.length ? b.occlusion[i]! : 1;
    const conc = clamp01(-b.curvature[i]! * 2);
    // T2a r2: rust where water stands (closed in, concave) more than by noise (r1: orange camo
    // over every face)
    const field =
      0.8 * fbm3(x / 12, y / 12, z / 12, 71) + 0.9 * (1 - occ) + 0.6 * conc;
    const patch = sstep(0.62, 0.9, field);
    let rust = patch;
    // runs: down from each source, widening and fading, wandering a little
    const ny = b.normal[i * 3 + 1]!;
    if (Math.abs(ny) < 0.8) {
      for (const s of R) {
        const dy = s.at[1] - y;
        if (dy < -0.5 || dy > s.len) continue;
        const w = 0.9 + 0.09 * dy;
        const wob = 0.8 * noise3(dy / 4, s.k, 0, 73);
        const h = Math.hypot(x - s.at[0], z - s.at[2]) - Math.abs(wob);
        if (h > w * 3) continue;
        const v =
          Math.exp(-((h / w) ** 2)) *
          (1 - dy / s.len) ** 0.8 *
          (0.6 + 0.4 * noise3(dy / 1.5, h / 0.8, s.k, 79));
        if (v > 0.02) {
          set(i, runc, v * 0.75);
          setRM(i, 0.9, 0.15, v * 0.75);
          rust = Math.max(rust, v * 0.5);
          if (v > 0.2) hit("runs");
        }
      }
    }
    if (patch > 0) {
      const tone = sstep(-0.7, 0.3, noise3(x / 3, y / 3, z / 3, 83));
      const c: V3 = [0, 1, 2].map(
        (q) => orange[q]! + (brown[q]! - orange[q]!) * tone,
      ) as V3;
      set(i, c, patch * 0.85);
      setRM(i, 0.92, 0.12, patch * 0.85);
      hit("rust");
    }
    if (rust > 0.45) {
      const pit = sstep(0.5, 0.7, noise3(x / 0.8, y / 0.8, z / 0.8, 89)) * rust;
      if (pit > 0) {
        set(i, hex("#24120a"), pit * 0.5);
        H[i] -= pit * 0.00009;
        hit("pits");
      }
    }
  }

  // ------------------------------------------------------------ soot round the ports and muzzle
  // (T2a r3: the paint dabs of the layer stack left the brake clean at this light)
  if (p.soot?.length) {
    const sootB = bodyIdx(p.soot.map((s) => s.body));
    const black = hex("#0f0d0c"),
      blue = hex("#3a3a52");
    for (let i = 0; i < N; i++) {
      if (!b.filled[i] || !sootB.has(b.region[i]!)) continue;
      const x = b.position[i * 3]! * 1000,
        y = b.position[i * 3 + 1]! * 1000,
        z = b.position[i * 3 + 2]! * 1000;
      let v = 0;
      for (const s of p.soot) {
        // stretched forward: gas leaves the ports and the muzzle toward +z
        const dz = z - s.at[2];
        const d = Math.hypot(
          x - s.at[0],
          y - s.at[1],
          dz > 0 ? dz * 0.55 : dz * 1.4,
        );
        v = Math.max(v, Math.exp(-((d / s.r) ** 2)));
      }
      v *= 0.75 + 0.25 * fbm3(x / 1.5, y / 1.5, z / 1.5, 107);
      if (v > 0.03) {
        set(i, blue, clamp01(v * 1.6) * 0.35);
        set(i, black, Math.min(1, v * 1.3));
        setRM(i, 0.92, 0.2, v);
        hit("soot");
      }
    }
  }

  // ------------------------------------------------------------ scratches along the handling
  const scrB = bodyIdx(p.scratched);
  const bright = hex("#c9c4ba");
  for (let i = 0; i < N; i++) {
    if (!b.filled[i] || !scrB.has(b.region[i]!)) continue;
    const x = b.position[i * 3]! * 1000,
      y = b.position[i * 3 + 1]! * 1000,
      z = b.position[i * 3 + 2]! * 1000;
    const nx = Math.abs(b.normal[i * 3]!),
      ny = Math.abs(b.normal[i * 3 + 1]!);
    const c = ny > nx ? x : y; // across the lines: x on top faces, y on side faces
    const side = ny > nx ? 1 : 2;
    const cv = Math.floor(c / 0.9);
    let v = 0;
    for (const dv of [-1, 0, 1]) {
      const row = cv + dv;
      const ph = hash(row, side, 7) * 30;
      const cu = Math.floor((z + ph) / 16);
      if (hash(row, cu, side) > 0.07) continue;
      const z0 = cu * 16 - ph + hash(row, cu, 11) * 6;
      const len = 4 + hash(row, cu, 13) * 10;
      if (z < z0 || z > z0 + len) continue;
      const slope = (hash(row, cu, 17) - 0.5) * 0.25;
      const line = row * 0.9 + hash(row, cu, 19) * 0.9 + slope * (z - z0);
      const d = Math.abs(c - line);
      const f = Math.sin((Math.PI * (z - z0)) / len);
      v = Math.max(v, (1 - sstep(0.06, 0.16, d)) * f);
    }
    if (v > 0.02) {
      set(i, bright, v * 0.45);
      setRM(i, 0.3, 0.9, v * 0.45);
      H[i] -= v * 0.00002;
      hit("scratches");
    }
  }

  // ------------------------------------------------------------ cloth: frayed edges, grime
  const clothB = bodyIdx(p.cloth);
  for (let i = 0; i < N; i++) {
    if (!b.filled[i] || !clothB.has(b.region[i]!)) continue;
    const x = b.position[i * 3]! * 1000,
      y = b.position[i * 3 + 1]! * 1000,
      z = b.position[i * 3 + 2]! * 1000;
    const edge = clamp01(b.curvature[i]! * 2.5);
    const thr = noise3(x / 0.35, y / 1.6, z / 0.35, 97);
    if (edge > 0.1) {
      set(i, thr > 0 ? hex("#b8665a") : hex("#3a0f0a"), edge * 0.7);
      H[i] -= edge * (thr > 0 ? -0.00006 : 0.00006);
      hit("fray");
    }
    mul(i, 1 - 0.25 * sstep(-0.1, 0.5, fbm3(x / 6, y / 6, z / 6, 101)));
  }

  // ------------------------------------------------------------ the relief into the normal map
  if (maps.normal) {
    const S = b.size;
    const tex = 1 / p.density; // metres a texel
    const NM = maps.normal;
    let touched = 0;
    for (let yy = 0; yy < S; yy++)
      for (let xx = 0; xx < S; xx++) {
        const i = yy * S + xx;
        if (!b.filled[i] || b.tri[i]! < 0) continue;
        const ch = p.chartOf[b.tri[i]!];
        const val = (j: number) =>
          j >= 0 &&
          j < N &&
          b.filled[j] &&
          b.tri[j]! >= 0 &&
          p.chartOf[b.tri[j]!] === ch
            ? H[j]!
            : H[i]!;
        const hx =
          (val(xx + 1 < S ? i + 1 : -1) - val(xx > 0 ? i - 1 : -1)) / (2 * tex);
        const hy = (val(i + S) - val(i - S)) / (2 * tex);
        if (hx === 0 && hy === 0) continue;
        // glTF tangent space: X +u, Y toward -v (rows grow with v)
        let ax = (NM[i * 4]! / 255) * 2 - 1,
          ay = (NM[i * 4 + 1]! / 255) * 2 - 1,
          az = (NM[i * 4 + 2]! / 255) * 2 - 1;
        ax -= hx;
        ay += hy;
        const l = Math.hypot(ax, ay, az) || 1;
        ax /= l;
        ay /= l;
        az /= l;
        NM[i * 4] = Math.round((ax * 0.5 + 0.5) * 255);
        NM[i * 4 + 1] = Math.round((ay * 0.5 + 0.5) * 255);
        NM[i * 4 + 2] = Math.round((az * 0.5 + 0.5) * 255);
        touched++;
      }
    lines.push(`relief into the normal map: ${touched} texels`);
  } else
    lines.push("no normal map to carry the relief (no baked or relief layer)");
  lines.unshift(
    `script paint (texels): ${Object.entries(count)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ")}`,
  );
  return lines;
}
