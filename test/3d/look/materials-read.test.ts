// Materials that read: gloss shows a highlight that follows the form and rubber does not, bare
// metal catches bright edges on its bevels, glass shows what is behind it in its tint, emissive
// glows on its dark side. Sheets without materials are unchanged.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Studio, type Sheet } from "../../../src/core3d/look/sheet.ts";
import { ball, bevelBox, join, pane } from "./lookshapes.ts";

let studio: Studio;
before(async () => {
  studio = new Studio();
});
after(async () => {
  await studio.close();
});

const EVID = process.env.LOOK_EVIDENCE;
const save = (s: Sheet, f: string) => {
  if (EVID) fs.writeFileSync(`${EVID}/${f}.png`, s.png);
};

/** Luminance of the model pixels in a part of a tile ([x0, x1] shares of its width), sorted. */
async function lums(
  s: Sheet,
  x0 = 0,
  x1 = 1,
  y0 = 0,
  y1 = 1,
): Promise<{ l: number[]; rgb: number[][] }> {
  const img = await studio.decode(s.png);
  const t = s.tiles[0];
  const n = parseInt(s.backdrop.replace("#", ""), 16);
  const bd = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const l: number[] = [];
  const rgb: number[][] = [];
  for (let y = Math.round(t.y + t.h * y0); y < t.y + t.h * y1; y++)
    for (let x = Math.round(t.x + t.w * x0); x < t.x + t.w * x1; x++) {
      const i = (y * img.width + x) * 4;
      const p = [img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]];
      if (
        Math.abs(p[0] - bd[0]) +
          Math.abs(p[1] - bd[1]) +
          Math.abs(p[2] - bd[2]) <
        10
      )
        continue;
      l.push(0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]);
      rgb.push(p);
    }
  l.sort((a, b) => a - b);
  return { l, rgb };
}
const q = (l: number[], f: number) => l[Math.floor(f * (l.length - 1))] ?? 0;

const front = { views: ["front"], tile: 700, edges: false as const };

test("gloss paint shows a highlight that follows the form; rubber stays matte", async () => {
  // the camera looks along -z: +x is on the picture's right
  const m = join([
    ball("gloss", [0.06, 0, 0], 0.05),
    ball("matte", [-0.06, 0, 0], 0.05),
  ]);
  const colour = "#5a5e64";
  const s = await studio.sheet(m, {
    ...front,
    look: "flat_studio",
    assign: [
      { region: "gloss", material: { from: "gloss_paint", colour } },
      { region: "matte", material: { from: "rubber", colour } },
    ],
  });
  save(s, "gloss-rubber");
  assert.match(
    s.materials ?? "",
    /^materials: gloss_paint\* \d+ triangles \(roughness 0\.3, clear coat 1\)/,
  );
  assert.match(s.shading ?? "", /^shading from the document/);
  const g = await lums(s, 0.5, 1);
  const r = await lums(s, 0, 0.5);
  const gs = q(g.l, 0.995) - q(g.l, 0.5);
  const rs = q(r.l, 0.995) - q(r.l, 0.5);
  console.log(`gloss spread ${gs.toFixed(1)}, rubber ${rs.toFixed(1)}`);
  assert.ok(gs > rs + 40, `gloss ${gs} rubber ${rs}`);
});

test("bare metal catches bright edges on its bevels; satin does not", async () => {
  const m = join([
    bevelBox("metal", [0.07, 0, 0], [0.1, 0.1, 0.1], 0.008),
    bevelBox("satin", [-0.07, 0, 0], [0.1, 0.1, 0.1], 0.008),
  ]);
  const colour = "#8c9096";
  const s = await studio.sheet(m, {
    views: ["front_left"],
    tile: 700,
    edges: false,
    look: "flat_studio",
    assign: [
      { region: "metal", material: { from: "bare_metal", colour } },
      { region: "satin", material: { from: "satin", colour } },
    ],
  });
  save(s, "metal-satin");
  const a = await lums(s, 0.52, 1);
  const b = await lums(s, 0, 0.48);
  // the bevels: pixels 80 levels over the block's median
  const bright = (l: number[]) => l.filter((v) => v > q(l, 0.5) + 80).length;
  console.log(
    `metal p50 ${q(a.l, 0.5).toFixed(0)} bright ${bright(a.l)}; satin p50 ${q(b.l, 0.5).toFixed(0)} bright ${bright(b.l)}`,
  );
  assert.ok(bright(a.l) > 50, `metal bright ${bright(a.l)}`);
  assert.ok(bright(b.l) < bright(a.l) / 5, `satin bright ${bright(b.l)}`);
});

test("glass shows the block behind it in its tint; a rubber pane hides it", async () => {
  const m = join([
    bevelBox("block", [0, 0, -0.06], [0.08, 0.08, 0.04], 0.004),
    pane("window", [0, 0, 0.02], [0.16, 0.12, 0.004]),
  ]);
  const red = { colour: "#c02020", roughness: 0.6, metallic: 0 };
  const glassy = await studio.sheet(m, {
    ...front,
    look: "flat_studio",
    assign: [
      { region: "block", material: red },
      {
        region: "window",
        material: {
          from: "glass",
          glass: { transmission: 0.92, tint: "#bfe0f0" },
        },
      },
    ],
  });
  const solid = await studio.sheet(m, {
    ...front,
    look: "flat_studio",
    assign: [
      { region: "block", material: red },
      { region: "window", material: "rubber" },
    ],
  });
  save(glassy, "glass");
  const reddish = (rgb: number[][]) =>
    rgb.filter((p) => p[0] > (p[1] + p[2]) / 2 + 15).length;
  const g = reddish((await lums(glassy, 0.4, 0.6, 0.4, 0.6)).rgb);
  const r = reddish((await lums(solid, 0.4, 0.6, 0.4, 0.6)).rgb);
  assert.ok(g > 15000, `red through glass ${g} of 19600`);
  assert.equal(r, 0);
});

test("emissive glows on the side away from the key", async () => {
  const m = join([
    ball("lamp", [0.06, 0, 0], 0.05),
    ball("plain", [-0.06, 0, 0], 0.05),
  ]);
  const s = await studio.sheet(m, {
    ...front,
    look: "flat_studio",
    assign: [
      { region: "lamp", material: "emissive" },
      { region: "plain", material: { from: "satin", colour: "#101418" } },
    ],
  });
  save(s, "emissive");
  const a = await lums(s, 0.5, 1);
  const b = await lums(s, 0, 0.5);
  console.log(`emissive p10 ${q(a.l, 0.1)}, plain p10 ${q(b.l, 0.1)}`);
  assert.ok(q(a.l, 0.1) > q(b.l, 0.1) + 60);
});

test("without materials a sheet is drawn as before; unknown names are skipped and named", async () => {
  const m = join([ball("a", [0, 0, 0], 0.05, 12)]);
  const plain = await studio.sheet(m, front);
  const flat = await studio.sheet(m, { ...front, shading: "flat" });
  assert.equal(plain.materials, null);
  assert.equal(plain.shading, null);
  assert.deepEqual(plain.png, flat.png);
  const s = await studio.sheet(m, {
    ...front,
    assign: [{ region: "wing", material: "rubber" }],
  });
  assert.match(s.skipped.join("\n"), /assign wing/);
  await assert.rejects(
    studio.sheet(m, {
      ...front,
      assign: [{ region: "a", material: "velvet" }],
    }),
    /material "velvet" is not one of .*look presets: gloss_paint, satin, bare_metal, rubber, glass, emissive/,
  );
});
