// Interior lights (B1, shared by plan rooms and rooms inside a hull since T1). One light entry makes an emissive
// fixture plus real `light` parts the glb exports as light_<n> nodes (extras.light), and, when the room asks for it
// (atmosphere), haze cards under the light, a floor bounce fill and light shafts through windows.
import { strokeLine } from '../model/blueprint.js';
import { r4 } from './facade.js';

const fin = (x) => typeof x === 'number' && Number.isFinite(x);
export const mixHex = (a, b, w = 0.5) => { const p = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)); const A = p(a), B = p(b); return `#${A.map((v, i) => Math.round(v * (1 - w) + B[i] * w).toString(16).padStart(2, '0')).join('')}`; };
const hex = (c, d) => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : d);

/**
 * Parts of a list of light entries.
 * o = {pid, y (floor), h (room height), ceilAt:(p:[x,z]) => y of the ceiling there, A (atmosphere), floorCol, color (room default)}
 * -> {parts, lights:[{kind, at, color, ..}], count}
 */
export function lightParts(L, o) {
  const { pid, y, h, ceilAt, A = {}, floorCol = '#808080' } = o, parts = [], out = [];
  L.forEach((Ld, j) => {
    const kind = Ld.kind ?? 'panel', col = hex(Ld.color ?? o.color, '#fff4dc'), inten = Ld.intensity ?? 1.5, lamp = { color: col, material: { emissive: { color: col, strength: Ld.glow ?? 5 } } };
    const id = `${pid}_light${j}`, p0 = Ld.at ?? Ld.path?.[0] ?? [0, 0], ly = fin(Ld.y) ? y + Ld.y : ceilAt(p0);
    if (kind === 'strip') {
      const path = Ld.path ?? [Ld.at, Ld.at], sw = Ld.w ?? 0.08;
      if (Ld.bulb !== false) parts.push({ type: 'plate', plane: 'xz', id: `${id}_strip`, points: strokeLine(path, sw).map((p) => p.map(r4)), t: 0.02, grow: 'in', at: [0, r4(ly), 0], ...lamp });
      // T1: one long area light per strip segment (the whole strip emits); X1: the default (as:"points" = point lights along it)
      if ((Ld.as ?? 'area') === 'area') {
        for (let i = 0; i + 1 < path.length; i++) {
          const a = path[i], b = path[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          if (len < 1e-3) continue;
          parts.push({ type: 'light', id: `${id}_${i}`, kind: 'area', color: col, intensity: inten, range: Ld.range ?? Math.max(4, h * 2), size: [r4(len), r4(Math.max(sw, 0.02))], dir: [0, -1, 0], rotate: [0, r4(Math.atan2(-(b[1] - a[1]), b[0] - a[0]) * 180 / Math.PI), 0], at: [r4(m[0]), r4(ly - 0.03), r4(m[1])] });
          out.push({ kind: 'area', at: [r4(m[0]), r4(ly - 0.03), r4(m[1])], color: col, intensity: inten, strip: true });
        }
      } else for (let i = 0; i + 1 < path.length; i++) {
        const a = path[i], b = path[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(len / 1.5));
        for (let k = 0; k < n; k++) { const s = (k + 0.5) / n, p = [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]; parts.push({ type: 'light', id: `${id}_${i}_${k}`, kind: 'point', color: col, intensity: r4(inten * 0.6), range: Ld.range ?? 5, at: [r4(p[0]), r4(ly - 0.06), r4(p[1])] }); out.push({ kind: 'point', at: [r4(p[0]), r4(ly - 0.06), r4(p[1])], color: col, intensity: r4(inten * 0.6) }); }
      }
    } else {
      const [sx, sz] = [].concat(Ld.size ?? (kind === 'panel' ? 0.6 : 0.16)).concat(Ld.size?.[1] ?? Ld.size ?? (kind === 'panel' ? 0.6 : 0.16));
      const p = Ld.at;
      if (Ld.bulb === false) { /* X1: bulb:false = the light only, no fixture */ } else if (kind === 'panel') parts.push({ type: 'plate', plane: 'xz', id: `${id}_lamp`, points: [[-sx / 2, -sz / 2], [sx / 2, -sz / 2], [sx / 2, sz / 2], [-sx / 2, sz / 2]].map(([a, c]) => [r4(p[0] + a), r4(p[1] + c)]), t: 0.02, grow: 'in', at: [0, r4(ly), 0], chamfer: 0.004, ...lamp });
      else parts.push({ type: 'cylinder', id: `${id}_lamp`, r: r4(sx / 2), h: 0.06, segments: 12, at: [r4(p[0]), r4(ly - 0.03), r4(p[1])], ...lamp });
      const lk = kind === 'panel' ? 'area' : kind === 'spot' ? 'spot' : 'point';
      parts.push({ type: 'light', id, kind: lk, color: col, intensity: inten, range: Ld.range ?? Math.max(4, h * 2), at: [r4(p[0]), r4(ly - 0.05), r4(p[1])], ...(lk === 'area' ? { size: [r4(sx), r4(sz)], dir: [0, -1, 0] } : lk === 'spot' ? { dir: [0, -1, 0], cone: Ld.cone ?? 40 } : {}) });
      out.push({ kind: lk, at: [r4(p[0]), r4(ly - 0.05), r4(p[1])], color: col, intensity: inten });
      if (A.haze) { const Hz = A.haze === true ? {} : A.haze; parts.push({ type: 'fog_card', id: `${id}_haze`, w: r4(Math.max(sx, sz) * 1.6), h: r4(ly - y - 0.05), falloff: 'beam', color: Hz.color ?? col, opacity: Hz.opacity ?? 0.12, at: [r4(p[0]), r4(ly - 0.03), r4(p[1])] }); }
      if (A.bounce === true || fin(A.bounce)) { parts.push({ type: 'light', id: `${id}_bounce`, kind: 'point', color: mixHex(col, floorCol), intensity: r4(inten * (A.bounce === true ? 0.25 : A.bounce)), range: Math.max(3, h * 1.5), at: [r4(p[0]), r4(y + 0.3), r4(p[1])] }); out.push({ kind: 'point', at: [r4(p[0]), r4(y + 0.3), r4(p[1])], color: mixHex(col, floorCol), bounce: true }); }
    }
  });
  return { parts, lights: out, count: L.length };
}

const luma = (c) => { const v = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
/**
 * Room-wide atmosphere (T1, B9): what a room adds once, after its lights.
 * - bounce:"room" | {mode:"room", k?:0.35}: one upward area fill over the floor, coloured by the lights and the floor,
 *   intensity k x (sum of the light intensities) x the floor's brightness (light bouncing off the floor onto walls and ceiling);
 * - haze:{fill:true, color?, density?:0.06}: a crossed vertical haze card filling the room (the colour of the air), and
 *   the haze in the interior marker for a runtime fog;
 * - an interior marker (empty node, extras.marker kind "interior") with the room box, haze, bounce and light count, so a
 *   game or the three.js runtime can set fog and light probes per room.
 * o = {pid, box:[x0, z0, x1, z1], y, h, A, floorCol, lights:[{color, intensity}]} -> parts
 */
export function roomAtmosphere(o) {
  const { pid, box, y, h, A = {}, floorCol = '#808080', lights = [] } = o, parts = [];
  const [x0, z0, x1, z1] = box, c = [(x0 + x1) / 2, (z0 + z1) / 2], data = { box: [x0, y, z0, x1, y + h, z1].map(r4), lights: lights.length };
  const real = lights.filter((L) => !L.bounce);
  const avg = real.length ? real.slice(1).reduce((m, L, i) => mixHex(m, hex(L.color, '#ffffff'), 1 / (i + 2)), hex(real[0].color, '#ffffff')) : '#ffffff';
  const B = A.bounce === 'room' ? { mode: 'room' } : A.bounce && typeof A.bounce === 'object' && A.bounce.mode === 'room' ? A.bounce : null;
  if (B && real.length) {
    const sum = real.reduce((s, L) => s + (L.intensity ?? 1), 0), k = B.k ?? 0.35, inten = r4(k * sum * luma(floorCol)), col = mixHex(avg, floorCol, 0.5);
    parts.push({ type: 'light', id: `${pid}_bounce_fill`, kind: 'area', color: col, intensity: inten, range: r4(Math.max(3, h * 1.5)), size: [r4(Math.max(0.2, x1 - x0)), r4(Math.max(0.2, z1 - z0))], dir: [0, 1, 0], at: [r4(c[0]), r4(y + 0.05), r4(c[1])] });
    data.bounce = { color: col, intensity: inten };
  }
  const Hz = A.haze && typeof A.haze === 'object' && A.haze.fill ? A.haze : null;
  if (Hz) {
    const col = hex(Hz.color, mixHex(avg, '#9aa4b0', 0.5)), density = Hz.density ?? 0.06;
    parts.push({ type: 'fog_card', id: `${pid}_haze_fill`, w: r4(Math.max(x1 - x0, z1 - z0) * 0.9), h: r4(h * 0.95), falloff: 'vertical', cross: 2, color: col, opacity: r4(Math.min(0.6, density * 3)), at: [r4(c[0]), r4(y + h * 0.97), r4(c[1])] });
    data.haze = { color: col, density };
  }
  parts.push({ type: 'marker', id: `${pid}_interior`, kind: 'interior', data, at: [r4(c[0]), r4(y), r4(c[1])] });
  return parts;
}
