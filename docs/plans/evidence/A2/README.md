# A2 weapon families: evidence

Sheets in this folder (three.js preview, reviewed by eye):

| file | what |
| --- | --- |
| `before_rifle_languages_side.png` | first rifle pass (before): the rifle in 4 languages, side and first person |
| `families_4_languages_iso.png` | every family (pistol, smg, rifle, shotgun, sniper, lmg, energy_rifle) x 4 languages, seed 2, 3/4 studio view. The shotgun row is empty: its example failed the critique at render time (pump and clamp through the barrel). That was fixed afterwards; see the coverage table |
| `first_person_and_sights_pink_dusk.png` | the design preview's first-person camera (behind the grip, a little right, about 0.4 m from the sight) in the pink_dusk environment: 4 families, then one rifle with its sight swapped iron / reflex / holo / scope (attachments swapped). The 77 scores on that row came from an experimental magazine-well change that was reverted; the same designs now score 100 |
| `line_vanguard_6_vs_halcyon_side.png` | one manufacturer line: 6 vanguard rifles (seeds 1-6), then 2 halcyon rifles |

## Honest look ratings (out of 10; the target was 7)

| family | rating | why |
| --- | --- | --- |
| pistol | 5 | reads at once as a sidearm: slide, frame and rail, grip and base plate. The slide front is plain, and the first-person camera sits a little high for a pistol |
| smg | 5 | compact with a clear stance. The folding wire stock and grip-feed variants read well. Detail is thin on the handguard |
| rifle | 4-5 | correct anatomy and proportions in first person. In 3/4 view the receiver is still small next to the handguard, and the languages differ more in colour blocking than in silhouette |
| shotgun | 4 | the tube and pump read; the gun is long and thin (a lance) |
| sniper | 5 | the scope, cheek riser and bolt handle make it the strongest silhouette |
| lmg | 4 | drum, carry handle and heavy barrel read. The drum sits under the handguard and looks bolted on |
| energy_rifle | 4-5 | the coils and glow strips give it identity; the receiver is the same as the rifle's |

**Not reached:** 7/10 on any family. The forms are sound: they pass the critique by construction, the parts are correct, and the moving parts are separate. What is missing is art direction: chunkier receivers, bigger language-specific silhouette moves (raked noses, hump decks, shrouds), stronger value blocking, and per-line silhouette signatures beyond the cut shape, rail and accent.

## Triangle budgets (fp_weapon class budget 30k-80k)

From the 4-seed x 4-language batch runs (16 designs per family):

| family | triangles (min-max, mean) |
| --- | --- |
| pistol | 13.5k-19k, mean 16k (under the class floor: a pistol is small; the floor is not an error outside a styled project) |
| smg | 18.6k-28.5k, mean 23k |
| rifle | 17.7k-32k, mean 27k |
| shotgun | 19k-35k, mean 28.5k |
| sniper | 26k-46k, mean 36k |
| lmg | 22k-45k, mean 33k |
| energy_rifle | 26k-39k, mean 30k |

Attachments alone: sights 0.4k-5k (the scope is the heaviest), muzzles about 2k, underbarrel 0.3k-2k, magazines 0.3k-1k.

## Critique coverage

`testFamily` over 12 seeds x 4 languages x (plain + 4 G1 presets: clean_frontier, corporate_orbital, industrial_utility, military_matte) per family. That is 240 designs per family, each critiqued as fp_weapon, with the style check (noise included) inside the presets. Results are in `coverage.md`.
