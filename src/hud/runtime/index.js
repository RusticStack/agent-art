// HUD runtime (dependency-free): layout + display list + canvas 2D renderer for agent-art HUD layouts.
//   import { drawHud } from './hud-runtime/index.js';  drawHud(canvas.getContext('2d'), layoutJson, { data });
export { buildHud, mergeData, ELEMENT_TYPES } from './build.js';
export { drawHud, drawDisplayList } from './canvas.js';
export { normalizeDoc, layoutDoc, interp, DEFAULT_THEME, ANCHORS, TYPES } from './layout.js';
export { ICON_NAMES } from './icons.js';
export { measure, unsupported, WEIGHTS } from './font.js';
export { parseColor, contrast, luminance } from './util.js';
