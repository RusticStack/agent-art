// P7.13b proof helpers (development time): simple meshes for sheets (spheres, capsules, rods).
import type { Item, V3 } from "../P7.6/render.ts";

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** A capsule (or a sphere when b is absent) as a lat-long mesh. */
export function capsuleItem(
  a: V3,
  b: V3 | undefined,
  r: number,
  colour: V3,
  wire = true,
  seg = 12,
): Item {
  const ax = b ? norm(sub(b, a)) : ([0, 1, 0] as V3);
  const t0: V3 = Math.abs(ax[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = norm(cross(ax, t0));
  const v = cross(ax, u);
  const P: number[] = [];
  const T: number[] = [];
  const rings = seg;
  for (let i = 0; i <= rings; i++) {
    const th = (Math.PI * i) / rings - Math.PI / 2; // -90 (at a) .. 90 (at b)
    const c = th < 0 || !b ? a : b;
    for (let k = 0; k < seg; k++) {
      const ph = (2 * Math.PI * k) / seg;
      const p = add(
        c,
        add(
          scl(ax, r * Math.sin(th)),
          add(
            scl(u, r * Math.cos(th) * Math.cos(ph)),
            scl(v, r * Math.cos(th) * Math.sin(ph)),
          ),
        ),
      );
      P.push(...p);
    }
  }
  for (let i = 0; i < rings; i++)
    for (let k = 0; k < seg; k++) {
      const a0 = i * seg + k,
        a1 = i * seg + ((k + 1) % seg),
        b0 = a0 + seg,
        b1 = a1 + seg;
      T.push(a0, b0, a1, a1, b0, b1);
    }
  return { P, T, colour, wire };
}

/** A rod from a to b (a thin box) for a bone. */
export function rodItem(a: V3, b: V3, r: number, colour: V3): Item {
  return capsuleItem(a, b, r, colour, false, 6);
}
