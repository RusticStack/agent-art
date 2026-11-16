// P4.12 generated proof (not product code): the material tile and a test piece (a bevelled dark
// plate, a polished shell and a turned polished rod) drawn four ways: no environment (the old
// studio), dark-room, bench, shop. Writes <out>/tile-<env>.png, <out>/piece-<env>.png and the
// stacked <out>/tile.png, <out>/piece.png; prints each sheet's environment line.
//   node docs/plans/3d-replan/handover/P4.12/generated-proof.ts <out>
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { Studio } = await import(S("look/sheet.ts"));
const { materialTile } = await import(S("look/material-tile.ts"));
const { ball, bevelBox, join, rod } = await import(S("look/swatch.ts"));
const sharp = createRequire(import.meta.url)("sharp");

const out = process.argv[2] ?? "evidence/P4.12/gen";
fs.mkdirSync(out, { recursive: true });
const studio = new Studio();
const ENVS = [undefined, "dark-room", "bench", "shop"] as const;
const label = (e: string | undefined) => e ?? "none";

// the weapon's kinds of surface, as numbers (generated, no picture)
const materials = {
  plate: { colour: "#171b1e", roughness: 0.4, metallic: 0.35 },
  shell: { colour: "#3e4448", roughness: 0.2, metallic: 0.9 },
  polished: { colour: "#8a9196", roughness: 0.2, metallic: 0.9 },
  metal: { colour: "#b9bdc2", roughness: 0.22, metallic: 1 },
  redbrown: { colour: "#6a2a20", roughness: 0.4, metallic: 0.1 },
  rubber: { from: "rubber", colour: "#121314" },
};
const piece = join([
  bevelBox("plate", [0, 0, 0], [0.14, 0.07, 0.016], 0.004),
  ball("shell", [0.115, 0.005, 0], 0.03, 64),
  rod("rod", [0.01, -0.06, 0.004], 0.006, 0.2, 64),
]);
const assign = [
  { region: "plate", material: "plate" },
  { region: "shell", material: "shell" },
  { region: "rod", material: "metal" },
];

/** Sheets stacked with a label strip on the left. */
async function stack(files: string[], names: string[], file: string) {
  const metas = await Promise.all(files.map((f) => sharp(f).metadata()));
  const W = Math.max(...metas.map((m: any) => m.width)) + 130;
  let y = 0;
  const comp: any[] = [];
  for (const [i, f] of files.entries()) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="130" height="${metas[i].height}"><rect width="130" height="${metas[i].height}" fill="#101010"/><text x="8" y="60" fill="#e8edf2" font-size="22" font-family="sans-serif">${names[i]}</text></svg>`;
    comp.push(
      { input: Buffer.from(svg), left: 0, top: y },
      { input: f, left: 130, top: y },
    );
    y += metas[i].height + 6;
  }
  await sharp({
    create: { width: W, height: y, channels: 3, background: "#101010" },
  })
    .composite(comp)
    .png()
    .toFile(file);
}

const tiles: string[] = [];
const pieces: string[] = [];
for (const e of ENVS) {
  const t0 = performance.now();
  const t = await materialTile(studio, {
    materials,
    columns: 6,
    surround: "dark",
    exposure: 1.5,
    ...(e ? { environment: e } : {}),
  });
  const tf = path.join(out, `tile-${label(e)}.png`);
  fs.writeFileSync(tf, Buffer.from(t.png));
  tiles.push(tf);
  const p = await studio.sheet(piece, {
    views: [
      "front",
      { name: "oblique", az: 35, el: 30 },
      { name: "low", az: -30, el: -15 },
    ],
    tile: 700,
    columns: 3,
    edges: false,
    materials,
    assign,
    surround: "dark",
    exposure: 1.5,
    ...(e ? { environment: e } : {}),
  });
  const pf = path.join(out, `piece-${label(e)}.png`);
  fs.writeFileSync(pf, Buffer.from(p.png));
  pieces.push(pf);
  console.log(
    `${label(e)}: ${((performance.now() - t0) / 1000).toFixed(1)} s | ${p.environment ?? "old studio"}`,
  );
}
await stack(tiles, ENVS.map(label), path.join(out, "tile.png"));
await stack(pieces, ENVS.map(label), path.join(out, "piece.png"));
console.log(`${path.join(out, "tile.png")}\n${path.join(out, "piece.png")}`);
await studio.close();
