// M5 proof (not product code): bakes the kit's statements (kit.ts) and renders each on displaced
// geometry in a low warm sun and in shade.
//   ground: a displaced plane at 1.7 m eye height (sun, shade), a close view from 0.4 m, 3 x 3 tiles
//           from above, the M4 result beside;
//   trunk:  a 3 m thick displaced trunk at 0.5 m, 2 m and 10 m, the M4 result beside;
//   timber: see frame.ts.
// The sheet without look reference goes to evidence\<round> (and final\sheets with --final); the
// same sheet with the look-reference crops beside it goes to private\<round> only. The crops are
// named in a list kept outside the repository (private\targets.json), never in this file.
//
//   node proof.ts <round> [name ...] [--final] [--maps-only]
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import type { Mesh } from "../../../../../src/core3d/look/mesh.ts";
import { bakeTileDoc, encodePng, tilePngs, type TileDocResult } from "../../../../../src/core3d/surface/tile/index.ts";
import { KIT, ORDER, TARGETS } from "./kit.ts";

const args = process.argv.slice(2);
const final = args.includes("--final");
const mapsOnly = args.includes("--maps-only");
const [round, ...pick0] = args.filter((a) => !a.startsWith("--"));
if (!round) throw new Error("usage: node proof.ts <round> [name ...] [--final] [--maps-only]");
const ROOT = "C:\\dev-overflow\\claude-tmp\\M5";
const OUT = join(ROOT, "evidence", round);
const PRIV = join(ROOT, "private", round);
const LOCAL = join(import.meta.dirname, "..", "..", "..", "..", "..", "evidence", "M5", round);
const FINAL_MAT = join(ROOT, "final", "kit", "mat");
const FINAL_SHEETS = join(ROOT, "final", "sheets");
const M4 = "C:\\dev-overflow\\claude-tmp\\M4\\final\\sheets";
const CROPS = [join(ROOT, "private", "crops"), "C:\\dev-overflow\\claude-tmp\\M4\\private\\crops"];
for (const d of [OUT, PRIV, LOCAL, ...(final ? [FINAL_MAT, FINAL_SHEETS] : [])]) mkdirSync(d, { recursive: true });
const names = pick0.length ? pick0 : ORDER;

type V3 = [number, number, number];
type G = { pos: Float32Array; uv: Float32Array; nrm: Float32Array; idx: Uint32Array };

/** The height map as a sampler in metres (mean taken out), repeating. */
function heightOf(r: TileDocResult) {
  const { w, h, height16, min, max } = r.maps;
  const span = max - min;
  let mean = 0;
  for (let i = 0; i < w * h; i++) mean += height16[i];
  mean = (mean / (w * h)) * (span / 65535) + min;
  const at = (u: number, v: number) => {
    // u, v in tiles; texel centres at (i + 0.5) / w; v down the picture
    const x = (u - Math.floor(u)) * w - 0.5,
      y = (v - Math.floor(v)) * h - 0.5;
    const x0 = Math.floor(x),
      y0 = Math.floor(y);
    const fx = x - x0,
      fy = y - y0;
    const g = (i: number, j: number) => height16[(((j % h) + h) % h) * w + (((i % w) + w) % w)];
    const v0 = g(x0, y0) + (g(x0 + 1, y0) - g(x0, y0)) * fx;
    const v1 = g(x0, y0 + 1) + (g(x0 + 1, y0 + 1) - g(x0, y0 + 1)) * fx;
    return ((v0 + (v1 - v0) * fy) * span) / 65535 + min - mean;
  };
  return { at, span };
}

/**
 * A ground grid laid out in the camera's frustum (rows at distances growing by `q`, columns across
 * the view), displaced by the height: fine near the eye, coarse far off. The camera is at the
 * origin looking along -z.
 */
function frustumGround(H: ReturnType<typeof heightOf>, SX: number, SY: number, near: number, far: number, half: number, cols: number, q: number): G {
  const ds: number[] = [];
  for (let d = near; d < far; d *= 1 + q) ds.push(d);
  const rows = ds.length;
  const n = rows * (cols + 1);
  const pos = new Float32Array(n * 3),
    uv = new Float32Array(n * 2),
    nrm = new Float32Array(n * 3);
  let k = 0;
  for (const d of ds) {
    const hw = d * half + 0.3;
    for (let c = 0; c <= cols; c++) {
      const x = -hw + (2 * hw * c) / cols,
        z = -d;
      const u = x / SX,
        v = z / SY;
      pos[k * 3] = x;
      pos[k * 3 + 1] = H.at(u, v);
      pos[k * 3 + 2] = z;
      uv[k * 2] = u;
      uv[k * 2 + 1] = v;
      nrm[k * 3 + 1] = 1;
      k++;
    }
  }
  const idx = new Uint32Array((rows - 1) * cols * 6);
  let j = 0;
  for (let r = 0; r + 1 < rows; r++)
    for (let c = 0; c < cols; c++) {
      const a = r * (cols + 1) + c,
        b = a + 1,
        e = a + cols + 1,
        f = e + 1;
      idx.set([a, e, b, b, e, f], j);
      j += 6;
    }
  return { pos, uv, nrm, idx };
}

/** A square patch [x0, x1] x [z0, z1] at `step` metres, displaced. */
function patch(H: ReturnType<typeof heightOf>, SX: number, SY: number, x0: number, x1: number, z0: number, z1: number, step: number, flat = false): G {
  const nx = Math.round((x1 - x0) / step),
    nz = Math.round((z1 - z0) / step);
  const n = (nx + 1) * (nz + 1);
  const pos = new Float32Array(n * 3),
    uv = new Float32Array(n * 2),
    nrm = new Float32Array(n * 3);
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++) {
      const k = j * (nx + 1) + i;
      const x = x0 + ((x1 - x0) * i) / nx,
        z = z0 + ((z1 - z0) * j) / nz;
      pos[k * 3] = x;
      pos[k * 3 + 1] = flat ? 0 : H.at(x / SX, z / SY);
      pos[k * 3 + 2] = z;
      uv[k * 2] = x / SX;
      uv[k * 2 + 1] = z / SY;
      nrm[k * 3 + 1] = 1;
    }
  const idx = new Uint32Array(nx * nz * 6);
  let t = 0;
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i,
        b = a + 1,
        e = a + nx + 1,
        f = e + 1;
      idx.set([a, e, b, b, e, f], t);
      t += 6;
    }
  return { pos, uv, nrm, idx };
}

/**
 * A sector of a trunk of radius R (y up), angles a0..a1 (radians, 0 toward +z), heights y0..y1,
 * displaced outward by the height. Once round is `wraps` tiles (a whole number, so it repeats).
 */
function trunk(H: ReturnType<typeof heightOf>, R: number, SY: number, wraps: number, a0: number, a1: number, y0: number, y1: number, step: number): G {
  const na = Math.max(8, Math.round(((a1 - a0) * R) / step)),
    ny = Math.max(4, Math.round((y1 - y0) / step));
  const n = (na + 1) * (ny + 1);
  const pos = new Float32Array(n * 3),
    uv = new Float32Array(n * 2),
    nrm = new Float32Array(n * 3);
  for (let j = 0; j <= ny; j++)
    for (let i = 0; i <= na; i++) {
      const k = j * (na + 1) + i;
      const a = a0 + ((a1 - a0) * i) / na,
        y = y0 + ((y1 - y0) * j) / ny;
      const u = (a / (2 * Math.PI)) * wraps,
        v = -y / SY;
      const r = R + H.at(u, v);
      pos[k * 3] = Math.sin(a) * r;
      pos[k * 3 + 1] = y;
      pos[k * 3 + 2] = Math.cos(a) * r;
      nrm[k * 3] = Math.sin(a);
      nrm[k * 3 + 2] = Math.cos(a);
      uv[k * 2] = u;
      uv[k * 2 + 1] = v;
    }
  const idx = new Uint32Array(na * ny * 6);
  let t = 0;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < na; i++) {
      const a = j * (na + 1) + i,
        b = a + 1,
        e = a + na + 1,
        f = e + 1;
      idx.set([a, b, e, b, f, e], t);
      t += 6;
    }
  return { pos, uv, nrm, idx };
}

// a low warm sun from behind and to the right (long shadows toward the eye), a cool sky in the shade
const sunDir = (el: number, az: number): V3 => {
  const e = (el * Math.PI) / 180,
    a = (az * Math.PI) / 180;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
};
export const SUN = {
  mode: "textured" as const,
  environment: { preset: "bench" as const, strength: 0.2 },
  look: {
    preset: "hard_key" as const,
    dir: sunDir(26, 55),
    key: 2.6,
    key_colour: "#ffc68e",
    ambient: 0.5,
    sky: "#9fb2cc",
    underside: "#6a3a26",
    environment: 0.12,
    ground: false as const,
    soft_mm: 1.5,
    exposure: 1.9,
  },
};
export const SHADE = {
  mode: "textured" as const,
  environment: { preset: "bench" as const, strength: 0.25 },
  look: {
    preset: "hard_key" as const,
    dir: sunDir(16, 55),
    key: 0,
    ambient: 0.75,
    sky: "#a8b6c8",
    underside: "#5a3020",
    environment: 0.15,
    ground: false as const,
    shadows: false,
    exposure: 2.2,
  },
};

const studio = new Studio();
const PW = 900,
  PH = 560;
const shot = async (mm: Mesh, opts: object, camera: object, w = PW, h = PH) => {
  const s = await studio.sheet(mm, {
    ...opts,
    tile: Math.max(w, h, 700),
    views: [{ name: "v", camera: { ...camera, aspect: w / h } }],
    edges: false,
  } as never);
  const t = s.tiles[0];
  return sharp(Buffer.from(s.png))
    .extract({ left: t.x, top: t.y, width: t.w, height: t.h })
    .resize(w, h, { fit: "cover" })
    .png()
    .toBuffer();
};
const label = (s: string, w = PW) =>
  Buffer.from(
    `<svg width="${w}" height="28"><rect width="100%" height="100%" fill="#1d232b"/><text x="8" y="19" font-family="Arial" font-size="15" fill="#fff">${s.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</text></svg>`,
  );
type Panel = { img: Buffer; text: string };
async function sheet(file: string, panels: Panel[], cols = 3) {
  const rows = Math.ceil(panels.length / cols);
  const img = await sharp({ create: { width: PW * cols, height: (PH + 28) * rows, channels: 4, background: "#fff" } })
    .composite(
      panels.flatMap((p, i) => [
        { input: label(p.text), left: (i % cols) * PW, top: Math.floor(i / cols) * (PH + 28) },
        { input: p.img, left: (i % cols) * PW, top: Math.floor(i / cols) * (PH + 28) + 28 },
      ]),
    )
    .png()
    .toBuffer();
  writeFileSync(file, img);
  return file;
}
const fitPanel = async (file: string) =>
  sharp(file).resize(PW, PH, { fit: "contain", background: "#ffffff" }).png().toBuffer();
const cropPanel = async (name: string) => {
  const f = CROPS.map((d) => join(d, `${name}.png`)).find((p) => existsSync(p));
  return f ? fitPanel(f) : null;
};
const TARGET_LIST = [join(ROOT, "private", "targets.json"), "C:\\dev-overflow\\claude-tmp\\M4\\private\\targets.json"].filter((p) => existsSync(p));
const TARGET_LABELS: Record<string, string> = TARGET_LIST.length
  ? Object.fromEntries(
      Object.entries(
        TARGET_LIST.flatMap((f) => Object.entries((JSON.parse(readFileSync(f, "utf8")) as { crops: Record<string, { label: string }> }).crops)).reverse(),
      ).map(([k, v]) => [k, v.label]),
    )
  : {};

/** The look service takes normals and UVs per triangle corner: spread the indexed ones out. */
function corners(g: G) {
  const n = g.idx.length;
  const nrm = new Float32Array(n * 3),
    uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const v = g.idx[i];
    nrm[i * 3] = g.nrm[v * 3];
    nrm[i * 3 + 1] = g.nrm[v * 3 + 1];
    nrm[i * 3 + 2] = g.nrm[v * 3 + 2];
    uv[i * 2] = g.uv[v * 2];
    uv[i * 2 + 1] = g.uv[v * 2 + 1];
  }
  return { nrm, uv };
}
const mesh = (g: G, png: Record<string, Buffer>, repeat = true): Mesh => {
  const c = corners(g);
  return {
  positions: g.pos,
  indices: g.idx,
  normals: c.nrm,
  texture: {
    uv: c.uv,
    baseColor: png.base,
    metallicRoughness: png.orm,
    normal: png.normal,
    occlusion: 0.9,
    environment: true,
    repeat,
  },
  };
};

const stats: Record<string, unknown> = {};
for (const name of names) {
  const m = KIT[name];
  if (!m?.doc) throw new Error(`no tile material ${name}`);
  const dir = join(OUT, name);
  mkdirSync(dir, { recursive: true });
  const t0 = performance.now();
  const r = bakeTileDoc(m.doc);
  const ms = performance.now() - t0;
  const png = tilePngs(r.maps);
  const files: Record<string, Buffer> = { c: png.base, n: png.normal, orm: png.orm, h: png.height };
  if (m.mask) {
    const cv = r.covers.get(m.mask);
    if (!cv) throw new Error(`${name}: no layer ${m.mask} for the mask`);
    const g = new Uint8Array(cv.length);
    for (let i = 0; i < cv.length; i++) g[i] = Math.round(Math.max(0, Math.min(1, cv[i])) * 255);
    files.mask = Buffer.from(encodePng(r.maps.w, r.maps.h, 1, g));
  }
  for (const [k, b] of Object.entries(files)) writeFileSync(join(dir, `${name}_${k}.png`), b);
  writeFileSync(join(dir, `${name}_reply.txt`), r.lines.join("\n") + "\n");
  if (final) for (const [k, b] of Object.entries(files)) writeFileSync(join(FINAL_MAT, `${name}_${k}.png`), b);
  stats[name] = {
    res: `${r.maps.w} x ${r.maps.h}`,
    ms: Math.round(ms),
    range_mm: [Math.round(r.maps.min * 10000) / 10, Math.round(r.maps.max * 10000) / 10],
    lines: r.lines,
  };
  console.log(`${name}: baked in ${(ms / 1000).toFixed(1)} s\n  ${r.lines.filter((l) => /^(tile|height|repetition|albedo|pieces|seam .*SEAM)/.test(l)).join("\n  ")}`);
  if (mapsOnly) continue;
  const size = m.doc.size;
  const [SX, SY] = typeof size === "number" ? [size, size] : size;
  const H = heightOf(r);
  const panels: Panel[] = [];
  const targets: string[] = TARGETS[name] ?? [];
  if ((m.body ?? "ground") === "ground") {
    const ground = frustumGround(H, SX, SY, 0.9, 14, 0.95, 800, 0.004);
    const eye = { fov: 55, position: [0, 1.7, 0], target: [0, 0, -5] };
    panels.push({ img: await shot(mesh(ground, png), SUN, eye), text: `${name}: displaced, eye 1.7 m, low warm sun` });
    panels.push({ img: await shot(mesh(ground, png), SHADE, eye), text: `${name}: displaced, eye 1.7 m, shade` });
    const close = patch(H, SX, SY, -0.7, 0.7, -1.0, 0.25, 0.002);
    panels.push({
      img: await shot(mesh(close, png), SUN, { fov: 50, position: [0, 0.4, 0.2], target: [0, 0, -0.15] }),
      text: `${name}: close, eye 0.4 m, sun`,
    });
    const top = patch(H, SX, SY, -1.5 * SX, 1.5 * SX, -1.5 * SY, 1.5 * SY, Math.max(SX, SY) / 200, true);
    panels.push({
      img: await shot(mesh(top, png), SHADE, { fov: 30, position: [0.001, (1.5 * Math.max(SX, SY)) / Math.tan((15 * Math.PI) / 180) * 1.05, 0], target: [0, 0, 0] }, PH, PH).then((b) =>
        sharp(b).extend({ left: (PW - PH) >> 1, right: PW - PH - ((PW - PH) >> 1), background: "#ffffff" }).png().toBuffer(),
      ),
      text: `${name}: 3 x 3 tiles from above (${SX} x ${SY} m a tile), shade`,
    });
  } else if (m.body === "trunk") {
    // a 3 m thick trunk (or the stated radius); the tile's x round it, y up it
    const R = m.radius ?? 1.5;
    const wraps = Math.max(1, Math.round((2 * Math.PI * R) / SX));
    const near = trunk(process.env.NEAR_FLAT ? { at: () => 0, span: 0 } : H, R, SY, wraps, -0.5 * (1.5 / R) ** 0.5, 0.5 * (1.5 / R) ** 0.5, 0.6, 2.4, Number(process.env.NEAR_STEP || 0.0025));
    panels.push({
      img: await shot(mesh(near, png), SUN, { fov: 60, position: [0.15, 1.5, R + 0.5], target: [0, 1.45, R - 0.2] }),
      text: `${name}: trunk 3 m thick, at 0.5 m, sun`,
    });
    const mid = trunk(H, R, SY, wraps, -1.3, 1.3, -0.2, 5, 0.008);
    panels.push({
      img: await shot(mesh(mid, png), SUN, { fov: 60, position: [0.3, 1.6, R + 2], target: [0, 1.9, 0] }),
      text: `${name}: trunk at 2 m, sun`,
    });
    const far = trunk(H, R, SY, wraps, -1.75, 1.75, -0.5, 22, 0.02);
    panels.push({
      img: await shot(mesh(far, png), SUN, { fov: 50, position: [1, 1.7, R + 10], target: [0, 6, 0] }),
      text: `${name}: trunk at 10 m, sun`,
    });
    panels.push({
      img: await shot(mesh(near, png), SHADE, { fov: 60, position: [0.15, 1.5, R + 0.5], target: [0, 1.45, R - 0.2] }),
      text: `${name}: trunk at 0.5 m, shade`,
    });
  }
  // the M4 result beside: its own panels cut from its final sheet (same layout: 3 columns of 900 x 588)
  const m4 = join(M4, `${m.m4 ?? name}.png`);
  if (existsSync(m4))
    for (const k of m.body === "trunk" ? [0, 1] : [0, 2]) {
      const meta = await sharp(m4).metadata();
      const left = (k % 3) * PW,
        top = Math.floor(k / 3) * (PH + 28) + 28;
      if (left + PW > (meta.width ?? 0) || top + PH > (meta.height ?? 0)) continue;
      panels.push({ img: await sharp(m4).extract({ left, top, width: PW, height: PH }).png().toBuffer(), text: `${name}: M4 result (same view)` });
    }
  const f = await sheet(join(OUT, `${name}.png`), panels);
  copyFileSync(f, join(LOCAL, `${name}.png`));
  if (final) copyFileSync(f, join(FINAL_SHEETS, `${name}.png`));
  // the private sheet: the same panels with the look-reference crops
  const priv: Panel[] = [...panels];
  for (const t of targets) {
    const c = await cropPanel(t);
    if (c) priv.push({ img: c, text: TARGET_LABELS[t] ?? `look reference ${t}` });
  }
  const pf = await sheet(join(PRIV, `${name}.png`), priv);
  await sharp(pf).resize(1800).png().toFile(join(PRIV, `${name}_small.png`));
  console.log(`  sheet ${f}\n  private ${pf}`);
}
writeFileSync(join(OUT, "stats.json"), JSON.stringify(stats, null, 2));
if (final) for (const [k, v] of Object.entries(stats)) writeFileSync(join(ROOT, "final", `stats_${k}.json`), JSON.stringify(v, null, 2));
await studio.close();
process.exit(0);
