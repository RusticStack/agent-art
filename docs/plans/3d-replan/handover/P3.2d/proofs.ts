// Proof sheets for P3.2d (structured faceting). The bodies are the P3.1 proofs (handover/P3.1/proofs.ts).
//   node docs/plans/3d-replan/handover/P3.2d/proofs.ts <out dir> [pod nose cushion hull] [--sizes a,b]
// Writes per body: <name>-clay.png and <name>-facet-<size>.png (8 views, facet tone, key light),
// and one block of reply lines per sheet on stdout.
import fs from "node:fs";
import path from "node:path";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { buildSkin } from "../../../../../src/core3d/soft/skin.ts";
import type { SkinSpec } from "../../../../../src/core3d/soft/skin.ts";
import { facetBody, joinBodies } from "../../../../../src/core3d/soft/join.ts";
import { buildBlend } from "../../../../../src/core3d/soft/blend.ts";
import { sculptAll } from "../../../../../src/core3d/soft/sculpt.ts";
import type { SoftBody } from "../../../../../src/core3d/soft/types.ts";

const args = process.argv.slice(2);
const out = args[0] ?? "evidence/P3.2d";
const want = new Set(args.slice(1).filter((a) => !a.startsWith("--")));
const on = (n: string) => !want.size || want.has(n);
const extraOpts = JSON.parse(process.env.FACET_OPTS ?? "{}");
fs.mkdirSync(out, { recursive: true });
const k = await MeshKernel.load();
const studio = new Studio();

async function sheet(name: string, mesh: RegionMesh, colour: "clay" | "tone") {
  const s = await studio.sheet(fromRegionMesh(mesh, colour), {
    edges: "both",
    mode: colour === "clay" ? "clay" : "colors",
    ...(colour === "tone" ? { light: { key: "upper_front_left", ratio: 6 } } : {}),
  });
  const file = path.join(out, `${name}.png`);
  fs.writeFileSync(file, s.png);
  console.log(`${file}: ${mesh.triangles.length / 3} triangles, ${mesh.check?.ok ? "valid" : `NOT valid: ${mesh.check?.message}`}`);
}

async function facets(name: string, body: SoftBody, sizes: number[]) {
  for (const size of sizes) {
    const t = Date.now();
    const f = facetBody(k, body, { size, uneven: 0.6, seed: 3, symmetry: true, ...extraOpts });
    console.log(`  ${name} size ${size} (${Date.now() - t} ms):\n    ${f.report.join("\n    ")}`);
    await sheet(`${name}-facet-${size}`, f.mesh, "tone");
  }
}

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
const sizesOf = (def: number[]) => {
  const s = args.find((a) => a.startsWith("--sizes="));
  return s ? s.slice(8).split(",").map(Number) : def;
};

if (on("pod")) {
  const pod = buildSkin("pod", podSpec);
  const mouth = buildSkin("mouth", mouthSpec);
  const j = joinBodies(k, "podj", [
    { name: "pod", body: pod },
    { name: "mouth", body: mouth, subtract: true },
  ]);
  await sheet("pod-clay", j.mesh, "clay");
  await facets("pod", j, sizesOf([0.2, 0.1]));
}
if (on("nose")) {
  const nose = buildSkin("nose", noseSpec);
  await sheet("nose-clay", nose.mesh, "clay");
  await facets("nose", nose, sizesOf([0.6, 0.3]));
}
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
  await sheet("cushion-clay", s.mesh, "clay");
  await facets("cushion", s, sizesOf([0.06, 0.03]));
}
if (on("hull")) {
  const nose = buildSkin("nose", {
    ...noseSpec,
    spine: { start: [0, 0, -1.5] },
    sections: [{ name: "root", at: 0, ...coneSection(2.4, 1.4) }, ...noseSpec.sections.slice(1).map((s) => ({ ...s, at: (s.at as number) + 1.5 }))],
  });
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
  await sheet("hull-clay", j.mesh, "clay");
  await facets("hull", j, sizesOf([0.8, 0.45]));
}
await studio.close();
