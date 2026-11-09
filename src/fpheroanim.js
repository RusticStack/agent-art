// Hero-pose animation, frame output and the composed-frame critique (art_fp animate / composite /
// critique). Clips move the painted pose drawings with transform presets (recoil kick + settle with a
// readable amplitude, idle breathing, sway, walk bob, draw) eased between keys, and switch drawings
// only at authored key poses (reload / ADS / inspect keys: the drawing in between is carried by the
// transform that lines its grip and muzzle up with the next key's). Frames go out as a PNG sequence,
// an animated GIF and a manifest with per-frame sockets (muzzle, eject, sight, grip, support, mag) and
// events (shot, eject, mag_out, mag_in), with fx (muzzle flash, casing on "eject", smoke) attached at
// the sockets. The critique looks at the composed frames the way a player would.
import fs from 'node:fs';
import path from 'node:path';
import { encodePNG } from './png.js';
import { encodeGIF } from './gif.js';
import { packImages } from './sheet.js';
import { upscale } from './pixelops.js';
import { parseColor } from './color.js';
import { checkName } from './util.js';
import { normFx, renderFx } from './fx/render.js';
import { heroOf, posesOf, designOf, layerImg, withAxes, boreOf, POSE_LAYERS, WRIST_WARN, WRIST_FAIL, dirOf, angOf, sub, add, mul, unit, len, perp } from './fphero.js';

const D2R = Math.PI / 180;
const r1 = (v) => Math.round(v * 10) / 10;
export const HERO_CLIPS = ['idle', 'fire', 'reload', 'ads', 'inspect', 'walk', 'draw'];
const EASE = { linear: (u) => u, smooth: (u) => u * u * (3 - 2 * u), in: (u) => u * u, out: (u) => 1 - (1 - u) * (1 - u), step: (u) => (u >= 1 ? 1 : 0) };

// ---------- transforms (similarity about a pivot): x' = p + R(rot) * scale * (x - p) + t ----------
const ID = { x: 0, y: 0, rot: 0, scale: 1 };
export function applyT(T, p, q) {
  const c = Math.cos(T.rot * D2R) * T.scale, s = Math.sin(T.rot * D2R) * T.scale, dx = q[0] - p[0], dy = q[1] - p[1];
  return [p[0] + c * dx - s * dy + T.x, p[1] + s * dx + c * dy + T.y];
}
/** T2 after T1 (same pivot). */
function compose(T2, T1) {
  const c = Math.cos(T2.rot * D2R) * T2.scale, s = Math.sin(T2.rot * D2R) * T2.scale;
  return { x: c * T1.x - s * T1.y + T2.x, y: s * T1.x + c * T1.y + T2.y, rot: T1.rot + T2.rot, scale: T1.scale * T2.scale };
}
/** The transform taking drawing A's grip / muzzle onto drawing B's (identity without both). */
function align(A, B, p) {
  if (!A?.grip || !A?.muzzle || !B?.grip || !B?.muzzle) return { ...ID };
  const va = sub(A.muzzle.at, A.grip.at), vb = sub(B.muzzle.at, B.grip.at);
  const rot = angOf(vb) - angOf(va), T = { x: 0, y: 0, rot: ((rot + 540) % 360) - 180, scale: len(vb) / (len(va) || 1) };
  const q = applyT(T, p, A.grip.at);
  return { ...T, x: B.grip.at[0] - q[0], y: B.grip.at[1] - q[1] };
}
const lerpT = (a, b, u) => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, rot: a.rot + (((b.rot - a.rot + 540) % 360) - 180) * u, scale: a.scale + (b.scale - a.scale) * u });
const tOf = (k) => ({ x: Number(k.x ?? 0), y: Number(k.y ?? 0), rot: Number(k.rot ?? 0), scale: Number(k.scale ?? 1) });

// ---------- pose drawings ----------
const IMG = new Map();
function poseData(doc) {
  const key = `${doc.name}@${doc.version}:${doc.updated}`;
  if (IMG.has(key)) return IMG.get(key);
  const layers = {};
  for (const L of POSE_LAYERS) {
    const img = layerImg(doc, L);
    if (!img) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, n = 0;
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (img.data[(y * img.width + x) * 4 + 3] >= 128) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (n) layers[L] = { ...img, n, bounds: [x0, y0, x1 + 1, y1 + 1], big: null };
  }
  const m = heroOf(doc);
  // arms (and the stock) reach past the frame edge: a moved pose (ads, inspect, reload tilt) continues them
  // along the forearm / the bore instead of showing the cut
  const ext = Object.values(m.hands || {}).filter((h) => h.wrist && h.entry).map((h) => ({ o: h.wrist, dir: unit(sub(h.entry, h.wrist)), r: 4.4 * (h.scale || 4.2) + 1, aMin: 0.45 * len(sub(h.entry, h.wrist)) }));
  for (const L of ['front', 'back']) if (layers[L] && ext.length) layers[L].ext = ext;
  const an = withAxes(m.anchors || {});
  if (layers.gun && an.grip && an.muzzle) { const x = exitRuns(layers.gun, unit(sub(an.grip.at, an.muzzle.at))); if (x) { layers.gun.exit = x; layers.gun.ext = []; } }
  const r = { name: doc.name, pose: m.pose, W: doc.width, H: doc.height, layers, anchors: withAxes(m.anchors || {}), hands: m.hands || {} };
  if (IMG.size > 64) IMG.clear();
  IMG.set(key, r);
  return r;
}
/** Draw one layer through T (integer shift when there is no rotation / scale, else RotSprite from a Scale2x x4 source). */
/** How the gun leaves the frame (the stock): the opaque runs on its exit edge, each with its own slope measured
 * against the matching run 16 px inside (two stock bars keep their own angles); null when nothing crosses it. */
function exitRuns(L, fb) {
  const { width: Wd, height: Hd, data } = L;
  const ex = Math.abs(fb[0]) >= Math.abs(fb[1]) ? (fb[0] > 0 ? 'r' : 'l') : fb[1] > 0 ? 'b' : 't', vert = ex === 'r' || ex === 'l', n = vert ? Hd : Wd;
  const at = (k, t) => { const x = vert ? (ex === 'r' ? Wd - 1 - k : k) : t, y = vert ? t : ex === 'b' ? Hd - 1 - k : k; return data[(y * Wd + x) * 4 + 3] >= 128; };
  const runs = (k) => { const r = []; let a = -1; for (let t = 0; t <= n; t++) { const o = t < n && at(k, t); if (o && a < 0) a = t; if (!o && a >= 0) { r.push([a, t - 1]); a = -1; } } return r; };
  const K = 16, edge = runs(0), inner = runs(K);
  if (!edge.length) return null;
  const m0 = vert ? fb[1] / Math.abs(fb[0]) : fb[0] / Math.abs(fb[1]);
  return { ex, vert, runs: edge.map(([a, b]) => {
    const c = (a + b) / 2, pred = c - m0 * K;
    let best = null; for (const [a2, b2] of inner) { const c2 = (a2 + b2) / 2; if (!best || Math.abs(c2 - pred) < Math.abs(best - pred)) best = c2; }
    const m = best !== null && Math.abs(best - pred) <= K * 0.8 ? (c - best) / K : m0;
    return { a, b, m };
  }) };
}
/** Gun pixel continuing the stock past the exit edge (-1: none). */
function gunExt(L, u, v) {
  const X = L.exit, Wd = L.width, Hd = L.height;
  const depth = X.ex === 'r' ? u - (Wd - 1) : X.ex === 'l' ? -u : X.ex === 'b' ? v - (Hd - 1) : -v;
  if (depth <= 0) return -1;
  const t = X.vert ? v : u;
  for (const r of X.runs) {
    const t0 = t - r.m * depth;
    if (t0 < r.a - 0.5 || t0 > r.b + 0.5) continue;
    const e = Math.max(r.a, Math.min(r.b, Math.round(t0)));
    const x = X.vert ? (X.ex === 'r' ? Wd - 1 : 0) : e, y = X.vert ? e : X.ex === 'b' ? Hd - 1 : 0;
    return (y * Wd + x) * 4;
  }
  return -1;
}
/** Source pixel for a point outside the drawing on a continued layer (-1: none): walk back along the nearest
 * forearm / the stock into the frame and take what crosses the edge; a forearm the frame clips lengthwise
 * takes the nearest pixel of its last in-frame cross-section (the underside stays in shadow). */
function extSample(L, u, v) {
  if (L.exit) return gunExt(L, u, v);
  const Wd = L.width, Hd = L.height, inside = (x, y) => x >= 0 && y >= 0 && x < Wd && y < Hd;
  const op = (x, y) => { x = Math.floor(x); y = Math.floor(y); if (!inside(x, y)) return -1; const s = (y * Wd + x) * 4; return L.data[s + 3] >= 128 ? s : -1; };
  let best = null, bd = Infinity;
  for (const e of L.ext) {
    const q = [u - e.o[0], v - e.o[1]], along = q[0] * e.dir[0] + q[1] * e.dir[1], w = -q[0] * e.dir[1] + q[1] * e.dir[0];
    if (along < 0 || (e.r && Math.abs(w) > e.r)) continue;
    const d = e.r ? Math.abs(w) : 0;
    if (d < bd) { bd = d; best = { e, along, w }; }
  }
  if (!best) return -1;
  const { e, along, w } = best, [dx, dy] = e.dir, nx = -dy, ny = dx;
  const aMin = e.aMin || 0;
  for (let a = along; a >= aMin; a -= 1) {
    const x = e.o[0] + dx * a + nx * w, y = e.o[1] + dy * a + ny * w;
    if (!inside(x, y)) continue;
    const s = op(x, y);
    if (s >= 0 && e.r) { const s2 = a - 2 >= aMin ? op(x - dx * 2, y - dy * 2) : -1; return s2 >= 0 ? s2 : s; } // the sleeve (2 px in: past an edge outline)
  }
  if (!e.r) return -1;
  // forearm clipped lengthwise by the frame: nearest opaque pixel of the sleeve cross-section past the cuff
  for (let k = 0; k <= e.r * 2; k++) {
    const ww = w - Math.sign(w) * k;
    if (Math.sign(ww) !== Math.sign(w) && k > 0) break;
    const x = e.o[0] + dx * aMin + nx * ww, y = e.o[1] + dy * aMin + ny * ww;
    const s = op(x, y);
    if (s >= 0) return s;
  }
  return -1;
}
function drawLayer(out, mask, W, H, L, T, p) {
  const plain = Math.abs(T.rot) < 0.05 && Math.abs(T.scale - 1) < 0.002;
  if (plain) {
    const ox = Math.round(T.x), oy = Math.round(T.y), [x0, y0, x1, y1] = L.bounds;
    for (let y = y0; y < y1; y++) { const Y = y + oy; if (Y < 0 || Y >= H) continue; for (let x = x0; x < x1; x++) { const X = x + ox; if (X < 0 || X >= W) continue; const s = (y * L.width + x) * 4; if (L.data[s + 3] < 128) continue; const o = Y * W + X; out.set(L.data.subarray(s, s + 4), o * 4); out[o * 4 + 3] = 255; if (mask) mask[o] = 1; } }
    if (L.ext && (ox || oy)) for (let Y = 0; Y < H; Y++) for (let X = 0; X < W; X++) {
      const u = X - ox, v = Y - oy;
      if (u >= 0 && v >= 0 && u < L.width && v < L.height) continue;
      const s = extSample(L, u + 0.5, v + 0.5);
      if (s < 0) continue;
      const o = Y * W + X; out.set(L.data.subarray(s, s + 4), o * 4); out[o * 4 + 3] = 255; if (mask) mask[o] = 1;
    }
    return;
  }
  if (!L.big) L.big = upscale(L.data, L.width, L.height, 4);
  const B = L.big, k = 4;
  const cs = [[L.bounds[0], L.bounds[1]], [L.bounds[2], L.bounds[1]], [L.bounds[0], L.bounds[3]], [L.bounds[2], L.bounds[3]]].map((q) => applyT(T, p, q));
  const all = !!L.ext;
  const xa = all ? 0 : Math.max(0, Math.floor(Math.min(...cs.map((q) => q[0])))), xb = all ? W - 1 : Math.min(W - 1, Math.ceil(Math.max(...cs.map((q) => q[0]))));
  const ya = all ? 0 : Math.max(0, Math.floor(Math.min(...cs.map((q) => q[1])))), yb = all ? H - 1 : Math.min(H - 1, Math.ceil(Math.max(...cs.map((q) => q[1]))));
  const c = Math.cos(-T.rot * D2R) / T.scale, s = Math.sin(-T.rot * D2R) / T.scale;
  for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
    const dx = x + 0.5 - p[0] - T.x, dy = y + 0.5 - p[1] - T.y;
    const u = p[0] + c * dx - s * dy, v = p[1] + s * dx + c * dy;
    const U = Math.floor(u * k), V = Math.floor(v * k);
    let src = B.data, si;
    if (U < 0 || V < 0 || U >= B.width || V >= B.height) {
      if (!all) continue;
      si = extSample(L, u, v);
      if (si < 0) continue;
      src = L.data;
    } else {
      si = (V * B.width + U) * 4;
      if (B.data[si + 3] < 128) continue;
    }
    const o = y * W + x;
    out[o * 4] = src[si]; out[o * 4 + 1] = src[si + 1]; out[o * 4 + 2] = src[si + 2]; out[o * 4 + 3] = 255;
    if (mask) mask[o] = 1;
  }
}

// ---------- clips ----------
/** The pivot of a set: the hip grip (recoil / tilts turn about the trigger hand). */
const pivotOf = (hip) => hip.anchors.pivot?.at || hip.anchors.grip?.at || [hip.W * 0.75, hip.H * 0.85];
/** Preset clips of a set as key lists (overridable: clips:{fire:{kick, rise, frames, fps}, reload:{keys:[...]}}). */
export function presetClip(name, ctx, o = {}) {
  const { W, H, hip, has, sign, kickDir } = ctx;
  const fps = o.fps;
  if (o.keys) return { fps: fps ?? 12, loop: !!o.loop, keys: o.keys, wave: o.wave, events: o.events };
  if (name === 'idle') {
    const n = o.frames ?? 24, amp = o.amp ?? Math.max(1, Math.round(H / 100));
    return { fps: fps ?? 12, loop: true, keys: [{ f: 0, pose: 'hip' }, { f: n - 1, pose: 'hip' }], wave: { y: [amp, n, 'breathe'], x: [Math.max(1, Math.round(amp / 2)), n * 2] } };
  }
  if (name === 'walk') {
    const n = o.frames ?? 16, amp = o.amp ?? Math.max(2, Math.round(H / 60));
    return { fps: fps ?? 12, loop: true, keys: [{ f: 0, pose: 'hip' }, { f: n - 1, pose: 'hip' }], wave: { x: [amp, n], y: [Math.round(amp * 0.8), n / 2, 'abs'] } };
  }
  if (name === 'fire') {
    const kick = o.kick ?? Math.max(5, Math.round(W * 0.028)), rise = o.rise ?? 4, shots = Math.max(1, Math.min(6, o.shots ?? 1));
    const AMP = [0.75, 1, 0.82, 0.58, 0.36, 0.18, 0.04, -0.07, -0.03, 0, 0, 0];
    const keys = [], events = [];
    for (let sI = 0; sI < shots; sI++) AMP.forEach((a, i) => {
      if (shots > 1 && sI < shots - 1 && i > 6) return;
      const f = keys.length;
      keys.push({ f, pose: i < 2 && has.has('fire') ? 'fire' : 'hip', x: kickDir[0] * kick * a, y: kickDir[1] * kick * a, rot: sign * rise * Math.max(0, a), scale: 1 + 0.02 * Math.max(0, a), ease: 'linear' });
      if (i === 0) events.push({ f, e: 'shot' });
      if (i === 1) events.push({ f, e: 'eject' });
    });
    return { fps: fps ?? 24, loop: false, keys, events };
  }
  if (name === 'ads') {
    if (has.has('ads')) return { fps: fps ?? 12, loop: false, keys: [{ f: 0, pose: 'hip' }, { f: 6, pose: 'ads', ease: 'smooth' }, { f: 14, pose: 'ads' }, { f: 20, pose: 'hip', ease: 'smooth' }] };
    const sight = hip.anchors.sight?.at || hip.anchors.muzzle?.at, p = pivotOf(hip), sc = 1.1;
    const t = sight ? sub([W / 2, H / 2], add(p, mul(sub(sight, p), sc))) : [0, 0];
    return { fps: fps ?? 12, loop: false, synth: 'no "ads" pose: the hip drawing is moved so its sight sits on the crosshair (paint an "ads" pose for a real sight picture)', keys: [{ f: 0, pose: 'hip' }, { f: 6, pose: 'hip', x: t[0], y: t[1], scale: sc, ease: 'smooth' }, { f: 14, pose: 'hip', x: t[0], y: t[1], scale: sc }, { f: 20, pose: 'hip', ease: 'smooth' }] };
  }
  if (name === 'inspect') {
    if (has.has('inspect')) return { fps: fps ?? 12, loop: false, keys: [{ f: 0, pose: 'hip' }, { f: 8, pose: 'inspect', ease: 'smooth' }, { f: 14, pose: 'inspect', y: -1 }, { f: 22, pose: 'inspect' }, { f: 30, pose: 'hip', ease: 'smooth' }] };
    const k = { pose: 'hip', x: -W * 0.12, y: -H * 0.05, rot: -sign * 14, scale: 1.06 };
    return { fps: fps ?? 12, loop: false, synth: 'no "inspect" pose: the hip drawing is turned and brought in (paint an "inspect" pose to show another side)', keys: [{ f: 0, pose: 'hip' }, { f: 8, ...k, ease: 'smooth' }, { f: 14, ...k, y: k.y - 2 }, { f: 22, ...k }, { f: 30, pose: 'hip', ease: 'smooth' }] };
  }
  if (name === 'draw') return { fps: fps ?? 12, loop: false, keys: [{ f: 0, pose: 'hip', y: H * 0.7, x: W * 0.05, rot: sign * 18 }, { f: 7, pose: 'hip', y: -2, ease: 'out' }, { f: 9, pose: 'hip' }], events: [{ f: 1, e: 'draw' }] };
  if (name === 'reload') {
    const order = o.poses || [...has].filter((n) => /^reload/.test(n)).sort((a, b) => (/out/.test(a) ? 0 : /in/.test(a) ? 2 : 1) - (/out/.test(b) ? 0 : /in/.test(b) ? 2 : 1) || a.localeCompare(b));
    if (order.length) {
      const keys = [{ f: 0, pose: 'hip' }], events = [];
      // the gun still lifts and tilts toward the support hand while the authored keys play (tilt:0 holds it still)
      const tl = o.tilt ?? 1, tilt = (k) => ({ x: -W * 0.03 * tl * k, y: -H * 0.04 * tl * k, rot: sign * 6 * tl * k });
      let f = 0;
      order.forEach((pn, i) => {
        if (!has.has(pn)) throw new Error(`reload pose "${pn}" does not exist (art_fp hero {name, pose:"${pn}", from:"hip"})`);
        f += 6; keys.push({ f, pose: pn, ...tilt(1), ease: 'smooth' });
        if (/out/.test(pn)) events.push({ f, e: 'mag_out' });
        if (/in/.test(pn)) events.push({ f, e: 'mag_in' });
        f += 5; keys.push({ f, pose: pn, ...tilt(i === order.length - 1 ? 0.8 : 1.1) });
      });
      f += 6; keys.push({ f, pose: 'hip', ease: 'smooth' });
      return { fps: fps ?? 12, loop: false, keys, events };
    }
    // no reload keys: tilt + drop the magazine layer along its axis and seat a new one, on screen
    const tilt = { pose: 'hip', x: -W * 0.03, y: H * 0.1, rot: sign * 10 }, drop = H * 0.8;
    return {
      fps: fps ?? 12, loop: false, synth: 'no reload poses: the gun tilts and the "mag" layer drops out and back (paint reload_out / reload_in poses with a hand on the magazine for a real reload)',
      keys: [{ f: 0, pose: 'hip' }, { f: 5, ...tilt, ease: 'smooth', mag: { d: 0 } }, { f: 6, ...tilt, mag: { d: 2 } }, { f: 10, ...tilt, mag: { d: drop }, ease: 'in' }, { f: 11, ...tilt, mag: { d: drop, hidden: true } }, { f: 14, ...tilt, mag: { d: drop * 0.7 } }, { f: 19, ...tilt, mag: { d: 0 }, ease: 'out' }, { f: 20, ...tilt, y: tilt.y - 3, mag: { d: 0 } }, { f: 26, pose: 'hip', ease: 'smooth' }],
      events: [{ f: 6, e: 'mag_out' }, { f: 19, e: 'mag_in' }],
    };
  }
  throw new Error(`clip "${name}" has no preset (${HERO_CLIPS.join(', ')}): pass clips:{${name}:{keys:[{f, pose, x, y, rot, scale, ease, mag:{d, hidden}}], fps}}`);
}
/** Frames of a keyed clip: [{pose, T, magT, magHidden, switched}] (+ events). */
function framesOf(clip, ctx) {
  const keys = [...clip.keys].map((k) => ({ ...k, f: Math.round(Number(k.f)) })).sort((a, b) => a.f - b.f);
  if (!keys.length) throw new Error('a clip needs keys');
  let last = 'hip';
  for (const k of keys) { k.pose = k.pose || last; last = k.pose; if (!ctx.poses.has(k.pose)) throw new Error(`clip key pose "${k.pose}" does not exist (${[...ctx.poses.keys()].join(', ')})`); }
  const n = keys[keys.length - 1].f + 1;
  if (n > 240) throw new Error('a clip is at most 240 frames');
  const out = [];
  let prevPose = null;
  for (let f = 0; f < n; f++) {
    let i = keys.findIndex((k) => k.f >= f);
    const k1 = keys[i], k0 = k1.f === f || i === 0 ? k1 : keys[i - 1];
    const u = k1 === k0 ? 1 : (EASE[k1.ease || 'linear'] || EASE.linear)((f - k0.f) / (k1.f - k0.f));
    const P0 = ctx.poses.get(k0.pose), P1 = ctx.poses.get(k1.pose);
    let pose, T;
    if (k0.pose === k1.pose) { pose = k1.pose; T = lerpT(tOf(k0), tOf(k1), u); }
    else {
      // drawing A carried toward where B's key puts B (grip + muzzle lined up), switched at the midpoint
      const A2B = align(P0.anchors, P1.anchors, ctx.p), B2A = align(P1.anchors, P0.anchors, ctx.p);
      if (u < 0.5) { pose = k0.pose; T = lerpT(tOf(k0), compose(tOf(k1), A2B), u); }
      else { pose = k1.pose; T = lerpT(compose(tOf(k0), B2A), tOf(k1), u); }
    }
    // additive waves (breathing, sway, bob): whole pixels so the art never shimmers
    if (clip.wave) for (const [ax, [amp, period, kind]] of Object.entries(clip.wave)) {
      const ph = (2 * Math.PI * f) / period, v = kind === 'breathe' ? amp * (0.5 - 0.5 * Math.cos(ph)) : kind === 'abs' ? amp * Math.abs(Math.sin(ph)) : amp * Math.sin(ph);
      T[ax] += Math.round(v);
    }
    const m0 = k0.mag || {}, m1 = k1.mag || {}, d = (m0.d ?? 0) + ((m1.d ?? 0) - (m0.d ?? 0)) * u;
    const magHidden = u >= 1 ? !!m1.hidden : !!m0.hidden;
    const PP = ctx.poses.get(pose), axis = PP.anchors.mag_well?.axis ?? boreOf(PP.anchors) - 90, v = mul(dirOf(axis), d);
    const R = (q) => { const c = Math.cos(T.rot * D2R) * T.scale, s = Math.sin(T.rot * D2R) * T.scale; return [c * q[0] - s * q[1], s * q[0] + c * q[1]]; };
    const mv = R(v), magT = { ...T, x: T.x + mv[0], y: T.y + mv[1] };
    out.push({ f, pose, T, magT, magHidden, switched: prevPose !== null && pose !== prevPose });
    prevPose = pose;
  }
  return { frames: out, events: [...(clip.events || []), ...keys.filter((k) => k.e).map((k) => ({ f: k.f, e: k.e }))].sort((a, b) => a.f - b.f) };
}

// ---------- fx ----------
const FXC = new Map();
function fxSprite(spec) {
  const key = JSON.stringify(spec);
  if (!FXC.has(key)) { const o = normFx(spec), r = renderFx(o); FXC.set(key, { frames: r.frames, cell: o.cell, pivot: r.meta.pivot || [o.cell[0] / 2, o.cell[1] / 2], blend: o.blend }); if (FXC.size > 64) FXC.delete(FXC.keys().next().value); }
  return FXC.get(key);
}
function canvasSprite(engine, name, blend) {
  const d = engine.get(name), fh = d.frameHeight || d.height, n = Math.max(1, Math.floor(d.height / fh)), all = d.composite();
  const frames = [];
  for (let k = 0; k < n; k++) frames.push(all.slice(k * d.width * fh * 4, (k + 1) * d.width * fh * 4));
  return { frames, cell: [d.width, fh], pivot: [d.width / 2, fh / 2], blend };
}
function blit(out, W, H, spr, k, at) {
  const fr = spr.frames[Math.max(0, Math.min(spr.frames.length - 1, k))], [cw, ch] = spr.cell, ox = Math.round(at[0] - spr.pivot[0]), oy = Math.round(at[1] - spr.pivot[1]);
  for (let y = 0; y < ch; y++) { const Y = y + oy; if (Y < 0 || Y >= H) continue; for (let x = 0; x < cw; x++) {
    const X = x + ox; if (X < 0 || X >= W) continue;
    const s = (y * cw + x) * 4, a = fr[s + 3];
    if (!a) continue;
    const o = (Y * W + X) * 4;
    if (spr.blend === 'additive') { for (let c = 0; c < 3; c++) out[o + c] = Math.min(255, out[o + c] + (fr[s + c] * a) / 255); out[o + 3] = Math.max(out[o + 3], a); }
    else { const t = a / 255; for (let c = 0; c < 3; c++) out[o + c] = out[o + c] * (1 - t) + fr[s + c] * t; out[o + 3] = Math.max(out[o + 3], a); }
  } }
}
/** fx option -> sprites: true = built-in (rifle flash, casing, smoke); {flash, casing, smoke}: a canvas name, false, or {variant, seed}. */
function fxSet(engine, fx, cls) {
  if (fx === false) return null;
  const o = fx === true || fx === undefined ? {} : fx;
  const variant = ['pistol', 'smg', 'rifle', 'dmr', 'shotgun', 'lmg', 'sniper'].includes(cls) ? cls : 'rifle';
  const pick = (k, spec, blend) => (o[k] === false ? null : typeof o[k] === 'string' ? canvasSprite(engine, o[k], blend) : (aim) => fxSprite({ ...spec, ...(typeof o[k] === 'object' ? o[k] : {}), ...(aim !== undefined ? { aim_deg: Math.round(aim / 10) * 10 } : {}) }));
  return {
    flash: pick('flash', { type: 'muzzle', variant, view: 'fp', aims: 1 }, 'additive'),
    casing: pick('casing', { type: 'casing', variant: variant === 'shotgun' ? 'shotgun' : variant === 'pistol' || variant === 'smg' ? 'pistol' : 'rifle' }, 'alpha'),
    smoke: pick('smoke', { type: 'smoke', variant: 'muzzle' }, 'alpha'),
  };
}
const spr = (x, aim) => (typeof x === 'function' ? x(aim) : x);
/** Muzzle flash on "shot" (2 frames), casing from the eject socket on "eject" (ballistic, spinning), smoke drifting from the muzzle. */
export function applyFx(frames, events, sockets, fxs, W, H) {
  if (!fxs) return [];
  const used = [];
  for (const ev of events) {
    const f = ev.f;
    if (ev.e === 'shot' && sockets[f]?.muzzle) {
      const at = sockets[f].muzzle, aim = sockets[f].bore;
      if (fxs.flash) { const s = spr(fxs.flash, aim); blit(frames[f], W, H, s, 0, at); if (frames[f + 1]) blit(frames[f + 1], W, H, s, Math.min(2, s.frames.length - 1), sockets[f + 1]?.muzzle || at); used.push({ f, fx: 'flash' }); }
      if (fxs.smoke) { const s = spr(fxs.smoke); const dir = dirOf(aim ?? 225); for (let k = 2; k < 14 && frames[f + k]; k++) blit(frames[f + k], W, H, s, Math.min(s.frames.length - 1, Math.round(k * 1.3)), [at[0] + dir[0] * k * 0.8, at[1] + dir[1] * k * 0.8 - k * 0.9]); used.push({ f, fx: 'smoke' }); }
    }
    if (ev.e === 'eject' && sockets[f]?.eject && fxs.casing) {
      const s = spr(fxs.casing), side = sockets[f].eject_dir ?? 1;
      let p = sockets[f].eject.slice(), v = [side * W * 0.012, -H * 0.03];
      for (let k = 0; k < 14 && frames[f + k]; k++) { blit(frames[f + k], W, H, s, k % s.frames.length, p); p = add(p, v); v = [v[0] * 0.97, v[1] + H * 0.006]; if (p[1] > H + 10 || p[0] > W + 10) break; }
      used.push({ f, fx: 'casing' });
    }
  }
  return used;
}

// ---------- rendering a set ----------
export function setContext(engine, set) {
  const poses = new Map([...posesOf(engine, set)].map(([k, d]) => [k, poseData(d)]));
  if (!poses.size) throw new Error(`no hero poses in set "${set}" (art_fp hero {name:"${set}", pose:"hip"})`);
  if (!poses.has('hip')) throw new Error(`set "${set}" needs a "hip" pose (the rest pose every clip starts from): art_fp hero {name:"${set}", pose:"hip"}`);
  const hip = poses.get('hip'), W = hip.W, H = hip.H;
  for (const [n, P] of poses) if (P.W !== W || P.H !== H) throw new Error(`pose "${n}" is ${P.W}x${P.H}, hip is ${W}x${H}: every pose of a set has the frame size`);
  const p = pivotOf(hip), mz = hip.anchors.muzzle?.at;
  // recoil: back along the bore (toward the eye) + the muzzle rising
  const kickDir = mz ? unit(sub(p, mz)) : [0.6, 0.8];
  const phi = mz ? Math.atan2(mz[1] - p[1], mz[0] - p[0]) : -2.4;
  const sign = Math.cos(phi) < 0 ? 1 : -1;
  const design = designOf(engine, set);
  return { set, poses, hip, W, H, p, kickDir, sign, has: new Set(poses.keys()), class: heroOf(design)?.class || 'rifle' };
}
/** Render one clip: frames (RGBA), masks (gun / arms), per-frame sockets and the poses used. */
export function renderClip(ctx, name, spec) {
  const { W, H, p } = ctx;
  const { frames: fr, events } = framesOf(spec, ctx);
  const frames = [], gunMasks = [], armMasks = [], sockets = [];
  for (const F of fr) {
    const P = ctx.poses.get(F.pose), out = new Uint8ClampedArray(W * H * 4), gm = new Uint8Array(W * H), am = new Uint8Array(W * H);
    for (const L of POSE_LAYERS) {
      const img = P.layers[L];
      if (!img || (L === 'mag' && F.magHidden)) continue;
      drawLayer(out, L === 'gun' || L === 'mag' ? gm : am, W, H, img, L === 'mag' ? F.magT : F.T, p);
    }
    const so = { pose: F.pose };
    for (const [k, v] of Object.entries(P.anchors)) so[k] = applyT(k === 'mag' ? F.magT : F.T, p, v.at).map(r1);
    if (P.anchors.mag_well) so.mag = applyT(F.magT, p, P.anchors.mag_well.at).map(r1);
    if (!so.eject && P.anchors.grip && P.anchors.muzzle) { const g = P.anchors.grip.at, m = P.anchors.muzzle.at, n = perp(unit(sub(m, g))); const top = n[1] < 0 ? n : mul(n, -1); so.eject = applyT(F.T, p, add(add(g, mul(sub(m, g), 0.3)), mul(top, len(sub(m, g)) * 0.08))).map(r1); so.eject_guess = true; }
    if (P.anchors.muzzle) so.bore = r1(((P.anchors.muzzle.axis ?? boreOf(P.anchors)) + F.T.rot + 360) % 360);
    so.eject_dir = so.muzzle && so.grip && so.muzzle[0] < so.grip[0] ? 1 : -1;
    frames.push(out); gunMasks.push(gm); armMasks.push(am); sockets.push(so);
  }
  return { name, fps: spec.fps, loop: !!spec.loop, frames, gunMasks, armMasks, sockets, events, poses: fr.map((F) => F.pose), switched: fr.map((F) => F.switched), T: fr.map((F) => F.T), synth: spec.synth };
}

// ---------- output ----------
const pad3 = (n) => String(n).padStart(3, '0');
function zoomed(data, W, H, k) {
  if (k === 1) return data;
  const out = new Uint8ClampedArray(W * k * H * k * 4);
  for (let y = 0; y < H * k; y++) for (let x = 0; x < W * k; x++) { const s = (Math.floor(y / k) * W + Math.floor(x / k)) * 4; out.set(data.subarray(s, s + 4), (y * W * k + x) * 4); }
  return out;
}
/** Over a backdrop (+ a faint crosshair) for previews. */
export function backed(data, W, H, bg, cross = true) {
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { const a = data[i * 4 + 3] / 255; for (let c = 0; c < 3; c++) out[i * 4 + c] = data[i * 4 + c] * a + bg[c] * (1 - a); out[i * 4 + 3] = 255; }
  if (cross) { const cx = Math.floor(W / 2), cy = Math.floor(H / 2); for (const [dx, dy] of [[-4, 0], [-3, 0], [3, 0], [4, 0], [0, -4], [0, -3], [0, 3], [0, 4], [0, 0]]) { const o = ((cy + dy) * W + cx + dx) * 4; out[o] = 255; out[o + 1] = 255; out[o + 2] = 255; } }
  return out;
}
/** PNG sequence + GIF of frames -> {dir, files, gif}. */
export function writeSequence(root, name, frames, W, H, fps, { gif = true, zoom = 2, background = '#2b2f38', crosshair = true, pngs = true } = {}) {
  checkName(name, 'clip');
  const dir = path.join(root, name);
  const files = [];
  if (pngs) {
    fs.mkdirSync(dir, { recursive: true });
    frames.forEach((d, i) => { const f = path.join(dir, `${name}_${pad3(i)}.png`); fs.writeFileSync(f, encodePNG(W, H, d)); files.push(path.relative(root, f).split(path.sep).join('/')); });
  }
  let gifFile = null;
  if (gif) {
    const bg = background === null ? null : parseColor(background), k = Math.max(1, Math.min(4, Math.round(zoom)));
    const gf = frames.map((d) => ({ data: zoomed(bg ? backed(d, W, H, bg, crosshair) : d, W, H, k), delay: Math.round(1000 / fps) }));
    gifFile = path.join(root, `${name}.gif`);
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(gifFile, encodeGIF(W * k, H * k, gf, { loop: true }));
  }
  return { dir, files, gif: gifFile };
}

// ---------- critique ----------
const lum = (d, o) => 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
/** Detail per opaque pixel (colour changes between neighbours) and the share of 2x2 blocks that are one colour (doubled pixels). */
export function densityOf(data, W, H, mask) {
  let n = 0, edges = 0, blocks = 0, uni = 0;
  const same = (a, b) => data[a] === data[b] && data[a + 1] === data[b + 1] && data[a + 2] === data[b + 2];
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
    const i = y * W + x;
    if (mask ? !mask[i] : data[i * 4 + 3] < 128) continue;
    n++;
    if (!same(i * 4, (i + 1) * 4)) edges++;
    if (!same(i * 4, (i + W) * 4)) edges++;
  }
  for (const [ox, oy] of [[0, 0], [1, 1]]) for (let y = oy; y < H - 1; y += 2) for (let x = ox; x < W - 1; x += 2) {
    const i = y * W + x, ok = (j) => (mask ? mask[j] : data[j * 4 + 3] >= 128);
    if (!ok(i) || !ok(i + 1) || !ok(i + W) || !ok(i + W + 1)) continue;
    blocks++;
    if (same(i * 4, (i + 1) * 4) && same(i * 4, (i + W) * 4) && same(i * 4, (i + W + 1) * 4)) uni++;
  }
  return { px: n, detail: n ? edges / n : 0, flat_blocks: blocks ? uni / blocks : 0 };
}
function colorsIn(data, mask) { const s = new Map(); for (let i = 0; i < mask.length; i++) if (mask[i]) { const k = (data[i * 4] << 16) | (data[i * 4 + 1] << 8) | data[i * 4 + 2]; s.set(k, (s.get(k) || 0) + 1); } return s; }
/** Brightness of top edges minus bottom edges (positive = lit from above). */
function lightOf(data, W, H, mask) {
  let t = 0, tn = 0, b = 0, bn = 0;
  for (let y = 1; y < H - 1; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!mask[i]) continue; if (!mask[i - W]) { t += lum(data, (i + W) * 4); tn++; } if (!mask[i + W]) { b += lum(data, (i - W) * 4); bn++; } }
  return tn > 8 && bn > 8 ? t / tn - b / bn : 0;
}
/** Share of the union that changes between two masks after the best whole-pixel shift (<= 12 px). */
function popOf(a, b, W, H, sa, sb) {
  let best = Infinity;
  const base = sa && sb ? [Math.round(sb[0] - sa[0]), Math.round(sb[1] - sa[1])] : [0, 0];
  const pts = [];
  for (let i = 0; i < a.length; i += 1) if (a[i]) pts.push(i);
  if (!pts.length) return 0;
  const step = Math.max(1, Math.floor(pts.length / 4000));
  let bn = 0;
  for (let i = 0; i < b.length; i++) if (b[i]) bn++;
  for (let oy = -6; oy <= 6; oy += 2) for (let ox = -6; ox <= 6; ox += 2) {
    const dx = base[0] + ox, dy = base[1] + oy;
    let miss = 0, n = 0;
    for (let k = 0; k < pts.length; k += step) { const i = pts[k], x = (i % W) + dx, y = Math.floor(i / W) + dy; n++; if (x < 0 || y < 0 || x >= W || y >= H || !b[y * W + x]) miss++; }
    best = Math.min(best, miss / n);
  }
  const an = pts.length;
  return Math.min(1, best * an / Math.max(1, Math.max(an, bn)) + Math.abs(an - bn) / Math.max(an, bn));
}
/**
 * Composed-frame critique of clips -> {pass, issues:[{check, level: fail|warn, clip?, frame?, issue, fix}], metrics}.
 * clips: [{name, frames, gunMasks?, armMasks?, sockets, switched?, poses?}]; ctx: {W, H, hands?: {pose: {right, left}}, poseLayers?}
 */
export function critique(clips, ctx) {
  const { W, H } = ctx, C = [W / 2, H / 2], issues = [], metrics = {};
  const add_ = (level, check, issue, fix, where = {}) => issues.push({ level, check, ...where, issue, fix });
  const byName = Object.fromEntries(clips.map((c) => [c.name, c]));
  const base = byName.idle || clips[0];
  const opaq = (d) => { let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] >= 128) n++; return n; };
  // coverage + muzzle vs crosshair on the rest frame
  const f0 = base.frames[0], cov = opaq(f0) / (W * H);
  metrics.coverage = r1(cov * 100);
  if (cov < 0.07) add_('warn', 'coverage', `gun + arms cover ${metrics.coverage}% of the frame: it reads small and far`, 'bigger gun / hands (hero hand_px_per_cm, place.grip lower-right), or a tighter frame');
  else if (cov > 0.42) add_('warn', 'coverage', `gun + arms cover ${metrics.coverage}% of the frame: it blocks the view`, 'move the gun down / right, shorten what reaches the centre');
  const mz = base.sockets[0]?.muzzle;
  if (mz) {
    const dm = Math.hypot(mz[0] - C[0], mz[1] - C[1]);
    metrics.muzzle_to_crosshair_px = r1(dm);
    if (dm < W * 0.06) add_('warn', 'muzzle_crosshair', `the hip muzzle is ${r1(dm)} px from the crosshair: the gun covers the aim point`, 'keep the muzzle below-right of the crosshair (outside the magenta circle of the hero guides)', { clip: base.name, frame: 0 });
  }
  // arms: present, reach the frame edge, scale against the gun
  const gm0 = base.gunMasks?.[0], am0 = base.armMasks?.[0];
  if (am0) {
    let an = 0, edge = 0, gn = 0;
    for (let i = 0; i < am0.length; i++) { if (am0[i]) { an++; const x = i % W, y = (i - x) / W; if (x === 0 || y === 0 || x === W - 1 || y === H - 1) edge++; } if (gm0?.[i]) gn++; }
    metrics.arm_px = an; metrics.gun_px = gn; metrics.arm_edge_px = edge;
    if (!an) add_('fail', 'arms', 'no arms in the rest pose', 'art_fp arm {canvas:"<set>_hip", side:"right"} and side:"left"');
    else {
      if (edge < 4) add_('warn', 'forearm', 'the arms do not reach the frame edge: floating hands read as sticks', 'forearms taper from the wrist to the frame edge (art_fp arm leaves them at the edge)');
      const ratio = gn ? an / gn : 1;
      metrics.arm_to_gun = r1(ratio * 100) / 100;
      if (ratio < 0.22) add_('warn', 'hand_scale', `arms are ${Math.round(ratio * 100)}% of the gun's pixels: hands look tiny next to the gun`, 'bigger hands (hand_px_per_cm), forearms with mass');
    }
  }
  // hands: wrist bend and thumb side
  for (const [pose, hs] of Object.entries(ctx.hands || {})) for (const [side, h] of Object.entries(hs || {})) {
    if (h.bend > WRIST_FAIL) add_('fail', 'wrist', `${side} wrist in "${pose}" bent ${h.bend} deg (limit ${WRIST_FAIL})`, 'line the forearm up with the hand: art_fp arm without entry, or move the entry along the hand axis');
    else if (h.bend > WRIST_WARN) add_('warn', 'wrist', `${side} wrist in "${pose}" bent ${h.bend} deg`, 'straighten the forearm toward the hand axis');
    if (h.thumb && h.thumb !== 'near') add_('warn', 'thumb', `${side} thumb in "${pose}" is on the far side of the grip`, 'the thumb of a gripping hand is on the side facing the camera');
  }
  // per pose layers: detail, flat fills, doubled pixels, light direction
  for (const [pose, L] of Object.entries(ctx.poseLayers || {})) {
    const g = L.gun, a = L.arms;
    if (g && g.px > 50) {
      if (g.colors < 6) add_('warn', 'low_detail', `the gun in "${pose}" has ${g.colors} colours`, 'a 4-5 tone ramp per material, light from the upper left, highlights on edges facing the light');
      if (g.top_color_share > 0.45) add_('warn', 'low_detail', `one colour fills ${Math.round(g.top_color_share * 100)}% of the gun in "${pose}" (flat)`, 'break big flats with form shading, panel lines, wear');
      if (g.flat_blocks > 0.93) add_('warn', 'pixel_density', `the gun in "${pose}" looks drawn at 2x (doubled pixels)`, 'draw at frame resolution: one art pixel = one frame pixel');
    }
    if (g && a && g.px > 50 && a.px > 50) {
      const hi = Math.max(g.detail, a.detail), lo = Math.min(g.detail, a.detail) || 0.01;
      if (hi / lo > 2.4) add_('warn', 'pixel_density', `detail density differs ${r1(hi / lo)}x between gun and arms in "${pose}" (mixed pixel density)`, `match detail: ${g.detail > a.detail ? 'add folds / seams / knuckles to the arms' : 'add panel lines / wear to the gun, or simplify the arms'}`);
      if (g.light * a.light < -40) add_('warn', 'light', `gun and arms in "${pose}" are lit from opposite sides`, 'one light for everything (the guides mark it: upper left)');
    }
  }
  // motion: pops, jumps, recoil, reload on screen, idle not static
  const base0 = { gun: base.gunMasks?.[0] ? base.gunMasks[0].reduce((s, v) => s + v, 0) : opaq(f0) };
  for (const c of clips) {
    const masks = c.frames.map((d, i) => (c.gunMasks && c.armMasks ? c.gunMasks[i].map((v, j) => v | c.armMasks[i][j]) : (() => { const m = new Uint8Array(W * H); for (let j = 0; j < W * H; j++) m[j] = d[j * 4 + 3] >= 128 ? 1 : 0; return m; })()));
    let worstPop = 0, worstJump = 0;
    for (let i = 1; i < c.frames.length; i++) {
      // hero clips move one drawing by design: only a drawing switch can pop; sweep clips: every frame
      if (c.switched && !c.switched[i]) continue;
      const pop = popOf(masks[i - 1], masks[i], W, H, c.sockets[i - 1]?.grip || c.sockets[i - 1]?.muzzle, c.sockets[i]?.grip || c.sockets[i]?.muzzle);
      if (pop > worstPop) worstPop = pop;
      if (pop > 0.25) add_('warn', 'pop', `silhouette changes ${Math.round(pop * 100)}% between frames ${i - 1} and ${i}${c.switched?.[i] ? ' (drawing switch)' : ''}`, c.switched?.[i] ? 'make the two key drawings line up (same grip / muzzle anchors, same scale) or add an in-between key' : 'smaller steps (more frames or less motion per frame)', { clip: c.name, frame: i });
      const a = c.sockets[i - 1]?.muzzle, b = c.sockets[i]?.muzzle;
      if (a && b) { const j = Math.hypot(a[0] - b[0], a[1] - b[1]); if (j > worstJump) worstJump = j; if (j > Math.max(24, W * 0.07)) add_('warn', 'anchor_jump', `muzzle jumps ${r1(j)} px between frames ${i - 1} and ${i}`, 'ease the move over more frames, or line the key drawings up', { clip: c.name, frame: i }); }
    }
    metrics[`${c.name}_worst_pop`] = r1(worstPop * 100);
    metrics[`${c.name}_worst_muzzle_jump_px`] = r1(worstJump);
    if (/^fire/.test(c.name)) {
      const m0 = c.sockets[0]?.muzzle;
      let amp = 0;
      if (m0) for (const s of c.sockets) if (s.muzzle) amp = Math.max(amp, Math.hypot(s.muzzle[0] - m0[0], s.muzzle[1] - m0[1]));
      const rest = byName.idle?.sockets?.[0]?.muzzle;
      if (rest) for (const s of c.sockets) if (s.muzzle) amp = Math.max(amp, Math.hypot(s.muzzle[0] - rest[0], s.muzzle[1] - rest[1]));
      metrics.recoil_px = r1(amp);
      if (amp < 4) add_('warn', 'recoil', `recoil moves the muzzle ${r1(amp)} px: it does not read`, 'kick >= 6 px and a few degrees of rise (clips:{fire:{kick, rise}})', { clip: c.name });
    }
    if (/^idle/.test(c.name) && c.frames.length > 1) {
      let moved = false;
      for (let i = 1; i < c.frames.length && !moved; i++) { const a = c.frames[0], b = c.frames[i]; for (let j = 3; j < a.length; j += 4) if (a[j] !== b[j]) { moved = true; break; } }
      if (!moved) add_('warn', 'idle_static', 'the idle clip never moves', 'breathing (a 1-3 px rise and fall) and a little sway keep it alive');
    }
    if (/^reload/.test(c.name)) {
      let worst = 1, at = 0;
      (c.gunMasks || masks).forEach((m, i) => { const n = m.reduce((s, v) => s + v, 0) / Math.max(1, base0.gun); if (n < worst) { worst = n; at = i; } });
      metrics.reload_min_gun_visible = r1(worst * 100);
      if (worst < 0.45) add_('warn', 'reload_offscreen', `the gun is ${Math.round(worst * 100)}% visible at reload frame ${at}: the reload happens off screen`, 'keep the reload keys inside the frame (the magazine and both hands visible)', { clip: c.name, frame: at });
    }
  }
  const fails = issues.filter((x) => x.level === 'fail').length, warns = issues.length - fails;
  return { pass: !fails, fails, warnings: warns, issues: issues.slice(0, 40), metrics, summary: fails ? `FAIL: ${fails} issue(s), ${warns} warning(s)` : warns ? `PASS with ${warns} warning(s): look at them` : 'PASS: no visual issues found' };
}
/** Per-pose layer stats for the critique. */
export function poseStats(ctx) {
  const out = {};
  for (const [pose, P] of ctx.poses) {
    const { W, H } = P, gun = new Uint8ClampedArray(W * H * 4), gm = new Uint8Array(W * H), arm = new Uint8ClampedArray(W * H * 4), amk = new Uint8Array(W * H);
    for (const L of POSE_LAYERS) { const img = P.layers[L]; if (!img) continue; drawLayer(L === 'gun' || L === 'mag' ? gun : arm, L === 'gun' || L === 'mag' ? gm : amk, W, H, img, { ...ID }, [0, 0]); }
    const st = (d, m) => { const dd = densityOf(d, W, H, m), cs = colorsIn(d, m), top = Math.max(0, ...cs.values()); return { ...dd, colors: cs.size, top_color_share: dd.px ? top / dd.px : 0, light: lightOf(d, W, H, m) }; };
    out[pose] = { gun: st(gun, gm), arms: st(arm, amk) };
  }
  return out;
}

// ---------- ops ----------
/** motion shorthand -> per-clip options. */
function motionFor(n, m = {}) {
  if (n === 'fire') return { ...(m.kick !== undefined ? { kick: m.kick } : {}), ...(m.rise !== undefined ? { rise: m.rise } : {}), ...(m.shots !== undefined ? { shots: m.shots } : {}) };
  if (n === 'idle') return m.breathe !== undefined ? { amp: m.breathe } : {};
  if (n === 'walk') return m.bob !== undefined ? { amp: m.bob } : {};
  return {};
}
const clipList = (a) => (Array.isArray(a.clips) ? a.clips : a.clips && typeof a.clips === 'object' ? Object.keys(a.clips) : HERO_CLIPS);
/** Render the clips of a set (no files). */
export function renderSet(engine, set, a = {}) {
  const ctx = setContext(engine, set), over = a.clips && !Array.isArray(a.clips) ? a.clips : {};
  const clips = [];
  for (const n of clipList(a)) { checkName(n, 'clip'); clips.push(renderClip(ctx, n, presetClip(n, ctx, { ...motionFor(n, a.motion), ...(over[n] || {}) }))); }
  return { ctx, clips };
}
function critiqueSet(ctx, clips) {
  const hands = {};
  for (const [pose, P] of ctx.poses) hands[pose] = P.hands;
  return critique(clips, { W: ctx.W, H: ctx.H, hands, poseLayers: poseStats(ctx) });
}
/** Contact sheet: the telling frames of each clip (rest, peak, middle) over the preview backdrop. */
function contactOf(clips, W, H, bg) {
  const items = [];
  for (const c of clips) {
    const n = c.frames.length, pick = [...new Set([0, c.name === 'fire' ? 1 : Math.floor(n / 2), c.name === 'fire' ? 3 : Math.floor((n * 3) / 4)].filter((i) => i < n))];
    for (const i of pick) items.push({ img: { width: W, height: H, data: backed(c.frames[i], W, H, bg) }, label: `${c.name} ${i}` });
  }
  return packImages(items, { columns: 3, checker: false });
}
export const HERO_ANIM_OPS = {
  /** Clips of a hero set -> PNG sequences + GIFs + manifest (+ fx) + contact sheet + critique. */
  fp_animate(a) {
    if (!a.name) throw new Error('animate needs "name" (the hero set)');
    const set = checkName(a.name, 'set name');
    const { ctx, clips } = renderSet(this, set, a);
    const { W, H } = ctx;
    const root = this.resolvePath(a.out || `fp_hero/${set}`, this.exportDir);
    fs.mkdirSync(root, { recursive: true });
    const fxs = fxSet(this, a.fx, ctx.class);
    const verdict = critiqueSet(ctx, clips);
    const man = { set, frame: [W, H], pivot: ctx.p.map(r1), clips: {} }, out = {};
    const bg = a.background === null ? null : a.background ?? '#2b2f38';
    for (const c of clips) {
      const used = applyFx(c.frames, c.events, c.sockets, fxs, W, H);
      const seq = writeSequence(root, c.name, c.frames, W, H, c.fps, { gif: a.gif !== false, zoom: a.zoom ?? 2, background: bg, crosshair: a.crosshair !== false });
      man.clips[c.name] = { frames: c.frames.length, fps: c.fps, loop: c.loop, files: seq.files, ...(seq.gif ? { gif: path.basename(seq.gif) } : {}), events: c.events, poses: c.poses, sockets: c.sockets.map(({ eject_dir, eject_guess, ...s }) => s) };
      out[c.name] = { frames: c.frames.length, fps: c.fps, ...(seq.gif ? { gif: seq.gif } : {}), events: c.events.map((e) => `${e.e}@${e.f}`).join(' '), ...(used.length ? { fx: [...new Set(used.map((u) => u.fx))] } : {}), ...(c.synth ? { note: c.synth } : {}) };
    }
    const sheet = contactOf(clips, W, H, parseColor(bg || '#2b2f38'));
    const contact = path.join(root, 'contact.png');
    fs.writeFileSync(contact, encodePNG(sheet.width, sheet.height, sheet.data));
    man.critique = { pass: verdict.pass, summary: verdict.summary, metrics: verdict.metrics };
    const manifest = path.join(root, `${set}.fphero.json`);
    fs.writeFileSync(manifest, JSON.stringify(man, null, 1));
    return { set, root, manifest, contact, frame: [W, H], clips: out, critique: verdict, image: encodePNG(sheet.width, sheet.height, sheet.data), next: verdict.issues.length ? 'fix what the critique lists (art_draw on the pose canvases, art_fp anchors / arm), then animate again; art_view the GIFs' : 'ship it: frames + manifest (sockets / events per frame) are in root' };
  },

  /** Composed-frame critique: a hero set (name) or exported sweep assets (out, class, clips?, gun?, skin?). */
  fp_critique(a) {
    if (a.name) {
      const { ctx, clips } = renderSet(this, checkName(a.name, 'set name'), a);
      return critiqueSet(ctx, clips);
    }
    return sweepCritique(this, a);
  },
};
let SWEEP_CRITIQUE = null;
/** fpops.js registers the sweep-path critique (it owns the exported-files readers). */
export const setSweepCritique = (fn) => { SWEEP_CRITIQUE = fn; };
function sweepCritique(engine, a) { if (!SWEEP_CRITIQUE) throw new Error('sweep critique unavailable'); return SWEEP_CRITIQUE(engine, a); }
/** art_fp composite {hero, clip, frame, path?} -> the frame (and every frame + GIF with path). */
export function heroComposite(engine, a) {
  const set = checkName(a.hero, 'set name');
  const clip = a.clip || 'idle';
  const { ctx, clips } = renderSet(engine, set, { clips: [clip], motion: a.motion });
  const c = clips[0], { W, H } = ctx;
  applyFx(c.frames, c.events, c.sockets, fxSet(engine, a.fx, ctx.class), W, H);
  const f = Math.max(0, Math.min(c.frames.length - 1, Math.round(Number(a.frame ?? 0))));
  const bg = a.background === null ? null : parseColor(a.background ?? '#2b2f38');
  const k = Math.max(1, Math.min(4, Math.round(Number(a.zoom ?? 2))));
  const img = zoomed(bg ? backed(c.frames[f], W, H, bg, a.crosshair !== false) : c.frames[f], W, H, k);
  let seq = null;
  if (a.path) seq = writeSequence(engine.resolvePath(a.path, engine.exportDir), clip, c.frames, W, H, c.fps, { gif: a.gif !== false, zoom: k, background: a.background === null ? null : a.background ?? '#2b2f38' });
  return { image: encodePNG(W * k, H * k, img), size: `${W}x${H}`, clip, frame: f, frames: c.frames.length, sockets: c.sockets[f], events: c.events, ...(seq ? { dir: seq.dir, files: seq.files.length, gif: seq.gif } : {}) };
}
export { zoomed, fxSet };
