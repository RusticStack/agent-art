// P7.1 proof painter (development time): orthographic flat-shaded renders, one tone per facet,
// key light from the upper front left of the camera, and sheets with labels and a height ruler.
import sharp from "sharp";

export type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export interface View {
  dir: V3; // from the subject toward the camera
  up: V3;
}
export function viewAt(azDeg: number, elDeg = 0): View {
  const a = (azDeg * Math.PI) / 180;
  const e = (elDeg * Math.PI) / 180;
  if (Math.abs(elDeg) >= 89.9) return { dir: [0, Math.sign(elDeg), 0], up: [0, 0, -Math.sign(elDeg)] };
  return { dir: [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)], up: [0, 1, 0] };
}

export interface Tile {
  w: number;
  h: number;
  img: Uint8Array;
}

/** Skin tone per facet: a neutral base varied slightly per face id (deterministic). */
export function skinTone(face: number): V3 {
  const h = Math.sin(face * 12.9898) * 43758.5453;
  const j = (h - Math.floor(h) - 0.5) * 0.05;
  return [0.84 + j, 0.68 + j * 0.8, 0.58 + j * 0.7];
}

export function render(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  view: View,
  w: number,
  h: number,
  centre: V3,
  pxPerM: number,
  opts: { edges?: boolean; colour?: (face: number) => V3; ruler?: { y0: number; y1: number; step: number } } = {},
): Tile {
  const f = norm(view.dir);
  const r = norm(cross(view.up, f));
  const u = cross(f, r);
  const lw = norm(add(add(scl(r, -0.5), scl(u, 0.55)), scl(f, 0.7)));
  const fw = norm(add(add(scl(r, 0.6), scl(u, 0.1)), scl(f, -0.7)));
  const img = new Uint8Array(w * h * 3);
  for (let i = 0; i < img.length; i += 3) ((img[i] = 236), (img[i + 1] = 236), (img[i + 2] = 232));
  const zb = new Float64Array(w * h).fill(-Infinity);
  const n = P.length / 3;
  const pr: V3[] = [];
  for (let i = 0; i < n; i++) {
    const q = sub([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], centre);
    pr.push([w / 2 + dot(q, r) * pxPerM, h / 2 - dot(q, u) * pxPerM, dot(q, f)]);
  }
  for (let t = 0; t < T.length; t += 3) {
    const ia = T[t];
    const ib = T[t + 1];
    const ic = T[t + 2];
    const A: V3 = [P[ia * 3], P[ia * 3 + 1], P[ia * 3 + 2]];
    const nn = norm(cross(sub([P[ib * 3], P[ib * 3 + 1], P[ib * 3 + 2]], A), sub([P[ic * 3], P[ic * 3 + 1], P[ic * 3 + 2]], A)));
    if (dot(nn, f) <= 0) continue;
    const k = Math.max(0, dot(nn, lw));
    const fl = Math.max(0, dot(nn, fw));
    const s = Math.min(1, 0.2 + 0.8 * k + 0.15 * fl);
    const base = opts.colour ? opts.colour(t / 3) : skinTone(t / 3);
    const col = base.map((x) => Math.round(255 * Math.min(1, x * s)));
    const a = pr[ia];
    const b = pr[ib];
    const c = pr[ic];
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
    const x1 = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
    const y1 = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-12) continue;
    const lab = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const lbc = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const lca = Math.hypot(a[0] - c[0], a[1] - c[1]);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
        const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
        const kk = y * w + x;
        if (z <= zb[kk]) continue;
        zb[kk] = z;
        let e = 1;
        if (opts.edges) {
          const dmin = Math.min((w0 * Math.abs(area)) / (lbc || 1), (w1 * Math.abs(area)) / (lca || 1), (w2 * Math.abs(area)) / (lab || 1));
          if (dmin < 0.7) e = 0.62;
        }
        img[kk * 3] = col[0] * e;
        img[kk * 3 + 1] = col[1] * e;
        img[kk * 3 + 2] = col[2] * e;
      }
  }
  if (opts.ruler) {
    // tick marks on the left edge at world heights (only meaningful in level views)
    for (let yy = opts.ruler.y0; yy <= opts.ruler.y1 + 1e-9; yy += opts.ruler.step) {
      const py = Math.round(h / 2 - (yy - dot(centre, u) + dot(centre, u)) * 0 - (yy - centre[1]) * pxPerM);
      if (py < 0 || py >= h) continue;
      const major = Math.abs(yy * 10 - Math.round(yy * 10)) < 1e-6;
      for (let x = 0; x < (major ? 24 : 10); x++) {
        const kk = py * w + x;
        img[kk * 3] = 40;
        img[kk * 3 + 1] = 60;
        img[kk * 3 + 2] = 160;
      }
    }
  }
  return { w, h, img };
}

/** Compose tiles (same size) into a PNG with labels under each and a title. */
export async function sheet(file: string, rows: Tile[][], labels: string[][], title: string): Promise<void> {
  const tw = rows[0][0].w;
  const th = rows[0][0].h;
  const cols = Math.max(...rows.map((r) => r.length));
  const W = cols * tw;
  const H = rows.length * (th + 18) + 22;
  const comps: sharp.OverlayOptions[] = [];
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><text x="6" y="16" font-family="Arial" font-size="14">${esc(title)}</text>`;
  rows.forEach((row, ri) =>
    row.forEach((t, ci) => {
      comps.push({ input: Buffer.from(t.img), left: ci * tw, top: 22 + ri * (th + 18), raw: { width: t.w, height: t.h, channels: 3 } });
      svg += `<text x="${ci * tw + 4}" y="${22 + ri * (th + 18) + th + 14}" font-family="Arial" font-size="12">${esc(labels[ri]?.[ci] ?? "")}</text>`;
    }),
  );
  svg += "</svg>";
  comps.push({ input: Buffer.from(svg), left: 0, top: 0 });
  await sharp({ create: { width: W, height: H, channels: 3, background: { r: 255, g: 255, b: 255 } } })
    .composite(comps)
    .png()
    .toFile(file);
}
