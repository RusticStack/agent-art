// Usage signatures of the ground and water parts (E3), merged into registry PART_DOCS: help text, error
// hints and the unknown-option check read them. No imports, so the registry can load it in any order.
/** The outline every ground part shares with a platform (metres in smooth). */
const OUT = 'shape?:circle|oval|rounded_rect|ring|arc|custom, r?, w?, d?, inner?, arc?:deg|[from,to], points?:[[x,z,r?],..], corner_radius?, segments?';
/** Usage signatures (registry PART_DOCS: help, error hints, the unknown-option check). Metres in smooth. */
export const GROUND_DOCS = {
  paving: `${OUT} (the outline of a platform; r alone = a circle, default rounded_rect 8 x 5) | path:[[x,y,z],..] + w?:2.4 (a strip), curve?, pattern?:fan|grid|runs|herringbone|rings|radial|rungs|none, pitch?:1.2, joint?:0.03, angle?:0 deg, border?:0.3, inset?:0.25, bands?:[[from,width],..], accent_line?:true, slab?:true (a thin plate; false = strips only), slab_t?:0.02 (0.12 on a path), tint?:0.05 (second tone of the plate), fine?:0.3 (the fine pattern: setts of this size, true / a length / false; default on from 60 m2, smooth style), walkable?, color?, color2?, band?, line?, accent?`,
  deck: `${OUT} | path:[[x,y,z],..] + w?:2.2 (a strip, a bridge), curve?, dir?:0 deg|follow (outline) | across|along (path), plank_w?:0.18, gap?:0.012, board_len?:3.6 (0 = whole length), border?:0.2, inset?:0.1, plank_h?:0.04, slab?:false (true on a path: a bridge deck), slab_t?:0.012 (0.25 on a path), walkable?, color?, color2?, dark?`,
  planter_bed: `${OUT} (default rounded_rect 3 x 1.2) | path:[[x,y,z],..] + w?:1.2, curve?, h?:0.45 (0.55 with bench), kerb_w?:0.2, soil_drop?:0.07, bench?, bench_w?:0.42, seat_h?, collider?:true, bevel?, color?, seat_color?, soil_color?`,
  pool: `${OUT} (default rounded_rect 5 x 3), depth?:0.4, freeboard?:0.1, rim_w?:0.28, floor_t?:0.12, sunk?, rim_h?:0.05 (sunk), collider?:true, bevel?, color?, band?, water_color?, water_opacity?:0.78`,
  channel: 'path:[[x,y,z],..] | r + arc | length?:8 (straight along x), curve?, w?:0.8 (water width), depth?:0.4, freeboard?:0.1, rim_w?:0.2, floor_t?:0.12, sunk?, rim_h?, collider?, segments?, bevel?, color?, band?, water_color?, water_opacity?',
  fountain: 'r?:2.5 (basin outer radius), tiers?:2, h?, jets?:5, jet_h?, depth?:0.4, freeboard?:0.1, rim_w?:0.28, floor_t?:0.12, sunk?, rim_h?, collider?, segments?, bevel?, color?, band?, water_color?, water_opacity?:0.78',
};
