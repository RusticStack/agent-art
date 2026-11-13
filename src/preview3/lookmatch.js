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
// Without a camera fit the estimate is from the image alone and says so. INT4: with a fitted camera (compare
// perspective's preview_view, FM1) the key direction comes from the shading instead: each reference pixel on a model
// face has a known normal, and luminance = a + n . v (least squares) gives the light direction v (lightFromShading).
import { decodePNG } from '../png.js';
import { camOf } from '../model/formcam.js';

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
  // X9: the object mask rides along (not enumerable: replies and JSON leave it out) for the lit-area score
  return Object.defineProperty({
    size: [W, H], object_px: n, object_share: +(n / (W * H)).toFixed(3),
    backdrop: { top: hex(top), horizon: hex(horizon), bottom: hex(bottom), gradient: +((lumOf(top, 0) - lumOf(bottom, 0)) / 255).toFixed(3) },
    exposure: { mean: +mean(objL).toFixed(1), p5: +pct(0.05).toFixed(1), p50: +pct(0.5).toFixed(1), p95: +pct(0.95).toFixed(1) },
    contrast: +((pct(0.95) - pct(0.05)) / 255).toFixed(3),
    light_screen: gl > 0 && gw > 0 ? { x: +(gx / gl).toFixed(3), y: +(gy / gl).toFixed(3), strength: +(gl / gw).toFixed(3) } : null,
    highlight: { color: hex(hc.map((v) => (v / hmax) * 255)), kelvin: kelvinOf(hc) },
    bloom: { saturated: +(sat / (W * H)).toFixed(4), glow: gn ? +(glow / gn / 255).toFixed(3) : 0 },
  }, 'mask', { value: mask });
}

/**
 * The look settings that move a render toward the reference: env overrides on top of the current look (sun direction
 * and colour, exposure, backdrop sky, bloom, fill), each from measureImage. cam = {yaw, pitch} of the view (degrees).
 * -> {env, notes}
 */
export function lookFromMeasures(ref, cur, base, cam = { yaw: 35, pitch: 20 }, fit = null) {
  const env = {}, notes = [];
  // X5: a low-confidence estimate does not move the key: it says so instead
  // X9: a medium one does not either (round four: a medium 0.42 estimate moved the key to 10 deg and darkened a lit wing); it fits colour, exposure and fill only
  if (fit && fit.direction && fit.confidence_level !== 'high') { env.sun = { color: ref.highlight.color }; notes.push(`light estimate confidence ${fit.confidence} (${fit.confidence_level}, from ${fit.from}): the key direction is kept, not guessed (estimated azimuth ${fit.direction.azimuth}, elevation ${fit.direction.elevation}: to try it, light:[{kind:"directional", azimuth:${fit.direction.azimuth}, elevation:${fit.direction.elevation}, shadow:true}]); set the key by eye (light:[{kind:"directional", azimuth, elevation}]) or add ground:<y m> so the cast shadow is read`); }
  else if (fit && fit.direction) {   // X3: estimateLight (cast shadow and / or facet shading through the fitted camera)
    const d = fit.direction;
    env.sun = { azimuth: d.azimuth, elevation: d.elevation, color: ref.highlight.color };
    notes.push(`key light from the ${fit.from} seen through the fitted camera (azimuth ${d.azimuth}, elevation ${d.elevation} deg, confidence ${fit.confidence_level} ${fit.confidence})`);
    // the look's own lights must not outshine the estimated key: its rim is held under half the key when the
    // reference shows a dominant key (key / fill 3 or more)
    const sunI = base.sun?.intensity ?? 3, rimI = base.rim?.intensity ?? 0;
    if (fit.key_fill && fit.key_fill >= 3 && rimI > sunI * 0.45) { env.rim = { intensity: +(sunI * 0.35).toFixed(2) }; notes.push(`rim lowered ${rimI} -> ${env.rim.intensity}: the reference's key dominates (key / fill ${fit.key_fill})`); }
    if (fit.softness !== null && fit.softness !== undefined && base.shadow) env.shadow = { softness: +(1 + fit.softness * 9).toFixed(1) };
  } else if (fit && fit.azimuth !== undefined) {   // INT4: the fitted camera's shading gives the key direction in the world
    env.sun = { azimuth: fit.azimuth, elevation: fit.elevation, color: ref.highlight.color };
    notes.push(`key light from the shading seen through the fitted camera (azimuth ${fit.azimuth}, elevation ${fit.elevation} deg; ${fit.pixels} px, fit r2 ${fit.r2})`);
  } else if (ref.light_screen && ref.light_screen.strength > 0.08) {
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
/**
 * X9: the lit-area score: inside the subject mask, the share of pixels where the image and the reference agree on lit
 * (above that image's own mean luminance in the mask) vs dark. 0.5 = no agreement, 1 = the same faces lit.
 */
export function litScore(ref, img, mask) {
  const r = ref.width === img.width && ref.height === img.height ? ref : resample(ref, img.width, img.height);
  const lr = [], li = [];
  for (let k = 0; k < mask.length; k++) if (mask[k]) { lr.push(lumOf(r.data, k * 4)); li.push(lumOf(img.data, k * 4)); }
  if (lr.length < 20) return 1;
  const avg = (v) => v.reduce((s, x) => s + x, 0) / v.length, mr = avg(lr), mi = avg(li);
  let agree = 0; for (let k = 0; k < lr.length; k++) if ((lr[k] > mr) === (li[k] > mi)) agree++;
  return +(agree / lr.length).toFixed(3);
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
export async function matchPreview(a, render, loadRef, baseParams, fitLight = null) {
  const ref = loadRef();
  const views = a.views ?? (a.view ? [a.view] : ['game']);
  if (views.length !== 1) throw new Error('match compares one view: give views:[{yaw, pitch, perspective:true, fov}] with the reference\'s angle (or one named view)');
  // X2: rendered at the reference's aspect ratio (a square render of a placed camera cropped its sides, so the scores
  // compared different framing); the longer side at most 1024 px unless size is given
  const k = Math.min(1, 1024 / Math.max(ref.width, ref.height));
  const sized = a.size !== undefined || a.width !== undefined || a.height !== undefined ? {} : { size: [Math.round(ref.width * k), Math.round(ref.height * k)] };
  const args = { ...a, ...sized, views, match: undefined };
  const before = await render(args);
  if (!/^three/.test(String(before.renderer))) throw new Error(`match needs the three.js preview (${before.renderer}): run with a browser (npx playwright install chromium)`);
  const shot = (r) => { const img = decodePNG(Buffer.from(r.image)); return img; };
  const B = shot(before), refM = measureImage(resample(ref, B.width, B.height)), curM = measureImage(B);
  const cam = typeof views[0] === 'object' ? { yaw: views[0].yaw ?? 35, pitch: views[0].pitch ?? 20 } : { yaw: 35, pitch: 38 };
  const fit = fitLight ? fitLight(ref) : null;   // INT4: a fitted camera's shading, when the view is one
  const est = lookFromMeasures(refM, curM, baseParams, cam, fit);
  const env = mergeEnv(a.env, est.env);
  let after = await render({ ...args, env });
  let A = shot(after);
  // X5: keep the better of before / after (histogram distance to the reference); a worse suggestion is not applied
  const dB = lookDifference(ref, B), dA = lookDifference(ref, A);
  let kept = 'after', settings = env, tried = null;
  if (dA.histogram > dB.histogram + 1e-4) {
    const env2 = est.env.exposure !== undefined ? mergeEnv(a.env, { exposure: est.env.exposure }) : null;
    const r2 = env2 ? await render({ ...args, env: env2 }) : null, A2 = r2 ? shot(r2) : null, d2 = A2 ? lookDifference(ref, A2) : null;
    tried = d2 ? { exposure_only: d2.histogram } : null;
    if (d2 && d2.histogram < dB.histogram - 1e-4) { kept = 'after (exposure only)'; settings = env2; after = r2; A = A2; }
    else { kept = 'before'; settings = a.env ?? {}; after = before; A = B; }
  }
  // X9: the lit-area score (where the subject is lit vs dark, against the reference) must not drop: a moved key that
  // darkens a face the reference shows lit is taken back (the key direction kept, the rest of the settings tried)
  const mask = measureImage(B).mask, litB = litScore(ref, B, mask);
  let litA = kept === 'before' ? litB : litScore(ref, A, mask), litNote = null;
  if (kept !== 'before' && litA < litB - 0.01 && settings.sun && (settings.sun.azimuth !== undefined || settings.sun.elevation !== undefined)) {
    const { azimuth: _az, elevation: _el, ...sunRest } = settings.sun;
    const env3 = { ...settings, sun: sunRest };
    const r3 = await render({ ...args, env: env3 }), A3 = shot(r3), lit3 = litScore(ref, A3, mask);
    if (lit3 >= litB - 0.01 && lookDifference(ref, A3).histogram <= dB.histogram + 1e-4) { litNote = `the moved key lit less of the subject where the reference is lit (lit-area ${litA} vs ${litB} before): key direction kept, the other settings applied (${lit3})`; kept = 'after (key kept)'; settings = env3; after = r3; A = A3; litA = lit3; }
    else { litNote = `the moved key lit less of the subject where the reference is lit (lit-area ${litA} vs ${litB} before): kept before`; kept = 'before'; settings = a.env ?? {}; after = before; A = B; litA = litB; }
  }
  return {
    after, ref, before: B, afterImg: A,
    look_match: {
      settings, kept, ...(kept !== 'after' ? { suggested: env, kept_note: `the suggested settings scored worse than the starting look (histogram ${dB.histogram} before, ${dA.histogram} with them${tried ? `, ${tried.exposure_only} with only the exposure` : ''}): kept ${kept}` } : {}),
      keep: `preview {name:"${a.name}", env:${JSON.stringify(settings)}} (or store it: update {name:"${a.name}", presentation:{look:"${settings.preset ?? a.look ?? 'showroom'}", env:${JSON.stringify(Object.fromEntries(Object.entries(settings).filter(([k]) => k !== 'preset')))}}})`,
      reference: { backdrop: refM.backdrop, exposure: refM.exposure, contrast: refM.contrast, light_screen: refM.light_screen, highlight: refM.highlight, bloom: refM.bloom },
      before: dB, after: dA, ...(kept !== 'after' ? { kept_difference: lookDifference(ref, A) } : {}),
      lit_area: { before: litB, after: litA, ...(litNote ? { note: litNote } : {}) },
      notes: fitLight && !(fit && (fit.direction || fit.azimuth !== undefined)) ? [...est.notes, 'the fitted camera named no clear light (see light_estimate.not_estimated): the image gradients were used'] : est.notes,
      key_from: fit && fit.direction ? `fitted camera ${fit.from}` : fit && fit.azimuth !== undefined ? 'fitted camera shading' : 'image gradients',
      ...(fit && fit.not_estimated ? { light_estimate: lightReply(fit, refM) } : {}),
    },
  };
}
/**
 * INT4: the key light direction from a fitted camera. T = the model's triangles (metres, 9 numbers each, the frame the
 * preview's placed cameras use), view = {pos, look, up?, fov (vertical), offset?} (compare's preview_view), ref = the
 * reference image. The faces are rasterised through the camera; every reference pixel inside a face (one pixel in from
 * its edges) gives luminance against the face normal; luminance = a + n . v by least squares, v = the light direction.
 * -> {azimuth, elevation (deg, the env sun convention: dir = [cos e sin a, sin e, cos e cos a]), pixels, r2} | null
 * (under 60 usable pixels, faces facing too few directions, or no shading that a light explains).
 */
export function lightFromShading(T, view, ref, size = 200) {
  const s = Math.min(1, size / Math.max(ref.width, ref.height)), W = Math.max(8, Math.round(ref.width * s)), H = Math.max(8, Math.round(ref.height * s));
  const cam = camOf({ ...view, size: [W, H] }), n = T.length / 9;
  const zb = new Float64Array(W * H).fill(Infinity), id = new Int32Array(W * H).fill(-1), N = new Float64Array(n * 3);
  for (let t = 0; t < n; t++) {
    const o = t * 9, A = [T[o], T[o + 1], T[o + 2]], B = [T[o + 3], T[o + 4], T[o + 5]], C = [T[o + 6], T[o + 7], T[o + 8]];
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    let nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0];
    const nl = Math.hypot(nx, ny, nz); if (nl < 1e-12) continue;
    nx /= nl; ny /= nl; nz /= nl;
    // the side the camera sees (a mesh without consistent winding still gives the visible normal)
    if (nx * (cam.pos[0] - A[0]) + ny * (cam.pos[1] - A[1]) + nz * (cam.pos[2] - A[2]) < 0) { nx = -nx; ny = -ny; nz = -nz; }
    N[t * 3] = nx; N[t * 3 + 1] = ny; N[t * 3 + 2] = nz;
    const p = [cam.project(A), cam.project(B), cam.project(C)];
    if (p.some((q) => !q)) continue;
    const d = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
    if (Math.abs(d) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(p[0][0], p[1][0], p[2][0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(p[0][0], p[1][0], p[2][0])));
    const y0 = Math.max(0, Math.floor(Math.min(p[0][1], p[1][1], p[2][1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(p[0][1], p[1][1], p[2][1])));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((p[1][0] - px) * (p[2][1] - py) - (p[2][0] - px) * (p[1][1] - py)) / d, w1 = ((p[2][0] - px) * (p[0][1] - py) - (p[0][0] - px) * (p[2][1] - py)) / d, w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const z = w0 * p[0][2] + w1 * p[1][2] + w2 * p[2][2], q = y * W + x;
      if (z < zb[q]) { zb[q] = z; id[q] = t; }
    }
  }
  // per visible face: pixel count, mean luminance (interior pixels only: the four neighbours on the same face)
  const cnt = new Float64Array(n), sum = new Float64Array(n), sum2 = new Float64Array(n);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const q = y * W + x, t = id[q];
    if (t < 0 || id[q - 1] !== t || id[q + 1] !== t || id[q - W] !== t || id[q + W] !== t) continue;
    const rx = Math.min(ref.width - 1, Math.floor(((x + 0.5) * ref.width) / W)), ry = Math.min(ref.height - 1, Math.floor(((y + 0.5) * ref.height) / H)), ri = (ry * ref.width + rx) * 4;
    if (ref.data[ri + 3] < 128) continue;
    const Lm = lumOf(ref.data, ri) / 255;
    cnt[t]++; sum[t] += Lm; sum2[t] += Lm * Lm;
  }
  const F = [], dirs = new Set();
  let total = 0;
  for (let t = 0; t < n; t++) if (cnt[t]) { F.push({ w: cnt[t], m: sum[t] / cnt[t], nx: N[t * 3], ny: N[t * 3 + 1], nz: N[t * 3 + 2] }); total += cnt[t]; dirs.add(`${Math.round(N[t * 3] * 4)},${Math.round(N[t * 3 + 1] * 4)},${Math.round(N[t * 3 + 2] * 4)}`); }
  if (total < 60 || dirs.size < 3) return null;
  // lum = a + b * max(0, n . L): linear in (a, b) for a given L; L searched over the sphere (5 deg), then refined (1 deg).
  // The clamp keeps faces turned away from the key (all at the fill level) from bending the direction.
  let mw = 0, mm = 0; for (const f of F) { mw += f.w; mm += f.w * f.m; } mm /= mw;
  let sst = 0; for (const f of F) sst += f.w * (f.m - mm) ** 2;
  if (sst < 1e-6 * mw) return null;
  const fitAt = (az, el) => {
    const ar = (az * Math.PI) / 180, er = (el * Math.PI) / 180, Lx = Math.cos(er) * Math.sin(ar), Ly = Math.sin(er), Lz = Math.cos(er) * Math.cos(ar);
    let s0 = 0, s1 = 0, s11 = 0, sy = 0, s1y = 0;
    for (const f of F) { const d = Math.max(0, f.nx * Lx + f.ny * Ly + f.nz * Lz); s0 += f.w; s1 += f.w * d; s11 += f.w * d * d; sy += f.w * f.m; s1y += f.w * d * f.m; }
    const det = s0 * s11 - s1 * s1;
    if (det < 1e-9 * s0 * s0) return null;
    const bb = (s0 * s1y - s1 * sy) / det, aa = (sy - bb * s1) / s0;
    if (!(bb > 0)) return null;
    let sse = 0; for (const f of F) { const d = Math.max(0, f.nx * Lx + f.ny * Ly + f.nz * Lz); sse += f.w * (f.m - aa - bb * d) ** 2; }
    return { az, el, sse };
  };
  let best = null;
  for (let el = -85; el <= 85; el += 5) for (let az = 0; az < 360; az += 5) { const r = fitAt(az, el); if (r && (!best || r.sse < best.sse)) best = r; }
  if (!best) return null;
  for (let step = 2; step >= 0.5; step /= 2) {
    let moved = true;
    while (moved) {
      moved = false;
      for (const [da, de] of [[step, 0], [-step, 0], [0, step], [0, -step]]) { const r = fitAt((best.az + da + 360) % 360, Math.max(-89, Math.min(89, best.el + de))); if (r && r.sse < best.sse - 1e-12) { best = r; moved = true; } }
    }
  }
  const r2 = Math.max(0, 1 - best.sse / sst);
  if (r2 < 0.2) return null;
  return { azimuth: +(((best.az % 360) + 360) % 360).toFixed(1), elevation: +Math.max(5, Math.min(85, best.el)).toFixed(1), pixels: total, r2: +r2.toFixed(3) };
}
/** X3: the compact light estimate of a match reply (estimateLight without its per-method detail). */
function lightReply(f, refM) {
  return {
    ...(f.direction ? { direction: f.direction } : {}), confidence: f.confidence, confidence_level: f.confidence_level, from: f.from,
    key_fill: f.key_fill, shadow_softness: f.softness, kelvin: refM.highlight.kelvin, color: refM.highlight.color,
    ...(f.material ? { material: f.material } : {}),
    ...(f.falloff ? { falloff: f.falloff } : {}), ...(f.receiver ? { receiver: f.receiver } : {}), ...(f.direction_dir ? { dir: f.direction_dir } : {}), ...(f.ground_parts ? { ground_parts: f.ground_parts } : {}),
    ...(f.shadow && f.shadow.overlap !== undefined ? { shadow: { overlap: f.shadow.overlap, confidence: f.shadow.confidence, shadow_px: f.shadow.shadow_px } } : {}),
    ...(f.shading && f.shading.r2 !== undefined ? { shading: { r2: f.shading.r2, confidence: f.shading.confidence, pixels: f.shading.pixels } } : {}),
    ...(f.notes.length ? { notes: f.notes } : {}), not_estimated: f.not_estimated,
  };
}
/** env overrides merged one level deep over the call's env ({preset, ...}). */
function mergeEnv(env, over) {
  const out = { ...(env && typeof env === 'object' ? env : {}) };
  for (const [k, v] of Object.entries(over)) out[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...(out[k] || {}), ...v } : v;
  return out;
}
