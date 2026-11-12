# A2 critique coverage (testFamily)

12 seeds x 4 languages x (plain + clean_frontier, corporate_orbital, industrial_utility, military_matte) per family = 240 designs per family, each critiqued as fp_weapon (inside the presets the style check too, noise included). The run used the code at commit e067311 (before the F2 merge).

| family | plain designs with a finding (of 48) | styled designs with a finding (of 192) |
| --- | --- | --- |
| pistol | 1 | 63 |
| smg | 16 | 73 |
| rifle | 5 | 85 |
| shotgun | 9 | 91 |
| sniper | 11 | 183 |
| lmg | 4 | 153 |
| energy_rifle | 4 | 35 |

## Residue by kind (designs with that finding; a design can have several)

| family | run | kind | designs |
| --- | --- | --- | --- |
| sniper | styled | noise | 181 |
| sniper | styled | clip | 159 |
| lmg | styled | noise | 153 |
| lmg | styled | graze | 74 |
| sniper | styled | seated | 72 |
| rifle | styled | noise | 64 |
| pistol | styled | seated | 63 |
| pistol | styled | noise | 61 |
| shotgun | styled | noise | 58 |
| shotgun | styled | seated | 57 |
| smg | styled | clip | 48 |
| lmg | styled | seated | 44 |
| smg | styled | sharp_edges | 33 |
| sniper | styled | graze | 33 |
| shotgun | styled | palm_clear | 32 |
| sniper | styled | palm_clear | 32 |
| shotgun | styled | sharp_edges | 28 |
| rifle | styled | sharp_edges | 27 |
| rifle | styled | seated | 26 |
| sniper | styled | sharp_edges | 22 |
| energy_rifle | styled | sharp_edges | 19 |
| rifle | styled | palm_clear | 16 |
| rifle | styled | clip | 16 |
| lmg | styled | mag_clear | 16 |
| energy_rifle | styled | noise | 16 |
| smg | plain | clip | 12 |
| shotgun | styled | floating | 8 |
| sniper | plain | clip | 8 |
| energy_rifle | styled | graze | 8 |
| smg | plain | sharp_edges | 6 |
| rifle | styled | graze | 6 |
| rifle | plain | sharp_edges | 5 |
| shotgun | plain | sharp_edges | 5 |
| sniper | plain | seated | 5 |
| pistol | styled | sharp_edges | 4 |
| shotgun | plain | palm_clear | 4 |
| sniper | plain | palm_clear | 4 |
| sniper | styled | open_mesh | 4 |
| lmg | plain | mag_clear | 4 |
| energy_rifle | plain | sharp_edges | 4 |
| pistol | styled | accent_missing | 2 |
| sniper | plain | graze | 2 |
| sniper | plain | open_mesh | 2 |
| sniper | plain | sharp_edges | 2 |
| pistol | plain | sharp_edges | 1 |
| pistol | plain | seated | 1 |
| rifle | plain | graze | 1 |
| rifle | plain | clip | 1 |
| shotgun | plain | seated | 1 |

testFamily lists up to three findings per failing design, info-level ones included. Most "seated" counts (magazine in the grip or well, kept separate as a moving part) are info that rides along with a real finding such as noise.

What the residue is:

- **noise** (styled only): small-detail density over the preset's limit. The fit leaves out the droppable details and swaps calm seed picks. A long gun still keeps about 10-12 small necessary parts (trigger, guard, grip, butt, barrel stub, sight parts), and that is over the calm presets' limit per m2 of bounding box (8-13). A thin long gun has a small box surface, so a weapon-aware density measure, or merged furniture, is the open fix.
- **sharp_edges**: some seeds still leave a crease or a cut rim on a lower receiver, a stock or a magazine foot.
- **palm_clear / mag_clear on the built parts**: a bullpup or raked magazine passes the layout check but sits closer to the grip on the built parts than the margin.
- **clip magazine_body / grip** (smg grip_feed): a raked magazine pokes out of the oval grip on some seeds.
- **graze / clip / seated** with the bolt handle and side plates (sniper), **open_mesh** (2 sniper seeds), **accent_missing** (2), and one pistol seed where two languages read the same in shape.
