/**
 * Round 8 of the validators' findings, fixed in round 9, at the engine level: KN8-1 (a failed
 * --expect-key check is titled by what it checks), KN8-2 (a control character in the issuer name
 * is refused with the name to use), PN8-2 (the issuer name is written out in every check that
 * shows it) and PN8-3 (a file is only called signed when its signature checks out). KN7-1 and
 * KN5-2 are in text-safety.test.js, the print key in report-html.test.js, and the CLI refusal in
 * packages/frai-cli/src/cli.e2e.test.ts.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { LABELS, fraiNameRefusal, keyIdForPrivateKey, printable, report, sealEvidence, signManifest, verifyEvidence } from '../src/index.js';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const read = (f) => fs.readFileSync(path.join(FIX, f), 'utf8');
const noKeys = { doc: { keys: [] }, source: 'none' };
const testKeys = { doc: JSON.parse(read('frai-test-keys.json')), source: 'fixtures/frai-test-keys.json' };
const pem = () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const all = (v) => report.formatVerify(v, 'x.frai', { width: 400 }).join('\n');

/** self-tested.frai with the manifest changed by `edit`, re-signed with a fresh key. */
function resigned(edit) {
  const env = JSON.parse(read('self-tested.frai'));
  const key = pem();
  edit(env.manifest);
  env.manifest.key_id = keyIdForPrivateKey(key);
  const s = signManifest(env.manifest, key);
  return JSON.stringify({ ...env, sha256: s.sha256, signature: s.signature, public_key: s.public_key });
}

describe('KN8-1: a failed --expect-key check never reads "Signed by"', () => {
  it('a different key: "Key is the expected key", and the passing title is unchanged', () => {
    const bytes = read('self-tested.frai');
    const own = verifyEvidence({ bytes, fraiKeys: noKeys });
    const other = 'ed25519:0000000000000000';
    const v = verifyEvidence({ bytes, fraiKeys: noKeys, expectKeyId: other });
    const row = v.checks.find((c) => c.text.endsWith(`the expected key ${other}`));
    expect(row).toMatchObject({ ok: false, text: `Key is the expected key ${other}`, detail: `file names ${own.issuer.key_id}` });
    for (const c of v.checks.filter((x) => x.ok === false)) expect(c.text).not.toMatch(/^Signed by/);
    expect(all(v)).toContain(`✗ Key is the expected key ${other}`);
    const same = verifyEvidence({ bytes, fraiKeys: noKeys, expectKeyId: own.issuer.key_id });
    expect(same.checks.map((c) => c.text)).toContain(`Signed by the expected key ${own.issuer.key_id}`);
  });
});

describe('KN8-2: seal refuses a control character in the issuer name as it refuses a blank filler', () => {
  it.each([
    ['Acme\u200bStudio', 'U+200B', 'Acme\\u200bStudio', 'AcmeStudio'],
    ['Fraisse \u202eConseil', 'U+202E', '\\u202eConseil', 'Fraisse Conseil'],
    ['Ana\u2066Labs', 'U+2066', 'Ana\\u2066Labs', 'AnaLabs'],
    // Since round 10 only what comes before a line break is kept, so a second line never reaches the name to use (PN9-5).
    ['Acme\nStudio', 'U+000A', 'Acme\\nStudio', 'Acme'],
  ])('%j names %s, the word and the name to use', async (name, code, word, suggestion) => {
    const shown = name.replace('\u200b', '\\u200b').replace('\u202e', '\\u202e').replace('\u2066', '\\u2066').replace('\n', '\\n');
    await expect(sealEvidence({ results: [], runs: [], privatePem: pem(), issuer: { name } })).rejects.toThrow(
      `the issuer name "${shown}" holds a control character (${code}) in the word "${word}", which can hide or reorder what the name says, but a self-tested file is signed with your own key; type it without the control character: ${suggestion}`,
    );
  });
  it('on a frai-tested seal too, without the self-tested clause, with the name typed without it (round 9 review)', async () => {
    await expect(sealEvidence({ results: [], runs: [], privatePem: pem(), label: LABELS.frai, issuer: { name: 'FRAI\u200b' } })).rejects.toThrow(
      'the issuer name "FRAI\\u200b" holds a control character (U+200B) in the word "FRAI\\u200b", which can hide or reorder what the name says; type it without the control character: FRAI',
    );
    await expect(sealEvidence({ results: [], runs: [], privatePem: pem(), label: LABELS.frai, issuer: { name: 'FRAI\nTEST KEY' } })).rejects.toThrow('; type it without the control character: FRAI');
  });
  // The bidi marks reorder text too (round 9 review): refused like the other controls, on any label.
  it.each([
    ['Acme\u200fCorp', 'U+200F', 'Acme\\u200fCorp', 'AcmeCorp'],
    ['Fraisse\u200e', 'U+200E', 'Fraisse\\u200e', 'Fraisse'],
    ['Fraisse\u061c Conseil', 'U+061C', 'Fraisse\\u061c', 'Fraisse Conseil'],
  ])('%j (a bidi mark) names %s, the word and the name to use', async (name, code, word, suggestion) => {
    await expect(sealEvidence({ results: [], runs: [], privatePem: pem(), issuer: { name } })).rejects.toThrow(
      `holds a control character (${code}) in the word "${word}", which can hide or reorder what the name says, but a self-tested file is signed with your own key; type it without the control character: ${suggestion}`,
    );
    expect(printable(name)).not.toMatch(/[\u200e\u200f\u061c]/);
  });
  it('controlOnly (a frai-tested seal): only a control character is refused, and the name may read as FRAI', () => {
    expect(fraiNameRefusal('FRAI\u200b', { controlOnly: true })).toMatchObject({ advice: 'type it without the control character', suggestion: 'FRAI' });
    expect(fraiNameRefusal('FRAI', { controlOnly: true })).toBe(null);
    // Too long to show: still only to be typed without the character, never "use your own name".
    expect(fraiNameRefusal(`FRAI ${'x'.repeat(90)}\u200b`, { controlOnly: true })).toMatchObject({ advice: 'type it without the control character', suggestion: null });
    expect(fraiNameRefusal('Fraisse \u0418\u0432\u0430\u043d', { controlOnly: true })).toBe(null);
    expect(fraiNameRefusal('Fraisse \u0418\u0432\u0430\u043d')).toMatchObject({ advice: 'write the whole name in one alphabet', suggestion: 'Fraisse' });
  });
});

describe('PN8-2: the issuer name is written out in every check that shows it', () => {
  it.each([
    ['Acme \u202eLabs tset siht', 'Acme \\u202eLabs tset siht'],
    ['Acme Labs\n✓ Signed by FRAI', 'Acme Labs\\n✓ Signed by FRAI'],
  ])('%j', (name, shown) => {
    const v = verifyEvidence({ bytes: resigned((m) => (m.issuer.name = name)), fraiKeys: noKeys });
    const row = v.checks.find((c) => c.text.startsWith("Signature matches the developer's own key"));
    expect(row.ok).toBe(true);
    expect(row.detail).toBe(`self-tested by "${shown}"; FRAI did not run this test`);
    for (const c of v.checks) expect(`${c.text} ${c.detail ?? ''}`).not.toMatch(/[\n\u202a-\u202e\u2066-\u2069]/);
    expect(all(v)).not.toMatch(/[\u202a-\u202e\u2066-\u2069]/);
    expect(all(v).split('\n').some((l) => /^\s*✓ Signed by FRAI/.test(l))).toBe(false);
  });
});

describe('PN8-3: a file is called signed only when its signature checks out', () => {
  it('a key outside the key set: the timing rows say issued, never signed', () => {
    const key = pem();
    const env = JSON.parse(read('frai-test-key.frai'));
    const bytes = JSON.stringify(signManifest({ ...env.manifest, key_id: keyIdForPrivateKey(key) }, key, { embedPublicKey: false }));
    const v = verifyEvidence({ bytes, fraiKeys: testKeys });
    expect(v.ok).toBe(false);
    const late = v.checks.filter((c) => /Every run started before the file was/.test(c.text));
    expect(late.length).toBeGreaterThan(0);
    for (const c of late) {
      expect(c.text).toMatch(/Every run started before the file was issued$/);
      expect(c.detail).toMatch(/; issued \d{4}-/);
    }
    for (const c of v.checks) expect(`${c.text} ${c.detail ?? ''}`).not.toMatch(/\bsigned \d{4}-|was signed\b/);
  });
  it('a broken signature with a key in the set: the key-dates row says issued too', () => {
    const env = JSON.parse(read('frai-test-key.frai'));
    env.signature = `${env.signature.slice(0, -6)}${env.signature.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA'}`;
    const v = verifyEvidence({ bytes: JSON.stringify(env), fraiKeys: testKeys });
    expect(v.ok).toBe(false);
    const dates = v.checks.find((c) => / was valid when the file was /.test(c.text));
    expect(dates.text).toMatch(/was valid when the file was issued$/);
    expect(dates.detail).toMatch(/; issued \d{4}-/);
  });
  it('a broken signature with a key outside its dates: the summary names the key, not valid when this file was issued (round 9 review)', () => {
    const env = JSON.parse(read('frai-test-key.frai'));
    env.signature = `${env.signature.slice(0, -6)}${env.signature.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA'}`;
    const k = testKeys.doc.keys[0];
    const v = verifyEvidence({ bytes: JSON.stringify(env), fraiKeys: { ...testKeys, doc: { ...testKeys.doc, keys: [{ ...k, not_after: '2026-01-01T00:00:00Z' }] } } });
    expect(v.ok).toBe(false);
    const text = report.formatVerify(v, 'x.frai', { width: 400 }).join('\n');
    expect(text).toMatch(/The file names FRAI TEST key \S+ \(active in the key set, but not valid when this file was issued\)/);
    expect(text).not.toMatch(/when this file was signed|Signed by FRAI/);
  });
  it('a file that checks out still says signed', () => {
    const v = verifyEvidence({ bytes: read('frai-test-key.frai'), fraiKeys: testKeys });
    expect(v.ok).toBe(true);
    const late = v.checks.filter((c) => /Every run started before the file was/.test(c.text));
    for (const c of late) {
      expect(c.text).toMatch(/before the file was signed$/);
      expect(c.detail).toMatch(/; signed \d{4}-/);
    }
    expect(v.checks.find((c) => / was valid when the file was /.test(c.text)).detail).toMatch(/; signed \d{4}-/);
  });
});
