// art_asset options: the archetype menu (spec only; op asset_options in src/archetype/ops.js).
export default {
  action: 'options',
  op: 'asset_options',
  readOnly: true,
  summary: '',
  params: {
    archetype: { type: 'string' },
    detail: { type: 'boolean' },
  },
  help: '', // covered by design's line and the 3d section design
};
