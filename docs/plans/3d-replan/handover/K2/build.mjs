// K2 (not product code): writes the released-tool calls for each material as a JSON list that
// tool.mjs runs. Every texel is made by the tools (noise, cells, scatter, shade, line, copy, the
// canvas normal map); this file only states the calls: colours, sizes in metres turned into texels,
// seeds. Each feature is stated once and drawn with the same seed on the four layers
// (base colour, height, roughness, occlusion), so colour, relief and gloss line up.
//
//   node build.mjs <out calls dir> <export dir> [material ...]
import fs from "node:fs";
import path from "node:path";
import { RECIPES } from "./recipes.mjs";

const [outDir, expDir, ...only] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const LAYERS = ["base", "height", "rough", "ao"];
// cells `size: [w, h]` only spaces the seeds; the cell shapes stay round (the distance is not
// scaled). `stretch` scales both, so long cells are stated as size h with stretch w / h.
const long = (c) =>
  c.op === "cells" && Array.isArray(c.size)
    ? { ...c, size: c.size[1], stretch: +(c.size[0] / c.size[1]).toFixed(4) }
    : c;
const PAD = 2;

for (const [name, r] of Object.entries(RECIPES)) {
  if (only.length && !only.includes(name)) continue;
  const S = r.size;
  const ppm = S / r.tile; // texels per metre
  const calls = [];
  const draw = (layer, commands) =>
    calls.push({ tool: "art_draw", args: { canvas: name, layer, commands } });
  calls.push({
    tool: "art_create_canvas",
    args: {
      name,
      width: S,
      height: S,
      background: r.fill.base,
      overwrite: true,
    },
  });
  for (const l of LAYERS.slice(1))
    calls.push({
      tool: "art_layer",
      args: { canvas: name, action: "add", name: l },
    });
  for (const l of LAYERS.slice(1))
    draw(l, [{ op: "rect", x: 0, y: 0, w: S, h: S, color: r.fill[l] }]);
  // features: px(m) sizes; per layer the colours (or gap colours) differ, the seed does not
  const px = (m) => Math.max(1, Math.round(m * ppm));
  // helper mask layers (drawn once, used as `mask: "layer:<name>"` by features; never exported)
  for (const [m, cmds] of Object.entries(r.masks?.({ px, S }) ?? {})) {
    calls.push({
      tool: "art_layer",
      args: { canvas: name, action: "add", name: m },
    });
    draw(m, cmds.map(long));
  }
  const steps = r.steps({ px, S });
  for (const l of LAYERS) {
    const cmds = [];
    for (const st of steps) {
      const per = st[l];
      if (per === undefined || per === null) continue;
      const { [l]: _, base, height, rough, ao, ...common } = st;
      (void _, base, height, rough, ao);
      if (Array.isArray(per))
        for (const p of per) cmds.push(long({ ...common, ...p }));
      else cmds.push(long({ ...common, ...per }));
    }
    // big canvases: send in chunks so one call stays short
    for (let i = 0; i < cmds.length; i += 40) draw(l, cmds.slice(i, i + 40));
  }
  // height -> normal map that tiles: the height on its own canvas padded by its own wrapped edges,
  // the canvas normal map (Sobel on brightness), then the pad cropped off
  const H = `${name}_h`,
    P = PAD,
    W = S + 2 * P;
  calls.push({
    tool: "art_create_canvas",
    args: { name: H, width: W, height: W, overwrite: true },
  });
  calls.push({
    tool: "art_draw",
    args: {
      canvas: H,
      commands: [
        {
          op: "copy",
          from_canvas: name,
          from_layer: "height",
          x: 0,
          y: 0,
          w: S,
          h: S,
          to_x: P,
          to_y: P,
        },
        { op: "copy", x: P, y: S, w: S, h: P, to_x: P, to_y: 0 },
        { op: "copy", x: P, y: P, w: S, h: P, to_x: P, to_y: S + P },
        { op: "copy", x: S, y: 0, w: P, h: W, to_x: 0, to_y: 0 },
        { op: "copy", x: P, y: 0, w: P, h: W, to_x: S + P, to_y: 0 },
      ],
    },
  });
  // Sobel slope = 8 x strength x (height step per texel); height 0..1 spans relief_m
  const strength = +(r.relief_m / (8 / ppm)).toFixed(3);
  calls.push({
    tool: "art_canvas",
    args: {
      canvas: H,
      action: "normal_map",
      strength,
      bevel: 0,
      luminance: 1,
      invert_y: true,
      overwrite: true,
    },
  });
  calls.push({
    tool: "art_canvas",
    args: { canvas: `${H}_n`, action: "crop", x: P, y: P, w: S, h: S },
  });
  const e = (canvas, layer, file) =>
    calls.push({
      tool: "art_export",
      args: {
        canvas,
        ...(layer ? { layer } : {}),
        path: path.join(expDir, file).replaceAll("\\", "/"),
      },
    });
  e(name, "base", `${name}_c.png`);
  e(name, "height", `${name}_height.png`);
  e(name, "rough", `${name}_rough.png`);
  e(name, "ao", `${name}_ao.png`);
  e(`${H}_n`, null, `${name}_n.png`);
  calls.push({
    tool: "art_critique",
    args: { canvas: name, layer: "base", tileable: true, kind: "texture" },
    optional: true,
  });
  fs.writeFileSync(
    path.join(outDir, `${name}.json`),
    JSON.stringify(calls, null, 1),
  );
  console.log(
    `${name}: ${calls.length} calls, ${S} px over ${r.tile} m (${ppm.toFixed(0)} texels/m), normal strength ${strength}`,
  );
}
