// S6 benchmark models: scalable test assets built from real part types (hull, sweep, greebled box,
// many-segment cylinder, the gunship template), not synthetic triangle soup.
// makeDef(family, units) -> { def, getModel }; units scale the triangle count linearly.
import { SHIP_TEMPLATES } from '../../../../src/shipgen.js';
import { texResolver } from '../../../../src/modelops.js';

const eng = { docs: new Map(), get() { throw new Error('no canvas'); } };

/** Triangle count per unit of each family (measured with scout.mjs on this build). */
export const FAMILIES = {
  hull: 'hull, rings 160 x segments 96 (31.1k tris each), units = hulls',
  cyl: 'cylinder with 1000 segments (4.0k tris each), units = cylinders',
  sweep: 'catmull sweep, 100 path points x 12-gon profile (9.5k tris each), units = sweeps',
  greeble: 'box plate 200 x 200 px with seeded greebles (20.9k tris each), units = plates',
  gunship: 'gunship template (37.8k tris, 193 parts, 82 materials) as a model part with array, units = copies',
  mixed: 'per unit (about 99k tris): 1 gunship + 1 hull + 1 greebled plate + 1 sweep, laid out in a row',
  small: 'many small parts: 26-segment cylinders (about 100 tris each), units = parts',
};

const hullPart = (i, at) => ({ type: 'hull', length: 800 + (i % 5) * 40, width: 224 + (i % 3) * 20, height: 164, rings: 160, segments: 96, at, texture: '#7d838d' });
const sweepPart = (i, at) => ({
  type: 'sweep', at, curve: 'catmull', segments: 4, caps: true, texture: '#9a9aa4',
  path: Array.from({ length: 100 }, (_, k) => [k * 3, Math.sin(k / 5 + i) * 20, Math.cos(k / 7 + i) * 10]),
  profile: Array.from({ length: 12 }, (_, k) => [3 * Math.cos((k / 12) * Math.PI * 2), 3 * Math.sin((k / 12) * Math.PI * 2)]),
});
const greebleBox = (i, at) => ({ type: 'box', w: 200, h: 4, d: 200, at, texture: '#6a7078', greeble: { density: 0.6, seed: 1 + i } });
const gunshipDef = () => ({ name: 'gunship', ...SHIP_TEMPLATES.gunship({}) });

export function makeDef(family, units) {
  const parts = [];
  const side = Math.ceil(Math.sqrt(units));
  const grid = (i, pitch) => [(i % side) * pitch, 0, Math.floor(i / side) * pitch];
  if (family === 'hull') for (let i = 0; i < units; i++) parts.push(hullPart(i, grid(i, 300)));
  else if (family === 'cyl') for (let i = 0; i < units; i++) parts.push({ type: 'cylinder', r: 6, h: 30, segments: 1000, at: grid(i, 20), texture: '#8a8a94' });
  else if (family === 'sweep') for (let i = 0; i < units; i++) parts.push(sweepPart(i, grid(i, 40)));
  else if (family === 'greeble') for (let i = 0; i < units; i++) parts.push(greebleBox(i, grid(i, 220)));
  else if (family === 'gunship') parts.push({ type: 'model', model: 'gunship', array: { count: units, step: [900, 0, 0] } });
  else if (family === 'mixed') {
    for (let i = 0; i < units; i++) {
      const x = i * 1100;
      parts.push({ type: 'model', model: 'gunship', at: [x, 0, 0] });
      parts.push(hullPart(i, [x, 0, 700]));
      parts.push(greebleBox(i, [x, 0, 1100]));
      parts.push(sweepPart(i, [x - 150, 0, 1350]));
    }
  } else if (family === 'small') for (let i = 0; i < units; i++) {
    const s = Math.ceil(Math.sqrt(units));
    parts.push({ type: 'cylinder', r: 3, h: 8, segments: 26, at: [(i % s) * 10, 0, Math.floor(i / s) * 10], texture: ['#8a8a94', '#6a7078', '#a07040'][i % 3] });
  } else throw new Error(`unknown family ${family}`);
  const gs = gunshipDef();
  return { def: { name: `s6_${family}_${units}`, parts }, getModel: (n) => { if (n === 'gunship') return gs; throw new Error('no model ' + n); } };
}

export const makeCtx = (getModel) => ({ tex: texResolver(eng), getModel, greebleKinds: () => ({}) });

/** Sizes: label -> units per family so each lands near 100k / 500k / 1M triangles. */
export const SIZES = {
  '38k': { gunship: 1, hull: 1, mixed: 0 }, // reference: today's biggest shipped model (the gunship template), and one hull
  '100k': { hull: 3, cyl: 25, sweep: 10, greeble: 5, gunship: 3, mixed: 1, small: 1000 },
  '500k': { hull: 16, cyl: 125, sweep: 52, greeble: 24, gunship: 13, mixed: 5, small: 5000 },
  '1M': { hull: 32, cyl: 250, sweep: 105, greeble: 48, gunship: 26, mixed: 10, small: 10000 },
  '3M': { mixed: 30 },
  '2M': { hull: 64, cyl: 500, sweep: 210, greeble: 96, gunship: 52, mixed: 20, small: 20000 },
};
