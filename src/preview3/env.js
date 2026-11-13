// The `env` option of art_model preview (package E6): a time of day for the three.js preview, drawn by the runtime
// package's environment (packages/three/src/environment.js: sky, sun and shadow, haze, clouds, cloud sea, bloom).
// ./envpresets.js is a byte-identical copy of packages/three/src/envpresets.js (the published package does not ship
// packages/; test/preview3-env.test.js keeps the two equal), so Node validates the same names and fields the page uses.
//
//   env:"pink_dusk" | {preset:"pink_dusk", sun:{elevation:6}} | {time:18.5} | ["noon", "night"] | "times"
// "times" = noon, golden_hour, pink_dusk, night: every view once per time of day, one sheet (a row per view).
// Lengths inside env (haze start / height, shadow distance, cloud sea height / radius) are metres in every style.
// The software preview maps a preset onto its own sky, fog and mood lighting (envSoftwareArgs) and says so.
import { ENV_NAMES, ENV_PRESETS, resolveEnvironment } from './envpresets.js';

/** Unit vector toward the sun, like packages/three/src/sun.js (azimuth from +Z toward +X). */
const sunVector = (az, el) => { const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180; return [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)]; };
export { ENV_NAMES };
export const TIMES = ['noon', 'golden_hour', 'pink_dusk', 'night'];
const MAX_ENVS = 6;

/** A short label for a sheet: "pink dusk", "time 18.5", "noon*" (overridden). */
const labelOf = (spec, p) => `${p.name.replace(/_/g, ' ')}${Object.keys(spec).some((k) => k !== 'preset' && k !== 'time') ? '*' : ''}`;

/**
 * env -> [{spec, name, label, params}] (validated: unknown presets and fields throw with the valid ones), or null.
 * spec is what the page resolves again ({preset | time, ...overrides}); params the full resolved set.
 */
export function envList(v) {
  if (v === undefined || v === null || v === false) return null;
  const raw = v === 'times' || v === true ? TIMES : Array.isArray(v) ? v : [v];
  if (!raw.length) throw new Error(`env is empty: give a preset (${ENV_NAMES.join(', ')}), "times", or a list`);
  if (raw.length > MAX_ENVS) throw new Error(`env lists at most ${MAX_ENVS} environments, got ${raw.length}`);
  return raw.flatMap((e) => (e === 'times' ? TIMES : [e])).slice(0, MAX_ENVS).map((e) => {
    if (typeof e !== 'string' && (!e || typeof e !== 'object' || Array.isArray(e))) throw new Error(`env entries are a preset name (${ENV_NAMES.join(', ')}), "times" or {preset, ...overrides} / {time:0-24, ...}; got ${JSON.stringify(e)}`);
    const spec = typeof e === 'string' ? { preset: e } : { ...e };
    // X1: sky:"#rrggbb" (one colour) and the place option names {top, horizon, bottom} are read as the sky gradient
    if (typeof spec.sky === 'string') { const c = hexOf(spec.sky); spec.sky = { zenith: c, horizon: c, ground: c }; }
    else if (spec.sky && typeof spec.sky === 'object' && !Array.isArray(spec.sky) && (spec.sky.top !== undefined || spec.sky.bottom !== undefined)) {
      const { top, bottom, ...rest } = spec.sky;
      spec.sky = { ...rest, ...(top !== undefined ? { zenith: hexOf(top) } : {}), ...(bottom !== undefined ? { ground: hexOf(bottom) } : {}) };
    }
    const params = resolveEnvironment(spec);
    return { spec, name: params.name, label: labelOf(spec, params), params };
  });
}

/** The env name(s) for the reply: one name, or the list. */
export const envReply = (list) => (list.length === 1 ? list[0].label : list.map((e) => e.label));

/**
 * Map the place options sky / fog and the mood lighting onto one env (sky {top, horizon, ground} -> sky {zenith, horizon, ground}; fog ->
 * haze colour, density per metre, start): the existing options keep working and steer the preset. ppm = model px per
 * metre (fog lengths reach model_preview in model units).
 */
export function envWithPlaceOptions(list, a, ppm) {
  const over = {};
  if (a.sky && typeof a.sky === 'object' && !Array.isArray(a.sky)) {
    over.sky = {};
    if (a.sky.top) over.sky.zenith = hexOf(a.sky.top);
    if (a.sky.horizon) over.sky.horizon = hexOf(a.sky.horizon);
    if (a.sky.ground) over.sky.ground = hexOf(a.sky.ground);
  }
  if (a.fog && typeof a.fog === 'object' && !Array.isArray(a.fog)) {
    const f = a.fog, haze = {};
    if (f.color) haze.color = hexOf(f.color);
    if (f.density !== undefined) haze.density = Number(f.density) * ppm;
    const s = f.start ?? f.near, e = f.end ?? f.far;
    if (s !== undefined) haze.start = Number(s) / ppm;
    if (e !== undefined && f.density === undefined) haze.density = 3 / Math.max(1e-3, (Number(e) - Number(s ?? 0)) / ppm);   // linear fog's end ~ 95 % haze
    if (Object.keys(haze).length) over.haze = haze;
  }
  // mood (the software preview's lighting) steers the light the same way: key -> sun, ambient -> fill, mood.sky -> sky
  const m = a.mood && typeof a.mood === 'object' && !Array.isArray(a.mood) ? a.mood : null;
  if (m) {
    const k = m.key && typeof m.key === 'object' ? m.key : {};
    const sun = {};
    if (k.color) sun.color = hexOf(k.color);
    if (Array.isArray(k.dir) && k.dir.length === 3) {
      const [x, y, z] = k.dir.map(Number), l = Math.hypot(x, y, z) || 1;
      sun.elevation = +((Math.asin(y / l) * 180) / Math.PI).toFixed(2);
      sun.azimuth = +((((Math.atan2(x, z) * 180) / Math.PI) % 360 + 360) % 360).toFixed(2);
    }
    if (k.strength !== undefined) sun.intensity = +(Number(k.strength) * 2).toFixed(3);
    if (Object.keys(sun).length) over.sun = sun;
    const amb = {};
    if (m.ambient !== undefined) amb.intensity = +Math.min(2, Number(m.ambient) * 1.5).toFixed(3);
    if (m.ambient_color) amb.sky = hexOf(m.ambient_color);
    if (m.fill && typeof m.fill === 'object' && m.fill.color) amb.ground = hexOf(m.fill.color);
    if (Object.keys(amb).length) over.ambient = amb;
    if (m.sky && typeof m.sky === 'object' && !over.sky) {
      over.sky = {};
      if (m.sky.top) over.sky.zenith = hexOf(m.sky.top);
      if (m.sky.horizon) over.sky.horizon = hexOf(m.sky.horizon);
      if (m.sky.ground) over.sky.ground = hexOf(m.sky.ground);
    }
  }
  if (!Object.keys(over).length) return list;
  return list.map((e) => {
    const spec = { ...e.spec };
    for (const [k, v] of Object.entries(over)) spec[k] = { ...(spec[k] || {}), ...v };
    const params = resolveEnvironment(spec);
    return { spec, name: params.name, label: labelOf(spec, params), params };
  });
}

/** '#abc' / '#aabbcc' / anything parseColor understood upstream -> '#aabbcc' (place options were already checked). */
function hexOf(c) {
  const s = String(c).trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) return `#${[...s.slice(1)].map((x) => x + x).join('')}`.toLowerCase();
  throw new Error(`with env, sky and fog colours must be "#rrggbb", got ${JSON.stringify(c)}`);
}

/**
 * The software preview's nearest look for one env: its sky gradient, its haze as fog, its sun and fill as mood
 * lighting. Options the call gives itself (sky, fog, mood) win. ppm: model px per metre. -> the preview args.
 */
export function envSoftwareArgs(a, env, ppm) {
  const p = env.params;
  const { env: _e, ...rest } = a;
  const s = sunVector(p.sun.azimuth, Math.max(5, p.sun.elevation));
  const mood = {
    ambient: +Math.min(0.9, 0.25 + 0.35 * p.ambient.intensity).toFixed(2), ambient_color: p.ambient.sky,
    key: { dir: [s[0], s[1], s[2]].map((v) => +v.toFixed(3)), color: p.sun.color, strength: +Math.min(1.6, 0.35 + p.sun.intensity * 0.4).toFixed(2) },
    fill: { color: p.ambient.ground, strength: 0.3 }, rim: false, lights: true, gain: +(1 + (p.emissive - 1) * 0.25).toFixed(2),
  };
  return {
    ...rest,
    sky: a.sky ?? { top: p.sky.zenith, horizon: p.sky.horizon, ground: p.sky.ground },
    ...(a.fog !== undefined || p.haze.density > 0 ? { fog: a.fog ?? { color: p.haze.color, density: p.haze.density / ppm } } : {}),   // RL1: a look has no haze (density 0): no fog, not an error
    mood: a.mood ?? mood,
  };
}

/** The note when a night environment finds no emissive material in the place. */
export const envNightNote = 'env night: nothing in this place is emissive, so nothing lights it at night: give lamps, signs and windows material:{emissive:{color:"#ffcc66", strength:3}} (night multiplies emissive by 2.2)';

/** One line for the reply: what the software preview drew for env. */
export const envSoftwareNote = (list, why) => `env ${list.map((e) => e.label).join(', ')} drawn by the software preview as its nearest mood (the sky gradient, the haze as fog, the sun and fill as mood lights${why ? `; ${why}` : ''}): no shadows, clouds, cloud sea or bloom. renderer:"three" draws the full environment.`;

export { ENV_PRESETS };
