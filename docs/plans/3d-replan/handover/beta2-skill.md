# beta2-WP2: polish skill, help, README, llms

Branch `wp/beta2-skill` from `next/core3d` (fb1677e1). Written against the fixed WP1 schemas (`claude-tmp/beta2/schemas.md`). Owner updates applied: the three tools ship in the default profile; the target look is stylized cel shading (Zelda-like), not realistic PBR.

## What landed
- `src/skills3d.js`: `SKILLS3D['polish-3d']`, merged into `SKILLS` (`src/skills.js`). A style paragraph (chunky bevelled forms, outlines and 2-tone light from the game shader, flat warm palette with hex values, soft gradients, light edge wear, roughness 0.8-0.95, metallic 0, no grime or noise), one line for a realistic variant, then seven steps with one call each. Worked example: a mine entrance (mound profile, chunky timber frame, adit opening, rails on a timber bed, union, sleeper pattern, 6 cm bevel finish, flat stone/timber/iron colours, grass by up-facing, a darker tone under overhangs, light edge rims, bake; check, turntable and close-ups for at most 4 rounds; export `origin:"base"`, `lod:[0.5,0.25]`).
- `src/help3d.js`: `HELP3D` topics `solid`, `surface`, `look`, merged into `TOPICS` (`src/docs.js`). Op shapes, stylized and realistic sizes, common refusals, Unity glTFast notes.
- README: rows in the help-topics and skills tables, section "New 3D tools (beta)" (no profile flag). llms.txt: topic and skill lines plus a paragraph. `llms-full.txt` regenerated (27 topics, 22 skills).

## For the merge with wp/beta2-tools
Default `art_help` schema grows: topic enum gains `solid`, `surface`, `look`; skill enum gains `polish-3d`; the server instructions' topic list gains `solid|surface|look`. Default tools/list JSON goes from 44390 to 44427 chars (+37) before the tools themselves. `test/toollist-snapshot.test.js` (RELEASED_CHARS / SHA) and the default limit must be updated together with the tools; regenerate `llms-full.txt` after the merge.

## Open
The example calls are not yet run through the WP1 tools. WP3 should run the mine step by step and patch the text where a call is refused (likely spots: the frame profile's `centre`, the face names `front` and `bed:top` after the union, the `name:` globs in assign).

## Tests
`npm ci` run. `llms`, `tokens`, `project-help`, `hud`, `fixes-v1b`, `profiles`, `base/boundary`, `base/modules` pass; `toollist-snapshot` fails only on the expected +37 chars (above). `npm run check` passes; `npm run fmt -- --check` clean.
