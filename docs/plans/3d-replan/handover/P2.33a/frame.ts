// P2.33a use run (not product code): the compact weapon's stock frame built alone, for part.ts.
//
// Bodies (soft craft bodies, metres):
// - arm: the lower arm as a rails body from sections at stations (its depth and width change
//   along it; bevelled lower corners), mirrored, in its own frame (z along the arm's upper edge
//   from the bend, y in the side plane with 0 at that edge and negative downward, x across);
//   moved into the weapon at the mesh level.
// - band: the stitched padded band as a closed tube along the opening's inner edge (the arm's
//   upper edge, the slanted rear edge, the top rail, down the grip's back), its section wrapping
//   the inner face and standing proud of both sides.
// - rear: a slab along the slanted rear edge of the opening (the context frame's rear edge is
//   upright).
// - clips on the band, bolts on the rear plate: tubes in the weapon's frame.
// The grip (grip.ts, its last round) is built with it as a neighbour; the rest of the frame (top
// rail, rear plate, upright) is P2.32's build as plain context.
import * as G from "./grip.ts";

type V2 = [number, number];
type V3 = [number, number, number];
const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const mpp = 0.0003259452411994785;
const O: V2 = [778, 260];
const world = (p: V2, X: number): V3 => [
  X,
  -(p[1] - O[1]) * mpp,
  -(p[0] - O[0]) * mpp,
];
const unit2 = (d: V2): V2 => {
  const l = Math.hypot(d[0], d[1]);
  return [d[0] / l, d[1] / l];
};

export const materials = G.materials;
export const context = {
  // P2.32's frame was context in f1 only (its opening edge read 5 mm low and its rear edge
  // upright); from f2 the top rail and rear plate are this part's slabs
  bodies: [
    "upright",
    "pad_bracket",
    "receiver",
    "trigger_housing",
    "guard_loop",
    "trigger",
    "lower",
    "top_strip",
    "notch_block",
    "fuse_box",
    "cyl",
    "cyl_end_1",
    "cyl_end_2",
    "strut_1",
    "strut_2",
    "c_clip_a",
    "c_clip_b",
    "cheek",
    "hw_tg_low_seat.0",
  ],
  // the padded rim (a line of lining on the upper inner edge): the band replaces it
  dropOps: ["rim", "rim_tex"],
  box: [700, 200, 820, 460] as [number, number, number, number],
  cut: [],
};
export const contextAssign = [
  { id: "a_all", material: "plate", name: ["*"] },
  {
    id: "a_sock",
    material: "socket",
    name: ["hw_*:socket_*", "hw_*_seat.*", "f8s:*"],
  },
  { id: "a_metal", material: "metal", region: ["cyl", "f8"] },
];
export const contextLayers = [
  ...G.lookLayers(["frame", "upright", "receiver"], {}),
];

type FrameSpec = {
  /** the arm: its upper edge from A0 toward A1 (picture px); stations [z px, depth mm, half width mm] */
  arm: {
    A0: V2;
    A1: V2;
    stations: [number, number, number][];
    bevel: number;
    top: number;
  };
  /** the opening's inner edge, a closed line (picture px), clockwise from the front top */
  opening: V2[];
  /** the band's section: into the opening, onto the faces (mm), half across (mm) */
  band: { inward: number; onto: number; half: number; facets: number };
  /** the rear slab: from, to (picture px) along the slanted edge, depth outward mm */
  rear: { from: V2; to: V2; depth: number; half: number } | null;
  /** slabs along the opening's edge (f2 on): depth outward of the opening mm, bevels mm (outer, inner) */
  slabs: {
    name: string;
    from: V2;
    to: V2;
    depth: number;
    half: number;
    bevel: [number, number];
  }[];
  /** clips: centre (picture px), length mm along the band */
  clips: { c: V2; len: number }[];
  /** how far a clip stands over the band, mm */
  clipProud: number;
  bolts: { c: V2; X: number; r: number }[];
  gripRound: string;
  /** corners of the opening rounded to this radius (px) for the band's path */
  round: number;
  edge: any;
};

const base: FrameSpec = {
  arm: {
    A0: [963, 543],
    A1: [1315, 447],
    // z px along the upper edge, depth down mm, half width mm
    stations: [
      [-10, 25, 13],
      [10, 24.5, 12],
      [80, 24, 11],
      [200, 22.5, 10],
      [330, 21.5, 9.5],
      [392, 22, 9],
    ],
    bevel: 4,
    top: 1.2,
  },
  opening: [
    [836, 384],
    [868, 335],
    [1295, 333],
    [1341, 436],
    [952, 546],
    [901, 477],
    [862, 413],
  ],
  band: { inward: 2.2, onto: 3.6, half: 9.7, facets: 0 },
  rear: { from: [1300, 337], to: [1341, 430], depth: 10, half: 8.8 },
  slabs: [],
  clips: [
    { c: [1052, 520], len: 11 },
    { c: [1217, 475], len: 11 },
  ],
  clipProud: 0.65,
  bolts: [
    { c: [1320, 322], X: 8.8, r: 2.3 },
    { c: [1415, 322], X: 8.8, r: 2.3 },
    { c: [1415, 420], X: 8.8, r: 2.3 },
    { c: [1377, 470], X: 9.6, r: 2.3 },
  ],
  gripRound: "r8",
  round: 24,
  edge: {},
};

const ROUNDS: Record<string, Partial<FrameSpec>> = {
  f1: {},
  // f2 (f1's sheet and a gridded crop of the rear corner): the opening's top edge is at y 316 px,
  // not 333, and its rear edge slants from (1262, 316) to (1343, 440), where P2.32's frame (the
  // context) has an upright rear edge at x 1320: the frame's top rail and rear plate restated as
  // slabs along the read edges with bevelled corners, P2.32's frame dropped from the context; the
  // arm run on to the upright; the band along the read edge.
  f2: {
    rear: null,
    slabs: [
      {
        name: "rail",
        from: [790, 322],
        to: [1285, 315],
        depth: 10.5,
        half: 8.8,
        bevel: [2, 1],
      },
      {
        name: "plate",
        from: [1250, 297],
        to: [1352, 455],
        depth: 27,
        half: 8.8,
        bevel: [2.5, 1],
      },
    ],
    opening: [
      [836, 384],
      [868, 322],
      [1262, 316],
      [1343, 440],
      [952, 546],
      [901, 477],
      [862, 413],
    ],
    arm: {
      A0: [963, 543],
      A1: [1315, 447],
      stations: [
        [-10, 25, 13],
        [10, 24.5, 12],
        [80, 24, 11],
        [200, 22.5, 10],
        [330, 21.5, 9.5],
        [392, 22, 9],
        [470, 22, 8.8],
      ],
      bevel: 4,
      top: 1.2,
    },
  },
  // f3 (f2's sheet): the band reads as a broad flat brown strip on the side faces where the
  // pictures' band is a narrow padded roll (about 3 mm seen from the side) with a dark gap to the
  // frame; the clips read as small marks where the pictures' clips are bright bands about 20 mm
  // long standing over the band: band narrower on the faces, clips longer and prouder.
  f3: {
    band: { inward: 2.6, onto: 2.4, half: 9.9, facets: 0 },
    clips: [
      { c: [1060, 521], len: 19 },
      { c: [1226, 476], len: 19 },
    ],
    clipProud: 1.2,
  },
};

export function statements(round: string) {
  const g: FrameSpec = structuredClone(base);
  for (const k of Object.keys(ROUNDS)) {
    Object.assign(g, structuredClone(ROUNDS[k]));
    if (k === round) break;
  }
  Object.assign(g, JSON.parse(process.env.FRAMEJ ?? "{}"));
  const grip = G.statements(g.gripRound);
  const assign = [
    ...grip.assign,
    { id: "f_band", material: "lining", name: ["band_*"] },
    { id: "f_clip", material: "metal", name: ["clip_*"] },
    { id: "f_bolt", material: "metal", name: ["bolt_*"] },
    { id: "f_sock", material: "socket", name: ["*~socket"] },
  ];
  const layers = [
    ...grip.layers.filter(
      (l: any) => !["edge_wear", "lines", "worn"].includes(l.id),
    ),
    G.weave("f_band", { name: ["band_*"] }),
    ...G.lookLayers(["arm", "rear", "rail", "plate", "foot"], {
      line: 0.12,
      wornOn: ["arm", "rear", "rail", "plate", "foot"],
      curv: [0.75, 1],
      opacity: 0.35,
      ...g.edge,
    }),
  ];
  return { ...g, grip, assign, layers };
}

export async function build(g: ReturnType<typeof statements>) {
  const { buildCraft } = await import(S("soft/craft.ts"));
  const { MeshKernel } = await import(S("kernel/mesh/index.ts"));
  const { createDoc } = await import(S("doc/index.ts"));
  const { refsOf } = await import(S("ref/refset.ts"));
  const k = await MeshKernel.load();
  const refs = refsOf(createDoc({ name: "frame" }).doc);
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
      ...(r.report as string[]).filter((l) => !/^\s*$/.test(l)).slice(0, 10),
    );
    return r.mesh;
  };
  const grip = await G.build(g.grip);

  // the arm
  const A = g.arm;
  const u = unit2([A.A1[0] - A.A0[0], A.A1[1] - A.A0[1]]);
  const v: V2 = [u[1], -u[0]]; // up in the picture
  const ap = (zz: number, h: number): V2 => [
    A.A0[0] + zz * u[0] + h * v[0],
    A.A0[1] + zz * u[1] + h * v[1],
  ];
  const sec = (D: number, W: number) => {
    const p = (name: string, x: number, y: number, fold?: string) => ({
      name,
      x: x / 1000,
      y: y / 1000,
      ...(fold ? { fold } : {}),
    });
    return [
      p("top", 0, 0),
      p("top_e", W - A.top, 0, "soft"),
      p("side_t", W, -A.top, "soft"),
      p("side_b", W, -D + A.bevel),
      p("bot_e", W - A.bevel * 0.8, -D),
      p("bottom", 0, -D),
    ];
  };
  const armMesh = craft("arm", [
    {
      name: "arm",
      kind: "rails",
      spec: {
        rails: [],
        sections: A.stations.map(([zz, D, W]) => ({
          at: zz * mpp,
          unit: "m",
          points: sec(D, W),
        })),
        material: "plate",
        ends: { front: { kind: "flat" }, rear: { kind: "flat" } },
      },
    },
  ]);
  const arm = G.placed(armMesh as never, (x, y, zz) =>
    world(ap(zz / mpp, y / mpp), -x),
  );

  // the band, the rear slab, clips, bolts: tubes in the weapon's frame. A tube's section point
  // [a, b] lies a along the path's in-plane normal (outward of the opening for this clockwise
  // path) and b across.
  const B = g.band;
  // the band in three strips across (a tube's bend check takes the section's whole reach, so
  // one strip 19 mm across needs corners of 13 mm radius or more; three of 6.5 mm do with 8 mm)
  const third = B.half / 3;
  const strip = (outer: boolean): [number, number][] => {
    const a0 = -B.inward / 1000,
      a1 = B.onto / 1000,
      h = third / 1000,
      c = outer ? Math.min(0.0015, (a1 - a0) / 3) : 0;
    return outer
      ? [
          [a0, -h],
          [a1, -h],
          [a1, h - c],
          [a1 - c, h],
          [a0 + c, h],
          [a0, h - c],
        ]
      : [
          [a0, -h],
          [a1, -h],
          [a1, h],
          [a0, h],
        ];
  };
  const bandPath = fillet(g.opening, g.round);
  const tubes: any[] = [
    {
      name: "band_c",
      kind: "tube",
      spec: {
        path: bandPath.map((p) => world(p, 0)),
        closed: true,
        section: strip(false),
        material: "lining",
      },
    },
    {
      name: "band_s",
      kind: "tube",
      mirror: true,
      spec: {
        path: bandPath.map((p) => world(p, (2 * third) / 1000)),
        closed: true,
        section: strip(true),
        material: "lining",
      },
    },
    ...(g.rear
      ? [
          {
            name: "rear",
            kind: "tube",
            spec: {
              path: [world(g.rear.from, 0), world(g.rear.to, 0)],
              section: [
                [0.0003, -g.rear.half / 1000],
                [g.rear.depth / 1000, -g.rear.half / 1000],
                [g.rear.depth / 1000, g.rear.half / 1000],
                [0.0003, g.rear.half / 1000],
              ],
              material: "plate",
            },
          },
        ]
      : []),
    ...g.slabs.map((s) => {
      const D = s.depth / 1000,
        h = s.half / 1000,
        bo = s.bevel[0] / 1000,
        bi = s.bevel[1] / 1000;
      return {
        name: s.name,
        kind: "tube",
        spec: {
          path: [world(s.from, 0), world(s.to, 0)],
          section: [
            [0, -h + bi],
            [bi, -h],
            [D - bo, -h],
            [D, -h + bo],
            [D, h - bo],
            [D - bo, h],
            [bi, h],
            [0, h - bi],
          ],
          material: "plate",
        },
      };
    }),
    ...g.clips.map((c, i) => {
      // along the arm's edge direction
      const d = u;
      const h = c.len / 2 / (mpp * 1000);
      return {
        name: `clip_${i}`,
        kind: "tube",
        spec: {
          path: [
            world([c.c[0] - d[0] * h, c.c[1] - d[1] * h], 0),
            world([c.c[0] + d[0] * h, c.c[1] + d[1] * h], 0),
          ],
          section: [
            [-(B.inward + g.clipProud) / 1000, -(B.half + g.clipProud) / 1000],
            [(B.onto + 0.9) / 1000, -(B.half + g.clipProud) / 1000],
            [(B.onto + 0.9) / 1000, (B.half + g.clipProud) / 1000],
            [-(B.inward + g.clipProud) / 1000, (B.half + g.clipProud) / 1000],
          ],
          material: "metal",
        },
      };
    }),
    ...g.bolts.flatMap((b, i) => [
      {
        name: `bolt_${i}`,
        kind: "tube",
        mirror: true,
        spec: {
          path: [
            world(b.c, (b.X - 0.6) / 1000),
            world(b.c, (b.X + 1.1) / 1000),
          ],
          radius: b.r / 1000,
          facets: 12,
          material: "metal",
        },
      },
      {
        name: `bolt_${i}_sock`,
        kind: "tube",
        mirror: true,
        spec: {
          path: [
            world(b.c, (b.X + 0.9) / 1000),
            world(b.c, (b.X + 1.15) / 1000),
          ],
          radius: (b.r * 0.5) / 1000,
          facets: 6,
          material: "socket",
        },
      },
    ]),
  ];
  const tubeMesh = craft("fr", tubes);
  const mesh = G.concat([grip.mesh, arm, tubeMesh as never]);
  return { mesh, plain: null, report: [...report, ...grip.report.slice(0, 2)] };
}

/** A closed line with each corner replaced by an arc of radius r px (at most 0.45 of a side), in steps of 30 deg or less. */
function fillet(pts: V2[], r: number): V2[] {
  const n = pts.length;
  const out: V2[] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i]!,
      a = pts[(i - 1 + n) % n]!,
      b = pts[(i + 1) % n]!;
    const da = unit2([a[0] - p[0], a[1] - p[1]]),
      db = unit2([b[0] - p[0], b[1] - p[1]]);
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]),
      lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const cos = da[0] * db[0] + da[1] * db[1];
    const turn = Math.PI - Math.acos(Math.max(-1, Math.min(1, cos)));
    if (turn < 0.15) {
      out.push(p);
      continue;
    }
    const d = Math.min(r * Math.tan(turn / 2), 0.45 * la, 0.45 * lb);
    const p0: V2 = [p[0] + da[0] * d, p[1] + da[1] * d],
      p1: V2 = [p[0] + db[0] * d, p[1] + db[1] * d];
    const steps = Math.max(2, Math.ceil(turn / ((30 * Math.PI) / 180)));
    // a quadratic curve from p0 through the corner to p1 (close to the arc)
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      out.push([
        (1 - t) * (1 - t) * p0[0] + 2 * t * (1 - t) * p[0] + t * t * p1[0],
        (1 - t) * (1 - t) * p0[1] + 2 * t * (1 - t) * p[1] + t * t * p1[1],
      ]);
    }
  }
  return out;
}
