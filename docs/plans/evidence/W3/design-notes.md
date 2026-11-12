# W3 design notes: what makes a weapon read as designed

## What the references show (owner's folder, read-only, not copied here)

I studied 10 of the 30 weapon references closely (custodian shop display, demeco lmg and grey left,
gemini lh86 pistol, gemini a03 sniper and its ADS view, reaver side and energy magazine, lh86 chamber open,
ot8 scope view). The rest were not opened, to save context for the build work.

- They are, first of all, a very detailed SIDE DRAWING given depth. Counting by eye on the custodian SMG:
  well over 150 distinct shapes in the side view alone (shell plates, plate steps, bolts and pins, a
  toothed gear, a cylinder in a cut window, cables, a grip with rib texture, labels, a warning plate, a
  skeletal stock frame with a rubber insert).
- Layering is the build-up: a dark mechanism core, light or coloured shell plates proud of it, each plate
  with a bevelled rim catching a highlight, and windows cut through the shell onto the mechanism (barrel,
  coil, capacitor, gear). The windows are the strongest single "designed" cue.
- Silhouette rhythm: tall receiver block, a step, a slimmer or open front, a muzzle block; one negative
  space idea (thumbhole, skeletal stock loop, a handguard loop, an open frame around a barrel).
- Function shapes the form: a magwell that is part of the lower body, a grip with a finger ridge and a
  beavertail, a trigger guard drawn as one loop with the lower, a charging handle in a slot.
- Colour follows the form breaks: shell colour on the plates, dark core in the gaps and windows, one accent
  (a cable, a stripe, a ring), small emissive readouts (ring dials, ammo counters, scope reticles).
- Sights are designed objects too (the ADS view: a framed rear aperture, a counter screen, a post).

## What is wrong with the A2 sheets (branch wp/A2b-weapons)

- Each weapon is one lofted receiver bar with a grip, magazine, stock and sight hung under and on it. In
  black silhouette every long gun is "a long bar with a grip, a magazine and a stock".
- No layering: receivers are one solid with recesses; no shell over a darker mechanism, no gaps or steps.
- Round lofts for the "rounded" and "sleek" languages read as tubes, not sculpted forms with feature lines.
- Colour follows parts (furniture colour on the grip and stock), not panel breaks.
- Detail density is an order of magnitude below the references: 10-20 shapes per side view against 150+.

## What I learned from my own coordinate-built round (this branch, before the method change)

`coordinate-prototypes.png` shows four weapons I built by typing station outlines and slab profiles with
the new shell / layers / smooth ops (pistol "Wren", rifle "Harrier", SMG "Mako", sniper "Longbow").
- Better than A2: a real silhouette rhythm (Harrier: tall receiver, open glowing waist, wedge nose block;
  Mako: handguard loop), raked panel breaks with visible seams, stepped stock plates, a sculpted pistol
  slide with a sharp shoulder line. They read as designed shapes at a distance.
- Still far from the references: 20-45 parts each where the references have 150+ shapes; no mechanism
  detail in the windows beyond a few cylinders; flat colour, no linework (labels, vents, grip texture).
- The sniper's rounded thumbhole stock broke (a rounded outline with stepped layers rendered torn: not
  root-caused; a smooth-shaded chamfered plate is the suspect). It is the weakest of the four.
- The lesson matches the ship round: complexity cannot be typed blind in 3D. It has to be drawn, so the
  method moved to blueprints (2D paths per view, then build_layers / linework).
