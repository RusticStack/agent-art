// Built-in HUD icons on a 24 x 24 grid: vector shapes (fill or stroke), tinted by the element colour.
// Custom icons: the document's `icons: {name: {d: "M.. Z", viewBox?: [0,0,24,24], fill?: true}}`.
import { flattenPath, ellipse } from './util.js';

const poly = (pts) => `M${pts.map((p) => `${+p[0].toFixed(2)} ${+p[1].toFixed(2)}`).join(' L')} Z`;
const ring = (n, r0, r1, rot = -Math.PI / 2) => { const o = []; for (let i = 0; i < n * 2; i++) { const a = rot + (i / (n * 2)) * Math.PI * 2, r = i % 2 ? r1 : r0; o.push([12 + Math.cos(a) * r, 12 + Math.sin(a) * r]); } return o; };
const gearOuter = (() => { const o = []; for (let i = 0; i < 8; i++) { const a0 = (i / 8) * Math.PI * 2, w = Math.PI / 16, w2 = Math.PI / 11; for (const [da, r] of [[-w2, 7.6], [-w, 10.4], [w, 10.4], [w2, 7.6]]) o.push([12 + Math.cos(a0 + da) * r, 12 + Math.sin(a0 + da) * r]); } return poly(o); })();

// k: f fill, s stroke (fl: becomes a fill when the icon is `filled`), fc / sc circle [cx, cy, r]; eo: even-odd fill (holes)
export const ICONS = {
  check: [{ k: 's', d: 'M4 12.5 L9.5 18 L20 6.5' }],
  cross: [{ k: 's', d: 'M5 5 L19 19 M19 5 L5 19' }],
  diamond: [{ k: 's', d: 'M12 2 L22 12 L12 22 L2 12 Z', fl: 1 }],
  heart: [{ k: 'f', d: 'M12 21.5 L3.6 12.8 Q1.2 9.6 3.4 6.4 Q7 3 12 7.6 Q17 3 20.6 6.4 Q22.8 9.6 20.4 12.8 Z' }],
  drop: [{ k: 'f', d: 'M12 2 Q20 11 19 15.5 Q18 21.5 12 21.5 Q6 21.5 5 15.5 Q4 11 12 2 Z' }],
  bolt: [{ k: 'f', d: 'M13.5 2 L5 13.5 L11 13.5 L10 22 L19 10 L13 10 Z' }],
  gear: [{ k: 'f', eo: 1, d: `${gearOuter} M${12 + 3.6} 12 L12 15.6 L8.4 12 L12 8.4 Z` }],
  skull: [{ k: 'f', eo: 1, d: 'M12 2 Q4 2 4 10 Q4 13.5 7 15.5 L7 20.5 L10 20.5 L10 18.5 L11.2 18.5 L11.2 20.5 L12.8 20.5 L12.8 18.5 L14 18.5 L14 20.5 L17 20.5 L17 15.5 Q20 13.5 20 10 Q20 2 12 2 Z M6.8 9 L10.6 9 L10.6 12.6 L6.8 12.6 Z M13.4 9 L17.2 9 L17.2 12.6 L13.4 12.6 Z M12 13.2 L10.9 15.6 L13.1 15.6 Z' }],
  arrow: [{ k: 'f', d: 'M3 9.5 L14 9.5 L14 4 L22 12 L14 20 L14 14.5 L3 14.5 Z' }],
  chevron: [{ k: 's', d: 'M8 4 L16 12 L8 20' }],
  crosshair: [{ k: 'sc', c: [12, 12, 7] }, { k: 's', d: 'M12 2 L12 8 M12 16 L12 22 M2 12 L8 12 M16 12 L22 12' }],
  target: [{ k: 'sc', c: [12, 12, 9.5] }, { k: 'sc', c: [12, 12, 5] }, { k: 'fc', c: [12, 12, 1.6] }],
  pip: [{ k: 'f', d: 'M8 3 L16 3 L14 21 L6 21 Z' }],
  bullet: [{ k: 'f', d: 'M8.5 22 L8.5 10 Q8.5 5 12 2 Q15.5 5 15.5 10 L15.5 22 Z' }],
  shield: [{ k: 'f', d: 'M12 2 L21 5 L21 12 Q21 19 12 22 Q3 19 3 12 L3 5 Z' }],
  plus: [{ k: 'f', d: 'M9 3 L15 3 L15 9 L21 9 L21 15 L15 15 L15 21 L9 21 L9 15 L3 15 L3 9 L9 9 Z' }],
  star: [{ k: 'f', d: poly(ring(5, 10.4, 4.4)) }],
  circle: [{ k: 'sc', c: [12, 12, 9], fl: 1 }],
  square: [{ k: 's', d: 'M4 4 L20 4 L20 20 L4 20 Z', fl: 1 }],
  flag: [{ k: 's', d: 'M5 21 L5 3' }, { k: 'f', d: 'M5 4 L19 4 L16 8.5 L19 13 L5 13 Z' }],
  lock: [{ k: 's', d: 'M7 11 L7 7 Q7 3 12 3 Q17 3 17 7 L17 11' }, { k: 'f', d: 'M5 11 L19 11 L19 21 L5 21 Z' }],
  clock: [{ k: 'sc', c: [12, 12, 9.5] }, { k: 's', d: 'M12 6.5 L12 12 L16 14.5' }],
};
export const ICON_NAMES = Object.keys(ICONS);

const cache = new Map();
/**
 * Geometry of an icon in 24-grid units: [{mode:'fill'|'stroke', paths:[{pts, closed}], rule}], or null
 * when the name is unknown. custom: the document's icons map. filled: outline icons (diamond, circle,
 * square) become solid.
 */
export function iconShapes(name, { custom = {}, filled = false } = {}) {
  const key = `${name}|${filled}|${custom[name] ? JSON.stringify(custom[name]) : ''}`;
  if (cache.has(key)) return cache.get(key);
  let spec = custom[name], vb = [0, 0, 24, 24], shapes;
  if (spec) {
    vb = spec.viewBox || vb;
    shapes = [{ k: spec.fill === false ? 's' : 'f', d: spec.d, eo: spec.evenodd ? 1 : 0 }];
  } else shapes = ICONS[name];
  if (!shapes) return null;
  const sx = 24 / vb[2], sy = 24 / vb[3];
  const out = shapes.map((s) => {
    const fill = s.k === 'f' || s.k === 'fc' || (filled && s.fl);
    let paths;
    if (s.k === 'fc' || s.k === 'sc') paths = [{ pts: ellipse(s.c[0], s.c[1], s.c[2], s.c[2], 28), closed: true }];
    else paths = flattenPath(s.d, 12).map((p) => ({ pts: p.pts.map(([x, y]) => [(x - vb[0]) * sx, (y - vb[1]) * sy]), closed: p.closed }));
    return { mode: fill ? 'fill' : 'stroke', paths, rule: s.eo ? 'evenodd' : 'nonzero' };
  });
  cache.set(key, out);
  return out;
}
