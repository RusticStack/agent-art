// T2b use run (not product code), from T1b's build: the NK-9 street SMG built from its own design
// (shape.ts), every outline the target sheet's side view in millimetres. T2b (R2 >= 1): the grip and
// the cheek rest are soft bodies from cross-sections (soft.ts), concatenated into both meshes; round
// bodies smooth (no facets) with their own mesh rules; shaped shells, a curved stock, a ribbed pad. One process builds the detailed document
// and, with PLAIN=<ids>, the plain one (`plainDoc`) for the detail bake.
//
//   node docs/plans/3d-replan/handover/T1b/build.ts <out>
//
// Writes <out>/high/{weapon,recipe}.json and, with PLAIN, <out>/plain/{weapon,recipe}.json.
// Env: ROUND (statements per round, commented where stated), PLAIN, DISK (build store), NOFIN,
// FIN (chamfer m), ONLY=a,b (build only these bodies, for short part rounds), REPLIES=a,b,
// FACELIST=<step id>, MESH_TOL, MESH_ANG.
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
import { meshDocument } from "../../../../../src/core3d/place/index.ts";
import { plainDoc } from "../../../../../src/core3d/surface/detail-doc.ts";
import { DRUM, F, O, SUP } from "./shape.ts";
import { concat, softParts } from "./soft.ts";
import type { RM } from "./soft.ts";
import type { P2 } from "./shape.ts";

const out = process.argv[2] ?? "C:/dev-overflow/claude-tmp/T1b/m/r1";
const env = process.env;
const ROUND = Number(env.ROUND ?? 6);
// T2b rounds (1 to 4: the second pass's statements, commented where stated)
const R2 = Number(env.R2 ?? 1);
/** A finer mesh for round bodies (they shade smooth; their outline should too). */
const ROUNDMESH = { mesh: { tolerance: 0.00015, angle: 0.14 } };
const ONLY = env.ONLY ? new Set(env.ONLY.split(",")) : null;

const m = (v: number) => v / 1000;
/** Side-plane point (u along toward the butt, v up, x across; mm) to world metres. */
const W = (u: number, v: number, x = 0): [number, number, number] => [
  m(x),
  m(v),
  -m(u),
];
/** A closed loop in the side ("left") plane from [u, v] mm (arcs: segment index -> through). */
const sideLoop = (
  pts: P2[],
  arcs: Record<number, P2> = {},
  names: Record<number, string> = {},
) => ({
  start: [m(pts[0]![0]), m(pts[0]![1])],
  segments: pts.slice(1).map((p, k) => ({
    to: [m(p[0]), m(p[1])],
    ...(names[k + 1] ? { name: names[k + 1] } : {}),
    ...(arcs[k + 1]
      ? { through: [m(arcs[k + 1]![0]), m(arcs[k + 1]![1])] }
      : {}),
  })),
  close: true,
});
/** A loop in the front plane from [x, v] mm. */
const frontLoop = sideLoop;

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
const want = (id: string) => !ONLY || ONLY.has(id);
/** A body step; it joins the union. */
const body = (id: string, kind: string, params: unknown) => {
  if (!want(id)) return;
  add(id, kind, "form", [], params);
  ALL.push(id);
};
/** A feature step on a body; the body's head moves to it. */
const feat = (id: string, kind: string, host: string, params: unknown) => {
  if (!want(host)) return;
  add(id, kind, "features", [part(host)], params);
  head.set(host, id);
};
/** A window cut through a body across x (a flat prism of the outline, cut away). */
const windowCut = (id: string, host: string, outline: P2[]) => {
  if (!want(host)) return;
  add(`${id}_p`, "profile", "form", [], {
    outline: sideLoop(outline),
    plane: "left",
    width: 0.1,
    across: "flat",
  });
  add(id, "cut", "features", [part(host), `${id}_p`], {});
  head.set(host, id);
};
/** A side-plane profile body. */
const side = (
  id: string,
  outline: P2[],
  width: number,
  extra: object = {},
  names: Record<number, string> = {},
) =>
  body(id, "profile", {
    outline: sideLoop(outline, {}, names),
    plane: "left",
    width: m(width),
    ...extra,
  });
/** A turned body between two world points (mm in the side frame), stations [at mm from A, r mm]. */
const turned = (
  id: string,
  a: [number, number, number],
  b: [number, number, number],
  st: [number, number][],
  extra: object = {},
) =>
  body(id, "turned", {
    axis: [a, b],
    stations: st.map(([at, r]) => ({ at: m(at), r: m(r) })),
    ...extra,
  });

// ---------------------------------------------------------------- suppressor and barrel
{
  // stations from the rear collar (u -8) toward the muzzle (u -184), [mm along, radius mm]
  const st: [number, number][] = [
    [0, 13.5],
    [6, 13.5],
    [6, 21],
    [8, 22],
    [28, 22],
    [28, 22.7], // the accent ring (its own segment: the look paints it)
    [36, 22.7],
    [36, 22],
  ];
  // grip rings: grooves 4 mm wide, 1.6 mm deep, 8 mm pitch
  let a = 110;
  st.push([a, 22]);
  for (let k = 0; k < 6; k++) {
    st.push([a, 20.4], [a + 4, 20.4], [a + 4, 22], [a + 8, 22]);
    a += 8;
  }
  st.push([168, 22], [170, 20.5], [170, 18], [176, 18]);
  // round 3: the main tube and the front cap faceted (a machined, low-poly look)
  const segs: any[] = [{ ends: { chamfer_a: 0.0008 } }, null, null, null];
  if (ROUND >= 3 && R2 >= 1) {
    // T2b r1: the suppressor round and smooth (the owner: shade smooth); the muzzle still bored
    segs[19] = { bore: { r: m(5.5) } };
  } else if (ROUND >= 3) {
    segs[4] = { facets: 12 };
    // round 6: the muzzle bored (round 5 read as a closed octagon face in the close-up)
    segs[19] = ROUND >= 6 ? { facets: 8, bore: { r: m(5.5) } } : { facets: 8 };
  }
  turned("sup", W(-8, 0), W(-184, 0), st, {
    segments: segs,
    // r3: a little coarser round (its rings made it the largest body of the .glb)
    ...(R2 >= 3 ? { mesh: { tolerance: 0.0002, angle: 0.2 } } : ROUNDMESH),
  });
}
turned(
  "barrel",
  W(-9, 0),
  W(110, 0),
  [
    [0, 7],
    [119, 7],
  ],
  ROUNDMESH,
);

// ---------------------------------------------------------------- shells
side(
  "handguard",
  O.handguard,
  38,
  {
    border: { width: m(4), drop: m(2), profile: "chamfer" },
    // round 5: the nose narrower than the body (a wedge from above), linear
    ...(ROUND >= 5
      ? {
          swell: {
            stations: [
              { at: m(-10), width: m(30) },
              { at: m(34), width: m(38) },
              { at: m(113), width: m(38) },
            ],
            blend: "linear",
          },
        }
      : {}),
    // round 2: a raised belt under v -11 (it carries the stripe), a stepped nose, vents cut down
    // from the top edge (layered shell, not a slab)
    ...(ROUND >= 2
      ? {
          panel: [
            {
              region: {
                below: [
                  [m(-30), m(-11)],
                  [m(130), m(-11)],
                ],
              },
              raise: m(1.6),
              edge: { chamfer: [m(1.6), m(1.2)] },
            },
            {
              region: sideLoop([
                [-14, -11],
                [14, -11],
                [24, 24],
                [-14, 24],
              ]),
              depth: m(2.2),
              edge: { chamfer: [m(2), m(1.6)] },
            },
          ],
          ...(ROUND === 2
            ? {
                ridges: {
                  on: "both",
                  along: ["top"],
                  inset: m(26),
                  count: 7,
                  width: m(3.2),
                  height: m(2.5),
                  length: m(7),
                  lean: 25,
                  cut: true,
                },
              }
            : {}),
        }
      : {}),
  },
  { 1: "top" },
);
// round 3: the vents as slanted slots cut down through the handguard's top (round 2's cut ridges
// landed along the belt line, not the top edge)
if (ROUND >= 3)
  for (let k = 0; k < 6; k++) {
    const u = 40 + k * 11;
    windowCut(`hg_vent${k}`, "handguard", [
      [u, 11],
      [u + 4, 11],
      [u + 7.5, 19],
      [u + 3.5, 19],
    ]);
  }
windowCut("hg_win", "handguard", O.hgWindow);
side("receiver", O.receiver, 30, { across: { chamfer: m(1.5) } });
windowCut("rx_win", "receiver", O.plateWindow);
if (ROUND >= 3) {
  // round 3: the bolt carrier machined: a turned body with rings cut every 7 mm and a lug
  const st: [number, number][] = [
    [0, 6.5],
    [10, 6.5],
  ];
  for (let a = 10; a < 70; a += 7)
    st.push([a, 5.3], [a + 2.5, 5.3], [a + 2.5, 6.5], [a + 7, 6.5]);
  st.push([80, 6.5]);
  turned("bolt", W(146, 5), W(226, 5), st, {
    segments: [{ ends: { chamfer_a: m(1) } }],
    // T2b r2: the bolt coarser (r1 gave it 7300 triangles of the plain build)
    ...(R2 >= 2 ? { mesh: { tolerance: 0.0003, angle: 0.3 } } : ROUNDMESH),
  });
  side(
    "bolt_lugs",
    [
      [196, -1],
      [214, -1],
      [214, 11],
      [196, 11],
    ],
    24,
    { across: { chamfer: m(1.5) } },
  );
} else
  side(
    "bolt",
    [
      [146, -1],
      [226, -1],
      [226, 11],
      [146, 11],
    ],
    26,
    { across: { round: m(3) } },
  );
side("plate", O.plate, R2 >= 1 ? 37 : 34, {
  border: { width: m(3), drop: m(1.5), profile: "chamfer" },
  // T2b r1: the shell fuller across its middle height (not a flat side plate)
  ...(R2 >= 1
    ? {
        swell: {
          axis: "v",
          stations: [
            { at: m(-11), width: m(33) },
            { at: m(3), width: m(37) },
            { at: m(17), width: m(33.5) },
          ],
        },
      }
    : {}),
  // round 2: a raised frame round the window (the machined window reads as set in a bezel)
  ...(ROUND >= 2
    ? {
        panel: [
          {
            region: sideLoop([
              [145, -8],
              [227, -8],
              [227, 15],
              [153, 15],
            ]),
            raise: m(1.2),
            edge: { chamfer: [m(1), m(0.9)] },
          },
        ],
      }
    : {}),
});
windowCut("pl_win", "plate", O.plateWindow);
// the ejection port: the window through both sides serves (a pocket on the right was refused:
// the window splits the right face)
if (ROUND >= 99)
  feat("eject", "pocket", "plate", {
    face: "plate:side_right",
    outline: { rounded: [m(34), m(11), m(2)] },
    at: [{ rel: "offset_from", point: W(132, 6, -17), by: [0, 0] }],
    depth: m(2.5),
    symmetry: "none",
  });
{
  // the rail: its top notched across (slots 5 mm wide, 2.5 mm deep, 10.5 mm pitch)
  const pts: P2[] = [
    [14, 20],
    [250, 20],
    [250, 28],
  ];
  for (let k = 21; k >= 0; k--) {
    const u0 = 20 + k * 10.5;
    pts.push([u0 + 5, 28], [u0 + 5, 25.5], [u0, 25.5], [u0, 28]);
  }
  pts.push([14, 28]);
  side("rail", pts, 21, { across: { chamfer: m(1) } });
}
side("lower", O.lower, 34, { across: { round: m(3) } });
side("guard", O.guardOuter, 14, {
  loop: { inner: sideLoop(O.guardInner), section: { round: m(3) } },
});
side("trigger", O.trigger, 7, { across: { round: m(2) } });
// T2b r1: the grip is a soft body from cross-sections (soft.ts); the hard grip only before T2b
if (R2 < 1)
  side("grip", O.grip, 32, {
    across: { pillow: { edge: m(22), reach: m(7) } },
    // round 2: the rubber panel sunk into the pillow (its own faces take the stipple)
    ...(ROUND >= 2
      ? {
          panel: [
            {
              region: sideLoop(O.gripPanel),
              depth: m(0.9),
              edge: { chamfer: [m(0.8), m(0.7)] },
            },
          ],
        }
      : {}),
  });
side("feed", O.feed, 28, { across: { chamfer: m(1.5) } });

// ---------------------------------------------------------------- drum
// T2b r4 (the owner, with a reference photo of a moulded pistol-calibre drum: r2's drum along the
// barrel was still wrong): the axis across the gun again, so its faces show from the sides, and the
// drum built as a moulded polymer drum: a shell with a raised rim, both faces sunk 3 mm, eight
// radial ribs standing in each face, a hub with a steel pin through it, six lugs round the rim
// (none under the feed) and the winding key on the left face.
if (R2 >= 4) {
  const hw = DRUM.w / 2;
  const R = DRUM.r;
  const X = (a: number) => W(DRUM.u, DRUM.v, a);
  turned(
    "drum",
    X(-hw),
    X(hw),
    [
      [0, R],
      [DRUM.w, R],
    ],
    { segments: [{ ends: { chamfer: m(2.5) } }], ...ROUNDMESH },
  );
  // both faces sunk inside the rim (end_a the gun's right, end_b its left)
  for (const [k, face, at] of [
    ["drum_face_r", "drum:seg0.end_a", -hw],
    ["drum_face", "drum:seg0.end_b", hw],
  ] as const)
    feat(k, "pocket", "drum", {
      face,
      outline: { circle: m(2 * (R - 7)) }, // a diameter
      at: [{ rel: "offset_from", point: X(at), by: [0, 0] }],
      depth: m(3),
      symmetry: "none",
    });
  // eight radial ribs right through the drum, standing in both pockets 0.6 mm under the rim
  const rib = (a: number): P2[] => {
    const c = Math.cos(a),
      s = Math.sin(a),
      h = 1.6;
    const r0 = 14,
      r1 = R - 7.2;
    const p = (r: number, t: number): P2 => [
      DRUM.u + r * c - t * s,
      DRUM.v + r * s + t * c,
    ];
    return [p(r0, -h), p(r1, -h), p(r1, h), p(r0, h)];
  };
  for (let i = 0; i < 8; i++)
    side(`drum_rib${i}`, rib(Math.PI / 8 + (i * Math.PI) / 4), DRUM.w - 1.2, {
      across: { chamfer: m(0.6) },
    });
  // six lugs on the rim (the two either side of the feed left out)
  const lug = (a: number): P2[] => {
    const c = Math.cos(a),
      s = Math.sin(a),
      h = 7;
    const p = (r: number, t: number): P2 => [
      DRUM.u + r * c - t * s,
      DRUM.v + r * s + t * c,
    ];
    return [
      p(R - 2, -h),
      p(R + 2.8, -h + 1.5),
      p(R + 2.8, h - 1.5),
      p(R - 2, h),
    ];
  };
  let li = 0;
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4;
    if (Math.abs(Math.sin(a) - 1) < 0.1) continue; // under the feed
    side(`drum_lug${li++}`, lug(a), DRUM.w - 12, {
      across: { chamfer: m(1) },
    });
  }
  turned(
    "drum_hub",
    X(-hw + 1),
    X(hw - 1),
    [
      [0, 13],
      [DRUM.w - 2, 13],
    ],
    { segments: [{ ends: { chamfer: m(1.2) } }], ...ROUNDMESH },
  );
  turned(
    "drum_pin",
    X(-hw - 0.5),
    X(hw + 0.5),
    [
      [0, 4],
      [DRUM.w + 1, 4],
    ],
    { segments: [{ ends: { chamfer: m(0.6) } }], ...ROUNDMESH },
  );
  side(
    "drum_key",
    [
      [DRUM.u - 2.5, DRUM.v - 11],
      [DRUM.u + 2.5, DRUM.v - 11],
      [DRUM.u + 2.5, DRUM.v + 11],
      [DRUM.u - 2.5, DRUM.v + 11],
    ],
    3.5,
    { centre: m(hw + 1.2), across: { round: m(1) } },
  );
} else {
  const hw = DRUM.w / 2;
  // T2b r2 (the owner: the drum was sideways): the drum's axis along the barrel, its face (bezel,
  // hub, key, count window) on the rear face toward the player; DRUM_AXIS=x keeps T1b's side face.
  // D(a): the point a mm from the drum's centre along its axis, toward the face.
  const alongU = R2 >= 2 && (env.DRUM_AXIS ?? "u") === "u";
  const D = (a: number) =>
    alongU ? W(DRUM.u + a, DRUM.v, 0) : W(DRUM.u, DRUM.v, a);
  // round 3: two grip grooves round the drum (it reads as a turned canister, not a disc)
  const R = DRUM.r;
  turned(
    "drum",
    D(-hw),
    D(hw),
    ROUND >= 3
      ? [
          [0, R],
          [9, R],
          [9, R - 1.8],
          [13, R - 1.8],
          [13, R],
          [31, R],
          [31, R - 1.8],
          [35, R - 1.8],
          [35, R],
          [DRUM.w, R],
        ]
      : [
          [0, R],
          [DRUM.w, R],
        ],
    ROUND >= 3
      ? {
          segments: [
            { ends: { chamfer_a: m(2) } },
            null,
            null,
            null,
            { ends: { chamfer_b: m(2) } },
          ],
          ...ROUNDMESH,
        }
      : { segments: [{ ends: { chamfer: m(2) } }] },
  );
  turned(
    "drum_bezel",
    D(hw - 0.5),
    D(hw + 2),
    [
      [0, DRUM.r - 1],
      [2.5, DRUM.r - 1],
    ],
    { bore: { r: m(DRUM.r - 8) }, ...ROUNDMESH },
  );
  // round 2: the drum face sunk inside the bezel (the hub stands on the floor)
  if (ROUND >= 2)
    feat("drum_face", "pocket", "drum", {
      face: ROUND >= 3 ? "drum:seg4.end_b" : "drum:seg0.end_b",
      outline: { circle: m(DRUM.r - 7) },
      at: [{ rel: "offset_from", point: D(hw), by: [0, 0] }],
      depth: m(2),
      symmetry: "none",
    });
  turned(
    "drum_hub",
    D(hw - (ROUND >= 2 ? 2.5 : 0.5)),
    D(hw + 6),
    [
      [0, 15],
      [6.5, 15],
    ],
    { segments: [{ ends: { chamfer_b: m(1.5) } }], ...ROUNDMESH },
  );
  if (alongU)
    body("drum_key", "profile", {
      outline: frontLoop([
        [-3, DRUM.v - 13],
        [3, DRUM.v - 13],
        [3, DRUM.v + 13],
        [-3, DRUM.v + 13],
      ]),
      plane: "front",
      width: m(4),
      centre: -m(DRUM.u + hw + 8),
      across: { round: m(1.2) },
    });
  else
    side(
      "drum_key",
      [
        [DRUM.u - 3, DRUM.v - 13],
        [DRUM.u + 3, DRUM.v - 13],
        [DRUM.u + 3, DRUM.v + 13],
        [DRUM.u - 3, DRUM.v + 13],
      ],
      4,
      { centre: m(hw + 8), across: { round: m(1.2) } },
    );
}

// ---------------------------------------------------------------- stock
// T2b r1: the stock's underside and its opening curved (a sweep, not straight bars)
const stockArcs: Record<number, P2> =
  R2 >= 1
    ? {
        2: [365, 15.5],
        6: [352, -67],
      }
    : {};
const holeArcs: Record<number, P2> = R2 >= 1 ? { 4: [366, -48] } : {};
body("stock", "profile", {
  outline: sideLoop(O.stock, stockArcs),
  plane: "left",
  width: m(24),
  // round 5: wider toward the butt (a brace that fills the shoulder)
  ...(ROUND >= 5
    ? {
        swell: {
          stations: [
            { at: m(248), width: m(22) },
            { at: m(460), width: m(30) },
          ],
          blend: "linear",
        },
      }
    : {}),
  loop: {
    inner: sideLoop(O.stockHole, holeArcs),
    // round 2: a broad chamfered border (a machined frame), round 1 a round
    section:
      ROUND >= 2
        ? { border: { width: m(4), drop: m(2.5), profile: "chamfer" } }
        : { round: m(4) },
  },
});
// T2b r1: the cheek rest is a soft comb (soft.ts); the hard slab only before T2b
if (R2 < 1) side("cheek", O.cheek, 28, { across: { round: m(4) } });
side("buttpad", O.buttpad, 30, { across: { round: m(4) } });
// T2b r1: the rubber pad ribbed across its back (slots 2.2 mm tall, 1.6 mm deep, 7.5 mm pitch)
if (R2 >= 1)
  for (let k = 0; k < 13; k++) {
    const v = 15 - k * 7.5;
    const bu = (vv: number) => 468 + ((23 - vv) / 109) * 4;
    windowCut(`pad_rib${k}`, "buttpad", [
      [bu(v) - 1.6, v - 1.1],
      [bu(v) + 6, v - 1.1],
      [bu(v) + 6, v + 1.1],
      [bu(v) - 1.6, v + 1.1],
    ]);
  }
side("hinge", O.hinge, 26, { across: { chamfer: m(1.5) } });
turned(
  "hinge_pin",
  W(256, -5, -14.5),
  W(256, -5, 14.5),
  [
    [0, 4],
    [29, 4],
  ],
  { segments: [{ ends: { chamfer: m(0.8) } }], ...ROUNDMESH },
);

// ---------------------------------------------------------------- controls (left side)
side("charging", O.charging, 8, { centre: m(21), across: { chamfer: m(1) } });
side("selector", O.selector, 2.5, { centre: m(18.25) });
turned(
  "magrel",
  W(100, -36, 16.5),
  W(100, -36, 19.5),
  [
    [0, 4.5],
    [3, 4.5],
  ],
  { segments: [{ ends: { chamfer_b: m(0.8) } }], ...ROUNDMESH },
);

// ---------------------------------------------------------------- the sight
// T2b r3 (the owner: the open frame did not read, "make a way better scope"): an enclosed reflex
// sight of our own design. A hooded tunnel 54 mm long with a domed top over a wide window (30 x 32
// mm), a cyan-tinted lens 3 mm inside the front with a large lit reticle, an electronics body under
// it on a rail clamp with a clamp knob, an elevation turret on the dome, a windage turret on the
// right, a battery cap on the left, a status light at the rear. Before r3: T1b's open frame.
// T2b r4 (the owner: r3's sight "way too big"; the wanted kind is a compact open reflex sight whose
// glass the game can look through): a low clamp, a short electronics housing at the rear and one
// thin arched hoop at the front holding a round-topped glass 23 x 25 mm, open at the sides. The
// reticle sits on the glass at 97 mm over the grip; nothing behind the glass rises above 44 mm.
// Windage on the right, battery on the left, clamp knob on the left, status light at the rear.
if (R2 >= 4) {
  side(
    "sight_base",
    [
      [154, 28],
      [206, 28],
      [206, 32],
      [202, 35],
      [157, 35],
      [154, 32],
    ],
    24,
    { across: { chamfer: m(1.2) } },
  );
  side(
    "sight_body",
    [
      [176, 34],
      [204, 34],
      [204, 41],
      [199, 44.5],
      [176, 44.5],
    ],
    24,
    { across: { round: m(2.5) } },
  );
  // the hoop: front-plane outline with an arched top, 5 mm deep along the bore
  body("sight_frame", "profile", {
    outline: frontLoop(
      [
        [-13.5, 34],
        [13.5, 34],
        [13.5, 52],
        [-13.5, 52],
      ],
      { 3: [0, 65.5] },
    ),
    plane: "front",
    width: m(5),
    centre: -m(161.5),
  });
  // the window's arch as 16 straight sides (r4's first build stated it as an arc: the glass then
  // filled the arc's corners square and its corners stood out of the hoop)
  const arch: P2[] = [
    [-11.5, 38],
    [11.5, 38],
  ];
  for (let i = 0; i <= 16; i++) {
    const a = (i * Math.PI) / 16;
    arch.push([11.5 * Math.cos(a), 52 + 11.5 * Math.sin(a)]);
  }
  feat("sight_win", "opening", "sight_frame", {
    face: "sight_frame:side_front",
    outline: frontLoop(arch),
    depth: "through",
  });
  if (want("sight_frame"))
    add("sight_glass", "glass", "features", [part("sight_frame")], {
      opening: "sight_win",
      face: "sight_frame:side_front",
      thickness: m(1.2),
      inset: m(2.5),
    });
  if (want("sight_frame")) head.set("sight_frame", "sight_glass");
  turned(
    "sight_wind",
    W(190, 39, -12),
    W(190, 39, -17.5),
    [
      [0, 5],
      [3, 5],
      [3, 4.3],
      [5.5, 4.3],
    ],
    { segments: [null, { ends: { chamfer_b: m(0.6) } }], ...ROUNDMESH },
  );
  turned(
    "sight_batt",
    W(190, 39, 12),
    W(190, 39, 16),
    [
      [0, 4.6],
      [4, 4.6],
    ],
    { segments: [{ ends: { chamfer_b: m(0.6) } }], ...ROUNDMESH },
  );
  turned(
    "sight_knob",
    W(166, 31, 11),
    W(166, 31, 17),
    [
      [0, 4],
      [6, 4],
    ],
    { segments: [{ ends: { chamfer_b: m(0.8) } }], ...ROUNDMESH },
  );
  turned("sight_led", W(204, 39, 6), W(205.2, 39, 6), [
    [0, 1.8],
    [1.2, 1.8],
  ]);
} else if (R2 >= 3) {
  side(
    "sight_base",
    [
      [136, 28],
      [210, 28],
      [210, 33],
      [204, 36],
      [140, 36],
      [136, 33],
    ],
    26,
    { across: { chamfer: m(1.5) } },
  );
  side(
    "sight_body",
    [
      [144, 34],
      [204, 34],
      [204, 42],
      [198, 47],
      [144, 47],
    ],
    34,
    { across: { round: m(2.5) } },
  );
  // the hood: a front-plane outline (x, v) with a domed top, extruded 54 mm along the bore
  body("sight_frame", "profile", {
    outline: frontLoop(
      [
        [-19.5, 38],
        [19.5, 38],
        [19.5, 70],
        [-19.5, 70],
      ],
      { 3: [0, 85] },
    ),
    plane: "front",
    width: m(54),
    centre: -m(173),
    // no across edge: a round over the domed arc is a free-form face, and a part with one is
    // meshed at half the angle everywhere (P4.13: r3's first build doubled every body); the
    // library refused a chamfer at the arc's ends. The whole-gun finish chamfers its edges.
  });
  feat("sight_win", "opening", "sight_frame", {
    face: "sight_frame:side_front",
    outline: frontLoop(
      [
        [-15, 47.5],
        [15, 47.5],
        [15, 69],
        [-15, 69],
      ],
      { 3: [0, 79.5] },
    ),
    depth: "through",
  });
  if (want("sight_frame"))
    add("sight_glass", "glass", "features", [part("sight_frame")], {
      opening: "sight_win",
      face: "sight_frame:side_front",
      thickness: m(1.5),
      inset: m(4),
    });
  if (want("sight_frame")) head.set("sight_frame", "sight_glass");
  // turrets: knurled bodies with orange caps (seg 1)
  const turret = (
    id: string,
    a: [number, number, number],
    b: [number, number, number],
  ) =>
    turned(
      id,
      a,
      b,
      [
        [0, 7.5],
        [4.5, 7.5],
        [4.5, 6.6],
        [7.5, 6.6],
      ],
      { segments: [null, { ends: { chamfer_b: m(0.8) } }], ...ROUNDMESH },
    );
  turret("sight_elev", W(178, 83, 0), W(178, 90.5, 0));
  turret("sight_wind", W(178, 58, -16.5), W(178, 58, -25));
  turned(
    "sight_batt",
    W(186, 40.5, 15.5),
    W(186, 40.5, 20.5),
    [
      [0, 5.5],
      [5, 5.5],
    ],
    { segments: [{ ends: { chamfer_b: m(0.8) } }], ...ROUNDMESH },
  );
  turned(
    "sight_knob",
    W(172, 31.5, 11),
    W(172, 31.5, 18.5),
    [
      [0, 5],
      [7.5, 5],
    ],
    { segments: [{ ends: { chamfer_b: m(1) } }], ...ROUNDMESH },
  );
  turned("sight_led", W(204, 40, 6), W(205.2, 40, 6), [
    [0, 2.2],
    [1.2, 2.2],
  ]);
} else {
  side("sight_base", O.sightBase, 26, { across: { chamfer: m(1.5) } });
  side("sight_rear", O.sightRear, 30, { across: { chamfer: m(2) } });
  // T2b r1: the spine off the sight line, along the left edge of the frame and the housing
  side("sight_spine", O.sightSpine, 5, {
    centre: m(15.5),
    across: { chamfer: m(0.8) },
  });
  body("sight_frame", "profile", {
    outline: frontLoop(F.frameOuter),
    plane: "front",
    width: m(8),
    centre: -m(144),
    across: { chamfer: m(1) },
  });
  feat("sight_win", "opening", "sight_frame", {
    face: "sight_frame:side_front",
    outline: frontLoop(F.frameInner),
    depth: "through",
  });
  if (want("sight_frame"))
    add("sight_glass", "glass", "features", [part("sight_frame")], {
      opening: "sight_win",
      face: "sight_frame:side_front",
      thickness: m(1.5),
      inset: m(3),
    });
  if (want("sight_frame")) head.set("sight_frame", "sight_glass");
  turned("sight_led", W(198, 40.5, 14.6), W(198, 40.5, 16), [
    [0, 3],
    [1.4, 3],
  ]);
}

// ---------------------------------------------------------------- union, finish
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
const b = new HardBuilder(cad, { ...(env.DISK ? { disk: env.DISK } : {}) });
const softBuilt = R2 >= 1 && !ONLY ? await softParts() : null;
if (softBuilt) for (const l of softBuilt.report) console.log(l.slice(0, 600));
const soft = softBuilt?.mesh ?? null;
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
  for (const l of buildReply(r)) console.log(l.slice(0, 1500));
  for (const id of (env.REPLIES ?? "").split(",").filter(Boolean)) {
    const v = r.results.get(id);
    console.log(
      `reply ${id}: ${v instanceof Part ? (featureReply(v) ?? "(none)") : "(no part)"}`.slice(
        0,
        1500,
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
    const md = meshDocument(cad, last, doc, {
      tolerance: Number(env.MESH_TOL ?? 0.0003),
      angle: Number(env.MESH_ANG ?? 0.5),
    });
    for (const l of md.lines) console.log(l.slice(0, 1500));
    // T2b: the soft bodies (the same mesh in the detailed and the plain build) after the hard ones;
    // `softFrom` is their first triangle (the look shades them by their own fold rule)
    const hardJ = meshToJSON(md.mesh) as any;
    let j: any = hardJ;
    if (soft) {
      const hm: RM = {
        positions: new Float64Array(hardJ.positions),
        triangles: new Uint32Array(hardJ.triangles),
        region: new Uint32Array(hardJ.region),
        regions: hardJ.regions,
        hardEdges: new Uint32Array(hardJ.hardEdges ?? []),
      };
      const c = concat([hm, soft]);
      j = {
        positions: Array.from(c.positions),
        triangles: Array.from(c.triangles),
        region: Array.from(c.region),
        regions: c.regions,
        hardEdges: Array.from(c.hardEdges),
        softFrom: hm.triangles.length / 3,
      };
    }
    fs.writeFileSync(path.join(dir, "weapon.json"), JSON.stringify(j));
    console.log(
      `-> ${dir} (model "${r.last}", ${j.triangles.length / 3} triangles${soft ? `, soft bodies from triangle ${j.softFrom}` : ""})`,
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
