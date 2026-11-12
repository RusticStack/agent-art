# K2 help consolidation: notes

## Handover (running; newest state first)

Branch `wp/K2-help-consolidation` from `next/3d` at `e9a38c5`.

Done:
- A. Audit: `audit.mjs` (rerunnable) and `audit.md` (findings, fixes, per-type and per-action tables).
  Fixes: unknown part keys are a note on the 49 part types that ignored them (`src/model/aliases.js`);
  every part / action option the style tables list is named in help (`LESS_USED_3D` in
  `src/model/help3d.js`, inside the parts section); index lines name every part type and action; errors
  for a missing name on build_layers / linework / build_place; create with no parts points at the
  blueprint; `No model` lists the 12 nearest names (`src/modelops.js existingList`); next steps on the
  blueprint review and linework replies, figure blueprints point at `figure`.
- B. One entry path: `ROUTE_3D` is the start of `art_help {topic:"3d"}` (by what is made: handheld /
  weapon, vehicle / ship, character / creature, place, building, room / cockpit, effect, HUD, pixel kit;
  each with the calls in order and the section to read). The old core is section `basics`.
  Aliases (`OPTION_ALIASES` in `src/model/aliases.js`): w/width, h/height, d/depth, r/radius,
  r_end/radius_end, r_top/radius_top/top_r, r_bottom/radius_bottom/bottom_r, thick/thickness,
  l/len/length, bevel/chamfer, color/colour, shade/normals/shading (flat, smooth).
- C. Sizes: landing 11,597 -> 9,347 chars (3,108 -> 2,533 tok); no repeated paragraphs found across 3d
  sections; tool list unchanged.
- D. One "when to use it / draw instead" line in the design, dressing and ship-kits help.
- E. Plan IDs unique (V3s, SG1, OP1), status updated to `e9a38c5`, "nothing tested against the reference
  images yet" stated, commercial names replaced in both plan files.

Not done / limits:
- Defaults are not given for most of the less-used options (names and units only).
- budget and export replies still have no `next` (budget has advice; export is the last step).
- Blueprint path keys (inside the blueprint) are not aliased; only top-level part keys are.
- Material role names (blueprint roles vs project-style roles) are documented as different, not mapped.

Validation: see the final report (tests run, counts). Before the report: merge `next/3d` again (K1 lands
first), regenerate `llms-full.txt`, rerun the validation and the full suite.
