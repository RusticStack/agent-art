// P6.1 (use package, not product code): close-up tile sheets from one view's three aligned renders.
// Reads <dir>/pic.png, clay.png, col.png and meta.json (written by views.ts: all three the same
// size, the picture scaled by k) and cuts the same rectangle from each: a grid of overlapping
// tiles and one crop per part, each sheet the three side by side at one scale under a label.
//
//   node docs/plans/3d-replan/handover/P6.1/tiles.ts <job.json>
//
// job.json: { "asset": "the compact weapon", "view": "side", "dir": <views dir>, "out": <dir>,
//   "grid": [cols, rows], "overlap": 0.25, "area": [x, y, w, h] (picture px, default whole),
//   "skip": ["r0c4", ...], "parts": [{ "name", "box": [x, y, w, h] picture px }],
//   "bodies": true | [names] (the meta's body boxes as parts), "pad": 0.2, "height": 560 }
// Writes <out>/tile-r<r>c<c>.png, <out>/part-<name>.png, <out>/index.png, <out>/sheets.json.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const sharp = require("sharp");

type Box = [number, number, number, number];
type Job = {
  asset: string;
  view: string;
  dir: string;
  out: string;
  grid?: [number, number];
  overlap?: number;
  area?: Box;
  skip?: string[];
  parts?: { name: string; box: Box }[];
  bodies?: boolean | string[];
  pad?: number;
  height?: number;
  minPart?: number;
};

const job: Job = JSON.parse(fs.readFileSync(process.argv[2]!, "utf8"));
const meta = JSON.parse(
  fs.readFileSync(path.join(job.dir, "meta.json"), "utf8"),
) as {
  k: number;
  width: number;
  height: number;
  picture: [number, number];
  bodies: Record<string, Box>;
};
fs.mkdirSync(job.out, { recursive: true });
const k = meta.k;
const files = ["pic", "clay", "col"].map((n) => path.join(job.dir, `${n}.png`));
const captions = ["picture", "model, clay + edges", "model, colours"];
const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const textSvg = (
  w: number,
  h: number,
  text: string,
  size: number,
  bg = "#15171a",
  fg = "#f2f2f2",
) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${bg}"/><text x="8" y="${Math.round(h * 0.72)}" font-family="Arial, Helvetica, sans-serif" font-size="${size}" fill="${fg}">${esc(text)}</text></svg>`,
  );

/** One sheet: the same picture-px box from the three renders, side by side at one scale. */
async function sheet(name: string, label: string, b: Box): Promise<string> {
  // the box in render pixels, clamped to the render
  let x = Math.max(0, Math.floor(b[0] * k));
  let y = Math.max(0, Math.floor(b[1] * k));
  const x1 = Math.min(meta.width, Math.ceil((b[0] + b[2]) * k));
  const y1 = Math.min(meta.height, Math.ceil((b[1] + b[3]) * k));
  const w = Math.max(8, x1 - x);
  const h = Math.max(8, y1 - y);
  x = Math.min(x, meta.width - w);
  y = Math.min(y, meta.height - h);
  // panel height: the crop at its render size, at most job.height, and at least 360 px (small parts
  // are enlarged the same for all three)
  const H = Math.round(Math.max(360, Math.min(job.height ?? 560, h)));
  const W = Math.max(40, Math.round((w * H) / h));
  const cap = 26;
  const top = 34;
  const gap = 8;
  const panels = await Promise.all(
    files.map((f) =>
      sharp(f)
        .extract({ left: x, top: y, width: w, height: h })
        .resize(W, H, { kernel: "lanczos3" })
        .png()
        .toBuffer(),
    ),
  );
  const total = W * 3 + gap * 4;
  const comps: { input: Buffer; left: number; top: number }[] = [
    {
      input: textSvg(
        total,
        top,
        `${job.asset} | ${job.view} | ${label} | picture px ${b.map((v) => Math.round(v)).join(", ")}`,
        18,
      ),
      left: 0,
      top: 0,
    },
  ];
  panels.forEach((p, i) => {
    const left = gap + i * (W + gap);
    comps.push({
      input: textSvg(W, cap, captions[i]!, 15, "#23262b", "#cfd3d8"),
      left,
      top,
    });
    comps.push({ input: p, left, top: top + cap });
  });
  const file = path.join(job.out, `${name}.png`);
  await sharp({
    create: {
      width: total,
      height: top + cap + H + gap,
      channels: 3,
      background: { r: 21, g: 23, b: 26 },
    },
  })
    .composite(comps)
    .png()
    .toFile(file);
  return file;
}

const made: { file: string; label: string }[] = [];
const area: Box = job.area ?? [0, 0, meta.picture[0], meta.picture[1]];
if (job.grid) {
  const [cols, rows] = job.grid;
  const ov = job.overlap ?? 0.25;
  // tile size so that cols tiles with the overlap span the area
  const tw = area[2] / (cols - (cols - 1) * ov);
  const th = area[3] / (rows - (rows - 1) * ov);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const id = `r${r}c${c}`;
      if (job.skip?.includes(id)) continue;
      const b: Box = [
        area[0] + c * tw * (1 - ov),
        area[1] + r * th * (1 - ov),
        tw,
        th,
      ];
      made.push({
        file: await sheet(`tile-${id}`, `tile ${id}`, b),
        label: `tile ${id}`,
      });
    }
}
const pad = job.pad ?? 0.2;
const parts = [...(job.parts ?? [])];
if (job.bodies) {
  const want = Array.isArray(job.bodies) ? new Set(job.bodies) : null;
  for (const [n, b] of Object.entries(meta.bodies))
    if ((!want || want.has(n)) && Math.max(b[2], b[3]) >= (job.minPart ?? 14))
      parts.push({ name: n, box: b });
}
for (const p of parts) {
  const m = Math.max(p.box[2], p.box[3]) * pad + 6;
  const b: Box = [
    p.box[0] - m,
    p.box[1] - m,
    p.box[2] + 2 * m,
    p.box[3] + 2 * m,
  ];
  const safe = p.name.replace(/[^A-Za-z0-9_.-]+/g, "_");
  made.push({
    file: await sheet(`part-${safe}`, `part ${p.name}`, b),
    label: `part ${p.name}`,
  });
}

// index: thumbnails with their labels
const TW = 420;
const cols = 5;
const thumbs = await Promise.all(
  made.map(async (m) => {
    const t = await sharp(m.file).resize({ width: TW }).png().toBuffer();
    return {
      t,
      h: (await sharp(t).metadata()).height as number,
      label: m.label,
    };
  }),
);
const rowH: number[] = [];
for (let i = 0; i < thumbs.length; i += cols)
  rowH.push(Math.max(...thumbs.slice(i, i + cols).map((t) => t.h)) + 26);
const head = 40;
const comps: { input: Buffer; left: number; top: number }[] = [
  {
    input: textSvg(
      cols * (TW + 8) + 8,
      head,
      `${job.asset} | ${job.view} | ${made.length} sheets`,
      22,
    ),
    left: 0,
    top: 0,
  },
];
let yy = head;
thumbs.forEach((t, i) => {
  const c = i % cols;
  if (i && c === 0) yy += rowH[i / cols - 1]! + 8;
  const left = 8 + c * (TW + 8);
  comps.push({ input: t.t, left, top: yy });
  comps.push({
    input: textSvg(TW, 24, t.label, 15, "#23262b", "#e8e8e8"),
    left,
    top: yy + t.h,
  });
});
const IH = head + rowH.reduce((a, b) => a + b + 8, 0) + 8;
await sharp({
  create: {
    width: cols * (TW + 8) + 8,
    height: IH,
    channels: 3,
    background: { r: 30, g: 32, b: 36 },
  },
})
  .composite(comps)
  .png()
  .toFile(path.join(job.out, "index.png"));
fs.writeFileSync(
  path.join(job.out, "sheets.json"),
  JSON.stringify(made, null, 1),
);
console.log(`${made.length} sheets and index.png in ${job.out}`);
