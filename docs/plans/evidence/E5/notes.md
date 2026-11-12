# E5 set dressing: evidence notes (after the review fix round)

Reproduce: `node docs/plans/evidence/E5/run.mjs <fresh AGENT_ART_HOME> families|places|sweep|all`. Replies are in
`replies.txt`, numbers in `results.json`, images in `sheets/`. Place sheets are box-filtered to about 1040 px and
quantised to 6 bits a channel; only `before_noon` and the three `after_*` sheets are kept (the folder is 11.7 MB).

## Places: one `art_asset dress` call, scene against one model

The scene places the ground model; the one model is the same parts with `scene:{intent}`. Critique e8.6 with the E5
fix: what stands inside a placed ground model (beds, trees, the fountain, lights) is read like root parts.

| place | set | scene before -> after | one model before -> after | dress | triangles | draw calls (instanced / merged) |
|---|---|---|---|---|---|---|
| E3 44 m ring plaza | plaza | 87 -> 100 | 86 -> 100 | 6.8 s | 203,560 | 18 / 8 |
| E2 ring plaza | plaza | 59 -> 100 | 59 -> 100 | 3.2 s | 159,118 | 14 / 3 |
| E2 tower terrace | terrace | 60 -> 100 | 60 -> 100 | 4.1 s | 98,328 | 10 / 2 |
| E4 garden (one model of its own) | garden | 71 -> 79 | (same) | 2.7 s | 56,880 | 12 / 1 |
| reviewer plaza | plaza | 64 -> 100 | 69 -> 100 | 7.1 s | 156,288 | 19 / 9 |
| reviewer avenue | avenue | 55 -> 100 | 57 -> 100 | 18 s (loaded machine; 5-7 s alone) | 200,564 | 18 / 8 |

Before the fix the E3 plaza scored 53 as a scene and 86 as one model. The test (`fix 1`) holds the gap to 6 points bare
and 8 dressed: the scene reads its floor from walk markers and the one model from its root parts (the fountain basin
and the bed tops differ by about 50 m2), so the eye cameras stand a little apart and a composition finding can tip.

The critique saturates at 100 on most dressed places; the score is not the owner's bar, the sheets are.

## What the planner does now

- Seating groups, not sprinkling: a row of benches backed by a bed (any shape, read from the bed's plan cells), a tree
  or the floor edge facing the view, or a deliberate ring round the landmark; each with a bin at one end, a light at
  the other, and a planter with real planting behind when nothing else backs it. Open floor is used only when fewer
  than two anchored groups fit (the terrace).
- Light by role: tall lamps on the main walks spaced by their height (staggered across an avenue's long axis), post
  lamps in the seating groups, bollard lights at the ways in, low lights round the landmark, uplights at trees, warm
  lenses and light parts under shelters (families v2).
- Avenue: one walk down the long axis, a bench in every lamp gap on both sides, planters with planting, banners, a
  frontage (kiosk with a shelter and a queue rail) by the main entrance.
- Caps: 160 pieces, 40 a kind, along-rules spaced wider past their maximum; never capped by the clock (same call, same
  place). A 200 m plaza: 24 lamps, about 5.4 s first time (13 pieces designed), 2.8 s again; the score is skipped above
  4,000 m2 and the reply says so.
- A second dress with the same prefix replaces its groups; `remove:true` takes them out; unknown arguments fail with
  did-you-mean; each piece has its own seed.

## Night

`@rusticstack/agent-art-three/lamps`: a warm pool on the floor for every lamp (one instanced draw call, 2 triangles a
lamp) and real point lights for the nearest 2 / 6 / 12 (low / medium / high), re-picked per camera, no shadows. The
preview uses it at night (level 1) and dusk (about 0.4). The night sheets show lit paving and lit figures near lamps.

## Families

Families v2 (decor and utility redesigned, languages change form, warm luminaires, planting sockets, accent trims):
sweep 12 seeds x 4 languages x 5 styles, 240 designs a family, zero failures. Least language distance: bench 0.034,
street_lamp 0.036, utility 0.048, barrier 0.050, wayfinding 0.053, hologram 0.053, pad_kit 0.054, decor 0.060,
kiosk 0.064, path_light 0.066, shelter 0.077.

## Honest findings: still missing

- The places read better at eye level (groups of benches by beds and round the fountain, lamps of several kinds,
  warm pools at night), but a 30-40 m plaza still has more open paving than a designer would leave, and the pieces are
  small against it. They do not yet clear the owner's bar of a designed place.
- "No accent" stays on the E3 plaza and the avenue: the set accent is on the family trims, but its share of the view is
  under the critique's 0.3% floor.
- The lamp nearest an eye camera blooms into a large flare at night and dusk.
- The garden gets few pieces: its scattered sakura crowns leave little free floor (the plan keeps clear of crowns
  because art_model check counts a crown as an overlap).
- Lounge armrests, the thin kiosk wing, the small hologram collar and crate accents are weak spots on the family sheets;
  three families stay under 0.05 language distance (bench, street_lamp, utility).
- Dropped by the owner's priority change: further per-family redesign and language tuning.
