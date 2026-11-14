// Walls: flat faces that face along the craft's length (within 45 degrees of +z or -z) and stand
// nearly square to the surface round them (a flat end of one body showing behind another, a step
// nobody stated). Triangles are grouped into flat patches
// (neighbours within a few degrees); a patch whose border neighbours turn away from it by more
// than `square` degrees on most of its border, taller than `size` across the surface round it, and
// not in a region stated as a step, is named with its place, its height and the bodies it lies
// between (the bodies of the patches round it).
// Axes: metres, Y up, the craft faces +Z, its left is +X.
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";

export interface Wall {
  /** Centre of the wall, metres. */
  at: Vec3;
  /** Height across the surface round it, and its width, metres. */
  height: number;
  width: number;
  /** The wall's own body and the bodies round it. */
  body: string;
  between: string[];
  /** Region of the wall (its body's end, a band). */
  region: string;
  /** Mean turn to the surface round it, degrees. */
  turn: number;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function findWalls(
  m: RegionMesh,
  opts: { size?: number; square?: number; flat?: number } = {},
): Wall[] {
  const size = opts.size ?? 0.2;
  const square = opts.square ?? 65;
  const flatCos = Math.cos(((opts.flat ?? 6) * Math.PI) / 180);
  const P = m.positions;
  const T = m.triangles;
  const nT = T.length / 3;
  const N = new Float64Array(nT * 3);
  const A = new Float64Array(nT);
  for (let t = 0; t < nT; t++) {
    const [a, b, c] = [T[t * 3] * 3, T[t * 3 + 1] * 3, T[t * 3 + 2] * 3];
    const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
    const v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]);
    A[t] = l / 2;
    for (let q = 0; q < 3; q++) N[t * 3 + q] = l > 0 ? n[q] / l : 0;
  }
  // edges to their two triangles
  const nV = P.length / 3;
  const edge = new Map<number, number[]>();
  for (let t = 0; t < nT; t++)
    for (let k = 0; k < 3; k++) {
      const a = T[t * 3 + k];
      const b = T[t * 3 + ((k + 1) % 3)];
      const key = a < b ? a * nV + b : b * nV + a;
      const l = edge.get(key);
      if (l) l.push(t);
      else edge.set(key, [t]);
    }
  const nb: number[][] = Array.from({ length: nT }, () => []);
  for (const l of edge.values())
    if (l.length === 2) {
      nb[l[0]].push(l[1]);
      nb[l[1]].push(l[0]);
    }
  const dotN = (s: number, t: number) =>
    N[s * 3] * N[t * 3] +
    N[s * 3 + 1] * N[t * 3 + 1] +
    N[s * 3 + 2] * N[t * 3 + 2];
  // flat patches by flood (against the seed triangle's normal, so a patch never bends round)
  const patch = new Int32Array(nT).fill(-1);
  const patches: number[][] = [];
  for (let s = 0; s < nT; s++) {
    if (patch[s] >= 0 || A[s] === 0) continue;
    const id = patches.length;
    const list = [s];
    patch[s] = id;
    for (let i = 0; i < list.length; i++)
      for (const t of nb[list[i]])
        if (patch[t] < 0 && A[t] > 0 && dotN(s, t) >= flatCos) {
          patch[t] = id;
          list.push(t);
        }
    patches.push(list);
  }
  const opOf = (t: number) => {
    const r = m.regions[m.region[t]];
    return r?.op ?? r?.name.split(":")[0] ?? "";
  };
  const out: Wall[] = [];
  for (const list of patches) {
    const area = list.reduce((a, t) => a + A[t], 0);
    if (area < size * size * 0.25) continue;
    const n: Vec3 = [0, 0, 0];
    for (const t of list)
      for (let q = 0; q < 3; q++) n[q] += N[t * 3 + q] * A[t];
    const nl = Math.hypot(...n) || 1;
    for (let q = 0; q < 3; q++) n[q] /= nl;
    // a wall faces along the craft's length (an end or a step across it); a face that turns
    // sideways or up between two others is a tread or a flank, not a wall
    if (Math.abs(n[2]) < 0.7) continue;
    // the border: neighbours in other patches, weighted by the shared edge's length
    let turnSum = 0;
    let wSum = 0;
    let squareW = 0;
    const around = new Set<string>();
    const sideDir: Vec3 = [0, 0, 0];
    for (const t of list)
      for (const o of nb[t]) {
        if (patch[o] === patch[t]) continue;
        const d = Math.max(
          -1,
          Math.min(
            1,
            n[0] * N[o * 3] + n[1] * N[o * 3 + 1] + n[2] * N[o * 3 + 2],
          ),
        );
        const turn = (Math.acos(d) * 180) / Math.PI;
        turnSum += turn * A[o];
        wSum += A[o];
        if (turn >= square) squareW += A[o];
        around.add(opOf(o));
        for (let q = 0; q < 3; q++) sideDir[q] += N[o * 3 + q] * A[o];
      }
    if (!wSum || squareW < 0.7 * wSum) continue;
    // height: the patch's extent along the surface round it (its normal taken out of the patch plane)
    // up: the world's Y in the wall's plane (a wall faces along z, so Y lies nearly in it)
    void sideDir;
    const dn = n[1];
    const up: Vec3 = [-dn * n[0], 1 - dn * n[1], -dn * n[2]];
    const ul = Math.hypot(...up);
    if (ul < 1e-9) continue;
    for (let q = 0; q < 3; q++) up[q] /= ul;
    const across: Vec3 = [
      n[1] * up[2] - n[2] * up[1],
      n[2] * up[0] - n[0] * up[2],
      n[0] * up[1] - n[1] * up[0],
    ];
    let h0 = Infinity;
    let h1 = -Infinity;
    let w0 = Infinity;
    let w1 = -Infinity;
    const c: Vec3 = [0, 0, 0];
    let cn = 0;
    for (const t of list)
      for (let k = 0; k < 3; k++) {
        const v = T[t * 3 + k] * 3;
        const p = [P[v], P[v + 1], P[v + 2]];
        const h = p[0] * up[0] + p[1] * up[1] + p[2] * up[2];
        const w = p[0] * across[0] + p[1] * across[1] + p[2] * across[2];
        h0 = Math.min(h0, h);
        h1 = Math.max(h1, h);
        w0 = Math.min(w0, w);
        w1 = Math.max(w1, w);
        for (let q = 0; q < 3; q++) c[q] += p[q];
        cn++;
      }
    // height: the largest extent along `up` within one slice across (a long sloping strip is
    // not a tall wall; a flat end is tall in every slice)
    const slice = size / 2;
    const bins = new Map<number, [number, number]>();
    for (const t of list)
      for (let k = 0; k < 3; k++) {
        const v = T[t * 3 + k] * 3;
        const h = P[v] * up[0] + P[v + 1] * up[1] + P[v + 2] * up[2];
        const w =
          P[v] * across[0] + P[v + 1] * across[1] + P[v + 2] * across[2];
        const key = Math.floor(w / slice);
        const b = bins.get(key) ?? [Infinity, -Infinity];
        bins.set(key, [Math.min(b[0], h), Math.max(b[1], h)]);
      }
    let height = 0;
    for (const [a, b] of bins.values()) height = Math.max(height, b - a);
    void h0;
    void h1;
    if (height < size) continue;
    const region = m.regions[m.region[list[0]]]?.name ?? "";
    if (/step/.test(region)) continue;
    const body = opOf(list[0]);
    around.delete(body);
    out.push({
      at: c.map((v) => r3(v / cn)) as Vec3,
      height: r3(height),
      width: r3(w1 - w0),
      body,
      between: [...around].filter(Boolean),
      region,
      turn: Math.round(turnSum / wSum),
    });
  }
  return out.sort((a, b) => b.height * b.width - a.height * a.width);
}

/** Reply lines for the walls found (at most `most`). */
export function wallWords(walls: Wall[], size: number, most = 4): string[] {
  if (!walls.length)
    return [
      `walls: no flat face taller than ${size} m stands square to the surface round it`,
    ];
  return [
    `warning: ${walls.length} wall(s): flat faces taller than ${size} m nearly square to the surface round them, not stated as steps`,
    ...walls
      .slice(0, most)
      .map(
        (w) =>
          `  wall ${w.height} m high, ${w.width} m wide at [${w.at.join(", ")}], ${w.region} (of ${w.body}${w.between.length ? `, between ${w.body} and ${w.between.join(", ")}` : ""}), turning ${w.turn} deg from the surface round it`,
      ),
  ];
}
