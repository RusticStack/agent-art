// P2.1 proof: the compact weapon's stacked receiver and stock frame, built from the form kinds
// only, as one asset document. Outlines were read by hand from the side view at 0.45 mm per
// pixel (P0.13's scale and axes: z = (320 - px) * k, y = (540 - py) * k), drawn in the left
// plane, whose 2D coordinates are u = -z, v = y.
// Run from the worktree: node docs/plans/3d-replan/handover/P2.1/proof.ts <out dir>
// Writes <out>/weapon.json (mesh with a colour per named face) and prints one line per step.
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import type { Vec3 } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject, OpSpec } from "../../../../../src/core3d/doc/index.ts";
import { formKinds, formLine } from "../../../../../src/core3d/hard/forms.ts";
import type { Part } from "../../../../../src/core3d/kernel/exact/part.ts";

const out = process.argv[2] ?? "evidence/P2.1";
fs.mkdirSync(out, { recursive: true });
const K = 0.00045;
/** Picture pixel to left-plane (u, v). */
const uv = (px: number, py: number): [number, number] => [
  +((px - 320) * K).toFixed(5),
  +((540 - py) * K).toFixed(5),
];
/** Picture pixel to a point on the symmetry plane. */
const p3 = (px: number, py: number): Vec3 => [
  0,
  +((540 - py) * K).toFixed(5),
  +((320 - px) * K).toFixed(5),
];
/** A closed outline through picture points; names[i] names the side from point i to i+1. */
function poly(pts: [number, number][], names: string[] = []) {
  return {
    start: uv(...pts[0]),
    segments: pts.map((_, i) => ({
      to: uv(...pts[(i + 1) % pts.length]),
      name: names[i] ?? String(i),
    })),
  };
}

const recv = {
  blocks: [
    {
      name: "base",
      plane: "left",
      depth: 0.04,
      outline: poly(
        [
          [40, 205],
          [1190, 205],
          [1190, 300],
          [1000, 300],
          [1000, 375],
          [70, 375],
          [40, 330],
        ],
        ["top", "rear", "step", "well", "bottom", "nose", "front"],
      ),
    },
    {
      name: "cover",
      plane: "left",
      depth: 0.046,
      seat: "base.top",
      outline: poly(
        [
          [210, 22],
          [560, 15],
          [600, 40],
          [610, 78],
          [650, 78],
          [665, 110],
          [672, 205],
          [250, 205],
          [180, 110],
          [195, 60],
        ],
        ["top", "chamfer", "back", "ledge", "ledge2", "rear", "bottom", "front", "front2", "front3"],
      ),
    },
    {
      name: "barrel",
      plane: "left",
      depth: 0.036,
      seat: "base.top",
      outline: poly(
        [
          [650, 112],
          [1170, 112],
          [1185, 140],
          [1180, 205],
          [650, 205],
        ],
        ["top", "bevel", "rear", "bottom", "front"],
      ),
    },
    {
      name: "strip",
      on: "barrel.top",
      outline: { rect: [0.022, 0.081], corner: { chamfer: 0.002 } },
      // barrel top centre is at px 910; the strip's centre at px 770 lies 140 px forward (v = -z)
      offset: [0, -140 * K],
      height: 15 * K,
    },
    {
      name: "cheek",
      plane: "left",
      depth: 0.032,
      outline: poly(
        [
          [1040, 190],
          [1400, 190],
          [1405, 300],
          [1040, 300],
        ],
        ["top", "rear", "bottom", "front"],
      ),
    },
    // side plates standing 3 mm proud of both side faces (a step on each side)
    {
      name: "plateL",
      on: "base.end",
      outline: { rect: [440 * K, 40 * K] },
      offset: [(420 - 615) * K, (290 - 322) * K],
      height: 0.003,
    },
    {
      name: "plateR",
      on: "base.start",
      outline: { rect: [440 * K, 40 * K] },
      offset: [-(420 - 615) * K, (290 - 322) * K],
      height: 0.003,
    },
  ],
};

// grip: a body along a slanted spine, wider toward its foot
const spine: Vec3[] = [p3(806, 360), p3(917, 690)];
const gripLen = Math.hypot(111, 330) * K;
const grip = {
  along: { spine },
  stations: [
    { at: 0, name: "head", section: { rect: [0.03, 0.04], corner: { chamfer: 0.004 } } },
    { at: 0.055, name: "mid", section: { rect: [0.03, 0.043], corner: { chamfer: 0.004 } } },
    { at: +gripLen.toFixed(5), name: "foot", section: { rect: [0.032, 0.05], corner: { chamfer: 0.005 } } },
  ],
};

// rear upright, hinge and butt pad: plane-drawn blocks that overlap in the side plane
const upright = {
  blocks: [
    {
      name: "post",
      plane: "left",
      depth: 0.024,
      outline: poly(
        [
          [1262, 290],
          [1405, 290],
          [1410, 500],
          [1455, 510],
          [1450, 530],
          [1335, 525],
          [1340, 440],
        ],
        ["top", "rear", "heel", "foot", "sole", "front", "slope"],
      ),
    },
    {
      name: "hinge",
      plane: "left",
      depth: 0.018,
      outline: poly(
        [
          [1395, 330],
          [1450, 330],
          [1450, 440],
          [1395, 440],
        ],
        ["top", "rear", "bottom", "front"],
      ),
    },
    {
      name: "pad",
      plane: "left",
      depth: 0.034,
      outline: poly(
        [
          [1432, 238],
          [1500, 225],
          [1535, 242],
          [1550, 470],
          [1538, 490],
          [1450, 490],
          [1440, 450],
        ],
        ["top", "crown", "back", "toe", "bottom", "front", "front2"],
      ),
    },
  ],
};

// the lower frame bar: from the grip's back face to the post's front face
const frame = {
  section: { rect: [0.018, 0.022], corner: { chamfer: 0.003 } },
  path: { points: [p3(935, 566), p3(1150, 520), p3(1338, 478)], radius: 0.05 },
  start: { into: "grip:mid-foot.top", blend: 0.0015 },
  end: { into: "upright:post.front", blend: 0.0015 },
};

const steps: OpSpec[] = [
  { id: "recv", kind: "stack", solid: "w", stage: "form", params: recv as unknown as JsonObject },
  { id: "grip", kind: "body", solid: "w", stage: "form", params: grip as unknown as JsonObject },
  { id: "upright", kind: "stack", solid: "w", stage: "form", params: upright as unknown as JsonObject },
  { id: "frame", kind: "bar", solid: "w", stage: "form", inputs: ["grip", "upright"], params: frame as unknown as JsonObject },
  { id: "weapon", kind: "union", solid: "w", stage: "form", inputs: ["recv", "frame"] },
];

const cad = await loadCad();
let doc = createDoc({ name: "compact", solids: [{ name: "w", kind: "exact" }] }).doc;
doc = addOps(doc, steps).doc;
const r = new Rebuilder<Part>({
  kinds: formKinds(cad) as never,
  release: (p: Part) => {
    p.dispose();
  },
});
const t0 = performance.now();
const rep = await r.rebuild(doc);
if (!rep.ok) {
  console.log(`failed at ${rep.error?.id}: ${rep.error?.message}`);
  process.exit(1);
}
console.log(`statements: ${steps.length}; rebuild ${(performance.now() - t0).toFixed(0)} ms`);
for (const s of steps) console.log(formLine(s.id, rep.results.get(s.id)!));

function hsl(h: number, s: number, l: number): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}
for (const id of ["recv", "frame", "weapon"]) {
  const part = rep.results.get(id)!;
  const { shape, names } = part.regions();
  const m = cad.mesh(shape, 0.0001, 0.2);
  const base = names.map((n) => n.replace(/#\d+$/, ""));
  const ids = [...new Set(base)];
  const colourOf = ids.map((_, i) => hsl((i * 0.61803398875) % 1, 0.45, 0.55));
  const faceColors: number[] = [];
  for (const f of m.faceOfTriangle) faceColors.push(...colourOf[ids.indexOf(base[f])]);
  fs.writeFileSync(
    path.join(out, `${id}.json`),
    JSON.stringify({ positions: Array.from(m.positions), indices: Array.from(m.triangles), faceColors }),
  );
}
r.dispose();
