# V3 side-by-side sheets: the ship's hero render (hero.mjs) next to the closest reference image of its kind.
# The references are the owner's local files (third-party images): the sheets are written OUTSIDE the repository
# (C:/dev-overflow/claude-tmp/v3b/side-by-side or SBS_OUT) and are never committed. Usage: python docs/plans/evidence/V3/sbs.py <scratch dir with <ship>-hero.png> <reference dir>
import sys, os
from PIL import Image, ImageDraw

scratch, refdir = sys.argv[1], sys.argv[2]
out = os.environ.get('SBS_OUT', 'C:/dev-overflow/claude-tmp/v3b/side-by-side')
os.makedirs(out, exist_ok=True)
PAIRS = {
    'kite': 'eclipse-torpedo-launch-clouds.jpg',
    'bulwark': 'intrepid-landed-sunset-pad.jpg',
    'tern': 'reliant-tracker-horizontal-flight.jpg',
    'heron': 'wolf-landed-hangar.jpg',
}
H = 560
def find(name):
    for d, _, fs in os.walk(refdir):
        if name in fs: return os.path.join(d, name)
    raise SystemExit(f'reference {name} not found under {refdir}')
for ship, ref in PAIRS.items():
    a = Image.open(os.path.join(scratch, f'{ship}-hero.png')).convert('RGB')
    b = Image.open(find(ref)).convert('RGB')
    a = a.resize((round(a.width * H / a.height), H), Image.LANCZOS)
    b = b.resize((round(b.width * H / b.height), H), Image.LANCZOS)
    sheet = Image.new('RGB', (a.width + b.width + 12, H + 26), (24, 26, 31))
    sheet.paste(a, (0, 26)); sheet.paste(b, (a.width + 12, 26))
    d = ImageDraw.Draw(sheet)
    d.text((6, 7), f'V3 {ship} (Agent Art, low poly)', fill=(240, 240, 240))
    d.text((a.width + 18, 7), f'reference: {os.path.basename(ref)} (owner reference, kind only)', fill=(240, 240, 240))
    sheet.save(os.path.join(out, f'{ship}-vs-reference.jpg'), quality=86)
    print(ship, sheet.size)
