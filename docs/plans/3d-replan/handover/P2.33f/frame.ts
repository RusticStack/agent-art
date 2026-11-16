// P2.33f use run (not product code): the compact weapon's stock frame built alone, for part.ts.
//
// The frame is ONE hard profile body seen from the side: its outer outline (top rail, rear plate,
// toe under the upright, the lower arm's bottom edge, a front strip hidden in the grip) with the
// opening as a hole (`loop`), and a chamfered border on every edge (wider on the arm's lower
// edge). On it, each its own closed body joined in one union:
// - band: the stitched padded band, a ring body (the opening as its inner outline, the frame's
//   hole plus a strip on the faces as its outer), its edges rounded (`loop` section round), a hair
//   wider than the frame so it rolls over both faces;
// - clips: straps round the band on the lower arm (rotated rounded boxes seen from the side);
// - upright: the narrow dark bar behind the rear plate (restated here; P2.32's was too wide), with
//   two square seats;
// - bolts: the kit's socket fasteners, both sides.
// Shallow detail (seams) are panel lines, left out of the plain build and baked (`PLAIN`).
// Every number is read from the three pictures (side picture px, origin (778, 260)); each round's
// change is in ROUNDS with the reason read from the previous sheet.
import * as G from "./grip.ts";

type V2 = [number, number];
type V3 = [number, number, number];
type RM = {
  positions: Float64Array;
  triangles: Uint32Array;
  region: Uint32Array;
  regions: { name: string }[];
  hardEdges: Uint32Array;
};
const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const mpp = 0.0003259452411994785;
const O: V2 = [778, 260];
const px3 = (p: V2, X: number): V3 => [
  X,
  -(p[1] - O[1]) * mpp,
  -(p[0] - O[0]) * mpp,
];
/** Side picture px to the left plane's [u, v] (u toward the butt, v up). */
const uv = (p: V2): V2 => [(p[0] - O[0]) * mpp, -(p[1] - O[1]) * mpp];
const unit2 = (d: V2): V2 => {
  const l = Math.hypot(d[0], d[1]);
  return [d[0] / l, d[1] / l];
};

export const materials: Record<string, any> = {
  ...G.materials,
  // the band in the side picture is near black brown (g8)
  band_dark: { colour: "#1f120e", roughness: 0.92, metallic: 0 },
};
const GRIP_ROUND = "r8";

// ---------------------------------------------------------------- the context
export const context = {
  // P2.32's bodies round the frame; its frame, upright and clips are restated here. From g8 the
  // cable (it hides the band's front top run in the side picture) is context too.
  bodies: [
    "cable",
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
    "cheek",
    "hw_tg_low_seat.0",
  ],
  dropOps: ["rim", "rim_tex"],
  box: [700, 200, 820, 460] as [number, number, number, number],
  cut: [],
};
const gripSt = G.statements(GRIP_ROUND);
/** The grip (P2.33a's last round), built once into the context. */
export async function extraContext(): Promise<RM> {
  return (await G.build(gripSt)).mesh as RM;
}
export const contextAssign = [
  { id: "a_all", material: "plate", name: ["*"] },
  {
    id: "a_sock",
    material: "socket",
    name: ["hw_*:socket_*", "hw_*_seat.*", "f8s:*", "f10s:*", "f11s:*"],
  },
  { id: "a_metal", material: "metal", region: ["cyl", "f8", "f10", "f11"] },
  ...gripSt.assign.filter((a: any) => a.id !== "a_all"),
];
export const contextLayers = [
  ...gripSt.layers.filter((l: any) => !["worn"].includes(l.id)),
];

// ---------------------------------------------------------------- statements
type FrameSpec = {
  /** the outer outline, clockwise in the picture from the front top (px) */
  outer: V2[];
  /** the opening (the band's inner edge), corners with their radius px: [x, y, r] */
  opening: [number, number, number][];
  /** frame thickness across (mm) */
  width: number;
  /** border: width, drop (mm); the lower edge's width (mm) */
  border: { width: number; drop: number; lower: number; hole: number };
  /** the band: how far its ring reaches into the frame's face past the frame's hole (px), the frame's hole past the opening (px), how far it stands off each face (mm), edge round (mm) */
  band: { onto: number; under: number; proud: number; round: number };
  /** clips: centre on the opening's lower edge (px), length px, how far past the band (mm) */
  clips: { c: V2; len: number }[];
  clip: { proud: number; round: number; over: number };
  upright: {
    box: [number, number, number, number];
    half: number;
    seats: [number, number, number, number][];
    seatHalf: number;
    bolts: V2[];
  } | null;
  bolts: V2[];
  bolt: { d: number; head: number; washer: number };
  /** shallow seams (px polylines) baked */
  seams: V2[][];
  /** a stepped-down region of the plate's faces (px loop), mm deep */
  step: { loop: V2[]; depth: number } | null;
  /** a raised pad over the plate (px outline), mm proud of each face, border mm */
  pad: {
    outline: V2[];
    proud: number;
    border: number;
    drop?: number;
    lower?: number;
  } | null;
  /** a stitch line along the band's middle on both faces (baked): mm wide and deep */
  stitch: [number, number] | null;
  /** bolt washers bright (the pictures' bright rings) */
  brightBolts?: boolean;
  /** the band near black brown */
  bandDark?: boolean;
  finish: number;
  /** edge look overrides (lookLayers) */
  edge: any;
};

const base: FrameSpec = {
  outer: [
    [845, 308],
    [1160, 306],
    [1172, 280],
    [1393, 280],
    [1393, 470],
    [1440, 472],
    [1452, 480],
    [1452, 527],
    [1418, 527],
    [1414, 517],
    [1335, 517],
    [1320, 507],
    [1025, 578],
    [960, 605],
    [905, 560],
    [860, 480],
    [825, 400],
  ],
  opening: [
    [842, 385, 10],
    [870, 316, 10],
    [1247, 315, 20],
    [1332, 440, 9],
    [945, 545, 25],
    [902, 478, 14],
  ],
  width: 18,
  border: { width: 2.2, drop: 1.4, lower: 3.6, hole: 1 },
  band: { onto: 5, under: 7, proud: 1.1, round: 1.1 },
  clips: [
    { c: [1060, 521], len: 58 },
    { c: [1226, 476], len: 58 },
  ],
  clip: { proud: 0.8, round: 0.5, over: 3 },
  upright: {
    box: [1397, 268, 1432, 474],
    half: 10,
    seats: [
      [1400, 309, 1432, 337],
      [1400, 406, 1432, 437],
    ],
    seatHalf: 11.2,
    bolts: [
      [1417, 322],
      [1417, 422],
    ],
  },
  bolts: [
    [1320, 322],
    [1375, 472],
  ],
  bolt: { d: 3.8, head: 1.2, washer: 5.4 },
  seams: [],
  step: null,
  pad: null,
  stitch: null,
  finish: 0.5,
  edge: {},
};

const ROUNDS: Record<string, Partial<FrameSpec>> = {
  // g1: the frame as one plate (outline with the opening as a hole, chamfered border), the band a
  // rounded ring body, clips, a narrow upright with seats, kit bolts
  g1: {},
  // g2 (g1's sheet): the band reads as a thin brown line where the pictures' band is a padded
  // roll about 4 mm wide on each face: more of it on the face; the plate's front strip shows as a
  // light upright beside the grip's panel where the pictures go from the grip straight to the
  // band: the front strip narrowed into the grip; the dark step line round the rear lower bolt
  // (seen in all three pictures) as a baked seam; no edge lines were drawn (a lost layer).
  g2: {
    band: { onto: 10, under: 6, proud: 1.1, round: 1.3 },
    outer: [
      [850, 308],
      [1160, 306],
      [1172, 280],
      [1393, 280],
      [1393, 470],
      [1440, 472],
      [1452, 480],
      [1452, 527],
      [1418, 527],
      [1414, 517],
      [1335, 517],
      [1320, 507],
      [1025, 578],
      [962, 600],
      [915, 565],
      [872, 490],
      [826, 400],
    ],
    seams: [
      [
        [1347, 452],
        [1350, 478],
        [1356, 492],
        [1412, 503],
        [1416, 512],
      ],
    ],
  },
  // g3 (g2's sheet and a close crop of the rear): the step line round the rear lower bolt is a
  // baked seam that barely reads; in the pictures the lower arm and the toe stand proud of the
  // rear plate with a lit lip along the line (the lip faces up): the arm a raised pad with its own
  // chamfer, its top under the band; the upright light grey with lit edges where the pictures'
  // upright is dark and its square seats light; clips bright. The band's stitches as a baked line
  // along its middle (shallow detail).
  g3: {
    seams: [],
    pad: {
      outline: [
        [1340, 451],
        [1350, 478],
        [1356, 492],
        [1412, 503],
        [1416, 510],
        [1452, 510],
        [1452, 527],
        [1418, 527],
        [1414, 517],
        [1335, 517],
        [1320, 507],
        [1025, 578],
        [962, 600],
        [940, 580],
        [948, 557],
      ],
      proud: 1.2,
      border: 1.2,
    },
    stitch: [0.5, 0.3],
  },
  // g4 (g3's sheet, rear crops): a dark gap between the plate's top and the housing above it where
  // the pictures' plate runs up to the housing's lower edge: the top 8 px higher; the bolts dark
  // where the pictures' are bright rings round a dark socket; the clips flat light boxes where the
  // pictures' are rounded straps. The finish (0.5 mm on every outer edge of seven parts) is left to
  // the final: the borders carry the bevels, and the round was 93 s.
  g4: {
    outer: [
      [850, 308],
      [1160, 300],
      [1172, 272],
      [1393, 272],
      [1393, 470],
      [1440, 472],
      [1452, 480],
      [1452, 527],
      [1418, 527],
      [1414, 517],
      [1335, 517],
      [1320, 507],
      [1025, 578],
      [962, 600],
      [915, 565],
      [872, 490],
      [826, 400],
    ],
    clip: { proud: 0.7, round: 1.1, over: 3 },
    finish: 0,
    brightBolts: true,
  },
  // g5 (g4's front crop): the frame's band runs up the front of the opening beside the grip's own
  // band, two bands where the pictures have one (the grip's back band is the opening's front
  // edge): the opening's front edge moved back behind the grip's band.
  g5: {
    opening: [
      [852, 396, 10],
      [878, 318, 10],
      [1247, 315, 20],
      [1332, 440, 9],
      [945, 545, 25],
      [910, 515, 14],
    ],
  },
  // g6 (g5's front crop): the frame's band still stands as an upright run beside the grip's top
  // where the pictures' opening reaches forward over the grip's top (the grip's back band turns
  // forward there at y 395 to x 790) and up to the receiver: the opening's front edge runs along
  // the grip's back, forward over its top, then up; the plate's front strip forward with it.
  g6: {
    opening: [
      [797, 394, 8],
      [805, 322, 8],
      [1247, 315, 20],
      [1332, 440, 9],
      [945, 545, 25],
      [905, 505, 14],
      [858, 400, 20],
    ],
    outer: [
      [782, 305],
      [1160, 300],
      [1172, 272],
      [1393, 272],
      [1393, 470],
      [1440, 472],
      [1452, 480],
      [1452, 527],
      [1418, 527],
      [1414, 517],
      [1335, 517],
      [1320, 507],
      [1025, 578],
      [962, 600],
      [915, 565],
      [882, 500],
      [842, 420],
      [782, 412],
    ],
  },
  // g7 (g6's front crop): the band's run along the grip's back stands out of the grip's own back
  // band as a lump (the frame's band is the grip's band twice): the opening's front edge moved
  // into the grip (hidden by it), so the grip's band alone is the opening's front edge, as in the
  // pictures; the plate's front strip forward with it.
  g7: {
    opening: [
      [797, 394, 8],
      [805, 322, 8],
      [1247, 315, 20],
      [1332, 440, 9],
      [945, 545, 25],
      [905, 505, 14],
      [832, 404, 20],
    ],
    outer: [
      [782, 305],
      [1160, 300],
      [1172, 272],
      [1393, 272],
      [1393, 470],
      [1440, 472],
      [1452, 480],
      [1452, 527],
      [1418, 527],
      [1414, 517],
      [1335, 517],
      [1320, 507],
      [1025, 578],
      [962, 600],
      [915, 565],
      [870, 505],
      [825, 430],
      [782, 425],
    ],
  },
  // g8 (g7's sheet): the band a mid brown where the side picture's is near black brown (the
  // obliques' a dark brown); the band's front top run drawn bare where the side picture's cable
  // hides it (the cable now in the context).
  g8: { bandDark: true },
  // g9 (g8's sheet): in the second oblique the arm's top (under the band) is broader than the
  // plate, and in the side picture its lower edge is a broad lit bevel where ours is a thin line:
  // the arm pad 2.2 mm proud each side (the arm 22.4 mm across, P2.33a read 17.6 to 26), its lower
  // edge a 3.5 mm bevel falling 1.2 mm.
  g9: {
    pad: {
      outline: [
        [1340, 451],
        [1350, 478],
        [1356, 492],
        [1412, 503],
        [1416, 510],
        [1452, 510],
        [1452, 527],
        [1418, 527],
        [1414, 517],
        [1335, 517],
        [1320, 507],
        [1025, 578],
        [962, 600],
        [940, 580],
        [948, 557],
      ],
      proud: 2.2,
      border: 1.5,
      drop: 1.2,
      lower: 3.5,
    },
  },
  // g10 (g9's arm crops): the broad bevel reads in the side view, but the 2.2 mm pad ends at the
  // grip as a block standing out of the grip's back in the second oblique (a box stuck on) and
  // swallows the band's lower edge: the pad back to 1.2 mm proud, its lower bevel kept, its front
  // end run further into the grip.
  g10: {
    pad: {
      outline: [
        [1340, 451],
        [1350, 478],
        [1356, 492],
        [1412, 503],
        [1416, 510],
        [1452, 510],
        [1452, 527],
        [1418, 527],
        [1414, 517],
        [1335, 517],
        [1320, 507],
        [1025, 578],
        [962, 600],
        [928, 590],
        [925, 568],
        [948, 557],
      ],
      proud: 1.2,
      border: 1.2,
      drop: 0.9,
      lower: 3.5,
    },
  },
};

export function statements(round: string) {
  const g: FrameSpec = structuredClone(base);
  for (const k of Object.keys(ROUNDS)) {
    Object.assign(g, structuredClone(ROUNDS[k]));
    if (k === round) break;
  }
  Object.assign(g, JSON.parse(process.env.FRAMEJ ?? "{}"));
  const assign = [
    { id: "f_all", material: "plate", name: ["*"] },
    {
      id: "f_band",
      material: g.bandDark ? "band_dark" : "lining",
      name: ["band:*"],
    },
    {
      id: "f_clip",
      material: g.pad ? "metal" : "metal_dark",
      name: ["clip_*"],
    },
    ...(g.pad
      ? [{ id: "f_seat", material: "metal_dark", name: ["seat_*"] }]
      : [{ id: "f_up", material: "plate_light", name: ["upright:*"] }]),
    { id: "f_bolt", material: "metal", name: ["bolts_*"] },
    ...(g.brightBolts
      ? [{ id: "f_washer", material: "bright", name: ["bolts_*:washer_*"] }]
      : []),
    {
      id: "f_sock",
      material: "socket",
      name: ["bolts_*:socket_*", "bolts_*_seat.*"],
    },
  ];
  const layers = [
    g.bandDark
      ? G.weave("f_weave", { name: ["band:*"] }, "#1f120e", "#0a0504")
      : G.weave("f_weave", { name: ["band:*"] }),
    ...G.lookLayers(["frame", "upright", "seat_0", "seat_1"], {
      line: 0.12,
      wornOn: ["frame", "upright"],
      curv: [0.75, 1],
      opacity: 0.35,
      ...g.edge,
    }).map((l: any) =>
      // no rubber in this part: the edge lines skip only the band
      l.id === "lines"
        ? {
            ...l,
            edges: {
              ...l.edges,
              by: l.edges.by.filter((b: any) => b.material !== "rubber"),
            },
          }
        : l,
    ),
  ];
  return { ...g, assign, layers };
}

// ---------------------------------------------------------------- geometry in the side plane (px)
/** Signed area (y down: positive is clockwise on screen). */
const area = (p: V2[]) => {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[i]!,
      r = p[(i + 1) % p.length]!;
    a += q[0] * r[1] - r[0] * q[1];
  }
  return a / 2;
};
/** Corners rounded: each [x, y, r] becomes an arc of radius r (px) in steps of 15 deg or less. */
function rounded(c: [number, number, number][]): V2[] {
  const n = c.length;
  const out: V2[] = [];
  for (let i = 0; i < n; i++) {
    const [x, y, r] = c[i]!;
    const p: V2 = [x, y];
    const a = c[(i - 1 + n) % n]!,
      b = c[(i + 1) % n]!;
    const da = unit2([a[0] - x, a[1] - y]),
      db = unit2([b[0] - x, b[1] - y]);
    const la = Math.hypot(a[0] - x, a[1] - y),
      lb = Math.hypot(b[0] - x, b[1] - y);
    const half =
      Math.acos(Math.max(-1, Math.min(1, da[0] * db[0] + da[1] * db[1]))) / 2;
    if (r <= 0 || half > 1.5) {
      out.push(p);
      continue;
    }
    const d = Math.min(r / Math.tan(half), 0.45 * la, 0.45 * lb);
    const rr = d * Math.tan(half);
    const bis = unit2([da[0] + db[0], da[1] + db[1]]);
    const cen: V2 = [
      x + bis[0] * (rr / Math.sin(half)),
      y + bis[1] * (rr / Math.sin(half)),
    ];
    const p0: V2 = [x + da[0] * d, y + da[1] * d],
      p1: V2 = [x + db[0] * d, y + db[1] * d];
    const a0 = Math.atan2(p0[1] - cen[1], p0[0] - cen[0]);
    const a1 = Math.atan2(p1[1] - cen[1], p1[0] - cen[0]);
    let sweep = a1 - a0;
    while (sweep > Math.PI) sweep -= 2 * Math.PI;
    while (sweep < -Math.PI) sweep += 2 * Math.PI;
    const steps = Math.max(
      2,
      Math.ceil(Math.abs(sweep) / ((15 * Math.PI) / 180)),
    );
    for (let k = 0; k <= steps; k++) {
      const an = a0 + (sweep * k) / steps;
      out.push([cen[0] + rr * Math.cos(an), cen[1] + rr * Math.sin(an)]);
    }
  }
  return out;
}
/** A closed line moved d px outward of the region it bounds (miter, limited). */
function offset(p: V2[], d: number): V2[] {
  const s = area(p) > 0 ? 1 : -1; // clockwise on screen: outward normal is (dy, -dx) turned
  const n = p.length;
  return p.map((q, i) => {
    const a = p[(i - 1 + n) % n]!,
      b = p[(i + 1) % n]!;
    const e0 = unit2([q[0] - a[0], q[1] - a[1]]),
      e1 = unit2([b[0] - q[0], b[1] - q[1]]);
    // outward normals of the two edges
    const n0: V2 = [e0[1] * s, -e0[0] * s],
      n1: V2 = [e1[1] * s, -e1[0] * s];
    const m = unit2([n0[0] + n1[0], n0[1] + n1[1]]);
    const c = Math.max(0.5, m[0] * n0[0] + m[1] * n0[1]);
    return [q[0] + (m[0] * d) / c, q[1] + (m[1] * d) / c];
  });
}
const loopOf = (pts: V2[], names?: string[]) => ({
  start: uv(pts[0]!),
  segments: pts.slice(1).map((p, k) => ({
    to: uv(p),
    ...(names?.[k] ? { name: names[k] } : {}),
  })),
  close: true,
});

// ---------------------------------------------------------------- build
export async function build(g: ReturnType<typeof statements>) {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { loadCad } = await import(S("backends/cad.ts"));
  const { addOps, createDoc } = await import(S("doc/index.ts"));
  const { HardBuilder, buildReply } = await import(S("hard/build.ts"));
  const { Part } = await import(S("kernel/exact/part.ts"));
  const { meshToJSON } = await import(S("kernel/mesh/types.ts"));
  const { partMesh } = await import(S("place/index.ts"));
  const { plainDoc } = await import(S("surface/detail-doc.ts"));
  const env = process.env;

  type Step = {
    id: string;
    kind: string;
    stage: string;
    inputs: string[];
    params: unknown;
  };
  const steps: Step[] = [];
  const ALL: string[] = [];
  const head = new Map<string, string>();
  const partOf = (n: string) => head.get(n) ?? n;
  const add = (
    id: string,
    kind: string,
    stage: string,
    inputs: string[],
    params: unknown,
  ) => steps.push({ id, kind, stage, inputs, params });
  const body = (id: string, kind: string, params: unknown) => {
    add(id, kind, "form", [], params);
    ALL.push(id);
  };
  const feat = (id: string, kind: string, host: string, params: unknown) => {
    add(id, kind, "features", [partOf(host)], params);
    head.set(host, id);
  };
  const PLAIN: string[] = [];

  // the opening and the rings round it (clockwise on screen, as the outer outline)
  let opening = rounded(g.opening);
  if (area(opening) < 0) opening = opening.reverse();
  const hole = offset(opening, g.band.under);
  const bandOuter = offset(opening, g.band.under + g.band.onto);
  const W = g.width / 1000;
  const B = g.border;

  // the plate: one profile, the opening as its hole, a chamfered border round both
  const outerNames = g.outer.map((_, k) => `o${k}`);
  // o11 is the arm's lower edge (from the rear kink to the foot)
  body("frame", "profile", {
    outline: loopOf(g.outer, outerNames.slice(1)),
    plane: "left",
    width: W,
    loop: {
      inner: loopOf(hole),
      section: {
        border: {
          width: B.width / 1000,
          drop: B.drop / 1000,
          stretches: [{ sides: ["o12"], width: B.lower / 1000 }],
        },
      },
    },
  });
  if (g.step)
    feat("frame_step", "pocket", "frame", {
      face: "frame:side_left",
      outline: loopOf(g.step.loop),
      depth: g.step.depth / 1000,
      allow_overlap: true,
    });
  for (const [k, s] of g.seams.entries()) {
    feat(`seam_${k}`, "panel_line", "frame", {
      on: ["frame:side_left", "frame:side_right"],
      points: s.map((p) => px3(p, W / 2)),
      width: 0.0007,
      depth: 0.0004,
    });
    PLAIN.push(`seam_${k}`);
  }

  // the band: a ring, rounded edges, a hair wider than the plate
  const bw = W + (2 * g.band.proud) / 1000;
  body("band", "profile", {
    outline: loopOf(bandOuter),
    plane: "left",
    width: bw,
    loop: { inner: loopOf(opening), section: { round: g.band.round / 1000 } },
  });
  if (g.stitch) {
    const mid = offset(opening, g.band.under + g.band.onto / 2);
    feat("stitch", "panel_line", "band", {
      on: ["band:side_left", "band:side_right"],
      points: [...mid, mid[0]!].map((p) => px3(p, bw / 2)),
      width: g.stitch[0] / 1000,
      depth: g.stitch[1] / 1000,
    });
    PLAIN.push("stitch");
  }

  // the lower arm and the toe stand proud of the rear plate (the step line round the rear lower
  // bolt): one raised pad with its own chamfer, its top edge under the band
  if (g.pad)
    body("arm_pad", "profile", {
      outline: loopOf(g.pad.outline),
      plane: "left",
      width: W + (2 * g.pad.proud) / 1000,
      border: {
        width: g.pad.border / 1000,
        drop: (g.pad.drop ?? g.pad.border * 0.7) / 1000,
        // side_11: the arm's lower edge (from the rear kink toward the foot)
        ...(g.pad.lower
          ? { stretches: [{ sides: ["side_11"], width: g.pad.lower / 1000 }] }
          : {}),
      },
    });

  // clips round the band on the lower arm
  const lower = unit2([1315 - 963, 447 - 543]);
  const down: V2 = [-lower[1], lower[0]];
  for (const [i, c] of g.clips.entries()) {
    const h = c.len / 2,
      a = -g.clip.over,
      b = g.band.under + g.band.onto + g.clip.over;
    const P = (s: number, t: number): V2 => [
      c.c[0] + s * lower[0] + t * down[0],
      c.c[1] + s * lower[1] + t * down[1],
    ];
    body(`clip_${i}`, "profile", {
      outline: loopOf([P(-h, a), P(h, a), P(h, b), P(-h, b)]),
      plane: "left",
      width: bw + (2 * g.clip.proud) / 1000,
      border: {
        width: g.clip.round / 1000,
        drop: g.clip.round / 1000,
        profile: "round",
      },
    });
  }

  // the upright and its seats
  const U = g.upright;
  if (U) {
    const [x0, y0, x1, y1] = U.box;
    body("upright", "profile", {
      outline: loopOf([
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ]),
      plane: "left",
      width: (2 * U.half) / 1000,
      border: { width: 0.0012, drop: 0.0008 },
    });
    for (const [k, [a0, b0, a1, b1]] of U.seats.entries())
      body(`seat_${k}`, "profile", {
        outline: loopOf([
          [a0, b0],
          [a1, b0],
          [a1, b1],
          [a0, b1],
        ]),
        plane: "left",
        width: (2 * U.seatHalf) / 1000,
        border: { width: 0.0009, drop: 0.0006 },
      });
  }

  // bolts: the kit's socket fasteners on both faces
  const bolt = (id: string, host: string, half: number, pts: V2[]) => {
    for (const [side, sgn] of [
      ["left", 1],
      ["right", -1],
    ] as const)
      feat(`${id}_${side[0]}`, "fastener", host, {
        face: `${host}:side_${side}`,
        kind: "socket",
        d: g.bolt.d / 1000,
        head_h: g.bolt.head / 1000,
        washer: { d: g.bolt.washer / 1000, h: 0.0005 },
        seat: "flush",
        at: pts.map((p) => px3(p, (sgn * half) / 1000)),
      });
  };
  bolt("bolts_f", "frame", g.width / 2, g.bolts);
  if (U)
    U.bolts.forEach((p, k) =>
      bolt(`bolts_u${k}`, `seat_${k}`, U.seatHalf, [p]),
    );

  add("gun", "union", "features", ALL.map(partOf), { weld: 0.0006 });
  if (g.finish > 0 && !env.NOFIN)
    add("fin", "finish", "finish", ["gun"], {
      clamp: true,
      rules: [{ chamfer: g.finish / 1000, edges: "outer" }],
    });

  const tdoc = JSON.parse(fs.readFileSync(env.TDOC!, "utf8"));
  const cad = await loadCad();
  const docOf = () =>
    addOps(
      createDoc({ name: "frame", solids: [{ name: "w", kind: "exact" }] }).doc,
      steps.map((s) => ({
        id: s.id,
        kind: s.kind,
        solid: "w",
        stage: s.stage,
        params: s.params,
        inputs: s.inputs,
        names: [],
      })),
    ).doc;
  const hb = new HardBuilder(cad, {
    refs: tdoc,
    origin_px: O,
    ...(env.DISK ? { disk: env.DISK } : {}),
  });
  const report: string[] = [];
  const run = async (doc: any, tag: string): Promise<RM> => {
    const t = performance.now();
    const r = await hb.build(doc, {});
    report.push(
      `${tag}: ${r.ran.length} ran of ${doc.ops.length}, ${Math.round(performance.now() - t)} ms`,
    );
    for (const l of buildReply(r)) report.push(l.slice(0, 900));
    const last = r.results.get(r.last!);
    if (!(last instanceof Part)) throw new Error(`${tag}: no part (${r.last})`);
    const m = meshToJSON(partMesh(cad, last, Number(env.MESH_TOL ?? 0.0002)));
    if (env.MESHOUT) {
      fs.mkdirSync(env.MESHOUT, { recursive: true });
      fs.writeFileSync(
        path.join(env.MESHOUT, `${tag}.json`),
        JSON.stringify(m),
      );
    }
    return {
      positions: new Float64Array(m.positions),
      triangles: new Uint32Array(m.triangles),
      region: new Uint32Array(m.region),
      regions: m.regions,
      hardEdges: new Uint32Array(m.hardEdges ?? []),
    };
  };
  const doc = docOf();
  const mesh = await run(doc, "high");
  let plain: RM | null = null;
  if (PLAIN.length && !env.NODETAIL) {
    const p = plainDoc(doc, PLAIN);
    plain = await run(p.doc, "plain");
  }
  const ops = steps.map((s) => [s.id, s.kind, s.stage, s.params, s.inputs]);
  return { mesh, plain, report, detail: PLAIN, ops };
}
