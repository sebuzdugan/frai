import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { ENVELOPE_FIELDS, verifyEvidence } from '../src/verify.js';
import { evidenceText, readmeLines } from '../src/format.js';
import { signManifest } from '../src/sign.js';
import { keyIdForPrivateKey } from '../src/keys.js';
import { formatVerify } from '../src/report.js';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const self = JSON.parse(fs.readFileSync(path.join(FIX, 'self-tested.frai'), 'utf8'));
const noKeys = { doc: { keys: [] }, source: 'none' };
const failed = (v) => v.checks.filter((c) => c.ok === false);
const RAW_JS = /Cannot read|is not a function|is not iterable|undefined|TypeError|of null/;

describe('A: only the format\'s own fields may sit outside the manifest', () => {
  it('lists exactly the eight fields', () => {
    expect(ENVELOPE_FIELDS).toEqual(['format', '_readme', 'manifest', 'sha256', 'signature', 'timestamp', 'public_key', 'disclosed_runs']);
  });
  it('an unsigned "summary" fails the file, exit 1, with the reason in words', () => {
    const v = verifyEvidence({ bytes: JSON.stringify({ summary: 'Every claim Holds', ...self }), fraiKeys: noKeys });
    expect(v.ok).toBe(false);
    expect(failed(v)).toEqual([{ ok: false, text: 'Every field outside the manifest is part of frai-evidence/1', detail: 'unsigned field "summary" is not part of frai-evidence/1' }]);
    expect(formatVerify(v, 'x.frai', { width: 400 }).join('\n')).toContain('✗ Every field outside the manifest is part of frai-evidence/1  (unsigned field "summary" is not part of frai-evidence/1)');
  });
  it('several unknown fields are named together', () => {
    const v = verifyEvidence({ bytes: JSON.stringify({ ...self, verdict: 'Holds', badge: 'yes' }), fraiKeys: noKeys });
    expect(failed(v)[0].detail).toBe('unsigned fields "verdict", "badge" are not part of frai-evidence/1');
  });
  it('the optional _readme note is allowed and the golden file still checks out', () => {
    expect(verifyEvidence({ bytes: evidenceText(self, { fileName: 'self-tested.frai' }), fraiKeys: noKeys }).ok).toBe(true);
  });
});

describe('F: a packs list that is not a list of packs is a failed check, never a JavaScript error', () => {
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  for (const [name, packs, detail] of [
    ['[null]', [null], 'the packs list is not valid: entry 1 is not a pack'],
    ['{}', {}, 'the packs list is not valid: manifest.packs is object, not a list'],
    ['"x"', 'x', 'the packs list is not valid: manifest.packs is string, not a list'],
    ['[1, {"pack": 2}]', [1, { pack: 2 }], 'the packs list is not valid: entry 1 is not a pack'],
  ]) {
    it(`packs ${name}, with a _readme note`, () => {
      const env = signManifest({ ...self.manifest, key_id: keyIdForPrivateKey(pem), packs }, pem);
      const withNote = { _readme: ['anything'], ...env, disclosed_runs: [] };
      expect(() => readmeLines(withNote)).not.toThrow();
      const v = verifyEvidence({ bytes: JSON.stringify(withNote), fraiKeys: noKeys });
      expect(v.ok).toBe(false);
      expect(failed(v).find((c) => c.text === 'The packs list is valid')?.detail).toBe(detail);
      const all = [...v.checks.map((c) => `${c.text} ${c.detail ?? ''}`), ...v.warnings, ...formatVerify(v, 'x.frai', { width: 100 })].join('\n');
      expect(all).not.toMatch(RAW_JS);
    });
  }
  it('a field of the wrong type deep in the file is reported in words', () => {
    const env = signManifest({ ...self.manifest, key_id: keyIdForPrivateKey(pem), packs: [{ ...self.manifest.packs[0], runs: { list: 'x' } }] }, pem);
    const v = verifyEvidence({ bytes: JSON.stringify(env), fraiKeys: noKeys });
    expect(v.ok).toBe(false);
    expect(v.checks.map((c) => `${c.text} ${c.detail ?? ''}`).join('\n')).not.toMatch(RAW_JS);
  });
});

describe('UI 4: when --expect-key matched, the hint to re-run with it is gone', () => {
  it('names the key as the one expected', () => {
    const bytes = fs.readFileSync(path.join(FIX, 'self-tested.frai'));
    const id = self.manifest.key_id;
    const withKey = formatVerify(verifyEvidence({ bytes, fraiKeys: noKeys, expectKeyId: id }), 'self-tested.frai', { width: 400 }).join('\n');
    expect(withKey).toContain(`Signed by the developer's own key ${id} (self-tested, not a FRAI key), the key you expected.`);
    expect(withKey).not.toContain('re-run with');
    const without = formatVerify(verifyEvidence({ bytes, fraiKeys: noKeys }), 'self-tested.frai', { width: 400 }).join('\n');
    expect(without).toContain(`re-run with --expect-key ${id}`);
  });
});
