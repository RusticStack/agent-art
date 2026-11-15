// P2.33c use run (not product code): one part of the compact weapon built alone, from P2.31's
// build.ts reduced to the part's bodies and the neighbours it touches (as plain context). PART
// picks the part ("housing": the top housing; "front": the front block with the toothed ring, bolt
// rings, capsule and muzzle); ROUND picks the round's statements (each round's change is commented
// where it is stated). One process builds the detailed document and, with PLAIN, the plain one
// (`plainDoc`) for the detail bake.
//
//   node docs/plans/3d-replan/handover/P2.33c/build.ts <tracing doc> <out>
//
// Writes <out>/high/{weapon,recipe}.json and, with PLAIN=<ids>, <out>/plain/{weapon,recipe}.json.
// The tracing state is private (its path is the first argument). Picture points ("px") are the
// side view's pixels, turned into metres with the tracing state's scale, origin at (778, 260).
// Env: PART, ROUND, PLAIN, DISK (build store), FACELIST=<step id>, REPLIES=a,b.
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type {
  AssetDoc,
  JsonObject,
  Stage,
} from "../../../../../src/core3d/doc/index.ts";
import {
  HardBuilder,
  buildReply,
} from "../../../../../src/core3d/hard/build.ts";
import { featureReply } from "../../../../../src/core3d/hard/features.ts";
import {
  finishLine,
  finishReport,
} from "../../../../../src/core3d/hard/finish.ts";
import { faceList } from "../../../../../src/core3d/hard/refs.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";
import { plainDoc } from "../../../../../src/core3d/surface/detail-doc.ts";

const [docPath, out = "evidence/P2.33c/run"] = process.argv.slice(2);
if (!docPath) {
  console.log("usage: build.ts <tracing doc> <out>");
  process.exit(2);
}
const env = process.env;
const PART = env.PART ?? "housing";
const ROUND = Number(env.ROUND ?? 1);
const ORIGIN: [number, number] = [778, 260];
const tdoc = JSON.parse(fs.readFileSync(docPath, "utf8"));
const mpp: number = tdoc.references.pictures[0].scale.metres_per_px;
/** Picture pixel to world: [X, Y, Z] with X across (+X the near side), Y up, Z toward the muzzle. */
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
const at = (x: number, y: number) => [
  { rel: "offset_from", point: px(x, y), by: [0, 0] },
];
/** A closed loop in the left plane from side-picture points; arcs: segment index -> through point. */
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

type Step = {
  id: string;
  kind: string;
  stage: Stage;
  inputs: string[];
  params: unknown;
};
const steps: Step[] = [];
const ALL: string[] = [];
const add = (
  id: string,
  kind: string,
  stage: Stage,
  inputs: string[],
  params: unknown,
) => steps.push({ id, kind, stage, inputs, params });
const head = new Map<string, string>();
const part = (n: string) => head.get(n) ?? n;
/** A body step; it joins the union. */
const body = (id: string, kind: string, params: unknown) => {
  add(id, kind, "form", [], params);
  ALL.push(id);
};
/** A feature step on a body; the body's head moves to it. */
const feat = (id: string, kind: string, host: string, params: unknown) => {
  add(id, kind, "features", [part(host)], params);
  head.set(host, id);
};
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
  body(id, "body", {
    along: "z",
    stations: [
      { at: Math.min(Z(x0), Z(x1)), name: "a", section: c },
      { at: Math.max(Z(x0), Z(x1)), name: "b", section: c },
    ],
  });
};
/** A short rod along Y (upright) at picture x, from picture y0 to y1, radius r, at X. */
const rodY = (
  id: string,
  x: number,
  y0: number,
  y1: number,
  r: number,
  X: number,
) => {
  const c = { circle: { center: [X, -Z(x)], radius: r } };
  body(id, "body", {
    along: "y",
    stations: [
      { at: Math.min(Y(y0), Y(y1)), name: "a", section: c },
      { at: Math.max(Y(y0), Y(y1)), name: "b", section: c },
    ],
  });
};

// ---------------------------------------------------------------- the top housing
if (PART === "housing") {
  // context: the receiver under it and the shroud behind it, plain (P2.31's widths)
  body("receiver", "profile", {
    outline: { ref: "receiver" },
    width: 0.026,
    across: { chamfer: 0.0015 },
  });
  body("shroud", "profile", {
    outline: { ref: "shroud" },
    width: 0.032,
    across: { chamfer: 0.004 },
  });
  // The housing: the traced side outline (front chamfers, raised ears front and rear, the rear
  // slope) with a section across that holds the long chamfers along its whole length: upright sides
  // from the bottom to the break, a steep ledge, a long bevel to the narrower top.
  // Section numbers (half widths in m, side picture y px), read from the three pictures (note).
  const S = JSON.parse(env.HSEC ?? "{}");
  // round 5: a shallower bevel (the obliques foreshorten the bevel band nearly as much as the top)
  const hw = S.hw ?? (ROUND >= 5 ? 0.023 : 0.022); // half width of the upright sides
  const hl = S.hl ?? (ROUND >= 5 ? 0.0215 : 0.0205); // half width at the top of the ledge
  const ht = S.ht ?? (ROUND >= 5 ? 0.0105 : 0.0145); // half width of the top
  const yB = S.yB ?? 103; // the break: top of the upright side (px)
  const yL = S.yL ?? 98; // top of the ledge (px)
  const yT = S.yT ?? 34; // top of the bevel (px)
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
  body("housing", "profile", {
    outline: { ref: "housing2" },
    width: 2 * hw,
    across: { section },
  });
  // the recess: a framed window pocket, the slider in it (a raised block inset from the window,
  // its rear end chamfered), four slats standing on the slider, the rail along the window's foot
  // the hinge at the rear: a notch cut in the side behind the window (before the window, so it
  // lies on the whole side), an upright roller in it with a bright cap above and a brass cap below
  feat("hs_notch", "pocket", "housing", {
    face: "left",
    // a loop outline in a feature is placed at the face's centre: a rect at the picture point
    // round 3: narrower, to leave room for the window's frame
    outline: { rect: ROUND >= 3 ? [L(13), L(74)] : [L(15), L(74)] },
    at: at(ROUND >= 3 ? 627.5 : 626.5, 153),
    depth: 0.007,
  });
  // round 3: the window's raised frame, a ring round it (bright edged in the obliques)
  if (ROUND >= 3)
    feat("hs_frame", "boss", "housing", {
      face: "housing:side_left",
      outline: { ref: "hs_window", offset: 0.0011, ring: true },
      height: 0.0007,
    });
  feat("hs_win", "pocket", "housing", {
    // inside the frame the face is the ring's hole: 0.2 mm in, so it fits (round 3)
    outline: { ref: "hs_window", ...(ROUND >= 3 ? { offset: -0.0002 } : {}) },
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
    // round 2: the slider stands up to 0.5 mm under the side (round 1: 3.5 mm, read too deep)
    height: S.sliderH ?? (ROUND >= 2 ? 0.0045 : 0.0035),
    slope: 20,
    allow_overlap: true,
  });
  feat("hs_slats", "pattern", "housing", {
    on: "hs_slider:top.left",
    feature: {
      kind: "boss",
      // round 2: the slats longer, wider and taller (they read as bold fins in the obliques)
      outline: { slot: ROUND >= 2 ? [L(44), 0.0027] : [L(40), 0.0024] },
      height: S.slatH ?? (ROUND >= 2 ? 0.0028 : 0.002),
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
  feat("hs_rail", "boss", "housing", {
    face: "hs_win:floor.left",
    outline: { slot: [L(128), L(10)] },
    at: at(540, 193),
    height: 0.002,
    allow_overlap: true,
  });
  // round 2: the roller stands 0.6 mm proud of the side (round 1: buried in the union)
  const hX = ROUND >= 2 ? hw - 0.002 : hw - 0.0035;
  if (ROUND >= 3)
    // round 3: the roller as the kit's pin with heads (the rods were dropped as buried in rounds 1, 2)
    feat("hs_roller", "pin", "housing", {
      from: px(627.5, 122, ROUND >= 4 ? hw + 0.0008 : hw - 0.0005),
      to: px(627.5, 186, ROUND >= 4 ? hw + 0.0008 : hw - 0.0005),
      // round 4: thicker and standing proud of the side (round 3 read as a thin line)
      d: ROUND >= 4 ? 0.0058 : 0.0052,
      ends: "heads",
      head: { d: 0.0062, h: 0.0024 },
    });
  else {
    rodY("hinge", 626, 128, 180, 0.0026, hX);
    rodY("hcap_a", 626, 121, 129, 0.0031, hX);
    rodY("hcap_b", 626, 179, 187, 0.0031, hX);
  }
  // plates: the two long slots, the tab in the upper one, the bead in the lower one
  // the upper slot lies just under the break (its traced outline reaches onto the ledge): stated
  feat("hs_slot_a", "pocket", "housing", {
    face: "housing:side_left",
    // round 2: deeper and taller, the dark shadow line under the bevel in every picture
    outline: { slot: ROUND >= 2 ? [L(168), L(10)] : [L(164), L(9)] },
    at: at(348, ROUND >= 2 ? 109 : 108.5),
    depth: ROUND >= 2 ? 0.003 : 0.0015,
  });
  feat("hs_slot_b", "pocket", "housing", {
    outline: { ref: "hs_slot_b" },
    depth: 0.0015,
  });
  feat("hs_tab", "boss", "housing", {
    face: "hs_slot_a:floor.left",
    // round 6: longer, at the slot's front, standing 0.8 mm proud (round 5: sunk in the slot)
    outline: {
      rounded: ROUND >= 6 ? [0.011, 0.0028, 0.001] : [0.0095, 0.0026, 0.001],
    },
    at: ROUND >= 6 ? at(283, 109) : at(284, 109),
    height: ROUND >= 6 ? 0.0038 : 0.0016,
    allow_overlap: true,
  });
  feat("hs_bead", "boss", "housing", {
    face: "hs_slot_b:floor.left",
    // round 6: larger, at the slot's front, standing proud (round 5: flush, unseen)
    outline: {
      rounded: ROUND >= 6 ? [0.0075, 0.0038, 0.0016] : [0.0055, 0.0028, 0.0013],
    },
    at: ROUND >= 6 ? at(264, 195) : at(276, 197),
    height: ROUND >= 6 ? 0.0022 : 0.0015,
    allow_overlap: true,
  });
  // the button on the bevel: a round head in a rounded square window (the kit's fastener)
  feat("hs_btn", "fastener", "housing", {
    face: "housing:section.3",
    kind: "slot",
    d: 0.0062,
    head_h: 0.0012,
    seat: { window: [0.0112, 0.0112], depth: 0.0012 },
    at: [px(576, 52, ht + ((hl - ht) * (52 - yT)) / (yL - yT))],
  });
  // the seam along the lower lip (shallow: baked)
  feat("hs_break", "panel_line", "housing", {
    on: ["housing:side_left"],
    points: [
      px(262, ROUND >= 3 ? 212 : 209, hw),
      px(600, ROUND >= 3 ? 212 : 209, hw),
    ],
    width: 0.0007,
    depth: 0.0004,
  });
}

const inputs = ALL.map(part);
add("gun", "union", "features", inputs, { weld: 0.0008 });
if (!env.NOFIN)
  add("fin", "finish", "finish", ["gun"], {
    clamp: true,
    rules: [{ chamfer: Number(env.FIN ?? 0.0006), edges: "outer" }],
  });

const cad = await loadCad();
const docOf = (): AssetDoc =>
  addOps(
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
const b = new HardBuilder(cad, {
  refs: tdoc,
  origin_px: ORIGIN,
  ...(env.DISK ? { disk: env.DISK } : {}),
});
const T0 = performance.now();
const run = async (doc: AssetDoc, dir: string) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "recipe.json"),
    JSON.stringify(
      doc.ops.map((o) => ({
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
  const t = performance.now();
  const r = await b.build(doc, {});
  console.log(
    `== ${path.basename(dir)}: ${r.ran.length} ran of ${doc.ops.length}, ${Math.round(performance.now() - t)} ms`,
  );
  for (const l of buildReply(r)) console.log(l.slice(0, 1200));
  for (const id of (env.REPLIES ?? "").split(",").filter(Boolean)) {
    const v = r.results.get(id);
    console.log(
      `reply ${id}: ${v instanceof Part ? (featureReply(v) ?? "(none)") : "(no part)"}`.slice(
        0,
        1200,
      ),
    );
  }
  if (env.FACELIST) {
    const v = r.results.get(env.FACELIST);
    if (v instanceof Part)
      for (const l of faceList(cad, v)) console.log(`  ${l}`);
  }
  const last = r.results.get(r.last!);
  if (last instanceof Part) {
    const rep = finishReport(last);
    if (rep) console.log(finishLine(rep));
    const mesh = partMesh(cad, last, Number(env.MESH_TOL ?? 0.0002));
    fs.writeFileSync(
      path.join(dir, "weapon.json"),
      JSON.stringify(meshToJSON(mesh)),
    );
    console.log(
      `-> ${dir} (model "${r.last}", ${mesh.triangles.length / 3} triangles)`,
    );
  }
};
const doc = docOf();
await run(doc, path.join(out, "high"));
if (env.PLAIN) {
  const p = plainDoc(doc, env.PLAIN.split(","));
  console.log(p.text);
  await run(p.doc, path.join(out, "plain"));
}
console.log(`build total ${((performance.now() - T0) / 1000).toFixed(1)} s`);
process.exit(0);
