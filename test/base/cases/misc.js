// Fixed inputs for the numeric helpers, picture codec, fonts and compact replies.
// Shared by the contract tests and the recorder (which runs them on the code before the move).

/** @param {any} m the numeric helpers module */
export const numericCases = (m) => ({
  mulberry32: () => { const r = m.mulberry32(42); return [r(), r(), r(), r()]; },
  hash3: () => [m.hash3(0, 0, 1), m.hash3(5, -3, 99), m.hash3(1000, 7, 0)],
  smooth: () => [m.smooth(0), m.smooth(0.25), m.smooth(0.5), m.smooth(1)],
  BAYER4: () => m.BAYER4,
  bayer: () => [m.bayer(0, 0), m.bayer(3, 2), m.bayer(5, 9)],
  int: () => [m.int('4.6', 'x'), m.int(-2.5, 'y')],
  intBad: () => m.int('abc', 'x'),
  num: () => [m.num(undefined, 'a', 7), m.num('2.5', 'b', 0)],
  numBad: () => m.num('zz', 'b', 0),
  band: () => [m.band(0.37, 4, false, 0, 0), m.band(0.37, 4, true, 1, 2), m.band(0.5, 0, false, 0, 0)],
  BLEND_MODES: () => m.BLEND_MODES,
  blendChannel: () => [...m.BLEND_MODES, 'other'].map((k) => [m.blendChannel(k, 100, 200), m.blendChannel(k, 30, 60)]),
  checkName: () => m.checkName('hero_1.v2', 'canvas'),
  checkNameBad: () => m.checkName('..', 'canvas'),
  regionRect: () => [m.regionRect([1, 2, 3, 4]), m.regionRect({ box: [5, 6, 7, 8] }), m.regionRect({ x: 1 }), m.regionRect(undefined)],
  regionRectBad: () => m.regionRect({ left: 3 }),
});

/** @param {any} m the PNG module */
export const pngCases = (m) => {
  const W = 5, H = 3;
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) rgba.set([i * 17, 255 - i * 9, (i * 53) % 256, i % 4 ? 255 : 90], i * 4);
  return {
    crc32: () => [m.crc32(Buffer.from('IEND')), m.crc32(Buffer.from('abc'), 7)],
    encodePNG: () => m.encodePNG(W, H, rgba),
    decodePNG: () => m.decodePNG(m.encodePNG(W, H, rgba)),
    decodeBad: () => m.decodePNG(Buffer.from('not a png')),
  };
};

/** @param {any} m the fonts module */
export const fontCases = (m) => ({
  FONT_H: () => m.FONT_H,
  FONT: () => m.FONT,
  FONTS: () => m.FONTS,
  getFont: () => [m.getFont().h, m.getFont('5x7').h, m.getFont('7x9').h],
  getFontBad: () => m.getFont('9x9'),
});

/** @param {any} m the compact replies module */
export const compactCases = (m) => {
  const cells = { front: { head: [0, 0, 8, 8], body: [8, 0, 8, 12] }, side: { head: [0, 16, 8, 8], body: [8, 16, 8, 12] } };
  const info = {
    name: 'hero', width: 32, height: 64, frames: 2, frameHeight: 32, activeLayer: 0,
    layers: [{ name: 'base' }, { name: 'fx', visible: false }],
    animations: { walk: { frames: [0, 1], durations: [100, 100], loop: true } },
    meta: { anchors: { hand: [[1, 2], [3, 4]] }, note: 'x'.repeat(300), small: 3 },
    palette: { a: '#000' }, colors: { unique: 4, top: ['#000', '#111'] }, undo: 1, redo: 0, version: 3,
  };
  const rig = { rig: 'hero', cells, parts: { head: { w: 8, h: 8, pivot: [4, 8], parent: 'body' } }, poses: { idle: {} }, presets: { walk: { keys: [1, 2], fps: 8 } }, secondary: { cape: {} } };
  return {
    compactCells: () => m.compactCells(cells),
    compactCellsMixed: () => m.compactCells({ a: { x: [0, 0, 1, 1], y: [0, 1, 1, 1] } }),
    compactInfo: () => m.compactInfo(info),
    compactInfoFields: () => m.compactInfo(info, { fields: ['palette'] }),
    compactInfoBad: () => m.compactInfo(info, { fields: ['nope'] }),
    compactRigInfo: () => m.compactRig('info', rig),
    compactRigCreate: () => m.compactRig('create', rig),
    compactRigFull: () => m.compactRig('info', rig, { full: true }),
  };
};
