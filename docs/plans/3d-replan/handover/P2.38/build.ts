// P2.36c (use run, not product code): P2.34's build plus RX36=<round.json> (the receiver side
// plates restated with swells and zones, see rx36() at the end and rounds/*.json) and NOSOFT=1 (no
// soft grip handle). With KEEP=<bodies> it builds the receiver part alone with plain neighbours.
// P2.34 (use run, not product code): the compact weapon put together from the parts built alone.
// P2.33d's build (P2.31's whole build with the hinge bracket H33 and the butt pad P33), plus, with
// PUT=1: the stand-ins each part replaces dropped (their takers take the dropped step's first
// input, as plainDoc does), the top housing (P2.33c round 6), the front block (P2.33e round 6),
// the stock frame as one plate (P2.33f g10) and the grip foot (P2.33g s2) added to the same hard
// document and union; the soft grip handle with its selector and screw tubes (P2.33g s2) appended
// at the mesh level after the build. One process writes <out>/high (detailed) and, with PLAIN,
// <out>/plain (plainDoc), each with weapon.json, recipe.json and tris.json (triangles per step).
// Env (P2.34): PUT, PLAIN, MESH_TOL (chord, m), MESH_ANG (angle, rad), DROPX (more ids to drop),
// FRAMEJ / GRIPJ / FOOTJ (part overrides), TEETH (gear teeth), plus every env of P2.33d's build.
//
// P2.33b (use run, not product code): KEEP=a,b builds only those bodies and the steps they need
// (one part with its neighbours); H33=1 restates the hinge bracket (H33D JSON tunes it).
// Otherwise the P2.31 script as it was.
// P2.31: PLAIN=<statements> builds the plain document (`plainDoc`) for the detail bake; otherwise
// the P2.30 script as it was.
// P2.30: FG30=T builds the P2.29 foregrip with the strip's cut grooves left out (they go into the
// texture); FG_ONLY=1 builds only the foregrip's bodies (foregrip, strip, foot plate, rear tab
// and what sits on them) and finishes them alone. Otherwise the P2.29 script as it was.
// P2.29: FG29=1 restates the foregrip as body + rubber strip + foot plate; HW29=<tiles> places
// the hardware kit; FAST_SKIP drops stand-in bosses (see the P2.29 note).
// P2.28: prints the union's lines (its HW=1 was never written: the kit was not placed).
// P2.26: NEW=1 (with SHAPED=1) restates five parts with this package's statements: the top
// housing a plate standing proud with a wide border, the trigger guard a loop, the butt pad a
// crescent re-read from the picture, the foregrip re-read with ridges lying on its face on a band,
// the grip piece with a panel and a back band. NEW_SKIP=a,b leaves single restatements out;
// NEWD='{..}' overrides their values.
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
import { plainDoc } from "../../../../../src/core3d/surface/detail-doc.ts";

const [docPath, out = "evidence/P2.7b/run", passArg = "4", flag] =
  process.argv.slice(2);
if (!docPath) {
  console.log("usage: build.ts <tracing doc> <out> <pass 1..5> [nofinish]");
  process.exit(2);
}
const PASS = Number(passArg);
/** P2.25: grip, strut and foot as one pillowed piece; the foregrip pillowed with wrapped ridges. */
const SHAPED = !!process.env.SHAPED;
const RIM = Number(process.env.RIM ?? 0.0036);
/** SKIP=a,b leaves pass-4 groups out (ribs, bodies, fast, cable, teeth, plates, trigger): to find a finish fault. */
const SKIP = new Set((process.env.SKIP ?? "").split(","));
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
const feat = (id: string, kind: string, host0: string, params: unknown) => {
  // P2.25: SHAPE.drop lists bodies left out; their features go to the grip piece
  const host =
    SHAPED && (JSON.parse(process.env.SHAPE ?? "{}").drop ?? []).includes(host0)
      ? "grip_shell"
      : host0;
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
  ["butt_pad", "butt_pad", 0.04, { round: 0.008 }],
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
}
// P2.25: the shaped pieces (picture pixels of the side view, read off zoomed crops)
const pxLoop = (
  pts: [number, number][],
  arcs: Record<number, [number, number]> = {},
) => ({
  start: [U(pts[0]![0]), Y(pts[0]![1])],
  segments: pts.slice(1).map((p, k) => ({
    to: [U(p[0]), Y(p[1])],
    ...(arcs[k + 1]
      ? { through: [U(arcs[k + 1]![0]), Y(arcs[k + 1]![1])] }
      : {}),
  })),
  close: true,
});
const SHAPE = JSON.parse(process.env.SHAPE ?? "{}");
if (SHAPED) {
  const drop = new Set<string>(SHAPE.drop ?? []);
  for (let i = BODIES.length - 1; i >= 0; i--)
    if (drop.has(BODIES[i]![0])) BODIES.splice(i, 1);
  const g = BODIES.find((b) => b[0] === "grip_shell")!;
  g[1] = pxLoop(
    SHAPE.piece ?? [
      [776, 393],
      [812, 391],
      [888, 470],
      [940, 532],
      [963, 543],
      [1315, 449],
      [1330, 452],
      [1342, 517],
      [1039, 598],
      [1032, 606],
      [993, 646],
      [889, 708],
      [879, 709],
      [847, 700],
      [846, 672],
      [785, 480],
      [771, 410],
    ],
    SHAPE.pieceArcs ?? { 4: [950, 541] },
  ) as never;
  g[2] = SHAPE.pieceW ?? 0.036;
  g[3] = {
    pillow: SHAPE.piecePillow ?? { edge: 0.022, reach: 0.007, steps: 3 },
  };
  g[4] = {
    swell: (
      SHAPE.pieceSwell ?? [
        [780, 0.036],
        [925, 0.036],
        [1010, 0.022],
      ]
    ).map(([x, w]: [number, number]) => ({ at: U(x), width: w })),
  };
  const fr = BODIES.find((b) => b[0] === "frame")!;
  fr[1] = pxLoop(
    SHAPE.frame ?? [
      [800, 285],
      [1417, 279],
      [1423, 281],
      [1427, 285],
      [1425, 464],
      [1429, 475],
      [1447, 495],
      [1453, 519],
      [1451, 522],
      [1447, 524],
      [1340, 517],
      [1328, 450],
      [1324, 435],
      [1319, 347],
      [1304, 333],
      [869, 333],
      [858, 337],
      [809, 385],
      [790, 392],
      [781, 364],
      [781, 308],
      [787, 295],
    ],
  ) as never;
  fr[4] = {};
  const fg = BODIES.find((b) => b[0] === "foregrip")!;
  fg[3] = {
    pillow: SHAPE.forePillow ?? { edge: 0.024, reach: 0.005, steps: 3 },
  };
  const ft = BODIES.find((b) => b[0] === "grip_foot");
  if (ft) {
    // the foot: a cap over the piece, wider than it, shaped the same way
    ft[2] = SHAPE.footW ?? 0.038;
    ft[3] = {
      pillow: SHAPE.footPillow ?? { edge: 0.03, reach: 0.002, steps: 2 },
    };
  }
  fg[4] = {
    ridges: SHAPE.ridges ?? {
      side: "side_8",
      count: 14,
      width: 0.0023,
      height: 0.0018,
      length: [0.0145, 0.0125],
    },
  };
}
// P2.26: the restatements (picture pixels of the side view, read off gridded crops)
const NEW = !!process.env.NEW;
const NEW_SKIP = new Set((process.env.NEW_SKIP ?? "").split(","));
const NEWD = JSON.parse(process.env.NEWD ?? "{}");
const isNew = (k: string) => NEW && !NEW_SKIP.has(k);
if (isNew("housing")) {
  // a plate standing proud of the receiver, its border wide over the top
  const hs = BODIES.find((b) => b[0] === "housing")!;
  hs[2] = NEWD.housingW ?? 0.044;
  hs[3] = undefined;
  hs[4] = {
    proud: NEWD.housingProud ?? 0.009,
    // wide over the top (as the old section's bevel), narrow over the nose, the front and the rear
    // slope, upright over the rear, the bottom and the bottom corner
    border: NEWD.housingBorder ?? {
      width: 0.016,
      drop: 0.007,
      stretches: [
        // (a traced outline names its sides from side_1)
        { sides: ["side_1", "side_2"], width: 0.007 },
        // a narrow fall on the rear slope: against an upright slope the top's fall slides down it
        { sides: ["side_10", "side_14", "side_15"], width: 0.0035 },
        { sides: ["side_11", "side_12", "side_13"], width: 0 },
      ],
    },
  };
}
if (isNew("pad")) {
  // the crescent: front nearly straight, the top curling back, the rear concave, a square toe
  const bp = BODIES.find((b) => b[0] === "butt_pad")!;
  bp[1] = pxLoop(
    NEWD.pad ?? [
      [1478, 262],
      [1488, 228],
      [1500, 218],
      [1540, 213],
      [1546, 222],
      [1557, 460],
      [1551, 483],
      [1500, 489],
      [1483, 474],
      [1478, 450],
    ],
    NEWD.padArcs ?? { 5: [1530, 330] },
  ) as never;
  bp[3] = undefined;
  bp[4] = {
    border: NEWD.padBorder ?? { width: 0.008, drop: 0.007, profile: "round" },
  };
}
if (isNew("fore")) {
  // the foregrip re-read: a horn at the top front, the front a long shallow arc; rounded ridges
  // lying on both faces along the front, on a raised band
  const fg = BODIES.find((b) => b[0] === "foregrip")!;
  fg[1] = pxLoop(
    NEWD.fore ?? [
      [166, 463],
      [485, 462],
      [490, 470],
      [493, 637],
      [467, 701],
      [360, 752],
      [316, 738],
      [312, 732],
      [190, 524],
      [152, 500],
      [146, 486],
      [153, 471],
    ],
    NEWD.foreArcs ?? { 8: [240, 612] },
  ) as never;
  fg[4] = {
    ridges: NEWD.foreRidges ?? {
      on: "both",
      along: ["side_7"],
      inset: 0.001,
      count: 14,
      width: 0.0022,
      height: 0.0018,
      length: [0.014, 0.012],
      lean: 0,
      band: { width: 0.016, height: 0.0015 },
    },
  };
}
// P2.29: FG29=1 restates the foregrip as a body and a rubber front strip (its own shaped piece):
// the body's front runs under the strip; the strip has the horn, a width and an across round by
// stations, and grooves cut into its front edge. FG29D='{..}' overrides values.
const FG29 = !!process.env.FG29;
const FG29D = JSON.parse(process.env.FG29D ?? "{}");
if (FG29) {
  const fg = BODIES.find((b) => b[0] === "foregrip")!;
  fg[1] = pxLoop(
    FG29D.body ?? [
      [200, 462],
      [485, 462],
      [490, 470],
      [493, 637],
      [467, 701],
      [380, 730],
      [360, 712],
      [300, 600],
      [250, 500],
      [225, 470],
    ],
  ) as never;
  fg[4] = {};
  // a narrower fall to the outline than P2.25's pillow, so the bolts' seats fit the flat middle
  fg[3] = FG29D.bodyAcross ?? {
    pillow: { edge: 0.03, reach: 0.0015, steps: 2 },
  };
  // the strip: horn tip, the horn's top, the seam with the body, the bottom, the front edge
  // (side_10, 0-based as `along` names it), the horn's underside. Points, not arcs: the across
  // round is refused at every size on this outline when it has arcs (see the note).
  const sp: [number, number][] = FG29D.strip ?? [
    [141, 491],
    [152, 472],
    [170, 462],
    [200, 460],
    [230, 467],
    [263, 490],
    [297, 533],
    [327, 588],
    [370, 672],
    [389, 713],
    [323, 741],
    [197, 528],
    [172, 501],
  ];
  // the sections read from the obliques; FG29D.swell=true states them as swell stations (refused
  // today: see the note), else the widest width and round hold along the whole strip
  const st: [number, number, number][] = FG29D.stations ?? [
    // [picture x, full width m, across round m]
    [150, 0.044, 0.009],
    [200, 0.046, 0.01],
    [250, 0.046, 0.01],
    [300, 0.046, 0.01],
    [360, 0.045, 0.009],
  ];
  BODIES.push([
    "fg_strip",
    pxLoop(sp, FG29D.stripArcs ?? {}) as never,
    // the body's width is the widest station (a station past it is held to it); the across
    // round's kind comes from `across`, its size by station
    Math.max(...st.map((s) => s[1])),
    { round: Math.max(...st.map((s) => s[2])) },
    {
      ...(FG29D.swell !== true
        ? {}
        : {
            swell: {
              stations: st.map(([x, w, r]) => ({
                at: U(x),
                width: w,
                across: r,
              })),
              blend: FG29D.blend ?? "smooth",
            },
          }),
      ...(process.env.FG30 === "T"
        ? {}
        : {
            ridges: FG29D.grooves ?? {
              on: "both",
              along: ["side_10"],
              // the side silhouette's front edge is smooth: the grooves start in from it
              inset: 0.002,
              count: 12,
              width: 0.003,
              height: 0.004,
              length: [0.0152, 0.0176],
              lean: 0,
              ends: "round",
              cut: true,
            },
          }),
    },
  ]);
}
if (isNew("grip")) {
  // the grip piece: a textured panel following the front, low and top; the knurled band on the
  // upper back running round the fillet toward the strut
  const g = BODIES.find((b) => b[0] === "grip_shell")!;
  g[4] = {
    ...(g[4] ?? {}),
    panel: NEWD.gripPanel ?? {
      offset: 0.005,
      from: "side_13",
      to: "side_1",
      depth: 0.0008,
      corner: 0.003,
    },
    band: NEWD.gripBand ?? {
      along: ["side_1", "side_2", "side_3"],
      width: 0.009,
      raise: 0.0008,
    },
  };
}
for (const [id, ref, width, across, extra] of BODIES)
  add(id, "profile", "form", [], {
    ...(typeof ref === "object" ? { plane: "left" } : {}),
    outline:
      typeof ref === "object"
        ? ref
        : {
            ref,
            ...(id === "frame" && process.env.CLEAN
              ? { clean: Number(process.env.CLEAN) }
              : {}),
          },
    width,
    ...(across !== undefined ? { across } : {}),
    ...(extra ?? {}),
  });
// P2.26: the trigger guard a loop: the opening's rim a round bar on both edges, standing proud
if (isNew("guard")) {
  add("guard_loop", "profile", "form", [], {
    plane: "left",
    outline: pxLoop(
      NEWD.guardOuter ?? [
        [670, 381],
        [727, 381],
        [771, 421],
        [772, 470],
        [733, 509],
        [609, 509],
        [571, 471],
        [571, 423],
        [613, 381],
      ],
      NEWD.guardOuterArcs ?? {
        2: [758, 393],
        4: [761, 498],
        6: [582, 498],
        8: [584, 392],
      },
    ),
    width: NEWD.guardW ?? 0.034,
    loop: {
      inner: { ref: "guard_opening" },
      section: NEWD.guardSection ?? { round: 0.003 },
    },
  });
}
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
const ALL = [
  ...BODIES.map(([n]) => n),
  "fuse_box",
  "band_rear",
  "upright",
  ...(isNew("guard") ? ["guard_loop"] : []),
];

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
  if (!process.env.OLD_FG_HOLE && !isNew("guard"))
    feat("guard_r", "boss", "trigger_housing", {
      face: "trigger_housing:side_right",
      outline: { ref: "guard_opening", offset: 0.0025, ring: true },
      height: 0.0015,
      symmetry: "none",
      // placed before the opening is cut: after it, refused "its centre ... lies on the border of
      // face" (the centre is in the opening; the advised move is 0.5 mm to the same point)
    });
  if (isNew("guard"))
    feat("guard", "opening", "trigger_housing", {
      outline: { ref: "guard_opening" },
      depth: "through",
    });
  else
    feat("guard", "framed", "trigger_housing", {
      outline: { ref: "guard_opening" },
      rim: { width: 0.0025, height: 0.0015, depth: 0.001 },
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
  if (!isNew("guard"))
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
  for (const [k, n] of ["mz_open_1", "mz_open_2"].entries())
    if (has(n))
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
  // P2.26: the panel follows the grip's outline (NEW grip): no separate pocket
  if (has("grip_panel") && !isNew("grip"))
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
    if (!isNew("grip"))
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
      face: isNew("grip") ? "grip_shell:panel_floor" : "g_panel:floor.left",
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
  if (!SKIP.has("inlay") && !SKIP.has("texture") && !isNew("grip"))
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
  } else if (!isNew("pad"))
    // P2.26: on the restated pad the rear wall is faceted (pieces about 0.02 m long) and the
    // pocket is refused on one piece; the mesh is left out there (reported)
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
  if (!SKIP.has("ribs") && !SHAPED)
    feat("fg_ribs", "pattern", "foregrip", {
      // the raked front is traced as an arc: a curved face, so direction words pass it over
      on: "foregrip:side_8",
      // the ribs preset repeats along the face's width here; the copies must run along "up"
      feature: {
        kind: "boss",
        outline: { rounded: [0.0022, 1, 0.001] },
        height: 0.0018,
      },
      layout: { type: "across", along: "up", count: 13 },
    });
  // P2.21: the flat pictures show the foregrip's grip as a raised band along its raked front on
  // the side face (side picture from (165, 480) down to (335, 690)), with 13 long bars across it
  if (!process.env.OLD_FG_BAND && !SKIP.has("ribs") && !SHAPED) {
    feat("fg_band", "boss", "foregrip", {
      face: "foregrip:side_left",
      outline: {
        rounded: JSON.parse(process.env.FG_BAND ?? "[0.072, 0.014, 0.004]"),
      },
      at: at(
        ...(JSON.parse(process.env.FG_BAND_AT ?? "[268, 582]") as [
          number,
          number,
        ]),
      ),
      turn: Number(process.env.FG_BAND_TURN ?? -51),
      height: 0.0012,
      allow_overlap: true,
    });
    feat("fg_bars", "pattern", "foregrip", {
      on: "fg_band:top.left",
      feature: {
        kind: "boss",
        outline: { slot: [0.011, 0.0022] },
        height: 0.0012,
        // the band's face keeps its own axes: the row and the bars are turned with the band
        turn: Number(process.env.FG_BAR_TURN ?? 39),
      },
      layout: {
        type: "row",
        ...JSON.parse(
          process.env.FG_ROW ??
            '{"from":[-0.0189,0.0233],"to":[0.0189,-0.0233]}',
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
  // P2.29: FAST_SKIP=fastener_1,.. leaves the stand-in bosses out where kit statements replace them
  const FAST_SKIP = new Set((process.env.FAST_SKIP ?? "").split(","));
  for (const [n, host, d] of FAST) {
    if (SKIP.has("fast") || FAST_SKIP.has(n) || !has(n)) continue;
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
      face: isNew("grip") ? "grip_shell:panel_floor" : "g_panel:floor.left",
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
    // P2.26: on the bordered housing the line stops short of the rear slope's fall
    points: [px(206, 100, 0.02), px(isNew("housing") ? 622 : 632, 100, 0.02)],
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
  if (!SKIP.has("fg_base") && FG29) {
    // P2.29: the bright foot plate, wider than the strip, its edge in two steps
    add("fg_base", "profile", "form", [], {
      outline: pxLoop(
        FG29D.base ?? [
          [346, 733],
          [470, 687],
          [474, 699],
          [355, 754],
        ],
      ),
      plane: "left",
      width: FG29D.baseW ?? 0.042,
      across: FG29D.baseAcross ?? {
        shape: [
          [0.042, 0],
          [0.042, 0.0015],
          [0.038, 0.0015],
          [0.038, "top"],
        ],
        follow: "both",
      },
    });
    ALL.push("fg_base");
  } else if (!SKIP.has("fg_base")) {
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
// P2.29: the hardware kit placed on the weapon, by tile: HW29=fore,hinge,trigger,front,pad.
// Kit ids start hw_ (steel) or brass_ (brass) so a colour map can tell them.
const HW29 = new Set((process.env.HW29 ?? "").split(","));
const HWD = JSON.parse(process.env.HWD ?? "{}");
/** A world point on the model's left side (+X) at a side picture pixel. */
const onLeft = (x: number, y: number, X: number) => px(x, y, X);
if (HW29.has("fore")) {
  // the two bolts in bright washers on the body's flat side (the stand-in bosses f1, f2 go)
  feat("hw_fg_bolts", "fastener", "foregrip", {
    face: "foregrip:side_left",
    kind: "socket",
    d: HWD.fgBoltD ?? 0.0042,
    head_h: HWD.fgBoltH ?? 0.0016,
    washer: HWD.fgWasher ?? { d: 0.007, h: 0.0006 },
    // the dark ring round each washer in the side picture: a shallow counterbore
    seat: HWD.fgSeat ?? { type: "counterbore", depth: 0.0006, gap: 0.0004 },
    at: [onLeft(288, 483, 0.017), onLeft(391, 667, 0.017)],
  });
  // the tab at the rear foot, standing proud of the body, and the brass stud through it
  add("fg_tab", "profile", "form", [], {
    outline: pxLoop(
      HWD.tab ?? [
        [462, 628],
        [499, 625],
        [500, 690],
        [470, 690],
        [456, 672],
        [455, 640],
      ],
    ),
    plane: "left",
    width: HWD.tabW ?? 0.038,
    across: { chamfer: 0.0006 },
  });
  ALL.push("fg_tab");
  feat("brass_fg_stud", "pin", "fg_tab", {
    faces: ["fg_tab:side_left", "fg_tab:side_right"],
    at: onLeft(478, 648, 0.019),
    d: HWD.studD ?? 0.003,
    ends: "heads",
    head: HWD.studHead ?? { d: 0.0048, h: 0.0008 },
  });
}
if (HW29.has("hinge")) {
  // one bright plate of lobes on the rear bracket block, a socket head in a ring on three lobes
  // (the stand-ins fastener_12 and fastener_13 go: FAST_SKIP / SKIP), a knuckle along the
  // length holding the pin; the wire loop hanging from the pin; the eye on its own pivot above
  const XP = HWD.hingeX ?? 0.019;
  const lobeBolt = HWD.hingeBolt ?? {
    kind: "socket",
    d: 0.0052,
    head_h: 0.0012,
    washer: { d: 0.0095, h: 0.0012 },
  };
  feat("hw_hinge_br", "bracket", "fg_bracket_rear", {
    face: "fg_bracket_rear:side_left",
    lobes: HWD.hingeLobes ?? [
      { at: onLeft(453, 467, XP), r: 0.0058, fastener: lobeBolt },
      { at: onLeft(490, 516, XP), r: 0.0058, fastener: lobeBolt },
      { at: onLeft(548, 481, XP), r: 0.0055, fastener: lobeBolt },
      { at: onLeft(548, 448, XP), r: 0.004 },
    ],
    thickness: HWD.hingeT ?? 0.0015,
    border: { width: 0.0008, drop: 0.0006 },
    knuckles: [
      {
        at: onLeft(507, 452, XP + 0.0015 + 0.0022),
        axis: [0, 0, 1],
        d: HWD.knuckleD ?? 0.0062,
        length: HWD.knuckleL ?? 0.0105,
        pin: { d: 0.0026, ends: "heads" },
      },
    ],
  });
  // the wire loop: a rectangle hanging from the pin, in the side plane
  const XL = XP + 0.0015 + 0.0036;
  add("hw_hinge_loop", "bar", "form", [], {
    section: { circle: { center: [0, 0], radius: HWD.loopR ?? 0.0007 } },
    path: {
      points: (
        HWD.loop ?? [
          [490, 452],
          [490, 480],
          [525, 480],
          [525, 452],
        ]
      ).map(([x, y]: [number, number]) => px(x, y, XL)),
      radius: 0.0015,
    },
  });
  ALL.push("hw_hinge_loop");
  // the eye on its own pivot: an upright link with a hole, above the knuckle
  add("hw_hinge_eye", "profile", "form", [], {
    outline: pxLoop(
      HWD.eye ?? [
        [498, 376],
        [519, 376],
        [521, 432],
        [497, 432],
      ],
    ),
    plane: "left",
    width: HWD.eyeW ?? 0.008,
    centre: XP + 0.002,
    holes: [{ circle: { center: [U(508), Y(394)], radius: 0.0014 } }],
    across: { round: 0.0015 },
  });
  ALL.push("hw_hinge_eye");
}
if (HW29.has("trigger")) {
  // hex-socket button heads in shallow counterbores (the stand-ins fastener_3, _5, _6 go), the
  // brass button in the slot's floor (the stand-in boss tg_pin goes), a clip over the cable
  const screw = {
    kind: "socket",
    d: HWD.tgScrewD ?? 0.0042,
    head_h: 0.0014,
    washer: { d: 0.0066, h: 0.0005 },
    seat: { type: "counterbore", depth: 0.0005, gap: 0.0003 },
  };
  for (const [id, host, pts] of (HWD.tgScrews ?? [
    [
      "hw_tg_top",
      "trigger_housing",
      [
        [592, 368],
        [735, 370],
      ],
    ],
    ["hw_tg_low", "trigger_housing", [[766, 459]]],
  ]) as [string, string, [number, number][]][])
    feat(id, "fastener", host, {
      face: `${host}:side_left`,
      ...screw,
      at: pts.map(([x, y]) => onLeft(x, y, 0.015)),
    });
  feat("brass_tg_btn", "button", "lower", {
    face: "tg_slot:floor.left",
    at: onLeft(HWD.btnAt?.[0] ?? 643, HWD.btnAt?.[1] ?? 356, 0.0142),
    size: HWD.btnSize ?? [0.0056, 0.0056],
    depth: 0.0006,
    height: 0.0008,
    gap: 0.0003,
  });
  feat("hw_tg_clip", "clip", "lower", {
    face: "lower:side_left",
    at: onLeft(770, 368, 0.0142),
    along: [0, 0, -1],
    r: HWD.clipR ?? 0.0013,
    width: 0.003,
    thickness: 0.0007,
  });
}
// P2.33b: the hinge bracket restated as whole pieces (H33=1; H33D JSON overrides the values).
// The plate: one bent sheet, a front leaf on the rear bracket block's side and a rear leaf on the
// narrower trigger housing, joined by a joggle (a strip along a path in the X-Z plane, cut to the
// plate's side outline). The bolts: turned rings with the socket head inside (true round). The
// knuckle: a dark block on the plate with a round barrel along the weapon, the pin through it
// with brass ends; the eye: a turned upright with ring grooves and a socket hole in its top; the
// wire loop hanging from the pin, tilted out from the plate.
const H33 = !!process.env.H33;
const H = JSON.parse(process.env.H33D ?? "{}");
/** A loop of [a, b] points in millimetres to a section loop in metres (arcs: index -> through). */
const mmLoop = (pts: number[][], arcs: Record<number, number[]> = {}) => ({
  start: [pts[0]![0]! / 1000, pts[0]![1]! / 1000],
  segments: pts.slice(1).map((p, k) => ({
    to: [p[0]! / 1000, p[1]! / 1000],
    ...(arcs[k + 1]
      ? { through: [arcs[k + 1]![0]! / 1000, arcs[k + 1]![1]! / 1000] }
      : {}),
  })),
  close: true,
});
/** A turned body: profile [height along axis, radius] in mm, from `at` along `axis` (X or Y). */
const turned = (
  id: string,
  at: [number, number, number],
  axis: "x" | "y" | "z",
  prof: number[][],
) => {
  add(id, "revolve", "form", [], {
    section: {
      ...mmLoop(prof),
      frame: {
        origin: at,
        xDir: axis === "x" ? [1, 0, 0] : axis === "y" ? [0, 1, 0] : [0, 0, 1],
        normal: axis === "z" ? [1, 0, 0] : [0, 0, 1],
      },
    },
    axis: "x",
  });
  ALL.push(id);
};
if (H33) {
  const XF = H.xf ?? 0.019; // the rear bracket block's side (W: 38 mm wide)
  const XR = H.xr ?? 0.015; // the trigger housing's side (W: 30 mm wide)
  const T = H.t ?? 0.0015; // plate thickness
  // the sheet's middle line seen from above: front leaf, joggle, rear leaf (side px along, X)
  const jog: [number, number][] = H.jog ?? [
    [436, XF + T / 2],
    [514, XF + T / 2],
    [531, XR + T / 2],
    [572, XR + T / 2],
  ];
  add("h33_strip", "bar", "form", [], {
    section: { rect: [H.stripH ?? 0.04, T] },
    path: {
      points: jog.map(([x, X]) => px(x, H.stripY ?? 482, X)),
      radius: H.jogR ?? 0.003,
    },
  });
  add("h33_outline", "profile", "form", [], {
    outline: pxLoop(
      H.outline ?? [
        [447, 453],
        [478, 436],
        [553, 431],
        [567, 447],
        [567, 480],
        [547, 497],
        [527, 487],
        [521, 505],
        [488, 530],
        [468, 512],
        [443, 481],
      ],
      H.arcs ?? {
        3: [564, 436],
        5: [561, 493],
        6: [533, 493],
        8: [507, 526],
        9: [472, 522],
        11: [439, 466],
      },
    ),
    plane: "left",
    width: 0.02,
    centre: 0.016,
    across: "flat",
  });
  add("h33_leaf", "intersect", "form", ["h33_strip", "h33_outline"], {});
  ALL.push("h33_leaf");
  // the rear bracket block ends where the plate steps down (its traced outline runs on under the
  // rear leaf, which would bury it): the block cut from the step rearwards
  if (H.trim !== false) {
    add("h33_trimbox", "profile", "form", [], {
      outline: rectLeft(H.trimX ?? 523, 380, 560, 520),
      plane: "left",
      width: 0.06,
      across: "flat",
    });
    add(
      "h33_trim",
      "cut",
      "features",
      [part("fg_bracket_rear"), "h33_trimbox"],
      {},
    );
    head.set("fg_bracket_rear", "h33_trim");
  }
  // the bolts: a raised ring (rounded outer edge, counterbore inside) round a socket head
  const ring: number[][] = H.ring ?? [
    [0, 0],
    [0, 4.9],
    [0.8, 4.9],
    [1.2, 4.5],
    [1.2, 3.7],
    [0.5, 3.3],
    [0.5, 2.8],
    [0.9, 2.8],
    [1.05, 2.6],
    [1.05, 0],
  ];
  const bolts: [number, number, number][] = H.bolts ?? [
    [455, 467, XF + T],
    [488, 513, XF + T],
    [547, 479, XR + T],
  ];
  bolts.forEach(([x, y, X], k) => {
    turned(`h33_bolt_${k}`, px(x, y, X - 0.0002), "x", ring);
    // the hex socket in the head's top: shallow detail, left out of the plain build and baked.
    // A pocket on the turned head's top face lands mirrored across X = 0 (P2.33b tool stop 1),
    // so the socket is cut by a hex prism stated in place
    if (H.hex !== false) {
      const r = (H.hexR ?? 1.5) / 1000;
      const top = X - 0.0002 + 0.00105;
      const dep = H.hexDepth ?? 0.0009;
      add(`h33_hexp_${k}`, "extrude", "form", [], {
        section: {
          start: [r, 0],
          segments: [1, 2, 3, 4, 5].map((i) => ({
            to: [
              r * Math.cos((i * Math.PI) / 3),
              r * Math.sin((i * Math.PI) / 3),
            ],
          })),
          close: true,
          frame: {
            origin: px(x, y, top - dep),
            xDir: [0, 0, 1],
            normal: [1, 0, 0],
          },
        },
        distance: dep + 0.0005,
      });
      add(
        `h33_hex_${k}`,
        "cut",
        "features",
        [part(`h33_bolt_${k}`), `h33_hexp_${k}`],
        {},
      );
      head.set(`h33_bolt_${k}`, `h33_hex_${k}`);
    }
  });
  // the knuckle: a dark block on the front leaf, its barrel along the weapon, the pin through it
  const XK = H.xk ?? XF + T + 0.0034;
  const KY = H.ky ?? 452;
  add("h33_link", "profile", "form", [], {
    outline: pxLoop(
      H.link ?? [
        [495, 408],
        [520, 408],
        [523, 440],
        [524, 452],
        [490, 452],
        [492, 440],
      ],
      H.linkArcs ?? {},
    ),
    plane: "left",
    width: H.linkW ?? 0.006,
    centre: XK,
    across: { round: H.linkRound ?? 0.0015 },
  });
  ALL.push("h33_link");
  const rodAt = (id: string, st: [number, number][], y: number, X: number) => {
    add(id, "body", "form", [], {
      along: "z",
      stations: st
        .map(([x, r], k) => ({
          at: Z(x),
          name: `s${k}`,
          section: { circle: { center: [X, Y(y)], radius: r } },
        }))
        .sort((a, b) => a.at - b.at)
        .map((s, k) => ({ ...s, name: `s${k}` })),
    });
    ALL.push(id);
  };
  rodAt(
    "h33_knuckle",
    H.knuckle ?? [
      [487, 0.0036],
      [525, 0.0036],
    ],
    KY,
    XK,
  );
  rodAt(
    "h33_pin",
    H.pin ?? [
      [482, 0.0017],
      [484.5, 0.0017],
      [485, 0.0012],
      [527, 0.0012],
      [527.5, 0.0017],
      [530, 0.0017],
    ],
    KY,
    XK,
  );
  // the eye: a wheel on an axis along the weapon (the side sees its rim as an upright bar with
  // light bands across it; both obliques see its round face and the hole), on an arm of the block
  turned(
    "h33_eye",
    px(H.eyeX ?? 508, H.eyeY ?? 401, H.eyeXK ?? XK),
    "z",
    H.eye ?? [
      [-3.4, 2.4],
      [-3.4, 6.7],
      [-2.6, 7.5],
      [2.6, 7.5],
      [3.4, 6.7],
      [3.4, 2.4],
      [2.8, 1.8],
      [-2.8, 1.8],
    ],
  );
  // the wire loop: legs from the pin's ends, its bottom bar swung out from the plate
  const DX = H.loopOut ?? 0.006;
  add("h33_loop", "bar", "form", [], {
    section: { circle: { center: [0, 0], radius: H.loopR ?? 0.00075 } },
    path: {
      points: (
        H.loop ?? [
          [489, 438, 0],
          [489, 483, DX],
          [526, 483, DX],
          [526, 438, 0],
        ]
      ).map(([x, y, d]: number[]) => px(x!, y!, XK + d!)),
      radius: H.loopBend ?? 0.0015,
    },
  });
  ALL.push("h33_loop");
}
// P2.33d: the butt pad with its bracket restated as whole pieces (P33=1; P33D JSON overrides).
// The pad: a hard shell (the side outline from the straight front to the rim curve, rounded
// across) and a cushion behind it (the fabric: the band between the rim curve and the concave
// rear, a little narrower, rounded across), two bolts in the cushion's rear face. The bracket: a
// web between two upright strips, the rear strip with the screws and a diagonal top stepping down
// to a thinner tab with a hole; the channel between the strips holds two latch strips with a
// screw each, at the heights of the two rods that run forward into the stock's upright.
const P33 = !!process.env.P33;
const Q = JSON.parse(process.env.P33D ?? "{}");
if (P33) {
  /** A profile in the left plane: picture loop, full width, centre X, across. */
  const prof = (
    id: string,
    pts: [number, number][],
    arcs: Record<number, [number, number]>,
    width: number,
    across: unknown,
    centre = 0,
    extra: object = {},
  ) => {
    add(id, "profile", "form", [], {
      outline: pxLoop(pts, arcs),
      plane: "left",
      width,
      ...(centre ? { centre } : {}),
      across,
      ...extra,
    });
    ALL.push(id);
  };
  // the shell: straight front, the top curling forward, the rim curve behind, a bevelled foot
  prof(
    "p33_shell",
    Q.shell ?? [
      [1481, 262],
      [1500, 213],
      [1538, 212],
      [1531, 224],
      [1518, 323],
      [1549, 462],
      [1550, 488],
      [1500, 488],
      [1481, 466],
    ],
    Q.shellArcs ?? {
      1: [1485, 226],
      3: [1537, 216],
      4: [1522, 270],
      5: [1527, 410],
      8: [1486, 480],
    },
    Q.shellW ?? 0.044,
    Q.shellAcross ?? { round: 0.005 },
  );
  // the cushion: from inside the shell to the concave fabric rear, its ends tucked in
  prof(
    "p33_cushion",
    Q.cushion ?? [
      [1522, 219],
      [1546, 222],
      [1536, 330],
      [1557, 458],
      [1546, 470],
      [1520, 410],
      [1511, 323],
    ],
    Q.cushionArcs ?? {
      1: [1540, 217],
      2: [1541, 272],
      3: [1543, 402],
      4: [1556, 467],
      5: [1527, 445],
      6: [1513, 370],
      7: [1514, 270],
    },
    Q.cushionW ?? 0.04,
    Q.cushionAcross ?? { round: 0.006 },
  );
  // the bracket: web, front strip, rear strip with the diagonal top
  const XW = Q.web ?? 0.01; // the channel floor
  const XS = Q.strip ?? 0.015; // the rear strip's face
  prof(
    "p33_web",
    Q.webPts ?? [
      [1394, 298],
      [1480, 298],
      [1480, 457],
      [1394, 457],
    ],
    {},
    2 * XW,
    "flat",
  );
  prof(
    "p33_front",
    Q.frontPts ?? [
      [1394, 298],
      [1402, 298],
      [1402, 460],
      [1394, 460],
    ],
    {},
    2 * (Q.front ?? 0.0145),
    { chamfer: 0.0006 },
  );
  prof(
    "p33_strip",
    Q.stripPts ?? [
      [1432, 300],
      [1467, 243],
      [1480, 241],
      [1480, 457],
      [1432, 457],
    ],
    {},
    2 * XS,
    { chamfer: Q.stripChamfer ?? 0.001 },
  );
  // the tab: a thinner plate under the diagonal, with a hole through
  prof(
    "p33_tabp",
    Q.tabPts ?? [
      [1432, 302],
      [1432, 251],
      [1439, 243],
      [1469, 243],
    ],
    {},
    2 * (Q.tab ?? 0.0125),
    { chamfer: 0.0006 },
  );
  if (Q.hole !== false) {
    const [hx, hy, hr] = Q.hole ?? [1443, 253, 0.002];
    // along x the section is drawn in the left plane: its x runs toward the butt (U)
    const c = { circle: { center: [U(hx), Y(hy)], radius: hr } };
    add("p33_holep", "body", "form", [], {
      along: "x",
      stations: [
        { at: -0.03, name: "a", section: c },
        { at: 0.03, name: "b", section: c },
      ],
    });
    add("p33_tab", "cut", "features", ["p33_tabp", "p33_holep"], {});
  } else add("p33_tab", "union", "features", ["p33_tabp"], {});
  ALL.splice(ALL.indexOf("p33_tabp"), 1, "p33_tab");
  // the latch strips across the channel at the rods' heights
  const LY: number[] = Q.latchY ?? [323, 422];
  LY.forEach((y, k) =>
    prof(
      `p33_latch_${k}`,
      Q.latchPts ?? [
        [1401, y - 13],
        [1429, y - 13],
        [1429, y + 13],
        [1401, y + 13],
      ],
      {},
      2 * (Q.latch ?? 0.0125),
      { chamfer: 0.0005 },
    ),
  );
  // the rods: from inside the stock's upright into the bracket, under the latches
  LY.forEach((y, k) => {
    const c = { circle: { center: [0, Y(y)], radius: Q.rodR ?? 0.004 } };
    add(`p33_rod_${k}`, "body", "form", [], {
      along: "z",
      stations: [
        { at: Z(Q.rodTo ?? 1440), name: "a", section: c },
        { at: Z(Q.rodFrom ?? 1370), name: "b", section: c },
      ],
    });
    ALL.push(`p33_rod_${k}`);
  });
  // screws: two in the rear strip, one in each latch (a dark seat ring round a domed head)
  const screw: number[][] = Q.screw ?? [
    [0, 0],
    [0, 2.3],
    [0.15, 2.3],
    [0.15, 1.6],
    [0.5, 1.55],
    [0.75, 1.25],
    [0.75, 0],
  ];
  const screwL: number[][] = Q.screwL ?? [
    [0, 0],
    [0, 2.8],
    [0.15, 2.8],
    [0.15, 2.1],
    [0.55, 2.05],
    [0.85, 1.7],
    [0.85, 0],
  ];
  const SC: [number, number, number, number[][]][] = Q.screws ?? [
    [1450, 323, XS, screw],
    [1450, 422, XS, screw],
    [1415, 323, Q.latch ?? 0.0125, screwL],
    [1415, 422, Q.latch ?? 0.0125, screwL],
  ];
  SC.forEach(([x, y, X, p], k) => {
    turned(`p33_screw_${k}`, px(x, y, X - 0.0001), "x", p);
    // Q.hex: a hex socket in the head's top (shallow detail: left out of the plain build, baked);
    // a prism stated in place and cut, as P2.33b's (a pocket on a turned face lands mirrored)
    if (Q.hex) {
      const top = X - 0.0001 + p[p.length - 1]![0]! / 1000;
      const r = (k < 2 ? Q.hex[0] : Q.hex[1]) / 1000;
      const dep = Q.hexDepth ?? 0.0006;
      add(`p33_hexp_${k}`, "extrude", "form", [], {
        section: {
          start: [r, 0],
          segments: [1, 2, 3, 4, 5].map((i) => ({
            to: [
              r * Math.cos((i * Math.PI) / 3),
              r * Math.sin((i * Math.PI) / 3),
            ],
          })),
          close: true,
          frame: {
            origin: px(x, y, top - dep),
            xDir: [0, 0, 1],
            normal: [1, 0, 0],
          },
        },
        distance: dep + 0.0005,
      });
      add(
        `p33_hex_${k}`,
        "cut",
        "features",
        [part(`p33_screw_${k}`), `p33_hexp_${k}`],
        {},
      );
      head.set(`p33_screw_${k}`, `p33_hex_${k}`);
    }
  });
  // the two bolts in the cushion's rear face: a countersunk ring round a domed head
  const BO: [number, number][] = Q.bolts ?? [
    [1540, 290],
    [1543, 410],
  ];
  // Q.csk: a cone cut into the cushion round each bolt (a bright countersink), then the head
  // sits at its floor ([h, r] mm along +Z from the bolt point: negative is outward)
  if (Q.csk)
    BO.forEach(([x, y], k) => {
      add(`p33_cskp_${k}`, "revolve", "form", [], {
        section: {
          ...mmLoop(Q.csk),
          frame: {
            origin: px(x, y, Q.boltX ?? 0),
            xDir: [0, 0, 1],
            normal: [1, 0, 0],
          },
        },
        axis: "x",
      });
      add(
        `p33_csk_${k}`,
        "cut",
        "features",
        [part("p33_cushion"), `p33_cskp_${k}`],
        {},
      );
      head.set("p33_cushion", `p33_csk_${k}`);
    });
  BO.forEach(([x, y], k) =>
    turned(
      `p33_bolt_${k}`,
      px(x, y, Q.boltX ?? 0),
      "z",
      Q.bolt ?? [
        [2, 0],
        [2, 3.2],
        [0, 3.2],
        [-0.3, 2.6],
        [-0.3, 1.8],
        [-0.5, 1.2],
        [-0.5, 0],
      ],
    ),
  );
  // the stock's upright ends where the channel begins (its traced block runs on under it)
  if (Q.trim !== false) {
    add("p33_trimbox", "profile", "form", [], {
      outline: rectLeft(Q.trimX ?? 1398, 270, 1450, Q.trimY ?? 462),
      plane: "left",
      width: 0.06,
      across: "flat",
    });
    add("p33_trim", "cut", "features", [part("upright"), "p33_trimbox"], {});
    head.set("upright", "p33_trim");
  }
}
// ================================================================ P2.34: the parts put back
const PUT = !!process.env.PUT;
/** Triangle-budget levers (P2.34): fewer teeth on the gear, fewer segments on the bent tubes. */
const B34 = JSON.parse(process.env.B34 ?? "{}");
const dropped34: string[] = [];
if (PUT) {
  // 1. the stand-ins each part replaces (the part handovers' "put back" lists)
  const DROP = new Set<string>([
    // top housing (P2.33c): the housing, its features, the hinge rods in its notch
    ...["housing", "hs_win", "hs_ribs", "hs_slot_a", "hs_slot_b", "hs_tab"],
    ...["hs_bead", "hs_lip", "hs_btn_rec", "hs_btn", "hs_btn_c", "hs_break"],
    ...["hinge_0", "hinge_1", "hcap_a_0", "hcap_b_0", "hcap_a_1", "hcap_b_1"],
    // front block (P2.33e); rod_slot is restated in place (its takers on `lower` stay)
    ...["front_plate", "front_block", "muzzle", "coil", "drum", "barrel"],
    ...["pipe_1", "pipe_2", "pipe_3", "rod", "fp_ring_1", "fp_ring_2"],
    ...["mz1", "mz2", "fp_sl2", "drum_rings", "coil_rings", "coil_teeth"],
    // butt pad (P2.33d): the slab pad, its block bracket, the struts, their stand-in bolts
    ...["butt_pad", "pad_bracket", "strut_1", "strut_2"],
    ...["f10", "f10s", "f11", "f11s"],
    // stock frame (P2.33f): the frame, its rim, the upright, the clips, their stand-in bolts
    ...["frame", "rim", "rim_tex", "upright", "c_clip_a", "c_clip_b"],
    ...["f8", "f8s", "f9", "f9s"],
    // grip (P2.33a, P2.33g): the hard handle with the lower arm, its foot, pin and features
    ...["grip_shell", "grip_foot", "ft_pin", "ft_slot", "ft_bar", "f7", "f7s"],
    ...["f4", "f4s", "p_selector", "p_sel_rec", "p_sel_sw", "g_tex"],
    ...["g_panel", "inlay_g", "fastener_4"],
    ...(process.env.DROPX ?? "").split(",").filter(Boolean),
  ]);
  const repl = new Map<string, string | null>();
  const res = (i: string): string | null => {
    let x: string | null = i;
    while (x !== null && repl.has(x)) x = repl.get(x)!;
    return x;
  };
  for (let k = 0; k < steps.length; k++) {
    const s = steps[k]!;
    if (DROP.has(s.id)) {
      repl.set(s.id, s.inputs.length ? res(s.inputs[0]!) : null);
      dropped34.push(s.id);
      steps.splice(k--, 1);
      continue;
    }
    const ins = s.inputs.map(res);
    if (ins.some((x) => x === null))
      throw new Error(
        `P2.34: ${s.id} takes a dropped body (${s.inputs.join(", ")}); drop it too`,
      );
    s.inputs = ins as string[];
  }
  for (let k = ALL.length - 1; k >= 0; k--) {
    const r = res(part(ALL[k]!));
    if (r === null || DROP.has(ALL[k]!)) ALL.splice(k, 1);
  }
  for (const [n, h] of [...head.entries()]) {
    const r = res(h);
    if (r === null || DROP.has(n)) head.delete(n);
    else head.set(n, r);
  }
  console.log(`P2.34 dropped ${dropped34.length}: ${dropped34.join(" ")}`);

  const body34 = (id: string, kind: string, params: unknown) => {
    add(id, kind, "form", [], params);
    ALL.push(id);
  };
  const feat34 = (id: string, kind: string, host: string, params: unknown) => {
    add(id, kind, "features", [part(host)], params);
    head.set(host, id);
  };
  /** A round body along Z through side-picture stations [x, radius m] at picture y, X. */
  const rod34 = (id: string, st: [number, number][], y: number, X = 0) => {
    add(id, "body", "form", [], {
      along: "z",
      stations: st
        .map(([x, r]) => ({
          at: Z(x),
          section: { circle: { center: [X, Y(y)], radius: r } },
        }))
        .sort((a, b) => a.at - b.at)
        .map((s, k) => ({ ...s, name: `s${k}` })),
    });
    ALL.push(id);
  };
  /** A turned body: profile [height along axis, radius] in mm, arcs by segment. */
  const turned34 = (
    id: string,
    at0: [number, number, number],
    axis: "x" | "y" | "z",
    prof: number[][],
    arcs: Record<number, number[]> = {},
  ) => {
    add(id, "revolve", "form", [], {
      section: {
        ...mmLoop(prof, arcs),
        frame: {
          origin: at0,
          xDir: axis === "x" ? [1, 0, 0] : axis === "y" ? [0, 1, 0] : [0, 0, 1],
          normal: axis === "z" ? [1, 0, 0] : [0, 0, 1],
        },
      },
      axis: "x",
    });
    ALL.push(id);
  };
  const hexPrism = (
    id: string,
    x: number,
    y: number,
    X: number,
    r: number,
    dep: number,
  ) =>
    add(id, "extrude", "form", [], {
      section: {
        start: [r, 0],
        segments: [1, 2, 3, 4, 5].map((i) => ({
          to: [
            r * Math.cos((i * Math.PI) / 3),
            r * Math.sin((i * Math.PI) / 3),
          ],
        })),
        close: true,
        frame: { origin: px(x, y, X), xDir: [0, 0, 1], normal: [1, 0, 0] },
      },
      distance: dep + 0.0005,
    });

  // 2. the top housing: P2.33c's statements at round 6 (the round's values written out);
  // P2.38: H36=1 takes P2.36a's restated housing instead (housing36() below, HSEC as a6.env)
  if (process.env.H36) housing36(body34, feat34, add);
  else {
    const hw = 0.023,
      hl = 0.0215,
      ht = 0.0105,
      yB = 103,
      yL = 98,
      yT = 34;
    const section = {
      start: [-hw, Y(240)],
      segments: [
        { to: [hw, Y(240)] },
        { to: [hw, Y(yB)] },
        { to: [hl, Y(yL)] },
        { to: [ht, Y(yT)] },
        { to: [ht, Y(-5)] },
        { to: [-ht, Y(-5)] },
        { to: [-ht, Y(yT)] },
        { to: [-hl, Y(yL)] },
        { to: [-hw, Y(yB)] },
      ],
      close: true,
    };
    body34("housing", "profile", {
      outline: { ref: "housing2" },
      width: 2 * hw,
      across: { section },
    });
    feat34("hs_notch", "pocket", "housing", {
      face: "left",
      outline: { rect: [L(13), L(74)] },
      at: at(627.5, 153),
      depth: 0.007,
    });
    feat34("hs_frame", "boss", "housing", {
      face: "housing:side_left",
      outline: { ref: "hs_window", offset: 0.0011, ring: true },
      height: 0.0007,
    });
    feat34("hs_win", "pocket", "housing", {
      outline: { ref: "hs_window", offset: -0.0002 },
      depth: 0.005,
      allow_overlap: true,
    });
    feat34("hs_slider", "boss", "housing", {
      face: "hs_win:floor.left",
      outline: pxLoop([
        [466, 122],
        [596, 122],
        [607, 133],
        [607, 170],
        [597, 180],
        [466, 180],
        [462, 176],
        [462, 126],
      ]),
      at: at(534.5, 151),
      height: 0.0045,
      slope: 20,
      allow_overlap: true,
    });
    feat34("hs_slats", "pattern", "housing", {
      on: "hs_slider:top.left",
      feature: {
        kind: "boss",
        outline: { slot: [L(44), 0.0027] },
        height: 0.0028,
        turn: 90,
        slope: 10,
      },
      layout: {
        type: "row",
        from: [U(495) - U(531), 0],
        to: [U(568) - U(531), 0],
        count: 4,
      },
      one_side: true,
    });
    feat34("hs_rail", "boss", "housing", {
      face: "hs_win:floor.left",
      outline: { slot: [L(128), L(10)] },
      at: at(540, 193),
      height: 0.002,
      allow_overlap: true,
    });
    // the roller on the near side (P2.33c) and, put back, the same pin on the far side
    for (const [id, X] of [
      ["hs_roller", hw + 0.0008],
      ["hs_roller_r", -(hw + 0.0008)],
    ] as const)
      feat34(id, "pin", "housing", {
        from: px(627.5, 122, X),
        to: px(627.5, 186, X),
        d: 0.0058,
        ends: "heads",
        head: { d: 0.0062, h: 0.0024 },
      });
    feat34("hs_slot_a", "pocket", "housing", {
      face: "housing:side_left",
      outline: { slot: [L(168), L(10)] },
      at: at(348, 109),
      depth: 0.003,
    });
    feat34("hs_slot_b", "pocket", "housing", {
      outline: { ref: "hs_slot_b" },
      depth: 0.0015,
    });
    feat34("hs_tab", "boss", "housing", {
      face: "hs_slot_a:floor.left",
      outline: { rounded: [0.011, 0.0028, 0.001] },
      at: at(283, 109),
      height: 0.0038,
      allow_overlap: true,
    });
    feat34("hs_bead", "boss", "housing", {
      face: "hs_slot_b:floor.left",
      outline: { rounded: [0.0075, 0.0038, 0.0016] },
      at: at(264, 195),
      height: 0.0022,
      allow_overlap: true,
    });
    feat34("hs_btn", "fastener", "housing", {
      face: "housing:section.3",
      kind: "slot",
      d: 0.0062,
      head_h: 0.0012,
      seat: { window: [0.0112, 0.0112], depth: 0.0012 },
      at: [px(576, 52, ht + ((hl - ht) * (52 - yT)) / (yL - yT))],
    });
    feat34("hs_break", "panel_line", "housing", {
      on: ["housing:side_left"],
      points: [px(262, 212, hw), px(600, 212, hw)],
      width: 0.0007,
      depth: 0.0004,
    });
  }

  // 3. the front block: P2.33e's statements at round 6 (no context; the base's receiver, lower,
  // tube and flutes are the neighbours)
  {
    const WP = 0.026,
      WB = 0.022,
      WM = 0.024;
    body34("front_plate", "profile", {
      outline: { ref: "front_plate" },
      width: WP,
      across: { chamfer: 0.0015 },
    });
    const ringProf = (R: number, H: number): number[][] => [
      [0, 0],
      [0, R],
      [H - 0.5, R],
      [H, R - 0.5],
      [H, R - 1.3],
      [H - 0.7, R - 1.7],
      [H - 0.7, 2.75],
      [H - 0.3, 2.75],
      [H - 0.15, 2.55],
      [H - 0.15, 0],
    ];
    for (const [id, x, y, R] of [
      ["fp_ring_1", 96.2, 109.5, 4.7],
      ["fp_ring_2", 176.9, 134.1, 5.0],
    ] as const) {
      const X0 = WP / 2 - 0.0002;
      const H = 2.2;
      turned34(id, px(x, y, X0), "x", ringProf(R, H));
      const top = X0 + (H - 0.15) / 1000;
      hexPrism(`${id}_hexp`, x, y, top - 0.0009, 0.0014, 0.0009);
      add(`${id}_hex`, "cut", "features", [part(id), `${id}_hexp`], {});
      head.set(id, `${id}_hex`);
    }
    feat34("fp_pocket", "pocket", "front_plate", {
      face: "left",
      outline: { slot: [L(27), L(14)] },
      at: at(138, 112),
      depth: 0.0012,
    });
    {
      const r = 1.7,
        h = 4.2;
      turned34(
        "fp_cap",
        px(138, 112, WP / 2 - 0.0012 + r / 1000 - 0.0004),
        "z",
        [
          [-h, 0],
          [-h + r, r],
          [h - r, r],
          [h, 0],
        ],
        {
          1: [-h + r - r * Math.SQRT1_2, r * Math.SQRT1_2],
          3: [h - r + r * Math.SQRT1_2, r * Math.SQRT1_2],
        },
      );
    }
    body34("front_block", "profile", {
      outline: { ref: "front_block" },
      width: WB,
      across: { chamfer: 0.001 },
    });
    add("fb_notchp", "profile", "form", [], {
      outline: pxLoop([
        [40, 138],
        [70, 138],
        [70, 164],
        [40, 164],
      ]),
      plane: "left",
      width: 0.04,
      across: "flat",
    });
    add("fb_notch", "cut", "features", [part("front_block"), "fb_notchp"], {});
    head.set("front_block", "fb_notch");
    feat34("fb_lobe", "boss", "front_block", {
      face: "left",
      outline: { rounded: [L(46), L(38), L(7)] },
      at: at(83, 184.5),
      height: 0.0006,
      slope: 40,
      allow_overlap: true,
    });
    feat34("fb_slot", "pocket", "front_block", {
      face: "left",
      outline: { slot: [L(30), L(7)] },
      at: at(90, 153.5),
      depth: 0.0015,
    });
    body34("muzzle", "profile", {
      outline: { ref: "muzzle" },
      width: WM,
      across: { chamfer: 0.0015 },
    });
    feat34("mz_panel", "boss", "muzzle", {
      face: "left",
      outline: pxLoop([
        [27, 223],
        [125, 223],
        [125, 256],
        [133, 268],
        [27, 268],
      ]),
      at: at(80, 245.5),
      height: 0.0012,
      slope: 30,
    });
    for (const [k, n] of ["mz_open_1", "mz_open_2"].entries())
      feat34(`mz${k + 1}`, "opening", "muzzle", {
        outline: { ref: n },
        depth: "through",
        allow_overlap: true,
      });
    for (const [k, x0, x1] of [
      [1, 35, 64],
      [2, 74, 93],
    ] as const) {
      add(`mz_notchp${k}`, "profile", "form", [], {
        outline: pxLoop([
          [x0, 200],
          [x1, 200],
          [x1, 247],
          [x0, 247],
        ]),
        plane: "left",
        width: WM - 2 * 0.0018,
        across: "flat",
      });
      add(
        `mz_notch${k}`,
        "cut",
        "features",
        [part("muzzle"), `mz_notchp${k}`],
        {},
      );
      head.set("muzzle", `mz_notch${k}`);
    }
    feat34("mz_rail", "boss", "muzzle", {
      face: "mz_panel:top.left",
      allow_overlap: true,
      outline: { slot: [L(91), L(7)] },
      at: at(76, 260),
      height: 0.0022,
      slope: 20,
    });
    rod34(
      "mz_lip",
      [
        [30, 0.0024],
        [34, 0.0032],
        [138, 0.0032],
        [142, 0.0024],
      ],
      283.5,
      WM / 2 - 0.004,
    );
    for (const [k, x] of [51, 81].entries())
      feat34(`mz_lug${k}`, "boss", "muzzle", {
        face: "mz_panel:top.left",
        outline: { polygon: 6, size: L(8) },
        at: at(x, 251.5),
        height: 0.0012,
        slope: 20,
        allow_overlap: true,
      });
    rod34(
      "barrel",
      [
        [140, 0.009],
        [170, 0.009],
      ],
      252,
    );
    rod34(
      "drum",
      [
        [192, 0.0142],
        [278, 0.0142],
      ],
      255,
    );
    add("coil_ring", "toothed_ring", "form", [], {
      d: 0.0336,
      width: 0.0095,
      teeth: B34.teeth ?? 32,
      tooth_h: 0.0024,
      slant: 22,
      section: "round",
      bore: 0.017,
      axis: [px(179.5, 253), px(170, 253)],
    });
    ALL.push("coil_ring");
    rod34(
      "collar",
      [
        [242, 0.0152],
        [251, 0.0152],
      ],
      255,
    );
    body34("saddle", "profile", {
      outline: pxLoop([
        [249, 221],
        [281, 221],
        [283, 226],
        [283, 270],
        [279, 276],
        [249, 276],
      ]),
      plane: "left",
      width: 0.007,
      centre: 0.0142 + 0.0005,
      across: { round: 0.0015 },
    });
    feat34("saddle_win", "pocket", "saddle", {
      face: "saddle:side_left",
      outline: { rect: [L(22), L(41)] },
      at: at(265, 248),
      depth: 0.0025,
      symmetry: "none",
    });
    body34("clip", "profile", {
      outline: pxLoop([
        [255, 229],
        [274, 229],
        [274, 266],
        [255, 266],
      ]),
      plane: "left",
      width: 0.003,
      centre: 0.0142 + 0.0024,
      across: { chamfer: 0.0004 },
    });
    for (const [k, y] of [236, 247.5, 259].entries())
      feat34(`clip_sl${k}`, "pocket", "clip", {
        face: "clip:side_left",
        outline: { rect: [L(13), L(6)] },
        at: at(264.5, y),
        depth: 0.0012,
        symmetry: "none",
      });
    {
      const Xt = WB / 2 + 0.0013;
      const tubes: [number, number, number][] = [
        [115, 170, 0.0085],
        [123, 178, 0.0059],
        [131, 186, 0.0033],
        [139, 194, 0.0015],
      ];
      tubes.forEach(([xv, yh, rb], k) =>
        body34(`pipe_${k + 1}`, "bar", {
          section: { circle: { center: [0, 0], radius: 0.00115 } },
          path: {
            points: [px(xv, 222, Xt), px(xv, yh, Xt), px(262, yh, Xt)],
            radius: rb,
          },
        }),
      );
    }
    // the long capsule's pocket on the lower band: the base's rod_slot restated in place
    const rs = steps.find((s) => s.id === "rod_slot");
    if (!rs) throw new Error("P2.34: no rod_slot on lower to restate");
    rs.params = {
      face: "left",
      outline: { slot: [L(245), L(31)] },
      at: at(260, 325),
      depth: 0.003,
    };
    {
      const rm = 4.6;
      const Xr = 0.0142 - 0.0018;
      const h = L(376 - 153) * 500 + rm;
      turned34(
        "rod",
        px((153 + 376) / 2, 325, Xr),
        "z",
        [
          [-h, 0],
          [-h + rm, rm],
          [h - rm, rm],
          [h, 0],
        ],
        {
          1: [-h + rm - rm * Math.SQRT1_2, rm * Math.SQRT1_2],
          3: [h - rm + rm * Math.SQRT1_2, rm * Math.SQRT1_2],
        },
      );
    }
  }

  // 4. the stock frame as one plate (P2.33f g10) and 5. the grip foot (P2.33g s2): their own
  // statement functions, the steps added to this document (their union and finish left out)
  // P2.38: the frame g10 with FRAMEX (JSON, fields set on the round: P2.35's g11 is
  // {"pad":null,"taper":[[925,26],[1340,17.6]]}); the grip from P2.36b's grip.ts (GRIP36=1, round
  // GRIP_ROUND, b7: the foot as two halves over a core, its bold statements)
  const F = await import("../P2.33f/frame.ts");
  const G: any = process.env.GRIP36
    ? await import("../P2.36b/grip.ts")
    : await import("../P2.33g/grip.ts");
  const fst = {
    ...F.statements(process.env.FRAME_ROUND ?? "g10"),
    ...JSON.parse(process.env.FRAMEX ?? "{}"),
  };
  const fsteps = frameSteps34(fst);
  const gst = G.statements(process.env.GRIP_ROUND ?? "s2");
  const footSt =
    gst.foot.bold && G.boldSteps
      ? G.boldSteps(gst.foot.bold)
      : G.footSteps(gst.foot);
  for (const [tag, list] of [
    ["frame", fsteps],
    ["foot", footSt],
  ] as const) {
    const uni = (list as any[]).find((s: any) => s.kind === "union")!;
    for (const s of list as any[]) {
      if (s.kind === "union" || s.kind === "finish") continue;
      add(s.id, s.kind, s.stage as Stage, s.inputs, s.params);
    }
    for (const h of uni.inputs) ALL.push(h);
    console.log(
      `P2.34 ${tag}: ${list.length - 2} steps, bodies ${uni.inputs.join(" ")}`,
    );
  }
  (globalThis as any).P34 = {
    gst,
    footIds: new Set(footSt.map((s: any) => s.id)),
  };
  // the detail statements of the parts (baked: dropped from the plain build)
  (globalThis as any).P34.detail = [
    ...(fst.stitch ? ["stitch"] : []),
    ...gst.foot.detail.filter((x: string) =>
      footSt.some((s: any) => s.id === x),
    ),
  ];
  // one id per step
  const seen = new Set<string>();
  for (const s of steps) {
    if (seen.has(s.id)) throw new Error(`P2.34: step id ${s.id} twice`);
    seen.add(s.id);
  }
}
// ================================================================ P2.36c: the receiver restated
// RX36=<file.json>: the receiver side plates (receiver, shroud, cheek, notch block) restated with
// swells across and zones raised or sunk; the statements are read from the round file (picture
// pixels of the side view, widths and depths in metres). See rx36() below.
if (process.env.RX36)
  rx36(JSON.parse(fs.readFileSync(process.env.RX36, "utf8")));
// P2.38: RX38=<a.json>,<b.json>: further rounds in the same form (bodies added, neighbours'
// statements set or restated, features dropped), applied in order after RX36
for (const f of (process.env.RX38 ?? "").split(",").filter(Boolean))
  rx36(JSON.parse(fs.readFileSync(f, "utf8")));
// P2.30: FG_ONLY=1 keeps the foregrip's bodies and every step they need
// P2.33b: KEEP=a,b keeps those bodies (a part and its neighbours) and every step they need
const FG_KEEP = process.env.KEEP
  ? process.env.KEEP.split(",")
  : ["foregrip", "fg_strip", "fg_base", "fg_tab"];
const ONLY_PART = !!(process.env.FG_ONLY || process.env.KEEP);
const inputs = (ONLY_PART ? ALL.filter((n) => FG_KEEP.includes(n)) : ALL).map(
  part,
);
if (ONLY_PART) {
  const need = new Set<string>(inputs);
  for (let k = steps.length - 1; k >= 0; k--)
    if (need.has(steps[k]!.id)) for (const i of steps[k]!.inputs) need.add(i);
  for (let k = steps.length - 1; k >= 0; k--)
    if (!need.has(steps[k]!.id)) steps.splice(k, 1);
}
// P2.38: MESH_RULES (JSON list of { match, tolerance?, angle? }) stated on the union as its
// `mesh` rules (P4.13); the build meshes with meshDocument
add("gun", "union", "features", inputs, {
  weld: 0.0008,
  ...(process.env.MESH_RULES
    ? { mesh: JSON.parse(process.env.MESH_RULES) }
    : {}),
});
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
const cad = await loadCad();
const docOf34 = (list: Step[]) =>
  addOps(
    createDoc({ name: "weapon", solids: [{ name: "w", kind: "exact" }] }).doc,
    list.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: s.stage,
      params: s.params as JsonObject,
      inputs: s.inputs,
      names: [],
    })),
  ).doc;
const doc = docOf34(steps);
if (process.env.DRY) {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(
    path.join(out, "recipe-dry.json"),
    JSON.stringify(steps, null, 1),
  );
  console.log(`dry: ${steps.length} steps, ${ALL.length} bodies in the union`);
  process.exit(0);
}
// P2.34: the body (form step) each step belongs to, along its first input
const stepOf = new Map(steps.map((s) => [s.id, s]));
const bodyOfOp = (id: string): string => {
  let s = stepOf.get(id);
  let guard = 0;
  while (s && s.stage !== "form" && s.inputs.length && guard++ < 500)
    s = stepOf.get(s.inputs[0]!);
  return s?.id ?? id;
};
// P2.34: the part each body was put back from (the triangle list per part)
const partOfBody = (b: string): string =>
  /^(housing|hs_)/.test(b)
    ? "housing"
    : /^(front_plate|front_block|muzzle|fp_|fb_|mz_|barrel|drum|coil_ring|collar|saddle|clip$|clip_sl|pipe_|rod$)/.test(
          b,
        )
      ? "front"
      : /^h33_/.test(b)
        ? "hinge"
        : /^p33_/.test(b)
          ? "pad"
          : /^(frame|band$|arm_pad|clip_[01]|upright|seat_|bolts_)/.test(b)
            ? "frame"
            : /^(foot|bar$|pin$|bolt_[lr]|bsock_|handle|sel_|screw_)/.test(b)
              ? "grip"
              : /^(foregrip|fg_|hw_fg|brass_fg)/.test(b)
                ? "foregrip"
                : "rest";
const tol = Number(process.env.MESH_TOL ?? 0.0002);
const ang = Number(process.env.MESH_ANG ?? 0.3);
type RM34 = {
  positions: Float64Array;
  triangles: Uint32Array;
  region: Uint32Array;
  regions: { name: string; op?: string }[];
  hardEdges: Uint32Array;
};
/** partMesh with the angle as an argument (P2.34: the triangle budget). */
const MB = await import("../../../../../src/core3d/hard/mesh-bodies.ts");
const PM = await import("../../../../../src/core3d/place/index.ts");
void MB;
const meshOf = (p: Part, d: { ops: any[] }): RM34 => {
  // P2.38: the document's mesh rules (params.mesh, P4.13) through meshDocument
  if (process.env.MESH_RULES) {
    const r = (PM as any).meshDocument(cad, p, d, {
      tolerance: tol,
      angle: ang,
    });
    for (const l of r.lines) console.log(l.slice(0, 1500));
    return r.mesh as unknown as RM34;
  }
  const names = p.names();
  const c = p.mesh(tol, ang);
  const index = new Map<string, number>();
  const regions: { name: string; op: string }[] = [];
  const faceRegion = names.map((n) => {
    if (!index.has(n)) {
      index.set(n, regions.length);
      regions.push({ name: n, op: n.split(":")[0]! });
    }
    return index.get(n)!;
  });
  const T = c.faceOfTriangle.length;
  const region = new Uint32Array(T);
  for (let t = 0; t < T; t++)
    region[t] = faceRegion[Math.max(0, c.faceOfTriangle[t]!)]!;
  return {
    positions: Float64Array.from(c.positions),
    triangles: Uint32Array.from(c.triangles),
    region,
    regions,
    hardEdges: new Uint32Array(0),
  };
};
const gb = (x: number) => `${(x / 2 ** 30).toFixed(2)} GB`;
const b = new HardBuilder(cad, {
  refs: tdoc,
  origin_px: ORIGIN,
  ...(process.env.DISK ? { disk: process.env.DISK } : {}),
});
const T0 = performance.now();
const run = async (d: typeof doc, tag: string): Promise<RM34> => {
  const t = performance.now();
  const r = await b.build(d, {
    ...partial,
    ...(process.env.FINISH === "later" ? { finish: "later" as const } : {}),
  });
  console.log(
    `== ${tag}: ${r.ran.length} ran of ${d.ops.length}, ${Math.round(performance.now() - t)} ms`,
  );
  for (const l of buildReply(r)) console.log(l.slice(0, 1500));
  const slow = [...r.ran].sort((x, y) => y.ms - x.ms).slice(0, 12);
  console.log(
    `slowest: ${slow.map((x) => `${x.id} ${(x.ms / 1000).toFixed(1)} s`).join(", ")}`,
  );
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
  const gun = r.results.get("gun");
  if (gun instanceof Part)
    for (const l of refLines(gun)) console.log(`union: ${l.slice(0, 1500)}`);
  const last = r.results.get(r.last!);
  if (!(last instanceof Part)) throw new Error(`${tag}: no part (${r.last})`);
  const rep = finishReport(last);
  if (rep) console.log(finishLine(rep));
  const tm = performance.now();
  const m = meshOf(last, d);
  console.log(
    `${tag}: meshed at ${tol * 1000} mm chord, ${ang} rad: ${m.region.length} triangles, ${Math.round(performance.now() - tm)} ms`,
  );
  return m;
};
const concat34 = (ms: RM34[]): RM34 => {
  const pos: number[] = [],
    tri: number[] = [],
    reg: number[] = [],
    regions: { name: string; op?: string }[] = [];
  for (const m of ms) {
    const v0 = pos.length / 3,
      r0 = regions.length;
    for (const p of m.positions) pos.push(p);
    for (const t of m.triangles) tri.push(t + v0);
    for (const r of m.region) reg.push(r + r0);
    regions.push(
      ...m.regions.map((x) => ({ name: x.name, op: x.name.split(":")[0]! })),
    );
  }
  return {
    positions: new Float64Array(pos),
    triangles: new Uint32Array(tri),
    region: new Uint32Array(reg),
    regions,
    hardEdges: new Uint32Array(0),
  };
};
/** Only the triangles whose region passes; vertices compacted. */
const keepTris = (m: RM34, ok: (name: string) => boolean): RM34 => {
  const okR = m.regions.map((r) => ok(r.name));
  const vmap = new Int32Array(m.positions.length / 3).fill(-1);
  const pos: number[] = [],
    tri: number[] = [],
    reg: number[] = [];
  for (let t = 0; t < m.region.length; t++) {
    if (!okR[m.region[t]!]) continue;
    for (let k = 0; k < 3; k++) {
      const v = m.triangles[t * 3 + k]!;
      if (vmap[v]! < 0) {
        vmap[v] = pos.length / 3;
        pos.push(
          m.positions[v * 3]!,
          m.positions[v * 3 + 1]!,
          m.positions[v * 3 + 2]!,
        );
      }
      tri.push(vmap[v]!);
    }
    reg.push(m.region[t]!);
  }
  return {
    ...m,
    positions: new Float64Array(pos),
    triangles: new Uint32Array(tri),
    region: new Uint32Array(reg),
  };
};
const write = (dir: string, m: RM34, ops: Step[]) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "recipe.json"),
    JSON.stringify(
      ops.map((o) => ({
        id: o.id,
        kind: o.kind,
        stage: o.stage,
        inputs: o.inputs,
        params: o.params,
      })),
      null,
      1,
    ),
  );
  fs.writeFileSync(
    path.join(dir, "weapon.json"),
    JSON.stringify({
      positions: Array.from(m.positions),
      triangles: Array.from(m.triangles),
      region: Array.from(m.region),
      regions: m.regions.map((r) => ({
        name: r.name,
        op: r.op ?? r.name.split(":")[0],
      })),
      hardEdges: [],
    }),
  );
  // triangles per body and per part
  const perBody = new Map<string, number>();
  for (let t = 0; t < m.region.length; t++) {
    const op = m.regions[m.region[t]!]!.name.split(":")[0]!;
    const bd = bodyOfOp(op.replace(/\.\d+$/, ""));
    perBody.set(bd, (perBody.get(bd) ?? 0) + 1);
  }
  const perPart = new Map<string, number>();
  for (const [bd, n] of perBody)
    perPart.set(partOfBody(bd), (perPart.get(partOfBody(bd)) ?? 0) + n);
  const sorted = [...perBody.entries()].sort((x, y) => y[1] - x[1]);
  const parts = [...perPart.entries()].sort((x, y) => y[1] - x[1]);
  fs.writeFileSync(
    path.join(dir, "tris.json"),
    JSON.stringify(
      {
        total: m.region.length,
        parts: Object.fromEntries(parts),
        bodies: sorted.map(([bd, n]) => [bd, partOfBody(bd), n]),
      },
      null,
      1,
    ),
  );
  console.log(
    `-> ${dir}: ${m.region.length} triangles; parts ${parts
      .map(([p, n]) => `${p} ${n}`)
      .join(", ")}; heaviest ${sorted
      .slice(0, 14)
      .map(([bd, n]) => `${bd} ${n}`)
      .join(", ")}`,
  );
};
// the detailed build, then the plain one (plainDoc drops the shallow detail statements)
const P34 = (globalThis as any).P34 ?? {};
const ids = new Set(steps.map((s) => s.id));
const plainList = [
  ...(process.env.PLAIN ?? "").split(",").filter(Boolean),
  ...(P34.detail ?? []),
].filter((x, i, a) => a.indexOf(x) === i && ids.has(x.split(".")[0]!));
const high = await run(doc, "high");
let plain: RM34 | null = null;
let plainOps: Step[] = steps;
if (plainList.length && !process.env.NOPLAIN) {
  const p = plainDoc(doc, plainList);
  console.log(p.text);
  plainOps = p.doc.ops.map((o) => ({
    id: o.id,
    kind: o.kind,
    stage: o.stage as Stage,
    inputs: o.inputs,
    params: o.params,
  }));
  plain = await run(p.doc, "plain");
}
// the soft grip handle and its tubes (P2.33g s2), placed at the mesh level; the hard foot's
// regions of that build are left out (the foot is in this document)
let soft: { high: RM34; plain: RM34 } | null = null;
// P2.36c: NOSOFT=1 leaves the soft grip handle out (a part build without the grip)
if (PUT && !process.env.NOSOFT) {
  const G: any = process.env.GRIP36
    ? await import("../P2.36b/grip.ts")
    : await import("../P2.33g/grip.ts");
  process.env.TDOC ??= docPath;
  const t = performance.now();
  const g = await G.build(P34.gst);
  const notFoot = (n: string) => !P34.footIds.has(n.split(":")[0]!);
  soft = {
    high: keepTris(g.mesh as RM34, notFoot),
    plain: keepTris((g.plain ?? g.mesh) as RM34, notFoot),
  };
  console.log(
    `soft grip (P2.33g ${process.env.GRIP_ROUND ?? "s2"}): ${soft.high.region.length} triangles detailed, ${soft.plain.region.length} plain, ${Math.round(performance.now() - t)} ms; ${g.report
      .filter((l: string) => /valid|rails|refus/i.test(l))
      .slice(0, 6)
      .join(" | ")
      .slice(0, 600)}`,
  );
}
write(path.join(out, "high"), soft ? concat34([high, soft.high]) : high, steps);
if (plain)
  write(
    path.join(out, "plain"),
    soft ? concat34([plain, soft.plain]) : plain,
    plainOps,
  );
console.log(
  `build total ${((performance.now() - T0) / 1000).toFixed(1)} s; process peak rss ${gb(process.resourceUsage().maxRSS * 1024)}`,
);
process.exit(0);

// ---------------------------------------------------------------- P2.34: the frame's steps
/** P2.33f frame.ts build()'s statements, copied (its build runs them in its own document). */
function frameSteps34(g: any): Step[] {
  type V2 = [number, number];
  const O: V2 = [778, 260];
  const uv = (p: V2): V2 => [(p[0] - O[0]) * mpp, -(p[1] - O[1]) * mpp];
  const px3 = (p: V2, X: number): [number, number, number] => [
    X,
    -(p[1] - O[1]) * mpp,
    -(p[0] - O[0]) * mpp,
  ];
  const unit2 = (d: V2): V2 => {
    const l = Math.hypot(d[0], d[1]);
    return [d[0] / l, d[1] / l];
  };
  const area = (p: V2[]) => {
    let a = 0;
    for (let i = 0; i < p.length; i++) {
      const q = p[i]!,
        r = p[(i + 1) % p.length]!;
      a += q[0] * r[1] - r[0] * q[1];
    }
    return a / 2;
  };
  const rounded = (c: [number, number, number][]): V2[] => {
    const n = c.length;
    const o: V2[] = [];
    for (let i = 0; i < n; i++) {
      const [x, y, r] = c[i]!;
      const a = c[(i - 1 + n) % n]!,
        bb = c[(i + 1) % n]!;
      const da = unit2([a[0] - x, a[1] - y]),
        db = unit2([bb[0] - x, bb[1] - y]);
      const la = Math.hypot(a[0] - x, a[1] - y),
        lb = Math.hypot(bb[0] - x, bb[1] - y);
      const half =
        Math.acos(Math.max(-1, Math.min(1, da[0] * db[0] + da[1] * db[1]))) / 2;
      if (r <= 0 || half > 1.5) {
        o.push([x, y]);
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
      const st = Math.max(
        2,
        Math.ceil(Math.abs(sweep) / ((15 * Math.PI) / 180)),
      );
      for (let k = 0; k <= st; k++) {
        const an = a0 + (sweep * k) / st;
        o.push([cen[0] + rr * Math.cos(an), cen[1] + rr * Math.sin(an)]);
      }
    }
    return o;
  };
  const offset = (p: V2[], d: number): V2[] => {
    const s = area(p) > 0 ? 1 : -1;
    const n = p.length;
    return p.map((q, i) => {
      const a = p[(i - 1 + n) % n]!,
        bb = p[(i + 1) % n]!;
      const e0 = unit2([q[0] - a[0], q[1] - a[1]]),
        e1 = unit2([bb[0] - q[0], bb[1] - q[1]]);
      const n0: V2 = [e0[1] * s, -e0[0] * s],
        n1: V2 = [e1[1] * s, -e1[0] * s];
      const m = unit2([n0[0] + n1[0], n0[1] + n1[1]]);
      const c = Math.max(0.5, m[0] * n0[0] + m[1] * n0[1]);
      return [q[0] + (m[0] * d) / c, q[1] + (m[1] * d) / c];
    });
  };
  const loopOf = (pts: V2[], names?: string[]) => ({
    start: uv(pts[0]!),
    segments: pts.slice(1).map((p, k) => ({
      to: uv(p),
      ...(names?.[k] ? { name: names[k] } : {}),
    })),
    close: true,
  });
  const out: Step[] = [];
  const bodies: string[] = [];
  const hd = new Map<string, string>();
  const ad = (
    id: string,
    kind: string,
    stage: Stage,
    inputs: string[],
    params: unknown,
  ) => out.push({ id, kind, stage, inputs, params });
  const bd = (id: string, kind: string, params: unknown) => {
    ad(id, kind, "form", [], params);
    bodies.push(id);
  };
  const ft = (id: string, kind: string, host: string, params: unknown) => {
    ad(id, kind, "features", [hd.get(host) ?? host], params);
    hd.set(host, id);
  };
  let opening = rounded(g.opening);
  if (area(opening) < 0) opening = opening.reverse();
  const hole = offset(opening, g.band.under);
  const bandOuter = offset(opening, g.band.under + g.band.onto);
  // P2.38: P2.35's round g11 (the arm's width across falls along it: g.taper [[x px, mm], ...]) on
  // the plate, the band and the clips alike (P2.35's private frame.ts, copied)
  const T = g.taper as [number, number][] | null | undefined;
  const taperAt = (x: number) => {
    if (!T) return g.width as number;
    if (x <= T[0]![0]) return T[0]![1];
    if (x >= T[T.length - 1]![0]) return T[T.length - 1]![1];
    for (let k = 1; k < T.length; k++)
      if (x <= T[k]![0]) {
        const [x0, w0] = T[k - 1]!,
          [x1, w1] = T[k]!;
        return w0 + ((w1 - w0) * (x - x0)) / (x1 - x0);
      }
    return g.width as number;
  };
  // g.taperOn (P2.38): the bodies that take the taper (default frame, band, clip)
  const on = (g.taperOn as string[] | undefined) ?? ["frame", "band", "clip"];
  const swellOf = (extra: number, who = "frame") =>
    T && on.includes(who)
      ? {
          swell: {
            stations: T.map(([x, w]) => ({
              at: uv([x, 0])[0],
              width: (w + 2 * extra) / 1000,
            })),
            blend: "linear",
          },
        }
      : {};
  const hwAt = (p: V2, extra = 0) => (taperAt(p[0]) / 2 + extra) / 1000;
  const W =
    (T && on.includes("frame")
      ? Math.max(g.width, ...T.map((x) => x[1]))
      : g.width) / 1000;
  const B = g.border;
  const outerNames = g.outer.map((_: unknown, k: number) => `o${k}`);
  bd("frame", "profile", {
    outline: loopOf(g.outer, outerNames.slice(1)),
    plane: "left",
    width: W,
    ...swellOf(0, "frame"),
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
  const bw = W + (2 * g.band.proud) / 1000;
  bd("band", "profile", {
    outline: loopOf(bandOuter),
    plane: "left",
    width: bw,
    ...swellOf(g.band.proud, "band"),
    loop: { inner: loopOf(opening), section: { round: g.band.round / 1000 } },
  });
  if (g.stitch) {
    const mid = offset(opening, g.band.under + g.band.onto / 2);
    ft("stitch", "panel_line", "band", {
      on: ["band:side_left", "band:side_right"],
      points: [...mid, mid[0]!].map((p) =>
        px3(p, T && on.includes("band") ? hwAt(p, g.band.proud) : bw / 2),
      ),
      width: g.stitch[0] / 1000,
      depth: g.stitch[1] / 1000,
    });
  }
  if (g.pad)
    bd("arm_pad", "profile", {
      outline: loopOf(g.pad.outline),
      plane: "left",
      width: W + (2 * g.pad.proud) / 1000,
      border: {
        width: g.pad.border / 1000,
        drop: (g.pad.drop ?? g.pad.border * 0.7) / 1000,
        ...(g.pad.lower
          ? { stretches: [{ sides: ["side_11"], width: g.pad.lower / 1000 }] }
          : {}),
      },
    });
  const lower = unit2([1315 - 963, 447 - 543]);
  const down: V2 = [-lower[1], lower[0]];
  for (const [i, c] of (g.clips as { c: V2; len: number }[]).entries()) {
    const h = c.len / 2,
      a = -g.clip.over,
      bb = g.band.under + g.band.onto + g.clip.over;
    const P = (s: number, t: number): V2 => [
      c.c[0] + s * lower[0] + t * down[0],
      c.c[1] + s * lower[1] + t * down[1],
    ];
    bd(`clip_${i}`, "profile", {
      outline: loopOf([P(-h, a), P(h, a), P(h, bb), P(-h, bb)]),
      plane: "left",
      width: bw + (2 * g.clip.proud) / 1000,
      ...swellOf(g.band.proud + g.clip.proud, "clip"),
      border: {
        width: g.clip.round / 1000,
        drop: g.clip.round / 1000,
        profile: "round",
      },
    });
  }
  const Up = g.upright;
  if (Up) {
    const [x0, y0, x1, y1] = Up.box;
    bd("upright", "profile", {
      outline: loopOf([
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ]),
      plane: "left",
      width: (2 * Up.half) / 1000,
      border: { width: 0.0012, drop: 0.0008 },
    });
    for (const [k, [a0, b0, a1, b1]] of (Up.seats as number[][]).entries())
      bd(`seat_${k}`, "profile", {
        outline: loopOf([
          [a0!, b0!],
          [a1!, b0!],
          [a1!, b1!],
          [a0!, b1!],
        ]),
        plane: "left",
        width: (2 * Up.seatHalf) / 1000,
        border: { width: 0.0009, drop: 0.0006 },
      });
  }
  const bolt = (id: string, host: string, half: number, pts: V2[]) => {
    for (const [side, sgn] of [
      ["left", 1],
      ["right", -1],
    ] as const)
      ft(`${id}_${side[0]}`, "fastener", host, {
        face: `${host}:side_${side}`,
        kind: "socket",
        d: g.bolt.d / 1000,
        head_h: g.bolt.head / 1000,
        washer: { d: g.bolt.washer / 1000, h: 0.0005 },
        seat: "flush",
        at: pts.map((p) =>
          px3(
            p,
            host === "frame" && T && on.includes("frame")
              ? sgn * hwAt(p)
              : (sgn * half) / 1000,
          ),
        ),
      });
  };
  bolt("bolts_f", "frame", g.width / 2, g.bolts);
  if (Up)
    (Up.bolts as V2[]).forEach((p, k) =>
      bolt(`bolts_u${k}`, `seat_${k}`, Up.seatHalf, [p]),
    );
  ad(
    "frame_all",
    "union",
    "features",
    bodies.map((x) => hd.get(x) ?? x),
    {},
  );
  return out;
}

// ---------------------------------------------------------------- P2.36c: the receiver restated
type Px = [number, number];
type Zone36 = {
  poly?: Px[];
  above?: Px[];
  below?: Px[];
  raise?: number;
  depth?: number;
  edge?: unknown;
  on?: string;
};
type Body36 = {
  width?: number;
  across?: unknown;
  outline?: Px[];
  centre?: number;
  /** stations [picture x, width m, centre m?]; the same x twice is a hard step */
  swell?: { stations: [number, number, number?][]; blend?: string };
  zones?: Zone36[];
  /** other profile params passed as they are (border, holes, ...) */
  extra?: Record<string, unknown>;
};
type Round36 = {
  /** feature steps left out (their takers take the step's first input) */
  drop?: string[];
  /** params of existing steps replaced field by field */
  set?: Record<string, Record<string, unknown>>;
  /** existing profile bodies restated (by id) */
  bodies?: Record<string, Body36>;
  /** new profile bodies in the left plane, added to the union */
  add?: (Body36 & { id: string; outline: Px[] })[];
  /** new feature steps: [id, kind, host body, params] (a picture point as at: [x, y]) */
  feats?: [string, string, string, Record<string, unknown>][];
};
function rx36(R: Round36) {
  const loopPx = (pts: Px[]) => ({
    start: [U(pts[0]![0]), Y(pts[0]![1])],
    segments: pts.slice(1).map((p) => ({ to: [U(p[0]), Y(p[1])] })),
    close: true,
  });
  const linePx = (pts: Px[]) => pts.map((p) => [U(p[0]), Y(p[1])]);
  const zoneOf = (z: Zone36) => ({
    region: z.poly
      ? loopPx(z.poly)
      : z.above
        ? { above: linePx(z.above) }
        : { below: linePx(z.below!) },
    ...(z.raise !== undefined ? { raise: z.raise } : { depth: z.depth }),
    ...(z.edge ? { edge: z.edge } : {}),
    ...(z.on ? { on: z.on } : {}),
  });
  const paramsOf = (b: Body36, base: Record<string, unknown>) => {
    const p: Record<string, unknown> = { ...base };
    if (b.outline) {
      p.outline = loopPx(b.outline);
      p.plane = "left";
    }
    if (b.width !== undefined) p.width = b.width;
    if (b.across !== undefined) {
      if (b.across === null) delete p.across;
      else p.across = b.across;
    }
    if (b.centre !== undefined) p.centre = b.centre;
    if (b.swell)
      p.swell = {
        stations: b.swell.stations.map(([x, w, c]) => ({
          at: U(x),
          width: w,
          ...(c !== undefined && c !== null ? { centre: c } : {}),
        })),
        ...(b.swell.blend ? { blend: b.swell.blend } : {}),
      };
    if (b.zones?.length) p.panel = b.zones.map(zoneOf);
    Object.assign(p, b.extra ?? {});
    return p;
  };
  // 1. drops, rewired as PUT does
  const drop = new Set(R.drop ?? []);
  const repl = new Map<string, string>();
  const res = (i: string) => {
    let x = i;
    while (repl.has(x)) x = repl.get(x)!;
    return x;
  };
  for (let k = 0; k < steps.length; k++) {
    const s = steps[k]!;
    if (drop.has(s.id)) {
      if (!s.inputs.length)
        throw new Error(`P2.36c: ${s.id} is a body, not a feature`);
      repl.set(s.id, res(s.inputs[0]!));
      steps.splice(k--, 1);
      continue;
    }
    s.inputs = s.inputs.map(res);
  }
  for (const [n, h] of [...head.entries()]) head.set(n, res(h));
  // 2. bodies restated in place, params set on steps
  for (const [id, b] of Object.entries(R.bodies ?? {})) {
    const s = steps.find((x) => x.id === id);
    if (!s) throw new Error(`P2.36c: no body ${id}`);
    s.params = paramsOf(b, s.params as Record<string, unknown>);
  }
  for (const [id, p] of Object.entries(R.set ?? {})) {
    const s = steps.find((x) => x.id === id);
    if (!s) throw new Error(`P2.36c: no step ${id}`);
    const q: Record<string, unknown> = { ...p };
    if (Array.isArray(q.at) && typeof q.at[0] === "number")
      q.at = at(q.at[0] as number, q.at[1] as number);
    s.params = { ...(s.params as object), ...q };
  }
  // 3. new bodies and features
  for (const b of R.add ?? []) {
    add(b.id, "profile", "form", [], paramsOf(b, {}));
    ALL.push(b.id);
  }
  for (const [id, kind, host, p0] of R.feats ?? []) {
    const p: Record<string, unknown> = { ...p0 };
    if (Array.isArray(p.at) && typeof p.at[0] === "number")
      p.at = at(p.at[0] as number, p.at[1] as number);
    feat(id, kind, host, p);
  }
  console.log(
    `P2.36c: dropped ${[...drop].join(" ") || "none"}; restated ${Object.keys(R.bodies ?? {}).join(" ") || "none"}; added ${(R.add ?? []).map((b) => b.id).join(" ") || "none"}; features ${(R.feats ?? []).map((f) => f[0]).join(" ") || "none"}`,
  );
}

// ---------------------------------------------------------------- P2.38: the housing of P2.36a
/**
 * P2.36a's top housing (its build.ts with A=1, ROUND=6), stated in the whole weapon. HSEC (JSON) as
 * P2.36a's a6.env. Changed for the whole: the roller is its own bodies on both sides (a shaft and
 * two heads each, so the union cannot swallow it, P2.36a item 1); `hs_break` is left out (refused
 * on the zoned side from P2.36a's round a4 on).
 */
function housing36(
  body: (id: string, kind: string, params: unknown) => void,
  feat: (id: string, kind: string, host: string, params: unknown) => void,
  addStep: (
    id: string,
    kind: string,
    stage: Stage,
    inputs: string[],
    params: unknown,
  ) => void,
) {
  void addStep;
  const S = JSON.parse(process.env.HSEC ?? "{}");
  const yT = S.yT ?? 34;
  // the section across as a swell up the side view (full widths m at side-picture heights px)
  const W = {
    lip: S.lip ?? 0.046,
    low: S.low ?? 0.043,
    up: S.up ?? 0.047,
    top: S.top ?? 0.021,
  };
  const yLip = S.yLip ?? 206;
  const yBrk = S.yBrk ?? 113;
  const yBev = S.yBev ?? 97;
  const yTop = S.yTop ?? yT;
  const hwL = W.low / 2;
  const bevMid = S.bevMid as [number, number] | undefined;
  const zoneOf = (z: any) => ({
    region: z.loop
      ? pxLoop(z.loop)
      : z.above
        ? { above: (z.above as Px[]).map(([x, y]) => [U(x), Y(y)]) }
        : { below: (z.below as Px[]).map(([x, y]) => [U(x), Y(y)]) },
    ...(z.raise ? { raise: z.raise } : { depth: z.depth }),
    ...(z.edge ? { edge: z.edge } : {}),
    ...(z.on ? { on: z.on } : {}),
  });
  body("housing", "profile", {
    outline: { ref: "housing2" },
    width: Math.max(W.lip, W.low, W.up),
    ...(S.across ? { across: S.across } : {}),
    swell: {
      axis: "v",
      blend: "linear",
      stations: [
        { at: Y(240), width: W.lip },
        { at: Y(yLip), width: W.lip },
        { at: Y(yLip), width: W.low },
        { at: Y(yBrk), width: W.low },
        { at: Y(yBrk), width: W.up },
        { at: Y(yBev), width: W.up },
        ...(bevMid ? [{ at: Y(bevMid[0]), width: bevMid[1] }] : []),
        { at: Y(yTop), width: W.top },
        { at: Y(-5), width: W.top },
      ],
    },
    ...(S.zones ? { panel: (S.zones as any[]).map(zoneOf) } : {}),
  });
  const notchX = S.notchX ?? 628;
  feat("hs_notch", "pocket", "housing", {
    face: "left",
    outline: { rect: [L(S.notchW ?? 17), L(74)] },
    at: at(notchX, 153),
    depth: S.notchD ?? 0.007,
  });
  feat("hs_win", "pocket", "housing", {
    outline: { ref: "hs_window", ...(S.winOff ? { offset: S.winOff } : {}) },
    depth: S.winDepth ?? 0.005,
    allow_overlap: true,
  });
  feat("hs_slider", "boss", "housing", {
    face: "hs_win:floor.left",
    outline: pxLoop([
      [466, 122],
      [596, 122],
      [607, 133],
      [607, 170],
      [597, 180],
      [466, 180],
      [462, 176],
      [462, 126],
    ]),
    at: at(534.5, 151),
    height: S.sliderH ?? 0.0045,
    slope: 20,
    allow_overlap: true,
  });
  // the slats as leaning fins (own bodies along Y, a sawtooth section)
  const F = {
    h: 0.0034,
    foot: 0.0034,
    top: 0.0012,
    base: hwL - 0.005 + 0.0045 - 0.0004,
    ys: [130, 172],
    xs: [495, 519.3, 543.7, 568],
    flip: 0,
    ...(S.fin ?? {}),
  };
  F.xs.forEach((x: number, i: number) => {
    const c = -Z(x);
    const s = F.flip ? -1 : 1;
    const a = c - (s * F.foot) / 2,
      b = c + (s * F.foot) / 2;
    const t0 = b - s * F.top;
    const sec = {
      start: [F.base, a],
      segments: [
        { to: [F.base, b] },
        { to: [F.base + F.h, b] },
        { to: [F.base + F.h, t0] },
      ],
      close: true,
    };
    body(`hs_fin_${i}`, "body", {
      along: "y",
      stations: [
        { at: Y(F.ys[1]), name: "a", section: sec },
        { at: Y(F.ys[0]), name: "b", section: sec },
      ],
    });
  });
  feat("hs_rail", "boss", "housing", {
    face: "hs_win:floor.left",
    outline: { slot: [L(128), L(10)] },
    at: at(540, 193),
    height: 0.002,
    allow_overlap: true,
  });
  // the roller: own bodies, both sides (shaft, two heads)
  const RL = {
    d: 0.0068,
    head: 0.0078,
    headH: 0.0026,
    out: 0.0006,
    y0: 120,
    y1: 188,
    ...(S.roll ?? {}),
  };
  const hpx = RL.headH / mpp;
  for (const [sfx, sg] of [
    ["", 1],
    ["_r", -1],
  ] as const) {
    const X = sg * (hwL + RL.out);
    const rod = (id: string, y0: number, y1: number, r: number) => {
      const c = { circle: { center: [X, -Z(notchX)], radius: r } };
      body(id, "body", {
        along: "y",
        stations: [
          { at: Math.min(Y(y0), Y(y1)), name: "a", section: c },
          { at: Math.max(Y(y0), Y(y1)), name: "b", section: c },
        ],
      });
    };
    rod(`hs_roller${sfx}`, RL.y0 + hpx * 0.9, RL.y1 - hpx * 0.9, RL.d / 2);
    rod(`hs_rcap_a${sfx}`, RL.y0, RL.y0 + hpx, RL.head / 2);
    rod(`hs_rcap_b${sfx}`, RL.y1 - hpx, RL.y1, RL.head / 2);
  }
  feat("hs_slot_a", "pocket", "housing", {
    face: "housing:side_left",
    outline: { slot: [L(168), L(S.slotH ?? 10)] },
    at: at(348, S.slotY ?? (yBrk + yBev) / 2),
    depth: 0.003,
  });
  feat("hs_slot_b", "pocket", "housing", {
    outline: { ref: "hs_slot_b" },
    depth: 0.0015,
  });
  feat("hs_tab", "boss", "housing", {
    face: "hs_slot_a:floor.left",
    outline: {
      rounded: [
        0.011,
        S.tabH ?? 0.0028,
        Math.min(0.001, (S.tabH ?? 0.0028) / 2.2),
      ],
    },
    at: at(283, S.slotY ?? (yBrk + yBev) / 2),
    height: 0.0038,
    allow_overlap: true,
  });
  feat("hs_bead", "boss", "housing", {
    face: "hs_slot_b:floor.left",
    outline: { rounded: [0.0075, 0.0038, 0.0016] },
    at: at(264, 195),
    height: 0.0022,
    allow_overlap: true,
  });
  feat("hs_btn", "fastener", "housing", {
    face: S.btnFace ?? "housing:side_left",
    kind: "slot",
    d: 0.0062,
    head_h: 0.0012,
    seat: { window: [0.0112, 0.0112], depth: 0.0012 },
    at: [
      px(576, 52, (W.top + ((W.up - W.top) * (52 - yTop)) / (yBev - yTop)) / 2),
    ],
  });
}
