// Proof sheets for P3.1 (soft bodies). No private pictures: every reference outline here is
// generated from the stated sections.
//   node docs/plans/3d-replan/handover/P3.1/proofs.ts <out dir> [pod nose cushion hull]
// Writes per proof: <name>-clay.png (8 views, clay, feature and hard edges), <name>-facet-<size>.png
// (faceted, two sizes), <name>-compare.txt (compare replies against the generated top and side
// silhouettes), and one line of numbers per sheet on stdout.
import fs from "node:fs";
import path from "node:path";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import type { RegionMesh, Vec3 } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { compare } from "../../../../../src/core3d/compare/compare.ts";
import { buildSkin } from "../../../../../src/core3d/soft/skin.ts";
import type { SkinSpec } from "../../../../../src/core3d/soft/skin.ts";
import { facetBody, joinBodies } from "../../../../../src/core3d/soft/join.ts";
import { buildBlend } from "../../../../../src/core3d/soft/blend.ts";
import { sculptAll } from "../../../../../src/core3d/soft/sculpt.ts";
import type { SoftBody } from "../../../../../src/core3d/soft/types.ts";
import { silhouetteState, statedOutlines } from "../../../../../test/3d/soft/cases.ts";

const out = process.argv[2] ?? "evidence/P3.1";
const want = new Set(process.argv.slice(3));
const on = (n: string) => !want.size || want.has(n);
fs.mkdirSync(out, { recursive: true });
const k = await MeshKernel.load();
const studio = new Studio();

async function sheet(name: string, mesh: RegionMesh, colour: "clay" | "region" | "tone" = "clay", extra: Record<string, unknown> = {}) {
  const s = await studio.sheet(fromRegionMesh(mesh, colour), {
    edges: "both",
    mode: colour === "clay" ? "clay" : "colors",
    ...extra,
  });
  const file = path.join(out, `${name}.png`);
  fs.writeFileSync(file, s.png);
  console.log(`${file}: ${mesh.triangles.length / 3} triangles, ${mesh.check?.ok ? "valid" : `NOT valid: ${mesh.check?.message}`}`);
}

function compareTo(name: string, mesh: RegionMesh, loops: { view: string; points: Vec3[] }[]) {
  const dir = path.join(out, `${name}-ref`);
  const state = silhouetteState(dir, loops);
  const r = compare(mesh, { state, place: Object.fromEntries(loops.map((l) => [`pic_${l.view}`, [800, 600]])), remember: false });
  const text = r.lines.join("\n");
  fs.writeFileSync(path.join(out, `${name}-compare.txt`), text + "\n");
  for (const v of r.views) console.log(`  compare ${name} ${v.view}: overlap ${((v.silhouette?.overlap ?? 0) * 100).toFixed(1)}%, largest off ${((v.silhouette?.error ?? 0) * 1000).toFixed(1)} mm`);
}

async function facets(name: string, body: SoftBody, sizes: number[], symmetry = true) {
  for (const size of sizes) {
    const f = facetBody(k, body, { size, uneven: 0.6, seed: 3, symmetry });
    console.log(`  ${name} size ${size}: ${f.report[0]}`);
    await sheet(`${name}-facet-${size}`, f.mesh, "tone", { light: { key: "upper_front_left", ratio: 6 } });
  }
}

// ---------- (a) engine pod: ruled, rounded sections, intake lip, domed tail ----------
const podSpec: SkinSpec = {
  between: "ruled",
  sections: [
    { name: "tail", at: 0, w: 0.5, h: 0.46, round: 0.08 },
    { name: "body", at: 1.2, w: 0.62, h: 0.58, round: 0.1 },
    { name: "neck", at: 1.85, w: 0.58, h: 0.54, round: 0.09 },
    { name: "lip", at: 2.0, w: 0.66, h: 0.62, round: 0.11 },
  ],
  ends: { start: { kind: "dome", length: 0.35 }, end: "flat" },
  detail: 0.02,
};
const mouthSpec: SkinSpec = {
  spine: { start: [0, 0, 1.75] },
  sections: [
    { at: 0, w: 0.4, h: 0.36, round: 0.06 },
    { at: 0.35, w: 0.54, h: 0.5, round: 0.09 },
  ],
  detail: 0.02,
};
if (on("pod")) {
  const pod = buildSkin("pod", podSpec);
  const mouth = buildSkin("mouth", mouthSpec);
  const j = joinBodies(k, "podj", [
    { name: "pod", body: pod },
    { name: "mouth", body: mouth, subtract: true },
  ]);
  console.log(["(a) pod", ...pod.report, ...j.report].join("\n  "));
  await sheet("pod-clay", j.mesh);
  await sheet("pod-regions", j.mesh, "region");
  const so = statedOutlines(podSpec);
  compareTo("pod", j.mesh, [
    { view: "top", points: so.top },
    { view: "left", points: so.side },
  ]);
  await facets("pod", j, [0.2, 0.1]);
}

// ---------- (b) nose cone: straight-sided sections, chines running to a point ----------
const coneSection = (w: number, h: number, yOff = 0) => ({
  shape: "polygon" as const,
  points: [
    { at: [0.3 * w, 0.5 * h + yOff] as [number, number], name: "deck_left" },
    { at: [0.5 * w, 0.12 * h + yOff] as [number, number], name: "chine_left" },
    { at: [0.3 * w, -0.32 * h + yOff] as [number, number], name: "low_left" },
    { at: [0.08 * w, -0.5 * h + yOff] as [number, number], name: "keel_left" },
    { at: [-0.08 * w, -0.5 * h + yOff] as [number, number], name: "keel_right" },
    { at: [-0.3 * w, -0.32 * h + yOff] as [number, number], name: "low_right" },
    { at: [-0.5 * w, 0.12 * h + yOff] as [number, number], name: "chine_right" },
    { at: [-0.3 * w, 0.5 * h + yOff] as [number, number], name: "deck_right" },
  ],
});
const noseSpec: SkinSpec = {
  between: "ruled",
  sections: [
    { name: "root", at: 0, ...coneSection(2.4, 1.4) },
    { name: "mid", at: 2.2, ...coneSection(1.8, 1.0, -0.05) },
    { name: "fore", at: 4.0, ...coneSection(0.9, 0.5, -0.12) },
  ],
  ends: { start: "flat", end: { kind: "point", length: 1.3 } },
  detail: 0.06,
};
if (on("nose")) {
  const nose = buildSkin("nose", noseSpec);
  console.log(["(b) nose", ...nose.report].join("\n  "));
  await sheet("nose-clay", nose.mesh);
  // the stated outlines: half width and top/bottom per section, straight to the apex
  const S = [0, 2.2, 4.0];
  const W = [2.4, 1.8, 0.9];
  const H = [1.4, 1.0, 0.5];
  const Y = [0, -0.05, -0.12];
  const tip: number = 5.3;
  const tipY = Y[2];
  const top: Vec3[] = [
    [0, 0, 0],
    ...S.map((s, i): Vec3 => [W[i] / 2, 0, s]),
    [0, 0, tip],
    ...S.map((s, i): Vec3 => [-W[i] / 2, 0, s]).reverse(),
  ];
  const side: Vec3[] = [
    ...S.map((s, i): Vec3 => [0, Y[i] + H[i] / 2, s]),
    [0, tipY, tip],
    ...S.map((s, i): Vec3 => [0, Y[i] - H[i] / 2, s]).reverse(),
  ];
  compareTo("nose", nose.mesh, [
    { view: "top", points: top },
    { view: "left", points: side },
  ]);
  await facets("nose", nose, [0.6, 0.3]);
}

// ---------- (c) cushion: pad blended with a back bolster, then flatten and crease ----------
if (on("cushion")) {
  const blend = buildBlend(k, "cushion", {
    primitives: [
      { kind: "box", name: "pad", center: [0, 0, 0], size: [0.5, 0.14, 0.45], rounding: 0.05 },
      { kind: "capsule", name: "bolster", a: [-0.18, 0.06, -0.15], b: [0.18, 0.06, -0.15], radius: 0.07, blend: 0.05 },
    ],
    detail: 0.008,
  });
  const s = sculptAll(blend, "cushion", [
    { op: "flatten", where: { point: [0, 0.07, 0.1] }, radius: 0.14, plane: { point: [0, 0.055, 0], normal: [0, 1, 0] } },
    { op: "crease", where: { stroke: [[-0.2, 0.07, -0.07], [0.2, 0.07, -0.07]] }, radius: 0.025, amount: 0.012, name: "bolster" },
    { op: "crease", where: { stroke: [[0, 0.07, -0.05], [0, 0.07, 0.2]] }, radius: 0.02, amount: 0.008, name: "middle" },
  ]);
  console.log(["(c) cushion", ...blend.report, ...s.report].join("\n  "));
  console.log(`  moved max ${(s.moved.max * 1000).toFixed(1)} mm, mean ${(s.moved.mean * 1000).toFixed(2)} mm over ${s.moved.vertices} vertices`);
  await sheet("cushion-clay", s.mesh);
  await sheet("cushion-regions", s.mesh, "region");
  // the stated design: a 0.5 x 0.45 pad from above; from the side a 0.14 slab, flat seat at
  // 0.055, bolster rising to 0.13 at the back
  const top: Vec3[] = [
    [0.25, 0, -0.225],
    [0.25, 0, 0.225],
    [-0.25, 0, 0.225],
    [-0.25, 0, -0.225],
  ];
  const side: Vec3[] = [
    [0, -0.07, -0.225],
    [0, -0.07, 0.225],
    [0, 0.055, 0.225],
    [0, 0.06, -0.06],
    [0, 0.13, -0.15],
    [0, 0.1, -0.225],
  ];
  compareTo("cushion", s.mesh, [
    { view: "top", points: top },
    { view: "left", points: side },
  ]);
  await facets("cushion", s, [0.06, 0.03]);
}

// ---------- (d) forward hull: nose, cockpit hump, two side pods, joined ----------
if (on("hull")) {
  const nose = buildSkin("nose", { ...noseSpec, spine: { start: [0, 0, -1.5] }, sections: [{ name: "root", at: 0, ...coneSection(2.4, 1.4) }, ...noseSpec.sections.slice(1).map((s) => ({ ...s, at: (s.at as number) + 1.5 }))].map((s, i) => (i === 0 ? s : s)) });
  const hump = buildSkin("hump", {
    between: "smooth",
    spine: { start: [0, 0.55, -0.8] },
    sections: [
      { at: 0, shape: "superellipse", n: 3, w: 1.0, h: 0.5 },
      { at: 1.4, shape: "superellipse", n: 3, w: 1.1, h: 0.75, offset: [0, 0.12] },
      { at: 2.8, shape: "superellipse", n: 3, w: 0.8, h: 0.4, offset: [0, 0.02] },
    ],
    ends: { start: { kind: "dome", length: 0.4 }, end: { kind: "dome", length: 0.9 } },
    detail: 0.05,
  });
  const sidePod = buildSkin("pod", {
    ...podSpec,
    spine: { start: [1.2, -0.2, -1.2] },
    sections: podSpec.sections.map((s) => ({ ...s, at: (s.at as number) * 1.4, w: (s.w as number) * 1.3, h: (s.h as number) * 1.2 })),
    detail: 0.04,
  });
  const j = joinBodies(k, "hull", [
    { name: "nose", body: nose },
    { name: "hump", body: hump },
    { name: "pod", body: sidePod, mirror: true },
  ]);
  console.log(["(d) hull", ...j.report].join("\n  "));
  await sheet("hull-clay", j.mesh);
  await sheet("hull-regions", j.mesh, "region");
  await facets("hull", j, [0.8, 0.45]);
}

await studio.close();
