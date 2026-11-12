# T2: hulls, layered parts, tracing, effects, figures: open limits (branch wp/T2-hulls-fx-gaps)

## Handover (running; newest first)

### A. Hull skin (done)
| Limit | State | Op / option | File | Test |
|---|---|---|---|---|
| H6 | fixed | a layer cut / plate partly off the skin or over two masses is clipped to the skin, one closed piece per mass (no bevel / steps / slats / glazing on a clipped piece; edge stepped at the layer step); `clip:false` = old sheets | src/model/skinclip.js, skindetail.js | test/t2-hull.test.js |
| H7 | fixed | glazing panes get a transparent glass material group (`layers.glass_opacity`, default 0.35) | buildhull.js | t2-hull |
| H9 | fixed | `shade:"flat"|"smooth"` (+ `crease`) on a hull layer path sets its faces | skindetail.js `shadeFaces` | t2-hull |
| D8 | fixed | sculpt notes / `mesh.lumpiness`: facet plane vs field gradient, best match over a grid in the facet (clean 80-triangle sphere 1.3 deg, lumpy 5120-triangle sphere 13.6 deg; the old bend measure ranks them the other way) | src/model/skinrelax.js | t2-hull |
| H3 | partly | `relax:0..20` on sculpt / build_hull: tangential smoothing pulled back onto the field, feature corners fixed; lowers lumpiness about 15-20 % on a blended test skin (2.75 -> 2.29 deg); default off (no output change) | skinrelax.js, sculpt.js | t2-hull |
| H8 | fixed | `op:"groove"` paths in build_layers: plate cutters (stroked line or ring, 2 x sink thick, V chamfer or `profile:"u"`) on the faces of earlier add paths under them | blueprint.js `grooveCutters` | test/t2-layers.test.js |
| L8 | fixed (opt-in) | placed path `tilt:true`: a plane fitted to the host face under the outline; the part is a 3D plate on it (drawing exact in the view) | bpshape.js `facePlane`, blueprint.js `tiltedPlate` | t2-layers |
| C11 | fixed | open grooves with 2 points validate (no area / self-crossing checks skipped for open lines) | blueprint.js validate | t2-layers |
