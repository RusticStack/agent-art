# Q1: baseline quick fixes, before and after

Branch `wp/Q1-quick-fixes` (from `next/3d` 26dc4ef). Tests: `test/q1.test.js` (13 tests: 12 fail on `next/3d` and pass here,
run by copying the test next to a `git archive` of `next/3d`; the 13th, "a clean model has no warning", is a guard that passes on both). The reply text below is real output: `evidence.mjs` ran the same calls against `next/3d`
(before) and this branch (after); the scratch files are under `C:\dev-overflow\claude-tmp\Q1\`.

## 1. Sockets under the exact requested name

Design (follow-up: exact is the default wherever no golden constrains it). Rig sockets and socket markers are
`socket_<name>` in every older pixel export, and the pixel goldens (`damage-golden-0.8.json`: door_rig has
`sockets:{handle}`) hash that name, plus consumers read it (`art_fp` and renders through the rig's internal
`socket_<name>` keys, anchors, damage exports). So:

- `style:"smooth"` (every export profile, `three` included, skinned models, static bakes, socket markers): the node is
  named exactly `muzzle`. `export {socket_prefix:true}` gives `socket_muzzle` back.
- pixel style: the prefix stays the default (goldens). The exact name is one option away: `export {socket_prefix:false}`
  (every socket), or `exact:true` on one socket / `data:{socket, exact:true}` on a marker. The export reply's
  `socket_note` leads with that option.
- an exact name that equals a part (or, skinned, a bone) is refused with the fix (rename, or `socket_prefix:true`).
- every consumer resolves a socket by either form: `socketMode()` / `socketNode()` in `src/modelrig.js` for exports;
  `extras.socket` (the key) on every socket node for readers of a file; `findSocket(root, name)` / `listSockets(root)`
  (new, `packages/three`: `"muzzle"` or `"socket_muzzle"`, whichever the file uses); the web viewer (by `extras.socket`);
  bench3d (`glbread` reads `extras.socket`, `resolveNames` strips `socket_`); `art_fp` (reads the rig keys, `muzzle`);
  `fx_preview over.anchor` takes `muzzle` or `socket_muzzle`; `weapon3d` grips take key or name. The renders'
  anchors (`meta.anchors`) and `model_info` keep the internal `socket_<name>`.
- damage exports (`<name>_<state>_rig`) keep their own `<prefix>_socket_<name>` nodes (the damage golden).
- one test per consumer in `test/q1.test.js` (export, packages/three, bench3d, art_fp / anchors / fx / preview) and in
  `web/src/viewers/model/ModelViewer.three.test.ts` (viewer lookup), plus `packages/three/test/sockets.test.js`.
- `test/style.test.js` fingerprints a socket node by its key, because a smooth twin now names it `top` where the pixel
  original has `socket_top` (the same socket).

Before (export of a model with `sockets:{muzzle:{part:"muzzle_device", ...}}`, any style, any option):
`sockets: ["socket_muzzle"]`, nodes `[gun, receiver, muzzle_device, socket_muzzle]`.

After:
- smooth, default (or `profile:"three"`): `sockets: ["muzzle", "grip_r"]`, nodes `[sm, body, barrel, muzzle, grip_r]`, no note.
- smooth, `socket_prefix:true`: `["socket_muzzle", "socket_grip_r"]`.
- pixel, default: `sockets: ["socket_muzzle"]`, `socket_note: "for socket nodes named exactly <name> export with socket_prefix:false (the pixel style writes socket_<name>)"`
- pixel, `export {socket_prefix:false}`: `sockets: ["muzzle"]`, nodes `[gun, receiver, muzzle_device, muzzle]`.
- pixel, `exact:true` on the socket, default export: the same exact node.

## 2. walk_check with no walkable area

Before: `{ok:true, problems:0, areas:[], next:"art_model export {name:\"plaza\", walk:true} ..."}`.

After: `ok:false, problems:1, areas:[]`,
`no_walkable_area:[{problem:"the model has no walkable area, so nothing was checked", need:"a walk marker: a room / corridor / catwalk / stairs kit part (each adds one), or {type:\"marker\", kind:\"walk\", at:[x,y,z], dir:[0,0,1], data:{w:<px across>, d:<px deep>}} = a flat rectangle the player stands on (floor level, at least 0.7 m wide, with 2 m of headroom)"}]`,
`next:"fix the listed problems (positions in metres), then walk_check again"`. A room and a plain walk marker still pass.

## 3. Texture-cohesion warning

Before: `cohesion:{score, issues, fix}` as the third key of the reply; for an atlas model the fix text was
`art_model unwrap {name}`, which does nothing on a model that already has its atlas (re-running unwrap left
the score unchanged on 14 of 15 atlas models of the baseline runs). That is why the named fix was never taken.

After: when the cohesion check finds a seam on a visible face the first key of the reply is `texture_warning`
(the `cohesion` block stays). The call it names is always tried before it is printed, and the order keeps the atlas first:

1. Model with an atlas: a re-unwrap that keeps the atlas (contact shading, edge wear, paint), tried in this order on a
   throwaway copy of the workspace (the real atlas is not touched; at most 8 s, models up to 4000 triangles, memoised):
   `unwrap:{front:[0,0,1]}` (seam placement straight at the viewer), `unwrap:{texel:0.5}`, `unwrap:{angle:70}`,
   `unwrap:{front:[-0.3,0.45,1]}`. The first that raises the score and leaves no seam on a visible face is printed, with both scores.
   The unwrap options that exist for seam placement are `front` (direction the seam is kept away from), `angle`, `method`,
   `max_island`, `texel`; on the 17 baseline atlas models `method`, `bake` and `cohesion` options never clear a seam (`box` and `faces` add seams); `max_island` helped once (rifle run 1, like `angle:70`).
2. Only when none helps: `art_model update {name, unwrap:false}` (tried on a copy as before) and one sentence on the loss:
   "No re-unwrap clears this seam, and unwrap:false drops the atlas (contact shading, edge wear, painted detail)."
3. Model without an atlas (3000-6000 triangles): `art_model unwrap {name}`.
4. Template ship that cannot be unwrapped (over 6000 triangles): `art_model create {name, template, seed:<same>, length:<same>, textures:"flat", overwrite:true}`.
5. Nothing helps: the line says no single call clears it.

Replies (real):

```
crate (15 parts, atlas; fixture test/fixtures/q1-crate.json)
texture_warning: Texture seam on a visible face (...; cohesion score 50/100). Fix: art_model unwrap {name:"crate", unwrap:{"front":[0,0,1]}} (keeps the atlas; seam moved off the visible face: score 50 -> 100). Then export again.

rifle (19 parts, atlas; no re-unwrap helps)
texture_warning: Texture seam on a visible face (6 edges: receiver, optic, handguard; cohesion score 25/100). Fix: art_model update {name:"rifle", unwrap:false} (per-part textures, no seam on a visible face: score 25 -> 100). No re-unwrap clears this seam, and unwrap:false drops the atlas (contact shading, edge wear, painted detail). Then export again.

kitbox (kit textures, unwrap:false)
texture_warning: Texture seam on a visible face (5 edges: tank, pipe; cohesion score 17/100). Fix: art_model unwrap {name:"kitbox"} (one atlas with the seams moved to the back), then export again.

fighter template seed 7, length 288
texture_warning: ... Fix: art_model create {name:"f", template:"fighter", seed:<same>, length:<same>, textures:"flat", overwrite:true} (flat colours have no texture seams; edits made after create are lost). Then export again.
```

The 13 saved models of the six baseline Sonnet runs that have a cohesion block (re-exported on this branch, the printed call
applied, the next export scored; every score is the real score of the next export):

| model | before | first call printed | after |
| --- | --- | --- | --- |
| crate run 1 (atlas) | 25 | `update unwrap:false` (no atlas-keeping call helps) | 75 |
| crate run 2 | 75 | no seam (another issue), no warning | 75 |
| crate run 3 (no atlas) | 25 | `unwrap {name}` | pass |
| fighter runs 1, 2, 3 | 0 | flat-colour `create ... textures:"flat"` | 0 -> 42 in-process |
| glove runs 1, 2, 3 (atlas) | 0 | `update unwrap:false` | pass x3 |
| rifle run 1 (atlas) | 75 | `unwrap {unwrap:{"angle":70}}` (keeps the atlas) | pass |
| rifle run 2 (atlas) | 25 | `update unwrap:false` | pass |
| terminal run 2 (atlas) | 75 | `update unwrap:false` | pass |
| terminal run 3 (atlas) | 75 | `unwrap {unwrap:{"front":[-0.3,0.45,1]}}` (keeps the atlas) | pass |

So under the new order 2 of the 13 keep their atlas, 6 fall back to `unwrap:false` (no atlas-keeping call clears the seam), 1 uses
the plain `unwrap`, 3 fighters the flat recreate, 1 has no seam. Over all 23 saved models (Haiku runs too): atlas-keeping
call on 5 more (glove haiku 1, terminal haiku 1, crate haiku 2 `front:[0,0,1]` -> pass); times of the trials 0.1 to 10 s
(only on a failing export).
On most atlas models no option moves the seam: the unwrap cuts where it cannot flatten the chart, and that cut stays on the visible side.
Trade-off kept honest: an atlas-keeping call is only printed when the trial shows no seam left on a visible face.

## 4. Ship template honesty

Before (`art_help 3d` ship-kits): "a complete ORIGINAL ship (gear contact at y=0, +Z nose) to refine with set:{<part name>:{..}} / add / remove.";
`info` notes: "fighter template (ORIGINAL design, seeded)"; create reply: no word about the template or the budget.

After, help (the Templates paragraph in `art_help 3d` section ship-kits): "a STOCK outline, not a finished original ship. Every seed
gives the same silhouette (the seed only moves width, wing size, sweep and dihedral), and the create reply says when the
triangles are over the class budget." then four numbered changes with a call each: proportions (`create ... length:320, width:110, height:44`),
layout (`update {set:{hull:{plan:[...]}}}` or assemble parts), wings (`set:{wings:{span, root, tip, sweep, thick, dihedral}}`, and the
rotated hull `rotate:[90,0,90]` laid along the span for a thick swept wing with a section), livery (`textures:"flat"`,
`art_model livery {...}`). Every call in the paragraph is run by `test/q1.test.js`. The skill text and the `info` notes say stock outline too.

After, create reply (seed 7, length 288):
`template_note: "Stock fighter outline: every seed gives the same silhouette. Make it yours by changing layout, wings, proportions and livery (art_help {topic:\"3d\", section:\"ship-kits\"}). 9244 triangles is over the snub class budget of 6000 by 3244 (154%): lower hull rings / segments or greeble density (art_model budget {name:\"f\"} lists the costliest parts)."`
The template's geometry and output bytes are unchanged (same triangles 9244; the notes text is not exported).

## 5. `mirror` on assemblies

Before: silently ignored (an engine at x 30 with `mirror:"x"`: bounds x [-4, 36.6]).
After: an unnamed assembly gets mirrored copies of every piece across the model's x / y / z = 0 plane (bounds x [-36.6, 36.6]; gun_pod and landing_gear tested too).
A named assembly is a rig node, and both sides would share one node, so it is refused:
`part 1 (engine): mirror on a named assembly would put both sides in one rig node ("eng_l"). Add a second engine with its own name at the mirrored position (at:[-x, y, z]), or drop the name to get an unnamed, mirrored copy (no rig node, no clips)`.

## 6. Small SE bugs

- `budget` size: a layout of three 1 m units placed over 65 x 11 x 33 m reported `size_m: [0, 0, 0]` before (the SE layout: 38.88 x 2.17 x 5.74); now `[65, 11, 33]`. The size covers the placed models' bounds.
- Tube profile that turns 90 degrees when the path starts straight up: fixed only for custom `profile` tubes with no `up`. The profile now faces up once the path has made its first bend away from vertical (a ribbon that starts straight up and bends along x is wide along z, as for a level start: bounds `[40.5, 40.5, 12]`; before `[46, 46, 1]`, the ribbon on edge). Round tubes keep their old reference, so every existing round tube is unchanged (tested: same bounds as `up:[0,0,-1]`), and `up:[x,y,z]` still overrides. Pixel goldens are checked in the validation run below. `up` is now described in the `tube` help.
- Free cameras: `art_help 3d` documents `preview {views:[{pos, look, fov, label}]}` with an example and the units.

## Validation

Final run, after the second `git merge next/3d` (logs under `C:\dev-overflow\claude-tmp\Q1\`):

- `node --test test/q1.test.js`: 18 pass (the first package round had 13; the follow-up added the smooth-socket tests, one per consumer, and split the cohesion test in two).
- every `test/*.test.js` except `limits.test.js`, in the background (concurrency 4): 638 tests, 635 pass, 1 skipped, 2 fail: "idle shutdown" and
  "no orphan browser: ... uncaught exception" in `test/preview3-browser.test.js`, two of the three known timing tests. Rerun alone, the file passes (18 of 18).
  The fracture "total work budget" test in `test/damage.test.js` passed in the run (it is on the known-flaky list in `docs/plans/briefs/rules.md` now).
- `node --test --test-name-pattern="limits corpus" test/limits.test.js`: 1 pass. The damage, materials, ships and uvunwrap goldens ran in the full run and pass (byte-identical).
- `npm run check:ui`: 0 errors, 0 warnings, check-types ok (the new `sockets.d.ts` matches `src`). `npm run test:ui`: 884 of 885 pass; the one failure
  (`ModelViewer.shading.test.ts` turntable frame count, "expected 3 to be greater than 3") passes alone (12 of 12), a timing flake.
  `npm run build:ui` then `npm run check:build`: pass.
- Tool list size (`tools/list`, the `quality.test.js` measure): 43993 chars before, 43993 after (cap 44000): no schema growth.
- The earlier `bench3d ... PowerShell 5.1` failure no longer shows: the merge of `next/3d` brought the PowerShell 5.1 input fix.
