# Z2 HUD limits (U2 to U6): handover and evidence

Branch `wp/Z2-limits-figures-hud`. Tests: `test/z2-hud.test.js` (8 tests). Existing `test/hud.test.js` stays green unchanged.

## State per entry

| # | State | Test | Measured |
|---|---|---|---|
| U6 | fixed | "U6: the first-person guide renders the weapon model itself (no hand-made transparent layer)" | neutral box model, 960x540: weapon area 7.1%, reticle zone covered 0%, HUD element under it 55.4% covered (reported); same bytes on a second run. three.js path (smoke, 1280x720): 5.2 s including the headless render; software path 0.7 to 2.3 s |
| U4 | fixed | "U4: perspective tilt ...", "U4: blur-behind ...", "U4: nine-slice ..." | tilt y 30, fov 45: far / near edge ratio 0.858; tilt y 35 on a 400 px panel: screen span 192 to 535 px (flat 200 to 600). blur 16 px: stripe contrast under the panel 220 -> under 30, pixels outside byte-identical. nine-slice 32 px source to 120x60: 8 px corners and the cut corner kept, middle stretched or tiled |
| U2 | fixed | "U2: transitions: keyed properties with easing curves, render at time t, frames, strip, exported timeline" | 16 keyable properties, 10 eases; spring peak between 1.05 and 1.5; 3 frames + strip of 1920x360; export timeline with 30 per second samples (25 samples for 0.8 s); same bytes on a second run |
| U3 | fixed for Latin; other scripts stay uncovered and are named | "U3: lower case, Latin-1 lower-case accents and symbols; existing glyphs unchanged; uncovered glyphs are named" | 26 lower-case letters + ø æ ı ȷ, 3 more accents (ring, caron, macron), 40 symbols; the stroke data of every earlier glyph has the same digest as before |
| U5 | partly: JPEG baseline + progressive and lossless WebP read; lossy WebP refused with the fix | "U5: screenshots may be JPEG (baseline and progressive) or lossless WebP; lossy WebP names the fix" | lossless WebP bit-exact against a reference decoder on 5 files (up to 960x540, 49 ms; with alpha, palette, colour cache, all transforms); progressive JPEG equals its baseline twin within 1 level (4:4:4: max 3 against the reference decoder; 4:2:0: max 64 at chroma edges, the same as the existing baseline path, which upsamples chroma by nearest sample); 960x540 progressive in 82 ms |

## Call shapes

- `art_hud guide {model:"<model name>" | {name, view?, fov?, renderer?, ...preview options}, name?, size?, place?, over?, t?}`. Reply adds `weapon:{model, renderer, render_px, mask, ms}`.
- Element (any type): `tilt:{x, y, fov?:45}` or `[x, y]`; `scale: n | [sx, sy]`; `case:"mixed"|"upper"`; `anim:{<prop>:[[t, value, ease?], ...]}`.
- Panel: `blur:<px>`; `slice:{image, insets:n | [t, r, b, l], mode?:"stretch"|"tile", scale?:1, center?:true}`.
- Theme: `theme:{text:{case:"mixed"}}`.
- `art_hud render {name, t:<seconds> | [t, ...]}`: one frame per time plus `<name>_<w>x<h>_strip.png`.
- `art_hud export`: `<name>.hud.json` gains `timeline:{duration, tracks, easings, replay, samples:{fps:30, frames, values}}`.
- Runtime: `drawHud(ctx, layout, {data, time, loop?})`, `applyTime(layout, t)`, `timelineOf`, `trackValue`, `easing`, `tiltProjection`.
- Image inputs (`over`, `layer`, portrait `image`, `slice.image`): PNG, JPEG, lossless WebP, read by signature.

## Defaults

No default changed. Lower case still draws as capitals unless `case:"mixed"` is set (theme or element); a render with lower-case text and no case setting adds a one-line `hint`. A rotated portrait image is now drawn rotated (it was drawn unrotated before).

## Files in this folder

- `backdrop.jpg`: made-up scene (progressive JPEG) used as the screenshot input.
- `slice-source.png`: the 96 px notched frame, drawn with `art_hud render`, used as the nine-slice source.
- `hud-smoke.png`: 1280x720, the layout at t = 0.6 s over the JPEG: two tilted nine-slice panels with blur-behind, one tilted vector panel with cut corners, mixed-case text, arrows and signs.
- `hud-transition-strip.png`: the same layout at t = 0.1, 0.25, 0.6 s (panels slide in and fade, the counter panel scales with an overshoot).
- `guide-model.png`: the composition guide with a made-up smooth-style model rendered by the guide itself (three.js preview, transparent background), HUD at t = 0.6 s.

## What the smoke shows, honestly

Reads as a designed HUD: thin bright frames, translucent blurred panels, perspective on both side panels, legible mixed-case text at 11 to 15 px capital height. Short of the owner's reference look:

- The font is one angular stroke face. The reference uses a clean geometric sans with true curves and several weights and widths; the single-storey "a" reads close to "o" at small sizes.
- Panels have no inner structure of their own: no header strips with icons, tab rows, progress rings, hatch fills or small technical marks. They can be built from elements, but there are no presets.
- No radar / minimap, no objective markers in the world, no weapon silhouette icon element.
- Blur-behind is a plain blur: no tint gradient, no noise, no inner glow line, no chromatic edge.
- Tilt is a single flat plane per element: no curved (cylindrical) HUD, no depth offset between layers of one panel.
- The weapon in the guide is the plain model render: no hands or arms, no depth of field, no muzzle or motion; the guide's zone boxes for tilted elements are the flat boxes.
- Lossy WebP screenshots still need converting.

## Not done / for the integrator

- Tool list grows by 18 characters (`model`, `t` declared in the art_hud schema): the cap in `test/quality.test.js` must go up by 18.
- `llms-full.txt` must be regenerated (`npm run docs:llms`): the hud help text changed.
- Lossy WebP (VP8) decoder: not written. The error says: save as PNG, JPEG or lossless WebP.
