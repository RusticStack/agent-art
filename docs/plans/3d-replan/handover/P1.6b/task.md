# Tracing task (weak-model run, outlines stated as shapes)

You trace parts of reference pictures and store them on an asset document. You are given picture paths (SIDE: a side view of a compact weapon; MG: a perspective view of a machine gun) and a folder for state files. Use only the command below. Open every picture it returns before the next call.

Command: `node src/core3d/ref/trace.ts <state.json> '<json>'` (or `@call.json`). One state file per picture. Run `{"op":"help"}` first and read it.

## How an outline goes

1. Look first: `{"op":"open","picture":"<SIDE>","view":"left"}`, then `{"op":"crop","rect":[x,y,w,h],"zoom":4}` around the part. Read the corners off the grid labels (picture pixels).
2. Say what the outline is. Straight sides with corners: `{"op":"shape","name":"...","points":[[x,y],...],"closed":true,"corners":"fit"}`. A curved side: add `"arcs":{"N":[x,y]}` (side N runs from P(N-1) to PN; the point is on the curve near its middle). A whole shape: `{"op":"shape","name":"...","shape":"circle","centre":[x,y],"size":20}` (also rect, roundrect, ellipse, slot, polygon with `"sides":N`).
3. When there are several edges side by side (a rim with a lining, a lit bevel round a hole), say which: `"side":"inner"` or `"outer"`, and if you can see it, `"step":"dark_inside"` (dark inside the edge, lighter outside) or `"light_inside"`.
4. Open the overlay. Solid sides were snapped to an edge; dashed sides found no edge and stay where you put them; thin numbered lines are the other edges found ("3.2" is side 3, edge 2).
5. Fix only the sides that are wrong, in one call: `{"op":"adjust","sides":{"3":{"edge":2},"5":{"arc":[x,y]}}}`. A corner point far off: `"points":{"4":[x,y]}`.
6. When every side lies on the edge you mean: `{"op":"accept"}`.

Aim: two or three calls per outline after the crop. The picture decides, not the numbers.

A rim round an outline you have accepted: `{"op":"shape","name":"rim","offset_of":"<accepted name>","width":"fit","side":"outer"}`. The reply lists the widths found (`found_px`); if the line is on the wrong one, `{"op":"adjust","width":N}`.

## Parts to trace

On SIDE:
1. The through-opening in the foregrip (around x 300 to 490, y 460 to 630): the inner edge of its rim (where the hole meets the dark lining), then the outer edge of the rim (two closed outlines; the second can be `offset_of` the first).
2. The ribbed pad on the grip (closed; its top is a curl: use arcs).
3. Two fasteners (screw heads), each under 30 px across: circles.
4. One printed label or warning mark: a rect.
5. The foregrip block (the grip below the front, with the opening): its outer outline.
6. One piece of the weapon's outer silhouette (an open outline is fine).
7. One cable along its length (one edge, open; arcs).
8. Then the scale: `{"op":"scale","from":[x,y],"to":[x,y],"metres":0.1}` across the opening's width, taking it as 0.1 m, and `{"op":"list"}`.

On MG (`"view":"perspective"`, its own state file):
9. The large through-opening in the body: a polygon of straight facets. State its corners as you see them, with `"step":"dark_inside"` (the hole is dark, the bevel round it lit).

Report per part: the number of calls, the overlay path of the accepted outline, the `fit` line and the worst side's residual, and in one or two sentences where the line leaves the edge you meant. End with the `list` reply.
