// Usage signatures of the architecture parts (E2), merged into registry PART_DOCS: help text, error
// hints and the unknown-option check read them. No imports, so the registry can load it in any order.
/** Usage signatures (registry PART_DOCS: help, error hints, the unknown-option check). Metres in smooth. */
export const ARCH_DOCS = {
  platform: 'shape?:circle|oval|rounded_rect|ring|arc|custom, r?:8, w?,d? (oval / rounded_rect), inner? (ring / arc inner radius), arc?:deg|[from,to], points?:[[x,z,r?],..] (custom), corner_radius?, thickness?:0.6, edge?:lip|kerb|chamfer|round|flat, lip?, kerb_h?, kerb_w?, under?:keel|ribs|pylons|none, depth?, taper?:0.25, ribs? (count), railing?:outer|inner|both, rail_h?, post_every?, infill?, gaps?:[[from,to]] deg, rail_color?, walkable?:true, instanced?, color?, accent?, dark?',
  arc_beam: 'r?:6 + arc?:deg|[from,to] (level ring / arc beam, w?:0.35, h?:0.45) | span + rise? (upright arch, w?, d?), section?:rect|round',
  colonnade: 'path?:[[x,y,z],..] | r + arc?, closed?, curve?:catmull|linear, h?:4, count? | spacing?:3, column_r?:0.22, shaft?:taper|round|square, base?:round|square|none, capital?:flare|square|none, beam?:true, beam_w?, beam_h?, instanced?',
  canopy_roof: 'span?:12 + h?:4 | path:[[x,y,z],..] (y = roof height) | r + arc + h, width?, thickness?:0.2, rise?, camber?, bow?, taper?:0.55, roll?, bank?, end?:round|cut, ribs?, rib_every?:3, rib_h?, supports?:masts|columns|none, side?:center|both|left|right, support_every?:2, panels?:solid|glass, underside?, glass_color?',
  curved_wall: 'path? | r + arc? | length?:8, closed?, curve?, h?:3.5, thickness?:0.3, windows?:[[from,to],..]|true|false, mullion_every?:1.5, mullion_w?:0.08, coping?:true (a 0.12 m cap on top of h: body top_m), glass_color?',
  glass_tower: 'plan?:round|square|rounded_square|oval|custom, w?:8, d?, h?:30, points?, floor_h?:3.6, glass_ratio?:0.72, slab?:0.2, taper?:1, twist? deg, setbacks?:[[at,scale],..], crown?:ring|spire|cornice|none, fins?, fin_depth?, core?:true, glass_color?',
  railing: 'path?:[[x,y,z],..] (default 3 m along x) | r + arc?, closed?, curve?, h?:1.05, post_every?:1.5, infill?:glass|bars|cables|none, gaps?:[[from,to]] deg, instanced?, glass_color?',
  kerb: 'path? (default 3 m along x) | r + arc?, closed?, curve?, w?:0.3, h?:0.15',
  ramp_path: 'path:[[x,y,z],..] | length?:6 + rise?:0.5, curve?, w?:2, thickness?:0.3 (mid-span; thin feet), base?:auto (solid down to the low end where it is under head height)|span, kerbs?, railing?:none|both|left|right, rail_h?, post_every?, infill?, rail_color?, walkable?:true',
  stair_path: 'path:[[x,y,z],..] (first y bottom, last y top) | r + arc + h | h (straight along +z), curve?, w?:1.6, riser?:0.17, tread?:0.3, max_steps?:12, landing?, thickness?:0.2, base?:auto (closed underneath where it is under head height)|waist|solid, threshold?:true (a plate onto the deck above), railing?:both|left|right|none, rail_h?, post_every?, infill?, rail_color?, walkable?:true',
};
