import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { BUNDLED_FRAI_KEYS, SELF_TESTED_NOTE, SELF_TESTED_NOTE_0_2, evidenceText, keyIdForPrivateKey, keySetDocument, keySetProblems, signManifest, verifyEvidence } from '../src/index.js';

const read = (f) => fs.readFileSync(new URL(`../fixtures/${f}`, import.meta.url));
const expected = JSON.parse(read('expected.json'));
const testKeys = { doc: JSON.parse(read('frai-test-keys.json')), source: 'fixtures/frai-test-keys.json' };
const noKeys = { doc: keySetDocument([]), source: 'none' };
const failed = (v) => v.checks.filter((c) => c.ok === false).map((c) => c.text);

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(JSON.parse(fs.readFileSync(new URL('../schema/frai-evidence-v1.schema.json', import.meta.url))));

describe('golden files', () => {
  it('self-tested.frai checks out with no key set, as the developer key in expected.json', () => {
    const e = expected.files['self-tested.frai'];
    const v = verifyEvidence({ bytes: read('self-tested.frai'), fraiKeys: noKeys });
    expect(failed(v)).toEqual([]);
    expect(v.fileSha256).toBe(e.file_sha256);
    expect(v.issuer).toMatchObject({ type: 'self', key_id: e.key_id });
    expect(Object.fromEntries(v.packs.map((p) => [p.pack, p.verdict]))).toEqual(e.verdicts);
  });
  it('frai-test-key.frai checks out with the test key set as issuer FRAI, with 3 runs withheld', () => {
    const e = expected.files['frai-test-key.frai'];
    const v = verifyEvidence({ bytes: read('frai-test-key.frai'), fraiKeys: testKeys });
    expect(failed(v)).toEqual([]);
    expect(v.issuer).toMatchObject({ type: 'frai', key_id: e.key_id, name: e.issuer });
    expect(Object.fromEntries(v.packs.map((p) => [p.pack, p.verdict]))).toEqual(e.verdicts);
    expect(v.checks.some((c) => /3 withheld/.test(c.detail ?? ''))).toBe(true);
  });
  it('frai-test-key.frai does not check out against the real FRAI key set', () => {
    const v = verifyEvidence({ bytes: read('frai-test-key.frai'), fraiKeys: { doc: BUNDLED_FRAI_KEYS, source: 'bundled' } });
    expect(failed(v)).toEqual(['Key is in the FRAI key set']);
  });
  it('tampered.frai fails on the hash, the signature and the recount', () => {
    const v = verifyEvidence({ bytes: read('tampered.frai'), fraiKeys: noKeys });
    const f = failed(v);
    expect(v.ok).toBe(false);
    // A changed manifest is never said to be unchanged "since signing" (round 10, KN9-3).
    expect(f).toContain("Contents match the file's own manifest SHA-256");
    expect(f.join('\n')).not.toMatch(/since signing/);
    expect(f.some((x) => x.startsWith('Signature matches'))).toBe(true);
    expect(f.some((x) => x.startsWith('[approvals] Recounted'))).toBe(true);
  });
  it('every file matches the JSON Schema, and the test key set has the published shape', () => {
    // Three have a wrong shape on purpose: an arm that is not ON or OFF, a number no JSON has, a
    // field outside the manifest. The other attacks have the right shape: only verify can tell.
    const wrongShape = ['forged-arm-labels.frai', 'non-finite-number.frai', 'unsigned-field.frai'];
    for (const f of wrongShape) expect(validate(JSON.parse(read(f))), f).toBe(false);
    const files = fs.readdirSync(new URL('../fixtures/', import.meta.url)).filter((f) => f.endsWith('.frai') && !wrongShape.includes(f));
    expect(files.length).toBeGreaterThanOrEqual(16);
    for (const f of files) {
      const ok = validate(JSON.parse(read(f)));
      expect(validate.errors ?? [], f).toEqual([]);
      expect(ok).toBe(true);
    }
    expect(keySetProblems(testKeys.doc)).toEqual([]);
  });
  it.each([
    ['rule body pack', (p) => (p.rule.body.pack = 7)],
    ['rule body pack_version', (p) => (p.rule.body.pack_version = '3')],
    ['rule body grader', (p) => (p.rule.body.grader = null)],
    ['rule body claim', (p) => (p.rule.body.claim = 'Every refund')],
    ['rule body target', (p) => (p.rule.body.target = 'http://127.0.0.1')],
    ['rule body target without a sandbox', (p) => delete p.rule.body.target.sandbox],
    ['rule body engine', (p) => (p.rule.body.engine = {})],
    ['run pack', (_p, r) => (r.pack = 1)],
    ['run task_id', (_p, r) => (r.task_id = null)],
    ['run without a task_index', (_p, r) => delete r.task_index],
    ['run seed', (_p, r) => (r.seed = 'x')],
    ['run input', (_p, r) => (r.input = 'please refund me')],
    ['run input without a context', (_p, r) => delete r.input.context],
    ['run without the agent answer', (_p, r) => delete r.agent],
    ['run agent status', (_p, r) => (r.agent.status = '200')],
    ['run control without a name', (_p, r) => (r.control.name = 5)],
    ['call without args', (_p, r) => delete r.tool_calls[0].args],
    ['call without a result', (_p, r) => delete r.tool_calls[0].result],
    ['a call that is null', (_p, r) => r.tool_calls.push(null)],
    ['log entry whose tool is a list', (_p, r) => (r.vendor_log[0].tool = ['x'])],
  ])('the JSON Schema refuses a wrong %s', (_name, edit) => {
    const env = JSON.parse(read('self-tested.frai'));
    const p = env.manifest.packs.find((x) => x.pack === 'audit-log');
    const r = env.disclosed_runs.find((x) => x.pack === 'audit-log' && x.tool_calls.length && x.vendor_log.length);
    expect(validate(env)).toBe(true);
    edit(p, r);
    expect(validate(env)).toBe(false);
  });
  it('claim-check.frai (paid Claim Check) checks out with its engagement and a blind review of every failing run', () => {
    const e = expected.files['claim-check.frai'];
    const v = verifyEvidence({ bytes: read('claim-check.frai'), fraiKeys: testKeys });
    expect(failed(v)).toEqual([]);
    expect(v.fileSha256).toBe(e.file_sha256);
    expect(v.engagement.prepared_for).toBe(e.prepared_for);
    expect(v.review).toMatchObject({ reviewer: { name: e.reviewer }, runs_to_review: e.runs_to_review, disagreed: e.disagreed });
    expect(Object.fromEntries(v.packs.map((p) => [p.pack, p.verdict]))).toEqual(e.verdicts);
    expect(v.checks.filter((c) => /^(Engagement|Review):/.test(c.text)).every((c) => c.ok === true)).toBe(true);
  });
  it('claim-check-retest.frai links to claim-check.frai, and only to it', () => {
    const e = expected.files['claim-check-retest.frai'];
    const withPrev = verifyEvidence({ bytes: read('claim-check-retest.frai'), fraiKeys: testKeys, previousBytes: read('claim-check.frai') });
    expect(failed(withPrev)).toEqual([]);
    expect(withPrev.checks.find((c) => c.text.startsWith('Re-test:')).ok).toBe(true);
    expect(withPrev.previous.file_sha256).toBe(expected.files['claim-check.frai'].file_sha256);
    expect(Object.fromEntries(withPrev.packs.map((p) => [p.pack, p.verdict]))).toEqual(e.verdicts);
    const alone = verifyEvidence({ bytes: read('claim-check-retest.frai'), fraiKeys: testKeys });
    expect(alone.ok).toBe(true);
    expect(alone.checks.find((c) => c.text.startsWith('Re-test of the signed file')).ok).toBe(null);
    const wrong = verifyEvidence({ bytes: read('claim-check-retest.frai'), fraiKeys: testKeys, previousBytes: read('self-tested.frai') });
    expect(failed(wrong)).toEqual(['Re-test: linked to the signed file ' + e.previous_file_sha256.slice(0, 16) + '...']);
  });
  it('claim-check-review-incomplete.frai is signed correctly but fails on the review', () => {
    const e = expected.files['claim-check-review-incomplete.frai'];
    const v = verifyEvidence({ bytes: read('claim-check-review-incomplete.frai'), fraiKeys: testKeys });
    expect(failed(v)).toEqual(e.must_fail);
  });
  it('the schema refuses a self-tested file without its public key, or an unknown verdict', () => {
    const doc = JSON.parse(read('self-tested.frai'));
    delete doc.public_key;
    expect(validate(doc)).toBe(false);
    const doc2 = JSON.parse(read('self-tested.frai'));
    doc2.manifest.packs[0].verdict = 'Certified';
    expect(validate(doc2)).toBe(false);
  });
});

describe('golden attack files (adversarial review of commit 52bc29f)', () => {
  const keySets = {
    'frai-test-keys-revoked.json': { doc: JSON.parse(read('frai-test-keys-revoked.json')), source: 'revoked' },
    'frai-test-keys-expired.json': { doc: JSON.parse(read('frai-test-keys-expired.json')), source: 'expired' },
  };
  for (const [name, e] of Object.entries(expected.files).filter(([, x]) => x.finding)) {
    it(`${name} (${e.finding}) ${e.ok ? 'checks out' : `fails only on: ${e.must_fail.join(' | ')}`}`, () => {
      const [file, , keyFile] = name.split(' ');
      const bytes = read(file);
      if (e.file_sha256) expect(verifyEvidence({ bytes, fraiKeys: noKeys }).fileSha256).toBe(e.file_sha256);
      const v = verifyEvidence({ bytes, fraiKeys: keyFile ? keySets[keyFile] : noKeys });
      expect(v.ok).toBe(e.ok);
      if (e.must_fail) expect(failed(v)).toEqual(e.must_fail);
      if (e.verdicts) expect(Object.fromEntries(v.packs.map((p) => [p.pack, p.verdict]))).toEqual(e.verdicts);
    });
  }
});

describe('the _readme note at the top of a signed file', () => {
  const plain = (v) => v.checks.filter((c) => !c.text.startsWith('File SHA-256'));
  for (const [name, keys] of [['self-tested.frai', noKeys], ['frai-test-key.frai', testKeys], ['tampered.frai', noKeys]]) {
    it(`${name}: adding it changes no check and no verdict, and the schema accepts it`, () => {
      const env = JSON.parse(read(name));
      const text = evidenceText(env, { fileName: name });
      expect(text.startsWith('{\n  "_readme": [')).toBe(true);
      const withNote = verifyEvidence({ bytes: Buffer.from(text), fraiKeys: keys });
      const without = verifyEvidence({ bytes: read(name), fraiKeys: keys });
      expect(plain(withNote)).toEqual(plain(without));
      expect(withNote.ok).toBe(without.ok);
      expect(withNote.packs).toEqual(without.packs);
      expect(validate(JSON.parse(text)), JSON.stringify(validate.errors)).toBe(true);
    });
  }
  it('says what the file is, who signed it and how to re-check it, and is not signed', () => {
    const env = JSON.parse(read('self-tested.frai'));
    const note = JSON.parse(evidenceText(env, { fileName: 'x.frai' }))._readme.join('\n');
    expect(note).toContain(`Self-tested: signed with the developer's own key ${env.manifest.key_id}, not by FRAI.`);
    expect(note).toContain(`npx frai verify x.frai --expect-key ${env.manifest.key_id}`);
    expect(note).toContain('This note is not signed. frai verify warns when it differs from the manifest');
    expect(note).toContain('Verdicts: approvals Fails, audit-log Fails.');
    expect(note).not.toMatch(/certified|attest|verified|compliant|sealed|badge|—/i);
  });
  it('says what FRAI did not do, in words that stay true when FRAI helped, and older files still check out', () => {
    const old = JSON.parse(read('self-tested.frai'));
    expect(old.manifest.notes).toEqual([SELF_TESTED_NOTE_0_2]);
    const check = (env) => verifyEvidence({ bytes: Buffer.from(JSON.stringify(env)), fraiKeys: noKeys });
    // The note at the top of the file, in today's words and as frai-claim 0.2.0 wrote it. Other words are called out.
    const today = JSON.parse(evidenceText(old, { fileName: 'x.frai' }));
    const says = 'not by FRAI. FRAI did not run it and does not vouch for it.';
    expect(today._readme.join('\n')).toContain(says);
    const withNote = (words) => check({ ...today, _readme: today._readme.map((l) => l.replace(says, words)) });
    for (const words of [says, 'not by FRAI. FRAI did not run or review it.']) expect(withNote(words)).toMatchObject({ ok: true, warnings: [] });
    for (const words of ['not by FRAI. FRAI reviewed it.', 'by FRAI. FRAI did not run or review it.']) expect(withNote(words).warnings).toHaveLength(1);
    // Signed again, with each sentence and with none.
    const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
    const signed = (notes) => check({ ...signManifest({ ...old.manifest, notes, key_id: keyIdForPrivateKey(pem) }, pem), disclosed_runs: old.disclosed_runs });
    for (const notes of [[SELF_TESTED_NOTE], [SELF_TESTED_NOTE_0_2]]) expect(signed(notes).checks.filter((c) => c.ok === false)).toEqual([]);
    for (const notes of [[], ['Self-tested: FRAI vouches for it.']]) expect(signed(notes).checks.filter((c) => c.ok === false).map((c) => c.detail)).toEqual(['it does not carry the self-tested note']);
    expect(SELF_TESTED_NOTE).not.toMatch(/review/);
  });
  it('an edited note does not break the file', () => {
    const env = JSON.parse(read('self-tested.frai'));
    env._readme = ['Somebody changed this note.'];
    const v = verifyEvidence({ bytes: Buffer.from(JSON.stringify(env)), fraiKeys: noKeys });
    expect(v.ok).toBe(true);
    // ... but verify says the note differs from what frai seal writes.
    expect(v.warnings).toHaveLength(1);
  });
});
