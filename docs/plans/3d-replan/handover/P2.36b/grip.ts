// P2.33g use run (not product code): the compact weapon's grip built alone, for part.ts. P2.33a's
// handle is kept as its round r8 left it (ROUNDS below, unchanged); this package restates the
// FOOT (the shoe the handle flares into) as one hard-surface body from its side outline (`profile`
// with a round border, the slot under the toe cut in the outline), the bar and the pin as their
// own bodies, the parting line and the bolt's recess as baked detail (`panel_line` and `pocket`,
// dropped from the plain build by `plainDoc`), the bolt as the kit's fastener. Its rounds are
// GROUNDS (g1, g2, ...), applied after r8.
//
// P2.33a's description of its bodies (the foot rails body, the bar and pin tubes and the foot screw
// are replaced by the hard foot):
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
  // P2.36b: the bar as polished steel (bright where it faces a light, dark where it faces the floor)
  polished: { colour: "#dfe2e5", roughness: 0.16, metallic: 1 },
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
        // P2.33g: run on under the whole foot (P2.32's shoe pieces stood in the slot and over the
        // bar), its top along the foot's top under the stock's arm
        [946, 536],
        [950, 610],
        [1020, 592],
        [1050, 600],
        [1050, 745],
        [830, 745],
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
  /** P2.33g: the band a padded roll: its front rail in by lip mm under the plate's edge, its side out by puff mm */
  bandLip?: number;
  bandPuff?: number;
  /** P2.33g: the band's pattern (default P2.33a's weave) and the panel's mottle (camo patches, mm) */
  bandKnurl?: [number, number];
  panelMottle?: number;
  panelMottleColours?: string[];
  /** P2.33g: the selector's frame and switch materials, the frame's radius mm */
  selFrame?: { material: string; r: number; a: string; b: string };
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

// ---------------------------------------------------------------- the hard foot (P2.33g)
/** Side picture px points; a point with a third value is an arc's through point for the segment to the next. */
type FP = [number, number] | [number, number, number, number];
export type FootSpec = {
  /** the shoe's side outline, picture px, in order; [x, y, tx, ty] makes the segment ending here an arc through (tx, ty) */
  outline: { p: FP; name?: string }[];
  /** half width across, mm */
  hw: number;
  /** round border: width, drop mm; wider stretches by side name */
  border: {
    width: number;
    drop: number;
    facets: number;
    stretches: { sides: string[]; width: number }[];
  };
  /** the bar: from the pin centre to its rear end (px), thickness and width across mm */
  bar: {
    from: V2;
    to: V2;
    thick: number;
    across: number;
    lift: number;
    ahead?: number;
  };
  /** the rear half's lower step line (px), baked */
  ledge?: V2[];
  /** the bolt heads' material */
  boltMaterial?: string;
  /** the pin: centre px, radius mm, half length mm */
  pin: { c: V2; r: number; half: number };
  /** the bolt on the rear half: centre px, head diameter, head height mm; its recess radius, depth mm */
  bolt: { c: V2; d: number; h: number; recess: number; depth: number };
  /** the parting line between the front and rear halves (px, top to bottom), width and depth mm */
  split: {
    a: V2;
    a2: V2;
    b2: V2;
    b: V2;
    topFace: string;
    botFace: string;
    width: number;
    depth: number;
  };
  /** what the plain build leaves out (baked into the maps) */
  detail: string[];
  /** a finish chamfer on the outer edges, mm (0: none) */
  finish: number;
  /** the bolt heads' outer end faces (left, right) */
  sockFace: [string, string];
  /** P2.36b: the bold restatement (two halves with a real gap, zones, swell); replaces the one-body shoe */
  bold?: BoldSpec;
};

// ---------------------------------------------------------------- P2.36b: the foot restated boldly
/** A border as the profile takes it, mm. */
type BB = {
  profile: "chamfer" | "round";
  width: number;
  drop: number;
  facets?: number;
  stretches?: { sides: string[]; width: number }[];
};
/** A zone (P2.35 `panel` with a region): px points; depth (sunk) or raise mm; edge chamfer [w, d] mm or round mm. */
type BZ = {
  below?: V2[];
  above?: V2[];
  loop?: V2[];
  depth?: number;
  raise?: number;
  chamfer?: [number, number];
  round?: number;
  on?: "left";
};
/** A swell station: at px (side picture x), width mm, centre mm (+ toward the left side). */
type BS = { at: number; width: number; centre?: number };
export type BoldSpec = {
  /** the front half's outline (toe to the parting gap), px, as FootSpec.outline */
  front: { p: FP; name?: string }[];
  /** the rear half's outline (the parting gap to the rear point) */
  rear: { p: FP; name?: string }[];
  /** the core under the parting gap: a loop px, set in from the sides by inset mm */
  core: { loop: V2[]; inset: number };
  /** half width of the front half (mm; the rear half's from its swell) */
  hw: number;
  frontBorder: BB;
  rearBorder: BB;
  frontZones: BZ[];
  rearZones: BZ[];
  frontSwell?: {
    stations: BS[];
    blend: "smooth" | "linear" | "step";
    axis?: "u" | "v";
  };
  rearSwell?: {
    stations: BS[];
    blend: "smooth" | "linear" | "step";
    axis?: "u" | "v";
  };
  /** the bar: its width across and its centre mm (outer face flush with the side it sits on) */
  bar: {
    from: V2;
    to: V2;
    thick: number;
    across: number;
    centre: number;
    ahead: number;
    round: number;
  };
  /** the pin: centre px, radius, outer end and (optional) inner end X mm (default -half) */
  pin: { c: V2; r: number; half: number; inner?: number };
  /** the bolt heads: the X of their inner and outer faces mm (a side; mirrored) */
  bolt: { c: V2; d: number; x0: number; x1: number; sock?: number };
  /** the bar's material */
  barMaterial: string;
  /** the handle's flare onto the deck: a strip loop px, half width mm, chamfer along its edges mm */
  flare?: { loop: V2[]; hw: number; chamfer: number };
};
const circlePx = (c: V2, rMm: number, n = 20): V2[] => {
  const r = rMm / 1000 / mpp;
  return Array.from({ length: n }, (_, k) => {
    const a = (2 * Math.PI * k) / n;
    return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)] as V2;
  });
};
export const boldBase: BoldSpec = {
  front: [
    { p: [857, 667], name: "toe_top" },
    { p: [924, 621], name: "step" },
    { p: [930, 612], name: "top_f" },
    { p: [952.5, 604.5], name: "gap_f" },
    { p: [976, 648], name: "low_r" },
    { p: [950, 664], name: "slot_rear" },
    { p: [942, 655], name: "slot_top" },
    { p: [886, 668], name: "slot_front" },
    { p: [880, 690, 879, 674], name: "front_limb" },
    { p: [887, 700], name: "nose_low" },
    { p: [866, 709, 879, 710], name: "nose_bot" },
    { p: [851, 695], name: "nose" },
    { p: [851, 682], name: "toe" },
  ],
  rear: [
    { p: [958, 602.7], name: "top_r" },
    { p: [1020, 584], name: "rear" },
    { p: [1026, 612, 1035, 594], name: "rear_low" },
    { p: [982, 643.7], name: "gap_r" },
  ],
  core: {
    loop: [
      [946, 612],
      [964, 607],
      [984, 636],
      [968, 642],
    ],
    inset: 2,
  },
  hw: 17.5,
  frontBorder: {
    profile: "chamfer",
    width: 1.4,
    drop: 1.8,
    stretches: [{ sides: ["toe_top", "step", "top_f"], width: 3.4 }],
  },
  rearBorder: {
    profile: "chamfer",
    width: 2,
    drop: 1.8,
    stretches: [{ sides: ["rear_low"], width: 1.2 }],
  },
  frontZones: [
    {
      below: [
        [840, 682],
        [880, 670],
        [935, 639],
        [950, 645],
        [968, 668],
        [990, 700],
      ],
      depth: 1.5,
      chamfer: [1, 1],
    },
  ],
  rearZones: [
    {
      below: [
        [1040, 603.6],
        [1015, 613.7],
        [981, 638.2],
        [970, 646],
      ],
      depth: 1.5,
      chamfer: [0.8, 0.8],
    },
    { loop: circlePx([998, 613], 3.4), depth: 1.5, chamfer: [0.7, 0.7] },
  ],
  rearSwell: {
    stations: [
      { at: 958, width: 35 },
      { at: 1026, width: 31 },
    ],
    blend: "linear",
  },
  bar: {
    from: [879, 700],
    to: [945, 668],
    thick: 4.4,
    across: 12,
    centre: 17.5 - 1.5 - 6,
    ahead: 2.5,
    round: 0.6,
  },
  pin: { c: [879, 700], r: 2.3, half: 16.8 },
  bolt: { c: [998, 613], d: 4.8, x0: 15.8, x1: 17.0 },
  barMaterial: "polished",
};
/** The bold rounds (P2.36b), applied after P2.33g's s2; each with the reason read from the sheet before it. */
const BROUNDS: Record<
  string,
  { bold?: Partial<BoldSpec>; grip?: Partial<GripSpec> }
> = {
  // b1: the foot restated boldly from the reading: two halves with a 1.55 mm parting gap over a core
  // 2 mm in, the front half's lower side (round the slot and the nose) sunk 1.5 mm behind a 1 mm
  // chamfer so the upper band overhangs it, a 3.4 mm chamfer along the top band, the rear half's
  // bottom strip sunk 1.5 mm, the bolt in a 1.5 mm recess with a chamfered rim, the rear half
  // narrowing 35 to 31 mm, a narrow polished bar 12 mm across flush with the sunk side; the handle
  // flares onto the deck (its lowest half width 14.5 to 16 mm).
  b1: {
    grip: {
      stations: [
        [-2, 47, 16, -5],
        [12, 47, 15, -2.5],
        [45, 47.2, 14.2],
        [80, 47.5, 14],
        [154, 41.5, 13.6],
        [220, 35, 13.5],
        [271, 32, 13.5],
        [295, 31, 13.5],
      ],
    },
  },
  // b2 (b1's sheet): the pin's cylinder shows as a long rod under the nose in both obliques (the
  // nose's chamfer cut away the material under it): the pin 2.1 mm round and 1.5 px higher, the
  // nose's border 0.8 mm; no deck shows between the handle and the band's outer edge, where the
  // second oblique shows a ledge about 3 mm wide all round the handle's base: the shoe 38 mm wide
  // (19 a side), the rear half 38 to 33 mm, the handle's base flare 15.5 mm; the bolt is a plain
  // bright disc where all three show a dark hex socket in it: a dark hex 2.4 mm across stuck 0.1 mm
  // on the head; the recess ring reads small: 3.9 mm round (the side picture's ring is 8.4 mm across);
  // the worn-edge layers were lost (they named the old body "foot"): named foot_f and foot_r.
  b2: {
    grip: {
      wearOn: ["handle", "foot_f", "foot_r"],
      stations: [
        [-2, 47, 15.5, -5],
        [12, 47, 14.8, -2.5],
        [45, 47.2, 14.2],
        [80, 47.5, 14],
        [154, 41.5, 13.6],
        [220, 35, 13.5],
        [271, 32, 13.5],
        [295, 31, 13.5],
      ],
    },
    bold: {
      hw: 19,
      frontBorder: {
        profile: "chamfer",
        width: 1.4,
        drop: 1.8,
        stretches: [
          { sides: ["toe_top", "step", "top_f"], width: 3.4 },
          { sides: ["front_limb", "nose_low", "nose_bot", "nose"], width: 0.8 },
        ],
      },
      rearSwell: {
        stations: [
          { at: 958, width: 38 },
          { at: 1026, width: 33 },
        ],
        blend: "linear",
      },
      rearZones: [
        {
          below: [
            [1040, 603.6],
            [1015, 613.7],
            [981, 638.2],
            [970, 646],
          ],
          depth: 1.5,
          chamfer: [0.8, 0.8],
        },
        { loop: circlePx([998, 613], 3.9), depth: 1.5, chamfer: [0.7, 0.7] },
      ],
      bar: {
        from: [879, 700],
        to: [945, 668],
        thick: 4.4,
        across: 12,
        centre: 19 - 1.5 - 6,
        ahead: 2.5,
        round: 0.6,
      },
      pin: { c: [879, 698.5], r: 2.1, half: 18.3 },
      bolt: { c: [998, 613], d: 4.8, x0: 17.3, x1: 18.5, sock: 2.4 },
    },
  },
  // b3 (b2's sheet): the brass rod under the nose is still there in both obliques: it is the pin's
  // far half, bare across the slot where the narrow bar does not hold it (the slot runs through):
  // the pin runs only through the bar and the near cheek (X 5.5 to 18.3 mm); the far side is not
  // seen in any picture (a view from the right would show whether a second bar sits there). The
  // worn layer was still lost (the edge statement named "foot"): renamed. Look: the first oblique's
  // rear plate 39 % darker than the picture under P4.12's dimmed bench (0.55, set for the
  // receiver's plates): 0.75 here; the fit now on the rear half's flat side only.
  b3: {
    bold: {
      pin: { c: [879, 698.5], r: 2.1, half: 18.3, inner: 5.5 },
    },
  },
  // b4 (b3's sheet): in the second oblique the handle's base sweeps out in a broad lit flare onto
  // the deck and a narrow lit ledge runs round it; ours meets the deck straight with no flat
  // between the flare and the band's chamfer: the flare bolder (half width 17 at the base, 15.6 at
  // 12 px, 14.6 at 28 px up) and the shoe 39 mm (19.5 a side; the rear half 39 to 33 mm); the bar,
  // pin and bolts follow the new side.
  b4: {
    grip: {
      stations: [
        [-2, 47, 17, -5],
        [12, 47, 15.6, -2.5],
        [28, 47.1, 14.6, -1],
        [45, 47.2, 14.2],
        [80, 47.5, 14],
        [154, 41.5, 13.6],
        [220, 35, 13.5],
        [271, 32, 13.5],
        [295, 31, 13.5],
      ],
    },
    bold: {
      hw: 19.5,
      rearSwell: {
        stations: [
          { at: 958, width: 39 },
          { at: 1026, width: 33 },
        ],
        blend: "linear",
      },
      bar: {
        from: [879, 700],
        to: [945, 668],
        thick: 4.4,
        across: 12,
        centre: 19.5 - 1.5 - 6,
        ahead: 2.5,
        round: 0.6,
      },
      pin: { c: [879, 698.5], r: 2.1, half: 18.8, inner: 6 },
      bolt: { c: [998, 613], d: 4.8, x0: 17.8, x1: 19.0, sock: 2.4 },
    },
  },
  // b5 (b4's sheet, the second oblique read large): the flare does not show (its widest stations
  // sit inside the foot): the flare carried higher (16.8 at 12 px, 15.6 at 28, 14.7 at 45); the
  // deck's outer edge in the picture is one smooth lit roll from the toe to the step, ours a sharp
  // chamfer with a double line: the front border round (3 facets) at the same sizes.
  // Look: the polished bar's side and the shoe's undersides read red-brown (the dark red floor at
  // 0.6), the picture's are near black: floor 0.3 in the second oblique (look.env from b5).
  b5: {
    grip: {
      stations: [
        [-2, 47, 17.4, -5],
        [12, 47, 16.8, -2.5],
        [28, 47.1, 15.6, -1],
        [45, 47.2, 14.7],
        [80, 47.5, 14],
        [154, 41.5, 13.6],
        [220, 35, 13.5],
        [271, 32, 13.5],
        [295, 31, 13.5],
      ],
    },
    bold: {
      frontBorder: {
        profile: "round",
        facets: 3,
        width: 1.4,
        drop: 1.8,
        stretches: [
          { sides: ["toe_top", "step", "top_f"], width: 3.4 },
          { sides: ["front_limb", "nose_low", "nose_bot", "nose"], width: 0.8 },
        ],
      },
    },
  },
  // b6 (b5's sheets, both obliques read large): the flare still does not show: the handle's
  // stations run square to its own axis, so a wider low station widens it only at the toe while the
  // deck climbs 60 px toward the rear (inside the foot there): the flare is stated as the foot's own
  // body, a strip along the deck from the toe to the gap, 34 mm across with a 3 mm chamfer along its
  // edges (from 17 mm a side at the deck to 14 mm, into the handle), its lower half inside the shoe;
  // a ledge of about 2.5 mm (the round roll) stays outside it. The bar's top reads as a wide white
  // plate where the first oblique shows a thin bright line over a tall dark side: 5 mm across
  // (flush with the sunk side), the pin from X 13 mm.
  b6: {
    bold: {
      flare: {
        loop: [
          [862, 650],
          [924, 607],
          [930, 598],
          [950, 591],
          [950, 616],
          [930, 624],
          [924, 633],
          [862, 676],
        ],
        hw: 17,
        chamfer: 3,
      },
      bar: {
        from: [879, 700],
        to: [945, 668],
        thick: 4.4,
        across: 5,
        centre: 19.5 - 1.5 - 2.5,
        ahead: 2.5,
        round: 0.6,
      },
      pin: { c: [879, 698.5], r: 2.1, half: 18.8, inner: 13 },
    },
  },
  // b7 (b6's sheet): the flare now shows round the handle's base in both obliques, but its rear end
  // stands out above the deck at the parting gap as a spike (side) and a sliver (first oblique),
  // where the handle's back no longer covers it: the strip ends 10 px before the gap, its rear
  // corner kept under the handle.
  b7: {
    bold: {
      flare: {
        loop: [
          [862, 650],
          [924, 607],
          [930, 598],
          [940, 595],
          [940, 620],
          [930, 624],
          [924, 633],
          [862, 676],
        ],
        hw: 17,
        chamfer: 3,
      },
    },
  },
};
const footBase: FootSpec = {
  outline: [
    { p: [857, 667], name: "toe_top" },
    { p: [924, 621], name: "step" },
    { p: [930, 612], name: "top_f" },
    { p: [957, 603], name: "top_r" },
    { p: [1020, 584], name: "rear" },
    { p: [1026, 612, 1035, 594], name: "rear_low" },
    { p: [976, 648], name: "low_r" },
    { p: [950, 664], name: "slot_rear" },
    { p: [942, 655], name: "slot_top" },
    { p: [886, 668], name: "slot_front" },
    { p: [880, 690, 879, 674], name: "front_limb" },
    { p: [887, 700], name: "nose_low" },
    { p: [866, 709, 879, 710], name: "nose_bot" },
    { p: [851, 695], name: "nose" },
    { p: [851, 682], name: "toe" },
  ],
  hw: 17.5,
  border: {
    width: 3,
    drop: 2.6,
    facets: 3,
    stretches: [{ sides: ["rear_low"], width: 1.2 }],
  },
  bar: { from: [878, 701], to: [945, 668], thick: 3.4, across: 14, lift: 0 },
  pin: { c: [878, 702], r: 2.1, half: 18.8 },
  bolt: { c: [998, 613], d: 4.4, h: 0.8, recess: 3.6, depth: 0.8 },
  split: {
    a: [955, 603.7],
    a2: [959.5, 614.5],
    b2: [973, 637],
    b: [979, 645.8],
    topFace: "top_f",
    botFace: "rear_low",
    width: 0.8,
    depth: 0.6,
  },
  detail: ["foot_split_s", "foot_split_t", "foot_split_b", "foot_rec"],
  finish: 0,
  sockFace: ["end_a", "end_b"],
};
/** This package's rounds on the foot (each with the reason read from the previous sheet). */
const GROUNDS: Record<
  string,
  Partial<FootSpec> & { grip?: Partial<GripSpec> }
> = {
  // g1: the shoe as one body from its side outline with a round border, the slot cut in the
  // outline, the bar and pin their own bodies, the parting line and recess baked.
  g1: {},
  // g2 (g1's sheet): the handle's lower front stands out in front of the toe as a box (P2.33a's
  // forward flare reached for its own toe, 4 mm further forward): the handle's front now runs back
  // into the toe's top; the border a smaller round (the shoe read as a pillow, the pictures' edges
  // are tighter with a lit bevel along the top); the bar's bake reached the slot's walls (cage 1 mm).
  g2: {
    grip: {
      stations: [
        [-2, 47, 14.5, -5],
        [20, 47, 14.4, -1.5],
        [45, 47.2, 14.2],
        [80, 47.5, 14],
        [154, 41.5, 13.6],
        [220, 35, 13.5],
        [271, 32, 13.5],
        [295, 31, 13.5],
      ],
    },
    border: {
      width: 2.2,
      drop: 1.9,
      facets: 3,
      stretches: [{ sides: ["rear_low"], width: 1.2 }],
    },
  },
  // g3 (g2's sheet, read close): the bar is there but P2.32's shoe pieces (context) stood over it
  // and in the slot, with slivers under the handle's screw: the context cut runs on under the whole
  // foot (context.cut above); no statement changed.
  g3: {},
  // g4 (g3's sheet): the context cut took the stock arm's lower triangles too (spikes behind the
  // handle): its top follows the foot's top; the pin hangs below the toe in both obliques (its ends
  // past the nose's rounded border): shorter, higher in the nose; the bar reads narrow beside the
  // pictures' wide flat bar (about two thirds of the foot): 20 mm; the bolt's recess did not read:
  // wider and deeper.
  g4: {
    pin: { c: [879, 700], r: 2.1, half: 17.9 },
    bar: { from: [879, 700], to: [945, 668], thick: 3.4, across: 20, lift: 0 },
    bolt: { c: [998, 613], d: 4.6, h: 0.9, recess: 3.8, depth: 1.2 },
  },
  // g5 (g4's sheet): the pin's far end shows below the toe in both obliques, where the pictures'
  // pin runs through the bar's front end: the bar runs 2.5 mm past the pin and is 4.4 mm thick
  // (it holds the pin); the bolt head reads dull grey where the pictures' is the brightest thing
  // on the foot after the bar: the bright material; the top meets the handle at a tight edge where
  // the pictures' top sweeps round: the border over the front half's top 3.5 mm wide.
  g5: {
    bar: {
      from: [879, 700],
      to: [945, 668],
      thick: 4.4,
      across: 20,
      lift: 0,
      ahead: 2.5,
    },
    boltMaterial: "bright",
    border: {
      width: 2.2,
      drop: 1.9,
      facets: 3,
      stretches: [
        { sides: ["rear_low"], width: 1.2 },
        // the front half only: over the rear half it reached the bolt's recess and the parting line
        { sides: ["toe_top", "step"], width: 3.5 },
      ],
    },
  },
  // g6 (g5's sheet): the pin's far end still shows below the toe in the second oblique, and the
  // bar is a narrow block where the second oblique shows its front face as wide as the toe: the bar
  // runs the foot's whole width (33 mm) and the pin with it; the rear half's side is one flat face
  // where the pictures show a lower step along its bottom: a line there (baked, as the parting line).
  g6: {
    bar: {
      from: [879, 700],
      to: [945, 668],
      thick: 4.4,
      across: 33,
      lift: 0,
      ahead: 2.5,
    },
    pin: { c: [879, 700], r: 2.1, half: 17.6 },
    ledge: [
      [1015.1, 613.7],
      [981.1, 638.2],
    ],
    detail: [
      "foot_split_s",
      "foot_split_t",
      "foot_split_b",
      "foot_rec",
      "foot_ledge",
    ],
  },
  // g7 (g6's sheet): the ledge line was refused (it met the recess cut before it): stated first;
  // the pin's brass end sits inside the nose's round border where the first oblique shows it
  // proud at the toe's corner: 18.4 mm a side, 2.3 mm round.
  // The ledge line and the recess cannot both sit on the rear half's flat face (it is 7 mm tall
  // between the border and the recess; three placements were refused, see the note): the line is
  // dropped, the recess 3.5 mm round (the pictures' ring is about 7.3 mm across).
  g7: {
    pin: { c: [879, 700], r: 2.3, half: 18.4 },
    bolt: { c: [998, 613], d: 4.6, h: 0.9, recess: 3.5, depth: 1.2 },
    ledge: undefined,
  },
  // s1, the grip's selector, band and panel (read from the selector and band crops of the three
  // pictures): the selector's frame is a dark raised frame round the window with a lit top edge,
  // not a bright ring: plate, 1.4 mm round; the switch two-tone (bright and dark metal); the band
  // a padded roll whose front edge tucks under the plate's edge: its rail 0.8 mm in, its side
  // 0.8 mm out, a fine dot texture (knurl 0.6 mm); the panel's pebbles are irregular rounded
  // patches: a mottle of 1.8 mm patches under the knurl (no rounded-pebble pattern exists).
  s1: {
    grip: {
      selFrame: {
        material: "plate_light",
        r: 1.4,
        a: "bright",
        b: "metal_dark",
      },
      bandLip: 0.8,
      bandPuff: 0.8,
      bandKnurl: [0.6, 0.2],
      panelMottle: 1.8,
      knurl: 1.6,
      knurlDepth: 0.25,
    },
  },
  // s2 (s1's sheet): the switch reads as a dark sliver in the window where the pictures show two
  // light squares filling most of it: both halves light (bright and metal); the panel's mottle does
  // not read (its patches as dark as the rubber, where the first oblique shows the pebbles lighter
  // than the border): lighter patches, 2.2 mm.
  s2: {
    grip: {
      selFrame: { material: "plate_light", r: 1.4, a: "bright", b: "metal" },
      panelMottle: 2.2,
      panelMottleColours: ["#15171a", "#30353a"],
    },
  },
};

export function statements(round: string) {
  const g: GripSpec = structuredClone(base);
  for (const k of Object.keys(ROUNDS)) {
    Object.assign(g, structuredClone(ROUNDS[k]));
    if (k === round) break;
  }
  const foot: FootSpec = structuredClone(footBase);
  if (round in GROUNDS) {
    for (const k of Object.keys(GROUNDS)) {
      const { grip, ...fr } = structuredClone(GROUNDS[k]!);
      Object.assign(foot, fr);
      if (grip) Object.assign(g, grip);
      if (k === round) break;
    }
  }
  if (round in BROUNDS) {
    for (const k of Object.keys(GROUNDS)) {
      const { grip, ...fr } = structuredClone(GROUNDS[k]!);
      Object.assign(foot, fr);
      if (grip) Object.assign(g, grip);
    }
    const bold: BoldSpec = structuredClone(boldBase);
    for (const k of Object.keys(BROUNDS)) {
      const { grip, bold: b } = structuredClone(BROUNDS[k]!);
      if (b) Object.assign(bold, b);
      if (grip) Object.assign(g, grip);
      if (k === round) break;
    }
    Object.assign(bold, JSON.parse(process.env.BOLDJ ?? "{}"));
    // the wear layer named the old one-body shoe
    if (g.edge?.wornOn)
      g.edge = {
        ...g.edge,
        wornOn: g.edge.wornOn.flatMap((x: string) =>
          x === "foot" ? ["foot_f", "foot_r"] : [x],
        ),
      };
    foot.bold = bold;
    foot.detail = [];
    foot.boltMaterial = "metal";
  }
  Object.assign(g, JSON.parse(process.env.GRIPJ ?? "{}"));
  Object.assign(foot, JSON.parse(process.env.FOOTJ ?? "{}"));
  const assign = [
    { id: "a_all", material: "plate", name: ["*"] },
    { id: "a_rubber", material: "rubber", name: ["*~rubber"] },
    { id: "a_lining", material: "lining", name: ["*~lining"] },
    { id: "a_metal", material: "metal", name: ["*~metal"] },
    { id: "a_sock", material: "socket", name: ["*~socket"] },
    {
      id: "a_fbar",
      material: foot.bold?.barMaterial ?? "bright",
      name: ["bar:*"],
    },
    { id: "a_fpin", material: "brass", name: ["pin:*"] },
    { id: "a_fbolt", material: foot.boltMaterial ?? "metal", name: ["bolt_*"] },
    { id: "a_bsock", material: "socket", name: ["bsock_*"] },
  ];
  const layers = [
    g.bandKnurl
      ? {
          id: "g_band",
          kind: "pattern",
          on: { name: ["handle:*~lining"] },
          colour: "#2a1813",
          roughness: 0.92,
          pattern: {
            type: "knurl",
            scale_mm: g.bandKnurl[0],
            depth_mm: g.bandKnurl[1],
            colour2: "#0e0705",
            along: { direction: [0, 1, 0] },
          },
        }
      : weave("g_band", { name: ["handle:*~lining"] }),
    ...(g.panelMottle
      ? [
          {
            id: "g_mottle",
            kind: "pattern",
            on: { name: ["handle:*~rubber"] },
            colour: "#1a1c1e",
            roughness: 0.9,
            pattern: {
              type: "camo",
              scale_mm: g.panelMottle,
              colours: g.panelMottleColours ?? ["#101112", "#22262a"],
            },
          },
        ]
      : []),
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
  return { ...g, foot, assign, layers };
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
  const band =
    g.bandW > 0
      ? [p("band_f", W - 0.1 - (g.bandLip ?? 0), -B + g.bandW, "soft")]
      : [];
  return [
    p("front", 0, 0),
    p("front_r", 0.55 * W, -0.5, "soft"),
    p("front_s", 0.9 * W, -0.45 * f, "soft"),
    p("side_f", W, -f, "soft"),
    p("side_m", W + g.swell, -(f + (B - g.bandW - r)) / 2, "soft"),
    ...band,
    p("side_b", W + (g.bandPuff ?? 0), -B + r, "soft"),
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

  // the foot: the hard foot (hardFoot below) since P2.33g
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
        radius: (g.selFrame?.r ?? sel.ring) / 1000,
        facets: 6,
        material: g.selFrame?.material ?? "metal",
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
        material: g.selFrame?.a ?? "metal",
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
        ...(g.selFrame ? { material: g.selFrame.b } : {}),
      },
    },
    // P2.33g: the foot's bar, pin and bolt are the hard foot's own bodies
    ...g.screws
      .filter((sc) => sc.name !== "screw_foot")
      .flatMap((sc) => [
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
  const hard = await hardFoot(g.foot, report);
  const mesh = concat([handleHigh, hard.high, tubeMesh]);
  const plain = hard.plain
    ? concat([handlePlain ?? handleHigh, hard.plain, tubeMesh])
    : null;
  return { mesh, plain, report, ops: hard.steps, detail: hard.detail };
}

// ---------------------------------------------------------------- the hard foot's build (P2.33g)
const U = (x: number) => (x - O[0]) * mpp;
const Yp = (y: number) => -(y - O[1]) * mpp;
const px3 = (x: number, y: number, X = 0): V3 => [X, Yp(y), -(x - O[0]) * mpp];
/** The foot's statements (hard document steps) from its spec. */
export function footSteps(f: FootSpec) {
  const steps: {
    id: string;
    kind: string;
    stage: string;
    inputs: string[];
    params: any;
  }[] = [];
  const bodies: string[] = [];
  const head = new Map<string, string>();
  const add = (
    id: string,
    kind: string,
    stage: string,
    inputs: string[],
    params: any,
  ) => steps.push({ id, kind, stage, inputs, params });
  const body = (id: string, kind: string, params: any) => {
    add(id, kind, "form", [], params);
    bodies.push(id);
  };
  const feat = (id: string, kind: string, host: string, params: any) => {
    add(id, kind, "features", [head.get(host) ?? host], params);
    head.set(host, id);
  };
  const hw = f.hw / 1000;
  const o = f.outline;
  const p0 = o[0]!.p;
  body("foot", "profile", {
    outline: {
      start: [U(p0[0]), Yp(p0[1])],
      segments: [...o.slice(1), o[0]!].map((q, k) => ({
        to: [U(q.p[0]), Yp(q.p[1])],
        ...(q.p.length === 4 ? { through: [U(q.p[2]!), Yp(q.p[3]!)] } : {}),
        name: o[k]!.name ?? `s${k}`,
      })),
      close: true,
    },
    plane: "left",
    width: 2 * hw,
    border: {
      width: f.border.width / 1000,
      drop: f.border.drop / 1000,
      profile: "round",
      facets: f.border.facets,
      ...(f.border.stretches.length
        ? {
            stretches: f.border.stretches.map((s) => ({
              sides: s.sides,
              width: s.width / 1000,
            })),
          }
        : {}),
    },
  });
  // the bar: a flat bright plate from the pin back along the slot's floor
  const B = f.bar;
  const d: V2 = [B.to[0] - B.from[0], B.to[1] - B.from[1]];
  const L = Math.hypot(d[0], d[1]);
  const nn: V2 = [-d[1] / L, d[0] / L]; // toward the picture's lower side for a bar running up-right
  const t = (B.thick / 2 / 1000 / mpp) * (nn[1] > 0 ? 1 : -1);
  const lift = (B.lift / 1000 / mpp) * (nn[1] > 0 ? -1 : 1);
  // the bar's front end runs on past the pin by ahead mm (the pin goes through it)
  const a0 = (B.ahead ?? 0) / 1000 / mpp / L;
  const from: V2 = [B.from[0] - d[0] * a0, B.from[1] - d[1] * a0];
  const q = (s: V2, k: number): [number, number] => [
    U(s[0] + nn[0] * (k * t + lift)),
    Yp(s[1] + nn[1] * (k * t + lift)),
  ];
  body("bar", "profile", {
    outline: {
      start: q(from, -1),
      segments: [{ to: q(B.to, -1) }, { to: q(B.to, 1) }, { to: q(from, 1) }],
      close: true,
    },
    plane: "left",
    width: B.across / 1000,
    across: { round: 0.0006 },
  });
  // the pin: a round rod across the toe, its brass ends proud of the toe's sides
  const c = {
    circle: { center: [U(f.pin.c[0]), Yp(f.pin.c[1])], radius: f.pin.r / 1000 },
  };
  body("pin", "body", {
    along: "x",
    stations: [
      { at: -f.pin.half / 1000, name: "a", section: c },
      { at: f.pin.half / 1000, name: "b", section: c },
    ],
  });
  // the bolt on the rear half, both sides: a round head standing a little proud of the side (its
  // own body, bright); its hex socket, its recess and the parting line are baked detail (a pocket
  // on a side face is pressed into both sides)
  const at0 = (x: number, y: number) => [
    { rel: "offset_from", point: px3(x, y), by: [0, 0] },
  ];
  for (const [s, sg] of [
    ["l", 1],
    ["r", -1],
  ] as const) {
    const bc = {
      circle: {
        center: [U(f.bolt.c[0]), Yp(f.bolt.c[1])],
        radius: f.bolt.d / 2000,
      },
    };
    const x0 = sg * (hw - 0.001),
      x1 = sg * (hw + f.bolt.h / 1000);
    body(`bolt_${s}`, "body", {
      along: "x",
      stations: [
        { at: Math.min(x0, x1), name: "a", section: bc },
        { at: Math.max(x0, x1), name: "b", section: bc },
      ],
    });
    if (f.detail.includes(`bolt_sock_${s}`))
      feat(`bolt_sock_${s}`, "pocket", `bolt_${s}`, {
        face: `bolt_${s}:${f.sockFace[s === "l" ? 0 : 1]}`,
        outline: { polygon: 6, size: (f.bolt.d * 0.45) / 1000 },
        at: at0(f.bolt.c[0], f.bolt.c[1]),
        depth: 0.0006,
        allow_overlap: true,
      });
  }
  // the rear half's lower step (before the recess: its line passes under it): a line along its bottom (both sides)
  if (f.ledge)
    feat("foot_ledge", "panel_line", "foot", {
      on: ["foot:side_left"],
      points: f.ledge.map((p) => px3(p[0], p[1], hw)),
      width: f.split.width / 1000,
      depth: f.split.depth / 1000,
    });
  feat("foot_rec", "pocket", "foot", {
    face: "foot:side_left",
    outline: { circle: (2 * f.bolt.recess) / 1000 },
    at: at0(f.bolt.c[0], f.bolt.c[1]),
    depth: f.bolt.depth / 1000,
    allow_overlap: true,
  });
  // the parting line: down the flat side (both sides), then across the top and the bottom walls
  feat("foot_split_s", "panel_line", "foot", {
    on: ["foot:side_left"],
    points: [
      px3(f.split.a2[0], f.split.a2[1], hw),
      px3(f.split.b2[0], f.split.b2[1], hw),
    ],
    width: f.split.width / 1000,
    depth: f.split.depth / 1000,
  });
  for (const [k, p, faceName] of [
    ["t", f.split.a, f.split.topFace],
    ["b", f.split.b, f.split.botFace],
  ] as const) {
    const Xi = hw - f.border.width / 1000 - 0.001;
    feat(`foot_split_${k}`, "panel_line", "foot", {
      on: [`foot:${faceName}`],
      points: [px3(p[0], p[1], Xi), px3(p[0], p[1], -Xi)],
      width: f.split.width / 1000,
      depth: f.split.depth / 1000,
    });
  }
  add(
    "foot_all",
    "union",
    "features",
    bodies.map((b) => head.get(b) ?? b),
    {},
  );
  if (f.finish > 0)
    add("foot_fin", "finish", "finish", ["foot_all"], {
      clamp: true,
      rules: [{ chamfer: f.finish / 1000, edges: "outer" }],
    });
  return steps;
}

/** P2.36b: the bold foot's statements: two profile halves over a core, zones, swell, bar, pin, bolts. */
export function boldSteps(B: BoldSpec) {
  const steps: {
    id: string;
    kind: string;
    stage: string;
    inputs: string[];
    params: any;
  }[] = [];
  const bodies: string[] = [];
  const body = (id: string, kind: string, params: any) => {
    steps.push({ id, kind, stage: "form", inputs: [], params });
    bodies.push(id);
  };
  const uv = (p: V2): [number, number] => [U(p[0]), Yp(p[1])];
  const outline = (o: { p: FP; name?: string }[]) => ({
    start: uv([o[0]!.p[0], o[0]!.p[1]]),
    segments: [...o.slice(1), o[0]!].map((q, k) => ({
      to: uv([q.p[0], q.p[1]]),
      ...(q.p.length === 4 ? { through: uv([q.p[2]!, q.p[3]!]) } : {}),
      name: o[k]!.name ?? `s${k}`,
    })),
    close: true,
  });
  const border = (b: BB) => ({
    width: b.width / 1000,
    drop: b.drop / 1000,
    profile: b.profile,
    ...(b.facets ? { facets: b.facets } : {}),
    ...(b.stretches?.length
      ? {
          stretches: b.stretches.map((s) => ({
            sides: s.sides,
            width: s.width / 1000,
          })),
        }
      : {}),
  });
  const zone = (z: BZ) => ({
    region: z.loop
      ? {
          start: uv(z.loop[0]!),
          segments: z.loop.slice(1).map((p) => ({ to: uv(p) })),
          close: true,
        }
      : z.below
        ? { below: z.below.map(uv) }
        : { above: z.above!.map(uv) },
    ...(z.depth ? { depth: z.depth / 1000 } : {}),
    ...(z.raise ? { raise: z.raise / 1000 } : {}),
    ...(z.chamfer
      ? { edge: { chamfer: [z.chamfer[0] / 1000, z.chamfer[1] / 1000] } }
      : z.round
        ? { edge: { round: z.round / 1000 } }
        : {}),
    ...(z.on ? { on: z.on } : {}),
  });
  const swell = (s: NonNullable<BoldSpec["rearSwell"]>) => ({
    stations: s.stations.map((x) => ({
      at: s.axis === "v" ? Yp(x.at) : U(x.at),
      width: x.width / 1000,
      ...(x.centre !== undefined ? { centre: x.centre / 1000 } : {}),
    })),
    blend: s.blend,
    ...(s.axis ? { axis: s.axis } : {}),
  });
  const hw = B.hw / 1000;
  body("foot_f", "profile", {
    outline: outline(B.front),
    plane: "left",
    width: 2 * hw,
    border: border(B.frontBorder),
    ...(B.frontZones.length ? { panel: B.frontZones.map(zone) } : {}),
    ...(B.frontSwell ? { swell: swell(B.frontSwell) } : {}),
  });
  const rw = B.rearSwell
    ? Math.max(...B.rearSwell.stations.map((s) => s.width)) / 1000
    : 2 * hw;
  body("foot_r", "profile", {
    outline: outline(B.rear),
    plane: "left",
    width: rw,
    border: border(B.rearBorder),
    ...(B.rearZones.length ? { panel: B.rearZones.map(zone) } : {}),
    ...(B.rearSwell ? { swell: swell(B.rearSwell) } : {}),
  });
  body("foot_c", "profile", {
    outline: {
      start: uv(B.core.loop[0]!),
      segments: B.core.loop.slice(1).map((p) => ({ to: uv(p) })),
      close: true,
    },
    plane: "left",
    width: 2 * hw - (2 * B.core.inset) / 1000,
  });
  if (B.flare)
    body("foot_flare", "profile", {
      outline: {
        start: uv(B.flare.loop[0]!),
        segments: B.flare.loop.slice(1).map((p) => ({ to: uv(p) })),
        close: true,
      },
      plane: "left",
      width: (2 * B.flare.hw) / 1000,
      across: { chamfer: B.flare.chamfer / 1000 },
    });
  // the bar: a narrow polished block from the pin back along the slot's floor, off centre
  const b = B.bar;
  const d: V2 = [b.to[0] - b.from[0], b.to[1] - b.from[1]];
  const L = Math.hypot(d[0], d[1]);
  const nn: V2 = [-d[1] / L, d[0] / L];
  const t = (b.thick / 2 / 1000 / mpp) * (nn[1] > 0 ? 1 : -1);
  const a0 = b.ahead / 1000 / mpp / L;
  const from: V2 = [b.from[0] - d[0] * a0, b.from[1] - d[1] * a0];
  const q = (s: V2, k: number): [number, number] => [
    U(s[0] + nn[0] * k * t),
    Yp(s[1] + nn[1] * k * t),
  ];
  body("bar", "profile", {
    outline: {
      start: q(from, -1),
      segments: [{ to: q(b.to, -1) }, { to: q(b.to, 1) }, { to: q(from, 1) }],
      close: true,
    },
    plane: "left",
    width: b.across / 1000,
    centre: b.centre / 1000,
    across: { round: b.round / 1000 },
  });
  const c = {
    circle: { center: uv(B.pin.c), radius: B.pin.r / 1000 },
  };
  body("pin", "body", {
    along: "x",
    stations: [
      { at: (B.pin.inner ?? -B.pin.half) / 1000, name: "a", section: c },
      { at: B.pin.half / 1000, name: "b", section: c },
    ],
  });
  for (const [s, sg] of [
    ["l", 1],
    ["r", -1],
  ] as const) {
    const bc = { circle: { center: uv(B.bolt.c), radius: B.bolt.d / 2000 } };
    const x0 = (sg * B.bolt.x0) / 1000,
      x1 = (sg * B.bolt.x1) / 1000;
    body(`bolt_${s}`, "body", {
      along: "x",
      stations: [
        { at: Math.min(x0, x1), name: "a", section: bc },
        { at: Math.max(x0, x1), name: "b", section: bc },
      ],
    });
    // the hex socket: a dark hex 0.1 mm proud of the head's end (a pocket on the end face lands on
    // the wrong side, P2.33g stop 1)
    if (B.bolt.sock) {
      const hx = circlePx(B.bolt.c, B.bolt.sock / 2 / Math.cos(Math.PI / 6), 6);
      body(`bsock_${s}`, "profile", {
        outline: {
          start: uv(hx[0]!),
          segments: hx.slice(1).map((p) => ({ to: uv(p) })),
          close: true,
        },
        plane: "left",
        width: 0.0002,
        centre: (sg * (B.bolt.x1 + 0.0)) / 1000,
      });
    }
  }
  steps.push({
    id: "foot_all",
    kind: "union",
    stage: "features",
    inputs: bodies,
    params: {},
  });
  return steps;
}

let hardCache: any = null;
async function hardFoot(f: FootSpec, report: string[]) {
  const fs = await import("node:fs");
  const { loadCad } = await import(S("backends/cad.ts"));
  const { addOps, createDoc } = await import(S("doc/index.ts"));
  const { HardBuilder, buildReply } = await import(S("hard/build.ts"));
  const { Part } = await import(S("kernel/exact/part.ts"));
  const { partMesh } = await import(S("place/index.ts"));
  const { plainDoc } = await import(S("surface/detail-doc.ts"));
  const { meshBodies, bodyOfOps } = await import(S("hard/mesh-bodies.ts"));
  if (!hardCache) {
    const cad = await loadCad();
    const env = process.env;
    const tdoc = JSON.parse(fs.readFileSync(env.TDOC!, "utf8"));
    hardCache = {
      cad,
      b: new HardBuilder(cad, {
        refs: tdoc,
        origin_px: O,
        ...(env.DISK ? { disk: env.DISK } : {}),
      }),
    };
  }
  const { cad, b } = hardCache;
  const steps = f.bold ? boldSteps(f.bold) : footSteps(f);
  const doc = addOps(
    createDoc({ name: "foot", solids: [{ name: "w", kind: "exact" }] }).doc,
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
  const run = async (d: any, label: string): Promise<RM | null> => {
    const t = performance.now();
    const r = await b.build(d, {});
    report.push(
      `hard ${label}: ${r.ran.length} ran of ${d.ops.length}, ${Math.round(performance.now() - t)} ms`,
    );
    for (const l of buildReply(r)) report.push(`  ${l}`);
    const last = r.results.get(r.last!);
    if (!(last instanceof Part)) return null;
    // P2.36b: MESHB (JSON, meshBodies rules) meshes per body; without it the build's one setting
    const tol = Number(process.env.MESH_TOL ?? 0.0002);
    let m: any;
    if (process.env.MESHB) {
      const r = meshBodies(
        cad,
        last,
        { tolerance: tol, angle: 0.3, bodies: JSON.parse(process.env.MESHB) },
        bodyOfOps(d.ops),
      );
      for (const l of r.lines) report.push(`  ${l}`);
      m = r.mesh;
    } else m = partMesh(cad, last, tol);
    return {
      positions: Float64Array.from(m.positions),
      triangles: Uint32Array.from(m.triangles),
      region: Uint32Array.from(m.region),
      regions: m.regions.map((x: any) => ({ name: x.name })),
      hardEdges: Uint32Array.from(m.hardEdges ?? []),
    };
  };
  const high = await run(doc, "detailed");
  if (!high) throw new Error("the hard foot did not build (see the report)");
  const ids = new Set(steps.map((s) => s.id));
  const feats = f.detail.filter((x) => ids.has(x.split(".")[0]!));
  let plain: RM | null = null;
  if (feats.length) {
    const p = plainDoc(doc, feats);
    report.push(p.text);
    plain = await run(p.doc, "plain");
  }
  return { high, plain, steps, detail: feats };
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
