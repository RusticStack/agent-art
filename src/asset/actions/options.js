// art_asset options: the archetype menu (spec only; op asset_options in src/archetype/ops.js).
export default {
  action: 'options',
  op: 'asset_options',
  readOnly: true,
  summary: '',
  params: {
    archetype: { type: 'string' },
  },
  // detail:true is checked like a param but kept out of the tool schema (the tool list is capped; it is in the 3d help section "design")
  extra: {
    detail: { type: 'boolean' },
  },
  help: '', // covered by design's line and the 3d section design
};
