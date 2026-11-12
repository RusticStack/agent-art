# F2 item 4: hedge (rounded) and flower_bed fail sharp_edges. Open, no change kept

- Check: src/asset/critique/checks/sharp_edges.js judges a part by the share of its exposed hard-edge length that turns more than BEVEL_TURN (75 deg) with no bevel strip; limit 30%.
- Measured now (smooth style, class prop, one part each, `art_asset critique`): rounded hedge (path 6 m, h 1.1) 194 sharp edges, 74% of 68 m of hard edge; clipped hedge passes (score 100); flower_bed with kerb 56% (330 edges); flower_bed without kerb 84% (1108 edges, all in the flowers); shrub passes.
- Tried earlier, rounder hedge crown: the rounded hedge still had a sharp share of about 78%.
- Tried earlier, lifting the crown geometry off its base to remove folds: it leaves floats of about 3.5 cm, so `floating` starts to fail instead. Not a fix.
- Tried earlier, tilt and roughness of the crown pieces: the share fell for some hedges but 10 of 18 hedge cases still failed.
- Why tuning does not converge: the share is close to a step function. A part with many soft folds and any fold over 75 deg that is long enough still lands near 100% of the hard-edge length that counts, so smaller changes of the crown move it little.
- The flower_bed is a different cause: the flowers are many small folded pieces (84% without the kerb); the kerb adds 90 deg corners but lowers the share to 56%, which is still over the limit. The part has no option that rounds them.
- Recommended, (a): let the check treat plant parts (`hedge`, `shrub`, `tree`, `flower_bed`, `grass`, `potted_plant`) by their silhouette folds only. A leafy crown never reads as a razor edge at viewing distance, and this changes no geometry and no golden, only src/asset/critique/checks/sharp_edges.js and its test.
- Recommended, (b), later: rebuild the hedge crown and the flower tufts from folds under 60 deg (a section with 12+ sides and rounded end caps) so the rule passes by construction. It is the honest geometry fix but touches the plant builders and every plant golden.
- Do (a) now, (b) with the next pass over the plants.
