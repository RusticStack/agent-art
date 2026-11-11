// Help section "design" of the 3d topic (art_help {topic:"3d", section:"design"}): the archetype
// contract for agents. Kept here (light, no imports) so docs.js only appends it.
export const DESIGN_SECTION = `DESIGN FROM AN ARCHETYPE (art_asset options / design / vary: a designed smooth model in a few calls; style:"smooth", metres; the pixel style has none):
An archetype is a menu of design decisions (slots, options, numbers) with proportions and fit solved for you. Its output is an ordinary art_model model you edit freely: a starting point, never a finished asset.
1. CHOOSE: art_asset {action:"options"} lists the archetypes (handheld, equipment_rack, power_cell) and the four style languages; {action:"options", archetype:"handheld"} lists its slots in a few lines:
   - REQUIRED slots (and language) are the design decisions. Leave one out and the seed picks it: the reply lists it under undecided with its options and says STARTING POINT. strict:true refuses instead.
   - free slots: the seed picks them unless you do (seed_picked in the reply). Optional slots take "none". Some options are sub-assemblies (a handheld's cell is a power_cell, plugged into a typed socket).
   - repeatable slots (vents, lights, modules): a count (2), one option ("drawer"), a list (["box","drawer","screen"], bottom to top) or {kind, count}.
   - numbers: a range each; "x length" = a fraction of the driving size (length, height), the rest metres, degrees or ratios. Leave them out unless they matter: the seed draws them.
   - languages (any case): angular (chamfered sections, raked faces, crisp bevels), rounded (pillowed, domed, soft bevels), industrial (channel posts, bolted plates, pads, dense detail), sleek (lens sections, strong rake, swept caps, one reveal). A language changes the form, not only colours.
2. DESIGN: art_asset {action:"design", name, archetype, choices:{language, <slot>:<option>, <number>:<value>}, seed?}
   - seed: any whole number; leave it out and it comes from the name. Different seeds change what you left free at silhouette level, not 2 % jitter. The reply's size says what the driving size is and whether the seed drew it.
   - constraints are solved for you (grip fits a hand, trigger in finger reach, screen in sight, cell fits its bay, modules fit the frame, the rack does not tip ...): numbers you left free are moved, the seed's numbers re-drawn or a seed pick swapped; adjusted lists each change. Your own numbers and options are never changed.
   - checks: the box constraints measured again on the built parts (e.g. "finger_room 0.0141 m").
   - when your own choices cannot work, the error names every failing measure and every route that works (each one tried), e.g. "set grip_len 0.53; or set length 0.28 m; or grip handle|inline". An option that does not go with another fails with the fix; misspelt slots, options and numbers say "did you mean"; all problems come in one reply.
   - Reply: parts (names to edit), critique {score, verdict} (designs pass the geometry critique by construction), undecided (with palette and the module stack as defaults you may choose), seed_picked, adjusted, checks, sameness: "within 0.06 of your previous design X" (design distance 0..1: shape and layout, size-free; under 0.1 is the same design).
   EXTRA ARGUMENTS (not in the schema; design takes them, vary takes keep / count / replace):
   - strict:true refuses to let the seed pick a required choice (lists them instead).
   - palette: {base, secondary, accent, marking, emissive, trim, glass, metal, dark, warning: "#rrggbb"} (any subset) or a scheme name ("ivory", "sand", "arctic", "navy", "graphite", "olive"); default neutral greys with one muted accent. The language decides which role each part gets; parts carry "@role" colours.
   - project:"<art_project name>": a styled project's language is the default (your choices.language still wins for form, never for palette), its roles colour the parts, its bevel character and detail budgets apply; the recipe stores the style revision.
   - replace:true: the name holds a hand-made model, or a design with hand edits since it was designed: without it the call refuses and names the edits (pick another name, or replace:true drops them). A design without edits is replaced silently.
3. EDIT: a plain art_model model. art_model {action:"update", name, set:{<part>:{..}}} changes parts by name; preview, export. Your edits are yours: design never overwrites them without replace:true, and vary carries colour / material edits to the siblings (reported as source_edits).
4. VARY: art_asset {action:"vary", name, keep?:["language","body", ...], count?:3 (1..8), seed?, replace?} = siblings <name>_v1.. (the next free names) that keep the named traits (slots, numbers, "language", "palette", "proportions" = every number) and re-roll the rest. All or nothing: a seed that cannot be met is skipped for the next one (skipped says which), and nothing is written unless every sibling can be. Each sibling line says what changed, its critique and its design distance from the source; closest_pair warns when two came out alike.
Example, 4 calls (a scanner family):
  art_asset {action:"options", archetype:"handheld"}
  art_asset {action:"design", name:"scanner", archetype:"handheld", choices:{language:"angular", body:"wedge", grip:"pistol", emitter:"dish", screen:"top"}, seed:4}
  art_model {action:"update", name:"scanner", set:{emitter:{color:"#e5622b"}}}
  art_asset {action:"vary", name:"scanner", keep:["language","grip"], count:3}
Then art_model {action:"preview", name:"scanner", renderer:"three"} to look, art_asset {action:"critique", name} after bigger edits.
New archetypes (code, src/archetype/families): defineArchetype validates the whole definition and builds its example; testFamily(engine, id, {seeds, classes}) in src/archetype/testkit.js designs it over seeds x languages and critiques every class.`;
