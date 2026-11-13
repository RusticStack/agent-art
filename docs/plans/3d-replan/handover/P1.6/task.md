# Tracing task (weak-model run, reference service)

You trace parts of reference pictures with one command and store them on an asset document. You are given picture paths (SIDE: a side view of a compact weapon; MG: a perspective view of a machine gun) and a folder for state files. Use only the command below. Open every picture it returns before the next call.

Command: `node src/core3d/ref/trace.ts <state.json> '<json>'` (or `@call.json`). Use one state file per picture. Run `{"op":"help"}` first and read the help.

## How an outline goes

1. `{"op":"start","picture":"<SIDE>","view":"left","name":"...","points":[[x,y],...],"closed":true}` (picture and view only on the first start). Before your first start you may `{"op":"crop","rect":[x,y,w,h],"zoom":4}` to read points off a grid; you need a first `{"op":"open","picture":"<SIDE>","view":"left"}` for that.
2. Open the contours picture. Pick the contour that is the edge you mean (1 is the leftmost seen from your direction of travel). Dashed means no edge was seen there.
3. `{"op":"choose","contour":N}`. Open the overlay. Orange rings mark where the line jumps between contours. If your points sit on the edge, `{"op":"choose","contour":"nearest"}` picks per stretch the contour nearest them.
4. When the line sits on your edge everywhere: `{"op":"accept"}`.

Aim: three or four calls per outline. Do not trust the numbers; the overlay decides.

## Parts to trace

On SIDE:
1. The weapon's whole outer silhouette against the background (closed).
2. The foregrip block (the grip below the front, with the opening): its outer outline (closed).
3. The through-opening in that grip (around x 300 to 490, y 460 to 630): the inner edge of its rim, then the outer edge of the rim (two closed outlines).
4. The ribbed pad on the grip (closed).
5. Two fasteners (screw heads), each under 30 px across.
6. One cable along its length (one edge, open).
7. One printed label or warning mark.
8. Then the scale: `{"op":"scale","from":[x,y],"to":[x,y],"metres":0.1}` across the grip's opening width, taking it as 0.1 m, and `{"op":"list"}`.

On MG (`"view":"perspective"`, its own state file):
9. The large round through-opening in the body (try `{"op":"choose","shape":"ellipse"}` or `{"op":"choose","shape":"polygon","sides":8}`).

Report per part: the number of calls, the overlay path of the accepted outline, the `line_to_edge_px` of the last choose, and in one or two sentences where the line leaves the edge you meant. End with the `list` reply.
