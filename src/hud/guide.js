// art_hud guide: first-person screen composition. Overlay marking thirds, the reticle zone, the weapon /
// hands / HUD zones and the sight line, plus a check of how much of the screen centre and of each HUD
// element the weapon covers (for art_fp renders: a composite with a transparent background).
import fs from 'node:fs';
import path from 'node:path';
import { encodePNG } from '../png.js';
import { renderHud, downscale, gradientBackdrop, coverFit } from './raster.js';
import { normalizeDoc, layoutDoc } from './runtime/layout.js';
import { sizeArg, loadImage, outDir } from './io.js';

const FLAT = new Set(['frame', 'line', 'rule', 'group', 'path']);
const pct = (v) => Math.round(v * 1000) / 10;
const ellipsePts = (cx, cy, r, n = 48) => Array.from({ length: n + 1 }, (_, i) => [cx + Math.cos((i / n) * Math.PI * 2) * r, cy + Math.sin((i / n) * Math.PI * 2) * r]);
const boxPts = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];

/** Destination of the layer on the screen: {k, ox, oy, dw, dh}. */
function placement(layer, W, H, place = {}) {
  const fit = place.fit ?? 'cover', lw = layer.width, lh = layer.height;
  if (!['cover', 'contain', 'br'].includes(fit)) throw new Error('place.fit must be "cover" (default: fill the frame like the game does), "contain" or "br" (bottom-right at place.height of the screen)');
  let k;
  if (fit === 'cover') k = Math.max(W / lw, H / lh);
  else if (fit === 'contain') k = Math.min(W / lw, H / lh);
  else k = (Math.min(1.5, Math.max(0.05, place.height ?? 0.7)) * H) / lh;
  const dw = Math.round(lw * k), dh = Math.round(lh * k);
  const at = Array.isArray(place.at) ? place.at : [0, 0];
  const ox = fit === 'br' ? W - dw + at[0] : Math.round((W - dw) / 2) + at[0], oy = fit === 'br' ? H - dh + at[1] : Math.round((H - dh) / 2) + at[1];
  return { k, ox, oy, dw, dh, fit };
}

export function guideHud(engine, doc, a) {
  const [W, H] = sizeArg(a.size, doc ? normalizeDoc(doc).canvas : [1920, 1080]);
  const nd = doc ? normalizeDoc(doc) : null;
  const dirp = outDir(engine, a, 'hud');
  const findings = [];
  const F = (sev, kind, msg, fix) => findings.push(`${sev} ${kind}: ${msg}.${fix ? ` Fix: ${fix}.` : ''}`);
  // backdrop and the weapon layer
  let screen = a.over ? coverFit(loadImage(engine, a.over, 'over'), W, H) : gradientBackdrop(W, H);
  let mask = null, pl = null, layer = null;
  if (a.layer !== undefined) {
    layer = loadImage(engine, a.layer, 'layer');
    pl = placement(layer, W, H, a.place);
    const px = coverFit(layer, pl.dw, pl.dh);
    mask = new Uint8Array(W * H);
    let opaque = 0;
    for (let i = 3; i < layer.data.length; i += 4) if (layer.data[i] > 250) opaque++;
    if (opaque > 0.995 * layer.width * layer.height) throw new Error('layer has no transparent background (it is opaque everywhere): render the weapon and hands on a transparent background (art_fp composite output, or a PNG with alpha) so the weapon can be measured');
    for (let y = 0; y < pl.dh; y++) for (let x = 0; x < pl.dw; x++) {
      const X = pl.ox + x, Y = pl.oy + y;
      if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const s = (y * pl.dw + x) * 4, al = px[s + 3] / 255;
      if (al <= 0) continue;
      const o = (Y * W + X) * 4;
      for (let c = 0; c < 3; c++) screen[o + c] = px[s + c] * al + screen[o + c] * (1 - al);
      if (al >= 0.5) mask[Y * W + X] = 1;
    }
  }
  // the HUD over the weapon
  if (doc) screen = renderHud(doc, { width: W, height: H, data: a.data, background: screen }).rgba;
  // zones (px)
  const wb = (a.weapon_box ?? [0.5, 0.42, 0.5, 0.58]);
  if (!(Array.isArray(wb) && wb.length === 4 && wb.every((v) => typeof v === 'number' && v >= 0 && v <= 1))) throw new Error('weapon_box must be [x, y, w, h] as fractions of the screen, e.g. [0.5, 0.42, 0.5, 0.58] (the bottom-right quarter-plus)');
  const WB = [wb[0] * W, wb[1] * H, wb[2] * W, wb[3] * H];
  const hands = [0.3 * W, 0.58 * H, 0.7 * W, 0.42 * H];
  let hudZones;
  if (nd) {
    const lay = layoutDoc(nd, W, H, nd.data);
    hudZones = lay.tree.filter((n) => !FLAT.has(n.type) && n.w > 0 && n.h > 0).map((n) => ({ id: n.id, type: n.type, r: [n.x, n.y, n.w, n.h] }));
  } else hudZones = [['hud tl', [0, 0, 0.28, 0.2]], ['hud tr', [0.72, 0, 0.28, 0.25]], ['hud bl', [0, 0.78, 0.3, 0.22]], ['hud br', [0.7, 0.78, 0.3, 0.22]], ['compass', [0.3, 0, 0.4, 0.08]]].map(([id, r]) => ({ id, type: 'zone', r: [r[0] * W, r[1] * H, r[2] * W, r[3] * H] }));
  const cx = W / 2, cy = H / 2, R = (a.reticle ?? 0.07) * H;
  // metrics
  let metrics = null;
  if (mask) {
    let minX = W, minY = H, maxX = -1, maxY = -1, area = 0, inRet = 0, retN = 0, inThird = 0, thirdN = 0, outBox = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dx = x - cx, dy = y - cy, inR = dx * dx + dy * dy <= R * R, inT = x >= W / 3 && x < (2 * W) / 3 && y >= H / 3 && y < (2 * H) / 3;
      if (inR) retN++; if (inT) thirdN++;
      if (!mask[y * W + x]) continue;
      area++; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (inR) inRet++; if (inT) inThird++;
      if (x < WB[0] || x >= WB[0] + WB[2] || y < WB[1] || y >= WB[1] + WB[3]) outBox++;
    }
    const overlaps = [];
    for (const z of hudZones) {
      const x0 = Math.max(0, Math.floor(z.r[0])), y0 = Math.max(0, Math.floor(z.r[1])), x1 = Math.min(W, Math.ceil(z.r[0] + z.r[2])), y1 = Math.min(H, Math.ceil(z.r[1] + z.r[3]));
      let n = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) n += mask[y * W + x];
      const f = n / Math.max(1, (x1 - x0) * (y1 - y0));
      if (f > 0.005) overlaps.push({ id: z.id, covered_pct: pct(f) });
    }
    overlaps.sort((p, q) => q.covered_pct - p.covered_pct);
    const bbox = area ? [minX, minY, maxX - minX + 1, maxY - minY + 1] : null;
    metrics = {
      weapon_area_pct: pct(area / (W * H)), weapon_bbox: bbox, reticle_zone_covered_pct: pct(inRet / Math.max(1, retN)), centre_third_covered_pct: pct(inThird / Math.max(1, thirdN)),
      outside_weapon_zone_pct: area ? pct(outBox / area) : 0, hud_overlap: overlaps.slice(0, 8),
    };
    if (Array.isArray(a.sight)) {
      if (!(a.sight.length === 2 && a.sight.every(Number.isFinite))) throw new Error('sight must be [x, y] in layer pixels (art_fp composite replies give it as "sight")');
      const sx = pl.ox + a.sight[0] * pl.k, sy = pl.oy + a.sight[1] * pl.k;
      metrics.sight = [Math.round(sx), Math.round(sy)]; metrics.sight_offset_px = [Math.round(sx - cx), Math.round(sy - cy)]; metrics.sight_offset_pct_of_height = pct(Math.hypot(sx - cx, sy - cy) / H);
    }
    if (inRet / Math.max(1, retN) > 0.005) {
      const dxs = bbox ? Math.max(0, Math.round(cx + R + 8 - bbox[0])) : 0, dys = bbox ? Math.max(0, Math.round(cy + R + 8 - bbox[1])) : 0;
      F('error', 'covers_reticle', `the weapon covers ${metrics.reticle_zone_covered_pct}% of the reticle zone (radius ${Math.round(R)} px at the centre)`, `move the weapon right by about ${dxs} px or down by about ${dys} px (place.at:[${dxs}, 0] or [0, ${dys}]), or make it smaller (place.height)`);
    }
    if (metrics.centre_third_covered_pct > 12) F('warn', 'covers_centre', `the weapon covers ${metrics.centre_third_covered_pct}% of the middle third of the screen (the area the player watches)`, 'move it toward the bottom-right corner or reduce its size; under 10% is comfortable');
    if (metrics.weapon_area_pct > 35) F('warn', 'too_big', `the weapon and hands cover ${metrics.weapon_area_pct}% of the screen`, 'scale the layer down (place.height) or crop the arms lower; 15-30% reads well');
    if (metrics.outside_weapon_zone_pct > 8) F('warn', 'outside_zone', `${metrics.outside_weapon_zone_pct}% of the weapon lies outside the planned weapon zone`, 'move it into the zone, or widen weapon_box');
    for (const o of overlaps.filter((o) => o.covered_pct > 15 && nd && o.id)) F('warn', 'hides_hud', `the weapon covers ${o.covered_pct}% of HUD element "${o.id}"`, `move "${o.id}" away from the weapon (art_hud put with a new at / anchor) or move the weapon`);
    if (metrics.sight_offset_pct_of_height > 6) F('info', 'sight_off_centre', `the sight line is ${metrics.sight_offset_pct_of_height}% of the screen height from the centre`, 'fine for hip fire; for aim-down-sights the sight should pass through the centre');
  } else F('info', 'no_layer', 'no weapon layer given, so the weapon is not measured', 'pass layer:"<PNG with transparent background or canvas name>" (art_fp composite {canvas:"x"}) and optionally sight:[x, y]');
  // the overlay itself, drawn with the HUD renderer
  const L = (id, points, color, extra = {}) => ({ type: 'line', id, anchor: 'tl', at: [0, 0], size: [W, H], points, color, line: 2, ...extra });
  const T = (id, text, x, y, color) => ({ type: 'text', id, text, anchor: 'tl', at: [Math.round(x), Math.round(y)], size: 15, color, weight: 'bold', glow: false });
  const els = [
    L('t1', [[W / 3, 0], [W / 3, H]], '#ffffff66', { dash: [10, 8], line: 1.5 }), L('t2', [[(2 * W) / 3, 0], [(2 * W) / 3, H]], '#ffffff66', { dash: [10, 8], line: 1.5 }),
    L('t3', [[0, H / 3], [W, H / 3]], '#ffffff66', { dash: [10, 8], line: 1.5 }), L('t4', [[0, (2 * H) / 3], [W, (2 * H) / 3]], '#ffffff66', { dash: [10, 8], line: 1.5 }),
    L('reticle', ellipsePts(cx, cy, R), '#ff4fd8', { line: 2 }), L('c1', [[cx - R * 1.4, cy], [cx + R * 1.4, cy]], '#ff4fd8aa', { line: 1 }), L('c2', [[cx, cy - R * 1.4], [cx, cy + R * 1.4]], '#ff4fd8aa', { line: 1 }),
    L('zone_weapon', boxPts(...WB), '#ffb347', { dash: [14, 8] }), T('l_weapon', 'WEAPON ZONE', WB[0] + 8, WB[1] + 8, '#ffb347'),
    L('zone_hands', boxPts(...hands), '#7fe08a', { dash: [4, 8], line: 1.5 }), T('l_hands', 'HANDS', hands[0] + 8, hands[1] + hands[3] - 24, '#7fe08a'),
  ];
  hudZones.slice(0, 24).forEach((z, i) => { els.push(L(`z${i}`, boxPts(...z.r), '#49d6e8', { line: 1.5 }), T(`zl${i}`, String(z.id).slice(0, 18).toUpperCase(), z.r[0] + 4, z.r[1] + 4, '#49d6e8')); });
  if (metrics?.sight) { els.push(L('sight', [[metrics.sight[0], metrics.sight[1]], [cx, cy]], '#ff4fd8', { dash: [8, 6] }), L('sightdot', ellipsePts(metrics.sight[0], metrics.sight[1], 7, 16), '#ffffff', { line: 2 })); }
  const ov = renderHud({ canvas: [W, H], safe: [0, 0], theme: { glow: 0, text: { size: 15, weight: 'bold', tracking: 0.04 } }, elements: els }, { width: W, height: H, background: screen });
  const file = `${a.name || 'fp'}_guide_${W}x${H}.png`;
  fs.writeFileSync(path.join(dirp, file), encodePNG(W, H, ov.rgba));
  const pv = downscale(ov.rgba, W, H, 1280);
  const bad = findings.some((f) => f.startsWith('error')), warn = findings.some((f) => f.startsWith('warn'));
  return {
    size: `${W}x${H}`, file: path.join(dirp, file), ...(metrics ? { metrics } : {}), findings, verdict: bad ? 'fix_errors' : warn ? 'fix_warnings' : metrics ? 'clean' : 'unmeasured',
    zones: { reticle: `circle r ${Math.round(R)} px at the centre`, weapon: WB.map(Math.round), hands: hands.map(Math.round) },
    legend: 'white dashes = thirds; magenta = reticle zone and sight line; amber = weapon zone; green = hands; cyan = HUD elements',
    image: encodePNG(pv.width, pv.height, pv.data),
    next: metrics ? 'adjust the weapon (art_fp / art_model) or place.at / place.height, then guide again' : 'give layer to measure the weapon',
  };
}
