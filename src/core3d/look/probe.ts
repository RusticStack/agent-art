// The look's probes on the CPU renderer (package B5, OPT18 plan section B): the value check
// (`look.check`) and the light probe (`look.probe`), and the TypeScript one-sample reference
// they are checked against.
//
// A probe is a small square of one material facing one normal, seen square on, alone under the
// view's lights (model, mat and shadows hidden), read back as sRGB bytes. The renderer draws it
// in a frame where the square faces +z and the eye looks down -z, with the lights and the
// surround turned into that frame (rows a, b, n of `probeFrame`), so the normal and the view
// direction are exactly (0, 0, 1) and the reference can repeat the renderer's sums operation
// for operation: `shadeProbe` gives the same bytes as the drawn square's centre pixel.
//
// The reference holds shade.rs `radiance_surface` (no maps, no clear coat, no glass, occlusion
// 1), pbr.rs `env_light`, `Env::radiance`, `irradiance`, `dfg`, `cube_bilinear`, `face_uv`, the
// tone roll-off and the four-sample resolve. Only + - * /, sqrt and floor, as the renderer; the
// last step (linear to sRGB byte) uses Math.pow where the renderer searches a table made with
// libm's pow, so the two can differ only for a value within an ulp of a byte step.

export type V3 = [number, number, number];
export type ProbeLight = { dir: V3; col: V3 };

/** The probe material and the light around it, in the probe's frame. */
export interface ProbeInput {
  lights: ProbeLight[];
  up: V3;
  /** Sky and ground light, linear, times the ambient strength and exposure. */
  sky: V3;
  ground: V3;
  /** Base colour, linear. */
  colour: V3;
  roughness: number;
  metalness: number;
  /** The surround's strength on this material (0: none). */
  env: number;
  /** The prefiltered surround (`prefiltered().env`), or empty. */
  envData: Float32Array;
  /** Probe frame to the surround's own space (rows). */
  envRot: number[];
  /** The tone knee, below 0: clip. */
  tone: number;
}

const PI = Math.PI;
const ROUGH_FLOOR = 0.0525;
const ENV_SIZE = 256,
  ENV_LEVELS = 5,
  IRR_SIZE = 32,
  DFG_SIZE = 32;

const jmin = (a: number, b: number) =>
  Number.isNaN(a) || Number.isNaN(b) ? NaN : a < b ? a : b;
const jmax = (a: number, b: number) =>
  Number.isNaN(a) || Number.isNaN(b) ? NaN : a > b ? a : b;
const clamp01 = (x: number) => jmin(jmax(x, 0), 1);
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => {
  const l = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1];
};
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** Rows (a, b, n): world to the probe's frame, where `n` (unit) becomes +z. */
export function probeFrame(n: V3): [V3, V3, V3] {
  const helper: V3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const a = norm(cross(helper, n));
  const b = cross(n, a);
  return [a, b, n];
}
/** `r` times `v` (rows). */
export const rowsTimes = (r: [V3, V3, V3], v: V3): V3 => [
  dot(r[0], v),
  dot(r[1], v),
  dot(r[2], v),
];

function faceUv(d: V3): [number, number, number] {
  const ax = Math.abs(d[0]),
    ay = Math.abs(d[1]),
    az = Math.abs(d[2]);
  let f: number, sc: number, tc: number, ma: number;
  if (ax >= ay && ax >= az) {
    if (d[0] > 0) [f, sc, tc, ma] = [0, -d[2], -d[1], ax];
    else [f, sc, tc, ma] = [1, d[2], -d[1], ax];
  } else if (ay >= az) {
    if (d[1] > 0) [f, sc, tc, ma] = [2, d[0], d[2], ay];
    else [f, sc, tc, ma] = [3, d[0], -d[2], ay];
  } else if (d[2] > 0) [f, sc, tc, ma] = [4, d[0], -d[1], az];
  else [f, sc, tc, ma] = [5, -d[0], -d[1], az];
  if (!(ma > 0)) ma = 1;
  return [f, (sc / ma + 1) * 0.5, (tc / ma + 1) * 0.5];
}

function cubeBilinear(c: Float32Array, at0: number, s: number, d: V3): V3 {
  const [f, u, v] = faceUv(d);
  const x = jmin(jmax(u * s - 0.5, 0), s - 1);
  const y = jmin(jmax(v * s - 0.5, 0), s - 1);
  const x0 = Math.floor(x),
    y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, s - 1),
    y1 = Math.min(y0 + 1, s - 1);
  const fx = x - x0,
    fy = y - y0;
  const at = (xx: number, yy: number, ch: number) =>
    c[at0 + ((f * s + yy) * s + xx) * 3 + ch];
  const o: V3 = [0, 0, 0];
  for (let ch = 0; ch < 3; ch++) {
    const a = at(x0, y0, ch) + (at(x1, y0, ch) - at(x0, y0, ch)) * fx;
    const b = at(x0, y1, ch) + (at(x1, y1, ch) - at(x0, y1, ch)) * fx;
    o[ch] = a + (b - a) * fy;
  }
  return o;
}

class Env {
  levels: number[] = [];
  irr = 0;
  dfgAt = 0;
  readonly data: Float32Array;
  readonly rot: number[];
  constructor(data: Float32Array, rot: number[]) {
    this.data = data;
    this.rot = rot;
    let at = 0;
    for (let k = 0; k < ENV_LEVELS; k++) {
      const s = ENV_SIZE >> k;
      this.levels.push(at);
      at += 6 * s * s * 3;
    }
    this.irr = at;
    this.dfgAt = at + 6 * IRR_SIZE * IRR_SIZE * 3;
    if (data.length !== this.dfgAt + DFG_SIZE * DFG_SIZE * 2)
      throw new Error(`probe: surround of ${data.length} floats`);
  }
  turn(d: V3): V3 {
    const r = this.rot;
    return [
      r[0] * d[0] + r[1] * d[1] + r[2] * d[2],
      r[3] * d[0] + r[4] * d[1] + r[5] * d[2],
      r[6] * d[0] + r[7] * d[1] + r[8] * d[2],
    ];
  }
  radiance(d0: V3, r: number): V3 {
    const d = this.turn(d0);
    const lod = 4 * clamp01(r);
    const k = Math.floor(lod);
    const f = lod - k;
    const a = cubeBilinear(this.data, this.levels[k], ENV_SIZE >> k, d);
    if (f <= 0 || k + 1 >= ENV_LEVELS) return a;
    const b = cubeBilinear(
      this.data,
      this.levels[k + 1],
      ENV_SIZE >> (k + 1),
      d,
    );
    return [
      a[0] + (b[0] - a[0]) * f,
      a[1] + (b[1] - a[1]) * f,
      a[2] + (b[2] - a[2]) * f,
    ];
  }
  irradiance(n: V3): V3 {
    return cubeBilinear(this.data, this.irr, IRR_SIZE, this.turn(n));
  }
  dfg(nv: number, r: number): [number, number] {
    const s = DFG_SIZE;
    const x = jmin(jmax(nv * s - 0.5, 0), s - 1);
    const y = jmin(jmax(r * s - 0.5, 0), s - 1);
    const x0 = Math.floor(x),
      y0 = Math.floor(y);
    const x1 = Math.min(x0 + 1, s - 1),
      y1 = Math.min(y0 + 1, s - 1);
    const fx = x - x0,
      fy = y - y0;
    const at = (xx: number, yy: number, c: number) =>
      this.data[this.dfgAt + (yy * s + xx) * 2 + c];
    const o = [0, 0];
    for (let c = 0; c < 2; c++) {
      const a = at(x0, y0, c) + (at(x1, y0, c) - at(x0, y0, c)) * fx;
      const b = at(x0, y1, c) + (at(x1, y1, c) - at(x0, y1, c)) * fx;
      o[c] = a + (b - a) * fy;
    }
    return [o[0], o[1]];
  }
}

function tone(x: number, k: number): number {
  if (k < 0) return clamp01(x);
  const s = 1 - k;
  const t = jmax(x - k, 0) / s;
  return clamp01(jmin(x, k) + (s * t) / (1 + t));
}

const srgbByte = (x0: number): number => {
  const x = Number.isNaN(x0) ? 0 : x0;
  const c = x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(c * 255)));
};

/** Linear light leaving the probe toward the eye (shade.rs `radiance_surface`, n = v = +z). */
export function probeRadiance(p: ProbeInput): V3 {
  const n: V3 = [0, 0, 1];
  const v: V3 = [0, 0, 1];
  const met = clamp01(p.metalness);
  const base = p.colour;
  const diff: V3 = [
    base[0] * (1 - met),
    base[1] * (1 - met),
    base[2] * (1 - met),
  ];
  const f0: V3 = [
    0.04 * (1 - met) + base[0] * met,
    0.04 * (1 - met) + base[1] * met,
    0.04 * (1 - met) + base[2] * met,
  ];
  const rough = clamp01(p.roughness);
  const r = jmax(rough, ROUGH_FLOOR);
  const a = r * r;
  const a2 = a * a;
  const out: V3 = [0, 0, 0];
  for (const li of p.lights) {
    const nl = dot(n, li.dir);
    if (!(nl > 0)) continue;
    // ggx_lobe
    const nv = jmax(dot(n, v), 1e-4);
    const hv = norm([li.dir[0] + v[0], li.dir[1] + v[1], li.dir[2] + v[2]]);
    const nh = clamp01(dot(n, hv));
    const vh = clamp01(dot(v, hv));
    const dd = nh * nh * (a2 - 1) + 1;
    const d = a2 / (PI * dd * dd);
    const gv = nl * Math.sqrt(nv * nv * (1 - a2) + a2);
    const gl = nv * Math.sqrt(nl * nl * (1 - a2) + a2);
    const visS = gv + gl > 0 ? 0.5 / (gv + gl) : 0;
    const spec = d * visS;
    // schlick(0, vh)
    const x = 1 - vh;
    const x2 = x * x;
    const fw = 0 + (1 - 0) * x2 * x2 * x;
    for (let c = 0; c < 3; c++) {
      const f = f0[c] + (1 - f0[c]) * fw;
      const b = ((1 - f) * diff[c]) / PI + f * spec;
      out[c] += b * li.col[c] * nl * 1;
    }
  }
  const wgt = 0.5 * dot(n, p.up) + 0.5;
  for (let c = 0; c < 3; c++) {
    const irr = p.ground[c] + (p.sky[c] - p.ground[c]) * wgt;
    out[c] += ((irr * diff[c]) / PI) * 1;
  }
  if (p.envData.length && p.env > 0) {
    const env = new Env(p.envData, p.envRot);
    const nv = clamp01(dot(n, v));
    const rr: V3 = [
      2 * dot(n, v) * n[0] - v[0],
      2 * dot(n, v) * n[1] - v[1],
      2 * dot(n, v) * n[2] - v[2],
    ];
    const pre = env.radiance(rr, rough);
    const irr = env.irradiance(n);
    const [da, db] = env.dfg(nv, rough);
    const ess = da + db;
    const ems = 1 - ess;
    for (let c = 0; c < 3; c++) {
      const fss = f0[c] * da + db;
      const favg = f0[c] + (1 - f0[c]) / 21;
      const fms = (fss * favg) / (1 - ems * favg);
      const multi = fms * ems;
      const sp = (pre[c] * fss + multi * irr[c]) * p.env;
      const dp = diff[c] * (1 - (fss + multi)) * irr[c] * p.env;
      out[c] += (dp + sp) * 1;
    }
  }
  // keep 1, no coat, no emissive
  for (let c = 0; c < 3; c++) out[c] = out[c] * 1 + 0 * 0 + 0;
  return out;
}

/** The probe's sRGB bytes: four equal samples toned and resolved in linear light, as the renderer. */
export function shadeProbe(p: ProbeInput): V3 {
  const c = probeRadiance(p);
  const o: V3 = [0, 0, 0];
  for (let ch = 0; ch < 3; ch++) {
    const lin = tone(c[ch], p.tone);
    let acc = 0;
    for (let k = 0; k < 4; k++) acc += lin;
    o[ch] = srgbByte(acc / 4);
  }
  return o;
}

/** sRGB luminance 0..255 of probe bytes, rounded (the value check's reading). */
export const lumOf = (d: V3) =>
  Math.round(0.2126 * d[0] + 0.7152 * d[1] + 0.0722 * d[2]);
