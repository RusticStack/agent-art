// Preview renderer choice and the options of the three.js preview. Pure (no browser, no three): unit-tested.
import { parseColor } from '../color.js';
import { LOOK_NAMES } from './envpresets.js';
import { applyTint } from './tint.js';

export const RENDERERS = ['three', 'software'];
/** The runtime package's rig names (packages/three/src/lighting.js RIG_NAMES; Node cannot import that module, it imports three). */
export const LIGHTINGS = ['studio', 'exterior_day', 'interior'];
/** Largest edge of one three.js view (the software preview stops at 1024). */
export const THREE_MAX = 2048;

/**
 * The renderer a model preview uses when the call does not name one. This is the ONE place that decides it.
 * Smooth-style models (P0.1: metres, linear textures) default to the three.js preview; pixel-style models stay on
 * the software rasterizer (their output is byte-identical to before P0.3).
 * @param {object} def model definition
 * @returns {'three' | 'software'}
 */
export function defaultPreviewRenderer(def) {
  return def?.style === 'smooth' ? 'three' : 'software';
}

/**
 * look:"studio" | "hangar" | "dusk" = a presentation look (a dark neutral backdrop, key / fill / rim lights, softbox
 * reflections, soft shadows on a contact catcher, AO, bloom). It is an environment preset (envpresets.js LOOK_PRESETS),
 * so it becomes env:{preset:<look>} and env overrides still apply on top: look:"hangar", env:{rim:{intensity:3}}.
 */
export function withLook(a = {}) {
  if (a.look === undefined || a.look === null) return a;
  if (!LOOK_NAMES.includes(a.look)) throw new Error(`look must be one of ${LOOK_NAMES.join(', ')} (presentation lighting), got ${JSON.stringify(a.look)}`);
  const env = a.env;
  if (env !== undefined && env !== null && (typeof env !== 'object' || Array.isArray(env))) throw new Error('look with env: env must be an object of overrides ({rim:{intensity:3}}), not a preset or a list; use one of look or env');
  const { look, ...rest } = a;
  return { ...rest, env: { ...(applyTint(look, env) || {}), preset: look } };   // X5: env.tint (neutral default | cool)
}

/** renderer:"software" always forces the old path; "three" asks for the three.js preview; nothing = the default. */
export function previewRenderer(def, a = {}) {
  if (a.renderer === undefined || a.renderer === null) return a.env !== undefined && a.env !== null ? 'three' : defaultPreviewRenderer(def);   // env (E6) is a three.js feature
  if (!RENDERERS.includes(a.renderer)) throw new Error(`renderer must be "three" (three.js: the viewer's lighting, shadows, AO) or "software" (the fast rasterizer), got ${JSON.stringify(a.renderer)}`);
  return a.renderer;
}

/** Options that only the software preview draws: the three.js preview falls back to it, with this note. */
export function softwareOnly(a) {
  if (a.channel !== undefined) return 'channel views are software-only';
  if (a.mood && (a.env === undefined || a.env === null)) return 'mood lighting is software-only';   // with env, mood steers the preset (env.js)
  return null;
}

/**
 * The three-only options, validated: {lighting, ao, background ([r,g,b] or null = transparent like the software views)}.
 * size is clamped by the caller (32..THREE_MAX per view).
 */
export function threeOptions(a = {}) {
  const lighting = a.lighting ?? 'studio';
  if (!LIGHTINGS.includes(lighting)) throw new Error(`lighting must be one of ${LIGHTINGS.join(', ')} (three.js preview rigs), got ${JSON.stringify(lighting)}`);
  let background = null;
  if (a.background !== undefined && a.background !== null && a.background !== 'transparent') background = backgroundOf(a.background);
  // ao: screen-space GTAO (the viewer's Rendered mode); on unless ao:false
  return { lighting, ao: a.ao !== false, background };
}

export const GRADIENT_DIRS = ['down', 'up', 'left', 'right'];
/**
 * X1: background = a colour ("#20232a") or a gradient {from, to, dir?:"down"} (dir = the way it runs from `from` to `to`:
 * down = top to bottom). -> [r, g, b] | {from:[r,g,b], to:[r,g,b], dir}. Works with every look and env (the sky is left out).
 */
export function backgroundOf(v) {
  const col = (x, what) => { const c = parseColor(String(x)); if (!c) throw new Error(`background ${what} must be a colour ("#20232a"), got ${JSON.stringify(x)}`); return [c[0], c[1], c[2]]; };
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    if (v.from === undefined || v.to === undefined) throw new Error('background gradient must be {from:"#rrggbb", to:"#rrggbb", dir?:"down"|"up"|"left"|"right"}');
    const dir = v.dir ?? 'down';
    if (!GRADIENT_DIRS.includes(dir)) throw new Error(`background dir must be one of ${GRADIENT_DIRS.join(', ')} (the way from runs to to), got ${JSON.stringify(dir)}`);
    return { from: col(v.from, 'from'), to: col(v.to, 'to'), dir };
  }
  const c = parseColor(String(v));
  if (!c) throw new Error(`background must be a colour ("#20232a"), a gradient {from, to, dir?} or "transparent", got ${JSON.stringify(v)}`);
  return [c[0], c[1], c[2]];
}
/** The background colour at pixel (x, y) of a W x H image: a solid [r,g,b] or a gradient. */
export function backgroundAt(bg, x, y, W, H) {
  if (Array.isArray(bg)) return bg;
  const t = bg.dir === 'down' ? y / Math.max(1, H - 1) : bg.dir === 'up' ? 1 - y / Math.max(1, H - 1) : bg.dir === 'right' ? x / Math.max(1, W - 1) : 1 - x / Math.max(1, W - 1);
  return [0, 1, 2].map((i) => bg.from[i] + (bg.to[i] - bg.from[i]) * t);
}
/** Per-view edge in px for the three.js preview (the software rules, up to THREE_MAX). */
export const threeSize = (v, dflt) => Math.max(32, Math.min(THREE_MAX, Math.round(Number(v ?? dflt) || dflt)));

/**
 * A page shot (premultiplied RGBA, rows bottom-up as gl.readPixels returns them) as a straight-alpha, top-down image,
 * composited over `background` when one is given (then opaque).
 */
export function shotImage(rgba, width, height, background = null) {
  const src = Buffer.isBuffer(rgba) ? rgba : Buffer.from(rgba, 'base64');
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const so = (height - 1 - y) * width * 4, d = y * width * 4;
    for (let x = 0; x < width * 4; x += 4) {
      const r = src[so + x], g = src[so + x + 1], b = src[so + x + 2], al = src[so + x + 3];
      if (background) {
        const k = 1 - al / 255, bg = Array.isArray(background) ? background : backgroundAt(background, x / 4, y, width, height);
        out[d + x] = Math.round(Math.min(255, r + bg[0] * k));
        out[d + x + 1] = Math.round(Math.min(255, g + bg[1] * k));
        out[d + x + 2] = Math.round(Math.min(255, b + bg[2] * k));
        out[d + x + 3] = 255;
      } else if (al) {
        out[d + x] = Math.min(255, Math.round((r * 255) / al));
        out[d + x + 1] = Math.min(255, Math.round((g * 255) / al));
        out[d + x + 2] = Math.min(255, Math.round((b * 255) / al));
        out[d + x + 3] = al;
      }
    }
  }
  return { width, height, data: out };
}

/**
 * Triangles x tiles one three.js call may draw (the page renders every tile of a call in one go, inside the service's
 * timeout): 15 million at the default 30 s, in proportion to the timeout. AGENT_ART_PREVIEW_TILE_BUDGET sets it.
 */
export function tileBudget(env = process.env) {
  const set = Number(env.AGENT_ART_PREVIEW_TILE_BUDGET);
  if (Number.isFinite(set) && set > 0) return set;
  const t = Number(env.AGENT_ART_PREVIEW_TIMEOUT_MS);
  return 15e6 * (Number.isFinite(t) && t > 0 ? t / 30000 : 1);
}

/** FM1: preview size:[w,h] | width + height | aspect (w/h), frame:[part ids] (fit the views to those parts), and notes on view keys it does not read. */
const VIEW_KEYS = new Set(['view', 'yaw', 'pitch', 'perspective', 'fov', 'label', 'pos', 'look', 'up', 'offset', 'size', 'fov_axis']);
export function previewViewOpts(a, built) {
  const notes = [];
  let size;
  if (Array.isArray(a.size)) { if (a.size.length !== 2 || a.size.some((v) => !(Number(v) >= 16))) throw new Error('preview size must be a number (square) or [width, height] pixels (16..2048)'); size = a.size.map(Number); }
  else if (a.width !== undefined || a.height !== undefined) { const w = Number(a.width ?? a.height), h = Number(a.height ?? a.width); if (!(w >= 16 && h >= 16)) throw new Error('preview width / height must be pixels (16..2048)'); size = [w, h]; }
  else if (a.aspect !== undefined) { const r = Number(a.aspect), s = Number(a.size ?? 512); if (!(r > 0.1 && r < 10)) throw new Error('preview aspect must be width / height, e.g. 1.79 for a 1568 x 875 image'); size = r >= 1 ? [s, Math.round(s / r)] : [Math.round(s * r), s]; }
  for (const v of [...(Array.isArray(a.views) ? a.views : []), ...(a.view !== undefined ? [a.view] : [])]) if (v && typeof v === 'object') {
    const bad = Object.keys(v).filter((k) => !VIEW_KEYS.has(k));
    if (bad.length) notes.push(`view keys ${bad.join(', ')} are not read: a view is a name, {yaw, pitch, perspective?, fov?} (framed to the model) or a placed camera {pos, look, fov (vertical deg), up?, offset?}; distance comes from pos`);
  }
  let bounds = null;
  if (a.frame !== undefined) {
    const want = Array.isArray(a.frame) ? a.frame : typeof a.frame === 'string' ? a.frame.split(',').map((x) => x.trim()) : [a.frame], parts = built.parts || [], pb = built.partBounds || []; // X6: "id1,id2" too
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    let hit = 0;
    parts.forEach((p, i) => { if (!pb[i] || !want.some((w) => w === i || (p && (w === p.id || w === p.name || (typeof p.id === 'string' && (w === p.id.replace(/^bp(_line)?:/, '') || p.id.replace(/^bp:/, '').startsWith(`${w}_`))))))) return; hit++; for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], pb[i].min[k]); max[k] = Math.max(max[k], pb[i].max[k]); } });
    if (!hit) throw new Error(`preview frame must name parts of the model (index, id or name); none of ${JSON.stringify(want)} matched`);
    bounds = { min, max };
  }
  return { size, bounds, notes };
}
