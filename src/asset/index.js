// art_asset: the high-level 3D tool (plan docs/plans/3d-fidelity.md, decision D5). art_model stays
// the low-level tool; this one carries the build loop (critique now; archetypes, detail passes,
// reference images, texture sets and inspect views later).
//
// Layout (so parallel packages never edit src/mcp.js or src/docs.js):
//   index.js          this registry: tool schema + description + routing, help topic "asset"
//   actions/<a>.js    one action: {action, op, readOnly?, summary, params, extra?, required?, help}
//                     (extra: arguments checked like params but kept out of the tool schema, for the
//                     tool-list cap; a summary may be '' when another action's summary names it)
//                     (light: no heavy imports, docs.js and mcp.js load it)
//   ops.js            the engine ops (asset_<action>), mounted into MODEL_OPS by modelops.js
//   critique/         the critique framework and its checks (critique/checks/index.js)
//
// Adding an action: write actions/<a>.js, add it to ACTIONS below (one line), add its op to
// ops.js. Reserved action names (later packages): archetype, detail, reference, texture_set, inspect.
import { READ_ONLY } from '../activity.js';
import critique from './actions/critique.js';
import allow from './actions/allow.js';
import design from './actions/design.js';
import options from './actions/options.js';
import vary from './actions/vary.js';

export const ACTIONS = [
  critique,
  allow,
  options,
  design,
  vary,
];
export const RESERVED = ['detail', 'reference', 'texture_set', 'inspect'];

for (const a of ACTIONS) if (a.readOnly) READ_ONLY.add(a.op);

const ACTION_NAMES = ACTIONS.map((a) => a.action);

/**
 * Tool schema: the action discriminator plus every action's typed parameters. MCP clients (and the
 * Anthropic API) reject oneOf / anyOf at the top level of a tool schema, so the per-action schemas
 * are enforced by validate() below: an argument of another action fails with the valid list.
 */
function inputSchema() {
  const properties = { action: { type: 'string', enum: ACTION_NAMES } };
  for (const a of ACTIONS) for (const [k, p] of Object.entries(a.params)) {
    if (properties[k] && JSON.stringify(properties[k]) !== JSON.stringify(p)) throw new Error(`art_asset: actions disagree on the schema of "${k}" (${a.action})`);
    properties[k] = p;
  }
  return { type: 'object', properties, required: ['action'] };
}

const typeOk = (p, v) => {
  if (p.enum) return p.enum.includes(v);
  const types = [].concat(p.type || []);
  return !types.length || types.some((t) => (t === 'integer' ? Number.isInteger(v) : t === 'array' ? Array.isArray(v) : t === 'object' ? v && typeof v === 'object' && !Array.isArray(v) : t === 'null' ? v === null : typeof v === t));
};
const describe = (p) => (p.enum ? p.enum.map((e) => JSON.stringify(e)).join('|') : [].concat(p.type).join('|'));

/** Validate arguments against the action's schema; returns the action spec. */
export function validate(a = {}) {
  const spec = ACTIONS.find((x) => x.action === a.action);
  if (!spec) {
    const soon = RESERVED.includes(a.action) ? ` ("${a.action}" is planned, not available yet)` : '';
    const hint = a.action === 'archetype' ? '; to build a model from an archetype: {action:"design", name, archetype, choices} (options lists the archetypes)' : '';
    throw new Error(`art_asset: ${a.action === undefined ? 'action is required' : `unknown action ${JSON.stringify(a.action)}`}${soon}${hint} (actions: ${ACTION_NAMES.join(', ')})`);
  }
  const takes = [...Object.keys(spec.params), ...Object.keys(spec.extra || {})];
  for (const [k, v] of Object.entries(a)) {
    if (k === 'action' || v === undefined) continue;
    const p = spec.params[k] ?? spec.extra?.[k];
    if (!p) throw new Error(`art_asset ${spec.action}: unknown argument "${k}" (${spec.action} takes: ${takes.join(', ')}${spec.extra ? `; ${Object.keys(spec.extra).join(', ')} are explained in art_help {topic:"3d", section:"design"}` : ''})`);
    if (!typeOk(p, v)) throw new Error(`art_asset ${spec.action}: ${k} must be ${describe(p)}${p.description ? ` (${p.description})` : ''}`);
    if (p.items && Array.isArray(v) && v.some((x) => !typeOk(p.items, x))) throw new Error(`art_asset ${spec.action}: ${k} must be an array of ${describe(p.items)}`);
    if (p.minimum !== undefined && v < p.minimum) throw new Error(`art_asset ${spec.action}: ${k} must be >= ${p.minimum}`);
  }
  for (const k of spec.required || []) if (a[k] === undefined) throw new Error(`art_asset ${spec.action} needs ${k} (${spec.action} takes: ${takes.join(', ')})`);
  return spec;
}

export const ASSET_TOOL = {
  name: 'art_asset',
  // (the loop, fix kinds and options are in the help topic: the tool list stays short)
  description: `On art_model models: ${ACTIONS.map((a) => a.summary).filter(Boolean).join('; ')}. art_help {topic:"asset"}.`,
  inputSchema: inputSchema(),
  // (synchronous like the other actions; only design preview:true goes async, for its image)
  run: (call, a) => {
    const spec = validate(a);
    const { action, ...rest } = a;
    const r = call(spec.op, rest);
    if (!a.preview || spec.action !== 'design') return r;
    // design preview:true: the reply carries an image (the three.js view the op names: a 3/4 view, plus a
    // first-person view from behind the grip for a weapon)
    return (async () => {
      const { preview_views: views, ...reply } = await r;
      const v = await call('model_preview', { name: a.name, renderer: 'three', views, size: 360 });
      return { ...reply, image: v.image, views: v.views };
    })();
  },
};

/** Help topic "asset" (art_help {topic:"asset"}). */
// (an action's help may be '' when another action's line covers it: the archetype trio shares one line)
// (the planned actions are named by validate() when an agent asks for one)
export const ASSET_TOPIC = `ASSET (art_asset): the high-level 3D workflow on art_model models.
Actions: ${ACTION_NAMES.join(', ')}.
${ACTIONS.map((a) => a.help).filter(Boolean).join('\n')}`;
