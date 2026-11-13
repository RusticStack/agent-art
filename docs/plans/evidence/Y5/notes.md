# Y5 bodies 2: running handover

Branch `wp/Y5-bodies-2` from `next/3d` (90a9048), merged up to 211b057 (Y2 refs, Y4 lights). Scratch and
AGENT_ART_HOME under `C:\dev-overflow\claude-tmp\y5\`.

## State (update this block first)

| Item | State | Test | Measured |
| --- | --- | --- | --- |
| 1 join for form masses | done | `test/y5-form-join.test.js` (6) | seat of 7 mirrored box masses: 1046 triangles, closed, 1 shell, self-intersections 0, 118 chamfered edges, 52 fillets, build 1.6 s |
| 2 both sides by default | done, narrow (see below) | `test/y5-sides.test.js` (4) | |
| 3 seat / web | done | `test/y5-housing-seat.test.js` (4 of its 9) | pad in a mount: pocket volume exact to 1e-8 m3, pair closed, as a body 1 shell, self-intersections 0 |
| 4 sculpt fixes | 1 of 5 parts done | `test/y5-sculpt.test.js` (1) | `to_form {style:"sculpt"}` keeps the path material. NOT done: concave outline self-intersections, front / top outline, `width_at`, sculpt as a `body` part member (a sculpted form mass can be in a form body, not tested) |
| 5 limb quality | done | `test/y5-limb.test.js` (4) | frame loop + stub + strut: 642 triangles, closed, self-intersections 0, acute tip cut; arm in space with a collar: 360; two tubes with 5 collars as a body: 1308 |
| 6 housing | done | `test/y5-housing-seat.test.js` (2) | 4 segments, 2 windows, 8 rib grooves: 524 triangles, closed, self-intersections 0 |
| 7 help space | done | `test/k2-help.test.js`, `test/tokens.test.js` | landing page 9996 -> 9521 characters with the new lines in (611 freed before the additions) |
| 8 features in the body | done | `test/y5-housing-seat.test.js` (3) | 7 kinds in one call on one body: closed, each a region |
| 9 neutral proof | done, honest result below | `item9-proof.png` | 1 create call (6 parts), 9438 triangles, closed, 1 shell, self-intersections 0, build 54 s |

## What the proof shows (item9-proof.png: three-quarter, both sides, rear three-quarter)

One closed solid from one `create` call: a housing of four stacked segments (two boxes, an octagon, a round barrel) with
a window on each side that shows a bright inner tube, raked rib grooves on the rear segment, a round tube with four
collars under it, a stock frame (limb loop with a grip branch and a mount stub), a pad seated 12 mm in the mount with
a 2 mm gap line, a raked foregrip with a hexagonal through opening and rib grooves, a slotted rail on top, a pocket
and a boss on the sides. Both sides carry the same detail.

Honest reading against the owner's target: the calls make the right KIND of thing (stepped housings, pockets,
openings, collars, a seated pad), but this proof still reads thin. The stock bars are sticks, the foregrip is a slab,
the housing faces are flat boxes. The target's volumes are sculpted (surfaces that twist, taper in two directions and
flow into each other). What the calls cannot make yet:

- compound surfaces: a housing segment is a straight prism; no taper along a segment, no top that slopes or curves;
- a frame whose bar changes section SHAPE along its length other than rect / octagon (no I or U sections, no web);
- features on a sloped or curved face follow the view axis, not the face normal (a pocket on a raked face is skewed);
- no chamfer on feature rims (features are cut after the body chamfer, their rims are crisp), no fillet in pockets;
- rib grooves that cross another feature can fail (2 of 5 in one test); they are left out and named, not forced;
- a body chamfer on a body with round segments: 19023 triangles and 84 s, and every feature then failed; the proof
  runs without a body chamfer (members chamfer themselves). Slow and fragile on big round bodies;
- wires, hoses, bolts, text: other packages.

## Call shapes added

- Form: `bodies:[{id, of:[mass ids], chamfer?, fillet?, angle?:30, materials?:"keep"|"one", min_facet?, features?}]`
  (or `{<id>:{..}}`), mass `join:"<body id>"`. Form part notes: `body <id>: N masses are one solid, T triangles,
  closed .., self-intersections .., C chamfered edges, F fillets`; `mesh.formBodies`.
- Body part: `mirror:"x"` (whole body mirrored and joined with its image; `join.mirrored`), `min_facet`, `features`;
  form / housing members keep their own region tags and are chamfered.
- Blueprint: new fp_weapon blueprint with no explicit one-sided `x` span is stored with `sides:"both"`; reply
  `sides_rule:"both (default ..)" | "near (..)"` with the call that gives the other rule. Blueprint `bodies` take
  `features`, `min_facet`, `mirror`.
- Limb: points `[x,y,z]` (a path in space), `up`, `shape:"hex"|"round"` + `sides`, `collars:[{t, w, len, path?,
  chamfer?}]`, `tip` (0 = old mitre), `min_facet` (default r). A path is now ONE swept skin (no union along a path);
  a path that crosses itself falls back to the union of its pieces.
- `{type:"housing", axis?, at, stack:[{shape?, len, w, h, chamfer?, offset?, sides?, color?, id?}], chamfer?, fillet?,
  angle?, windows:[{seg, side, at?, len, h, depth, inner?, inner_r?, inner_color?, color?, id?}], ribs:[{seg, side,
  count, depth, w?, rake?, span?, across?, color?, id?}], features?, color}`.
- `seat:{into, depth?, gap?, lip?, dir?}` on any closed part; part reply `seat:{into, dir, depth_m, gap_m, lip_m?,
  moved_m?, pockets, notes?}`.
- `{type:"web", from, to, w, h, chamfer?, shape?, sides?, up?, from_at?, to_at?}` (the brief's `bridge`; "bridge" is
  a ship-kit room, so the part type is `web`); part reply `web:{from, to, length_m, closed, next}`.
- `features:[{id?, kind:pocket|step|slot|through|boss|rib_row|rail|chamfer_edge, view?:side|top|front,
  side?:"+"|"-"|"both", color?, outline | at + size (+ round) | at + r + sides (+ turn) | line, depth | height, count?,
  rake?, w?, slots?, slot_w?, slot_depth?}]` on body parts, housings, form bodies, blueprint bodies; reply
  `features:[{id, kind, built, triangles_added, note?}]`.
- Help: new section `art_help {topic:"3d", section:"bodies"}`; route line 2 of the landing page.

## Files

New: `src/model/formjoin.js`, `bpsides.js`, `bodyfeatures.js`, `featurescale.js`, `housing.js`, `seat.js`,
`seatbuild.js`; tests `test/y5-form-join.test.js`, `y5-sides.test.js`, `y5-limb.test.js`, `y5-housing-seat.test.js`.
Edited: `src/model/limb.js` (rewritten: 3D frames, sweep, collars, tips), `joinbody.js` (min_facet, part-by-part
union retry), `build.js` (body mirror / features / form tags, seat + web pass), `form.js` (4 hooks), `registry.js`,
`style.js` (lengths), `blueprint.js` (body keys pass through), `src/blueprintops.js` (sides rule, 3 lines),
`src/docs.js`, `src/model/help3d.js`, `llms-full.txt` (generated).

## Item 2: why the default is narrow

The first version made every new fp_weapon blueprint `sides:"both"`. Three existing tests then failed because they
draw one-sided parts on purpose (`x2-tester-bugs` #1 a mat on one side, #6 thin plates, `y3-trace` 2e a plate between
camera and slab). The rule is now the brief's: the default applies only when no part has an explicit one-sided `x`
span. So it mirrors parts whose side comes from a `depth:[d0,d1]` pair, and everything added later by patch. When a
part has a one-sided `x`, the reply names the patch that mirrors (`patch:{put:{sides:"both"}}`).

## Help landing page

9996 -> 9521 characters. Shortened: the handheld and vehicle route lines (their full text moved into the blueprint
section as "FULL ROUTE" bullets), the `parts` index line (the list of part names is shorter; every part is still in
the section). Added to the reference route line (its "every view into refs" wording is kept, a test of the refs package reads
it): "bodies first, parts second" and "Read: refs, then bodies"; and the `bodies` index line.

## Validation (last run)

- Batch of 36 test files (own tests, tests of edited source files, guards): 290 tests, 286 pass, 3 fail, 1 skipped.
  The 3: `y2-refs` help wording (mine, fixed, passes now); `t2-trace` D7 (fails the same way on an untouched
  `next/3d` checkout: "old yaw 74.25"); `x6-weapon-scene` edge_highlight rim (known, another package's).
- After the fix, alone: `y2-refs`, `k2-help`, `tokens`, `llms`, `quality`, `t2-trace`, `x10-replies`, `y5-sculpt`:
  44 tests, 43 pass (D7 as above).
- `test/style.test.js` (after the last edit of `style.js`): 69 tests, 69 pass.
- After merging `next/3d` at 601c416 (decals on built faces, trim; one conflict in `src/model/build.js`, both sides
  kept): 17 files (the five y5 files, `y1-bodies`, `z1-decalwrap`, `z1-trim`, `y2-refs`, `k2-help`, `tokens`, `llms`,
  `quality`, `w3-blueprint`, `x2-tester-bugs`, `x10-replies`, `style`): 169 tests, 168 pass. The 1: `z1-decalwrap`
  blueprint decals counted 3 wrapped decals, not 2, because the new both-sides default mirrored the flash. That test
  now says `sides:"near"` (one token); alone 7 of 7 pass. Open question for the coordinator: keep the default as is
  (decals mirror with their parts) or leave decals out of the default.
- Landing page after the merge: 9522 characters.
- Cap `size <= 47147` unchanged. Tokens limit unchanged.
- Not run: the full suite, the limits golden, vitest, check:ui, check:build.

## Known limits (beyond the list above)

- Tests were written with the code, not strictly before it; `box` parts in tests use `w / h / d` (a `size` key is not
  read by box: two early tests passed on default-sized boxes until this was found and fixed).
- Form masses in a body still report `(OPEN)` per mass when a mirrored half box has a face on x = 0; the body line is
  the true statement.
- `seat` reads the host's bounds for the entry face: a host whose entry face is not its outermost face on that axis
  needs `dir` and a part placed by hand (no `depth`).
- `web` ends are the middles of the two parts' bounds; a concave part may need `from_at` / `to_at`.
- Feature depth is measured from the surface under the shape's centre.
- Smoke renders for items 3, 6, 8 are the proof sheet only.
