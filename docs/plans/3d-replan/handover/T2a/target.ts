// T1a use run (not product code): the target sheet of the scrap pan pistol, drawn from design.ts.
// The parts are turned into flat-faced shapes, drawn by a small depth-buffered rasteriser (flat
// shading by one key light, ink lines where parts or facets meet), four views to one scale, then
// labelled with an SVG overlay through sharp (librsvg). No 3D library, no browser.
//
//   node docs/plans/3d-replan/handover/T1a/target.ts <out dir>
//
// Writes <out>/target.png (2 x 2: side, top, front, three-quarter) and <out>/target-<view>.png.
// Also exports drawView() for the comparison sheets (target panels at any view and scale).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { MARKS, PARTS } from "./design.ts";
import type { Prim, V3 } from "./design.ts";

const sharp = createRequire(import.meta.url)("sharp");
type Tri = { p: [V3, V3, V3]; colour: string; part: number; facet: number };

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Ear clipping of a simple polygon (2D), returns index triples. */
const earClip = (pts: [number, number][]): number[][] => {
  const n = pts.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i]!,
      b = pts[(i + 1) % n]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  const idx = [...Array(n).keys()];
  if (area < 0) idx.reverse();
  const out: number[][] = [];
  const inside = (p: number[], a: number[], b: number[], c: number[]) => {
    const s = (u: number[], v: number[], w: number[]) =>
      (v[0]! - u[0]!) * (w[1]! - u[1]!) - (v[1]! - u[1]!) * (w[0]! - u[0]!);
    return s(a, b, p) >= 0 && s(b, c, p) >= 0 && s(c, a, p) >= 0;
  };
  let guard = 0;
  while (idx.length > 3 && guard++ < 1000) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length]!,
        i1 = idx[k]!,
        i2 = idx[(k + 1) % idx.length]!;
      const a = pts[i0]!,
        b = pts[i1]!,
        c = pts[i2]!;
      if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) <= 0)
        continue;
      if (
        idx.some(
          (j) => j !== i0 && j !== i1 && j !== i2 && inside(pts[j]!, a, b, c),
        )
      )
        continue;
      out.push([i0, i1, i2]);
      idx.splice(k, 1);
      cut = true;
      break;
    }
    if (!cut) break;
  }
  if (idx.length === 3) out.push([idx[0]!, idx[1]!, idx[2]!]);
  return out;
};

let facetId = 0;
/** The flat-faced shape of a part. */
export const trisOf = (pr: Prim, part: number): Tri[] => {
  const T: Tri[] = [];
  const quad = (a: V3, b: V3, c: V3, d: V3, f = facetId++) => {
    T.push({ p: [a, b, c], colour: pr.colour, part, facet: f });
    T.push({ p: [a, c, d], colour: pr.colour, part, facet: f });
  };
  if (pr.kind === "prism") {
    const o = pr.outline;
    const A = o.map(([z, y]): V3 => [pr.x[0], y, z]);
    const B = o.map(([z, y]): V3 => [pr.x[1], y, z]);
    for (const [cap, f] of [
      [A, facetId++],
      [B, facetId++],
    ] as const)
      for (const [i, j, k] of earClip(o.map(([z, y]) => [z, y])))
        T.push({
          p: [cap[i!]!, cap[j!]!, cap[k!]!],
          colour: pr.colour,
          part,
          facet: f,
        });
    for (let i = 0; i < o.length; i++) {
      const j = (i + 1) % o.length;
      quad(A[i]!, A[j]!, B[j]!, B[i]!);
    }
  } else if (pr.kind === "rev") {
    const N = pr.facets;
    const t0 = ((pr.turn ?? 0) * Math.PI) / 180;
    const P = (t: number, r: number, a: number): V3 => {
      const c = Math.cos(a) * r,
        s = Math.sin(a) * r;
      return pr.axis === "z"
        ? [pr.at[0] + c, pr.at[1] + s, pr.at[2] + t]
        : pr.axis === "y"
          ? [pr.at[0] + c, pr.at[1] + t, pr.at[2] + s]
          : [pr.at[0] + t, pr.at[1] + c, pr.at[2] + s];
    };
    const pf = pr.profile;
    for (let i = 0; i < pf.length; i++) {
      const [ta, ra] = pf[i]!,
        [tb, rb] = pf[(i + 1) % pf.length]!;
      const flatRing = ta === tb; // a ring face: one facet for the whole ring
      const fr = facetId++;
      for (let k = 0; k < N; k++) {
        const a0 = t0 + (k / N) * 2 * Math.PI,
          a1 = t0 + ((k + 1) / N) * 2 * Math.PI;
        quad(
          P(ta, ra, a0),
          P(ta, ra, a1),
          P(tb, rb, a1),
          P(tb, rb, a0),
          flatRing ? fr : facetId++,
        );
      }
    }
  } else if (pr.kind === "sweep") {
    const pts = pr.path;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i]!,
        b = pts[i + 1]!;
      const d = norm(sub(b, a));
      const ref: V3 = Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const s = norm(
        sub(ref, [d[0] * dot(ref, d), d[1] * dot(ref, d), d[2] * dot(ref, d)]),
      );
      const h = cross(d, s);
      const sec: [number, number][] = pr.rect
        ? [
            [-pr.rect[0] / 2, -pr.rect[1] / 2],
            [pr.rect[0] / 2, -pr.rect[1] / 2],
            [pr.rect[0] / 2, pr.rect[1] / 2],
            [-pr.rect[0] / 2, pr.rect[1] / 2],
          ]
        : Array.from({ length: 8 }, (_, k) => [
            Math.cos((k / 8) * 2 * Math.PI) * pr.round!,
            Math.sin((k / 8) * 2 * Math.PI) * pr.round!,
          ]);
      const at = (p: V3, [u, v]: [number, number]): V3 => [
        p[0] + s[0] * u + h[0] * v,
        p[1] + s[1] * u + h[1] * v,
        p[2] + s[2] * u + h[2] * v,
      ];
      // run each segment on a little into the next, so bends close
      const ext = pr.rect ? Math.max(pr.rect[0], pr.rect[1]) / 2 : pr.round!;
      const a2: V3 =
        i > 0 ? [a[0] - d[0] * ext, a[1] - d[1] * ext, a[2] - d[2] * ext] : a;
      const b2: V3 =
        i + 2 < pts.length
          ? [b[0] + d[0] * ext, b[1] + d[1] * ext, b[2] + d[2] * ext]
          : b;
      for (let k = 0; k < sec.length; k++) {
        const u = sec[k]!,
          w = sec[(k + 1) % sec.length]!;
        quad(
          at(a2, u),
          at(a2, w),
          at(b2, w),
          at(b2, u),
          pr.rect ? facetId++ : facetId++,
        );
      }
      const ca = facetId++,
        cb = facetId++;
      for (let k = 1; k + 1 < sec.length; k++) {
        T.push({
          p: [at(a2, sec[0]!), at(a2, sec[k]!), at(a2, sec[k + 1]!)],
          colour: pr.colour,
          part,
          facet: ca,
        });
        T.push({
          p: [at(b2, sec[0]!), at(b2, sec[k]!), at(b2, sec[k + 1]!)],
          colour: pr.colour,
          part,
          facet: cb,
        });
      }
    }
  } else {
    const d = sub(pr.to, pr.from);
    const L = Math.hypot(...d);
    const dn = norm(d);
    const across: V3 = [1, 0, 0];
    const fore = norm(cross(across, dn)); // in the yz plane
    const N = 20;
    const ring = (t: number, a: number, b: number) =>
      Array.from({ length: N }, (_, k): V3 => {
        const q = (k / N) * 2 * Math.PI;
        const c = [
          pr.from[0] + d[0] * t,
          pr.from[1] + d[1] * t,
          pr.from[2] + d[2] * t,
        ];
        return [
          c[0]! + across[0] * Math.cos(q) * a + fore[0] * Math.sin(q) * b,
          c[1]! + across[1] * Math.cos(q) * a + fore[1] * Math.sin(q) * b,
          c[2]! + across[2] * Math.cos(q) * a + fore[2] * Math.sin(q) * b,
        ];
      });
    void L;
    const rings = pr.stations.map(([t, a, b]) => ring(t, a, b));
    for (let i = 0; i + 1 < rings.length; i++)
      for (let k = 0; k < N; k++)
        quad(
          rings[i]![k]!,
          rings[i]![(k + 1) % N]!,
          rings[i + 1]![(k + 1) % N]!,
          rings[i + 1]![k]!,
        );
    for (const r of [rings[0]!, rings[rings.length - 1]!]) {
      const f = facetId++;
      for (let k = 1; k + 1 < N; k++)
        T.push({
          p: [r[0]!, r[k]!, r[k + 1]!],
          colour: pr.colour,
          part,
          facet: f,
        });
    }
  }
  return T;
};

const hex = (c: string): V3 => [
  parseInt(c.slice(1, 3), 16),
  parseInt(c.slice(3, 5), 16),
  parseInt(c.slice(5, 7), 16),
];

export type View = { az: number; el: number };
export const VIEWS: Record<string, View> = {
  side: { az: 90, el: 0 },
  top: { az: 0, el: 90 },
  front: { az: 0, el: 0 },
  three_quarter: { az: 45, el: 30 },
};
/** Camera basis: right, up, toward the camera (as the studio's named views). */
export const basis = (v: View) => {
  const az = (v.az * Math.PI) / 180,
    el = (v.el * Math.PI) / 180;
  const c: V3 = [
    Math.sin(az) * Math.cos(el),
    Math.sin(el),
    Math.cos(az) * Math.cos(el),
  ];
  const f: V3 = [-c[0], -c[1], -c[2]];
  let r: V3;
  if (Math.abs(v.el) > 89.9) r = [Math.cos(az), 0, -Math.sin(az)];
  else r = norm(cross(f, [0, 1, 0]));
  const u = cross(r, f);
  return { r, u, c };
};

/** One view drawn: pixels (RGB), with ink lines; scale px per mm, centre in mm on screen. */
export const drawView = (
  v: View,
  o: {
    W: number;
    H: number;
    scale: number;
    centre?: [number, number];
    bg?: string;
  },
) => {
  const SS = 2;
  const W = o.W * SS,
    H = o.H * SS,
    k = o.scale * SS;
  const { r, u, c } = basis(v);
  const tris: Tri[] = [];
  PARTS.forEach((p, i) => tris.push(...trisOf(p, i)));
  // marks: small polygons a hair off the face
  MARKS.forEach((m, i) => {
    const n = norm(m.n);
    const ref: V3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const a = norm(cross(ref, n)),
      b = cross(n, a);
    const sides = m.sides ?? 16;
    const ctr: V3 = [
      m.at[0] + n[0] * 0.25,
      m.at[1] + n[1] * 0.25,
      m.at[2] + n[2] * 0.25,
    ];
    const f = facetId++;
    for (let s = 0; s < sides; s++) {
      const q0 = (s / sides) * 2 * Math.PI + Math.PI / sides,
        q1 = ((s + 1) / sides) * 2 * Math.PI + Math.PI / sides;
      const P = (q: number): V3 => [
        ctr[0] + (a[0] * Math.cos(q) + b[0] * Math.sin(q)) * m.r,
        ctr[1] + (a[1] * Math.cos(q) + b[1] * Math.sin(q)) * m.r,
        ctr[2] + (a[2] * Math.cos(q) + b[2] * Math.sin(q)) * m.r,
      ];
      tris.push({
        p: [ctr, P(q0), P(q1)],
        colour: m.colour,
        part: 1000 + i,
        facet: f,
      });
    }
  });
  const cx = o.centre?.[0] ?? 0,
    cy = o.centre?.[1] ?? 0;
  const zb = new Float32Array(W * H).fill(-1e9);
  const col = new Uint8ClampedArray(W * H * 3);
  const pid = new Int32Array(W * H).fill(-1);
  const fid = new Int32Array(W * H).fill(-1);
  const bg = hex(o.bg ?? "#e9e4da");
  for (let i = 0; i < W * H; i++) col.set(bg, i * 3);
  const L = norm([
    0.35 * r[0] + 0.8 * u[0] + 0.5 * c[0],
    0.35 * r[1] + 0.8 * u[1] + 0.5 * c[1],
    0.35 * r[2] + 0.8 * u[2] + 0.5 * c[2],
  ]);
  for (const t of tris) {
    let n = norm(cross(sub(t.p[1], t.p[0]), sub(t.p[2], t.p[0])));
    if (!isFinite(n[0])) continue;
    if (dot(n, c) < 0) n = [-n[0], -n[1], -n[2]];
    const lit =
      0.38 +
      0.72 * Math.max(0, dot(n, L)) +
      0.12 * Math.pow(Math.max(0, dot(n, c)), 8);
    const base = hex(t.colour);
    const rgb = base.map((x) => Math.min(255, x * lit));
    const S = t.p.map((p): [number, number, number] => [
      W / 2 + (dot(p, r) - cx) * k,
      H / 2 - (dot(p, u) - cy) * k,
      dot(p, c),
    ]);
    const x0 = Math.max(0, Math.floor(Math.min(S[0]![0], S[1]![0], S[2]![0]))),
      x1 = Math.min(W - 1, Math.ceil(Math.max(S[0]![0], S[1]![0], S[2]![0])));
    const y0 = Math.max(0, Math.floor(Math.min(S[0]![1], S[1]![1], S[2]![1]))),
      y1 = Math.min(H - 1, Math.ceil(Math.max(S[0]![1], S[1]![1], S[2]![1])));
    const [A, B, Cc] = S as [number[], number[], number[]];
    const den =
      (B[1]! - Cc[1]!) * (A[0]! - Cc[0]!) + (Cc[0]! - B[0]!) * (A[1]! - Cc[1]!);
    if (Math.abs(den) < 1e-9) continue;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5,
          py = y + 0.5;
        const w0 =
          ((B[1]! - Cc[1]!) * (px - Cc[0]!) +
            (Cc[0]! - B[0]!) * (py - Cc[1]!)) /
          den;
        const w1 =
          ((Cc[1]! - A[1]!) * (px - Cc[0]!) +
            (A[0]! - Cc[0]!) * (py - Cc[1]!)) /
          den;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const z = w0 * A[2]! + w1 * B[2]! + w2 * Cc[2]!;
        const i = y * W + x;
        if (z <= zb[i]!) continue;
        zb[i] = z;
        pid[i] = t.part;
        fid[i] = t.facet;
        col[i * 3] = rgb[0]!;
        col[i * 3 + 1] = rgb[1]!;
        col[i * 3 + 2] = rgb[2]!;
      }
  }
  // ink: a part border or a depth step dark, a facet border light
  const out = new Uint8ClampedArray(W * H * 3);
  out.set(col);
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      let part = false,
        facet = false;
      for (const j of [i - 1, i + 1, i - W, i + W]) {
        if (pid[j] !== pid[i]) {
          if (zb[i]! >= zb[j]! || pid[j] === -1) part = true;
        } else if (fid[j] !== fid[i]) facet = true;
        if (
          pid[i] !== -1 &&
          pid[j] === pid[i] &&
          Math.abs(zb[i]! - zb[j]!) > 2.5 &&
          zb[i]! > zb[j]!
        )
          part = true;
      }
      if (pid[i] === -1) continue;
      if (part) out.set([24, 22, 20], i * 3);
      else if (facet) {
        out[i * 3] = Math.min(255, col[i * 3]! * 0.82);
        out[i * 3 + 1] = Math.min(255, col[i * 3 + 1]! * 0.82);
        out[i * 3 + 2] = Math.min(255, col[i * 3 + 2]! * 0.82);
      }
    }
  return { data: out, W, H, SS };
};

/** A view to a PNG buffer at the asked size (supersampled, then reduced). */
export const viewPng = async (
  v: View,
  o: {
    W: number;
    H: number;
    scale: number;
    centre?: [number, number];
    bg?: string;
  },
) => {
  const d = drawView(v, o);
  return sharp(Buffer.from(d.data), {
    raw: { width: d.W, height: d.H, channels: 3 },
  })
    .resize(o.W, o.H)
    .png()
    .toBuffer() as Promise<Buffer>;
};

/** Where each view's drawing is centred (mm on screen) so the gun sits in its tile. */
export const CENTRE: Record<string, [number, number]> = {
  side: [-30, -25],
  top: [0, -32],
  front: [0, -25],
  three_quarter: [-10, -20],
};

if (process.argv[1]?.endsWith("target.ts")) {
  const out = process.argv[2] ?? "C:/dev-overflow/claude-tmp/T1a/design";
  fs.mkdirSync(out, { recursive: true });
  const TW = 1000,
    TH = 700,
    SC = 2.6; // px per mm
  const tiles: Record<string, Buffer> = {};
  for (const [name, v] of Object.entries(VIEWS)) {
    tiles[name] = await viewPng(v, {
      W: TW,
      H: TH,
      scale: SC,
      centre: CENTRE[name]!,
    });
    fs.writeFileSync(path.join(out, `target-${name}.png`), tiles[name]!);
  }
  const G = 8;
  const label = (x: number, y: number, t: string, s = 22) =>
    `<text x="${x}" y="${y}" font-family="Arial" font-size="${s}" fill="#2a2622">${t}</text>`;
  const bar = (x: number, y: number) =>
    `<rect x="${x}" y="${y}" width="${50 * SC}" height="6" fill="#2a2622"/>` +
    label(x, y - 8, "50 mm", 16);
  const names = ["side", "top", "front", "three_quarter"];
  const titles = [
    "SIDE (left, +X): pan on top, bridge with both sights, hex-nut brake",
    "TOP: the pan dominates, bridge on the centre line",
    "FRONT: brake bore, pan 112 mm wide, grip under",
    "THREE-QUARTER (front left, 45 / 30 deg)",
  ];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${2 * TW + 3 * G}" height="${2 * TH + 3 * G + 60}">
    ${names
      .map((_, i) => {
        const x = G + (i % 2) * (TW + G),
          y = 60 + G + Math.floor(i / 2) * (TH + G);
        return label(x + 14, y + 30, titles[i]!) + bar(x + 20, y + TH - 24);
      })
      .join("")}
    ${label(G + 6, 40, "T1a target: scrap-built 9 mm pan pistol (original design), drawn to scale from design.ts, 2.6 px per mm", 26)}
  </svg>`;
  await sharp({
    create: {
      width: 2 * TW + 3 * G,
      height: 2 * TH + 3 * G + 60,
      channels: 3,
      background: "#cfc8bb",
    },
  })
    .composite([
      ...names.map((n, i) => ({
        input: tiles[n]!,
        left: G + (i % 2) * (TW + G),
        top: 60 + G + Math.floor(i / 2) * (TH + G),
      })),
      { input: Buffer.from(svg), left: 0, top: 0 },
    ])
    .png()
    .toFile(path.join(out, "target.png"));
  console.log(`target: ${path.join(out, "target.png")}`);
}
