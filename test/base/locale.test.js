// Name sorts pass the fixed locale 'en'. On a machine whose default collation is the root one
// (en-*, pt-*), that gives the same order as the default: no reply changes there.
import test from 'node:test';
import assert from 'node:assert/strict';

const locale = new Intl.Collator().resolvedOptions().locale;
const rootLike = /^(en|pt)(-|$)/.test(locale);
if (!rootLike) console.log(`note: default locale ${locale} has its own collation; the equality probe is skipped`);

test('locale: localeCompare(b) and localeCompare(b, "en") agree on random pairs', { skip: !rootLike && `default locale ${locale}` }, () => {
  let s = 12345;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const sets = {
    ascii: Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join(''),
    names: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-. ',
    latin: 'aáàâãäåæcçeéèêëiíìîïnñoóòôõöøuúùûüyýÿßAÁÀÂÃÄÅÆCÇEÉÈÊËIÍÌÎÏNÑOÓÒÔÕÖØUÚÙÛÜYÝ',
    wide: 'aZ09_αβγδЖжщыあアア漢字한글אבגدهو😀🙂ǅİıſḰ̈­‍',
  };
  const sgn = (x) => (x > 0) - (x < 0);
  for (const [k, alpha] of Object.entries(sets)) {
    const cps = [...alpha];
    const mk = () => { let n = 1 + Math.floor(rnd() * 12), t = ''; while (n--) t += cps[Math.floor(rnd() * cps.length)]; return t; };
    let diff = 0;
    for (let i = 0; i < 50000; i++) {
      const a = mk(), b = rnd() < 0.15 ? a.toUpperCase() : mk();
      if (sgn(a.localeCompare(b)) !== sgn(a.localeCompare(b, 'en'))) diff++;
    }
    assert.equal(diff, 0, `${k}: ${diff} of 50000 pairs differ`);
    const list = Array.from({ length: 2000 }, mk);
    assert.deepEqual([...list].sort((a, b) => a.localeCompare(b, 'en')), [...list].sort((a, b) => a.localeCompare(b)), `${k}: sorted lists differ`);
  }
});
