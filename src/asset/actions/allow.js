// art_asset allow: the author's word that a part is meant to be as it is (spec only; the op is
// asset_allow in ../ops.js). Kept on the model as critique:{allow:{floating:[..], style:[..]}}.
export default {
  action: 'allow',
  op: 'asset_allow',
  summary: 'allow {name, floating} = parts meant to float',
  params: {
    name: { type: 'string', description: 'art_model model' },
    floating: { type: ['array', 'null'], items: { type: 'string' }, description: 'part names' },
    kinds: { type: ['array', 'null'] }, // style finding kinds (checked by the op; the tool list stays short)
  },
  required: ['name'],
  help: `allow {name, floating:["orb","rune_ring"]|null}: the parts that float on purpose (a hovering orb, rune stones). Kept on the model (critique:{allow}); critique reports them as info "allowed by the author", no penalty. null clears the list.
allow {name, kinds:["accent_missing"]|null}: style finding kinds kept on purpose (critique:{allow:{style}}; kinds: see the style check); info, listed in every reply (allowed.style); null clears. One of floating / kinds per call.`,
};
