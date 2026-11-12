// Help topic "hud" (art_help {topic:"hud"}): kept out of the tool list on purpose.
import { ICON_NAMES } from './runtime/icons.js';
import { TYPES } from './runtime/layout.js';

export const HUD_TOPIC = `HUD / UI (art_hud): draw a HUD as a vector layout, check it, render it, ship it
A HUD is one JSON document: {canvas:[1920,1080], safe:[64,36], theme, data, elements:[...]}. Everything is vector, so text and lines stay crisp at any resolution. Lengths are px on the reference canvas; the UI scales with the screen height, anchors follow the screen corners.
Loop: art_hud set {name, theme?, data?, elements} -> check {name} -> render {name} (look at it) -> fix with put / remove -> export {name}.
Actions: set (create / update top-level keys; elements replaces the list; data and theme merge), put {name, element | elements, parent?, before?} (add or replace by id; parent:"<panel id>" puts it inside), remove {name, id | ids | all:true}, get {name, id?, boxes?:true, size?}, list (HUDs, element types, icons), check {name, size?, data?, over?}, render {name, size? | sizes?, scale?, over?, bg?, data?, debug?, out?}, export {name, out?, sizes?, atlas?, runtime?}, guide {name?, size?, layer?, place?, sight?, weapon_box?, reticle?, over?, out?, data?} (first-person composition).
Example (a neutral layout, change everything):
art_hud {action:"set", name:"main", theme:{glow:0.3}, data:{ammo:{current:24,max:120}, hp:0.8, heading:45}, elements:[
 {id:"mag", type:"panel", anchor:"br", at:[0,0], size:[300,120], children:[{type:"counter", bind:"ammo.current", digits:3, size:56}, {type:"text", text:"/ {ammo.max}", size:22, anchor:"br", color:"$dim"}]},
 {id:"hp", type:"bar", anchor:"bl", size:[320,16], bind:"hp", max:1, low:{at:0.25}, label:"{hp|pct}"},
 {id:"compass", type:"compass", anchor:"t", at:[0,8], size:[640,44], bind:"heading"},
 {id:"aim", type:"crosshair", anchor:"c", style:"cross_dot"}]}
Position: anchor (tl t tr l c r bl b br) names the screen / parent point; at:[x,y] is the INWARD distance from that edge (at:[24,24] on br = 24 px left and 24 px up); pivot (default = anchor) is the point of the element that sits there. size:[w,h] each a number, "fill", "auto" or "50%". text and counter: size is the font size (capital height px) and box:[w,h] the optional frame.
Details: art_help {topic:"hud", section:"elements,theme,data,export,guide,limits"}.`;

export const HUD_SECTIONS = [
  ['elements', 'ELEMENTS', 'every element type and its options'],
  ['theme', 'THEME', 'palette tokens, line weight, corner cut, glow, text defaults'],
  ['data', 'DATA', 'bindings, sample values, formats'],
  ['check', 'CHECK', 'what art_hud check finds'],
  ['export', 'EXPORT', 'layout JSON, atlas, runtime renderer'],
  ['guide', 'GUIDE', 'first-person composition guide and weapon coverage check'],
  ['limits', 'LIMITS', 'what the tool does not do'],
];

export const HUD_DETAIL = `ELEMENTS (type: ${TYPES.join(' ')}). Common: id, anchor, at, size, box, pivot, pad, children (panel / group), stack:"v"|"h" + gap (children flow, a panel without size fits them), rotate (deg), skew (deg), opacity, glow (0-1; false = off), hidden, bleed:true (may touch the screen edge).
- panel: fill (colour; default $panel x theme.panelAlpha), alpha, grad:[top, bottom], border (colour | false), line (px), cut (corner cut px, or [tl,tr,br,bl]), notches:[{edge:"t"|"r"|"b"|"l", at:0-1, w, d}], accent:"l"|"t"|"r"|"b" (+ accentW, accentColor). Children are placed inside pad (default theme.pad).
- frame: corner brackets {corners:"tl,tr,br,bl", len, color, line}. rule: a divider along its box {color, line, dash:[on,off], ends:"diamond"|"dot"}. line: {points:[[x,y]..] px inside the box, closed?, dash?, color, line, join, cap}.
- text: {text:"Ammo {ammo.current}", size, weight:"light"|"regular"|"bold"|"black"|0.03-0.3, tracking (em), color, align:"left"|"center"|"right", valign:"top"|"middle"|"bottom", wrap:true (needs a box width), fit:"shrink"|"clip", font:"<CSS family>" (canvas / DOM only)}. Built-in font: angular capitals, digits, punctuation, Latin accents; lowercase draws as capitals.
- icon: {icon, size (number or [w,h]), color, filled?, line?}. Icons: ${ICON_NAMES.join(', ')}. Own icons: document key icons:{"name":{d:"M0 0 L24 0 ...Z", viewBox:[0,0,24,24], fill:true|false, evenodd?}} (path commands M L H V C Q Z). path: {d, viewBox, stroke?:true, color}.
- bar: {bind, max (number or data path), dir:"lr"|"rl"|"bt"|"tb", segments:n (+ gap), cut, fill, track, border, line, ticks:n, label:"{hp|pct}", low:{at:0.25, color}}.
- pips: {count (number or path), bind (filled count), pip:[w,h], gap, rows, shape:"slant"|"rect"|"diamond"|"round", fill, off}.
- counter: large digits {bind | value, digits (ghost zeros up to this many), size, box, color, ghost (colour | false), suffix:"/ {ammo.max}", low:{at, color}}; fixed-width digits so the number does not jitter.
- list: {title, items:[{text, state:"normal"|"active"|"done", icon?}] | bind:"<array path>", rowH, rowSize, iconW, icons:{done:"check"}, doneFill, activeFill}; rows wrap; done rows get a green band and a check, active rows an accent band and a solid diamond.
- portrait: framed image slot {name:"{player.name}", image:"<PNG path or canvas>"?, tagH}; without image a placeholder bust is drawn (the game fills the slot).
- compass: scrolling strip {bind:"<heading deg>", fov:180, tick:5, labels:false?, degrees:true?, readout:true, markers:[{bearing:"<deg | path>", icon, color}]}; ticks fade at the edges.
- crosshair: {style:"cross"|"cross_dot"|"dot"|"circle"|"brackets"|"chevron", size, thickness, gap, color, shadow:false}, centred by default when anchor:"c".

THEME: theme:{palette:{bg, panel, line, accent, text, dim, good, warn, bad}, line (border px), cut (corner cut px), glow (0-1, 0 = off), panelAlpha, pad, text:{size, weight, tracking}}. Colours anywhere: "#rrggbb", "#rrggbbaa", "rgba(r,g,b,a)", or a token "$accent" / "$line/0.5" (token with alpha x 0.5). Change a token and the whole HUD follows. Defaults are a cool teal on dark with one amber highlight; they are only defaults.

DATA: data:{ammo:{current:24}} are sample values for the preview and the exported layout. Text uses {path} (formats: {x|pct} 0.8 -> 80%, {x|int}, {x|2} two decimals, {x|pad3}); bind / max / count / bearing take a path or a number. render {data:{...}} overrides samples for that picture. The game supplies live values the same way: drawHud(ctx, layout, {data}).

CHECK: art_hud check lists findings with a fix: text overflow (width and lines), elements off screen or outside the safe margin (with the new at), overlapping siblings (with a move), children sticking out of a panel, contrast (4.5:1 for text under 22 px, 3:1 larger text and icons; against the panel behind, or against the screenshot when over:"<PNG>" is given; text directly on the scene is judged against neutral grey), text smaller than 14 px at 1080p, inconsistent sizes / weights / line weights / corner cuts / colours outside the palette, unknown icons / types, characters the font cannot draw, bindings with no sample, duplicate ids. Fix and check again until it is clean.

EXPORT: art_hud export {name, out?, sizes?, atlas?:false, runtime?:false} writes <out>/<name>.hud.json (document, theme, sample data, normalised elements with ids, resolved [x,y,w,h] boxes per size for DOM / three.js layouts), <name>.atlas.png + .atlas.json (static pieces at canvas scale: panels and portrait frames with a 9-slice hint, frames, rules, icons as white tintable sprites; "uses" maps element id to piece), hud-runtime/ (the dependency-free reference renderer: drawHud(ctx, layoutJson, {data, width, height, images}) for canvas 2D, plus buildHud for the raw display list) and <name>.demo.html. Dynamic parts (text, counters, bars, pips, compass) are drawn at runtime, not in the atlas. render writes <name>_<w>x<h>.png: transparent unless over (a PNG screenshot, cover-fit) or bg:"gradient" | "#rrggbb"; debug:true marks element boxes, ids and the safe rectangle.

GUIDE: art_hud guide {layer:"<PNG with transparent background or canvas name>", sight?:[x,y], place?:{fit:"cover"|"contain"|"br", height?:0.7, at?:[dx,dy]}, name?:"<hud>", weapon_box?:[x,y,w,h] fractions, reticle?:0.07, over?:"<scene PNG>", size?} draws the weapon layer (cover = full frame, like the game draws an art_fp composite) with thirds lines, the reticle zone, weapon and hands zones, HUD element boxes and the sight line, and reports: weapon area %, reticle zone covered %, centre third covered %, % outside the weapon zone, % of each HUD element covered, sight offset. Findings say how far to move or scale (covers_reticle is an error). Without layer it draws only the zones.

LIMITS: no animation: a HUD is a still layout; to animate in a game change data values per frame (bars, counters, compass scroll) or tween opacity / at yourself; the runtime redraws from the layout each frame (cache the display list with buildHud for static parts). No localisation tooling: text is plain strings with {bindings}; the built-in font covers Latin letters, accents, digits and common punctuation, not Cyrillic, Greek, CJK or Arabic (use font:"<CSS family>" for canvas / DOM, the PNG preview and atlas cannot show it). Only the built-in stroke font renders in PNGs. Panels are flat shapes (no perspective tilt; rotate / skew only), no blur-behind, no gradients except panel grad, no image slicing beyond portrait images, JPG inputs must be converted to PNG. Alignment grids, masks and per-element animation curves are not included.`;
