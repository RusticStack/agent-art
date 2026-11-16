// N5 kit run (not product code): the forest floor's ground-cover pieces, each from statements
// through the nature tools (branches bodies with ground cut and displacement, sheets for leaves,
// needles, blades and fronds), surfaced with a ground catcher so the occlusion bake darkens the
// contact, exported to the slot contract. Orchestration only: every shape and texel comes from a
// tool call; this file states where pieces lie (seeded placements) and their colours.
// Run: node docs/plans/3d-replan/handover/N5/kit.ts <slot|all> <round>
// with AGENT_ART_HOME set to a temp folder. Output: C:\dev-overflow\claude-tmp\N5\final\.
import * as L from "./lib.ts";
import { FAMILIES, type Variant } from "./pieces.ts";

const which = process.argv[2] ?? "litter_patch_m";
const round = process.argv[3] ?? "r1";
const t0 = performance.now();
const secs = () => +((performance.now() - t0) / 1000).toFixed(0);

const names = (m: any) =>
  [...new Set(m.regions.map((g: any) => g.op))] as string[];

async function family(slot: string) {
  const f = FAMILIES[slot];
  if (!f)
    throw new Error(
      `no slot ${slot}; slots: ${Object.keys(FAMILIES).join(", ")}`,
    );
  const ts = performance.now();
  const sets: L.Set[] = [];
  const nodes: object[] = [];
  let most = 0;
  const sizes: string[] = [];
  for (const v of f.variants as Variant[]) {
    // one-sheet plants: a texel serves both sides, so a ground catcher would darken leaves whose face looks down; their contact shade is a height ramp instead
    const useCatcher = !!v.catcher && !f.sheetContact;
    const bodies = [
      ...v.bodies,
      ...(useCatcher ? [L.catcher(`${v.name}_gnd`, v.catcher!)] : []),
    ];
    const parts: any[] = [];
    if (bodies.length) parts.push(L.craft(`${slot}_${v.name}`, bodies).mesh);
    if (v.zbodies?.length)
      parts.push(L.craftZ(`${slot}_${v.name}_z`, v.zbodies).mesh);
    const r = {
      mesh: parts.length === 1 ? parts[0] : L.concat(parts.map((m) => ({ m }))),
    };
    const bnames = names(r.mesh).filter((b) => b !== `${v.name}_gnd`);
    const s = L.surface(`${slot}_${v.name}`, {
      mesh: r.mesh,
      materials: { [f.material]: f.def },
      assign: [{ id: "m", material: f.material, body: bnames }],
      layers: f
        .layers(v, bnames)
        .map((l: any) =>
          l.id === "contact" && f.sheetContact
            ? {
                ...l,
                opacity: 0.75,
                mask: {
                  height: { axis: "y", from: -1, to: 0 },
                  soft: f.sheetContact,
                },
              }
            : l,
        ),
      size: v.size ?? f.size ?? 512,
      ...(useCatcher ? { catcher: `${v.name}_gnd` } : {}),
    });
    const t = L.tris(s.mesh);
    most = Math.max(most, t);
    const b = L.box(L.pick(s.mesh, () => true));
    sizes.push(`${v.name} ${b.size.join("x")} m ${t} tris`);
    L.say(`${slot} ${v.name}: ${t} triangles, box ${b.size.join(" x ")} m`);
    sets.push({ s, material: f.material, set: v.name });
    nodes.push({ name: v.name, bodies: bnames, pivot: [0, 0, 0] });
  }
  const e = L.exportKit(slot, sets, {
    nodes,
    ...(f.sway ? { colour: f.sway, sway: [f.material] } : {}),
  });
  const pv = L.previewApart(`${slot}-apart.glb`, sets, f.gap, f.perRow ?? 99);
  await L.familySheet(slot, round, pv, f.views, f.closes ?? [], f.cols ?? 2);
  L.deliver(slot, {
    state: f.state ?? "done",
    family: f.family,
    what: f.what,
    file: `kit/${slot}.glb`,
    nodes: (f.variants as Variant[]).map((v) => v.name).join(" "),
    mb: +e.mb.toFixed(2),
    tris: `${e.tris} in all, largest variant ${most}`,
    budget: f.budget,
    densityClass: f.densityClass,
    sway: f.sway ? "R = sway weight" : "none",
    material: f.material,
    sizes: sizes.join("; "),
    secs: +((performance.now() - ts) / 1000).toFixed(0),
    ...(f.fault ? { fault: f.fault } : {}),
  });
}

const list = which === "all" ? Object.keys(FAMILIES) : which.split(",");
for (const slot of list) await family(slot);
await L.closeStudio();
L.saveLog(`${which.replace(/,/g, "+").slice(0, 60)}-${round}`);
console.log(`done ${which} ${round} in ${secs()} s`);
