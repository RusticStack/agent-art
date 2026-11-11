# Q1: baseline quick fixes, before and after

Branch `wp/Q1-quick-fixes` (from `next/3d` 26dc4ef). Tests: `test/q1.test.js` (the first round: 13 tests, 12 fail on `next/3d` and
pass here, run by copying the test next to a `git archive` of `next/3d`; the 13th, "a clean model has no warning", is a guard that passes on both).
The reply text below is real output: `evidence.mjs` ran the same calls against `next/3d` (before) and this branch (after); the scratch
files are under `C:\dev-overflow\claude-tmp\Q1\`. The rule for the review round: an export that worked before Q1 must still work.

## 1. Sockets under the exact requested name

Design (exact is the default wherever no golden constrains it). Rig sockets and socket markers are `socket_<name>` in every older
pixel export, and the pixel goldens (`damage-golden-0.8.json`: door_rig has `sockets:{handle}`) hash that name, plus consumers read it
(`art_fp` and renders through the rig's internal `socket_<name>` keys, anchors, damage exports). So:

- `style:"smooth"` (every export profile, `three` included, skinned models, damage exports, static bakes, socket markers): the node is
  named exactly `muzzle`. `export {socket_prefix:true}` gives `socket_muzzle` back.
- pixel style: the prefix stays the default (goldens, byte-identical). The exact name is one option away: `export {socket_prefix:false}`
  (every socket), or `exact:true` on one socket / `data:{socket, exact:true}` on a marker. The export reply's `socket_note` leads with that option.
- one resolver names every socket of an export (`resolveSocketNames` in `src/modelrig.js`: rig sockets, socket markers, skinned sockets, so the
  nodes, the reply `sockets`, `extras.rig.sockets` and the meta file agree):
  - same-named sockets (a marker mirrored across x, an `array`, an assembly mirrored or placed on a hull with `mirror`, the same model placed
    twice in a layout) get distinct deterministic names, listed in the reply and explained in `socket_note`, never an error: a mirror pair is
    `<name>_l` (+x) and `<name>_r` (-x); copies from layout instances are `<model>_<part index>_<name>` (`pod_2_hp`,
    `pod_3_hp`); any other repeat is `<name>`, `<name>_2`, `<name>_3`. The pixel prefixed names are left as they always were.
  - an exact name that a part, bone or node already has: the smooth default keeps `socket_<name>` for that socket alone and says so
    (`stock is also the name of a part, so that socket is the node socket_stock`). An explicit request (`socket_prefix:false`, or `exact:true`
    on a pixel socket) is an error that names the real clashing node and the fix.
- every consumer resolves a socket by either form: `extras.socket` (the key) on every socket node for readers of a file; `findSocket(root, name)`
  / `listSockets(root)` in `packages/three`: the node whose name is exactly the name asked wins, then the socket with that name without the
  `socket_` prefix (a file with `muzzle` and `socket_muzzle` gives each its own node); only socket nodes count (marked by `extras.socket`; for
  files from before the mark, an empty node named `socket_<name>`), so a mesh called `socket_sight` or a part called `muzzle` is not a socket;
  `listSockets` names are node names without the prefix, so `plume_l` and `plume_r` are told apart. The web viewer (by `extras.socket`),
  bench3d (`glbread` reads `extras.socket`, `resolveNames` strips `socket_`), `art_fp` (reads the rig keys), `fx_preview over.anchor`
  (`muzzle` or `socket_muzzle`) and `weapon3d` grips take key or name. The renders' anchors (`meta.anchors`) and `model_info` `rig.sockets`
  keep the internal `socket_<name>`.
- smooth `create` / `info` replies list `export_sockets` (the node names the default export writes) and `export_sockets_note`.
- damage exports: the rigid state rigs (`<name>_<state>_rig`) keep their own `<prefix>_socket_<name>` nodes (the damage golden); a skinned
  smooth model's damage glb now names its sockets like the plain export (it did not before this round).
- tests: `test/q1.test.js` (export, packages/three, bench3d, art_fp / anchors / fx / preview, mirrored / repeated / layout sockets, fp kit,
  damage), `web/src/viewers/model/ModelViewer.three.test.ts`, `packages/three/test/sockets.test.js`.
- `test/style.test.js` fingerprints a socket node by its key (a smooth twin names it `top`, the pixel original `socket_top`), and now also
  checks the exact node name per style: smooth `<key>`, pixel `socket_<key>`.

Before (export of a model with `sockets:{muzzle:{part:"muzzle_device", ...}}`, any style, any option): `sockets: ["socket_muzzle"]`, nodes
`[gun, receiver, muzzle_device, socket_muzzle]`. After: smooth `["muzzle", "grip_r"]`; pixel `["socket_muzzle"]` with the `socket_note`; pixel
`socket_prefix:false` `["muzzle"]`.

Review round, repro before (head of the first follow-up) and after:

| repro | before | after |
| --- | --- | --- |
| smooth, hardpoint marker with `mirror:"x"` | export error `socket "hp_wing" ... collides with the node "hp_wing"` | `["hp_wing_l", "hp_wing_r"]` (+x is `_l`) |
| smooth, unnamed `engine` with `mirror:"x"` | export error | `["engine1_plume_l", "engine1_plume_r"]` |
| smooth, `engine` with `on_hull:{mirror:true}` | export error | `["engine1_plume_l", "engine1_plume_r"]` |
| smooth, marker with `array:{count:3}` | export error | `["hp", "hp_2", "hp_3"]` |
| smooth layout, `pod` placed twice, `instances:true` | export error | `["pod_2_hp", "pod_3_hp"]` |
| the 30 `art_fp` kit models converted to smooth | 20 of 30 export, 10 fail (`stock`, `pin`, `lamp`, `screen` clash with a part) | 30 of 30; `rifle` gets `socket_stock` and a note |
| skinned smooth model with damage, damage glb | `socket_tip` in the damage glb, `tip` in the plain glb | `tip` in both |
| `findSocket("muzzle")` with `muzzle` and `socket_muzzle` in one file | the first match by extras | `muzzle` and `socket_muzzle` each find their own node |
| `findSocket("sight")`, a mesh named `socket_sight` | the mesh | `null` |

## 2. walk_check with no walkable area

Before: `{ok:true, problems:0, areas:[], next:"art_model export {name:\"plaza\", walk:true} ..."}`.

After: `ok:false, problems:1, areas:[]`,
`no_walkable_area:[{problem:"the model has no walkable area, so nothing was checked", need:"a walk marker: a room / corridor / catwalk / stairs kit part (each adds one), or {type:\"marker\", kind:\"walk\", at:[x,y,z], dir:[0,0,1], data:{w:<px across>, d:<px deep>}} = a flat rectangle the player stands on (floor level, at least 0.7 m wide, with 2 m of headroom)"}]`,
`next:"fix the listed problems (positions in metres), then walk_check again"`. A room and a plain walk marker still pass.

Smooth models: the same text said `<px across>` and `<px deep>`, which is wrong there. Marker data is not converted to metres in the smooth
style (a marker with `data:{w:3, d:5}` is a 0.09 x 0.16 m floor), so the hint now says `<units across>`, `<units deep>` and "Marker data is not
in metres even in the smooth style: 32 units = 1 m, so a 3 m x 5 m floor is w:96, d:160" (tested: `w:96, d:160` reports `size_m [3, 5]`). Making
marker data metres in smooth is a separate change (not done here).

## 3. Texture-cohesion warning

Before Q1: `cohesion:{score, issues, fix}` as the third key of the reply; for an atlas model the fix text was `art_model unwrap {name}`, which
does nothing on a model that already has its atlas (re-running unwrap left the score unchanged on 14 of 15 atlas models of the baseline runs).

After: when the cohesion check finds a seam on a visible face the first key of the export reply is `texture_warning` (the `cohesion` block stays).

- The export tries nothing (the first version tried the re-unwraps inside the export: 11 to 25 s against an 8 s budget; now an export with a seam
  takes under a second, `crate` 0.75 s). It prints the warning and the one call to make:
  - model with an atlas: `art_model unwrap {name:"crate", unwrap:{do:"suggest"}}`;
  - model without an atlas (up to 6000 triangles): `art_model unwrap {name}`;
  - template ship that cannot be unwrapped: `art_model create {name, template, seed:<same>, length:<same>, textures:"flat", overwrite:true}`;
  - nothing helps: the line says no single call clears it.
  The texture warning names the parts by name, or by type and index (`cylinder #3`), never a bare index.
- `art_model unwrap {name, unwrap:{do:"suggest", seconds?:8}}` is the trial (a value of the existing `unwrap` object: no tool-list growth, detail in
  `art_help 3d`). Candidates run in a fixed order, each on a copy of the workspace inside the Agent Art home (`trial-<random>`, never the system
  temp directory, removed in a `finally`; `trial-*` folders older than an hour are swept on the next run; a workspace over 40 MB is not copied):
  `unwrap:{front:[0,0,1]}`, `{texel:0.5}`, `{angle:70}`, `{front:[-0.3,0.45,1]}`, which all keep the atlas (contact shading, edge wear, paint), then
  `unwrap:false` with what it drops. The first atlas-keeping candidate that raises the score and leaves no seam on a visible face is the answer.
  Same model, same answer.
- the deadline (default 8 s, `seconds` 1 to 120) is hard: it is checked between the unwrap steps and every 256 texels of the bake, so a candidate
  is cut inside its run. The reply states `seconds` (time spent) and `deadline_seconds`; a cut or skipped candidate is listed in `not_tried` with
  the reason, `suggest` is `null` then, and the note says how to run it again with more seconds. It never prints a different fix in place of one it
  did not try.
- large models: the old 4000 triangle gate is gone. A model of 5060 triangles tries four candidates in 8.1 s and lists `unwrap:false` as not
  tried; a 2 s deadline lists everything it did not reach. The export of such a model no longer says "No re-unwrap clears this seam" (it tried nothing).

Replies (real):

```
export, crate (15 parts, atlas; fixture test/fixtures/q1-crate.json), 0.75 s
texture_warning: Texture seam on a visible face (...; cohesion score 50/100). Fix: art_model unwrap {name:"crate", unwrap:{do:"suggest"}} (tries the re-unwraps that keep the atlas on a copy, within 8 s, and names the call that clears the seam). Then export again.

unwrap {name:"crate", unwrap:{do:"suggest"}}, 2.1 s
{suggest: "art_model unwrap {name:\"crate\", unwrap:{\"front\":[0,0,1]}} (keeps the atlas; seam moved off the visible face: score 50 -> 100)", tried: ["front:[0,0,1]: score 100"], seconds: 2.1, deadline_seconds: 8}

unwrap ... seconds:1, crate
{suggest: null, note: "5 of 5 candidates were not tried (see not_tried); run again with a longer deadline: unwrap:{do:\"suggest\", seconds:30}", not_tried: ["front:[0,0,1] (cut by the 1 s deadline while it ran)", "texel:0.5 (deadline reached)", ...], seconds: 1}

unwrap {name:"rifle", unwrap:{do:"suggest"}} (19 parts, no re-unwrap helps), 2.2 s
{suggest: "art_model update {name:\"rifle\", unwrap:false} (per-part textures, no seam on a visible face: score 25 -> 100); it drops the atlas: contact shading, edge wear and painted detail are lost", tried: ["front:[0,0,1]: score 50, seam stays", "texel:0.5: score 25, seam stays", "angle:70: score 25, seam stays", "front:[-0.3,0.45,1]: score 25, seam stays"]}
```

The 13 saved models of the six baseline Sonnet runs that have a cohesion block (first round, the printed call applied, the next export scored):
2 of the 13 keep their atlas, 6 fall back to `unwrap:false` (no atlas-keeping call clears the seam), 1 uses the plain `unwrap`, 3 fighters the flat
recreate, 1 has no seam. The suggest action tries the same candidates in the same order (the 13 were not re-run in the review round).

## 4. Ship template honesty

Before (`art_help 3d` ship-kits): "a complete ORIGINAL ship (gear contact at y=0, +Z nose) to refine with set:{<part name>:{..}} / add / remove.";
`info` notes: "fighter template (ORIGINAL design, seeded)"; create reply: no word about the template or the budget.

After, help (the Templates paragraph in `art_help 3d` section ship-kits): "a STOCK outline, not a finished original ship. Every seed gives the
same silhouette (the seed only moves width, wing size, sweep and dihedral), and the create reply says when the triangles are over the class budget."
then four numbered changes with a call each: proportions, layout, wings, livery. Every call in the paragraph is run by `test/q1.test.js`.

Review round: the note named "wings" for every template, but only the fighter has a part called `wings` (the dropship has `pylon_aft` / `pylon_fwd`,
the hauler and the capital ring none). The create reply and the `info` notes now say "layout, proportions and livery" for those, and help step 3
says which template has what. The documented wing example also hid the new wing inside the fuselage (`at:[22,46,-30]`: a hull is centred on `at`,
so the wing spanned x -20 to 64 on a fuselage 60 wide, bounds x -64..64) and left the stock hardpoints `hp_l` / `hp_r` floating where the stock
wing had been. Now `at:[96,46,-30]` (bounds x -138..138, a visible swept wing) plus `remove:["hp_l","hp_r"]` (`hidden:true` does not hide the
pieces of an assembly). Checked with a preview (`C:\dev-overflow\claude-tmp\Q1\rev\out\fw-withwing.png`: a wing on each side, nothing floating) and
by `test/q1.test.js` (bounds beyond +-130 and no hardpoint left).

After, create reply (seed 7, length 288): `template_note: "Stock fighter outline: every seed gives the same silhouette. Make it yours by changing layout, wings, proportions and livery (art_help {topic:\"3d\", section:\"ship-kits\"}). 9244 triangles is over the snub class budget of 6000 by 3244 (154%): ..."`
The template geometry and output bytes are unchanged (same triangles 9244; the notes text is not exported).

## 5. `mirror` on assemblies

Before Q1: silently ignored (an engine at x 30 with `mirror:"x"`: bounds x [-4, 36.6]); old definitions that carry `mirror` on an assembly build.
First round: an unnamed assembly got mirrored copies of every piece, a named one was refused. Review round: nothing that built before throws now
(`src/kitparts.js` only):

- unnamed assembly: unchanged from the first round, every piece gets its mirrored copy across the model's x / y / z = 0 plane.
- named assembly: it builds, with a second assembly `<name>_r` (or `<name>_l` when the original sits at -x) at the mirrored position and
  orientation (its sockets and clips carry that name, so the plumes are `eng_plume` and `eng_r_plume`); `y` / `z` / lists use `<name>_m<axes>`; a taken
  name gets a free one (`eng_r2`); an assembly on the mirror plane gets no copy and a note. The create / update reply says so in `style_notes`.
  The copy is the assembly placed at the mirrored position and orientation, its own pieces are not flipped (right for the symmetric assemblies:
  engine, gear, turret).
- `mirror:true` (an old definition) is read as `"x"` with a note.
- an invalid value is an error that names the part and the valid values: `part 1 (engine "eng"): mirror must be "x", "y", "z" or a list of them, the plane the copy is mirrored across (got "left"); a left / right pair is mirror:"x"`.
- `src/model/options.js` (the unknown-option helper) does not exist on this branch and checks option names, not values, so it was not used.

## 6. Small SE bugs

- `budget` size: a layout of three 1 m units placed over 65 x 11 x 33 m reported `size_m: [0, 0, 0]` before (the SE layout: 38.88 x 2.17 x 5.74); now `[65, 11, 33]`. The size covers the placed models' bounds.
- Tube profile that turns 90 degrees when the path starts straight up: fixed only for custom `profile` tubes with no `up`. The profile now faces up once the path has made its first bend away from vertical (a ribbon that starts straight up and bends along x is wide along z, as for a level start: bounds `[40.5, 40.5, 12]`; before `[46, 46, 1]`, the ribbon on edge). Round tubes keep their old reference, so every existing round tube is unchanged (tested: same bounds as `up:[0,0,-1]`), and `up:[x,y,z]` still overrides. `up` is now described in the `tube` help.
- Free cameras: `art_help 3d` documents `preview {views:[{pos, look, fov, label}]}` with an example and the units.

## Validation

Final run, after the third `git merge next/3d` (17a36b8: P1.4 loft / hull v2 and E0 place previews; logs under `C:\dev-overflow\claude-tmp\Q1\`):

- merge conflicts: `llms-full.txt` (regenerated with `npm run docs:llms`), `src/model/registry.js` (the tube help line: both texts kept), `src/sweep.js` (P1.4's `up:"auto"|"world"` frames and the Q1 tube start fix both kept: the fix applies to the default frames only), `test/style.test.js` (both fingerprints kept).
- the tube fix holds with the P1.4 sweep winding fix: the `test/q1.test.js` tube test now also checks that the fixed tube is closed, manifold and consistently wound (0 open, 0 non-manifold, 0 flipped). One P1.4 assertion had to change: `test/loft2.test.js` "frames: a spine that starts vertical..." asserted the old default ("the 16 px wide profile stands on edge ... kept as the default", `w0 < 4`), which is the bug Q1 fixes for a custom profile with no `up`; it now expects the default tube level too (`w0 > 15`). The `up:"auto"|"world"` assertions are unchanged. `test/loft2.test.js` and `test/hull2.test.js`: 36 of 36 pass.
- `node --test test/q1.test.js`: 27 pass (13 in the first round, 18 after the follow-up).
- every `test/*.test.js` except `limits.test.js`, in the background (concurrency 4): 758 tests, 757 pass, 1 skipped, 0 fail (none of the known flaky tests failed this time).
- `node --test --test-name-pattern="limits corpus" test/limits.test.js`: 1 pass. The damage, materials, ships and uvunwrap goldens ran in the full run and pass (byte-identical; the pixel socket names are untouched).
- `npm run check:ui`: 0 errors, 0 warnings, check-types ok (`sockets.d.ts` regenerated and matches `src`). `npm run test:ui`: 889 of 889 pass. `npm run build:ui` then `npm run check:build`: pass.
- Tool list size (`tools/list`, the `quality.test.js` measure): 43993 chars before and 43993 after (cap 44000). `src/mcp.js` is identical to `next/3d`: the package adds nothing to the tool list (growth 0, limit 150); `do:"suggest"` lives inside the existing `unwrap` object and is described in `art_help 3d` only.
