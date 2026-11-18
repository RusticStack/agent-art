// N5 delivery list (not product code): delivery.md from delivery.json (the kit run's rows), the
// scene's placement counts and the recipe text in recipe.md beside this script.
// Run: node docs/plans/3d-replan/handover/N5/delivery.ts
import fs from "node:fs";
import path from "node:path";

const FINAL = "C:\\dev-overflow\\claude-tmp\\N5\\final";
const rows = JSON.parse(
  fs.readFileSync(path.join(FINAL, "delivery.json"), "utf8"),
);
const recipe = fs.readFileSync(new URL("./recipe.md", import.meta.url), "utf8");
const order = ["litter", "plants", "earth", "grounding"];
const slots = Object.keys(rows).sort(
  (a, b) => order.indexOf(rows[a].family) - order.indexOf(rows[b].family),
);
const table = slots.map((k) => {
  const r = rows[k];
  return `| \`${k}\` | ${r.what} | ${r.sizes ?? "-"} | ${r.nodes} | none (scatter) | ${r.tris} (budget ${r.budget}) | ${r.densityClass} | ${r.material}; sway ${r.sway} | ${r.state}${r.fault ? `: ${r.fault}` : ""} |`;
});
const md = [
  "# N5 ground-cover kit: delivery list",
  "",
  "Files in `kit\\` laid out as the game's `public/world/kit/`. Every glb: metres, +Y up, front -Z, origin on the ground at the footprint centre (y 0 where it meets the soil, the base continues a little below). One node per variant (named in the table), each at the origin, so the game picks a variant by node and scatters it as an instance. Materials are named after kit material slots, each variant with its own embedded maps (JPEG base colour and ORM, no normal map). Plants carry COLOR_0 with R = sway weight (0 at the root, 1 at the tips), G = B = 1; the other pieces have no COLOR_0.",
  "",
  "Contact darkening: baked into each solid piece's ORM occlusion (R) and its base colour. The occlusion bake ran with a flat ground sheet under the piece (left out of the file), so every face near the soil is darkened as it would be on the ground; the base colour takes the same occlusion as a dark fill. One-sheet plants (grass, ferns, clover, saplings, ivy, dead stems, single leaves) take it as a dark ramp in the base colour over their lowest centimetres instead. No vertex colour is used for it (COLOR_0 is the sway weight).",
  "",
  "## Slots (the contract's table form)",
  "",
  "| slot | what | size per variant (m), triangles | nodes | collision | tris | density class | material, sway | state |",
  "|---|---|---|---|---|---|---|---|---|",
  ...table,
  "",
  "Material proposal: `kit/mat/litter_rust_{c,n,orm}.png`, `litter_rust_b_*`, `litter_rust_c_*` (2 m tiles at 2048, the tile tool's litter kind in the target's rust palette, no green; three seeds of the same colours). The scene lays them in broad patches at 2, 2.3 and 1.7 m, turned 0, 120 and 230 degrees, with a smooth +-18 % vertex tint, so no repeat lines up; the game's terrain should do the same (several tile seeds blended by a low-frequency mask, plus a macro tint). The kit's `forest_floor` (M2) is dark brown; the target asks for a rust carpet. The material package owns that slot.",
  "",
  recipe,
  "",
  "## Scene proof",
  "",
  "Placement counts in the last scene (30 x 30 m): see `scene-placed.json`.",
  "",
  fs.existsSync(path.join(FINAL, "stops.md"))
    ? fs.readFileSync(path.join(FINAL, "stops.md"), "utf8")
    : "",
].join("\n");
fs.writeFileSync(path.join(FINAL, "delivery.md"), md);
console.log(`delivery.md: ${slots.length} slots`);
