# A2 weapon families: evidence

Round 1 (A2) built the anatomy, sockets, moving parts and attachments. Round 2 (A2b) rebuilt the build so the
manufacturer line owns the silhouette by construction, fused furniture into its hosts, made the proportions
bolder and made the critique pass inside the project presets.

## Sheets (three.js preview, reviewed by eye)

Before (round 1, kept as they were):

| file | what |
| --- | --- |
| `before_rifle_languages_side.png` | the first rifle pass in 4 languages |
| `families_4_languages_iso.png` | every family x 4 languages, seed 2: the languages were mostly recolours, long guns thin |
| `first_person_and_sights_pink_dusk.png` | round 1 first person and sights |
| `line_vanguard_6_vs_halcyon_side.png` | round 1 manufacturer line |

After (round 2):

| file | what |
| --- | --- |
| `after_silhouettes_4_lines_side.png` | black silhouettes (every role painted white, then thresholded), rifle / smg / shotgun / sniper x the four lines, side view. The lines tell apart without colour: vanguard's stepped wedge-nosed shroud, meridian's swollen round tube, forgeworks' straight block with a flat rail line, halcyon's long falling taper. At this size the difference is clear on the smg and rifle, subtler on the sniper |
| `after_families_4_lines_iso.png` | all 7 families x the 4 lines, seed 2, 3/4 view. All 28 score 100 |
| `after_line_vanguard_6_rifles.png` | one line, six seeds: the slab receiver, wedge shroud with oval ports and side window repeat on every one; stock, bullpup, magazine (box, drum, cell), muzzle and sight change |
| `after_vary_and_sights_swapped.png` | a meridian rifle and three `vary keep:["line"]` siblings (ribbed swept handguard kept), then one vanguard rifle with its sight swapped iron / reflex / holo / scope (the host parts are byte-identical) |
| `after_first_person_noon.png`, `after_first_person_pink_dusk.png` | the design preview's first-person camera, one family per cell (pistol uses the new lower pistol camera) |
| `after_pair_studio.png`, `after_pair_pink_dusk.png` | the same two weapons in the studio and in the pink_dusk environment |

## What changed in the build

- **Line forms** (`form` in a line: slab | swept | frame | slim; a project line inherits its language's form):
  - slab (vanguard): slab-sided receiver, deep hard front chamfer and chamfered rear top; full shroud with a wedge nose (chamfered top and bottom); square-butt stock with a chamfered heel and toe and a raked thumbhole; pistol slide with a deep front chamfer.
  - swept (meridian): one top line from the receiver into the handguard, the handguard ribbed (grooves) and rounded at the nose; stock comb continues the line, curved belly; pistol slide rounds down into the nose.
  - frame (forgeworks): square block receiver with bolted side plates (four bolt heads each, fused); skeletal handguard, two beams and front cheeks with the barrel in view; box stock with a big square window; pistol slide with two lightening windows.
  - slim (halcyon): receiver and handguard are ONE long shell, its top falling in one line to a raked, tapering nose with one long slot window; narrow blade stock with a long slot; long raked pistol slide.
  - Grip per line on pistols (slab stands it up, swept and slim rake it, frame thickens it).
- **Fusion** (boolean union, robust): side plates and their bolts into the receiver, mag release and pins into the lower, bottom rail, front sight post and carry handle into the handguard (or the slim shell), butt pad and cheek riser into the stock, the shotgun clamp into its tube, the bolt knob into the bolt handle, the accent stripe into the receiver. Plates and stripes are seated 0.6 mm first: unions of forms that only touch were not reliably closed.
- **Not fused, on purpose** (each tried, each left open edges, non-manifold seams or razor seams in some seeds): the lower into the upper, the grip and trigger guard into the lower, the top and side rails, the glow strips, the energy coils, the tube magazine, and the attachments' own pieces. They stay separate parts as before.
- **Proportions**: receivers 0.062-0.086 m tall (was 0.05-0.072), lowers 0.03-0.046, widths 0.042-0.056, handguards 0.95-1.2 of the receiver depth (up to 0.115 m), bigger barrel radii per family, taller butts, wider stocks; pistols 0.03-0.04 m slides.
- **Colour roles**: rails and every non-accent control use the trim role in every language; one accent per line (selector, charging handle, magazine base, stripe); a recessed number plate (marking role) on the receiver's left flank.
- **First person**: the pistol camera sits lower and further back (arm's length, eye just above the sight line).
- **Folding stock**: one lofted frame with a through cut (the swept wire had razor rims).
- **Layout fixes**: a grip-feed magazine needs a ballistic feed (an energy cell clipped the grip); a bullpup's deck stays flat to its rear; a split receiver's top cover stays on the flat deck; the slab front chamfer clears a barrel that starts at the receiver.

## Style check (outside src/archetype/)

`src/asset/critique/checks/style.js`, the noise block (one place): for class fp_weapon the detail density is read at the hand scale (the small tier's limit whatever the length, so the allowance grows with the gun's length through its bounding-box surface), and working parts (a pivot of their own) and the parts of socketed attachments are counted apart (`measure.working`). Why: a sniper over 1 m fell in the medium tier, whose fp_weapon limit is 4x lower (10 against 40 per m2 before the preset scale), which left room for about 6-7 small parts on a 1.2 m rifle, fewer than its trigger, selector, bolt, magazine and sight alone. Proof it still bites: the test "style noise, fp_weapon" builds a hand-made 1.2 m rifle (boxes) in clean_frontier: calm without greebles, and with 40 random greebles it gets the noise finding (tier small, 1 working part counted apart, 40+ details).

## Triangles (seed 2, the four lines; fp_weapon class budget 30k-80k)

| family | triangles |
| --- | --- |
| pistol | 14.9k-16.4k |
| smg | 18.7k-27.1k |
| rifle | 20.5k-31.2k |
| shotgun | 21.7k-32.6k |
| sniper | 26.7k-37.4k |
| lmg | 23.7k-32.5k |
| energy_rifle | 21.2k-32.1k |

Most designs sit under the class floor: the floor is not an error outside a styled project, and inside the presets no budget finding came up.

## Honest look ratings (out of 10; the bar is 7: "a low-poly Star Citizen-like weapon a player wants to hold")

| family | round 1 | round 2 | why, and what the form kit lacks |
| --- | --- | --- | --- |
| pistol | 5 | 6 | four clearly different slides; blocky and compact. Lacks a sculpted grip with a beavertail and a trigger-guard hook (column() has no profile cut), and the slide could carry a top-mounted status window |
| smg | 5 | 6 | stubby, the four lines read apart best of all families. Lacks a magwell flare and a real side-folding stock |
| rifle | 4-5 | 6 | bolder, the line signatures repeat across seeds. Still long and thin in profile next to Star Citizen's chunky bodies; lacks a raised receiver spine / armour plate over the barrel and a rear sight housing for optics |
| shotgun | 4 | 5.5 | heavier front with the bigger bore; the pump and tube read. Lacks a big shell-carrier side plate and a wide muzzle shroud |
| sniper | 5 | 6 | long, scope, bipod, cheek riser. Lacks a heavy fluted barrel shroud (round() has no flutes) and a chassis-style stock |
| lmg | 4 | 5 | massive enough, carry handle. The drum is still an attachment hanging under the gun; lacks a built-in side drum or a box housing on the receiver |
| energy_rifle | 4-5 | 6 | emitters, coils, glow strips, cell; the slim and frame lines look most "sci-fi". Lacks vents that glow from inside and a capacitor bank as a form |

**Not reached:** 7/10 on any family. What moved it: construction now differs by line, proportions are bolder, the colour blocking is consistent. What holds it back is form vocabulary (fluted and sculpted forms, armour plates layered over the receiver, built-in drums) and the 1:12 length-to-height ratio of a real long gun, which reads thin at sheet size.

## Against the owner's ship test ("random blobs with thrusters")

Judged by eye on the after sheets against: one silhouette idea readable as a black shape, flat faceted planes
with hard chamfers, layered construction (light shell plates over a darker recessed mechanism, gaps, steps,
cutouts), functional parts built into the body, colour following panel breaks.

- Silhouette: the slab and frame lines have one idea each (stepped wedge shroud; open frame). The swept and
  slim lines read as a long smooth tube; in black most long guns are still "a long bar with a grip, a
  magazine and a stock".
- Faceting: angular and industrial are flat planes with chamfers; rounded and sleek are round lofts, which is
  exactly what the test rejects.
- Layering: missing. Every receiver is one solid loft with recesses cut in; there is no light shell over a dark
  mechanism, no visible gap or step between a cover plate and the frame (the forgeworks plates are the only
  layer).
- Built-in parts: magazines, sights, muzzles and bipods are attachments hung in sockets; drums and cells read
  bolted on.
- Colour: base / furniture / trim / one accent holds, but colour follows parts, not panel breaks.

Ratings against that bar are lower than the table above: about 4 for the swept and slim long guns, 5 for slab
and frame long guns, 5-6 for pistols and smgs. The generator approach is the limit here, not its numbers: one
lofted receiver plus socketed parts cannot produce layered hard-surface construction by tuning. The better
method is two or three hand-made hero weapons (a rifle, a pistol, an smg) built as layered shells over a
mechanism core, then generalising their construction into the form kit (a shell-over-core receiver builder,
panel breaks that drive colour, built-in magazine housings).

## Critique coverage

See `coverage.md`.
