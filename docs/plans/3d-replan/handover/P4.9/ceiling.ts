import { hardKeyLook, lookSteps, flatStudioCeiling } from "../../../../../src/core3d/surface/hardkey.ts";
for (const dir of [[0, 1, 0], [0.64, 0.77, 0], [0.25, 0.9, -0.35], [0.77, 0.64, 0], [0.97, 0.26, 0]] as [number, number, number][]) {
  const r = hardKeyLook({ dir, steps: { toward: 185, side: 68 }, colour: "#9a9ca0" });
  console.log(JSON.stringify(dir), "flat ceiling", JSON.stringify(flatStudioCeiling({ dir }, 185)), "flat now", JSON.stringify(lookSteps({ dir }, "#9a9ca0")));
  console.log("  ", r.text.slice(0, 200));
}
