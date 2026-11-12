// Manufacturer lines (V2): a ship maker as data, so every ship of one line reads as a sibling and two
// lines are told apart at a glance. A line is the `maker` slot of every ship archetype:
//
//   language   the style language the line is drawn in (A1: angular | rounded | industrial | sleek). The
//              design keeps the agent's or the project's language; the line names its own so a whole fleet
//              keeps it (vary {keep:["maker", "language"]}, or a project whose shape.language is the line's).
//   traits     signature options: the seed picks only these for the slots the agent left free (needs), so
//              the line's nose, canopy framing, fins and engine mounting repeat across its ships.
//   nozzle     engine nozzle style: round | rect | petals (ship_engine).
//   bars       canopy framing: ribs behind the windscreen bow (0 = frameless bubble).
//   panels     panel-line rhythm: grooves {rings: per metre of hull, seams: [u..]} and raised plates
//              (armour layering: none | belly | shoulders | full).
//   livery     livery layout: where the roles go: nose band, spine stripe, bands (stations), tail band, a
//              secondary belly, accent fin caps. Colours stay roles ("@accent"), so a project style or a
//              palette re-colours the line and keeps its layout.
//
// Project reconciliation (G1 / A2): a project style could carry `lines:{<name>: {language, traits,
// nozzle, bars, panels, livery}}` in exactly this shape; until a project-level line lands these built-in
// lines are the menu (original makers, no real company or ship).
export const LINES = {
  aurel: {
    about: 'Aurel Spaceworks: civilian sleek, long calm hulls, pointed or drooping noses, frameless bubbles, round nozzles, one spine stripe',
    language: 'sleek',
    traits: { nose: ['pointed', 'droop'], cockpit: ['bubble', 'flush'], fins: ['single', 'canted', 'none'], engine_mount: ['integrated', 'nacelles'] },
    nozzle: 'round', bars: 0,
    panels: { rings: 0.06, seams: [], plates: 'none' },
    livery: { nose: true, spine: true, bands: [], tail: false, belly: false, caps: true },
  },
  korrin: {
    about: 'Korrin Heavy Industries: square working ships, blunt or chisel noses, flush framed glazing, twin fins, rect nozzles, dense plates and a hazard tail band',
    language: 'industrial',
    traits: { nose: ['blunt', 'chisel'], cockpit: ['flush', 'offset', 'tandem'], fins: ['twin', 'none'], engine_mount: ['nacelles', 'pods'] },
    nozzle: 'rect', bars: 3,
    panels: { rings: 0.2, seams: [0.25], plates: 'full' },
    livery: { nose: false, spine: false, bands: [], tail: true, belly: true, caps: false },
  },
  vessa: {
    about: 'Vessa Arms: military angular, chisel or pointed noses, tandem or flush faceted glazing, canted fins, petal nozzles, armour shoulders and two bands',
    language: 'angular',
    traits: { nose: ['chisel', 'pointed'], cockpit: ['tandem', 'flush', 'bubble'], fins: ['canted', 'ventral'], engine_mount: ['integrated', 'pods'] },
    nozzle: 'petals', bars: 2,
    panels: { rings: 0.12, seams: [0.2], plates: 'shoulders' },
    livery: { nose: true, spine: false, bands: [0.5, 0.56], tail: false, belly: false, caps: true },
  },
  halden: {
    about: 'Halden Yards: rounded explorers and haulers, drooping or blunt noses, framed bubbles, single fins, round nozzles, a secondary belly and accent fin caps',
    language: 'rounded',
    traits: { nose: ['droop', 'blunt'], cockpit: ['bubble', 'offset'], fins: ['single', 'twin'], engine_mount: ['nacelles', 'integrated'] },
    nozzle: 'round', bars: 1,
    panels: { rings: 0.09, seams: [], plates: 'belly' },
    livery: { nose: false, spine: false, bands: [0.3], tail: false, belly: true, caps: true },
  },
};
export const LINE_IDS = Object.keys(LINES);
/** The line of a design, or the neutral defaults when no maker is chosen ("none"). */
export const lineOf = (maker) => LINES[maker] ?? { language: null, traits: {}, nozzle: null, bars: null, panels: null, livery: null };
