// P2.24: the compact weapon's differences against its pictures. ITEMS=1,4,3,2,6 turns on the
// corrections of those items (see handover/P2.24.md); the stated outlines they name (pad_shell_c,
// pad_band_c, guard_opening3, shroud_b, top_strip_b) are added to the tracing state by
// P2.24/outlines.ts. ITEMS=8 holds foregrip statements written before item 8 was dropped (not built).
// P2.22: the P2.21 build with the work-rounds for the through frames, the far rings and the
// padded rim removed by OLD_FG_HOLE=1 (frames mirrored and through, the rims both sides);
// FINISH=later builds the draft without the finish; the reply prints the solid's volume and faces.
// P2.21: the compact weapon's build (the P2.14 statements with the P2.21 repairs) through the
// HardBuilder: ONLY=a,b / UPTO=id partial builds, DISK=<dir> disk cache, MODE=check|both, FACES=ids.
// The tracing state is private: its path is the first argument. The widths and sections the run
// used are in run.env (source it first). OLD_PAD, OLD_FG_HOLE, OLD_FG_PLATE, OLD_FG_BAND bring back
// the statements as they were before this package.
// Run: node docs/plans/3d-replan/handover/P2.21/build.ts <tracing doc> <out> 5
// Phase 2 gate, third run (P2.7c): the compact weapon, region by region. Based on the P2.12
// private proof script. The tracing state is private and stays outside the repository: its
// document path is the first argument.
//
// Run: node docs/plans/3d-replan/handover/P2.7c/build.ts <tracing doc .asset.json> <out> <pass 1..5> [nofinish|finish]
// Writes <out>/weapon.json (kernel mesh JSON) and <out>/recipe.json; prints one line per step.
// Picture points ("px") are the side view's pixels, turned into metres with the tracing
// state's scale and the world origin at pixel (778, 260).
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../../../src/core3d/doc/index.ts";
import {
  HardBuilder,
  buildReply,
} from "../../../../../src/core3d/hard/build.ts";
import type { HardValue } from "../../../../../src/core3d/hard/evaluator.ts";
import { featureReply } from "../../../../../src/core3d/hard/features.ts";
import {
  finishDetails,
  fineLines,
  finishLine,
  finishReport,
} from "../../../../../src/core3d/hard/finish.ts";
import { formLine } from "../../../../../src/core3d/hard/forms.ts";
import { faceList, refLines } from "../../../../../src/core3d/hard/refs.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";

const [docPath, out = "evidence/P2.7b/run", passArg = "4", flag] =
  process.argv.slice(2);
if (!docPath) {
  console.log("usage: build.ts <tracing doc> <out> <pass 1..5> [nofinish]");
  process.exit(2);
}
const PASS = Number(passArg);
const RIM = Number(process.env.RIM ?? 0.0036);
/** SKIP=a,b leaves pass-4 groups out (ribs, bodies, fast, cable, teeth, plates, trigger): to find a finish fault. */
const SKIP = new Set((process.env.SKIP ?? "").split(","));
/** P2.24: ITEMS=1,8,4 turns on the corrections of those items of the brief (1 is on by default). */
const ITEMS = new Set((process.env.ITEMS ?? "1").split(","));
const ORIGIN: [number, number] = [778, 260];
const tdoc = JSON.parse(fs.readFileSync(docPath, "utf8"));
const mpp: number = tdoc.references.pictures[0].scale.metres_per_px;
const traced = new Set<string>(
  tdoc.references.outlines.map((o: { name: string }) => o.name),
);
const has = (n: string) => {
  if (!traced.has(n)) console.log(`skip: no traced outline "${n}"`);
  return traced.has(n);
};
/** Picture pixel to world: [X, Y, Z] with X across (given), Y up, Z toward the muzzle. */
const px = (x: number, y: number, X = 0): [number, number, number] => [
  X,
  -(y - ORIGIN[1]) * mpp,
  -(x - ORIGIN[0]) * mpp,
];
const Y = (y: number) => -(y - ORIGIN[1]) * mpp;
const Z = (x: number) => -(x - ORIGIN[0]) * mpp;
/** Position along a left-view outline's u (u runs toward the butt). */
const U = (x: number) => (x - ORIGIN[0]) * mpp;
const L = (p: number) => p * mpp;

type Step = {
  id: string;
  kind: string;
  stage: Stage;
  inputs: string[];
  params: unknown;
};
const steps: Step[] = [];
const add = (
  id: string,
  kind: string,
  stage: Stage,
  inputs: string[],
  params: unknown,
) => steps.push({ id, kind, stage, inputs, params });
const head = new Map<string, string>();
const part = (n: string) => head.get(n) ?? n;
/** A feature step on a part; the part's head moves to it. */
const feat = (id: string, kind: string, host: string, params: unknown) => {
  add(id, kind, "features", [part(host)], params);
  head.set(host, id);
};
/** The picture pixel at the centre of a traced outline's bounds. */
const refCentre = (n: string): [number, number] => {
  const o = tdoc.references.outlines.find(
    (q: { name: string }) => q.name === n,
  );
  const [bx, by, bw, bh] = o.bounds_px as number[];
  return [bx + bw / 2, by + bh / 2];
};
const at = (x: number, y: number) => [
  { rel: "offset_from", point: px(x, y), by: [0, 0] },
];

// ---------- pass 1: bodies at their own widths, with their cross-sections ----------

// the lettered housing: vertical sides up to the panel break, a wide bevel to a narrower top
// P2.7d: HS='[half width low, half width top, y of shoulder low (px), y of shoulder top (px)]'
const [hw, ht, hy0, hy1] = JSON.parse(
  process.env.HS ?? "[0.02, 0.011, 95, 30]",
);
const housingSection = {
  start: [-hw, Y(240)],
  segments: [
    { to: [hw, Y(240)] },
    { to: [hw, Y(hy0)] },
    { to: [ht, Y(hy1)] },
    { to: [ht, Y(-5)] },
    { to: [-ht, Y(-5)] },
    { to: [-ht, Y(hy1)] },
    { to: [-hw, Y(hy0)] },
  ],
  close: true,
};
const HOUSING = has("housing2") ? "housing2" : "housing";
// [id, outline ref, width, across, extra]
const BODIES: [string, string, number, unknown, object?][] = [
  ["receiver", "receiver", 0.03, { chamfer: 0.0015 }],
  ["housing", HOUSING, 0.04, { section: housingSection }],
  ["shroud", "shroud", 0.034, { chamfer: 0.004 }],
  ["cheek", "cheek", 0.034, { round: 0.005 }],
  ["muzzle", "muzzle", 0.026, { chamfer: 0.002 }],
  ["front_plate", "front_plate", 0.03, { chamfer: 0.002 }],
  ["fore_tube", "fore_tube", 0.03, { round: 0.008 }],
  // P2.13 second view: near side at 14.2 mm
  [
    "lower",
    "lower",
    Number(process.env.LOWER_W ?? 0.0284),
    { chamfer: 0.0015 },
  ],
  ["trigger_housing", "trigger_housing", 0.028, { chamfer: 0.0015 }],
  ["foregrip", "foregrip", 0.022, { round: 0.004 }],
  [
    "frame",
    process.env.OLD_FRAME ? "frame" : "stock_frame",
    // P2.13 second view: near side at 8.8 mm
    Number(process.env.FRAME_W ?? 0.0176),
    { round: 0.0035 },
    {
      // P2.7c: the grip is its own shell and the rear upright its own wider block, so the frame
      // is one width: features on a swelled side are checked against one piece of it (refused)
      ...(process.env.FRAME_SWELL
        ? {
            swell: [
              { at: U(800), width: 0.016 },
              { at: U(945), width: 0.016 },
              { at: U(1010), width: 0.018 },
              { at: U(1320), width: 0.018 },
              { at: U(1365), width: 0.026 },
              { at: U(1455), width: 0.026 },
            ],
          }
        : {}),
      ...(PASS >= 2 && has("stock_opening")
        ? { holes: [{ ref: "stock_opening" }] }
        : {}),
    },
  ],
  ["pad_bracket", "pad_bracket", 0.03, { chamfer: 0.001 }],
  // P2.24 item 1: the pad as the pictures show it, a crescent: the shell (straight front, rounded
  // top-front corner, rear concave by 8.5 mm over its 89 mm height, toe notched) and the rubber
  // band behind it (3 mm proud of the shell's rear, inset 3 mm from each side face). Both are
  // outlines stated by picture points in the tracing state (P2.24/outlines.ts).
  ...(process.env.OLD_PAD_OUTLINE
    ? [["butt_pad", "butt_pad", 0.04, { round: 0.008 }]]
    : [
        // round 0.008 was refused (every half down to 0.5 mm) on the first outline's 1 mm sides
        [
          "butt_pad",
          process.env.PAD_SHELL ?? "pad_shell_c",
          0.04,
          { round: Number(process.env.PAD_ROUND ?? 0.004) },
        ],
        [
          "pad_band",
          process.env.PAD_BAND ?? "pad_band_c",
          Number(process.env.PAD_BAND_W ?? 0.04),
          { round: 0.003 },
        ],
      ]),
  // P2.7c rear grip: a swelled shell over the frame, rounded front strap; the foot plate under it
  [
    "grip_shell",
    "grip_shell",
    0.032,
    { round: Number(process.env.GRIP_ROUND ?? 0.007) },
    process.env.NO_GRIP_SWELL
      ? {}
      : {
          swell: [
            // P2.7d: GS='[w775, w835, w905, w962]'
            ...JSON.parse(process.env.GS ?? "[0.029, 0.033, 0.032, 0.026]").map(
              (w: number, k: number) => ({
                at: U([775, 835, 905, 962][k]!),
                width: w,
              }),
            ),
          ],
        },
  ],
  ["grip_foot", "grip_foot", 0.03, { chamfer: 0.002 }],
  ["notch_block", "notch_block", 0.03, { chamfer: 0.0005 }],
  ["top_strip", "top_strip", 0.012, { chamfer: 0.002 }],
  ["front_block", "front_block", 0.03, { chamfer: 0.001 }],
  ["fg_bracket_front", "fg_bracket_front", 0.034, "flat"],
  ["fg_bracket_rear", "fg_bracket_rear", 0.034, "flat"],
];
if (PASS < 2) {
  // pass 1 only: the round parts as slabs from their outlines, so the block-out is complete
  BODIES.push(["coil", "coil", 0.0336, { round: 0.008 }]);
  BODIES.push(["strut_link_1", "strut_link_1", 0.008, "flat"]);
  BODIES.push(["strut_link_2", "strut_link_2", 0.008, "flat"]);
}
// P2.7d: iteration overrides, W='{"id":width}', A='{"id":across}' (JSON)
const WO = JSON.parse(process.env.W ?? "{}");
const AO = JSON.parse(process.env.A ?? "{}");
for (const b of BODIES) {
  if (WO[b[0]] !== undefined) b[2] = WO[b[0]];
  if (AO[b[0]] !== undefined) b[3] = AO[b[0]];
  // P2.24 item 6 (ITEMS has 6): the pictures show the fore tube as a box section with chamfered
  // long edges and a flat front end; the round of 8 mm across made it a round cap
  // P2.24 item 2 (ITEMS has 2): the rail's top at side picture y 104.5 behind x 877 and 109 in
  // front of it (traced: 110 to 112 all along), its pointed rear end out to x 1183 (traced 1169),
  // and the sight block's top at y 95 (traced 98): stated outlines by picture points
  if (b[0] === "shroud" && ITEMS.has("2")) b[1] = "shroud_b";
  if (b[0] === "top_strip" && ITEMS.has("2")) b[1] = "top_strip_b";
  if (b[0] === "fore_tube" && ITEMS.has("6"))
    b[3] = { chamfer: Number(process.env.TUBE_CHAMFER ?? 0.003) };
}
for (const [id, ref, width, across, extra] of BODIES)
  add(id, "profile", "form", [], {
    outline: {
      ref,
      ...(id === "frame" && process.env.CLEAN
        ? { clean: Number(process.env.CLEAN) }
        : {}),
    },
    width,
    across,
    ...(extra ?? {}),
  });
// the fuse box: near side only
add("fuse_box", "profile", "form", [], {
  outline: { ref: "fuse_box" },
  width: 0.01,
  centre: 0.016,
  across: { chamfer: 0.0015 },
});
/** A rectangle in the left plane from picture corners (x0, y0) to (x1, y1). */
const rectLeft = (x0: number, y0: number, x1: number, y1: number) => ({
  start: [U(x0), Y(y0)],
  segments: [
    { to: [U(x1), Y(y0)] },
    { to: [U(x1), Y(y1)] },
    { to: [U(x0), Y(y1)] },
  ],
  close: true,
});
// P2.7c: the lower band goes on behind the trigger housing to the fuse box (seam at its front)
// the rear upright of the stock: wider than the strut
add("upright", "profile", "form", [], {
  outline: rectLeft(1326, 283, 1425, 516),
  plane: "left",
  width: Number(process.env.UPR_W ?? 0.026),
  across: { round: 0.004 },
});
add("band_rear", "profile", "form", [], {
  outline: rectLeft(801, 300, 1040, 346),
  plane: "left",
  width: 0.03,
  across: { chamfer: 0.0015 },
});
const ALL = [...BODIES.map(([n]) => n), "fuse_box", "band_rear", "upright"];

// ---------- pass 2: round parts (bodies along an axis) ----------

/** A round rod along Z between two picture x, at picture y, radius r, centred X. */
const rodZ = (
  id: string,
  x0: number,
  x1: number,
  y: number,
  r: number,
  X = 0,
  r1 = r,
) => {
  // r at x0, r1 at x1
  const c0 = { circle: { center: [X, Y(y)], radius: r } };
  const c1 = { circle: { center: [X, Y(y)], radius: r1 } };
  const lo = Z(x0) < Z(x1);
  add(id, "body", "form", [], {
    along: "z",
    stations: [
      { at: Math.min(Z(x0), Z(x1)), name: "a", section: lo ? c0 : c1 },
      { at: Math.max(Z(x0), Z(x1)), name: "b", section: lo ? c1 : c0 },
    ],
  });
  ALL.push(id);
};
// the barrel from the muzzle block to the coil (not traced): every pass
rodZ("barrel", 140, 166, 252, 0.009);
if (PASS >= 2) {
  // coil ring (traced height 103 px) and the drum behind it, the barrel to the muzzle
  rodZ("coil", 165, 196, 253, 0.0168);
  rodZ("drum", 194, 276, 255, 0.0142);
  // the round parts seen through the windows of the core and the cheek
  rodZ("mag", 470, 672, 253, 0.0095);
  // a taper (0.0098 to 0.0072) is refused by teeth ("the face is not round"): straight
  rodZ("tube", 276, 428, 258, 0.0088);
  rodZ("cyl", 1188, 1348, 233, 0.0072);
  // knurled ends of the cheek rod: short wider rings
  rodZ("cyl_end_1", 1185, 1206, 233, 0.0082);
  rodZ("cyl_end_2", 1328, 1349, 233, 0.0082);
  // the two rods from the stock upright to the pad bracket
  rodZ("strut_1", 1400, 1452, 326, 0.004);
  rodZ("strut_2", 1400, 1452, 425, 0.004);
  // the hinge pin behind the housing, upright
  {
    // P2.7c: along y the section's y runs along -Z; a pin on each side face with two caps
    for (const [k, X] of [0.0172, -0.0172].entries())
      for (const [n, y0, y1, r] of [
        ["hinge", 186, 125, 0.0034],
        ["hcap_a", 133, 124, 0.0042],
        ["hcap_b", 188, 179, 0.0042],
      ] as const) {
        const c = { circle: { center: [X, -Z(632)], radius: r } };
        add(`${n}_${k}`, "body", "form", [], {
          along: "y",
          stations: [
            { at: Y(y0), name: "a", section: c },
            { at: Y(y1), name: "b", section: c },
          ],
        });
        ALL.push(`${n}_${k}`);
      }
  }
  // three bent pipes from the front block over into the housing, near side
  const pipes: [number, number][] = [
    [116, 168],
    [125, 178],
    [134, 188],
  ];
  pipes.forEach(([xv, yh], k) => {
    add(`pipe_${k + 1}`, "bar", "form", [], {
      section: { circle: { center: [0, 0], radius: 0.0017 } },
      path: {
        points: [px(xv, 222, 0.0155), px(xv, yh, 0.0155), px(262, yh, 0.0155)],
        radius: 0.006,
      },
    });
    ALL.push(`pipe_${k + 1}`);
  });
}

// ---------- pass 2: frames with openings; pass 3: features ----------

if (PASS >= 2) {
  // P2.21: the framed "through" mirrored to the far side (symmetry "x", the default) leaves a
  // 0.1 mm skin across the hole at the far rim: the far rim is a plate (x -0.0182 m) and the cut
  // stops at x -0.0181 m, all reported as built. The flat pictures show the floor through the
  // hole. So: the frame on the near side only (symmetry "none"), and the far rim as a raised ring.
  // (An opening by the same outline after it is refused: "does not touch part" for the 0.1 mm
  // skin; a second framed from the far side is refused: its centre lies in the hole.)
  feat("fg_hole", "framed", "foregrip", {
    outline: { ref: "foregrip_hole" },
    rim: { width: 0.003, height: 0.0012, depth: 0.0008 },
    depth: process.env.FG_HOLE_DEPTH
      ? Number(process.env.FG_HOLE_DEPTH)
      : "through",
    ...(process.env.OLD_FG_HOLE
      ? {}
      : { symmetry: "none", face: "foregrip:side_left" }),
  });
  if (!process.env.OLD_FG_HOLE)
    feat("fg_hole_r", "boss", "foregrip", {
      face: "foregrip:side_right",
      outline: { ref: "foregrip_hole", offset: 0.003, ring: true },
      height: 0.0012,
      symmetry: "none",
    });
  if (process.env.FG_THRU)
    feat("fg_hole_thru", "opening", "foregrip", {
      outline: {
        ref: "foregrip_hole",
        offset: Number(process.env.FG_THRU_OFF ?? -0.0005),
      },
      depth: "through",
      allow_overlap: true,
    });
  // the same skin closed the trigger guard's opening (x -0.0164 m): the same repair
  if (!process.env.OLD_FG_HOLE)
    feat("guard_r", "boss", "trigger_housing", {
      face: "trigger_housing:side_right",
      outline: { ref: "guard_opening", offset: 0.0025, ring: true },
      height: 0.0015,
      symmetry: "none",
      // placed before the opening is cut: after it, refused "its centre ... lies on the border of
      // face" (the centre is in the opening; the advised move is 0.5 mm to the same point)
    });
  // P2.24 item 4 (ITEMS has 4): the opening as the pictures show it, 49 x 29 mm with corners of
  // 9 to 12 mm (a stated outline by picture points), and the frame 4.5 mm wide (the pictures:
  // 2.6 to 5.9 mm, thickest at the front and top)
  const I4 = ITEMS.has("4");
  feat("guard", "framed", "trigger_housing", {
    outline: {
      ref: I4 ? (process.env.GUARD_REF ?? "guard_opening3") : "guard_opening",
    },
    rim: {
      width: I4 ? Number(process.env.GUARD_RIM ?? 0.004) : 0.0025,
      height: 0.0015,
      depth: 0.001,
    },
    depth: "through",
    // allow_overlap: else refused, it "overlaps feature guard_r" (the ring on the far side)
    ...(process.env.OLD_FG_HOLE
      ? {}
      : {
          symmetry: "none",
          face: "trigger_housing:side_left",
          allow_overlap: true,
        }),
  });
  feat("guard_pad", "padded_rim", "trigger_housing", {
    opening: "guard",
    round: 0.001,
  });
}
if (PASS >= 3) {
  // windows of the core: deep pockets the round parts sit in
  feat("mag_well", "pocket", "receiver", {
    outline: { ref: "mag_window", offset: -0.0025 },
    depth: 0.008,
  });
  feat("chamber", "pocket", "receiver", {
    outline: { ref: "chamber_window", offset: -0.0025 },
    depth: 0.008,
  });
  // the cheek window goes through: the rod shows from both sides
  feat("cheek_win", "opening", "cheek", {
    outline: { ref: "cheek_window", offset: -0.0015 },
    depth: "through",
  });
  // muzzle castellations through the side
  // P2.24 item 3 (ITEMS has 3): the pictures (the two perspective ones from above) show the two
  // windows open at the top: a castellated front, three teeth with two slots across the block.
  // The windows by picture points, run up past the block's top (side picture y 216) to y 205.
  for (const [k, n] of ["mz_open_1", "mz_open_2"].entries())
    if (ITEMS.has("3")) {
      const [x0, x1, y1] = [
        [36, 64, 246],
        [74, 93, 247],
      ][k]!;
      feat(`mz${k + 1}`, "opening", "muzzle", {
        face: "left",
        outline: { rect: [L(x1 - x0), L(y1 - 205)] },
        at: at((x0 + x1) / 2, (205 + y1) / 2),
        depth: "through",
        off_face: true,
      });
    } else if (has(n))
      feat(`mz${k + 1}`, "opening", "muzzle", {
        outline: { ref: n },
        depth: "through",
      });
  // notch recesses on the notch block
  for (const [id, x0, x1] of [
    ["n1", 931, 969],
    ["n2", 1001, 1041],
  ] as const)
    feat(id, "pocket", "notch_block", {
      face: "left",
      outline: { rect: [L(x1 - x0), L(38)] },
      depth: 0.004,
      at: at((x0 + x1) / 2, 209),
    });
  // housing: the framed slotted window with four ribs, two long slots, the round button
  if (has("hs_window")) {
    feat("hs_win", "pocket", "housing", {
      outline: { ref: "hs_window" },
      depth: 0.004,
    });
    feat("hs_ribs", "pattern", "housing", {
      on: "hs_win:floor.left",
      feature: {
        kind: "boss",
        outline: { slot: [0.016, 0.0025] },
        height: 0.0025,
        turn: 90,
      },
      layout: { type: "row", from: [-0.012, 0], to: [0.012, 0], count: 4 },
      one_side: true,
    });
  }
  for (const n of ["hs_slot_a", "hs_slot_b"])
    if (has(n))
      feat(n, "pocket", "housing", {
        outline: { ref: n },
        depth: 0.0015,
      });
  // shroud: the groove along it and its panel line
  // the traced groove (twice) reaches past the shroud's flat side where the chamfers start:
  // a stated slot, as long as the refusal allowed
  feat("sh_groove", "pocket", "shroud", {
    face: "left",
    outline: { slot: [0.105, 0.0016] },
    depth: 0.001,
    at: at(925, 161),
  });
  // the panel line runs over the shroud's top chamfer in the picture: no flat face holds it,
  // refused three ways (see the note); left out
  if (process.env.SHROUD_PANEL && has("shroud_panel"))
    feat("sh_panel", "plate", "shroud", {
      outline: { ref: "shroud_panel", offset: -0.0028 },
      height: 0.0004,
      gap: 0.0006,
      allow_overlap: true,
    });
  // lower band: the slot the rod lies in, and the rod
  if (has("red_rod")) {
    feat("rod_slot", "pocket", "lower", {
      outline: { slot: [0.07, 0.009] },
      at: { ref: "red_rod" },
      one_side: true,
      depth: 0.003,
    });
    const o = tdoc.references.outlines.find(
      (q: { name: string }) => q.name === "red_rod",
    );
    const [bx, by, bw, bh] = o.bounds_px as number[];
    // half sunk: centre on the slot floor plane, radius half the traced height
    rodZ(
      "rod",
      bx + bh / 2,
      bx + bw - bh / 2,
      by + bh / 2,
      L(bh / 2),
      0.016 - 0.003,
    );
  }
  // grip: recessed textured panel
  // P2.7c: the insert set into the grip shell, by its traced outline
  if (has("grip_panel"))
    feat("g_panel", "pocket", "grip_shell", {
      face: "left",
      // the traced panel reaches past the shell's flat side (refused twice): a stated rounded
      // rectangle along the grip's rake
      outline: { rounded: [0.015, 0.043, 0.004] },
      at: at(854, 541),
      turn: 20,
      depth: 0.0009,
    });
  // the textured lining round the stock opening. A pocket round the opening is refused (its
  // centre lies in the opening), so: straight bands along the strut, the top bar and the grip's
  // rear edge, each a shallow slot, textured later (picture points read off zoomed crops)
  if (!SKIP.has("inlay")) {
    // P2.7d: RIM_BOSS=<height> makes the lining a raised bead round the opening
    feat("rim", process.env.RIM_BOSS ? "boss" : "pocket", "frame", {
      face: "frame:side_left",
      outline: {
        ref: "stock_opening",
        offset: RIM,
        ring: true,
        ...(process.env.RIM_INNER
          ? { inner: Number(process.env.RIM_INNER) }
          : {}),
      },
      ...(process.env.RIM_BOSS
        ? { height: Number(process.env.RIM_BOSS) }
        : { depth: 0.0011 }),
      ...(process.env.RIM_ACROSS
        ? { across: JSON.parse(process.env.RIM_ACROSS) }
        : {}),
      off_face: true,
    });
    feat("inlay_g", "pocket", "grip_shell", {
      face: "left",
      outline: { rect: [Number(process.env.IGL ?? 0.034), 0.0035] },
      at: at(Number(process.env.IGX ?? 867), Number(process.env.IGY ?? 481)),
      turn: -48,
      depth: 0.0011,
      allow_overlap: true,
      off_face: true,
    });
  }
  // the foot: a slot with a bar in it, a pin at the toe
  feat("ft_slot", "pocket", "grip_foot", {
    face: "left",
    outline: { slot: [0.017, 0.0042] },
    at: at(915, 676),
    turn: 27,
    depth: 0.002,
  });
  feat("ft_bar", "boss", "grip_foot", {
    face: "ft_slot:floor.left",
    outline: { slot: [0.013, 0.002] },
    at: at(915, 676),
    turn: 27,
    height: 0.0016,
  });
}
const texLater = () => {
  // P2.10: the panel floor textured (after the selector, which sits on the same floor)
  if (has("grip_panel") && !SKIP.has("texture"))
    feat("g_tex", "texture_cut", "grip_shell", {
      face: "g_panel:floor.left",
      outline: { rounded: [0.0125, 0.04, 0.003] },
      at: at(854, 541),
      turn: 20,
      cell: "diamond",
      pitch: 0.0024,
      depth: 0.0003,
    });
  if (!SKIP.has("inlay") && !SKIP.has("texture") && !process.env.RIM_NOTEX)
    feat("rim_tex", "texture_cut", "frame", {
      face: process.env.RIM_BOSS ? "rim:top.left" : "rim:floor.left",
      outline: {
        ref: "stock_opening",
        offset: RIM - 0.0002,
        ring: true,
        ...(process.env.RIM_INNER
          ? { inner: Number(process.env.RIM_INNER) + 0.0002 }
          : {}),
      },
      cell: "diamond",
      pitch: Number(process.env.RIM_PITCH ?? 0.0017),
      margin: 0.0003,
      depth: Number(process.env.RIM_TD ?? 0.0003),
    });
  if (!SKIP.has("inlay") && !SKIP.has("texture"))
    for (const [id, host, len, x, y, turn] of [
      [
        "inlay_g",
        "grip_shell",
        Number(process.env.IGL ?? 0.034) - 0.003,
        Number(process.env.IGX ?? 867),
        Number(process.env.IGY ?? 481),
        -48,
      ],
    ] as const)
      feat(`${id}_tex`, "texture_cut", host, {
        face: `${id}:floor.left`,
        outline: { rect: [len, 0.0034] },
        at: at(x, y),
        turn,
        cell: "diamond",
        pitch: 0.0017,
        depth: 0.0003,
      });
  // the pad's rubber back: texture_cut takes no traced outline, and the strip lies on the
  // pad's round, not its flat side; ribs that wrap over the curved back face instead
  // P2.21: the flat pictures show no ribs on the pad. Its side faces are smooth; the rear face
  // (the one against the shoulder) holds a fine mesh set into a shallow recess, with a lip of the
  // shell all round it. The recess here; the mesh is a surface pattern on its floor.
  if (process.env.OLD_PAD) {
    if (!SKIP.has("ribs"))
      feat("pad_ribs", "pattern", "butt_pad", {
        preset: "ribs",
        on: process.env.PAD_FACE ?? "butt_pad:side_4",
        wrap: true,
        along: "up",
        count: 12,
        width: 0.0022,
        depth: 0.0005,
        margin: 0.006,
      });
  } else if (process.env.OLD_PAD_OUTLINE)
    feat("pad_mesh", "pocket", "butt_pad", {
      face: process.env.PAD_FACE ?? "butt_pad:side_4",
      outline: {
        rounded: JSON.parse(process.env.PAD_MESH ?? "[0.034, 0.066, 0.004]"),
      },
      depth: Number(process.env.PAD_DEPTH ?? 0.0015),
      floor: "follow",
    });
};

// ---------- pass 4: small detail ----------

if (PASS >= 4) {
  // foregrip ribs on its raked front
  // P2.24 item 8: the pictures show finger grooves across the raked front, between the bars'
  // ends: grooves (pockets) where P2.14 had short studs
  if (!SKIP.has("ribs"))
    feat("fg_ribs", "pattern", "foregrip", {
      // the raked front is traced as an arc: a curved face, so direction words pass it over
      on: "foregrip:side_8",
      // the ribs preset repeats along the face's width here; the copies must run along "up"
      feature: ITEMS.has("8")
        ? {
            kind: "pocket",
            outline: {
              rounded: JSON.parse(
                process.env.FG_GROOVE ?? "[0.0034, 1, 0.0016]",
              ),
            },
            depth: Number(process.env.FG_GROOVE_D ?? 0.0015),
          }
        : {
            kind: "boss",
            outline: { rounded: [0.0022, 1, 0.001] },
            height: 0.0018,
          },
      layout: {
        type: "across",
        along: "up",
        count: ITEMS.has("8") ? 12 : 13,
      },
    });
  // P2.21: the flat pictures show the foregrip's grip as a raised band along its raked front on
  // the side face (side picture from (165, 480) down to (335, 690)), with 13 long bars across it
  // P2.24 item 8 (ITEMS has 8): the band runs to the front edge, 21 mm wide and 94 mm long; 13
  // bars 18 mm long, 7.2 mm apart, rising toward the rear at 26 deg as in the pictures (the bars
  // of P2.21 fell toward the rear at 12 deg: a bar's turn adds to the row's direction)
  const I8 = ITEMS.has("8");
  if (!process.env.OLD_FG_BAND && !SKIP.has("ribs")) {
    feat("fg_band", "boss", "foregrip", {
      face: "foregrip:side_left",
      outline: {
        rounded: JSON.parse(
          process.env.FG_BAND ??
            (I8 ? "[0.094, 0.021, 0.004]" : "[0.072, 0.014, 0.004]"),
        ),
      },
      at: at(
        ...(JSON.parse(
          process.env.FG_BAND_AT ?? (I8 ? "[279, 589]" : "[268, 582]"),
        ) as [number, number]),
      ),
      turn: Number(process.env.FG_BAND_TURN ?? (I8 ? -52 : -51)),
      height: 0.0012,
      allow_overlap: true,
    });
    feat("fg_bars", "pattern", "foregrip", {
      on: "fg_band:top.left",
      feature: {
        kind: "boss",
        outline: { slot: I8 ? [0.018, 0.0024] : [0.011, 0.0022] },
        height: 0.0012,
        // the band's face keeps its own axes: the row and the bars are turned with the band
        turn: Number(process.env.FG_BAR_TURN ?? (I8 ? 77 : 39)),
      },
      layout: {
        type: "row",
        ...JSON.parse(
          process.env.FG_ROW ??
            (I8
              ? '{"from":[-0.02705,0.0334],"to":[0.02705,-0.0334]}'
              : '{"from":[-0.0189,0.0233],"to":[0.0189,-0.0233]}'),
        ),
        count: 13,
      },
      one_side: true,
    });
  }
  // the frame's swelled flat side is split in three faces (side_left#0..#2). A face found by
  // a ray is named as the whole side and refused, and a stated "#" name is refused the same
  // way (see the note). Grip items take the word "left" (the largest piece: the grip); items
  // on the stock become short through-bodies instead.
  const FRAME_FACE: Record<string, string> = {
    fastener_4: "left",
    fastener_7: "left",
    fastener_8: "left",
    fastener_9: "left",
  };
  const throughBody = (n: string, half: number, round: boolean, r = 0.002) => {
    if (SKIP.has("bodies") || SKIP.has(n) || !has(n)) return;
    if (round) {
      const o = tdoc.references.outlines.find(
        (q: { name: string }) => q.name === n,
      );
      const [bx, by, bw, bh] = o.bounds_px as number[];
      const c = {
        // along x the section is drawn in the left plane: its x runs toward the butt (U)
        circle: { center: [U(bx + bw / 2), Y(by + bh / 2)], radius: r },
      };
      add(n, "body", "form", [], {
        along: "x",
        stations: [
          { at: -half, name: "a", section: c },
          { at: half, name: "b", section: c },
        ],
      });
    } else
      add(n, "profile", "form", [], {
        outline: { ref: n },
        width: 2 * half,
        across: "flat",
      });
    ALL.push(n);
  };
  // fasteners 5 and 6 sit on the joint of the band and the trigger housing: on no one face
  throughBody("fastener_5", 0.015, true);
  throughBody("fastener_6", 0.015, true);
  throughBody("fastener_13", 0.0125, true);
  // P2.7c: the stock clips are low bevelled pads on the strut's side (faces on a swelled side work now)
  for (const n of ["clip_a", "clip_b"])
    if (!SKIP.has("clips") && has(n)) {
      // a boss is refused: the clip straddles the edge of the opening, off the flat side
      add(`c_${n}`, "profile", "form", [], {
        // a chamfer across is refused down to 0.0005 m, with clean too: flat
        outline: { ref: n },
        width: 0.025,
        across: "flat",
      });
      ALL.push(`c_${n}`);
    }
  // fasteners: a boss with a hex socket, placed by the traced outlines
  const FAST: [string, string, number][] = [
    ["fastener_1", "foregrip", 0.0045],
    ["fastener_2", "foregrip", 0.0045],
    ["fastener_3", "trigger_housing", 0.003],
    ["fastener_4", "grip_shell", 0.0048],
    ["fastener_7", "grip_foot", 0.0055],
    ["fastener_8", "frame", 0.005],
    ["fastener_9", "upright", 0.0045],
  ];
  for (const [n, host, d] of [
    ["fastener_10", "pad_bracket", 0.004],
    ["fastener_11", "pad_bracket", 0.004],
    ["fastener_12", "trigger_housing", 0.005],
  ] as const)
    if (traced.has(n)) FAST.push([n, host, d]);
  for (const [n, host, d] of FAST) {
    if (SKIP.has("fast") || !has(n)) continue;
    const id = n.replace("fastener_", "f");
    feat(id, "boss", host, {
      ...(FRAME_FACE[n] ? { face: FRAME_FACE[n] } : {}),
      outline: { circle: d },
      // `at: { ref }` also finds the face by a ray (and fails the same way on the frame)
      // fastener 8: moved 2 mm up off the band edge, as the refusal advised
      at: FRAME_FACE[n]
        ? n === "fastener_8"
          ? at(
              refCentre(n)[0] + 4,
              refCentre(n)[1] - Number(process.env.F8_UP ?? 6),
            )
          : at(...refCentre(n))
        : { ref: n },
      height: 0.001,
      slope: 15,
      allow_overlap: true,
    });
    feat(`${id}s`, "pocket", host, {
      face: `${id}:top.left`,
      outline: { polygon: 6, size: d * 0.6 },
      depth: 0.0007,
      one_side: true,
    });
  }
  // round button on the housing, ring bosses on the front plate, pins on the shroud
  if (has("hs_button")) {
    // P2.7c: the button sits in a rounded square recess
    feat("hs_btn_rec", "pocket", "housing", {
      outline: { ref: "hs_button" },
      depth: 0.0012,
    });
    feat("hs_btn", "boss", "housing", {
      face: "hs_btn_rec:floor.left",
      // a picture point is refused here (the floor is on the bevel): centred on the floor
      outline: { circle: 0.0062 },
      height: 0.0022,
      slope: 15,
      allow_overlap: true,
    });
    feat("hs_btn_c", "pocket", "housing", {
      face: "hs_btn:top.left",
      outline: { circle: 0.0028 },
      depth: 0.0006,
    });
  }
  // the ring bosses overhang the front plate's rounded front: bodies through it
  throughBody("fp_ring_1", 0.016, true, 0.0045);
  throughBody("fp_ring_2", 0.016, true, 0.0045);
  for (const [k, n] of ["fp_ring_1", "fp_ring_2"].entries())
    if (false) {
      feat(`fpr${k + 1}`, "boss", "front_plate", {
        outline: { ref: n },
        height: 0.0015,
        slope: 10,
      });
      feat(`fpr${k + 1}h`, "pocket", "front_plate", {
        face: `fpr${k + 1}:top.left`,
        outline: { circle: 0.0045 },
        depth: 0.001,
        one_side: true,
      });
    }
  // refused: "outline 0.009 x 0.009 m" for a 10 x 3.6 mm traced slot, off the face (note)
  if (process.env.FP_SLOT && has("fp_slot"))
    feat("fp_sl", "pocket", "front_plate", {
      outline: { ref: "fp_slot" },
      depth: 0.001,
    });
  for (const [k, n] of ["pin_a"].entries())
    if (has(n))
      feat(`pin${k + 1}`, "boss", "shroud", {
        // pin_b sits on the top chamfer (refused); traced pins came back too small (circles snap inside); a stated 3 mm at their centre
        outline: { circle: 0.003 },
        at: { ref: n },
        height: 0.0008,
      });
  // plates: label plate, tab, fuse label, selector, stock clips
  for (const [n, host, h] of [
    ["red_tab", "receiver", 0.0025],
    ["fuse_label", "receiver", 0.0012],
  ] as const)
    if (has(n))
      feat(`p_${n}`, "boss", host, {
        outline: { ref: n },
        height: h,
        allow_overlap: true,
      });
  // the selector on the grip: an outline by ref picks the split face again, so a stated
  // rounded outline at the traced centre
  // P2.7c: the selector: a turned rounded frame on the insert's rear edge, a recess in it, the
  // switch in the recess (picture point read off a zoomed crop; the traced "selector" is elsewhere)
  if (!SKIP.has("selector")) {
    feat("p_selector", "boss", "grip_shell", {
      face: "g_panel:floor.left",
      outline: { rounded: [0.0131, 0.0066, 0.0023] },
      at: at(843, 516),
      turn: 40,
      height: 0.0016,
      allow_overlap: true,
    });
    feat("p_sel_rec", "pocket", "grip_shell", {
      face: "p_selector:top.left",
      outline: { rounded: [0.0095, 0.0034, 0.0012] },
      turn: 40,
      depth: 0.0012,
    });
    feat("p_sel_sw", "boss", "grip_shell", {
      face: "p_sel_rec:floor.left",
      outline: { rect: [0.004, 0.003] },
      turn: 40,
      at: at(847, 513),
      height: 0.0014,
      allow_overlap: true,
    });
  }
  // the pin at the foot's toe: a short rod across
  if (!SKIP.has("bodies")) {
    const c = { circle: { center: [U(881), Y(704)], radius: 0.0021 } };
    add("ft_pin", "body", "form", [], {
      along: "x",
      stations: [
        { at: -0.0158, name: "a", section: c },
        { at: 0.0158, name: "b", section: c },
      ],
    });
    ALL.push("ft_pin");
  }
  if (PASS >= 3) texLater();
  // the label plate lies on the shroud's top chamfer: a stated plate at the traced centre
  // refused at 0.02 m, then again at the size the refusal advised (0.011 x 0.002 m): left out
  if (process.env.WARN_PLATE && has("warn_plate"))
    feat("p_warn_plate", "boss", "shroud", {
      outline: { rect: [0.011, 0.002] },
      at: { ref: "warn_plate" },
      height: 0.0005,
    });
  // the cable from the fuse box forward to the port under the tab, near side
  if (!SKIP.has("cable"))
    add("cable", "cable", "features", [part("fuse_box"), part("receiver")], {
      from: { point: px(1037, 306, 0.019), normal: [0, 0, 1] },
      to: { point: px(700, 290, 0.0165), normal: [0, -1, 0] },
      via: [px(960, 334, 0.019), px(800, 372, 0.019), px(712, 366, 0.019)],
      radius: 0.0014,
    });
  if (!SKIP.has("cable")) ALL.push("cable");
  // two long flutes along the core behind the tab
  for (const [k, y] of [224, 262].entries())
    feat(`flute${k + 1}`, "pocket", "receiver", {
      face: "left",
      outline: { slot: [L(135), 0.0016] },
      depth: 0.0008,
      at: at(828, y),
    });
  // trigger blade inside the guard
  if (!SKIP.has("trigger") && has("trigger")) {
    add("trigger", "profile", "form", [], {
      outline: { ref: "trigger" },
      width: 0.006,
      across: { round: 0.002 },
    });
    ALL.push("trigger");
  }
  // gear teeth on the coil's near face: a ring of short ribs
  // P2.10: the coil is a true cylinder now: rings and teeth round it, knurl on the rod ends
  if (!SKIP.has("teeth")) {
    feat("coil_rings", "groove_rings", "coil", {
      on: "coil:round",
      count: 2,
      depth: 0.0006,
      width: 0.0014,
      profile: "v",
    });
    feat("coil_teeth", "teeth", "coil", {
      on: "coil:round",
      count: 36,
      depth: 0.0008,
      length: L(12),
    });
  }
  if (!SKIP.has("knurl"))
    for (const n of ["cyl_end_1", "cyl_end_2"])
      feat(`${n}_kn`, "knurl", n, { on: `${n}:round`, pitch: 0.0012 });
  // P2.10: panel lines on the core side, one vertical break and one along
  if (!SKIP.has("seams")) {
    feat("seam1", "panel_line", "receiver", {
      on: ["receiver:side_left"],
      // between the two flutes (which lie on that face), then down to the lower flute
      points: [px(775, 243, 0.015), px(880, 243, 0.015), px(880, 256, 0.015)],
      width: 0.0007,
      depth: 0.0004,
    });
  }
}

// ---------- P2.7c region 3 to 6: housing, front, rail, trigger, small detail ----------
if (PASS >= 4 && !SKIP.has("r3")) {
  const R3 = (id: string, kind: string, host: string, p: object) => {
    if (!SKIP.has(id)) feat(id, kind, host, p);
  };
  // housing: the break line under the bevel, the tab and the bead in the two long slots,
  // the lip along the bottom edge
  R3("hs_break", "panel_line", "housing", {
    on: ["housing:side_left"],
    points: [px(206, 100, 0.02), px(632, 100, 0.02)],
    width: 0.0007,
    depth: 0.0004,
  });
  R3("hs_tab", "boss", "housing", {
    face: "hs_slot_a:floor.left",
    outline: { rounded: [0.0095, 0.0026, 0.001] },
    at: at(284, 109),
    height: 0.0016,
    allow_overlap: true,
  });
  R3("hs_bead", "boss", "housing", {
    face: "hs_slot_b:floor.left",
    outline: { rounded: [0.0055, 0.0028, 0.0013] },
    at: at(276, 197),
    height: 0.0015,
    allow_overlap: true,
  });
  R3("hs_lip", "boss", "housing", {
    face: "left",
    outline: { rect: [0.122, 0.002] },
    at: at(447, 212),
    turn: 1.3,
    height: 0.0009,
    allow_overlap: true,
  });
  // front: the slot between the two ring bosses
  R3("fp_sl2", "pocket", "front_plate", {
    face: "left",
    outline: { slot: [0.0085, 0.0034] },
    at: at(136, 112),
    depth: 0.0009,
  });
  // the collar of four rings on the drum, flutes on the tapered tube, rings at the
  // magazine's end
  R3("drum_rings", "groove_rings", "drum", {
    on: "drum:round",
    count: 4,
    pitch: 0.0026,
    width: 0.0012,
    depth: 0.0007,
    at: Number(process.env.DRUM_AT ?? -0.0085),
  });
  R3("tube_flutes", "teeth", "tube", {
    on: "tube:round",
    count: 10,
    depth: 0.0008,
    profile: "trapezoid",
  });
  R3("mag_rings", "groove_rings", "mag", {
    on: "mag:round",
    count: 3,
    pitch: 0.0024,
    width: 0.0011,
    depth: 0.0006,
    at: Number(process.env.MAG_AT ?? -0.026),
  });
  // rail and shroud: the panel line on the flat side, the hook (a ring), the latch spring
  R3("sh_line", "panel_line", "shroud", {
    on: ["shroud:side_left"],
    points: [px(768, 183, 0.017), px(768, 131, 0.017), px(1110, 131, 0.017)],
    width: 0.0007,
    depth: 0.0004,
  });
  R3("sh_hook", "pocket", "shroud", {
    face: "left",
    outline: { circle: 0.0042 },
    at: at(1055, 150),
    depth: 0.0007,
  });
  R3("sh_hook_c", "boss", "shroud", {
    face: "sh_hook:floor.left",
    outline: { circle: 0.0024 },
    at: at(1055, 150),
    height: 0.0006,
    allow_overlap: true,
  });
  R3("sh_latch", "pocket", "shroud", {
    face: "left",
    outline: { rounded: [0.019, 0.009, 0.0015] },
    at: at(692, 158),
    depth: 0.0015,
  });
  R3("sh_spring", "boss", "shroud", {
    face: "sh_latch:floor.left",
    outline: { rounded: [0.013, 0.0028, 0.001] },
    at: at(695, 160),
    height: 0.0012,
    allow_overlap: true,
  });
  // receiver: ribs on the tab, the pin beside it, the lever on the band
  R3("tab_ribs", "pattern", "receiver", {
    preset: "ribs",
    on: "p_red_tab:top.left",
    along: "up",
    count: 4,
    width: 0.0012,
    depth: 0.0005,
    margin: 0.002,
  });
  R3("rx_pin", "boss", "receiver", {
    face: "left",
    outline: { circle: 0.003 },
    at: at(745, 216),
    height: 0.0008,
    allow_overlap: true,
  });
  R3("lever", "boss", "lower", {
    face: "left",
    outline: { rounded: [0.02, 0.009, 0.0012] },
    at: at(543, 330),
    height: 0.002,
    allow_overlap: true,
  });
  R3("lever_ribs", "pattern", "lower", {
    preset: "ribs",
    on: "lever:top.left",
    along: "front",
    count: 5,
    width: 0.0012,
    depth: 0.0005,
    margin: 0.002,
  });
  // trigger group: the pin in its slot above the guard
  R3("tg_slot", "pocket", "lower", {
    face: "left",
    outline: { slot: [0.013, 0.004] },
    at: at(650, 352),
    depth: 0.0012,
  });
  R3("tg_pin", "boss", "lower", {
    face: "tg_slot:floor.left",
    outline: { circle: 0.0034 },
    at: at(646, 352),
    height: 0.001,
    allow_overlap: true,
  });
  // foregrip: the base plate under it (picture corners read off a zoomed crop)
  if (!SKIP.has("fg_base")) {
    add("fg_base", "profile", "form", [], {
      outline: {
        start: [U(345), Y(726)],
        segments: [
          { to: [U(468), Y(686)] },
          { to: [U(473), Y(699)] },
          { to: [U(352), Y(748)] },
        ],
        close: true,
      },
      plane: "left",
      width: 0.024,
      across: { chamfer: 0.001 },
    });
    ALL.push("fg_base");
  }
  // P2.21: the foregrip's top plate, which carries the maker's lettering: the flat pictures show
  // the foregrip's flat side running up to the fore tube's underside (side picture y 435); the
  // traced foregrip outline starts at y 462, so the plate between was missing
  if (!process.env.OLD_FG_PLATE) {
    const [x0, y0, x1, y1] = JSON.parse(
      process.env.FG_PLATE ?? "[168, 434, 440, 470]",
    );
    add("fg_plate", "profile", "form", [], {
      outline: rectLeft(x0, y0, x1, y1),
      plane: "left",
      width: Number(process.env.FG_PLATE_W ?? 0.034),
      across: { round: 0.003 },
    });
    ALL.push("fg_plate");
  }
  // foregrip: the pin at the rear foot
  if (!SKIP.has("fg_pin")) {
    const c = { circle: { center: [U(480), Y(652)], radius: 0.0021 } };
    add("fg_pin", "body", "form", [], {
      along: "x",
      stations: [
        { at: -Number(process.env.FGP ?? 0.0185), name: "a", section: c },
        { at: Number(process.env.FGP ?? 0.0185), name: "b", section: c },
      ],
    });
    ALL.push("fg_pin");
  }
}

// P2.7d: the lining round the stock opening as a round bead on each side (a raised band by
// ref is refused: off_face works for cuts only), along the opening's traced corners
if (process.env.RIM_BAR && !SKIP.has("inlay")) {
  const pts: [number, number][] = [
    [812, 384],
    [860, 334],
    [1310, 333],
    [1322, 346],
    [1324, 435],
    [1316, 446],
    [962, 542],
    [950, 540],
    [888, 470],
  ];
  for (const [k, X] of [
    Number(process.env.RIM_BAR),
    -Number(process.env.RIM_BAR),
  ].entries()) {
    add(`rim_bead_${k}`, "bar", "form", [], {
      section: {
        circle: { center: [0, 0], radius: Number(process.env.RIM_R ?? 0.0018) },
      },
      path: { points: pts.map(([x, y]) => px(x, y, X)), radius: 0.003 },
    });
    ALL.push(`rim_bead_${k}`);
  }
}
const inputs = ALL.map(part);
add("gun", "union", "features", inputs, { weld: 0.0008 });
if ((PASS >= 5 || flag === "finish") && flag !== "nofinish")
  add("fin", "finish", "finish", ["gun"], {
    clamp: true,
    rules: [
      {
        chamfer: 0.0006,
        edges: "outer",
        // FIN_EXCEPT (JSON) tries other exclusions
        ...(process.env.FIN_EXCEPT
          ? { except: JSON.parse(process.env.FIN_EXCEPT) }
          : {}),
      },
    ],
  });

if (process.env.FRAME_ACROSS) {
  const f = steps.find((s) => s.id === "frame")!;
  (f.params as any).across = JSON.parse(process.env.FRAME_ACROSS);
}
// P2.21: the builder's own partial builds (ONLY=a,b / UPTO=id), the disk cache (DISK=<dir>),
// check mode (MODE=check|both); the statements above are the P2.14 ones
const partial = {
  ...(process.env.ONLY ? { only: process.env.ONLY.split(",") } : {}),
  ...(process.env.UPTO ? { upto: process.env.UPTO } : {}),
};
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "recipe.json"), JSON.stringify(steps, null, 1));
const cad = await loadCad();
const doc = addOps(
  createDoc({ name: "weapon", solids: [{ name: "w", kind: "exact" }] }).doc,
  steps.map((s) => ({
    id: s.id,
    kind: s.kind,
    solid: "w",
    stage: s.stage,
    params: s.params as JsonObject,
    inputs: s.inputs,
    names: [],
  })),
).doc;
const gb = (b: number) => `${(b / 2 ** 30).toFixed(2)} GB`;
const peak = () => gb(process.resourceUsage().maxRSS * 1024);
const b = new HardBuilder(cad, {
  refs: tdoc,
  origin_px: ORIGIN,
  ...(process.env.DISK ? { disk: process.env.DISK } : {}),
});
const MODE = process.env.MODE ?? "build";
const faceIds = process.env.FACES ? process.env.FACES.split(",") : undefined;
if (MODE === "check" || MODE === "both") {
  const t = performance.now();
  const c = await b.build(doc, { ...partial, check: true });
  console.log(`== check mode: ${Math.round(performance.now() - t)} ms`);
  for (const l of buildReply(c, faceIds ? { faces: faceIds } : undefined))
    console.log(l.slice(0, 1500));
  console.log(
    `process peak rss ${peak()}, build instance ${gb(cad.memoryBytes())}`,
  );
}
if (MODE === "build" || MODE === "both") {
  const t = performance.now();
  const r = await b.build(doc, {
    ...partial,
    ...(process.env.FINISH === "later" ? { finish: "later" as const } : {}),
  });
  console.log(
    `== build: ${r.ran.length} ran of ${steps.length}, ${Math.round(performance.now() - t)} ms`,
  );
  for (const l of buildReply(r, faceIds ? { faces: faceIds } : undefined))
    console.log(l.slice(0, 1500));
  console.log(
    `process peak rss ${peak()}, build instance ${gb(cad.memoryBytes())}`,
  );
  const slow = [...r.ran].sort((x, y) => y.ms - x.ms).slice(0, 12);
  console.log(
    `slowest: ${slow.map((x) => `${x.id} ${(x.ms / 1000).toFixed(1)} s`).join(", ")}`,
  );
  // REPLIES=a,b: those statements' own replies (a through opening says whether it is open)
  for (const id of (process.env.REPLIES ?? "").split(",").filter(Boolean)) {
    const v = r.results.get(id);
    console.log(
      `reply ${id}: ${v instanceof Part ? (featureReply(v) ?? "(none)") : "(no part)"}`.slice(
        0,
        1500,
      ),
    );
  }
  if (process.env.FACELIST) {
    const v = r.results.get(process.env.FACELIST);
    if (v instanceof Part)
      for (const l of faceList(cad, v)) console.log(`  ${l}`);
  }
  const last = r.results.get(r.last!);
  if (last instanceof Part) {
    const mm = last.measure();
    console.log(
      `solid: volume ${mm.volume.toExponential(6)} m3, ${mm.faces} faces, ${mm.edges} edges, ${mm.solids} solid(s), ${mm.closed ? "closed" : "NOT closed"}`,
    );
    const rep = finishReport(last);
    if (rep) {
      console.log(finishLine(rep));
      for (const l of finishDetails(rep)) console.log(`  ${l}`);
    }
    const mesh = partMesh(cad, last, Number(process.env.MESH_TOL ?? 0.0002));
    const file = path.join(out, process.env.MESHNAME ?? "weapon.json");
    fs.writeFileSync(file, JSON.stringify(meshToJSON(mesh)));
    console.log(`-> ${file} (model "${r.last}")`);
  }
}
