# F1 review follow-ups: evidence

## Item 2: architecture roles in a styled project

Driver: `node docs/plans/evidence/F1/render_arch_roles.mjs <repo root> <fresh AGENT_ART_HOME> <out dir>`.
Places: `docs/plans/evidence/E2/defs/ring_plaza.json` and `tower_terrace.json`. Three.js renderer, `env:"noon"`.
`*_before.png` is the code before F1, `*_after.png` the code after, in clean_frontier and corporate_orbital.

What changed (styled projects only; unstyled export is byte-identical, checked by sha1 on every E2 definition):
- A canopy underside is the base darkened 12 percent. It was `@secondary`, which is graphite in clean_frontier and
  rendered nearly black.
- New optional part option `edge_color` for the ordinary edges: platform lip and kerb, keel bottom, rib hub, pylon feet,
  column bases, mast feet, wall coping, ramp kerbs, stair threshold plate. In a styled project it defaults to `@trim`.
  Unstyled it defaults to the accent, so nothing changes. A part that sets `accent` itself keeps it on every edge.
- `accent` stays on the canopy edge roll, the soffit beam and the tower crown ring.

What the sheets show:
- clean_frontier, ring_plaza: the canopy reads as a light grey shell with one orange rolled edge. Before, the underside
  was a black lid. The deck edge and the pylon feet are a dark grey band instead of orange.
- clean_frontier, tower_terrace: the portico canopy and the terrace show a grey underside, orange only on the canopy
  roll and the tower crown ring. The ramp kerbs and the terrace edge are grey.
- corporate_orbital: blue trim lines on deck edges, column bases and cafe coping, a gold canopy roll. The canopy
  underside is a light grey.
- Honest limits: undersides still render mid grey because they face down and sit in shade; they are as light as the
  unstyled sheets. The deck edge band is dark in clean_frontier because @trim is a mid grey in shadow.
