// Critique check registry. A check is a module whose default export is
//   { id, title, geometry?: true (pixel style: reported as info, no score loss), cost?: "text",
//     max_triangles?: n, applies(ctx) -> true | "why not", run(ctx) -> {issues, metrics, penalty?} }
// Issues: {severity, part?|parts?, where?:{at}|{bbox}, measure:{numbers}, message, fix, _rank?}
// (id defaults to the check id; _rank orders issues inside the check, bigger first). penalty
// (0..35) replaces the default score loss (15 per error, 5 per warning). The context is
// critiqueContext() in ../context.js.
//
// Adding a check (P0.7 surface checks, P0.8 reference): a file here and one line below.
import sharpEdges from './sharp_edges.js';
import interpenetration from './interpenetration.js';
import floating from './floating.js';
import zFighting from './z_fighting.js';
import openMesh from './open_mesh.js';

export const CHECKS = [
  sharpEdges,
  interpenetration,
  floating,
  zFighting,
  openMesh,
];
export const CHECK_IDS = CHECKS.map((c) => c.id);
