// T2b use run (not product code): the NK-9's soft bodies, stated as cross-sections (rails bodies of
// a craft, P3.3n / P3.3o) in their own frames and moved into the gun's frame. The grip: a whole
// shaped handle (finger grooves on the front strap, a palm swell, ambidextrous thumb shelves, a
// beavertail and a flared base). The cheek rest: a comb rising toward the butt.
//
// Gun frame (shape.ts): u along the gun toward the butt, v up, x across (+x the gun's left); world
// [x, v, -u] in metres.
const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;

type V2 = [number, number];
type V3 = [number, number, number];
export type RM = {
  positions: Float64Array;
  triangles: Uint32Array;
  region: Uint32Array;
  regions: { name: string }[];
  hardEdges: Uint32Array;
  softEdges?: Uint32Array;
};

const W = (u: number, v: number, x = 0): V3 => [x / 1000, v / 1000, -u / 1000];

// ---------------------------------------------------------------- the grip's frame
// Q0: the front strap's foot (side plane mm); a: up the front strap (15 degrees back); n: toward the
// back, square to a. A section at s mm up a; its point (x, y): y 0 at the front line, negative back.
export const GQ0: V2 = [186, -122];
const al = Math.hypot(-20, 80);
export const GA: V2 = [-20 / al, 80 / al];
export const GN: V2 = [GA[1], -GA[0]]; // (0.970, 0.243)
/** Side-plane point of grip frame (s up, t back), mm. */
export const gp = (s: number, t: number): V2 => [
  GQ0[0] + s * GA[0] + t * GN[0],
  GQ0[1] + s * GA[1] + t * GN[1],
];

/**
 * Grip stations: [s mm up the strap, the front moved forward mm (finger grooves), depth B mm front
 * to back, half width W mm, side swell mm (palm swell)].
 */
export type GripStation = [number, number, number, number, number];
const smooth = (a: number, b: number, s: number) => {
  const t = Math.min(1, Math.max(0, (s - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const bell = (c: number, w: number, s: number) =>
  Math.exp(-(((s - c) / w) ** 2));
/**
 * The grip's stations every 3 mm from its shape functions: a flared base (s under 9), three finger
 * grooves on the front strap (bumps at s 14, 32, 50), a palm swell on the sides centred at s 38, an
 * ambidextrous thumb shelf at s 74, and the beavertail (the back running out 18 mm from s 66 to 84,
 * then into the lower housing).
 */
function gripStations(): GripStation[] {
  const out: GripStation[] = [];
  for (let s = -3; s <= 99; s += 3) {
    const fingers =
      s >= 8 && s <= 64
        ? (-0.5 + 1.7 * Math.cos((2 * Math.PI * (s - 14)) / 18)) *
          smooth(8, 12, s) *
          (1 - smooth(60, 64, s))
        : 0;
    const flare = 1 - smooth(-1, 9, s);
    const off = fingers + 0.8 * flare - 1.6 * (1 - smooth(-3, 0, s));
    const B = 41 + 4 * flare + 18 * smooth(64, 84, s) - 12 * smooth(88, 99, s);
    const Wd =
      14.6 +
      2.5 * flare -
      1.5 * (1 - smooth(-3, 0.5, s)) +
      1.9 * bell(74, 4.5, s) -
      1.1 * smooth(82, 92, s);
    const sw = 2.4 * bell(38, 22, s) * (1 - flare * 0.7);
    out.push([s, off, B, Wd, sw]);
  }
  return out;
}
export const GRIP: {
  stations: GripStation[];
  /** the moulded panel (s, t) mm, a closed line on each side */
  panel: V2[];
  /** the panel's step: groove width and depth, mm */
  step: [number, number];
} = {
  stations: gripStations(),
  panel: [
    [14, 11],
    [24, 10.5],
    [44, 10.5],
    [57, 11],
    [61, 15],
    [61, 24],
    [54, 27.5],
    [30, 28],
    [15, 26.5],
    [11, 19],
  ],
  step: [1.4, 0.7],
};

/** One half section of the grip (x >= 0): rounded front strap, swelling sides, a full round back. */
const gripHalf = (B: number, Wd: number, sw: number, off: number) => {
  // the front points take the finger groove's offset, the side's middle a share, the back none
  const p = (name: string, x: number, y: number, o = 1) => ({
    name,
    x: x / 1000,
    y: (y + off * o) / 1000,
    fold: "soft",
  });
  const f = Math.min(6, B * 0.16);
  const r = Math.min(11, B * 0.28);
  return [
    { name: "front", x: 0, y: off / 1000 },
    p("front_r", 0.55 * Wd, -0.6),
    p("front_s", 0.9 * Wd, -0.5 * f),
    p("side_f", Wd, -f),
    p("side_m", Wd + sw, -(f + (B - r)) / 2, 0.4),
    p("side_b", Wd + sw * 0.4, -B + r, 0),
    p("back_s", 0.84 * Wd, -B + 0.38 * r, 0),
    p("back_r", 0.48 * Wd, -B + 0.06 * r, 0),
    { name: "back", x: 0, y: -B / 1000 },
  ];
};

// ---------------------------------------------------------------- the cheek rest's frame
/** Cheek stations: [u mm, bottom v, top v, half width W]. Craft frame: z = u, y = v. */
export const CHEEK: [number, number, number, number][] = [
  [294, 10, 15, 8],
  [304, 10, 22, 12.5],
  [330, 9, 25.5, 14],
  [370, 8, 27.5, 14.8],
  [410, 7, 28.5, 15],
  [426, 8, 27, 14],
  [434, 10, 22, 10],
];
const cheekHalf = (b: number, t: number, Wd: number) => {
  const h = t - b;
  const p = (name: string, x: number, y: number) => ({
    name,
    x: x / 1000,
    y: y / 1000,
    fold: "soft",
  });
  return [
    { name: "top", x: 0, y: t / 1000 },
    p("crown", 0.5 * Wd, t - 0.6),
    p("shoulder", 0.88 * Wd, t - 0.22 * h),
    p("side", Wd + 0.6, b + 0.45 * h),
    p("foot", Wd - 0.4, b + 1.5),
    { name: "bottom", x: 0, y: b / 1000 },
  ];
};

const signedVolume = (m: RM) => {
  let v = 0;
  const P = m.positions;
  for (let t = 0; t < m.triangles.length; t += 3) {
    const i = m.triangles[t]! * 3,
      j = m.triangles[t + 1]! * 3,
      k = m.triangles[t + 2]! * 3;
    v +=
      P[i]! * (P[j + 1]! * P[k + 2]! - P[j + 2]! * P[k + 1]!) -
      P[i + 1]! * (P[j]! * P[k + 2]! - P[j + 2]! * P[k]!) +
      P[i + 2]! * (P[j]! * P[k + 1]! - P[j + 1]! * P[k]!);
  }
  return v / 6;
};
/** A body built in its own frame moved into the gun's (a point map), winding kept outward. */
const placed = (m: RM, f: (x: number, y: number, z: number) => V3): RM => {
  const P = new Float64Array(m.positions.length);
  for (let v = 0; v < P.length; v += 3)
    P.set(f(m.positions[v]!, m.positions[v + 1]!, m.positions[v + 2]!), v);
  const out: RM = { ...m, positions: P };
  if (signedVolume(out) < 0) {
    const T = new Uint32Array(out.triangles);
    for (let t = 0; t < T.length; t += 3) {
      const a = T[t + 1]!;
      T[t + 1] = T[t + 2]!;
      T[t + 2] = a;
    }
    out.triangles = T;
  }
  return out;
};
export const concat = (ms: RM[]): RM => {
  const pos: number[] = [],
    tri: number[] = [],
    reg: number[] = [],
    regions: { name: string }[] = [],
    he: number[] = [],
    so: number[] = [];
  for (const m of ms) {
    const v0 = pos.length / 3,
      r0 = regions.length;
    for (const p of m.positions) pos.push(p);
    for (const t of m.triangles) tri.push(t + v0);
    for (const r of m.region) reg.push(r + r0);
    for (const h of m.hardEdges ?? []) he.push(h + v0);
    for (const h of m.softEdges ?? []) so.push(h + v0);
    regions.push(...m.regions);
  }
  return {
    positions: new Float64Array(pos),
    triangles: new Uint32Array(tri),
    region: new Uint32Array(reg),
    regions,
    hardEdges: new Uint32Array(he),
    softEdges: new Uint32Array(so),
  };
};

/** The soft bodies in the gun's frame, with their reply lines. */
export async function softParts(
  opts: { stipple?: boolean } = {},
): Promise<{ mesh: RM; report: string[] }> {
  const { buildCraft } = await import(S("soft/craft.ts"));
  const { MeshKernel } = await import(S("kernel/mesh/index.ts"));
  const { createDoc } = await import(S("doc/index.ts"));
  const { refsOf } = await import(S("ref/refset.ts"));
  const k = await MeshKernel.load();
  const refs = refsOf(createDoc({ name: "soft" }).doc);
  const report: string[] = [];
  const craft = (op: string, bodies: any[]) => {
    const r = buildCraft(
      op,
      { bodies, join: false, compare: "none" } as never,
      {
        refs,
        kernel: k,
      },
    );
    report.push(
      ...(r.report as string[]).filter((l) => !/^\s*$/.test(l)).slice(0, 14),
    );
    const m = r.mesh as any;
    const soft = m.rails?.soft ?? m.softEdges;
    return { ...m, softEdges: soft ? new Uint32Array(soft) : undefined } as RM;
  };
  const mm = (q: number) => q / 1000;
  // the grip: a line in its own left view is [z, y] = [s, -t]
  const gline = (pts: V2[]) => ({
    view: "left",
    points: pts.map(([s, t]) => [mm(s), -mm(t)]),
  });
  const grip = craft("grip", [
    {
      name: "grip",
      kind: "rails",
      spec: {
        rails: [],
        sections: GRIP.stations.map(([s, off, B, Wd, sw]) => ({
          at: mm(s),
          unit: "m",
          points: gripHalf(B, Wd, sw, off),
        })),
        material: "gpoly",
        split: "fold",
        paint: [
          // colour blocking: a bone backstrap and beavertail, the front strap in rubber
          { material: "gbone", from: "side_b", to: "back" },
          { material: "grubber", from: "front", to: "front_s" },
          { material: "grubber", inside: gline(GRIP.panel) },
        ],
        grooves: [
          {
            name: "panel_step",
            line: gline(GRIP.panel),
            closed: true,
            width: mm(GRIP.step[0]),
            depth: mm(GRIP.step[1]),
            facets: 3,
          },
        ],
        ends: { front: { kind: "flat" }, rear: { kind: "flat" } },
      },
    },
  ]);
  const gripW = placed(grip, (x, y, z) => {
    const [u, v] = gp(z * 1000, -y * 1000);
    return W(u, v, x * 1000);
  });
  const cheek = craft("cheek", [
    {
      name: "cheek",
      kind: "rails",
      spec: {
        rails: [],
        sections: CHEEK.map(([u, b, t, Wd]) => ({
          at: mm(u),
          unit: "m",
          points: cheekHalf(b, t, Wd),
        })),
        material: "cbone",
        paint: [{ material: "corange", from: "foot", to: "bottom" }],
        ends: { front: { kind: "flat" }, rear: { kind: "flat" } },
      },
    },
  ]);
  const cheekW = placed(cheek, (x, y, z) => W(z * 1000, y * 1000, x * 1000));
  void opts;
  return { mesh: concat([gripW, cheekW]), report };
}
