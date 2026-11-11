// Critique check registry. A check is a module whose default export is
//   { id, title, geometry?: true (pixel style: reported as info, no score loss), cost?: "text",
//     max_triangles?: n, applies(ctx) -> true | "why not", run(ctx) -> {issues, metrics, penalty?} }
// Issues: {severity, part?|parts?, copy?|copies?, where?:{at}|{bbox}, measure:{numbers}, message,
// _key, _labels, _gen() -> {cands, advice}, _rank?, _weight?, _shape?}: the critique (../index.js)
// verifies the candidates of the issues it shows and writes fix, fix_kind, apply?, verified?. id
// defaults to the check id; _rank orders issues inside the check, bigger first; _weight replaces the
// default score weight of the issue (15 per error, 5 per warning, 0 per info); _shape groups alike
// issues ("x37 similar"). Long loops call ctx.tick() (it stops the check at the time budget).
// The context is critiqueContext() in ../context.js (parts,
// pieces = mirror / array copies, ctx.pi(t) with boolean cutters folded into their targets);
// exact triangle queries are in ../geom.js.
//
// Adding a check (P0.7 surface checks, P0.8 reference): a file here and one line below.
import sharpEdges from './sharp_edges.js';
import interpenetration from './interpenetration.js';
import floating from './floating.js';
import zFighting from './z_fighting.js';
import openMesh from './open_mesh.js';
import style from './style.js';

// (style, G1: runs only for a smooth model in an art_project with a 3D style; index.js leaves it out
// of the default list otherwise, so other models' replies are unchanged)
export const CHECKS = [
  sharpEdges,
  interpenetration,
  floating,
  zFighting,
  openMesh,
  style,
];
/** The checks every model gets (the default list); ALL_CHECK_IDS adds the project-only style check. */
export const ALL_CHECK_IDS = CHECKS.map((c) => c.id);
export const CHECK_IDS = ALL_CHECK_IDS.filter((id) => id !== 'style');
