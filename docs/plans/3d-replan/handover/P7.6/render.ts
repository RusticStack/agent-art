// P7.6 proof painter (development time): the P7.2 flat-facet renderer (orthographic, key light from
// the upper front left of the camera, painted skin read from its texture) drawing several meshes in
// one depth buffer: the painted body and hair meshes coloured per facet. Optional wire lines.
import sharp from "sharp";

export type V3 = [number, number, number];
export interface Tile {
  w: number;
  h: number;
  img: Uint8Array;
}
export interface Tex {
  size: number;
  rgba: Uint8ClampedArray;
}
export interface Item {
  P: ArrayLike<number>;
  T: ArrayLike<number>;
  /** Textured: uv per face corner (6 per face) and the texture. */
  uv?: ArrayLike<number>;
  tex?: Tex;
  /** Or a colour per face (3 per face, sRGB 0..1), or one colour. */
  faceColour?: ArrayLike<number>;
  colour?: V3;
  wire?: boolean;
}
export interface View {
  dir: V3;
  up: V3;
}
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export function viewAt(azDeg: number, elDeg = 0): View {
  const a = (azDeg * Math.PI) / 180;
  const e = (elDeg * Math.PI) / 180;
  if (Math.abs(elDeg) >= 89.9)
    return { dir: [0, Math.sign(elDeg), 0], up: [0, 0, -Math.sign(elDeg)] };
  return {
    dir: [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)],
    up: [0, 1, 0],
  };
}

export function render(
  items: Item[],
  view: View,
  w: number,
  h: number,
  centre: V3,
  pxPerM: number,
): Tile {
  const f = norm(view.dir);
  const r = norm(cross(view.up, f));
  const u = cross(f, r);
  const lw = norm(add(add(scl(r, -0.5), scl(u, 0.55)), scl(f, 0.7)));
  const fw = norm(add(add(scl(r, 0.6), scl(u, 0.1)), scl(f, -0.7)));
  const img = new Uint8Array(w * h * 3);
  for (let i = 0; i < img.length; i += 3)
    ((img[i] = 236), (img[i + 1] = 236), (img[i + 2] = 232));
  const zb = new Float64Array(w * h).fill(-Infinity);
  for (const it of items) {
    const P = it.P,
      T = it.T;
    const n = P.length / 3;
    const pr: V3[] = [];
    for (let i = 0; i < n; i++) {
      const q = sub([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], centre);
      pr.push([w / 2 + dot(q, r) * pxPerM, h / 2 - dot(q, u) * pxPerM, dot(q, f)]);
    }
    const S = it.tex?.size ?? 1;
    const sample = (uu: number, vv: number): V3 => {
      const tex = it.tex!;
      const x = Math.max(0, Math.min(S - 1, Math.floor(uu * S)));
      const y = Math.max(0, Math.min(S - 1, Math.floor(vv * S)));
      const k = (y * S + x) * 4;
      return [tex.rgba[k] / 255, tex.rgba[k + 1] / 255, tex.rgba[k + 2] / 255];
    };
    for (let t = 0; t < T.length; t += 3) {
      const ia = T[t],
        ib = T[t + 1],
        ic = T[t + 2];
      const A: V3 = [P[ia * 3], P[ia * 3 + 1], P[ia * 3 + 2]];
      const nn = norm(
        cross(
          sub([P[ib * 3], P[ib * 3 + 1], P[ib * 3 + 2]], A),
          sub([P[ic * 3], P[ic * 3 + 1], P[ic * 3 + 2]], A),
        ),
      );
      if (dot(nn, f) <= 0) continue;
      const k = Math.max(0, dot(nn, lw));
      const fl = Math.max(0, dot(nn, fw));
      const s = Math.min(1.15, 0.32 + 0.75 * k + 0.15 * fl);
      const a = pr[ia],
        b = pr[ib],
        c = pr[ic];
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
      const x1 = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
      const y1 = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(area) < 1e-12) continue;
      const tt = t / 3;
      const flat: V3 | null = it.faceColour
        ? [it.faceColour[tt * 3], it.faceColour[tt * 3 + 1], it.faceColour[tt * 3 + 2]]
        : it.colour ?? (it.tex ? null : [0.8, 0.8, 0.8]);
      const lab = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const lbc = Math.hypot(c[0] - b[0], c[1] - b[1]);
      const lca = Math.hypot(a[0] - c[0], a[1] - c[1]);
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5,
            py = y + 0.5;
          const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
          const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
          const kk = y * w + x;
          if (z <= zb[kk]) continue;
          zb[kk] = z;
          let col: V3;
          if (flat) col = flat;
          else {
            const uv = it.uv!;
            col = sample(
              w0 * uv[tt * 6] + w1 * uv[tt * 6 + 2] + w2 * uv[tt * 6 + 4],
              w0 * uv[tt * 6 + 1] + w1 * uv[tt * 6 + 3] + w2 * uv[tt * 6 + 5],
            );
          }
          let e = 1;
          if (it.wire) {
            const dmin = Math.min(
              (w0 * Math.abs(area)) / (lbc || 1),
              (w1 * Math.abs(area)) / (lca || 1),
              (w2 * Math.abs(area)) / (lab || 1),
            );
            if (dmin < 0.8) e = 0.35;
          }
          for (let ch = 0; ch < 3; ch++)
            img[kk * 3 + ch] = Math.round(255 * Math.min(1, col[ch] * s * e));
        }
    }
  }
  return { w, h, img };
}

/** Compose tiles (same size) into a PNG with labels under each and a title. */
export async function sheet(
  file: string,
  rows: Tile[][],
  labels: string[][],
  title: string,
): Promise<void> {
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
      comps.push({
        input: Buffer.from(t.img),
        left: ci * tw,
        top: 22 + ri * (th + 18),
        raw: { width: t.w, height: t.h, channels: 3 },
      });
      svg += `<text x="${ci * tw + 4}" y="${22 + ri * (th + 18) + th + 14}" font-family="Arial" font-size="12">${esc(labels[ri]?.[ci] ?? "")}</text>`;
    }),
  );
  svg += "</svg>";
  comps.push({ input: Buffer.from(svg), left: 0, top: 0 });
  await sharp({
    create: { width: W, height: H, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .composite(comps)
    .png()
    .toFile(file);
}
