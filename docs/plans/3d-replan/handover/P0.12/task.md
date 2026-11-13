# Tracing task (weak-model run)

You trace parts of reference pictures with one command. You are given two picture paths (SIDE: a side view of a compact weapon; MG: a perspective view of a machine gun) and a folder for state files. Use only the command below. Open every picture it returns before the next call.

Command: `node src/core3d/ref/trace.ts <state.json> '<json>'`. Use one state file per picture.

## Help (the command's own text)

```
trace: outline a part of a reference picture to within a pixel or two.
You give rough points and pick which edge you mean; the tool follows that edge, fits lines and arcs, and draws the result.
All coordinates are the picture's own pixels (x right, y down), whatever the crop or zoom.

Ops, in the usual order:
 {"op":"open","picture":"<path>"}                     start a session on one picture
 {"op":"crop","rect":[x,y,w,h],"zoom":4}              gridded crop; read rough points off its labels
 {"op":"start","name":"grip","points":[[x,y],...],"closed":true,"radius":8}
      rough points in order along ONE edge (3 to 20 points, at corners and along curves, within about radius px of the edge).
      closed:false for an open line. Returns numbered coloured contours found near your points.
 {"op":"choose","contour":2}                          follow contour 2 along the whole outline; fit; draw the overlay
 {"op":"move","point":3,"to":[x,y]}                   move rough point P3; keeps the same contour
 {"op":"add","after":3,"at":[x,y]} / {"op":"remove","point":3}
 {"op":"show","zoom":8}                               overlay again at a zoom
 {"op":"accept"}                                      store the outline; then "start" the next one
 {"op":"list"}                                        stored outlines

Rules: the picture decides, not the numbers. Accept only when the line in the overlay sits on the edge you meant
along its whole length. Where it leaves the edge: add or move a rough point there, or choose another contour.
If no contour is found: move points closer to the edge, or raise radius (max 20).
```

## Parts to trace

On SIDE:
1. About 300 px of the weapon's outer silhouette where it meets the background (open outline).
2. The through-opening in the front grip (around x 300 to 490, y 460 to 630): first the inner edge of its rim, then the outer edge of the rim, as two closed outlines.
3. One small control (button, selector or fastener) under 40 px across.
4. One cable along its length (one edge, open outline).
5. One printed label or warning mark.

On MG:
6. The large round through-opening in the body.

For each part: when the overlay is right, `show` it at zoom 8, then `accept`. Report per part: the number of calls, the `fit_px` numbers of the accept reply, the overlay path, and in one or two sentences where the line leaves the edge you meant (look at the overlay; do not trust the numbers).
