// Help section "design" of the 3d topic (art_help {topic:"3d", section:"design"}): the archetype
// contract for agents. Kept here (light, no imports) so docs.js only appends it.
export const DESIGN_SECTION = `DESIGN FROM AN ARCHETYPE (art_asset options / design / vary: a designed smooth model in a few calls; style:"smooth", metres; the pixel style has none):
An archetype is a menu of design decisions (slots, options, numbers) with proportions and fit solved for you. Its output is an ordinary art_model model you edit freely: a starting point, never a finished asset.
1. CHOOSE: art_asset {action:"options"} lists the archetypes (handheld, equipment_rack) and the four style languages; {action:"options", archetype:"handheld"} lists its slots in a few lines:
   - REQUIRED slots (and language) are the design decisions. Leave one out and the seed picks it: the reply lists it under undecided with its options and says STARTING POINT. strict:true refuses instead.
   - free slots: the seed picks them unless you do (seed_picked in the reply). Optional slots take "none".
   - repeatable slots (vents, lights, modules): a count (2), one option ("drawer"), a list (["box","drawer","screen"], bottom to top) or {kind, count}.
   - numbers: a range each; "x length" = a fraction of the driving size (length, height), the rest metres, degrees or ratios. Leave them out unless they matter: the seed spreads them over the whole range.
   - languages: angular (chamfers, raked faces, crisp bevels), rounded (big radii, soft bevels), industrial (square, banded, bolted, dense detail), sleek (strong rake, blended, one stripe).
2. DESIGN: art_asset {action:"design", name, archetype, choices:{language, <slot>:<option>, <number>:<value>}, seed?, strict?, palette?}
   - seed: any whole number; leave it out and it comes from the name. Different seeds change what you left free at silhouette level (other body, grip, emitter ...), not 2 % jitter.
   - constraints are solved for you (grip fits a hand, trigger within finger reach, screen in sight, modules fit the frame, the rack does not tip ...); solver_moved says what moved. A choice that cannot work fails with the measure and the nearest values that work, e.g. "grip_len 0.5313 (yours 0.3); or length 0.2834 m; or grip handle|inline".
   - an option that does not go with another fails with the fix ("trigger blade needs grip pistol|handle"); a misspelt slot, option or number says "did you mean".
   - palette: {base, secondary, accent, marking, emissive, trim, glass, metal: "#rrggbb"} or a ship livery scheme name ("ivory", "sand", "arctic", "navy", "graphite", "olive"); default neutral greys with one muted accent. The language decides which role each part gets.
   - Reply: parts (names to edit), critique {score, verdict} (every design passes the geometry critique), undecided / seed_picked / solver_moved / adjusted (a seed pick swapped because it could not fit), sameness: "within 0.08 of your previous design X" when it repeats one of your designs of that archetype (silhouette distance under 0.1).
   - Same name again replaces a designed model (not a hand-made one).
3. EDIT: it is a plain art_model model: art_model {action:"update", name, set:{<part>:{..}}} / add / remove, preview, export. The recipe (archetype, choices, language, seed, resolved) stays on the model for vary; edits by hand are not replayed.
4. VARY: art_asset {action:"vary", name, keep?:["language","body", ...], count?:3 (1..8), seed?} = siblings <name>_v1.. that keep the named traits (slots, numbers, "language", "palette", "proportions" = every number) and re-roll the rest: a faction's family. Default keep = your own choices. Each sibling line says what changed, its critique and its distance from the source; closest_pair warns when two came out alike.
Example, 4 calls (a scanner family):
  art_asset {action:"options", archetype:"handheld"}
  art_asset {action:"design", name:"scanner", archetype:"handheld", choices:{language:"angular", body:"wedge", grip:"pistol", emitter:"dish", screen:"top"}, seed:4}
  art_model {action:"update", name:"scanner", set:{emitter:{color:"#e5622b"}}}
  art_asset {action:"vary", name:"scanner", keep:["language","grip"], count:3}
Then art_model {action:"preview", name:"scanner", renderer:"three"} to look, art_asset {action:"critique", name} after bigger edits.`;
