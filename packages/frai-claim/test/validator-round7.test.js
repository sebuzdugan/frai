/**
 * Round 7 of the validator's findings, fixed in round 8, at the engine level: KN7-3 (a file whose
 * signature fails only names its issuer) and PN7-2 (no "Signed by" on a failed key-set check).
 * KN7-1 and KN7-2 are in text-safety.test.js, the print swatches in report-html.test.js, and
 * KN7-4 (folder names in the list) in packages/frai-cli/src/cli.e2e.test.ts.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { keyIdForPrivateKey, report, signManifest, verifyEvidence } from '../src/index.js';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const read = (f) => fs.readFileSync(path.join(FIX, f), 'utf8');
const noKeys = { doc: { keys: [] }, source: 'none' };
const testKeys = { doc: JSON.parse(read('frai-test-keys.json')), source: 'fixtures/frai-test-keys.json' };
/** The same file with its signature broken (the last bytes changed). */
const broken = (file, edit = () => {}) => {
  const env = JSON.parse(read(file));
  edit(env);
  env.signature = `${env.signature.slice(0, -6)}${env.signature.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA'}`;
  return JSON.stringify(env);
};
const all = (v) => report.formatVerify(v, 'x.frai', { width: 400 }).join('\n');
const check = (v, start) => v.checks.find((c) => c.text.startsWith(start));

describe('KN7-3: a file whose signature fails only names its issuer', () => {
  it('a self-tested file: the checks and the closing line say "The file names the issuer"', () => {
    const v = verifyEvidence({ bytes: broken('self-tested.frai'), fraiKeys: noKeys });
    expect(v.ok).toBe(false);
    const id = v.issuer.key_id;
    expect(check(v, 'Signature matches').detail).toBe('the file names the issuer "Fixture Developer" and says self-tested; FRAI did not run this test');
    expect(check(v, 'Self-tested:').detail).toBe(`the file names the issuer "Fixture Developer" and the developer key ${id}`);
    const text = all(v);
    expect(text).toContain(`The file names the issuer "Fixture Developer", self-tested (developer key ${id}; not a FRAI key)`);
    expect(text).not.toMatch(/Issuer: |self-tested by|Signed by/);
  });
  it('a self-tested file named as FRAI says which key the file names, not which signed it', () => {
    const v = verifyEvidence({ bytes: broken('self-tested.frai', (env) => (env.manifest.issuer.name = 'FRAI Labs')), fraiKeys: noKeys });
    const detail = check(v, 'Self-tested:').detail;
    expect(detail).toMatch(/^the issuer name "FRAI Labs" reads as FRAI \("FRAI"\), but the file names a developer's own key \(ed25519:[0-9a-f]{16}\), not a FRAI key$/);
    expect(all(v)).not.toMatch(/is signed with/);
  });
  it('a file that names a FRAI key, from FRAI\'s key set or one you supplied', () => {
    const v = verifyEvidence({ bytes: broken('frai-test-key.frai'), fraiKeys: testKeys });
    expect(check(v, 'Signature matches').detail).toBe('the file names the issuer "FRAI (TEST KEY, fixtures only)"; key from fixtures/frai-test-keys.json');
    expect(all(v)).toMatch(/\n {2}The file names the issuer "FRAI \(TEST KEY, fixtures only\)" \(FRAI TEST key ed25519:[0-9a-f]{16}, active\)\n/);
    const supplied = verifyEvidence({ bytes: broken('frai-test-key.frai'), fraiKeys: { ...testKeys, official: false } });
    expect(check(supplied, 'Signature matches').detail).toBe(
      'the file names the issuer "FRAI (TEST KEY, fixtures only)"; the key set is one you supplied, not FRAI\'s published key set; key from fixtures/frai-test-keys.json',
    );
    const text = all(supplied);
    expect(text).toMatch(/The file names the issuer "FRAI \(TEST KEY, fixtures only\)" \(FRAI TEST key ed25519:[0-9a-f]{16}, active, from a key set you supplied, not FRAI's published key set\)/);
    expect(text).not.toMatch(/Issuer: |per a key set you supplied/);
  });
  it('a file whose signature checks out still says "Issuer:"', () => {
    expect(all(verifyEvidence({ bytes: read('self-tested.frai'), fraiKeys: noKeys }))).toMatch(/\n {2}Issuer: Fixture Developer, self-tested \(developer key /);
    const v = verifyEvidence({ bytes: read('self-tested.frai'), fraiKeys: noKeys });
    expect(check(v, 'Self-tested:').detail).toBe(`issuer "Fixture Developer", developer key ${v.issuer.key_id}`);
  });
});

describe('PN7-2: a failed key-set check is titled by what it checks, never "Signed by"', () => {
  it('a key that is not in FRAI\'s key set, or in the one you supplied', () => {
    const key = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const env = JSON.parse(read('frai-test-key.frai'));
    const bytes = JSON.stringify(signManifest({ ...env.manifest, key_id: keyIdForPrivateKey(key) }, key, { embedPublicKey: false }));
    const published = verifyEvidence({ bytes, fraiKeys: testKeys });
    expect(published.checks.map((c) => c.text)).toContain('Key is in the FRAI key set');
    const supplied = verifyEvidence({ bytes, fraiKeys: { ...testKeys, official: false } });
    expect(supplied.checks.map((c) => c.text)).toContain('Key is in the key set you supplied');
    for (const v of [published, supplied]) {
      expect(v.ok).toBe(false);
      for (const c of v.checks.filter((x) => x.ok === false)) expect(c.text).not.toMatch(/Signed by/);
    }
  });
  it('a self-tested file with no usable key says what it lacks', () => {
    const v = verifyEvidence({ bytes: broken('self-tested.frai', (env) => (env.public_key = 'not a key')), fraiKeys: noKeys });
    expect(v.checks.find((c) => c.ok === false && c.text === "File carries the developer's public key")).toBeTruthy();
    expect(all(v)).not.toMatch(/Signed by/);
  });
});
