// M2 proof (not product code): writes final\delivery.md from the final stats and a notes file,
// and the two overview sheets of all 21 slots (one panel of each slot's sheet, same studio light).
//   node delivery.ts            delivery.md only
//   node delivery.ts --overview also the overview sheets (needs every slot's final sheet)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { ORDER, KIT } from "./kit.ts";

const ROOT = "C:\\dev-overflow\\claude-tmp\\M2";
const FINAL = join(ROOT, "final");
const notes: Record<string, { state: string; fault: string }> = JSON.parse(
  readFileSync(join(FINAL, "notes.json"), "utf8"),
);
const kb = (n: number) => `${Math.round(n / 1024)} KB`;
const rows = ORDER.map((name) => {
  const f = join(FINAL, `stats_${name}.json`);
  const n = notes[name] ?? { state: "missing", fault: "not baked" };
  if (!existsSync(f)) return `| ${name} | ${n.state} | | | | ${n.fault} |`;
  const s = JSON.parse(readFileSync(f, "utf8"));
  const sizes = Object.entries(s.bytes as Record<string, number>)
    .map(([k, b]) => `${k} ${kb(b)}`)
    .join(", ");
  return `| ${name} | ${n.state} | ${s.res} | ${sizes} | ${(s.ms / 1000).toFixed(1)} s | ${n.fault} |`;
});
const stops = (notes._stops?.fault ?? "").split(" / ").filter(Boolean);
writeFileSync(
  join(FINAL, "delivery.md"),
  [
    "# M2 kit materials: delivery",
    "",
    "Maps: final\\kit\\mat\\<slot>_c.png (sRGB colour), _n.png (OpenGL normal, green up), _orm.png (occlusion, roughness, metal), _h.png (16-bit height). Foliage: <slot>_c.png with alpha, _n, _orm and <slot>.json (rects, uv, pivots).",
    "Sheets: final\\sheets\\<slot>.png (the K2 sheet of the same slot is the last panel). Overviews: final\\overview_ground.png, final\\overview_bodies.png.",
    "",
    "| slot | state | resolution | files | bake | worst remaining fault |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
    "## Stops",
    "",
    ...stops.map((s) => `- ${s}`),
    "",
  ].join("\n"),
);
console.log(join(FINAL, "delivery.md"));

if (process.argv.includes("--overview")) {
  // the small sheet is 1200 wide: 3 panels of 400 a row, each under a 20 px title (rows 420)
  const panel = async (name: string, col: number, row: number) => {
    const src = join(
      ROOT,
      "evidence",
      notes[name]?.round ?? "f",
      `${name}_small.png`,
    );
    const m = await sharp(src).metadata();
    const s = (m.width ?? 1200) / 1200;
    return sharp(src)
      .extract({
        left: Math.round(col * 400 * s),
        top: Math.round((row * 420 + 20) * s),
        width: Math.round(400 * s),
        height: Math.round(400 * s),
      })
      .resize(300, 300)
      .png()
      .toBuffer();
  };
  const label = (t: string) =>
    Buffer.from(
      `<svg width="300" height="22"><rect width="300" height="22" fill="#1a1f28"/><text x="6" y="16" font-family="sans-serif" font-size="14" fill="#fff">${t}</text></svg>`,
    );
  for (const [out, pick] of [
    ["overview_ground", () => [1, 0]],
    ["overview_bodies", (n: string) => (KIT[n].atlas ? [0, 0] : [1, 1])],
  ] as const) {
    const cols = 7;
    const parts: sharp.OverlayOptions[] = [];
    for (let i = 0; i < ORDER.length; i++) {
      const n = ORDER[i];
      const [c, r] = (pick as (n: string) => number[])(n);
      const x = (i % cols) * 300,
        y = Math.floor(i / cols) * 322;
      parts.push({ input: label(n), left: x, top: y });
      parts.push({ input: await panel(n, c, r), left: x, top: y + 22 });
    }
    await sharp({
      create: {
        width: cols * 300,
        height: 3 * 322,
        channels: 3,
        background: "#808890",
      },
    })
      .composite(parts)
      .png()
      .toFile(join(FINAL, `${out}.png`));
    console.log(join(FINAL, `${out}.png`));
  }
}
