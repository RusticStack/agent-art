// Tracing command: outlines of the parts of a reference picture, accepted by looking at an
// overlay, stored on the asset document as references, sections and parts ledger entries.
//   node src/core3d/ref/trace.ts <state.json> '<json>'      (or @call.json for the JSON)
// JSON in, one line of JSON out, pictures written next to the state file.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { craftInPicture } from "./craftview.ts";
import { fairOp } from "./fairop.ts";
import {
  listOutline,
  OutlineMetresError,
  restateOutline,
  sectionByRegion,
} from "./outline-metres.ts";
import { basename, dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  decode,
  encodePng,
  renderCrop,
  size,
  type Raster,
  type Rect,
} from "../backends/picture.ts";
import { pictureModels, type PictureModelSet } from "../backends/segment.ts";
import {
  maskLoops,
  simplifyLoop,
  statedFromBorder,
  type ByteMask,
} from "./maskborder.ts";
import {
  checkBox,
  cutoutMask,
  drawMask,
  maskStats,
  namedLoops,
  partMask,
  type Box,
} from "./modelmask.ts";
import {
  fitCameraToMask,
  lookCamera,
  meshCentre,
  silhouette,
  type CamPair,
  type V3,
} from "./camera.ts";
import { basisFromLook, trianglesNamed } from "./campairs.ts";
import {
  LiftFail,
  liftOp,
  relift,
  pointsOp,
  sceneOp,
  symmetryCamera,
  writeLifted,
  type CropRec,
  type SceneStore,
  type LiftState,
  type LiftStore,
  type OutlineOf,
} from "./liftop.ts";
import { drawMarks, marksView, writeLiftedMesh } from "./marks.ts";
import { readMeshFile } from "../look/mesh.ts";
import { secondViewOp } from "./second-view.ts";
import { PERSPECTIVE_HELP, perspectiveOp } from "./persp-op.ts";
import { solvePerspective, type PerspRecord } from "./perspective.ts";
import { carryDoc, levelOp, turnMap } from "./carry.ts";
import type { ViewStore } from "./second-view.ts";
import {
  compareCreases,
  creaseSvg,
  type PictureLine,
} from "../compare/creases.ts";
import { comparePerspectiveParts } from "../compare/perspective.ts";
import { lookSheet, resolveView } from "../look/sheet.ts";
import { gradientAt, type Gradient } from "./edges.ts";
import {
  buildRibbon,
  candidates,
  clockwise,
  follow,
  orderCandidates,
  pathDistance,
  usedSides,
  type Pt,
  type Ribbon,
  type Candidate,
  type Followed,
} from "./contour.ts";
import { fitPath, residuals, sampleSegments, type Segment } from "./fit.ts";
import { edgeNoise, lineToEdge, toleranceFor } from "./measure.ts";
import {
  fitCircleTo,
  fitEllipseTo,
  fitRegularTo,
  shapeSegments,
  type ShapeFit,
} from "./shapes.ts";
import {
  addTurns,
  keepNumbers,
  outlineTurns,
  pointsByNumber,
} from "./cornerids.ts";
import { simplifySegments } from "./simplify.ts";
import {
  maskFromPng,
  maskFromPolygon,
  maskGradient,
  type Mask,
} from "./mask.ts";
import {
  addMask,
  addOutline,
  addPicture,
  setCamera,
  checkView,
  listReferences,
  refsOf,
  setScale,
  setViewFacts,
  segsFromPx,
} from "./refset.ts";
import { checkRotate, turnedPicture } from "./turn.ts";
import { stationOp, viewOp } from "./agree.ts";
import {
  createDoc,
  setSection,
  validate,
  type AssetDoc,
  type JsonObject,
} from "../doc/index.ts";
import {
  fitOffset,
  fitStated,
  grownStated,
  offsetFit,
  statedFromShape,
  type CornerSpec,
  type Pref,
  type Stated,
  type StatedFit,
  type Step,
  type WholeShape,
} from "./stated.ts";
import { suggest, twinCandidates } from "./suggest.ts";
import { noPlausibleTwin, rankTwins, twinLine as twinText } from "./twins.ts";
import {
  ensureLines,
  FacetFail,
  facetsOp,
  linesOp,
  partSheet,
  type Deps as FacetDeps,
  type GraphRec,
} from "./facetop.ts";
import { linesIn, type CompareCounts, type LineStore } from "./linestore.ts";
import {
  drawSuggest,
  drawCrop,
  drawCandidates,
  drawOverlay,
  drawStated,
  clampRect,
  boundsOf,
  COLOURS,
} from "./draw.ts";

export const HELP = `trace: outline the parts of a reference picture; each accepted outline goes on the asset document
(references, a section loop in metres once the picture has a scale, and a parts ledger entry).
All coordinates are the picture's own pixels (x right, y down), whatever the crop or zoom.
Call: node trace.ts <state.json> '<json>'   (or @file.json). One JSON line comes back. Open every picture it names.

Main way: state the outline as what it is (straight sides, arcs, or a whole shape); each side is snapped
to the edge you mean on its own. Two or three calls:
 {"op":"shape","picture":"<path>","view":"left","name":"hole","points":[[x,y],...],"closed":true,
  "corners":"fit","side":"inner","step":"dark_inside"}
      points = the corners in order, within about 6 px. Side N runs from P(N-1) to PN; straight unless
      "arcs":{"N":[x,y]} (an arc through that point) or {"N":{"bulge":px}}. "corners": "fit" (rounds fitted),
      0 (sharp), a radius, or {"3":"fit"} per point. "side": which of several parallel edges: "inner",
      "outer" or "nearest" (default). "step": "dark_inside" or "light_inside" keeps only edges of that step.
      "search": px either side (default from the size). closed:false for an open line.
 {"op":"shape","name":"bore","shape":"circle","centre":[x,y],"size":40}   whole shapes, roughly placed:
      rect, roundrect, circle, ellipse, slot, polygon (with "sides":8, the sides found one by one),
      regular; "size" is the FULL width and height [w,h] (one number: the diameter of a circle), or
      "radius" for a circle; "angle" in degrees, "corner". A box round lettering or a label has no
      edge to snap to: "shape":"rect","ink":true fits the box to the ink inside it ("margin":px adds
      room), or "snap":false keeps any outline exactly where stated; "snap":{"3":false} keeps side 3
      where stated while the others snap (a hidden side of a box), the reply's kept_as_stated says which.
 {"op":"shape","name":"rim","offset_of":"hole","width":"fit","side":"outer"}   a parallel outline:
      the accepted outline grown by one fitted (or stated) width in px; "refit":true snaps each side again.
 {"op":"adjust","sides":{"3":{"edge":2}}}   change single sides, keep the rest: "edge" (number from the
      overlay: "3.2" = side 3, edge 2), "side", "step", "arc":[x,y], "bulge", "line":true, "move":px (+ out)
      or [[x,y],[x,y]] (the side's new start and end points), "search", "snap":false (keep the side
      where stated, no edge taken). Also "points":{"3":[x,y]}, "corners":{"3":"fit"}, "width":N.
 {"op":"accept"}
Overlay: fitted sides solid, sides with no edge seen dashed (kept where you stated them), corner rounds
white, other edges found thin and numbered. Reply per side: edges found, which taken, seen share,
moved_px (+ is outward), residual_px [median, worst].

Masks from the picture models (local, set up by "agent-art setup 3d"); a mask is a candidate, never an outline:
 {"op":"cutout","name":"body","box":[x0,y0,x1,y1]}   the whole subject (BiRefNet); "box" optional, limits it
 {"op":"part","name":"grip","box":[x0,y0,x1,y1],"points":[[x,y]],"outside":[[x,y]]}   one part (SAM 2.1):
      a box round it and/or points on it; "outside" points that must not be in it
      Both reply with the mask's loops ("outer", "hole1", ...), an overlay to open, and the model's time.
 {"op":"shape","name":"body","from_mask":"body","loop":"outer","tolerance":1.5,"search":3}   the mask's
      border as lines and arcs within "tolerance" px; each side snaps to the picture edge ("on":"edge") or
      stays on the mask border ("on":"mask") where no edge is seen. Then adjust and accept as any shape;
      "snap":false keeps every side on the mask. Holes: "loop":"hole1".
 {"op":"camera","mesh":"<mesh.json|.glb>","mask":"body","fov":[20,70],"from":"front","window":[[x,y],...]}
      fits a perspective camera so the mesh's silhouette lies on the mask (or "outline":"<accepted name>").
      "fov" bounds in degrees; "side":"above" or "below" keeps the camera on that side; "from" (a view
      name or "az:el") searches only within "within" deg of it (default 60); "window" a box or polygon:
      compare only inside it (a mesh that is only part of the subject); "sheet":true renders a look sheet
      from the camera over the picture. Reply: camera (look form), overlap, border px mean and worst, the
      largest gaps, the second-best direction. When nothing is stated and the mirror pair fits about as
      well, the view from above comes first and "note" names the other.
      "pairs":[{"picture":"canopy","model":"hull:canopy"},{"picture":[x,y],"model":"nose_tip"}] states parts
      that are the same: picture side a mask, an accepted outline or a point; model side a region (or an
      op id: all its regions) or a landmark of the mesh file. They break the mirror and horizon answers;
      a model of a few boxes is enough. Reply adds the residual per pair and the pairs that disagree.
      "mirror":[{"left":"pod_l","right":"pod_r"}] adds mirrored point pairs (x = 0 is the mirror plane).

Lifting to 3D by mirror symmetry (+x is the subject's own left; marks are picture px):
 {"op":"points","points":{"nose":[x,y],"pod_l":[x,y],"pod_r":[x,y]}}   name marks (null removes one)
 {"op":"camera","mirror":[{"left":"pod_l","right":"pod_r"},...],"centre":["nose"],
  "along":[{"from":"spine_rear","to":"spine_front","axis":"z"}],"length":{"from":"nose","to":"tail","m":21.5}}
      the camera from mirrored pairs (no mesh): 6 or more pairs spread out, centre points on the
      mirror plane, and the scale as one stated length. Pairs fix only the mirror plane's direction:
      the field of view and the turn about x need scene lines ("scene" op), "stands_on":"ground",
      "on_ground":[points touching the floor] or edges along an axis ("along"). The fov stays inside
      "fov":[lo,hi] (default 5 to 90); when nothing fixes it the reply says so and answers at the
      middle. Every kind is a px residual with a weight ("weights":{"along":0.5}) under a robust loss:
      "disagree" names marks or statements far off the rest. "twins_test":[["a","b"]] tries the right
      marks of pairs a and b both ways (an edge along x). "shift":true frees the picture centre.
      Reply: camera, evidence per kind (count, rms, worst), freedoms and what fixes them, floor, points.
 {"op":"scene","parallel":[{"name":"tiles_a","is":"ground.a","lines":[[[x,y],[x,y]],...]},
  {"name":"tiles_b","is":"ground.b","lines":[...]},{"name":"walls","is":"up","lines":[...]}],
  "right_angle":[["ground.a","ground.b"]],"show":true}
      groups of picture lines parallel in space (floor tiles both ways, room verticals; "is" also
      "x","y","z" for the subject's axes, or a free name), each line two points ([x,y], a mark name, or
      crop px with "in"). Reply: each group's vanishing point and spread (lines that miss it named), the
      focal length and fov per right-angle pair and their agreement, the horizon, the camera's tilt.
      Stored for the camera op ("scene":false leaves them out).
 {"op":"lift","pairs":[{"left":"a_l","right":"a_r"}],"on_plane":[{"point":"nose","plane":"symmetry"},
  {"line":"wing_edge","plane":"wing"}],"planes":{"wing":{"through":["a","b","c"]}},
  "lines":[{"name":"chine","left":"chine_l","right":"chine_r"}]}
      through the picture's camera: pairs, points or traced lines on a plane ("symmetry", a name,
      {"point","normal"}, {"through":[3 or more lifted points],"tolerance":0.05} (least squares; the
      residual per point is reported, refused over the tolerance) or {"parallel_to":"ground"|"symmetry"|
      "<plane>","through":"<point>"}), and traced line pairs (accepted outlines or [[x,y],...]; the twins
      along them are found by the tool). Reply: metres, residual px, what is inconsistent; the file
      <state>-lifted.json holds "points" and "lines" for skins ("through").
      "hidden":[{"point":"p","plane":"<plane>"},{"point":"q","on_line":"<lifted line>"|["a","b"]},
      {"point":"r","same":{"y":"<lifted point>"}}]: a point whose twin is not visible, by one rule;
      named as assumed in the reply and drawn as a purple diamond.
      "chains":{"pod_top":["a","b","c"]}: a lifted line through lifted points in order (first name
      repeated at the end: closed), for skins ("through", plate outlines).
      A plane's "point" may be a lifted point's name. "through" of 5 or more points with one off the rest:
      that point is dropped and named, the plane is fitted through the others. "same" on two axes
      ({"z":"a","y":"b"}): those two coordinates exactly, the third from the ray; refused when the
      ray misses that line by more than "tolerance_px" (default 3).
      Statements are kept: every lift is made again from its marks and statements after each lift
      and each camera solve, so results do not depend on the order of calls.
      "warnings" in the reply: points that move more than a limit when their mark moves 1 px (a
      ray grazing its plane), points alone far outside the pair points' box, planes fitted through
      points close together or met by the view at a grazing angle; worst first, with the fix.
      "warn":{"m_per_px":0.2,"grow":0.25,"alone":0.1,"grazing_deg":10} changes the limits (kept).
 {"op":"suggest","rect":[x,y,w,h]} (or "crop":"<name>"): corner candidates (where straight edges meet)
      and the straight edges between them, numbered on a picture. Then mark by number:
      {"op":"points","points":{"nose":{"corner":12},"chine_a":{"edge":7,"end":"a"}}}; typed marks move
      to the nearest corner with "snap":true (4 px) or "snap":<px>, and the reply says how far.
      "outline":"<name>" adds that outline's turns (a mask border's) as corners. A corner found
      again in a later crop (any zoom) keeps its number. A shape by numbers, typed points where
      none is proposed: {"op":"shape","name":"pod","corners":[12,15,[410,220],16]}.
      "twin_of":"<mark>": the line through that mark toward the x vanishing point (pink) and the
      corners within "within" px of it (default 3): the twin is one of them, chosen by number.
      Marks carry a part ("part":"pod" on points, or the "in" crop's name); twin candidates of the
      same part (inside the mirrored region of its lifted marks) come first, then other parts, each
      with the pair residual and lifted place it would give; one already in a pair is said to be.
      A lifted pair over 3 x the other pairs' rms ("warn":{"pair_x":k}) is named at once.
 {"op":"lines"}: the picture's straight lines found once ("rect", "sensitivity", "min_length" 15 px)
      and numbered longest first; the numbers stay until "refresh":true. "ignore":{"<n>":"reflection"}
      keeps a line that is not a border (reflection, paint, dirt) out of every count; "count":[n] undoes it.
      "draw":true with "rect", or "part":"pod": a picture of the stored lines with their numbers (the
      part's or the strongest in yellow, weaker cyan, ignored grey), "zoom":k.
 {"op":"facets","part":"pod","rect":[x,y,w,h]}: a facet body proposed from the lines in the region:
      ends within "join_px" (8) run on to the line they stop short of, ends together are one corner,
      an end on a line's middle splits it. Each corner gets a lift rule: a pair with a corner on its
      twin line (green), on the plane of a face whose other corners are lifted (cyan), or none (red).
      Repair by number: "drop_lines":[L], "drop_corners":["c4"], "join":[["c3","c8"]],
      "add":[["c2","c9"]], "twin":{"c5":<store corner n> or [x,y]}; "accept":true marks <part>_c<n>,
      lifts them and writes the body's corners, edges and view under "facets" in the lifted file.
      Every number in a call is the last picture's; numbers stay where the corner still exists and
      "changed" lists what an edit changed. "only":"corners"|"edges"|"faces" and "zoom":k for the
      picture. "close":{"mirror_about":{"plane":{"x_of":"c7"},"belly":{"y":m,"chamfer":m}}} builds
      the body at once (refusals by c, e, f numbers; "split_nonflat":true) and draws it alone.
 {"op":"second_view","pairs":[{"name":"a","model":[x,y,z],"picture":[px,py],"free"?:"<group>",
  "body"?:"<body>"}],"fov":[lo,hi],"pose":{"body":"stock","slide":["z","solve"]},"mesh":"<model>.json"}:
      the camera of this (perspective) picture from model/picture point pairs, kept under "name"
      (default "second"). "free" pairs share one solved x per group; "pose" moves a body that stands
      elsewhere in this picture (slide [axis, m] or turn [axis, deg, about?]; "solve" finds it).
      Groups whose x is impossible are named. With "mesh" the overlay is drawn too.
 {"op":"overlay","view":"second","mesh":"<model>.json","bodies":["<body>"],"rect":[x,y,w,h],"zoom":k}:
      the model's seen edges over the picture through a kept view, posed; the legend names only
      what is drawn. {"op":"measure","view":"second","mesh":"<model>.json","bodies":[...],"against":"<body>"}:
      widths of bodies as the picture shows them.
 {"op":"compare","mesh":"<model>","outline":"<closed outline or mask>","lines":["<traced line>"],
  "parts":[{"picture":"<mask or outline>","model":"<region>"}]}: the model through the picture's
      camera. Its creases (facets meeting at over "crease_deg", default 12) and outline edges against
      the picture's straight lines (the state's line store, op "lines": found once, fixed numbers,
      "refresh":true finds them again; plus traced lines), within "near_px" 4 and "angle_deg" 10.
      "part":"<part>" (its facet graph's region or its marks' box) or "rect":[x,y,w,h] limits both
      the lines and the model's creases and gives that region's own counts; ignored lines are left
      out and counted; "file":true writes every list to a JSON file ("list"). "change" states the
      counts against the last compare of the same part. Reply: creases on a line (count, share of
      length), picture lines inside the silhouette with no crease (longest first, ends as corner
      numbers for marks), creases with no line, the outline's worst gaps, each part's gap. Sheet:
      green on a line, orange no line, magenta line with no crease. "outline":true draws the model's
      outline (cyan) and counts the picture lines inside it, outside it and across it.
 {"op":"suggest",...,"kind":"facets"} (or "sensitivity":1 to 4): edges are the picture's straight
      borders, faint ones too, longest first ("min_length" px leaves short marks out); corners are
      where they meet and their free ends.
 {"op":"lift","drop":["pod_front","wing_"]} or {"op":"drop","names":[...]}: remove lifted points,
      lines, planes and their statements by name, or by prefix when no name matches; names that
      match nothing are listed in "not_dropped" (refused only when none matches).
 "show":true on points, camera, scene and lift: the marks picture (marks numbered, twin lines toward
      the vanishing point, red when one misses it, scene groups toward theirs and the horizon, lifted
      lines drawn back, axes and a ground grid); "crop": "<crop name>" or [x,y,w,h] for a close one;
      "only":"pod_" shows only marks and pairs whose names start so. "show3d":true on lift: the lifted points and lines as a
      mesh file and its picture in 8 views ("model_picture"), before any body is built; with
      "part":"pod" that part alone, one copy, framed to it, its corners numbered ("model_marks").
 {"op":"crop","name":"pod","rect":[x,y,w,h]} then {"op":"points","in":"pod","points":{"a":[x,y]}}: marks
      read in the crop picture's own pixels.

Edge following (free curves), three calls:
 {"op":"start","picture":"<path>","view":"left","name":"grip","points":[[x,y],...],"closed":true}
      rough points in order along ONE edge, at corners and along curves, within about 8 px of it
      (3 to 20 points; "radius" up to 20 when they are further). closed:false for an open line.
      "picture" and "view" only on the first start of a picture. Returns numbered contours near your points.
 {"op":"choose","contour":2}        follow contour 2; fit lines and arcs (a circle or ellipse when it fits); overlay
 {"op":"accept"}                    store it; then start the next part
Contour numbers, open or closed: 1 is the leftmost seen from your direction of travel (P0 to P1 to ...), then to the right.
Dashed lines are bridges: no edge was seen there. Orange rings mark where the line jumps from one contour to another.

Fixes after choose:
 {"op":"choose","contour":1,"from":3,"to":5}   use contour 1 only between points P3 and P5
 {"op":"move","point":3,"to":[x,y]}            put P3 on the edge you mean; the stretches next to it take the contour through it
 {"op":"add","after":3,"at":[x,y]} / {"op":"remove","point":3}
 {"op":"choose","shape":"circle"|"ellipse"|"lines"} or {"op":"choose","shape":"polygon","sides":8,"corner":3}
 {"op":"show","zoom":8}                        overlay again, closer
Other ops:
 {"op":"crop","rect":[x,y,w,h],"zoom":4}       gridded crop to read rough points off (after a first start or open)
 {"op":"open","picture":"<path>","view":"top","kind":"drawn","mirrored":false}   a picture without starting (kind photo, drawn or sheet)
 {"op":"open",...,"rotate":90,"flip":true}   the picture turned (degrees clockwise, any angle; the canvas grows) and mirrored as its own file;
      opening the same picture again with another turn carries its outlines, marks, scale and perspective camera.
 {"op":"level","line":[[x,y],[x,y]]}   the turn that makes that line level (or upright); without "line": the longest
      straight edge found. The reply gives the open call.
      "elevation":8 (a side view seen 8 degrees from above), "distance":30 (and in perspective), "origin":[x,y] (world origin px)
 {"op":"view","elevation":8} / "origin":[x,y] / "distance":30   facts of the open picture's view, used by compare and from_views;
      {"op":"view","suggest":true,"marks":{"<feature>":{"<picture>":[x,y],...}}} proposes its elevation from features also marked in true views
 {"op":"station","marks":{"canopy_front":{"left":[x,y],"top":[x,y]},...}}   each mark's line drawn in every other view on one sheet;
      the reply gives per feature and view pair how far apart the views put it (metres)
 {"op":"fair","outline":"top_pod"}   a fair line over an accepted trace (few corners, straight runs, smooth curves within "tol" px,
      default 2), stored beside it as "top_pod.fair"; bodies then build on it. "corners":5, "symmetric":true|false, "angle":20;
      {"op":"fair","outline":"top_pod","move":{"3":[x,y]},"add":[[x,y]],"remove":[2]} corners by number; {"op":"fair","all":true}
 {"op":"outline_points","outline":"front_all","box":[3.5,-1.5,5.2,0.5],"limit":40,"simplify":0.02}   a stored outline's
      points in metres in its view's axes (front x,y; left z,y; top x,z) as [number, a, b]; "box" and "limit" narrow it
 {"op":"restate","outline":"left_pod","move":{"5":[a,b]},"delete":[7],"insert":[{"after":3,"at":[a,b]}],
  "replace":{"from":4,"to":9,"points":[[a,b],...]}}   change it by those numbers in metres; reply: area change,
      largest move; the first version is kept: {"op":"restate","outline":"left_pod","restore":true}
 {"op":"section","outline":"front_all","box":[x0,y0,x1,y1],"name":"pod"} (or "span":[x0,x1])   a planform section's
      numbers from the part of a front or rear outline in the region, with the points it used, to state as they are
 {"op":"scale","from":[x,y],"to":[x,y],"metres":0.12}   one known length on this picture: sizes and section loops in metres
 {"op":"mask","png":"<path>"} or {"op":"mask","polygon":[[x,y],...]}   a mask's border as one more contour
 {"op":"list"}                                  pictures, outlines, the parts ledger, and pending outlines
Pending outlines: a new shape or start never drops one that is not accepted yet; it waits as pending.
 {"op":"accept","outline":"<pending name>"}     accept a pending one; {"op":"discard","outline":"<name>"} drops it
Views: front, back, left, right, top, bottom, "az:el" in degrees (for example "30:15"), or "perspective".
A side picture that is not a true flat view (in perspective, tilted): open it with "view":"perspective", then
${PERSPECTIVE_HELP}

Rules: the picture decides, not the numbers. Accept only when the line in the overlay sits on the edge you meant
along its whole length.`;

type Outline = {
  name: string;
  closed: boolean;
  points: Pt[];
  radius: number;
  /** Contour number per side (1-based, in the current numbering). */
  choice: number[] | null;
  /** Contour source per side, to keep a mask choice across renumbering. */
  followed: Pt[] | null;
  segments: Segment[] | null;
  shape: ShapeFit | null;
  /** "auto": a round shape replaces the lines when it fits; "lines": never; a shape name: always. */
  shapeMode: string;
  sides?: number;
  corner?: number;
  madeBy: "agent" | "mask" | "fit";
  /** Contour per stretch chosen as the one nearest the rough points (kept after moves). */
  nearest?: boolean;
  /** An outline stated as sides or a whole shape (op "shape"), refitted from this on every change. */
  stated?: {
    spec: Stated;
    offsetOf?: string;
    width?: number | "fit";
    pref?: Pref;
    /** Snap each grown side again to the nearest edge within 3 px. */
    refit?: boolean;
    /** Stated from a model mask's border (op shape with from_mask). */
    fromMask?: {
      mask: string;
      loop: string;
      tolerance: number;
      madeBy: string;
      /** The mask's other loops (holes, other pieces), offered by name. */
      others: string[];
    };
  };
  accepted: boolean;
};

type State = {
  /** The source picture file and how it was turned (to carry readings through a new turn). */
  source?: string;
  turn?: { rotate: number; flip: boolean };
  /** Notes of the last open that carried readings through a turn (reply only). */
  carried?: string[];
  /** Second views solved on this picture (op second_view), by name. */
  second_views?: Record<string, ViewStore>;
  picture: string;
  pictureName: string;
  width: number;
  height: number;
  view: string;
  mirrored: boolean;
  kind: "photo" | "drawn" | "sheet";
  doc: string;
  mask: { png?: string; polygon?: Pt[] } | null;
  /** Masks proposed by the picture models on this picture (candidates). */
  masks?: {
    name: string;
    png: string;
    made_by: string;
    kind: "cutout" | "part";
  }[];
  outlines: Outline[];
  current: number;
  seq: number;
  /** Named marks on the picture (op points), px. */
  points?: Record<string, Pt>;
  /** Points, lines and planes lifted to 3D (ops camera with mirror, lift). */
  lifted?: LiftStore;
  /** Named crops (op crop with "name"), for marks given in crop pixels and close marks pictures. */
  crops?: Record<string, CropRec>;
  /** Scene line groups (op scene), for the camera op and the marks picture. */
  scene?: SceneStore;
  /** The last mark candidates (op suggest). */
  suggested?: LiftState["suggested"];
  /** The picture's lines with fixed numbers (op lines; found by facets and compare when missing). */
  lines?: LineStore;
  /** Facet graphs per part (op facets). */
  facetGraphs?: Record<string, GraphRec>;
};

type Reply = Record<string, unknown>;

/** An error whose reply names what to change and the call that would work. */
class Fail extends Error {
  next: string;
  constructor(message: string, next: string) {
    super(message);
    this.next = next;
  }
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r1 = (v: number) => Math.round(v * 10) / 10;
const pt1 = (p: Pt): Pt => [r1(p[0]), r1(p[1])];

const cache = new Map<string, Raster>();
async function picture(st: State): Promise<Raster> {
  let r = cache.get(st.picture);
  if (!r) {
    r = await decode(st.picture);
    cache.set(st.picture, r);
  }
  return r;
}

function subRaster(r: Raster, rect: Rect): Raster {
  const c = r.channels;
  const data = new Uint8Array(rect.w * rect.h * c);
  for (let y = 0; y < rect.h; y++) {
    const src = ((rect.y + y) * r.width + rect.x) * c;
    data.set(r.data.subarray(src, src + rect.w * c), y * rect.w * c);
  }
  return { width: rect.w, height: rect.h, channels: c, data };
}

const maskCache = new Map<string, Mask>();
function maskOfState(st: State): Mask | null {
  if (!st.mask) return null;
  const key = JSON.stringify(st.mask) + st.picture;
  let m = maskCache.get(key);
  if (!m) {
    m = st.mask.png
      ? maskFromPng(st.mask.png, st.width, st.height)
      : maskFromPolygon(st.mask.polygon ?? [], st.width, st.height);
    maskCache.set(key, m);
  }
  return m;
}

type Work = { R: Ribbon; cs: Candidate[]; maskR?: Ribbon; G: Gradient };

/** Ribbon, candidates (picture edges and, when a mask is set, its border), in picture pixels. */
async function work(st: State, o: Outline): Promise<Work> {
  const full = await picture(st);
  const win = clampRect(
    boundsOf(o.points, o.radius + 14),
    full.width,
    full.height,
  );
  const G = gradientAt(subRaster(full, win), win.x, win.y);
  const R = buildRibbon(G, o.points, o.closed, o.radius);
  const cs = candidates(R);
  const m = maskOfState(st);
  let maskR: Ribbon | undefined;
  if (m) {
    maskR = buildRibbon(maskGradient(m, win), o.points, o.closed, o.radius);
    const mc = candidates(maskR).sort((a, b) => b.coverage - a.coverage)[0];
    if (mc) {
      mc.source = "mask";
      cs.push(mc);
      orderCandidates(cs);
    }
  }
  return { R, cs, maskR, G };
}

function autoZoom(rect: Rect, maxPx = 1400): number {
  return Math.max(1, Math.min(8, Math.floor(maxPx / Math.max(rect.w, rect.h))));
}

/** What the facet ops need from the trace state (facetop.ts). */
function facetDeps(stateFile: string, st: State): FacetDeps {
  return {
    raster: () => picture(st),
    basis: () => pictureBasis(st),
    out: (kind) => outPath(stateFile, st, kind),
    outlineOf: outlineOfState(st),
    liftedFile: liftedFile(stateFile),
  };
}

function outPath(stateFile: string, st: State, kind: string): string {
  st.seq += 1;
  const dir = join(
    dirname(stateFile),
    `trace-out-${basename(stateFile, ".json")}`,
  );
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return join(dir, `${String(st.seq).padStart(3, "0")}-${kind}.png`);
}

function numberingNote(o: Outline): string {
  if (!o.closed)
    return "1 is the leftmost seen from your direction of travel, then to the right.";
  return clockwise(o.points)
    ? "1 is the leftmost seen from your direction of travel; your points run clockwise, so 1 is the outermost."
    : "1 is the leftmost seen from your direction of travel; your points run anticlockwise, so 1 is the innermost.";
}

/**
 * Contour per side nearest an earlier followed path. On a `touched` side, the contour nearest the
 * moved point (at the side's start or end; "line": nearest the rough line as a whole).
 */
function rechoose(
  w: Work,
  o: Outline,
  touched: Map<number, "start" | "end" | "line">,
): number[] {
  const { R, cs } = w;
  const argmin = (v: number[]) => v.reduce((b, x, i) => (x < v[b] ? i : b), 0);
  return R.sides.map((S, s) => {
    const toOld: number[] = [];
    const toPoint: number[] = [];
    const toLine: number[] = [];
    const end = touched.get(s);
    cs.forEach((c) => {
      const off = c.offsets[s];
      const seen = c.seen[s];
      toOld.push(Infinity);
      toPoint.push(Infinity);
      toLine.push(Infinity);
      if (!off || !seen) return;
      const ds: number[] = [];
      const ts: number[] = [];
      const side: Pt[] = [];
      for (let i = 0; i < off.length; i++)
        if (seen[i] && S.t[i] >= 0 && S.t[i] <= S.length) {
          ds.push(off[i]);
          ts.push(S.t[i]);
          if (i % 2 === 0)
            side.push([
              S.pts[i][0] + S.normal[0] * off[i],
              S.pts[i][1] + S.normal[1] * off[i],
            ]);
        }
      if (!ds.length) return;
      const k = toOld.length - 1;
      if (o.followed) toOld[k] = pathDistance(side, o.followed);
      const sorted = ds.slice().sort((a, b) => a - b);
      toLine[k] = Math.abs(sorted[sorted.length >> 1]);
      // offsets seen within 6 px of the moved point
      const near = ds.filter((_, q) =>
        end === "start" ? ts[q] <= 6 : ts[q] >= S.length - 6,
      );
      if (near.length) toPoint[k] = Math.min(...near.map(Math.abs));
    });
    if (!o.followed || end === "line") return argmin(toLine) + 1;
    const keep = argmin(toOld);
    if (end !== "start" && end !== "end") return keep + 1;
    // a moved point switches its stretch only when it is clearly nearer another contour
    const pt = argmin(toPoint);
    return toPoint[keep] - toPoint[pt] > 1.5 ? pt + 1 : keep + 1;
  });
}

function stretchText(o: Outline, choice: number[], used: number[]): string {
  const parts: string[] = [];
  let start = used[0];
  for (let k = 1; k <= used.length; k++) {
    const s = used[k];
    if (k === used.length || choice[s] !== choice[start]) {
      const endPt = (used[k - 1] + 1) % o.points.length;
      parts.push(`${choice[start]} on P${start} to P${endPt}`);
      start = s;
    }
  }
  return parts.length === 1 ? String(choice[used[0]]) : parts.join(", ");
}

async function followAndFit(
  stateFile: string,
  st: State,
  o: Outline,
  w: Work,
  zoom?: number,
): Promise<Reply> {
  const choice = o.choice as number[];
  const per = w.R.sides.map(
    (_, s) => w.cs[Math.min(w.cs.length, Math.max(1, choice[s])) - 1],
  );
  const f: Followed = follow(w.R, per, 1.5, w.maskR);
  const noise = edgeNoise(f.pts, o.closed);
  const tol = toleranceFor(noise);
  let segs = fitPath(f.pts, o.closed, { tol });
  o.shape = null;
  // a round or regular shape, when asked or (auto) when it fits about as well as the lines
  // shapes are fitted to the stretches where the edge was seen, never to bridges
  const seenPts = f.pts.filter((_, i) => f.seen[i]);
  const fitPts = seenPts.length >= 12 ? seenPts : f.pts;
  if (o.closed && o.shapeMode !== "lines") {
    let fit: ShapeFit | null = null;
    if (o.shapeMode === "circle") fit = fitCircleTo(fitPts);
    else if (o.shapeMode === "ellipse") fit = fitEllipseTo(fitPts);
    else if (o.shapeMode === "polygon")
      fit = fitRegularTo(fitPts, o.sides ?? 6, o.corner);
    else if (segs.length >= 2) {
      const c = fitCircleTo(fitPts);
      const lim = Math.max(1, tol);
      if (c.worst <= lim) fit = c;
      else {
        const e = fitEllipseTo(fitPts);
        if (e && e.worst <= lim * 1.25) fit = e;
      }
    }
    if (fit) {
      o.shape = fit;
      segs = shapeSegments(fit);
    }
  }
  o.followed = f.pts.map((p) => [r2(p[0]), r2(p[1])]);
  o.segments = segs;
  const used = usedSides(w.R);
  const fromMask = used.some((s) => per[s].source === "mask");
  o.madeBy = o.shape ? "fit" : fromMask ? "mask" : "agent";
  // where the line jumps from one contour to another (between stretches, or inside one)
  const jumps: { at: Pt; text: string; info: Reply }[] = [];
  const joins = o.closed ? used.length : used.length - 1;
  for (let k = 0; k < joins && used.length > 1; k++) {
    const a = used[k];
    const b = used[(k + 1) % used.length];
    if (choice[a] === choice[b]) continue;
    const a1 = (a + 1) % o.points.length;
    const p = o.points[a1];
    // short sides between are corners crossed by the live-wire: name the whole corner
    const near = a1 === b ? `P${a1}` : `P${a1} to P${b}`;
    jumps.push({
      at: p,
      text: `J${jumps.length + 1}`,
      info: { at: pt1(p), from: choice[a], to: choice[b], near },
    });
  }
  for (const s of f.steps) {
    const near = [s.side, (s.side + 1) % o.points.length].sort(
      (x, y) =>
        Math.hypot(o.points[x][0] - s.at[0], o.points[x][1] - s.at[1]) -
        Math.hypot(o.points[y][0] - s.at[0], o.points[y][1] - s.at[1]),
    )[0];
    jumps.push({
      at: s.at,
      text: `J${jumps.length + 1}`,
      info: { at: pt1(s.at), step_px: r1(s.by), near: `P${near}` },
    });
  }
  // bridged stretches (no edge seen) and their segments
  const bridged: { from: Pt; to: Pt }[] = [];
  for (let i = 0; i < f.pts.length; i++) {
    if (f.seen[i]) continue;
    let j = i;
    while (j + 1 < f.pts.length && !f.seen[j + 1]) j++;
    if (j - i >= 2) bridged.push({ from: pt1(f.pts[i]), to: pt1(f.pts[j]) });
    i = j;
  }
  const segBridged = segs.map((s) => {
    if (o.shape) return false;
    let n = 0;
    let u = 0;
    for (let k = s.first; k !== s.last; k = (k + 1) % f.pts.length) {
      n++;
      if (!f.seen[k]) u++;
      if (n > f.pts.length) break;
    }
    return n > 0 && u / n > 0.5;
  });
  const strength = Math.min(...used.map((s) => per[s].strength || 1));
  const onEdge = lineToEdge(w.G, segs, 0.35 * strength);
  const roughD = o.points.map((p) =>
    r1(Math.min(...f.pts.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1])))),
  );
  const rect = clampRect(
    boundsOf(f.pts.concat(o.points), 10),
    st.width,
    st.height,
  );
  const z = zoom ?? autoZoom(rect);
  const out = outPath(stateFile, st, `overlay-${o.name}-x${z}`);
  await drawOverlay(st.picture, rect, z, o.points, segs, o.closed, out, {
    bridged: segBridged,
    jumps,
  });
  const lines = segs.filter((s) => s.kind === "line").length;
  const reply: Reply = {
    ok: true,
    outline: o.name,
    contour: stretchText(o, choice, used),
    segments: `${segs.length} (${lines} lines, ${segs.length - lines} arcs)`,
    line_to_edge_px: {
      median: r2(onEdge.median),
      worst: r2(onEdge.worst),
      within_2px: `${Math.round(onEdge.within2 * 100)}%`,
      no_edge: `${Math.round(onEdge.noEdge * 100)}%`,
    },
    tolerance_px: r2(tol),
    rough_to_line_px: roughD,
    picture: out,
  };
  if (o.shape) {
    const sh = o.shape;
    reply.shape =
      sh.shape === "circle"
        ? `circle r ${r1(sh.radius)} px at ${pt1(sh.centre)}, points within ${r2(sh.worst)} px`
        : sh.shape === "ellipse"
          ? `ellipse ${r1(sh.axes[0])} x ${r1(sh.axes[1])} px at ${pt1(sh.centre)}, angle ${r1(sh.angle)} deg, points within ${r2(sh.worst)} px`
          : `${sh.sides}-sided, apothem ${r1(sh.apothem)} px, corners r ${r1(sh.corner)} px, points within ${r2(sh.worst)} px`;
  }
  if (jumps.length)
    reply.jumps = jumps.map((j) => ({ mark: j.text, ...j.info }));
  if (bridged.length) reply.bridged = bridged;
  const far = roughD.map((d, i) => (d > 4 ? `P${i}` : "")).filter(Boolean);
  reply.next = jumps.length
    ? `Open the picture. Orange rings J1.. mark contour jumps: if the line leaves your edge there, {"op":"move","point":N,"to":[x,y]} onto your edge near it, or {"op":"choose","contour":M,"from":A,"to":B}. When the line is on your edge everywhere: {"op":"accept"}.`
    : `Open the picture. Line on your edge everywhere? {"op":"accept"}. If not: {"op":"move","point":N,"to":[x,y]} where it leaves, or {"op":"choose","contour":M}${o.closed ? ', or {"op":"choose","shape":"circle"}' : ""}.`;
  if (far.length)
    reply.note = `${far.join(", ")} more than 4 px from the line: check those points sit on the edge you mean.`;
  return reply;
}

async function showCandidates(
  stateFile: string,
  st: State,
  o: Outline,
): Promise<Reply> {
  const w = await work(st, o);
  if (!w.cs.length)
    throw new Fail(
      `no contour seen along at least half of the outline within ${o.radius} px of the points`,
      o.radius < 20
        ? `Put the points on the edge (crop first: {"op":"crop","rect":[x,y,w,h],"zoom":4}) or start again with "radius":${Math.min(20, o.radius + 6)}.`
        : 'Put the points on the edge: {"op":"crop","rect":[x,y,w,h],"zoom":4}, then start again with points read off its grid.',
    );
  const rect = clampRect(
    boundsOf(w.cs.flatMap((c) => c.pts).concat(o.points), 10),
    st.width,
    st.height,
  );
  const z = autoZoom(rect);
  const out = outPath(stateFile, st, `contours-${o.name}`);
  await drawCandidates(
    st.picture,
    rect,
    z,
    o.points,
    w.cs.map((c) => c.pts),
    o.closed,
    out,
    w.cs.map((c) => c.ptsSeen),
  );
  const names = [
    "red",
    "green",
    "blue",
    "yellow",
    "pink",
    "cyan",
    "orange",
    "purple",
  ];
  return {
    ok: true,
    outline: o.name,
    contours: w.cs.map((c, k) => {
      const e: Reply = {
        n: k + 1,
        colour: names[k % names.length],
        offset_px: r1(c.median),
        seen: `${Math.round(c.coverage * 100)}%`,
        strength: Math.round(c.strength),
      };
      if (c.source === "mask") e.from = "mask";
      return e;
    }),
    numbering: numberingNote(o),
    picture: out,
    zoom: z,
    next: 'Open the picture, find the contour that is the edge you mean, then {"op":"choose","contour":N}. Dashed = no edge seen there.',
  };
}

function load(stateFile: string): State | null {
  return existsSync(stateFile)
    ? (JSON.parse(readFileSync(stateFile, "utf8")) as State)
    : null;
}

function pendingNames(st: State): string[] {
  return st.outlines.filter((x) => !x.accepted).map((x) => x.name);
}

/** Outlines still waiting, other than the current one, named in a reply so none is lost silently. */
function withPending(st: State, reply: Reply): Reply {
  const cur0 = st.outlines[st.current];
  const others = st.outlines
    .filter((x) => !x.accepted && x !== cur0)
    .map((x) => x.name);
  if (others.length)
    reply.pending = `${others.join(", ")} not accepted yet (kept): {"op":"accept","outline":"${others[0]}"} or {"op":"discard","outline":"${others[0]}"}`;
  return reply;
}

function cur(st: State): Outline {
  const o = st.outlines[st.current];
  if (!o)
    throw new Fail(
      "no outline in progress",
      '{"op":"start","name":"part","points":[[x,y],...],"closed":true}',
    );
  return o;
}

function asPt(v: unknown, what: string): Pt {
  if (
    !Array.isArray(v) ||
    v.length !== 2 ||
    !v.every((x) => typeof x === "number" && Number.isFinite(x))
  )
    throw new Fail(
      `${what} must be [x,y] in picture pixels`,
      `give ${what} as two numbers, for example [120,48]`,
    );
  return [v[0], v[1]];
}

function loadDoc(st: State): AssetDoc {
  if (existsSync(st.doc)) {
    const d = JSON.parse(readFileSync(st.doc, "utf8")) as AssetDoc;
    validate(d);
    return d;
  }
  const name =
    basename(st.doc, ".json")
      .replace(/[^A-Za-z0-9_-]/g, "_")
      .replace(/^[^A-Za-z]+/, "") || "traced";
  return createDoc({ name: name.slice(0, 48) }).doc;
}

function saveDoc(st: State, d: AssetDoc): void {
  writeFileSync(st.doc, JSON.stringify(d, null, 1));
}

async function openPicture(
  stateFile: string,
  st: State | null,
  call: Record<string, unknown>,
): Promise<State> {
  const src = resolve(String(call.picture ?? ""));
  if (!call.picture || !existsSync(src))
    throw new Fail(
      `picture not found: ${call.picture ? src : "(none given)"}`,
      'give "picture":"<path to the picture file>"',
    );
  // rotate / flip: the turned picture is its own file beside the state (turn.ts)
  let rotate = 0;
  try {
    rotate = checkRotate(call.rotate);
  } catch (e) {
    throw new Fail(
      (e as Error).message,
      '{"op":"open","picture":"<path>","view":"top","rotate":90}',
    );
  }
  const flip = !!call.flip;
  const pic = await turnedPicture(src, rotate, flip, dirname(stateFile));
  const view = checkView(
    call.view ?? (st?.picture === pic ? st.view : "perspective"),
  );
  const { width, height } = await size(pic);
  const kind =
    (["photo", "drawn", "sheet"] as const).find((k) => k === call.kind) ??
    (st?.picture === pic ? st.kind : "photo");
  const same = st?.picture === pic;
  const ns: State = {
    picture: pic,
    pictureName: String(
      call.as ?? basename(src).replace(/\.[^.]+$/, ""),
    ).replace(/[^A-Za-z0-9_.-]/g, "_"),
    width,
    height,
    view,
    mirrored:
      call.mirrored === undefined
        ? same
          ? (st as State).mirrored
          : false
        : !!call.mirrored,
    kind,
    doc: call.doc
      ? resolve(String(call.doc))
      : (st?.doc ??
        join(dirname(stateFile), `${basename(stateFile, ".json")}.asset.json`)),
    mask: same ? (st as State).mask : null,
    masks: same ? ((st as State).masks ?? []) : [],
    outlines: same ? (st as State).outlines : [],
    current: same ? (st as State).current : -1,
    seq: st?.seq ?? 0,
  };
  if (same) ns.pictureName = (st as State).pictureName;
  ns.source = src;
  ns.turn = { rotate, flip };
  // the same source opened with another turn: carry what was read on it
  const carry =
    st?.source === src &&
    !same &&
    (st.turn?.rotate !== rotate || !!st.turn?.flip !== flip);
  if (carry) {
    ns.pictureName = (st as State).pictureName;
    ns.points = st.points;
  }
  let d = loadDoc(ns);
  if (carry) {
    const s0 = await size(src);
    const f = turnMap(s0.width, s0.height, st!.turn!, { rotate, flip });
    const c = carryDoc(d, ns.pictureName, f);
    d = c.doc;
    if (ns.points)
      ns.points = Object.fromEntries(
        Object.entries(ns.points).map(([k, p]) => [k, f(p)]),
      );
    const notes = [
      `carried through the turn: ${c.outlines} outline(s), ${Object.keys(ns.points ?? {}).length} mark(s), the scale and origin`,
    ];
    if (c.perspective) {
      // the camera of the turned picture from the carried statements
      const refs = refsOf(d);
      const pic = refs.pictures.find((p) => p.name === ns.pictureName)!;
      const rec = pic.perspective as unknown as PerspRecord;
      try {
        const cam = solvePerspective(rec.statements, width, height);
        Object.assign(rec, {
          basis: cam.basis,
          fov: cam.fov,
          rms_px: cam.rmsPx,
          fov_fixed: cam.fovFixed,
          fov_fits: cam.fovFits,
        });
        delete (rec as { stale?: boolean }).stale;
        d = setSection(d, "references", refs as unknown as JsonObject).doc;
        notes.push(`perspective camera solved again: ${cam.lines[0]}`);
      } catch (e) {
        notes.push(
          `perspective camera not solved again: ${(e as Error).message}`,
        );
      }
    }
    if (st?.second_views && Object.keys(st.second_views).length)
      notes.push(
        "second views were dropped (their cameras were solved on the old turn): solve them again with the same model points",
      );
    ns.carried = notes;
  }
  d = addPicture(d, {
    name: ns.pictureName,
    file: pic,
    view,
    size_px: [width, height],
    mirrored: ns.mirrored,
    kind,
  }).doc;
  // facts of the view the name cannot carry (op view sets them later too)
  const facts: Parameters<typeof setViewFacts>[2] = {};
  if (rotate || flip) facts.turned = { rotate, flip };
  if (call.elevation !== undefined) facts.elevation = Number(call.elevation);
  if (call.distance !== undefined) facts.distance = Number(call.distance);
  if (Array.isArray(call.origin)) facts.origin_px = call.origin as Pt;
  if (Object.keys(facts).length) {
    try {
      d = setViewFacts(d, ns.pictureName, facts).doc;
    } catch (e) {
      throw new Fail((e as Error).message, '{"op":"view","elevation":8}');
    }
  }
  // masks made on this picture earlier stay available after another picture was opened
  for (const m of refsOf(d).masks ?? [])
    if (
      m.picture === ns.pictureName &&
      !ns.masks?.some((x) => x.name === m.name) &&
      existsSync(m.file)
    )
      (ns.masks ??= []).push({
        name: m.name,
        png: m.file,
        made_by: m.made_by,
        kind: m.kind,
      });
  saveDoc(ns, d);
  return ns;
}

function stretchSides(o: Outline, from: number, to: number): number[] {
  const n = o.points.length;
  if (!(from >= 0 && from < n && to >= 0 && to < n) || from === to)
    throw new Fail(
      `from and to must be two different point numbers 0 to ${n - 1}`,
      `{"op":"choose","contour":1,"from":0,"to":${Math.min(2, n - 1)}}`,
    );
  const sides: number[] = [];
  if (!o.closed && to < from) [from, to] = [to, from];
  for (let s = from; s !== to; s = (s + 1) % n) sides.push(s);
  return sides;
}

// ---------------------------------------------------------------- outlines stated as shapes

/** A whole-mask camera fit under this overlap offers "window" (a model of only part of the subject). */
export const WINDOW_HINT_OVERLAP = 0.85;
const PREFS = ["inner", "outer", "nearest"] as const;
const STEPS = ["dark_inside", "light_inside", "any"] as const;
const SHAPES = [
  "rect",
  "roundrect",
  "circle",
  "ellipse",
  "slot",
  "polygon",
  "regular",
] as const;

function prefOf(v: unknown, dflt: Pref): Pref {
  if (v === undefined) return dflt;
  const p = PREFS.find((x) => x === v);
  if (!p)
    throw new Fail(
      `side "${String(v)}" is not known`,
      '"side":"inner" (edge nearest the inside), "outer" (farthest out) or "nearest" (nearest your points)',
    );
  return p;
}

function stepOf(v: unknown, dflt: Step): Step {
  if (v === undefined) return dflt;
  const p = STEPS.find((x) => x === v);
  if (!p)
    throw new Fail(
      `step "${String(v)}" is not known`,
      '"step":"dark_inside" (dark inside the edge, light outside) or "light_inside"',
    );
  return p;
}

function cornerOf(v: unknown, what: string): CornerSpec {
  if (v === "fit") return "fit";
  if (v === "sharp" || v === false) return 0;
  const n = Number(v);
  if (!(n >= 0))
    throw new Fail(
      `${what} must be "fit", "sharp" or a radius in px`,
      `"corners":"fit" (rounds fitted), "corners":0 (sharp) or "corners":{"3":"fit"}`,
    );
  return n;
}

function searchOf(v: unknown, pts: Pt[]): number {
  if (v !== undefined) {
    const n = Number(v);
    if (!(n >= 2 && n <= 40))
      throw new Fail("search must be 2 to 40 px", '"search":10');
    return n;
  }
  const b = boundsOf(pts, 0);
  return Math.round(Math.max(6, Math.min(16, 0.08 * Math.max(b.w, b.h))));
}

/** The stated outline's points: corners and arc middles, or the round's box. */
function specPoints(S: Stated): Pt[] {
  if (S.kind !== "sides" && S.round) {
    const { centre: c, axes } = S.round;
    const r = Math.max(axes[0], axes[1]);
    return [
      [c[0] - r, c[1] - r],
      [c[0] + r, c[1] + r],
    ];
  }
  return S.sides.flatMap((s) =>
    s.through ? [s.from, s.through, s.to] : [s.from, s.to],
  );
}

function statedCorners(S: Stated): Pt[] {
  if (S.kind !== "sides" && S.round) return [S.round.centre];
  const pts = S.sides.map((s) => s.from);
  if (!S.closed) pts.push(S.sides[S.sides.length - 1].to);
  return pts;
}

function outwardOf(S: Stated, a: Pt, b: Pt): Pt {
  const pts = statedCorners(S);
  let area = 0;
  if (S.closed)
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % pts.length];
      area += p[0] * q[1] - q[0] * p[1];
    }
  const o = area >= 0 ? 1 : -1;
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(o * (b[1] - a[1])) / l, (-o * (b[0] - a[0])) / l];
}

/** A stated outline from the call: corner points with arcs and rounds, or a whole shape. */
function statedFromCall(call: Record<string, unknown>, st: State): Stated {
  // a shape by proposed corner numbers (op suggest), mixed with typed points
  if (call.points === undefined && Array.isArray(call.corners))
    call = { ...call, points: call.corners, corners: undefined };
  if (
    Array.isArray(call.points) &&
    call.points.some((v) => typeof v === "number")
  )
    try {
      call = {
        ...call,
        points: pointsByNumber(call.points, st.suggested).points,
      };
    } catch (e) {
      throw new Fail(
        String((e as Error).message),
        '{"op":"suggest","rect":[x,y,w,h]} then "corners":[12,15,[x,y],16]',
      );
    }
  const pref = prefOf(call.side, "nearest");
  const step = stepOf(call.step, "any");
  if (call.shape !== undefined) {
    const shape = SHAPES.find((x) => x === call.shape);
    if (!shape)
      throw new Fail(
        `shape "${String(call.shape)}" is not known`,
        `one of ${SHAPES.join(", ")}: {"op":"shape","name":"hole","shape":"polygon","sides":8,"centre":[x,y],"size":[w,h]}`,
      );
    const centre = asPt(call.centre ?? call.center, "centre");
    const sz =
      call.size ??
      (call.radius !== undefined ? 2 * Number(call.radius) : undefined);
    const size: [number, number] = Array.isArray(sz)
      ? [Number(sz[0]), Number(sz[1])]
      : [Number(sz), Number(sz)];
    if (!(size[0] > 2 && size[1] > 2))
      throw new Fail(
        "size must be [w,h] in px (or one number for a circle), over 2",
        `{"op":"shape","name":"part","shape":"${shape}","centre":[x,y],"size":[w,h]}`,
      );
    const sides = Math.round(Number(call.sides ?? 6));
    if (
      (shape === "polygon" || shape === "regular") &&
      !(sides >= 3 && sides <= 24)
    )
      throw new Fail("sides must be 3 to 24", '"sides":8');
    const w: WholeShape = {
      shape,
      centre,
      size,
      angle: Number(call.angle ?? 0),
      sides,
      corner:
        call.corner !== undefined ? cornerOf(call.corner, "corner") : undefined,
    };
    const box: Pt[] = [
      [centre[0] - size[0] / 2, centre[1] - size[1] / 2],
      [centre[0] + size[0] / 2, centre[1] + size[1] / 2],
    ];
    const S = statedFromShape(w, {
      pref,
      step,
      search: searchOf(call.search, box),
    });
    if (call.snap !== undefined) setSnap(S, call.snap);
    return S;
  }
  const raw = call.points as unknown[];
  const closed = call.closed !== false;
  if (!Array.isArray(raw) || raw.length < (closed ? 3 : 2))
    throw new Fail(
      `${closed ? "a closed outline needs at least 3" : "an open outline needs at least 2"} corner points`,
      '{"op":"shape","name":"part","points":[[x,y],[x,y],[x,y],...],"closed":true}, or a whole shape: "shape":"polygon","sides":8,"centre":[x,y],"size":[w,h]',
    );
  if (raw.length > 40)
    throw new Fail(
      `${raw.length} points; at most 40`,
      "give the corners only; curved sides as arcs",
    );
  const pts = raw.map((p, i) => asPt(p, `points[${i}]`));
  pts.forEach((p, i) => {
    if (p[0] < 0 || p[1] < 0 || p[0] > st.width || p[1] > st.height)
      throw new Fail(
        `points[${i}] ${JSON.stringify(p)} is outside the picture (${st.width} x ${st.height} px)`,
        "read points off a crop's grid labels: they are picture pixels",
      );
  });
  const n = closed ? pts.length : pts.length - 1;
  const S: Stated = {
    closed,
    kind: "sides",
    sides: [],
    corners: [],
    pref,
    step,
    search: searchOf(call.search, pts),
  };
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 2)
      throw new Fail(
        `points ${i} and ${(i + 1) % pts.length} are under 2 px apart`,
        "remove one of them",
      );
    S.sides.push({ from: a, to: b });
  }
  const c = call.corners;
  const cs: CornerSpec[] = pts.map(() => 0);
  if (c !== undefined && typeof c === "object" && !Array.isArray(c)) {
    for (const [k, v] of Object.entries(c as Record<string, unknown>)) {
      const i = Number(k.replace(/^P/i, ""));
      if (!(Number.isInteger(i) && i >= 0 && i < pts.length))
        throw new Fail(
          `corner "${k}" is not a point number 0 to ${pts.length - 1}`,
          '"corners":{"3":"fit"}',
        );
      cs[i] = cornerOf(v, `corner ${k}`);
    }
  } else if (Array.isArray(c))
    c.forEach((v, i) => (cs[i] = cornerOf(v, `corners[${i}]`)));
  else if (c !== undefined) cs.fill(cornerOf(c, "corners"));
  S.corners = cs;
  if (call.snap !== undefined) setSnap(S, call.snap);
  const arcs = call.arcs as Record<string, unknown> | undefined;
  if (arcs !== undefined) {
    if (typeof arcs !== "object" || Array.isArray(arcs))
      throw new Fail(
        "arcs must name sides",
        '"arcs":{"2":[x,y]} (side 2 is an arc through [x,y]) or "arcs":{"2":{"bulge":4}}',
      );
    for (const [k, v] of Object.entries(arcs)) setArc(S, k, v);
  }
  return S;
}

/** "snap": false (whole outline kept where stated) or {"3": false} per side. */
function setSnap(S: Stated, v: unknown): void {
  if (typeof v === "boolean") {
    S.snap = v;
    if (v) for (const s of S.sides) delete s.snap;
    return;
  }
  if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v as Record<string, unknown>))
      S.sides[sideIndex(S, k)].snap = x !== false;
    return;
  }
  throw new Fail(
    "snap must be true, false or per side",
    '"snap":false (keep every side where stated) or "snap":{"3":false}',
  );
}

function sideIndex(S: Stated, k: string): number {
  const i = Number(k.replace(/^S/i, "")) - 1;
  if (!(Number.isInteger(i) && i >= 0 && i < S.sides.length))
    throw new Fail(
      `side "${k}" is not a side number 1 to ${S.sides.length}`,
      `side N runs from P(N-1) to PN: {"op":"adjust","sides":{"1":{"edge":2}}}`,
    );
  return i;
}

function setArc(S: Stated, k: string, v: unknown): void {
  const i = sideIndex(S, k);
  const s = S.sides[i];
  if (Array.isArray(v)) s.through = asPt(v, `arc of side ${k}`);
  else if (v && typeof v === "object" && "bulge" in v) {
    const b = Number((v as { bulge: unknown }).bulge);
    if (!Number.isFinite(b))
      throw new Fail("bulge must be px (+ out, - in)", '{"bulge":4}');
    if (Math.abs(b) < 0.3) {
      delete s.through;
      return;
    }
    const n = outwardOf(S, s.from, s.to);
    s.through = [
      (s.from[0] + s.to[0]) / 2 + n[0] * b,
      (s.from[1] + s.to[1]) / 2 + n[1] * b,
    ];
  } else if (v === false || v === null) delete s.through;
  else
    throw new Fail(
      `arc of side ${k} must be a point [x,y] it passes through or {"bulge":px}`,
      '"arcs":{"2":[x,y]}',
    );
}

async function gradientOver(
  st: State,
  pts: Pt[],
  pad: number,
): Promise<Gradient> {
  const full = await picture(st);
  const win = clampRect(boundsOf(pts, pad), full.width, full.height);
  return gradientAt(subRaster(full, win), win.x, win.y);
}

async function fitAndShow(
  stateFile: string,
  st: State,
  o: Outline,
  zoom?: number,
): Promise<Reply> {
  const info = o.stated as NonNullable<Outline["stated"]>;
  const S = info.spec;
  let F: StatedFit;
  let width: Reply | undefined;
  let G: Gradient;
  if (info.offsetOf) {
    const ref = st.outlines
      .filter((x) => x.name === info.offsetOf && x.stated && !x.stated.offsetOf)
      .pop();
    if (!ref)
      throw new Fail(
        `no stated outline "${info.offsetOf}" to grow from`,
        'state that outline first with {"op":"shape",...} (an offset of an offset is not taken: state it as a shape)',
      );
    const RS = (ref.stated as NonNullable<Outline["stated"]>).spec;
    G = await gradientOver(st, specPoints(RS), S.search + 10);
    const RF = fitStated(G, RS);
    let w: number;
    if (info.width === "fit" || info.width === undefined) {
      const { widths } = fitOffset(G, RS, RF, S.search, S.step);
      if (!widths.length)
        throw new Fail(
          `no parallel edge within ${S.search} px of "${info.offsetOf}"`,
          `state the width: "width":4, or search further: "search":${Math.min(40, S.search + 6)}`,
        );
      const pref = info.pref ?? "nearest";
      const pick =
        pref === "outer"
          ? widths.reduce((b, x) => (x.w > b.w ? x : b))
          : pref === "inner"
            ? widths.reduce((b, x) => (x.w < b.w ? x : b))
            : widths.reduce((b, x) => (x.strength > b.strength ? x : b));
      w = pick.w;
      width = {
        width_px: r2(w),
        found_px: widths.map((x) => r2(x.w)),
        strength: widths.map((x) => Math.round(x.strength)),
        note: '+ is outward; other widths: {"op":"adjust","width":N}',
      };
    } else {
      w = info.width;
      width = { width_px: r2(w), stated: true };
    }
    if (info.refit) {
      // each side snapped again to the nearest edge within 3 px of the grown place
      F = fitStated(G, grownStated(RS, RF, w, 3));
    } else {
      F = offsetFit(RS, RF, w);
      F.sides = F.sides.map((s) => ({ ...s, groups: [], took: 0 }));
      F.corners = F.corners.map((c) => ({
        ...c,
        radius: c.radius > 0 ? c.radius + w : 0,
      }));
    }
  } else {
    G = await gradientOver(st, specPoints(S), S.search + 8);
    F = fitStated(G, S);
  }
  o.segments = F.segments;
  o.followed = F.points.length >= 4 ? F.points : sampleSegments(F.segments, 1);
  o.shape = null;
  o.madeBy = info.fromMask ? "mask" : "agent";
  o.points = statedCorners(S);
  o.choice = null;
  const offset = !!info.offsetOf && !info.refit;
  // overlay
  const drawSides = F.sides.map((sd, i) => ({
    label: `S${i + 1}`,
    segs: F.segments.filter((_, k) => F.segSide[k] === i),
    seen: offset || sd.seen,
    others: offset
      ? []
      : sd.groups
          .map((g, k) => ({ pts: g.pts, label: `${i + 1}.${k + 1}`, k }))
          .filter((g) => g.k + 1 !== sd.took),
  }));
  const rounds = F.segments.filter((_, k) => F.segSide[k] < 0);
  const all = F.segments.length ? sampleSegments(F.segments, 2) : [];
  const rect = clampRect(
    boundsOf(all.concat(o.points, specPoints(S)), 12),
    st.width,
    st.height,
  );
  const z = zoom ?? autoZoom(rect);
  const out = outPath(stateFile, st, `shape-${o.name}-x${z}`);
  // a long outline (a silhouette from a mask) is read by its side numbers; corner marks would bury it
  await drawStated(
    st.picture,
    rect,
    z,
    o.points.length > 40 ? [] : o.points,
    drawSides,
    rounds,
    out,
  );
  // numbers
  const strengths = F.sides
    .filter((s) => s.seen && s.took > 0)
    .map((s) => s.groups[s.took - 1].strength);
  const minStr = strengths.length ? 0.35 * Math.min(...strengths) : 3;
  const onEdge = lineToEdge(G, F.segments, minStr);
  const sides: Reply[] = F.sides.map((s, i) => {
    const e: Reply = { side: i + 1 };
    if (offset) return e;
    if (info.fromMask) {
      e.on = s.seen ? "edge" : "mask";
      if (s.seen) {
        e.moved_px = r1(s.moved);
        e.residual_px = [r2(s.median), r2(s.worst)];
      }
      return e;
    }
    if (s.kept) {
      e.on = "stated";
      return e;
    }
    if (!s.seen) {
      e.not_seen = s.why ?? "no edge";
      e.edges = s.groups.length;
      return e;
    }
    e.edges = s.groups.length;
    e.took = s.took;
    e.seen = `${Math.round(s.seenFrac * 100)}%`;
    e.moved_px = r1(s.moved);
    e.residual_px = [r2(s.median), r2(s.worst)];
    return e;
  });
  const seenSides = F.sides.filter((s) => s.seen);
  let worst = -1;
  F.sides.forEach((s, i) => {
    if (s.seen && (worst < 0 || s.worst > F.sides[worst].worst)) worst = i;
  });
  const kindText =
    S.kind === "sides"
      ? `${S.closed ? "closed" : "open"}, ${S.sides.length} sides (${S.sides.filter((s) => s.through).length} arcs), ${seenSides.length} seen`
      : `${S.kind}`;
  const reply: Reply = {
    ok: true,
    outline: o.name,
    fit: offset
      ? `${kindText}, grown from ${info.offsetOf}`
      : `${kindText}${worst >= 0 ? `, worst side S${worst + 1}: ${r2(F.sides[worst].worst)} px` : ""}`,
  };
  if (width) reply.width = width;
  if (!offset) reply.sides = sides;
  const kept = F.sides.flatMap((s, i) => (s.kept ? [`S${i + 1}`] : []));
  if (kept.length && !info.fromMask && !offset)
    reply.kept_as_stated = `${kept.join(", ")} kept where stated (snap off)${kept.length < F.sides.length ? `; ${F.sides.flatMap((s, i) => (s.kept ? [] : [`S${i + 1}`])).join(", ")} snapped to edges where seen` : ""}`;
  const rr = F.corners.filter((c) => c.radius > 0);
  if (rr.length) {
    // a radius larger than half the outline is no measurement: the corner is nearly straight
    const bb = boundsOf(statedCorners(S), 0);
    Object.assign(
      reply,
      roundsReply(
        F.corners.map((c) => c.radius),
        Math.min(bb.w, bb.h),
      ),
    );
  }
  if (S.kind !== "sides") {
    const p = F.sides[0].prim;
    reply.shape =
      p.kind === "circle"
        ? `circle r ${r1(p.r)} px (size, the full width, ${r1(2 * p.r)} px) at ${JSON.stringify(pt1(p.c))}`
        : p.kind === "ellipse"
          ? `ellipse ${r1(p.axes[0])} x ${r1(p.axes[1])} px half axes (size, the full width and height, ${r1(2 * p.axes[0])} x ${r1(2 * p.axes[1])} px) at ${JSON.stringify(pt1(p.c))}, angle ${r1((p.angle * 180) / Math.PI)} deg`
          : "not seen";
  }
  reply.line_to_edge_px = {
    median: r2(onEdge.median),
    worst: r2(onEdge.worst),
    within_2px: `${Math.round(onEdge.within2 * 100)}%`,
    no_edge: `${Math.round(onEdge.noEdge * 100)}%`,
  };
  reply.picture = out;
  const missing = F.sides
    .map((s, i) => (s.seen || s.kept ? "" : `S${i + 1}`))
    .filter(Boolean);
  reply.next = offset
    ? 'Open the picture. On the edge you mean all round? {"op":"accept"}. Else {"op":"adjust","width":N} (N from found_px) or "side":"inner"|"outer".'
    : `Open the picture. Each side solid on the edge you mean? {"op":"accept"}. Thin numbered lines are other edges found ("3.2" = side 3, edge 2): {"op":"adjust","sides":{"3":{"edge":2}}}.${missing.length ? ` Dashed ${missing.join(", ")}: not seen, kept where you stated it; move it: {"op":"adjust","sides":{"${missing[0].slice(1)}":{"move":[[x,y],[x,y]]}}} (the two points are the side's new start and end).` : ""} Curved side: "sides":{"N":{"arc":[x,y]}}; round corner: "corners":{"3":"fit"}.`;
  return reply;
}

/** Change single sides, corners or the whole outline's choice, keeping the rest. */
function adjustStated(o: Outline, call: Record<string, unknown>): void {
  const info = o.stated as NonNullable<Outline["stated"]>;
  const S = info.spec;
  if (call.side !== undefined) {
    S.pref = prefOf(call.side, S.pref);
    info.pref = S.pref;
    for (const s of S.sides) delete s.edge;
  }
  if (call.step !== undefined) {
    S.step = stepOf(call.step, S.step);
    for (const s of S.sides) delete s.edge;
  }
  if (call.search !== undefined) S.search = searchOf(call.search, []);
  if (call.snap !== undefined) setSnap(S, call.snap);
  if (call.refit !== undefined) info.refit = call.refit === true;
  if (call.width !== undefined) {
    if (!info.offsetOf)
      throw new Fail(
        "width is for an outline grown from another",
        '{"op":"shape","name":"outer","offset_of":"inner","width":"fit"}',
      );
    info.width = call.width === "fit" ? "fit" : Number(call.width);
    if (info.width !== "fit" && !Number.isFinite(info.width))
      throw new Fail('width must be px or "fit"', '"width":4');
  }
  const pts = call.points as Record<string, unknown> | undefined;
  if (pts !== undefined) {
    if (S.kind !== "sides")
      throw new Fail(
        "a round shape has no corner points",
        'state it again: {"op":"shape",...}',
      );
    for (const [k, v] of Object.entries(pts)) {
      const i = Number(k.replace(/^P/i, ""));
      const n = S.sides.length;
      const last = S.closed ? n - 1 : n;
      if (!(Number.isInteger(i) && i >= 0 && i <= last))
        throw new Fail(
          `point "${k}" is not 0 to ${last}`,
          '"points":{"3":[x,y]}',
        );
      const p = asPt(v, `point ${k}`);
      if (i < n) S.sides[i].from = p;
      if (S.closed) S.sides[(i - 1 + n) % n].to = p;
      else if (i > 0) S.sides[i - 1].to = p;
    }
  }
  const sides = call.sides as
    Record<string, Record<string, unknown>> | undefined;
  if (sides !== undefined) {
    if (typeof sides !== "object" || Array.isArray(sides))
      throw new Fail("sides must name sides", '"sides":{"3":{"edge":2}}');
    for (const [k, ch] of Object.entries(sides)) {
      const i = sideIndex(S, k);
      const s = S.sides[i];
      if (!ch || typeof ch !== "object")
        throw new Fail(
          `side ${k}: give a change`,
          '{"edge":2} or {"side":"outer"} or {"arc":[x,y]} or {"move":[[x,y],[x,y]]}',
        );
      if (ch.edge !== undefined) {
        const e = Number(ch.edge);
        if (!(Number.isInteger(e) && e >= 1))
          throw new Fail(
            `edge of side ${k} must be a number from the overlay ("${k}.2" is edge 2)`,
            `"sides":{"${k}":{"edge":2}}`,
          );
        s.edge = e;
      }
      if (ch.side !== undefined) {
        s.pref = prefOf(ch.side, S.pref);
        delete s.edge;
      }
      if (ch.step !== undefined) {
        s.step = stepOf(ch.step, S.step);
        delete s.edge;
      }
      if (ch.search !== undefined) s.search = searchOf(ch.search, []);
      if (ch.snap !== undefined) s.snap = ch.snap !== false;
      if (ch.arc !== undefined) setArc(S, k, ch.arc);
      if (ch.bulge !== undefined) setArc(S, k, { bulge: ch.bulge });
      if (ch.line === true) delete s.through;
      if (ch.move !== undefined) {
        if (
          Array.isArray(ch.move) &&
          ch.move.length === 2 &&
          Array.isArray(ch.move[0])
        ) {
          const a = asPt(ch.move[0], `move of side ${k}`);
          const b = asPt(ch.move[1], `move of side ${k}`);
          if (s.through) {
            const dx = (a[0] + b[0] - s.from[0] - s.to[0]) / 2;
            const dy = (a[1] + b[1] - s.from[1] - s.to[1]) / 2;
            s.through = [s.through[0] + dx, s.through[1] + dy];
          }
          s.from = a;
          s.to = b;
        } else {
          const d = Number(ch.move);
          if (!Number.isFinite(d))
            throw new Fail(
              `move of side ${k} must be px (+ out) or [[x,y],[x,y]]`,
              `"sides":{"${k}":{"move":3}}`,
            );
          const n = outwardOf(S, s.from, s.to);
          s.from = [s.from[0] + n[0] * d, s.from[1] + n[1] * d];
          s.to = [s.to[0] + n[0] * d, s.to[1] + n[1] * d];
          if (s.through)
            s.through = [s.through[0] + n[0] * d, s.through[1] + n[1] * d];
        }
        delete s.edge;
      }
    }
  }
  const corners = call.corners;
  if (corners !== undefined) {
    if (typeof corners === "object" && corners && !Array.isArray(corners)) {
      for (const [k, v] of Object.entries(corners as Record<string, unknown>)) {
        const i = Number(k.replace(/^P/i, ""));
        if (!(
          Number.isInteger(i) &&
          i >= 0 &&
          i < S.corners.length + (S.closed ? 0 : 1)
        ))
          throw new Fail(
            `corner "${k}" is not a point number`,
            '"corners":{"3":"fit"}',
          );
        S.corners[i] = cornerOf(v, `corner ${k}`);
      }
    } else S.corners = S.corners.map(() => cornerOf(corners, "corners"));
  }
}

// ---------------------------------------------------------------- masks proposed by the picture models

let modelSet: PictureModelSet | null = null;

/** Use these picture models (tests pass a stand-in); null goes back to the real ones. */
export function usePictureModels(m: PictureModelSet | null): void {
  modelSet = m;
}

/** Unload the picture models (end of a command-line call or of a session). */
export async function closePictureModels(): Promise<void> {
  const m = modelSet;
  modelSet = null;
  if (m) await m.close();
}

function models(): PictureModelSet {
  return (modelSet ??= pictureModels());
}

function ptsOf(v: unknown, what: string): Pt[] {
  if (v === undefined) return [];
  if (!Array.isArray(v))
    throw new Fail(
      `${what} must be a list of [x,y]`,
      `"${what}":[[x,y],[x,y]]`,
    );
  return v.map((p, i) => asPt(p, `${what}[${i}]`));
}

function nameOf(v: unknown, dflt: string): string {
  const n = String(v ?? dflt);
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(n))
    throw new Fail(
      `name "${n}" must start with a letter and use letters, digits, _ or - (up to 48)`,
      '"name":"subject"',
    );
  return n;
}

const errText = (e: unknown) => String((e as Error)?.message ?? e);

/** Number lists as ranges: [1,2,3,5] -> "1-3, 5". */
function ranges(ns: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < ns.length;) {
    let j = i;
    while (j + 1 < ns.length && ns[j + 1] === ns[j] + 1) j++;
    out.push(j > i ? `${ns[i]}-${ns[j]}` : `${ns[i]}`);
    i = j + 1;
  }
  return out.join(", ");
}

async function byteMask(file: string, st: State): Promise<ByteMask> {
  const r = await decode(file);
  if (r.width !== st.width || r.height !== st.height)
    throw new Fail(
      `mask ${file} is ${r.width} x ${r.height} px, the picture ${st.width} x ${st.height} px`,
      "make the mask again on this picture",
    );
  const a = new Uint8Array(r.width * r.height);
  for (let i = 0; i < a.length; i++) a[i] = r.data[i * r.channels];
  return { width: r.width, height: r.height, a };
}

/** Op cutout / part: run the model, store the mask as a candidate, draw its border over the picture. */
async function proposeMask(
  stateFile: string,
  st: State,
  op: "cutout" | "part",
  call: Record<string, unknown>,
): Promise<Reply> {
  const name = nameOf(
    call.name,
    op === "cutout" ? "subject" : `part${(st.masks?.length ?? 0) + 1}`,
  );
  let box: Box | undefined;
  if (call.box !== undefined) {
    try {
      box = checkBox(call.box, st.width, st.height);
    } catch (e) {
      throw new Fail(
        errText(e),
        '"box":[x0,y0,x1,y1] round the part: left, top, right, bottom in picture pixels',
      );
    }
  }
  const inside = ptsOf(call.points, "points");
  const outside = ptsOf(call.outside, "outside");
  if (op === "part" && !box && !inside.length)
    throw new Fail(
      "a part needs a box or at least one point inside it",
      '{"op":"part","name":"grip","box":[x0,y0,x1,y1]} and/or "points":[[x,y]] (inside), "outside":[[x,y]]',
    );
  const pic = await picture(st);
  let res: Awaited<ReturnType<typeof partMask>> & { dropped?: number };
  try {
    res =
      op === "cutout"
        ? await cutoutMask(models(), pic, { box, inside, outside })
        : await partMask(models(), pic, st.picture, { box, inside, outside });
  } catch (e) {
    const m = errText(e);
    // a picture model or its runtime that is not installed: one line, with the setup command
    const missing =
      /setup 3d|cannot find (module|package)|ERR_MODULE_NOT_FOUND|no such file|ENOENT|not installed/i.test(
        m,
      );
    throw new Fail(
      missing
        ? `${op} needs the picture models and their runtime, which are not installed in this home (${m.split("\n")[0]!.slice(0, 120)})`
        : `${op} failed: ${m}`,
      missing || /setup 3d/.test(m)
        ? "run `agent-art setup 3d`, then repeat this call"
        : 'repeat once; if it fails again, state the outline by hand: {"op":"shape",...}',
    );
  }
  const stats = maskStats(res.mask);
  if (!stats.area)
    throw new Fail(
      `the ${op} model found nothing ${box ? "inside the box" : "in the picture"}`,
      op === "cutout"
        ? 'give a box round the subject: "box":[x0,y0,x1,y1]'
        : 'add a point inside the part: "points":[[x,y]], or a box round it',
    );
  const out = outPath(stateFile, st, `${op}-${name}`);
  const png = out.replace(/\.png$/, "-mask.png");
  await encodePng(
    { width: st.width, height: st.height, channels: 1, data: res.mask.a },
    png,
  );
  const madeBy = `model ${res.run.model}`;
  const loops = namedLoops(maskLoops(res.mask));
  await drawMask(
    st.picture,
    st.width,
    st.height,
    res.mask,
    `${op} "${name}": mask made by ${madeBy}, usable as it is (no accept); shape from_mask makes it an outline to accept`,
    out,
    { box, inside, outside },
  );
  st.masks = (st.masks ?? [])
    .filter((m) => m.name !== name)
    .concat({ name, png, made_by: madeBy, kind: op });
  let d = loadDoc(st);
  const prompt: { box?: number[]; inside?: number[][]; outside?: number[][] } =
    {};
  if (box) prompt.box = box;
  if (inside.length) prompt.inside = inside;
  if (outside.length) prompt.outside = outside;
  d = addMask(d, {
    name,
    picture: st.pictureName,
    file: png,
    made_by: madeBy,
    kind: op,
    state: "candidate",
    area_px: stats.area,
    bounds_px: stats.bounds,
    prompt,
    ...(res.run.score !== undefined ? { score: res.run.score } : {}),
  }).doc;
  saveDoc(st, d);
  const reply: Reply = {
    ok: true,
    mask: name,
    made_by: madeBy,
    state: "candidate",
    area_px: stats.area,
    bounds_px: stats.bounds,
    loops: loops
      .slice(0, 10)
      .map(
        (l) =>
          `${l.name} ${Math.round(l.loop.area)} px2 at [${Math.round(l.loop.bounds[0])},${Math.round(l.loop.bounds[1])}]`,
      ),
  };
  if (loops.length > 10) reply.more_loops = loops.length - 10;
  if (res.run.score !== undefined) reply.model_score = res.run.score;
  if (res.dropped) reply.pieces_dropped = res.dropped;
  reply.time_ms = {
    device: res.run.device,
    load: res.run.loadMs,
    encode: res.run.encodeMs,
    run: res.run.runMs,
  };
  reply.picture = out;
  reply.next = `Open the picture. Cyan line on the ${op === "cutout" ? "subject's outline" : "part's outline"} all round? {"op":"shape","name":"${name}","from_mask":"${name}"} turns the border into straight and arc sides. If not: ${op === "cutout" ? 'a box round the subject only, "outside":[[x,y]] on a wrong piece, "points":[[x,y]] on a missed one' : '"points":[[x,y]] inside where it is missing, "outside":[[x,y]] where it spills, or a tighter box'}, same name.`;
  return reply;
}

/** Op shape with from_mask: the mask's loop simplified into sides, each snapped within a few px. */
async function statedFromMask(
  st: State,
  call: Record<string, unknown>,
): Promise<NonNullable<Outline["stated"]>> {
  const mname = String(call.from_mask);
  const m = (st.masks ?? []).find((x) => x.name === mname);
  if (!m)
    throw new Fail(
      `no mask "${mname}" on this picture${st.masks?.length ? ` (masks: ${st.masks.map((x) => x.name).join(", ")})` : ""}`,
      `make it first: {"op":"cutout","name":"${mname}"} or {"op":"part","name":"${mname}","box":[x0,y0,x1,y1]}`,
    );
  const mask = await byteMask(m.png, st);
  const loops = namedLoops(maskLoops(mask));
  const want = String(call.loop ?? "outer");
  const L = loops.find((l) => l.name === want);
  if (!L)
    throw new Fail(
      `mask ${mname} has no loop "${want}"`,
      `one of ${loops.map((l) => l.name).join(", ")}: "loop":"hole1"`,
    );
  const d = loadDoc(st);
  const mpp = refsOf(d).pictures.find((p) => p.name === st.pictureName)?.scale
    ?.metres_per_px;
  const tol =
    call.tolerance !== undefined
      ? Number(call.tolerance)
      : mpp
        ? Math.max(1, Math.min(4, 0.0005 / mpp))
        : 1.5;
  if (!(tol >= 0.3 && tol <= 20))
    throw new Fail("tolerance must be 0.3 to 20 px", '"tolerance":1.5');
  const sides = simplifyLoop(L.loop.pts, tol);
  if (sides.length < 2)
    throw new Fail(
      `loop ${want} of mask ${mname} is too small to make sides`,
      "pick a larger loop or make the mask again",
    );
  const spec = statedFromBorder(
    sides,
    call.search !== undefined ? searchOf(call.search, []) : 3,
  );
  if (call.snap !== undefined) setSnap(spec, call.snap);
  return {
    spec,
    fromMask: {
      mask: mname,
      loop: want,
      tolerance: Math.round(tol * 100) / 100,
      madeBy: m.made_by,
      others: loops.filter((l) => l !== L).map((l) => l.name),
    },
  };
}

/** The shape reply for an outline from a mask: sides grouped by what they lie on. */
function maskReply(o: Outline, reply: Reply): Reply {
  if (!reply.ok) return reply;
  const fm = (o.stated as NonNullable<Outline["stated"]>)
    .fromMask as NonNullable<NonNullable<Outline["stated"]>["fromMask"]>;
  const sides = (reply.sides as Reply[]) ?? [];
  const on = (k: string) =>
    sides.filter((s) => s.on === k).map((s) => s.side as number);
  const edge = on("edge");
  const mask = on("mask");
  const moved = sides
    .filter((s) => s.on === "edge" && Math.abs(Number(s.moved_px)) >= 1.5)
    .map((s) => `S${s.side} ${s.moved_px}`);
  const out: Reply = {
    ok: true,
    outline: reply.outline,
    from_mask: `${fm.mask} ${fm.loop} (${fm.madeBy}), simplified within ${fm.tolerance} px`,
    sides: `${sides.length}: ${edge.length} on a picture edge, ${mask.length} on the mask border (no edge seen)`,
    on_edge: ranges(edge),
    on_mask: ranges(mask),
  };
  if (moved.length) out.moved_over_1_5px = moved;
  out.line_to_edge_px = reply.line_to_edge_px;
  if (fm.others.length) out.other_loops = fm.others.slice(0, 12);
  out.picture = reply.picture;
  out.next = `Open the picture. Solid sides lie on a picture edge, dashed ones on the mask border. All on the outline you mean? {"op":"accept"}. A side on the wrong edge: {"op":"adjust","sides":{"N":{"snap":false}}} puts it back on the mask border, or {"edge":2}.${fm.others.some((x) => x.startsWith("hole")) ? ` A hole as its own outline: {"op":"shape","name":"opening","from_mask":"${fm.mask}","loop":"hole1"}.` : ""}`;
  return out;
}

/**
 * "ink": true on a stated rect: the box fitted to the ink inside it (lettering, a label's print):
 * background is the median grey along the stated box's border, ink differs from it by over
 * max(24, 3 x the border's spread); the box is the ink's bounds plus "margin" px.
 */
async function inkBox(
  st: State,
  call: Record<string, unknown>,
): Promise<{ centre: Pt; size: [number, number]; reply: Reply }> {
  if (call.shape !== "rect")
    throw new Fail(
      '"ink" is for "shape":"rect"',
      '{"op":"shape","name":"label","shape":"rect","centre":[x,y],"size":[w,h],"ink":true}',
    );
  const c = asPt(call.centre ?? call.center, "centre");
  const sz = call.size as unknown;
  const size: [number, number] = Array.isArray(sz)
    ? [Number(sz[0]), Number(sz[1])]
    : [Number(sz), Number(sz)];
  if (!(size[0] > 4 && size[1] > 4))
    throw new Fail(
      "size must be [w,h] in px, the full width and height",
      '"size":[120,40]',
    );
  const margin = call.margin !== undefined ? Number(call.margin) : 0;
  if (!(margin >= 0 && margin <= 40))
    throw new Fail("margin must be 0 to 40 px", '"margin":2');
  const pic = await picture(st);
  const x0 = Math.max(0, Math.round(c[0] - size[0] / 2));
  const y0 = Math.max(0, Math.round(c[1] - size[1] / 2));
  const x1 = Math.min(pic.width - 1, Math.round(c[0] + size[0] / 2));
  const y1 = Math.min(pic.height - 1, Math.round(c[1] + size[1] / 2));
  const grey = (x: number, y: number) => {
    const i = (y * pic.width + x) * pic.channels;
    return pic.channels < 3
      ? pic.data[i]
      : 0.299 * pic.data[i] + 0.587 * pic.data[i + 1] + 0.114 * pic.data[i + 2];
  };
  const ring: number[] = [];
  for (let x = x0; x <= x1; x++) ring.push(grey(x, y0), grey(x, y1));
  for (let y = y0; y <= y1; y++) ring.push(grey(x0, y), grey(x1, y));
  ring.sort((a, b) => a - b);
  const bg = ring[ring.length >> 1];
  const dev = ring.map((v) => Math.abs(v - bg)).sort((a, b) => a - b);
  const thr = Math.max(24, 3 * dev[dev.length >> 1]);
  // ink rows and columns: at least 2 ink pixels each, so a speck does not stretch the box
  const cols = new Array(x1 - x0 + 1).fill(0);
  const rows = new Array(y1 - y0 + 1).fill(0);
  let n = 0;
  for (let y = y0 + 1; y < y1; y++)
    for (let x = x0 + 1; x < x1; x++)
      if (Math.abs(grey(x, y) - bg) > thr) {
        cols[x - x0]++;
        rows[y - y0]++;
        n++;
      }
  const first = (a: number[]) => a.findIndex((v) => v >= 2);
  const last = (a: number[]) =>
    a.length - 1 - [...a].reverse().findIndex((v) => v >= 2);
  if (n < 6 || first(cols) < 0 || first(rows) < 0)
    throw new Fail(
      `no ink found inside the box (background grey ${Math.round(bg)}, ink differs by over ${Math.round(thr)})`,
      'state the box round the print itself, or drop "ink" and use "snap":false',
    );
  const bx0 = x0 + first(cols) - margin;
  const bx1 = x0 + last(cols) + 1 + margin;
  const by0 = y0 + first(rows) - margin;
  const by1 = y0 + last(rows) + 1 + margin;
  return {
    centre: [(bx0 + bx1) / 2, (by0 + by1) / 2],
    size: [bx1 - bx0, by1 - by0],
    reply: {
      box: [bx0, by0, bx1, by1],
      margin_px: margin,
      background_grey: Math.round(bg),
      ink_px: n,
      note: "box fitted to the ink inside the stated rect; its sides are kept there (no edge snapping)",
    },
  };
}

// ---------------------------------------------------------------- camera fitted to the silhouette

/** Op camera: the picture's camera from a mesh and an accepted outline or a mask, no point pairs. */
async function cameraOp(
  stateFile: string,
  st: State,
  call: Record<string, unknown>,
): Promise<Reply> {
  const file = resolve(String(call.mesh ?? ""));
  if (!call.mesh || !existsSync(file))
    throw new Fail(
      `mesh not found: ${call.mesh ? file : "(none given)"}`,
      '"mesh":"<path to .obj, .stl, .glb or the kernel\'s .json>"',
    );
  let mesh: { positions: ArrayLike<number>; indices: ArrayLike<number> };
  try {
    mesh = readMeshFile(file);
  } catch (e) {
    throw new Fail(
      `mesh ${file}: ${errText(e)}`,
      "give an .obj, .stl, .glb or .json mesh",
    );
  }
  // the silhouette to fit: a mask by name, or an accepted outline by name
  let target: ByteMask;
  let what: string;
  if (call.mask !== undefined) {
    const m = (st.masks ?? []).find((x) => x.name === String(call.mask));
    if (!m)
      throw new Fail(
        `no mask "${String(call.mask)}" on this picture`,
        '{"op":"cutout","name":"subject"} first, or "outline":"<accepted outline name>"',
      );
    target = await byteMask(m.png, st);
    what = `mask ${m.name} (${m.made_by})`;
  } else if (call.outline !== undefined) {
    const o = st.outlines.find(
      (x) => x.accepted && x.name === String(call.outline) && x.closed,
    );
    if (!o || !o.segments)
      throw new Fail(
        `no accepted closed outline "${String(call.outline)}" on this picture`,
        '"outline":"<name of an accepted closed outline>" or "mask":"<mask name>"',
      );
    const cov = maskFromPolygon(
      sampleSegments(o.segments, 1),
      st.width,
      st.height,
    );
    const a = new Uint8Array(cov.a.length);
    for (let i = 0; i < a.length; i++) a[i] = Math.round(255 * cov.a[i]);
    target = { width: st.width, height: st.height, a };
    what = `outline ${o.name}`;
  } else
    throw new Fail(
      "give the silhouette to fit",
      '{"op":"camera","mesh":"<path>","mask":"subject"} or "outline":"<accepted outline>"',
    );
  let fov: [number, number] = [8, 100];
  if (call.fov !== undefined) {
    const v = call.fov as number[];
    if (
      !Array.isArray(v) ||
      v.length !== 2 ||
      !(v[0] >= 1 && v[1] <= 170 && v[0] < v[1])
    )
      throw new Fail(
        "fov must be [min, max] in degrees (vertical), within 1..170",
        '"fov":[20,70]',
      );
    fov = [v[0], v[1]];
  }
  let from: { az: number; el: number } | null = null;
  if (call.from !== undefined) {
    try {
      const v = resolveView(call.from as string);
      if (v.az === undefined || v.el === undefined)
        throw new Error("no angles");
      from = { az: v.az, el: v.el };
    } catch {
      throw new Fail(
        `from "${String(call.from)}" is not a view`,
        '"from":"front_left_low" (front, left, top, front_left, back_right_low ...) or "az:el"',
      );
    }
  }
  let within: number | undefined;
  if (call.within !== undefined) {
    within = Number(call.within);
    if (!from || !(within > 0 && within <= 180))
      throw new Fail(
        'within is the largest angle from "from" in degrees, 1 to 180, and needs "from"',
        '"from":"57:39","within":30',
      );
  }
  let side: "above" | "below" | undefined;
  if (call.side !== undefined) {
    if (call.side !== "above" && call.side !== "below")
      throw new Fail('side must be "above" or "below"', '"side":"above"');
    side = call.side;
    const reach = within ?? 60;
    if (from && (side === "above" ? from.el + reach < 0 : from.el - reach > 0))
      throw new Fail(
        `side "${side}" and from el ${from.el} (within ${reach} deg) leave no direction`,
        `"side":"${side}" alone, or a "from" on that side`,
      );
  }
  // a model of part of the subject: compare only inside the window (box or polygon)
  let win: Uint8Array | undefined;
  let winPoly: Pt[] | undefined;
  if (call.window !== undefined) {
    const v = call.window as unknown[];
    if (
      Array.isArray(v) &&
      v.length === 4 &&
      v.every((x) => typeof x === "number")
    ) {
      const b = v as number[];
      winPoly = [
        [b[0], b[1]],
        [b[2], b[1]],
        [b[2], b[3]],
        [b[0], b[3]],
      ];
    } else if (Array.isArray(v) && v.length >= 3)
      winPoly = v.map((p, i) => asPt(p, `window[${i}]`));
    else
      throw new Fail(
        "window must be a box [x0,y0,x1,y1] or a polygon [[x,y],...] in picture pixels",
        '"window":[[x,y],[x,y],[x,y],[x,y]] round the part of the picture the model covers',
      );
    const cov = maskFromPolygon(winPoly, st.width, st.height);
    win = new Uint8Array(cov.a.length);
    for (let i = 0; i < win.length; i++) win[i] = cov.a[i] >= 0.5 ? 255 : 0;
    target = { ...target, a: target.a.map((x, i) => (win![i] ? x : 0)) };
  }
  const pairs =
    call.pairs !== undefined
      ? await cameraPairs(
          file,
          mesh as { region?: ArrayLike<number>; regionNames?: string[] },
          st,
          call.pairs,
        )
      : undefined;
  const mirror =
    call.mirror === undefined
      ? undefined
      : (call.mirror as unknown[]).map((raw, i) => {
          const p = raw as { left?: unknown; right?: unknown; name?: string };
          const at = (v: unknown, w: string): Pt =>
            typeof v === "string"
              ? (st.points?.[v] ??
                (() => {
                  throw new Fail(
                    `mirror[${i}].${w}: no point "${v}" marked`,
                    `{"op":"points","points":{"${v}":[x,y]}} first`,
                  );
                })())
              : asPt(v, `mirror[${i}].${w}`);
          return {
            name:
              p.name ?? (typeof p.left === "string" ? p.left : `pair${i + 1}`),
            left: at(p.left, "left"),
            right: at(p.right, "right"),
          };
        });
  const fit = fitCameraToMask(mesh, win ? { ...target, window: win } : target, {
    fov,
    from,
    within,
    side,
    finest: call.finest !== undefined ? Number(call.finest) : undefined,
    pairs,
    mirror,
  });
  if (fit.mirror?.length) {
    st.lifted ??= { points: {}, lines: {}, planes: {} };
    for (const q of fit.mirror)
      st.lifted.points[q.name] = {
        at: q.at,
        twin: [-q.at[0], q.at[1], q.at[2]],
        residual_px: r1(q.residualPx),
        from: "mirrored pair (camera with a mesh)",
      };
    writeLifted(st, liftedFile(stateFile));
  }
  const cam = lookCamera(fit.params, mesh, st.width, st.height);
  const p = fit.params;
  // overlay: the mask border and the fitted silhouette's border over the picture
  const sil = silhouette(
    mesh,
    meshCentre(mesh).centre,
    p,
    st.width,
    st.height,
    1,
    st.width,
    st.height,
  );
  const silMask: ByteMask = {
    width: st.width,
    height: st.height,
    a: sil.map((v, i) => (v && (!win || win[i]) ? 255 : 0)),
  };
  const out = outPath(stateFile, st, "camera");
  await drawCameraOverlay(
    st,
    target,
    silMask,
    fit.gaps,
    out,
    winPoly,
    fit.pairs,
  );
  let sheet: string | undefined;
  if (call.sheet === true) {
    sheet = out.replace(/\.png$/, "-look.png");
    const view = { camera: cam, name: "fitted" };
    const s = await lookSheet(readMeshFile(file), {
      views: [view],
      reference: { file: st.picture, view },
      tile: Math.max(700, Math.min(1000, st.height)),
    });
    writeFileSync(sheet, s.png);
  }
  const r1d = (v: number) => Math.round(v * 10) / 10;
  let d = loadDoc(st);
  d = setCamera(d, st.pictureName, {
    ...cam,
    fitted_to: what,
    overlap: Math.round(fit.iou * 1000) / 1000,
    border_mean_px: r1d(fit.meanPx),
  } as unknown as JsonObject).doc;
  saveDoc(st, d);
  // the first line: which mirror answer was taken, or that a part-model wants a window
  const notes: string[] = [];
  if (fit.mirrorFromBelow && fit.second)
    notes.push(
      `Seen from above (el ${r1d(p.el)}). The mirror answer from below (az ${r1d(fit.second.params.az)}, el ${r1d(fit.second.params.el)}) fits about as well; ask for it with "side":"below".`,
    );
  if (!win && fit.iou < WINDOW_HINT_OVERLAP)
    notes.push(
      `Overlap ${Math.round(fit.iou * 1000) / 1000} is under ${WINDOW_HINT_OVERLAP}: if the model covers only part of the subject, fit again with "window":[[x,y],...] round that part of the picture, so the rest is not counted as a gap.`,
    );
  const reply: Reply = {
    ok: true,
    ...(notes.length ? { note: notes.join(" ") } : {}),
    camera: cam,
    ...(side || from
      ? {
          searched: `${side ? `side ${side}` : ""}${side && from ? ", " : ""}${from ? `within ${within ?? 60} deg of az ${from.az} el ${from.el}` : ""}`,
        }
      : {}),
    angles_deg: {
      az: r1d(p.az),
      el: r1d(p.el),
      roll: r1d(p.roll),
      fov: r1d(p.fov),
    },
    distance_m: Math.round(p.distance * 1000) / 1000,
    shift_px: [r1d(p.sx), r1d(p.sy)],
    fitted_to: what,
    overlap: Math.round(fit.iou * 1000) / 1000,
    border_px: { mean: r1d(fit.meanPx), worst: r1d(fit.worstPx) },
    gaps: fit.gaps.map(
      (g) => `${g.px} px at [${g.at[0]},${g.at[1]}]: ${g.kind}`,
    ),
  };
  if (fit.second)
    reply.second_best = {
      az: r1d(fit.second.params.az),
      el: r1d(fit.second.params.el),
      overlap: Math.round(fit.second.iou * 1000) / 1000,
      border_mean_px: r1d(fit.second.meanPx),
      apart_deg: r1d(fit.second.apartDeg),
    };
  if (fit.mirror)
    reply.mirror = fit.mirror.map(
      (q) =>
        `${q.name}: [${q.at.map((v) => Math.round(v * 1000) / 1000).join(", ")}] m, ${r1d(q.residualPx)} px`,
    );
  if (fit.pairs) {
    reply.pairs = fit.pairs.map(
      (q) =>
        `${q.name}: ${Number.isFinite(q.residualPx) ? `${r1d(q.residualPx)} px` : "not seen"}${q.overlap !== undefined ? `, overlap ${q.overlap}` : ""}${q.hidden ? `, ${Math.round(q.hidden * 100)} % hidden` : ""}`,
    );
    if (fit.disagree?.length)
      reply.disagree = `${fit.disagree.join(", ")}: far off where the others agree. Check that each names the same part on both sides, or fit again without it.`;
  }
  const pairsDecide =
    !!fit.pairs &&
    !!fit.second &&
    (fit.second.pairMeanPx ?? 0) >
      2 * Math.max(4, meanFinite(fit.pairs.map((q) => q.residualPx)));
  reply.sure =
    !fit.second ||
    fit.second.meanPx > Math.max(2, 2 * fit.meanPx) ||
    pairsDecide
      ? "one direction fits clearly best"
      : `two directions fit about as well (${r1d(fit.second.apartDeg)} deg apart): a mirror or a symmetric model; state the side ("side":"above" or "below") or a rough direction ("from":"az:el", searched within 60 deg), or fit a part only one side has`;
  reply.time_ms = fit.ms;
  reply.time_stages_ms = fit.stages;
  reply.picture = out;
  if (sheet) reply.sheet = sheet;
  reply.next = `Open the picture: cyan is the ${call.mask !== undefined ? "mask" : "outline"}, orange the model's silhouette from the fitted camera, red rings the largest gaps. Overlap near 1 and gaps under a few px: the camera holds. Large gaps in one place with the rest on the line: the model's form is off there, not the camera. Use the camera: look views [{"camera": <camera>}] with "reference":{"file":"<picture>","view":{"camera": <camera>}}.`;
  return reply;
}

function liftedFile(stateFile: string): string {
  return stateFile.replace(/\.json$/i, "") + "-lifted.json";
}

/** The picture's camera as a basis, or null when it has none. */
function pictureBasis(st: State) {
  const pic = refsOf(loadDoc(st)).pictures.find(
    (p) => p.name === st.pictureName,
  );
  const cam = pic?.camera as
    | {
        fov: number;
        position: V3;
        target: V3;
        matrix?: number[];
        projection?: number[];
      }
    | undefined;
  return cam ? basisFromLook(cam, st.width, st.height) : null;
}

/**
 * "show":true on points, lift and camera: the marks picture ("crop": a crop name or [x,y,w,h]);
 * "show3d":true on lift: the lifted model as a mesh for the look CLI.
 */
async function showMarks(
  stateFile: string,
  st: State,
  call: Record<string, unknown>,
  reply: Reply,
): Promise<Reply> {
  if (call.show3d === true && st.lifted && typeof call.part === "string") {
    // one part alone, one copy, framed to it, corners numbered on the sheet
    const pre = `${call.part}_`;
    const pts = Object.entries(st.lifted.points)
      .filter(([n]) => n.startsWith(pre))
      .map(([name, p]) => ({ name, at: p.at }));
    const fac = st.lifted.facets?.[call.part];
    for (const [name, at] of Object.entries(fac?.at ?? {}))
      if (!pts.some((p) => p.name === name)) pts.push({ name, at });
    const at = new Map(pts.map((p) => [p.name, p.at]));
    const rods = (fac?.edges ?? [])
      .filter(([a, b]) => at.has(a) && at.has(b))
      .map(([a, b]) => [at.get(a)!, at.get(b)!] as [V3, V3]);
    reply.model_picture = await partSheet(
      outPath(stateFile, st, "part3d"),
      pts,
      rods,
    );
    reply.model_marks = `marks on the sheet: ${pts.map((p, i) => `${i + 1}=${p.name}`).join(" ")}`;
  } else if (call.show3d === true && st.lifted) {
    const file = stateFile.replace(/\.json$/i, "") + "-lifted-mesh.json";
    reply.model = file;
    reply.model_note = writeLiftedMesh(st.lifted, file);
    // the marker picture: the lifted points and lines in the 8 standard views
    const png = file.replace(/\.json$/i, ".png");
    try {
      const s = await lookSheet(readMeshFile(file), { tile: 700 });
      writeFileSync(png, s.png);
      reply.model_picture = png;
      reply.look = `Open ${png}: the lifted points and lines in 8 views. Points not on one plate, a pod below its plate, a line that bends away: repair the marks or state a plane before building.`;
    } catch (e) {
      reply.model_picture = `not drawn: ${errText(e)}`;
      reply.look = `node src/core3d/look/cli.ts ${file} <out.png>: the 8 standard views.`;
    }
  }
  if (call.show !== true) return reply;
  let view;
  try {
    view = marksView(
      st,
      call.crop,
      call.zoom !== undefined ? Number(call.zoom) : undefined,
    );
  } catch (e) {
    throw new Fail(
      (e as Error).message,
      `{"op":"crop","name":"<name>","rect":[x,y,w,h]} first, or "crop":[x,y,w,h]`,
    );
  }
  const out = outPath(stateFile, st, "marks");
  const B = pictureBasis(st);
  const d = await drawMarks(st.picture, st, B, view, out, {
    only: typeof call.only === "string" ? call.only : undefined,
  });
  reply.marks_picture = out;
  const bad = d.checks.filter((c) => c.bad);
  if (d.checks.length)
    reply.twins = bad.length
      ? `${bad.map((c) => `${c.name} misses the vanishing point by ${Math.round(c.missPx * 10) / 10} px`).join("; ")} (red in the picture): left and right not twins, or one mark is off`
      : `all ${d.checks.length} twin lines meet in one vanishing point (worst ${Math.round(Math.max(...d.checks.map((c) => c.missPx)) * 10) / 10} px)`;
  return reply;
}

/** Accepted outlines as dense picture lines, for lifting. */
function outlineOfState(st: State): OutlineOf {
  return (name) => {
    const o = st.outlines.find(
      (x) => x.accepted && x.name === name && x.segments,
    );
    if (!o) return null;
    const pts = sampleSegments(o.segments!, 2);
    return { pts, closed: o.closed };
  };
}

function meanFinite(v: number[]): number {
  const f = v.filter((x) => Number.isFinite(x));
  return f.length ? f.reduce((a, b) => a + b, 0) / f.length : 0;
}

/**
 * The stated pairs of op camera: the picture side by mask, accepted outline or point; the model side
 * by region (exact, an op id, or a role such as "pod" for "hull:pod.left") or a landmark in the mesh
 * file's JSON (`landmarks: [{name, at}]`).
 */
async function cameraPairs(
  file: string,
  mesh: { region?: ArrayLike<number>; regionNames?: string[] },
  st: State,
  raw: unknown,
): Promise<CamPair[]> {
  const shape =
    '"pairs":[{"picture":"canopy","model":"hull:canopy"},{"picture":[x,y],"model":"nose_tip"}]';
  if (!Array.isArray(raw) || !raw.length)
    throw new Fail("pairs must be a list of {picture, model}", shape);
  let landmarks: { name: string; at: V3 }[] = [];
  if (/\.json$/i.test(file)) {
    try {
      const j = JSON.parse(readFileSync(file, "utf8")) as {
        landmarks?: { name: string; at: V3 }[];
      };
      if (Array.isArray(j.landmarks)) landmarks = j.landmarks;
    } catch {
      // the mesh reader already accepted the file; no landmarks then
    }
  }
  const names = mesh.regionNames ?? [];
  const regionOf = (want: string): number[] =>
    mesh.region ? trianglesNamed(mesh.region, names, want) : [];
  const out: CamPair[] = [];
  for (const [i, item] of raw.entries()) {
    const p = item as { picture?: unknown; model?: unknown; name?: unknown };
    if (!p || p.picture === undefined || typeof p.model !== "string")
      throw new Fail(`pairs[${i}] needs "picture" and "model"`, shape);
    let picture: CamPair["picture"];
    let name: string;
    if (Array.isArray(p.picture)) {
      const pt = asPt(p.picture, `pairs[${i}].picture`);
      picture = { point: pt };
      name = typeof p.name === "string" ? p.name : p.model;
    } else {
      const want = String(p.picture);
      name = typeof p.name === "string" ? p.name : want;
      const m = (st.masks ?? []).find((x) => x.name === want);
      const o = st.outlines.find(
        (x) => x.accepted && x.name === want && x.closed && x.segments,
      );
      if (m) picture = { mask: (await byteMask(m.png, st)).a };
      else if (o) {
        const cov = maskFromPolygon(
          sampleSegments(o.segments!, 1),
          st.width,
          st.height,
        );
        picture = { mask: Uint8Array.from(cov.a, (v) => Math.round(255 * v)) };
      } else
        throw new Fail(
          `pairs[${i}]: no mask or accepted closed outline "${want}" on this picture`,
          `{"op":"part","name":"${want}","box":[x0,y0,x1,y1]} first, or a point: "picture":[x,y]`,
        );
    }
    const lm = landmarks.find((l) => l.name === p.model);
    let model: CamPair["model"];
    if (lm) model = { point: lm.at };
    else {
      const tris = regionOf(p.model);
      if (!tris.length)
        throw new Fail(
          `pairs[${i}]: no region or landmark "${p.model}" in the mesh`,
          `regions: ${names.slice(0, 12).join(", ")}${names.length > 12 ? ` (+${names.length - 12} more)` : ""}${landmarks.length ? `; landmarks: ${landmarks.map((l) => l.name).join(", ")}` : ""}`,
        );
      model = { tris };
    }
    out.push({ name, picture, model });
  }
  return out;
}

/**
 * {"op":"compare","mesh":"<mesh>","outline":"<closed outline or mask>","lines":["<traced line>"],
 *  "parts":[{"picture","model"}],"rect":[x,y,w,h],"sensitivity":2,"min_length":15}: the model
 * through the picture's camera against the picture: its creases and outline edges against the
 * picture's straight lines (found by suggest "facets" over the model's box, plus traced lines),
 * its outline against a traced outline, and parts against picture parts. One sheet.
 */
async function compareOp(
  stateFile: string,
  st: State,
  call: Record<string, unknown>,
): Promise<Reply> {
  const B = pictureBasis(st);
  if (!B)
    throw new Fail(
      "this picture has no camera yet",
      '{"op":"camera","mirror":[...],"length":{...}} first',
    );
  const file = resolve(String(call.mesh ?? ""));
  if (!call.mesh || !existsSync(file))
    throw new Fail(
      `mesh not found: ${call.mesh ? file : "(none given)"}`,
      '"mesh":"<path to the model: .obj, .stl, .glb or the kernel\'s .json>"',
    );
  let mesh: ReturnType<typeof readMeshFile>;
  try {
    mesh = readMeshFile(file);
  } catch (e) {
    throw new Fail(
      `mesh ${file}: ${errText(e)}`,
      "give an .obj, .stl, .glb or .json mesh",
    );
  }
  const W = st.width;
  const H = st.height;
  // the picture's lines: the state's line store (found once, fixed numbers; "refresh":true finds
  // them again over "rect" or the whole picture), limited to a part or a rectangle when stated
  const S = await ensureLines(
    st,
    {
      refresh: call.refresh,
      rect: call.refresh ? call.rect : undefined,
      sensitivity: call.sensitivity,
    },
    facetDeps(stateFile, st),
  );
  let within: [number, number, number, number] | null = null;
  let key = "";
  if (typeof call.part === "string") {
    key = call.part;
    const g = st.facetGraphs?.[call.part];
    const marks = Object.entries(st.points ?? {})
      .filter(([n]) => (st as LiftState).markPart?.[n] === call.part)
      .map(([, p]) => p);
    if (g && g.rect[2] > 0) within = g.rect;
    else if (marks.length >= 2) {
      const xs = marks.map((p) => p[0]);
      const ys = marks.map((p) => p[1]);
      const pad =
        0.15 *
        Math.max(
          Math.max(...xs) - Math.min(...xs),
          Math.max(...ys) - Math.min(...ys),
        );
      within = [
        Math.min(...xs) - pad,
        Math.min(...ys) - pad,
        Math.max(...xs) - Math.min(...xs) + 2 * pad,
        Math.max(...ys) - Math.min(...ys) + 2 * pad,
      ];
    } else
      throw new Fail(
        `part ${call.part}: no region (no facet graph and fewer than 2 marks of the part)`,
        '"rect":[x,y,w,h], or mark the part first ({"op":"points","part":"<part>",...} or {"op":"facets","part":"<part>","rect":[...]})',
      );
  } else if (call.rect !== undefined && !call.refresh) {
    const r = call.rect as number[];
    if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isFinite))
      throw new Fail(
        "rect must be [x,y,w,h] in picture pixels",
        '"rect":[100,200,600,400]',
      );
    within = r as [number, number, number, number];
    key = `rect ${r.map(Math.round).join(",")}`;
  }
  const minLen = call.min_length !== undefined ? Number(call.min_length) : 25;
  // marks by number ("corner N") take the store's corners
  st.suggested = {
    corners: S.corners,
    edges: S.lines.map((l) => ({ n: l.n, a: l.a, b: l.b })),
  };
  const cornerAt = (p: Pt): number | null => {
    const c = S.corners.find(
      (q) => Math.hypot(q.at[0] - p[0], q.at[1] - p[1]) <= 3,
    );
    return c ? c.n : null;
  };
  const lines: PictureLine[] = linesIn(S, within, 4).map((l) => ({
    name: `line ${l.n}`,
    a: l.a,
    b: l.b,
    ends: [cornerAt(l.a), cornerAt(l.b)],
    contrast: l.contrast,
  }));
  const ignoredHere =
    linesIn(S, within, 4, true).length - linesIn(S, within, 4).length;
  for (const name of (call.lines ?? []) as unknown[]) {
    const o = st.outlines.find(
      (x) => x.accepted && x.name === String(name) && x.segments,
    );
    if (!o)
      throw new Fail(
        `lines: no accepted outline "${String(name)}"`,
        `accepted: ${
          st.outlines
            .filter((x) => x.accepted)
            .map((x) => x.name)
            .join(", ") || "none"
        }`,
      );
    o.segments!.forEach((s, i) => {
      if (s.kind === "line")
        lines.push({
          name: `${o.name}.${i + 1}`,
          a: s.from,
          b: s.to,
          ends: [cornerAt(s.from), cornerAt(s.to)],
        });
    });
  }
  // the subject's outline: an accepted closed outline or a mask
  let outline: Pt[] | undefined;
  // "outline":true draws the model's outline and counts the picture lines inside and outside it
  if (call.outline !== undefined && call.outline !== true) {
    const want = String(call.outline);
    const o = st.outlines.find(
      (x) => x.accepted && x.name === want && x.closed && x.segments,
    );
    const m = (st.masks ?? []).find((x) => x.name === want);
    if (o) outline = sampleSegments(o.segments!, 2);
    else if (m) {
      const loops = maskLoops(await byteMask(m.png, st));
      const big = loops.sort((a, b) => b.pts.length - a.pts.length)[0];
      outline = big?.pts;
    } else
      throw new Fail(
        `outline: no accepted closed outline or mask "${want}"`,
        '"outline":"silhouette"',
      );
  }
  const num = (k: string) =>
    call[k] !== undefined ? Number(call[k]) : undefined;
  const c = compareCreases(mesh, B, W, H, lines, {
    crease_deg: num("crease_deg"),
    near_px: num("near_px"),
    angle_deg: num("angle_deg"),
    min_length: minLen,
    outline: outline as [number, number][] | undefined,
    model_outline: call.outline === true || call.model_outline === true,
    ...(within ? { within } : {}),
  });
  const reply: Reply = { ok: true, creases: c.reply };
  if (key)
    reply.part = `${key}: counts of the lines and the model's creases inside [${within!.map(Math.round).join(", ")}] only`;
  if (ignoredHere)
    reply.ignored = `${ignoredHere} lines marked not a border are not counted ({"op":"lines"} lists them)`;
  // the change since the last compare of the same part (lines keep their numbers between calls)
  const cr = c.pieces.filter((p) => p.kind === "crease");
  const judged = c.lines.filter((l) => l.inside);
  const now: CompareCounts = {
    creases: cr.length,
    creases_on_line: cr.filter((p) => p.matched).length,
    lines: judged.length,
    lines_with_crease: judged.filter((l) => l.matched).length,
  };
  S.compares ??= {};
  const was = S.compares[key];
  reply.change = was
    ? `since the last compare${key ? ` of ${key}` : ""}: picture lines with a crease ${was.lines_with_crease} -> ${now.lines_with_crease} of ${was.lines} -> ${now.lines}; creases on a line ${was.creases_on_line} -> ${now.creases_on_line} of ${was.creases} -> ${now.creases}`
    : `first compare${key ? ` of ${key}` : ""}: picture lines with a crease ${now.lines_with_crease} of ${now.lines}; creases on a line ${now.creases_on_line} of ${now.creases}`;
  S.compares[key] = now;
  if (call.file === true) {
    const listFile = outPath(stateFile, st, "compare").replace(
      /\.png$/,
      ".json",
    );
    writeFileSync(
      listFile,
      JSON.stringify(
        {
          counts: now,
          lines_with_no_crease: c.missing.map((r) => ({
            line: r.line.name,
            px: Math.round(r.lengthPx),
            a: r.line.a,
            b: r.line.b,
            ends: r.line.ends,
            covered: Math.round(r.covered * 100) / 100,
          })),
          lines_with_crease: judged
            .filter((l) => l.matched)
            .map((r) => ({ line: r.line.name, px: Math.round(r.lengthPx) })),
          creases_with_no_line: cr
            .filter((p) => !p.matched)
            .map((p) => ({
              crease: p.n,
              px: Math.round(p.lengthPx),
              a: p.a,
              b: p.b,
              edge: p.edge,
              nearest: p.nearest,
            })),
        },
        null,
        1,
      ),
    );
    reply.list = listFile;
  }
  // parts through the same camera (perspective part compare)
  if (call.parts !== undefined) {
    const pairs = await cameraPairs(file, mesh, st, call.parts);
    const parts = pairs.flatMap((p) =>
      "mask" in p.picture && "tris" in p.model
        ? [{ name: p.name, mask: p.picture.mask, tris: p.model.tris }]
        : [],
    );
    reply.parts = comparePerspectiveParts(mesh, B, W, H, parts).lines;
  }
  const zoom = Math.min(1, 1400 / Math.max(W, H));
  const out = outPath(stateFile, st, "compare");
  await renderCrop(
    st.picture,
    { x: 0, y: 0, w: W, h: H },
    zoom,
    { left: 0, top: 44 },
    creaseSvg(c, W, H, zoom, 44, "compare through the picture camera"),
    out,
    true,
  );
  reply.picture = out;
  reply.next = c.missing.length
    ? `Open it. Lift the ends of the longest magenta lines (marks by number: {"op":"points","points":{"<name>":{"corner":N}}}), then add them as lines of the body.`
    : "Open it. Orange creases have no picture line: move them onto the picture or leave them if the picture hides them.";
  return reply;
}

async function drawCameraOverlay(
  st: State,
  target: ByteMask,
  sil: ByteMask,
  gaps: { at: [number, number]; px: number }[],
  out: string,
  window?: Pt[],
  pairs?: {
    name: string;
    picture: [number, number];
    model: [number, number] | null;
  }[],
): Promise<void> {
  const zoom = Math.min(1, 1400 / Math.max(st.width, st.height));
  const margin = { left: 0, top: 28 };
  const X = (x: number) => (x * zoom + margin.left).toFixed(1);
  const Y = (y: number) => (y * zoom + margin.top).toFixed(1);
  const path = (pts: Pt[]) =>
    `M${pts.map((q) => `${X(q[0])},${Y(q[1])}`).join("L")}Z`;
  const parts: string[] = [];
  for (const [m, col] of [
    [target, "#36e0ff"],
    [sil, "#ff8c1a"],
  ] as const)
    for (const l of maskLoops(m))
      parts.push(
        `<path d="${path(l.pts)}" fill="none" stroke="${col}" stroke-width="1.6"/>`,
      );
  if (window)
    parts.push(
      `<path d="${path(window)}" fill="none" stroke="#ffd84a" stroke-width="1.5" stroke-dasharray="8 5"/>`,
    );
  gaps.forEach((g, i) =>
    parts.push(
      `<circle cx="${X(g.at[0])}" cy="${Y(g.at[1])}" r="14" fill="none" stroke="#ff2a2a" stroke-width="2.5"/>`,
      `<text x="${X(g.at[0] + 18 / zoom)}" y="${Y(g.at[1])}" font-family="sans-serif" font-size="14" fill="#ff2a2a" stroke="#000" stroke-width="3" paint-order="stroke">${i + 1}: ${g.px} px</text>`,
    ),
  );
  for (const q of pairs ?? []) {
    parts.push(
      `<circle cx="${X(q.picture[0])}" cy="${Y(q.picture[1])}" r="5" fill="#36e0ff" stroke="#000"/>`,
    );
    if (q.model)
      parts.push(
        `<line x1="${X(q.picture[0])}" y1="${Y(q.picture[1])}" x2="${X(q.model[0])}" y2="${Y(q.model[1])}" stroke="#ffd84a" stroke-width="2"/>`,
        `<circle cx="${X(q.model[0])}" cy="${Y(q.model[1])}" r="5" fill="#ff8c1a" stroke="#000"/>`,
      );
    parts.push(
      `<text x="${X(q.picture[0] + 9 / zoom)}" y="${Y(q.picture[1] - 9 / zoom)}" font-family="sans-serif" font-size="13" fill="#fff" stroke="#000" stroke-width="3" paint-order="stroke">${q.name.replace(/[<>&"]/g, "")}</text>`,
    );
  }
  parts.push(
    `<text x="6" y="19" font-family="sans-serif" font-size="15" fill="#eee">camera fit: cyan silhouette to fit, orange model from the fitted camera, red the largest gaps${pairs?.length ? ", dots: pair centres (cyan picture, orange model)" : ""}</text>`,
  );
  const W = Math.round(st.width * zoom);
  const H = Math.round(st.height * zoom) + margin.top;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${parts.join("")}</svg>`;
  await renderCrop(
    st.picture,
    { x: 0, y: 0, w: st.width, h: st.height },
    zoom,
    margin,
    svg,
    out,
    true,
  );
}

async function runOp(
  stateFile: string,
  op: string,
  call: Record<string, unknown>,
  st0: State | null,
): Promise<{ st: State; reply: Reply }> {
  let st = st0;
  if (op === "open") {
    st = await openPicture(stateFile, st, call);
    const carried = st.carried;
    delete st.carried;
    return {
      st,
      reply: {
        ok: true,
        picture_name: st.pictureName,
        view: st.view,
        size_px: [st.width, st.height],
        ...(carried ? { carried } : {}),
        next: `{"op":"crop","rect":[x,y,w,h],"zoom":4} around a part (w and h up to about ${Math.min(st.width, 350)} px), or {"op":"start",...} with rough points.`,
      },
    };
  }
  if ((op === "start" || op === "shape") && call.picture)
    st = await openPicture(stateFile, st, call);
  if (!st)
    throw new Fail(
      "no picture open",
      '{"op":"start","picture":"<path>","view":"left","name":"part","points":[[x,y],...],"closed":true}',
    );
  switch (op) {
    case "crop": {
      const a = call.rect as number[];
      if (!Array.isArray(a) || a.length !== 4 || !a.every(Number.isFinite))
        throw new Fail(
          "rect must be [x,y,w,h] in picture pixels",
          '{"op":"crop","rect":[100,200,300,200],"zoom":4}',
        );
      const rect = clampRect(
        { x: a[0], y: a[1], w: a[2], h: a[3] },
        st.width,
        st.height,
      );
      const zoom = Math.max(
        1,
        Math.min(12, Number(call.zoom ?? autoZoom(rect))),
      );
      const out = outPath(stateFile, st, "crop");
      const d = await drawCrop(st.picture, rect, zoom, out);
      const cname = typeof call.name === "string" ? call.name : null;
      if (cname) {
        st.crops ??= {};
        // the crop picture's margin for labels: 46 px left, 20 px top (draw.ts)
        st.crops[cname] = {
          rect: [rect.x, rect.y, rect.w, rect.h],
          zoom,
          margin: [46, 20],
        };
      }
      return {
        st,
        reply: {
          ok: true,
          picture: out,
          rect: [rect.x, rect.y, rect.w, rect.h],
          zoom,
          size_px: [d.width, d.height],
          ...(cname ? { crop: cname } : {}),
          next: cname
            ? `Open it. Marks in this crop's own pixels: {"op":"points","in":"${cname}","points":{"name":[x,y]}}; a close marks picture: "show":true,"crop":"${cname}".`
            : 'Open it. Read rough points off the grid labels (picture pixels), then {"op":"start","name":"...","points":[[x,y],...],"closed":true} (closed:false for an open line).',
        },
      };
    }
    case "suggest": {
      // corner and edge candidates from the picture's own edges, numbered on a picture
      const a = (
        typeof call.crop === "string"
          ? st.crops?.[call.crop]?.rect
          : (call.rect ?? [0, 0, st.width, st.height])
      ) as number[] | undefined;
      if (!Array.isArray(a) || a.length !== 4 || !a.every(Number.isFinite))
        throw new Fail(
          "suggest takes rect [x,y,w,h] in picture pixels or crop: a crop's name",
          '{"op":"suggest","rect":[100,200,300,200]}',
        );
      const rect = clampRect(
        { x: a[0], y: a[1], w: a[2], h: a[3] },
        st.width,
        st.height,
      );
      const raster = await decode(st.picture);
      const found = suggest(raster, [rect.x, rect.y, rect.w, rect.h], {
        max: Number(call.max ?? 80),
        ...(call.kind === "facets" ? { kind: "facets" as const } : {}),
        ...(call.sensitivity !== undefined
          ? { sensitivity: Number(call.sensitivity) }
          : {}),
        ...(call.min_length !== undefined
          ? { min_length: Number(call.min_length) }
          : {}),
      });
      // turns of a traced or mask outline as corners too; numbers kept from the last proposals
      if (call.only === "outline" && typeof call.outline !== "string")
        throw new Fail(
          'suggest only: "outline" needs outline: the traced or mask outline whose corners to propose',
          '{"op":"suggest","rect":[100,200,300,200],"outline":"top_all","only":"outline"}',
        );
      if (typeof call.outline === "string") {
        // this session's outline, or an accepted one of this picture in the document (a mask outline)
        const o = st.outlines.find(
          (x) => x.name === call.outline && x.segments,
        );
        let from: Pt[] | null = o
          ? o.segments!.map((s) => (s as { from: Pt }).from)
          : null;
        if (!from) {
          const d = refsOf(loadDoc(st)).outlines.find(
            (x) => x.name === call.outline && x.picture === st.pictureName,
          );
          if (d) from = segsFromPx(d.segments_px).map((s) => s.from as Pt);
        }
        if (!from)
          throw new Fail(
            `suggest: no outline "${call.outline}" on ${st.pictureName} (in this session or the document)`,
            "accept the outline first, or leave outline out",
          );
        // only the outline's corners: no picture edges (panel lines, highlights)
        if (call.only === "outline") {
          found.corners = [];
          found.edges = [];
        }
        addTurns(
          found,
          outlineTurns(from, { rect: [rect.x, rect.y, rect.w, rect.h] }),
        );
        if (call.only === "outline" && call.max !== undefined)
          found.corners = found.corners.slice(0, Number(call.max));
      }
      const kn = keepNumbers(st.suggested, found);
      st.suggested = kn.store;
      let twin: ReturnType<typeof twinCandidates> | null = null;
      let ranked: ReturnType<typeof rankTwins> | null = null;
      let from: [number, number] | null = null;
      if (call.twin_of !== undefined) {
        const B = pictureBasis(st);
        if (!B)
          throw new Fail(
            "twin_of needs the picture's camera",
            '{"op":"camera",...} first',
          );
        from =
          typeof call.twin_of === "string"
            ? (st.points?.[call.twin_of] ?? null)
            : (call.twin_of as [number, number]);
        if (!from)
          throw new Fail(
            `twin_of: no mark "${String(call.twin_of)}"`,
            '"twin_of":"<mark name>" or [x,y]',
          );
        twin = twinCandidates(B, from, found.corners, Number(call.within ?? 3));
        ranked = rankTwins(
          st,
          B,
          typeof call.twin_of === "string" ? call.twin_of : from,
          twin.near,
        );
      }
      const zoom = Math.max(
        1,
        Math.min(12, Number(call.zoom ?? autoZoom(rect))),
      );
      const out = outPath(stateFile, st, "suggest");
      await drawSuggest(
        st.picture,
        rect,
        zoom,
        found.corners,
        found.edges,
        out,
        twin && from
          ? { from, dir: twin.dir, near: twin.near.map((c) => c.n) }
          : undefined,
      );
      return {
        st,
        reply: {
          ok: true,
          picture: out,
          corners: found.corners.length,
          edges: found.edges.length,
          ...(twin
            ? {
                twin_line: `through ${String(call.twin_of)} toward the x vanishing point ${twin.vp ? `[${twin.vp.map((x) => Math.round(x)).join(", ")}]` : "(at infinity)"}`,
                twin_candidates: ranked
                  ? ranked.ranked.map(twinText)
                  : twin.near.map(
                      (c) =>
                        `corner ${c.n} [${c.at.join(", ")}]: ${c.off_px} px off the line, ${c.along_px} px along`,
                    ),
                ...(ranked &&
                noPlausibleTwin(ranked.ranked, Number(call.within ?? 3))
                  ? {
                      twin_none: noPlausibleTwin(
                        ranked.ranked,
                        Number(call.within ?? 3),
                      ),
                    }
                  : {}),
                ...(ranked && !ranked.part
                  ? {
                      twin_part: `the mark has no part: mark it with "part":"<name>" (or "in":"<crop>") to rank candidates of the same part first`,
                    }
                  : ranked && !ranked.region
                    ? {
                        twin_part: `part ${ranked.part}: none of its marks is lifted yet, so no candidate is placed by part`,
                      }
                    : {}),
              }
            : {}),
          corner_list: found.corners.map((c) => `${c.n} [${c.at.join(", ")}]`),
          numbers: `${kn.kept} corners found again keep their numbers, ${kn.added} new; state a shape by them: {"op":"shape","name":"<n>","corners":[12,15,[x,y],16]}`,
          next: twin
            ? `Open it. The twin is one of the pink corners, most likely the first "same part" one with a small residual: {"op":"points","points":{"<name>_r":{"corner":N}}}.`
            : 'Open it. Mark by number: {"op":"points","points":{"nose":{"corner":12},"chine_a":{"edge":7,"end":"a"}}}; typed points move to the nearest corner with "snap":true (radius 4 px) or "snap":<px>.',
        },
      };
    }
    case "start": {
      const pts = call.points as unknown[];
      const closed = call.closed !== false;
      const ex = closed
        ? '"points":[[x,y],[x,y],[x,y],...],"closed":true'
        : '"points":[[x,y],[x,y],...],"closed":false';
      if (!Array.isArray(pts) || pts.length < (closed ? 3 : 2))
        throw new Fail(
          `${closed ? "a closed outline needs at least 3" : "an open line needs at least 2"} points`,
          `{"op":"start","name":"part",${ex}}`,
        );
      if (pts.length > 40)
        throw new Fail(
          `${pts.length} points; at most 40`,
          "give points only at corners and every 30 to 60 px along curves",
        );
      const points = pts.map((p, i) => asPt(p, `points[${i}]`));
      for (let i = 0; i < points.length; i++)
        for (const p of [points[i]])
          if (p[0] < 0 || p[1] < 0 || p[0] > st.width || p[1] > st.height)
            throw new Fail(
              `points[${i}] ${JSON.stringify(p)} is outside the picture (${st.width} x ${st.height} px)`,
              "read points off a crop's grid labels: they are picture pixels",
            );
      for (let i = 0; i + (closed ? 0 : 1) < points.length; i++) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1)
          throw new Fail(
            `points ${i} and ${(i + 1) % points.length} are the same`,
            `remove one of them`,
          );
      }
      const name = String(call.name ?? `part${st.outlines.length + 1}`);
      const o: Outline = {
        name,
        closed,
        points,
        radius: Math.max(3, Math.min(20, Number(call.radius ?? 8))),
        choice: null,
        followed: null,
        segments: null,
        shape: null,
        shapeMode: "auto",
        madeBy: "agent",
        accepted: false,
      };
      st.outlines = st.outlines.filter((x) => x.accepted || x.name !== name);
      st.outlines.push(o);
      st.current = st.outlines.length - 1;
      return {
        st,
        reply: withPending(st, await showCandidates(stateFile, st, o)),
      };
    }
    case "shape": {
      const name = String(call.name ?? `part${st.outlines.length + 1}`);
      let ink: Awaited<ReturnType<typeof inkBox>> | null = null;
      let info: NonNullable<Outline["stated"]>;
      if (call.offset_of !== undefined) {
        const refName = String(call.offset_of);
        const ref = st.outlines
          .filter((x) => x.name === refName && x.stated && !x.stated.offsetOf)
          .pop();
        if (!ref)
          throw new Fail(
            `no outline "${refName}" stated as a shape on this picture`,
            `state it first: {"op":"shape","name":"${refName}","points":[[x,y],...]} and accept it`,
          );
        const RS = (ref.stated as NonNullable<Outline["stated"]>).spec;
        const width =
          call.width === undefined || call.width === "fit"
            ? "fit"
            : Number(call.width);
        if (width !== "fit" && !Number.isFinite(width))
          throw new Fail(
            'width must be px (+ out, - in) or "fit"',
            '"width":"fit"',
          );
        info = {
          spec: {
            ...RS,
            sides: RS.sides.map((s) => ({ ...s })),
            corners: RS.corners.slice(),
            step: stepOf(call.step, "any"),
            search:
              call.search !== undefined
                ? searchOf(call.search, [])
                : Math.max(6, RS.search),
          },
          offsetOf: refName,
          width,
          pref: prefOf(call.side, "nearest"),
          refit: call.refit === true,
        };
      } else if (call.from_mask !== undefined)
        info = await statedFromMask(st, call);
      else if (call.ink === true) {
        ink = await inkBox(st, call);
        info = {
          spec: statedFromCall(
            { ...call, centre: ink.centre, size: ink.size, snap: false },
            st,
          ),
        };
      } else info = { spec: statedFromCall(call, st) };
      const o: Outline = {
        name,
        closed: info.spec.closed,
        points: statedCorners(info.spec),
        radius: 8,
        choice: null,
        followed: null,
        segments: null,
        shape: null,
        shapeMode: "lines",
        madeBy: "agent",
        stated: info,
        accepted: false,
      };
      st.outlines = st.outlines.filter((x) => x.accepted || x.name !== name);
      st.outlines.push(o);
      st.current = st.outlines.length - 1;
      const reply = await fitAndShow(
        stateFile,
        st,
        o,
        call.zoom === undefined ? undefined : Number(call.zoom),
      );
      if (ink) reply.ink = ink.reply;
      return {
        st,
        reply: withPending(st, info.fromMask ? maskReply(o, reply) : reply),
      };
    }
    case "cutout":
    case "part":
      return { st, reply: await proposeMask(stateFile, st, op, call) };
    case "camera":
      if (call.mesh === undefined && call.mirror !== undefined) {
        const { look, reply } = symmetryCamera(st, call);
        let d = loadDoc(st);
        d = setCamera(d, st.pictureName, {
          ...look,
          aspect: Math.round((st.width / st.height) * 1e6) / 1e6,
          fitted_to: "mirrored pairs",
        } as unknown as JsonObject).doc;
        saveDoc(st, d);
        reply.file = liftedFile(stateFile);
        // lifts of the earlier camera are made again from their marks and statements
        const B2 = pictureBasis(st);
        if (B2) {
          const again = relift(st, B2, outlineOfState(st));
          if (again.length) reply.relifted = again;
        }
        writeLifted(st, reply.file as string);
        reply.next = `The camera is stored on the picture. Lift more with {"op":"lift","pairs":[...],"lines":[{"name":"chine","left":"<outline>","right":"<outline>"}]}; check it with a look sheet over the picture.`;
        return { st, reply: await showMarks(stateFile, st, call, reply) };
      }
      return { st, reply: await cameraOp(stateFile, st, call) };
    case "craft_camera": {
      // the perspective picture's camera from the craft's outline mask and part masks, stored,
      // and the craft's bodies compared in the picture through it
      if (typeof call.model !== "string" || !existsSync(call.model))
        throw new Fail(
          "craft_camera needs model: the craft's model file (positions, triangles, region, regions)",
          '{"op":"craft_camera","model":"<craft model.json>","outline":"<mask name>","parts":[{"body":"pod","polygons":[[[x,y],...],[[x,y],...]]},{"body":"rear","polygons":[[[x,y],...]]}]}',
        );
      const mj = JSON.parse(readFileSync(call.model, "utf8")) as {
        positions: number[];
        triangles: number[];
        region?: number[];
        regions?: string[];
      };
      if (!mj.region || !mj.regions)
        throw new Fail(
          `model ${call.model} has no region names, so its bodies are not known`,
          "write the model with region and regions (the craft runner does)",
        );
      const mesh = {
        positions: Float64Array.from(mj.positions),
        triangles: Uint32Array.from(mj.triangles),
        region: Uint32Array.from(mj.region),
        regions: mj.regions.map((name) => ({
          name,
          op: name.slice(0, name.indexOf(":")),
        })),
        hardEdges: new Uint32Array(0),
      };
      const maskFile = (v: unknown): unknown => {
        if (typeof v !== "string") return v;
        const m = (st.masks ?? []).find((x) => x.name === v);
        return m ? m.png : v;
      };
      const parts = (
        (call.parts ?? []) as {
          body: string;
          mask?: unknown;
          polygons?: Pt[][];
        }[]
      ).map((p) => ({ ...p, mask: maskFile(p.mask) as never }));
      const store = stateFile.replace(/\.json$/i, "") + "-camera.json";
      try {
        const r = await craftInPicture(mesh, {
          picture: st.picture,
          outline: maskFile(call.outline) as never,
          parts,
          ...(call.compare
            ? {
                compare: (call.compare as typeof parts).map((p) => ({
                  ...p,
                  mask: maskFile(p.mask) as never,
                })),
              }
            : {}),
          ...(call.side === "below" ? { side: "below" as const } : {}),
          store,
          fit: call.fit === true,
          beside: outPath(stateFile, st, "craft-beside"),
          over: outPath(stateFile, st, "craft-over"),
        });
        return {
          st,
          reply: {
            ok: true,
            lines: r.lines,
            camera: store,
            picture: outPath(stateFile, st, "craft-beside"),
            over: outPath(stateFile, st, "craft-over"),
            next: 'Open both pictures. Later calls reuse the stored camera; "fit":true fits it again.',
          },
        };
      } catch (e) {
        throw new Fail(
          `craft_camera: ${errText(e)}`,
          '{"op":"craft_camera","model":"<craft model.json>","outline":"<mask name>","parts":[{"body":"pod","polygons":[[[x,y],...]]},{"body":"rear","polygons":[[[x,y],...]]}]}',
        );
      }
    }
    case "fair": {
      // a fair line over a traced outline, stored beside it (fairop.ts)
      const s = st;
      try {
        const reply = await fairOp(call, {
          loadDoc: () => loadDoc(s),
          saveDoc: (d) => saveDoc(s, d),
          pictureFile: (name) => {
            const p = refsOf(loadDoc(s)).pictures.find((x) => x.name === name);
            return p && existsSync(p.file) ? p.file : s.picture;
          },
          out: (kind) => outPath(stateFile, s, kind),
        });
        return { st, reply };
      } catch (e) {
        throw new Fail(
          `fair: ${errText(e)}`,
          '{"op":"fair","outline":"<accepted outline>"} or {"op":"fair","outline":"<name>","move":{"2":[x,y]}}',
        );
      }
    }
    case "outline_points":
    case "restate":
    case "section": {
      // stored outlines in metres by point number; a section from a region (outline-metres.ts)
      try {
        if (op === "restate") {
          const r = restateOutline(loadDoc(st), call);
          saveDoc(st, r.doc);
          return { st, reply: r.reply as Reply };
        }
        const reply =
          op === "section"
            ? sectionByRegion(loadDoc(st), call)
            : listOutline(loadDoc(st), call);
        return { st, reply: reply as Reply };
      } catch (e) {
        if (e instanceof OutlineMetresError) throw new Fail(e.message, e.retry);
        throw new Fail(
          `${op}: ${errText(e)}`,
          `{"op":"outline_points","outline":"<accepted outline>"}`,
        );
      }
    }
    case "points":
      return {
        st,
        reply: await showMarks(stateFile, st, call, pointsOp(st, call)),
      };
    case "compare":
      return { st, reply: await compareOp(stateFile, st, call) };
    case "second_view":
    case "overlay":
    case "measure":
    case "width_table": {
      st.second_views ??= {};
      const s = st;
      try {
        const reply = await secondViewOp(op, call, {
          picture: s.picture,
          width: s.width,
          height: s.height,
          store: s.second_views!,
          out: (kind) => outPath(stateFile, s, kind),
        });
        return { st, reply };
      } catch (e) {
        if (e instanceof Error && e.name === "DepthRefusal")
          throw new Fail(
            e.message,
            '{"op":"second_view","pairs":[{"name":"a","model":[0,0.02,0.1],"picture":[512,300]}, ...],"fov":[20,50]}',
          );
        throw e;
      }
    }
    case "level":
      return {
        st,
        reply: levelOp(
          call,
          await picture(st),
          st.turn ?? { rotate: 0, flip: false },
          st.source ?? st.picture,
        ),
      };
    case "perspective": {
      const s = st;
      try {
        const reply = await perspectiveOp(call, {
          picture: s.picture,
          pictureName: s.pictureName,
          view: s.view,
          width: s.width,
          height: s.height,
          loadDoc: () => loadDoc(s),
          saveDoc: (d) => saveDoc(s, d),
          out: (kind) => outPath(stateFile, s, kind),
        });
        return { st, reply };
      } catch (e) {
        if (e instanceof Error && e.name === "PerspRefusal")
          throw new Fail(
            e.message,
            '{"op":"perspective","stands_for":"left","origin":[x,y],"length":{"from":[x,y],"to":[x,y],"metres":0.45},"along":[{"axis":"z","lines":[[[x,y],[x,y]]]},{"axis":"y","lines":[[[x,y],[x,y]]]}]}',
          );
        throw e;
      }
    }
    case "lines": {
      const reply = await linesOp(st, call, facetDeps(stateFile, st));
      // the store's corner numbers are marks by number: {"corner":N}
      if (st.lines)
        st.suggested = {
          corners: st.lines.corners,
          edges: st.lines.lines.map((l) => ({ n: l.n, a: l.a, b: l.b })),
        };
      return { st, reply };
    }
    case "facets":
      return { st, reply: await facetsOp(st, call, facetDeps(stateFile, st)) };
    case "scene":
      return {
        st,
        reply: await showMarks(stateFile, st, call, sceneOp(st, call)),
      };
    case "drop":
      // a drop is a lift call that only removes
      return runOp(
        stateFile,
        "lift",
        { op: "lift", drop: call.names ?? call.drop },
        st,
      );
    case "lift": {
      const B = pictureBasis(st);
      if (!B)
        throw new Fail(
          "this picture has no camera yet",
          '{"op":"camera","mirror":[...],"length":{...}} (or with "mesh") first',
        );
      const reply = liftOp(
        st,
        call,
        B,
        outlineOfState(st),
        liftedFile(stateFile),
      );
      return { st, reply: await showMarks(stateFile, st, call, reply) };
    }
    case "adjust": {
      const o = cur(st);
      if (!o.stated)
        throw new Fail(
          "adjust is for outlines stated with op shape",
          'use move / choose for a followed outline, or state it: {"op":"shape",...}',
        );
      adjustStated(o, call);
      const reply = await fitAndShow(
        stateFile,
        st,
        o,
        call.zoom === undefined ? undefined : Number(call.zoom),
      );
      return {
        st,
        reply: o.stated?.fromMask ? maskReply(o, reply) : reply,
      };
    }
    case "contours":
      return { st, reply: await showCandidates(stateFile, st, cur(st)) };
    case "choose": {
      const o = cur(st);
      const w = await work(st, o);
      if (!w.cs.length)
        throw new Fail(
          "no contour seen near the points",
          'move the points onto the edge, then {"op":"contours"}',
        );
      if (call.shape !== undefined) {
        const sh = String(call.shape);
        if (!["circle", "ellipse", "polygon", "lines", "auto"].includes(sh))
          throw new Fail(
            `shape "${sh}" is not known`,
            '{"op":"choose","shape":"circle"} (or ellipse, polygon with "sides", lines, auto)',
          );
        if (!o.closed && sh !== "lines" && sh !== "auto")
          throw new Fail(
            "shapes are for closed outlines",
            "start the part again with closed:true",
          );
        o.shapeMode = sh;
        if (sh === "polygon") {
          o.sides = Math.round(Number(call.sides ?? 6));
          if (!(o.sides >= 3 && o.sides <= 24))
            throw new Fail(
              "sides must be 3 to 24",
              '{"op":"choose","shape":"polygon","sides":8}',
            );
          o.corner =
            call.corner === undefined
              ? undefined
              : Math.max(0, Number(call.corner));
        }
      }
      if (call.contour === "nearest") {
        // per stretch, the contour nearest the rough points (for points put on the edge)
        o.choice = rechoose(w, { ...o, followed: null }, new Map());
        o.nearest = true;
      } else if (call.contour !== undefined) {
        o.nearest = false;
        const n = Number(call.contour);
        if (!(Number.isInteger(n) && n >= 1 && n <= w.cs.length))
          throw new Fail(
            `contour must be 1 to ${w.cs.length}`,
            `{"op":"choose","contour":${Math.min(2, w.cs.length)}}`,
          );
        if (call.from !== undefined || call.to !== undefined) {
          if (!o.choice) o.choice = w.R.sides.map(() => n);
          for (const s of stretchSides(o, Number(call.from), Number(call.to)))
            o.choice[s] = n;
        } else o.choice = w.R.sides.map(() => n);
      }
      if (!o.choice)
        throw new Fail(
          "no contour chosen yet",
          '{"op":"choose","contour":N} with N from the contours picture',
        );
      return {
        st,
        reply: await followAndFit(
          stateFile,
          st,
          o,
          w,
          call.zoom === undefined ? undefined : Number(call.zoom),
        ),
      };
    }
    case "move":
    case "add":
    case "remove": {
      const o = cur(st);
      const n = o.points.length;
      const touched = new Map<number, "start" | "end" | "line">();
      if (op === "move") {
        const i = Number(call.point);
        if (!(Number.isInteger(i) && i >= 0 && i < n))
          throw new Fail(
            `point must be 0 to ${n - 1}`,
            `{"op":"move","point":${Math.min(1, n - 1)},"to":[x,y]}`,
          );
        o.points[i] = asPt(call.to, "to");
        touched.set((i - 1 + n) % n, "end").set(i, "start");
      } else if (op === "add") {
        const i = Number(call.after);
        if (!(Number.isInteger(i) && i >= 0 && i < n))
          throw new Fail(
            `after must be 0 to ${n - 1}`,
            `{"op":"add","after":${Math.min(1, n - 1)},"at":[x,y]}`,
          );
        o.points.splice(i + 1, 0, asPt(call.at, "at"));
        o.choice?.splice(i + 1, 0, o.choice[i]);
        touched.set(i, "end").set(i + 1, "start");
      } else {
        const i = Number(call.point);
        if (!(Number.isInteger(i) && i >= 0 && i < n))
          throw new Fail(
            `point must be 0 to ${n - 1}`,
            `{"op":"remove","point":${Math.min(1, n - 1)}}`,
          );
        if (n <= (o.closed ? 3 : 2))
          throw new Fail(
            `only ${n} points left`,
            `{"op":"move","point":${i},"to":[x,y]} instead`,
          );
        o.points.splice(i, 1);
        o.choice?.splice(i, 1);
        touched.set((i - 1 + o.points.length) % o.points.length, "line");
      }
      if (!o.choice)
        return { st, reply: await showCandidates(stateFile, st, o) };
      const w = await work(st, o);
      if (!w.cs.length)
        throw new Fail(
          "no contour seen near the points now",
          "undo the change with another move, or move the point onto the edge",
        );
      for (const s of [...touched.keys()])
        if (!o.closed && s >= o.points.length - 1) touched.delete(s);
      o.choice = o.nearest
        ? rechoose(w, { ...o, followed: null }, new Map())
        : rechoose(w, o, touched);
      return { st, reply: await followAndFit(stateFile, st, o, w) };
    }
    case "show": {
      const o = cur(st);
      if (!o.segments || !o.followed)
        throw new Fail(
          "nothing fitted yet",
          '{"op":"choose","contour":N} first',
        );
      const rr = call.rect as number[] | undefined;
      const rect = rr
        ? clampRect(
            { x: rr[0], y: rr[1], w: rr[2], h: rr[3] },
            st.width,
            st.height,
          )
        : clampRect(
            boundsOf(o.followed.concat(o.points), 10),
            st.width,
            st.height,
          );
      const z = Math.max(1, Math.min(12, Number(call.zoom ?? 8)));
      const out = outPath(stateFile, st, `overlay-${o.name}-x${z}`);
      const d = await drawOverlay(
        st.picture,
        rect,
        z,
        o.points.length > 40 ? [] : o.points,
        o.segments,
        o.closed,
        out,
      );
      return {
        st,
        reply: {
          ok: true,
          picture: out,
          zoom: z,
          size_px: [d.width, d.height],
          next: 'Open it. {"op":"accept"} when the line sits on your edge everywhere.',
        },
      };
    }
    case "discard": {
      const name = String(call.outline ?? "");
      const i = st.outlines.findIndex((x) => !x.accepted && x.name === name);
      if (i < 0)
        throw new Fail(
          `no pending outline "${name}"`,
          `pending: ${pendingNames(st).join(", ") || "none"}; {"op":"discard","outline":"<name>"}`,
        );
      const was = st.outlines[st.current];
      st.outlines.splice(i, 1);
      st.current = was ? st.outlines.indexOf(was) : -1;
      return {
        st,
        reply: { ok: true, discarded: name, pending: pendingNames(st) },
      };
    }
    case "accept": {
      if (call.outline !== undefined) {
        const name = String(call.outline);
        const i = st.outlines.findIndex((x) => !x.accepted && x.name === name);
        if (i < 0)
          throw new Fail(
            `no pending outline "${name}"`,
            `pending: ${pendingNames(st).join(", ") || "none"}; {"op":"accept","outline":"<name>"}`,
          );
        st.current = i;
      }
      // a mask from cutout or part is not an outline: it needs no accept, the reply says so
      if (!st.outlines[st.current] && st.masks?.length) {
        const m = st.masks[st.masks.length - 1]!.name;
        throw new Fail(
          `no outline in progress: "${m}" is a mask, used as it is without accept (for example as the camera's outline: "outline":"${m}")`,
          `to make it an outline: {"op":"shape","name":"${m}","from_mask":"${m}"}, then {"op":"accept"}`,
        );
      }
      const o = cur(st);
      if (!o.segments || !o.followed)
        throw new Fail(
          "nothing fitted yet",
          '{"op":"choose","contour":N} first',
        );
      let d = loadDoc(st);
      const pic = refsOf(d).pictures.find((p) => p.name === st.pictureName);
      const mpp = pic?.scale?.metres_per_px;
      const sizePx =
        call.simplify !== undefined
          ? Number(call.simplify)
          : mpp
            ? Math.max(2, 0.001 / mpp)
            : 2;
      if (!(sizePx >= 0))
        throw new Fail(
          "simplify must be a size in px, 0 or more",
          '{"op":"accept","simplify":2}',
        );
      const simp = o.shape
        ? { segs: o.segments, removed: 0 }
        : simplifySegments(o.segments, o.closed, sizePx);
      const name = String(call.name ?? o.name);
      const r = addOutline(d, {
        name,
        picture: st.pictureName,
        closed: o.closed,
        made_by: o.madeBy,
        shape: o.shape?.shape,
        source: o.stated?.fromMask
          ? `mask ${o.stated.fromMask.mask} ${o.stated.fromMask.loop} (${o.stated.fromMask.madeBy})`
          : undefined,
        simplify_px: sizePx,
        segments: simp.segs,
      });
      d = r.result.doc;
      saveDoc(st, d);
      o.accepted = true;
      o.segments = simp.segs;
      const res = residuals(o.followed, simp.segs);
      const reply: Reply = {
        ok: true,
        accepted: name,
        view: st.view,
        segments: simp.segs.length,
        simplified: `${simp.removed} corners under ${r2(sizePx)} px removed`,
        followed_to_line_px: { median: r2(res.median), worst: r2(res.worst) },
        ledger: `${name}: ${d.ledger[st.view]?.find((e) => e.name === name)?.state}${r.outline.size_m ? `, ${r2(r.outline.size_m[0] * 1000)} x ${r2(r.outline.size_m[1] * 1000)} mm` : ", no scale yet"}`,
        document: st.doc,
        next: mpp
          ? 'Next part: {"op":"start","name":"...","points":[[x,y],...],"closed":true}.'
          : 'Next part: {"op":"start",...}. Sizes in metres need one known length: {"op":"scale","from":[x,y],"to":[x,y],"metres":0.1}.',
      };
      if (r.outline.loop)
        reply.loop = {
          segments: r.outline.loop.segments.length,
          start: r.outline.loop.start,
        };
      return { st, reply };
    }
    case "view": {
      // facts of the open picture's view (origin, elevation, distance) or a suggested elevation (agree.ts)
      try {
        const r = viewOp(loadDoc(st), st.pictureName, call);
        saveDoc(st, r.doc);
        return { st, reply: r.reply };
      } catch (e) {
        throw new Fail(
          (e as Error).message,
          '{"op":"view","elevation":8} or {"op":"view","suggest":true,"marks":{"nose":{"front":[x,y],"left":[x,y],"top":[x,y]},...}}',
        );
      }
    }
    case "station": {
      // a feature marked in one view drawn as its line in every other view, disagreement in metres
      try {
        const reply = await stationOp(
          loadDoc(st),
          call,
          outPath(stateFile, st, "station"),
        );
        return { st, reply };
      } catch (e) {
        throw new Fail(
          (e as Error).message,
          '{"op":"station","marks":{"canopy_front":{"left":[x,y],"top":[x,y]}}}',
        );
      }
    }
    case "scale": {
      const from = asPt(call.from, "from");
      const to = asPt(call.to, "to");
      const metres = Number(call.metres);
      if (!(metres > 0))
        throw new Fail(
          "metres must be the known length in metres, over 0",
          '{"op":"scale","from":[x,y],"to":[x,y],"metres":0.25}',
        );
      let d = loadDoc(st);
      try {
        d = setScale(d, st.pictureName, from, to, metres).doc;
      } catch (e) {
        throw new Fail(
          (e as Error).message,
          '{"op":"scale","from":[x,y],"to":[x,y],"metres":0.25} with the ends of one known length',
        );
      }
      saveDoc(st, d);
      const mpp = metres / Math.hypot(to[0] - from[0], to[1] - from[1]);
      return {
        st,
        reply: {
          ok: true,
          picture_name: st.pictureName,
          mm_per_px: r2(mpp * 1000),
          outlines_sized: refsOf(d).outlines.filter(
            (o) => o.picture === st.pictureName,
          ).length,
          next: '{"op":"list"} shows sizes in mm; accepted outlines are simplified to 1 mm (at least 2 px) from now on.',
        },
      };
    }
    case "mask": {
      if (call.png) {
        const f = resolve(String(call.png));
        if (!existsSync(f))
          throw new Fail(
            `mask not found: ${f}`,
            '{"op":"mask","png":"<path to a PNG of the picture\'s size>"}',
          );
        st.mask = { png: f };
      } else if (call.polygon) {
        const poly = (call.polygon as unknown[]).map((p, i) =>
          asPt(p, `polygon[${i}]`),
        );
        st.mask = { polygon: poly };
      } else if (call.clear) st.mask = null;
      else
        throw new Fail(
          "give a mask",
          '{"op":"mask","png":"<path>"} or {"op":"mask","polygon":[[x,y],...]} or {"op":"mask","clear":true}',
        );
      try {
        maskOfState(st);
      } catch (e) {
        st.mask = null;
        throw new Fail(
          (e as Error).message,
          '{"op":"mask","png":"<path>"} with a PNG of the picture\'s size',
        );
      }
      const o = st.outlines[st.current];
      if (o && !o.accepted)
        return { st, reply: await showCandidates(stateFile, st, o) };
      return {
        st,
        reply: {
          ok: true,
          mask: st.mask ? "set" : "cleared",
          next: 'The mask border is offered as a contour ("from":"mask") on the next start.',
        },
      };
    }
    case "list": {
      const d = loadDoc(st);
      return {
        st,
        reply: {
          ok: true,
          references: listReferences(d),
          pending: st.outlines
            .filter((x) => !x.accepted)
            .map((x) => ({
              name: x.name,
              closed: x.closed,
              state: "pending, not accepted",
            })),
          document: st.doc,
        },
      };
    }
    default:
      throw new Fail(
        `unknown op "${op}"`,
        'one of shape, adjust, fair, outline_points, restate, section, cutout, part, camera, points, scene, lift, drop, suggest, lines, facets, compare, start, choose, accept, discard, move, add, remove, show, crop, open, scale, mask, list; {"op":"help"} lists them',
      );
  }
}

/** The asset document's name when the file holds one (ops or refs, and no trace state's keys). */
export function assetDocAt(file: string): string | null {
  if (!existsSync(file)) return null;
  try {
    const j = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    if (!j || typeof j !== "object" || "pictureName" in j || "outlines" in j)
      return null;
    if (Array.isArray(j.ops) || (j.refs && typeof j.refs === "object"))
      return `"${String(j.name ?? "unnamed")}"`;
  } catch {
    return null;
  }
  return null;
}

export async function run(
  stateFile: string,
  call: Record<string, unknown>,
): Promise<Reply> {
  const op = String(call.op ?? "help");
  if (op === "help") return { ok: true, help: HELP };
  // the state file is the runner's own; an asset document given as the state would be overwritten
  const held = assetDocAt(stateFile);
  if (held)
    return {
      ok: false,
      error: `the state path ${stateFile} holds an asset document (${held}), not a trace state: it would be overwritten`,
      fix: `give a new state file and name the document on open: {"op":"open","doc":"${stateFile.replace(/\\/g, "/")}", ...} with the state at e.g. ${stateFile.replace(/\.json$/i, "")}.trace.json`,
    } as Reply;
  const st0 = load(stateFile);
  try {
    const { st, reply } = await runOp(stateFile, op, call, st0);
    writeFileSync(stateFile, JSON.stringify(st));
    return reply;
  } catch (e) {
    if (e instanceof Fail || e instanceof LiftFail || e instanceof FacetFail)
      return { ok: false, error: e.message, next: e.next };
    const err = e as Error;
    return {
      ok: false,
      error: `${op} failed: ${err.message}`,
      next:
        op === "start" || op === "move" || op === "add"
          ? "check the points are on one edge, in order, at least 2 px apart; if they are, start again with fewer points (corners only)"
          : `repeat the call once; if it fails again, start the part again: {"op":"start",...}`,
    };
  }
}

/** Stored outlines of a document, as segments (for tests and the look service). */
export function outlinesOf(
  doc: AssetDoc,
): { name: string; segments: Segment[] }[] {
  return refsOf(doc).outlines.map((o) => ({
    name: o.name,
    segments: segsFromPx(o.segments_px),
  }));
}

export { COLOURS };

/**
 * Corner rounds for a reply: radius per corner point; one larger than half the outline's smaller
 * extent is no measurement (a nearly straight corner) and is set apart as doubtful.
 */
export function roundsReply(radii: number[], extent: number): Reply {
  const limit = 0.5 * extent;
  const all = radii
    .map((r, i) => [`P${i}`, r1(r)] as const)
    .filter(([, r]) => r > 0);
  const ok = all.filter(([, r]) => r <= limit);
  const big = all.filter(([, r]) => r > limit);
  const out: Reply = {};
  if (ok.length) out.rounds_px = Object.fromEntries(ok);
  if (big.length) out.rounds_doubtful_px = Object.fromEntries(big);
  out.rounds_note = `rounds_px: the fitted corner radius in px at each corner point${big.length ? `; rounds_doubtful_px are larger than half the outline (${r1(limit)} px): a nearly straight corner, set it sharp with "corners":{"N":0} if it should be` : ""}`;
  return out;
}

/** Reads the call text. A Windows path with backslashes makes bad JSON escapes: say how to write it. */
export function parseCall(raw: string): {
  call?: Record<string, unknown>;
  reply?: Reply;
} {
  try {
    const call = JSON.parse(raw) as unknown;
    if (call && typeof call === "object" && !Array.isArray(call))
      return { call: call as Record<string, unknown> };
    return {
      reply: {
        ok: false,
        error: "the call is not one JSON object",
        next: `pass one JSON object, for example '{"op":"help"}'`,
      },
    };
  } catch (e) {
    const slash = raw.includes("\\");
    return {
      reply: {
        ok: false,
        error: `the call is not JSON: ${(e as Error).message}`,
        next: slash
          ? "the call has backslashes (Windows paths?): write paths with forward slashes or pass the call as @file"
          : `pass one JSON object, for example '{"op":"help"}', or pass the call as @file`,
      },
    };
  }
}

const isMain =
  !!process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const t0 = performance.now();
  const stateFile = process.argv[2];
  let raw = process.argv[3] ?? '{"op":"help"}';
  if (!stateFile || stateFile === "help" || stateFile === "--help") {
    console.log(HELP);
  } else {
    if (raw.startsWith("@")) raw = readFileSync(raw.slice(1), "utf8");
    const parsed = parseCall(raw);
    let reply: Reply;
    if (parsed.reply || !parsed.call) reply = parsed.reply ?? { ok: false };
    else {
      try {
        reply = await run(resolve(stateFile), parsed.call);
      } catch (e) {
        reply = { ok: false, error: (e as Error).message };
      }
    }
    await closePictureModels();
    reply.ms = Math.round(performance.now() - t0);
    console.log(JSON.stringify(reply));
  }
}
