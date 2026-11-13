// List the skeleton and the clips of an animation library file (glTF/GLB) and compare its joint
// names with a character file and with the human-maker skeleton.
// Usage: node inspect-clips.mjs <library.glb> <character.gltf> <skeleton.mhskel> <output.json>
import fs from 'node:fs';
import * as L from './lib.mjs';

const [libFile, charFile, mhskel, outFile] = process.argv.slice(2);
const lib = L.readGltf(libFile).json;
const chr = L.readGltf(charFile).json;
const libJoints = lib.skins?.[0]?.joints.map((j) => lib.nodes[j].name) || [];
const chrJoints = chr.skins[0].joints.map((j) => chr.nodes[j].name);
const clips = (lib.animations || []).map((a) => {
  let len = 0;
  for (const s of a.samplers) { const acc = lib.accessors[s.input]; len = Math.max(len, acc.max?.[0] || 0); }
  return { name: a.name, seconds: +len.toFixed(2), channels: a.channels.length };
});
const mh = Object.keys(JSON.parse(fs.readFileSync(mhskel, 'utf8')).bones);
const out = {
  libraryJoints: libJoints.length,
  libraryJointNames: libJoints,
  sameNamesAsCharacter: libJoints.length === chrJoints.length && libJoints.every((n) => chrJoints.includes(n)),
  onlyInLibrary: libJoints.filter((n) => !chrJoints.includes(n)),
  onlyInCharacter: chrJoints.filter((n) => !libJoints.includes(n)),
  meshesInLibrary: (lib.meshes || []).map((m) => m.name),
  clips: clips.length,
  clipList: clips,
  humanMakerBones: mh.length,
};
fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
console.log(JSON.stringify({ ...out, clipList: clips.map((c) => `${c.name} ${c.seconds}s`).join(', '), libraryJointNames: libJoints.join(' ') }, null, 1));
