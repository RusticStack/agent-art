# X9 light and surface: handover

Branch wp/X9-light-surface from next/3d 0443df3. Scratch: C:\dev-overflow\claude-tmp\x9 (harness h.mjs, sh.mjs shadow pool, ov.mjs overhang).

## State
- Item 1 (cast shadows) and item 2 (contrast): done, test/x9-light.test.js.
  - Cause found: the round-four "no shadow at 1568x875" was not size. Measured on the tester's own model at 1568x875 and
    1176x656: darker-pixel fraction 0.0649 vs 0.0652 (same shadow). The shadow was faint because the look's own sun (showroom
    az 320) and the presentation key (az 25) each cast a shadow and fill the other's, plus rim, IBL and ambient (shadow / lit
    about 0.7-0.8). A key from near the camera direction also hides its shadow behind the object.
  - Fix: a shadow-casting directional light takes the look's sun direction (reply key_sun; light sun:false = old). env.contrast
    (lightBalance in envpresets.js): fill (ambient 1/c, ibl and rim 1/sqrt c) down, sun up so the lit ground keeps its level,
    softboxes up by sqrt c. Looks default contrast 2.2 (env:{contrast:1} = old render). shadow:{strength, soft} per light,
    env shadow.strength. softbox.strip = bright reflection strips (item 3 groundwork).
  - Measured shadow / lit floor (box on studio set, 160 px): studio 0.635 -> 0.521, hangar 0.557 -> 0.476, dusk 0.694 -> 0.520,
    showroom 0.515 -> 0.411, bay 0.382 -> 0.316; lit floor within 5 %. Key + aligned sun: 0.33 (old two-direction 0.72).

## Next
Items 3-9 (see brief). Defaults changed: looks contrast 2.2; shadow keys move the look's sun.
