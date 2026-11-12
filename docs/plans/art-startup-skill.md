# The art-startup skill (planned)

Owner request, 2026-11-12. To be written after the toolset is complete and the target images have been reproduced, because it loads the asset skills that come out of that work.

## Purpose

One entry point (`art-startup` as a skill or command) that takes a project from its documents to finished art, so that a weak model produces assets at the quality of the reference art instead of improvising. Modelled on the "improve" pattern: survey first, ask only where needed, then work.

## Flow

1. **Survey the project.** Read every `.md` and `.csv` file that documents art, art direction, asset lists or style, and find any reference art or target images in the project.
2. **Summarise what was found**: style, palette, asset list with sizes and priorities, references per asset kind, technical limits (engine, triangle guidance, texture sizes).
3. **Ask where it is vague.** Use the harness's own ask/question tool to put concrete questions to the user. Ask only what the documents do not answer.
4. **Load the right skills** for the work found: the 3D modelling skills per asset kind (weapons, vehicles and ships, characters and creatures, places and vegetation, interiors, effects, HUD and UI), the low-poly look skill, texturing, rigging and animation.
5. **First assets: confirm the 2D design sheet.** For the first assets, show the 2D design sheet and ask the user whether they agree before any 3D is built. Continue only on a yes; revise on a no.
6. **Bigger assets: ask again.** For large assets (large ships, locations) show the design sheet and ask again.
7. **Standing preference.** Ask once whether the user wants to always be asked for big assets, and remember the answer for the project.
8. **Produce everything.** Build all assets with the loaded skills: draw, build from the drawing, compare, texture, rig and animate where relevant, export.
9. **Report** what was made, what was asked and decided, and what is left.

## Requirements this puts on the rest of the work

- Each asset-kind skill must be loadable on its own and state its own prerequisites.
- Design sheets must render to an image the user can judge quickly.
- The project needs a place to store the standing preference and the approved sheets.
- The skill must work with harnesses that have a question tool and degrade to a written question list where there is none.
- The quality bar is the reference art; the asset skills are written from what actually reproduced it, including the tool calls used.
