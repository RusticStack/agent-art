// Scene export (package E1): next to the instanced glb, a manifest <name>.scene.json the runtime can
// stream from (zones, bounds, instance sets, paths, regions, walkable placements), and with named
// zones one glb per zone (<name>.<zone>.glb; root parts and placements outside every zone go to
// <name>.rest.glb).
import fs from 'node:fs';
import path from 'node:path';
import { pointInPoly } from './geom.js';
import { sceneReport } from './report.js';

const r3 = (v) => +(+v).toFixed(3);
const PLACEMENTS_CAP = 1000;

/**
 * Write the manifest (and zone files). assemble(zone) -> {glb, stats} for one zone (assembleGLB with
 * a zone filter). -> reply fields {scene_manifest, zones?}
 */
export function sceneExport(def, built, { file, assemble, socketNames = null, atlas = {} }) {
  // socket node names as the export wrote them (exact in smooth, socket_<name> in pixel), in socket marker order
  const sockMarks = (built.markers || []).filter((k) => k.kind === 'socket' && k.data?.socket);
  const nodeOf = new Map(sockMarks.map((k, i) => [`${k.data.placement}|${k.data.model_socket}`, socketNames?.[i] ?? `socket_${k.data.socket}`]));
  const S = built.scene, upm = S.upm, m = (v) => r3(v / upm);
  const base = file.replace(/\.glb$/i, '');
  const rep = sceneReport(built, def, { issues: false, ...atlas }).summary;
  const zones = [];
  if (S.spec.zones.length && built.instances.length) { // zone files need the instanced build (not instances:false)
    const zoneAt = (x, z) => { const zn = S.spec.zones.find((q) => pointInPoly(x, z, q.poly)); return zn ? zn.name : 'rest'; };
    const zoneOf = (it) => zoneAt(it.matrix[3], it.matrix[11]);
    const names = [...S.spec.zones.map((q) => q.name), 'rest'];
    for (const zn of names) {
      const count = built.instances.filter((it) => zoneOf(it) === zn).length;
      if (!count && !(zn === 'rest' && built.mesh.triangles)) continue;
      const out = assemble({ name: zn, keep: (it) => zoneOf(it) === zn, keepPos: (p) => zoneAt(p[0], p[2]) === zn, root: zn === 'rest' });
      const zf = `${base}.${zn}.glb`;
      fs.writeFileSync(zf, out.glb);
      const poly = S.spec.zones.find((q) => q.name === zn)?.poly;
      zones.push({ name: zn, file: path.basename(zf), instances: count, triangles: out.stats.triangles, bytes: out.glb.length, bounds_m: out.stats.bounds, ...(poly ? { polygon_m: poly.map(([x, z]) => [m(x), m(z)]) } : { note: 'root parts and placements outside every zone' }) });
    }
  }
  const sets = new Map();
  for (const it of built.instances) {
    const k = it.model;
    if (!sets.has(k)) sets.set(k, { model: k, count: 0, triangles_each: it.mesh.triangles });
    sets.get(k).count++;
  }
  const manifest = {
    name: def.name, file: path.basename(file), generator: 'agent-art', units: 'metres', note: 'Scene manifest: stream zones by bounds, instance sets are EXT_mesh_gpu_instancing nodes <model>_set (three.js InstancedMesh); paths / regions are plan polylines and polygons [x, z] in metres',
    bounds_m: rep.bounds_m, triangles: rep.triangles, draw_calls: rep.draw_calls, objects: rep.objects,
    sets: [...sets.values()],
    ...(zones.length ? { zones } : {}),
    paths: S.spec.paths.map((p) => ({ name: p.name, width_m: m(p.width), walkable: p.walkable, points_m: p.pts.map(([x, z]) => [m(x), m(z)]) })),
    regions: S.spec.regions.map((r) => ({ name: r.name, polygon_m: r.poly.map(([x, z]) => [m(x), m(z)]) })),
    walkable: S.objects.filter((o) => o.walkable).map((o) => o.name),
    ...(S.spec.environment ? { environment: S.spec.environment } : {}),   // E6: createEnvironment(manifest.environment) in packages/three
    ...(S.spec.vista ? { vista: S.spec.vista } : {}),
    ...(S.spec.leaves ? { leaves: S.spec.leaves } : {}),   // E5: createLeaves(scene, manifest.leaves) in packages/three   // E7: createVista(scene, env, manifest.vista) in packages/three
    sockets: S.markers.map((k) => ({ node: nodeOf.get(`${k.data.placement}|${k.data.model_socket}`) ?? `socket_${k.data.socket}`, placement: k.data.placement, socket: k.data.model_socket, at_m: k.pos.map(m) })),
    ...(S.objects.length > PLACEMENTS_CAP ? { placements_note: `${S.objects.length} placements: the first ${PLACEMENTS_CAP} are listed here; every one is in the glb (instance sets, extras.names)` } : {}),
    placements: S.objects.slice(0, PLACEMENTS_CAP).map((o) => ({ name: o.name, model: o.model, at_m: [o.M[3], o.M[7], o.M[11]].map(m), yaw: r3((Math.atan2(o.M[2], o.M[10]) * 180) / Math.PI), ...(o.walkable ? { walkable: true } : {}) })),
  };
  const mf = `${base}.scene.json`;
  fs.writeFileSync(mf, JSON.stringify(manifest, null, 1));
  return { scene_manifest: mf, scene_triangles: { unique: rep.triangles.unique, drawn: rep.triangles.drawn }, draw_calls: rep.draw_calls, ...(zones.length ? { zones: zones.map((z) => ({ name: z.name, file: z.file, instances: z.instances, triangles: z.triangles, bytes: z.bytes })) } : {}) };
}
