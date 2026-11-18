// How calm a hair mesh is: its sharp tips and its plane size. A sharp tip is a corner of the
// closed surface whose corner angles add up to little (a cone's point); one that is not a stated
// clump tip is a spike (a saw tooth on the hairline, the beard's edge or the moustache). The plane
// size is the area-weighted median of sqrt(area) over the flat planes of the outside (adjacent
// faces within PLANE_DEG of each other form one plane).
import { type V3, sub, cross, dot, norm, len, dist } from "./vec.ts";

/** Corner angles adding up to less than this, degrees: a sharp tip. */
export const SHARP_DEG = 150;
/** A sharp tip within this of a stated clump tip is that tip, metres. */
export const TIP_NEAR = 0.012;
/** Faces this close in direction, degrees, belong to one plane. */
export const PLANE_DEG = 3;

export interface HairEdges {
  /** Sharp tips that are not stated clump tips. */
  spikes: V3[];
  /** All sharp tips. */
  sharp: V3[];
  /** Plane size, metres. */
  plane: number;
}

/**
 * Sharp tips and plane size of a closed hair mesh. `cut[t]` = 1 marks faces cut against the body
 * (they count for the corner angles, not for the planes); `tips` are the stated clump tips.
 */
export function hairEdges(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  cut: Uint8Array,
  tips: V3[],
): HairEdges {
  // weld by position (a solid's data may repeat a corner along a face-id seam)
  const key = new Map<string, number>();
  const nv = P.length / 3;
  const weld = new Int32Array(nv);
  const pos: V3[] = [];
  for (let v = 0; v < nv; v++) {
    const p: V3 = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
    const k = p.map((x) => Math.round(x * 1e6)).join(",");
    let w = key.get(k);
    if (w === undefined) {
      w = pos.length;
      key.set(k, w);
      pos.push(p);
    }
    weld[v] = w;
  }
  const nt = T.length / 3;
  const angle = new Float64Array(pos.length);
  const area = new Float64Array(nt);
  const nrm: V3[] = [];
  for (let t = 0; t < nt; t++) {
    const ids = [weld[T[t * 3]], weld[T[t * 3 + 1]], weld[T[t * 3 + 2]]];
    const [a, b, c] = ids.map((i) => pos[i]);
    const n = cross(sub(b, a), sub(c, a));
    area[t] = len(n) / 2;
    nrm.push(area[t] > 0 ? norm(n) : [0, 0, 0]);
    if (ids[0] === ids[1] || ids[1] === ids[2] || ids[0] === ids[2]) continue;
    for (let k = 0; k < 3; k++) {
      const o = pos[ids[k]],
        p = pos[ids[(k + 1) % 3]],
        q = pos[ids[(k + 2) % 3]];
      const u = sub(p, o),
        w = sub(q, o);
      const lu = len(u),
        lw = len(w);
      if (lu < 1e-12 || lw < 1e-12) continue;
      angle[ids[k]] += Math.acos(
        Math.max(-1, Math.min(1, dot(u, w) / (lu * lw))),
      );
    }
  }
  const sharp: V3[] = [];
  const lim = (SHARP_DEG * Math.PI) / 180;
  for (let v = 0; v < pos.length; v++)
    if (angle[v] > 0 && angle[v] < lim) sharp.push(pos[v]);
  // teeth on the line where the hair meets the skin (the edge of the faces cut against the body)
  for (const p of contactTeeth(pos, weld, T, cut, nrm))
    if (!sharp.some((q) => dist(p, q) < TOOTH_SPAN)) sharp.push(p);
  const spikes = sharp.filter((p) => !tips.some((q) => dist(p, q) < TIP_NEAR));
  // planes: union adjacent outside faces whose directions agree
  const parent = Int32Array.from({ length: nt }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const edges = new Map<string, number>();
  const cosLim = Math.cos((PLANE_DEG * Math.PI) / 180);
  for (let t = 0; t < nt; t++) {
    if (cut[t]) continue;
    for (let k = 0; k < 3; k++) {
      const a = weld[T[t * 3 + k]],
        b = weld[T[t * 3 + ((k + 1) % 3)]];
      const e = a < b ? `${a},${b}` : `${b},${a}`;
      const o = edges.get(e);
      if (o === undefined) edges.set(e, t);
      else if (dot(nrm[o], nrm[t]) > cosLim) parent[find(o)] = find(t);
    }
  }
  const sum = new Map<number, number>();
  for (let t = 0; t < nt; t++)
    if (!cut[t]) sum.set(find(t), (sum.get(find(t)) ?? 0) + area[t]);
  const planes = [...sum.values()].sort((x, y) => x - y);
  const total = planes.reduce((s, x) => s + x, 0);
  let acc = 0,
    plane = 0;
  for (const a of planes) {
    acc += a;
    if (acc >= total / 2) {
      plane = Math.sqrt(a);
      break;
    }
  }
  return { spikes, sharp, plane };
}

/** Teeth: the contact line's corners sharper than this, degrees, measured over TOOTH_SPAN. */
export const TOOTH_DEG = 110;
/** A contact corner where the hair stands less than this off the skin, metres, is paint-thin. */
export const TOOTH_THIN = 0.0015;
/** Arc length each side of a corner the angle is measured over, metres (a tooth's scale). */
export const TOOTH_SPAN = 0.005;

/**
 * The corners of the contact line (hair outside against the faces cut by the body) that point
 * out of the hair with an angle under TOOTH_DEG over TOOTH_SPAN each side: saw teeth lying on
 * the skin. Small jags of the body's own mesh are below the span and do not count.
 */
function contactTeeth(
  pos: V3[],
  weld: Int32Array,
  T: ArrayLike<number>,
  cut: Uint8Array,
  nrm: V3[],
): V3[] {
  const nt = T.length / 3;
  const owner = new Map<string, number>();
  const link = new Map<number, number[]>();
  const side = new Map<number, V3>();
  const cutNormal = new Map<number, V3>();
  for (let t = 0; t < nt; t++)
    for (let k = 0; k < 3; k++) {
      const a = weld[T[t * 3 + k]],
        b = weld[T[t * 3 + ((k + 1) % 3)]];
      const e = a < b ? `${a},${b}` : `${b},${a}`;
      const o = owner.get(e);
      if (o === undefined) {
        owner.set(e, t);
        continue;
      }
      if (cut[o] === cut[t]) continue;
      const hairT = cut[t] ? o : t;
      const cutT = cut[t] ? t : o;
      for (const x of [a, b]) {
        const m = cutNormal.get(x) ?? [0, 0, 0];
        cutNormal.set(x, add3(m, nrm[cutT]));
      }
      for (const [x, y] of [
        [a, b],
        [b, a],
      ]) {
        const l = link.get(x) ?? [];
        l.push(y);
        link.set(x, l);
      }
      // the hair side: from the edge toward the hair face's centre
      const c: V3 = [0, 1, 2].map(
        (i) =>
          (pos[weld[T[hairT * 3]]][i] +
            pos[weld[T[hairT * 3 + 1]]][i] +
            pos[weld[T[hairT * 3 + 2]]][i]) /
          3,
      ) as V3;
      for (const x of [a, b]) {
        const s = side.get(x) ?? [0, 0, 0];
        side.set(x, [
          s[0] + c[0] - pos[x][0],
          s[1] + c[1] - pos[x][1],
          s[2] + c[2] - pos[x][2],
        ]);
      }
    }
  // walk the loops
  const seen = new Set<number>();
  const teeth: V3[] = [];
  for (const start of link.keys()) {
    if (seen.has(start)) continue;
    const loop: number[] = [start];
    seen.add(start);
    let prev = -1,
      cur = start;
    for (;;) {
      const next = (link.get(cur) ?? []).find(
        (x) => x !== prev && !seen.has(x),
      );
      if (next === undefined) break;
      loop.push(next);
      seen.add(next);
      prev = cur;
      cur = next;
    }
    const n = loop.length;
    if (n < 6) continue;
    const closed = (link.get(cur) ?? []).includes(start);
    // arc-length positions
    const s = [0];
    for (let i = 1; i < n; i++)
      s.push(s[i - 1] + dist(pos[loop[i]], pos[loop[i - 1]]));
    const total =
      s[n - 1] + (closed ? dist(pos[loop[n - 1]], pos[loop[0]]) : 0);
    const at = (x: number): V3 => {
      if (closed) x = ((x % total) + total) % total;
      else x = Math.max(0, Math.min(s[n - 1], x));
      let i = 1;
      while (i < n && s[i] < x) i++;
      const a = pos[loop[(i - 1) % n]],
        b = i < n ? pos[loop[i]] : pos[loop[0]];
      const sb = i < n ? s[i] : total;
      const f = (x - s[i - 1]) / (sb - s[i - 1] || 1);
      return [
        a[0] + (b[0] - a[0]) * f,
        a[1] + (b[1] - a[1]) * f,
        a[2] + (b[2] - a[2]) * f,
      ];
    };
    if (total < 4 * TOOTH_SPAN) continue;
    const ang = loop.map((v, i) => {
      if (!closed && (s[i] < TOOTH_SPAN || s[i] > s[n - 1] - TOOTH_SPAN))
        return 180;
      const p = pos[v];
      const a = sub(at(s[i] - TOOTH_SPAN), p),
        b = sub(at(s[i] + TOOTH_SPAN), p);
      const la = len(a),
        lb = len(b);
      if (la < 1e-9 || lb < 1e-9) return 180;
      const deg =
        (Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (la * lb)))) * 180) /
        Math.PI;
      // a tooth points out of the hair: the hair lies inside the corner
      const m = add3(a, b);
      return dot(m, side.get(v) ?? [0, 0, 0]) > 0 ? deg : 180;
    });
    // one tooth per local minimum under the limit
    let lastAt = -Infinity;
    for (let i = 0; i < n; i++) {
      if (ang[i] >= TOOTH_DEG) continue;
      const l = ang[(i - 1 + n) % n],
        r = ang[(i + 1) % n];
      if (ang[i] > l || ang[i] > r) continue;
      if (s[i] - lastAt < TOOTH_SPAN) continue;
      // a corner of a feathered edge (paint-thin hair) reads as paint, not as a tooth
      if (heightNear(pos, cutNormal.get(loop[i]), pos[loop[i]]) < TOOTH_THIN)
        continue;
      lastAt = s[i];
      teeth.push(pos[loop[i]]);
    }
  }
  return teeth;
}

const add3 = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** How far the hair stands off the skin plane (the cut faces' plane) within TOOTH_SPAN of p. */
function heightNear(pos: V3[], n: V3 | undefined, p: V3): number {
  if (!n || len(n) < 1e-9) return Infinity;
  const m = norm(n);
  let h = 0;
  for (const q of pos) {
    const d = sub(q, p);
    if (len(d) > TOOTH_SPAN) continue;
    // the cut faces face the body: the hair lies against their direction
    h = Math.max(h, -dot(d, m));
  }
  return h;
}
