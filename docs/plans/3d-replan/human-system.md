# Human system

Part of the 3D toolset replan (`README.md` in this folder). Written 2026-11-13 from the owner's direction. Where the text below says "proposal", it was the orchestrator's proposal; the owner then left those choices to the orchestrator, and they are decided in the table at the end.

## What the owner asked for

- A low-poly counterpart of a parametric digital-human system, so any game can use properly sized humans.
- It always starts from a naked base human.
- The base is one continuous body: head, neck, torso, arms, hands, legs, feet are a single mesh, not a head set on a neck or limbs stuck to a torso.
- It has bones.
- It has a default texture that can be edited, and layers can be added to it (wrinkles on the face, scars and the like). Skin colour is changed on this texture. Keep it simple.
- Hair is a separate asset and it is a 3D mesh in the same low-poly style (owner, 2026-11-13, pointing at the target pictures: "the hair is 3d mesh"). It is never a texture and never transparent cards.
- Armour and other worn things are their own tool.
- The look is the person in the private target picture of the prone marksman: flat facets with real facial planes (brow, eye sockets, nose bridge and wings, lips, cheekbones, jaw), skin tone varying facet to facet.
- The base has to exist before anything else in the human system. It is not sculpted from nothing: it is derived from open human base data (see "Making the base"), which is how character artists work and removes the largest risk in the plan.

## Why the old figure tools cannot become this

They assemble a figure from separate masses, shells and plates. There is no shared surface for a face to be sculpted in, seams sit at every joint, a texture cannot run across the body, and skin weights cannot bend a joint that is two objects. So this is a replacement, not a repair.

## The base body

One closed mesh with fixed topology. Fixed topology means the vertices and their connections never change after the base is finished; only vertex positions move. Everything else depends on that:
- variation (height, build, face shape) is a set of morphs on the same vertices;
- the texture layout (UVs) is made once and every layer, skin tone and scar fits every variant;
- skin weights are painted once;
- hair and wearables are fitted against known regions and follow the morphs.

Proposal for its properties
- Real-world size in metres, standing in a rest pose suited to rigging (arms away from the body, palms down, legs slightly apart).
- Edge flow that bends: loops round shoulders, elbows, wrists, knuckles, hips, knees, ankles, neck, and round the eyes and mouth, so the facets stay clean when it moves.
- Hands with five separate fingers; feet with a simple toe block (proposal: no separate toes).
- Named regions on the surface (face, scalp, neck, chest, each arm segment, each finger, and so on) used by sculpt calls, texture layers, wearables and hair.
- A triangle budget chosen for the look, with lower levels of detail derived from it. The number is set when the base is made and judged against the picture; a first guess is 6,000 to 12,000 triangles, most of them in the face and hands.
- Eyes, teeth and tongue: proposal is eyes as facets of the same surface with the iris on the texture, and a closed mouth with no interior, for the first version. Separate eyeballs and a mouth interior are a later option for close-up facial animation.

## The sculpting tools it needs

These are the general sculpt layer of the core (`architecture.md` section 4), not human-only tools. Bringing the base human to the target look is one of their proofs.

What an agent needs, since it cannot drag a brush by hand
- Address by name: act on a region ("left cheek"), a landmark ("nose tip", "left elbow") or a drawn stroke in a named view, not on raw vertex numbers.
- The operations: move, inflate / deflate, flatten to a plane, crease along a line, pinch, smooth, with a radius and falloff; always mirrored unless told otherwise.
- Proportion handles: lengths and girths as numbers in metres (head height, shoulder width, arm length, chest depth), solved onto the mesh.
- Silhouette constraints: front, side, back and top reference outlines the surface is pulled toward, with the per-view compare saying where it still misses.
- Facet control: where facets are large and flat, where they are small; planar regions kept planar; hard creases marked. This is what makes the look.
- Sight: the neutral studio turntable, plus close crops of the face and hands from fixed angles after every call, and a clay view with the reference laid over it.
- Safety: the mesh stays closed and non-intersecting, and in fixed-topology mode connectivity is never changed; a call that would break either is refused with the reason.

Two modes are needed. Free sculpt with re-meshing is for making a shape from nothing (a helmet, a hull, a rock) and for re-flowing the source body into our facets. Fixed-topology sculpt is for everything after the base's topology is frozen.

## Making the base (we do this once)

Changed 2026-11-13 after the research (`research/human-base.md`, `technology.md` sections 5 and 6). An agent sculpting a correct human from a sphere through text calls is the riskiest job in the whole plan, and no character artist works that way either: they start from a base mesh. Open data exists that we may use as the source material:

- the base mesh, shape targets (male and female, age, build, hundreds of face and body shapes), expressions and poses of the open human-maker project: CC0 (licence file read 2026-11-13; its program code is under another licence and is not used). The targets are plain data files of vertex offsets on one topology, which is exactly our "two bases sharing one topology, variation by morphs";
- CC0 rigged base characters (male and female, about 13,000 triangles) with a CC0 library of more than 120 clips including weapon handling and movement;
- CC0 sculpting base meshes from a 3D editor's studio (clean closed quad meshes, realistic and stylised).

What ships is ours (owner, 2026-11-13): "we make our 2 base models out of it, instead of including the whole thing ... we don't need their GUI ... we don't need to include every variant they own ... we are keeping ours with the look of our target, not their default look which is higher quality and higher poly". So the open data is raw material used once during development. The product contains our two low-poly bases in the target look, our own small set of morphs, our skeleton and weights, our textures. It contains none of the source project: not its program, not its interface, not its catalogue of shapes, not its higher-poly mesh.

Package P0.9 fetches and inspects the candidates and recommends one. Then:

1. Take the chosen base at true human size as one continuous volume; male and female as two shapes of the same topology.
2. Gather the target picture for the look and front, side, back and three-quarter views of the base itself as references.
3. Bring it to the faceted target look: reduce and re-flow the mesh with deliberate planes on the face (brow, eye sockets, nose bridge and wings, lips, cheekbones, jaw) and on the hands, using our facet control; correct by sculpt operations against the picture; freeze the topology. A small set of our own morphs (build, a few face shapes) is made on the new topology; the source's shapes can guide them but its catalogue is not carried over.
4. Lay out the UVs; paint the default texture.
5. Build the skeleton; set weights with our own automatic weights, then correct them by region; test with a set of poses (arms up, deep squat, fist, head turn) and fix the facets that break.
6. Author the first morphs.
7. The orchestrator judges it from every rotation and in the test poses against the owner's pictures. It is not done until the owner accepts it.

Two adult bases (one male, one female) that share topology, UVs, skeleton and weights, so every wearable and texture layer fits both. After the bases exist, a new person is made from texture on the body, hair assets (3D meshes), wearables and a few morphs (H2). Child and other body types come later as morphs.

## Skeleton

Proposal: a standard humanoid layout with conventional bone names (hips, spine segments, chest, neck, head, clavicles, upper and lower arms, hands, three bones per finger, upper and lower legs, feet, toes), so clips made elsewhere can be retargeted onto it and ours can be retargeted out. Twist bones for forearm and upper arm. Sockets for both hands, head, back, hips and chest so weapons, helmets and gear attach by name. The existing 3D skeleton, skinning and retarget code is reused where it fits the new core.

Facial animation: proposal is a small set of face morphs (blink, brow up / down, jaw open, smile, frown, the basic mouth shapes for speech) instead of face bones, for the first version.

## Texture and layers

One texture for the whole body, built as a stack of layers; the stack is flattened on export.

- Base skin layer: skin colour is a parameter (one tone, with the facet-to-facet variation and the warmer and cooler zones of a face derived from it), so changing skin colour is one value, not a repaint.
- Detail layers added on top, each with its own opacity and blend: wrinkles, scars, freckles, moles, tattoos, make-up, stubble, dirt, bruises. A layer is placed by region and landmark ("scar across the left brow") and painted or stamped.
- The owner asked for this to stay simple: colour layers only in the first version. Roughness and normal detail can follow the same stack later.
- The stack uses the layer compositing and drawing functions in `base` (`architecture.md` section 9), the same ones the 2D tools use. The 3D side does not call the 2D canvas tools; a 2D canvas can be handed over as a file to become a layer.
- The default texture ships with the base. Proposal: the default includes a plain underwear layer that can be switched off, so a base human is presentable without wearables.

## Hair (separate assets)

- Hair is its own mesh in the same faceted style: chunky planes and wedges, not strands or cards with transparency.
- Head hair, beards and moustaches are each separate mesh assets. Eyebrows: mesh asset or painted layer is chosen by eye against the target picture when the base is made.
- A hair asset is fitted to the scalp region of the base and follows head morphs. It is skinned to the head bone; long hair gets a few bones of its own for movement.
- Colour is a parameter on the hair asset's texture, as skin tone is on the body.
- Made with the same sculpt and modelling tools; a small starter library is built as their proof.

## Wearables (their own tool)

Clothing, armour, helmets, gloves, boots, packs.

- Soft wearables (shirts, trousers, hoods, gloves): generated as a shell offset from chosen body regions, then sculpted and cut like any body; skin weights are copied from the base, so they bend with it; they follow body morphs.
- Rigid wearables (plates, helmets, pads): hard-surface bodies with cut features, attached to one bone or socket, seated on the body with a set clearance.
- Body under cloth: each wearable carries a mask of the body regions it hides, so the skin does not poke through and hidden triangles can be left out of the export.
- Layering order (underlayer, clothing, armour, gear) so pieces stack without intersecting.
- Fit check: a report and a render of every place a wearable cuts into the body or another wearable, in rest pose and in the test poses.
- Wearables made for one base fit the other, because the bases share topology.

## Export

One glTF per character or as separate pieces: body (with morphs and skeleton), hair, each wearable, all on the same skeleton; flattened textures; sockets; levels of detail. A game assembles them as it likes.

## Order inside the human system

1. Sculpt layer and neutral studio (core).
2. Base bodies derived from the open data chosen in P0.9, brought to the faceted look, then topology frozen.
3. UVs and default texture with the skin-tone parameter and the layer stack.
4. Skeleton, weights, test poses.
5. Morphs: second base, then body and face variation.
6. Hair starter set (3D faceted meshes).
7. Wearables tool, proven by the outfit of the person in the target picture (hood, jacket, gloves, shoulder and arm plates, helmet).

## Decided (2026-11-13)

The owner answered: "You decide, you know exactly what's our target, but I think it should be a base model for male and another for female, basically all like this [the marksman picture], it's basically just texturing on top afterwards."

| # | Decision |
|---|---|
| H1 | Two bases, one male and one female, each derived from open base data and brought to the look of the person in the marksman picture. They share topology, UVs, skeleton and weights, so every texture layer, hair piece and wearable fits both. |
| H2 | Variety between people comes from: texture on the body (skin tone, facial detail layers), hair (separate 3D mesh assets), wearables (separate assets), and shape morphs. Morphs are a small set of our own on our topology. |
| H3 | No modelled anatomical detail on the naked base. The default texture carries a plain underwear layer that can be switched off. |
| H4 | Eyes are part of the body surface with the iris on the texture, as in the picture. Separate eyeballs and a mouth interior are a later option. |
| H5 | Face animation by a small set of morphs first. |
| H6 | Triangle budget is set by eye against the picture when the base is made; levels of detail are derived for games that need fewer. |
| H7 | Colour-only texture layers first; roughness and normal later on the same stack. |
| H8 | First wearables proof: the outfit in the marksman picture (hood, jacket, gloves, shoulder and arm plates, helmet). Second: an armoured soldier with a painted helmet. |
| H9 | Skeleton naming follows a standard humanoid set so clips move between our humans and game engines; the open clip library is retargeted onto it. Skinning is linear, four influences per vertex. |
| H10 | Automatic weights, weight transfer to wearables and shrink-fit are our own implementations inside the MCP (owner, 2026-11-13), then corrected by region. No outside program. |
| H11 | Only our two bases ship. The open human data is the source they are shaped from and stays out of the product. |
