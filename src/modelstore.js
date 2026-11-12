// The model store accessor for op modules that modelops.js itself mounts (blueprintops.js, figureops.js). Importing
// modelDefs from modelops.js made an import cycle, so those modules failed when loaded on their own (limit X5).
// modelops.js provides the real accessor when it loads; the app always loads it first.
let defs = null;
/** Called once by modelops.js. */
export function provideModelDefs(f) { defs = f; }
/** The model definitions of an engine (name -> definition), as modelops.js modelDefs. */
export function modelDefs(engine) {
  if (!defs) throw new Error('the model store is not loaded: import src/modelops.js (or src/engine.js) first');
  return defs(engine);
}
let builder = null;
/** DS1: modelops.js provides its build (a design sheet renders the built model under a view). */
export function provideModelBuild(f) { builder = f; }
/** The built model of a definition (as modelops.js build), or null when the store is not loaded. */
export function buildModel(engine, def) { return builder ? builder(engine, def) : null; }
