# A2 reference notes: what makes a sci-fi weapon one a player wants to hold

My own notes from a short web read. No asset was downloaded or copied, and no specific weapon is reproduced. The families, lines and names in `src/archetype/` are original.

## Sources read

- starcitizen.tools, corporation and manufacturer pages (Klaus & Werner, Behring, the company category). Lore only, no images used.
- 80.lv: "Weapon art tips for design, texturing and presentation", "Production of 3D weapons for video games".
- The Rookies: "Guide to creating killer FPS guns".
- CG Master Academy blog: "How to model your first hard-surface weapon".
- Cubebrush: "FPS weapon creation: how to match AAA standards".
- A Polycount discussion by a working weapon artist.

## What I took from them

1. **Makers have a house style.** The game's makers are described by a temperament: one aims for simple, clean, few-moving-parts energy guns, another is the premium laser brand. The studio reportedly keeps a style guide per maker so its parts read as one family. A2 turns this into data. A *line* is a language plus a signature: cut shape, rail style, accent rule and proportion bias. Two lines then tell apart at a glance even with every slot equal.
2. **Silhouette first, detail second.** Every source puts silhouette and big shape language ahead of surface detail. Add complexity in one or two places, not everywhere. In A2 the big forms carry the read: a stepped or sloped receiver, a deep lower with a magwell, a stock class, a barrel class, the muzzle device and the optic. Small details are capped by the language's detail tier and by the project's noise limit.
3. **Value blocking.** Give each major block its own value so the form reads in a thumbnail. In A2 the roles are base (upper), furniture (lower, stock, grip, darker), frame (side plates, handguard), metal (barrel, bolt) and one accent placed by the line's rule.
4. **The player sees it from behind and above, slightly to the side,** almost never in pure profile. Spend triangles and detail where that camera looks: the receiver top and right flank, the optic, the charging handle and ejection port. A2's first-person preview sits behind the grip and a little right, about 0.4 m from the sight.
5. **Round silhouette parts must not look faceted.** Barrels, muzzle devices, scope tubes and drums use 16 to 24 sides whatever the language; a 12-gon drum failed the crease check and read as low poly.
6. **Mechanical believability.** The trigger, bolt, slide, charging handle, magazine and bolt handle are separate parts. Each has a pivot and a recorded move (axis, travel or angle), so an animator can rig them without remodelling.
7. **Triangle budgets.** One studio quotes about 20k triangles for a first-person gun and 30k as a ceiling, and treats that as its own practice, not a rule. Our fp_weapon class budget is 30k to 80k with bevels. A2 lands at about 13k to 19k for pistols and about 18k to 46k for long guns (see README).
8. **Low poly that still feels premium** comes from soft bevels on every exposed edge (the critique's sharp-edge rule), real recesses (cut-ins with a dark inner role, not painted lines) and layered plates on the receiver flanks.
