// Interior and roof kit (B1): equipment placed at plan points, built from ordinary parts (chamfered plates with
// stepped faceted layers, cylinders, tubes, holo cards, crisp text decals). General pieces, not one vehicle's: seat,
// stick, throttle, pedals, console (angled block with screens and button rows), screen, buttons, switches, handle,
// holo, desk, bench, locker, crate, and roof pieces hvac, vent, tank, antenna, housing, solar, dish; model = any model.
// Local frame of every item: origin on the floor, its FRONT (the side a person uses / sits facing) toward +z at yaw 0.
import { materialFields } from '../model/blueprint.js';
import { placePart, yawToward, r4 } from './facade.js';

const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const R = (v) => (Array.isArray(v) ? v.map(R) : r4(v));
/** A plate from an outline in one local plane (xz grows up, xy grows +z, zy grows +x). */
const pl = (plane, pts, t, at, F, extra = {}) => ({ type: 'plate', plane, points: R(pts), t: r4(t), grow: 'center', at: R(at), ...F, ...extra });
const rect = (u0, v0, u1, v1, c = 0) => (c > 0 ? [[u0 + c, v0], [u1 - c, v0], [u1, v0 + c], [u1, v1 - c], [u1 - c, v1], [u0 + c, v1], [u0, v1 - c], [u0, v0 + c]] : [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
const cyl = (r, h, at, F, extra = {}) => ({ type: 'cylinder', r: r4(r), h: r4(h), segments: extra.segments ?? 12, at: R(at), ...F, ...extra });

/** A screen on a plane through `at`, tilted back by tilt degrees: bezel + emissive glass + optional text decal. */
function screenParts(w, h, at, tilt, M, o = {}) {
  const rot = [-tilt, 0, 0], out = [];
  out.push(pl('xy', rect(-w / 2 - 0.02, -h / 2 - 0.02, w / 2 + 0.02, h / 2 + 0.02, 0.01), 0.02, at, M('frame'), { rotate: rot, chamfer: 0.006 }));
  const off = (d) => [at[0], at[1] + Math.sin((tilt * Math.PI) / 180) * d, at[2] + Math.cos((tilt * Math.PI) / 180) * d];
  out.push(pl('xy', rect(-w / 2, -h / 2, w / 2, h / 2), 0.004, off(0.011), M(o.material ?? 'screen'), { rotate: rot }));
  const lines = o.text == null ? [] : [].concat(o.text).map(String).slice(0, 8);
  if (lines.length) {
    const lh = 1 / Math.max(3, lines.length + 1), color = o.text_color ?? '#e9fbff';
    out.push({ type: 'bp_decal', plane: 'xy', size: [r4(w * 0.94), r4(h * 0.9)], px: [Math.max(16, Math.min(1024, Math.round(w * 2400))), Math.max(16, Math.min(1024, Math.round(h * 2400)))], shapes: [], text: lines.map((s, i) => ({ s, box: [0.04, r4(1 - (i + 1) * lh - 0.02), 0.96, r4(1 - i * lh - 0.04)], color, align: 'left' })), glow: true, at: R(off(0.0145)), rotate: rot });
  }
  return out;
}
/** A grid of small buttons on a strip (local frame of the strip: centre `at`, tilted back by tilt). */
function buttonParts(cols, rows, w, h, at, tilt, M, lit = 0.25, seed = 1) {
  const out = [], s = Math.min(w / cols, h / rows) * 0.62, rot = [-tilt, 0, 0], co = Math.cos((tilt * Math.PI) / 180), si = Math.sin((tilt * Math.PI) / 180);
  let k = seed;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    k = (k * 1103515245 + 12345) % 2147483648;
    const u = -w / 2 + (c + 0.5) * (w / cols), v = -h / 2 + (r + 0.5) * (h / rows);
    out.push(pl('xy', rect(-s / 2, -s / 2, s / 2, s / 2, s * 0.15), 0.012, [at[0] + u, at[1] + v * co + si * 0.006, at[2] - v * si + co * 0.006], (k / 2147483648) < lit ? M('glow') : M('frame'), { rotate: rot, chamfer: 0.002 }));
  }
  return out;
}

const ITEMS = {
  seat(o, M) {
    const w = o.w ?? 0.56, sh = o.seat_h ?? 0.48, bh = o.back_h ?? 0.8, tilt = o.tilt ?? 12, d = o.d ?? 0.52, out = [];
    out.push(pl('xz', rect(-0.2, -0.2, 0.2, 0.2, 0.04), 0.08, [0, 0.04, -0.05], M('frame'), { chamfer: 0.015 }));
    out.push(cyl(0.05, sh - 0.14, [0, 0.08 + (sh - 0.14) / 2, -0.05], M('frame')));
    out.push(pl('xz', rect(-w / 2, -d / 2, w / 2, d / 2, 0.03), 0.05, [0, sh - 0.06, 0], M('frame'), { chamfer: 0.01 }));
    // faceted cushions: chamfered plates with a stepped crown, flat shaded
    out.push(pl('xz', rect(-w / 2 + 0.03, -d / 2 + 0.03, w / 2 - 0.03, d / 2, 0.06), 0.07, [0, sh, 0], M(o.cushion ?? 'cushion'), { chamfer: { w: 0.03, h: 0.025 }, layers: [{ inset: 0.05, rise: 0.025 }], normals: 'flat' }));
    const bz = -d / 2 + 0.02, rot = [-tilt, 0, 0];
    out.push(pl('xy', rect(-w / 2, 0, w / 2, bh, 0.04), 0.05, [0, sh + 0.02, bz - 0.04], M('frame'), { rotate: rot, chamfer: 0.01 }));
    out.push(pl('xy', rect(-w / 2 + 0.04, 0.04, w / 2 - 0.04, bh - 0.04, 0.07), 0.07, [0, sh + 0.02, bz + 0.02], M(o.cushion ?? 'cushion'), { rotate: rot, chamfer: { w: 0.03, h: 0.025 }, layers: [{ inset: 0.05, rise: 0.02 }], normals: 'flat' }));
    const ht = Math.sin((tilt * Math.PI) / 180) * (bh + 0.14);
    out.push(pl('xy', rect(-0.14, 0, 0.14, 0.2, 0.05), 0.08, [0, sh + 0.02 + Math.cos((tilt * Math.PI) / 180) * (bh + 0.04), bz - ht], M(o.cushion ?? 'cushion'), { rotate: rot, chamfer: { w: 0.025, h: 0.02 }, normals: 'flat' }));
    if (o.arms !== false) for (const s of [-1, 1]) {
      out.push(pl('zy', rect(-d / 2 + 0.04, sh + 0.17, d / 2 - 0.06, sh + 0.23, 0.02), 0.07, [s * (w / 2 + 0.05), 0, 0], M('cushion'), { chamfer: 0.01, normals: 'flat' }));
      out.push(pl('zy', rect(-d / 2 + 0.06, sh - 0.06, -d / 2 + 0.12, sh + 0.17), 0.04, [s * (w / 2 + 0.05), 0, 0], M('frame')));
    }
    return out;
  },
  stick(o, M) {
    const h = o.h ?? 0.62, lean = o.lean ?? 8, out = [];
    out.push(cyl(0.075, 0.07, [0, 0.035, 0], M('frame'), { r_top: 0.045, segments: 10 }));
    out.push(cyl(0.016, h - 0.2, [0, 0.07 + (h - 0.2) / 2, 0], M('frame'), { rotate: [lean, 0, 0], segments: 8 }));
    const top = [0, 0.07 + (h - 0.2) * Math.cos((lean * Math.PI) / 180), (h - 0.2) * Math.sin((lean * Math.PI) / 180)];
    out.push(cyl(0.03, 0.14, [top[0], top[1] + 0.07, top[2]], M('cushion'), { r_bottom: 0.025, segments: 8, rotate: [lean, 0, 0], normals: 'flat' }));
    out.push(pl('xz', rect(-0.035, -0.04, 0.035, 0.045, 0.012), 0.035, [top[0], top[1] + 0.155, top[2] + 0.01], M('frame'), { chamfer: 0.006 }));
    out.push(cyl(0.008, 0.01, [top[0] - 0.015, top[1] + 0.177, top[2] + 0.015], M('glow'), { segments: 8 }));
    out.push(pl('zy', [[0.02, 0.06], [0.05, 0.075], [0.05, 0.09], [0.02, 0.09]].map(([z, y]) => [z + top[2], y + top[1]]), 0.012, [0, 0, 0], M('frame')));
    return out;
  },
  throttle(o, M) {
    const out = [], l = o.l ?? 0.3;
    out.push(pl('xz', rect(-0.06, -l / 2, 0.06, l / 2, 0.015), 0.06, [0, 0.03, 0], M('frame'), { chamfer: 0.008 }));
    out.push(pl('xz', rect(-0.008, -l / 2 + 0.03, 0.008, l / 2 - 0.03), 0.004, [0, 0.062, 0], M('interior')));
    out.push(pl('zy', [[-0.02, 0.06], [0.02, 0.06], [0.05, 0.2], [0.01, 0.2]], 0.02, [0, 0, 0], M('frame'), { chamfer: 0.004 }));
    out.push(pl('zy', rect(-0.01, 0.2, 0.09, 0.25, 0.015), 0.07, [0, 0, 0], M('cushion'), { chamfer: 0.008, normals: 'flat' }));
    out.push(...buttonParts(2, 1, 0.05, 0.02, [0, 0.255, 0.04], 90, M, 0.5, 7));
    return out;
  },
  pedals(o, M) {
    const out = [], sp = o.spread ?? 0.36;
    for (const s of [-1, 1]) {
      out.push(pl('xy', rect(-0.06, 0, 0.06, 0.24, 0.02), 0.02, [s * sp / 2, 0.06, 0], M('frame'), { rotate: [-35, 0, 0], chamfer: 0.004 }));
      out.push(pl('zy', rect(-0.16, 0, 0.0, 0.05), 0.03, [s * sp / 2, 0, 0], M('frame')));
    }
    out.push(pl('xz', rect(-sp / 2 - 0.08, -0.2, sp / 2 + 0.08, 0.08, 0.02), 0.04, [0, 0.02, 0], M('interior'), { chamfer: 0.008 }));
    return out;
  },
  console(o, M) {
    const w = o.w ?? 1.2, d = o.d ?? 0.55, h = o.h ?? 0.74, top = o.top ?? h + 0.32, out = [];
    const zf = d / 2, zb = -d / 2, zr = zb + Math.min(0.14, d * 0.3);
    out.push(pl('zy', [[zf, 0.05], [zf, h], [zr, top], [zb, top], [zb, 0.05]], w, [0, 0, 0], M(o.material ?? 'panel'), { chamfer: 0.015, normals: 'flat' }));
    out.push(pl('zy', [[zf - 0.06, 0], [zf - 0.06, 0.06], [zb + 0.04, 0.06], [zb + 0.04, 0]], w - 0.04, [0, 0, 0], M('interior')));
    // the angled face: screens on its upper part, button rows below
    const len = Math.hypot(zf - zr, top - h), tilt = 90 - (Math.atan2(top - h, zf - zr) * 180) / Math.PI;
    const P = (s, lift = 0) => { const k = s / len, n = [0, (zf - zr) / len, (top - h) / len]; return [0, h + (top - h) * k + n[1] * lift, zf - (zf - zr) * k + n[2] * lift]; };
    const n = o.screens ?? Math.max(1, Math.round(w / 0.5)), sw = (w - 0.06 * (n + 1)) / n, sh = len * 0.48;
    const texts = [].concat(o.text ?? []);
    for (let i = 0; i < n; i++) {
      const c = P(len * 0.66, 0.012);
      out.push(...screenParts(sw, sh, [-w / 2 + 0.06 + sw / 2 + i * (sw + 0.06), c[1], c[2]], tilt, M, { text: texts[i] }));
    }
    if (o.buttons !== false) { const c = P(len * 0.2, 0.004); out.push(...buttonParts(o.buttons?.cols ?? Math.round(w / 0.06), o.buttons?.rows ?? 2, w - 0.16, len * 0.22, c, tilt, M, 0.3, (o.seed ?? 1) * 31)); }
    out.push(pl('xy', rect(-w / 2 + 0.02, 0.08, w / 2 - 0.02, h - 0.06, 0.02), 0.012, [0, 0, zf + 0.006], M('trim'), { chamfer: 0.004 }));
    return out;
  },
  screen(o, M) { const h = o.h ?? 0.4, y = o.y ?? 1.4; return screenParts(o.w ?? 0.6, h, [0, y, 0.03], o.tilt ?? 0, M, o); },
  buttons(o, M) { const w = o.w ?? 0.4, h = o.h ?? 0.2, y = o.y ?? 1.1, tilt = o.tilt ?? 0; return [pl('xy', rect(-w / 2, -h / 2, w / 2, h / 2, 0.01), 0.02, [0, y, 0.01], M('panel'), { rotate: [-tilt, 0, 0], chamfer: 0.004 }), ...buttonParts(o.cols ?? 6, o.rows ?? 3, w - 0.04, h - 0.04, [0, y, 0.02], tilt, M, o.lit ?? 0.25, o.seed ?? 3)]; },
  switches(o, M) {
    const n = o.n ?? 6, w = o.w ?? 0.36, y = o.y ?? 1.1, out = [pl('xy', rect(-w / 2, -0.05, w / 2, 0.05, 0.01), 0.02, [0, y, 0.01], M('panel'), { chamfer: 0.004 })];
    for (let i = 0; i < n; i++) { const x = -w / 2 + (i + 0.5) * (w / n); out.push(cyl(0.012, 0.012, [x, y, 0.026], M('frame'), { rotate: [90, 0, 0], segments: 8 }), cyl(0.004, 0.04, [x, y + 0.012, 0.045], M('trim'), { rotate: [i % 2 ? 60 : 120, 0, 0], segments: 6 })); }
    return out;
  },
  handle(o, M) { const w = o.w ?? 0.3, y = o.y ?? 1.2, r = o.r ?? 0.014; return [{ type: 'tube', path: R([[-w / 2, y, 0], [-w / 2, y, 0.06], [w / 2, y, 0.06], [w / 2, y, 0]]), r, sides: 10, at: [0, 0, 0], normals: 'smooth', ...M('trim') }, ...[-1, 1].map((s) => pl('xy', rect(-0.025, -0.035, 0.025, 0.035, 0.01), 0.012, [s * w / 2, y, 0.006], M('frame'), { chamfer: 0.003 }))]; }, // T3: smooth bar, bevelled foot plates
  holo(o, M) {
    const w = o.w ?? 0.8, h = o.h ?? 0.6, y = o.y ?? 0.9, col = o.color ?? '#5ee4ff';
    return [cyl(o.r ?? 0.3, 0.06, [0, y, 0], M('frame'), { segments: 16 }), cyl((o.r ?? 0.3) * 0.7, 0.012, [0, y + 0.036, 0], M('screen'), { segments: 16 }),
      { type: 'holo', w, h, text: o.text ?? '', color: col, opacity: o.opacity ?? 0.6, at: [0, r4(y + 0.08 + h / 2), 0] },
      { type: 'fog_card', w: r4((o.r ?? 0.3) * 2), h: r4(h + 0.1), falloff: 'beam', color: col, opacity: 0.18, at: [0, r4(y + 0.14 + h), 0] }];
  },
  // T3 (B8): furniture and roof pieces with bevelled, faceted form; smooth shading only where a surface is round
  // (tubes, tanks, dishes, hubs). Sizes in metres, every one an option; style picks a variant.
  desk(o, M) {
    const w = o.w ?? 1.4, d = o.d ?? 0.7, h = o.h ?? 0.75, t = 0.035, side = o.style === 'frame' ? 0.05 : 0.03, out = [];
    out.push(pl('xz', rect(-w / 2, -d / 2, w / 2, d / 2, 0.02), t, [0, h - t / 2, 0], M(o.material ?? 'panel'), { chamfer: { w: 0.008, h: 0.006 }, normals: 'flat' }));
    out.push(pl('xy', rect(-w / 2 + 0.02, h - t - 0.05, w / 2 - 0.02, h - t), 0.02, [0, 0, d / 2 - 0.03], M('trim'), { chamfer: 0.004 })); // front lip
    if (o.style === 'frame') for (const s of [-1, 1]) for (const z of [-1, 1]) out.push(cyl(0.022, h - t, [s * (w / 2 - 0.06), (h - t) / 2, z * (d / 2 - 0.06)], M('frame'), { segments: 10, normals: 'smooth' }));
    else for (const s of [-1, 1]) out.push(pl('zy', rect(-d / 2 + 0.03, 0, d / 2 - 0.03, h - t, 0.015), side, [s * (w / 2 - 0.04), 0, 0], M('frame'), { chamfer: 0.006 }));
    out.push(pl('xy', rect(-w / 2 + 0.08, h * 0.35, w / 2 - 0.08, h - t - 0.02, 0.01), 0.018, [0, 0, -d / 2 + 0.06], M('frame'), { chamfer: 0.004 })); // modesty panel
    out.push(cyl(0.03, 0.012, [w / 2 - 0.15, h + 0.001, -d / 2 + 0.12], M('interior'), { segments: 14, normals: 'smooth' })); // cable grommet
    const nd = o.drawers ?? (o.style === 'frame' ? 0 : 2);
    for (let i = 0; i < nd; i++) {
      const y1 = h - t - 0.04 - i * 0.16, y0 = y1 - 0.14;
      out.push(pl('xy', rect(w / 2 - 0.46, y0, w / 2 - 0.08, y1, 0.012), 0.02, [0, 0, d / 2 - 0.05], M(o.material ?? 'panel'), { chamfer: 0.005 }));
      out.push(pl('xy', rect(w / 2 - 0.33, y1 - 0.045, w / 2 - 0.21, y1 - 0.03, 0.005), 0.012, [0, 0, d / 2 - 0.032], M('trim'), { chamfer: 0.003 }));
    }
    return out;
  },
  bench(o, M) {
    const w = o.w ?? 1.6, d = o.d ?? 0.45, h = o.h ?? 0.45, out = [];
    if (o.style === 'slats') {
      const n = Math.max(3, Math.round(d / 0.09)), sw = (d - 0.02 * (n - 1)) / n;
      for (let i = 0; i < n; i++) { const z0 = -d / 2 + i * (sw + 0.02); out.push(pl('xz', rect(-w / 2, z0, w / 2, z0 + sw, 0.01), 0.035, [0, h - 0.0175, 0], M(o.material ?? 'panel'), { chamfer: { w: 0.006, h: 0.006 }, normals: 'flat' })); }
      out.push(...[-1, 1].map((s) => pl('xz', rect(-0.03, -d / 2 + 0.03, 0.03, d / 2 - 0.03), 0.04, [s * (w / 2 - 0.15), h - 0.055, 0], M('frame'))));
    } else out.push(pl('xz', rect(-w / 2, -d / 2, w / 2, d / 2, 0.03), 0.06, [0, h - 0.03, 0], M('cushion'), { chamfer: { w: 0.02, h: 0.02 }, normals: 'flat' }));
    if (o.style === 'tube') for (const s of [-1, 1]) out.push({ type: 'tube', path: R([[s * (w / 2 - 0.12), 0, -d / 2 + 0.06], [s * (w / 2 - 0.12), h - 0.07, -d / 2 + 0.06], [s * (w / 2 - 0.12), h - 0.07, d / 2 - 0.06], [s * (w / 2 - 0.12), 0, d / 2 - 0.06]]), r: 0.02, sides: 10, at: [0, 0, 0], normals: 'smooth', ...M('frame') });
    else out.push(...[-1, 1].map((s) => pl('zy', [[-d / 2 + 0.06, 0], [d / 2 - 0.06, 0], [d / 2 - 0.08, h - 0.06], [-d / 2 + 0.08, h - 0.06]], 0.06, [s * (w / 2 - 0.12), 0, 0], M('frame'), { chamfer: 0.008 })));
    return out;
  },
  locker(o, M) {
    const w = o.w ?? 0.5, d = o.d ?? 0.5, h = o.h ?? 1.9, doors = o.doors ?? (w > 0.7 ? 2 : 1), out = [];
    out.push(pl('xz', rect(-w / 2, -d / 2, w / 2, d / 2, 0.01), h - 0.08, [0, 0.08 + (h - 0.08) / 2, 0], M(o.material ?? 'panel'), { chamfer: 0.01 }));
    out.push(pl('xz', rect(-w / 2 + 0.02, -d / 2 + 0.03, w / 2 - 0.02, d / 2 - 0.03), 0.08, [0, 0.04, 0], M('interior'))); // plinth
    const dw = (w - 0.05) / doors;
    for (let k = 0; k < doors; k++) {
      const x0 = -w / 2 + 0.025 + k * dw, x1 = x0 + dw - 0.008;
      out.push(pl('xy', rect(x0, 0.12, x1, h - 0.04, 0.012), 0.012, [0, 0, d / 2 + 0.006], M('frame'), { chamfer: 0.004 }));
      for (let v = 0; v < 3; v++) out.push(pl('xy', rect(x0 + 0.05, h - 0.2 - v * 0.035, x1 - 0.05, h - 0.185 - v * 0.035, 0.004), 0.006, [0, 0, d / 2 + 0.014], M('interior'))); // vent slots
      const hx = k % 2 ? x0 + 0.04 : x1 - 0.04;
      out.push(pl('xy', rect(hx - 0.012, h * 0.5 - 0.08, hx + 0.012, h * 0.5 + 0.08, 0.008), 0.02, [0, 0, d / 2 + 0.02], M('trim'), { chamfer: 0.004 }));
    }
    return out;
  },
  crate(o, M) {
    const s = o.size ?? 0.8, hh = s * 0.8, c = Math.min(0.12, s * 0.15), out = [pl('xz', rect(-s / 2, -s / 2, s / 2, s / 2, 0.04), hh, [0, hh / 2, 0], M(o.material ?? 'panel'), { chamfer: 0.03 }), pl('xz', rect(-s / 2 + 0.06, -s / 2 + 0.06, s / 2 - 0.06, s / 2 - 0.06, 0.03), 0.02, [0, hh + 0.008, 0], M(o.material ?? 'panel'), { chamfer: 0.006 })];
    // corner caps (bevelled angle plates) and two bands
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const top of [0, 1]) out.push(pl('xz', [[0, 0], [c, 0], [c, 0.02], [0.02, 0.02], [0.02, c], [0, c]].map(([u, v]) => [sx * (s / 2 + 0.008 - u), sz * (s / 2 + 0.008 - v)]), 0.06, [0, top ? hh - 0.03 : 0.03, 0], M('frame'), { chamfer: 0.004 }));
    if (o.bands !== false) for (const y of [hh * 0.33, hh * 0.67]) out.push(pl('xz', rect(-s / 2 - 0.006, -s / 2 - 0.006, s / 2 + 0.006, s / 2 + 0.006, 0.02), 0.03, [0, y, 0], M('frame'), { holes: [rect(-s / 2 + 0.01, -s / 2 + 0.01, s / 2 - 0.01, s / 2 - 0.01)], chamfer: 0.003 }));
    return out;
  },
  // roof kit
  hvac(o, M) {
    const s = o.size ?? 2, w = s, d = s * 0.7, h = s * 0.45, out = [pl('xz', rect(-w / 2, -d / 2, w / 2, d / 2, s * 0.04), h, [0, h / 2, 0], M('roof'), { chamfer: s * 0.02, normals: 'flat' })];
    for (const k of [-1, 1]) {
      const fx = k * s * 0.22, r = s * 0.16;
      out.push(cyl(r + 0.03, 0.05, [fx, h + 0.025, 0], M('frame'), { segments: 20, normals: 'smooth', bevel: { width: 0.01, segments: 1 } }));
      out.push(cyl(r, 0.03, [fx, h + 0.04, 0], M('interior'), { segments: 20 }));
      out.push(cyl(r * 0.25, 0.06, [fx, h + 0.06, 0], M('frame'), { segments: 12, normals: 'smooth' })); // hub
      for (const a of [0, 60, 120]) out.push(pl('xz', rect(-r * 0.95, -0.012, r * 0.95, 0.012), 0.01, [fx, h + 0.072, 0], M('frame'), { rotate: [0, a, 0] })); // guard bars
    }
    const n = Math.max(3, Math.round(d / 0.08)); // louvres on the long sides
    for (const sz of [-1, 1]) for (let i = 0; i < n; i++) out.push(pl('xy', rect(-w * 0.4, 0, w * 0.4, 0.035), 0.012, [0, h * 0.2 + i * (h * 0.6) / n, sz * (d / 2 + 0.01)], M('frame'), { rotate: [sz * 35, 0, 0] }));
    return out;
  },
  vent(o, M) {
    const s = o.size ?? 1, r = s * 0.12;
    return [pl('xz', rect(-r * 1.6, -r * 1.6, r * 1.6, r * 1.6, r * 0.3), 0.05, [0, 0.025, 0], M('frame'), { chamfer: 0.01 }),
      cyl(r, s * 0.5, [0, 0.05 + s * 0.25, 0], M('frame'), { segments: 14, normals: 'smooth' }),
      cyl(r * 1.9, s * 0.08, [0, 0.05 + s * 0.54, 0], M('frame'), { r_bottom: r * 1.1, segments: 14, normals: 'smooth' }),
      cyl(r * 2.1, s * 0.03, [0, 0.05 + s * 0.6, 0], M('frame'), { r_top: r * 0.6, segments: 14, normals: 'smooth', bevel: { width: 0.005, segments: 1 } })]; // a mushroom vent: stack, flared mouth, rain hat
  },
  tank(o, M) {
    const s = o.size ?? 2, r = s / 2, out = [cyl(r, s, [0, s * 0.5 + 0.2, 0], M('trim'), { segments: 24, normals: 'smooth' }), cyl(r, s * 0.18, [0, s + 0.2 + s * 0.09, 0], M('trim'), { r_top: r * 0.35, segments: 24, normals: 'smooth' })];
    for (const y of [0.25, 0.75]) out.push(cyl(r + 0.02, 0.06, [0, 0.2 + s * y, 0], M('frame'), { segments: 24, normals: 'smooth' })); // bands
    out.push(...[0, 90, 180, 270].map((a) => pl('xz', rect(-0.06, -0.06, 0.06, 0.06, 0.015), 0.22, [Math.cos((a * Math.PI) / 180) * r * 0.7, 0.11, Math.sin((a * Math.PI) / 180) * r * 0.7], M('frame'), { chamfer: 0.01 })));
    out.push(pl('xz', rect(-r * 0.85, -r * 0.85, r * 0.85, r * 0.85, r * 0.3), 0.06, [0, 0.17, 0], M('frame'), { chamfer: 0.012 })); // saddle plate
    return out;
  },
  antenna(o, M) {
    const s = o.size ?? 1, H = s * 3, out = [pl('xz', rect(-0.15, -0.15, 0.15, 0.15, 0.03), 0.1, [0, 0.05, 0], M('frame'), { chamfer: 0.015 })];
    const seg = [0.035, 0.026, 0.018];
    seg.forEach((r, i) => out.push(cyl(r, H / 3, [0, 0.1 + H / 6 + (i * H) / 3, 0], M('trim'), { segments: 8, normals: 'smooth' })));
    for (const k of [0.45, 0.75]) out.push(pl('xz', rect(-s * 0.3, -0.01, s * 0.3, 0.01), 0.02, [0, 0.1 + H * k, 0], M('trim'), { chamfer: 0.004 })); // cross bars
    out.push(cyl(0.04, 0.05, [0, H + 0.12, 0], M('glow'), { segments: 8 }));
    return out;
  },
  housing(o, M) {
    const s = o.size ?? 3, d = s * 0.7, hh = o.h ?? 2.6, out = [pl('xz', rect(-s / 2, -d / 2, s / 2, d / 2, 0.05), hh, [0, hh / 2, 0], M('wall'), { chamfer: 0.03 })];
    out.push(pl('xz', rect(-s / 2 - 0.08, -d / 2 - 0.08, s / 2 + 0.08, d / 2 + 0.08, 0.06), 0.1, [0, hh + 0.05, 0], M('trim'), { chamfer: { w: 0.03, h: 0.03 } })); // cap
    out.push(pl('xy', rect(-0.5, 0, 0.5, 2.1, 0.01), 0.04, [0, 0, d / 2 + 0.02], M('frame'), { chamfer: 0.008 }), pl('xy', rect(-0.4, 2.2, 0.4, 2.3, 0.02), 0.1, [0, 0, d / 2 + 0.05], M('trim'), { chamfer: 0.01 })); // door + canopy
    return out;
  },
  solar(o, M) {
    const s = o.size ?? 2, w = s, d = s * 0.6, tilt = o.tilt ?? 20, out = [];
    out.push(pl('xz', rect(-w / 2, -d / 2, w / 2, d / 2, 0.02), 0.05, [0, 0.6, 0], M('frame'), { rotate: [tilt, 0, 0], chamfer: 0.01 }));
    const nx = Math.max(2, Math.round(w / 0.35)), nz = Math.max(2, Math.round(d / 0.35)), cw = (w - 0.06) / nx, cd = (d - 0.06) / nz;
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { // cells: separate panes with a gap (geometry, not paint)
      const u = -w / 2 + 0.03 + i * cw, v = -d / 2 + 0.03 + j * cd, c = Math.cos((tilt * Math.PI) / 180), sn = Math.sin((tilt * Math.PI) / 180), zc = v + cd / 2;
      out.push(pl('xz', rect(u + 0.008, -cd / 2 + 0.008, u + cw - 0.008, cd / 2 - 0.008), 0.012, [0, 0.6 + 0.03 * c + zc * sn, zc * c - 0.03 * sn], M('screen'), { rotate: [tilt, 0, 0] }));
    }
    out.push(...[-1, 1].map((k) => pl('xz', rect(-0.04, -0.04, 0.04, 0.04, 0.01), 0.6, [k * w * 0.4, 0.3, 0], M('frame'), { chamfer: 0.008 })));
    return out;
  },
  dish(o, M) {
    const s = o.size ?? 1.5, el = o.elevation ?? 35, r = s / 2, out = [];
    out.push(pl('xz', rect(-0.25, -0.25, 0.25, 0.25, 0.05), 0.08, [0, 0.04, 0], M('frame'), { chamfer: 0.015 }));
    out.push(cyl(0.08, 0.8, [0, 0.48, 0], M('frame'), { segments: 12, normals: 'smooth' }));
    out.push(cyl(r, s * 0.15, [0, 0.95, 0], M('trim'), { r_bottom: s * 0.1, rotate: [-el, 0, 0], segments: 24, normals: 'smooth' }));
    const ax = [0, Math.sin((el * Math.PI) / 180) * 0, 0], dir = [0, Math.cos((el * Math.PI) / 180), Math.sin((el * Math.PI) / 180)];
    const feed = [0, 0.95 + s * 0.08 + dir[1] * r * 0.8, dir[2] * r * 0.8];
    out.push({ type: 'tube', path: R([[ax[0], 0.95 + s * 0.06, 0], feed]), r: 0.015, sides: 8, at: [0, 0, 0], normals: 'smooth', ...M('frame') });
    out.push(cyl(0.05, 0.1, feed, M('frame'), { r_top: 0.03, rotate: [-el, 0, 0], segments: 10, normals: 'smooth' }));
    return out;
  },};
export const KIT_KINDS = [...Object.keys(ITEMS), 'model'];

/**
 * Parts of placed kit items. items: [{kind, at:[x,z], y?, yaw? | face?:[x,z], id?, ...params}].
 * ctx = {y (floor height), at?:[ox,oz] (offset of every at), mats, prefix, where}. -> {parts, count, cameras}
 */
export function kitParts(items, { y = 0, at = [0, 0], mats, prefix = 'kit', where = 'kit' } = {}) {
  const parts = [], cameras = [];
  const M = (role) => materialFields(role, mats);
  (items ?? []).forEach((o, i) => {
    const w = `${where}[${i}]`;
    if (!o || typeof o !== 'object' || !KIT_KINDS.includes(o.kind)) throw new Error(`${w}: kind must be one of ${KIT_KINDS.join(', ')}`);
    if (!Array.isArray(o.at) || !fin(o.at[0]) || !fin(o.at[1])) throw new Error(`${w}: at must be [x, z] (metres, plan)`);
    const id = o.id ?? `${o.kind}${i}`, x = o.at[0] + at[0], z = o.at[1] + at[1], y0 = y + (fin(o.y0) ? o.y0 : 0);
    const yaw = Array.isArray(o.face) ? yawToward(o.face[0] + at[0] - x, o.face[1] + at[1] - z) : fin(o.yaw) ? o.yaw : 0;
    if (o.kind === 'model') { parts.push({ type: 'model', id: `${prefix}_${id}`, model: o.model, at: R([x, y0, z]), ...(yaw ? { yaw } : {}), float: true }); return; }
    const made = ITEMS[o.kind](o, M);
    made.forEach((p, k) => parts.push(placePart({ ...p, id: `${prefix}_${id}_${k}` }, yaw, [x, y0, z])));
    if (o.kind === 'seat') {
      const s = Math.sin((yaw * Math.PI) / 180), c = Math.cos((yaw * Math.PI) / 180), eh = y0 + (o.seat_h ?? 0.48) + (o.eye ?? 0.74);
      const eye = [x - s * 0.06, eh, z - c * 0.06];
      cameras.push({ label: `eye ${id}`, pos: R(eye), look: R([eye[0] + s * 4, eh - 0.35, eye[2] + c * 4]), fov: 75 });
    }
  });
  return { parts, count: (items ?? []).length, cameras };
}
