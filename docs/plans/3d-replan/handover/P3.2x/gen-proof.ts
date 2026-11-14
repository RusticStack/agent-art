// P3.2x generated proof (not product code): the third generated craft (hollow flank, rounded pod,
// canted fins on the hull, nacelles on the wing) from its four renders alone, in one craft
// document using the P3.2x calls: fins from the side view with stated thickness, cant from the
// front view and a foot on the hull (x fitted by the craft's `fit`); nacelles `on` the wing;
// the wing flush with the hull's top at the root; the pod's sections traced front and rear; the
// hull's hollow flank family; the walls check; seeded facets on the whole craft at three sizes;
// the perspective camera from the outline and three part masks.
// Run: node docs/plans/3d-replan/handover/P3.2x/gen-proof.ts <out folder>
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {
  buildCraft,
  type CraftSpec,
} from "../../../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { outlineNumbers } from "../../../../../src/core3d/compare/outlines.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { encodePng } from "../../../../../src/core3d/backends/picture.ts";
import { camBasis } from "../../../../../src/core3d/ref/campairs.ts";
import { meshCentre } from "../../../../../src/core3d/ref/camera.ts";
import { craftCamera } from "../../../../../src/core3d/ref/craftcam.ts";
import {
  depthRender,
  meshEdges,
  shadedRender,
} from "../../../../../src/core3d/ref/depth.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import {
  craftParts,
  craftReferences,
  TRUTH2,
  TRUTH3,
  VIEWS,
  wholeCraft,
} from "../../../../../test/3d/soft/viewcraft.ts";

const out = process.argv[2];
fs.mkdirSync(out, { recursive: true });
const set = craftReferences(
  fs.mkdtempSync(path.join(os.tmpdir(), "p32x-gen-")),
  {
    origin: true,
    v3: true,
  },
);
const k = await MeshKernel.load();

export const CRAFT3: CraftSpec = {
  bodies: [
    {
      name: "hull",
      kind: "from_views",
      spec: {
        plan: "top_hull",
        profile: "left_hull",
        // spine family: the hollow family has no raised spine, and the hull's traced front and rear
        // outlines as its section give a self-intersecting skin (see the handover)
        section: { family: "spine" },
        bumps: [{ name: "canopy", plan: "top_canopy", profile: "left_canopy" }],
      },
      outlines: ["top_hull", "left_hull", "front_hull"],
    },
    {
      name: "pod",
      kind: "from_views",
      mirror: true,
      spec: {
        plan: "top_pod",
        profile: "left_pod",
        centre: "own",
        section: { front: "front_pod", rear: "back_pod" },
        ends: { front: { outline: "front_intake", depth: -0.3 } },
      },
      outlines: ["top_pod", "left_pod", "front_pod"],
    },
    {
      name: "wing",
      kind: "bridge",
      mirror: true,
      spec: {
        plan: "top_wing",
        thickness: "front_wing",
        section: { family: "lens" },
        from: { body: "hull", line: "chine.chine_l", blend: 0.6, flush: "top" },
        to: { body: "pod", blend: 0.4 },
        clamp: true,
      },
      outlines: ["top_wing"],
    },
    {
      name: "fin",
      kind: "from_views",
      mirror: true,
      spec: {
        along: "y",
        plan: "left_fin",
        thick: { root: 0.14, tip: 0.05 },
        section: { family: "wedge" },
        cant: "front_fin",
        x: 0.4,
        on: "hull",
      },
      fit: {
        handles: [{ name: "fin.x", path: "x", value: 0.4, min: 0.2, max: 0.9 }],
        outlines: ["front_fin"],
      },
      outlines: ["left_fin", "front_fin"],
    },
    {
      name: "nacelle",
      kind: "from_views",
      mirror: true,
      spec: {
        plan: "top_nacelle",
        profile: "left_nacelle",
        centre: "own",
        section: { family: "lens" },
        on: "wing",
      },
      outlines: ["top_nacelle", "left_nacelle", "front_nacelle"],
    },
  ],
  join: true,
} as never;

const truth = wholeCraft(craftParts({ v3: true }));
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Extents of a slice of the named body by the plane axis = at (side: +x only when axis is not 0). */
function slice(m: RegionMesh, prefix: string, axis: 0 | 1 | 2, at: number) {
  const P = m.positions;
  const T = m.triangles;
  const pts: number[][] = [];
  for (let t = 0; t < T.length; t += 3) {
    const reg = m.regions[m.region[t / 3]]?.name ?? "";
    if (
      prefix &&
      !reg.startsWith(`${prefix}:`) &&
      !reg.startsWith(`${prefix}.m:`)
    )
      continue;
    for (let e = 0; e < 3; e++) {
      const a = T[t + e] * 3;
      const b = T[t + ((e + 1) % 3)] * 3;
      const da = P[a + axis] - at;
      const db = P[b + axis] - at;
      if (da * db > 0 || da === db) continue;
      const f = da / (da - db);
      const p = [0, 1, 2].map((q) => P[a + q] + f * (P[b + q] - P[a + q]));
      if (axis !== 0 && p[0] <= 0) continue;
      pts.push(p);
    }
  }
  const lo = (q: number) => Math.min(...pts.map((p) => p[q]));
  const hi = (q: number) => Math.max(...pts.map((p) => p[q]));
  return {
    n: pts.length,
    ext: (q: number) => (pts.length ? hi(q) - lo(q) : 0),
    lo,
    hi,
  };
}

function minAngle(m: RegionMesh): number {
  const P = m.positions;
  const T = m.triangles;
  let lo = 180;
  for (let t = 0; t < T.length; t += 3)
    for (let q = 0; q < 3; q++) {
      const a = T[t + q] * 3;
      const b = T[t + ((q + 1) % 3)] * 3;
      const c = T[t + ((q + 2) % 3)] * 3;
      const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
      const w = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
      const cos =
        (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) /
        ((Math.hypot(...u) || 1) * (Math.hypot(...w) || 1));
      lo = Math.min(
        lo,
        (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI,
      );
    }
  return lo;
}
const lines: string[] = [];
let typed = 0;
const walk = (v: unknown): void => {
  if (typeof v === "number") typed++;
  else if (Array.isArray(v)) v.forEach(walk);
  else if (v && typeof v === "object") Object.values(v).forEach(walk);
};
walk(CRAFT3);
const t0 = Date.now();
const r = buildCraft("craft", CRAFT3, { refs: set.refs, kernel: k });
const secs = ((Date.now() - t0) / 1000).toFixed(1);
const model = r.mesh;
lines.push(
  `calls: 1 craft document (${secs} s); typed numbers in it: ${typed}, none of them outline points; joined model ${model.triangles.length / 3} triangles, smallest angle ${minAngle(model).toFixed(2)} deg`,
);
// outline numbers per view: model and truth against each view's whole silhouette and parts
lines.push(
  "outline numbers per view (whole silhouette: the joined model; a part: that body's triangles on the +x side):",
);
const numbers = (m: RegionMesh, label: string) => {
  for (const v of VIEWS) {
    const list = [
      { outline: "silhouette", picture: `pic_${v}` },
      ...["hull", "pod", "fin", "nacelle"].map((b) => ({
        outline: `${v}_${b}`,
        picture: `pic_${v}`,
        body: b,
        ...(b === "hull" ? {} : { side: "+x" as const }),
      })),
    ];
    const n = outlineNumbers(m, set.refs, list);
    lines.push(
      `  ${label} ${v}: ${n.gaps.map((g) => `${g.outline} median ${g.median_m} m, ${Math.round(g.within * 100)} % within ${g.tolerance} m, overlap ${Math.round(g.overlap * 100)} %`).join("; ")}`,
    );
  }
};
numbers(model, "model");
numbers(truth, "truth");
// sections and places against the truth
lines.push("against the truth:");
for (const z of [-3, 0, 3]) {
  const a = slice(model, "hull", 2, z);
  const b = slice(truth, "hull", 2, z);
  lines.push(
    `  hull at z ${z} (one side): half width ${r3(a.ext(0))} m (truth ${r3(b.ext(0))}), height ${r3(a.ext(1))} m (truth ${r3(b.ext(1))})`,
  );
}
for (const z of [-2, 0, 1]) {
  const a = slice(model, "pod", 2, z);
  const b = slice(truth, "pod", 2, z);
  lines.push(
    `  pod at z ${z}: width ${r3(a.ext(0))} m (truth ${r3(b.ext(0))}), height ${r3(a.ext(1))} m (truth ${r3(b.ext(1))}), centre x ${r3((a.lo(0) + a.hi(0)) / 2)} (truth ${r3((b.lo(0) + b.hi(0)) / 2)})`,
  );
}
for (const x of [1.45, 2.5]) {
  const a = slice(model, "wing", 0, x);
  const b = slice(truth, "wing", 0, x);
  lines.push(
    `  wing at x ${x}: chord ${r3(a.ext(2))} m (truth ${r3(b.ext(2))}), thickness ${r3(a.ext(1))} m (truth ${r3(b.ext(1))}), middle y ${r3((a.lo(1) + a.hi(1)) / 2)} (truth ${r3((b.lo(1) + b.hi(1)) / 2)})`,
  );
}
const F = TRUTH3.fin;
for (const y of [0.5, 1.0]) {
  const a = slice(model, "fin", 1, y);
  const b = slice(truth, "fin", 1, y);
  lines.push(
    `  fin at y ${y}: chord ${r3(a.ext(2))} m (truth ${r3(b.ext(2))}), thickness ${r3(a.ext(0))} m (truth ${r3(b.ext(0))}), middle x ${r3((a.lo(0) + a.hi(0)) / 2)} (truth ${r3((b.lo(0) + b.hi(0)) / 2)})`,
  );
}
const N = TRUTH3.nacelle;
for (const z of [-2, -1.1, 0]) {
  const a = slice(model, "nacelle", 2, z);
  const b = slice(truth, "nacelle", 2, z);
  lines.push(
    `  nacelle at z ${z}: width ${r3(a.ext(0))} m (truth ${r3(b.ext(0))}), top y ${r3(a.hi(1))} (truth ${r3(b.hi(1))}), bottom y ${r3(a.lo(1))} (truth ${r3(b.lo(1))})`,
  );
}
lines.push(
  `  truth: fin x ${F.x}, cant ${F.cant} deg, root thickness ${F.root.thick}, tip ${F.tip.thick}; nacelle height ${N.height} m above the wing; wing tip x ${TRUTH2.wing.tip.x}`,
);
lines.push("reply of the craft call:", ...r.report);

// 8 views beside the truth
const studio = new Studio();
const shade = {
  edges: "feature",
  light: { key: "upper_front_left", ratio: 4 },
} as never;
const sheetOf = async (m: RegionMesh) =>
  (await studio.sheet(fromRegionMesh(m, "clay"), shade)).png;
async function stack(a: Uint8Array, b: Uint8Array, file: string) {
  const ma = await sharp(a).metadata();
  const mb = await sharp(b).metadata();
  await sharp({
    create: {
      width: Math.max(ma.width ?? 0, mb.width ?? 0),
      height: (ma.height ?? 0) + (mb.height ?? 0) + 8,
      channels: 3,
      background: "#222",
    },
  })
    .composite([
      { input: Buffer.from(a), left: 0, top: 0 },
      { input: Buffer.from(b), left: 0, top: (ma.height ?? 0) + 8 },
    ])
    .png()
    .toFile(file);
}
const a = await sheetOf(model);
const b = await sheetOf(truth);
fs.writeFileSync(path.join(out, "model-8views.png"), a);
fs.writeFileSync(path.join(out, "truth-8views.png"), b);
await stack(a, b, path.join(out, "model-over-truth.png"));

// seeded facets on the whole craft at three sizes
// on the whole craft first (the reply says why when refused), then on each body
lines.push("seeded facets:");
for (const size of [0.6, 0.35, 0.2]) {
  const t1 = Date.now();
  const whole = buildCraft(
    "craft",
    { ...CRAFT3, facets: { method: "seeded", size } } as never,
    { refs: set.refs, kernel: k },
  );
  const refused = whole.report.find((l) => /craft facets/.test(l));
  const perBody = {
    ...CRAFT3,
    bodies: CRAFT3.bodies.map((b) =>
      b.name === "fin"
        ? b
        : { ...b, spec: { ...b.spec, facets: { method: "seeded", size } } },
    ),
  };
  const f = refused?.includes("refused")
    ? buildCraft("craft", perBody as never, { refs: set.refs, kernel: k })
    : whole;
  lines.push(
    `  size ${size} m (${((Date.now() - t1) / 1000).toFixed(1)} s): whole craft: ${refused ?? "none"}`,
    `    ${f === whole ? "whole craft" : "per body (hull, pod, wing, nacelle)"}: ${f.mesh.check?.ok ? "valid" : `NOT valid ${f.mesh.check?.message}`}, ${f.mesh.triangles.length / 3} triangles, smallest angle ${minAngle(f.mesh).toFixed(2)} deg; ${f.report.slice(1, 5).join(" / ")}`,
  );
  fs.writeFileSync(
    path.join(out, `facets-${size}-8views.png`),
    await sheetOf(f.mesh),
  );
}
await studio.close();

// the perspective camera from the outline and three part masks (truth rendered as the picture)
const W = 960;
const H = 600;
const centre = meshCentre({
  positions: truth.positions,
  indices: truth.triangles,
}).centre;
const cam = camBasis(
  { az: 40, el: 24, roll: 2, distance: 20, fov: 36, sx: 0, sy: 0 },
  centre,
  W,
  H,
);
const pic = path.join(out, "persp-truth.png");
await encodePng(shadedRender(truth, cam, W, H), pic);
const E = meshEdges(truth);
const D = depthRender(E, cam, W, H);
const maskOf = (want: (b: string) => boolean) => {
  const m = new Uint8Array(W * H);
  for (let i = 0; i < m.length; i++)
    if (D.body[i] >= 0 && want(E.bodies[D.body[i]])) m[i] = 255;
  return m;
};
const c = await craftCamera(model, pic, {
  outline: maskOf(() => true),
  parts: ["fin", "nacelle"].map((p) => ({
    body: p,
    mask: maskOf((x) => x === p),
  })),
  sheet: path.join(out, "persp-sheet.png"),
});
lines.push(
  "perspective camera (outline + fin and nacelle masks):",
  ...c.lines.map((l) => `  ${l}`),
);
fs.writeFileSync(path.join(out, "numbers.txt"), lines.join("\n"));
console.log(lines.join("\n"));
