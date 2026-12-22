/**
 * Validator round 3, KN-4: a signed manifest without the fields every file has fails with one
 * plain reason, and nothing prints "undefined", "null" or empty quotes in place of a value.
 */
import fs from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { keyIdForPrivateKey, keySetDocument, report, sealEvidence, signManifest, verifyEvidence } from '../src/index.js';
import { manifestProblems } from '../src/verify.js';

const read = (f) => fs.readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8');
const self = JSON.parse(read('self-tested.frai'));
const pem = () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const noKeys = { doc: keySetDocument([]), source: 'none' };
const failed = (v) => v.checks.filter((c) => c.ok === false);
// Words a reader must never see in place of a value.
const NO_VALUE = /undefined|\bnull\b|\bv(undefined|null)\b|NaN|""|\(\)|\[object/;

/** self-tested.frai with the manifest changed by `edit`, then re-signed with a fresh key. */
function resigned(edit) {
  const env = JSON.parse(read('self-tested.frai'));
  const key = pem();
  edit(env.manifest);
  env.manifest.key_id = keyIdForPrivateKey(key);
  const s = signManifest(env.manifest, key);
  return Buffer.from(JSON.stringify({ ...env, sha256: s.sha256, signature: s.signature, public_key: s.public_key }));
}
const all = (v) => [...v.checks.map((c) => `${c.text} ${c.detail ?? ''}`), ...v.warnings, ...report.formatVerify(v, 'x.frai', { width: 100 })].join('\n');

describe('KN-4: a manifest without the fields every file has fails in plain words', () => {
  const SHAPE = 'The signed manifest has every field frai-evidence/1 needs';
  it.each([
    ['P8: a pack entry with only its name', (m) => (m.packs = [{ pack: 'approvals' }]), 'packs[1] (approvals).pack_version is missing; packs[1] (approvals).grader is missing; packs[1] (approvals).claim is missing; packs[1] (approvals).rule is missing; and 4 more'],
    ['P15: the rule as a list', (m) => (m.packs[0].rule = []), 'packs[1] (approvals).rule is a list, not an object'],
    ['V5: no pack version', (m) => (m.packs[0].pack_version = null), 'packs[1] (approvals).pack_version is empty, not a whole number'],
    ['V4: the pack version as text', (m) => (m.packs[0].pack_version = '3'), 'packs[1] (approvals).pack_version is text ("3"), not a whole number'],
    ['P19: no target', (m) => (m.target = null), 'target is empty, not an object'],
    ['a target with no agent URL', (m) => delete m.target.agent_url, 'target.agent_url is missing'],
    ['an empty sandbox', (m) => (m.target.sandbox = ''), 'target.sandbox is empty text, not text'],
    ['a build that is a number', (m) => (m.target.build = 7), 'target.build is the number 7, not text'],
    ['no build at all', (m) => delete m.target.build, 'target.build is missing'],
    ['an issuer with no name', (m) => delete m.issuer.name, 'issuer.name is missing'],
    ['no tool', (m) => delete m.tool, 'tool is missing'],
    ['a claim with no text', (m) => delete m.packs[1].claim.text, 'packs[2] (audit-log).claim.text is missing'],
  ])('%s', (_, edit, detail) => {
    const v = verifyEvidence({ bytes: resigned(edit), fraiKeys: noKeys });
    expect(v.ok).toBe(false);
    expect(failed(v)).toEqual([{ ok: false, text: SHAPE, detail }]);
    const text = all(v);
    expect(text.replace(detail, '')).not.toMatch(NO_VALUE);
    expect(text).toContain('✗ Does not check out: 1 check fails. Do not rely on this file.');
  });

  // Optional sections and disclosed runs with fields left out: their own checks fail, in words
  // (round 3 review).
  const runs = (edit) => (env) => edit(env.disclosed_runs.find((r) => r.tool_calls?.length));
  it.each([
    ['an empty engagement', (m) => (m.engagement = {})],
    ['an engagement claim with nothing in it', (m) => (m.engagement = { format: 'frai-engagement/1', claims: [{}, null] })],
    ['an empty review', (m) => (m.review = {})],
    ['review decisions with nothing in them', (m) => (m.review = { format: 'frai-review/1', decisions: [{}, null] })],
    ['an empty previous section', (m) => (m.previous = {})],
    ['no packs list', (m) => (m.packs = null)],
    ['a pack entry with no pack name', (m) => delete m.packs[0].pack],
    ['a pack entry with an empty pack name', (m) => (m.packs[0].pack = '')],
    ['two pack entries with no pack name', (m) => { m.packs[0].pack = null; m.packs[1].pack = null; }],
    ['a rule body with nothing in it', (m) => (m.packs[0].rule.body = {})],
    ['a disclosed run with no task index or seed', null, runs((r) => { delete r.task_index; delete r.seed; })],
    ['a tool call with no call ID or tool', null, runs((r) => { delete r.tool_calls[0].call_id; delete r.tool_calls[0].tool; })],
  ])('%s fails without printing a missing value', (_, edit, editEnv) => {
    const bytes = edit ? resigned(edit) : (() => {
      const env = JSON.parse(read('self-tested.frai'));
      editEnv(env);
      return Buffer.from(JSON.stringify(env));
    })();
    const v = verifyEvidence({ bytes, fraiKeys: noKeys });
    expect(v.ok).toBe(false);
    expect(all(v)).not.toMatch(NO_VALUE);
  });

  it('a review decision or engagement claim with nothing in it is named in words, not as a malformed file', () => {
    const env = JSON.parse(read('claim-check.frai'));
    env.manifest.review.decisions.unshift(null, {});
    env.manifest.engagement.claims.push(null, {});
    const keys = JSON.parse(read('frai-test-keys.json'));
    const v = verifyEvidence({ bytes: Buffer.from(JSON.stringify(env)), fraiKeys: { doc: keys, source: 'k', official: true } });
    const detail = (start) => v.checks.find((c) => c.text.startsWith(start))?.detail ?? '';
    expect(v.checks.map((c) => c.text)).not.toContain('File is malformed');
    expect(detail('Review:')).toContain('a decision with no run ID: no decision (agree or disagree)');
    expect(detail('Engagement:')).toContain('claim with no question ID: names no pack');
    expect(all(v)).not.toMatch(NO_VALUE);
  });

  it('a pack entry that names no pack, and an empty build, are named in words (round 3 review)', () => {
    const keys = { doc: JSON.parse(read('frai-test-keys.json')), source: 'k', official: true };
    const check = (edit) => {
      const env = JSON.parse(read('claim-check.frai'));
      edit(env.manifest);
      return verifyEvidence({ bytes: Buffer.from(JSON.stringify(env)), fraiKeys: keys });
    };
    const detail = (v, start) => v.checks.find((c) => c.text.startsWith(start))?.detail ?? '';
    for (const pack of [undefined, null, '', ' ', {}]) {
      const v = check((m) => (m.packs[0].pack = pack));
      expect(detail(v, 'The packs list is valid')).toBe('the packs list is not valid: entry 1 is not a pack');
      expect(v.checks.map((c) => c.text)).not.toContain('Each claim is tested once in the file');
      expect(all(v)).not.toMatch(NO_VALUE);
    }
    const build = check((m) => (m.target.build = ''));
    expect(detail(build, 'Engagement:')).toBe('the build (2.3.1 (planted bugs)) is not the tested build (none named)');
    expect(all(build)).not.toMatch(NO_VALUE);
  });

  it('a run the rule cannot grade is said in words, not as a program error', () => {
    const v = verifyEvidence({ bytes: resigned((m) => (m.packs[0].rule.body = {})), fraiKeys: noKeys });
    const regrade = v.checks.find((c) => c.text.startsWith('[approvals] Re-graded'));
    expect(regrade.detail).toMatch(/^16 differ: approvals\.\S+ cannot be re-graded under the file's rule, listed as "waited"; /);
    expect(all(v)).not.toMatch(/Cannot read|TypeError|reading '/);
  });

  it('no packs list is named in words', () => {
    const v = verifyEvidence({ bytes: resigned((m) => (m.packs = null)), fraiKeys: noKeys });
    expect(v.checks.find((c) => c.text === 'The packs list is valid').detail).toBe('the packs list is not valid: manifest.packs is empty, not a list');
  });

  it('frai seal never signs a manifest that lacks a field frai verify needs', async () => {
    const env = JSON.parse(read('self-tested.frai'));
    const results = env.manifest.packs.map((p) => ({ ...p, target: { ...env.manifest.target, sandbox: '' }, permit: env.manifest.permit }));
    await expect(sealEvidence({ results, runs: env.disclosed_runs, privatePem: pem(), issuer: { name: 'Ana Developer' }, tool: { name: 't' } })).rejects.toThrow(/^nothing was signed: the file would lack fields frai verify needs \(target\.sandbox is empty text, not text\)$/);
  });

  it('a file that is not a frai-evidence/1 file says what it is instead, in words', () => {
    const say = (text) => verifyEvidence({ bytes: Buffer.from(text), fraiKeys: noKeys }).checks[0];
    expect(say('{}')).toEqual({ ok: false, text: 'File is a frai-evidence/1 file', detail: 'format is missing' });
    expect(say('null').detail).toBe('the file is empty, not a JSON object');
    expect(say('[]').detail).toBe('the file is a list, not a JSON object');
    expect(say('{"format":7}').detail).toBe('format is the number 7');
    expect(say('{"format":"frai-evidence/1"}').detail).toBe('the file has no manifest');
    expect(say('{"format":"frai-evidence/1","manifest":{}}').detail).toBe('manifest.format is missing');
  });

  it('every golden file has every field', () => {
    for (const f of fs.readdirSync(new URL('../fixtures/', import.meta.url)).filter((x) => x.endsWith('.frai') && !/non-finite|duplicate-key/.test(x))) {
      expect([f, manifestProblems(JSON.parse(read(f)).manifest)]).toEqual([f, []]);
    }
  });

  it('a pack this verifier does not know is named in words, with its grader', () => {
    const older = verifyEvidence({ bytes: resigned((m) => (m.packs[0].pack_version = 2)), fraiKeys: noKeys });
    expect(failed(older)[0].detail).toMatch(/^approvals v2 \(frai-grader\/approvals@3\) was written by an older frai-claim/);
    const unknown = verifyEvidence({ bytes: resigned((m) => (m.packs[0].pack = 'payments')), fraiKeys: noKeys });
    const c = unknown.checks.find((x) => x.text === '[payments] Pack is known to this verifier');
    expect(c.detail).toBe('the file names payments v3 (frai-grader/approvals@3); this verifier knows approvals v3 (frai-grader/approvals@3), audit-log v3 (frai-grader/audit-log@3)');
    for (const v of [older, unknown]) expect(all(v)).not.toMatch(NO_VALUE);
  });
});
