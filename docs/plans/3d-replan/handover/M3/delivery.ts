// M3 proof (not product code): writes final\delivery.md from the final maps, stats and a notes file
// (final\notes.json: { slot: { state, fault, feature } }). For every slot and extra file: the tile
// in metres, texels a metre, the colour map's mean lightness and saturation (the family check),
// the height range (for height blending), and for built things the UV mapping and grain direction.
//   node delivery.ts
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { EXTRA, KIT, ORDER } from "./kit.ts";

const ROOT = "C:\\dev-overflow\\claude-tmp\\M3";
const FINAL = join(ROOT, "final");
const notes: Record<
  string,
  { state: string; fault: string; feature?: string }
> = existsSync(join(FINAL, "notes.json"))
  ? JSON.parse(readFileSync(join(FINAL, "notes.json"), "utf8"))
  : {};
/** Built things: how a prop maps the tile. */
const UV: Record<string, string> = {
  planks:
    "u along the boards (grain along tile x), 2 m a tile; v across, board widths 120 to 210 mm",
  pole_wood:
    "u along the pole (grain along tile x), 1.5 m a tile; v once round = 1.5 m (scale v by circumference / 1.5)",
  carved_wood:
    "v along the post (grain and carved bands along tile y run across it: bands sit at stated heights), 1 m a tile",
  bark: "v up the trunk (furrows along tile y), 1.5 m a tile both ways",
  giant_bark:
    "v up the trunk (furrows along tile y), 3 m a tile both ways; u once round in metres / 3",
  giant_bark_grey: "as giant_bark",
  giant_bark_moss: "as giant_bark",
  rope: "u along the rope (twist along tile x); v once round",
  thatch:
    "v down the roof slope (stems along tile y, courses across), u along the eaves",
  straw: "v along the stems (tile y)",
};
const rows: string[] = [];
for (const name of [...ORDER, ...EXTRA]) {
  const m = KIT[name];
  const n = notes[name] ?? { state: "missing", fault: "not baked" };
  const c = join(FINAL, "kit", "mat", `${name}_c.png`);
  if (!existsSync(c)) {
    rows.push(`| ${name} | ${n.state} | | | | | | ${n.fault} |`);
    continue;
  }
  const { data, info } = await sharp(c)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let L = 0,
    S = 0;
  const px = info.width * info.height;
  for (let i = 0; i < px; i++) {
    const r = data[i * 3] / 255,
      g = data[i * 3 + 1] / 255,
      b = data[i * 3 + 2] / 255;
    const mx = Math.max(r, g, b),
      mn = Math.min(r, g, b);
    L += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    S += mx > 0 ? (mx - mn) / mx : 0;
  }
  const st = join(FINAL, `stats_${name}.json`);
  const stats = existsSync(st) ? JSON.parse(readFileSync(st, "utf8")) : null;
  const hl =
    (stats?.lines as string[] | undefined)?.find((l) =>
      l.startsWith("height "),
    ) ?? "";
  const hr = /height (-?[\d.]+ mm) to (-?[\d.]+ mm)/.exec(hl);
  let tile = "",
    tpm = "";
  if (m.doc) {
    const s =
      typeof m.doc.size === "number" ? [m.doc.size, m.doc.size] : m.doc.size;
    tile = `${s[0]} x ${s[1]} m`;
    tpm = `${Math.round(info.width / s[0])}`;
  } else tile = "atlas";
  rows.push(
    `| ${name} | ${n.state} | ${tile} | ${tpm} | ${(L / px).toFixed(2)} / ${(S / px).toFixed(2)} | ${hr ? `${hr[1]} to ${hr[2]}` : ""} | ${[n.feature, UV[name]].filter(Boolean).join("; ")} | ${n.fault} |`,
  );
}
writeFileSync(
  join(FINAL, "delivery.md"),
  [
    "# M3 kit materials: delivery",
    "",
    "Maps: final\\kit\\mat\\<name>_c.png (sRGB colour), _n.png (OpenGL normal, green up), _orm.png (occlusion, roughness, metal), _h.png (16-bit height: 0 is the low end of the stated height range, 65535 the high end; rescale by the range to blend layers by height in metres). Foliage: <name>_c.png with alpha, _n, _orm and <name>.json.",
    "Extra files beside the 21 slots: second variations of the ground (<slot>_b, same palette, other seed and mix, to blend two and hide repetition), bank_earth (+ _b: pale compacted earth with stones for banks and gullies), giant_bark_grey and giant_bark_moss.",
    "Sheets: final\\sheets\\<name>.png (the M2 sheet of the same slot is the last panel). Overviews: final\\overview_ground_eye.png (all ground side by side at eye height, low sun and shade), final\\overview_woods.png (all woods on posts and boards), final\\overview_ground.png and overview_bodies.png (one panel of every sheet).",
    "Lighting convention: no light is baked into any colour map (colour is albedo; occlusion is in the ORM red channel only, from the height, radius stated per slot); lightness below is the colour map's mean (sRGB 0..1), saturation the mean of (max - min) / max.",
    "",
    "| name | state | tile | texels / m | lightness / saturation | height range | feature size, UV and grain | worst remaining fault |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n"),
);
console.log(join(FINAL, "delivery.md"));

if (process.argv.includes("--overview")) {
  // one panel of every slot's final sheet (same studio light): the ground view and the body view
  const panel = async (name: string, col: number, row: number) => {
    const src = join(FINAL, "sheets", `${name}.png`);
    const m = await sharp(src).metadata();
    const s = (m.width ?? 1800) / 1800;
    return sharp(src)
      .extract({
        left: Math.round(col * 600 * s),
        top: Math.round((row * 630 + 30) * s),
        width: Math.round(600 * s),
        height: Math.round(600 * s),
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
      if (!existsSync(join(FINAL, "sheets", `${n}.png`))) continue;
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
