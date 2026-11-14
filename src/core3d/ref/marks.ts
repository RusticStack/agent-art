// The marks picture: every named mark numbered on the reference, twins joined, each twin line
// drawn on toward the vanishing point of the subject's x axis (a pair whose line misses it is red),
// lifted lines and points drawn back through the camera, and the subject's axes at its origin with
// a ground grid at the height of the lowest lifted point. Also the lifted model as a mesh of small
// markers and thin rods, mirrored, for the look sheet's standard views.
import { writeFileSync } from "node:fs";
import { renderCrop } from "../backends/picture.ts";
import type { Basis } from "./campairs.ts";
import type { V3 } from "./camera.ts";
import type { CropRec, LiftState, LiftStore } from "./liftop.ts";
import { sceneClosed } from "./scene.ts";
import { projectB, vanishingX, type Px } from "./symmetry.ts";

const esc = (s: string) => s.replace(/[<>&"]/g, "");

export type PairCheck = { name: string; missPx: number; bad: boolean };

/**
 * How far each pair's twin line misses the vanishing point of x: the distance of the right mark
 * from the line through the left mark and the vanishing point, px. Without a camera the vanishing
 * point is the least-squares meeting point of all twin lines. Bad: over max(3 px, 3 x median).
 */
export function pairChecks(
  pairs: Record<string, { left: Px; right: Px }>,
  B: Basis | null,
): { vp: V3 | null; checks: PairCheck[] } {
  const list = Object.entries(pairs);
  let vp: V3 | null = B ? vanishingX(B) : null;
  if (!vp && list.length >= 2) {
    // least squares: minimise the sum of squared (normalised) line distances
    let a = 0;
    let b = 0;
    let c = 0;
    let d = 0;
    let e = 0;
    for (const [, p] of list) {
      const n: Px = [p.right[1] - p.left[1], p.left[0] - p.right[0]];
      const l = Math.hypot(n[0], n[1]) || 1;
      const nx = n[0] / l;
      const ny = n[1] / l;
      const k = nx * p.left[0] + ny * p.left[1];
      a += nx * nx;
      b += nx * ny;
      c += ny * ny;
      d += nx * k;
      e += ny * k;
    }
    const det = a * c - b * b;
    if (Math.abs(det) > 1e-9 * (a + c) ** 2)
      vp = [(d * c - b * e) / det, (a * e - b * d) / det, 1];
  }
  const checks: PairCheck[] = list.map(([name, p]) => {
    if (!vp) return { name, missPx: 0, bad: false };
    // line through the left mark and the vanishing point (homogeneous)
    const L: V3 = [
      p.left[1] * vp[2] - vp[1],
      vp[0] - p.left[0] * vp[2],
      p.left[0] * vp[1] - p.left[1] * vp[0],
    ];
    const n = Math.hypot(L[0], L[1]) || 1;
    return {
      name,
      missPx: Math.abs(L[0] * p.right[0] + L[1] * p.right[1] + L[2]) / n,
      bad: false,
    };
  });
  const med = checks.map((c) => c.missPx).sort((x, y) => x - y)[
    Math.floor((checks.length - 1) / 2)
  ];
  for (const c of checks) c.bad = c.missPx > Math.max(3, 3 * (med ?? 0));
  return { vp, checks };
}

export type MarksView = {
  rect: { x: number; y: number; w: number; h: number };
  zoom: number;
};

/** The whole picture fitted to about 1600 px, or a named crop, or a rectangle. */
export function marksView(
  st: LiftState,
  crop: unknown,
  zoom?: number,
): MarksView {
  let rect = { x: 0, y: 0, w: st.width, h: st.height };
  let z: number | undefined = zoom;
  if (typeof crop === "string") {
    const c: CropRec | undefined = st.crops?.[crop];
    if (!c) throw new Error(`no crop named "${crop}"`);
    rect = { x: c.rect[0], y: c.rect[1], w: c.rect[2], h: c.rect[3] };
    z ??= c.zoom;
  } else if (Array.isArray(crop) && crop.length === 4) {
    const [x, y, w, h] = crop.map(Number);
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    rect = {
      x: x0,
      y: y0,
      w: Math.max(1, Math.min(st.width - x0, Math.ceil(w))),
      h: Math.max(1, Math.min(st.height - y0, Math.ceil(h))),
    };
  }
  z ??= Math.min(8, 1600 / Math.max(rect.w, rect.h));
  return { rect, zoom: z };
}

/**
 * Draw the marks picture. `B` is the picture's camera when there is one (lifted things are drawn
 * back through it). Returns the pair checks for the reply.
 */
export async function drawMarks(
  picture: string,
  st: LiftState,
  B: Basis | null,
  view: MarksView,
  out: string,
  opts: { only?: string } = {},
): Promise<{
  checks: PairCheck[];
  vp: V3 | null;
  width: number;
  height: number;
}> {
  const { rect, zoom } = view;
  const top = 24;
  const X = (x: number) => (x - rect.x) * zoom;
  const Y = (y: number) => (y - rect.y) * zoom + top;
  const W = Math.round(rect.w * zoom);
  const H = Math.round(rect.h * zoom) + top;
  const s: string[] = [];
  const label = (x: number, y: number, t: string, fill: string, size = 13) =>
    s.push(
      `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-family="sans-serif" font-size="${size}" font-weight="bold" fill="${fill}" stroke="#000" stroke-width="3" paint-order="stroke">${esc(t)}</text>`,
    );
  const line = (a: Px, b: Px, col: string, w: number, dash = "") =>
    s.push(
      `<line x1="${X(a[0]).toFixed(1)}" y1="${Y(a[1]).toFixed(1)}" x2="${X(b[0]).toFixed(1)}" y2="${Y(b[1]).toFixed(1)}" stroke="${col}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`,
    );
  const poly = (pts: Px[], col: string, w: number, dash = "") => {
    if (pts.length < 2) return;
    s.push(
      `<path d="M${pts.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join("L")}" fill="none" stroke="#000" stroke-width="${w + 2}" stroke-opacity="0.6"/>`,
      `<path d="M${pts.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join("L")}" fill="none" stroke="${col}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`,
    );
  };
  const L: LiftStore | undefined = st.lifted;
  // ground grid and axes through the camera
  if (B && L && Object.keys(L.points).length) {
    const P = Object.values(L.points).map((p) => p.at);
    const lo = [0, 1, 2].map((k) => Math.min(...P.map((p) => p[k])));
    const hi = [0, 1, 2].map((k) => Math.max(...P.map((p) => p[k])));
    const span = Math.max(hi[0] * 2, hi[2] - lo[2], hi[1] - lo[1], 1e-3);
    const steps = [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 50];
    const g = steps.find((v) => v >= span / 10) ?? 100;
    const gy = lo[1];
    const xm = Math.ceil((Math.max(hi[0], -lo[0]) * 1.15) / g) * g;
    const z0 = Math.floor((lo[2] - 0.1 * span) / g) * g;
    const z1 = Math.ceil((hi[2] + 0.1 * span) / g) * g;
    const seg3 = (a: V3, b: V3, n = 16): Px[] => {
      const out: Px[] = [];
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const p = projectB(B, [
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t,
          a[2] + (b[2] - a[2]) * t,
        ]);
        if (p) out.push(p);
      }
      return out;
    };
    for (let x = -xm; x <= xm + 1e-9; x += g)
      poly(seg3([x, gy, z0], [x, gy, z1]), "#9aa0a6", 0.8, "4 4");
    for (let z = z0; z <= z1 + 1e-9; z += g)
      poly(seg3([-xm, gy, z], [xm, gy, z]), "#9aa0a6", 0.8, "4 4");
    const len = 0.2 * span;
    const axes: [V3, string, string][] = [
      [[len, 0, 0], "#ff453a", "x (left)"],
      [[0, len, 0], "#30d158", "y (up)"],
      [[0, 0, len], "#0a84ff", "z (front)"],
    ];
    for (const [e, col, name] of axes) {
      const pts = seg3([0, 0, 0], e, 4);
      poly(pts, col, 2.5);
      const end = pts[pts.length - 1];
      if (end) label(X(end[0]) + 4, Y(end[1]) - 4, name, col, 12);
    }
    label(
      6,
      H - 8,
      `ground grid at y = ${Math.round(gy * 100) / 100} m (lowest lifted point), ${g} m squares`,
      "#cfd3d6",
      12,
    );
  }
  // scene groups: each line in its group's colour, drawn on toward its vanishing point; the horizon
  if (st.scene && st.scene.groups.length) {
    const R = sceneClosed(
      st.scene.groups,
      st.scene.right_angle,
      st.width,
      st.height,
    );
    const cols = [
      "#ff9f0a",
      "#64d2ff",
      "#30d158",
      "#bf5af2",
      "#ff375f",
      "#ffd60a",
    ];
    const diag = Math.hypot(st.width, st.height);
    R.groups.forEach((g, gi) => {
      const col = cols[gi % cols.length];
      const off = new Set(g.vp.off);
      const v = g.vp.at;
      for (const ln of g.lines) {
        const c = off.has(ln.name) ? "#ff2a2a" : col;
        line(ln.p, ln.q, c, 1.6);
        // on from the end nearer the vanishing point (or along the line when it is at infinity)
        const d = (a: Px) => (v ? Math.hypot(a[0] - v[0], a[1] - v[1]) : 0);
        const [a, b] = v && d(ln.p) < d(ln.q) ? [ln.q, ln.p] : [ln.p, ln.q];
        let to: Px;
        if (v) {
          const dl = Math.hypot(v[0] - b[0], v[1] - b[1]) || 1;
          const k = Math.min(dl, diag);
          to = [
            b[0] + ((v[0] - b[0]) * k) / dl,
            b[1] + ((v[1] - b[1]) * k) / dl,
          ];
        } else {
          const dl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          to = [
            b[0] + ((b[0] - a[0]) * 0.5 * diag) / dl,
            b[1] + ((b[1] - a[1]) * 0.5 * diag) / dl,
          ];
        }
        line(b, to, c, 0.6, "5 5");
      }
      const m0 = g.lines[0];
      label(
        X((m0.p[0] + m0.q[0]) / 2) + 4,
        Y((m0.p[1] + m0.q[1]) / 2) - 4,
        `${g.name} (${g.is})${g.vp.off.length ? `; red: off` : ""}`,
        col,
        12,
      );
      if (
        v &&
        v[0] > rect.x &&
        v[0] < rect.x + rect.w &&
        v[1] > rect.y &&
        v[1] < rect.y + rect.h
      ) {
        s.push(
          `<circle cx="${X(v[0]).toFixed(1)}" cy="${Y(v[1]).toFixed(1)}" r="8" fill="none" stroke="${col}" stroke-width="2"/>`,
        );
      }
    });
    if (R.horizon) {
      const hl = R.horizon.line;
      if (Math.abs(hl[1]) > 1e-9) {
        const yAt = (x: number) => -(hl[0] * x + hl[2]) / hl[1];
        const x0 = rect.x - rect.w;
        const x1 = rect.x + 2 * rect.w;
        line([x0, yAt(x0)], [x1, yAt(x1)], "#ffffff", 1.2, "12 6");
        const xl = rect.x + 0.02 * rect.w;
        label(
          X(xl),
          Y(yAt(xl)) - 6,
          `horizon (fov ${Math.round(R.fov! * 10) / 10} deg from the scene lines)`,
          "#ffffff",
          12,
        );
      }
    }
  }
  // pairs: twin lines, toward the vanishing point
  const only = opts.only ?? "";
  const pairs = Object.fromEntries(
    Object.entries(L?.pairs ?? {}).filter(([n]) => n.startsWith(only)),
  );
  const { vp, checks } = pairChecks(L?.pairs ?? {}, B);
  const bad = new Set(checks.filter((c) => c.bad).map((c) => c.name));
  for (const [name, p] of Object.entries(pairs)) {
    const col = bad.has(name) ? "#ff2a2a" : "#ffd84a";
    line(p.left, p.right, col, bad.has(name) ? 1.2 : 0.7);
    if (vp) {
      // the direction toward the vanishing point, from the mark nearer to it
      const far =
        Math.abs(vp[2]) > 1e-9 ? ([vp[0] / vp[2], vp[1] / vp[2]] as Px) : null;
      const dir: Px = far
        ? [far[0] - p.right[0], far[1] - p.right[1]]
        : [vp[0], vp[1]];
      const dl = Math.hypot(dir[0], dir[1]) || 1;
      const sep = Math.hypot(p.right[0] - p.left[0], p.right[1] - p.left[1]);
      // the direction from the left mark through the right one: toward or away from the point
      const sgn =
        dir[0] * (p.right[0] - p.left[0]) + dir[1] * (p.right[1] - p.left[1]) >=
        0
          ? 1
          : -1;
      const from = sgn > 0 ? p.right : p.left;
      const k = Math.min(0.6 * sep + 40, far ? dl : Infinity);
      line(
        from,
        [from[0] + (sgn * dir[0] * k) / dl, from[1] + (sgn * dir[1] * k) / dl],
        col,
        0.6,
        "6 4",
      );
    }
  }
  if (vp && Math.abs(vp[2]) > 1e-9) {
    const v: Px = [vp[0] / vp[2], vp[1] / vp[2]];
    if (
      v[0] > rect.x &&
      v[0] < rect.x + rect.w &&
      v[1] > rect.y &&
      v[1] < rect.y + rect.h
    ) {
      s.push(
        `<circle cx="${X(v[0]).toFixed(1)}" cy="${Y(v[1]).toFixed(1)}" r="9" fill="none" stroke="#ffd84a" stroke-width="2"/>`,
      );
      label(X(v[0]) + 11, Y(v[1]), "vanishing point of x", "#ffd84a", 12);
    }
  }
  // lifted lines and points drawn back (left side solid, the twin dashed)
  if (B && L) {
    for (const [name, l] of Object.entries(L.lines)) {
      const left = l.points.map((p) => projectB(B, p)).filter(Boolean) as Px[];
      poly(left, "#36e0ff", 1.6);
      if (l.twin)
        poly(
          l.points
            .map((p) => projectB(B, [-p[0], p[1], p[2]]))
            .filter(Boolean) as Px[],
          "#36e0ff",
          1,
          "5 4",
        );
      const m = left[left.length >> 1];
      if (m) label(X(m[0]) + 4, Y(m[1]) + 14, name, "#36e0ff", 11);
    }
    for (const [name, p] of Object.entries(L.points)) {
      const q = projectB(B, p.at);
      if (!q) continue;
      const x = X(q[0]);
      const y = Y(q[1]);
      if (p.assumed) {
        s.push(
          `<path d="M${x},${y - 6}L${x + 6},${y}L${x},${y + 6}L${x - 6},${y}Z" fill="none" stroke="#000" stroke-width="3.5"/><path d="M${x},${y - 6}L${x + 6},${y}L${x},${y + 6}L${x - 6},${y}Z" fill="none" stroke="#bf5af2" stroke-width="1.8"/>`,
        );
        label(x + 8, y + 16, `${name} (assumed)`, "#bf5af2", 11);
      } else
        s.push(
          `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.5" fill="none" stroke="#36e0ff" stroke-width="1.6"/>`,
        );
      const tw = p.twin ?? null;
      if (tw) {
        const r = projectB(B, tw);
        if (r)
          s.push(
            `<circle cx="${X(r[0]).toFixed(1)}" cy="${Y(r[1]).toFixed(1)}" r="4.5" fill="none" stroke="#36e0ff" stroke-width="1" stroke-dasharray="2 2"/>`,
          );
      }
    }
  }
  // marks: numbered and named; labels placed where they overlap no other label (pushed out on a
  // leader line when every place near the mark is taken)
  const marks = Object.entries(st.points ?? {})
    .map(([name, p], i) => ({ name, p, i }))
    .filter((m) => m.name.startsWith(only));
  const placed: [number, number, number, number][] = [];
  const free = (b: [number, number, number, number]) =>
    placed.every(
      (q) =>
        b[0] + b[2] < q[0] ||
        q[0] + q[2] < b[0] ||
        b[1] + b[3] < q[1] ||
        q[1] + q[3] < b[1],
    );
  for (const { p } of marks) {
    const x = X(p[0]);
    const y = Y(p[1]);
    s.push(
      `<path d="M${x - 5},${y}L${x + 5},${y}M${x},${y - 5}L${x},${y + 5}" stroke="#000" stroke-width="3"/><path d="M${x - 5},${y}L${x + 5},${y}M${x},${y - 5}L${x},${y + 5}" stroke="#ffffff" stroke-width="1.3"/>`,
    );
    placed.push([x - 5, y - 5, 10, 10]);
  }
  for (const { name, p, i } of marks) {
    const x = X(p[0]);
    const y = Y(p[1]);
    const t = `${i + 1} ${name}`;
    const w = 7.4 * t.length;
    const h = 13;
    // places round the mark, nearest first; then rings further out with a leader line
    const cands: [number, number][] = [
      [6, -6],
      [6, 17],
      [-w - 6, -6],
      [-w - 6, 17],
      [-w / 2, -10],
      [-w / 2, 24],
    ];
    for (const r of [28, 44, 64, 90, 120])
      for (let k = 0; k < 12; k++) {
        const a = (k * Math.PI) / 6;
        cands.push([
          r * Math.cos(a) - (Math.cos(a) < 0 ? w : 0),
          r * Math.sin(a) + 4,
        ]);
      }
    let pick = cands[0];
    for (const c of cands) {
      const b: [number, number, number, number] = [
        x + c[0],
        y + c[1] - h + 2,
        w,
        h,
      ];
      if (free(b)) {
        pick = c;
        break;
      }
    }
    const bx: [number, number, number, number] = [
      x + pick[0],
      y + pick[1] - h + 2,
      w,
      h,
    ];
    placed.push(bx);
    if (Math.hypot(pick[0] + w / 2, pick[1]) > 26)
      s.push(
        `<line x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${(bx[0] + (pick[0] < 0 ? w : 0)).toFixed(1)}" y2="${(bx[1] + h / 2).toFixed(1)}" stroke="#ffffff" stroke-opacity="0.7" stroke-width="0.7"/>`,
      );
    label(x + pick[0], y + pick[1], t, "#ffffff", 12);
  }
  s.push(`<rect x="0" y="0" width="${W}" height="${top}" fill="#18181c"/>`);
  label(
    6,
    17,
    `marks: white crosses numbered; twins joined (yellow, red = misses the vanishing point)${B ? "; cyan: lifted lines and points drawn back (dashed: twins), purple diamonds: assumed; axes x red, y green, z blue" : ""}`,
    "#eeeeee",
    13,
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${s.join("")}</svg>`;
  await renderCrop(picture, rect, zoom, { left: 0, top }, svg, out, true);
  return { checks, vp, width: W, height: H };
}

/**
 * The lifted model as a mesh (look CLI JSON form): a small octahedron per lifted point and a thin
 * triangular rod per line segment, each mirrored to the other side. Region per point or line
 * (`marks:<name>`, `marks:<name>.m` for the mirror).
 */
export function liftedMesh(L: LiftStore): {
  positions: number[];
  triangles: number[];
  region: number[];
  regions: { name: string; op: string }[];
  hardEdges: number[];
  landmarks: { name: string; at: V3 }[];
  size: number;
} {
  const positions: number[] = [];
  const triangles: number[] = [];
  const region: number[] = [];
  const regions: { name: string; op: string }[] = [];
  const all: V3[] = [
    ...Object.values(L.points).map((p) => p.at),
    ...Object.values(L.lines).flatMap((l) => l.points),
  ];
  const span = all.length
    ? Math.max(
        ...[0, 1, 2].map(
          (k) =>
            Math.max(...all.map((p) => Math.abs(p[k]))) * (k === 0 ? 2 : 1) ||
            0,
        ),
        1e-3,
      )
    : 1;
  const rm = 0.012 * span;
  const rr = 0.004 * span;
  const reg = (name: string) => {
    regions.push({ name: `marks:${name}`, op: "marks" });
    return regions.length - 1;
  };
  const marker = (c: V3, r: number, g: number) => {
    const o = positions.length / 3;
    const d: V3[] = [
      [r, 0, 0],
      [-r, 0, 0],
      [0, r, 0],
      [0, -r, 0],
      [0, 0, r],
      [0, 0, -r],
    ];
    for (const v of d) positions.push(c[0] + v[0], c[1] + v[1], c[2] + v[2]);
    const f = [
      [0, 2, 4],
      [2, 1, 4],
      [1, 3, 4],
      [3, 0, 4],
      [2, 0, 5],
      [1, 2, 5],
      [3, 1, 5],
      [0, 3, 5],
    ];
    for (const t of f) {
      triangles.push(o + t[0], o + t[1], o + t[2]);
      region.push(g);
    }
  };
  const rod = (a: V3, b: V3, r: number, g: number) => {
    const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = Math.hypot(d[0], d[1], d[2]);
    if (l < 1e-9) return;
    const t: V3 = [d[0] / l, d[1] / l, d[2] / l];
    const any: V3 = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u0: V3 = [
      any[1] * t[2] - any[2] * t[1],
      any[2] * t[0] - any[0] * t[2],
      any[0] * t[1] - any[1] * t[0],
    ];
    const ul = Math.hypot(...u0);
    const u: V3 = [u0[0] / ul, u0[1] / ul, u0[2] / ul];
    const v: V3 = [
      t[1] * u[2] - t[2] * u[1],
      t[2] * u[0] - t[0] * u[2],
      t[0] * u[1] - t[1] * u[0],
    ];
    const o = positions.length / 3;
    for (const end of [a, b])
      for (let k = 0; k < 3; k++) {
        const ang = (k * 2 * Math.PI) / 3;
        const c = Math.cos(ang) * r;
        const s = Math.sin(ang) * r;
        positions.push(
          end[0] + u[0] * c + v[0] * s,
          end[1] + u[1] * c + v[1] * s,
          end[2] + u[2] * c + v[2] * s,
        );
      }
    for (let k = 0; k < 3; k++) {
      const k2 = (k + 1) % 3;
      triangles.push(o + k, o + k2, o + 3 + k2, o + k, o + 3 + k2, o + 3 + k);
      region.push(g, g);
    }
    triangles.push(o, o + 2, o + 1, o + 3, o + 4, o + 5);
    region.push(g, g);
  };
  const mir = (p: V3): V3 => [-p[0], p[1], p[2]];
  const landmarks: { name: string; at: V3 }[] = [];
  for (const [name, p] of Object.entries(L.points)) {
    const g = reg(p.assumed ? `${name}.assumed` : name);
    marker(p.at, p.assumed ? rm * 1.4 : rm, g);
    landmarks.push({ name, at: p.at });
    if (Math.abs(p.at[0]) > 1e-3) marker(mir(p.at), rm, reg(`${name}.m`));
  }
  for (const [name, l] of Object.entries(L.lines)) {
    const g = reg(name);
    for (let i = 0; i + 1 < l.points.length; i++)
      rod(l.points[i], l.points[i + 1], rr, g);
    if (l.closed && l.points.length > 2)
      rod(l.points[l.points.length - 1], l.points[0], rr, g);
    const off = l.points.some((p) => Math.abs(p[0]) > 1e-3);
    if (off) {
      const gm = reg(`${name}.m`);
      for (let i = 0; i + 1 < l.points.length; i++)
        rod(mir(l.points[i]), mir(l.points[i + 1]), rr, gm);
      if (l.closed && l.points.length > 2)
        rod(mir(l.points[l.points.length - 1]), mir(l.points[0]), rr, gm);
    }
  }
  return {
    positions,
    triangles,
    region,
    regions,
    hardEdges: [],
    landmarks,
    size: span,
  };
}

export function writeLiftedMesh(L: LiftStore, file: string): string {
  const m = liftedMesh(L);
  writeFileSync(file, JSON.stringify(m));
  const nP = Object.keys(L.points).length;
  const nL = Object.keys(L.lines).length;
  return `${nP} points and ${nL} lines as markers and rods (mirrored), ${m.triangles.length / 3} triangles, size ${Math.round(m.size * 100) / 100} m`;
}
