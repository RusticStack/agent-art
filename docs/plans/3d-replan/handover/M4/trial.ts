// M4 trial (not product code): bake one kit statement and write its maps and a quick lit crop.
//   node trial.ts <name> [out dir]
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { bakeTileDoc, tilePngs } from "../../../../../src/core3d/surface/tile/index.ts";
import { KIT } from "./kit.ts";

const [name, out0] = process.argv.slice(2);
const out = out0 ?? "C:\\dev-overflow\\claude-tmp\\M4\\trial";
mkdirSync(out, { recursive: true });
const m = KIT[name];
if (!m?.doc) throw new Error(`no tile material ${name}`);
const t0 = performance.now();
const r = bakeTileDoc(m.doc);
console.log(`${name}: ${((performance.now() - t0) / 1000).toFixed(1)} s`);
console.log(r.lines.join("\n"));
const png = tilePngs(r.maps);
for (const [k, b] of Object.entries(png)) writeFileSync(join(out, `${name}_${k}.png`), b);
// a lit crop: colour x (ambient + low raking light on the normal) x occlusion, 1:1 texels
const { w, h, base, normal, orm } = r.maps;
const lit = new Uint8Array(w * h * 3);
const el = (25 * Math.PI) / 180;
const lx = -Math.cos(el) * 0.7,
  ly = Math.cos(el) * 0.7,
  lz = Math.sin(el);
for (let i = 0; i < w * h; i++) {
  const nx = normal[i * 4] / 127.5 - 1,
    ny = normal[i * 4 + 1] / 127.5 - 1,
    nz = normal[i * 4 + 2] / 127.5 - 1;
  const d = Math.max(0, nx * lx + ny * ly + nz * lz);
  const o = orm[i * 4] / 255;
  const k = (0.25 * o + 1.5 * d) * 1.1;
  const toLin = (v: number) => Math.pow(v / 255, 2.2);
  for (let j = 0; j < 3; j++)
    lit[i * 3 + j] = Math.round(
      255 * Math.min(1, Math.pow(toLin(base[i * 4 + j]) * k * (j === 0 ? 1.08 : j === 1 ? 1 : 0.86), 1 / 2.2)),
    );
}
await sharp(Buffer.from(lit), { raw: { width: w, height: h, channels: 3 } })
  .png()
  .toFile(join(out, `${name}_lit.png`));
const cw = Math.min(w, 600);
await sharp(Buffer.from(lit), { raw: { width: w, height: h, channels: 3 } })
  .extract({ left: 0, top: 0, width: cw, height: Math.min(h, 600) })
  .png()
  .toFile(join(out, `${name}_lit_crop.png`));
await sharp(Buffer.from(lit), { raw: { width: w, height: h, channels: 3 } })
  .resize(1000)
  .png()
  .toFile(join(out, `${name}_lit_small.png`));
