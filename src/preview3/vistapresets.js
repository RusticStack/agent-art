// @ts-check
// The far view of a place (package E7) as plain data: what a vista holds (cloud banks, cumulus, a skyline of distant
// platforms and towers, traffic lights), its defaults for a time of day, the tier budgets, the checks, and the seeded
// layout. Pure (no three import): the tool's Node side validates and lays out with the same code the runtime draws
// (src/preview3/vistapresets.js is a byte copy). Lengths are metres; near / far are distances beyond the place's edge.
//
//   resolveVista({ seed: 3, skyline: { count: 30 }, traffic: false }, envParams) -> every field present
//   vistaLayout(params, { min: [x, y, z], max: [x, y, z] }, { tier: 'medium', seaY: -60 }) -> where everything goes

/** @typedef {'low' | 'medium' | 'high'} VistaTier */
/** @typedef {{ min: number[], max: number[] }} VistaBounds Axis-aligned box in world metres. */
/**
 * @typedef {object} VistaParams
 * @property {number} seed
 * @property {number} clear Gap in m kept between the place's bounds and anything of the vista.
 * @property {VistaTier} tier The tier the preview draws (createVista's tier option wins); default medium.
 * @property {{ on: boolean, banks: number, cumulus: number, near: number, far: number, scale: number, drift: number }} clouds
 *   Cloud banks sunk in the cloud sea and tall cumulus near the horizon beyond the skyline; size scale; drift in m/s.
 * @property {{ on: boolean, count: number, near: number, far: number, height: number, lights: number,
 *   colors: { base: string, secondary: string, accent: string, glass: string, window: string } }} skyline
 *   Distant platforms and towers: how many, the depth range, the tallest tower in m, window and beacon lights 0..1.
 * @property {{ on: boolean, lanes: number, count: number, speed: number, near: number, far: number }} traffic
 *   Moving lights on lanes around the place: lanes, lights, speed in m/s, depth range.
 */

/** What a vista holds when nothing is said ('auto' fields follow the environment, see vistaDefaults). */
export const VISTA_DEFAULTS = Object.freeze({
  seed: 1,
  clear: 40,
  tier: 'medium',
  clouds: { banks: 'auto', cumulus: 6, near: 120, far: 1500, scale: 1, drift: 3 },
  skyline: {
    count: 44, near: 160, far: 1150, height: 200, lights: 'auto',
    colors: { base: '#e9e6df', secondary: '#6d7886', accent: '#2bb3b1', glass: '#7fa9bd', window: '#ffd49a' },
  },
  traffic: { lanes: 3, count: 'auto', speed: 45, near: 90, far: 650 },
});

/**
 * Tier budgets: the most of each thing a tier draws (a vista asking for more is thinned by a fixed priority, so a low
 * tier's skyline is a subset of the medium one's), cloud blobs per cloud and their icosphere detail.
 * @type {Record<VistaTier, { skyline: number, banks: number, cumulus: number, traffic: number, blobs: number, detail: number }>}
 */
export const VISTA_TIERS = {
  low: { skyline: 20, banks: 10, cumulus: 3, traffic: 16, blobs: 6, detail: 0 },
  medium: { skyline: 48, banks: 22, cumulus: 6, traffic: 48, blobs: 10, detail: 1 },
  high: { skyline: 80, banks: 36, cumulus: 10, traffic: 96, blobs: 14, detail: 2 },
};

/**
 * Skyline structure kinds, in units of the structure's scale s (metres = unit * s): footprint radius r, lowest and
 * highest point, the scale range in m and the beacons ([x, y] in the structure's own frame, x along its turn). The runtime builds each from a few low-poly solids in
 * the place's design language (a rounded deck with an under-cone, glass shafts with white fins, a sweeping canopy).
 */
export const VISTA_KINDS = Object.freeze({
  platform: { r: 1, y0: -0.42, y1: 0.3, s: [18, 50], beacons: [] },
  canopy: { r: 1, y0: -0.42, y1: 0.62, s: [18, 42], beacons: [] },
  tower: { r: 1, y0: -0.42, y1: 4.6, s: [16, 40], beacons: [[0, 4.6]] },
  twin: { r: 1, y0: -0.42, y1: 3.3, s: [18, 40], beacons: [[0.42, 3.3], [-0.4, 2.45]] },
  spire: { r: 0.62, y0: -0.3, y1: 6.2, s: [14, 30], beacons: [[0, 6.2]] },
});
/** Kind weights per depth band (near, mid, far): low wide platforms in front, the tall city behind. */
const BAND_KINDS = [
  { platform: 0.45, canopy: 0.3, tower: 0.2, twin: 0.05, spire: 0 },
  { platform: 0.25, canopy: 0.2, tower: 0.32, twin: 0.18, spire: 0.05 },
  { platform: 0.14, canopy: 0.06, tower: 0.38, twin: 0.2, spire: 0.22 },
];
/** How far a sea bank's top rises above the cloud sea (m); every structure's keel stays above it. */
const SEA_TOP = 16;
/** The gap (m) kept between a traffic lane and any structure, in plan and in height. */
const LANE_GAP = 6;

const isObj = (/** @type {unknown} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
const HEX = /^#[0-9a-f]{6}$/i;
const clamp = (/** @type {number} */ v, /** @type {number} */ a, /** @type {number} */ b) => Math.max(a, Math.min(b, v));

/** The nearest valid name (edit distance), for did-you-mean messages. @param {string} key @param {readonly string[]} valid */
export function vistaNearest(key, valid) {
  /** @param {string} a @param {string} b */
  const lev = (a, b) => {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  };
  let best = null, bd = 3;
  for (const v of valid) { const d = v.startsWith(key) || key.startsWith(v) ? 1 : lev(key.toLowerCase(), v); if (d < bd) { bd = d; best = v; } }
  return best;
}
/** @param {string} what @param {string} key @param {readonly string[]} valid */
const unknown = (what, key, valid) => { const m = vistaNearest(key, valid); return new Error(`${what} has no "${key}"${m ? ` (did you mean "${m}"?)` : ''}; fields: ${valid.join(', ')}`); };

/** Integer fields (counts) and their largest value. */
const COUNTS = { banks: 200, cumulus: 60, count: 400, lanes: 12 };

/**
 * The defaults a time of day gives: lights from the environment's emissive boost (noon 0, golden hour 0.4, pink dusk 0.8,
 * night 1), more cloud banks under a cloudier sky, more traffic lights after dark.
 * @param {{ emissive?: number, clouds?: { coverage?: number } } | null} [env] Resolved environment parameters (envpresets.js); none = noon.
 */
export function vistaDefaults(env) {
  const emissive = env?.emissive ?? 1, coverage = env?.clouds?.coverage ?? 0.38;
  const lights = +clamp((emissive - 1) / 0.5, 0, 1).toFixed(3);
  return { lights, banks: Math.round(12 + 14 * clamp(coverage, 0, 1)), traffic: Math.round(20 + 24 * lights) };
}

/**
 * Check a vista description: every key known (did-you-mean otherwise), numbers finite and in range, colours '#rrggbb'.
 * Throws with the fix. @param {unknown} input
 */
export function checkVista(input) {
  if (input === true || input === undefined || input === null) return;
  if (!isObj(input)) throw new Error(`a vista is true or {seed?, clear?, tier?, clouds?, skyline?, traffic?} (each block false = off), got ${JSON.stringify(input)}`);
  const o = /** @type {Record<string, any>} */ (input);
  const top = ['seed', 'clear', 'tier', 'clouds', 'skyline', 'traffic'];
  for (const [k, v] of Object.entries(o)) {
    if (!top.includes(k)) throw unknown('vista', k, top);
    const w = `vista.${k}`;
    if (k === 'tier') { if (!['low', 'medium', 'high'].includes(v)) throw new Error(`${w} must be low, medium or high, got ${JSON.stringify(v)}`); continue; }
    if (k === 'seed' || k === 'clear') { if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error(`${w} must be a number >= 0, got ${JSON.stringify(v)}`); continue; }
    if (typeof v === 'boolean') continue;
    if (!isObj(v)) throw new Error(`${w} must be true, false or {${Object.keys(/** @type {any} */ (VISTA_DEFAULTS)[k]).join(', ')}}, got ${JSON.stringify(v)}`);
    const shape = /** @type {Record<string, any>} */ (/** @type {any} */ (VISTA_DEFAULTS)[k]), keys = Object.keys(shape);
    for (const [f, x] of Object.entries(v)) {
      if (!keys.includes(f)) throw unknown(w, f, keys);
      const wf = `${w}.${f}`;
      if (f === 'colors') {
        if (!isObj(x)) throw new Error(`${wf} must be {${Object.keys(shape.colors).join(', ')}}`);
        const ck = Object.keys(shape.colors);
        for (const [c, hex] of Object.entries(x)) { if (!ck.includes(c)) throw unknown(wf, c, ck); if (typeof hex !== 'string' || !HEX.test(hex)) throw new Error(`${wf}.${c} must be a colour like "#2bb3b1", got ${JSON.stringify(hex)}`); }
        continue;
      }
      if (x === 'auto' && shape[f] === 'auto') continue;
      if (typeof x !== 'number' || !Number.isFinite(x) || x < 0) throw new Error(`${wf} must be a number >= 0${shape[f] === 'auto' ? ' or "auto"' : ''}, got ${JSON.stringify(x)}`);
      if (f in COUNTS && (!Number.isInteger(x) || x > /** @type {any} */ (COUNTS)[f])) throw new Error(`${wf} must be a whole number 0..${/** @type {any} */ (COUNTS)[f]}, got ${x}`);
      if (f === 'lights' && x > 1) throw new Error(`${wf} must be 0..1 or "auto", got ${x}`);
    }
    const near = v.near ?? shape.near, far = v.far ?? shape.far;
    if (!(far > near)) throw new Error(`${w}: far (${far} m) must be more than near (${near} m)`);
  }
}

/**
 * Every field of a vista: the description over the defaults, 'auto' resolved for the environment.
 * @param {true | Record<string, any> | null} [input] true or {} = the defaults.
 * @param {{ emissive?: number, clouds?: { coverage?: number } } | null} [env] Resolved environment parameters (they set the 'auto' fields).
 * @returns {VistaParams}
 */
export function resolveVista(input = true, env = null) {
  checkVista(input);
  const o = /** @type {Record<string, any>} */ (isObj(input) ? input : {});
  const d = vistaDefaults(env), D = /** @type {any} */ (VISTA_DEFAULTS);
  /** @param {string} k */
  const block = (k) => { const v = o[k]; return { on: v !== false, ...D[k], ...(isObj(v) ? v : {}) }; };
  const clouds = block('clouds'), skyline = block('skyline'), traffic = block('traffic');
  if (clouds.banks === 'auto') clouds.banks = d.banks;
  if (skyline.lights === 'auto') skyline.lights = d.lights;
  if (traffic.count === 'auto') traffic.count = d.traffic;
  skyline.colors = { ...D.skyline.colors, ...(isObj(o.skyline) && isObj(o.skyline.colors) ? o.skyline.colors : {}) };
  return { seed: o.seed ?? D.seed, clear: o.clear ?? D.clear, tier: o.tier ?? D.tier, clouds, skyline, traffic };
}

/** The tier budgets, validated. @param {VistaTier | string} [tier] Default 'medium'. */
export function vistaTier(tier = 'medium') {
  const t = VISTA_TIERS[/** @type {VistaTier} */ (tier)];
  if (!t) throw new Error(`unknown tier "${tier}": low, medium or high`);
  return t;
}

// ---------- layout ----------
/** A seeded generator (mulberry32) on its own stream: changing the traffic never moves the skyline. @param {number} seed @param {number} stream */
export function vistaRandom(seed, stream) {
  let a = (Math.imul((Math.floor(seed) >>> 0) ^ 0x9e3779b9, 0x85ebca6b) + Math.imul(stream + 1, 0xc2b2ae35)) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** @param {() => number} r @param {Record<string, number>} w */
const pick = (r, w) => { const e = Object.entries(w).filter(([, v]) => v > 0); let x = r() * e.reduce((s, [, v]) => s + v, 0); for (const [k, v] of e) { x -= v; if (x <= 0) return k; } return e[e.length - 1][0]; };
const r3 = (/** @type {number} */ v) => Math.round(v * 1000) / 1000;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/**
 * @typedef {object} VistaLayout
 * @property {number[]} centre The place's centre [x, z] (m).
 * @property {number} radius The place's half-diagonal in plan (m); everything stands outside the circle round the box grown by clear.
 * @property {number} floor The place's lowest point (m), the reference for the skyline's deck heights.
 * @property {{ kind: string, x: number, y: number, z: number, yaw: number, s: number, hs: number, ex: number, ez: number, lit: number, prio: number, district: number }[]} skyline
 *   Structures: kind (VISTA_KINDS), the deck's centre, turn (rad), scale (m per unit), its own proportions (hs: height
 *   stretch above the deck, ex / ez: plan stretch along its own x / z), share of lit windows, thinning priority, district (0..4: windows are lit in the district's tone).
 * @property {{ x: number, y: number, z: number }[]} beacons Blinking points on the tallest tops.
 * @property {{ kind: 'sea' | 'cumulus', x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number, prio: number }[]} clouds
 *   Clouds: the base centre, turn, size (m). Sea banks sit sunk in the cloud sea below every structure; cumulus stand
 *   beyond the skyline, so neither meets a structure while they drift round the centre.
 * @property {{ r: number, y: number, amp: number, speed: number }[]} lanes Traffic lanes: circles round the centre (radius, height, vertical wave in m, angular speed rad/s, signed).
 * @property {{ lane: number, phase: number, color: string }[]} traffic Lights on the lanes: start angle (rad), colour.
 */

/**
 * Where everything of a vista goes, deterministic for (params, bounds, seaY, tier). Nothing is inside the bounds grown
 * by params.clear: every item stands outside the circle round that grown box by at least its own radius.
 * @param {VistaParams} params From resolveVista.
 * @param {VistaBounds} bounds The place's box (world metres).
 * @param {{ tier?: VistaTier | string, seaY?: number }} [opts] seaY: the cloud sea's height (the environment's cloud_sea.height, default -60).
 * @returns {VistaLayout}
 */
export function vistaLayout(params, bounds, opts = {}) {
  const T = vistaTier(opts.tier ?? 'medium');
  const seaY = opts.seaY ?? -60;
  const mn = bounds.min, mx = bounds.max;
  if (!Array.isArray(mn) || !Array.isArray(mx) || mn.length < 3 || mx.length < 3 || ![...mn, ...mx].every(Number.isFinite)) throw new Error('vista bounds must be { min: [x, y, z], max: [x, y, z] } in metres');
  const cx = (mn[0] + mx[0]) / 2, cz = (mn[2] + mx[2]) / 2;
  const R = Math.hypot(mx[0] - mn[0], mx[2] - mn[2]) / 2;
  const floor = mn[1];
  // the circle round the box grown by clear: anything further out than edge + its own radius cannot touch the place
  const edge = Math.hypot(mx[0] - mn[0] + 2 * params.clear, mx[2] - mn[2] + 2 * params.clear) / 2;
  const out = /** @type {VistaLayout} */ ({ centre: [r3(cx), r3(cz)], radius: r3(R), floor: r3(floor), skyline: [], beacons: [], clouds: [], lanes: [], traffic: [] });
  const placed = /** @type {{ x: number, z: number, r: number }[]} */ ([]);
  /** Free of the items placed so far (plan circles, a gap of 8 m)? */
  const free = (/** @type {number} */ x, /** @type {number} */ z, /** @type {number} */ r) => placed.every((p) => Math.hypot(p.x - x, p.z - z) >= p.r + r + 8);

  // traffic lanes first (their own stream: nothing here moves with the skyline): the skyline keeps clear of them below
  const TR = params.traffic;
  const rt = vistaRandom(params.seed, 3);
  if (TR.on && TR.lanes > 0 && TR.count > 0) {
    for (let l = 0; l < TR.lanes; l++) {
      const rad = edge + TR.near + (TR.far - TR.near) * ((l + 0.3 + 0.4 * rt()) / TR.lanes);
      const v = TR.speed * (0.8 + 0.4 * rt());
      out.lanes.push({ r: r3(rad), y: r3(floor + 14 + 22 * l + 10 * rt()), amp: r3(3 + 9 * rt()), speed: r3(((l % 2 ? -1 : 1) * v) / rad) });
    }
  }
  /** Does a structure (plan radius rr at distance d from the centre, bottom to top in height) meet a traffic lane (a gap of LANE_GAP m all round)? */
  const laneHit = (/** @type {number} */ d, /** @type {number} */ rr, /** @type {number} */ bot, /** @type {number} */ top) =>
    out.lanes.some((t) => Math.abs(d - t.r) < rr + LANE_GAP && t.y + t.amp > bot - LANE_GAP && t.y - t.amp < top + LANE_GAP);

  // the skyline. Order of placement = thinning priority: first SECTORS rounds of one structure per 45-degree sector (every
  // direction has a skyline, on every tier), then the rest gathered in districts with open sky between. Three depth
  // bands, three height layers (above eye height, round the place's floor, low near the sea), each its own proportions.
  const S = params.skyline;
  /** The farthest any structure reaches from the centre in plan (cumulus stand beyond it). */
  let skyReach = edge;
  if (S.on && S.count > 0) {
    const r = vistaRandom(params.seed, 1);
    const n = S.count, items = [];
    const phase = r() * Math.PI * 2;
    const districts = [0, 1, 2, 3, 4].map((k) => phase + (k / 5) * Math.PI * 2 + (r() - 0.5) * 0.6);
    const rounds = Math.min(Math.floor(n / 8), Math.max(1, Math.round(n * 0.55 / 8)));
    /** The kinds of near-band structures per sector (two neighbours in front never share a kind). @type {string[][]} */
    const nearKinds = Array.from({ length: 8 }, () => []);
    for (let i = 0; i < n; i++) {
      const sector = i < rounds * 8 ? i % 8 : -1;
      const u = r();
      const band = sector >= 0 ? (i < 8 ? 0 : u < 0.4 ? 1 : 2) : u < 0.12 ? 0 : u < 0.5 ? 1 : 2;
      let kind = pick(r, BAND_KINDS[band]);
      if (band === 0) {
        const sec = sector >= 0 ? sector : Math.floor((((districts[i % 5] % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) / (Math.PI / 4)) % 8;
        const near = [...nearKinds[sec], ...nearKinds[(sec + 1) % 8], ...nearKinds[(sec + 7) % 8]];
        for (let t = 0; t < 6 && near.includes(kind); t++) kind = pick(r, BAND_KINDS[0]);
        nearKinds[sec].push(kind);
      }
      const K = /** @type {any} */ (VISTA_KINDS)[kind];
      const tall = K.y1 > 1;
      // its own proportions: taller or squatter above the deck, a deck stretched one way
      const hs = tall ? 0.72 + 0.6 * r() : 0.8 + 0.45 * r(), ex = 0.82 + 0.36 * r(), ez = 0.82 + 0.36 * r();
      // the tallest tower reaches skyline.height: towers scale to it, low structures keep their own range
      const smax = tall ? Math.max(K.s[0], S.height / (K.y1 * hs)) : K.s[1], smin = Math.min(K.s[0], smax);
      const s = smin + (smax - smin) * (tall ? 0.35 + 0.65 * r() : r());
      const rad = K.r * s * Math.max(ex, ez);
      let x = 0, z = 0, ok = false, ang = 0, dist = 0;
      for (let t = 0; t < 20 && !ok; t++) {
        const jit = r() - 0.5;
        const a = sector >= 0 ? ((sector + 0.5 + jit * 0.85) * Math.PI) / 4 : band === 0 ? phase + i * GOLDEN + jit * 0.5 + t * 0.37 : districts[i % 5] + jit * (band === 2 ? 0.8 : 1.2) + (t % 2 ? 1 : -1) * t * 0.06;
        const dd = S.near + (S.far - S.near) * ((band + r()) / 3);
        const d = Math.max(edge + rad, edge + dd);
        x = cx + Math.cos(a) * d; z = cz + Math.sin(a) * d; ang = a; dist = d;
        ok = free(x, z, rad);
      }
      const yaw = r() * Math.PI * 2, lit = 0.25 + 0.55 * r(), lift = r(), layer = r();
      if (!ok) continue;
      // height layers: a fifth above eye height, most round the place's floor, a fifth low over the sea; the keel always
      // clears the sea banks (their tops stay below seaY + SEA_TOP)
      const low = seaY + SEA_TOP + 6 + Math.abs(K.y0) * s;
      const y = Math.max(layer < 0.25 ? floor + 20 + (35 + 40 * lift) * (band === 0 ? 1 : 1.4) : layer < 0.8 ? floor - 30 + 36 * lift - band * 6 : low + 18 * lift, low);
      // a structure on a traffic lane moves along its bearing to the nearest clear side of it (no new random draw), or is dropped
      const bot = y + K.y0 * s * Math.max(1, hs), top = y + K.y1 * s * hs, rr = K.r * s * Math.max(ex, ez);
      if (laneHit(dist, rr, bot, top)) {
        const sides = out.lanes.flatMap((t) => [t.r - rr - LANE_GAP - 1, t.r + rr + LANE_GAP + 1]).filter((dd) => dd >= edge + rad && !laneHit(dd, rr, bot, top)).sort((p, q) => Math.abs(p - dist) - Math.abs(q - dist));
        const dd = sides.find((c) => free(cx + Math.cos(ang) * c, cz + Math.sin(ang) * c, rad));
        if (dd === undefined) continue;
        x = cx + Math.cos(ang) * dd; z = cz + Math.sin(ang) * dd;
      }
      placed.push({ x, z, r: rad });
      skyReach = Math.max(skyReach, Math.hypot(x - cx, z - cz) + rad);
      items.push({ kind, x: r3(x), y: r3(y), z: r3(z), yaw: r3(yaw), s: r3(s), hs: r3(hs), ex: r3(ex), ez: r3(ez), lit: r3(lit), prio: i, district: 0 });
    }
    out.skyline = items.slice(0, T.skyline);
    // each structure belongs to the nearest of the five districts (by bearing): the runtime lights a district's windows in its own tone
    for (const it of out.skyline) {
      const b = Math.atan2(it.z - cz, it.x - cx);
      let best = 0, bd = Infinity;
      districts.forEach((dk, k) => { const dd = Math.abs(((b - dk + Math.PI * 3) % (Math.PI * 2)) - Math.PI); if (dd < bd) { bd = dd; best = k; } });
      it.district = best;
    }
    for (const it of out.skyline) {
      const c = Math.cos(it.yaw), sn = Math.sin(it.yaw);
      for (const [bx, by] of /** @type {any} */ (VISTA_KINDS)[it.kind].beacons) out.beacons.push({ x: r3(it.x + c * bx * it.ex * it.s), y: r3(it.y + by * it.hs * it.s + 1.5), z: r3(it.z + sn * bx * it.ex * it.s) });
    }
  }

  // clouds: banks sunk in the cloud sea (it gets relief; their tops stay under every keel) and tall cumulus near the
  // horizon, beyond the farthest structure (they drift on circles round the centre and never cross the skyline)
  const C = params.clouds;
  if (C.on) {
    const r = vistaRandom(params.seed, 2);
    const k = C.scale;
    const all = [];
    const nb = C.banks, nc = C.cumulus;
    const span = C.far - C.near;
    for (let i = 0; i < nb + nc; i++) {
      const cum = i >= nb, prio = r();
      const sx = k * (cum ? 260 + 220 * r() : 110 + 130 * r());
      const sz = k * (cum ? 200 + 160 * r() : 80 + 90 * r());
      const sy = cum ? k * (190 + 150 * r()) : Math.min(2 * SEA_TOP, k * (22 + 16 * r()));
      const rad = Math.max(sx, sz) / 2;
      const a = r() * Math.PI * 2;
      const dd = cum ? C.near + span * (0.7 + 0.3 * r()) : C.near + span * 0.6 * Math.pow(r(), 0.7);
      const d = cum ? Math.max(edge + dd, skyReach + rad + 40) : Math.max(edge + rad, edge + dd);
      const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      const y = cum ? seaY - 0.22 * sy : seaY - 0.6 * sy;
      all.push({ kind: /** @type {'sea' | 'cumulus'} */ (cum ? 'cumulus' : 'sea'), x: r3(x), y: r3(y), z: r3(z), yaw: r3(r() * Math.PI * 2), sx: r3(sx), sy: r3(sy), sz: r3(sz), prio: r3(prio) });
    }
    const banks = all.filter((c) => c.kind === 'sea').sort((a, b) => a.prio - b.prio).slice(0, T.banks);
    const cums = all.filter((c) => c.kind === 'cumulus').sort((a, b) => a.prio - b.prio).slice(0, T.cumulus);
    out.clouds = [...banks, ...cums];
  }

  // traffic: a few lanes circling the place at different radii and heights, convoys of lights on each
  if (out.lanes.length) {
    const r = rt;
    const n = Math.min(TR.count, T.traffic), lights = [];
    for (let i = 0; i < n; i++) {
      const lane = Math.floor(r() * TR.lanes), convoy = Math.floor(i / 3);
      const base = (convoy * 2.399 + lane) % (Math.PI * 2);
      const phase = base + (i % 3) * (14 / out.lanes[lane].r) + r() * 0.02;
      const fwd = out.lanes[lane].speed > 0;
      const c = r();
      lights.push({ lane, phase: r3(phase), color: c < 0.12 ? '#6fe8ff' : (c < 0.55) === fwd ? '#fff1d6' : '#ff5a4a' });
    }
    out.traffic = lights;
  }
  return out;
}

/**
 * Does any part of the layout come inside the box grown by `clear` (plan circles and height ranges)? -> the offending
 * items, [] when none. The runtime and the tests use it.
 * @param {VistaLayout} L @param {VistaBounds} bounds @param {number} clear
 */
export function vistaIntrusions(L, bounds, clear) {
  const mn = bounds.min.map((v) => v - clear), mx = bounds.max.map((v) => v + clear);
  /** @param {number} x @param {number} z @param {number} r @param {number} y0 @param {number} y1 */
  const hits = (x, z, r, y0, y1) => {
    if (y1 < mn[1] || y0 > mx[1]) return false;
    const dx = Math.max(mn[0] - x, 0, x - mx[0]), dz = Math.max(mn[2] - z, 0, z - mx[2]);
    return Math.hypot(dx, dz) < r;
  };
  const bad = [];
  for (const s of L.skyline) { const K = /** @type {any} */ (VISTA_KINDS)[s.kind]; if (hits(s.x, s.z, K.r * s.s, s.y + K.y0 * s.s, s.y + K.y1 * s.s)) bad.push(s); }
  for (const c of L.clouds) if (hits(c.x, c.z, Math.max(c.sx, c.sz) / 2, c.y, c.y + c.sy)) bad.push(c);
  for (const t of L.lanes) if (hits(L.centre[0] + t.r, L.centre[1], 0, t.y - t.amp, t.y + t.amp) || t.r < Math.hypot(mx[0] - mn[0], mx[2] - mn[2]) / 2) bad.push(t);
  return bad;
}
