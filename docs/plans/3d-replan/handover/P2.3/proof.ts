// P2.3 proof: five bodies, each detail one pattern statement (one cut and/or one join).
//   rail     a receiver-like block with a rail strip (one boss) and 14 teeth at 10 mm pitch on it
//   grip     a tapered grip (form kind body) with 12 ribs raked 20 deg across its side
//   vent     a recessed panel (one pocket) with 6 louvres, sloped walls, on its floor
//   panel    a raked control face: a 3 x 4 grid of small bosses and two round knobs, one step
//   barrel   a barrel with two wrapped bands and a bolt circle (6 holes, a boss at the centre) on its end
// Writes <out>/<name>.json (colours by role) and prints replies and times. Render:
//   node src/core3d/look/cli.ts <out>/<name>.json <out>/<name>.png --colors --views front_left,front,top,left,back_right,right
// Run: node docs/plans/3d-replan/handover/P2.3/proof.ts evidence/P2.3
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { applyFeature } from "../../../../../src/core3d/hard/features.ts";
import { formKinds } from "../../../../../src/core3d/hard/forms.ts";
import {
  applyBand,
  applyPattern,
} from "../../../../../src/core3d/hard/patterns.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";

const out = process.argv[2] ?? "evidence/P2.3";
fs.mkdirSync(out, { recursive: true });
const cad = await loadCad();

const COLORS: [RegExp, [number, number, number]][] = [
  [/:floor/, [0.25, 0.45, 0.95]],
  [/:wall\./, [0.9, 0.3, 0.25]],
  [/:top/, [0.3, 0.8, 0.35]],
  [/:(panel|plate)\./, [0.2, 0.85, 0.9]],
];
const BODY = /^(rx|grip|box|cp|bar)[:]/;
const colourOf = (name: string): [number, number, number] =>
  BODY.test(name)
    ? [0.7, 0.7, 0.7]
    : (COLORS.find(([re]) => re.test(name))?.[1] ?? [0.95, 0.85, 0.2]);

function write(name: string, p: Part) {
  const m = partMesh(cad, p, 0.0001);
  const col: number[] = [];
  for (let t = 0; t < m.triangles.length / 3; t++)
    col.push(...colourOf(m.regions[m.region[t]!]!.name));
  fs.writeFileSync(
    path.join(out, `${name}.json`),
    JSON.stringify({
      positions: [...m.positions],
      indices: [...m.triangles],
      faceColors: col,
      region: [...m.region],
      regionNames: m.regions.map((r) => r.name),
      hardEdges: [...m.hardEdges],
    }),
  );
  const ms = p.measure();
  console.log(
    `  -> ${name}.json: ${m.triangles.length / 3} triangles, ${ms.closed ? "closed" : "NOT closed"}, ${ms.solids} solid, ${ms.faces} faces`,
  );
}
const timed = <T>(what: string, f: () => T & { text: string }): T => {
  const t = performance.now();
  const r = f();
  console.log(`${r.text}\n  (${what}: ${(performance.now() - t).toFixed(0)} ms)`);
  return r;
};
const box = (id: string, w: number, h: number, l: number) =>
  Part.extrude(cad, {
    id,
    section: {
      plane: "front",
      start: [-w / 2, 0],
      segments: [{ to: [w / 2, 0] }, { to: [w / 2, h] }, { to: [-w / 2, h] }],
      close: true,
    },
    distance: [l / 2, l / 2],
  });

// ----- rail -----
{
  console.log("--- rail");
  const rx = box("rx", 0.03, 0.04, 0.2);
  timed("strip", () =>
    applyFeature(cad, rx, "strip", "boss", {
      face: "rx:side.2",
      outline: { rect: [0.021, 0.16] },
      height: 0.004,
    }),
  );
  timed("teeth", () =>
    applyPattern(cad, rx, "teeth", {
      on: "strip:top",
      preset: "rail",
      count: 14,
      pitch: 0.01,
      height: 0.003,
    }),
  );
  write("rail", rx);
}

// ----- grip -----
{
  console.log("--- grip");
  const grip = formKinds(cad).body({
    op: { id: "grip", kind: "body", inputs: [] },
    params: {
      along: "y",
      stations: [
        { at: 0, name: "low", section: { rect: [0.026, 0.05], corner: { fillet: 0.006 } } },
        { at: 0.11, name: "high", section: { rect: [0.03, 0.036], corner: { fillet: 0.006 } } },
      ],
    },
    inputs: [],
  } as never).value as Part;
  const sides = grip.names().filter((n) => /\.(left|right|top|bottom)$/.test(n));
  console.log(`  grip faces: ${sides.join(", ")}`);
  const face = sides.find((n) => n.endsWith(".right")) ?? sides[0]!;
  timed("ribs", () =>
    applyPattern(cad, grip, "ribs", {
      on: face,
      preset: "ribs",
      count: 12,
      angle: 20,
      width: 0.0025,
      height: 0.0015,
    }),
  );
  write("grip", grip);
}

// ----- vent -----
{
  console.log("--- vent");
  const b = box("box", 0.06, 0.03, 0.12);
  timed("recess", () =>
    applyFeature(cad, b, "vent", "pocket", {
      face: "box:side.2",
      outline: { rect: [0.045, 0.07] },
      depth: 0.004,
      corner: 0.003,
    }),
  );
  timed("louvres", () =>
    applyPattern(cad, b, "lv", {
      on: "vent:floor",
      preset: "louvres",
      count: 6,
      width: 0.005,
      depth: 0.003,
      slope: 30,
    }),
  );
  write("vent", b);
}

// ----- control panel -----
{
  console.log("--- panel");
  const cp = Part.extrude(cad, {
    id: "cp",
    section: {
      plane: "left",
      start: [0.06, 0],
      segments: [{ to: [-0.06, 0] }, { to: [-0.06, 0.03] }, { to: [0.06, 0.07] }],
      close: true,
    },
    distance: [0.05, 0.05],
  });
  const raked = cp.names().find((n) => n === "cp:side.2") ?? "cp:side.2";
  timed("controls", () =>
    applyPattern(cad, cp, "ctl", {
      on: raked,
      items: [
        {
          feature: { kind: "boss", outline: { rounded: [0.008, 0.006, 0.0015] }, height: 0.002, slope: 10 },
          layout: { type: "grid", rows: 3, cols: 4, pitch: [0.012, 0.011] },
        },
        {
          feature: { kind: "boss", outline: { circle: 0.012 }, height: 0.005 },
          layout: { type: "points", points: [[-0.032, 0.02], [0.032, 0.02]] },
        },
      ],
      at: [{ rel: "offset_from", face: raked, by: [0, -0.008] }],
    }),
  );
  write("panel", cp);
}

// ----- barrel -----
{
  console.log("--- barrel");
  const r = 0.012;
  const bar = Part.extrude(cad, {
    id: "bar",
    section: {
      plane: "front",
      start: [r, 0],
      segments: [
        { to: [-r, 0], through: [0, r] },
        { to: [r, 0], through: [0, -r] },
      ],
    },
    distance: [0.1, 0.1],
  });
  timed("band 1", () => applyBand(cad, bar, "band1", { face: "bar:side.0#0", width: 0.012, height: 0.0025, at: 0.06 }));
  timed("band 2", () => applyBand(cad, bar, "band2", { face: "bar:side.0#0", width: 0.008, height: 0.002, at: -0.03 }));
  timed("bolts", () =>
    applyPattern(cad, bar, "bolts", {
      on: "bar:cap.end",
      feature: { kind: "pocket", outline: { circle: 0.0028 }, depth: 0.003 },
      layout: { type: "circle", count: 6, radius: 0.0078, start: 90 },
      centre: { kind: "opening", outline: { circle: 0.006 } },
    }),
  );
  write("barrel", bar);
}
