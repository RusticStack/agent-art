// K3 trial: a giant trunk as a rails body (a closed ring of rails, sections in metres along z).
const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { buildCraft } = await import(S("soft/craft.ts"));
const { MeshKernel } = await import(S("kernel/mesh/index.ts"));
const { createDoc } = await import(S("doc/index.ts"));
const { refsOf } = await import(S("ref/refset.ts"));
const k = await MeshKernel.load();
const refs = refsOf(createDoc({ name: "t" }).doc);
const N = 20;
const sec = (z: number) => {
  const pts = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const r = 2.4 * (1 + 0.6 * Math.exp(-z / 3) * Math.max(0, Math.cos(5 * a)));
    pts.push({ name: `p${i}`, x: r * Math.cos(a), y: r * Math.sin(a) });
  }
  return { at: z, unit: "m", points: pts };
};
const r = buildCraft(
  "t",
  {
    bodies: [
      {
        name: "trunk",
        kind: "rails",
        spec: {
          rails: [],
          mirror: false,
          sections: [0, 2, 5, 10, 30, 60].map(sec),
          material: "bark",
        },
      },
    ],
    join: false,
    compare: "none",
  } as never,
  { refs, kernel: k },
);
console.log(r.report.join("\n").slice(0, 3000));
console.log(r.mesh.triangles.length / 3, r.mesh.check);
