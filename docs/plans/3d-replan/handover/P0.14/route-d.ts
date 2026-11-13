// P0.14 route D, step 1: fit a pinhole camera to the picture from named point pairs, and draw the
// form's crease lines over the picture crop through that camera. Not product code.
// Point pairs: picture pixels come from a private file (P014_PAIRS, lines `name x y`), the matching
// form points are named here (metres, from the measured sections).
// Run: node docs/plans/3d-replan/handover/P0.14/route-d.ts <privateDir>

import fs from "node:fs";
import path from "node:path";
import { sectionKeys, world, pictures, SLICE } from "./common.ts";
import type { V3 } from "./common.ts";

/** Form points that can be named on the picture. Port (+X) is the near side in the picture. */
export function formPoint(name: string): V3 {
  const k = (s: number, side: 1 | -1, key: string) => world(s, sectionKeys(s, side).find((q) => q.name === key)!.p);
  const table: Record<string, () => V3> = {
    tip: () => world(0.2, [0, 0]),
    canopyFront: () => k(9.6, 1, "spine"),
    nearChine4: () => k(4, 1, "chine"),
    nearChine8: () => k(8, 1, "chine"),
    farChine4: () => k(4, -1, "chine"),
    farChine8: () => k(8, -1, "chine"),
    wingRootFront: () => k(7.6, 1, "wingLE"),
  };
  if (!table[name]) throw new Error(`no form point named ${name}`);
  return table[name]();
}

export type Cam = { c: V3; yaw: number; pitch: number; roll: number; f: number; cx: number; cy: number };

/** Project a world point to picture pixels (x right, y down). */
export function project(cam: Cam, p: V3): [number, number] {
  const R = rot(cam.yaw, cam.pitch, cam.roll);
  const d = [p[0] - cam.c[0], p[1] - cam.c[1], p[2] - cam.c[2]];
  const x = R[0] * d[0] + R[1] * d[1] + R[2] * d[2];
  const y = R[3] * d[0] + R[4] * d[1] + R[5] * d[2];
  const z = R[6] * d[0] + R[7] * d[1] + R[8] * d[2]; // forward
  return [cam.cx + (cam.f * x) / z, cam.cy - (cam.f * y) / z];
}

/** Rows: right, up, forward. Forward from yaw (about Y, from -Z towards +X) and pitch (down positive). */
function rot(yaw: number, pitch: number, roll: number): number[] {
  const fw = [Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
  let r = [-fw[2], 0, fw[0]]; // forward x up
  const rl = Math.hypot(r[0], r[2]);
  r = r.map((v) => v / rl);
  let u = [r[1] * fw[2] - r[2] * fw[1], r[2] * fw[0] - r[0] * fw[2], r[0] * fw[1] - r[1] * fw[0]];
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const r2 = r.map((v, i) => cr * v + sr * u[i]);
  u = u.map((v, i) => -sr * r[i] + cr * v);
  return [...r2, ...u, ...fw];
}

/** Gauss-Newton with a numeric Jacobian and damping; 7 unknowns: position, yaw, pitch, roll, focal. */
export function fitCamera(pairs: { name: string; px: [number, number] }[], start: Cam) {
  const pts = pairs.map((p) => formPoint(p.name));
  const pack = (c: Cam) => [c.c[0], c.c[1], c.c[2], c.yaw, c.pitch, c.roll, c.f];
  const unpack = (v: number[]): Cam => ({ c: [v[0], v[1], v[2]], yaw: v[3], pitch: v[4], roll: v[5], f: v[6], cx: start.cx, cy: start.cy });
  const resid = (v: number[]) => {
    const cam = unpack(v);
    return pairs.flatMap((p, i) => { const q = project(cam, pts[i]); return [q[0] - p.px[0], q[1] - p.px[1]]; });
  };
  let v = pack(start);
  let lam = 1e-2;
  let e = resid(v);
  let cost = e.reduce((s, x) => s + x * x, 0);
  for (let it = 0; it < 200; it++) {
    const J: number[][] = [];
    for (let j = 0; j < v.length; j++) {
      const h = j === 6 ? 1 : j >= 3 ? 1e-5 : 1e-4;
      const w = v.slice(); w[j] += h;
      const ej = resid(w);
      J.push(ej.map((x, i) => (x - e[i]) / h));
    }
    const n = v.length;
    const A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => J[i].reduce((s, x, k) => s + x * J[j][k], 0)));
    const g = Array.from({ length: n }, (_, i) => J[i].reduce((s, x, k) => s + x * e[k], 0));
    for (let i = 0; i < n; i++) A[i][i] *= 1 + lam;
    const step = solve(A, g.map((x) => -x));
    const nv = v.map((x, i) => x + step[i]);
    const ne = resid(nv);
    const nc = ne.reduce((s, x) => s + x * x, 0);
    if (nc < cost) { v = nv; e = ne; cost = nc; lam /= 3; } else lam *= 4;
    if (lam > 1e8) break;
  }
  const cam = unpack(v);
  const per = pairs.map((p, i) => ({ name: p.name, px: Math.hypot(e[i * 2], e[i * 2 + 1]) }));
  return { cam, per, rms: Math.sqrt(cost / pairs.length) };
}

function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = 0; r < n; r++) if (r !== i) { const f = M[r][i] / M[i][i]; for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/** Crease and outline rows of the form, as polylines in metres. */
function formLines(): { name: string; pts: V3[] }[] {
  const rows: [string, 1 | -1][] = [["spine", 1], ["chine", 1], ["chine", -1], ["lowChine", 1], ["lowChine", -1], ["keel", 1], ["wingLE", 1], ["wingRidge", 1]];
  return rows.map(([key, side]) => {
    const pts: V3[] = [];
    for (let s = 0.2; s <= SLICE + 1e-9; s += 0.2) pts.push(world(s, sectionKeys(s, side).find((q) => q.name === key)!.p));
    return { name: `${key}${side > 0 ? ".near" : ".far"}`, pts };
  });
}

if (process.argv[1]?.endsWith("route-d.ts")) {
  const [privateDir] = process.argv.slice(2);
  const pics = pictures();
  const pairs = fs.readFileSync(process.env.P014_PAIRS!, "utf8").split(/\r?\n/).filter((l) => l.trim()).map((l) => {
    const [name, x, y] = l.trim().split(/\s+/);
    return { name, px: [Number(x), Number(y)] as [number, number] };
  });
  const sharp = (await import("sharp")).default;
  const meta = await sharp(pics.target).metadata();
  // start: camera at azimuth 40, elevation 45, 16 m from the slice centre, 36 degrees across
  const az = (40 * Math.PI) / 180, el = (45 * Math.PI) / 180, D = 16;
  const centre: V3 = [0, 0, SLICE / 2];
  const start: Cam = {
    c: [centre[0] + D * Math.sin(az) * Math.cos(el), centre[1] + D * Math.sin(el), centre[2] + D * Math.cos(az) * Math.cos(el)],
    yaw: -az, pitch: el, roll: 0,
    f: meta.width! / 2 / Math.tan((18 * Math.PI) / 180), cx: meta.width! / 2, cy: meta.height! / 2,
  };
  const t0 = performance.now();
  const fit = fitCamera(pairs, start);
  const ms = performance.now() - t0;
  const fov = (2 * Math.atan(meta.width! / 2 / fit.cam.f) * 180) / Math.PI;
  console.log(`camera fit from ${pairs.length} pairs in ${ms.toFixed(0)} ms: rms ${fit.rms.toFixed(1)} px; position ${fit.cam.c.map((x) => x.toFixed(2)).join(", ")} m; horizontal field of view ${fov.toFixed(1)} deg`);
  for (const p of fit.per) console.log(`  ${p.name}: ${p.px.toFixed(1)} px`);
  // overlay: form crease lines (red), picture points (green), fitted points (yellow), on the full picture
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${meta.width}" height="${meta.height}">`;
  for (const l of formLines()) {
    const d = l.pts.map((p, i) => { const q = project(fit.cam, p); return `${i ? "L" : "M"}${q[0].toFixed(1)},${q[1].toFixed(1)}`; }).join("");
    svg += `<path d="${d}" fill="none" stroke="#ff3030" stroke-width="2"/>`;
  }
  for (const p of pairs) {
    const q = project(fit.cam, formPoint(p.name));
    svg += `<circle cx="${p.px[0]}" cy="${p.px[1]}" r="6" fill="none" stroke="#30ff30" stroke-width="2"/><circle cx="${q[0]}" cy="${q[1]}" r="3" fill="#ffff00"/>`;
  }
  svg += "</svg>";
  fs.mkdirSync(privateDir, { recursive: true });
  const out = path.join(privateDir, "route-d-camera-overlay.png");
  await sharp(pics.target).composite([{ input: Buffer.from(svg) }]).png().toFile(out);
  console.log(out);
}
