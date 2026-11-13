# X5 handover (form surface, defs, facet, mirror, camera from cues, look match, shading, small fixes)

Branch `wp/X5-form-surface-camera` from next/3d e07a02d. Tests: `test/x5-*.test.js`.

## Status per item
1. Wear on form: DONE. Root cause: form faces are mode 0 with UVs tiled for the 1x1 colour texture they were built
   in; wear moved them onto N x N grime / scuff textures without re-tiling, so each grime tile repeated hundreds of
   times per metre and rendered as a flat average. Fix: `retile()` in `src/model/formsurf.js`. Edge wear on form was
   a 0.95-metal near-mirror that renders dark or unchanged: form edges now use a light satin bare metal (`light`
   flag in `src/model/wearform.js`, hull path unchanged). Reply: `wear_drawn` per mass from the finished mesh
   (`src/model/wearaudit.js`, read by the form reply through `WEAR_AUDIT`), and a warning if a wear texture is ever
   tiled at the wrong size again. Tests: `test/x5-form-surface.test.js` (software render pixel stats; failed before).
