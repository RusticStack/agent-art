// T1b use run (not product code): the NK-9's target sheet. Every part of shape.ts is a prism; the
// four views (side, top, front, three-quarter) are drawn to scale as flat-shaded faces sorted back to
// front (a painter's sort) into one SVG, which sharp (librsvg) turns into a PNG.
//
//   node docs/plans/3d-replan/handover/T1b/design.ts <out dir>
//
// Writes <out>/target.svg, target.png and one PNG per view (target-side.png, ...), each view also
// alone at the scale stated in its file name, for the build's comparison sheets.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { C, prisms } from "./shape.ts";
import type { P2, Prism } from "./shape.ts";

const sharp = createRequire(import.meta.url)("sharp");
const out = process.argv[2] ?? "C:/dev-overflow/claude-tmp/T1b/design";
fs.mkdirSync(out, { recursive: true });
type V3 = [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
type Face = {
  loops: V3[][];
  n: V3;
  colour: string;
  part: string;
  edge: boolean;
};
const area2 = (p: P2[]) =>
  p.reduce((s, a, i) => {
    const b = p[(i + 1) % p.length]!;
    return s + a[0] * b[1] - b[0] * a[1];
  }, 0);
const ccw = (p: P2[]) => (area2(p) >= 0 ? p : [...p].reverse());
const cw = (p: P2[]) => (area2(p) < 0 ? p : [...p].reverse());

/** Faces of one prism with outward normals. */
function faces(pr: Prism): Face[] {
  const outer = ccw(pr.outline);
  const holes = (pr.holes ?? []).map(cw);
  const loops = [outer, ...holes];
  // side: (a, b) -> world (x, v, -u); along: x. front: (a, b) = (x, v) -> world (x, v, -u); along: u
  const side = pr.plane === "side";
  const [t0, t1] = side ? pr.x : pr.u;
  const W = (a: number, b: number, t: number): V3 =>
    side ? [t, b, -a] : [a, b, -t];
  // the plane normal of a CCW outline: side (u, v) -> +x when seen from +x? u right, v up seen
  // from +x means right = -z: a CCW loop in (u, v) is CW seen from +x, so its normal is -x... keep
  // it simple: cap normals are fixed by the axis and the cap's end.
  const capHi: V3 = side ? [1, 0, 0] : [0, 0, -1];
  const capLo: V3 = side ? [-1, 0, 0] : [0, 0, 1];
  const fs2: Face[] = [];
  fs2.push({
    loops: loops.map((l) => l.map(([a, b]) => W(a, b, t1))),
    n: capHi,
    colour: pr.colour,
    part: pr.id,
    edge: true,
  });
  fs2.push({
    loops: loops.map((l) => l.map(([a, b]) => W(a, b, t0))),
    n: capLo,
    colour: pr.colour,
    part: pr.id,
    edge: true,
  });
  for (const l of loops)
    for (let i = 0; i < l.length; i++) {
      const a = l[i]!,
        b = l[(i + 1) % l.length]!;
      const d: P2 = [b[0] - a[0], b[1] - a[1]];
      // outward 2D normal of a CCW loop (holes are CW, so the same rule points into the hole)
      const n2: P2 = [d[1], -d[0]];
      const n: V3 = norm(side ? [0, n2[1], -n2[0]] : [n2[0], n2[1], 0]);
      fs2.push({
        loops: [
          [
            W(a[0], a[1], t0),
            W(b[0], b[1], t0),
            W(b[0], b[1], t1),
            W(a[0], a[1], t1),
          ],
        ],
        n,
        colour: pr.colour,
        part: pr.id,
        edge: !pr.round,
      });
    }
  return fs2;
}

const hex = (c: string) =>
  [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const shade = (c: string, k: number, spec: number) =>
  "#" +
  hex(c)
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v * k + 255 * spec)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
const LIGHT = norm([0.45, 0.8, 0.4]);
type View = { name: string; R: V3; U: V3; F: V3; s: number };
const viewOf = (name: string, F: V3, s: number): View => {
  const f = norm(F);
  const R = norm(cross([0, 1, 0], f));
  const U = cross(f, R);
  return { name, R, U, F: f, s };
};
const VIEWS: Record<string, View> = {
  side: { name: "side", R: [0, 0, -1], U: [0, 1, 0], F: [1, 0, 0], s: 2 },
  top: { name: "top", R: [0, 0, -1], U: [-1, 0, 0], F: [0, 1, 0], s: 2 },
  front: { name: "front", R: [1, 0, 0], U: [0, 1, 0], F: [0, 0, 1], s: 2 },
  // three-quarter: from the gun's left, in front, above (the hero direction)
  ob: viewOf("ob", [0.78, 0.42, 0.5], 2),
};
const all = prisms().flatMap(faces);

/**
 * One view rasterised with a depth buffer (3 x supersampled, even-odd fill per face, depth from the
 * face's plane), edges drawn where the part changes or the surface turns over 20 degrees, glass
 * blended over. Returns an SVG <image> element and its box in px.
 */
async function draw(v: View) {
  const SS = 3;
  const s = v.s * SS;
  const vis = all.filter((f) => dot(f.n, v.F) > 1e-6);
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const f of vis)
    for (const p of f.loops.flat()) {
      const x = dot(p, v.R) * v.s,
        y = -dot(p, v.U) * v.s;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  x0 = Math.floor(x0) - 2;
  y0 = Math.floor(y0) - 2;
  x1 = Math.ceil(x1) + 2;
  y1 = Math.ceil(y1) + 2;
  const W = (x1 - x0) * SS,
    H = (y1 - y0) * SS;
  const zb = new Float64Array(W * H).fill(-Infinity);
  const id = new Int32Array(W * H).fill(-1);
  const col = new Float64Array(W * H * 3);
  const glassA = new Float64Array(W * H);
  const glassZ = new Float64Array(W * H).fill(-Infinity);
  const half = norm([LIGHT[0] + v.F[0], LIGHT[1] + v.F[1], LIGHT[2] + v.F[2]]);
  vis.forEach((f, fi) => {
    const glass = f.colour === C.glass;
    const nl = Math.max(0, dot(f.n, LIGHT));
    const sp = glass ? 0 : Math.pow(Math.max(0, dot(f.n, half)), 24) * 0.25;
    const c = hex(f.colour).map((q) =>
      Math.min(255, q * (0.5 + 0.6 * nl) + 255 * sp),
    );
    const p0 = f.loops[0]![0]!;
    const nF = dot(f.n, v.F),
      nR = dot(f.n, v.R),
      nU = dot(f.n, v.U),
      n0 = dot(f.n, p0);
    const loops = f.loops.map((l) =>
      l.map((p) => [
        (dot(p, v.R) * v.s - x0) * SS,
        (-dot(p, v.U) * v.s - y0) * SS,
      ]),
    );
    let ya = Infinity,
      yb = -Infinity;
    for (const p of loops.flat()) {
      ya = Math.min(ya, p[1]!);
      yb = Math.max(yb, p[1]!);
    }
    for (
      let y = Math.max(0, Math.floor(ya));
      y <= Math.min(H - 1, Math.ceil(yb));
      y++
    ) {
      const yc = y + 0.5;
      const xs: number[] = [];
      for (const l of loops)
        for (let i = 0; i < l.length; i++) {
          const a = l[i]!,
            b = l[(i + 1) % l.length]!;
          if (a[1]! <= yc !== b[1]! <= yc)
            xs.push(a[0]! + ((yc - a[1]!) / (b[1]! - a[1]!)) * (b[0]! - a[0]!));
        }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (
          let x = Math.max(0, Math.ceil(xs[k]! - 0.5));
          x <= Math.min(W - 1, Math.floor(xs[k + 1]! - 0.5));
          x++
        ) {
          // world point on the view's line through the pixel: R x' + U y' + F d, on the face plane
          const xr = (x + 0.5) / s + x0 / v.s,
            yu = -(yc / s + y0 / v.s);
          const d = (n0 - nR * xr - nU * yu) / nF;
          const q = y * W + x;
          if (glass) {
            if (d > glassZ[q]!) {
              glassZ[q] = d;
              glassA[q] = 1;
            }
            continue;
          }
          if (d > zb[q]! + 1e-4) {
            zb[q] = d;
            id[q] = fi;
            col[q * 3] = c[0]!;
            col[q * 3 + 1] = c[1]!;
            col[q * 3 + 2] = c[2]!;
          }
        }
      }
    }
  });
  const gc = hex(C.glass);
  const img = new Uint8ClampedArray(W * H * 4);
  for (let q = 0; q < W * H; q++) {
    let r = 92,
      g = 96,
      b = 102,
      a = 0;
    if (id[q]! >= 0) {
      r = col[q * 3]!;
      g = col[q * 3 + 1]!;
      b = col[q * 3 + 2]!;
      a = 255;
      // edge: a neighbour of another part, or a face turned over 20 degrees, or behind a step
      const f = vis[id[q]!]!;
      const x = q % W;
      for (const o of [1, -1, W, -W]) {
        const n = q + o;
        if (
          n < 0 ||
          n >= W * H ||
          (o === 1 && x === W - 1) ||
          (o === -1 && x === 0)
        )
          continue;
        const j = id[n]!;
        if (j < 0) continue;
        const g2 = vis[j]!;
        if (
          g2.part !== f.part ||
          dot(g2.n, f.n) < 0.94 ||
          Math.abs(zb[n]! - zb[q]!) > 1.5
        ) {
          r *= 0.35;
          g *= 0.35;
          b *= 0.35;
          break;
        }
      }
    }
    if (glassZ[q]! > zb[q]!) {
      r = r * 0.55 + gc[0]! * 0.45;
      g = g * 0.55 + gc[1]! * 0.45;
      b = b * 0.55 + gc[2]! * 0.45;
      a = 255;
    }
    img[q * 4] = r;
    img[q * 4 + 1] = g;
    img[q * 4 + 2] = b;
    img[q * 4 + 3] = a;
  }
  const png: Buffer = await sharp(Buffer.from(img.buffer), {
    raw: { width: W, height: H, channels: 4 },
  })
    .resize({ width: W / SS, height: H / SS, kernel: "lanczos3" })
    .png()
    .toBuffer();
  const els = [
    `<image x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" href="data:image/png;base64,${png.toString("base64")}"/>`,
  ];
  return { els, box: [x0, y0, x1, y1] as [number, number, number, number] };
}

/** Lettering and the reticle, side view only (world point -> side px). */
function sideMarks(): string[] {
  const at = (u: number, v: number) => [u * 2, -v * 2];
  const t = (
    u: number,
    v: number,
    s: string,
    size: number,
    fill: string,
    extra = "",
  ) => {
    const [x, y] = at(u, v);
    return `<text x="${x}" y="${y}" font-family="DejaVu Sans Mono, Consolas, monospace" font-weight="700" font-size="${size}" fill="${fill}" ${extra}>${s}</text>`;
  };
  // side px: x = u * 2 (R = -z = +u), y = -v * 2
  const T = (
    u: number,
    v: number,
    s: string,
    size: number,
    fill: string,
    extra = "",
  ) => t(u, v, s, size, fill, extra);
  const m: string[] = [];
  m.push(T(57, 12, "CAUTION HOT", 8, "#111"));
  m.push(T(116, 14, "NEMURA KINETIC", 7.5, "#2a2b2e"));
  m.push(T(126, -6, "NK", 9, "#111"));
  m.push(T(126, -15, "9x19", 7, "#d9d3c3"));
  m.push(T(30, -16, "NK-9", 11, "#222", ""));
  m.push(T(310, 21, "STREETWIRE", 8, "#2a2b2e"));
  m.push(T(48, -125, "50 RND", 9, "#d9d3c3"));
  // hazard chevrons on the butt
  for (let k = 0; k < 5; k++) {
    const v = -20 - k * 14;
    m.push(
      `<path d="M${453 * 2},${-v * 2} l14,-8 l0,6 l-14,8 Z" fill="${C.yellow}" opacity="0.9"/>`,
    );
  }
  return m;
}

const G = 30; // gap
const groups: { v: View; els: string[]; box: number[] }[] = [];
for (const k of ["top", "side", "front", "ob"] as const) {
  const r = await draw(VIEWS[k]!);
  if (k === "side") r.els.push(...sideMarks());
  groups.push({ v: VIEWS[k]!, ...r });
}
const [top, side, front, ob] = groups as [any, any, any, any];
const w = (g: any) => g.box[2] - g.box[0];
const h = (g: any) => g.box[3] - g.box[1];
// layout: top over side (aligned in u), front to the right of the side; the three-quarter below
const sideX = G,
  topY = G + 24,
  sideY = topY + h(top) + G + 24;
const frontX = sideX + w(side) + G * 2;
const obY = sideY + h(side) + G + 24;
const W = Math.max(frontX + w(front) + G, w(ob) * 1.25 + 2 * G);
const obS = 1.25;
const H = obY + h(ob) * obS + G;
const place = (g: any, x: number, y: number, s = 1) =>
  `<g transform="translate(${x - g.box[0] * s},${y - g.box[1] * s}) scale(${s})">${g.els.join("")}</g>`;
const label = (x: number, y: number, s: string) =>
  `<text x="${x}" y="${y}" font-family="DejaVu Sans, Arial, sans-serif" font-size="15" fill="#f0f0f0">${s}</text>`;
// side view: the u axis of shape.ts runs right; top view's left edge matches the side's u
const topX = sideX + (top.box[0] - side.box[0]);
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(W)}" height="${Math.ceil(H)}" viewBox="0 0 ${Math.ceil(W)} ${Math.ceil(H)}">
<rect width="100%" height="100%" fill="#5c6066"/>
${label(G, topY - 8, "TOP (2 px per mm)")}
${place(top, topX, topY)}
${label(G, sideY - 8, "SIDE, LEFT (2 px per mm; bore axis v 0; handguard front u 0)")}
${place(side, sideX, sideY)}
${label(frontX, sideY - 8, "FRONT (muzzle)")}
${place(front, frontX, sideY)}
${label(G, obY - 8, "THREE-QUARTER (front left, above)")}
${place(ob, G, obY, obS)}
${label(W - 520, H - 14, "NEMURA KINETIC NK-9 STREETWIRE  9x19  50-rd drum  holo  suppressed")}
</svg>`;
fs.writeFileSync(path.join(out, "target.svg"), svg);
await sharp(Buffer.from(svg)).png().toFile(path.join(out, "target.png"));
// each view alone, for the comparison sheets (same scale, a margin of 20 px)
for (const g of groups) {
  const s = g.v.name === "ob" ? 1 : 1;
  const ww = Math.ceil(w(g) * s + 40),
    hh = Math.ceil(h(g) * s + 40);
  const one = `<svg xmlns="http://www.w3.org/2000/svg" width="${ww}" height="${hh}"><rect width="100%" height="100%" fill="#5c6066"/>${place(g, 20, 20, s)}</svg>`;
  await sharp(Buffer.from(one))
    .png()
    .toFile(path.join(out, `target-${g.v.name}.png`));
  fs.writeFileSync(
    path.join(out, `target-${g.v.name}.json`),
    JSON.stringify({ box_px: g.box, margin: 20, px_per_mm: 2 }),
  );
}
console.log(
  `target sheet ${Math.ceil(W)} x ${Math.ceil(H)} px -> ${path.join(out, "target.png")}`,
);
