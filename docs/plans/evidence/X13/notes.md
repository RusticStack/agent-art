# X13 glass and pools (continues X9 and X12): handover

Branch wp/X13-glass-pools from wp/X12-light-surface-2 c694193. Scratch: C:\dev-overflow\claude-tmp\x13 (g1.mjs glass scene,
p1.mjs cabin with a seat, lamp and pool, m3.mjs chamfer : face : card per look (from X12), sheet.mjs tiles PNGs).

## Done
- Item 1 glass (test/x13-glass.test.js; packages/three/src/glass.js new; sheet glass.png).
  - canopy:true | {tint (default amber #d9a35a), clarity 0..1 (0.75), reflect 0..1 (0.7), frame}: transmission glass whose
    colour and tint distance follow clarity; a new material key reflect:{amount, streak} (glTF extras.glass).
  - Runtime applyGlass (loadAsset runs it; loadAsset {glass:false} skips it; exported from the package index and
    ./glass): env reflection x (1 + 2 reflect), a view-space pair of strip lights reflected as a bright streak
    (streak x reflect), no depth write so emissive screens and holograms behind the glass still draw.
  - Measured (showroom, 320 x 240): seat through the old default canopy 23,30,30 vs open 219,217,215; now 206,173,117
    (amber 207,161,82). Screen behind the glass 55,122,143 (open 20,116,140). Near-white streak pixels on the canopy
    that the open pit lacks: 72 default, 79 amber, 0 with reflect:0. Flat lid panel: seat behind it shows, tinted.
  - Sheet glass.png: top old smoked canopy / new default showroom / hangar; bottom open pit / dusk / bay reflect 1.
- Item 2 emissive pools (test/x13-pools.test.js; packages/three/src/glow.js new; sheet pools.png).
  - createGlowLights(root, {max 6, strength, reach, cluster}): one bounded point light per emissive group (emissive
    triangles clustered by 0.25 m), emissive colour, in front of a panel, range 6 x group size (>= 0.35 m), intensity
    capped. The preview runs it on every model (before holograms swap materials); createInterior({glow:true}) too;
    subpath ./glow. emissive:{glow_light:false} (glTF extras.glow_light) leaves one out.
  - Pool light: now a soft downward cone (aim, cone 110, penumbra 0.85) with falloff 2; castFrom scales it so the
    surface it points at gets min(6 x intensity, 10.5); range at least 2.5 x that distance. falloff:0 = the old even
    fill (point, decay 0). falloff:0..4 also on point and spot lights (decay exponent).
  - Measured (closed cabin, showroom contrast 2.2): wall by a red lamp 140,14,24 vs glow_light:false 11,13,14; far
    corner unchanged. Seat under a default pool 135,101,75 vs unlit 37,39,42 and old pool (falloff 0) 46,44,43; far
    corner 12,13,15 (unlit 12,13,15); hull outside 44,47,51.
  - Known: a cavity floor open to the env still gets IBL fill (no occlusion of the env in the shader besides GTAO).
- Item 3 chamfers (test/x13-chamfer.test.js; packages/three/src/broadbox.js new; sheet chamfer.png).
  - Every look has env softbox.broad 14: applyBroadSoftbox adds a wide, short box (view space: up and back over the
    camera, leaning 0.1 toward the key) to the specular IBL radiance only (max, not sum: no bloom blob over an existing
    softbox), only on dark base colours (none on pale paint), lifted for dark metals to a 0.1 reflectance (x1..6).
    env:{softbox:{broad:0}} = old.
  - Table (chamfer = median of 4 points along the top key-side chamfer / the grey card under the same pixel; before ->
    after; front and top faces unchanged in every row; painted_white top and front identical before / after):
    showroom polymer 0.98 -> 1.50, gunmetal 1.50 -> 1.67, dark_anodised 0.72 -> 1.35; bay 0.30 -> 1.30, 0.20 -> 1.47,
    0.20 -> 1.13; hangar 0.30 -> 1.35, 0.25 -> 1.50, 0.30 -> 1.06; dusk 0.11 -> 1.78, 0.12 -> 2.00, 0.01 -> 1.42.
    Front faces 0.00-0.14 of the card.
  - Partly: the quarter of the bevel farthest from the camera fades (min point 0.59 hangar dark_anodised, 0.68 bay
    dark_anodised, 0.84 hangar polymer); the box width and strength did not change it (saturated). edge_highlight
    streak (taper along blueprint bevels and form ridges) not done.
- Item 4 partly: falloff on spot / pool / point lights (above). Not done: warm key / neutral fill option, measured
  cloth tone sweep.
- Item 5 not done (strip along a ridge chain).

## Defaults changed (old behaviour reachable)
- canopy:true is clear amber glass with a streak (was dark smoked): material:{lib:"tinted_glass"} on the mass = old.
- Emissive parts light what is near them in every three preview: emissive:{glow_light:false} per material = old.
- kind:"pool" is a downward cone with falloff (was an even fill): falloff:0 = old.
- Every look: dark parts' up-facing chamfers catch the broad box: env:{softbox:{broad:0}} = old.

- dark_anodised metal 0.75 -> 0.68 (after the next/3d merge): its lit face under showroom read 7.7 / 255 with the
  looks' contrast 2.2 (x7-leftovers wants >= 8); now 10.8 (showroom, lowest) .. 14.7 (studio). Chamfer after the
  change (median / card, broad 0 -> 14): showroom 1.13 -> 1.58, bay 0.47 -> 1.39, hangar 0.62 -> 1.45, dusk 0.04 ->
  1.93; far point 0.98 .. 1.15; front 0.02 .. 0.09.

## Merge of next/3d (ad04a9f)
`git merge --no-ff next/3d` (f10cba0: X7, X8, X10, X11). Kept both sides in stage.js imports, lookhelp (X11 set floor /
set extras with the X13 pool sentence) and web/preview/page.js; preset copies byte-identical; llms-full regenerated.
Grime report: "grime 0.5 on 0 faces" (INT8 notes) does not reproduce on the merged tip: the traced 2 x 1 x 4 m block
with styled grime + streaks reports grime on 18 faces (20 after a trace and a skin cut) and streaks on 10, for every
style and flat grime. test/x13-wear.test.js pins it; wearaudit.js unchanged.

## Validation (after the merge)
node --test, 18 files, 161 / 161: x13-glass, x13-pools, x13-chamfer, x13-wear, x7-leftovers, x9-*, x12-*,
x11-set-font, int8-x11, x10-replies, rl1-look, preview3-look, quality, tokens, style, llms. vitest packages/three
stage / environment / studio 26 / 26. build:ui, check:ui, check:build ok (preview bundle 834.7 / 972.8 kB raw).
Tool-list cap unchanged (size <= 47131).
