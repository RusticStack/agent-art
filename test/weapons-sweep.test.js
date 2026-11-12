// A2b: the full weapon critique sweep (slow: about an hour). Every family over 12 seeds x 4 languages, plain
// and inside each G1 preset, critiqued as fp_weapon (the style check included in the presets): zero
// failures. Run it with AA_SLOW=1 (node --test test/weapons-sweep.test.js); the suite runs a sample of it
// in test/weapons.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { testFamily } from '../src/archetype/testkit.js';
import { PRESET_NAMES } from '../src/projectstyle.js';

const FAMILIES = ['pistol', 'smg', 'rifle', 'shotgun', 'sniper', 'lmg', 'energy_rifle'];
const slow = process.env.AA_SLOW === '1';
for (const id of FAMILIES) {
  test(`weapon sweep ${id}: 12 seeds x 4 languages, plain and in every preset, zero failures`, { skip: !slow && 'set AA_SLOW=1 to run the full sweep' }, () => {
    const e = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-sweep-')) });
    const r = testFamily(e, id, { seeds: 12, presets: PRESET_NAMES });
    assert.equal(r.designs, 12 * 4 * (1 + PRESET_NAMES.length));
    assert.deepEqual(r.failures, []);
  });
}
