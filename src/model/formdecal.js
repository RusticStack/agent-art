// FM2 D: bold block / stencil lettering, glyph stamps (warning triangle, arrows, chevrons, kill marks, barcode), authored
// screen graphics (bars, grid, text, gauges, lines) and decals placed on form faces by id, oriented to read from outside.

// ---------- block font: 5 x 7 cells, rows top to bottom ('#' = filled) ----------
export const BLOCK = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'], B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'], D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'], F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.####', '#....', '#....', '#.###', '#...#', '#...#', '.###.'], H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '#####'], J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'], L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'], N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'], R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'], T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'], X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'], Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'], 1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'], 3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'], 5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'], 7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'], 9: ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'], '.': ['.....', '.....', '.....', '.....', '.....', '.##..', '.##..'],
  '/': ['....#', '....#', '...#.', '..#..', '.#...', '#....', '#....'], ':': ['.....', '.##..', '.##..', '.....', '.##..', '.##..', '.....'],
  '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'], '+': ['.....', '..#..', '..#..', '#####', '..#..', '..#..', '.....'],
  '#': ['.#.#.', '.#.#.', '#####', '.#.#.', '#####', '.#.#.', '.#.#.'], ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
};
/** Glyphs whose closed bowls get stencil bridges (the middle cell of the top and bottom rows left open). */
const BOWLS = new Set('ABDOPQR0689'.split(''));
/** The cells of a glyph (with stencil bridges when asked): [[col, row], ..], row 0 = top. */
export function glyphCells(ch, stencil = false) {
  const g = BLOCK[ch] ?? BLOCK['#'], out = [];
  for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) {
    if (g[r][c] !== '#') continue;
    if (stencil && BOWLS.has(ch) && c === 2 && (r === 0 || r === 6)) continue;
    out.push([c, r]);
  }
  return out;
}
/**
 * Loops (pixel coords, y down) of block text centred in a box: {s, box px [x0,y0,x1,y1], stencil?, weight?:0..1 (cell fill),
 * rot?, flip?, align?, size?:0..1 (cap height share of the box)}. Cells of one glyph are drawn as row runs so a bold letter is
 * one solid shape; weight thickens every run (bold), stencil bridges stay open.
 */
export function blockLoops(t, bx) {
  const s = String(t.s).toUpperCase(), n = s.length;
  if (!n) return [];
  const [x0, y0, x1, y1] = bx, rot = ((t.rot ?? 0) % 360 + 360) % 360, vert = rot === 90 || rot === 270;
  const along = vert ? y1 - y0 : x1 - x0, across = vert ? x1 - x0 : y1 - y0;
  const cell = Math.min((across * (t.size ?? 1)) / 7, along / (n * 6 - 1)) * 0.98;
  const w = (n * 6 - 1) * cell, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const align = t.align ?? 'center', off = align === 'left' ? -along / 2 : align === 'right' ? along / 2 - w : -w / 2;
  // weight 0..1: each cell run grows by up to 0.3 cell on every side (bold strokes about 0.2 of the cap height); stencil bridges stay open
  const gap = -cell * 0.3 * Math.max(0, Math.min(1, Number(t.weight ?? 0.8)));
  const a = (rot * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  const map = (lx, ly) => { if (t.flip) lx = -lx; return [cx + lx * ca - ly * sa, cy - (lx * sa + ly * ca)]; };
  const loops = [];
  [...s].forEach((ch, i) => {
    const gx = off + i * 6 * cell;
    // row runs of filled cells (one rectangle per run): bold, solid letters
    const cells = glyphCells(ch, !!t.stencil), rows = new Map();
    for (const [c, r] of cells) (rows.get(r) ?? rows.set(r, []).get(r)).push(c);
    for (const [r, cs] of rows) {
      cs.sort((p, q) => p - q);
      let st = cs[0];
      for (let k = 0; k <= cs.length; k++) {
        if (k < cs.length && k > 0 && cs[k] === cs[k - 1] + 1) continue;
        const end = cs[k - 1] ?? st;
        if (k > 0) {
          const lx0 = gx + st * cell + gap / 2, lx1 = gx + (end + 1) * cell - gap / 2, ly1 = (3.5 - r) * cell - gap / 2, ly0 = (3.5 - r - 1) * cell + gap / 2;
          loops.push([map(lx0, ly0), map(lx1, ly0), map(lx1, ly1), map(lx0, ly1)]);
        }
        st = cs[k];
      }
    }
  });
  return loops;
}

// ---------- glyph stamps ----------
/** Icon shapes in the unit square (v up): {icon, box:[u0,v0,u1,v1], color, color2?, n?, seed?}. -> [{pts, holes?, color}]. */
export function iconShapes(it) {
  const [u0, v0, u1, v1] = it.box ?? [0, 0, 1, 1], W = u1 - u0, H = v1 - v0, P = (x, y) => [u0 + x * W, v0 + y * H], col = it.color ?? '#f0eee6';
  const out = [];
  switch (it.icon) {
    case 'warning': { // a filled triangle with a dark exclamation mark: the whole triangle inside the box
      out.push({ pts: [P(0.5, 0.97), P(0.03, 0.05), P(0.97, 0.05)], color: col });
      out.push({ pts: [P(0.45, 0.72), P(0.55, 0.72), P(0.53, 0.35), P(0.47, 0.35)], color: it.color2 ?? '#16181c' });
      out.push({ pts: [P(0.46, 0.27), P(0.54, 0.27), P(0.54, 0.18), P(0.46, 0.18)], color: it.color2 ?? '#16181c' });
      break;
    }
    case 'arrow': out.push({ pts: [P(0, 0.35), P(0.6, 0.35), P(0.6, 0.1), P(1, 0.5), P(0.6, 0.9), P(0.6, 0.65), P(0, 0.65)], color: col }); break;
    case 'chevrons': { const n = it.n ?? 3; for (let i = 0; i < n; i++) { const x = i / n, d = 1 / n; out.push({ pts: [P(x, 0), P(x + d * 0.45, 0), P(x + d * 0.95, 0.5), P(x + d * 0.45, 1), P(x, 1), P(x + d * 0.5, 0.5)], color: col }); } break; }
    case 'kills': { // a row of n small chevron-wing marks
      const n = Math.max(1, Math.min(40, Math.round(it.n ?? 5)));
      for (let i = 0; i < n; i++) { const x = (i + 0.1) / n, d = 0.8 / n; out.push({ pts: [P(x, 0.75), P(x + d / 2, 0.45), P(x + d, 0.75), P(x + d, 0.55), P(x + d / 2, 0.15), P(x, 0.55)], color: col }); }
      break;
    }
    case 'barcode': { // seeded bar widths, deterministic
      let s = (Number(it.seed ?? 1) * 2654435761) >>> 0, x = 0;
      const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
      const bars = [];
      while (x < 1) { const w = 0.012 + rnd() * 0.035, g = 0.01 + rnd() * 0.025; if (x + w > 1) break; bars.push([x, x + w]); x += w + g; }
      for (const [a, b] of bars) out.push({ pts: [P(a, 0), P(b, 0), P(b, 1), P(a, 1)], color: col });
      break;
    }
    default: throw new Error(`decal icon must be warning | arrow | chevrons | kills | barcode (got ${JSON.stringify(it.icon)})`);
  }
  return out;
}

// ---------- screen graphics ----------
/**
 * screen:{bg?:"#hex", color?:"#hex", items:[{bars:{box, values:[0..1], color?}} | {grid:{box, nx, ny, color?}} | {text:{s, box}} |
 * {gauge:{box, value:0..1}} | {line:{pts:[[u,v],..], w?}} | {icon:..}]} -> {shapes, text} for the decal raster (glowing).
 */
export function screenGraphics(sc) {
  if (!sc || typeof sc !== 'object') throw new Error('screen must be {bg?, color?, items:[{bars|grid|text|gauge|line|icon}]}');
  const col = sc.color ?? '#6dffb0', shapes = [{ pts: [[0, 0], [1, 0], [1, 1], [0, 1]], color: sc.bg ?? '#06140d' }], text = [];
  const rect = (a, b, c, d, color) => shapes.push({ pts: [[a, b], [c, b], [c, d], [a, d]], color });
  for (const [i, it] of (sc.items ?? []).entries()) {
    const k = Object.keys(it || {})[0], o = it[k];
    const [u0, v0, u1, v1] = (o && o.box) ?? [0.05, 0.05, 0.95, 0.95];
    const c = (o && o.color) ?? col;
    if (k === 'bars') { const vs = o.values ?? [0.4, 0.7, 0.5, 0.9], n = vs.length, w = (u1 - u0) / n; vs.forEach((v, j) => rect(u0 + j * w + w * 0.15, v0, u0 + (j + 0.85) * w, v0 + (v1 - v0) * Math.max(0, Math.min(1, v)), c)); }
    else if (k === 'grid') { const nx = o.nx ?? 6, ny = o.ny ?? 4, lw = (o.w ?? 0.006); for (let j = 0; j <= nx; j++) { const x = u0 + ((u1 - u0) * j) / nx; rect(x - lw / 2, v0, x + lw / 2, v1, c); } for (let j = 0; j <= ny; j++) { const y = v0 + ((v1 - v0) * j) / ny; rect(u0, y - lw / 2, u1, y + lw / 2, c); } }
    else if (k === 'text') text.push({ s: o.s ?? '', box: [u0, v0, u1, v1], color: c, font: o.font ?? 'block', align: o.align ?? 'left' });
    else if (k === 'gauge') { const v = Math.max(0, Math.min(1, o.value ?? 0.6)), cx = (u0 + u1) / 2, cy = (v0 + v1) / 2, r = Math.min(u1 - u0, v1 - v0) / 2, seg = 24, pts = [], inner = [];
      for (let j = 0; j <= seg; j++) { const a = Math.PI * (1.25 - 1.5 * v * (j / seg)); pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); inner.unshift([cx + Math.cos(a) * r * 0.72, cy + Math.sin(a) * r * 0.72]); }
      shapes.push({ pts: [...pts, ...inner], color: c }); }
    else if (k === 'line') { const P = o.pts ?? [], w = o.w ?? 0.01; for (let j = 0; j + 1 < P.length; j++) { const [a, b] = [P[j], P[j + 1]], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, nx = (-dy / l) * w / 2, ny = (dx / l) * w / 2; shapes.push({ pts: [[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]], color: c }); } }
    else if (k === 'icon') shapes.push(...iconShapes(it));
    else throw new Error(`screen.items[${i}] must be one of bars, grid, text, gauge, line, icon (got ${JSON.stringify(k)})`);
  }
  return { shapes, text };
}
