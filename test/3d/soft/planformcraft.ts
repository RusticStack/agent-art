// A generated blended craft for the planform body: a hull that widens into thick drooping swept
// wing roots, the wing swelling into flat-topped pods with cut fronts and rears, a notch between
// hull and pod ahead of the wing (and a bulge of the hull beside it, so one span crosses two
// chords), a raised spine and two creases. The truth is stated by functions (station profiles over
// z, the plan, the features) and meshed fine; its four orthographic renders become the accepted
// outlines of a reference set: the whole silhouette in every view (`top_all`, `left_all`,
// `front_all`, `back_all`), the hull and the near pod alone in the side view (`left_hull`,
// `left_pod`), the pod alone from above (`top_pod`).
// Metres; Y up, faces +Z, its left is +X.
import fs from "node:fs";
import path from "node:path";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import {
  addOutline,
  addPicture,
  refsOf,
  segsFromPx,
  setScale,
  setViewFacts,
  type References,
} from "../../../src/core3d/ref/refset.ts";
import {
  makeMesh,
  type RegionMesh,
} from "../../../src/core3d/kernel/mesh/types.ts";
import {
  PlanField,
  edgeOf,
  wingThickness,
  type BorderSeg,
  type StationProfile,
  type V2,
} from "../../../src/core3d/soft/planform-field.ts";
import {
  clipHalf,
  liftPlan,
  planMesh,
  type BorderPoint,
} from "../../../src/core3d/soft/planform-mesh.ts";
import { chordsAt } from "../../../src/core3d/soft/planform.ts";
import { ORIGIN, maskOutline, silhouetteMask } from "./viewcraft.ts";

/** The plan's +x half, nose first (z +6), round to the tail on the centre line. */
export const PLAN_HALF: V2[] = [
  [0, 6],
  [0.35, 4.5],
  [0.6, 2.5],
  [0.95, 1.4],
  [0.85, 0.9],
  [2.5, -0.6],
  [2.5, 1.2],
  [3.5, 1.2],
  [3.5, -2.8],
  [2.6, -2.8],
  [2.6, -2.2],
  [1.0, -3.3],
  [0.8, -4.5],
  [0, -4.5],
];

export const TRUE = {
  hullTop: (z: number) =>
    z > 1
      ? 0.55 * (1 - ((z - 1) / 5) ** 2)
      : z > -3
        ? 0.55
        : 0.55 - 0.15 * ((-3 - z) / 1.5),
  hullBot: (z: number) => (z > 2 ? -0.45 * (1 - ((z - 2) / 4) ** 2) : -0.45),
  wing: { x: 1.6, thick: 0.22, y: -0.12 },
  pod: {
    x: [2.75, 3.25],
    top: 0.2,
    bot: (z: number) => -0.65 + 0.1 * Math.max(0, (-1.5 - z) / 1.3),
  },
  cuts: [
    {
      name: "pod_front",
      from: [2.5, 1.2] as V2,
      to: [3.5, 1.2] as V2,
      inset: 0.06,
      recess: 0.08,
    },
    {
      name: "pod_rear",
      from: [3.5, -2.8] as V2,
      to: [2.6, -2.8] as V2,
      inset: 0,
      recess: 0,
    },
  ],
  spine: { pts: [[0, 3.5] as V2, [0, -3] as V2], width: 0.08, flank: 0.08 },
  creases: [
    {
      name: "root",
      pts: [
        [0.3, 3.5],
        [0.9, 0.9],
        [2.4, -1.2],
      ] as V2[],
      rise: 0.03,
      width: 0.25,
    },
    {
      name: "belly",
      pts: [
        [0.45, 2.8],
        [1.2, 0.2],
        [2.4, -0.7],
      ] as V2[],
      rise: 0.03,
      width: 0.25,
    },
  ],
  edge: { kind: "round" as const, r: 0.2 },
};

function table(
  f: (z: number) => number,
  g: (z: number) => number,
  z0: number,
  z1: number,
) {
  return (z: number) =>
    z < z0 - 1e-6 || z > z1 + 1e-6
      ? null
      : { m: (f(z) + g(z)) / 2, h: Math.max(0, (f(z) - g(z)) / 2) };
}

/** The box pod of the second generated craft: designed numbers across the pod. */
export const BOX = {
  shoulder: 0.6,
  top: 0.6,
  belly: 0.45,
  n: 6,
  n_bottom: 3,
  side: 0.04,
};

/** The designed edge of a box pod half `w` wide. */
export function boxEdge(w = 0.5) {
  return edgeOf({
    kind: "designed",
    r: Math.max(1 - BOX.top, 1 - BOX.belly) * w,
    design: {
      shoulder: BOX.shoulder,
      n: BOX.n,
      n_bottom: BOX.n_bottom,
      side: BOX.side,
      r_top: (1 - BOX.top) * w,
      r_bottom: (1 - BOX.belly) * w,
    },
  });
}

/** Sculpting of the second generated craft: a flank hollow and two character lines. */
export const SCULPT = {
  hollow: {
    kind: "hollow" as const,
    name: "flank",
    outline: [
      [0.4, -1.0],
      [0.75, -1.0],
      [0.75, -2.6],
      [0.4, -2.6],
    ] as V2[],
    depth: 0.04,
    width: 0.05,
    rim: "hard" as const,
  },
  lines: [
    {
      kind: "character" as const,
      name: "wing",
      line: [
        [1.1, -1.55],
        [2.35, -1.85],
      ] as V2[],
      height: 0.025,
      width: 0.05,
      side: "left" as const,
    },
    {
      kind: "character" as const,
      name: "trail",
      line: [
        [1.2, -2.5],
        [2.2, -2.1],
      ] as V2[],
      height: 0.02,
      width: 0.05,
      side: "left" as const,
    },
  ],
};

/** The sculpt list of the statement (the hollow and both character lines). */
export const sculptSpec = () => [SCULPT.hollow, ...SCULPT.lines];

/** The true body's field and plan (`box`: the pods are designed boxes; `sculpt`: SCULPT on it). */
export function truthField(opts: { box?: boolean; sculpt?: boolean } = {}) {
  const half = clipHalf(PLAN_HALF);
  const ed = edgeOf(TRUE.edge);
  const box = boxEdge();
  const cutOf = (a: V2, b: V2) =>
    TRUE.cuts.find(
      (c) =>
        (Math.hypot(c.from[0] - a[0], c.from[1] - a[1]) < 1e-6 &&
          Math.hypot(c.to[0] - b[0], c.to[1] - b[1]) < 1e-6) ||
        (Math.hypot(c.to[0] - a[0], c.to[1] - a[1]) < 1e-6 &&
          Math.hypot(c.from[0] - b[0], c.from[1] - b[1]) < 1e-6),
    );
  const border: BorderPoint[] = half.map((p, i) => {
    const q = half[(i + 1) % half.length];
    const c = cutOf(p, q);
    const onPod = opts.box && Math.min(p[0], q[0]) >= 2.49;
    return {
      p,
      seg: c
        ? { edge: { ...ed, kind: "cut" as const }, cut: c.name }
        : { edge: onPod ? box : ed },
    };
  });
  const segs: BorderSeg[] = [];
  border.forEach((b, i) => {
    const n = border[(i + 1) % border.length];
    if (b.p[0] < 1e-9 && n.p[0] < 1e-9) return;
    segs.push({ a: b.p, b: n.p, ...b.seg });
  });
  const ch = chordsAt(half, TRUE.wing.x);
  const st: StationProfile[] = [
    {
      name: "hull",
      x: 0,
      tangent: "smooth",
      views: 1,
      kind: "outline",
      z0: -4.5,
      z1: 6,
      at: table(TRUE.hullTop, TRUE.hullBot, -4.5, 6),
    },
    {
      name: "wing",
      x: TRUE.wing.x,
      tangent: "smooth",
      views: 1,
      kind: "wing",
      z0: Math.min(...ch.map((c) => c[0])),
      z1: Math.max(...ch.map((c) => c[1])),
      at: (z) => {
        const c = ch.find((c) => z >= c[0] - 1e-6 && z <= c[1] + 1e-6);
        if (!c) return null;
        const u = (c[1] - z) / (c[1] - c[0]);
        return { m: TRUE.wing.y, h: (TRUE.wing.thick / 2) * wingThickness(u) };
      },
    },
    ...TRUE.pod.x.map((x, k): StationProfile => ({
      name: `pod${k}`,
      x,
      tangent: "flat",
      views: 1,
      kind: "outline",
      z0: -2.8,
      z1: 1.2,
      at: table(() => TRUE.pod.top, TRUE.pod.bot, -2.8, 1.2),
    })),
  ];
  const f = new PlanField(st, segs);
  f.spines.push({
    name: "spine",
    pts: TRUE.spine.pts,
    width: TRUE.spine.width,
    flank: TRUE.spine.flank,
    topAt: null,
    height: 0.12,
  });
  for (const c of TRUE.creases)
    f.ridges.push({
      name: c.name,
      pts: c.pts,
      rise: c.rise,
      width: c.width,
      surface: c.name === "belly" ? "bottom" : "top",
    });
  if (opts.sculpt) {
    const h = SCULPT.hollow;
    f.hollows.push({
      name: h.name,
      loop: h.outline,
      depth: h.depth,
      width: h.width,
      hard: true,
      surface: "top",
    });
    for (const l of SCULPT.lines)
      f.steps.push({
        name: l.name,
        pts: l.line,
        height: l.height,
        side: 1,
        width: l.width,
        fade: 0.25,
      });
  }
  return { field: f, border };
}

/** The true body's mesh. */
export function truthBody(
  opts: { box?: boolean; sculpt?: boolean } = {},
): RegionMesh {
  const { field: f, border } = truthField(opts);
  const pm = planMesh(f, border, [], [], {
    tol: 0.002,
    least: 0.025,
    maxEdge: 0.08,
    goal: 0,
    maxPoints: 20000,
  });
  if (!pm) throw new Error("truth plan failed");
  const L = liftPlan("truth", f, pm, TRUE.cuts, []);
  return makeMesh({
    positions: L.positions,
    triangles: L.triangles,
    region: L.region,
    regionNames: L.regionNames,
  });
}

/** The triangles whose middle has |x| in a range (one span of the body, both sides or +x only). */
export function slab(
  m: RegionMesh,
  x0: number,
  x1: number,
  plusOnly = false,
): RegionMesh {
  const P = m.positions;
  const T = m.triangles;
  const tri: number[] = [];
  for (let t = 0; t < T.length; t += 3) {
    const x = (P[T[t] * 3] + P[T[t + 1] * 3] + P[T[t + 2] * 3]) / 3;
    if (plusOnly && x < 0) continue;
    if (Math.abs(x) >= x0 && Math.abs(x) <= x1)
      tri.push(T[t], T[t + 1], T[t + 2]);
  }
  return {
    ...m,
    triangles: Uint32Array.from(tri),
    region: new Uint32Array(tri.length / 3),
  };
}

export const MPP = 0.01;

/** The reference set made from the truth's renders. */
export function planformReferences(
  dir: string,
  truth = truthBody(),
): { refs: References; truth: RegionMesh } {
  let doc = createDoc({ name: "planformcraft" }).doc;
  fs.mkdirSync(dir, { recursive: true });
  const sets: Record<string, Record<string, RegionMesh>> = {
    top: { top_all: truth, top_pod: slab(truth, 2.4, 3.7, true) },
    left: {
      left_all: truth,
      left_hull: slab(truth, 0, 0.25),
      left_pod: slab(truth, 2.4, 3.7, true),
    },
    front: { front_all: truth },
    back: { back_all: truth },
  };
  for (const [view, list] of Object.entries(sets)) {
    const pic = `pic_${view}`;
    doc = addPicture(doc, {
      name: pic,
      file: path.join(dir, `${pic}.png`),
      view,
      size_px: [1600, 1500],
    }).doc;
    doc = setScale(doc, pic, [0, 0], [100, 0], 100 * MPP).doc;
    doc = setViewFacts(doc, pic, { origin_px: ORIGIN[view] }).doc;
    for (const [name, mesh] of Object.entries(list)) {
      const segs = maskOutline(silhouetteMask([mesh], view));
      doc = addOutline(doc, {
        name,
        picture: pic,
        closed: true,
        made_by: "mask",
        simplify_px: 1,
        segments: segsFromPx(segs),
      }).result.doc;
    }
  }
  return { refs: refsOf(doc), truth };
}

/** The rebuild's statement from the traced outlines (typed numbers: the wing's thickness, the cuts, the features). */
export function planformSpec(facets?: {
  size: number;
  tol?: number;
  strips?: boolean;
}) {
  return {
    plan: "top_all",
    span: [
      { at: 0, profile: "left_hull" },
      { at: TRUE.wing.x, wing: { thick: TRUE.wing.thick, y: 0 } },
      { at: "top_pod", profile: "left_pod", tangent: "flat" as const },
    ],
    views: { front: "front_all", back: "back_all", side: "left_all" },
    edge: TRUE.edge,
    cuts: TRUE.cuts,
    spines: [
      {
        name: "spine",
        line: TRUE.spine.pts,
        width: TRUE.spine.width,
        flank: TRUE.spine.flank,
        top: "left_hull",
      },
    ],
    creases: TRUE.creases.map((c) => ({
      name: c.name,
      line: c.pts,
      rise: c.rise,
      width: c.width,
      surface: c.name === "belly" ? ("bottom" as const) : ("top" as const),
    })),
    ...(facets ? { facets } : {}),
  };
}
