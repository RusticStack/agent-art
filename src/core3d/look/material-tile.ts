// The material tile: one sheet with one labelled swatch per material, each a small block with
// chamfered edges (faceted) and a ball on it (round), in the materials studio. An agent checks
// "does this read as rubber" here before a whole build. Metres; Y up.
import type { MaterialSpec } from "../surface/materials.ts";
import { LOOK_PRESET_NAMES } from "./materials.ts";
import type { Studio, Sheet, SheetOptions, ViewInput } from "./sheet.ts";
import { ball, bevelBox, join, type Part } from "./swatch.ts";

export type MaterialTileOptions = {
  /** The document's named materials; each is one swatch (default: the six look presets). */
  materials?: Record<string, MaterialSpec>;
  /** Which of them, in this order (default all). */
  names?: string[];
  /** Tile side in pixels (default 700). */
  tile?: number;
  columns?: number;
  /** The light (default the flat studio). */
  look?: SheetOptions["look"];
  /** Strength of the reflections (default 1). */
  reflect?: number;
  /** A stated surround (preset or soft boxes), as on a sheet. */
  environment?: SheetOptions["environment"];
  /** The tone curve, as on a sheet (default roll-off with an environment). */
  tone?: SheetOptions["tone"];
  exposure?: SheetOptions["exposure"];
  surround?: SheetOptions["surround"];
  /**
   * Fit check: a material's swatch (block and ball) against a picture region of that material;
   * the reply's `fit` gives the mean colour and lightness spread of both.
   */
  fit?: {
    material: string;
    picture: NonNullable<SheetOptions["fit"]>[number]["picture"];
  }[];
};

const SPACING = 0.5;

/** The swatch: a 80 x 50 x 60 mm block with 6 mm chamfers and a 22 mm ball on its top. */
function swatch(name: string, x: number): Part[] {
  return [
    bevelBox(`${name}:block`, [x, 0.025, 0], [0.08, 0.05, 0.06], 0.006),
    ball(`${name}:ball`, [x + 0.012, 0.072, 0.004], 0.022, 40),
  ];
}

/**
 * One sheet of swatches, a tile per material labelled by its name; the sheet's `materials` line
 * gives each material's numbers. Uses a `Studio` the caller keeps open.
 */
export async function materialTile(
  studio: Studio,
  o: MaterialTileOptions = {},
): Promise<Sheet & { names: string[] }> {
  const named = o.materials ?? {};
  const names =
    o.names ??
    (Object.keys(named).length ? Object.keys(named) : LOOK_PRESET_NAMES);
  if (!names.length)
    throw new Error(
      "look: a material tile needs materials (the document's named materials or names of presets)",
    );
  // a region name may not carry ":" or "." of its own: the swatch's name is its index
  const parts = names.flatMap((_, i) => swatch(`m${i}`, i * SPACING));
  const mesh = join(parts);
  const views: ViewInput[] = names.map((n, i) => ({
    name: n,
    camera: {
      fov: 20,
      position: [i * SPACING + 0.16, 0.2, 0.3],
      target: [i * SPACING, 0.04, 0],
    },
  }));
  const fit = (o.fit ?? []).map((f) => {
    const i = names.indexOf(f.material);
    if (i < 0)
      throw new Error(
        `look: fit material "${f.material}" is not on the tile (${names.join(", ")})`,
      );
    return {
      name: f.material,
      region: `m${i}`,
      picture: f.picture,
      view: f.material,
    };
  });
  const s = await studio.sheet(mesh, {
    views,
    tile: o.tile ?? 700,
    columns: o.columns ?? Math.min(3, names.length),
    edges: false,
    look: o.look ?? "flat_studio",
    materials: named,
    assign: names.map((n, i) => ({ region: `m${i}`, material: n })),
    reflect: o.reflect,
    ...(o.environment !== undefined ? { environment: o.environment } : {}),
    ...(o.tone !== undefined ? { tone: o.tone } : {}),
    ...(o.exposure !== undefined ? { exposure: o.exposure } : {}),
    ...(o.surround !== undefined ? { surround: o.surround } : {}),
    ...(fit.length ? { fit } : {}),
  });
  return { ...s, names };
}
