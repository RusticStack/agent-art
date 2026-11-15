// deck round 3: round 1's deck plus the wing root's top (nac_top) dropped under the shoulder, so the shoulder is a rim over a fall to the wing (front picture: rim x 1.30 y 0.68; wing root top about y 0.55 at x 1.9)
const d1 = require("./deck-slope.cjs");
const DROP = +(process.env.DROP ?? 0.13);
module.exports = {
  ...d1,
  edit(doc) {
    d1.edit(doc);
    const h = doc.bodies.find((b) => b.name === "hull").spec;
    const out = [];
    for (const s of h.sections) {
      if (s.at < -2.4 || s.at > 0.9) continue;
      const P = (n) => s.points.find((p) => p.name === n);
      const nt = P("nac_top"),
        sh = P("shoulder");
      if (nt.x < sh.x + 0.3) continue;
      nt.y = Math.round((sh.y - DROP) * 1000) / 1000;
      out.push(
        `${s.at}\tshoulder ${sh.x} ${sh.y}; nac_top ${nt.x} ${nt.y}; nac_out ${P("nac_out").x} ${P("nac_out").y}`,
      );
    }
    console.log("wing root top\n" + out.join("\n"));
  },
};
