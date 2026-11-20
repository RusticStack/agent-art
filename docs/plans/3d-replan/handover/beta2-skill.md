# beta2-WP2: polish skill, help, README, llms

Branch `wp/beta2-skill` from `next/core3d` (fb1677e1). Written against the fixed WP1 schemas (`claude-tmp/beta2/schemas.md`).

## What landed
- `src/skills3d.js`: `SKILLS3D['polish-3d']`, seven steps, one call each, worked example a mine entrance (mound profile, timber frame, adit opening, rails and bed, union, sleeper pattern, bevel finish, rock/timber/iron materials, wood grain, edges, wear, dust, bake, check/turntable/close-ups for at most 4 rounds, export `origin:"base"`, `lod:[0.5,0.25]`).
- `src/help3d.js`: `HELP3D` topics `solid`, `surface`, `look` (op shapes, building-scale sizes, common refusals, Unity glTFast notes). Served through `EXTRA_TOPICS` in `src/docs.js`.
- `src/skills.js`: skill lookups also find `SKILLS3D` (`skillOf`, `allSkillNames`); `skillList` lists it as "(3d profile)". `src/main.js`: `agent-art help solid|polish-3d` and `agent-art skills` include them.
- `scripts/build-llms.js`: section 6 "The 3d profile (beta)" in `llms-full.txt` (regenerated). README section "3D profile (beta)"; llms.txt paragraph.

## Decisions
- The skill and the topics stay out of `SKILLS` / `TOPICS`, so the default `art_help` enum, prompt list and server instructions keep the released bytes (toollist snapshot passes). When the 3D tools join the default profile, move them into `SKILLS` / `TOPICS` and add README table rows.
- Op params come from the hard builder and surface tests (profile plane/outline/width/across, opening face/outline/at, pattern on/feature/layout, union, finish rules; fill/wood/edges/wear layers). They are not yet run through the WP1 tools: WP3's proof should run the mine example step by step and patch the text where a call is refused (likely spots: the `centre` of the frame profile, the face names `front` and `bed:top` after the union, the `name:` globs in assign).

## Tests
`llms`, `tokens`, `project-help`, `hud`, `fixes-v1b`, `toollist-snapshot`, `profiles`, `base/boundary`, `base/modules`: 56/56 pass. `npm run fmt -- --check` clean. `npm run check` fails only on missing packages in this worktree (`replicad-opencascadejs`, `manifold-3d`, `sharp`), not on these files.
