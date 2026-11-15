// deck round 1: remove the deck channel and the hull's shadow bands; spine_foot and crown restated on the
// front picture's straight, slightly crowned slope from the canopy's foot to the shoulder, z -3.81 to 1.08
const base = require("./rear.cjs");
const CROWN = +(process.env.CROWN ?? 0.03);
const SOFT = process.env.CREASE ? undefined : "soft";
module.exports = {
  ...base,
  edit(doc) {
    base.edit(doc);
    const h = doc.bodies.find((b) => b.name === "hull").spec;
    h.forms = [];
    h.paint = h.paint.filter((p) => p.material !== "shadow");
    const out = [];
    for (const s of h.sections) {
      if (s.at < -3.81 || s.at > 1.08) continue;
      const P = (n) => s.points.find((p) => p.name === n);
      const cf = P("canopy_foot"),
        sf = P("spine_foot"),
        cr = P("crown"),
        sh = P("shoulder");
      const p0 = cf.x > 0 ? cf : sf;
      const at = (t, bump) => [
        p0.x + t * (sh.x - p0.x),
        p0.y + t * (sh.y - p0.y) + bump,
      ];
      if (p0 === cf)
        [sf.x, sf.y] = at(0.25, CROWN * 0.75).map(
          (v) => Math.round(v * 1000) / 1000,
        );
      [cr.x, cr.y] = at(0.72, CROWN).map((v) => Math.round(v * 1000) / 1000);
      if (SOFT) cr.fold = SOFT;
      else delete cr.fold;
      out.push(
        `${s.at}\t${p0.name} ${p0.x} ${p0.y}; spine_foot ${sf.x} ${sf.y}; crown ${cr.x} ${cr.y}; shoulder ${sh.x} ${sh.y}`,
      );
    }
    console.log("deck\n" + out.join("\n"));
  },
};
