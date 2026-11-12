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

const D2R = Math.PI / 180;
/** A point in a plane tilted back by tilt degrees about x through `at`: u across, v up the plane, n out of it. */
const onTilt = (at, tilt, v, n) => [at[0], at[1] + Math.cos(tilt * D2R) * v + Math.sin(tilt * D2R) * n, at[2] - Math.sin(tilt * D2R) * v + Math.cos(tilt * D2R) * n];
/** A screen on a plane through `at`, tilted back by tilt degrees: a framed bezel (chamfered ring), recessed emissive glass, a back housing, optional text decal. */
function screenParts(w, h, at, tilt, M, o = {}) {
  const rot = [-tilt, 0, 0], out = [], b = Math.max(0.006, Math.min(Number(o.bezel) || 0.02, Math.min(w, h) * 0.25));
  const off = (d) => onTilt(at, tilt, 0, d);
  out.push(pl('xy', rect(-w / 2 + 0.01, -h / 2 + 0.01, w / 2 - 0.01, h / 2 - 0.01, 0.01), 0.024, off(-0.012), M('frame'), { rotate: rot, chamfer: 0.006, normals: 'flat' })); // back housing
  out.push(pl('xy', rect(-w / 2 - b, -h / 2 - b, w / 2 + b, h / 2 + b, Math.min(b, 0.012)), 0.016, off(0.006), M('frame'), { rotate: rot, holes: [rect(-w / 2, -h / 2, w / 2, h / 2)], chamfer: { w: Math.min(0.006, b * 0.4), h: 0.004 }, normals: 'flat' })); // bezel
  out.push(pl('xy', rect(-w / 2, -h / 2, w / 2, h / 2), 0.004, off(0.004), M(o.material ?? 'screen'), { rotate: rot })); // glass, recessed in the bezel
  const lines = o.text == null ? [] : [].concat(o.text).map(String).slice(0, 8);
  if (lines.length) {
    const lh = 1 / Math.max(3, lines.length + 1), color = o.text_color ?? '#e9fbff';
    out.push({ type: 'bp_decal', plane: 'xy', size: [r4(w * 0.94), r4(h * 0.9)], px: [Math.max(16, Math.min(1024, Math.round(w * 2400))), Math.max(16, Math.min(1024, Math.round(h * 2400)))], shapes: [], text: lines.map((s, i) => ({ s, box: [0.04, r4(1 - (i + 1) * lh - 0.02), 0.96, r4(1 - i * lh - 0.04)], color, align: 'left' })), glow: true, at: R(off(0.0065)), rotate: rot });
  }
  return out;
}
/** A grid of small buttons on a strip (centre `at`, tilted back by tilt): bevelled square caps or round caps. */
function buttonParts(cols, rows, w, h, at, tilt, M, lit = 0.25, seed = 1, style = 'square') {
  const out = [], s = Math.min(w / cols, h / rows) * 0.62, rot = [-tilt, 0, 0];
  let k = seed;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    k = (k * 1103515245 + 12345) % 2147483648;
    const u = -w / 2 + (c + 0.5) * (w / cols), v = -h / 2 + (r + 0.5) * (h / rows), F = (k / 2147483648) < lit ? M('glow') : M('frame');
    const p = onTilt(at, tilt, v, 0.006);
    if (style === 'round') out.push(cyl(s / 2, 0.012, [at[0] + u, p[1], p[2]], F, { rotate: [90 - tilt, 0, 0], segments: 10, normals: 'smooth', bevel: { width: Math.min(0.002, s * 0.1), segments: 1 } }));
    else out.push(pl('xy', rect(-s / 2, -s / 2, s / 2, s / 2, s * 0.15), 0.012, [at[0] + u, p[1], p[2]], F, { rotate: rot, chamfer: { w: Math.min(0.003, s * 0.12), h: 0.003 }, normals: 'flat' }));
  }
  return out;
}

const ITEMS = {
  // K1 (B8): cockpit pieces with bevelled, faceted form; smooth shading only on round parts (columns, shafts,
  // pivots, round caps). Sizes in metres, every one an option; style picks a variant. General starting shapes.
  seat(o, M) {
    const style = o.style ?? 'pilot', pilot = style !== 'simple';
    const w = o.w ?? 0.54, sh = o.seat_h ?? 0.46, bh = o.back_h ?? 0.78, tilt = o.tilt ?? 14, d = o.d ?? 0.5, out = [];
    const cush = M(o.cushion ?? 'cushion'), fr = M('frame'), rot = [-tilt, 0, 0];
    // pedestal: a bevelled foot, a round column, a chamfered seat pan
    out.push(pl('xz', rect(-0.22, -0.24, 0.22, 0.2, 0.06), 0.06, [0, 0.03, -0.04], fr, { chamfer: { w: 0.02, h: 0.015 }, normals: 'flat' }));
    out.push(cyl(0.05, sh - 0.145, [0, 0.06 + (sh - 0.145) / 2, -0.04], fr, { segments: 12, normals: 'smooth' }));
    out.push(pl('xz', rect(-w / 2, -d / 2, w / 2, d / 2, 0.03), 0.05, [0, sh - 0.06, 0], fr, { chamfer: { w: 0.012, h: 0.01 }, normals: 'flat' }));
    // cushion: a chamfered plate with a stepped crown (flat shaded facets)
    out.push(pl('xz', rect(-w / 2 + 0.03, -d / 2 + 0.03, w / 2 - 0.03, d / 2, 0.06), 0.07, [0, sh, 0], cush, { chamfer: { w: 0.03, h: 0.025 }, layers: [{ inset: 0.05, rise: 0.025 }], normals: 'flat' }));
    if (pilot && o.bolsters !== false) for (const s of [-1, 1]) // side bolsters: wedges that rise toward the back
      out.push(pl('zy', [[d / 2 - 0.02, sh - 0.01], [-d / 2 + 0.04, sh - 0.01], [-d / 2 + 0.05, sh + 0.1], [d / 2 - 0.06, sh + 0.06]], 0.07, [s * (w / 2 - 0.035), 0, 0], cush, { chamfer: { w: 0.018, h: 0.015 }, normals: 'flat' }));
    // back: a shell, a stepped cushion, bolsters and a headrest, all tilted back by tilt
    const B = [0, sh + 0.02, -d / 2 + 0.02];
    out.push(pl('xy', rect(-w / 2, 0, w / 2, bh, 0.05), 0.05, onTilt(B, tilt, 0, -0.06), fr, { rotate: rot, chamfer: { w: 0.014, h: 0.012 }, normals: 'flat' }));
    out.push(pl('xy', rect(-w / 2 + 0.04, 0.04, w / 2 - 0.04, bh - 0.04, 0.07), 0.07, B, cush, { rotate: rot, chamfer: { w: 0.03, h: 0.025 }, layers: [{ inset: 0.05, rise: 0.02 }], normals: 'flat' }));
    if (pilot && o.bolsters !== false) for (const s of [-1, 1])
      out.push(pl('xy', [[s * (w / 2 - 0.1), 0.05], [s * (w / 2 - 0.01), 0.05], [s * (w / 2 - 0.02), bh * 0.72], [s * (w / 2 - 0.1), bh * 0.66]], 0.1, onTilt(B, tilt, 0, 0.03), cush, { rotate: rot, chamfer: { w: 0.02, h: 0.02 }, normals: 'flat' }));
    if (pilot ? o.headrest !== false : o.headrest === true) {
      out.push(pl('xy', rect(-0.15, bh + 0.04, 0.15, bh + 0.25, 0.05), 0.08, onTilt(B, tilt, 0, 0.0), cush, { rotate: rot, chamfer: { w: 0.025, h: 0.02 }, layers: [{ inset: 0.03, rise: 0.012 }], normals: 'flat' }));
      for (const s of [-1, 1]) out.push(pl('xy', rect(s * 0.08 - 0.015, bh - 0.06, s * 0.08 + 0.015, bh + 0.06), 0.025, onTilt(B, tilt, 0, -0.04), fr, { rotate: rot, chamfer: 0.005 }));
    } else {
      const ht = Math.sin(tilt * D2R) * (bh + 0.14);
      out.push(pl('xy', rect(-0.14, 0, 0.14, 0.2, 0.05), 0.08, [0, sh + 0.02 + Math.cos(tilt * D2R) * (bh + 0.04), B[2] - ht], cush, { rotate: rot, chamfer: { w: 0.025, h: 0.02 }, normals: 'flat' }));
    }
    if (o.arms !== false) for (const s of [-1, 1]) {
      out.push(pl('zy', rect(-d / 2 + 0.04, sh + 0.17, d / 2 - 0.06, sh + 0.23, 0.02), 0.07, [s * (w / 2 + 0.05), 0, 0], cush, { chamfer: { w: 0.012, h: 0.01 }, normals: 'flat' }));
      out.push(pl('zy', [[-d / 2 + 0.05, sh - 0.06], [-d / 2 + 0.14, sh - 0.06], [-d / 2 + 0.12, sh + 0.17], [-d / 2 + 0.06, sh + 0.17]], 0.04, [s * (w / 2 + 0.05), 0, 0], fr, { chamfer: 0.006 }));
    }
    return out;
  },
  stick(o, M) {
    const side = o.style === 'side', h = o.h ?? (side ? 0.3 : 0.62), lean = o.lean ?? (side ? 4 : 8), g = o.grip ?? 1, out = [];
    let y0;
    if (side) { // side stick: a bevelled housing with a padded wrist rest behind the grip
      out.push(pl('xz', rect(-0.07, -0.2, 0.07, 0.1, 0.02), 0.09, [0, 0.045, 0], M('frame'), { chamfer: { w: 0.015, h: 0.012 }, normals: 'flat' }));
      out.push(pl('xz', rect(-0.06, -0.19, 0.06, -0.06, 0.03), 0.03, [0, 0.105, 0], M('cushion'), { chamfer: { w: 0.012, h: 0.01 }, normals: 'flat' }));
      y0 = 0.09;
    } else { // centre stick: a bevelled base plate and a faceted boot
      out.push(pl('xz', rect(-0.12, -0.12, 0.12, 0.12, 0.035), 0.03, [0, 0.015, 0], M('frame'), { chamfer: { w: 0.01, h: 0.008 }, normals: 'flat' }));
      out.push(cyl(0.085, 0.08, [0, 0.07, 0], M('interior'), { r_top: 0.035, segments: 8, normals: 'flat' }));
      y0 = 0.11;
    }
    const L = Math.max(0.04, h - y0 - 0.16 * g), c = Math.cos(lean * D2R), s = Math.sin(lean * D2R);
    out.push(cyl(0.015, L, [0, y0 + (L / 2) * c, (L / 2) * s], M('trim'), { rotate: [lean, 0, 0], segments: 10, normals: 'smooth' }));
    out.push(cyl(0.022, 0.02, [0, y0 + 0.01 * c, 0.01 * s], M('frame'), { rotate: [lean, 0, 0], segments: 10, normals: 'smooth', bevel: { width: 0.003, segments: 1 } })); // gimbal collar
    const top = [0, y0 + L * c, L * s];
    // the grip: a side-view profile (palm swell, thumb rest, a forward hook) as a chamfered faceted slab
    const prof = [[-0.03, 0], [0.025, 0], [0.034, 0.05], [0.027, 0.11], [0.04, 0.14], [0.012, 0.162], [-0.034, 0.152], [-0.042, 0.085]].map(([z, y]) => [top[2] + z * g, top[1] + y * g]);
    out.push(pl('zy', prof, 0.046 * g, [0, 0, 0], M('cushion'), { chamfer: { w: 0.01 * g, h: 0.008 * g }, normals: 'flat' }));
    out.push(pl('zy', [[0.03, 0.06], [0.05, 0.07], [0.05, 0.096], [0.033, 0.1]].map(([z, y]) => [top[2] + z * g, top[1] + y * g]), 0.012 * g, [0, 0, 0], M('trim'), { chamfer: 0.002 })); // trigger
    out.push(cyl(0.009 * g, 0.012, [-0.012 * g, top[1] + 0.162 * g, top[2] - 0.004 * g], M('glow'), { segments: 8, normals: 'smooth' })); // hat
    out.push(pl('xz', rect(0.004, -0.02, 0.022, 0.0, 0.004), 0.008, [0, top[1] + 0.158 * g, top[2]].map((v, i) => (i === 0 ? 0 : v)), M('frame'), { chamfer: 0.002 })); // thumb button pad
    return out;
  },
  throttle(o, M) {
    const out = [], l = o.l ?? 0.3, n = Math.max(1, Math.min(3, Math.round(o.levers ?? 1))), w = 0.1 + 0.06 * n, set = Math.max(0, Math.min(1, o.set ?? 0.6));
    out.push(pl('xz', rect(-w / 2, -l / 2, w / 2, l / 2, 0.02), 0.07, [0, 0.035, 0], M('frame'), { chamfer: { w: 0.012, h: 0.01 }, normals: 'flat' }));
    const xs = Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * 0.06);
    out.push(pl('xz', rect(-w / 2 + 0.014, -l / 2 + 0.014, w / 2 - 0.014, l / 2 - 0.014, 0.012), 0.012, [0, 0.074, 0], M('panel'), { holes: xs.map((x) => rect(x - 0.007, -l / 2 + 0.035, x + 0.007, l / 2 - 0.035)), chamfer: 0.003, normals: 'flat' })); // top cover with slots
    out.push(pl('xz', rect(-w / 2 + 0.02, -l / 2 + 0.03, w / 2 - 0.02, l / 2 - 0.03), 0.004, [0, 0.066, 0], M('interior'))); // dark slot floor
    const z0 = -l / 2 + 0.045 + set * (l - 0.09);
    xs.forEach((x, i) => {
      out.push(pl('zy', [[-0.01, 0.06], [0.01, 0.06], [0.05, 0.19], [0.03, 0.2]].map(([z, y]) => [z + z0, y]), 0.014, [x, 0, 0], M('trim'), { chamfer: 0.003 }));
      const hw = n === 1 ? 0.08 : 0.05;
      out.push(pl('zy', rect(0.015 + z0, 0.185, 0.115 + z0, 0.245, 0.018), hw, [x, 0, 0], M('cushion'), { chamfer: { w: 0.012, h: 0.01 }, normals: 'flat' }));
      out.push(...buttonParts(2, 1, 0.05, 0.02, [x, 0.25, z0 + 0.065], 90, M, 0.5, 7 + i, 'round'));
    });
    return out;
  },
  pedals(o, M) {
    const out = [], sp = o.spread ?? 0.36, ang = o.angle ?? 35, bar = o.style === 'bar';
    const s0 = Math.sin(ang * D2R), c0 = Math.cos(ang * D2R);
    out.push(pl('xz', rect(-sp / 2 - 0.1, -0.22, sp / 2 + 0.1, 0.1, 0.03), 0.04, [0, 0.02, 0], M('interior'), { chamfer: { w: 0.01, h: 0.008 }, normals: 'flat' }));
    if (bar) out.push({ type: 'tube', path: R([[-sp / 2 - 0.06, 0.1, -0.02], [sp / 2 + 0.06, 0.1, -0.02]]), r: 0.018, sides: 10, at: [0, 0, 0], normals: 'smooth', ...M('trim') });
    for (const s of [-1, 1]) {
      const x = (s * sp) / 2;
      out.push(cyl(0.02, 0.1, [x, 0.06, 0], M('trim'), { rotate: [0, 0, 90], segments: 10, normals: 'smooth' })); // hinge pin
      for (const k of [-1, 1]) out.push(pl('zy', [[-0.04, 0.04], [0.03, 0.04], [0.02, 0.09], [-0.03, 0.09]], 0.012, [x + k * 0.056, 0, 0], M('frame'), { chamfer: 0.003 })); // hinge cheeks
      // the pedal: a plate with a stepped tread and a heel lip, tilted back by angle about the hinge
      out.push(pl('xy', rect(-0.06, 0, 0.06, 0.25, 0.02), 0.018, [x, 0.06, 0.015], M('frame'), { rotate: [-ang, 0, 0], chamfer: { w: 0.005, h: 0.004 }, layers: [{ inset: 0.012, rise: 0.004 }], normals: 'flat' }));
      out.push(pl('xy', rect(-0.06, 0, 0.06, 0.03, 0.008), 0.03, [x, 0.06 + 0.012 * s0, 0.015 + 0.012 * c0], M('trim'), { rotate: [-ang, 0, 0], chamfer: 0.004 })); // heel lip
    }
    return out;
  },
  console(o, M) {
    const w = o.w ?? 1.2, d = o.d ?? 0.55, h = o.h ?? 0.74, top = o.top ?? h + 0.32, out = [];
    const zf = d / 2, zb = -d / 2, zr = zb + Math.min(0.14, d * 0.3);
    const body = [[zf, 0.08], [zf, h], [zr, top], [zb, top], [zb, 0.08]];
    out.push(pl('zy', body, w, [0, 0, 0], M(o.material ?? 'panel'), { chamfer: { w: 0.015, h: 0.012 }, normals: 'flat' }));
    out.push(pl('zy', [[zf - 0.07, 0], [zf - 0.07, 0.09], [zb + 0.04, 0.09], [zb + 0.04, 0]], w - 0.04, [0, 0, 0], M('interior'), { chamfer: 0.004 })); // recessed kick plinth
    if (o.cheeks !== false) for (const s of [-1, 1]) out.push(pl('zy', body.map(([z, y]) => [z + (z > 0 ? 0.008 : -0.004), y + (y > 0.5 ? 0.01 : -0.02)]), 0.024, [s * (w / 2 + 0.006), 0, 0], M('trim'), { chamfer: { w: 0.008, h: 0.006 }, normals: 'flat' })); // end cheeks
    if (o.lip !== false) out.push({ type: 'tube', path: R([[-w / 2 + 0.02, h + 0.004, zf + 0.004], [w / 2 - 0.02, h + 0.004, zf + 0.004]]), r: 0.022, sides: 12, at: [0, 0, 0], normals: 'smooth', ...M('cushion') }); // padded front edge
    // the angled face: screens on its upper part, button rows below
    const len = Math.hypot(zf - zr, top - h), tilt = 90 - (Math.atan2(top - h, zf - zr) * 180) / Math.PI;
    const P = (s, lift = 0) => { const k = s / len, n = [0, (zf - zr) / len, (top - h) / len]; return [0, h + (top - h) * k + n[1] * lift, zf - (zf - zr) * k + n[2] * lift]; };
    const n = o.screens ?? Math.max(1, Math.round(w / 0.5)), sw = (w - 0.06 * (n + 1)) / n, sh = len * 0.48;
    const texts = [].concat(o.text ?? []);
    for (let i = 0; i < n; i++) {
      const c = P(len * 0.66, 0.012);
      out.push(...screenParts(sw, sh, [-w / 2 + 0.06 + sw / 2 + i * (sw + 0.06), c[1], c[2]], tilt, M, { text: texts[i], bezel: 0.018 }));
    }
    if (o.buttons !== false) { const c = P(len * 0.2, 0.004); out.push(...buttonParts(o.buttons?.cols ?? Math.round(w / 0.06), o.buttons?.rows ?? 2, w - 0.16, len * 0.22, c, tilt, M, 0.3, (o.seed ?? 1) * 31, o.buttons?.style)); }
    out.push(pl('xy', rect(-w / 2 + 0.03, 0.12, w / 2 - 0.03, h - 0.06, 0.02), 0.012, [0, 0, zf + 0.006], M('trim'), { chamfer: { w: 0.004, h: 0.003 }, layers: [{ inset: 0.02, rise: 0.003 }], normals: 'flat' })); // front service panel
    return out;
  },
  screen(o, M) { const h = o.h ?? 0.4, y = o.y ?? 1.4; return screenParts(o.w ?? 0.6, h, [0, y, 0.03], o.tilt ?? 0, M, o); },
  buttons(o, M) {
    const w = o.w ?? 0.4, h = o.h ?? 0.2, y = o.y ?? 1.1, tilt = o.tilt ?? 0;
    return [pl('xy', rect(-w / 2, -h / 2, w / 2, h / 2, 0.01), 0.02, [0, y, 0.01], M('panel'), { rotate: [-tilt, 0, 0], chamfer: { w: 0.005, h: 0.004 }, layers: [{ inset: 0.008, rise: 0.003 }], normals: 'flat' }),
      ...buttonParts(o.cols ?? 6, o.rows ?? 3, w - 0.04, h - 0.04, [0, y, 0.026], tilt, M, o.lit ?? 0.25, o.seed ?? 3, o.style)];
  },
  switches(o, M) {
    const n = o.n ?? 6, w = o.w ?? 0.36, y = o.y ?? 1.1, rocker = o.style === 'rocker';
    const out = [pl('xy', rect(-w / 2, -0.05, w / 2, 0.05, 0.01), 0.02, [0, y, 0.01], M('panel'), { chamfer: { w: 0.005, h: 0.004 }, normals: 'flat' })];
    if (!rocker && o.guards !== false) for (const s of [-1, 1]) out.push(pl('xz', rect(-w / 2 + 0.01, 0.02, w / 2 - 0.01, 0.06, 0.006), 0.008, [0, y + s * 0.036, 0], M('frame'), { chamfer: 0.002 })); // guard rails
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + (i + 0.5) * (w / n);
      if (rocker) out.push(pl('xy', rect(x - 0.012, -0.022, x + 0.012, 0.022, 0.004), 0.012, [0, y, 0.026], i % 2 ? M('glow') : M('frame'), { rotate: [i % 2 ? 8 : -8, 0, 0], chamfer: { w: 0.003, h: 0.003 }, normals: 'flat' }));
      else out.push(cyl(0.012, 0.012, [x, y, 0.026], M('frame'), { rotate: [90, 0, 0], segments: 10, normals: 'smooth' }), cyl(0.004, 0.04, [x, y + 0.012, 0.045], M('trim'), { r_top: 0.0055, rotate: [i % 2 ? 60 : 120, 0, 0], segments: 6, normals: 'smooth' }));
    }
    return out;
  },
  handle(o, M) { const w = o.w ?? 0.3, y = o.y ?? 1.2, r = o.r ?? 0.014; return [{ type: 'tube', path: R([[-w / 2, y, 0], [-w / 2, y, 0.06], [w / 2, y, 0.06], [w / 2, y, 0]]), r, sides: 10, at: [0, 0, 0], normals: 'smooth', ...M('trim') }, ...[-1, 1].map((s) => pl('xy', rect(-0.025, -0.035, 0.025, 0.035, 0.01), 0.012, [s * w / 2, y, 0.006], M('frame'), { chamfer: 0.003 }))]; }, // T3: smooth bar, bevelled foot plates
  holo(o, M) {
    const w = o.w ?? 0.8, h = o.h ?? 0.6, y = o.y ?? 0.9, col = o.color ?? '#5ee4ff', r = o.r ?? 0.3;
    const c = r * 0.4142; // octagon corner cut
    return [pl('xz', rect(-r, -r, r, r, c), 0.06, [0, y, 0], M('frame'), { chamfer: { w: 0.012, h: 0.01 }, normals: 'flat' }), // faceted emitter base
      cyl(r * 0.78, 0.016, [0, y + 0.036, 0], M('trim'), { segments: 20, normals: 'smooth', bevel: { width: 0.003, segments: 1 } }),
      cyl(r * 0.62, 0.012, [0, y + 0.046, 0], M('screen'), { segments: 20, normals: 'smooth' }),
      ...[0, 120, 240].map((a) => pl('xz', rect(-0.012, -0.012, 0.012, 0.012, 0.004), 0.05, [r4(Math.cos(a * D2R) * r * 0.86), y + 0.055, r4(Math.sin(a * D2R) * r * 0.86)], M('frame'), { chamfer: 0.003 })), // emitter prongs
      { type: 'holo', w, h, text: o.text ?? '', color: col, opacity: o.opacity ?? 0.6, at: [0, r4(y + 0.08 + h / 2), 0] },
      { type: 'fog_card', w: r4(r * 2), h: r4(h + 0.1), falloff: 'beam', color: col, opacity: 0.18, at: [0, r4(y + 0.14 + h), 0] }];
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
export const KIT_KINDS = [...Object.keys(ITEMS), 'model', 'form']; // FM1: form = a mass of the model's blueprint form placed as an item

// X1: the option types of every kit item (checked before building, listed in help). m = metres > 0, deg = degrees,
// x = a scale factor > 0, n = a whole number, f = 0..1, bool = true / false, mat = a material role, library material
// or "#rrggbb" (true = the item's default), text = a string or a list of lines, color = "#rrggbb", list = one of the words.
export const KIT_OPTIONS = {
  seat: { style: ['pilot', 'simple'], w: 'm', d: 'm', seat_h: 'm', back_h: 'm', tilt: 'deg', cushion: 'mat', bolsters: 'bool', headrest: 'bool', arms: 'bool', eye: 'm' },
  stick: { style: ['centre', 'center', 'side'], h: 'm', lean: 'deg', grip: 'x' },
  throttle: { l: 'm', levers: 'n', set: 'f' },
  pedals: { style: ['plain', 'bar'], spread: 'm', angle: 'deg' },
  console: { w: 'm', d: 'm', h: 'm', top: 'm', material: 'mat', cheeks: 'bool', lip: 'bool', screens: 'n', text: 'text', buttons: 'buttons', seed: 'n' },
  screen: { w: 'm', h: 'm', y: 'm', tilt: 'deg', bezel: 'm', material: 'mat', text: 'text', text_color: 'color' },
  buttons: { w: 'm', h: 'm', y: 'm', tilt: 'deg', cols: 'n', rows: 'n', lit: 'f', seed: 'n', style: ['square', 'round'] },
  switches: { n: 'n', w: 'm', y: 'm', style: ['toggle', 'rocker'], guards: 'bool' },
  handle: { w: 'm', y: 'm', r: 'm' },
  holo: { w: 'm', h: 'm', y: 'm', r: 'm', color: 'color', text: 'text', opacity: 'f' },
  desk: { w: 'm', d: 'm', h: 'm', style: ['panel', 'frame'], material: 'mat', drawers: 'n' },
  bench: { w: 'm', d: 'm', h: 'm', style: ['pad', 'slats', 'tube'], material: 'mat' },
  locker: { w: 'm', d: 'm', h: 'm', doors: 'n', material: 'mat' },
  crate: { size: 'm', material: 'mat', bands: 'bool' },
  hvac: { size: 'm' }, vent: { size: 'm' }, tank: { size: 'm' }, antenna: { size: 'm' },
  housing: { size: 'm', h: 'm' }, solar: { size: 'm', tilt: 'deg' }, dish: { size: 'm', elevation: 'deg' },
};
const KIT_COMMON = ['kind', 'at', 'y0', 'yaw', 'face', 'id', 'model'];
const TYPE_TEXT = { m: 'a number of metres > 0', deg: 'a number of degrees', x: 'a scale factor > 0 (1 = default size)', n: 'a whole number >= 0', f: 'a number 0..1', bool: 'true or false', mat: 'a material role, a library material or "#rrggbb" (true = the default)', text: 'a string or a list of lines', color: 'a "#rrggbb" colour', buttons: 'false or {cols?, rows?, style?:"square"|"round"}' };
/** One line per kit item: its options and their types (help). */
export const kitOptionsDoc = () => Object.entries(KIT_OPTIONS).map(([k, O]) => `${k}: ${Object.entries(O).map(([f, t]) => `${f} ${Array.isArray(t) ? t.join('|') : t}`).join(', ')}`).join('; ');
/** Check one item's options; mat:true becomes the default. Throws naming the item, the field and the accepted type. */
function checkKit(o, w) {
  const O = KIT_OPTIONS[o.kind] ?? {}, q = { ...o };
  for (const [f, t] of Object.entries(O)) {
    const v = o[f];
    if (v === undefined || v === null) continue;
    const bad = () => new Error(`${w} (${o.kind}).${f} must be ${Array.isArray(t) ? `one of ${t.join(', ')}` : TYPE_TEXT[t]} (got ${JSON.stringify(v)})`);
    if (Array.isArray(t)) { if (!t.includes(v)) throw bad(); continue; }
    if (t === 'mat') { if (v === true) delete q[f]; else if (typeof v !== 'string' && !(v && typeof v === 'object' && v.lib !== undefined)) throw bad(); continue; }
    if (t === 'bool') { if (typeof v !== 'boolean') throw bad(); continue; }
    if (t === 'text') { if (typeof v !== 'string' && typeof v !== 'number' && !(Array.isArray(v) && v.every((s) => typeof s === 'string' || typeof s === 'number'))) throw bad(); continue; }
    if (t === 'color') { if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) throw bad(); continue; }
    if (t === 'buttons') { if (v !== false && v !== true && !(v && typeof v === 'object' && !Array.isArray(v))) throw bad(); if (v === true) delete q[f]; continue; }
    if (!fin(v)) throw bad();
    if ((t === 'm' || t === 'x') && !(v > 0)) throw bad();
    if (t === 'n' && !(Number.isInteger(v) && v >= 0)) throw bad();
    if (t === 'f' && !(v >= 0 && v <= 1)) throw bad();
  }
  const unknown = Object.keys(o).filter((k) => !O[k] && !KIT_COMMON.includes(k));
  return { q, unknown };
}

/**
 * Parts of placed kit items. items: [{kind, at:[x,z], y?, yaw? | face?:[x,z], id?, ...params}].
 * ctx = {y (floor height), at?:[ox,oz] (offset of every at), mats, prefix, where}. -> {parts, count, cameras}
 */
export function kitParts(items, { y = 0, at = [0, 0], mats, prefix = 'kit', where = 'kit' } = {}) {
  const parts = [], cameras = [], notes = [];
  const M = (role) => materialFields(role, mats);
  (items ?? []).forEach((o, i) => {
    const w = `${where}[${i}]`;
    if (!o || typeof o !== 'object' || !KIT_KINDS.includes(o.kind)) throw new Error(`${w}: kind must be one of ${KIT_KINDS.join(', ')}`);
    if (!Array.isArray(o.at) || !fin(o.at[0]) || !fin(o.at[1])) throw new Error(`${w}: at must be [x, z] (metres, plan)`);
    const id = o.id ?? `${o.kind}${i}`, x = o.at[0] + at[0], z = o.at[1] + at[1], y0 = y + (fin(o.y0) ? o.y0 : 0);
    const yaw = Array.isArray(o.face) ? yawToward(o.face[0] + at[0] - x, o.face[1] + at[1] - z) : fin(o.yaw) ? o.yaw : 0;
    if (o.kind === 'model') { parts.push({ type: 'model', id: `${prefix}_${id}`, model: o.model, at: R([x, y0, z]), ...(yaw ? { yaw } : {}), float: true }); return; }
    // FM1: {kind:"form", mass:"<id>"|[ids]}: a mass of the model's blueprint form (drawn about its own origin) placed here
    if (o.kind === 'form') {
      // no mass: the form's visible masses (or the small default form when the blueprint has none)
      parts.push(placePart({ type: 'form', ...(o.mass !== undefined ? { mass: o.mass } : {}), id: `${prefix}_${id}` }, yaw, [x, y0, z]));
      return;
    }
    const { q, unknown } = checkKit(o, w);
    if (unknown.length) notes.push(`${w} (${o.kind}): ${unknown.join(', ')} ${unknown.length > 1 ? 'are not options' : 'is not an option'}, ignored (${o.kind} takes ${Object.keys(KIT_OPTIONS[o.kind] ?? {}).join(', ') || 'no options'})`);
    let made;
    try { made = ITEMS[o.kind](q, M); } catch (e) { throw new Error(`${w} (${o.kind}): ${e.message}`); }
    made.forEach((p, k) => parts.push(placePart({ ...p, id: `${prefix}_${id}_${k}` }, yaw, [x, y0, z])));
    if (o.kind === 'seat') {
      const s = Math.sin((yaw * Math.PI) / 180), c = Math.cos((yaw * Math.PI) / 180), eh = y0 + (o.seat_h ?? 0.48) + (o.eye ?? 0.74);
      const eye = [x - s * 0.06, eh, z - c * 0.06];
      cameras.push({ label: `eye ${id}`, pos: R(eye), look: R([eye[0] + s * 4, eh - 0.35, eye[2] + c * 4]), fov: 75 });
    }
  });
  return { parts, count: (items ?? []).length, cameras, notes };
}
