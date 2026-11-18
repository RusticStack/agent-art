// P7.11 exploration (development time): bone names, landmarks and leaf regions of the wear body.
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";

const b = wearBody("male", { correctives: false });
console.log("bones", b.skeleton.bones.map((x) => `${x.name}`).join(" "));
console.log("leaves", b.leafNames.join(" "));
console.log("landmarks", b.base.landmarks.map((l: { name: string }) => l.name).join(" "));
console.log("faces", b.triangles.length / 3, "verts", b.positions.length / 3);
