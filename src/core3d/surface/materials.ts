// Materials as named things: base colour, roughness, metallic, optional emissive, optional glass
// and clear coat, each a set of numbers an agent changes. A few named starting materials are only
// defaults to start from. An assignment puts one material on what a selector or a query names
// ("every boss", "all chamfers on body X") in one statement. The glTF extensions a material needs
// are listed for the exporter.

import { parseColor } from "../../base/color.js";
import type { Selector } from "./select.ts";

/** "#rrggbb" (or any CSS colour) or [r, g, b] from 0 to 1. */
export type Colour = string | [number, number, number];

export interface Material {
  colour: Colour;
  /** 0 (mirror) to 1 (chalk). */
  roughness: number;
  /** 0 (paint, plastic) to 1 (bare metal). */
  metallic: number;
  emissive?: Colour;
  /** Multiplies the emissive colour (glTF KHR_materials_emissive_strength), default 1. */
  emissiveStrength?: number;
  /** See-through: transmission 0..1, index of refraction, thickness in metres, tint. */
  glass?: {
    transmission: number;
    ior?: number;
    thickness?: number;
    tint?: Colour;
  };
  /** A clear lacquer over the paint: strength 0..1 and its own roughness. */
  clearcoat?: { factor: number; roughness?: number };
}

/** A material by preset name with changes, or written out whole. */
export type MaterialSpec = string | (Partial<Material> & { from?: string });

/** Named starting materials. Only defaults: change any number. */
export const MATERIALS: Record<string, Material> = {
  painted_metal: {
    colour: "#4a4f55",
    roughness: 0.45,
    metallic: 0,
    clearcoat: { factor: 0.3, roughness: 0.3 },
  },
  bare_metal: { colour: "#b9bdc2", roughness: 0.28, metallic: 1 },
  anodised: { colour: "#2c2f33", roughness: 0.4, metallic: 0.8 },
  polymer_matte: { colour: "#2a2b2d", roughness: 0.8, metallic: 0 },
  rubber: { colour: "#1e1f21", roughness: 0.95, metallic: 0 },
  glass: {
    colour: "#dfe8ee",
    roughness: 0.05,
    metallic: 0,
    glass: { transmission: 0.9, ior: 1.5, thickness: 0.002 },
  },
  emissive_screen: {
    colour: "#0c1014",
    roughness: 0.2,
    metallic: 0,
    emissive: "#3fc8ff",
    emissiveStrength: 2,
  },
};

export interface Assignment extends Selector {
  /** Its own id, so it can be changed or removed (default: the material's name and a number). */
  id?: string;
  material: MaterialSpec;
}

const in01 = (v: unknown) => typeof v === "number" && v >= 0 && v <= 1;

/** A material from its spec: a preset by name, a named material of the asset, or numbers. */
export function materialOf(
  spec: MaterialSpec,
  named: Record<string, MaterialSpec> = {},
  seen: string[] = [],
): Material & { name: string } {
  if (typeof spec === "string") {
    if (seen.includes(spec))
      throw new Error(
        `material "${spec}" is defined from itself (${seen.join(" -> ")})`,
      );
    if (named[spec])
      return { ...materialOf(named[spec], named, [...seen, spec]), name: spec };
    const p = MATERIALS[spec];
    if (!p)
      throw new Error(
        `material "${spec}" is not one of ${[...Object.keys(named), ...Object.keys(MATERIALS)].join(", ")}; or give { colour, roughness, metallic }`,
      );
    return { ...structuredClone(p), name: spec };
  }
  const base = spec.from ? materialOf(spec.from, named, seen) : null;
  const { from: _from, ...own } = spec;
  const m = { ...(base ?? {}), ...own } as Material & { name?: string };
  const what = `material${base ? ` from "${base.name}"` : ""}`;
  if (m.colour === undefined)
    throw new Error(`${what}: give colour (e.g. "#3a3d40") or from: a preset`);
  parseColourOrThrow(m.colour, what);
  if (m.roughness === undefined) m.roughness = 0.6;
  if (m.metallic === undefined) m.metallic = 0;
  if (!in01(m.roughness))
    throw new Error(`${what}: roughness ${m.roughness} must be 0 to 1`);
  if (!in01(m.metallic))
    throw new Error(`${what}: metallic ${m.metallic} must be 0 to 1`);
  if (m.emissive !== undefined) parseColourOrThrow(m.emissive, what);
  if (m.emissiveStrength !== undefined && !(m.emissiveStrength >= 0))
    throw new Error(
      `${what}: emissiveStrength ${m.emissiveStrength} must be 0 or more`,
    );
  if (m.glass && !in01(m.glass.transmission))
    throw new Error(
      `${what}: glass transmission ${m.glass.transmission} must be 0 to 1`,
    );
  if (m.clearcoat && !in01(m.clearcoat.factor))
    throw new Error(
      `${what}: clearcoat factor ${m.clearcoat.factor} must be 0 to 1`,
    );
  return {
    ...(m as Material),
    name: base ? `${base.name}*` : (m.name ?? "custom"),
  };
}

function parseColourOrThrow(c: Colour, what: string) {
  if (Array.isArray(c)) {
    if (c.length !== 3 || !c.every(in01))
      throw new Error(`${what}: colour [r, g, b] takes numbers from 0 to 1`);
    return;
  }
  parseColor(c);
}

/**
 * The glTF extensions the exporter writes for a material (`backends/gltf.ts`). Clear coat:
 * glTFast on URP reads its factor and roughness only, Godot 4 does not import it.
 */
export function materialExtensions(m: Material): string[] {
  const out: string[] = [];
  if (m.emissive !== undefined && (m.emissiveStrength ?? 1) !== 1)
    out.push("KHR_materials_emissive_strength");
  if (m.glass) {
    out.push("KHR_materials_transmission");
    if (m.glass.ior !== undefined) out.push("KHR_materials_ior");
    if (m.glass.thickness) out.push("KHR_materials_volume");
  }
  if (m.clearcoat) out.push("KHR_materials_clearcoat");
  return out;
}

/** One line per starting material, for the help and the reply to an unknown name. */
export function materialsLine(): string {
  return Object.entries(MATERIALS)
    .map(
      ([n, m]) =>
        `${n} (${m.colour}, roughness ${m.roughness}, metallic ${m.metallic}${m.glass ? ", glass" : ""}${m.emissive ? ", emissive" : ""})`,
    )
    .join("; ");
}
