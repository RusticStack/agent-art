// preview {match:"<reference.png>"} (RL1 E): estimate the look of a reference render and return it as an explicit,
// editable look settings object (env overrides on a look), with a measured before / after difference. Pure image
// maths here (unit-tested on made-up images); matchPreview renders the model twice through threePreview.
//
// What is estimated (each with how):
// - backdrop: the frame border, split into a top band (zenith), side bands (horizon), a bottom band (ground);
// - the object: pixels that differ from the backdrop expected on their row (a vertical gradient between the bands);
// - exposure: the object's mean luminance against the current render's (after = scaled toward the reference);
// - contrast: the object's 5-95 % luminance spread (reported; tone mapping stays ACES);
// - key light direction: the luminance gradient inside the object (silhouette edges left out) points toward the
//   light on screen; turned into azimuth / elevation around the camera's yaw / pitch;
// - light colour: the brightest 5 % of the object (white balanced to its max channel), with a colour temperature;
// - bloom: the share of near-white pixels and how much the pixels around them glow.
// No camera fit is used (a fitted camera is form work); the estimate is from the image alone and says so.
import { decodePNG } from '../png.js';

const lumOf = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
const hex = (c) => `#${c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);

/** Mean RGB of the pixels of img inside [x0, x1) x [y0, y1). */
function boxMean(img, x0, y0, x1, y1) {
  const s = [0, 0, 0]; let n = 0;
  for (let y = Math.max(0, y0); y < Math.min(img.height, y1); y++) for (let x = Math.max(0, x0); x < Math.min(img.width, x1); x++) {
    const i = (y * img.width + x) * 4; if (img.data[i + 3] < 128) continue;
    s[0] += img.data[i]; s[1] += img.data[i + 1]; s[2] += img.data[i + 2]; n++;
  }
  return n ? s.map((v) => v / n) : [0, 0, 0];
}

/** Approximate correlated colour temperature (K) of an RGB colour (McCamy on sRGB -> XYZ). */
export function kelvinOf(rgb) {
  const lin = rgb.map((c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const X = 0.4124 * lin[0] + 0.3576 * lin[1] + 0.1805 * lin[2], Y = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2], Z = 0.0193 * lin[0] + 0.1192 * lin[1] + 0.9505 * lin[2];
  const S = X + Y + Z; if (!(S > 0)) return 6500;
  const x = X / S, y = Y / S, n = (x - 0.332) / (0.1858 - y);
  return Math.round(Math.max(1500, Math.min(20000, 449 * n ** 3 + 3525 * n ** 2 + 6823.3 * n + 5520.33)) / 50) * 50;
}

/**
 * Measure an image: backdrop bands, object mask, exposure, contrast, light direction on screen, highlight colour, bloom.
 * @param {{width:number, height:number, data:Uint8Array|Uint8ClampedArray}} img
 */
export function measureImage(img) {
  const W = img.width, H = img.height, b = Math.max(2, Math.round(Math.min(W, H) * 0.06));
  const top = boxMean(img, 0, 0, W, b), bottom = boxMean(img, 0, H - b, W, H);
  const side = [boxMean(img, 0, b, b, H - b), boxMean(img, W - b, b, W, H - b)];
  const horizon = side[0].map((v, k) => (v + side[1][k]) / 2);
  // the backdrop expected on a row: top band -> horizon (middle) -> bottom band
  const expect = (y) => { const t = y / Math.max(1, H - 1); return t < 0.5 ? top.map((v, k) => v + (horizon[k] - v) * (t / 0.5)) : horizon.map((v, k) => v + (bottom[k] - v) * ((t - 0.5) / 0.5)); };
  const mask = new Uint8Array(W * H), L = new Float32Array(W * H);
  let n = 0;
  for (let y = 0; y < H; y++) {
    const e = expect(y);
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4; L[y * W + x] = lumOf(img.data, i);
      if (img.data[i + 3] < 128) continue;
      const d = Math.hypot(img.data[i] - e[0], img.data[i + 1] - e[1], img.data[i + 2] - e[2]);
      if (d > 24) { mask[y * W + x] = 1; n++; }
    }
  }
  const objL = []; for (let k = 0; k < W * H; k++) if (mask[k]) objL.push(L[k]);
  objL.sort((p, q) => p - q);
  const pct = (p) => (objL.length ? objL[Math.min(objL.length - 1, Math.floor(p * objL.length))] : 0);
  // screen light direction: the luminance gradient inside the object (all 8 neighbours in the object)
  let gx = 0, gy = 0, gw = 0;
  for (let y = 2; y < H - 2; y += 1) for (let x = 2; x < W - 2; x += 1) {
    const k = y * W + x; if (!mask[k]) continue;
    if (!(mask[k - 2] && mask[k + 2] && mask[k - 2 * W] && mask[k + 2 * W])) continue;
    const dx = L[k + 2] - L[k - 2], dy = L[k - 2 * W] - L[k + 2 * W];   // dy: up is positive
    const m = Math.hypot(dx, dy); if (m < 2) continue;   // flat (steps between flat facets carry the light direction too)
    gx += dx; gy += dy; gw += m;
  }
  const gl = Math.hypot(gx, gy);
  // highlight colour: the bright part of the object (75-97 %), clipped pixels left out (they are white whatever the light)
  const hi0 = pct(0.75), hi1 = pct(0.97), hiPx = [];
  for (let k = 0; k < W * H; k++) if (mask[k] && L[k] >= hi0 && L[k] <= hi1 && Math.max(img.data[k * 4], img.data[k * 4 + 1], img.data[k * 4 + 2]) < 250) hiPx.push([img.data[k * 4], img.data[k * 4 + 1], img.data[k * 4 + 2]]);
  const hc = [0, 1, 2].map((q) => mean(hiPx.map((p) => p[q]))), hmax = Math.max(1, ...hc);
  // bloom: near-white pixels, and the glow in a ring around them over the backdrop expected there
  let sat = 0, glow = 0, gn = 0;
  for (let y = 3; y < H - 3; y++) for (let x = 3; x < W - 3; x++) {
    const k = y * W + x; if (L[k] < 245) continue; sat++;
    for (const [ox, oy] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) { const q = k + ox + oy * W; if (!mask[q]) { const e = expect(y + oy); glow += L[q] - lumOf(e, 0); gn++; } }
  }
  return {
    size: [W, H], object_px: n, object_share: +(n / (W * H)).toFixed(3),
    backdrop: { top: hex(top), horizon: hex(horizon), bottom: hex(bottom), gradient: +((lumOf(top, 0) - lumOf(bottom, 0)) / 255).toFixed(3) },
    exposure: { mean: +mean(objL).toFixed(1), p5: +pct(0.05).toFixed(1), p50: +pct(0.5).toFixed(1), p95: +pct(0.95).toFixed(1) },
    contrast: +((pct(0.95) - pct(0.05)) / 255).toFixed(3),
    light_screen: gl > 0 && gw > 0 ? { x: +(gx / gl).toFixed(3), y: +(gy / gl).toFixed(3), strength: +(gl / gw).toFixed(3) } : null,
    highlight: { color: hex(hc.map((v) => (v / hmax) * 255)), kelvin: kelvinOf(hc) },
    bloom: { saturated: +(sat / (W * H)).toFixed(4), glow: gn ? +(glow / gn / 255).toFixed(3) : 0 },
  };
}

/**
 * The look settings that move a render toward the reference: env overrides on top of the current look (sun direction
 * and colour, exposure, backdrop sky, bloom, fill), each from measureImage. cam = {yaw, pitch} of the view (degrees).
 * -> {env, notes}
 */
export function lookFromMeasures(ref, cur, base, cam = { yaw: 35, pitch: 20 }) {
  const env = {}, notes = [];
  if (ref.light_screen && ref.light_screen.strength > 0.08) {
    const { x, y } = ref.light_screen;
    // screen right of the camera = azimuth yaw + 90; up = higher elevation
    // the sky fill lights every top face, so the vertical gradient leans up: only its excess over 0.5 lifts the key
    const az = ((((cam.yaw ?? 35) + ((Math.atan2(x, Math.max(0.2, 1 - Math.abs(x))) * 180) / Math.PI) * 1.6) % 360) + 360) % 360;
    const el = Math.max(8, Math.min(80, 25 + 30 * (y - 0.5) + (cam.pitch ?? 20) * 0.3));
    env.sun = { azimuth: +az.toFixed(1), elevation: +el.toFixed(1), color: ref.highlight.color };
    notes.push(`key light from screen ${x >= 0 ? 'right' : 'left'} ${Math.abs(x).toFixed(2)}, ${y >= 0 ? 'up' : 'down'} ${Math.abs(y).toFixed(2)} (image gradients, no camera fit)`);
  } else { env.sun = { color: ref.highlight.color }; notes.push('no clear shading direction in the reference: the key direction is kept'); }
  // exposure: luminance is roughly proportional to exposure in the mid tones
  if (cur && cur.exposure.mean > 4 && ref.exposure.mean > 4) env.exposure = +Math.max(0.2, Math.min(4, base.exposure * (ref.exposure.mean / cur.exposure.mean) ** 1.2)).toFixed(3);
  env.sky = { zenith: ref.backdrop.top, horizon: ref.backdrop.horizon, ground: ref.backdrop.bottom };
  // contrast: a weaker fill opens the shadows less
  if (cur && cur.contrast > 0.02) env.ambient = { intensity: +Math.max(0.05, Math.min(2, base.ambient.intensity * (cur.contrast / Math.max(0.05, ref.contrast)))).toFixed(3) };
  const bloom = Math.max(0, Math.min(1.2, ref.bloom.glow * 4 + ref.bloom.saturated * 30));
  env.bloom = { strength: +bloom.toFixed(3) };
  return { env, notes };
}

/**
 * Luminance histogram distance: the earth mover's distance between the two 64-bin luminance histograms, as a share of
 * the full range (0 = same tones .. 1 = all black vs all white). A small brightness shift gives a small number.
 */
export function histDistance(a, b) {
  const h = (img) => { const o = new Float64Array(64); let n = 0; for (let i = 0; i < img.data.length; i += 4) { if (img.data[i + 3] < 128) continue; o[Math.min(63, Math.floor(lumOf(img.data, i) / 4))]++; n++; } return o.map((v) => v / Math.max(1, n)); };
  const p = h(a), q = h(b); let s = 0, cp = 0, cq = 0; for (let k = 0; k < 64; k++) { cp += p[k]; cq += q[k]; s += Math.abs(cp - cq); }
  return +(s / 64).toFixed(4);
}
/** Mean colour per region (3 x 3 grid) of each image and their RGB distances; -> {mean, regions:[{at, ref, img, d}]}. */
export function regionDistance(ref, img) {
  const out = []; let s = 0;
  for (let gy = 0; gy < 3; gy++) for (let gx = 0; gx < 3; gx++) {
    const a = boxMean(ref, Math.floor((gx * ref.width) / 3), Math.floor((gy * ref.height) / 3), Math.floor(((gx + 1) * ref.width) / 3), Math.floor(((gy + 1) * ref.height) / 3));
    const b = boxMean(img, Math.floor((gx * img.width) / 3), Math.floor((gy * img.height) / 3), Math.floor(((gx + 1) * img.width) / 3), Math.floor(((gy + 1) * img.height) / 3));
    const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); s += d;
    out.push({ at: ['top', 'middle', 'bottom'][gy] + '-' + ['left', 'centre', 'right'][gx], ref: hex(a), img: hex(b), d: +d.toFixed(1) });
  }
  return { mean: +(s / 9).toFixed(1), regions: out };
}
/** Resample an image to w x h (bilinear, opaque). */
export function resample(img, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const fx = ((x + 0.5) * img.width) / w - 0.5, fy = ((y + 0.5) * img.height) / h - 0.5, x0 = Math.max(0, Math.floor(fx)), y0 = Math.max(0, Math.floor(fy)), x1 = Math.min(img.width - 1, x0 + 1), y1 = Math.min(img.height - 1, y0 + 1), tx = Math.max(0, fx - x0), ty = Math.max(0, fy - y0);
    for (let k = 0; k < 4; k++) {
      const v = (img.data[(y0 * img.width + x0) * 4 + k] * (1 - tx) + img.data[(y0 * img.width + x1) * 4 + k] * tx) * (1 - ty) + (img.data[(y1 * img.width + x0) * 4 + k] * (1 - tx) + img.data[(y1 * img.width + x1) * 4 + k] * tx) * ty;
      out[(y * w + x) * 4 + k] = k === 3 ? 255 : v;
    }
  }
  return { width: w, height: h, data: out };
}
/** The difference of an image to the reference: {histogram, region_mean, regions (the three worst)}. */
export function lookDifference(ref, img) {
  const r = resample(ref, img.width, img.height), rd = regionDistance(r, img);
  return { histogram: histDistance(r, img), region_mean: rd.mean, worst: rd.regions.sort((p, q) => q.d - p.d).slice(0, 3) };
}

/**
 * preview {match} on the three.js preview: render the current look (before), estimate the look from the reference,
 * render again with it (after), and return the after image beside the reference and the before image, the look
 * settings to keep, and both differences. render(args) -> the threePreview reply; loadRef() -> the reference image.
 */
export async function matchPreview(a, render, loadRef, baseParams) {
  const ref = loadRef();
  const views = a.views ?? (a.view ? [a.view] : ['game']);
  if (views.length !== 1) throw new Error('match compares one view: give views:[{yaw, pitch, perspective:true, fov}] with the reference\'s angle (or one named view)');
  const args = { ...a, views, match: undefined };
  const before = await render(args);
  if (!/^three/.test(String(before.renderer))) throw new Error(`match needs the three.js preview (${before.renderer}): run with a browser (npx playwright install chromium)`);
  const shot = (r) => { const img = decodePNG(Buffer.from(r.image)); return img; };
  const B = shot(before), refM = measureImage(resample(ref, B.width, B.height)), curM = measureImage(B);
  const cam = typeof views[0] === 'object' ? { yaw: views[0].yaw ?? 35, pitch: views[0].pitch ?? 20 } : { yaw: 35, pitch: 38 };
  const est = lookFromMeasures(refM, curM, baseParams, cam);
  const env = mergeEnv(a.env, est.env);
  const after = await render({ ...args, env });
  const A = shot(after);
  return {
    after, ref, before: B, afterImg: A,
    look_match: {
      settings: env,
      keep: `preview {name:"${a.name}", ${a.env?.preset ? `env:${JSON.stringify(env)}` : `env:${JSON.stringify(env)}`}} (or store it: update {name:"${a.name}", presentation:{look:"${env.preset ?? 'showroom'}", env:${JSON.stringify(Object.fromEntries(Object.entries(env).filter(([k]) => k !== 'preset')))}}})`,
      reference: { backdrop: refM.backdrop, exposure: refM.exposure, contrast: refM.contrast, light_screen: refM.light_screen, highlight: refM.highlight, bloom: refM.bloom },
      before: lookDifference(ref, B), after: lookDifference(ref, A),
      notes: est.notes,
    },
  };
}
/** env overrides merged one level deep over the call's env ({preset, ...}). */
function mergeEnv(env, over) {
  const out = { ...(env && typeof env === 'object' ? env : {}) };
  for (const [k, v] of Object.entries(over)) out[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...(out[k] || {}), ...v } : v;
  return out;
}
