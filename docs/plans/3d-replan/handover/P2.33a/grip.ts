// P2.33a use run (not product code): the compact weapon's grip built alone, for part.ts.
//
// Bodies (soft craft bodies, metres):
// - handle: a rails body from sections at stations, mirrored, in its own frame (z up the grip's
//   front edge from the foot, y fore and aft with 0 at the front edge, x across); moved into the
//   weapon at the mesh level. The rubber panel is paint inside a closed line seen from the side,
//   its raised smooth border a groove round the same line (the step); the band paint on the back.
// - foot: a rails body in its own frame (z along the foot's sole from the toe, y up, x across).
// - tubes stated in the weapon's frame directly: the toe bar, the toe pin, the screws, the
//   selector's ring and its two-tone switch.
// Every number is read from the three pictures (side picture px turned into metres; the depth
// across from the two obliques). Each round's change is in ROUNDS with the reason.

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

export const materials: Record<string, any> = {
  plate: { colour: "#141719", roughness: 0.42, metallic: 0.35 },
  rubber: { colour: "#121314", roughness: 0.9, metallic: 0 },
  lining: { colour: "#2a1813", roughness: 0.92, metallic: 0 },
  metal: { colour: "#b9bdc2", roughness: 0.22, metallic: 1 },
  metal_dark: { colour: "#5d6266", roughness: 0.35, metallic: 1 },
  brass: { colour: "#c0905a", roughness: 0.35, metallic: 1 },
  socket: { colour: "#101112", roughness: 0.5, metallic: 0.6 },
  plate_light: { colour: "#1c2023", roughness: 0.4, metallic: 0.4 },
  // the toe bar reads near white in all three pictures (a polished face lit by the room)
  bright: { colour: "#e4e6e8", roughness: 0.3, metallic: 0.25 },
};

// ---------------------------------------------------------------- the context (P2.32's whole build)
export const context = {
  bodies: [
    "grip_shell",
    "frame",
    "trigger_housing",
    "guard_loop",
    "trigger",
    "lower",
    "band_rear",
    "top_strip",
    "notch_block",
    "fuse_box",
    "cable",
    "hw_tg_low_seat.0",
    "receiver",
  ],
  // the hard grip's own features (the soft grip states its own)
  dropOps: [
    "p_selector",
    "p_sel_rec",
    "p_sel_sw",
    "g_tex",
    "g_panel",
    "inlay_g",
    "fastener_4",
  ],
  box: [690, 300, 460, 460] as [number, number, number, number],
  // the hard handle (side picture px), as P2.32 cut it, run down to the foot
  cut: [
    {
      bodies: ["grip_shell"],
      poly: [
        [758, 392],
        [818, 386],
        [890, 466],
        [946, 536],
        [935, 600],
        [905, 660],
        [880, 720],
        [830, 720],
        [770, 440],
      ] as V2[],
    },
  ],
};
export const contextAssign = [
  { id: "a_all", material: "plate", name: ["*"] },
  { id: "a_band", material: "lining", name: ["grip_shell:band_*"] },
  { id: "a_sock", material: "socket", name: ["hw_*:socket_*", "hw_*_seat.*"] },
];
export const weave = (id: string, on: any, c = "#2a1813", c2 = "#0e0705") => ({
  id,
  kind: "pattern",
  on,
  colour: c,
  roughness: 0.92,
  pattern: {
    type: "weave",
    scale_mm: 0.7,
    depth_mm: 0.15,
    colour2: c2,
    along: { direction: [0, 1, 0] },
  },
});
export const lookLayers = (bodies: string[], E: any) => [
  {
    id: "edge_wear",
    kind: "fill",
    on: { body: bodies },
    mask: [{ curvature: E.curv ?? [0.6, 1], soft: E.soft ?? 0.1 }],
    colour: "#8d959a",
    roughness: 0.3,
    metallic: 0.85,
    opacity: E.opacity ?? 0.6,
  },
  {
    id: "lines",
    kind: "edges",
    edges: {
      convex: { width_mm: 0.5, strength: E.line ?? 0.25 },
      concave: { width_mm: 0.5, strength: 0.5 },
      by: [
        { material: "rubber", convex: false },
        { material: "lining", convex: false },
      ],
    },
  },
  {
    id: "worn",
    kind: "wear",
    ...(E.wornOn ? { on: { body: E.wornOn } } : {}),
    wear: {
      strength: 0.35,
      scuffs: { width_mm: 1.2, scale_mm: 3 },
      smudges: { scale_mm: 40 },
    },
  },
];
export const contextLayers = [
  weave("w_band", { name: ["grip_shell:band_*"] }),
  ...lookLayers(
    ["grip_shell", "frame", "trigger_housing", "lower", "receiver"],
    {},
  ),
];

// ---------------------------------------------------------------- frames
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
// the handle: Q0 the front edge's foot, a up the front edge, n toward the butt (P2.32's frame)
const Q0: V2 = [842, 668];
const a = unit2([765 - 842, 480 - 668]);
const n: V2 = [-a[1], a[0]];
/** Picture px of a handle point s px up the front edge, t px back from it. */
const hp = (s: number, t: number): V2 => [
  Q0[0] + s * a[0] + t * n[0],
  Q0[1] + s * a[1] + t * n[1],
];
/** Handle frame (s, t) of a picture point. */
export const st = (p: V2): V2 => {
  const d: V2 = [p[0] - Q0[0], p[1] - Q0[1]];
  return [d[0] * a[0] + d[1] * a[1], d[0] * n[0] + d[1] * n[1]];
};

// ---------------------------------------------------------------- the statements, round by round
type GripSpec = {
  /** [s px, depth B mm, half width W mm] */
  /** [s px, depth B mm, half width W mm, the section moved forward of the front edge mm (optional)] */
  stations: ([number, number, number] | [number, number, number, number])[];
  /** the sides' bulge at mid depth, mm */
  swell: number;
  /** the back round's share of the depth taken by the band (0..1 of r) */
  backRound: number;
  /** the rubber panel, a closed line (s px, t px) */
  panel: V2[];
  /** the panel's border step: groove width and depth, mm */
  step: [number, number];
  /** the band: painted from this point of the section to the back */
  bandFrom: string;
  /** the selector window: centre (s, t) px, half sizes (s, t) px, the ring's radius mm */
  selector: { c: V2; h: V2; ring: number; out: number };
  /** the foot: sole from F0 toward F1 (picture px); stations [z px, top px, bottom px, half width mm] */
  foot: {
    F0: V2;
    F1: V2;
    stations: [number, number, number, number][];
    chamfer: number;
    split: V2[];
  };
  /** the toe bar: from, to (picture px), across and thick mm; the toe pin: centre px, radius mm, half length mm */
  bar: { from: V2; to: V2; across: number; thick: number };
  pin: { c: V2; r: number; half: number };
  /** screws: picture px, X of the face they sit on (mm), head radius mm */
  screws: { name: string; c: V2; X: number; r: number }[];
  knurl: number;
  knurlDepth: number;
  /** the band seen from the side, mm from the back (0: painted from side_b) */
  bandW: number;
  /** a valley crease along the band's front rail: angle deg, width mm (0: none) */
  bandStep: [number, number];
  /** bodies taking the worn bright edges */
  wearOn: string[];
  /** the foot sides lean in toward the top by this, mm (a flared shoe) */
  footLean: number;
  /** the foot's two-step top: the raised top's side drops this far (mm) to a ledge out to the full width (0: none) */
  footStep: number;
  /** the foot's ends: front and rear round out this far (mm; 0: flat caps) */
  footRound: [number, number];
  barMaterial: string;
  /** the foot's bevel and ledge edges as soft folds */
  footSoft: boolean;
  edge: any;
  detail: boolean;
};

const base: GripSpec = {
  // P2.32's stations, the back deepened at the bend (my reading: 48 mm at s 80 px)
  stations: [
    [-12, 47, 14.5],
    [20, 47, 14.4],
    [80, 47, 14],
    [154, 39, 13.6],
    [220, 30, 13.5],
    [271, 23.5, 13.5],
    [295, 20, 13.5],
  ],
  swell: 0.8,
  backRound: 1,
  panel: [
    [20, 6],
    [191, 4],
    [223, 35],
    [213, 55],
    [161, 40],
    [115, 76],
    [76, 80],
    [31, 68],
    [18, 16],
  ],
  step: [1.2, 0.6],
  bandFrom: "side_b",
  selector: { c: [152, 63], h: [15, 30], ring: 0.9, out: 0.6 },
  foot: {
    F0: [853, 688],
    F1: [1020, 640],
    // z px along the sole, top px up from the sole line, bottom px, half width mm
    stations: [
      [0, 30, -14, 11],
      [8, 34, -22, 14],
      [30, 39, -22, 16],
      [36, 40, 0, 16.3],
      [88, 46, 0, 17.5],
      [96, 50, 0, 18.5],
      [122, 53, 0, 19],
      [180, 56, 0, 18.5],
      [192, 50, 0, 16],
      [198, 40, 2, 13],
    ],
    chamfer: 3,
    // the rear plate's parting line (picture px)
    split: [
      [955, 598],
      [975, 660],
    ],
  },
  bar: { from: [881, 701], to: [944, 668], across: 13, thick: 2.6 },
  pin: { c: [878, 703], r: 2, half: 11 },
  screws: [
    { name: "screw_back", c: [915, 598], X: 14.8, r: 2.4 },
    { name: "screw_foot", c: [998, 613], X: 19, r: 2.7 },
  ],
  knurl: 1.4,
  knurlDepth: 0.2,
  bandW: 0,
  bandStep: [0, 0],
  wearOn: ["handle", "foot"],
  footLean: 0,
  footStep: 0,
  footRound: [0, 0],
  barMaterial: "metal",
  footSoft: false,
  edge: {},
  detail: false,
};

/** Each round's changes, with the reason (read from the previous round's sheet). */
const ROUNDS: Record<string, Partial<GripSpec>> = {
  r1: {},
  // r2: the overlay of r1's statements on the side picture: the back edge at the top lies 10 to
  // 16 mm behind the stated one (the opening edge, not the band's front); the band reads 11 to 13
  // mm wide from the side, not one back round; the back strap rounder (ob2); the panel step drew a
  // hard white outline (lines on its walls): narrower and shallower, fainter lines; the foot a box
  // with upright sides where the obliques show a shoe whose sides lean in to a broad bevel; its
  // rear end 3 mm too far back; the toe bar 4 mm tall seen from the side.
  r2: {
    stations: [
      [-12, 47, 14.5],
      [20, 47, 14.4],
      [80, 47.5, 14],
      [154, 41.5, 13.6],
      [220, 35, 13.5],
      [271, 32, 13.5],
      [295, 31, 13.5],
    ],
    backRound: 1.35,
    bandW: 12,
    step: [0.9, 0.35],
    edge: { line: 0.12 },
    footLean: 2.5,
    bar: { from: [881, 701], to: [944, 668], across: 13, thick: 3.6 },
    foot: {
      F0: [853, 688],
      F1: [1020, 640],
      stations: [
        [0, 30, -14, 11],
        [8, 34, -22, 14],
        [30, 39, -22, 16],
        [36, 40, 0, 16.3],
        [88, 46, 0, 17.5],
        [96, 50, 0, 18.5],
        [122, 53, 0, 19],
        [174, 56, 0, 18.5],
        [184, 50, 0, 16],
        [189, 40, 2, 13],
      ],
      chamfer: 4,
      split: [
        [955, 598],
        [975, 660],
      ],
    },
  },
  // r3 (r2's sheet): the foot stands out as a wide box in both obliques where the pictures' shoe
  // is about the grip's width plus a lip; the panel's border and the band's middle drew white
  // dashes (the worn-edge fill on every fold of the handle): the worn edges on the foot only; the
  // band a flat paint where the pictures' band sits behind a plate lip: a valley crease along
  // the band's front rail.
  r3: {
    wearOn: ["foot"],
    bandStep: [35, 1.6],
    foot: {
      F0: [853, 688],
      F1: [1020, 640],
      stations: [
        [0, 30, -14, 10.5],
        [8, 34, -22, 13],
        [30, 39, -22, 14.5],
        [36, 40, 0, 15],
        [88, 46, 0, 15.5],
        [96, 50, 0, 16],
        [122, 53, 0, 16.5],
        [174, 56, 0, 16.5],
        [184, 50, 0, 15],
        [189, 40, 2, 12],
      ],
      chamfer: 4,
      split: [
        [955, 598],
        [975, 660],
      ],
    },
  },
  // r4 (r3's sheet): the narrowed foot now hides inside the handle in both obliques, where the
  // pictures' shoe stands out past the grip's sides with a two-step top (a raised top about the
  // grip's width, a ledge out to the full width); the handle's flat lower end showed as an
  // upright box below the toe's top seen from the side: the handle starts at the foot's top.
  r4: {
    stations: [
      [-2, 47, 14.5],
      [20, 47, 14.4],
      [80, 47.5, 14],
      [154, 41.5, 13.6],
      [220, 35, 13.5],
      [271, 32, 13.5],
      [295, 31, 13.5],
    ],
    footLean: 3.5,
    footStep: 2.5,
    screws: [
      { name: "screw_back", c: [915, 598], X: 14.8, r: 2.4 },
      { name: "screw_foot", c: [998, 613], X: 18.1, r: 2.7 },
    ],
  },
  // r5 (r4's sheet): the toe is an upright flat face outlined bright where the pictures' toe is
  // a rounded nose; the rear end the same; the toe bar reads mid grey where all three pictures
  // show it near white; the brass toe pin did not show (shorter than the foot is wide).
  r5: {
    footRound: [3, 2.5],
    barMaterial: "bright",
    pin: { c: [878, 703], r: 2.1, half: 18.8 },
  },
  // r6 (r5's sheet): light square scuffs over the band and panel (the wear layer reaches every
  // body), where the pictures' band and panel are clean; bright lines on every fold of the foot
  // where the pictures light only the top bevel's edges: worn edges narrower; the panel's pebbles
  // read in the pictures at about 2 mm and lighter than the smooth border, the model's knurl is
  // faint: coarser and deeper.
  r6: {
    edge: { line: 0.12, wornOn: ["foot"], curv: [0.75, 1], opacity: 0.5 },
    knurl: 2,
    knurlDepth: 0.35,
  },
  // r7 (r6's sheet): the handle's front runs straight into the foot where the pictures' front
  // curves forward into the toe (a flare over the lowest 15 mm, about 4 mm forward at the foot);
  // the foot still reads as stacked boxes outlined bright where the pictures' shoe has soft
  // bevels lit only along the top: the bevel and ledge soft, the worn edges fainter.
  r7: {
    stations: [
      [-2, 47, 14.5, 4],
      [20, 47, 14.4, 1.5],
      [45, 47.2, 14.2],
      [80, 47.5, 14],
      [154, 41.5, 13.6],
      [220, 35, 13.5],
      [271, 32, 13.5],
      [295, 31, 13.5],
    ],
    footSoft: true,
    edge: { line: 0.12, wornOn: ["foot"], curv: [0.75, 1], opacity: 0.3 },
  },
  // r8 (r7's sheet): the toe bar hangs as a loose slab below and behind the toe in both
  // obliques, where the pictures' bar starts at the brass pin and runs back tight under the
  // sole: the bar raised to the sole line and run 3 mm further back, the pin moved to its front.
  r8: {
    bar: { from: [878, 699], to: [950, 664], across: 13, thick: 3.6 },
    pin: { c: [876, 701], r: 2.1, half: 18.8 },
    foot: {
      F0: [853, 688],
      F1: [1020, 640],
      stations: [
        [0, 30, -14, 12],
        [8, 34, -22, 15.5],
        [30, 39, -22, 17.5],
        [36, 40, 0, 18],
        [88, 46, 0, 18],
        [96, 50, 0, 18],
        [122, 53, 0, 18],
        [174, 56, 0, 17.5],
        [184, 50, 0, 16],
        [189, 40, 2, 13],
      ],
      chamfer: 2.5,
      split: [
        [955, 598],
        [975, 660],
      ],
    },
  },
};

export function statements(round: string) {
  const g: GripSpec = structuredClone(base);
  for (const k of Object.keys(ROUNDS)) {
    Object.assign(g, structuredClone(ROUNDS[k]));
    if (k === round) break;
  }
  Object.assign(g, JSON.parse(process.env.GRIPJ ?? "{}"));
  const assign = [
    { id: "a_all", material: "plate", name: ["*"] },
    { id: "a_rubber", material: "rubber", name: ["*~rubber"] },
    { id: "a_lining", material: "lining", name: ["*~lining"] },
    { id: "a_metal", material: "metal", name: ["*~metal"] },
    { id: "a_brass", material: "brass", name: ["*~brass"] },
    { id: "a_bright", material: "bright", name: ["*~bright"] },
    { id: "a_sock", material: "socket", name: ["*~socket"] },
  ];
  const layers = [
    weave("g_band", { name: ["handle:*~lining"] }),
    {
      id: "g_panel",
      kind: "pattern",
      on: { name: ["handle:*~rubber"] },
      colour: "#1d2022",
      roughness: 0.92,
      pattern: {
        type: "knurl",
        scale_mm: g.knurl,
        depth_mm: g.knurlDepth,
        colour2: "#0b0c0d",
        along: { direction: [0, 1, 0] },
      },
    },
    ...lookLayers(g.wearOn, g.edge),
  ];
  return { ...g, assign, layers };
}

// ---------------------------------------------------------------- build
/** One half section of the handle (x >= 0): rounded front, swelling sides, a full round back. */
const half = (B: number, W: number, g: GripSpec) => {
  const p = (name: string, x: number, y: number, fold?: string) => ({
    name,
    x: x / 1000,
    y: y / 1000,
    ...(fold ? { fold } : {}),
  });
  const f = Math.min(5, B * 0.18);
  const r0 = Math.min(9, B * 0.3) * g.backRound;
  const r = g.bandW > 0 ? Math.min(r0, g.bandW - 2) : r0;
  const band = g.bandW > 0 ? [p("band_f", W - 0.1, -B + g.bandW, "soft")] : [];
  return [
    p("front", 0, 0),
    p("front_r", 0.55 * W, -0.5, "soft"),
    p("front_s", 0.9 * W, -0.45 * f, "soft"),
    p("side_f", W, -f, "soft"),
    p("side_m", W + g.swell, -(f + (B - g.bandW - r)) / 2, "soft"),
    ...band,
    p("side_b", W, -B + r, "soft"),
    p("back_s", 0.86 * W, -B + 0.38 * r, "soft"),
    p("back_r", 0.5 * W, -B + 0.06 * r, "soft"),
    p("back", 0, -B),
  ];
};
/** The side's x (mm) at station s: the station half width plus the swell. */
const sideX = (g: GripSpec, s: number) => {
  const T = g.stations;
  let W = T[0]![2];
  for (let i = 0; i + 1 < T.length; i++)
    if (s >= T[i]![0] && s <= T[i + 1]![0]) {
      const u = (s - T[i]![0]) / (T[i + 1]![0] - T[i]![0]);
      W = T[i]![2] + u * (T[i + 1]![2] - T[i]![2]);
    }
  return W + g.swell;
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
/** Move a body built in its own frame into the weapon's (a point map); the winding kept outward. */
export const placed = (
  m: RM,
  f: (x: number, y: number, z: number) => V3,
): RM => {
  const P = new Float64Array(m.positions.length);
  for (let v = 0; v < P.length; v += 3) {
    const w = f(m.positions[v]!, m.positions[v + 1]!, m.positions[v + 2]!);
    P.set(w, v);
  }
  const out: RM = {
    ...m,
    positions: P,
    hardEdges: m.hardEdges ?? new Uint32Array(),
  };
  if (signedVolume(out) < 0)
    for (let v = 0; v < P.length; v += 3) P[v] = -P[v]!;
  return out;
};
export const concat = (ms: RM[]): RM => {
  const pos: number[] = [],
    tri: number[] = [],
    reg: number[] = [],
    regions: { name: string }[] = [],
    he: number[] = [];
  for (const m of ms) {
    const v0 = pos.length / 3,
      r0 = regions.length;
    for (const p of m.positions) pos.push(p);
    for (const t of m.triangles) tri.push(t + v0);
    for (const r of m.region) reg.push(r + r0);
    for (const h of m.hardEdges ?? []) he.push(h + v0);
    regions.push(...m.regions);
  }
  return {
    positions: new Float64Array(pos),
    triangles: new Uint32Array(tri),
    region: new Uint32Array(reg),
    regions,
    hardEdges: new Uint32Array(he),
  };
};

export async function build(g: ReturnType<typeof statements>) {
  const { buildCraft } = await import(S("soft/craft.ts"));
  const { MeshKernel } = await import(S("kernel/mesh/index.ts"));
  const { createDoc } = await import(S("doc/index.ts"));
  const { refsOf } = await import(S("ref/refset.ts"));
  const k = await MeshKernel.load();
  const refs = refsOf(createDoc({ name: "grip" }).doc);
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
      ...(r.report as string[]).filter((l) => !/^\s*$/.test(l)).slice(0, 12),
    );
    return r.mesh as RM;
  };
  const z = (s: number) => s * mpp;
  const line = (pts: V2[]) => ({
    view: "left",
    points: pts.map(([s, t]) => [z(s), -t * mpp]),
  });

  // the handle, with (detailed) and without (plain) the panel's step
  const handleBody = (withStep: boolean) => ({
    name: "handle",
    kind: "rails",
    spec: {
      rails: [],
      sections: g.stations.map(([s, B, W, off = 0]) => ({
        at: z(s),
        unit: "m",
        points: half(B + off, W, g).map((q) => ({ ...q, y: q.y + off / 1000 })),
      })),
      material: "plate",
      paint: [
        {
          material: "lining",
          from: g.bandW > 0 ? "band_f" : g.bandFrom,
          to: "back",
        },
        { material: "rubber", inside: line(g.panel) },
        {
          material: "socket",
          inside: line(
            rrect(g.selector.c, [g.selector.h[0] - 2, g.selector.h[1] - 2], 6),
          ),
        },
      ],
      ...(withStep
        ? {
            grooves: [
              {
                name: "panel_step",
                line: line(g.panel),
                closed: true,
                width: g.step[0] / 1000,
                depth: g.step[1] / 1000,
                facets: 3,
              },
            ],
          }
        : {}),
      ...(g.bandStep[0] > 0
        ? {
            creases: [
              {
                rail: "band_f",
                valley: true,
                angle: g.bandStep[0],
                width: g.bandStep[1] / 1000,
              },
            ],
          }
        : {}),
      ends: { front: { kind: "flat" }, rear: { kind: "flat" } },
    },
  });
  const toWorldHandle = (x: number, y: number, zz: number) =>
    world(hp(zz / mpp, -y / mpp), -x);
  const handleHigh = placed(craft("handle", [handleBody(true)]), toWorldHandle);
  const handlePlain = g.detail
    ? placed(craft("handle", [handleBody(false)]), toWorldHandle)
    : null;

  // the foot
  const F = g.foot;
  const u = unit2([F.F1[0] - F.F0[0], F.F1[1] - F.F0[1]]);
  const v: V2 = [u[1], -u[0]]; // up in the picture (y down)
  const fp = (zz: number, h: number): V2 => [
    F.F0[0] + zz * u[0] + h * v[0],
    F.F0[1] + zz * u[1] + h * v[1],
  ];
  const c = F.chamfer;
  const footSec = (top: number, bot: number, W: number) => {
    const p = (name: string, x: number, y: number, fold?: string) => ({
      name,
      x: x / 1000,
      y: y / 1000,
      ...(fold ? { fold } : {}),
    });
    const T = top * mpp * 1000,
      Bt = bot * mpp * 1000;
    return [
      p("top", 0, T),
      p("top_e", W - g.footLean - c, T, "soft"),
      p("side_t", W - g.footLean, T - c, g.footSoft ? "soft" : undefined),
      ...(g.footStep > 0
        ? [
            p("ledge_i", W - g.footLean, T - c - g.footStep),
            p(
              "ledge_o",
              W,
              T - c - g.footStep - 0.6,
              g.footSoft ? "soft" : undefined,
            ),
          ]
        : []),
      p("side_b", W, Bt + 1.5),
      p("bot_e", W - 1.5, Bt, "soft"),
      p("bottom", 0, Bt),
    ];
  };
  const footMesh = craft("foot", [
    {
      name: "foot",
      kind: "rails",
      spec: {
        rails: [],
        sections: F.stations.map(([zz, top, bot, W]) => ({
          at: z(zz),
          unit: "m",
          points: footSec(top, bot, W),
        })),
        material: "plate",
        grooves: [
          {
            name: "plate_split",
            line: {
              view: "left",
              points: F.split.map((p) => {
                const d: V2 = [p[0] - F.F0[0], p[1] - F.F0[1]];
                return [
                  z(d[0] * u[0] + d[1] * u[1]),
                  (d[0] * v[0] + d[1] * v[1]) * mpp,
                ];
              }),
            },
            width: 0.0008,
            depth: 0.0006,
            facets: 2,
          },
        ],
        ends: {
          front:
            g.footRound[0] > 0
              ? { kind: "round", length: g.footRound[0] / 1000 }
              : { kind: "flat" },
          rear:
            g.footRound[1] > 0
              ? { kind: "round", length: g.footRound[1] / 1000 }
              : { kind: "flat" },
        },
      },
    },
  ]);
  const foot = placed(footMesh, (x, y, zz) => world(fp(zz / mpp, y / mpp), -x));

  // tubes in the weapon's frame
  const W3 = (p: V2, X: number) => world(p, X / 1000);
  const sel = g.selector;
  const Xs = sideX(g, sel.c[0]) + sel.out;
  const ring = rrect(sel.c, sel.h, 8).map(([s, t]) => W3(hp(s, t), Xs));
  const sw = (t0: number, t1: number) => [
    W3(hp(sel.c[0], t0), Xs - 0.6),
    W3(hp(sel.c[0], t1), Xs - 0.6),
  ];
  const tubes: any[] = [
    {
      name: "sel_ring",
      kind: "tube",
      mirror: true,
      spec: {
        path: ring,
        closed: true,
        radius: sel.ring / 1000,
        facets: 6,
        material: "metal",
      },
    },
    {
      name: "sel_sw_a",
      kind: "tube",
      mirror: true,
      spec: {
        path: sw(sel.c[1] - 16, sel.c[1] - 3),
        radius: 0.0019,
        facets: 8,
        ends: "round",
        material: "metal",
      },
    },
    {
      name: "sel_sw_b",
      kind: "tube",
      mirror: true,
      spec: {
        path: sw(sel.c[1] - 3, sel.c[1] + 9),
        radius: 0.0019,
        facets: 8,
        ends: "round",
      },
    },
    {
      name: "bar",
      kind: "tube",
      spec: {
        path: [W3(g.bar.from, 0), W3(g.bar.to, 0)],
        section: [
          [-g.bar.across / 2000, -g.bar.thick / 2000],
          [g.bar.across / 2000, -g.bar.thick / 2000],
          [g.bar.across / 2000, g.bar.thick / 2000],
          [-g.bar.across / 2000, g.bar.thick / 2000],
        ],
        material: g.barMaterial,
      },
    },
    {
      name: "pin",
      kind: "tube",
      spec: {
        path: [W3(g.pin.c, -g.pin.half), W3(g.pin.c, g.pin.half)],
        radius: g.pin.r / 1000,
        facets: 12,
        material: "brass",
      },
    },
    ...g.screws.flatMap((sc) => [
      {
        name: sc.name,
        kind: "tube",
        mirror: true,
        spec: {
          path: [W3(sc.c, sc.X - 0.6), W3(sc.c, sc.X + 1.2)],
          radius: sc.r / 1000,
          facets: 12,
          material: "metal",
        },
      },
      {
        name: `${sc.name}_sock`,
        kind: "tube",
        mirror: true,
        spec: {
          path: [W3(sc.c, sc.X + 1.0), W3(sc.c, sc.X + 1.25)],
          radius: (sc.r * 0.5) / 1000,
          facets: 6,
          material: "socket",
        },
      },
    ]),
  ];
  const tubeMesh = craft("hw", tubes);
  const mesh = concat([handleHigh, foot, tubeMesh]);
  const plain = handlePlain ? concat([handlePlain, foot, tubeMesh]) : null;
  return { mesh, plain, report };
}

/** A rounded rectangle round c (s, t) with half sizes h and corner radius r (px), as a closed line. */
function rrect(c: V2, h: V2, r: number): V2[] {
  const out: V2[] = [];
  const corners: [number, number, number][] = [
    [h[0] - r, h[1] - r, 0],
    [-(h[0] - r), h[1] - r, 90],
    [-(h[0] - r), -(h[1] - r), 180],
    [h[0] - r, -(h[1] - r), 270],
  ];
  for (const [cs, ct, a0] of corners)
    for (let k = 0; k <= 3; k++) {
      const an = ((a0 + k * 30) * Math.PI) / 180;
      out.push([c[0] + cs + r * Math.cos(an), c[1] + ct + r * Math.sin(an)]);
    }
  return out;
}
