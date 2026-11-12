// art_asset design: an archetype -> an editable smooth art_model model (spec only; the op is
// asset_design in src/archetype/ops.js, mounted by ../ops.js). Light: docs.js and mcp.js load it.
// extra: arguments taken and checked like params but kept out of the tool schema (the tool list is
// capped; they are in the 3d help section "design").
export default {
  action: 'design',
  op: 'asset_design',
  summary: 'design {archetype, choices, seed}',
  params: {
    name: { type: 'string', description: 'art_model model' },
    archetype: { type: 'string' },
    choices: { type: 'object' },
    seed: { type: 'integer' },
  },
  extra: {
    strict: { type: 'boolean' },
    palette: { type: ['object', 'string'] },
    style: { enum: ['pixel', 'smooth'] },
    replace: { type: 'boolean' },
    project: { type: 'string' },
    preview: { type: 'boolean' },
  },
  required: ['name', 'archetype'],
  help: 'options / design / vary: models from archetypes (art_help {topic:"3d", section:"design"}).',
};
