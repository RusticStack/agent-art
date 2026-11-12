// Material sharing for places (F2.5): a ground part's plain strip that has the same colour as a paving strip uses the paving
// material, so a terrace does not pay two materials for one colour (a platform edge in @trim and the paving joints in @trim).
import { Mesh } from '../model/mesh.js';

/** The part types whose plain materials may take a paving strip's (flat rims, edges and floors lying on or in the ground). */
const SHARE_TYPES = new Set(['platform', 'pool', 'channel', 'fountain', 'planter_bed', 'deck', 'kerb']);

/**
 * A plain group (one colour, no finish) of ground parts whose colour also exists as a paving strip (pave level 2) in this
 * mesh is moved onto that strip's material. The strip's polygon offset (a few depth steps toward the camera, no slope term)
 * is harmless on a rim or a floor and keeps its depth against the paving. Plates (pave level 1) are never shared: the
 * surface under a plate must stay without the offset. Returns the number of materials removed. Pure re-keying: positions,
 * faces and part indices are untouched.
 */
export function sharePaveStrips(mesh, def) {
  const twins = new Map();
  for (const g of mesh.groups.values()) if (!g.overlay && g.tex.material?.pave === 2) twins.set(g.tex.imageKey ?? g.tex.key, g.tex);
  if (!twins.size) return 0;
  const to = new Map();
  for (const [k, g] of mesh.groups) {
    const t = g.tex;
    if (g.overlay || t.material || t.pbr || t.normal || !g.faces || !g.faces.length) continue;
    const twin = twins.get(t.imageKey ?? t.key);
    if (!twin || twin.key !== `${t.key}|pave2`) continue;
    if (!g.faces.every((f) => SHARE_TYPES.has(def.parts[f.pi]?.type))) continue;
    to.set(k, twin);
  }
  if (!to.size) return 0;
  for (const [k, twin] of to) {
    const g = mesh.groups.get(k);
    mesh.groups.delete(k);
    mesh.add({ groups: new Map([[k, { ...g, tex: twin }]]) });
  }
  return to.size;
}
