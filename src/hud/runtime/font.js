// Built-in HUD stroke font: an angular, techno capital face drawn as polylines on a 4 x 6 grid, so text
// stays crisp at any size and weight (the stroke width is a parameter). Capitals, digits, common
// punctuation and the Latin accents; lowercase draws as capitals. Other scripts need a CSS font
// (element `font`), which only a canvas / DOM renderer can draw.

// polylines: "x,y x,y ... / x,y ..."; dots: filled squares at x,y; w: glyph width in grid units
const G = {
  A: { s: '0,6 0,2 2,0 4,2 4,6 / 0,3.6 4,3.6' }, B: { s: '0,6 0,0 3,0 4,1 4,2 3,3 0,3 / 3,3 4,4 4,5 3,6 0,6' },
  C: { s: '4,1 3,0 1,0 0,1 0,5 1,6 3,6 4,5' }, D: { s: '0,0 0,6 2,6 4,4 4,2 2,0 0,0' },
  E: { s: '4,0 0,0 0,6 4,6 / 0,3 3,3' }, F: { s: '4,0 0,0 0,6 / 0,3 3,3' },
  G: { s: '4,1 3,0 1,0 0,1 0,5 1,6 3,6 4,5 4,3 2,3' }, H: { s: '0,0 0,6 / 4,0 4,6 / 0,3 4,3' },
  I: { w: 2, s: '0,0 2,0 / 1,0 1,6 / 0,6 2,6' }, J: { s: '4,0 4,5 3,6 1,6 0,5' },
  K: { s: '0,0 0,6 / 4,0 0,3.6 4,6' }, L: { s: '0,0 0,6 4,6' }, M: { s: '0,6 0,0 2,3 4,0 4,6' },
  N: { s: '0,6 0,0 4,6 4,0' }, O: { s: '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0' },
  P: { s: '0,6 0,0 3,0 4,1 4,2 3,3 0,3' }, Q: { s: '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0 / 2.2,4 4,6.4' },
  R: { s: '0,6 0,0 3,0 4,1 4,2 3,3 0,3 / 1.8,3 4,6' },
  S: { s: '4,1 3,0 1,0 0,1 0,2 1,3 3,3 4,4 4,5 3,6 1,6 0,5' }, T: { s: '0,0 4,0 / 2,0 2,6' },
  U: { s: '0,0 0,5 1,6 3,6 4,5 4,0' }, V: { s: '0,0 2,6 4,0' }, W: { s: '0,0 1,6 2,3 3,6 4,0' },
  X: { s: '0,0 4,6 / 4,0 0,6' }, Y: { s: '0,0 2,3 4,0 / 2,3 2,6' }, Z: { s: '0,0 4,0 0,6 4,6' },
  0: { s: '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0' }, 1: { s: '0.4,1.6 2,0 2,6 / 0.4,6 3.6,6' },
  2: { s: '0,1 1,0 3,0 4,1 4,2 0,6 4,6' }, 3: { s: '0,0.6 1,0 3,0 4,1 4,2 3,3 1.4,3 / 3,3 4,4 4,5 3,6 1,6 0,5.4' },
  4: { s: '3,6 3,0 0,4 4,4' }, 5: { s: '4,0 0,0 0,3 3,3 4,4 4,5 3,6 1,6 0,5' },
  6: { s: '4,0.6 3,0 1,0 0,1 0,5 1,6 3,6 4,5 4,4 3,3 0,3' }, 7: { s: '0,0 4,0 1.6,6' },
  8: { s: '1,0 3,0 4,1 4,2 3,3 1,3 0,2 0,1 1,0 / 1,3 0,4 0,5 1,6 3,6 4,5 4,4 3,3' },
  9: { s: '0,5.4 1,6 3,6 4,5 4,1 3,0 1,0 0,1 0,2 1,3 4,3' },
  ' ': { w: 2, s: '' }, '.': { w: 1, s: '', d: [[0, 5.4]] }, ',': { w: 1, s: '0.5,5.6 0,7.2' }, ':': { w: 1, s: '', d: [[0, 1.6], [0, 4.4]] },
  ';': { w: 1, s: '0.5,5.6 0,7.2', d: [[0, 1.6]] }, '!': { w: 1, s: '0.5,0 0.5,4', d: [[0, 5.4]] },
  '?': { s: '0,1 1,0 3,0 4,1 4,2 2,3.2 2,4', d: [[1.6, 5.4]] }, '-': { w: 3, s: '0,3 3,3' }, _: { s: '0,6.5 4,6.5' },
  '+': { w: 3.4, s: '0,3 3.4,3 / 1.7,1.3 1.7,4.7' }, '=': { w: 3.4, s: '0,2 3.4,2 / 0,4 3.4,4' }, '/': { s: '0,6 4,0' },
  '\\': { s: '0,0 4,6' }, '%': { s: '0,0 1.6,0 1.6,1.8 0,1.8 0,0 / 2.4,4.2 4,4.2 4,6 2.4,6 2.4,4.2 / 4,0 0,6' },
  '(': { w: 2, s: '2,0 0.6,1 0.6,5 2,6' }, ')': { w: 2, s: '0,0 1.4,1 1.4,5 0,6' }, '[': { w: 2, s: '2,0 0,0 0,6 2,6' },
  ']': { w: 2, s: '0,0 2,0 2,6 0,6' }, '<': { w: 3, s: '3,0.6 0,3 3,5.4' }, '>': { w: 3, s: '0,0.6 3,3 0,5.4' },
  '*': { w: 3, s: '0,1.6 3,4.4 / 3,1.6 0,4.4 / 1.5,1 1.5,5' }, "'": { w: 1, s: '0.5,0 0.5,1.6' }, '"': { w: 2.4, s: '0.4,0 0.4,1.6 / 2,0 2,1.6' },
  '#': { s: '1,0 1,6 / 3,0 3,6 / 0,2 4,2 / 0,4 4,4' }, '|': { w: 1, s: '0.5,0 0.5,6' }, '°': { w: 2, s: '0,0 1.8,0 1.8,1.8 0,1.8 0,0' },
  '@': { s: '3,3 2,3 2,2 3,2 3,4 4,4 4,1 3,0 1,0 0,1 0,5 1,6 3.4,6' }, '&': { s: '4,6 1,2.6 1,1 2,0 3,1 3,2 0,4.4 0,5 1,6 3,6 4,5' },
  '·': { w: 1, s: '', d: [[0, 3]] }, '^': { w: 3, s: '0,2 1.5,0 3,2' }, '~': { w: 4, s: '0,3 1,2 2,3 3,2 4,3' },
  // Z2 (U3): symbols (drawn in both case modes)
  $: { s: '4,1.4 3,0.6 1,0.6 0,1.4 0,2.2 1,3 3,3 4,3.8 4,4.6 3,5.4 1,5.4 0,4.6 / 2,-0.4 2,6.4' },
  '€': { s: '4,1 3,0 2,0 1,1 1,5 2,6 3,6 4,5 / 0,2.4 3,2.4 / 0,3.6 3,3.6' }, '£': { s: '4,1 3,0 2,0 1,1 1,6 / 0,6 4,6 / 0,3.2 3,3.2' },
  '¥': { s: '0,0 2,2.6 4,0 / 2,2.6 2,6 / 0.6,3.4 3.4,3.4 / 0.6,4.6 3.4,4.6' }, '¢': { s: '4,3 3,2 1,2 0,3 0,5 1,6 3,6 4,5 / 2,1 2,7' },
  '{': { w: 2.4, s: '2.4,0 1.4,0.6 1.4,2.4 0.4,3 1.4,3.6 1.4,5.4 2.4,6' }, '}': { w: 2.4, s: '0,0 1,0.6 1,2.4 2,3 1,3.6 1,5.4 0,6' },
  '`': { w: 1.4, s: '0,0 1.2,1.4' }, '×': { w: 3, s: '0,1.6 3,4.6 / 3,1.6 0,4.6' }, '÷': { w: 3.4, s: '0,3 3.4,3', d: [[1.7, 1.4], [1.7, 4.6]] },
  '±': { w: 3.4, s: '0,2.4 3.4,2.4 / 1.7,0.8 1.7,4 / 0,5.4 3.4,5.4' }, '•': { w: 2, s: '1,2.2 1.8,3 1,3.8 0.2,3 1,2.2', d: [[1, 3]] },
  '→': { w: 5, s: '0,3 5,3 / 3.2,1.2 5,3 3.2,4.8' }, '←': { w: 5, s: '5,3 0,3 / 1.8,1.2 0,3 1.8,4.8' },
  '↑': { w: 3.6, s: '1.8,6 1.8,0.4 / 0,2.2 1.8,0.4 3.6,2.2' }, '↓': { w: 3.6, s: '1.8,0 1.8,5.6 / 0,3.8 1.8,5.6 3.6,3.8' },
  '▲': { s: '0,5 2,1 4,5 0,5' }, '▼': { s: '0,1 4,1 2,5 0,1' }, '▶': { w: 3.6, s: '0.4,1 3.4,3 0.4,5 0.4,1' }, '◀': { w: 3.6, s: '3.2,1 0.2,3 3.2,5 3.2,1' },
  '–': { w: 3, s: '0,3 3,3' }, '—': { w: 5, s: '0,3 5,3' }, '…': { s: '', d: [[0.3, 5.4], [2, 5.4], [3.7, 5.4]] },
  '‘': { w: 1, s: '0.5,0 0.5,1.6' }, '’': { w: 1, s: '0.5,0 0.5,1.6' }, '“': { w: 2.4, s: '0.4,0 0.4,1.6 / 2,0 2,1.6' }, '”': { w: 2.4, s: '0.4,0 0.4,1.6 / 2,0 2,1.6' },
  '«': { w: 3.6, s: '1.6,1.6 0,3 1.6,4.4 / 3.6,1.6 2,3 3.6,4.4' }, '»': { w: 3.6, s: '0,1.6 1.6,3 0,4.4 / 2,1.6 3.6,3 2,4.4' },
  '¡': { w: 1, s: '0.5,2 0.5,6', d: [[0.5, 0.6]] }, '¿': { s: '4,5 3,6 1,6 0,5 0,4 2,2.8 2,2', d: [[2, 0.6]] },
  '≤': { w: 3, s: '3,0.6 0,2.6 3,4.6 / 0,5.8 3,5.8' }, '≥': { w: 3, s: '0,0.6 3,2.6 0,4.6 / 0,5.8 3,5.8' }, '≠': { w: 3.4, s: '0,2 3.4,2 / 0,4 3.4,4 / 2.6,0.8 0.8,5.2' },
  '≈': { s: '0,2.4 1,1.6 2,2.4 3,1.6 4,2.4 / 0,4.4 1,3.6 2,4.4 3,3.6 4,4.4' }, '✓': { s: '0,3.4 1.4,5.4 4,0.8' },
  'Ø': { s: '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0 / 0,6.3 4,-0.3' }, 'Æ': { w: 5, s: '0,6 0,2 2,0 5,0 / 2.6,0 2.6,6 5,6 / 0,3.6 2.6,3.6 / 2.6,3 4.4,3' },
  'ß': { s: '0,6 0,1 1,0 2.4,0 3.2,1 3.2,2 2,3 3,3 4,4 4,5 3,6 1.6,6' }, 'µ': { s: '0,2 0,8 / 0,5 1,6 3,6 4,5 / 4,2 4,6' },
};
// Z2 (U3): lower case (x-height: rows 2 to 6; ascenders to 0; descenders to 8). Drawn when the text asks for mixed case.
const LOW = {
  a: { s: '4,2 4,6 / 4,3 3,2 1,2 0,3 0,5 1,6 3,6 4,5' }, b: { s: '0,0 0,6 / 0,3 1,2 3,2 4,3 4,5 3,6 1,6 0,5' },
  c: { w: 3.6, s: '3.6,2.8 2.8,2 1,2 0,3 0,5 1,6 2.8,6 3.6,5.2' }, d: { s: '4,0 4,6 / 4,3 3,2 1,2 0,3 0,5 1,6 3,6 4,5' },
  e: { s: '0,4 4,4 4,3 3,2 1,2 0,3 0,5 1,6 3,6 4,5.2' }, f: { w: 2.8, s: '2.8,0 1.8,0 1,0.8 1,6 / 0,2.2 2.6,2.2' },
  g: { s: '4,2 4,7 3,8 1,8 0,7.2 / 4,3 3,2 1,2 0,3 0,5 1,6 3,6 4,5' }, h: { s: '0,0 0,6 / 0,3 1,2 3,2 4,3 4,6' },
  i: { w: 1, s: '0.5,2 0.5,6', d: [[0.5, 0.5]] }, j: { w: 1.8, s: '1.3,2 1.3,7.2 0.5,8 0,8', d: [[1.3, 0.5]] },
  k: { w: 3.6, s: '0,0 0,6 / 3.4,2 0,4.4 / 1.3,3.5 3.6,6' }, l: { w: 1, s: '0.5,0 0.5,6' },
  m: { w: 5.2, s: '0,6 0,2 / 0,3 1,2 1.8,2 2.6,3 2.6,6 / 2.6,3 3.6,2 4.4,2 5.2,3 5.2,6' }, n: { s: '0,6 0,2 / 0,3 1,2 3,2 4,3 4,6' },
  o: { s: '1,2 3,2 4,3 4,5 3,6 1,6 0,5 0,3 1,2' }, p: { s: '0,2 0,8 / 0,3 1,2 3,2 4,3 4,5 3,6 1,6 0,5' },
  q: { s: '4,2 4,8 / 4,3 3,2 1,2 0,3 0,5 1,6 3,6 4,5' }, r: { w: 3, s: '0,6 0,2 / 0,3.2 1.2,2 3,2' },
  s: { w: 3.6, s: '3.6,2.6 2.8,2 0.8,2 0,2.7 0,3.4 0.8,4 2.8,4 3.6,4.6 3.6,5.3 2.8,6 0.8,6 0,5.4' }, t: { w: 3, s: '1,0.6 1,5.2 1.8,6 3,6 / 0,2 2.8,2' },
  u: { s: '0,2 0,5 1,6 3,6 4,5 / 4,2 4,6' }, v: { s: '0,2 2,6 4,2' }, w: { w: 5.2, s: '0,2 1.3,6 2.6,3 3.9,6 5.2,2' },
  x: { w: 3.6, s: '0,2 3.6,6 / 3.6,2 0,6' }, y: { s: '0,2 2,6 / 4,2 1.5,7.4 0.9,8 0.2,8' }, z: { w: 3.6, s: '0,2 3.6,2 0,6 3.6,6' },
  'ø': { s: '1,2 3,2 4,3 4,5 3,6 1,6 0,5 0,3 1,2 / 0,6.3 4,1.7' },
  'æ': { w: 5.4, s: '0.2,2.6 1,2 2,2 2.7,2.7 2.7,6 / 2.7,4 1,4 0,4.7 0,5.3 0.8,6 1.9,6 2.7,5.3 / 2.7,4 5.4,4 5.4,3 4.6,2 3.5,2 2.7,2.7 / 2.7,5.3 3.5,6 4.6,6 5.4,5.4' },
  'ı': { w: 1, s: '0.5,2 0.5,6' }, 'ȷ': { w: 1.8, s: '1.3,2 1.3,7.2 0.5,8 0,8' },
};
// accents (combining marks drawn above the capital; y < 0); cedilla below
const MARKS = {
  '́': '1.4,-0.6 2.8,-1.8', '̀': '1.2,-1.8 2.6,-0.6', '̂': '1,-0.6 2,-1.8 3,-0.6', '̃': '0.6,-0.8 1.4,-1.6 2.6,-0.8 3.4,-1.6',
  '̈': null, '̧': '2,6 2,7 1,7.8',
  '̊': '1.4,-0.5 2.6,-0.5 2.6,-1.7 1.4,-1.7 1.4,-0.5', '̌': '1,-1.8 2,-0.6 3,-1.8', '̄': '0.8,-1.2 3.2,-1.2', // Z2: ring, caron, macron
};

const parse = (str) => (str ? str.split(' / ').map((p) => p.split(' ').map((q) => q.split(',').map(Number))) : []);
const GLYPHS = {};
for (const [k, g] of Object.entries(G)) GLYPHS[k] = { w: g.w ?? 4, lines: parse(g.s), dots: g.d || [] };
const MARK_LINES = Object.fromEntries(Object.entries(MARKS).map(([k, v]) => [k, v ? { lines: parse(v), dots: [] } : { lines: [], dots: [[0.9, -1.4], [2.5, -1.4]] }]));

/** Gap between glyphs in grid units. */
export const GAP = 1.5;
/** Stroke weight (fraction of the cap height): light, regular, bold, or a number 0.03-0.3. */
export const WEIGHTS = { light: 0.075, regular: 0.105, bold: 0.16, black: 0.22 };
export const weightOf = (w) => (typeof w === 'number' && w > 0 ? Math.min(0.3, Math.max(0.03, w)) : WEIGHTS[w] ?? WEIGHTS.regular);

const LOWER = {};
for (const [k, g] of Object.entries(LOW)) LOWER[k] = { w: g.w ?? 4, lines: parse(g.s), dots: g.d || [] };
// marks over a lower-case letter sit 2 rows lower, centred on its width (the cedilla stays below)
const lowMark = (m, key, w) => (key === '̧' ? m : { lines: m.lines.map((pl) => pl.map(([x, y]) => [x + (w - 4) / 2, y + 2])), dots: m.dots.map(([x, y]) => [x + (w - 4) / 2, y + 2]) });

/** Glyph for one character (lowercase draws as capitals unless mixed; accents split off), or null when unsupported. */
export function glyphFor(ch, mixed = false) {
  if (mixed) {
    if (LOWER[ch]) return { ...LOWER[ch], marks: [] };
    const nfl = ch.normalize('NFD');
    if (nfl.length > 1 && LOWER[nfl[0]]) {
      const keys = [...nfl.slice(1)], above = keys.some((k) => k !== '̧');
      const base = LOWER[above && nfl[0] === 'i' ? 'ı' : above && nfl[0] === 'j' ? 'ȷ' : nfl[0]];
      const marks = keys.map((k) => MARK_LINES[k] && lowMark(MARK_LINES[k], k, base.w)).filter(Boolean);
      if (marks.length === keys.length) return { ...base, marks };
    }
  }
  if (GLYPHS[ch]) return { ...GLYPHS[ch], marks: [] };
  const up = ch.toUpperCase();
  if (GLYPHS[up]) return { ...GLYPHS[up], marks: [] };
  const nf = up.normalize('NFD');
  if (nf.length > 1 && GLYPHS[nf[0]]) {
    const marks = [...nf.slice(1)].map((m) => MARK_LINES[m]).filter(Boolean);
    if (marks.length === nf.length - 1) return { ...GLYPHS[nf[0]], marks };
  }
  return null;
}

/** Characters of `str` the built-in font cannot draw. */
export const unsupported = (str, mixed = false) => [...new Set([...String(str)].filter((c) => c !== '\n' && !glyphFor(c, mixed)))];
/** What the built-in font draws and what it does not (reply text for an uncovered character). */
export const COVERAGE = 'covered: A-Z, a-z (theme.text.case:"mixed"), 0-9, ASCII punctuation, Latin-1 accents (acute, grave, circumflex, tilde, diaeresis, cedilla, ring, caron, macron), Ø ø Æ æ ß µ, arrows ← → ↑ ↓ ▲ ▼ ◀ ▶, × ÷ ± ≤ ≥ ≠ ≈ ° • · … ✓, € £ ¥ ¢ $, dashes and curly quotes; not covered: Cyrillic, Greek, CJK, Arabic, Hebrew, other Latin Extended letters, superscripts, fractions, © ® ™ §, box drawing, emoji';

/**
 * Lay out one line. size = cap height in px. Returns {width, height, lines: polylines [[x,y]..] (open),
 * dots: [[x,y,s]] (filled squares, side s), stroke: stroke width px}. Origin = top-left of the cap box.
 * mono: fixed cell advance (digits already share one width).
 */
export function layoutLine(str, size, { weight = 'regular', tracking = 0, mono = false, mixed = false } = {}) {
  const u = size / 6, stroke = size * weightOf(weight), lines = [], dots = [];
  let x = 0;
  const chars = [...String(str)];
  for (let i = 0; i < chars.length; i++) {
    const g = glyphFor(chars[i], mixed) || { w: 4, lines: [[[0, 0], [4, 0], [4, 6], [0, 6], [0, 0]]], dots: [], marks: [] };
    const gw = mono ? 4 : g.w;
    const ox = x + (mono ? (4 - g.w) / 2 * u : 0);
    for (const pl of g.lines) lines.push(pl.map(([px, py]) => [ox + px * u, py * u]));
    for (const [dx, dy] of g.dots) dots.push([ox + dx * u, dy * u, stroke * 1.05]);
    for (const m of g.marks) { for (const pl of m.lines) lines.push(pl.map(([px, py]) => [ox + px * u, py * u])); for (const [dx, dy] of m.dots) dots.push([ox + dx * u, dy * u, stroke]); }
    x += (mono ? 4 : gw) * u + (i < chars.length - 1 ? (GAP * u + tracking * size) : 0);
    if (mono && i < chars.length - 1) x += 0;
  }
  return { width: x, height: size, lines, dots, stroke, advance: (4 + GAP) * u + tracking * size };
}

/** Width of one line without building it. */
export function measure(str, size, opts = {}) {
  const u = size / 6, tr = (opts.tracking || 0) * size;
  const chars = [...String(str)];
  let x = 0;
  for (let i = 0; i < chars.length; i++) {
    const g = glyphFor(chars[i], !!opts.mixed);
    x += (opts.mono ? 4 : g ? g.w : 4) * u + (i < chars.length - 1 ? GAP * u + tr : 0);
  }
  return x;
}

/** Greedy word wrap to maxW px -> array of lines. */
export function wrapText(str, size, maxW, opts = {}) {
  const out = [];
  for (const para of String(str).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const t = line ? `${line} ${word}` : word;
      if (line && measure(t, size, opts) > maxW) { out.push(line); line = word; } else line = t;
    }
    out.push(line);
  }
  return out;
}
