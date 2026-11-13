# X9 light and surface: handover

Branch wp/X9-light-surface from next/3d 0443df3 (next/3d unchanged at the end: no merge needed). Scratch:
C:\dev-overflow\claude-tmp\x9 (harness h.mjs, sh.mjs shadow pool per look, ov.mjs overhang, gr2.mjs grime sheet).

## Done
- Item 1 cast shadows (test/x9-light.test.js).
  - Cause: the round-four "no shadow at 1568x875" is not the view size. On the tester's own model, fit view at 1568x875
    and 1176x656 give the same shadow (darker-pixel fraction 0.0649 vs 0.0652). It was faint because the look's own sun
    (showroom az 320) and the presentation key (az 25) each cast a shadow and fill the other's, plus rim, IBL and ambient
    (shadow / lit about 0.7-0.8). A key close to the camera direction also hides its shadow behind the object.
  - Fix: a shadow-casting directional light takes the look's sun direction (src/preview3/keylight.js, reply key_sun;
    light sun:false = the old two-shadow render). shadow:{strength, soft} per light; env shadow.strength; the key's
    strength goes to the sun too.
  - Measured (box on a studio set, 160 px, shadow / lit floor): one key 0.33 vs the old two directions 0.72; strength 0.5
    gives 0.53; 160 px vs 320 x 180 px the same within 0.1.
- Item 2 contrast: env.contrast (lightBalance in envpresets.js, both copies): ambient x 1/c, IBL and rim x 1/sqrt c,
  softboxes x sqrt c, sun raised so the lit floor keeps its level. Looks default 2.2.
  Shadow / lit floor, contrast 1 -> 2.2: studio 0.635 -> 0.521, hangar 0.557 -> 0.476, dusk 0.694 -> 0.520,
  showroom 0.515 -> 0.411, bay 0.382 -> 0.316; lit floor within 5 %. Sheet: shadow-contrast.png (top contrast 1, bottom 2.2).
  Not done: a warm / cool split preset; a measured sweep for cloth tone and spot falloff.
- Item 3 partly: env softbox.strip (bright reflection strips for glossy bevels). No chamfer-luminance test yet.
- Item 5 grime styles (test/x9-grime.test.js): grime:{amount, style speckle|patchy|streak|cloud, scale, contrast,
  coverage, dir, seed}; layering (grime + scuffs under streaks, texture "grime+streak"); wear_drawn names the style and
  counts layered faces; form wear layers:false = old. Sheet: grime-styles.png (cloud, speckle, patchy, streak).
  Known: the grime tile is capped at 0.5 m on smooth models (512 texels at 1 mm), so patches repeat; on blueprint parts
  speckle dots render smaller than on form masses (texel scale differs; not chased).
- Item 7 look match: medium confidence keeps the key direction (note gives the estimate); lit_area {before, after} and a
  moved key that lowers it is taken back (kept "after (key kept)" or "before").

## Not done
Item 3 measured chamfer streaks, item 4 metal white, item 6 glass, item 8 emissive pools, item 9 light strips; contact
AO under overhangs measured only (underside already dark under showroom / bay; no change made).

## Defaults changed
- Every look (studio, hangar, dusk, showroom, bay) now has contrast 2.2: darker shadow side and cast shadows, lit side
  about the same. env:{contrast:1} renders exactly as before.
- A shadow-casting directional light moves the look's sun to its direction. light sun:false (or env sun azimuth /
  elevation given) renders as before.
- Form wear with grime (or scuffs) and streaks: upright faces now carry both. wear layers:false renders as before.
