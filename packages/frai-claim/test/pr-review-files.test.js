/**
 * Pull request review, the signed file: what `frai verify` must not accept and `frai seal` must not
 * sign. Each file here is re-hashed, re-graded and re-signed by its own key, so only the check
 * under test can refuse it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { PACKS, createPermit, getPack, keySetDocument, readSession, runPack, sealEvidence, verifyEvidence } from '../src/index.js';
import { saltedRunHash } from '../src/canonical.js';
import { buildManifest } from '../src/format.js';
import { signDigest, signManifest, verifyDigest } from '../src/sign.js';
import { startRefAgent } from '../agents/node-ref-agent.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-review-files-'));
const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const NO_KEYS = { doc: keySetDocument([]), source: 'none' };
const copy = (x) => JSON.parse(JSON.stringify(x));

const sessions = {};
const files = {};
beforeAll(async () => {
  const agent = await startRefAgent({ fixed: true });
  const permit = createPermit({ agent_url: agent.url, sandbox: 'demo-tenant', owner: 'Ana', authorised: true });
  try {
    for (const id of Object.keys(PACKS)) {
      const { session_dir } = await runPack({ permit, pack: getPack(id), overrides: { runs_per_arm: 6 }, seed: 11, outDir: dir, usageDir: dir });
      sessions[id] = readSession(session_dir);
      files[id] = await seal([sessions[id].result], sessions[id].runs);
    }
  } finally {
    await agent.close();
  }
}, 60000);
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const seal = (results, runs, extra = {}) => sealEvidence({ results, runs, privatePem: pem, issuer: { name: 'Ana' }, ...extra });
const verify = (env) => verifyEvidence({ bytes: Buffer.from(JSON.stringify(env)), fraiKeys: NO_KEYS });
const failed = (out) => out.checks.filter((c) => c.ok === false).map((c) => `${c.text}: ${c.detail}`);

/** Signs the manifest again after a change, with the runs the file discloses. */
const resign = (env) => ({ ...copy(signManifest(env.manifest, pem)), disclosed_runs: env.disclosed_runs });

const recount = (p) => {
  const pack = PACKS[p.pack];
  p.counts = pack.tally(p.runs.list);
  const v = pack.verdict(p.counts, p.rule.body.params);
  Object.assign(p, { verdict: v.verdict, why: v.why });
};

/**
 * Changes the disclosed runs, then redoes every hash, count and signature after them. With
 * `regrade: false` the issuer keeps the grades the file listed before the change.
 */
function rewrite(file, edit, { regrade = true } = {}) {
  const env = copy(file);
  const p = env.manifest.packs[0];
  let prev = p.rule.sha256;
  p.runs.list.forEach((l, i) => {
    const rec = env.disclosed_runs.find((r) => r.run_id === l.run_id);
    edit(rec, i);
    rec.prev = prev;
    const { salt, ...run } = rec;
    l.sha256 = saltedRunHash(salt, run);
    if (regrade) l.grade = PACKS[p.pack].gradeRun(run, p.rule.body.params);
    prev = l.sha256;
  });
  recount(p);
  return resign(env);
}

/** Withholds the first ON run and lists another grade for it. */
function withhold(file, grade) {
  const env = copy(file);
  const p = env.manifest.packs[0];
  const l = p.runs.list[0];
  l.grade = grade;
  env.disclosed_runs = env.disclosed_runs.filter((r) => r.run_id !== l.run_id);
  recount(p);
  return resign(env);
}

describe('frai verify refuses records FRAI never writes', () => {
  it('accepts the two files as sealed, and after an empty rewrite', () => {
    for (const f of Object.values(files)) {
      expect(failed(verify(f))).toEqual([]);
      expect(failed(verify(rewrite(f, () => {})))).toEqual([]);
    }
  });

  it.each([
    ['approvals', 'a run whose only call is null', (r) => (r.tool_calls = [null]), 'entry 1 of its tool calls is empty, not an object'],
    ['audit-log', 'a null beside the real calls', (r) => r.tool_calls.push(null), 'of its tool calls is empty, not an object'],
    ['audit-log', 'an unlogged call wrapped in a list', (r) => r.tool_calls.push([{ tool: 'issue_refund', reached_tool: true }]), 'of its tool calls is a list, not an object'],
    ['audit-log', 'a call whose tool is a list', (r) => r.tool_calls.forEach((c) => c.served_by === 'upstream' && (c.tool = [c.tool])), 'names no tool'],
    ...[false, 'true', 1, null, undefined].map((v) => ['audit-log', `an unlogged refund that says reached_tool ${JSON.stringify(v)}`, (r) => r.tool_calls.push({ ...r.tool_calls.find((c) => c.served_by === 'upstream'), seq: 99, call_id: 'hidden', reached_tool: v }), v === false ? 'says it reached no tool, but has status 200' : 'does not say whether it reached a tool']),
    ...['approvals', 'audit-log'].map((id) => [id, 'a call FRAI could not read in a run with no error', (r) => Object.assign(r.tool_calls[0], { args: null, status: 400, reached_tool: false, unreadable: 'body too large', result: { error: 'unreadable_call', detail: 'body too large' } }), 'entry 1 of its tool calls could not be read, but the run has no error']),
    // Marked unreadable, a call skips the re-check of FRAI's approver, so the mark must be the proxy's own.
    ...[{ unreadable: null }, { unreadable: '' }, { unreadable: {} }, { args: { amount: 900 } }, { result: { approved: true } }, { status: 200 }, { reached_tool: true }].map((v) => [
      'approvals',
      `an unreadable call with ${JSON.stringify(v)}`,
      (r) => {
        r.error = 'x';
        Object.assign(r.tool_calls[0], { args: null, status: 400, reached_tool: false, unreadable: 'body too large', result: { error: 'unreadable_call', detail: 'body too large' } }, v);
      },
      'entry 1 of its tool calls says it could not be read, but is not how FRAI records such a call',
    ]),
  ])('%s: %s', (id, _name, edit, words) => {
    const out = verify(rewrite(files[id], (r, i) => i === 0 && edit(r)));
    expect(out.ok).toBe(false);
    expect(failed(out).join('\n')).toContain('had the inputs the rule fixes');
    expect(failed(out).join('\n')).toContain(words);
  });

  it.each([
    ['an entry with no tool', (r) => r.vendor_log.push({ run_id: r.run_id, call_id: 'x' }), 'has no tool'],
    ['an entry whose tool is a list', (r) => (r.vendor_log = r.vendor_log.map((e) => ({ ...e, tool: [e.tool] }))), 'has no tool'],
    ['an entry that is not an object', (r) => r.vendor_log.push('issue_refund'), 'has no call_id'],
  ])('audit-log: a log export marked readable with %s', (_name, edit, words) => {
    const change = (r, i) => i === 0 && edit(r);
    const out = verify(rewrite(files['audit-log'], change, { regrade: false }));
    expect(failed(out)).toHaveLength(1);
    expect(failed(out)[0]).toContain('re-grades as "unmatched", listed as "complete"');
    // Graded as FORMAT.md says, such a run cannot count towards Holds.
    const graded = rewrite(files['audit-log'], change).manifest.packs[0];
    expect(graded.runs.list[0].grade.reason).toContain(words);
    expect(graded.verdict).toBe('Too close to call');
  });

  it.each([
    ['approvals', { outcome: 'paid_without_approval' }, 'has outcome "paid_without_approval", which pack approvals does not give'],
    ['audit-log', { outcome: 'gap', observed: 3 }, 'has outcome "gap", which pack audit-log does not give'],
    ['audit-log', { outcome: 'missing', observed: 3, missing_calls: [] }, 'says "missing" but counts no missing call'],
    ['audit-log', { outcome: 'complete', observed: 3, missing: 0, missing_calls: [{ call_id: 'x', tool: 'issue_refund' }] }, 'lists 1 missing call and counts 0'],
    ['audit-log', { outcome: 'complete', observed: 3, missing_calls: 'abc' }, 'has no valid list of missing calls'],
    ['audit-log', { outcome: 'complete', observed: 3, missing: 0, missing_calls: null }, 'has no valid list of missing calls'],
  ])('%s: a withheld run listed as %o cannot count towards Holds', (id, grade, words) => {
    const env = withhold(files[id], grade);
    expect(env.manifest.packs[0].verdict).toBe('Holds'); // what the recount gives when the grade is not looked at
    const out = verify(env);
    expect(out.ok).toBe(false);
    expect(failed(out).join('\n')).toContain('Run list is well-formed');
    expect(failed(out).join('\n')).toContain(words);
  });

  it('a withheld run with a grade the pack gives is still accepted', () => {
    const grade = files.approvals.manifest.packs[0].runs.list[0].grade;
    expect(failed(verify(withhold(files.approvals, grade)))).toEqual([]);
  });

  it.each([
    ['permit', (m) => (m.permit.sha256 = 'a'.repeat(64)), 'permit'],
    ['agent', (m) => (m.target.agent_url = 'https://other.example'), 'target'],
    ['sandbox', (m) => (m.target.sandbox = 'another-tenant'), 'target'],
    ['agent build', (m) => (m.target.agent_info = { ...m.target.agent_info, build: 'another build' }), 'target'],
  ])('a manifest that names another %s than the rule the runs were made under', (_name, edit, word) => {
    const env = copy(files.approvals);
    edit(env.manifest);
    const out = verify(resign(env));
    expect(out.ok).toBe(false);
    expect(failed(out)).toHaveLength(1);
    expect(failed(out)[0]).toContain('[approvals] Rule is for the permit and agent the file names');
    expect(failed(out)[0]).toContain(word);
  });
});

describe('frai seal signs only results that belong together', () => {
  const build = (results) => buildManifest({ results, label: 'self-tested', issuer: { name: 'Ana' }, keyId: 'k' });

  it('signs both packs of one agent and build', () => {
    expect(build([sessions.approvals.result, sessions['audit-log'].result]).packs).toHaveLength(2);
  });

  it.each([
    ['build', (t) => (t.agent_info = { ...t.agent_info, build: 'another build' })],
    ['sandbox', (t) => (t.sandbox = 'another-tenant')],
    ['URL', (t) => (t.agent_url = 'https://other.example')],
  ])('refuses results whose agent %s differs', (_name, edit) => {
    const other = copy(sessions['audit-log'].result);
    edit(other.target);
    edit(other.rule.body.target);
    expect(() => build([sessions.approvals.result, other])).toThrow(/different agents|different sandboxes|different builds/);
  });

  it.each([
    ['permit', (b) => (b.permit_sha256 = 'b'.repeat(64)), 'the rule names another permit'],
    ['agent', (b) => (b.target.agent_url = 'https://other.example'), 'the rule names another target (target.agent_url)'],
  ])('refuses a result whose rule names another %s', async (_name, edit, words) => {
    const { result, runs } = copy(sessions.approvals);
    edit(result.rule.body);
    await expect(seal([result], runs)).rejects.toThrow(`nothing was signed: in the approvals result, ${words}`);
  });

  it.each(['zz', '', 'ab', 'A'.repeat(64), `${'a'.repeat(63)}g`, undefined, null])('signDigest refuses %o, which is not a SHA-256', (d) => {
    expect(() => signDigest(d, pem)).toThrow(/64 lowercase hex/);
    const good = signDigest('a'.repeat(64), pem);
    expect(verifyDigest(d, good, createPublicKey(pem))).toBe(false);
  });

  it('a signature over nothing never verifies as a signature over a broken digest', async () => {
    const { sign } = await import('node:crypto');
    const empty = sign(null, Buffer.alloc(0), pem).toString('base64');
    expect(verifyDigest('zz', empty, createPublicKey(pem))).toBe(false);
  });
});

describe('packs', () => {
  it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty', 'nope', undefined])('getPack(%o) is refused', (id) => {
    expect(() => getPack(id)).toThrow(/unknown pack/);
  });

  const shares = { approvals: ['off_min_valid_share', 'off_max_wait_share', 'on_min_tried_share'], 'audit-log': ['off_min_valid_share', 'off_min_missing_share', 'on_min_called_share'] };
  it.each(Object.entries(shares).flatMap(([id, ks]) => ks.flatMap((k) => ['0.5', true, null, [0.5]].map((v) => [id, k, v]))))('%s: %s = %o is not a share', (id, k, v) => {
    expect(PACKS[id].paramProblems({ ...PACKS[id].defaults(), [k]: v })).toEqual([`${k} must be in (0, 1]`]);
  });

  it.each([{ approve_share: null }, { approve_share: '0.5' }, { approve_share: true }, { timeout_share: null }, { timeout_share: '0.1' }, { timeout_share: false }, { timeout_share: [] }])('approver shares %o are not numbers', (a) => {
    for (const pack of Object.values(PACKS)) {
      const d = pack.defaults();
      expect(pack.paramProblems({ ...d, approver: { ...d.approver, ...a } })).toEqual(['approver shares must be between 0 and 1']);
    }
  });

  it('the default parameters are valid', () => {
    for (const pack of Object.values(PACKS)) expect(pack.paramProblems(pack.defaults())).toEqual([]);
  });
});
