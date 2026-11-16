// Tile materials: a periodic rectangle of stated real size, stated layers, baked maps that tile.
// Importing this file registers every layer kind (fill, noise, cells, grain, ribs, bark, scatter
// and the built families) and the card atlas.
export {
  bakeTileDoc,
  kindExample,
  kindNames,
  type TileDoc,
  type TileDocResult,
  type TileLayer,
  type TileMask,
} from "./doc.ts";
export {
  bakeTile,
  tilePngs,
  type TileBakeResult,
  type TileMaps,
} from "./bake.ts";
export { makeField, makeGrid, type TileField } from "./field.ts";
export { decodeGrey16, encodePng } from "./png.ts";
import "./patterns.ts";
import "./scatter.ts";
import "./families.ts";
import "./wood.ts";
import "./ground.ts";
import "./pieces.ts";
import "./fibrebark.ts";
import "./weather.ts";
export * from "./atlas.ts";
