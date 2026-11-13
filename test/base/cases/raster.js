// Fixtures for the pixel buffer, compositing and raster contract tests.
// The raster scenes are recorded as draw commands on the 2D canvas before the move; the contract
// test redraws each scene with the base raster functions and must get the same bytes.

/** @param {any} Layer the layer class */
export function layerFixture(Layer) {
  const W = 4, H = 3, length = W * H * 4;
  const mk = (name, f, props = {}) => {
    const l = new Layer(name, W, H);
    for (let i = 0; i < W * H; i++) l.data.set(f(i), i * 4);
    return Object.assign(l, props);
  };
  const layers = [
    mk('base', (i) => [i * 20, 100, 200 - i * 10, i === 5 ? 0 : 255]),
    mk('over', (i) => [250, 30 * (i % 3), 10, i % 2 ? 128 : 0], { opacity: 0.7 }),
    mk('mul', (i) => [128, 200, 64, 255], { blend: 'multiply', opacity: 0.5 }),
    mk('scr', (i) => [40, 40, 220, i < 6 ? 255 : 0], { blend: 'screen' }),
    mk('hidden', () => [255, 0, 255, 255], { visible: false }),
    mk('soft', (i) => [i * 21, 90, 30, 200], { blend: 'soft-light' }),
  ];
  return { layers, length };
}

export const rasterScenes = [
  { name: 'polyline', w: 12, h: 10, commands: [{ op: 'line', points: [[0, 0], [9, 4], [3, 9]], color: '#ff0000' }] },
  { name: 'wideRound', w: 12, h: 10, commands: [{ op: 'line', x1: 1, y1: 1, x2: 10, y2: 7, color: '#00ff00', width: 4 }] },
  { name: 'wideSquare', w: 12, h: 10, commands: [{ op: 'line', x1: 1, y1: 8, x2: 10, y2: 2, color: '#00ff00', width: 3, brush: 'square' }] },
  { name: 'pixelPerfect', w: 12, h: 10, commands: [{ op: 'line', points: [[0, 0], [5, 2], [11, 9]], color: '#0000ff', pixel_perfect: true }] },
  { name: 'singlePoint', w: 12, h: 10, commands: [{ op: 'line', points: [[4, 4]], color: '#0000ff' }] },
  { name: 'polygon', w: 12, h: 10, commands: [{ op: 'polygon', points: [[1, 1], [10, 2], [7.5, 9], [2, 6]], color: '#808080', outline: '#000000' }] },
  { name: 'polygonWideOutline', w: 12, h: 10, commands: [{ op: 'polygon', points: [[1, 1], [10, 2], [7, 9]], color: '#000000', fill: false, width: 2 }] },
  { name: 'flood', w: 12, h: 10, commands: [{ op: 'polygon', points: [[1, 1], [10, 2], [7, 9], [2, 6]], color: '#000000', fill: false }, { op: 'fill', x: 5, y: 4, color: '#ffff00' }] },
  { name: 'floodDiagonal', w: 12, h: 10, commands: [{ op: 'line', points: [[0, 9], [9, 0]], color: '#000000' }, { op: 'fill', x: 0, y: 0, color: '#ffff00', diagonal: true }] },
  { name: 'floodGlobal', w: 12, h: 10, commands: [{ op: 'line', points: [[0, 9], [9, 0]], color: '#000000' }, { op: 'fill', x: 0, y: 0, color: '#ffff00', contiguous: false }] },
];
