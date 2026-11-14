// A turned body's stations read where a picture shows them: on the body's near surface. A
// section edge (a step, a shoulder, a ring) seen in a picture lies on the round surface facing
// the camera, not on the axis plane; through a perspective camera the two differ by many pixels
// (the near surface stands up to a radius closer to the camera). A station stated
//   { at: { point: [px, py], view, on: "near" }, d }       (per station), or
//   stations: { on: "near", view, list: [{ at: [px, py], d }, ...] }  (all of them)
// is carried along its pixel's ray to the round surface of its own radius about the axis (the
// nearer crossing), and the place along the axis there is its `at`. Stations at one picture
// point (a step) share one place: the larger radius's (the edge the picture shows). A ray that
// passes outside the surface (a point read just past the outline) takes the place where the ray
// comes nearest the axis. The reply gives the picture point, the place on the axis, and where
// the same point would have landed read on the axis plane.

import type { Vec3 } from "../backends/cad.ts";
import { KernelError } from "../kernel/exact/errors.ts";
import type { V2 } from "../kernel/exact/section.ts";

type Params = Record<string, unknown>;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const addk = (a: Vec3, b: Vec3, k: number): Vec3 => [
  a[0] + b[0] * k,
  a[1] + b[1] * k,
  a[2] + b[2] * k,
];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const isPx = (v: unknown): v is V2 =>
  Array.isArray(v) &&
  v.length === 2 &&
  v.every((x) => typeof x === "number" && Number.isFinite(x));

/** What the pass needs from picture-points (kept apart to avoid a cycle). */
export interface NearEnv {
  /** The ray of a pixel on the picture a spec names: origin and direction. */
  ray(spec: Params, px: V2): { o: Vec3; d: Vec3 };
  /** A picture point or span resolved as everywhere else (world point, or metres). */
  world(spec: Params): Vec3;
  span(spec: Params): number;
  isPoint(v: unknown): boolean;
  isSpan(v: unknown): boolean;
  /** A body point in the spec's picture, pixels. */
  pixel(spec: Params, X: Vec3): V2 | null;
}

/**
 * Where a ray meets the round surface of radius R about the axis (A, u): the nearer crossing,
 * else the ray's nearest approach to the axis. `s` is metres along the axis from A.
 */
export function nearOnRound(
  o: Vec3,
  d0: Vec3,
  A: Vec3,
  u: Vec3,
  R: number,
): { s: number; X: Vec3; met: boolean } {
  const d = unit(d0);
  // the ray's part square to the axis: |w + t e|^2 = R^2
  const w0 = sub(o, A);
  const w = addk(w0, u, -dot(w0, u));
  const e = addk(d, u, -dot(d, u));
  const a = dot(e, e);
  const b = 2 * dot(w, e);
  const c = dot(w, w) - R * R;
  const disc = b * b - 4 * a * c;
  let t: number;
  let met = false;
  if (a > 1e-12 && disc >= 0) {
    const r = Math.sqrt(disc);
    const t1 = (-b - r) / (2 * a);
    const t2 = (-b + r) / (2 * a);
    t = t1 > 0 ? t1 : t2;
    met = t > 0;
  } else t = a > 1e-12 ? -b / (2 * a) : 0;
  if (!met) t = a > 1e-12 ? Math.max(0, -b / (2 * a)) : 0;
  const X = addk(o, d, t);
  return { s: dot(sub(X, A), u), X, met };
}

/** Turned params with near-surface stations turned into places along the axis (metres). */
export function nearStations(
  env: NearEnv,
  p: Params,
  where: string,
  notes: string[],
): Params {
  const raw = p.stations;
  const shared =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Params)
      : null;
  const list = shared
    ? (shared.list as unknown[] | undefined)
    : Array.isArray(raw)
      ? raw
      : null;
  if (shared && !Array.isArray(list))
    throw new KernelError(
      "point.station",
      `${where}: stations as an object take list: [{ at, d }, ...] beside on and view.`,
      "",
      'give stations: { on: "near", view: "<picture>", list: [{ at: [px, py], d: <m or span> }, ...] }',
    );
  if (!list) return p;
  // each station's place as a picture point spec (shared on and view filled in)
  const specOf = (at: unknown): Params | null => {
    if (shared && isPx(at))
      return {
        point: at,
        ...(shared.view !== undefined ? { view: shared.view } : {}),
        ...(shared.picture !== undefined ? { picture: shared.picture } : {}),
        on: shared.on ?? "centre",
      };
    if (at && typeof at === "object" && !Array.isArray(at)) {
      const o = at as Params;
      if (isPx(o.point)) {
        const q: Params = { ...o };
        if (q.view === undefined && shared?.view !== undefined)
          q.view = shared.view;
        if (q.on === undefined) q.on = shared?.on ?? "centre";
        return q;
      }
    }
    return null;
  };
  const specs = list.map((s) => specOf((s as Params | null)?.at));
  const near = specs.map((s) => s?.on === "near");
  // without near stations: only the shared view and on carried into each station
  const stations = list.map((s, i) => {
    const sp = specs[i];
    return sp && !near[i] ? { ...(s as Params), at: sp } : s;
  });
  if (!near.some(Boolean))
    return { ...p, stations: stations as unknown as Params[] };
  // the axis in metres
  const ax = p.axis;
  if (!Array.isArray(ax) || ax.length !== 2)
    throw new KernelError(
      "point.station",
      `${where}: near-surface stations need the axis (two points).`,
      "",
      "give axis: [A, B] (metres or picture points)",
    );
  const pt = (v: unknown): Vec3 =>
    env.isPoint(v) ? env.world(v as Params) : (v as Vec3);
  const A = pt(ax[0]);
  const B = pt(ax[1]);
  const u = unit(sub(B, A));
  // each station's radius
  const radius = list.map((s0, i) => {
    const s = (s0 ?? {}) as Params;
    const val = (v: unknown) =>
      env.isSpan(v) ? env.span(v as Params) : (v as number);
    const r =
      s.r !== undefined
        ? val(s.r)
        : s.d !== undefined
          ? val(s.d) / 2
          : Number.NaN;
    if (near[i] && !(r > 0))
      throw new KernelError(
        "point.station",
        `${where}: station ${i} is read on the near surface and needs its size (d or r) to find that surface.`,
        "",
        "give d (metres or a picture span) beside at",
      );
    return r;
  });
  const out = [...stations] as Params[];
  const lines: string[] = [];
  let k = 0;
  while (k < list.length) {
    if (!near[k]) {
      k++;
      continue;
    }
    // a step: the stations that follow at the same picture point share one place
    const sp = specs[k]!;
    const px = sp.point as V2;
    let j = k;
    while (
      j + 1 < list.length &&
      near[j + 1] &&
      (specs[j + 1]!.point as V2)[0] === px[0] &&
      (specs[j + 1]!.point as V2)[1] === px[1]
    )
      j++;
    const R = Math.max(...radius.slice(k, j + 1));
    const ray = env.ray(sp, px);
    const hit = nearOnRound(ray.o, ray.d, A, u, R);
    // the same pixel read on the axis plane (where the reading lands without on: "near")
    const flat = env.world({ ...sp, on: "centre" });
    const s0 = dot(sub(flat, A), u);
    const atAxis = env.pixel(sp, addk(A, u, hit.s));
    for (let i = k; i <= j; i++)
      out[i] = { ...(list[i] as Params), at: Math.round(hit.s * 1e6) / 1e6 };
    lines.push(
      `station ${k}${j > k ? `-${j}` : ""} (${px[0]}, ${px[1]}) px on the near surface (r ${(R * 1000).toFixed(1)} mm): at ${hit.s.toFixed(4)} m along the axis${hit.met ? "" : " (the ray passes outside the surface; taken where it comes nearest the axis)"}; read on the axis plane it was ${s0.toFixed(4)} m (${((hit.s - s0) * 1000).toFixed(1)} mm)${atAxis ? `; the station's axis point is at (${atAxis[0].toFixed(1)}, ${atAxis[1].toFixed(1)}) px` : ""}`,
    );
    k = j + 1;
  }
  notes.push(...lines);
  return { ...p, stations: out as unknown as Params[] };
}
