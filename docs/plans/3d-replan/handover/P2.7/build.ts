// P2.7 build: the compact weapon as one document on the assembled evaluator, from the outlines
// traced on its side view. The tracing state (pictures, scale, accepted outlines) is private and
// stays outside the repository: its document path is the first argument.
//
// Run: node docs/plans/3d-replan/handover/P2.7/build.ts <tracing doc .asset.json> <out folder> [pass]
//   pass 1 block-out, 2 main features, 3 small detail and finish (default 3).
// Writes <out>/weapon.json (kernel mesh JSON, for the look and compare commands) and prints
// one line per step.
//
// Bridge (a gap of the tools, listed in the handover note): the form and feature kinds do not
// take a traced outline by name, and the stored section loop is centred on its own bounds, so
// `loopOf` turns the stored picture segments into a loop in the left plane, and `offsetOf`
// works out a feature's offset from its host face centre. An agent without a script would copy
// these numbers by hand.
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
import {
  finishLine,
  finishReport,
} from "../../../../../src/core3d/hard/finish.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";

type V2 = [number, number];
interface Outline {
  name: string;
  segments_px: number[][];
  bounds_px: [number, number, number, number];
}
interface Step {
  id: string;
  kind: string;
  stage: Stage;
  params: unknown;
  inputs: string[];
}

const [docPath, out = "evidence/P2.7", passArg = "3"] = process.argv.slice(2);
if (!docPath) {
  console.log(
    "usage: build.ts <tracing doc .asset.json> <out folder> [pass 1|2|3]",
  );
  process.exit(2);
}
const pass = Number(passArg);
const tdoc = JSON.parse(fs.readFileSync(docPath, "utf8"));
const pic = tdoc.references.pictures[0];
const mpp: number = pic.scale.metres_per_px;
const outlines = new Map<string, Outline>(
  (tdoc.references.outlines as Outline[]).map((o) => [o.name, o]),
);

// World origin in picture pixels: middle of the length, on the bore line.
const X0 = 778;
const Y0 = 260;
const uv = (x: number, y: number): V2 => [
  Math.round((x - X0) * mpp * 1e6) / 1e6,
  Math.round(-(y - Y0) * mpp * 1e6) / 1e6,
];
const get = (name: string): Outline => {
  const o = outlines.get(name);
  if (!o) throw new Error(`no traced outline "${name}"`);
  return o;
};
/** The traced outline as a loop in the left plane (u = picture right = -Z, v = up = +Y). */
function loopOf(name: string, about?: V2): JsonObject {
  const o = get(name);
  const shift = about ?? [0, 0];
  const p = (x: number, y: number): V2 => {
    const [u, v] = uv(x, y);
    return [
      Math.round((u - shift[0]) * 1e6) / 1e6,
      Math.round((v - shift[1]) * 1e6) / 1e6,
    ];
  };
  const s0 = o.segments_px[0]!;
  const segments = o.segments_px.map((s) =>
    s.length === 6
      ? { to: p(s[2]!, s[3]!), through: p(s[4]!, s[5]!) }
      : { to: p(s[2]!, s[3]!) },
  );
  return {
    start: p(s0[0]!, s0[1]!),
    segments,
    simplify: 0.0008,
  } as unknown as JsonObject;
}
/** Bounds centre of a traced outline in the left plane. */
function centreOf(name: string): V2 {
  const b = get(name).bounds_px;
  return uv(b[0] + b[2] / 2, b[1] + b[3] / 2);
}
/** Size of a traced outline in metres. */
function sizeOf(name: string): V2 {
  const b = get(name).bounds_px;
  return [b[2] * mpp, b[3] * mpp];
}
/** A feature outline: the traced loop about its own centre. */
function featLoop(name: string, offset?: number): JsonObject {
  const loop = loopOf(name, centreOf(name)) as Record<string, unknown>;
  if (offset) loop.offset = offset;
  return { loop } as unknown as JsonObject;
}
/** Offset of a traced outline's centre from a host outline's centre, in the host's side face
 * frame (+X face: across = picture right, up = picture up). */
function offsetOf(name: string, host: string): V2 {
  const a = centreOf(name);
  const h = centreOf(host);
  return [
    Math.round((a[0] - h[0]) * 1e6) / 1e6,
    Math.round((a[1] - h[1]) * 1e6) / 1e6,
  ];
}
/** A picture point as an offset from a host outline's centre. */
function pointOf(x: number, y: number, host: string): V2 {
  const a = uv(x, y);
  const h = centreOf(host);
  return [
    Math.round((a[0] - h[0]) * 1e6) / 1e6,
    Math.round((a[1] - h[1]) * 1e6) / 1e6,
  ];
}

// Widths across X (metres): no measured top view; read off the second view and from what such
// parts measure. Stated in the handover note.
const WIDTH: Record<string, number> = {
  receiver: 0.03,
  housing: 0.04,
  shroud: 0.034,
  cheek: 0.032,
  muzzle: 0.026,
  front_plate: 0.036,
  fore_tube: 0.03,
  lower: 0.03,
  trigger_housing: 0.026,
  foregrip: 0.028,
  frame: 0.024,
  pad_bracket: 0.03,
  butt_pad: 0.036,
  notch_block: 0.03,
  top_strip: 0.012,
  front_block: 0.03,
  fg_bracket_front: 0.032,
  fg_bracket_rear: 0.03,
  strut_link_1: 0.026,
  strut_link_2: 0.026,
};

const steps: Step[] = [];
const add = (
  id: string,
  kind: string,
  stage: Stage,
  inputs: string[],
  params: unknown,
) => steps.push({ id, kind, stage, inputs, params });
/** Last step that holds part `name` (features chain on it). */
const head = new Map<string, string>();
const part = (name: string) => head.get(name) ?? name;

// ---------- pass 1: block-out, one block per traced part ----------
for (const [name, depth] of Object.entries(WIDTH)) {
  add(name, "stack", "form", [], {
    blocks: [{ name, outline: loopOf(name), plane: "left", depth }],
  });
}
// The coil: a ring round the barrel, a short round body along Z.
{
  const c = centreOf("coil");
  const [w, h] = sizeOf("coil");
  add("coil", "body", "form", [], {
    along: "z",
    stations: [
      {
        at: -c[0] - w / 2,
        name: "a",
        section: { circle: { center: [0, c[1]], radius: h / 2 } },
      },
      {
        at: -c[0] + w / 2,
        name: "b",
        section: { circle: { center: [0, c[1]], radius: h / 2 } },
      },
    ],
  });
}

// The barrel between the muzzle block and the receiver (hidden by the coil; not traced).
{
  const c = centreOf("muzzle");
  const circle = { circle: { center: [0, c[1]], radius: 0.009 } };
  add("barrel", "body", "form", [], {
    along: "z",
    stations: [
      { at: -uv(235, 0)[0], name: "a", section: circle },
      { at: -uv(140, 0)[0], name: "b", section: circle },
    ],
  });
}

// ---------- pass 2: main features ----------
const side = (name: string) => `${name}:${name}.end`;
if (pass >= 2) {
  // Through openings with their rims.
  add("fg_hole", "framed", "features", [part("foregrip")], {
    face: side("foregrip"),
    outline: featLoop("foregrip_hole"),
    rim: {
      width: 0.003,
      height: 0.0012,
      depth: 0.0008,
      slope_out: 0,
      slope_in: 0,
    },
    at: [
      {
        rel: "offset_from",
        face: side("foregrip"),
        by: offsetOf("foregrip_hole", "foregrip"),
      },
    ],
  });
  head.set("foregrip", "fg_hole");
  add("guard", "framed", "features", [part("trigger_housing")], {
    face: side("trigger_housing"),
    // The traced loop (8 segments, 4 fitted rounds) made an invalid solid in framed; the
    // traced size is copied into a rounded rectangle instead.
    outline: {
      rounded: [sizeOf("guard_opening")[0], sizeOf("guard_opening")[1], 0.007],
    },
    rim: {
      width: 0.0035,
      height: 0.0015,
      depth: 0.001,
      slope_out: 0,
      slope_in: 0,
    },
    at: [
      {
        rel: "offset_from",
        face: side("trigger_housing"),
        by: offsetOf("guard_opening", "trigger_housing"),
      },
    ],
  });
  head.set("trigger_housing", "guard");
  add("stock_hole", "opening", "features", [part("frame")], {
    face: side("frame"),
    outline: featLoop("stock_opening"),
    at: [
      {
        rel: "offset_from",
        face: side("frame"),
        by: offsetOf("stock_opening", "frame"),
      },
    ],
  });
  head.set("frame", "stock_hole");
  // Windows: recesses on each side.
  for (const [id, win, host, depth] of [
    ["mag_well", "mag_window", "receiver", 0.007],
    ["chamber", "chamber_window", "receiver", 0.008],
    ["cheek_win", "cheek_window", "cheek", 0.008],
  ] as const) {
    add(id, "pocket", "features", [part(host)], {
      face: side(host),
      // The traced windows reach the traced edge of their host (refused as off the face); a
      // 1 mm offset of the traced loop made an invalid solid, so the traced size is copied into
      // a rounded rectangle 2 mm smaller.
      outline: {
        rounded: [sizeOf(win)[0] - 0.002, sizeOf(win)[1] - 0.002, 0.004],
      },
      depth,
      at: [{ rel: "offset_from", face: side(host), by: offsetOf(win, host) }],
    });
    head.set(host, id);
  }
  // Round parts seen in the windows: the magazine, the chamber tube, the cheek cylinder.
  for (const [id, win, r] of [
    ["mag", "mag_window", 0.0095],
    ["tube", "chamber_window", 0.011],
    ["cyl", "cheek_window", 0.0075],
  ] as const) {
    const c = centreOf(win);
    const [w] = sizeOf(win);
    add(id, "body", "form", [], {
      along: "z",
      stations: [
        {
          at: -c[0] - w / 2 + 0.002,
          name: "a",
          section: { circle: { center: [0, c[1]], radius: r } },
        },
        {
          at: -c[0] + w / 2 - 0.002,
          name: "b",
          section: { circle: { center: [0, c[1]], radius: r } },
        },
      ],
    });
  }
}

// ---------- pass 3: small detail ----------
const extra: string[] = [];
if (pass >= 3) {
  // Fastener heads: the four traced ones as bosses with a hex socket (mirrored to the far side).
  for (const [id, f, host] of [
    ["f1", "fastener_1", "foregrip"],
    ["f2", "fastener_2", "foregrip"],
    // f3 (fastener_3, beside the guard rim) refused: "larger than face ... at most 0.000 x 0.000 m"
    ["f4", "fastener_4", "frame"],
  ] as const) {
    add(id, "boss", "features", [part(host)], {
      face: side(host),
      outline: { circle: sizeOf(f)[0] },
      height: 0.0012,
      slope: 15,
      allow_overlap: true,
      at: [{ rel: "offset_from", face: side(host), by: offsetOf(f, host) }],
    });
    add(`${id}s`, "pocket", "features", [id], {
      face: `${id}:top.left`,
      outline: { polygon: 6, size: 0.003 },
      depth: 0.0008,
      one_side: true,
    });
    head.set(host, `${id}s`);
  }
  // The two castellated recesses of the notch block (read off the picture: x 931-969 and
  // 1001-1041, y 186-232).
  for (const [id, x0, x1] of [
    ["n1", 931, 969],
    ["n2", 1001, 1041],
  ] as const) {
    add(id, "pocket", "features", [part("notch_block")], {
      face: side("notch_block"),
      outline: { rect: [(x1 - x0) * mpp, 44 * mpp] },
      depth: 0.003,
      at: [
        {
          rel: "offset_from",
          face: side("notch_block"),
          by: pointOf((x0 + x1) / 2, 209, "notch_block"),
        },
      ],
    });
    head.set("notch_block", id);
  }
  // The slotted window of the housing (x 462-640, y 125-192) with four upright ribs in it.
  add("hs_win", "pocket", "features", [part("housing")], {
    face: side("housing"),
    outline: { rounded: [176 * mpp, 64 * mpp, 0.004] },
    depth: 0.004,
    at: [
      {
        rel: "offset_from",
        face: side("housing"),
        by: pointOf(551, 158, "housing"),
      },
    ],
  });
  add("hs_ribs", "pattern", "features", ["hs_win"], {
    on: "hs_win:floor.left",
    feature: {
      kind: "boss",
      outline: { slot: [0.014, 0.0025] },
      height: 0.0025,
      turn: 90,
    },
    layout: { type: "row", from: [-0.018, 0], to: [0.018, 0], count: 4 },
    one_side: true,
  });
  head.set("housing", "hs_ribs");
  // Ribs along the raked front of the foregrip pad.
  add("fg_ribs", "pattern", "features", [part("foregrip")], {
    on: "foregrip:foregrip.6",
    preset: "ribs",
    count: 13,
  });
  head.set("foregrip", "fg_ribs");
  // The fuse box on the near side only (traced; 8 mm thick, standing 12 to 20 mm out).
  add("fuse_box", "stack", "form", [], {
    blocks: [
      {
        name: "fuse_box",
        outline: loopOf("fuse_box"),
        plane: "left",
        depth: 0.008,
        at: 0.016,
      },
    ],
  });
  extra.push("fuse_box");
}

// ---------- union ----------
const all = [
  ...Object.keys(WIDTH),
  "coil",
  "barrel",
  ...(pass >= 2 ? ["mag", "tube", "cyl"] : []),
  ...extra,
];
add("gun", "union", "features", all.map(part), {});
if (pass >= 3 && !process.env.NO_FINISH)
  add("fin", "finish", "finish", ["gun"], {
    clamp: !process.env.NO_CLAMP,
    rules: [
      { chamfer: Number(process.env.FIN_SIZE ?? 0.0006), edges: "outer" },
    ].map((r) => ({
      ...r,
      ...(process.env.FIN_EXCEPT
        ? { except: JSON.parse(process.env.FIN_EXCEPT) }
        : {}),
    })),
  });

const dir = out;
fs.mkdirSync(dir, { recursive: true });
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
fs.writeFileSync(
  path.join(dir, `recipe-pass${pass}.json`),
  JSON.stringify(steps, null, 1),
);
const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
const t = performance.now();
const r = await rb.rebuild(doc);
const ms = performance.now() - t;
console.log(
  `pass ${pass}: statements ${steps.length}, ran ${r.ran.length}, ${Math.round(ms)} ms, ok ${r.ok}`,
);
if (r.error) console.log(`error at ${r.error.id}: ${r.error.message}`);
const final = r.results.get(
  pass >= 3 && !process.env.NO_FINISH ? "fin" : "gun",
);
const p = final instanceof Part ? final : null;
if (!p) process.exit(1);
const m = p.measure();
console.log(
  `gun: ${m.bounds.size.map((v) => v.toFixed(4)).join(" x ")} m, ${m.closed ? "closed" : "NOT closed"}, ${m.solids} solid, ${m.faces} faces, ${p.unnamedCount} unnamed`,
);
const rep = finishReport(p);
if (rep) console.log(finishLine(rep));
const mesh = partMesh(cad, p, 0.0002);
fs.writeFileSync(
  path.join(dir, "weapon.json"),
  JSON.stringify(meshToJSON(mesh)),
);
console.log(
  `-> ${path.join(dir, "weapon.json")}: ${mesh.triangles.length / 3} triangles`,
);
