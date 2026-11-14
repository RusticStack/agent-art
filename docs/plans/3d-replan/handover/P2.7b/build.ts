// Phase 2 gate, second run: the compact weapon rebuilt as ONE document with depth (widths,
// sections, swell, offsets), frames with holes, round parts, features and patterns by ref,
// weld and finish. The tracing state is private and stays outside the repository: its document
// path is the first argument.
//
// Run: node docs/plans/3d-replan/handover/P2.7b/build.ts <tracing doc .asset.json> <out> <pass 1..5> [nofinish]
//   pass 1 bodies and depth; 2 frames and round parts; 3 features; 4 small detail; 5 finish.
// Writes <out>/weapon.json (kernel mesh JSON) and <out>/recipe.json; prints one line per step.
//
// Picture points ("px") are the side view's pixels; the script turns them into metres with
// the tracing state's scale and the world origin at pixel (778, 260). Outlines named by ref
// that are missing from the tracing state are skipped with one line, so a pass can run on an
// older state.
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import {
  addOps,
  createDoc,
  Rebuilder,
} from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../../../src/core3d/hard/evaluator.ts";
import { featureReply } from "../../../../../src/core3d/hard/features.ts";
import {
  finishDetails,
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
const housingSection = {
  start: [-0.02, Y(240)],
  segments: [
    { to: [0.02, Y(240)] },
    { to: [0.02, Y(95)] },
    { to: [0.011, Y(30)] },
    { to: [0.011, Y(-5)] },
    { to: [-0.011, Y(-5)] },
    { to: [-0.011, Y(30)] },
    { to: [-0.02, Y(95)] },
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
  ["lower", "lower", 0.032, { chamfer: 0.0015 }],
  ["trigger_housing", "trigger_housing", 0.028, { chamfer: 0.0015 }],
  ["foregrip", "foregrip", 0.022, { round: 0.004 }],
  [
    "frame",
    "frame",
    0.03,
    { round: 0.004 },
    {
      // the grip about as wide as the core, the stock bar thinner, the rear upright between
      swell: [
        { at: U(800), width: 0.03 },
        { at: U(1000), width: 0.03 },
        { at: U(1090), width: 0.018 },
        { at: U(1320), width: 0.018 },
        { at: U(1365), width: 0.026 },
        { at: U(1455), width: 0.026 },
      ],
      ...(PASS >= 2 && has("stock_opening")
        ? { holes: [{ ref: "stock_opening" }] }
        : {}),
    },
  ],
  ["pad_bracket", "pad_bracket", 0.03, { chamfer: 0.001 }],
  ["butt_pad", "butt_pad", 0.04, { round: 0.006 }],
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
for (const [id, ref, width, across, extra] of BODIES)
  add(id, "profile", "form", [], {
    outline: { ref },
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
const ALL = [...BODIES.map(([n]) => n), "fuse_box"];

// ---------- pass 2: round parts (bodies along an axis) ----------

/** A round rod along Z between two picture x, at picture y, radius r, centred X. */
const rodZ = (
  id: string,
  x0: number,
  x1: number,
  y: number,
  r: number,
  X = 0,
) => {
  const c = { circle: { center: [X, Y(y)], radius: r } };
  add(id, "body", "form", [], {
    along: "z",
    stations: [
      { at: Math.min(Z(x0), Z(x1)), name: "a", section: c },
      { at: Math.max(Z(x0), Z(x1)), name: "b", section: c },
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
  rodZ("tube", 276, 428, 258, 0.0105);
  rodZ("cyl", 1188, 1348, 233, 0.0072);
  // knurled ends of the cheek rod: short wider rings
  rodZ("cyl_end_1", 1185, 1206, 233, 0.0082);
  rodZ("cyl_end_2", 1328, 1349, 233, 0.0082);
  // the two rods from the stock upright to the pad bracket
  rodZ("strut_1", 1400, 1452, 326, 0.004);
  rodZ("strut_2", 1400, 1452, 425, 0.004);
  // the hinge pin behind the housing, upright
  {
    const c = { circle: { center: [0, Z(635)], radius: 0.0024 } };
    add("hinge", "body", "form", [], {
      along: "y",
      stations: [
        { at: Y(185), name: "a", section: c },
        { at: Y(125), name: "b", section: c },
      ],
    });
    ALL.push("hinge");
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
  feat("fg_hole", "framed", "foregrip", {
    outline: { ref: "foregrip_hole" },
    rim: { width: 0.003, height: 0.0012, depth: 0.0008 },
    depth: "through",
  });
  feat("guard", "framed", "trigger_housing", {
    outline: { ref: "guard_opening" },
    rim: { width: 0.0025, height: 0.0015, depth: 0.001 },
    depth: "through",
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
  // shroud: the lit groove along it and its panel line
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
  // lower band: the slot the red rod lies in, and the rod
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
  if (has("grip_panel"))
    feat("g_panel", "pocket", "frame", {
      // the swelled side is split in three; the ref route names the whole and fails (see note)
      face: "left",
      outline: { rounded: [0.017, 0.045, 0.003] },
      at: at(850, 556),
      turn: 18,
      depth: 0.001,
    });
}

// ---------- pass 4: small detail ----------

if (PASS >= 4) {
  // foregrip ribs on its raked front
  if (!SKIP.has("ribs"))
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
  // the frame's swelled flat side is split in three faces (side_left#0..#2). A face found by
  // a ray is named as the whole side and refused, and a stated "#" name is refused the same
  // way (see the note). Grip items take the word "left" (the largest piece: the grip); items
  // on the stock become short through-bodies instead.
  const FRAME_FACE: Record<string, string> = {
    fastener_4: "left",
    fastener_7: "left",
    selector: "left",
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
  throughBody("fastener_7", 0.0158, true);
  throughBody("fastener_13", 0.0125, true);
  throughBody("fastener_8", 0.0108, true);
  throughBody("fastener_9", 0.0138, true);
  throughBody("clip_a", 0.0105, false);
  throughBody("clip_b", 0.0105, false);
  // fasteners: a boss with a hex socket, placed by the traced outlines
  const FAST: [string, string, number][] = [
    ["fastener_1", "foregrip", 0.0045],
    ["fastener_2", "foregrip", 0.0045],
    ["fastener_3", "trigger_housing", 0.003],
    ["fastener_4", "frame", 0.0045],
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
      at: FRAME_FACE[n] ? at(...refCentre(n)) : { ref: n },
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
  // round button on the housing, ring bosses on the front plate, orange pins on the shroud
  if (has("hs_button"))
    feat("hs_btn", "boss", "housing", {
      outline: { ref: "hs_button" },
      height: 0.0015,
      slope: 20,
    });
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
  // plates: warning plate, red tab, fuse label, selector, stock clips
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
  if (has("selector"))
    feat("p_selector", "boss", "frame", {
      face: "g_panel:floor.left",
      outline: { rounded: [0.009, 0.006, 0.002] },
      // the traced selector was stated 70 px off (my misread of the crop); picture point instead
      at: at(838, 518),
      turn: 22,
      height: 0.0015,
      allow_overlap: true,
    });
  // the warning plate lies on the shroud's top chamfer: a stated plate at the traced centre
  // refused at 0.02 m, then again at the size the refusal advised (0.011 x 0.002 m): left out
  if (process.env.WARN_PLATE && has("warn_plate"))
    feat("p_warn_plate", "boss", "shroud", {
      outline: { rect: [0.011, 0.002] },
      at: { ref: "warn_plate" },
      height: 0.0005,
    });
  // the cable from the fuse box forward to the port under the red tab, near side
  if (!SKIP.has("cable"))
    add("cable", "cable", "features", [part("fuse_box"), part("receiver")], {
      from: { point: px(1037, 306, 0.019), normal: [0, 0, 1] },
      to: { point: px(700, 290, 0.0165), normal: [0, -1, 0] },
      via: [px(960, 334, 0.019), px(800, 372, 0.019), px(712, 366, 0.019)],
      radius: 0.0014,
    });
  if (!SKIP.has("cable")) ALL.push("cable");
  // two long flutes along the core behind the red tab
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
  if (!SKIP.has("teeth"))
    add("coil_teeth", "pattern", "features", [part("coil")], {
      // a circle section is built as flat facets (faces circle-<n>), so "left" is one facet of
      // the ring: grooves across that facet only, raked like the picture's teeth
      on: "left",
      feature: {
        kind: "pocket",
        outline: { rect: [0.0011, 1] },
        depth: 0.0007,
      },
      layout: { type: "across", along: "up", count: 3, angle: 20 },
      clip: true,
    });
  if (!SKIP.has("teeth")) head.set("coil", "coil_teeth");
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

fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "recipe.json"), JSON.stringify(steps, null, 1));
const cad = await loadCad();
const d0 = createDoc({
  name: "weapon",
  solids: [{ name: "w", kind: "exact" }],
}).doc;
const doc = addOps(
  d0,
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
const rb = new Rebuilder<HardValue>(
  buildEvaluator(cad, { refs: tdoc, origin_px: ORIGIN }),
);
const t = performance.now();
const r = await rb.rebuild(doc);
console.log(
  `pass ${PASS}: statements ${steps.length}, ran ${r.ran.length}, ${Math.round(performance.now() - t)} ms, ok ${r.ok}`,
);
if (r.error) console.log(`error at ${r.error.id}: ${r.error.message}`);
const verbose = process.env.VERBOSE === "1";
for (const s of process.env.QUIET ? [] : steps) {
  const v = r.results.get(s.id);
  if (!(v instanceof Part) || s.kind === "finish") continue;
  const extra = [...refLines(v), featureReply(v) ?? ""].filter(Boolean);
  if (
    verbose ||
    s.kind === "union" ||
    extra.some((l) => /refus|skip|used|reduced/.test(l))
  )
    console.log(
      `${formLine(s.id, v)}${extra.length ? `\n  ${extra.join("\n  ")}` : ""}`,
    );
}
if (process.env.FACES) {
  const v = r.results.get(process.env.FACES);
  if (v instanceof Part)
    for (const l of faceList(cad, v)) console.log(`  ${l}`);
}
const last = r.results.get(steps[steps.length - 1]!.id);
if (!(last instanceof Part)) process.exit(1);
const rep = finishReport(last);
if (rep) {
  console.log(finishLine(rep));
  for (const l of finishDetails(rep)) console.log(`  ${l}`);
}
// free every other step's library objects first: meshing the finished part ran the
// library out of memory with all 87 results held
if (process.env.FREE)
  for (const [id, v] of r.results)
    if (v instanceof Part && v !== last && id !== steps[steps.length - 1]!.id)
      v.dispose();
const mesh = partMesh(cad, last, Number(process.env.MESH_TOL ?? 0.0002));
fs.writeFileSync(
  path.join(out, "weapon.json"),
  JSON.stringify(meshToJSON(mesh)),
);
console.log(`-> ${path.join(out, "weapon.json")}`);
