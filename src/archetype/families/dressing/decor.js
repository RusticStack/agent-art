// Set dressing (E5): decor, landing-pad dressing and holograms. Three archetypes:
//   decor      sculpture on a plinth (abstract rings, a ribbon, a tilted stack), banner mast, flag, data pillar
//   pad_kit    landing and hangar dressing: pad edge light, pad marking set, cargo crate, service cart, wheel
//              chocks, a portable pad barrier
//   hologram   a floating panel on an emitter, a cylinder ad column, a projector with a volumetric cone, a ticker
//              ring on a post, a waypoint marker
// Hologram surfaces are see-through emissive parts marked for the runtime (common.js holoMark: material
// emissive.holo -> glTF extras.hologram, animated by @rusticstack/agent-art-three/holo); each one stands on a
// solid emitter or a glowing beam (seated by SINK), never floating. Original abstract content only.
// Frame: metres, y up, +z the front, the floor at y = 0.
import { SINK, clamp, post, footing, glowStrength, holoMark, bar, cap, hood, chamferRect, POST } from './common.js';

/** How much mass a language gives a form (widths): the languages read apart in silhouette and mass. */
const LW = { angular: 1, rounded: 1.14, industrial: 1.25, sleek: 0.8 };
const lw = (F) => LW[F.language] || 1;
const R4 = (v) => Math.round(v * 1e4) / 1e4;
/** Half the post's x extent (a lens post is slimmer across x). */
const halfX = (F, w) => (POST[F.language] === 'lens' ? 0.35 * w : w / 2);
const LIGHT = '#bff4ff';
/** Warm white (about 3000 K) for luminaires that light people and paving; cyan stays for holograms. */
const WARM = '#ffdcaa';

/**
 * A flat-topped slab (plinth, body, base) w (x) by d (z), h tall from at: round -> a turned drum (fillet rim);
 * otherwise the language: rounded / sleek a rounded oval, angular a chamfered extrusion, industrial a box.
 */
function slab(F, name, { at = [0, 0, 0], w, d = w, h, round = false, kind = 'lower', tier = 'large' }) {
  if (round) { const R = w / 2; return F.head(name, { from: at, axis: 'y', profile: [[0, 0], [R, 0], [R, h], [0, h]], kind, tier, fillet: Math.min(0.012, 0.2 * h, 0.1 * R) }); }
  if (F.language === 'rounded' || F.language === 'sleek') return F.oval(name, { at, w, d, h, r: F.language === 'sleek' ? 0.48 : 0.36, kind, tier });
  if (F.language === 'angular') return F.part({ type: 'shape', name, plane: 'xz', points: chamferRect(w, d, 0.22, Math.max(0.002, 0.03 * Math.min(w, d))), d: h, at }, { kind, tier, thin: Math.min(w, d, h) });
  return F.block(name, { w, h, d, at, kind, tier });
}
/** Flat front half-width of a slab (where a face detail stays on a plane). */
const flatHalf = (F, w, d) => (F.language === 'rounded' ? w / 2 - 0.36 * Math.min(w, d) : F.language === 'sleek' ? w / 2 - 0.48 * Math.min(w, d) : F.language === 'angular' ? w / 2 - 0.22 * Math.min(w, d) : w / 2) - 0.01;
const typeRange = (ranges, param = 'height') => Object.entries(ranges).map(([t, [lo, hi]]) => ({ id: `${t}_size`, kind: 'value', about: `a ${t.replace('_', ' ')} is ${lo}-${hi} m`, when: (ch) => ch.type === t, slots: ['type'], free: [param], min: lo, max: hi, unit: 'm', value: (X) => X.S }));

// ================================================================ decor
const DECOR_H = { sculpture: [1.6, 3.5], banner_mast: [3.5, 7], flag: [3, 6], data_pillar: [1.8, 3.2] };
function decorLayout(P, ch) {
  const H = P.height, S = H;
  const ws = clamp(P.width * H, 0.5, 1.6);
  const plinthH = ch.type === 'sculpture' ? clamp(0.22 * H, 0.35, 0.7) : clamp(0.06 * H, 0.08, 0.3);
  const half = ch.type === 'banner_mast' || ch.type === 'flag' ? Math.max(0.3, 0.4 * P.width * H) : ws / 2;
  return { H, S, ws, plinthH, anchors: { top: [0, H, 0] }, boxes: {}, normals: {}, com: [0, 0.4 * H, 0], support: { min: [-half, -half], max: [half, half] } };
}
function plinth(F, ch, X, w, h) {
  const round = ch.base === 'drum';
  if (ch.base === 'stepped') {
    slab(F, 'plinth_step', { w: 1.25 * w, d: 1.25 * w, h: 0.3 * h, kind: 'lower' });
    slab(F, 'plinth', { at: [0, 0.3 * h, 0], w, d: w, h: 0.7 * h, kind: 'shell' });
  } else slab(F, 'plinth', { w, d: w, h, round, kind: ch.base === 'drum' ? 'shell' : 'lower' });
  // a name plaque on the plinth front: the small accent every variant has
  { const y0 = ch.base === 'stepped' ? 0.3 * h : 0, ph = h - y0, pd = 0.012; F.block('plaque', { w: 0.42 * w, h: 0.4 * ph, d: pd, at: [0, y0 + 0.32 * ph, w / 2 + pd / 2 - SINK], kind: 'control', tier: 'small' }); }
  // the accent between plinth and piece: an accent band or a light ring (a thin disc the piece stands on)
  if (ch.accent === 'none') return h;
  const t = clamp(0.06 * h, 0.025, 0.05), r = 0.42 * w;
  const n = F.round('accent_band', { from: [0, h - SINK, 0], axis: 'y', r, len: t + SINK, kind: ch.accent === 'glow' ? 'light' : 'control', tier: 'medium', sides: Math.max(16, F.L.sides) });
  if (ch.accent === 'glow') glowStrength(F, n, 2.4);
  return h + t;
}
/** A closed outline of n points round [cx, cy] in a vertical plane (the language's ring shape). -> [[u, v]] */
function ringOutline(F, R, cx, cy) {
  const L = F.language;
  // angular: a hexagon standing on a corner; industrial: a square on a corner (a diamond); sleek: a tall ellipse; rounded: a circle
  const n = L === 'angular' ? 6 : L === 'industrial' ? 4 : 8, sx = L === 'sleek' ? 0.62 : 1;
  return Array.from({ length: n }, (_, j) => { const a = (2 * Math.PI * j) / n; return [R4(cx + sx * R * Math.sin(a)), R4(cy - R * Math.cos(a))]; });
}
/** The sculpture's plinth light: a warm lens set in the plinth top at the front, a spot aimed up at the piece. */
function plinthLight(F, w, y) {
  const z = 0.46 * w;
  glowStrength(F, F.block('uplight', { w: 0.12, h: 0.02, d: 0.04, at: [0, y - SINK, z], kind: 'light', tier: 'small' }), 2.6);
  F.part({ type: 'light', name: 'uplight_lamp', kind: 'spot', at: [0, y + 0.04, z], dir: [0, 1, -0.45], cone: 40, color: WARM, intensity: 0.8, range: 5 }, { kind: 'light', tier: 'small' });
}
function sculpture(F, ch, X) {
  const { H, ws } = X, k = lw(F), L = F.language;
  const w = ws * 0.8 * k, ph = X.plinthH * (L === 'sleek' ? 0.7 : L === 'industrial' ? 1.3 : 1);
  const yT = plinth(F, ch, X, w, ph), hs = H - yT, r0 = 0.42 * w; // the piece stands within the accent disc (radius r0)
  plinthLight(F, w, ph);
  if (ch.motif === 'ring') {
    // two upright rings in the language's outline, the second smaller and turned across the first: an open gate
    const t = clamp(0.05 * hs, 0.04, 0.09) * k, d = clamp(0.06 * hs, 0.05, 0.12);
    for (const [i, R0, z, yaw] of [[1, 0.46 * hs, 0.35 * r0, 0], [2, 0.3 * hs, -0.6 * r0, L === 'sleek' ? 26 : 20]]) {
      const R = R0 - t / 2, c = Math.cos((yaw * Math.PI) / 180), s = Math.sin((yaw * Math.PI) / 180);
      const fr = (L === 'rounded' ? 0.36 : L === 'sleek' ? 0.24 : 0.12) * R;
      // (the fillet lifts the bottom corner off its vertex by fr (1 / sin(half the corner angle) - 1): the ring sits down by that)
      const o = ringOutline(F, R, 0, 0), half = Math.atan2(Math.abs(o[1][0] - o[0][0]), Math.abs(o[1][1] - o[0][1])), lift = fr * (1 / Math.sin(half) - 1);
      const cy = yT + R + t / 2 - SINK - lift;
      const pts = ringOutline(F, R, 0, cy).map(([u, v]) => [R4(u * c), v, R4(z - u * s)]);
      F.sweep(`ring_${i}`, { path: pts, closed: true, w: d, h: t, side: [R4(s), 0, R4(c)], fr, kind: i === 1 ? 'shell' : 'frame', tier: 'large' });
    }
  } else if (ch.motif === 'ribbon') {
    // a ribbon rising off the plinth: a folded zigzag (angular), a curl that loops back (rounded), a stepped
    // strap (industrial), a tall leaning flame (sleek); wide across x, thin in its bending plane
    const h = clamp(0.035 * hs, 0.03, 0.06) * k, wr = Math.min(0.85 * r0 * 2, 0.3 * hs), y0 = yT - SINK, a = 0.32 * ws;
    const P = {
      angular: [[0, y0, 0], [0, yT + 0.25 * hs, 0], [0, yT + 0.42 * hs, a], [0, yT + 0.62 * hs, -0.6 * a], [0, yT + 0.8 * hs, a], [0, yT + 0.98 * hs, -0.2 * a]],
      rounded: [[0, y0, 0], [0, yT + 0.3 * hs, 0], [0, yT + 0.62 * hs, 1.1 * a], [0, yT + 0.95 * hs, 0.2 * a], [0, yT + 0.72 * hs, -0.7 * a], [0, yT + 0.5 * hs, -0.2 * a]],
      industrial: [[0, y0, 0], [0, yT + 0.35 * hs, 0], [0, yT + 0.35 * hs, 0.8 * a], [0, yT + 0.68 * hs, 0.8 * a], [0, yT + 0.68 * hs, -0.6 * a], [0, yT + 0.98 * hs, -0.6 * a]],
      sleek: [[0, y0, 0], [0, yT + 0.3 * hs, 0.15 * a], [0, yT + 0.65 * hs, 0.75 * a], [0, yT + 0.98 * hs, 1.5 * a]],
    }[L] ?? [];
    bar(F, 'ribbon', { capStart: 'flat', path: P, w: wr, h, fr: L === 'angular' || L === 'industrial' ? 0.06 * hs : 0.28 * hs, kind: 'shell', tier: 'large' });
  } else if (ch.motif === 'stack') {
    // a twisted stack: slabs turning a little more on each one below (angular triangles, rounded pebbles set
    // off-centre, industrial plates on spacers, sleek thin lenses turning fast)
    const n = L === 'industrial' ? 4 : 6, gap = L === 'industrial' ? 0.35 : 0, step = hs / (n + gap * (n - 1));
    let y = yT - SINK, s = 2 * r0 * (L === 'sleek' ? 1.3 : L === 'industrial' ? 0.92 : 1.1);
    for (let i = 0; i < n; i++) {
      const hh = step * (L === 'sleek' ? 0.55 : 1), yaw = (L === 'sleek' ? 26 : L === 'angular' ? 20 : 14) * i, dx = L === 'rounded' ? R4((i % 2 ? 1 : -1) * 0.08 * s) : 0;
      const nm = `block_${i + 1}`, kind = i % 2 ? 'frame' : 'shell';
      if (L === 'sleek' || L === 'rounded') {
        // (an oval part: its rims take the bevel a shape's caps do not)
        F.oval(nm, { at: [dx, y, 0], w: s, d: (L === 'sleek' ? 0.26 : 0.8) * s, h: hh, r: 0.48, kind, tier: 'large' });
        F.parts[F.parts.length - 1].rotate = [0, yaw, 0];
      } else {
        const sh = L === 'angular' ? [[0, -0.6 * s], [0.52 * s, 0.3 * s], [-0.52 * s, 0.3 * s]].map(([u, v]) => [R4(u), R4(v), { r: R4(0.06 * s) }]) : chamferRect(s, s, 0.05, Math.max(0.002, 0.02 * s));
        F.part({ type: 'shape', name: nm, plane: 'xz', points: sh, d: hh, at: [dx, y, 0], rotate: [0, yaw, 0] }, { kind, tier: 'large', thin: hh });
      }
      y += hh - SINK;
      if (L === 'sleek' && i + 1 < n) { F.round(`spine_${i + 1}`, { from: [0, y, 0], axis: 'y', r: 0.06 * s, len: step * 0.45 + 2 * SINK, kind: 'frame', tier: 'small' }); y += step * 0.45; }
      if (gap && i + 1 < n) { F.round(`spacer_${i + 1}`, { from: [0, y, 0], axis: 'y', r: 0.12 * s, len: gap * step + 2 * SINK, kind: 'frame', tier: 'small' }); y += gap * step; }
      s *= L === 'sleek' ? 0.92 : 0.84;
    }
  } else {
    // fins: blades standing round the centre at rising heights (angular sharp spikes, rounded leaves, industrial
    // stepped plates, sleek crescents)
    const n = L === 'industrial' ? 4 : L === 'sleek' ? 3 : 5, t = clamp(0.03 * hs, 0.03, 0.05) * k;
    for (let i = 0; i < n; i++) {
      const hh = hs * (0.55 + 0.45 * ((i * 3) % n) / Math.max(1, n - 1)), wf = r0 * (L === 'sleek' ? 1.1 : 0.95), yaw = (360 * i) / n;
      const prof = {
        angular: [[0, 0], [wf, 0], [0.25 * wf, hh], [0, hh]],
        rounded: [[0, 0, { r: 0.4 * wf }], [wf, 0.15 * hh, { r: 0.8 * wf }], [0.3 * wf, hh, { r: 0.3 * wf }], [0, hh]],
        industrial: [[0, 0], [wf, 0], [wf, 0.55 * hh], [0.5 * wf, 0.55 * hh], [0.5 * wf, hh], [0, hh]],
        sleek: [[0, 0], [0.8 * wf, 0, { r: 0.2 * wf }], [1.3 * wf, 0.6 * hh, { r: 0.6 * wf }], [0.9 * wf, hh], [0.5 * wf, 0.55 * hh, { r: 0.4 * wf }], [0, 0.15 * hh]],
      }[L] ?? [];
      const hr = 0.18 * r0 - SINK, pts = prof.map(([u, v, o]) => [R4(u + hr), R4(v), o ?? { r: 0.004 }]);
      F.part({ type: 'shape', name: `fin_${i + 1}`, plane: 'xy', points: pts, d: t, at: [0, yT - SINK, 0], rotate: [0, R4(yaw), 0] }, { kind: i % 2 ? 'frame' : 'shell', tier: 'large', thin: t });
    }
    F.round('fin_hub', { from: [0, yT - SINK, 0], axis: 'y', r: 0.18 * r0, len: 0.4 * hs, kind: 'control', tier: 'medium' });
  }
}
function mast(F, ch, X, flag) {
  const { H } = X, k = lw(F), p = clamp(0.028 * H, 0.08, 0.16) * k;
  footing(F, 'base', { w: 3.4 * p, h: 0.05, kind: 'lower' });
  const finH = clamp(0.03 * H, 0.1, 0.18);
  if (flag) {
    const top = H - finH;
    post(F, 'pole', { base: [0, 0.05 - SINK, 0], h: top - 0.05 + 2 * SINK, w: p, kind: 'frame' });
    hood(F, 'finial', { at: [0, top + SINK, 0], w: 1.6 * p, h: finH, top: 0.3, kind: 'control' });
    // the flag on the pole's +x side, hanging from just under the finial (its back edge seated on the pole), waving:
    // a cloth swept along a wave that grows away from the pole and droops at the fly end. The language: sharp folds
    // (angular), a long soft wave (rounded), a stiff short flag (industrial), a long thin pennant (sleek)
    const L = F.language, fw = clamp(0.32 * H, 1, 2) * (L === 'sleek' ? 1.3 : L === 'industrial' ? 0.85 : 1), fh = (L === 'sleek' ? 0.42 : L === 'industrial' ? 0.7 : 0.62) * fw, t = Math.max(0.03, 0.032 * fw), x0 = halfX(F, p) - SINK + t / 2, y0 = top - 0.04 - fh; // (the round cap reaches t / 2 back into the pole)
    const amp = ({ angular: 0.1, rounded: 0.08, industrial: 0.03, sleek: 0.12 }[L] ?? 0.08) * fw, fr = L === 'angular' && ch.motif !== 'stack' ? 0.06 * fw : 0.3 * fw, droop = (L === 'industrial' ? 0.02 : 0.08) * fh;
    const at = (u) => [R4(x0 + fw * u), R4(-droop * u * u), R4(amp * Math.sin(u * Math.PI * 1.5) * u)];
    const cloth = (n, u0, u1, yb, h, kind) => bar(F, n, { path: Array.from({ length: 5 }, (_, i) => { const [x, dy, z] = at(u0 + ((u1 - u0) * i) / 4); return [x, R4(yb + h / 2 + dy), z]; }), w: h, h: t, side: [0, 1, 0], fr, kind, tier: 'large' });
    if (ch.motif === 'ribbon') { // a split pennant: two streamers from the pole, the lower one shorter
      cloth('flag', 0, 1, y0 + 0.54 * fh, 0.46 * fh, 'shell');
      cloth('flag_lower', 0, 0.8, y0, 0.46 * fh, 'frame');
    } else if (ch.motif === 'stack') { // three bands, the middle one the accent
      for (const [i, n, kind] of [[0, 'flag', 'shell'], [1, 'stripe', 'control'], [2, 'flag_top', 'shell']]) cloth(n, 0, 1, y0 + (i * fh) / 3 + 0.012, fh / 3 - 0.024, kind); // (a slit between the bands: touching edges graze)
    } else cloth('flag', 0, 1, y0, fh, 'shell');
    return;
  }
  // banner mast: an arm across the top (both ways for two banners), banners hanging under it
  const bt = clamp(0.8 * p, 0.06, 0.12), top = H - bt, reach = clamp(0.2 * H, 0.8, 1.4) * (F.language === 'sleek' ? 1.1 : 1);
  const bandY = 2.4, bandH = ch.motif === 'stack' ? 0.22 : 0;
  if (bandH) {
    post(F, 'pole', { base: [0, 0.05 - SINK, 0], h: bandY - 0.05 + SINK, w: p, top: 0.95, kind: 'frame' });
    post(F, 'band', { base: [0, bandY, 0], h: bandH, w: 1.25 * p, kind: 'control', tier: 'medium' });
    post(F, 'pole_upper', { base: [0, bandY + bandH, 0], h: top - bandY - bandH + SINK, w: 0.95 * p, top: 0.85, kind: 'frame' });
  } else post(F, 'pole', { base: [0, 0.05 - SINK, 0], h: top - 0.05 + SINK, w: p, top: 0.8, kind: 'frame' });
  const two = ch.motif === 'ring', zs = two ? [-1, 1] : [1];
  const end = reach + 0.08, back = two ? -end : -0.5 * p;
  bar(F, 'arm', { path: [[0, top + bt / 2, back], [0, top + bt / 2, end]], w: bt, h: bt, kind: 'frame' });
  hood(F, 'finial', { at: [0, top + bt - SINK, 0], w: 1.4 * p, h: clamp(0.02 * H, 0.06, 0.12), top: 0.35, kind: 'control', tier: 'small' });
  const bw = reach - 0.5 * p - 0.08, bh = clamp(0.42 * H, 1.4, 3), t = 0.03, L = F.language;
  for (const s of zs) {
    const zc = s * (0.5 * p + 0.06 + bw / 2), n = `banner${two ? (s < 0 ? '_b' : '_f') : ''}`;
    if (L === 'industrial') {
      // a stiff banner: a flat sheet with a weight bar and two marks
      F.block(n, { w: t, h: bh, d: bw, at: [0, top + SINK - bh, zc], kind: 'shell', tier: 'large' });
      F.block(`${n}_weight`, { w: 0.05, h: 0.04, d: bw, at: [0, top + SINK - bh - 0.04 + SINK, zc], kind: 'frame', tier: 'small' });
      for (const sx of [-1, 1]) F.plate(`${n}_mark_${sx < 0 ? 'l' : 'r'}`, { face: sx < 0 ? 'left' : 'right', c: [sx * t / 2, top - 0.3 * bh, zc], size: [0.6 * bw, 0.05 * bh], t: 0.004, kind: 'control', tier: 'small' });
      continue;
    }
    // a cloth banner hanging from the arm and bellying out in the wind (sleek: a sail sweeping out at the foot);
    // its foot weighted by a bar (ribbon) or free
    const b = ({ angular: 0.06, rounded: 0.1, sleek: 0.1 }[L] ?? 0.08) * bh, y1 = top + SINK - t / 2; // (the round cap reaches t / 2 up into the arm)
    const path = L === 'sleek' ? [[0, y1, zc], [0.2 * b, y1 - 0.45 * bh, zc], [b, y1 - 0.8 * bh, zc], [2 * b, y1 - bh, zc]] : L === 'angular' ? [[0, y1, zc], [b, y1 - 0.35 * bh, zc], [0.2 * b, y1 - 0.7 * bh, zc], [b, y1 - bh, zc]] : [[0, y1, zc], [b, y1 - 0.5 * bh, zc], [0, y1 - bh, zc]];
    bar(F, n, { path: path.map((q) => q.map(R4)), w: bw, h: t, side: [0, 0, 1], fr: L === 'angular' ? 0.12 * bh : 0.5 * bh, kind: 'shell', tier: 'large' });
    if (ch.motif === 'ribbon') { const e = path[path.length - 1]; bar(F, `${n}_weight`, { path: [[e[0], R4(e[1] - t / 2 - 0.02 + SINK), R4(zc - bw / 2)], [e[0], R4(e[1] - t / 2 - 0.02 + SINK), R4(zc + bw / 2)]], w: 0.04, h: 0.04, side: [0, 1, 0], kind: 'frame', tier: 'small' }); }
  }
}
function dataPillar(F, ch, X) {
  const { H } = X, k = lw(F), w = clamp(0.2 * H, 0.38, 0.6) * k, d = 0.62 * w;
  const baseH = clamp(0.05 * H, 0.08, 0.14);
  slab(F, 'base', { w: 1.3 * w, d: 1.3 * d, h: baseH, kind: 'lower' });
  const capH = clamp(0.05 * H, 0.08, 0.14), bandH = 0.06, top = H - capH;
  const bands = ch.motif === 'stack' ? [0.42, 0.7] : [0.78];
  let y = baseH - SINK, i = 0;
  const cuts = [...bands.map((f) => baseH + f * (top - baseH)), top];
  for (const c of cuts) {
    const last = c === top, y1 = last ? top + SINK : c;
    slab(F, i ? `body_${i + 1}` : 'body', { at: [0, y, 0], w, d, h: y1 - y, kind: i % 2 ? 'frame' : 'shell' });
    if (!last) { glowStrength(F, slab(F, `glow_${i + 1}`, { at: [0, c, 0], w: w - 0.03, d: d - 0.03, h: bandH, kind: 'light', tier: 'medium' }), 2.6); y = c + bandH; }
    i++;
  }
  slab(F, 'cap', { at: [0, top, 0], w: 1.06 * w, d: 1.06 * d, h: capH, kind: 'frame', tier: 'medium' });
  slab(F, 'crest', { at: [0, H - SINK, 0], w: 0.5 * w, d: 0.5 * d, h: 0.6 * capH, kind: 'control', tier: 'small' });
  // the display on the flat front: a round clock face (ring), a tall data strip (ribbon) or a wide screen (stack)
  const fh = flatHalf(F, w, d), yc = clamp(1.55, baseH + 0.4, cuts[0] - 0.2);
  if (ch.motif === 'ring') {
    const r = Math.min(0.85 * fh, 0.22);
    F.round('dial_bezel', { from: [0, yc, d / 2 - SINK], axis: 'z', r, len: 0.02 + SINK, kind: 'trim', tier: 'medium', sides: 24 });
    glowStrength(F, F.round('dial', { from: [0, yc, d / 2 + 0.02], axis: 'z', r: 0.82 * r, len: 0.006, kind: 'light', tier: 'small', sides: 24 }), 2.2);
  } else {
    const a = 1.7 * fh, b = ch.motif === 'ribbon' ? Math.min(0.9, cuts[0] - baseH - 0.4) : 0.32;
    F.pod('screen', { face: 'front', c: [0, ch.motif === 'ribbon' ? baseH + 0.2 + b / 2 : yc, d / 2], size: [ch.motif === 'ribbon' ? 0.6 * a : a, b], t: 0.012, kind: 'frame', panel: 'light' });
    glowStrength(F, 'screen', 2.2);
  }
  F.part({ type: 'light', name: 'pillar_glow', kind: 'point', at: [0, yc, d / 2 + 0.3], color: WARM, intensity: 0.4, range: 4 }, { kind: 'light', tier: 'small' });
}
const decor = {
  id: 'decor',
  dress: 'decor',
  version: 2,
  about: 'plaza decor: an abstract sculpture on a plinth, a banner mast, a flag, a clock / data pillar with light bands',
  class: 'prop',
  drive: 'height',
  slots: {
    type: { decide: 'required', about: 'the piece', options: { sculpture: 'abstract sculpture on a plinth (1.6-3.5 m)', banner_mast: 'mast with hanging banners (3.5-7 m)', flag: 'flag pole (3-6 m)', data_pillar: 'clock / data pillar with light bands (1.8-3.2 m)' } },
    motif: { decide: 'free', about: 'the form: sculpture rings | ribbon | twisted stack | fins; banners two | one weighted | one with a pole band; flag plain | swallowtail | striped; pillar dial | data strip | two bands and a screen', options: { ring: 'rings / two banners / plain flag / round dial', ribbon: 'ribbon / weighted banner / swallowtail / data strip', stack: 'twisted stack / banner and band / striped flag / two bands and a screen', fin: { about: 'a crown of fins (sculpture)', needs: { type: ['sculpture'] } } } },
    base: { decide: 'free', about: 'the plinth (sculpture)', options: { block: 'a block in the language', drum: 'a turned drum', stepped: 'two steps' } },
    accent: { decide: 'free', about: 'between plinth and piece (sculpture)', options: { glow: 'a light ring', band: 'an accent band', none: 'nothing' } },
  },
  params: {
    height: { min: 1.6, max: 7, unit: 'm', about: 'overall height' },
    width: { min: 0.28, max: 0.5, unit: 'x height', about: 'plinth / footprint width' },
  },
  constraints: typeRange(DECOR_H),
  example: { language: 'sleek', type: 'sculpture', motif: 'ribbon', base: 'drum', accent: 'glow', height: 2.4 },
  layout: decorLayout,
  build(F, P, ch, X) {
    if (ch.type === 'sculpture') sculpture(F, ch, X);
    else if (ch.type === 'banner_mast') mast(F, ch, X, false);
    else if (ch.type === 'flag') mast(F, ch, X, true);
    else dataPillar(F, ch, X);
  },
};

// ================================================================ pad_kit
const LP = { angular: { h: 1, w: 1 }, rounded: { h: 0.82, w: 1.18 }, industrial: { h: 1.18, w: 1.3 }, sleek: { h: 0.68, w: 0.85 } };
const PAD_S = { pad_light: [0.24, 0.5], marking: [2, 6], crate: [0.6, 2.2], cart: [1, 2], chocks: [0.25, 0.5], pad_barrier: [1.2, 2.5] };
function padLayout(P, ch) {
  const S = P.size, W = clamp(P.width * S, 0.2, 2.4);
  const half = Math.max(S, W) / 2;
  return { S, W, Hr: P.height, anchors: {}, boxes: {}, normals: {}, com: [0, 0.3 * S, 0], support: { min: [-half, -half], max: [half, half] } };
}
function padBuild(F, P, ch, X) {
  const { S, W } = X, k = lw(F), pat = ch.pattern, lp = LP[F.language] || LP.angular;
  if (ch.type === 'pad_light') {
    // a flush edge light: a ring in the deck with a lens (dome, square, raised)
    const D = S * k, h = clamp(0.25 * S, 0.06, 0.1) * lp.h;
    footing(F, 'ring', { w: D, h: 0.45 * h, kind: 'lower' });
    let lens;
    if (pat === 'ribbed') lens = F.dome('lens', { at: [0, 0.45 * h - SINK, 0], r: 0.2 * D, h: 0.55 * h + SINK, kind: 'light', tier: 'medium' });
    else if (pat === 'panelled') lens = post(F, 'lens', { base: [0, 0.45 * h - SINK, 0], h: 0.3 * h + SINK, w: 0.3 * D, kind: 'light', tier: 'medium', section: 'square' });
    else lens = F.round('lens', { from: [0, 0.45 * h - SINK, 0], axis: 'y', r: 0.19 * D, r_top: 0.16 * D, len: h, kind: 'light', tier: 'medium' });
    glowStrength(F, lens, 3);
    for (const [i, a] of [90, 210, 330].entries()) F.round(`stud_${i + 1}`, { from: [R4(0.255 * D * Math.cos((a * Math.PI) / 180)), 0.45 * h - SINK, R4(0.255 * D * Math.sin((a * Math.PI) / 180))], axis: 'y', r: 0.035 * D, len: 0.004 + SINK, kind: 'control', tier: 'small', sides: 12 });
    F.part({ type: 'light', name: 'edge_glow', kind: 'point', at: [0, h + 0.05, 0], color: '#ffd9a0', intensity: 0.5, range: 3 }, { kind: 'light', tier: 'small' });
    return;
  }
  if (ch.type === 'marking') {
    // a marking set on a dark mat: chevrons (ribbed), dashes (panelled) or corner brackets (banded)
    // the mat's section in the language: a plain mat with edge ticks (angular), studs along both edges (rounded),
    // kerbs standing beside both long edges (industrial), a mat raised on a wider base plate (sleek)
    const L = S, Wm = clamp(0.25 * S, 0.5, 1.4) * k * lp.w, mt0 = 0.012, t = 0.004, Lg = F.language, mb = Lg === 'sleek' ? 0.012 : 0, mt = mb + mt0;
    const matPts = (w, l, rr) => [[-w / 2, -l / 2], [w / 2, -l / 2], [w / 2, l / 2], [-w / 2, l / 2]].map(([x, z]) => [R4(x), R4(z), { r: R4(rr) }]);
    if (mb) F.part({ type: 'shape', name: 'base', plane: 'xz', points: matPts(Wm + 0.2, L + 0.2, 0.2 * Wm + 0.1), d: mb, at: [0, 0, 0] }, { kind: 'lower', tier: 'large', thin: mb });
    if (Lg === 'industrial') F.block('mat', { w: Wm, h: mt0, d: L, at: [0, 0, 0], kind: 'recess', tier: 'large' });
    else F.part({ type: 'shape', name: 'mat', plane: 'xz', points: Lg === 'angular' ? chamferRect(Wm, L, 0.1, 0.004) : matPts(Wm, L, (Lg === 'sleek' ? 0.2 : 0.1) * Wm), d: mt0, at: [0, mb ? mb - SINK : 0, 0] }, { kind: 'recess', tier: 'large', thin: mt0 });
    const shape = (n, pts) => F.part({ type: 'shape', name: n, plane: 'xz', points: pts.map(([x, z]) => [R4(x), R4(z), { r: 0.004 }]), d: t, at: [0, mt, 0] }, { kind: 'hazard', tier: 'medium', thin: t });
    if (Lg === 'industrial') for (const s of [-1, 1]) F.block(`kerb_${s < 0 ? 'l' : 'r'}`, { w: 0.06, h: mt0 + 0.03, d: L, at: [s * (Wm / 2 + 0.03 - SINK), 0, 0], kind: 'control', tier: 'medium' });
    else if (Lg === 'rounded') {
      // two soft bumpers beside each long edge, pressed against the mat (a few long ones: a row of studs was
      // heavy and noisy)
      for (const s of [-1, 1]) for (const [i, zc] of [[1, -0.25 * L], [2, 0.25 * L]]) F.oval(`bumper_${s < 0 ? 'l' : 'r'}_${i}`, { at: [R4(s * (Wm / 2 + 0.04 - SINK)), 0, R4(zc)], w: 0.08, d: R4(0.24 * L), h: 0.04, r: 0.48, kind: 'control', tier: 'medium' });
    }
    else for (const s of [-1, 1]) F.block(`tick_${s < 0 ? 'l' : 'r'}`, { w: 0.04 * Wm, h: t, d: 0.3 * L, at: [s * 0.455 * Wm, mt, 0], kind: 'control', tier: 'small' });
    if (pat === 'ribbed') {
      const n = Math.max(2, Math.round(L / 1.1)), step = L / n, a = 0.18 * Wm;
      for (let i = 0; i < n; i++) { const z = -L / 2 + step * (i + 0.5), x = 0.38 * Wm; shape(`chevron_${i + 1}`, [[-x, z - 0.25 * step], [0, z + 0.15 * step], [x, z - 0.25 * step], [x, z - 0.25 * step + a], [0, z + 0.15 * step + a], [-x, z - 0.25 * step + a]]); }
    } else if (pat === 'panelled') {
      const n = Math.max(3, Math.round(L / 0.8)), step = L / n;
      for (let i = 0; i < n; i++) F.block(`dash_${i + 1}`, { w: 0.18 * Wm, h: t, d: 0.55 * step, at: [0, mt, -L / 2 + step * (i + 0.5)], kind: 'hazard', tier: 'medium' });
    } else {
      const x = Wm / 2 - 0.03 - 0.04 * Wm, z = L / 2 - 0.03 - 0.04 * Wm, a = Math.min(0.4 * Wm, 0.5, x - 0.08 * Wm), b = Math.min(0.08, 0.2 * Wm);
      for (const [sx, sz, n] of [[-1, -1, 'bl'], [1, -1, 'br'], [-1, 1, 'fl'], [1, 1, 'fr']]) shape(`corner_${n}`, [[sx * x, sz * z], [sx * (x - a), sz * z], [sx * (x - a), sz * (z - b)], [sx * (x - b), sz * (z - b)], [sx * (x - b), sz * (z - a)], [sx * x, sz * (z - a)]][sx * sz > 0 ? 'slice' : 'reverse']());
      F.block('centre_bar', { w: 0.1 * Wm, h: t, d: 0.6 * L, at: [0, mt, 0], kind: 'hazard', tier: 'medium' });
    }
    return;
  }
  if (ch.type === 'crate') {
    const L = S, Wd = Math.min(W, 1.2 * L) * k * lp.w, H = clamp(X.Hr * L, 0.4, 1.4) * lp.h;
    const m = clamp(0.08 * Math.min(Wd, H), 0.03, 0.08), dp = Math.max(0.006, 2 * F.proud);
    // the body in the language: a box on two skids (industrial), a chamfered case under a raked lid (angular), a
    // soft case under a domed lid (rounded), a slim case floating on a recessed plinth (sleek)
    const Lg = F.language, cr = { angular: 0.12, rounded: 0.2, sleek: 0.1 }[Lg] ?? 0, c0 = cr * Math.min(Wd, L);
    const yb = Lg === 'industrial' ? 0.08 : Lg === 'sleek' ? 0.07 : 0, Hb = H - yb;
    if (Lg === 'industrial') for (const s of [-1, 1]) F.block(`skid_${s < 0 ? 'l' : 'r'}`, { w: 0.1, h: yb + SINK, d: L, at: [s * 0.36 * Wd, 0, 0], kind: 'recess', tier: 'medium' });
    if (Lg === 'sleek') F.oval('plinth', { at: [0, 0, 0], w: 0.8 * Wd, d: 0.8 * L, h: yb + SINK, r: cr, kind: 'recess', tier: 'medium' });
    const ins = pat === 'panelled' && !cr ? ['front', 'back'].map((face) => ({ face, rect: [m, m, Wd - 2 * m, Hb - 2 * m], depth: dp })).concat(['left', 'right'].map((face) => ({ face, rect: [m, m, L - 2 * m, Hb - 2 * m], depth: dp }))) : [];
    if (!cr) F.block('body', { w: Wd, h: Hb, d: L, at: [0, yb, 0], kind: 'shell', tier: 'large', insets: ins });
    else if (Lg === 'angular') F.part({ type: 'shape', name: 'body', plane: 'xz', points: chamferRect(Wd, L, cr, 0.004), d: Hb, at: [0, yb, 0] }, { kind: 'shell', tier: 'large', thin: Math.min(Wd, L, Hb) });
    else F.oval('body', { at: [0, yb, 0], w: Wd, d: L, h: Hb, r: cr, kind: 'shell', tier: 'large' });
    // on a curved or chamfered case the side details keep to the flat middle of each face
    const zf = Math.min(0.4 * L, L / 2 - c0 - 0.02), zs = Math.min(0.3 * L, L / 2 - c0 - 0.06), xf = Wd / 2 - c0 - 0.02;
    if (pat === 'banded') for (const z of [-zs, zs]) for (const s of [-1, 1]) F.plate(`strap_${z < 0 ? 'b' : 'f'}_${s < 0 ? 'l' : 'r'}`, { face: s < 0 ? 'left' : 'right', c: [s * Wd / 2, yb + Hb / 2, z], size: [0.08 * L, Hb], t: 0.006, kind: 'frame', tier: 'medium' });
    if (pat === 'ribbed') for (const s of [-1, 1]) F.ribs(`rib_${s < 0 ? 'l' : 'r'}`, { face: s < 0 ? 'left' : 'right', x: s * Wd / 2, y: yb + 0.15 * Hb, z0: -zf, z1: zf, h: 0.7 * Hb, count: 6, t: 0.01, kind: 'frame' });
    // a curved case shows its panels as raised plates (insets need a box)
    const pz = pat === 'panelled' && cr ? 0.008 : 0;
    if (pz) for (const s of [-1, 1]) F.plate(`panel_${s < 0 ? 'b' : 'f'}`, { face: s < 0 ? 'back' : 'front', c: [0, yb + Hb / 2, s * L / 2], size: [2 * xf, Hb - 2 * m], t: pz, kind: 'trim', tier: 'medium' });
    const lt = { angular: 0.03, rounded: 0.12, industrial: 0.03, sleek: 0.05 }[Lg] ?? 0.03, lw0 = Wd - 2 * m, ld = L - 2 * m;
    if (Lg === 'angular') F.part({ type: 'shape', name: 'lid', plane: 'zy', points: [[-ld / 2, 0], [ld / 2, 0], [ld / 2, 0.03], [-ld / 2, 0.03 + 0.18 * ld]].map(([z, y]) => [R4(z), R4(y), { r: 0.006 }]), d: lw0, at: [0, H - SINK, 0] }, { kind: 'frame', tier: 'medium', thin: 0.03 });
    else if (Lg === 'rounded') cap(F, 'lid', { at: [0, H - SINK, 0], w: lw0, d: ld, h: lt, top: 0.85, kind: 'frame', tier: 'medium' });
    else slab(F, 'lid', { at: [0, H - SINK, 0], w: Lg === 'sleek' ? Wd + 0.04 : lw0, d: Lg === 'sleek' ? L + 0.04 : ld, h: lt, round: false, kind: 'frame', tier: 'medium' });
    const zl = L / 2 + (ins.length ? -dp : pz);
    F.plate('label', { face: 'front', c: [0, yb + 0.62 * Hb, zl], size: [Math.min(0.4 * Wd, 2 * xf - 0.04), 0.14 * Hb], t: 0.004, kind: 'hazard', tier: 'small', claim: !ins.length });
    const lx = cr ? Math.min(0.18 * Wd + 0.035, xf - 0.04) : 0.36 * Wd;
    for (const s of [-1, 1]) F.plate(`latch_${s < 0 ? 'l' : 'r'}`, { face: 'front', c: [s * lx, yb + 0.85 * Hb, zl], size: [0.07, 0.08], t: 0.014, kind: 'control', tier: 'small', claim: !ins.length });
    return;
  }
  if (ch.type === 'cart') {
    // a service cart: chassis on four wheels, a tank (ribbed), a tool box (panelled) or a flat bed with rails (banded)
    const L = S, Wd = clamp(0.5 * S, 0.6, 1) * k, r = clamp(0.12 * L, 0.1, 0.18) * lp.w, y0 = 0.8 * r, chH = clamp(0.15 * L, 0.14, 0.24) * lp.h, top = y0 + chH;
    // the chassis in the language: a raked nose (angular), a soft tub (rounded), a box with bumpers fore and aft
    // (industrial), a slim slab (sleek)
    const Lg = F.language, wz = Lg === 'rounded' ? 0.26 : 0.32;
    if (Lg === 'angular') F.part({ type: 'shape', name: 'chassis', plane: 'zy', points: [[-L / 2, 0], [0.38 * L, 0], [L / 2, 0.55 * chH], [L / 2, chH], [-L / 2, chH]].map(([z, y]) => [R4(z), R4(y), { r: 0.008 }]), d: Wd, at: [0, y0, 0] }, { kind: 'frame', tier: 'large', thin: chH });
    else if (Lg === 'rounded') F.oval('chassis', { at: [0, y0, 0], w: Wd, d: L, h: chH, r: 0.2, kind: 'frame', tier: 'large' });
    else F.block('chassis', { w: Wd, h: chH, d: L, at: [0, y0, 0], kind: 'frame', tier: 'large' });
    if (Lg === 'industrial') for (const s of [-1, 1]) F.block(`bumper_${s < 0 ? 'b' : 'f'}`, { w: 0.9 * Wd, h: 0.6 * chH, d: 0.08, at: [0, y0 + 0.2 * chH, s * (L / 2 + 0.04 - SINK)], kind: 'control', tier: 'medium' });
    for (const [sx, sz, n] of [[-1, -1, 'bl'], [1, -1, 'br'], [-1, 1, 'fl'], [1, 1, 'fr']]) F.round(`wheel_${n}`, { from: [sx * (Wd / 2 - SINK), r, sz * wz * L], axis: sx < 0 ? '-x' : 'x', r, len: 0.08, kind: 'recess', tier: 'medium', sides: Math.max(16, F.L.sides) });
    if (pat === 'ribbed') {
      F.oval('tank', { at: [0, top - SINK, -0.08 * L], w: 0.84 * Wd, d: 0.66 * L, h: clamp(0.4 * L, 0.45, 0.75), r: 0.48, kind: 'shell', tier: 'large' });
      F.plate('tank_band', { face: 'top', c: [0, top - SINK + clamp(0.4 * L, 0.45, 0.75), -0.08 * L], size: [0.3 * Wd, 0.3 * L], t: 0.008, kind: 'hazard', tier: 'small', claim: false });
    } else if (pat === 'panelled') {
      const bh = clamp(0.35 * L, 0.4, 0.6), m = 0.04;
      F.block('toolbox', { w: 0.9 * Wd, h: bh, d: 0.6 * L, at: [0, top - SINK, -0.12 * L], kind: 'shell', tier: 'large', insets: [{ face: 'front', rect: [m, m, 0.9 * Wd - 2 * m, 0.45 * bh - m], depth: 0.008 }, { face: 'front', rect: [m, 0.55 * bh, 0.9 * Wd - 2 * m, 0.45 * bh - m], depth: 0.008 }] });
    } else for (const s of [-1, 1]) bar(F, `rail_${s < 0 ? 'l' : 'r'}`, { capStart: 'flat', capEnd: 'flat', path: [[s * 0.42 * Wd, top - SINK, -0.4 * L], [s * 0.42 * Wd, top + 0.25, -0.4 * L], [s * 0.42 * Wd, top + 0.25, 0.2 * L], [s * 0.42 * Wd, top - SINK, 0.2 * L]], w: 0.035, h: 0.035, side: [1, 0, 0], fr: 0.06, kind: 'frame' });
    // the handle in the language: a loop over the front (rounded), a raked tiller (the others)
    if (Lg === 'rounded') bar(F, 'handle', { capStart: 'flat', capEnd: 'flat', path: [[-0.28 * Wd, top - SINK, 0.42 * L], [-0.28 * Wd, top + 0.55, 0.42 * L], [0.28 * Wd, top + 0.55, 0.42 * L], [0.28 * Wd, top - SINK, 0.42 * L]], w: 0.04, h: 0.04, side: [0, 0, 1], fr: 0.12, kind: 'control' });
    else bar(F, 'handle', { capStart: 'flat', path: [[0, top - SINK, 0.45 * L], [0, top + 0.5, 0.5 * L], [0, top + 0.62, 0.62 * L]], w: 0.04, h: 0.04, fr: 0.12, kind: 'control' });
    return;
  }
  if (ch.type === 'chocks') {
    const L = S, h = 0.45 * L, w = clamp(0.6 * L, 0.15, 0.3) * k;
    // the side profile in the language: a straight wedge (angular), a soft hump (rounded), a stepped wedge
    // (industrial), a long low blade (sleek)
    const PR = {
      angular: [[-L / 2, 0], [L / 2, 0], [-L / 2 + 0.3 * L, h], [-L / 2, h]],
      rounded: [[-L / 2, 0], [L / 2, 0], [0.25 * L, 0.35 * h], [0, 0.78 * h], [-0.25 * L, h], [-L / 2, h]],
      industrial: [[-L / 2, 0], [L / 2, 0], [0.1 * L, 0.55 * h], [-0.1 * L, 0.55 * h], [-0.1 * L, h], [-L / 2, h]],
      sleek: [[-L / 2, 0], [L / 2, 0], [-0.2 * L, 0.8 * h], [-L / 2, 0.8 * h]],
    };
    const rr = F.language === 'rounded' ? 0.03 : F.language === 'sleek' ? 0.015 : 0.006;
    const prof = (PR[F.language] || PR.angular).map(([z, y]) => [R4(z), R4(y), { r: rr }]);
    const xs = pat === 'panelled' ? [-0.4 * L - w / 2, 0.4 * L + w / 2] : [0];
    xs.forEach((x, i) => {
      const n = xs.length > 1 ? `chock_${i + 1}` : 'chock';
      F.part({ type: 'shape', name: n, plane: 'zy', points: prof, d: w, at: [x, 0, 0] }, { kind: 'shell', tier: 'large', thin: w });
      if (pat === 'panelled') F.plate(`${n}_tag`, { face: 'back', c: [x, 0.36 * h, -L / 2], size: [0.45 * w, 0.2 * h], t: 0.004, kind: 'control', tier: 'small' });
      if (pat === 'banded') F.plate(`${n}_stripe`, { face: 'back', c: [x, 0.5 * h, -L / 2], size: [0.8 * w, 0.3 * h], t: 0.004, kind: 'hazard', tier: 'small' });
    });
    const zc = -L / 2 + 0.12 * L;
    const ht = F.language === 'sleek' ? 0.8 * h : h;
    if (pat === 'panelled') bar(F, 'handle', { capStart: 'flat', capEnd: 'flat', path: [[xs[0], ht - SINK, zc], [xs[0], ht + 0.12, zc], [xs[1], ht + 0.12, zc], [xs[1], ht - SINK, zc]], w: 0.022, h: 0.022, side: [0, 0, 1], fr: 0.05, kind: 'frame' });
    else F.plate('grip', { face: 'top', c: [0, F.language === 'sleek' ? 0.8 * h : h, -L / 2 + 0.15 * L], size: [0.5 * w, 0.12 * L], t: 0.008, kind: 'control', tier: 'small' });
    return;
  }
  // pad_barrier: a jersey barrier (banded), a solid panel on feet (ribbed), a frame with rails (panelled)
  const L = S, H = clamp(X.Hr * 1.3, 0.8, 1.15);
  if (pat === 'banded') {
    // the section in the language: a faceted jersey (angular), a soft hump (rounded), an inverted T with a deep
    // web (industrial), a leaning fin (sleek); the glow and the accent end caps ride its flat top
    const d = 0.55 * k * lp.w, q = (r) => ({ r });
    const PROF = {
      angular: [[-d / 2, 0], [d / 2, 0], [0.22 * d, 0.25 * H], [0.16 * d, H], [-0.16 * d, H], [-0.22 * d, 0.25 * H]],
      rounded: [[-d / 2, 0, q(0.02)], [d / 2, 0, q(0.02)], [0.3 * d, 0.55 * H, q(0.25 * d)], [0.18 * d, H, q(0.05 * d)], [-0.18 * d, H, q(0.05 * d)], [-0.3 * d, 0.55 * H, q(0.25 * d)]],
      industrial: [[-d / 2, 0], [d / 2, 0], [d / 2, 0.2 * H], [0.16 * d, 0.3 * H], [0.16 * d, H], [-0.16 * d, H], [-0.16 * d, 0.3 * H], [-d / 2, 0.2 * H]],
      sleek: [[-d / 2, 0], [d / 2, 0], [0.12 * d, H], [-0.26 * d, H]],
    };
    const zt = F.language === 'sleek' ? -0.07 * d : 0;
    const prof = (PROF[F.language] || PROF.angular).map(([z, y, o]) => [R4(z), R4(y), o ?? { r: 0.01 }]);
    F.part({ type: 'shape', name: 'barrier', plane: 'zy', points: prof, d: L, at: [0, 0, 0] }, { kind: 'shell', tier: 'large', thin: 0.3 * d });
    glowStrength(F, F.block('top_glow', { w: 0.6 * L, h: 0.02, d: 0.16 * d, at: [0, H - SINK, zt], kind: 'light', tier: 'small' }), 2.6);
    for (const s of [-1, 1]) F.block(`end_${s < 0 ? 'l' : 'r'}`, { w: 0.12 * L, h: 0.02, d: 0.2 * d, at: [s * 0.4 * L, H - SINK, zt], kind: 'control', tier: 'small' });
    return;
  }
  const fh = 0.08, t = 0.06 * k * lp.w;
  // the feet in the language: square sled feet (industrial), chamfered sled feet (angular), turned discs (rounded,
  // sleek)
  for (const s of [-1, 1]) {
    const n = `foot_${s < 0 ? 'l' : 'r'}`, at = [s * 0.38 * L, 0, 0];
    if (F.language === 'industrial') F.block(n, { w: 0.12, h: fh, d: 0.5, at, kind: 'recess', tier: 'medium' });
    else if (F.language === 'angular') F.part({ type: 'shape', name: n, plane: 'zy', points: [[-0.3, 0], [0.3, 0], [0.08, fh], [-0.08, fh]].map(([z, y]) => [R4(z), R4(y), { r: 0.006 }]), d: 0.12, at }, { kind: 'recess', tier: 'medium', thin: fh });
    else footing(F, n, { at, w: F.language === 'sleek' ? 0.34 : 0.44, h: fh, kind: 'recess' });
  }
  if (pat === 'ribbed') {
    F.block('panel', { w: L, h: H - fh, d: t, at: [0, fh - SINK, 0], kind: 'shell', tier: 'large' });
    for (const [i, f] of [[1, 0.3], [2, 0.62]]) for (const s of [-1, 1]) F.plate(`hazard_${i}_${s < 0 ? 'b' : 'f'}`, { face: s < 0 ? 'back' : 'front', c: [0, fh + f * (H - fh), s * t / 2], size: [0.92 * L, 0.12 * (H - fh)], t: 0.004, kind: 'hazard', tier: 'medium' });
    glowStrength(F, F.block('top_glow', { w: 0.9 * L, h: 0.025, d: 0.6 * t, at: [0, H - SINK, 0], kind: 'light', tier: 'small' }), 2.6);
  } else {
    const p = 0.06 * k;
    for (const s of [-1, 1]) post(F, `post_${s < 0 ? 'l' : 'r'}`, { base: [s * 0.38 * L, fh - SINK, 0], h: H - fh + SINK, w: p, kind: 'frame' });
    for (const [i, f] of [[1, 0.45], [2, 0.92]]) F.block(`rail_${i}`, { w: 0.76 * L - 2 * halfX(F, p) + 2 * SINK, h: 0.08, d: 0.6 * p, at: [0, fh + f * (H - fh) - 0.08, 0], kind: i === 2 ? 'hazard' : 'shell', tier: 'medium' });
    for (const s of [-1, 1]) F.plate(`tag_${s < 0 ? 'b' : 'f'}`, { face: s < 0 ? 'back' : 'front', c: [0, fh + 0.45 * (H - fh) - 0.04, s * 0.3 * p], size: [0.16 * L, 0.06], t: 0.004, kind: 'control', tier: 'small' });
    for (const s of [-1, 1]) glowStrength(F, F.dome(`beacon_${s < 0 ? 'l' : 'r'}`, { at: [s * 0.38 * L, H - SINK, 0], r: 0.6 * p, h: 0.06, kind: 'light', tier: 'small' }), 2.8);
  }
}
const padKit = {
  id: 'pad_kit',
  dress: 'landing',
  version: 2,
  about: 'landing pad and hangar dressing: pad edge light, pad marking set, cargo crate, service cart, wheel chocks, portable pad barrier',
  class: 'prop',
  drive: 'size',
  slots: {
    type: { decide: 'required', about: 'the piece', options: { pad_light: 'flush pad edge light (0.24-0.5 m)', marking: 'pad marking set on a mat (2-6 m long)', crate: 'cargo crate (0.6-2.2 m)', cart: 'fuel / service cart (1-2 m)', chocks: 'wheel chocks (0.25-0.5 m)', pad_barrier: 'portable pad barrier (1.2-2.5 m)' } },
    pattern: { decide: 'free', about: 'the variant: light dome | square | raised; marking chevrons | dashes | corners; crate ribs | panels | straps; cart tank | tool box | bed rails; chocks single | pair with handle | striped; barrier panel | rails | jersey', options: { ribbed: 'first variant', panelled: 'second variant', banded: 'third variant' } },
  },
  params: {
    size: { min: 0.24, max: 6, unit: 'm', about: 'the main size (length or diameter)' },
    width: { min: 0.5, max: 1, unit: 'x size', about: 'width (crate)' },
    height: { min: 0.5, max: 0.9, unit: 'ratio', about: 'height share (crate, barrier)' },
  },
  constraints: typeRange(PAD_S, 'size'),
  example: { language: 'industrial', type: 'crate', pattern: 'banded', size: 1.2 },
  layout: padLayout,
  build: padBuild,
};

// ================================================================ hologram
const HOLO_H = { panel: [1.6, 2.6], ad_column: [2.2, 3.2], projector: [0.8, 2], ticker: [2.4, 3.2], waypoint: [1.2, 2.6] };
function holoLayout(P, ch) {
  const H = P.height, W = P.width;
  return { H, S: H, W, anchors: {}, boxes: {}, normals: {}, com: [0, 0.3 * H, 0], support: { min: [-W / 2, -W / 2], max: [W / 2, W / 2] } };
}
function emitter(F, ch, w, h, name = 'emitter', minTop = 0) {
  if (ch.emitter === 'disc') {
    // a turned disc whose rim is the language: a chamfer (angular), a soft shoulder (rounded), a step
    // (industrial), a low cone (sleek); its flat top never narrower than what stands on it (minTop)
    const R = w / 2, tf = { angular: 0.8, rounded: 0.85, industrial: 0.75, sleek: 0.55 }[F.language] ?? 1, t = Math.min(R, Math.max(tf * R, minTop + 0.01));
    const prof = F.language === 'industrial' ? [[0, 0], [R, 0], [R, 0.55 * h], [t, 0.55 * h], [t, h], [0, h]]
      : F.language === 'sleek' ? [[0, 0], [R, 0], [R, 0.15 * h], [t, h], [0, h]]
        : [[0, 0], [R, 0], [R, (F.language === 'rounded' ? 0.6 : 0.5) * h], [t, h], [0, h]];
    return F.head(name, { from: [0, 0, 0], axis: 'y', profile: prof.map(([a, b]) => [R4(a), R4(b)]), kind: 'lower', tier: 'large', fillet: Math.min(0.012, 0.2 * h, 0.1 * R) });
  }
  if (ch.emitter === 'ring') return footing(F, name, { w, h, kind: 'lower', tier: 'large' });
  return slab(F, name, { w, d: 0.7 * w, h, kind: 'lower', tier: 'large' });
}
/**
 * The beam's collar on the emitter in the language: a raised turned boss (rounded), a thin collar ring (the
 * others). Returns its height (the beam starts on its flat top).
 */
function collar(F, y, r) {
  if (F.language === 'rounded') { const h = 0.05, R = 1.1 * r; F.head('collar', { from: [0, y - SINK, 0], axis: 'y', profile: [[0, 0], [R4(R), 0], [R4(R), R4(0.3 * h)], [R4(0.55 * R), h], [0, h]], kind: 'control', tier: 'small', fillet: 0.006 }); return h - SINK; }
  F.round('collar', { from: [0, y - SINK, 0], axis: 'y', r, len: 0.012 + SINK, kind: 'control', tier: 'small', sides: 20 });
  return 0.012;
}
function holoBuild(F, P, ch, X) {
  const { H, W } = X, k = lw(F), content = ch.content, seed = Math.round(1000 * (P.width % 0.1)) + 3;
  const light = (y) => F.part({ type: 'light', name: 'holo_glow', kind: 'point', at: [0, y, 0.3], color: LIGHT, intensity: 0.5, range: 5 }, { kind: 'light', tier: 'small' });
  if (ch.type === 'panel') {
    const bh = clamp(0.075 * H, 0.13, 0.2) * (F.language === 'industrial' ? 1.5 : 1), pw = W * (F.language === 'sleek' ? 1.15 : 1), ph = clamp(0.32 * H, 0.45, 0.9), y1 = H - ph;
    emitter(F, ch, 0.62 * pw * Math.max(k, 0.9), bh);
    const ct = collar(F, bh, 0.2 * 0.62 * pw * Math.max(k, 0.9));
    const rh = 0.035, yr = y1 - rh, beam = clamp(0.012 * k, 0.01, 0.018);
    glowStrength(F, F.round('beam', { from: [0, bh + ct - SINK, 0], axis: 'y', r: beam, len: yr - bh - ct + 2 * SINK, kind: 'light', tier: 'small', sides: 12 }), 2.4);
    glowStrength(F, F.block('rail', { w: 0.9 * pw, h: rh, d: 0.04, at: [0, yr, 0], kind: 'light', tier: 'small' }), 2.4);
    // the screen's outline in the language: a clipped top (angular), a rounded top (rounded), a leaning
    // parallelogram (sleek), a plain rectangle (industrial); the bottom edge always sits flat on the rail
    const x = pw / 2, h = ph + SINK, c = 0.28 * Math.min(h, pw), o = { r: 0.004 };
    const SP = {
      angular: [[-x, 0, o], [x, 0, o], [x, h - c, o], [x - c, h, o], [-x + c, h, o], [-x, h - c, o]],
      rounded: [[-x, 0, { r: 0.02 }], [x, 0, { r: 0.02 }], [x, h, { r: c }], [-x, h, { r: c }]],
      sleek: [[-x, 0, o], [x, 0, o], [x + 0.2 * h, h, o], [-x + 0.2 * h, h, o]],
    };
    const scr = SP[F.language] ? F.part({ type: 'shape', name: 'screen', plane: 'xy', points: SP[F.language].map(([a, b, q]) => [R4(a), R4(b), q]), d: 0.012, at: [0, y1 - SINK, 0] }, { kind: 'light', tier: 'medium', thin: 0.012 })
      : F.block('screen', { w: pw, h, d: 0.012, at: [0, y1 - SINK, 0], kind: 'light', tier: 'medium' });
    holoMark(F, scr, { content, seed, scroll: content === 'bars' ? 0.2 : 0 });
    light(y1 + ph / 2);
    return;
  }
  if (ch.type === 'ad_column') {
    const D = clamp(W, 0.6, 1.4) * k, bh = clamp(0.08 * H, 0.15, 0.25), capH = clamp(0.06 * H, 0.1, 0.18), ch0 = H - bh - capH;
    emitter(F, { emitter: ch.emitter === 'block' ? 'disc' : ch.emitter }, 1.18 * D, bh, 'emitter', D / 2);
    // the column in the language: a tapering column under a small crown (sleek), straight for the others
    const tp = F.language === 'sleek' ? 0.72 : 1;
    holoMark(F, F.round('column', { from: [0, bh - SINK, 0], axis: 'y', r: D / 2, r_top: tp !== 1 ? tp * D / 2 : null, len: ch0 + 2 * SINK, kind: 'light', tier: 'large', sides: 24 }), { content, seed, scroll: 0.25 });
    hood(F, 'crown', { at: [0, H - capH, 0], w: 1.12 * tp * D, h: capH, top: 0.7, kind: 'shell' });
    F.round('crown_stud', { from: [0, H - SINK, 0], axis: 'y', r: 0.2 * D, len: 0.05 + SINK, kind: 'control', tier: 'small', sides: 20 });
    light(H / 2);
    return;
  }
  if (ch.type === 'projector') {
    const bw = clamp(0.6 * W, 0.45, 0.85) * k, ct = 0.012, bh0 = clamp(0.24 * H, 0.2, 0.42), bh = bh0 + ct, lr = 0.16 * bw, lh = 0.03;
    emitter(F, ch, bw, bh0);
    F.round('collar', { from: [0, bh0 - SINK, 0], axis: 'y', r: 0.21 * bw, len: ct + SINK, kind: 'control', tier: 'small', sides: 20 });
    glowStrength(F, F.round('lens', { from: [0, bh - SINK, 0], axis: 'y', r: lr, len: lh + SINK, kind: 'light', tier: 'small', sides: 20 }), 3);
    const cr = clamp(0.4 * W, 0.25, 0.5), clen = H - bh - lh - 0.012;
    holoMark(F, F.round('cone', { from: [0, bh + lh, 0], axis: 'y', r: 0.8 * lr, r_top: cr, len: clen, kind: 'light', tier: 'large', sides: 24 }), { content: content === 'glyphs' ? 'rings' : content, seed, scroll: 0.15 });
    light(bh + clen / 2);
    return;
  }
  if (ch.type === 'ticker') {
    const p = clamp(0.1 * H, 0.14, 0.24) * k, tr = clamp(0.5 * W, 0.3, 0.7), th = 0.3, yt = clamp(H - 0.6, 1.2, 2.4);
    emitter(F, ch, 2.4 * p, 0.06);
    post(F, 'post', { base: [0, 0.06 - SINK, 0], h: yt - 0.05 - 0.06 + SINK, w: p, kind: 'frame' });
    hood(F, 'ticker_base', { at: [0, yt - 0.05, 0], w: 2 * tr + 0.04, h: 0.05, top: 0.4, kind: 'shell', up: true });
    holoMark(F, F.round('ticker', { from: [0, yt - SINK, 0], axis: 'y', r: tr, len: th + 2 * SINK, kind: 'light', tier: 'medium', sides: 24 }), { content: 'ticker', seed, scroll: 0.6 });
    F.part({ type: 'shape', name: 'ticker_top', plane: 'xz', points: chamferRect(2 * tr + 0.04, 2 * tr + 0.04, 0.29, 0.02), d: 0.04, at: [0, yt + th, 0] }, { kind: 'shell', tier: 'medium', thin: 0.04 });
    post(F, 'post_upper', { base: [0, yt + th + 0.04 - SINK, 0], h: H - (yt + th + 0.04) + SINK, w: 0.8 * p, top: 0.8, kind: 'control', tier: 'small' });
    light(yt + th / 2);
    return;
  }
  // waypoint: a ground emitter, a light beam and a floating diamond marker turning to face the viewer
  const ew = clamp(0.6 * W, 0.35, 0.8) * k, eh = F.language === 'industrial' ? 0.14 : 0.08, mh = clamp(0.3 * H, 0.4, 0.8), mw = 0.62 * mh, y1 = H - mh;
  emitter(F, { emitter: ch.emitter === 'block' ? 'ring' : ch.emitter }, ew, eh);
  const ct = collar(F, eh, 0.12 * ew);
  glowStrength(F, F.round('beam', { from: [0, eh + ct - SINK, 0], axis: 'y', r: 0.018, len: y1 - eh - ct + 2 * SINK, kind: 'light', tier: 'small', sides: 12 }), 2.4);
  // the marker in the language: a diamond (angular), a soft shield (rounded), a flat-topped pin pointing down
  // (industrial), a slim tall drop (sleek); a short flat foot on the beam in every one
  const h2 = 0.5 * mw, rr = { r: 0.22 * mw };
  const MK = {
    angular: [[-0.04, 0], [0.04, 0], [h2, 0.45 * mh], [0.04, mh], [-0.04, mh], [-h2, 0.45 * mh]],
    rounded: [[-0.04, 0], [0.04, 0], [h2, 0.4 * mh, rr], [h2, 0.82 * mh, rr], [0.2 * mw, mh], [-0.2 * mw, mh], [-h2, 0.82 * mh, rr], [-h2, 0.4 * mh, rr]],
    industrial: [[-0.04, 0], [0.04, 0], [h2, 0.4 * mh], [h2, mh], [-h2, mh], [-h2, 0.4 * mh]],
    sleek: [[-0.03, 0], [0.03, 0], [0.32 * mw, 0.55 * mh], [0, mh], [-0.32 * mw, 0.55 * mh]],
  };
  const pts = (MK[F.language] || MK.angular).map(([x, y, q]) => [R4(x), R4(y), q ?? { r: 0.006 }]);
  holoMark(F, F.part({ type: 'shape', name: 'marker', plane: 'xy', points: pts, d: 0.014, at: [0, y1, 0] }, { kind: 'light', tier: 'medium', thin: 0.014 }), { content: 'arrow', seed, billboard: true });
  light(y1 + mh / 2);
}
const hologram = {
  id: 'hologram',
  dress: 'hologram',
  version: 2,
  about: 'hologram and screen: a floating panel on an emitter, a cylinder ad column, a projector with a light cone, a ticker ring on a post, a waypoint marker (see-through animated content via @rusticstack/agent-art-three/holo)',
  class: 'prop',
  drive: 'height',
  slots: {
    type: { decide: 'required', about: 'the hologram', options: { panel: 'floating panel on an emitter (1.6-2.6 m)', ad_column: 'cylinder ad column (2.2-3.2 m)', projector: 'projector base and light cone (0.8-2 m)', ticker: 'ticker ring on a post (2.4-3.2 m)', waypoint: 'waypoint marker on a light beam (1.2-2.6 m)' } },
    emitter: { decide: 'free', about: 'the emitter base', options: { block: 'a block in the language', disc: 'a turned disc', ring: 'a low flared ring' } },
    content: { decide: 'free', about: 'what the surface shows (panel, column, cone)', options: { glyphs: 'rows of abstract glyphs', bars: 'moving bars', rings: 'rings', map: 'an abstract map' } },
  },
  params: {
    height: { min: 0.8, max: 3.2, unit: 'm', about: 'overall height' },
    width: { min: 0.5, max: 1.4, unit: 'm', about: 'panel / column / cone width' },
  },
  constraints: typeRange(HOLO_H),
  example: { language: 'sleek', type: 'panel', emitter: 'disc', content: 'glyphs', height: 2.1 },
  layout: holoLayout,
  build: holoBuild,
};

export default [decor, padKit, hologram];
