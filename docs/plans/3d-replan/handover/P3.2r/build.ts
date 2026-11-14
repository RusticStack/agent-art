// Build script for P3.2r (not product code): the main masses of the multi-view craft, each built to the
// outlines traced on its orthographic views (plan from above, profile from the side, section shape from
// the front), joined with welds, faceted, compared per view and shown on look sheets.
//   node docs/plans/3d-replan/handover/P3.2r/build.ts <tracing doc .asset.json> <views.json> <out dir> [only=hull,wing,...] [nosheets]
// <views.json> (private, outside the repository) gives per view: picture path and the picture pixel of
// the world origin, see ORIGIN below. Every typed number is a statement S<n>, listed in handover/P3.2r.md.
// Axes: metres, Y up, the craft faces +Z, its left is +X. World origin: mid-length on the centre line,
// y 0 at the nose tip's height.
import fs from "node:fs";
import path from "node:path";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { buildSkin } from "../../../../../src/core3d/soft/skin.ts";
import { facetBody, joinBodies } from "../../../../../src/core3d/soft/join.ts";
import { silhouetteGaps, overlayPng } from "./gaps.ts";

type V2 = [number, number];
type V3 = [number, number, number];
const [docFile, viewsFile, out, ...flags] = process.argv.slice(2);
const only = flags
  .find((f) => f.startsWith("only="))
  ?.slice(5)
  .split(",");
const sheets = !flags.includes("nosheets");
fs.mkdirSync(out, { recursive: true });
const log = (s: string) => console.log(s);
const doc = JSON.parse(fs.readFileSync(docFile, "utf8"));
const views = JSON.parse(fs.readFileSync(viewsFile, "utf8")) as Record<
  string,
  { file: string; origin: V2; view: string }
>;
type Outline = { name: string; picture: string; segments_px: number[][] };
const outlines = new Map<string, Outline>(
  doc.references.outlines.map((o: Outline) => [o.name, o]),
);
const mppOf = (pic: string): number =>
  doc.references.pictures.find((p: { name: string }) => p.name === pic).scale
    .metres_per_px;

// ---- outlines as world polylines ----
/** Picture px -> the two world axes the view shows. top: (x, z); left: (z, y); front: (x, y). */
function toWorld(pic: string, p: V2): V2 {
  const v = views[pic];
  const m = mppOf(pic);
  const dx = (p[0] - v.origin[0]) * m;
  const dy = (p[1] - v.origin[1]) * m;
  if (v.view === "top") return [dx, dy]; // right +X, down +Z
  if (v.view === "left") return [-dx, -dy]; // right -Z, down -Y
  if (v.view === "front") return [dx, -dy];
  return [-dx, -dy]; // back: right -X
}
function poly(name: string): V2[] {
  const o = outlines.get(name);
  if (!o) throw new Error(`no outline ${name}`);
  const pts: V2[] = [];
  for (const s of o.segments_px) {
    pts.push(toWorld(o.picture, [s[0], s[1]]));
    if (s.length >= 6) pts.push(toWorld(o.picture, [s[4], s[5]]));
  }
  return pts;
}
/** Values of the first axis where the closed polyline crosses second axis = t. */
function cross(pl: V2[], t: number): number[] {
  const r: number[] = [];
  for (let i = 0; i < pl.length; i++) {
    const a = pl[i];
    const b = pl[(i + 1) % pl.length];
    if ((a[1] - t) * (b[1] - t) <= 0 && a[1] !== b[1]) {
      const f = (t - a[1]) / (b[1] - a[1]);
      r.push(a[0] + f * (b[0] - a[0]));
    }
  }
  return r.sort((x, y) => x - y);
}
/** Same with the axes swapped: values of the second axis where the first axis = t. */
function crossY(pl: V2[], t: number): number[] {
  return cross(
    pl.map(([a, b]) => [b, a] as V2),
    t,
  );
}
const span = (v: number[]): [number, number] => [v[0], v[v.length - 1]];

const plan = poly("top_hull"); // (x, z)
const profile = poly("left_hull"); // (z, y)
const planAll = poly("top_all");
/** Half width of the hull's plan at z (centre line x 0). */
const halfAt = (pl: V2[], z: number): number => {
  const xs = cross(pl, z);
  return xs.length ? Math.max(...xs.map(Math.abs)) : 0;
};
/** [bottom, top] of a side outline at z. */
const ysAt = (pl: V2[], z: number): [number, number] => span(crossY(pl, z));
const ext = (pl: V2[], i: 0 | 1): [number, number] => [
  Math.min(...pl.map((p) => p[i])),
  Math.max(...pl.map((p) => p[i])),
];
const nose = ext(planAll, 1)[1];
const tail = ext(planAll, 1)[0];
log(
  `plan: nose z ${nose.toFixed(2)}, tail z ${tail.toFixed(2)}; side: ${ext(profile, 0).map((v) => v.toFixed(2))}`,
);

type Body = Record<string, unknown> & { name: string; body: unknown };
const bodies: Body[] = [];
const want = (n: string) => !only || only.includes(n);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

// S1 pod range in the side view: the hull's underside is hidden behind the pod there; its bottom is the
// straight line between the bottoms just ahead of and behind the pod.
const podZ = ext(poly("top_pod"), 1);
const hidF = podZ[1] + 0.35;
const hidR = podZ[0] - 0.35;
const bottomAt = (z: number): number => {
  if (z > hidR && z < hidF) {
    const f = (z - hidR) / (hidF - hidR);
    return ysAt(profile, hidR)[0] * (1 - f) + ysAt(profile, hidF)[0] * f;
  }
  return ysAt(profile, z)[0];
};
// S2 canopy hump: the deck line runs straight under it between these z (read on the side view).
const CAN = [-2.7, 1.6];
const deckAt = (z: number): number => {
  if (z > CAN[0] && z < CAN[1]) {
    const f = (z - CAN[0]) / (CAN[1] - CAN[0]);
    return ysAt(profile, CAN[0])[1] * (1 - f) + ysAt(profile, CAN[1])[1] * f;
  }
  return ysAt(profile, z)[1];
};

// ---- hull: nose point to the rear block, a skin through stations from plan and profile ----
// S3 rear block starts at z -3.0 (red begins: top view -3.15, side -2.93)
const BLOCK = -3.0;
if (want("hull")) {
  const stations: number[] = [];
  for (let z = BLOCK - 0.2; z < nose - 0.9; z += z > 5 ? 0.7 : 0.55)
    stations.push(z);
  stations.push(nose - 0.6);
  // S4 section shape read on the front view: a shield hood (widest high up), a V underside to a keel,
  // the canopy as a raised shoulder on the centre.
  const sections = stations.map((z) => {
    const hw = Math.max(0.05, halfAt(plan, z));
    const [B0, T] = [bottomAt(z), ysAt(profile, z)[1]];
    const D = Math.min(deckAt(z), T);
    const B = Math.min(B0, D - 0.1);
    const H = D - B;
    const S = D + 0.6 * (T - D);
    const pts: V2[] = [
      [0, T],
      [-0.28 * hw, S],
      [-0.9 * hw, D - 0.04 * H],
      [-hw, D - 0.16 * H],
      [-0.45 * hw, B + 0.28 * H],
      [0, B],
      [0.45 * hw, B + 0.28 * H],
      [hw, D - 0.16 * H],
      [0.9 * hw, D - 0.04 * H],
      [0.28 * hw, S],
    ].map(([u, v]) => [r3(u), r3(v)] as V2);
    return { at: z - stations[0], points: pts };
  });
  const last = sections[sections.length - 1].points;
  const hull = buildSkin("hull", {
    spine: {
      start: [0, 0, stations[0]],
      dir: [0, 0, 1],
      length: stations[stations.length - 1] - stations[0],
    },
    sections,
    ends: {
      start: "flat",
      end: {
        kind: "point",
        length: nose - stations[stations.length - 1],
        apex: [0, r3((last[0][1] + last[5][1]) / 2)],
      },
    },
    detail: 0.12,
  });
  log(`hull: ${hull.report[0]}`);
  bodies.push({ name: "hull", body: hull });
}

// ---- rear block and engine end: two skins, the block boxy, the engine end narrower to the tail ----
// S5 block to engine end step at z -8.6 (top view: the side flanks end; side view: the red ends).
const ENGINE = -8.6;
if (want("rear")) {
  const mk = (
    name: string,
    z0: number,
    z1: number,
    n: number,
    pointEnd: boolean,
  ) => {
    const zs: number[] = [];
    for (let i = 0; i <= n; i++) zs.push(z0 + ((z1 - z0) * i) / n);
    const sections = zs.map((z) => {
      const hw = Math.max(0.08, halfAt(plan, z));
      const [B, T] = ysAt(profile, z);
      const H = T - B;
      // S6 block section: narrow flat top (0.35 of the width), long upper chamfers, chamfered lower corners (rear view)
      const pts: V2[] = [
        [-0.35 * hw, T],
        [-hw, T - 0.45 * H],
        [-hw, B + 0.3 * H],
        [-0.55 * hw, B],
        [0.55 * hw, B],
        [hw, B + 0.3 * H],
        [hw, T - 0.45 * H],
        [0.35 * hw, T],
      ].map(([u, v]) => [r3(u), r3(v)] as V2);
      return { at: z - z0, points: pts };
    });
    return buildSkin(name, {
      spine: { start: [0, 0, z0], dir: [0, 0, 1], length: z1 - z0 },
      sections: sections.map((s) => ({ ...s, at: Math.abs(s.at) })),
      ends: pointEnd
        ? { start: { kind: "point", length: 0.4 }, end: "flat" }
        : { start: "flat", end: "flat" },
      detail: 0.1,
    });
  };
  // spines run forward: start at the rear end
  const block = mk("block", ENGINE, BLOCK + 0.3, 6, false);
  log(`block: ${block.report[0]}`);
  bodies.push({
    name: "block",
    body: block,
    into: want("hull") ? "hull" : undefined,
    weld: 0.1,
  });
  const eng = mk("engine", ext(profile, 0)[0] + 0.4, ENGINE + 0.2, 3, true);
  log(`engine: ${eng.report[0]}`);
  bodies.push({ name: "engine", body: eng, into: "block", weld: 0.1 });
}

// ---- wing plates: plan corners from the top view's whole outline, a stated height and thickness ----
// S7 wing mid plane y -0.45 (0.2 m above the pod's middle height in the side view, as the front view shows it), level (the front view shows no
// dihedral). S8 thickness 0.65 m at the root to 0.55 m at the tip (front view), edges tapered over 0.15 m.
const WING_Y = -0.45;
if (want("wing")) {
  const top = views.above;
  const px = (x: number, y: number): V3 => {
    const [wx, wz] = toWorld("above", [x, y]);
    return [r3(-wx), WING_Y, r3(wz)]; // the picture's left wing is -X: state it as the +X one
  };
  void top;
  // corners from the top_all outline (picture px): root LE inside the hull, swept LE to the nacelle
  // front, short LE to the pod, the tip inside the pod, the stepped trailing edge, root TE in the hull.
  const outline: V3[] = [
    px(372, 1140),
    px(253, 821),
    px(178, 836),
    px(178, 611),
    px(189, 611),
    px(261, 544),
    px(278, 528),
    px(372, 495),
  ];
  const wing = buildSkin("wing", {
    sections: [],
    plate: {
      outline,
      thickness: { root: 0.65, tip: 0.55 },
      edge: { taper: 0.15 },
      face: "mid",
    },
  });
  log(`wing: ${wing.report[0]}`);
  bodies.push({
    name: "wing",
    body: wing,
    mirror: true,
    into: want("hull") ? "hull" : undefined,
    weld: 0.12,
  });
}

// ---- outboard pods: plan from the top view (z range and width), profile from the side view ----
if (want("pod")) {
  const pp = poly("top_pod");
  const ps = poly("left_pod");
  const [z0, z1] = ext(pp, 1);
  const [s0, s1] = ext(ps, 0);
  // S9 the side view's pod is 0.7 m longer than the top view's (a wedge in front of it); the top view
  // is trusted for z: the side profile is stretched onto the top view's z range.
  const sideZ = (z: number) => s0 + ((z - z0) / (z1 - z0)) * (s1 - s0);
  const zs: number[] = [];
  const n = 10;
  for (let i = 0; i <= n; i++)
    zs.push(z0 + 0.15 + ((z1 - 0.35 - (z0 + 0.15)) * i) / n);
  const sections = zs.map((z) => {
    const xs = cross(pp, z);
    const [xa, xb] = span(xs.map((x) => -x));
    const c = (xa + xb) / 2;
    const a = (xb - xa) / 2;
    const [B, T] = ysAt(ps, sideZ(z));
    const yc = (B + T) / 2;
    const b = (T - B) / 2;
    // S10 pod section: an eight-sided box, narrower on top and bottom (front view)
    const pts: V2[] = [
      [-0.55 * a, b],
      [-a, 0.35 * b],
      [-a, -0.45 * b],
      [-0.5 * a, -b],
      [0.5 * a, -b],
      [a, -0.45 * b],
      [a, 0.35 * b],
      [0.55 * a, b],
    ].map(([u, v]) => [r3(u + c), r3(v + yc)] as V2);
    return { at: z - zs[0], points: pts };
  });
  const lastPts = sections[n].points;
  const cx = (lastPts[0][0] + lastPts[7][0]) / 2;
  const pod = buildSkin("pod", {
    spine: { start: [0, 0, zs[0]], dir: [0, 0, 1], length: zs[n] - zs[0] },
    sections,
    ends: {
      start: "flat",
      end: {
        kind: "point",
        length: 0.3,
        apex: [r3(cx), r3((lastPts[0][1] + lastPts[3][1]) / 2)],
      },
    },
    detail: 0.08,
  });
  log(`pod: ${pod.report[0]}`);
  bodies.push({
    name: "pod",
    body: pod,
    mirror: true,
    into: want("wing") ? "wing" : undefined,
    weld: 0.12,
  });
}

// ---- nacelles on the wings: plan from the top view, heights stated ----
// S11 nacelle bottom on the wing's top face, top 0.85 m above the wing's mid plane (front view domes).
if (want("nacelle")) {
  const pn = poly("top_nacelle");
  const [z0, z1] = ext(pn, 1);
  const zs: number[] = [];
  const n = 8;
  for (let i = 0; i <= n; i++)
    zs.push(z0 + 0.1 + ((z1 - 0.3 - (z0 + 0.1)) * i) / n);
  const B = WING_Y;
  const T = WING_Y + 0.85;
  const sections = zs.map((z) => {
    const [xa, xb] = span(cross(pn, z).map((x) => -x));
    const c = (xa + xb) / 2;
    const a = Math.max(0.08, (xb - xa) / 2);
    const yc = (B + T) / 2;
    const b = (T - B) / 2;
    const pts: V2[] = [
      [-0.45 * a, b],
      [-a, 0.3 * b],
      [-a, -0.5 * b],
      [-0.6 * a, -b],
      [0.6 * a, -b],
      [a, -0.5 * b],
      [a, 0.3 * b],
      [0.45 * a, b],
    ].map(([u, v]) => [r3(u + c), r3(v + yc)] as V2);
    return { at: z - zs[0], points: pts };
  });
  const lp = sections[n].points;
  const nac = buildSkin("nacelle", {
    spine: { start: [0, 0, zs[0]], dir: [0, 0, 1], length: zs[n] - zs[0] },
    sections,
    ends: {
      start: "flat",
      end: {
        kind: "point",
        length: 0.3,
        apex: [r3((lp[0][0] + lp[7][0]) / 2), r3((lp[0][1] + lp[3][1]) / 2)],
      },
    },
    detail: 0.08,
  });
  log(`nacelle: ${nac.report[0]}`);
  bodies.push({
    name: "nacelle",
    body: nac,
    mirror: true,
    into: want("wing") ? "wing" : undefined,
    weld: 0.1,
  });
}

// ---- the rear block's two fins: plates from the top view outline, tilted up and out ----
// S12 fin root on the block side at the block's upper corner height; S13 fins tilt 10 deg up (rear view: nearly level).
if (want("fin")) {
  const pxw = (x: number, y: number) => toWorld("above", [x, y]);
  const root = [pxw(371, 260), pxw(336, 473)];
  const tip = [pxw(289, 359), pxw(284, 426)];
  const zr = (root[0][1] + root[1][1]) / 2;
  const [B, T] = ysAt(profile, zr);
  const y0 = T - 0.3 * (T - B);
  const tilt = (10 * Math.PI) / 180;
  const at = (p: V2, rootX: number): V3 => {
    const d = Math.abs(p[0]) - rootX;
    return [
      r3(rootX + d * Math.cos(tilt)),
      r3(y0 + d * Math.sin(tilt)),
      r3(p[1]),
    ];
  };
  const rx = Math.abs(root[0][0]) - 0.15;
  const outline: V3[] = [
    [r3(rx), r3(y0), r3(root[0][1])],
    at(tip[0], rx),
    at(tip[1], rx),
    [r3(rx), r3(y0), r3(root[1][1])],
  ];
  const fin = buildSkin("fin", {
    sections: [],
    plate: {
      outline,
      thickness: { root: 0.16, tip: 0.1 },
      edge: { taper: 0.05 },
    },
  });
  log(`fin: ${fin.report[0]}`);
  bodies.push({
    name: "fin",
    body: fin,
    mirror: true,
    into: want("rear") ? "block" : undefined,
    weld: 0.06,
  });
}

// ---- join, facet ----
const k = await MeshKernel.load();
let m: RegionMesh;
const clean = bodies.map((b) =>
  Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)),
);
try {
  const joined =
    clean.length === 1 && !clean[0].mirror
      ? (clean[0].body as never)
      : joinBodies(k, "craft", clean as never);
  if (clean.length > 1 || clean[0].mirror)
    log(
      `joined: ${(joined as { report: string[] }).report
        .filter((x) => /^(join|welds|contact)/.test(x))
        .join(" | ")
        .slice(0, 600)}`,
    );
  // S14 facet size 0.45 m (the target's facets on the hull read about 0.4 to 0.6 m across)
  const f = facetBody(k, joined, {
    size: Number(process.env.SIZE ?? 0.45),
    symmetry: true,
    slivers: 5,
  });
  log(`faceted: ${(f.report as string[])[0]}`);
  for (const l of f.report as string[])
    if (/^slivers/.test(l)) log(l.slice(0, 300));
  m = f.mesh;
} catch (e) {
  log(`FAULT: ${(e as Error).message.split("\n").slice(0, 4).join(" ")}`);
  process.exit(1);
}
log(
  `model: ${m.triangles.length / 3} triangles, ${m.check?.ok ? "closed and valid" : `not valid: ${m.check?.message}`}`,
);
fs.writeFileSync(path.join(out, "model.json"), JSON.stringify(meshToJSON(m)));

// ---- compare per view: whole craft against the whole outlines, the mass against its own outlines ----
const length = nose - tail;
const pairs: [string, string][] = [
  ["above", "top_all"],
  ["left", "left_all"],
  ["front", "front_all"],
  ["back", "back_all"],
];
const own: Record<string, [string, string][]> = {
  hull: [
    ["above", "top_hull"],
    ["left", "left_hull"],
  ],
  pod: [
    ["above", "top_pod"],
    ["left", "left_pod"],
  ],
  nacelle: [["above", "top_nacelle"]],
};
const results: string[] = [];
const doCompare = async (
  tag: string,
  list: [string, string][],
  regions?: RegExp,
) => {
  for (const [pic, name] of list) {
    const v = views[pic];
    const g = silhouetteGaps(m, {
      view: v.view,
      origin: v.origin,
      mpp: mppOf(pic),
      ref: outlines.get(name)!.segments_px,
      size: [v.size[0], v.size[1]],
      length,
      regions,
      fitVertical: v.view === "front" || v.view === "back",
    });
    results.push(`${tag} ${pic} vs ${name}: ${g.text}`);
    if (sheets && !regions)
      await overlayPng(v.file, g, path.join(out, `private-over-${pic}.png`));
  }
};
await doCompare("craft", pairs);
for (const [mass, list] of Object.entries(own))
  if (bodies.some((b) => b.name === mass))
    await doCompare(mass, list, new RegExp(`^${mass}:|^craft:.*${mass}`));
for (const l of results) log(l);
fs.writeFileSync(path.join(out, "compare.txt"), results.join("\n"));
if (!sheets) process.exit(0);

// ---- sheets: 8 views flat shaded with feature edges ----
const studio = new Studio();
const mesh = fromRegionMesh(m, "clay");
const s = await studio.sheet(mesh, {
  edges: "feature",
  light: { key: "upper_front_left", ratio: 4 },
} as never);
fs.writeFileSync(path.join(out, "views.png"), s.png);
log(path.join(out, "views.png"));
// per view: the picture, the model at the picture's scale, the model over the picture (look service)
const shifts: Record<string, number> = JSON.parse(process.env.SHIFTS ?? "{}");
for (const pic of Object.keys(views)) {
  const v = views[pic];
  const o: [number, number] = [v.origin[0], v.origin[1] + (shifts[pic] ?? 0)];
  const r = await studio.sheet(mesh, {
    views: [],
    edges: "feature",
    reference: {
      file: v.file,
      view: v.view,
      mpp: mppOf(pic),
      origin: o,
      gap: false,
    },
  } as never);
  fs.writeFileSync(path.join(out, `private-beside-${pic}.png`), r.png);
}
// a perspective view from about the direction of the perspective picture
const p = await studio.sheet(mesh, {
  views: [
    {
      name: "persp",
      camera: {
        fov: 30,
        az: Number(process.env.PAZ ?? 40),
        el: 32,
        distance: 34,
      },
    },
  ],
  tile: 1200,
  edges: "feature",
  light: { key: "upper_front_left", ratio: 4 },
} as never);
fs.writeFileSync(path.join(out, "persp.png"), p.png);
await studio.close();
