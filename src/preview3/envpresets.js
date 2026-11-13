// @ts-check
// Environment presets: sky, sun, ambient fill, haze, clouds, cloud sea, tone mapping, bloom and emissive boost for a
// time of day, as plain data. Pure (no three import): the tool's Node side, a scene manifest and a game read the same
// numbers. Every preset is a starting point: override it field by field ({ preset: 'pink_dusk', sun: { elevation: 6 } }).
// Colours are '#rrggbb' (sRGB); lengths are metres; angles are degrees (azimuth 0 = +Z, 90 = +X, like sun.js).

/** @typedef {'noon' | 'golden_hour' | 'pink_dusk' | 'night' | 'overcast'} EnvName */
/** @typedef {'low' | 'medium' | 'high'} EnvTier */
/**
 * One environment, every field present after resolveEnvironment().
 * @typedef {object} EnvParams
 * @property {string} name The preset it started from ('custom' for a time-of-day blend: 'time 18.5').
 * @property {{ zenith: string, horizon: string, ground: string }} sky Gradient: straight up, at the horizon, below it.
 * @property {{ azimuth: number, elevation: number, color: string, intensity: number, size: number, glow: number }} sun
 *   Direction (degrees), colour, light intensity, disc size (degrees across; 0 = no disc) and glow strength around it. At night this is the moon.
 * @property {{ sky: string, ground: string, intensity: number }} ambient Hemisphere fill.
 * @property {number} ibl Image-based light from the sky (scene.environmentIntensity).
 * @property {{ color: string, density: number, start: number, height: number, falloff: number, scatter: number }} haze
 *   Distance haze toward `color` (default the horizon): density per metre, no haze nearer than `start` m, thinning
 *   above `height` m by `falloff` per metre (0 = the same at every height), `scatter` = how much it glows toward the sun.
 * @property {{ coverage: number, color: string, shade: string, opacity: number, speed: number, scale: number, layers: number }} clouds
 *   Sky clouds: coverage 0..1, lit and shaded colour, opacity, drift in m/s, size scale, layers (capped by the tier).
 * @property {{ on: boolean, height: number, color: string, shade: string, coverage: number, scale: number, speed: number, radius: number }} cloud_sea
 *   A cloud plane below the place: height in m (world y), lit / shaded colour, coverage, billow scale, drift m/s, radius m.
 * @property {number} stars Star field strength 0..1 (night).
 * @property {number} exposure Tone-mapping exposure.
 * @property {'neutral' | 'aces' | 'agx' | 'none'} tone Tone mapping.
 * @property {{ strength: number, radius: number, threshold: number }} bloom Glow around bright pixels (needs a PostFX; strength 0 = off).
 * @property {number} emissive Multiplier on every emissive material while the environment is applied (night: signs carry the scene).
 * @property {{ on: boolean, distance: number, softness: number, strength?: number }} shadow The sun's shadow: on, the reach in m around the
 *   camera (or the fitted bounds), PCF softness in texels, strength 0..1 (X9: how much of the sun it blocks; default 1).
 * @property {number} [ibl_diffuse] Y4: how much of the image-based light reaches matt surfaces (1 or none = all of it;
 *   reflections keep all of it at any value).
 * @property {number} [near_cap] Z3: an emissive surface nearer than 2.5 m is held at this many bloom thresholds, easing to its
 *   full value at 12 m, so a lamp at the camera does not bloom over the frame (default 1.15; 0 = off).
 * @property {number} [contrast] X9: key : fill balance (lightBalance); 1 or none = as authored, 2 = fill halved and the
 *   key raised, 0.5 = flatter.
 * @property {{ color: string, intensity: number, azimuth: number, elevation: number }} rim A light from behind that
 *   outlines the form (no shadow). Intensity 0 = off (every time-of-day preset; the looks turn it on).
 * @property {{ color: string, intensity: number, panels?: number, broad?: number }} softbox Studio light panels seen only in reflections (the IBL): a
 *   large one above toward the sun and two side strips. Intensity 0 = off (time-of-day presets). panels (RL1, 0..24,
 *   default 0) adds that many smaller panels around the dome so flat facets facing different ways reflect different values.
 *   strip (X9, optional, linear brightness 0..20) adds long thin bright strips a glossy bevel reflects as a streak.
 *   broad (X13, optional, linear 0..40; the looks set it) = one large soft box above and behind the camera, leaning to the
 *   key, seen only in the specular of dark parts: their up and key-facing chamfers read as broad lit planes (applyBroadSoftbox).
 */
/** @typedef {'studio' | 'hangar' | 'dusk' | 'showroom' | 'bay'} LookName */

/** @type {Record<EnvName, Omit<EnvParams, 'name' | 'rim' | 'softbox'>>} */
export const ENV_PRESETS = {
  noon: {
    sky: { zenith: '#3d82d6', horizon: '#cfe3f4', ground: '#a9bccd' },
    sun: { azimuth: 35, elevation: 62, color: '#fff4e2', intensity: 2.3, size: 1.6, glow: 0.35 },
    ambient: { sky: '#bcd5ff', ground: '#a5967f', intensity: 0.55 },
    ibl: 0.45,
    haze: { color: '#d3e4f2', density: 0.002, start: 25, height: 0, falloff: 0.012, scatter: 0.2 },
    clouds: { coverage: 0.38, color: '#ffffff', shade: '#c4d1e0', opacity: 0.9, speed: 4, scale: 1, layers: 3 },
    cloud_sea: { on: true, height: -60, color: '#e6edf5', shade: '#8ea5bf', coverage: 0.7, scale: 1, speed: 2, radius: 2500 },
    stars: 0, exposure: 0.9, tone: 'neutral',
    bloom: { strength: 0.15, radius: 0.3, threshold: 0.95 },
    emissive: 1,
    shadow: { on: true, distance: 90, softness: 1.5 },
  },
  golden_hour: {
    sky: { zenith: '#5a7db6', horizon: '#ffcd91', ground: '#d8a57b' },
    sun: { azimuth: 250, elevation: 9, color: '#ffae5a', intensity: 3.4, size: 2.2, glow: 0.8 },
    ambient: { sky: '#aab6e2', ground: '#6b5848', intensity: 0.5 },
    ibl: 0.35,
    haze: { color: '#d9c3c2', density: 0.0018, start: 20, height: 0, falloff: 0.012, scatter: 0.4 },
    clouds: { coverage: 0.45, color: '#ffe0b5', shade: '#b48a86', opacity: 0.9, speed: 4, scale: 1, layers: 3 },
    cloud_sea: { on: true, height: -60, color: '#d9bba9', shade: '#7f6168', coverage: 0.72, scale: 1, speed: 2, radius: 2500 },
    stars: 0, exposure: 1.05, tone: 'neutral',
    bloom: { strength: 0.25, radius: 0.35, threshold: 0.92 },
    emissive: 1.2,
    shadow: { on: true, distance: 90, softness: 2 },
  },
  pink_dusk: {
    sky: { zenith: '#7e70b4', horizon: '#ffb9a9', ground: '#eaa6aa' },
    sun: { azimuth: 255, elevation: 4, color: '#ff9b7d', intensity: 3.2, size: 2.6, glow: 1.0 },
    ambient: { sky: '#a3a9df', ground: '#5d4a66', intensity: 0.4 },
    ibl: 0.35,
    haze: { color: '#d4b0c6', density: 0.002, start: 15, height: 0, falloff: 0.01, scatter: 0.4 },
    clouds: { coverage: 0.5, color: '#ffc6c2', shade: '#9a7fae', opacity: 0.9, speed: 3, scale: 1, layers: 3 },
    cloud_sea: { on: true, height: -60, color: '#d2abbe', shade: '#65537f', coverage: 0.75, scale: 1, speed: 2, radius: 2500 },
    stars: 0.08, exposure: 1.1, tone: 'neutral',
    bloom: { strength: 0.35, radius: 0.35, threshold: 0.88 },
    emissive: 1.4,
    shadow: { on: true, distance: 90, softness: 2.5 },
  },
  night: {
    sky: { zenith: '#050a1c', horizon: '#1b2a4c', ground: '#0c1428' },
    sun: { azimuth: 140, elevation: 38, color: '#9db4ff', intensity: 0.7, size: 1.2, glow: 0.2 },
    ambient: { sky: '#3a5088', ground: '#121826', intensity: 0.75 },
    ibl: 0.35,
    haze: { color: '#1a2744', density: 0.003, start: 15, height: 0, falloff: 0.01, scatter: 0.15 },
    clouds: { coverage: 0.3, color: '#38476a', shade: '#121a2e', opacity: 0.6, speed: 3, scale: 1, layers: 3 },
    cloud_sea: { on: true, height: -60, color: '#26355a', shade: '#0b1222', coverage: 0.7, scale: 1, speed: 2, radius: 2500 },
    stars: 0.9, exposure: 1.35, tone: 'neutral',
    bloom: { strength: 0.55, radius: 0.3, threshold: 0.7 },
    emissive: 2.2,
    shadow: { on: true, distance: 90, softness: 3 },
  },
  overcast: {
    sky: { zenith: '#98a3ae', horizon: '#ccd2d7', ground: '#8f969d' },
    sun: { azimuth: 35, elevation: 48, color: '#eef1f3', intensity: 0.9, size: 0, glow: 0.08 },
    ambient: { sky: '#d6dce0', ground: '#7d8082', intensity: 1.4 },
    ibl: 0.9,
    haze: { color: '#c4cbd1', density: 0.005, start: 10, height: 0, falloff: 0.008, scatter: 0.05 },
    clouds: { coverage: 0.95, color: '#ccd2d8', shade: '#8e98a3', opacity: 1, speed: 3, scale: 1.4, layers: 3 },
    cloud_sea: { on: true, height: -60, color: '#c9ced3', shade: '#8a939c', coverage: 0.85, scale: 1, speed: 2, radius: 2500 },
    stars: 0, exposure: 1.0, tone: 'neutral',
    bloom: { strength: 0.12, radius: 0.3, threshold: 0.95 },
    emissive: 1.2,
    shadow: { on: true, distance: 90, softness: 4 },
  },
};

/** The preset names, for pickers and error messages. */
export const ENV_NAMES = /** @type {readonly EnvName[]} */ (Object.keys(ENV_PRESETS));

/** The fields the time-of-day presets leave off (rim light and softboxes: off). */
const EXTRA_DEFAULTS = {
  rim: { color: '#ffffff', intensity: 0, azimuth: 215, elevation: 25 },
  softbox: { color: '#ffffff', intensity: 0, panels: 0 },
  contrast: 1,   // X9: key : fill as authored (the looks set 2.2)
  ibl_diffuse: 1,   // Y4: how much of the IBL lights matt surfaces (1 = all of it; reflections keep all of it at any value)
  near_cap: 1.15,   // Z3: an emissive surface within a few metres of the camera is held at this many bloom thresholds (0 = off)
};

/**
 * Presentation looks: a model shown the way a beauty shot shows it. A dark neutral backdrop (the sky gradient), a clear
 * key light with soft shadows (the sun, no disc), a fill, a rim light from behind, softbox panels the surfaces reflect,
 * bloom on emissives and a brighter exposure; no haze, clouds or cloud sea. Use one as an environment preset
 * (createEnvironment('hangar'), env:"hangar") or through createStudio() in './studio.js'. Overridable field by field.
 * @type {Record<LookName, Omit<EnvParams, 'name'>>}
 */
export const LOOK_PRESETS = {
  studio: {
    sky: { zenith: '#23262c', horizon: '#3f434b', ground: '#2a2c31' },
    // Y4: sun 2.4 -> 2.5 and ibl_diffuse 0.7: a cast shadow was 0.40 of the lit ground (now about a third).
    // env:{ibl_diffuse:1, sun:{intensity:2.4}} is the look as it was.
    sun: { azimuth: 40, elevation: 48, color: '#fff7ee', intensity: 2.5, size: 0, glow: 0 },
    ambient: { sky: '#d8dadd', ground: '#3a3c42', intensity: 0.55 },
    ibl: 0.75,
    haze: { color: '#3f434b', density: 0, start: 0, height: 0, falloff: 0, scatter: 0 },
    clouds: { coverage: 0, color: '#ffffff', shade: '#ffffff', opacity: 0, speed: 0, scale: 1, layers: 0 },
    cloud_sea: { on: false, height: -60, color: '#3f434b', shade: '#2a2c31', coverage: 0, scale: 1, speed: 0, radius: 2500 },
    stars: 0, exposure: 1.0, tone: 'neutral',
    bloom: { strength: 0.3, radius: 0.35, threshold: 3.5 },
    emissive: 1.6,
    shadow: { on: true, distance: 60, softness: 3 },
    rim: { color: '#e6e8ea', intensity: 2.2, azimuth: 215, elevation: 28 },
    softbox: { color: '#ffffff', intensity: 3.5, broad: 14 },
    contrast: 2.2,
    ibl_diffuse: 0.7,
    near_cap: 1.15,
  },
  hangar: {
    sky: { zenith: '#15181d', horizon: '#343a44', ground: '#1d2025' },
    sun: { azimuth: 30, elevation: 62, color: '#fff4e6', intensity: 2.6, size: 0, glow: 0 },
    ambient: { sky: '#cbcfd3', ground: '#30333a', intensity: 0.5 },
    ibl: 0.85,
    haze: { color: '#343a44', density: 0, start: 0, height: 0, falloff: 0, scatter: 0 },
    clouds: { coverage: 0, color: '#ffffff', shade: '#ffffff', opacity: 0, speed: 0, scale: 1, layers: 0 },
    cloud_sea: { on: false, height: -60, color: '#343a44', shade: '#1d2025', coverage: 0, scale: 1, speed: 0, radius: 2500 },
    stars: 0, exposure: 1.0, tone: 'neutral',
    bloom: { strength: 0.35, radius: 0.35, threshold: 3.5 },
    emissive: 1.8,
    shadow: { on: true, distance: 60, softness: 3.5 },
    rim: { color: '#c3c5c8', intensity: 2.6, azimuth: 200, elevation: 20 },
    softbox: { color: '#f4f8ff', intensity: 3.5, broad: 14 },
    contrast: 2.2,
    ibl_diffuse: 1,
    near_cap: 1.15,
  },
  dusk: {
    sky: { zenith: '#2a2740', horizon: '#8a6672', ground: '#2c2630' },
    // Y4: sun 3.6 -> 4.0 and ibl_diffuse 0.5: the low sun's long shadow was 0.45 of the lit ground (now under 0.4); the
    // softboxes still show in reflections. env:{ibl_diffuse:1, sun:{intensity:3.6}} is the look as it was.
    sun: { azimuth: 250, elevation: 16, color: '#ffbf8a', intensity: 4.0, size: 0, glow: 0 },
    ambient: { sky: '#9ea7dc', ground: '#3d3340', intensity: 0.8 },
    ibl: 0.8,
    haze: { color: '#8a6672', density: 0, start: 0, height: 0, falloff: 0, scatter: 0 },
    clouds: { coverage: 0, color: '#ffffff', shade: '#ffffff', opacity: 0, speed: 0, scale: 1, layers: 0 },
    cloud_sea: { on: false, height: -60, color: '#8a6672', shade: '#2c2630', coverage: 0, scale: 1, speed: 0, radius: 2500 },
    stars: 0, exposure: 1.05, tone: 'neutral',
    bloom: { strength: 0.4, radius: 0.35, threshold: 3.0 },
    emissive: 1.8,
    shadow: { on: true, distance: 60, softness: 3 },
    rim: { color: '#9fb4ff', intensity: 2.4, azimuth: 70, elevation: 22 },
    softbox: { color: '#ffd9c0', intensity: 2.5, broad: 14 },
    contrast: 2.2,
    ibl_diffuse: 0.5,
    near_cap: 1.15,
  },
  // RL1: facet-readable looks. A side key, a weak fill and many softbox panels give clear tone steps between flat facets;
  // ACES tone mapping at a lower exposure keeps a white painted hull below clipping. showroom = a weapon or prop on a
  // dark seamless backdrop (preview default set "studio"); bay = a vehicle on a dark hangar floor (default set "hangar_floor").
  showroom: {
    sky: { zenith: '#16181b', horizon: '#2b2e33', ground: '#1c1e21' },
    sun: { azimuth: 320, elevation: 38, color: '#fff3e4', intensity: 3.0, size: 0, glow: 0 },
    ambient: { sky: '#c3c6c9', ground: '#2a2724', intensity: 0.18 },
    ibl: 0.4,
    haze: { color: '#2b2e33', density: 0, start: 0, height: 0, falloff: 0, scatter: 0 },
    clouds: { coverage: 0, color: '#ffffff', shade: '#ffffff', opacity: 0, speed: 0, scale: 1, layers: 0 },
    cloud_sea: { on: false, height: -60, color: '#2b2e33', shade: '#1c1e21', coverage: 0, scale: 1, speed: 0, radius: 2500 },
    stars: 0, exposure: 0.95, tone: 'aces',
    bloom: { strength: 0.35, radius: 0.15, threshold: 3.5 },
    emissive: 1.6,
    shadow: { on: true, distance: 60, softness: 4 },
    rim: { color: '#d9dbde', intensity: 2.8, azimuth: 160, elevation: 30 },
    softbox: { color: '#ffffff', intensity: 1.8, panels: 10, broad: 14 },
    contrast: 2.2,
    ibl_diffuse: 1,
    near_cap: 1.15,
  },
  bay: {
    sky: { zenith: '#0d0f12', horizon: '#23272d', ground: '#15171a' },
    sun: { azimuth: 25, elevation: 52, color: '#fff1df', intensity: 3.4, size: 0, glow: 0 },
    ambient: { sky: '#b7babe', ground: '#2b2a29', intensity: 0.18 },
    ibl: 0.4,
    haze: { color: '#23272d', density: 0, start: 0, height: 0, falloff: 0, scatter: 0 },
    clouds: { coverage: 0, color: '#ffffff', shade: '#ffffff', opacity: 0, speed: 0, scale: 1, layers: 0 },
    cloud_sea: { on: false, height: -60, color: '#23272d', shade: '#15171a', coverage: 0, scale: 1, speed: 0, radius: 2500 },
    stars: 0, exposure: 0.9, tone: 'aces',
    bloom: { strength: 0.4, radius: 0.15, threshold: 3.5 },
    emissive: 1.8,
    shadow: { on: true, distance: 80, softness: 5 },
    rim: { color: '#bbbdc0', intensity: 3.0, azimuth: 205, elevation: 18 },
    softbox: { color: '#f2f6ff', intensity: 2.0, panels: 14, broad: 14 },
    contrast: 2.2,
    ibl_diffuse: 1,
    near_cap: 1.15,
  },
};
/** The look names, for pickers and error messages. */
export const LOOK_NAMES = /** @type {readonly LookName[]} */ (Object.keys(LOOK_PRESETS));
/**
 * Every field an environment has (the shape overrides are checked against). X9: two optional fields a preset may leave
 * out: contrast (key : fill, 1 = the preset as authored) and shadow.strength (0..1, how much of the sun the shadow blocks).
 * Y4: shadow.tint = the colour a shadow lets through of its own light (black or absent = none; a warm dark colour = a
 * warm shadow).
 */
const SHAPE = { ...ENV_PRESETS.noon, ...EXTRA_DEFAULTS, contrast: 1, shadow: { ...ENV_PRESETS.noon.shadow, strength: 1, tint: '#000000' }, softbox: { ...EXTRA_DEFAULTS.softbox, strip: 0, broad: 0 } };

/**
 * X9: the light balance of `contrast` (key : fill). contrast 1 (or none) = every intensity as authored. Above 1 the fill
 * (hemisphere ambient, the IBL, the rim) drops and the sun rises so a lit ground keeps about its brightness: lit faces
 * stay lit, faces turned away and shadows go darker. The softboxes rise as the IBL drops, so glossy bevels keep their
 * bright reflections. Below 1 the light flattens. -> multipliers {sun, ambient, ibl, rim, softbox} and the estimated
 * key : fill ratio on a flat lit ground before and after.
 * @param {Pick<EnvParams, 'sun' | 'ambient' | 'ibl' | 'rim'> & { contrast?: number }} p
 */
export function lightBalance(p) {
  const c = Math.max(0.25, Math.min(8, Number(p.contrast ?? 1) || 1));
  const rad = Math.PI / 180, K = (p.sun?.intensity ?? 0) * Math.max(0.15, Math.sin(Math.max(0, p.sun?.elevation ?? 45) * rad));
  const F = (p.ambient?.intensity ?? 0) + (p.ibl ?? 0) * 0.6 + (p.rim?.intensity ?? 0) * Math.max(0, Math.sin((p.rim?.elevation ?? 0) * rad)) * 0.5;
  const ratio = (/** @type {number} */ k, /** @type {number} */ f) => +(f > 1e-6 ? (k + f) / f : 99).toFixed(2);
  if (c === 1) return { sun: 1, ambient: 1, ibl: 1, rim: 1, softbox: 1, ratio: ratio(K, F), ratio_before: ratio(K, F) };
  const s = Math.sqrt(c), f2 = (p.ambient?.intensity ?? 0) / c + (F - (p.ambient?.intensity ?? 0)) / s;
  const sun = K > 1e-6 ? Math.max(0.4, Math.min(3, 1 + (F - f2) / K)) : 1;
  return { sun: +sun.toFixed(4), ambient: +(1 / c).toFixed(4), ibl: +(1 / s).toFixed(4), rim: +(1 / s).toFixed(4), softbox: +s.toFixed(4), ratio: ratio(K * sun, f2), ratio_before: ratio(K, F) };
}

/**
 * Performance tiers: what each costs is measured in the package README ("Environment"). medium is the default and is
 * safe for WebGL 2 on integrated graphics.
 * @type {Record<EnvTier, { shadowMapSize: number, bloom: boolean, cloudLayers: number, octaves: number }>}
 */
export const ENV_TIERS = {
  low: { shadowMapSize: 1024, bloom: false, cloudLayers: 1, octaves: 3 },
  medium: { shadowMapSize: 2048, bloom: true, cloudLayers: 2, octaves: 4 },
  high: { shadowMapSize: 4096, bloom: true, cloudLayers: 3, octaves: 5 },
};

/**
 * timeOfDay keyframes (hours): the presets the 0-24 h blend passes through. The light's direction follows the hour instead
 * of being blended: the sun rises in the east (azimuth 90) and sets in the west (270) on SUN_DAY, the moon on MOON.
 */
/** Sun elevation by the hour (degrees): matches the presets at their keyframes (pink dawn 4, golden 9, noon 62). */
/** @type {number[][]} */
const SUN_DAY = [[5, -4], [6.3, 4], [7.3, 9], [10, 55], [12, 62], [15, 55], [17.6, 9], [19, 4], [20, -4]];
/** Moon elevation by the hour (20 h to 5 h the next day, hours past midnight + 24). */
/** @type {number[][]} */
const MOON = [[20, -4], [21.5, 15], [24, 38], [27, 30], [28.5, 12], [29, -4]];
/** Piecewise-linear value of a keyed path. @param {number[][]} keys @param {number} x */
const along = (keys, x) => { let i = 0; while (i < keys.length - 2 && keys[i + 1][0] <= x) i++; const [x0, y0] = keys[i], [x1, y1] = keys[i + 1]; return y0 + (y1 - y0) * Math.max(0, Math.min(1, (x - x0) / (x1 - x0))); };
/** @type {[number, EnvName][]} */
const KEYS = [[0, 'night'], [5, 'night'], [6.3, 'pink_dusk'], [7.3, 'golden_hour'], [10, 'noon'], [15, 'noon'], [17.6, 'golden_hour'], [19, 'pink_dusk'], [20.5, 'night'], [24, 'night']];

const isObj = (/** @type {unknown} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
const HEX = /^#[0-9a-f]{6}$/i;

/** @param {string} key @param {readonly string[]} valid */
function nearest(key, valid) {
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
const unknown = (what, key, valid) => { const m = nearest(key, valid); return new Error(`${what} has no "${key}"${m ? ` (did you mean "${m}"?)` : ''}; fields: ${valid.join(', ')}`); };

/** @param {string} a @param {string} b @param {number} t */
function mixHex(a, b, t) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (/** @type {number} */ s) => Math.round(((pa >> s) & 255) + (((pb >> s) & 255) - ((pa >> s) & 255)) * t);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
}
/** Blend two whole parameter sets (numbers and colours linearly, booleans and names from the nearer one). @param {any} a @param {any} b @param {number} t @returns {any} */
function mixParams(a, b, t) {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * t;
  if (typeof a === 'string' && typeof b === 'string' && HEX.test(a) && HEX.test(b)) return mixHex(a, b, t);
  if (isObj(a) && isObj(b)) return Object.fromEntries(Object.keys(a).map((k) => [k, mixParams(a[k], b[k], t)]));
  return t < 0.5 ? a : b;
}
const clone = (/** @type {any} */ o) => JSON.parse(JSON.stringify(o));

/**
 * The environment of an hour of the day (0-24, wraps): the two neighbouring keyframe presets blended, the sun placed by the hour.
 * @param {number} hour
 * @returns {EnvParams}
 */
export function timeOfDay(hour) {
  const h = ((Number(hour) % 24) + 24) % 24;
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1][0] <= h) i++;
  const [h0, n0] = KEYS[i], [h1, n1] = KEYS[i + 1];
  const t = h1 > h0 ? (h - h0) / (h1 - h0) : 0;
  const p = /** @type {EnvParams} */ ({ name: `time ${+h.toFixed(2)}`, ...mixParams(clone(ENV_PRESETS[n0]), clone(ENV_PRESETS[n1]), t), ...clone(EXTRA_DEFAULTS) });
  // the light: the sun from 5 to 20 h, the moon (the night preset's colour, size and strength) the rest of the night. Both
  // follow their own elevation paths and are 4 degrees below the horizon at the hand-over, where the light, the sky glow and
  // the haze's sun glow are all zero: nothing jumps (the environment fades the light in from -1 to 3 degrees).
  if (h >= SUN_DAY[0][0] && h <= SUN_DAY[SUN_DAY.length - 1][0]) {
    p.sun.elevation = +along(SUN_DAY, h).toFixed(3);
    p.sun.azimuth = +((((90 - (180 * (h - 6)) / 12) % 360) + 360) % 360).toFixed(3);
  } else {
    const hm = h < SUN_DAY[SUN_DAY.length - 1][0] ? h + 24 : h;
    p.sun = { ...clone(ENV_PRESETS.night.sun), elevation: +along(MOON, hm).toFixed(3), azimuth: +((((90 - (180 * (hm - 20)) / 9) % 360) + 360) % 360).toFixed(3) };
  }  return p;
}

/**
 * Check an override object against the preset's shape: every key known, numbers finite, colours '#rrggbb'.
 * @param {Record<string, any>} o @param {Record<string, any>} shape @param {string} what @param {string[] | null} [errs]
 */
function checkShape(o, shape, what, errs = null) {
  // Y4: every wrong field is reported at once (it used to stop at the first: one call per mistake)
  const top = !errs, list = /** @type {string[]} */ (errs ?? []), keys = Object.keys(shape);
  for (const [k, v] of Object.entries(o)) {
    if (!(k in shape)) { list.push(unknown(what, k, keys).message); continue; }
    const s = shape[k], w = `${what}.${k}`;
    if (isObj(s)) { if (!isObj(v)) list.push(`${w} must be an object with ${Object.keys(s).join(', ')}`); else checkShape(v, s, w, list); }
    else if (typeof s === 'number') { if (typeof v !== 'number' || !Number.isFinite(v)) list.push(`${w} must be a number, got ${JSON.stringify(v)}`); }
    else if (typeof s === 'boolean') { if (typeof v !== 'boolean') list.push(`${w} must be true or false, got ${JSON.stringify(v)}`); }
    else if (k === 'tone') { if (!['neutral', 'aces', 'agx', 'none'].includes(v)) list.push(`${w} must be neutral, aces, agx or none, got ${JSON.stringify(v)}`); }
    else if (typeof v !== 'string' || !HEX.test(v)) list.push(`${w} must be a colour like "#ffb9a9", got ${JSON.stringify(v)}`);
  }
  if (top && list.length) throw new Error(list.length > 1 ? `${list.join('; ')} (${list.length} problems)` : list[0]);
}
/** @param {any} base @param {any} over @returns {any} */
function merge(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObj(v) && isObj(base[k]) ? merge(base[k], v) : v;
  return out;
}

/**
 * The full parameters of an environment: a preset name, or { preset?, time?, ...overrides }. `time` (0-24 h) blends
 * the presets by the hour instead of naming one. Overrides replace single fields ({ sun: { elevation: 6 } } keeps the
 * rest of the sun). Unknown names and fields throw, naming the valid ones.
 * @param {EnvName | string | ({ preset?: EnvName | string, time?: number } & Record<string, any>)} [input] Default 'noon'.
 * @returns {EnvParams}
 */
export function resolveEnvironment(input = 'noon') {
  /** @type {Record<string, any>} */
  const o = typeof input === 'string' ? { preset: input } : isObj(input) ? { ...input } : (() => { throw new Error(`an environment is a preset name (${ENV_NAMES.join(', ')}) or { preset, ...overrides }, got ${JSON.stringify(input)}`); })();
  const { preset, time, name: _n, ...over } = o;
  if (preset !== undefined && time !== undefined) throw new Error('give preset or time (0-24 h), not both');
  /** @type {EnvParams} */
  let base;
  if (time !== undefined) {
    if (typeof time !== 'number' || !Number.isFinite(time)) throw new Error(`time must be an hour 0-24, got ${JSON.stringify(time)}`);
    base = timeOfDay(time);
  } else {
    const p = preset ?? 'noon';
    const all = [...ENV_NAMES, ...LOOK_NAMES];
    if (!(p in ENV_PRESETS) && !(p in LOOK_PRESETS)) { const m = nearest(String(p), all); throw new Error(`unknown environment preset "${p}"${m ? ` (did you mean "${m}"?)` : ''}; presets: ${ENV_NAMES.join(', ')}; looks: ${LOOK_NAMES.join(', ')}`); }
    const src = p in LOOK_PRESETS ? LOOK_PRESETS[/** @type {LookName} */ (p)] : ENV_PRESETS[/** @type {EnvName} */ (p)];
    base = /** @type {EnvParams} */ ({ name: p, ...clone(EXTRA_DEFAULTS), ...clone(src) });
  }
  checkShape(over, SHAPE, 'environment');
  return merge(base, over);
}

/**
 * Resolved parameters with more fields replaced (checked like resolveEnvironment's overrides).
 * @param {EnvParams} params @param {Record<string, any>} overrides @returns {EnvParams}
 */
export function applyOverrides(params, overrides) {
  if (!isObj(overrides)) throw new Error(`overrides must be an object like { sun: { elevation: 6 } }, got ${JSON.stringify(overrides)}`);
  const { name: _n, ...over } = overrides;
  checkShape(over, SHAPE, 'environment');
  return merge({ ...clone(EXTRA_DEFAULTS), ...clone(params) }, over);
}

/**
 * The tier settings, validated. @param {EnvTier | string} [tier] Default 'medium'.
 */
export function envTier(tier = 'medium') {
  const t = ENV_TIERS[/** @type {EnvTier} */ (tier)];
  if (!t) throw new Error(`unknown tier "${tier}": low, medium or high`);
  return t;
}
