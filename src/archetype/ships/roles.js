// Ship roles (V2): what a role does to a ship, as data. A role is not a stretched fighter: it sets the
// proportions (length, beam, depth and span ranges in metres or fractions of the length), which layout
// options make sense, the hardpoint size, the asset class it is judged in and its triangle budget.
//
// Fields
//   about       one line (art_asset options)
//   cls         the art_model asset class (critique thresholds): vehicle_small | vehicle_large
//   budget      triangle budget of the class from the plan (snub 6k, fighter 14k, dropship 45k, freighter 80k)
//   length      [min, max] metres (the driving dimension)
//   beam        [min, max] body width / length (a flying wing doubles it: the body is the wing)
//   depth       [min, max] body height / length
//   span        [min, max] wing span tip to tip / length
//   clear       ground clearance of the belly (fraction of the length, clamped 0.6 .. 2.6 m)
//   hp          hardpoint size class: s1 (light guns) .. s4 (heavy cannons); sockets are hp_<size>_<n>
//   cabin       true: a walkable bay behind a rear ramp (interior seam, walk_check)
//   options     the options each slot may take in this role (the first is the role's most typical)
export const ROLES = {
  light_fighter: {
    about: 'light fighter: small, agile, one pilot, big engines for its size, guns forward',
    cls: 'vehicle_small', budget: 14000, length: [11, 17], beam: [0.26, 0.36], depth: [0.13, 0.18], span: [0.6, 0.85], clear: 0.085, hp: 's1',
    options: {
      hull: ['needle', 'wedge', 'twin_boom', 'flying_wing', 'pod_and_boom'], cockpit: ['bubble', 'flush', 'offset'],
      engines: ['twin', 'single', 'triple'], engine_mount: ['integrated', 'nacelles', 'pods'], wings: ['swept', 'delta', 'forward', 'straight', 'stub', 'none'],
      fins: ['twin', 'canted', 'single', 'ventral', 'none'], nose: ['pointed', 'chisel', 'droop', 'blunt'], intakes: ['cheek', 'chin', 'dorsal', 'none'],
      gear: ['tricycle', 'quad', 'skids'], weapons: ['wing', 'nose', 'chin_turret'], cargo: ['none'],
    },
  },
  heavy_fighter: {
    about: 'heavy fighter / gunship: broad armoured body, two or more crew stations, heavy hardpoints, four engines',
    cls: 'vehicle_small', budget: 14000, length: [16, 24], beam: [0.32, 0.44], depth: [0.15, 0.21], span: [0.55, 0.8], clear: 0.075, hp: 's3',
    options: {
      hull: ['wedge', 'bulk', 'twin_boom', 'flying_wing', 'needle'], cockpit: ['tandem', 'flush', 'bubble', 'offset'],
      engines: ['quad', 'twin', 'triple'], engine_mount: ['integrated', 'nacelles', 'pods'], wings: ['stub', 'swept', 'delta', 'straight', 'none'],
      fins: ['canted', 'twin', 'single', 'ventral', 'none'], nose: ['chisel', 'blunt', 'pointed', 'droop'], intakes: ['cheek', 'chin', 'dorsal', 'none'],
      gear: ['quad', 'tricycle', 'skids'], weapons: ['chin_turret', 'wing', 'nose'], cargo: ['none'],
    },
  },
  courier: {
    about: 'courier / racer: long and slim, oversized engines, small wings, a little cargo',
    cls: 'vehicle_small', budget: 14000, length: [13, 21], beam: [0.14, 0.22], depth: [0.08, 0.12], span: [0.45, 0.75], clear: 0.07, hp: 's1',
    options: {
      hull: ['needle', 'pod_and_boom', 'wedge', 'twin_boom', 'flying_wing'], cockpit: ['flush', 'bubble', 'offset', 'tandem'],
      engines: ['single', 'twin', 'triple'], engine_mount: ['integrated', 'nacelles', 'pods'], wings: ['forward', 'swept', 'stub', 'straight', 'delta', 'none'],
      fins: ['single', 'canted', 'twin', 'ventral', 'none'], nose: ['pointed', 'droop', 'chisel', 'blunt'], intakes: ['dorsal', 'cheek', 'chin', 'none'],
      gear: ['tricycle', 'skids', 'quad'], weapons: ['nose', 'none'], cargo: ['pods', 'none'],
    },
  },
  hauler: {
    about: 'small hauler: a tall cargo body with a rear ramp and walkable bay, cab forward, engines low and wide, stub wings',
    cls: 'vehicle_large', budget: 80000, length: [20, 32], beam: [0.28, 0.4], depth: [0.2, 0.28], span: [0.5, 0.75], clear: 0.06, hp: 's2', cabin: true,
    options: {
      hull: ['bulk', 'wedge', 'flying_wing'], cockpit: ['flush', 'offset', 'bubble', 'tandem'],
      engines: ['quad', 'twin', 'triple'], engine_mount: ['nacelles', 'pods'], wings: ['stub', 'none', 'straight'],
      fins: ['twin', 'single', 'canted', 'none'], nose: ['blunt', 'chisel', 'droop'], intakes: ['none', 'cheek'],
      gear: ['quad', 'tricycle', 'skids'], weapons: ['none', 'chin_turret', 'nose'], cargo: ['bay'],
    },
  },
  explorer: {
    about: 'explorer: long range, a crew cabin with a rear ramp, sensor nose, large engines, calm long lines',
    cls: 'vehicle_large', budget: 45000, length: [18, 28], beam: [0.22, 0.34], depth: [0.15, 0.22], span: [0.55, 0.9], clear: 0.07, hp: 's2', cabin: true,
    options: {
      hull: ['needle', 'bulk', 'wedge', 'flying_wing'], cockpit: ['bubble', 'flush', 'offset', 'tandem'],
      engines: ['twin', 'triple', 'quad', 'single'], engine_mount: ['nacelles', 'pods'], wings: ['swept', 'straight', 'forward', 'stub', 'delta', 'none'],
      fins: ['single', 'twin', 'canted', 'none'], nose: ['droop', 'pointed', 'blunt', 'chisel'], intakes: ['dorsal', 'cheek', 'none'],
      gear: ['tricycle', 'quad', 'skids'], weapons: ['none', 'nose', 'chin_turret'], cargo: ['bay'],
    },
  },
  dropship: {
    about: 'dropship: a troop bay with a big rear ramp, lift engines in pods, a high cockpit, quad gear',
    cls: 'vehicle_large', budget: 45000, length: [18, 28], beam: [0.32, 0.45], depth: [0.2, 0.28], span: [0.55, 0.85], clear: 0.055, hp: 's3', cabin: true,
    options: {
      hull: ['bulk', 'wedge', 'flying_wing'], cockpit: ['flush', 'tandem', 'bubble', 'offset'],
      engines: ['quad', 'twin', 'triple'], engine_mount: ['pods', 'nacelles'], wings: ['stub', 'none', 'straight'],
      fins: ['canted', 'twin', 'single', 'none'], nose: ['chisel', 'blunt', 'droop'], intakes: ['cheek', 'none'],
      gear: ['quad', 'skids', 'tricycle'], weapons: ['chin_turret', 'wing', 'nose'], cargo: ['bay'],
    },
  },
  snub: {
    about: 'snub / utility craft: short and wide, one seat, one or two engines, skids or short gear, no cargo',
    cls: 'vehicle_small', budget: 6000, length: [6, 10], beam: [0.3, 0.42], depth: [0.15, 0.21], span: [0.6, 0.95], clear: 0.07, hp: 's1',
    options: {
      hull: ['wedge', 'needle', 'pod_and_boom', 'flying_wing'], cockpit: ['bubble', 'flush'],
      engines: ['twin', 'single'], engine_mount: ['integrated', 'pods', 'nacelles'], wings: ['stub', 'none', 'swept', 'straight'],
      fins: ['single', 'twin', 'none', 'canted'], nose: ['blunt', 'droop', 'pointed', 'chisel'], intakes: ['none', 'cheek', 'chin'],
      gear: ['skids', 'tricycle', 'quad'], weapons: ['nose', 'chin_turret', 'none'], cargo: ['none'],
    },
  },
};
export const ROLE_IDS = Object.keys(ROLES);

/** What each option looks like (one line per option, shared by every role). */
export const OPTION_ABOUT = {
  hull: {
    needle: 'long narrow fuselage, high fineness', wedge: 'flat wedge, wide at the back, tapering to the nose',
    twin_boom: 'central pod with two engine booms joined by a spar', flying_wing: 'the body is the wing: a wide flat lifting body',
    bulk: 'tall square-shouldered box body (cargo, troops)', pod_and_boom: 'a big forward pod and a slim tail boom carrying the engines',
  },
  cockpit: { bubble: 'raised framed bubble', flush: 'faired glazing flush with the hull line', offset: 'cockpit off the centre line (asymmetric)', tandem: 'long stepped glazing, two seats one behind the other' },
  engines: { single: 'one engine', twin: 'two engines', triple: 'three engines (a pair and a centre one)', quad: 'four engines (two stacked pairs)' },
  engine_mount: { integrated: 'engines fused into the rear body', nacelles: 'outboard nacelles on short pylons', pods: 'pods on top of the rear body' },
  wings: { swept: 'swept wings', delta: 'delta wings (long root, small tip)', forward: 'forward-swept wings', straight: 'straight wings', stub: 'short stub wings (weapon and gear carriers)', none: 'no wings: lifting body only' },
  fins: { single: 'one tall centre fin', twin: 'two upright fins', canted: 'two fins canted outward', ventral: 'two fins canted down under the tail', none: 'no fins' },
  nose: { pointed: 'sharp pointed nose', chisel: 'flat wide chisel nose', droop: 'low drooping nose (good sight line)', blunt: 'high blunt nose' },
  intakes: { cheek: 'intakes on the body sides', chin: 'one intake under the nose', dorsal: 'one intake on the spine behind the cockpit', none: 'no intakes' },
  gear: { tricycle: 'nose leg and two mains', quad: 'four legs', skids: 'four short legs on skids' },
  weapons: { nose: 'two guns in the nose (hp sockets)', wing: 'gun pods under the wings', chin_turret: 'a turret under the nose', none: 'unarmed' },
  cargo: { bay: 'walkable cargo bay behind a rear ramp', pods: 'external cargo pods on the flanks', none: 'no cargo' },
};
