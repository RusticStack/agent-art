// art_asset dress (E5): dress a place with a named set of set-dressing pieces in one scene edit (spec only; the op
// is asset_dress in src/scene/dressops.js, mounted by ../ops.js). Light: docs.js and mcp.js load it.
export default {
  action: 'dress',
  op: 'asset_dress',
  summary: 'dress {set}',
  params: {
    name: { type: 'string', description: 'art_model model' },
    set: { type: 'string' },
    seed: { type: 'integer' },
  },
  extra: {
    language: { type: 'string' },
    prefix: { type: 'string' },
    project: { type: 'string' },
    replace: { type: 'boolean' },
  },
  required: ['name'],
  help: 'dress {name, set:"plaza"|"street"|"avenue"|"market"|"terrace"|"landing"|"garden"}: lamps, benches, bins, signs, kiosks and more placed on a scene in one edit (art_help {topic:"3d", section:"dressing"}).',
};
