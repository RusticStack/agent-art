# E7 Vista: evidence

Driver: `node docs/plans/evidence/E7/run.mjs <fresh AGENT_ART_HOME>` (17 art_model calls through the CLI; replies in
`replies.txt`). Every sheet is the three.js preview (`renderer:"three"`), a row per view (eye shots and aerial from
`shots:["eye","aerial"]`), a column per time of day (`env:["noon","pink_dusk","night"]`).

| Place | Before (no vista) | After (`scene.vista`) |
| --- | --- | --- |
| E2 ring_plaza | `sheets/ring_plaza_before.png` | `sheets/ring_plaza_vista.png` (seed 3) |
| E2 tower_terrace | `sheets/tower_terrace_before.png` | `sheets/tower_terrace_vista.png` (seed 7) |
| E4 garden (help example) | `sheets/garden_before.png` | `sheets/garden_vista.png` (seed 2) |

The acceptance view of the plan row ("a view from a terrace with three depth layers"): `sheets/ring_plaza_terrace_pink_dusk.png`
and `sheets/ring_plaza_terrace_night.png`, from the ring's upper deck looking out: a near platform (about 300 m), the
mid district (towers at 500-800 m), far spires and decks on the horizon (1-1.3 km), the cloud sea with banks on it.

Every vista at tier medium: 44 structures, 22 clouds, 44 traffic lights, 26-30 beacons, about 27k triangles, 9 draws,
reaching about 1.7 km from the place's centre.

## What the sheets show

- Before: the place ends at its rail; beyond it the E6 cloud sea and sky only.
- After, eye level: a skyline of floating decks with under-cones, glass towers with white fins and crowns, canopy decks
  and spires in the place's white / teal language, standing on the horizon behind the rails and between the trees
  (garden). Distance haze turns the far band into pale silhouettes and keeps the near band solid, so the depth reads.
- Pink dusk: windows lit warm at 0.8, accent bands glowing teal; the far towers melt into the bright horizon. Night:
  the city carries the view (lit shafts, teal deck rims, red beacons, traffic lights). Noon: no lights, white
  structures against the blue haze.
- Aerial: the camera looks down, so the skyline is mostly out of frame; the cloud banks on the sea under and around the
  place give the flat cloud sea relief (tower_terrace shows it best).

## What still looks wrong (honest)

- Sparse at some bearings: the mid and far structures gather in five districts, so a view between two districts shows
  one or two structures and open sea. More `skyline.count` fills it (high tier allows 80).
- The decks repeat: five kinds, one silhouette each, scaled and turned. At 300 m two identical platforms side by side
  read as copies.
- Cloud banks on the sea look like soft pillows, and at night like dark blobs: opaque shapes with soft edges, not
  volumes. The tall cumulus near the horizon is seldom in frame from eye level (it sits at 1.2-1.5 km in a few
  directions). Volumetric clouds are X2.
- The near platforms' under-cones are large dark triangles at dusk; they read as "floating", but heavy.
- Eye shots aim at the place (E0 picks the mass centre or the tallest structure), so the vista shows only at their
  edges; free views looking out show it best.

## Frame cost (browser harness, 2026-11-11)

`node packages/three/scripts/browser-tests.mjs --only vistaPerf --perf [--gpu]`: the ~100k-triangle test place, 1280 x 720,
pink_dusk, PostFX with bloom, no AO, median of 30 frames each followed by a 1-pixel read.

| | no vista | low (9 draws, 7.9k tris) | medium (9, 28.5k) | high (9, 55k) |
| --- | --- | --- | --- | --- |
| AMD RX 9070 XT (ANGLE D3D11), Windows 11 | 0.9 ms | 0.9 ms | 0.9 ms | 0.8 ms |
| SwiftShader (software GL, CPU), same machine | 66.3 ms | 67.0 ms | 68.1 ms | 69.6 ms |

The machine was busy with other packages' work during the run; the software numbers carry that noise. No integrated
or mobile GPU was measured.
