// Fixed inputs for every export of the colour module. Shared by the contract test and the recorder.
/** @param {any} m the colour module */
export const colorCases = (m) => ({
  TRANSPARENT: () => m.TRANSPARENT,
  parseHex6: () => m.parseColor('#ff8800'),
  parseHex3: () => m.parseColor('#f80'),
  parseHex8: () => m.parseColor('#11223344'),
  parseRgba: () => m.parseColor('rgba(10, 20, 30, 0.5)'),
  parseHsl: () => m.parseColor('hsl(200, 50%, 40%)'),
  parseNamed: () => m.parseColor('orange'),
  parseArray: () => m.parseColor([300, -4, 12.6]),
  parseObject: () => m.parseColor({ r: 1, g: 2, b: 3 }),
  parsePalette: () => m.parseColor('@s2', { s2: '#123456' }),
  parseTransparent: () => m.parseColor('none'),
  parseBad: () => m.parseColor('#12'),
  parseUnknown: () => m.parseColor('mauve-ish'),
  toHex: () => [m.toHex([255, 136, 0]), m.toHex([1, 2, 3, 128])],
  rgbToHsl: () => m.rgbToHsl(200, 100, 50),
  hslToRgb: () => m.hslToRgb(210, 0.6, 0.35),
  adjustColor: () => m.adjustColor([120, 80, 40, 255], { hue: 30, saturation: -0.1, lightness: 0.15 }),
  makeRamp: () => m.makeRamp('#4a7fb0', { steps: 6 }),
  makeRampDefault: () => m.makeRamp([200, 60, 60, 255]),
  colorsEqual: () => [m.colorsEqual([1, 2, 3, 255], [1, 2, 3, 255]), m.colorsEqual([1, 2, 3, 255], [4, 2, 3, 255], 2), m.colorsEqual([1, 2, 3, 255], [4, 2, 3, 255], 3)],
  blendOver: () => [m.blendOver([10, 20, 30, 255], [200, 100, 0, 128]), m.blendOver([0, 0, 0, 0], [50, 60, 70, 200], 0.5)],
  nearestColor: () => {
    const pal = [[0, 0, 0, 255], [255, 255, 255, 255], [200, 30, 30, 255]];
    return [m.nearestColor(pal, 10, 10, 10), m.nearestColor(pal, 180, 50, 40, new Map())];
  },
  medianCut: () => {
    const img = new Uint8ClampedArray(16 * 4);
    for (let i = 0; i < 16; i++) img.set([i * 16, 255 - i * 10, (i * 37) % 256, i % 5 ? 255 : 0], i * 4);
    return m.medianCut([img], 4);
  },
});
