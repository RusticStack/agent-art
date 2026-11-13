// HUD document validation: element types, keys per type, anchors, sizes, colours. Errors name the fix.
import { TYPES, ANCHORS, DEFAULT_THEME } from './runtime/layout.js';
import { parseColor } from './runtime/util.js';
import { easing, ANIM_PROPS, EASINGS } from './runtime/anim.js';

const COMMON = ['id', 'type', 'anchor', 'pivot', 'at', 'size', 'box', 'rotate', 'skew', 'opacity', 'hidden', 'bleed', 'glow', 'children', 'pad', 'stack', 'gap', 'tilt', 'scale', 'anim', 'case'];
const EXTRA = {
  panel: ['fill', 'alpha', 'grad', 'border', 'line', 'cut', 'notches', 'accent', 'accentW', 'accentColor', 'blur', 'slice'],
  group: [],
  frame: ['corners', 'len', 'color', 'line'],
  line: ['points', 'closed', 'dash', 'color', 'line', 'join', 'cap'],
  rule: ['color', 'line', 'dash', 'ends', 'end'],
  text: ['text', 'color', 'weight', 'tracking', 'align', 'valign', 'wrap', 'fit', 'font'],
  icon: ['icon', 'color', 'filled', 'line'],
  path: ['d', 'viewBox', 'stroke', 'evenodd', 'color', 'filled', 'line'],
  bar: ['bind', 'value', 'max', 'dir', 'segments', 'gap', 'cut', 'fill', 'track', 'border', 'line', 'label', 'labelSize', 'labelAlign', 'labelColor', 'low', 'ticks', 'tickColor', 'weight'],
  pips: ['count', 'bind', 'value', 'pip', 'rows', 'shape', 'fill', 'off'],
  counter: ['bind', 'value', 'digits', 'color', 'ghost', 'tracking', 'weight', 'suffix', 'suffixColor', 'low'],
  list: ['title', 'titleSize', 'titleWeight', 'titleColor', 'items', 'bind', 'rowH', 'rowSize', 'iconW', 'icons', 'cut', 'doneFill', 'activeFill', 'rule', 'color', 'weight', 'tracking'],
  portrait: ['name', 'nameSize', 'nameAlign', 'image', 'tagH', 'tagFill', 'fill', 'alpha', 'border', 'line', 'cut', 'weight'],
  compass: ['bind', 'value', 'fov', 'tick', 'labels', 'labelSize', 'degrees', 'markers', 'readout', 'color', 'textColor', 'marker', 'line', 'weight'],
  crosshair: ['style', 'thickness', 'color', 'shadow'],
};
export const DOC_KEYS = ['name', 'canvas', 'safe', 'fit', 'theme', 'data', 'icons', 'elements'];
const THEME_KEYS = ['palette', 'line', 'cut', 'glow', 'panelAlpha', 'pad', 'text'];
const COLOR_KEYS = ['color', 'fill', 'border', 'track', 'accentColor', 'off', 'ghost', 'labelColor', 'tickColor', 'doneFill', 'activeFill', 'rule', 'titleColor', 'tagFill', 'suffixColor', 'textColor', 'marker'];
const SIZE = (v) => typeof v === 'number' || (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number' || x === 'fill' || x === 'auto' || (typeof x === 'string' && /^\d+(\.\d+)?%$/.test(x))));

/** Throws an Error naming the fix for a bad element (recursively). */
export function validateElement(e, where = 'element', palette = {}) {
  const fail = (m) => { throw new Error(`${where}: ${m}`); };
  if (!e || typeof e !== 'object' || Array.isArray(e)) fail('must be an object like {type:"text", text:"...", anchor:"tl", at:[20,20]}');
  if (!TYPES.includes(e.type)) fail(`type must be one of ${TYPES.join(', ')} (got ${JSON.stringify(e.type)})`);
  const id = e.id !== undefined ? `${e.type} "${e.id}"` : e.type;
  where = `${where} (${id})`;
  const allowed = [...COMMON, ...EXTRA[e.type]];
  for (const k of Object.keys(e)) if (!allowed.includes(k)) fail(`unknown property "${k}" (${e.type} takes: ${allowed.join(', ')})`);
  if (e.anchor !== undefined && !ANCHORS[e.anchor]) fail(`anchor must be one of ${Object.keys(ANCHORS).join(', ')}`);
  if (e.pivot !== undefined && !ANCHORS[e.pivot]) fail(`pivot must be one of ${Object.keys(ANCHORS).join(', ')}`);
  if (e.at !== undefined && !(Array.isArray(e.at) && e.at.length === 2 && e.at.every((x) => typeof x === 'number'))) fail('at must be [x, y] in px: the distance from the anchor edge (inward), e.g. at:[24, 24]');
  if (e.size !== undefined) {
    const fontSize = e.type === 'text' || e.type === 'counter' || (typeof e.size === 'number' && ['icon', 'crosshair'].includes(e.type));
    if (fontSize) { if (typeof e.size !== 'number' && !(e.type === 'icon' && SIZE(e.size))) fail(`size must be a number (${e.type === 'text' || e.type === 'counter' ? 'the capital height in px; the frame is box:[w,h]' : 'px'})`); }
    else if (!SIZE(e.size)) fail('size must be [w, h] in px (each may be "fill", "auto" or "50%"), or one number for a square');
  }
  if (e.box !== undefined && !SIZE(e.box)) fail('box must be [w, h] in px (each may be "fill", "auto" or "50%")');
  for (const k of COLOR_KEYS) if (e[k] !== undefined && e[k] !== false && e[k] !== true && !parseColor(e[k], palette)) fail(`${k} "${e[k]}" is not a colour (use "#rrggbb", "#rrggbbaa", "rgba(r,g,b,a)" or a palette token like "$accent" or "$line/0.5")`);
  // Z2: tilt, scale, blur, nine-slice, case, transitions
  if (e.tilt !== undefined) {
    const t = Array.isArray(e.tilt) ? { x: e.tilt[0], y: e.tilt[1] } : e.tilt;
    if (!t || typeof t !== 'object' || ![t.x ?? 0, t.y ?? 0, t.fov ?? 45].every((v) => typeof v === 'number' && Number.isFinite(v)) || Math.abs(t.x ?? 0) > 80 || Math.abs(t.y ?? 0) > 80 || (t.fov ?? 45) < 5 || (t.fov ?? 45) > 120) fail('tilt must be {x, y, fov?} or [x, y] in degrees, each -80 to 80 (y turns the right edge away, x tips the top away; fov 5-120, default 45), e.g. tilt:{y:22, fov:45}');
    for (const k of Object.keys(Array.isArray(e.tilt) ? {} : e.tilt)) if (!['x', 'y', 'fov'].includes(k)) fail(`tilt has no key "${k}" (keys: x, y, fov)`);
  }
  if (e.scale !== undefined && !(typeof e.scale === 'number' || (Array.isArray(e.scale) && e.scale.length === 2 && e.scale.every((v) => typeof v === 'number')))) fail('scale must be a number or [sx, sy] (about the element centre; 1 = unchanged)');
  if (e.case !== undefined && !['upper', 'mixed'].includes(e.case)) fail('case must be "upper" (default: lower case draws as capitals) or "mixed" (lower case letters are drawn)');
  if (e.blur !== undefined && !(typeof e.blur === 'number' && e.blur >= 0 && e.blur <= 200)) fail('blur must be a radius in px, 0-200 (blurs what is behind the panel; give the panel a see-through fill)');
  if (e.slice !== undefined) {
    const s = e.slice;
    if (!s || typeof s !== 'object' || typeof s.image !== 'string' || !s.image) fail('slice must be {image:"<image path or canvas name>", insets:[top, right, bottom, left] source px, mode?:"stretch"|"tile", scale?:1, center?:true}');
    for (const k of Object.keys(s)) if (!['image', 'insets', 'mode', 'scale', 'center'].includes(k)) fail(`slice has no key "${k}" (keys: image, insets, mode, scale, center)`);
    const ins = Array.isArray(s.insets) ? s.insets : [s.insets];
    if (s.insets === undefined || ![1, 2, 4].includes(ins.length) || !ins.every((v) => typeof v === 'number' && v >= 0)) fail('slice.insets must be a number or [top, right, bottom, left] in source px (the border that is kept unstretched), e.g. insets:[24, 24, 24, 24]');
    if (s.mode !== undefined && !['stretch', 'tile'].includes(s.mode)) fail('slice.mode must be "stretch" (default) or "tile"');
  }
  if (e.anim !== undefined) {
    if (!e.anim || typeof e.anim !== 'object' || Array.isArray(e.anim)) fail('anim must be {<property>: [[t, value, ease?], ...]}, e.g. anim:{opacity:[[0,0],[0.3,1,"ease_out"]], at:[[0,[-200,0]],[0.4,[0,0],"spring"]]}');
    for (const [p, keys] of Object.entries(e.anim)) {
      if (!ANIM_PROPS.includes(p)) fail(`anim cannot key "${p}" (properties: ${ANIM_PROPS.join(', ')})`);
      if (!Array.isArray(keys) || !keys.length || !keys.every((k) => Array.isArray(k) && k.length >= 2 && typeof k[0] === 'number' && k[0] >= 0)) fail(`anim.${p} must be a list of keys [t seconds, value, ease?], e.g. [[0, 0], [0.3, 1, "ease_out"]]`);
      for (let i = 0; i < keys.length; i++) {
        if (i && keys[i][0] <= keys[i - 1][0]) fail(`anim.${p} key times must increase (key ${i} is at ${keys[i][0]} s, after ${keys[i - 1][0]} s)`);
        if (keys[i][2] !== undefined && !easing(keys[i][2])) fail(`anim.${p} key ${i}: unknown ease ${JSON.stringify(keys[i][2])} (eases: ${EASINGS.join(', ')})`);
        if (['color', 'fill', 'border'].includes(p) && !parseColor(keys[i][1], palette)) fail(`anim.${p} key ${i}: "${keys[i][1]}" is not a colour`);
      }
    }
  }
  if (e.type === 'text' && typeof e.text !== 'string' && typeof e.text !== 'number') fail('text needs text:"..." (use {path} to show live data, e.g. "{ammo.current}/{ammo.max}")');
  if (e.type === 'icon' && typeof e.icon !== 'string') fail('icon needs icon:"<name>" (art_hud list shows the names)');
  if (e.type === 'path' && typeof e.d !== 'string') fail('path needs d:"M.. L.. Z" (and viewBox:[0,0,24,24])');
  if (e.type === 'line' && !(Array.isArray(e.points) && e.points.length >= 2)) fail('line needs points:[[x,y],[x,y],...] in px relative to its box');
  if (e.type === 'list' && e.items === undefined && e.bind === undefined) fail('list needs items:[{text, state?}] or bind:"<data path of an array>"');
  if (e.type === 'list' && e.items !== undefined && !(Array.isArray(e.items) && e.items.every((i) => i && typeof i === 'object' && typeof i.text === 'string'))) fail('list items must be [{text:"...", state:"normal"|"active"|"done", icon?}]');
  if (e.children !== undefined) {
    if (!['panel', 'group'].includes(e.type)) fail(`only panel and group can hold children (put "${e.id ?? e.type}" next to its siblings instead)`);
    if (!Array.isArray(e.children)) fail('children must be a list of elements');
    e.children.forEach((c, i) => validateElement(c, `${where} child ${i}`, palette));
  }
  return e;
}

/** Validate top-level document keys and every element. Returns the document unchanged. */
export function validateDoc(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('hud must be an object {canvas, safe, theme, data, elements}');
  for (const k of Object.keys(doc)) if (!DOC_KEYS.includes(k)) throw new Error(`unknown HUD key "${k}" (keys: ${DOC_KEYS.join(', ')})`);
  if (doc.canvas !== undefined && !(Array.isArray(doc.canvas) && doc.canvas.length === 2 && doc.canvas.every((v) => Number.isFinite(v) && v >= 64 && v <= 8192))) throw new Error('canvas must be [width, height] in px, 64-8192 (the reference size you design at, e.g. [1920, 1080])');
  if (doc.safe !== undefined && !(Number.isFinite(doc.safe) || (Array.isArray(doc.safe) && doc.safe.length === 2 && doc.safe.every(Number.isFinite)))) throw new Error('safe must be a number or [x, y] px margins on the reference canvas (default [64, 36])');
  if (doc.fit !== undefined && !['height', 'width', 'min'].includes(doc.fit)) throw new Error('fit must be "height" (default), "width" or "min": which screen side the UI scale follows');
  const th = doc.theme;
  if (th !== undefined) {
    if (!th || typeof th !== 'object') throw new Error('theme must be an object {palette, line, cut, glow, panelAlpha, pad, text}');
    for (const k of Object.keys(th)) if (!THEME_KEYS.includes(k)) throw new Error(`unknown theme key "${k}" (theme keys: ${THEME_KEYS.join(', ')})`);
    for (const [k, v] of Object.entries(th.palette || {})) if (!parseColor(v, {})) throw new Error(`theme.palette.${k} "${v}" is not a colour ("#rrggbb" or "#rrggbbaa")`);
  }
  const pal = { ...DEFAULT_THEME.palette, ...(th?.palette || {}) };
  if (doc.elements !== undefined) {
    if (!Array.isArray(doc.elements)) throw new Error('elements must be a list');
    doc.elements.forEach((e, i) => validateElement(e, `elements[${i}]`, pal));
  }
  return doc;
}
