## Placement recipe for the map

Counts are per square metre of ground. "x1.5 near" means the count rises toward 1.5 times the base
within 4 m of a trunk foot, a log or a rock (linear, full at the object). Scale is a uniform scale
range; turn is free about +Y unless stated. Sink is metres below the terrain height at the origin.
Tint: the game may multiply base colour by a random grey from the range given (no hue shift).
The scene proof (`scene.ts`) uses exactly these numbers for the deep-forest spot and the trunk foot.

### Everywhere on the forest floor (the base layer)

- Terrain material: rust litter (`litter_rust` proposal) or `forest_floor`; no square metre is left bare.
- Relief: the terrain carries rolling ground (0.2 m over 7 m, smooth: no faceting finer than 1 m, smooth normals) plus `dirt_mound` pieces:
  one hummock or mound per 60 m², a bank along slope breaks; sink 0.05 to 0.1 m.
  Height recipe for the terrain itself (the map may apply it instead of the pieces): add a mound of
  1 to 1.3 m over a radius of 5 to 6.5 m round every giant (the skirt's profile: 1.3 m at
  2.5 m from the axis, half at 4 m, gone at the skirt's radius), hummocks 0.3 to 0.5 m high, 1.5 to
  2.5 m across, every 8 to 12 m, and root ridges 0.1 to 0.25 m high and 0.3 to 0.5 m wide along the
  `surface_root` lines.

### Deep forest

| piece | per m² | near | scale | sink | notes |
|---|---|---|---|---|---|
| `litter_patch_s` | 0.2 | x3 | 0.85-1.2 | 0.012 | none within 3.2 m of a trunk axis (the skirt is there) |
| `litter_patch_m` | 0.12 | x3 | 0.85-1.2 | 0.015 | |
| `litter_patch_l` | 0.05 | x2.5 | 0.9-1.15 | 0.02 | |
| `leaf_scatter` leaves and cluster | 1.2 | x2 | 0.8-1.3 | 0 | half as many on trails |
| `leaf_scatter` needles | 0.8 | x2 | 0.8-1.3 | 0 | |
| `twig_scatter` | 0.2 | x2.5 | 0.8-1.3 | 0.004 | |
| `branch_piece` | 0.025 | x3 | 0.9-1.2 | 0.01 | long ones lie across slopes |
| `bark_slab` | 0.05 | x4 | 0.9-1.2 | 0.004 | mostly within 6 m of a giant |
| `cone` | 0.12 | x2 | 0.9-1.1 | 0 | |
| `stone_scatter` | 0.02 | x1 | 0.8-1.2 | 0.01 | more on banks and gully edges |
| `dead_stem` | 0.04 | x2 | 0.8-1.2 | 0 | |
| `grass_tuft` short, medium, dry | 0.04 | x1 | 0.8-1.2 | 0 | only in light gaps |
| `mushroom` single, group | 0.01 | x5 | 0.9-1.3 | 0 | at log ends and trunk feet |
| `sword_fern` | drifts | | 0.85-1.15 | 0 | one drift per 80 m²: 7 to 20 ferns within 1.5 to 3.5 m of the drift centre, ages mixed (young 25 %, grown 50 %, old 25 %), gaps of 4 to 10 m between drifts, none within 1.2 m of a trail centre |
| `sapling` | 0.015 | | 0.8-1.2 | 0 | young and tall in light gaps, seedlings near logs |

### Trunk foot (every giant)

- `trunk_skirt` one per giant, centred on the trunk axis, turn free, sink 0.05 m; v1 for trunks of radius 1.6 to 2.2 m (scale 0.7 to 0.8), v2 for 2.2 to 2.8 m (scale 1), v3 for 2.8 to 3 m (scale 1.05). The skirt fits a trunk radius of 2.75 m at the soil (the N3 giant); scale it by trunk radius / 2.75.
- `surface_root` three per giant: start 2.4 m from the axis (scaled with the trunk), pointing out along the gaps between buttress flanges, lengths mixed.
- `moss_cushion` four per giant at 5.5 to 6.5 m, `ivy_runner` climb one or two per giant on the shaded side, origin on the bark.
- In each of four bays between the flanges (3.3 to 5.5 m from the axis): a `sword_fern` drift of 4 to 7, one `litter_patch_l` at 3.6 m and one `litter_patch_m` at 4.6 m, a `bark_slab` at 3.2 m; a `branch_piece` mid or long in every second bay.
- Scattered litter patches keep off 3.2 m from the axis (the skirt carries its own litter).

### Fallen log

- `drift_wedge` log: two a side at a quarter and three quarters of its length, 0.8 m off its axis, the high side against the log; `moss_cushion` cushion_l at each end; `mushroom` group or brackets on the shaded side.

### Rock

- `moss_collar` rock round its foot (scale to the rock: 0.8 m is the collar's long radius), one `drift_wedge` rock on the uphill side.

### Glade edge

- Litter patches at half the deep-forest counts, `grass_tuft` 0.3 (short and medium), `sapling` 0.02, `sword_fern` drifts of 5 to 10 along the edge (the edge line, not the open middle), `clover_carpet` 0.05.

### Trail side

- On the trail band (1.6 m): no patches, leaves at a quarter, needles at half, `earth_patch` one per 3 m of trail along its line (turned along it), sink 0.02.
- 0.8 to 2 m from the centre: litter patches at 1.5 times (the drift kicked aside), `twig_scatter` at twice, ferns none.

### Stream bank

- `sedge_clump` 0.4, `clover_carpet` 0.15, `moss_cushion` sheet_m and sheet_l 0.1 on the bank's top, `stone_scatter` 0.2 in the last metre, `earth_patch` where the bank is steep, `mud_rim` at puddles (scale so its centre line sits on the water's edge: small = 1.0 x 0.65 m, large = 1.6 x 1.05 m).

### Under a deck

- Darker and drier: litter patches at the base count, `leaf_scatter` x2, `bark_slab` and `twig_scatter` x2 (things that fell from the deck), no grass, ferns only at the deck's edge line, `stone_scatter` none.

### What blends with what

- Litter patches overlap each other freely (their edges run out to nothing); put them over terrain of the same rust material.
- Leaves and needles go on top of everything flat, including patches and skirts.
- Moss pieces sit on patches and against roots and rocks, never on trails.
- Ferns stand in drifts on top of litter patches; their dead fronds lie on the litter.

### Light and occlusion the game must give

- Every piece carries its own contact darkening: solid pieces in ORM occlusion and base colour (baked over a ground plane), one-sheet plants (grass, ferns, clover, saplings, ivy, dead stems, single leaves) as a dark ramp in the base colour over their lowest few centimetres. Under the pieces, the ground needs either a screen-space ambient occlusion pass (preferred: it also darkens trunk feet and fern undersides) or a dark ground decal (radius 1.1 times the piece's footprint, 40 % darker at the centre, soft edge).
- A low warm key (elevation 20 to 35 degrees) with shadows on every piece; the shadow map must resolve 3 cm at the camera to keep twigs and leaves from floating.
