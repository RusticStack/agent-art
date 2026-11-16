// Materials on a look sheet: which triangle wears which material, and the numbers the studio
// page draws it with (base colour, roughness, metallic, clear coat, transmission with a tint,
// emissive). Materials are the surface layer's (`surface/materials.ts`); the look adds three
// starting points of its own (gloss paint, satin, emissive). Every preset is only a default.
import {
  MATERIALS,
  materialOf,
  type Material,
  type MaterialSpec,
} from "../surface/materials.ts";
import { regionMatches, type Mesh } from "./mesh.ts";

type V3 = [number, number, number];

/**
 * The look's starting materials beside the surface layer's (`bare_metal`, `rubber`, `glass`,
 * `anodised`, `polymer_matte`, `painted_metal`, `emissive_screen`). Only defaults.
 */
export const LOOK_MATERIALS: Record<string, MaterialSpec> = {
  /** Glossy paint: a clear lacquer over a smooth paint. */
  gloss_paint: {
    colour: "#7a7f86",
    roughness: 0.3,
    metallic: 0,
    clearcoat: { factor: 1, roughness: 0.04 },
  },
  /** Satin: a soft sheen, highlights wide and dim. */
  satin: { colour: "#3a3c40", roughness: 0.5, metallic: 0 },
  /** A light that glows (lamps, screens, engine glow). */
  emissive: { from: "emissive_screen" },
};

/** The six names the help lists first; any surface preset works too. */
export const LOOK_PRESET_NAMES = [
  "gloss_paint",
  "satin",
  "bare_metal",
  "rubber",
  "glass",
  "emissive",
];

/** One material as the studio page takes it: linear numbers, sRGB colours. */
export type WireMaterial = {
  name: string;
  colour: V3;
  roughness: number;
  metallic: number;
  clearcoat: number;
  clearcoatRoughness: number;
  transmission: number;
  ior: number;
  thickness: number;
  tint: V3 | null;
  emissive: V3 | null;
  emissiveStrength: number;
};

export type MaterialsOptions = {
  /** The document's named materials (name to a preset with changes, or numbers). */
  materials?: Record<string, MaterialSpec>;
  /** Materials put on bodies or regions by name (later entries win over earlier ones and over a region's own). */
  assign?: { region: string | string[]; material: MaterialSpec }[];
};

function rgb(c: Material["colour"]): V3 {
  if (Array.isArray(c)) return [c[0], c[1], c[2]];
  const s = String(c).trim();
  const m6 = /^#([0-9a-f]{6})$/i.exec(s);
  const m3 = /^#([0-9a-f]{3})$/i.exec(s);
  if (m6)
    return [0, 2, 4].map(
      (i) => parseInt(m6[1].slice(i, i + 2), 16) / 255,
    ) as V3;
  if (m3)
    return [0, 1, 2].map((i) => parseInt(m3[1][i].repeat(2), 16) / 255) as V3;
  throw new Error(
    `look: material colour ${JSON.stringify(c)} must be "#rrggbb", "#rgb" or [r, g, b] from 0 to 1`,
  );
}

/**
 * Named materials with every refinement of a preset of their own name resolved: `rubber: { from:
 * "rubber", colour }` means the preset rubber with that colour (the surface layer would read it as
 * defined from itself). A name that is no preset keeps its `from` (and is refused as before).
 */
export function refinedNamed(
  named: Record<string, MaterialSpec>,
): Record<string, MaterialSpec> {
  const out: Record<string, MaterialSpec> = {};
  for (const [k, spec] of Object.entries(named)) {
    const from =
      typeof spec === "object" && spec && spec.from
        ? String(spec.from).trim().replace(/\s+/g, "_")
        : null;
    if (from === k && (LOOK_MATERIALS[k] || MATERIALS[k])) {
      const { name: _n, ...preset } = materialOf(k, LOOK_MATERIALS);
      const { from: _f, ...own } = spec as Exclude<MaterialSpec, string>;
      out[k] = { ...preset, ...own };
    } else out[k] = spec;
  }
  return out;
}

/** A material by spec as the page draws it. Names with spaces ("gloss paint") are read with underscores. */
export function wireMaterial(
  spec: MaterialSpec,
  named0: Record<string, MaterialSpec> = {},
): WireMaterial {
  const named = refinedNamed(named0);
  const all = { ...LOOK_MATERIALS, ...named };
  const norm = (s: MaterialSpec): MaterialSpec =>
    typeof s === "string" && !all[s] ? s.trim().replace(/\s+/g, "_") : s;
  let m: Material & { name: string };
  try {
    const s = norm(spec);
    m = materialOf(
      typeof s === "object" && s.from
        ? { ...s, from: String(norm(s.from)) }
        : s,
      all,
    );
  } catch (e) {
    throw new Error(
      `look: ${(e as Error).message} (look presets: ${LOOK_PRESET_NAMES.join(", ")})`,
    );
  }
  const g = m.glass;
  return {
    name: m.name,
    colour: rgb(m.colour),
    roughness: m.roughness,
    metallic: m.metallic,
    clearcoat: m.clearcoat?.factor ?? 0,
    clearcoatRoughness: m.clearcoat?.roughness ?? 0.05,
    transmission: g?.transmission ?? 0,
    ior: g?.ior ?? 1.5,
    thickness: g?.thickness ?? 0,
    tint: g?.tint !== undefined ? rgb(g.tint) : null,
    emissive: m.emissive !== undefined ? rgb(m.emissive) : null,
    emissiveStrength: m.emissiveStrength ?? 1,
  };
}

/** The material of a region name: the last assignment naming it, its `~material`, or the mesh's own. */
export type MaterialsOnMesh = {
  list: WireMaterial[];
  /** Per triangle: index into `list` plus 1; 0 for none (drawn as before). */
  of: Uint32Array;
  /** Triangles per material, in `list` order. */
  count: number[];
  none: number;
  /** Names that matched nothing, or materials that are not known. */
  skipped: string[];
  /** A region's own material (`~name` or `regionMaterials`) that could not be made: why, and the triangles drawn without it. */
  refused: { material: string; why: string; triangles: number }[];
};

export function materialsOnMesh(
  mesh: Mesh,
  o: MaterialsOptions,
): MaterialsOnMesh {
  const T = mesh.indices.length / 3;
  const names = mesh.regionNames ?? [];
  const named = o.materials ?? {};
  const list: WireMaterial[] = [];
  const index = new Map<string, number>();
  const skipped: string[] = [];
  const add = (spec: MaterialSpec): number => {
    const key = JSON.stringify(spec);
    let i = index.get(key);
    if (i === undefined) {
      i = list.length;
      list.push(wireMaterial(spec, named));
      index.set(key, i);
    }
    return i;
  };
  // per region: its own material first, assignments over it
  const byRegion = new Int32Array(names.length).fill(-1);
  // a region's own material that cannot be made is drawn without one, and said so (never silent)
  const refusedOf = new Map<string, { why: string; regions: Set<number> }>();
  names.forEach((r, k) => {
    const t = r.lastIndexOf("~");
    const own = t >= 0 ? r.slice(t + 1) : mesh.regionMaterials?.[r];
    if (!own) return;
    try {
      byRegion[k] = add(own);
    } catch (e) {
      const key = String(own);
      let f = refusedOf.get(key);
      if (!f)
        refusedOf.set(
          key,
          (f = { why: (e as Error).message, regions: new Set() }),
        );
      f.regions.add(k);
    }
  });
  for (const a of o.assign ?? []) {
    const want = Array.isArray(a.region) ? a.region : [a.region];
    if (!mesh.region || !mesh.regionNames)
      throw new Error(
        "look: assign by region needs a mesh with regions (use fromRegionMesh)",
      );
    const i = add(a.material);
    for (const n of want) {
      let hit = false;
      names.forEach((r, k) => {
        if (regionMatches(r, n)) {
          byRegion[k] = i;
          hit = true;
        }
      });
      if (!hit) skipped.push(`assign ${n}`);
    }
  }
  const of = new Uint32Array(T);
  const count = new Array(list.length).fill(0);
  let none = 0;
  const refusedTris = new Map<string, number>();
  for (let t = 0; t < T; t++) {
    const k = mesh.region ? byRegion[mesh.region[t]] : -1;
    if (k === undefined || k < 0) {
      none++;
      if (mesh.region)
        for (const [m, f] of refusedOf)
          if (f.regions.has(mesh.region[t]))
            refusedTris.set(m, (refusedTris.get(m) ?? 0) + 1);
      continue;
    }
    of[t] = k + 1;
    count[k]++;
  }
  const refused = [...refusedOf].map(([material, f]) => ({
    material,
    why: f.why,
    triangles: refusedTris.get(material) ?? 0,
  }));
  return { list, of, count, none, skipped, refused };
}

/** The reply line: each material with its numbers and triangles. */
export function materialsText(
  m: MaterialsOnMesh,
  reflect: number,
  environment = false,
): string {
  const r2 = (v: number) => +v.toFixed(2);
  const parts = m.list.map((w, i) => {
    const extra = [
      w.metallic > 0 ? `metallic ${r2(w.metallic)}` : "",
      w.clearcoat > 0 ? `clear coat ${r2(w.clearcoat)}` : "",
      w.transmission > 0
        ? `transmission ${r2(w.transmission)}${w.tint ? " tinted" : ""}`
        : "",
      w.emissive ? `emissive x${r2(w.emissiveStrength)}` : "",
    ].filter(Boolean);
    return `${w.name} ${m.count[i]} triangles (roughness ${r2(w.roughness)}${extra.length ? `, ${extra.join(", ")}` : ""})`;
  });
  // a refused material comes first: those faces are drawn without it
  const refused = m.refused.map(
    (f) =>
      `NOT DRAWN: material ${f.material} on ${f.triangles} triangles (${f.why}); they are drawn as clay. Fix the material, or assign one`,
  );
  return `${refused.length ? `${refused.join("; ")} | ` : ""}materials: ${parts.join("; ") || "none matched"}${m.none ? `; ${m.none} triangles without one (drawn as before)` : ""}; ${environment ? `reflecting the stated environment (strength ${r2(reflect)})` : `reflecting a studio of a soft box over the key, a strip behind and a horizon band (strength ${r2(reflect)})`}`;
}
