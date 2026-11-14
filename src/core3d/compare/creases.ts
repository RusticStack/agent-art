// Facet borders against the picture's lines, through the picture's camera. The model's creases
// (edges where its flat facets meet at more than a stated angle) and its outline edges are drawn
// through the camera, hidden pieces left out; each visible piece is matched with the picture's
// straight lines (found edges and traced lines) by distance and angle. The reply says which
// creases lie on a picture line, which have none, and which strong picture lines inside the
// model's silhouette have no crease, longest first with their end points, so that the next call
// can lift them. The model's outline is also measured against a traced outline of the subject.
import { edt, type FitMesh, type V3 } from "../ref/camera.ts";
import { groupRenderBasis, type Basis } from "../ref/campairs.ts";

export type Px = [number, number];

/** A straight picture line: two ends in picture px; `ends` the candidate numbers of its ends. */
export type PictureLine = {
  name: string;
  a: Px;
  b: Px;
  ends?: [number | null, number | null];
  /** Mean step across the line, grey levels (found edges). */
  contrast?: number;
};

export type CreaseOptions = {
  /** An edge is a crease when its two facets meet at more than this, degrees (default 12). */
  crease_deg?: number;
  /** A crease lies on a picture line within this distance, px (default 4). */
  near_px?: number;
  /** ... and this angle, degrees (default 10). */
  angle_deg?: number;
  /** Picture lines shorter than this are left out, px (default 15). */
  min_length?: number;
  /** Visible model pieces shorter than this are left out, px (default 6). */
  min_piece?: number;
  /** The subject's traced outline (closed, picture px) for the outline compare. */
  outline?: Px[];
  /** Draw the model's outline on the sheet and count the picture lines inside and outside it. */
  model_outline?: boolean;
  /** Only model pieces inside this rectangle [x, y, w, h] (px, both ends) are counted: a part's own creases. */
  within?: [number, number, number, number];
};

export type ModelPiece = {
  n: number;
  kind: "crease" | "outline";
  /** Picture ends of the visible piece. */
  a: Px;
  b: Px;
  /** World ends of the edge it lies on, metres. */
  edge: [V3, V3];
  lengthPx: number;
  /** Facet angle at the edge, degrees (outline pieces: the angle to the far facet). */
  angleDeg: number;
  /** The nearest picture line, its mean distance (px) and angle (degrees). */
  nearest: { line: string; px: number; deg: number } | null;
  /** Share of the piece covered by picture lines within near_px and angle_deg. */
  covered: number;
  matched: boolean;
};

export type LineResult = {
  line: PictureLine;
  lengthPx: number;
  /** Share covered by visible model creases or outline pieces. */
  covered: number;
  matched: boolean;
  /** Inside the model's silhouette (grown by near_px): only these are judged. */
  inside: boolean;
  /** Share of the line inside the silhouette (grown by near_px). */
  inShare: number;
};

export type OutlineGap = {
  at: Px;
  px: number;
  side: "model outside" | "picture outside";
};

export type CreaseCompare = {
  pieces: ModelPiece[];
  lines: LineResult[];
  /** Outline compare, when an outline was given. */
  outline: { meanPx: number; worst: OutlineGap[] } | null;
  reply: string[];
  /** Picture lines inside the silhouette with no crease, longest first. */
  missing: LineResult[];
  /** With model_outline: points along the model's silhouette border, px. */
  silhouette?: Px[];
};

const D = 180 / Math.PI;
const r1 = (v: number) => Math.round(v * 10) / 10;

type Edge = { a: number; b: number; tris: number[] };

/** Vertices welded by position, edges with their triangles, triangle normals. */
function edgesOf(mesh: FitMesh): {
  P: V3[];
  edges: Edge[];
  normal: V3[];
  tri: [number, number, number][];
} {
  const pos = mesh.positions;
  const idx = mesh.indices;
  const key = new Map<string, number>();
  const P: V3[] = [];
  const weld: number[] = [];
  for (let i = 0; i < pos.length / 3; i++) {
    const p: V3 = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
    const k = p.map((v) => Math.round(v * 1e5)).join(",");
    let j = key.get(k);
    if (j === undefined) {
      j = P.length;
      key.set(k, j);
      P.push(p);
    }
    weld.push(j);
  }
  const tri: [number, number, number][] = [];
  const normal: V3[] = [];
  const em = new Map<string, Edge>();
  for (let t = 0; t < idx.length / 3; t++) {
    const v = [
      weld[idx[3 * t]],
      weld[idx[3 * t + 1]],
      weld[idx[3 * t + 2]],
    ] as [number, number, number];
    tri.push(v);
    const [A, B, C] = v.map((i) => P[i]);
    const u: V3 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
    const w: V3 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const n: V3 = [
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    ];
    const l = Math.hypot(...n) || 1;
    normal.push([n[0] / l, n[1] / l, n[2] / l]);
    for (let k = 0; k < 3; k++) {
      const a = Math.min(v[k], v[(k + 1) % 3]);
      const b = Math.max(v[k], v[(k + 1) % 3]);
      if (a === b) continue;
      const kk = `${a},${b}`;
      const e = em.get(kk) ?? { a, b, tris: [] };
      e.tris.push(t);
      em.set(kk, e);
    }
  }
  return { P, edges: [...em.values()], normal, tri };
}

const proj = (B: Basis, X: V3): Px | null => {
  const d: V3 = [X[0] - B.P[0], X[1] - B.P[1], X[2] - B.P[2]];
  const z = d[0] * B.f[0] + d[1] * B.f[1] + d[2] * B.f[2];
  if (z <= 1e-9) return null;
  return [
    B.cx + (B.F * (d[0] * B.r[0] + d[1] * B.r[1] + d[2] * B.r[2])) / z,
    B.cy - (B.F * (d[0] * B.u[0] + d[1] * B.u[1] + d[2] * B.u[2])) / z,
  ];
};

/** Distance from p to segment ab and the foot's parameter t (0..1 inside). */
function segDist(p: Px, a: Px, b: Px): { d: number; t: number } {
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const L2 = ex * ex + ey * ey || 1;
  const t = ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / L2;
  const tc = Math.max(0, Math.min(1, t));
  return {
    d: Math.hypot(p[0] - a[0] - ex * tc, p[1] - a[1] - ey * tc),
    t,
  };
}

/** Angle between two picture directions, 0..90 degrees. */
function dirAngle(a: Px, b: Px, c: Px, d: Px): number {
  const u = [b[0] - a[0], b[1] - a[1]];
  const v = [d[0] - c[0], d[1] - c[1]];
  const k =
    Math.abs(u[0] * v[0] + u[1] * v[1]) /
    ((Math.hypot(u[0], u[1]) || 1) * (Math.hypot(v[0], v[1]) || 1));
  return Math.acos(Math.min(1, k)) * D;
}

const lenPx = (a: Px, b: Px) => Math.hypot(b[0] - a[0], b[1] - a[1]);

function samples(a: Px, b: Px, step = 2): Px[] {
  const n = Math.max(1, Math.ceil(lenPx(a, b) / step));
  return Array.from({ length: n + 1 }, (_, i): Px => [
    a[0] + ((b[0] - a[0]) * i) / n,
    a[1] + ((b[1] - a[1]) * i) / n,
  ]);
}

/** Filled point-in-polygon mask (even-odd), picture size. */
function polyMask(poly: Px[], W: number, H: number): Uint8Array {
  const m = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const yc = y + 0.5;
    const xs: number[] = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      if (p[1] <= yc !== q[1] <= yc)
        xs.push(p[0] + ((yc - p[1]) * (q[0] - p[0])) / (q[1] - p[1]));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (
        let x = Math.max(0, Math.ceil(xs[k] - 0.5));
        x <= Math.min(W - 1, Math.floor(xs[k + 1] - 0.5));
        x++
      )
        m[y * W + x] = 1;
  }
  return m;
}

function border(m: Uint8Array, w: number, h: number): Uint8Array {
  const o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (
        m[i] &&
        (x === 0 ||
          y === 0 ||
          x === w - 1 ||
          y === h - 1 ||
          !m[i - 1] ||
          !m[i + 1] ||
          !m[i - w] ||
          !m[i + w])
      )
        o[i] = 1;
    }
  return o;
}

/**
 * The model's visible creases and outline against the picture's straight lines through camera B
 * (picture W x H px).
 */
export function compareCreases(
  mesh: FitMesh,
  B: Basis,
  W: number,
  H: number,
  pictureLines: PictureLine[],
  opts: CreaseOptions = {},
): CreaseCompare {
  const creaseDeg = opts.crease_deg ?? 12;
  const near = opts.near_px ?? 4;
  const maxAng = opts.angle_deg ?? 10;
  const minLen = opts.min_length ?? 15;
  const minPiece = opts.min_piece ?? 6;
  const { P, edges, normal } = edgesOf(mesh);
  const nt = mesh.indices.length / 3;
  const group = new Int32Array(nt);
  for (let t = 0; t < nt; t++) group[t] = t;
  const { ids } = groupRenderBasis(mesh, group, B, W, H, 1);
  const seen = (p: Px, tris: number[]): boolean => {
    const x0 = Math.floor(p[0]);
    const y0 = Math.floor(p[1]);
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const x = x0 + dx;
        const y = y0 + dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        if (tris.includes(ids[y * W + x])) return true;
      }
    return false;
  };
  // the model's lines: creases, and outline edges (one facet toward the camera, one away)
  const pieces: ModelPiece[] = [];
  for (const e of edges) {
    const A = P[e.a];
    const Bv = P[e.b];
    let kind: ModelPiece["kind"] | null = null;
    let ang = 0;
    let front = e.tris;
    if (e.tris.length === 2) {
      const [n1, n2] = e.tris.map((t) => normal[t]);
      ang =
        Math.acos(
          Math.max(
            -1,
            Math.min(1, n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2]),
          ),
        ) * D;
      const M: V3 = [
        (A[0] + Bv[0]) / 2,
        (A[1] + Bv[1]) / 2,
        (A[2] + Bv[2]) / 2,
      ];
      const v: V3 = [M[0] - B.P[0], M[1] - B.P[1], M[2] - B.P[2]];
      const s1 = n1[0] * v[0] + n1[1] * v[1] + n1[2] * v[2];
      const s2 = n2[0] * v[0] + n2[1] * v[1] + n2[2] * v[2];
      if (s1 < 0 !== s2 < 0) {
        kind = "outline";
        front = [s1 < 0 ? e.tris[0] : e.tris[1]];
      } else if (ang > creaseDeg) kind = "crease";
    } else kind = "crease";
    if (!kind) continue;
    const pa = proj(B, A);
    const pb = proj(B, Bv);
    if (!pa || !pb) continue;
    // visible runs along the edge
    const S = samples(pa, pb, 1.5);
    let run: Px[] = [];
    const flush = () => {
      if (run.length >= 2 && lenPx(run[0], run[run.length - 1]) >= minPiece)
        pieces.push({
          n: 0,
          kind: kind!,
          a: run[0],
          b: run[run.length - 1],
          edge: [A, Bv],
          lengthPx: lenPx(run[0], run[run.length - 1]),
          angleDeg: ang,
          nearest: null,
          covered: 0,
          matched: false,
        });
      run = [];
    };
    for (const p of S) {
      if (p[0] >= 0 && p[1] >= 0 && p[0] < W && p[1] < H && seen(p, front))
        run.push(p);
      else flush();
    }
    flush();
  }
  // a part's own creases: pieces with both ends inside the stated rectangle
  if (opts.within) {
    const [x, y, w, h] = opts.within;
    const inR = (p: Px) =>
      p[0] >= x - near &&
      p[0] <= x + w + near &&
      p[1] >= y - near &&
      p[1] <= y + h + near;
    for (let i = pieces.length - 1; i >= 0; i--)
      if (!inR(pieces[i].a) || !inR(pieces[i].b)) pieces.splice(i, 1);
  }
  // collinear neighbouring pieces of one long edge stay apart: they are reported per piece
  const lines = pictureLines.filter((l) => lenPx(l.a, l.b) >= minLen);
  // matching: model piece samples against picture lines
  for (const m of pieces) {
    const S = samples(m.a, m.b, 2);
    let best: ModelPiece["nearest"] = null;
    let bestScore = Infinity;
    const cov = new Uint8Array(S.length);
    for (const l of lines) {
      const ang = dirAngle(m.a, m.b, l.a, l.b);
      let sum = 0;
      let n = 0;
      S.forEach((p, i) => {
        const r = segDist(p, l.a, l.b);
        const slack = 2 / Math.max(1, lenPx(l.a, l.b));
        if (r.t < -slack || r.t > 1 + slack) return;
        sum += r.d;
        n++;
        if (r.d <= near && ang <= maxAng) cov[i] = 1;
      });
      if (!n) continue;
      const d = sum / n;
      // nearest by distance, angle weighted in (1 degree ~ 0.3 px), over lines that overlap enough
      const score = d + 0.3 * ang + (n < S.length * 0.3 ? 1000 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = { line: l.name, px: r1(d), deg: r1(ang) };
      }
    }
    m.covered = cov.reduce((a, v) => a + v, 0) / S.length;
    m.matched = m.covered >= 0.5;
    m.nearest = best;
  }
  pieces.sort((a, b) => b.lengthPx - a.lengthPx);
  pieces.forEach((p, i) => (p.n = i + 1));
  // the model's silhouette grown by near_px: picture lines inside it are judged
  const sil = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) if (ids[i] >= 0) sil[i] = 1;
  const dSil = edt(sil, W, H);
  const insideAt = (p: Px) => {
    const x = Math.min(W - 1, Math.max(0, Math.floor(p[0])));
    const y = Math.min(H - 1, Math.max(0, Math.floor(p[1])));
    return dSil[y * W + x] <= near;
  };
  const res: LineResult[] = lines.map((l) => {
    const S = samples(l.a, l.b, 2);
    let c = 0;
    let inn = 0;
    for (const p of S) {
      if (insideAt(p)) inn++;
      if (
        pieces.some(
          (m) =>
            dirAngle(m.a, m.b, l.a, l.b) <= maxAng &&
            segDist(p, m.a, m.b).d <= near,
        )
      )
        c++;
    }
    return {
      line: l,
      lengthPx: lenPx(l.a, l.b),
      covered: c / S.length,
      matched: c / S.length >= 0.5,
      inside: inn / S.length >= 0.8,
      inShare: inn / S.length,
    };
  });
  const missing = res
    .filter((r) => r.inside && !r.matched)
    .sort((a, b) => b.lengthPx - a.lengthPx);
  // outline compare: the model's silhouette border against the traced outline, worst places first
  let outline: CreaseCompare["outline"] = null;
  if (opts.outline && opts.outline.length >= 3) {
    const pic = polyMask(opts.outline, W, H);
    const bm = border(sil, W, H);
    const bp = border(pic, W, H);
    const dm = edt(bm, W, H);
    const dp = edt(bp, W, H);
    const cand: OutlineGap[] = [];
    let s = 0;
    let n = 0;
    for (let i = 0; i < W * H; i++) {
      if (bm[i]) {
        s += dp[i];
        n++;
        if (dp[i] > near)
          cand.push({
            at: [i % W, (i / W) | 0],
            px: dp[i],
            side: "model outside",
          });
      }
      if (bp[i]) {
        s += dm[i];
        n++;
        if (dm[i] > near)
          cand.push({
            at: [i % W, (i / W) | 0],
            px: dm[i],
            side: "picture outside",
          });
      }
    }
    cand.sort((a, b) => b.px - a.px);
    const worst: OutlineGap[] = [];
    for (const c of cand) {
      if (worst.length >= 6) break;
      if (worst.some((w) => lenPx(w.at, c.at) < 40)) continue;
      worst.push({ ...c, px: r1(c.px) });
    }
    outline = { meanPx: r1(n ? s / n : 0), worst };
  }
  // reply
  const creases = pieces.filter((p) => p.kind === "crease");
  const outl = pieces.filter((p) => p.kind === "outline");
  const judged = res.filter((r) => r.inside);
  const share = (ps: ModelPiece[]) => {
    const all = ps.reduce((a, p) => a + p.lengthPx, 0);
    return all ? ps.reduce((a, p) => a + p.lengthPx * p.covered, 0) / all : 1;
  };
  const fmt = (p: Px) => `[${Math.round(p[0])}, ${Math.round(p[1])}]`;
  const endTxt = (r: LineResult) => {
    const e = r.line.ends ?? [null, null];
    const one = (k: 0 | 1) =>
      e[k] !== null && e[k] !== undefined
        ? `corner ${e[k]}`
        : fmt(k === 0 ? r.line.a : r.line.b);
    return `${one(0)} to ${one(1)}`;
  };
  const reply: string[] = [
    `creases: ${creases.filter((p) => p.matched).length} of ${creases.length} visible creases lie on a picture line (within ${near} px and ${maxAng} deg), ${Math.round(100 * share(creases))} % of their length; ${creases.filter((p) => !p.matched).length} have none`,
    `outline edges: ${outl.filter((p) => p.matched).length} of ${outl.length} on a picture line`,
    `picture lines with no crease: ${missing.length} of ${judged.length} inside the model's silhouette${missing.length ? ", longest first" : ""}`,
    ...missing
      .slice(0, 14)
      .map(
        (r) =>
          `  ${r.line.name}: ${Math.round(r.lengthPx)} px, ${endTxt(r)}${r.covered > 0 ? ` (${Math.round(r.covered * 100)} % covered)` : ""}`,
      ),
    ...(missing.length > 14 ? [`  and ${missing.length - 14} more`] : []),
    ...(creases.some((p) => !p.matched)
      ? [
          `model creases with no picture line, longest first:`,
          ...creases
            .filter((p) => !p.matched)
            .slice(0, 8)
            .map(
              (p) =>
                `  crease ${p.n}: ${Math.round(p.lengthPx)} px from ${fmt(p.a)} to ${fmt(p.b)}, on the edge [${p.edge[0].map(r1).join(", ")}] to [${p.edge[1].map(r1).join(", ")}] m${p.nearest ? `; nearest line ${p.nearest.line} ${p.nearest.px} px, ${p.nearest.deg} deg` : ""}`,
            ),
        ]
      : []),
    ...(outline
      ? [
          `outline: mean gap ${outline.meanPx} px${outline.worst.length ? `; worst: ${outline.worst.map((w) => `${w.px} px at ${fmt(w.at)} (${w.side})`).join(", ")}` : ""}`,
        ]
      : []),
  ];
  let silhouette: Px[] | undefined;
  if (opts.model_outline) {
    const bm = border(sil, W, H);
    silhouette = [];
    let k = 0;
    for (let i = 0; i < W * H; i++)
      if (bm[i] && k++ % 2 === 0) silhouette.push([i % W, (i / W) | 0]);
    const inn = res.filter((r) => r.inShare >= 0.8).length;
    const out = res.filter((r) => r.inShare <= 0.2).length;
    reply.push(
      `model outline: ${inn} picture lines lie inside it, ${out} outside, ${res.length - inn - out} cross it (of ${res.length}; cyan on the sheet)`,
    );
  }
  return { pieces, lines: res, outline, reply, missing, silhouette };
}

/** SVG overlay of a crease compare at `zoom` (picture px times zoom, `top` px of title band). */
export function creaseSvg(
  c: CreaseCompare,
  W: number,
  H: number,
  zoom: number,
  top: number,
  title: string,
): string {
  const X = (x: number) => (x * zoom).toFixed(1);
  const Y = (y: number) => (y * zoom + top).toFixed(1);
  const ln = (a: Px, b: Px, col: string, w: number, dash = "") =>
    `<line x1="${X(a[0])}" y1="${Y(a[1])}" x2="${X(b[0])}" y2="${Y(b[1])}" stroke="${col}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`;
  const out: string[] = [];
  const GREEN = "#3dff6e";
  const ORANGE = "#ff8c1a";
  const MAGENTA = "#ff3df2";
  for (const r of c.lines)
    if (r.inside && !r.matched) out.push(ln(r.line.a, r.line.b, MAGENTA, 2.2));
  for (const p of c.pieces)
    out.push(
      ln(
        p.a,
        p.b,
        p.matched ? GREEN : ORANGE,
        p.kind === "outline" ? 1.2 : 1.8,
        p.kind === "outline" ? "5 3" : "",
      ),
    );
  c.missing.slice(0, 40).forEach((r) => {
    const m: Px = [
      (r.line.a[0] + r.line.b[0]) / 2,
      (r.line.a[1] + r.line.b[1]) / 2,
    ];
    out.push(
      `<text x="${X(m[0])}" y="${Y(m[1])}" font-family="sans-serif" font-size="12" fill="${MAGENTA}" stroke="#000" stroke-width="3" paint-order="stroke">${r.line.name.replace(/[<>&"]/g, "")}</text>`,
    );
  });
  for (const p of c.silhouette ?? [])
    out.push(
      `<rect x="${X(p[0])}" y="${Y(p[1])}" width="${Math.max(1, zoom * 1.5).toFixed(1)}" height="${Math.max(1, zoom * 1.5).toFixed(1)}" fill="#36e0ff"/>`,
    );
  for (const w of c.outline?.worst ?? [])
    out.push(
      `<circle cx="${X(w.at[0])}" cy="${Y(w.at[1])}" r="12" fill="none" stroke="#ff2a2a" stroke-width="2.5"/>`,
    );
  out.push(
    `<text x="6" y="17" font-family="sans-serif" font-size="15" fill="#eee">${title.replace(/[<>&"]/g, "")}</text>`,
    `<text x="6" y="${top - 7}" font-family="sans-serif" font-size="13" fill="#ccc">green: crease on a picture line; orange: crease with none (dashed: outline); magenta: picture line with no crease; red rings: worst outline gaps${c.silhouette ? "; cyan: the model's outline" : ""}</text>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(W * zoom)}" height="${Math.round(H * zoom) + top}">${out.join("")}</svg>`;
}
