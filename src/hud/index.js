// art_hud: the HUD / UI tool (registry file: schema, description, routing, help text). The engine ops are in
// ops.js (mounted by engine.js), the layout / renderer runtime in runtime/ (dependency-free, shipped in exports).
import { HUD_TOPIC, HUD_DETAIL, HUD_SECTIONS } from './help.js';

export const HUD_ACTION_NAMES = ['set', 'put', 'remove', 'get', 'list', 'check', 'render', 'export', 'guide'];
export const HUD_TEXT = `${HUD_TOPIC}\n${HUD_DETAIL}`;
export { HUD_SECTIONS };

export const HUD_TOOL = {
  name: 'art_hud',
  profile: '2d',
  inDefault: false, // not released in 1.0.1: listed by --profile 2d and all, never by the default profile
  description: 'HUD / UI layouts. art_hud {action:"help"}',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: [...HUD_ACTION_NAMES, 'help'] }, name: { type: 'string' }, section: { type: 'string' },
      elements: { type: 'array' }, element: { type: 'object' }, id: { type: 'string' }, parent: { type: 'string' },
      theme: { type: 'object' }, data: { type: 'object' }, size: { type: ['array', 'string'] }, sizes: { type: 'array' },
      over: { type: 'string' }, bg: { type: 'string' }, debug: { type: 'boolean' }, out: { type: 'string' },
      layer: { type: 'string', description: 'guide: weapon PNG' }, sight: { type: 'array' }, place: { type: 'object' },
      // T2 (U1): the less-used arguments, declared without types (the shortest schema that keeps them; ops check them)
      canvas: {}, safe: {}, fit: {}, icons: {}, replace: {}, before: {}, ids: {}, all: {}, boxes: {}, scale: {}, atlas: {}, runtime: {}, weapon_box: {}, reticle: {},
      model: {}, t: {}, // Z2: guide renders the model itself; render / guide at a time or a list of times
    },
    required: ['action'],
  },
  run: (call, a) => {
    // help: the hud guide (also art_help {topic:"hud"}); docs.js imports this file, so it is loaded on use
    if (a.action === 'help') return import('../docs.js').then(({ helpText }) => ({ text: helpText({ topic: 'hud', section: a.section }) }));
    if (!HUD_ACTION_NAMES.includes(a.action)) throw new Error(`art_hud: ${a.action === undefined ? 'action is required' : `unknown action ${JSON.stringify(a.action)}`} (actions: ${HUD_ACTION_NAMES.join(', ')}, help)`);
    return call(`hud_${a.action}`, a);
  },
};
