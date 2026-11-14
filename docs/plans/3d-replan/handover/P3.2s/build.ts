// Build script for P3.2q, started from the P3.2l one (not product code): the craft's bodies through the lifted points and
// lines of a tracing state, joined, faceted and shown on look sheets beside and over its picture.
//   node docs/plans/3d-replan/handover/P3.2q/build.ts <state.json> <out dir> [only=a,b] [nosheets]
// Every body is made from lifted names. Each typed number is a statement, marked S<n> and listed
// in handover/P3.2j.md.
import fs from "node:fs";
import path from "node:path";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { buildSkin } from "../../../../../src/core3d/soft/skin.ts";
import { buildFacets } from "../../../../../src/core3d/soft/facets.ts";
import { facetBody, joinBodies } from "../../../../../src/core3d/soft/join.ts";

type V3 = [number, number, number];
const [stateFile, out, ...flags] = process.argv.slice(2);
const only = flags
  .find((f) => f.startsWith("only="))
  ?.slice(5)
  .split(",");
const sheets = !flags.includes("nosheets");
fs.mkdirSync(out, { recursive: true });
const st = JSON.parse(fs.readFileSync(stateFile, "utf8")) as {
  picture: string;
  width: number;
  height: number;
  doc: string;
};
const lifted = JSON.parse(
  fs.readFileSync(stateFile.replace(/\.json$/, "-lifted.json"), "utf8"),
) as {
  points: Record<string, V3>;
  lines: Record<string, V3[]>;
};
const P = (n: string): V3 => {
  const p = lifted.points[n];
  if (!p) throw new Error(`no lifted point ${n}`);
  return p;
};
const log = (s: string) => console.log(s);
const at = (p: V3, o: Partial<Record<"x" | "y" | "z", number>>): V3 => [
  o.x ?? p[0],
  o.y ?? p[1],
  o.z ?? p[2],
];

// ---- hull: spine on the centre, the lifted chine pair, a crown band and a flank line ----
const deckEnd = P("bk_9")[2]; // the back deck's rear edge
const spine: V3[] = [
  P("nose"),
  P("spine_a"),
  P("spine_b"),
  P("canopy_front"),
  P("canopy_rear"),
  P("back_top"),
  at(P("back_top"), { z: deckEnd }),
];
// S1 the chine behind the lifted pair runs under the plate root and up to the back deck's side.
const chineLifted = lifted.lines.chine;
const chineEnd = chineLifted[chineLifted.length - 1];
const root = P("root_le_l");
// The upper chine: the lifted pair, then the back deck's side edge.
const chine: V3[] = [
  P("nose"),
  ...chineLifted,
  P("bk_7"),
  P("bk_8"),
  at(P("bk_8"), { z: deckEnd }),
].sort((a, b) => b[2] - a[2]) as V3[];
// The lower chine (widest line): the far-silhouette pairs, the plate root, the plate's rear root.
const low: V3[] = [
  P("nose"),
  P("fs_2"),
  P("fs_3"),
  [root[0] - 0.15, root[1] + 0.1, root[2]],
  [root[0] - 0.25, root[1] + 0.1, P("wte_b_l")[2]],
  [P("bk_8")[0], P("tail_low")[1] - 0.5, deckEnd],
].sort((a, b) => b[2] - a[2]) as V3[];
void chineEnd;
// S2 keel: flat bottom 0.45 m under the plate plane, rising to the nose point.
const keelY = P("wle_b")[1] - 0.45;
const keel: V3[] = [P("nose"), [0, keelY, chineEnd[2]], [0, keelY, deckEnd]];

// ---- canopy: a long hump through its ridge and its sill (waist) ----
const ridge: V3[] = [P("can_tip"), P("canopy_top"), P("canopy_rear")];
const waist: V3[] = [
  P("can_w1_l"),
  P("can_w2_l"),
  P("can_w3_l"),
  P("can_w4_l"),
  // S3 the sill runs on to the canopy's rear at the same width
  at(P("can_w4_l"), { z: P("canopy_rear")[2] + 0.3 }),
];

// ---- wing plate: root inside the hull's flank, leading edge, pod side, trailing edge ----
const wy = P("wle_b")[1];
const podIn: V3 = [P("pod_in")[0], wy, P("pod_in")[2]];
const wingOutline: V3[] = [
  // S4 the root lies 0.6 m inside the plate's first marked corner (welded into the flank)
  [P("wle_a_l")[0] - 0.6, wy, P("wle_a_l")[2] - 0.3],
  P("wle_a_l"),
  [P("wle_c")[0], wy, P("wle_c")[2]],
  podIn,
  // S5 the plate runs under the pod's inner side back to the pod's rear
  [P("pod_rt")[0] - 0.2, wy, P("pod_rt")[2] + 0.2],
  P("wstep_l"),
  P("wte_b_l"),
  P("wte_a_l"),
  [P("wte_a_l")[0] - 0.6, wy, P("wte_a_l")[2] + 0.3],
];

// ---- rail: a raised strip on the plate along its root ----
const railOutline: V3[] = [
  P("rail_f_l"),
  P("rail_b1_l"),
  P("rail_b2_l"),
  P("rail_b3_l"),
  // S6 the rail's outer edge runs straight on to its rear end
  [P("rail_t3_l")[0] + 0.4, wy, P("rail_t3_l")[2]],
  P("rail_t3_l"),
  P("rail_t2_l"),
  P("rail_t1_l"),
];

// ---- pod: three stations of seven corners from lifted points; the hidden underside stated ----
const fz = P("pod_fti")[2];
const mz = P("pod_cm_l")[2];
const rz = P("pod_rr")[2];
const by = P("pod_fbi")[1]; // S7 the pod's belly is flat at the front's lowest corner
// P3.2l: three stations of seven corners each, in one order so corner j joins corner j:
// 1 inner top, 2 ridge, 3 shoulder, 4 widest side, 5 lower side, 6 belly outer, 7 belly inner.
// Front: the lifted front corners and the ridge corner (same z). Mid: inner top and ridge (pairs),
// shoulder and lower side (same z as the ridge), widest side (pair). Rear: top rear (pair), ridge
// (pair), side (same z), lower side (same x).
// S20 the front station sits at the mean z of its lifted corners (the picture's front face is
// swept by 0.7 m; a station is planar); the others at the z of their ridge corner.
// S21 the belly is flat at the front's lowest corner (as S7), its inner edge under the inner top.
// S23 front widest side halfway between its shoulder and lower corner; rear likewise.
void mz;
const fzm =
  (P("pod_fti")[2] + P("pod_fto")[2] + P("pod_fbo")[2] + P("pod_fbi")[2]) / 4;
const mz2 = P("np_m2")[2];
const rz2 = P("np_r2")[2];
const half = (a: V3, b: V3, z: number): V3 => [
  (a[0] + b[0]) / 2,
  (a[1] + b[1]) / 2,
  z,
];
const podPts: Record<string, V3> = {
  f1: at(P("pod_fti"), { z: fzm }),
  f2: at(P("np_f2"), { z: fzm }),
  // S24 the ridge and the shoulder line both start at the front ridge corner (picture): the front
  // shoulder corner is stated 3 cm from it toward the lifted front outer top corner.
  f3: [
    P("np_f2")[0] + (P("pod_fto")[0] - P("np_f2")[0]) * 0.2,
    P("np_f2")[1] + (P("pod_fto")[1] - P("np_f2")[1]) * 0.2,
    fzm,
  ],
  f4: at(P("pod_fto"), { z: fzm }),
  f5: at(P("pod_fbo"), { z: fzm }),
  f6: [P("pod_fbo")[0] - 0.25, by, fzm],
  f7: at(P("pod_fbi"), { z: fzm }),
  m1: at(P("np_m1"), { z: mz2 }),
  m2: P("np_m2"),
  m3: P("np_m3"),
  m4: at(P("pod_sm"), { z: mz2 }),
  m5: P("np_m4"),
  m6: [P("np_m4")[0] - 0.3, by, mz2],
  m7: [P("np_m1")[0], by, mz2],
  // S25 at the rear the inner top line meets the ridge (picture lines meet at one corner): the rear
  // inner top corner is stated 0.25 m inside the rear ridge corner, at its height.
  r1: [P("np_r2")[0] - 0.25, P("np_r2")[1], rz2],
  r2: P("np_r2"),
  r3: P("np_r3"),
  r4: half(P("np_r3"), P("np_r4"), rz2),
  r5: at(P("np_r4"), { z: rz2 }),
  r6: [P("np_r4")[0] - 0.2, by + 0.1, rz2],
  r7: [P("pod_rr")[0], by + 0.1, rz2],
};
void fz;
void rz;
// nozzle: an octagon ring behind the pod's rear, centred on the rear station
const nc: V3 = [
  (podPts.r1[0] + podPts.r5[0]) / 2,
  (podPts.r1[1] + podPts.r7[1]) / 2,
  rz2,
];
const ring = (z: number, r: number, tag: string) =>
  Object.fromEntries(
    Array.from({ length: 8 }, (_, i) => {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      return [
        `${tag}${i}`,
        [nc[0] + r * Math.cos(a), nc[1] + r * Math.sin(a), z] as V3,
      ];
    }),
  );
// S9 nozzle 0.5 m across at its root, 0.42 m at its mouth, 1.0 m long
const nozPts = {
  ...ring(rz2 + 0.3, 0.5, "a"),
  ...ring(P("pod_rt")[2] - 0.2, 0.42, "b"),
};

// ---- rear block on the centre: from the back deck to its pointed rear ----
// S10 the rear block's sides at x 1.4 (the deck's side), its bottom at the plate's height
const tailPts: Record<string, V3> = {
  t1: P("tail_r2"),
  t2: [P("tail_r2")[0], wy + 0.3, P("tail_r2")[2]],
  t3: P("tail_r1"),
  t4: [P("tail_r1")[0], wy + 0.4, P("tail_r1")[2]],
  t5: [P("tail_tip")[0] - 0.4, P("tail_tip")[1], P("tail_tip")[2]],
  t6: [P("tail_tip")[0] - 0.4, P("tail_top")[1] - 0.2, P("tail_tip")[2]],
};
// ---- fin: a small plate out of the rear block's side, its proportions from its marks ----
// S11 the fin root sits on the rear block at the block's lower edge; length and span from fin marks
const fy = P("tail_low")[1] - 0.3;
const fLen =
  Math.hypot(P("fin_2")[0] - P("fin_1")[0], P("fin_2")[2] - P("fin_1")[2]) *
  0.6;
const fz0 = P("tail_low")[2] - 0.2;
const finOutline: V3[] = [
  [1.2, fy, fz0],
  [1.4 + fLen, fy, fz0 - 0.5],
  [1.4 + fLen, fy, fz0 - 1.0],
  [1.2, fy, fz0 - 1.6],
];

const bodies: {
  name: string;
  body: unknown;
  mirror?: boolean;
  into?: string;
  weld?: number;
}[] = [];
const tryBuild = (
  name: string,
  spec: unknown,
  extra: Record<string, unknown> = {},
) => {
  if (only && !only.includes(name)) return;
  try {
    const body = buildSkin(name, spec as never);
    const r = body.report as string[];
    log(
      `${name}: ${body.mesh.triangles.length / 3} tris; ${r[0]}${r.find((x) => x.startsWith("front station")) ? " | " + r.find((x) => x.startsWith("front station")) : ""}`,
    );
    bodies.push({ name, body, ...extra });
  } catch (e) {
    log(
      `${name} REFUSED: ${(e as Error).message.split("\n").slice(0, 3).join(" ")}`,
    );
  }
};
// P3.2l: the spine band edge, two corners lifted on the plane through the spine that is level
// across (S27), then on along the canopy sill (S28) and the back deck at the same width (S29).
const band: V3[] = [
  P("nose"),
  P("band_a"),
  P("band_b"),
  P("can_w2_l"),
  [P("can_w2_l")[0], P("back_top")[1], P("back_top")[2]],
  [P("can_w2_l")[0], P("back_top")[1], deckEnd],
];
const lines = { spine, band, chine, low, keel, ridge, waist };
tryBuild("hull", {
  through: (process.env.HULL_LINES ?? "spine,band,chine,low").split(","),
  lines,
  under: { keel: "keel" },
  crown: Number(process.env.CROWN ?? 0.18), // S12 band raised 0.18 m
  sections: [],
});
tryBuild(
  "canopy",
  {
    through: ["ridge", "waist"],
    lines,
    under: "flat",
    // S30 a shoulder corner line 0.4 of the way down the canopy section, 0.12 m out: the glazing
    // reads as a rounded hump, not a roof (the picture shows no sharp ridge crease on the glazing)
    flank: [{ at: 0.4, out: 0.12 }],
    sections: [],
  },
  { into: "hull", weld: 0.05 },
);
tryBuild(
  "wing",
  {
    plate: {
      outline: wingOutline,
      thickness: { root: 0.32, tip: 0.2 },
      edge: { taper: 0.18 },
      face: "top",
    },
    sections: [],
  },
  { mirror: true, into: "hull", weld: 0.05 },
); // S14 plate 0.32 m at the root, 0.2 m at the tip, edges tapered over 0.18 m
tryBuild(
  "rail",
  {
    plate: {
      outline: railOutline,
      thickness: 0.32,
      edge: { taper: 0.14 },
      face: "bottom",
    },
    sections: [],
  },
  { mirror: true, into: "wing", weld: 0.04 },
); // S15 rail 0.32 m high
// P3.2l: the pod as the convex hull of its corners at their lifted places (no station is forced
// planar), kept as built when faceted. S26 the pod is convex (the picture shows no inward fold).
// P3.2q: the pod's visible corners come from the facet lift of part "np" (seeds and stated
// assumptions A1 to A9 in handover/P3.2q.md). The facet body itself is refused by every closing
// rule tried (see the note), so the work-round of P3.2l is kept: the kernel's convex hull of
// - the lifted corners (top, shoulder, outer side),
// - their mirror images about the pod's middle plane x = x(np_m2) (A10: the inner side mirrors
//   the outer side about the pod's own middle plane),
// - every corner put down onto the belly (A11: flat belly at the front's lowest lifted corner),
//   inset 0.15 m toward the middle plane (A12: a chamfer between side and belly).
const facetNp = (
  lifted as unknown as {
    facets?: Record<string, { corners: Record<string, V3> }>;
  }
).facets?.np;
const midX = P("np_m2")[0];
const npPts: V3[] = facetNp ? Object.values(facetNp.corners) : [];
const podFacetPts: V3[] = npPts.flatMap((p): V3[] => {
  const m: V3 = [2 * midX - p[0], p[1], p[2]];
  const inset = (q: V3): V3 => [
    q[0] + Math.sign(midX - q[0]) * Math.min(0.15, Math.abs(midX - q[0])),
    by,
    q[2],
  ];
  return [p, m, inset(p), inset(m)];
});
const podHullPts: V3[] =
  facetNp && process.env.POD_OLD !== "1"
    ? podFacetPts
    : [
        P("pod_fti"),
        P("np_f2"),
        P("pod_fto"),
        P("pod_fbo"),
        [P("pod_fbo")[0] - 0.25, by, P("pod_fbo")[2]],
        P("pod_fbi"),
        P("np_m1"),
        P("np_m2"),
        P("np_m3"),
        P("pod_sm"),
        P("np_m4"),
        [P("np_m4")[0] - 0.3, by, P("np_m4")[2]],
        [P("np_m1")[0], by, P("np_m1")[2]],
        podPts.r1,
        P("np_r2"),
        P("np_r3"),
        P("np_r4"),
        podPts.r6,
        podPts.r7,
      ];
const kk = await MeshKernel.load();
if (process.env.POD_KIND === "facets" && (!only || only.includes("pod"))) {
  // P3.2s: the pod as the facet body of the accepted graph np, closed by the rule in POD_SPEC
  // (JSON: close, split_nonflat, more_edges); the far pod by the build's mirror as before
  const spec = JSON.parse(process.env.POD_SPEC ?? "{}") as Record<
    string,
    unknown
  >;
  const np = (
    lifted as unknown as { facets: Record<string, Record<string, unknown>> }
  ).facets.np;
  const edges = [
    ...(np.edges as string[][]),
    ...((spec.more_edges as string[][] | undefined) ?? []),
  ];
  delete spec.more_edges;
  const body = buildFacets("pod", { ...np, ...spec, edges } as never);
  for (const l of body.report.slice(0, 3)) log(l);
  bodies.push({
    name: "pod",
    body,
    mirror: true,
    into: "wing",
    weld: Number(process.env.POD_WELD ?? 0.12),
  });
} else if (
  (process.env.POD_KIND ?? "hull") === "hull" &&
  (!only || only.includes("pod"))
) {
  // each corner a closed 4 mm tetrahedron (the kernel hull ignores loose vertices)
  const e = 0.004;
  const pos: number[] = [];
  const tri: number[] = [];
  podHullPts.forEach((p, i) => {
    pos.push(
      ...p,
      p[0] + e,
      p[1],
      p[2],
      p[0],
      p[1] + e,
      p[2],
      p[0],
      p[1],
      p[2] + e,
    );
    const o = i * 4;
    tri.push(
      o,
      o + 2,
      o + 1,
      o,
      o + 1,
      o + 3,
      o,
      o + 3,
      o + 2,
      o + 1,
      o + 2,
      o + 3,
    );
  });
  const cloud = {
    positions: Float64Array.from(pos),
    triangles: Uint32Array.from(tri),
    region: new Uint32Array(tri.length / 3),
    regions: [{ name: "pod:body", op: "pod" }],
    hardEdges: new Uint32Array(0),
  };
  const mesh = kk.hull([cloud as never], "pod");
  mesh.regions = mesh.regions.map((r) => ({
    ...r,
    name: "pod:body",
    op: "pod",
  }));
  log(
    `pod: convex hull of ${podHullPts.length} corners, ${mesh.triangles.length / 3} tris`,
  );
  bodies.push({
    name: "pod",
    body: {
      mesh,
      lines: [],
      landmarks: [],
      report: ["pod: convex hull"],
      structure: { kind: "plate", op: "pod", spec: {} },
    },
    mirror: true,
    into: "wing",
    weld: Number(process.env.POD_WELD ?? 0.12),
  });
} else
  tryBuild(
    "pod",
    {
      corners_from: Object.keys(podPts),
      points: podPts,
      mirror: false,
      snap: 0.3,
      sections: [],
    },
    { mirror: true, into: "wing", weld: Number(process.env.POD_WELD ?? 0.12) }, // S22 pod weld 0.12 m (0.05 left a 24 mm gap)
  );
tryBuild(
  "nozzle",
  {
    corners_from: Object.keys(nozPts),
    points: nozPts,
    mirror: false,
    snap: 0.2,
    sections: [],
  },
  { mirror: true, into: "pod", weld: 0.04 },
);
tryBuild(
  "tail",
  {
    corners_from: Object.keys(tailPts),
    points: tailPts,
    snap: 0.3,
    sections: [],
  },
  { into: "hull", weld: 0.05 },
);
tryBuild(
  "fin",
  {
    plate: {
      outline: finOutline,
      thickness: 0.16,
      edge: { taper: 0.06 },
      face: "mid",
    },
    sections: [],
  },
  { mirror: true, into: "tail", weld: 0.04 },
);

const k = await MeshKernel.load();
let m;
try {
  const joined = joinBodies(k, "craft", bodies as never);
  log(
    `joined: ${(joined.report as string[])
      .filter((x) => /^(join|welds|contact)/.test(x))
      .join(" | ")
      .slice(0, 900)}`,
  );
  const f = facetBody(k, joined, {
    size: Number(process.env.SIZE ?? 0.5),
    symmetry: true,
    slivers: Number(process.env.SLIVERS ?? 5),
  });
  log(`faceted: ${(f.report as string[])[0]}`);
  for (const l of f.report as string[])
    if (/^(slivers|seam slivers)/.test(l)) log(l);
  m = f.mesh;
} catch (e) {
  log(`JOIN FAULT: ${(e as Error).message.split("\n").slice(0, 4).join(" ")}`);
  process.exit(1);
}
log(
  `model: ${m.triangles.length / 3} triangles, ${m.check?.ok ? "valid" : `not valid: ${m.check?.message}`}`,
);
fs.writeFileSync(path.join(out, "model.json"), JSON.stringify(meshToJSON(m)));
if (!sheets) process.exit(0);

const doc = JSON.parse(fs.readFileSync(st.doc, "utf8"));
const look = {
  ...doc.references.pictures[0].camera,
  aspect: st.width / st.height,
};
const studio = new Studio();
const mesh = fromRegionMesh(m, "clay");
// the key light from the picture camera's side and above; the coloured block and the glazing flat
const base = {
  edges: "both",
  light: { key: "upper_front_left", ratio: 4 },
  flat: [
    { region: "tail", colour: "#b8252b" },
    { region: "canopy", colour: "#b0662c" },
  ],
};
const write = async (name: string, opts: Record<string, unknown>) => {
  const s = await studio.sheet(mesh, { ...base, ...opts });
  const file = path.join(out, `${name}.png`);
  fs.writeFileSync(file, s.png);
  log(`${file}${s.overlay ? `: overlay gap ${s.overlay.gapPx} px` : ""}`);
};
const view = { camera: look, name: "picture camera" };
await write("views", {});
await write("over", {
  views: [view],
  tile: 1000,
  reference: { file: st.picture, view },
});
await write("beside", { views: [view], tile: 1000 });
await write("close-nose", {
  views: ["front_left", "left", "top", "front"],
  close: {
    box: [
      [-1.6, -1.2, -6.5],
      [1.6, 1.4, 0.4],
    ],
    pad: 0.2,
  },
});
for (const c of ["canopy", "pod", "tail", "wing"].filter((n) =>
  bodies.some((b) => b.name === n),
))
  await write(`close-${c}`, {
    views: ["front_left", "left", "top", "back_left"],
    close: { region: c, pad: 0.4 },
  });
await studio.close();
