// art_asset vary: siblings of a designed model that keep chosen traits (spec only; op asset_vary in
// src/archetype/ops.js). keep / count / replace are extra arguments (help topic 3d section design), not in the schema.
export default {
  action: 'vary',
  op: 'asset_vary',
  summary: '',
  params: {
    name: { type: 'string', description: 'art_model model' },
    seed: { type: 'integer' },
  },
  extra: {
    keep: { type: 'array', items: { type: 'string' } },
    count: { type: 'integer', minimum: 1 },
    replace: { type: 'boolean' },
  },
  required: ['name'],
  help: '', // covered by design's line and the 3d section design
};
