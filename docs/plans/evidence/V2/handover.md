# V2 handover: what a plate-and-silhouette ship builder can reuse

The owner's verdict: V2 ships read as "random blobs with thrusters". Each is a lofted body with pods and fins
bolted on. V2 will not be merged as the ship generator. This note sorts V2 into two groups:

- the parts that do not depend on the hull form, which a new builder can reuse;
- the parts that are tied to the loft-plus-pod form.

Branch: `wp/V2-ship-archetype`. It has not been merged into next/3d or pushed.

## Reusable: independent of the hull form

### Kit assemblies (`src/kitship.js`)

These are additive. Every new option defaults to the old behaviour. The V1 evidence ships and the stock
templates export byte-identically.

- **`gear_set` and `ship_gear`: landing gear.**
  - Legs that reach the ground, bays and doors, and the clips `gear_retract` and `gear_deploy`.
  - `segments` sets the leg resolution for low budgets.
  - `bay_patch: false` leaves out the bay well patch and keeps the doors.
  - On a body with branches, the bay follows the body's underside (`door_drop`, the patch).
  - A new builder only has to supply a hull id, or give each leg as `[x, y, z]` with its mount height.
- **`ship_canopy`: canopy and first-person cockpit interior.**
  - Glazing, frame bows, sill rails and fasteners.
  - The interior: tub, seat, console glow and stick.
  - A hinge with the clip `canopy_open`, and the sockets `.seat` and `.eye`.
  - `seat_fasteners` stands each fastener on the hull under it.
  - Colour keys: `fastener`, `seat_frame` and `stick`.
- **`ship_engine`: nozzle, glow and plume marker.**
  - `ring_r` sets the radius of the glow ring. The old default was sized for pixel art and is far too thick
    at metre scale.
  - `segments` sets the housing resolution.
  - `groove` passes through to the housing.

The new option names are registered in `src/model/style.js` (the LENGTHS and NOT_LENGTH tables), so a typo
gets a did-you-mean error.

### Hull option

`src/hull.js`, `shell_section` (opt in, straight hulls only): a shelled hull whose inner skin is the outer
section scaled about its centre, with rounded rims on its openings. This works for any walkable interior cut
into a hull. Without it, the hull builds as before (tested).

### Sockets, motion and materials (`src/archetype/ships/core.js`, `shipBuild`)

The logic below takes only points and directions. It can be lifted out of the loft code.

- **Sockets** (around line 670):
  - `pilot_seat`;
  - `hp_<size>_<n>` hardpoints by size;
  - `engine_<n>` thrust points;
  - `gear_contact_<n>`;
  - `nav_light_l`, `nav_light_r` and `nav_light_tail`;
  - `dock`, and `ramp` / `door_ramp` on cabin roles.
- **Motion in the recipe** (`F.motion`, around line 682; the hook is in `src/archetype/design.js`): the
  canopy hinge, gear travel, turret yaw and ramp travel.
- **Styled materials** (`KIT_ROLES` and the override of `F.material` in a styled project): every kit colour
  maps to a project role. This held a light fighter in clean_frontier to 9 materials (budget 10). One draw
  call per material gives the draw-call statement.
- **Centre-of-mass gear rule** (the mass section of `shipLayout`): the legs move fore or aft until the
  centre of mass lies inside the footprint with a margin. It needs only the masses and the leg stations.

### Roles, lines and liveries

- **`src/archetype/ships/roles.js`**: per role, the class, length range, triangle budget, option lists and
  whether it has a cabin.
  - Budgets: snub 6k, fighter 14k, dropship 45k, freighter 80k.
  - The option lists name loft hulls, but the role table itself is form-free.
- **`src/archetype/ships/lines.js`**: manufacturer lines (aurel, korrin, vessa and halden). Each fixes
  signature traits, a livery layout (nose, spine, belly, bands, tail, caps) and a panel rhythm. The livery
  layout is written in body stations (t, u). It maps onto any body that has stations.
- **`src/archetype/families/ships.js`**: the family wiring.
  - The slot RULES (`needs` and `excludes`).
  - The per-role EXAMPLES. Every example must pass the critique, because `asset_design` checks it on first
    use.
  - Constraints: `pilot_fit`, `sight_line`, `thrust_line`, `gear_support`, `ground_clearance`,
    `hardpoints_clear`, `ramp_door`, `bay_length` and `bay_headroom` are form-free. `canopy_seat`,
    `canopy_room` and `wing_root` measure the loft.

### Walkable bay and ramp

The rules carry over: deck height, ramp angle and length, headroom of at least 2.1 m, the walk markers
(`walk_ramp`, `door_marker`, the bay area) and a pass of `model_walk_check`. The code that measures the hold
(`inner()`, `sectionOf`) samples the loft's sections, so it has to be rewritten for plates.

### Help and docs

- `src/archetype/help.js`, `SHIP_SECTION`: the four-call flow from nothing to a ship on a pad with a sibling,
  in 2,342 characters.
- `src/docs.js`: the `ship-design` section entry.

Both are form-free in structure. Their example choices name loft hulls.

### Tests (`test/v2-ships.test.js`)

These carry over as they are:

- options and decisions, with did-you-mean;
- sockets and motion;
- walk_check on a cabin role;
- triangle budgets;
- the styled material budget;
- help size;
- `shell_section`;
- kit option defaults.

These carry over as patterns:

- testFamily per role;
- ten seeds further apart than NEAR.

### Scratch tooling (`C:\dev-overflow\claude-tmp\V2\`, not in the repo)

- `crit.mjs` and `critp.mjs`: critique sweeps and the seed × language × preset matrix.
- `tri2.mjs` and `tri3.mjs`: triangles per part.
- `ident.mjs`: byte identity of the V1 ships and templates against another source tree.
- `fp.mjs`: the first-person cockpit view, using a `model_preview` view `{pos, look}` plus `parts:{}` to take
  the posed path.
- `ev.mjs`: the sheets.

## Tied to the loft-plus-pod form (do not reuse)

These parts of `src/archetype/ships/core.js` belong to the loft-plus-pod form:

- **Body shapes:** `KIND` (the plan and profile knots per hull layout), `NOSE`, `BODY_SECTION`, `POD_SECTION`,
  `FIN_SECTION`, `chamferEnds`, `RES` / `resFor` / `meshN`, `bodyOf` / `bodyBuild` (the memoised loft), and
  `sectionOf` / `surfY` (measures of the loft's mesh polygon).
- **Placement on the body:** in `shipLayout`, the engine nacelles and pods, the cockpit station and the canopy
  seat search, wing roots, fins, blisters and nose guns, the turret mount, cargo pods, and the leg stations
  given as fractions of the half width.
- **Branch builders:** `podBranch` and `finBranch` in `shipBuild`, which fuse pods, booms, blisters and fins
  into one branched hull. This is where the "blobs with thrusters" look comes from.
- **Livery plates:** given as loft stations (t, u).
- **The canopy measures:** `canopyDev` and `canopySag`, and the `canopy_seat` constraint built on them.
- **The offset-cockpit exclusions** in `families/ships.js`.

## State at hand-over

- The critique matrix (12 seeds × 4 languages × 4 presets × 7 roles, 1,344 designs) leaves 403 not passing.
  The breakdown is in `README.md` and every design is listed in `matrix.log`. The causes:
  - gear and offset-canopy grazes;
  - the preset style checks (noise, accent);
  - wings cutting into the body on some seeds;
  - courier razor edges.
- The snub is over its 6k triangle budget (6.2k to 9.7k).
- I score the look at about 5/10, against a bar of 7/10.
