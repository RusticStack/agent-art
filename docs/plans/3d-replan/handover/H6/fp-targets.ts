// H6: the three reference layouts the first-person frames are built to (composed from the brief's
// description, not from any picture): a long gun at the hip, the same aimed down the sights, a
// pistol in two hands. 16:9 frames; skin, weapon, the frame's centre cross.
// node fp-targets.ts <out.png>
import sharp from "sharp";

const [out] = process.argv.slice(2);
const W = 640,
  H = 360;
const SKIN = "#d6ad94",
  SKIN2 = "#b98b73",
  GUN = "#4d5a6b",
  GUN2 = "#36404d";
const frame = (body: string, title: string) => `
<svg xmlns="http://www.w3.org/2000/svg" x="0" y="0" width="${W}" height="${H + 22}">
<rect width="${W}" height="${H}" fill="#cdd6de"/>
<line x1="${W / 2 - 8}" y1="${H / 2}" x2="${W / 2 + 8}" y2="${H / 2}" stroke="#555"/>
<line x1="${W / 2}" y1="${H / 2 - 8}" x2="${W / 2}" y2="${H / 2 + 8}" stroke="#555"/>
${body}
<rect y="${H}" width="${W}" height="22" fill="#fff"/>
<text x="6" y="${H + 15}" font-family="Arial" font-size="12">${title}</text>
</svg>`;
// hip: the weapon low and right of centre, muzzle turned in toward the centre, the rear third
// (receiver, grip, trigger hand) large; the firing forearm from the bottom right corner, the
// support forearm from the bottom left reaching to the fore-end
const hip = frame(
  `
<polygon points="300,215 640,250 640,360 470,360 330,262" fill="${GUN}"/>
<polygon points="300,215 330,262 290,250 270,222" fill="${GUN2}"/>
<polygon points="270,222 290,250 230,243 215,228" fill="${GUN2}"/>
<polygon points="495,265 545,272 560,340 515,350" fill="${GUN2}"/>
<polygon points="480,300 560,290 640,330 640,360 520,360" fill="${SKIN}"/>
<polygon points="470,260 520,262 535,300 480,305" fill="${SKIN2}"/>
<polygon points="0,360 0,300 250,250 300,262 290,285 120,360" fill="${SKIN}"/>
<polygon points="250,250 305,245 312,268 292,282" fill="${SKIN2}"/>`,
  "target 1: long gun at the hip. Weapon low right, muzzle in toward the centre; forearms from the bottom corners; hands and the rear third readable",
);
const ads = frame(
  `
<polygon points="270,200 370,200 420,360 220,360" fill="${GUN}"/>
<polygon points="312,168 328,168 332,200 308,200" fill="${GUN2}"/>
<polygon points="316,150 324,150 324,168 316,168" fill="${GUN2}"/>
<polygon points="300,240 340,240 336,214 304,214" fill="${GUN2}"/>
<polygon points="370,290 470,300 560,360 400,360" fill="${SKIN}"/>
<polygon points="250,232 285,226 290,262 240,268" fill="${SKIN2}"/>
<polygon points="0,360 0,320 240,250 280,262 230,300 120,360" fill="${SKIN}"/>`,
  "target 2: aimed down the sights. Rear and front sight on the centre; the weapon's back fills the lower middle; support hand forward left",
);
const pistol = frame(
  `
<polygon points="380,220 470,214 474,236 384,242" fill="${GUN}"/>
<polygon points="405,240 440,238 446,282 412,286" fill="${GUN2}"/>
<polygon points="400,248 452,246 462,300 404,306" fill="${SKIN}"/>
<polygon points="380,262 410,254 416,300 386,306" fill="${SKIN2}"/>
<polygon points="430,300 470,296 640,340 640,360 470,360" fill="${SKIN}"/>
<polygon points="386,300 416,306 260,360 160,360" fill="${SKIN}"/>`,
  "target 3: pistol in two hands at the hip. Low and right; the support hand wraps the firing hand, thumbs side by side; forearms from the bottom",
);
const parts = [hip, ads, pistol];
await sharp({
  create: {
    width: W,
    height: (H + 22) * 3,
    channels: 3,
    background: "#ffffff",
  },
})
  .composite(
    parts.map((s, i) => ({
      input: Buffer.from(s),
      left: 0,
      top: i * (H + 22),
    })),
  )
  .png()
  .toFile(out);
console.log(`wrote ${out}`);
