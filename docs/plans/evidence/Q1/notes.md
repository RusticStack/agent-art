# Q1: baseline quick fixes, before and after

Branch `wp/Q1-quick-fixes` (from `next/3d` 26dc4ef). Tests: `test/q1.test.js` (13 tests: 12 fail on `next/3d` and pass here,
run by copying the test next to a `git archive` of `next/3d`; the 13th, "a clean model has no warning", is a guard that passes on both). The reply text below is real output: `evidence.mjs` ran the same calls against `next/3d`
(before) and this branch (after); the scratch files are under `C:\dev-overflow\claude-tmp\Q1\`.

## 1. Sockets under the exact requested name

Design. Rig sockets and socket markers are `socket_<name>` in every older export, and the pixel goldens
(`damage-golden-0.8.json`: door_rig has `sockets:{handle}`) hash that name, plus consumers read it
(`art_fp` and sweeps through the rig's internal `socket_<name>` keys, anchors, the web viewer). So the prefix
stays the default and the exact name is opt-in, in two places, both documented in `art_help 3d` and named in
the export reply:

- `exact:true` on a socket: `sockets:{muzzle:{part, at, exact:true}}`, or `data:{socket:"hp_left", exact:true}` on a socket marker.
- `socket_prefix:false` on `export` (every socket exact); `socket_prefix:true` forces the prefix.

Not done as a default: the `three` profile does not switch to exact names (existing `profile:"three"` exports with
sockets would change names under their users). An exact name that equals a part name is refused with the fix.
Internal names (rig info, `model_info`, preview anchors, art_fp) stay `socket_<name>`. glTF node `extras.socket`
keeps the key. The web viewer now also recognises socket nodes by `extras.socket`.

Before (export of a model with `sockets:{muzzle:{part:"muzzle_device", ...}}`, any option):
`sockets: ["socket_muzzle"]`, nodes `[gun, receiver, muzzle_device, socket_muzzle]`.

After:
- default: `sockets: ["socket_muzzle"]`, plus `socket_note: "socket nodes are named socket_<name>; export socket_prefix:false (or exact:true on the socket) names them exactly <name>"`
- `export {socket_prefix:false}`: `sockets: ["muzzle"]`, nodes `[gun, receiver, muzzle_device, muzzle]`
- `exact:true` on the socket, default export: the same exact node.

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
(the `cohesion` block stays). The call it names is chosen by what works:

- model with an atlas: `art_model update {name, unwrap:false}`. The line is only written after a trial build
  with `unwrap:false` ran the same check on a copy and the score went up with no visible seam left; the
  line carries both scores.
- model without an atlas (3000-6000 triangles): `art_model unwrap {name}`.
- template ship that cannot be unwrapped (over 6000 triangles): `art_model create {name, template, seed:<same>, length:<same>, textures:"flat", overwrite:true}`.
- nothing helps: the line says no single call clears it.

Replies (real):

```
rifle (19 parts, atlas)
texture_warning: Texture seam on a visible face (6 edges: receiver, optic, handguard; cohesion score 25/100). Fix: art_model update {name:"rifle", unwrap:false} (per-part textures, no seam on a visible face: score 25 -> 100; the atlas contact shading and edge wear go away), then export again.
  after the call: no cohesion block (the check passes)

kitbox (kit textures, unwrap:false)
texture_warning: Texture seam on a visible face (5 edges: tank, pipe; cohesion score 17/100). Fix: art_model unwrap {name:"kitbox"} (one atlas with the seams moved to the back), then export again.
  after the call: no cohesion block (the check passes)

fighter template seed 7, length 288
texture_warning: Texture seam on a visible face (145 edges: hull, 5, 6; cohesion score 0/100). Fix: art_model create {name:"f", template:"fighter", seed:<same>, length:<same>, textures:"flat", overwrite:true} (flat colours have no texture seams; edits made after create are lost), then export again.
  after the call: score 0 -> 42, no seam on a visible face (left: course_cut, no_contact_shading, which are not seams)
```

Checked on the 13 saved models of the six baseline Sonnet fighter / crate / glove / rifle / terminal runs that have a
cohesion block (re-exported on this branch; every "real" score below is the score of the next export after the call):
12 get a warning and 1 (crate, run 2) has no seam. Eight atlas models name `update {unwrap:false}`: crate run 1
25 -> 75, glove runs 1-3 0 -> 100, rifle runs 1-2 75 / 25 -> 100, terminal runs 2-3 75 -> 100. One model without
an atlas (crate run 3) names `unwrap`: 25 -> pass. Two fighters (runs 1-2) name the flat recreate (one fighter, run 3,
already has its atlas, and no call helps: it gets the "no single call clears it" text). On the same models re-running
`unwrap` (what the old text named) changed the score on 1 of 17 atlas models. Trade-off: `unwrap:false` gives up the atlas contact shading and edge wear, so the seam check passes
because the texture is per part again. The warning says so.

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

Run on this branch before the merge of `next/3d` (logs under `C:\dev-overflow\claude-tmp\Q1\`):

- `node --test test/q1.test.js`: 13 pass. Against a `git archive` of `next/3d` 12 of the 13 fail.
- every `test/*.test.js` except `limits.test.js`, in the background: 632 tests, 629 pass, 2 fail, 1 skipped. The two failures
  are not from this package: `ui token: source "user" ...` (the known one; it needs `dist/ui`, which this worktree lacked;
  after `npm run build:ui` it passes) and `bench3d: ... PowerShell 5.1 (ps51.ps1)` (Windows PowerShell 5.1
  writes the JSON file with a byte order mark and the tool reply is `Unexpected token '\ufeff'`; this package does not touch that path).
- `node --test --test-name-pattern="limits corpus" test/limits.test.js`: 1 pass. The damage, materials, ships and uvunwrap goldens ran in the full run and pass (byte-identical).
- `npm run check:ui`: 0 errors, 0 warnings, check-types ok. `npm run test:ui`: 77 files, 879 tests pass.
- `npm run build:ui` then `npm run check:build`: pass.
- Tool list size (`tools/list`, the `quality.test.js` measure): 43993 chars before, 43993 after (cap 44000): no schema growth.
