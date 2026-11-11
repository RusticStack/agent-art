# E7 Vista: evidence

Driver: `node docs/plans/evidence/E7/run.mjs <fresh AGENT_ART_HOME>` (21 art_model calls through the CLI; replies in
`replies.txt`). Every sheet is the three.js preview (`renderer:"three"`), a row per view, a column per time of day
(`env:["noon","pink_dusk","night"]`). The sheets in `sheets/` are from the review-fix round.

| Place | Before (no vista) | After (`scene.vista`) |
| --- | --- | --- |
| E2 ring_plaza | `sheets/ring_plaza_before.png` | `sheets/ring_plaza_vista.png` (seed 3) |
| E2 tower_terrace | `sheets/tower_terrace_before.png` | `sheets/tower_terrace_vista.png` (seed 7) |
| E4 garden (help example) | `sheets/garden_before.png` | `sheets/garden_vista.png` (seed 2) |

The "after" sheets have one more row than the "before": with a vista and `env`, the place preview adds a `vista` shot
from the deck edge at eye height toward the densest part of the skyline, and the reply says how many structures each
view has in frame (the aerial looks down and has 0-1; the reply says so).

The review's views: `sheets/ring_plaza_compass_noon.png`, `_pink_dusk.png`, `_night.png`: six compass directions outward
from the ring's deck edge at eye height, down over the stair rail, and 40 m up. The plan row's acceptance view ("a view
from a terrace with three depth layers"): `sheets/ring_plaza_terrace_pink_dusk.png` and `_night.png`.

Every vista at tier medium: 44 structures, 22 cloud banks and cumulus, 44 traffic streaks, 35-39 beacons, about 36k
triangles, 8 draws, reaching about 1.8 km from the place's centre.

## Why real geometry, not impostors

The plan row says "impostors and low LODs". The package draws real instanced low-poly geometry: one instanced mesh per
structure kind is one draw call, as an impostor atlas would be; geometry keeps parallax and lighting right from every
camera (the showcase's free camera), needs no baked textures to keep in step with the project colours and the time of
day, and lights windows per floor at night. Impostors only pay off at thousands of structures, which no tier draws.

## What the sheets show (after the review fixes)

- Every compass direction has a skyline (at least 3 structures per 45-degree sector on tier medium): decks with towers,
  canopy decks and spires in the place's white / teal language, some floating well above eye height, most round the
  horizon, a few low over the sea. Each structure has its own proportions; near neighbours never share a kind.
- Keels are short faceted cones in a lighter secondary colour with a teal ring; accents are inset under the deck lip.
- Cloud banks sit sunk in the cloud sea with their base melting into it: no pillows, no contact line. Tall cumulus
  stand beyond the skyline on the horizon and are in eye-level frames. At night the clouds are lifted toward the sky
  colour with moonlit rims (no dark blobs).
- Traffic reads as short white / red / cyan streaks along the lanes at dusk and night.
- Night reads best: lit shafts, teal rims, red beacons, streaks. Pink dusk: warm windows, far towers melting into the
  horizon. Noon: white structures in blue haze.

## What still looks wrong (honest)

- The cloud sea has less relief than before: the banks moved further out and deeper into the sea to remove the
  pillows, so from eye level they are mostly a soft brightening of the sea, not distinct banks.
- Cumulus up close read as clustered puffs (many round lobes), not one sculpted cloud.
- At dusk every glass shaft glows the same warm colour, which can look like a row of candles.
- Most structures still sit within a few degrees of the horizon from eye level: at 300-1300 m a deck 40 m up is only
  2-8 degrees above it. The 40 m up view and the higher decks give layers, the eye shots less so.
- Traffic lanes are circles; a streak can pass through a tower.
- Five kinds remain; proportions vary per instance, but a long look still shows the same deck outline.

## Frame cost (browser harness, 2026-11-11)

`node packages/three/scripts/browser-tests.mjs --only vistaPerf --perf [--gpu]`: the ~100k-triangle test place, 1280 x 720,
pink_dusk, PostFX with bloom, no AO, median of 30 frames each followed by a 1-pixel read. Windows 11, the machine busy
with other packages' suites during this run.

| | no vista | low (7 draws, 8.9k tris) | medium (8, 37.4k) | high (8, 87.1k) |
| --- | --- | --- | --- | --- |
| AMD RX 9070 XT (ANGLE D3D11) | 2.5 ms | 2.3 ms | 2.2 ms | 2.4 ms |
| SwiftShader (software GL, CPU) | 98.3 ms | 97.8 ms | 93.3 ms | 103.8 ms |

Every tier is within the run-to-run noise of no vista. The first round's quieter run: GPU 0.9 ms for all, SwiftShader
66.3 / 67.0 / 68.1 / 69.6 ms. No integrated or mobile GPU was measured.

## Depth fighting

`--only vistaDepth`: a 9-degree camera (near 0.1 m, far 2500 m) on a tower 996 m away, two frames 3 cm apart. Only edge
lines change (sub-pixel steps), no patches (pixels changed with all four neighbours changed: under 0.05 % of the
structure's pixels), at pink dusk and night.
