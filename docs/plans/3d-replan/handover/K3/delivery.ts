// K3: writes final/delivery.md from final/delivery.json (the numbers each build wrote) and the
// state and faults stated here per slot.
//   node docs/plans/3d-replan/handover/K3/delivery.ts
import fs from "node:fs";
import path from "node:path";

const OUT = "C:\\dev-overflow\\claude-tmp\\K3\\final";
const J = path.join(OUT, "delivery.json");
const nums: Record<string, any> = fs.existsSync(J)
  ? JSON.parse(fs.readFileSync(J, "utf8"))
  : {};
const notes: Record<string, { state: string; fault: string; stops: string }> =
  JSON.parse(fs.readFileSync(path.join(OUT, "notes.json"), "utf8"));
const ORDER = [
  "giant_trunk",
  "giant_trunk_lod1",
  "giant_trunk_2",
  "giant_trunk_2_lod1",
  "giant_trunk_3",
  "giant_trunk_3_lod1",
  "giant_trunk_4",
  "giant_trunk_4_lod1",
  "giant_crown",
  "giant_crown_lod1",
  "giant_fern",
  "fallen_giant",
  "rock",
  "fallen_log",
  "stump",
  "understory_tree",
  "understory_tree_lod1",
  "moss_mound",
  "small_fern",
  "shrub",
  "stepping_stone",
  "backdrop_trunk",
];
const rows = ORDER.map((s) => {
  const n = nums[s] ?? {};
  const t = notes[s] ?? {
    state: n.file ? "partly" : "missing",
    fault: "",
    stops: "",
  };
  return `| \`${s}\` | ${t.state} | ${n.file ?? "-"} | ${n.mb ?? "-"} | ${n.tris ?? "-"} | ${n.size ? n.size.join(" x ") : "-"} | ${t.fault} | ${t.stops} |`;
});
let total = 0;
for (const n of Object.values(nums)) total += n.mb ?? 0;
const md = `# K3 delivery: nature props

Files under \`final/kit/\` (copy onto \`public/world/kit/\`). Sheets of close-ups per asset in \`final/sheets/\`.
Every glb written by the toolset's own export (\`writeGlb\`), read back with \`readGlb\` (sound, no problems unless stated).
Metres, +Y up, front -Z, origin on the ground at the footprint's centre. Total ${total.toFixed(1)} MB.

| slot | state | file | MB | triangles | box w x h x d (m) | worst remaining fault | stops |
|---|---|---|---|---|---|---|---|
${rows.join("\n")}

## Stops (calls that could not state what the slot needs)

${fs.readFileSync(path.join(OUT, "stops.md"), "utf8")}
`;
fs.writeFileSync(path.join(OUT, "delivery.md"), md);
console.log(`delivery.md: ${rows.length} rows, ${total.toFixed(1)} MB`);
