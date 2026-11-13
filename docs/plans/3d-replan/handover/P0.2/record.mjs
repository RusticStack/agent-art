// Records the expected values of the base contract tests from the code as it was before the move.
// Run from the repository root on the commit before the move: node docs/plans/3d-replan/handover/P0.2/record.mjs
import * as color from '../../../../../src/color.js';
import * as util from '../../../../../src/util.js';
import * as png from '../../../../../src/png.js';
import * as fonts from '../../../../../src/fonts.js';
import * as compact from '../../../../../src/compact.js';
import { Doc, Layer, compositeLayers, textWidth } from '../../../../../src/doc.js';
import { run, digest } from '../../../../../test/base/digest.js';
import { colorCases } from '../../../../../test/base/cases/color.js';
import { numericCases, pngCases, fontCases, compactCases } from '../../../../../test/base/cases/misc.js';
import { layerFixture, rasterScenes } from '../../../../../test/base/cases/raster.js';

const all = (cases) => Object.fromEntries(Object.entries(cases).map(([k, fn]) => [k, run(fn)]));
const out = {
  color: all(colorCases(color)),
  numeric: all(numericCases(util)),
  png: all(pngCases(png)),
  fonts: all({ ...fontCases(fonts), textWidth: () => [textWidth('Hello', 1, 1), textWidth('ABé', 2, 0, '5x7'), textWidth('', 1, 1)] }),
  compact: all(compactCases(compact)),
  layers: (() => {
    const { layers, length } = layerFixture(Layer);
    return { compositeLayers: digest(compositeLayers(layers, length)), clone: run(() => { const c = layers[1].clone(); return [c.name, c.visible, c.opacity, c.blend, c.data]; }) };
  })(),
  raster: Object.fromEntries(rasterScenes.map((s) => {
    const d = new Doc({ name: 't', width: s.w, height: s.h });
    d.execute(s.commands);
    return [s.name, digest(d.layers[0].data)];
  })),
};
console.log(JSON.stringify(out, null, 1));
