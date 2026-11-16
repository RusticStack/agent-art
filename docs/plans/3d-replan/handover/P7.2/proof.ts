// P7.1 proof sheets (development time): the two frozen base bodies from their documents.
// Usage: node proof.ts <folder with base-female.json and base-male.json> <evidence folder> [tag]
import fs from "node:fs";
import path from "node:path";
import { render, sheet, viewAt } from "../P7.1/render.ts";
import type { V3, Tile, View } from "../P7.1/render.ts";
import { applyFixed, fixedFromJSON, landmarkAt, posed, regionVertices } from "../../../../../src/core3d/soft/fixed/index.ts";
import type { FixedMesh } from "../../../../../src/core3d/soft/fixed/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/types.ts";

const [dir, ev, tag = "r1"] = process.argv.slice(2);
fs.mkdirSync(ev, { recursive: true });
const load = (sex: string): FixedMesh =>
  fixedFromJSON(JSON.parse(fs.readFileSync(path.join(dir, `base-${sex}.json`), "utf8")).frozen as JsonObject);
const bodies = { female: load("female"), male: load("male") };
const L = (f: FixedMesh, n: string, P?: Float64Array) => landmarkAt(f, n, P) as V3;

const BODY_VIEWS: [string, number, number][] = [
  ["front", 0, 0],
  ["back", 180, 0],
  ["left", 90, 0],
  ["right", -90, 0],
  ["3/4 front", 35, 10],
  ["3/4 back", 145, 10],
];
const files: string[] = [];
const save = async (name: string, rows: Tile[][], labels: string[][], title: string) => {
  const file = path.join(ev, `${name}-${tag}.png`);
  await sheet(file, rows, labels, title);
  files.push(file);
};

// whole bodies, one scale (px per metre), height ruler every 10 cm
{
  const px = 330;
  const rows: Tile[][] = [];
  const labels: string[][] = [];
  for (const [sex, f] of Object.entries(bodies)) {
    rows.push(BODY_VIEWS.map(([, a, e]) => render(f.positions, f.triangles, viewAt(a, e), 380, 640, [0, 0.92, 0], px, { ruler: { y0: 0, y1: 1.9, step: 0.1 } })));
    labels.push(BODY_VIEWS.map(([v]) => `${sex} ${v}`));
  }
  await save("bodies", rows, labels, `base bodies, ${bodies.female.triangles.length / 3} triangles each, one topology; ruler ticks every 0.1 m from the floor (female 1.66 m, male 1.78 m)`);
  const top = Object.entries(bodies).map(([, f]) => render(f.positions, f.triangles, viewAt(0, 90), 380, 640, [0, 0.9, 0], px));
  await save("bodies-top", [top], [["female top", "male top"]], "top views");
}

// close-ups
type VSpec = [string, number, number] | [string, (f: FixedMesh) => View];
const close = async (name: string, centreOf: (f: FixedMesh) => V3, views: VSpec[], half: number, edges = false, P?: (f: FixedMesh) => Float64Array, region?: string) => {
  const rows: Tile[][] = [];
  const labels: string[][] = [];
  for (const [sex, f] of Object.entries(bodies)) {
    const pos = P ? P(f) : f.positions;
    let tris = f.triangles;
    if (region) {
      const keep = new Set(regionVertices(f, region));
      const t: number[] = [];
      for (let i = 0; i < f.triangles.length; i += 3) if (keep.has(f.triangles[i]) && keep.has(f.triangles[i + 1]) && keep.has(f.triangles[i + 2])) t.push(f.triangles[i], f.triangles[i + 1], f.triangles[i + 2]);
      tris = Uint32Array.from(t);
    }
    rows.push(views.map((v) => render(pos, tris, typeof v[1] === "number" ? viewAt(v[1], v[2] as number) : v[1](f), 360, 360, centreOf(f), 180 / half, { edges })));
    labels.push(views.map(([v]) => `${sex} ${v}`));
  }
  await save(name, rows, labels, `${name}: flat tone per facet${edges ? ", facet edges drawn" : ""}`);
};
const mid = (a: V3, b: V3): V3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const faceC = (f: FixedMesh): V3 => {
  const n = L(f, "nose_tip");
  return [0, n[1] + 0.005, n[2] - 0.06];
};
await close("face", faceC, [["front", 0, 0], ["3/4", 35, 8], ["profile", 90, 0]], 0.13);
await close("face-edges", faceC, [["front", 0, 0], ["3/4", 35, 8], ["profile", 90, 0]], 0.13, true);
await close("ear", (f) => L(f, "left_ear_top").map((x, k) => x - (k === 1 ? 0.025 : 0)) as V3, [["side", 90, 0], ["back 3/4", 140, 0]], 0.05);
const handC = (f: FixedMesh): V3 => mid(L(f, "left_wrist"), L(f, "left_tip_middle"));
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cr = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const nz = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const handFrame = (f: FixedMesh) => {
  const along = nz(sub3(L(f, "left_tip_middle"), L(f, "left_wrist")));
  let back = nz(cr(along, sub3(L(f, "left_knuckle_index"), L(f, "left_knuckle_little"))));
  if (back[0] < 0) back = [-back[0], -back[1], -back[2]];
  const side = nz(cr(back, along));
  return { along, back, side };
};
const up = (f: FixedMesh) => [-handFrame(f).along[0], -handFrame(f).along[1], -handFrame(f).along[2]] as V3;
const HV: VSpec[] = [
  ["back", (f) => ({ dir: handFrame(f).back, up: up(f) })],
  ["palm", (f) => { const b = handFrame(f).back; return { dir: [-b[0], -b[1], -b[2]], up: up(f) }; }],
  ["thumb side", (f) => ({ dir: handFrame(f).side, up: up(f) })],
  ["little side", (f) => { const s = handFrame(f).side; return { dir: [-s[0], -s[1], -s[2]], up: up(f) }; }],
];
await close("hand", handC, HV, 0.11, false, undefined, "left_hand");
await close("hand-edges", handC, HV.slice(0, 3), 0.11, true, undefined, "left_hand");
await close("hand-whole", handC, HV, 0.14, true, undefined, "left_arm");
await close("foot", (f) => mid(L(f, "left_heel"), L(f, "left_toe_1_tip")), [["outer side", 90, 0], ["top", 0, 70], ["front", 0, 10], ["sole", 0, -89.95]], 0.14);
await close("shoulder", (f) => L(f, "left_shoulder").map((x, k) => x - (k === 1 ? 0.05 : 0)) as V3, [["front", 0, 0], ["side", 90, 0], ["back", 180, 0]], 0.16);
await close("knee", (f) => L(f, "left_knee"), [["front", 0, 0], ["side", 90, 0], ["back", 180, 0]], 0.14);
await close("torso", (f) => mid(L(f, "left_nipple"), L(f, "right_nipple")).map((x, k) => (k === 1 ? x - 0.12 : k === 2 ? 0 : x)) as V3, [["front", 0, 0], ["back", 180, 0], ["3/4", 35, 5]], 0.36);
// face morphs
for (const m of ["jaw_open", "brow_up", "smile"])
  await close(`morph-${m}`, faceC, [["front", 0, 0], ["3/4", 35, 8]], 0.12, false, (f) => posed(f, { [m]: 1 }));

// proportion handles on the real body (female): each statement alone, then all together
{
  const f0 = bodies.female;
  const dist = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const now = (s: object) => {
    let r: ReturnType<typeof applyFixed>;
    try {
      r = applyFixed(f0, [{ ...s, metres: 1 } as never]);
    } catch (e) {
      // the measuring statement (1 m) can fold the body; measure by a shrinking one instead
      void e;
      r = applyFixed(f0, [{ ...s, metres: 0.3 } as never]);
    }
    const m = /: ([0-9.]+) m ->/.exec(r.report.join(" "));
    return m ? +m[1] : NaN;
  };
  const steps: [string, object][] = [
    ["height +6 cm", { handle: "length", from: "left_heel", to: "crown", metres: dist(L(f0, "left_heel"), L(f0, "crown")) + 0.06 }],
    ["legs +5 %", { handle: "length", from: "left_hip", to: "left_ankle", metres: dist(L(f0, "left_hip"), L(f0, "left_ankle")) * 1.05, within: "left_leg" }],
    ["shoulders +3 cm", { handle: "width", from: "right_shoulder", to: "left_shoulder", metres: dist(L(f0, "left_shoulder"), L(f0, "right_shoulder")) + 0.03, radius: 0.14 }],
    ["chest girth +6 %", { handle: "girth", at: "left_nipple", axis: [0, 1, 0], radius: 0.1 }],
    ["waist girth -6 %", { handle: "girth", at: "navel", axis: [0, 1, 0], radius: 0.1 }],
    ["hip girth +5 %", { handle: "girth", at: "left_hip", axis: [0, 1, 0], radius: 0.1 }],
  ];
  const k = [1, 1, 1, 1.06, 0.94, 1.05];
  const stmts = steps.map(([, s], i) => ("metres" in s ? s : { ...s, metres: now(s) * k[i] }));
  const lines: string[] = [];
  const tiles: Tile[] = [render(f0.positions, f0.triangles, viewAt(0, 0), 300, 560, [0, 0.95, 0], 300)];
  const labs = ["base"];
  const refused: number[] = [];
  for (let i = 0; i < stmts.length; i++) {
    let r: ReturnType<typeof applyFixed>;
    try {
      r = applyFixed(f0, [stmts[i] as never]);
    } catch (e) {
      // P7.1c: a refused statement is written down, not hidden, and left out of "all six"
      lines.push(steps[i][0] + ": REFUSED " + String((e as Error).message).replace(/\s+/g, " "));
      refused.push(i);
      continue;
    }
    lines.push(steps[i][0] + ": " + r.report.slice(1, -1).join(" "));
    tiles.push(render(r.fixed.positions, r.fixed.triangles, viewAt(i === 1 || i === 3 ? 30 : 0, 0), 300, 560, [0, 0.95, 0], 300));
    labs.push(steps[i][0]);
  }
  const all = applyFixed(f0, stmts.filter((_, i) => !refused.includes(i)) as never[]);
  tiles.push(render(all.fixed.positions, all.fixed.triangles, viewAt(0, 0), 300, 560, [0, 0.95, 0], 300));
  labs.push("all six");
  fs.writeFileSync(path.join(ev, `handles-${tag}.txt`), lines.join("\n") + "\n" + all.report.join("\n") + "\n");
  await save("handles", [tiles], [labs], "proportion handles on the female base (one statement each, then all six)");
}
console.log(files.join("\n"));
void regionVertices;
