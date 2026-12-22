/**
 * Validator round 3, KN-1: a key from a key set the reader passed in (--keys, --fetch-keys <url>)
 * is never called a FRAI key, and the issuer name is only that key set's word.
 */
import fs from 'node:fs';
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FRAI_TESTED_DISCLAIMER, keyIdForPrivateKey, keySetDocument, publishKey, report, signManifest, verifyEvidence } from '../src/index.js';

const read = (f) => fs.readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8');
const self = JSON.parse(read('self-tested.frai'));
const pem = () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const failed = (v) => v.checks.filter((c) => c.ok === false);

/** self-tested.frai as a frai-tested file named `issuer`, signed by `key`. */
function fraiTested(key, issuer = 'FRAI') {
  const m = structuredClone(self.manifest);
  Object.assign(m, { label: 'frai-tested', issuer: { name: issuer, type: 'frai' }, key_id: keyIdForPrivateKey(key), notes: [], disclaimer: FRAI_TESTED_DISCLAIMER });
  const s = signManifest(m, key);
  return Buffer.from(JSON.stringify({ format: self.format, manifest: m, sha256: s.sha256, signature: s.signature, timestamp: null, disclosed_runs: self.disclosed_runs }));
}

describe('KN-1: a key set you supplied is named as yours, never as FRAI', () => {
  const key = pem();
  const keySet = keySetDocument([publishKey(createPublicKey(key), 'active', '2026-01-01T00:00:00Z')], 'FRAI (frai.cc)');
  const bytes = fraiTested(key);

  it('from --fetch-keys <url> or --keys: no "FRAI key", no plain "Issuer: FRAI", no FRAI-tested footer', () => {
    for (const source of ['http://127.0.0.1:47894/frai-keys.json', 'hostile-keys.json']) {
      const v = verifyEvidence({ bytes, fraiKeys: { doc: keySet, source, official: false } });
      expect(v.ok).toBe(true);
      expect(v.issuer).toMatchObject({ type: 'frai', name: 'FRAI', key_set_official: false, key_set: 'supplied', test_key: false });
      const text = [...v.checks.map((c) => `${c.text} ${c.detail ?? ''}`), ...report.formatVerify(v, 'hostile.frai', { width: 100 })].join('\n');
      expect(text).not.toMatch(/FRAI key|FRAI-tested|issuer: FRAI|Issuer: FRAI|FRAI is not accredited/);
      expect(text).toContain(`Signature matches key ${v.issuer.key_id} (active)`);
      expect(text).toContain(`Key ${v.issuer.key_id} was valid when the file was signed`);
      expect(text).toContain(`issuer "FRAI" per a key set you supplied (not FRAI's published key set); key from ${source}`);
      const lines = report.formatVerify(v, 'hostile.frai', { width: 400 });
      expect(lines.join('\n')).toContain(`Issuer: "FRAI" per a key set you supplied (not FRAI's published key set); key ${v.issuer.key_id}, active`);
      expect(lines.at(-2)).toBe("  Checked against a key set you supplied, not FRAI's published key set, so this does not show that FRAI signed the file. Re-check with --fetch-keys to use FRAI's published key set.");
      expect(lines.at(-1)).toBe('  A point-in-time test of the listed claims and build, not a certification, audit, or legal opinion.');
    }
  });

  it("FRAI's published key set (bundled or cached from frai.cc) keeps the FRAI wording", () => {
    const v = verifyEvidence({ bytes, fraiKeys: { doc: keySet, source: 'key set bundled with frai-claim', official: true } });
    const lines = report.formatVerify(v, 'f.frai', { width: 400 });
    expect(lines.join('\n')).toContain(`Issuer: FRAI (FRAI key ${v.issuer.key_id}, active)`);
    expect(lines.at(-1)).toBe(`  ${FRAI_TESTED_DISCLAIMER}`);
    expect(v.issuer).toMatchObject({ key_set_official: true, key_set: 'published' });
  });

  it('a key that is not in the key set you supplied is named that way', () => {
    const v = verifyEvidence({ bytes, fraiKeys: { doc: keySetDocument([]), source: 'hostile-keys.json', official: false } });
    expect(failed(v)).toEqual([{ ok: false, text: 'Signed by a key in the key set you supplied', detail: `key ${keyIdForPrivateKey(key)} is not in the key set you supplied (hostile-keys.json)` }]);
  });

  it('a test key from a key set you supplied is still a FRAI TEST key', () => {
    const v = verifyEvidence({ bytes: read('frai-test-key.frai'), fraiKeys: { doc: JSON.parse(read('frai-test-keys.json')), source: 'frai-test-keys.json', official: false } });
    const out = report.formatVerify(v, 'frai-test-key.frai', { width: 400 }).join('\n');
    expect(out).toMatch(/Signed by FRAI TEST key ed25519:[0-9a-f]{16} \(active\), from frai-test-keys\.json \(not FRAI's published key set\)\./);
    expect(out).toContain('Issuer: "FRAI (TEST KEY, fixtures only)" per a key set you supplied');
    // No published key set lists a test key, so the last lines never send the reader to --fetch-keys (round 4).
    expect(out).not.toContain('--fetch-keys');
    expect(out).toContain("it lists this key as a FRAI TEST key, which FRAI's published key set never does, so this file is for testing and does not show that FRAI signed it.");
  });

  it("the key set says which keys are test keys, never the file's own issuer name (round 3 review)", () => {
    const named = fraiTested(key, 'Acme Test Lab');
    const v = verifyEvidence({ bytes: named, fraiKeys: { doc: keySet, source: 'hostile-keys.json', official: false } });
    expect(v.issuer.test_key).toBe(false);
    expect(report.formatVerify(v, 'x.frai', { width: 400 }).join('\n')).not.toContain('FRAI TEST key');
    const marked = keySetDocument([{ ...publishKey(createPublicKey(key), 'active', '2026-01-01T00:00:00Z'), test: true }], 'Acme');
    const t = verifyEvidence({ bytes: named, fraiKeys: { doc: marked, source: 'hostile-keys.json', official: false } });
    expect(t.issuer.test_key).toBe(true);
    expect(report.formatVerify(t, 'x.frai', { width: 400 }).join('\n')).toContain(`FRAI TEST key ${t.issuer.key_id}`);
  });

  it('a self-tested key that is also in a key set you supplied is never called a FRAI key (round 3 review)', () => {
    const own = pem();
    const env = structuredClone(self);
    env.manifest.key_id = keyIdForPrivateKey(own);
    const s = signManifest(env.manifest, own);
    const bytes2 = Buffer.from(JSON.stringify({ ...env, sha256: s.sha256, signature: s.signature, public_key: s.public_key }));
    const set = keySetDocument([publishKey(createPublicKey(own), 'active', '2026-01-01T00:00:00Z')], 'FRAI');
    const note = (official) => verifyEvidence({ bytes: bytes2, fraiKeys: { doc: set, source: 'mine.json', official } }).checks.find((c) => c.ok === null && /^Note: key/.test(c.text))?.text;
    expect(note(false)).toBe(`Note: key ${env.manifest.key_id} is also in the key set you supplied (mine.json)`);
    expect(note(true)).toBe(`Note: key ${env.manifest.key_id} is also a FRAI key`);
  });

  it('a key with no status in the key set is said in words', () => {
    const entry = publishKey(createPublicKey(key), 'active', '2026-01-01T00:00:00Z');
    delete entry.status;
    const v = verifyEvidence({ bytes, fraiKeys: { doc: keySetDocument([entry], 'x'), source: 'x.json', official: false } });
    expect(v.checks.map((c) => `${c.text} ${c.detail ?? ''}`).join('\n')).not.toMatch(/undefined|\bnull\b/);
    expect(v.checks.find((c) => c.text.startsWith('Signature matches')).text).toBe(`Signature matches key ${v.issuer.key_id} (no status)`);
  });
});
