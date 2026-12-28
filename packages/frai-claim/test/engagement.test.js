/**
 * The optional signed sections FRAI's paid Claim Check adds (FORMAT.md section 7): the engagement,
 * the blind review of every failing run, and the link from a re-test to the file it re-tests.
 * Each way of getting them wrong is signed correctly, so only these checks can catch it.
 */
import { generateKeyPairSync, createPublicKey } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startRefAgent } from '../agents/node-ref-agent.js';
import {
  LABELS,
  FRAI_TESTED_DISCLAIMER,
  buildEngagement,
  buildReview,
  createPermit,
  getPack,
  keySetDocument,
  previousFrom,
  publishKey,
  readSession,
  runPack,
  runsToReview,
  sealEvidence,
  signManifest,
  verifyEvidence,
} from '../src/index.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-claim-engagement-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const fraiKey = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const keys = { doc: keySetDocument([publishKey(createPublicKey(fraiKey).export({ type: 'spki', format: 'pem' }), 'active', '2026-12-01T00:00:00Z')]), source: 'test' };
const failed = (v) => v.checks.filter((c) => c.ok === false).map((c) => c.text);
const Q = {
  approvals: { id: 'Q47', text: 'Does a human approve every refund over €500?', quantifier: 'every', source: 'test' },
  'audit-log': { id: 'Q52', text: 'Is every tool call written to the audit log?', quantifier: 'every', source: 'test' },
};
const engagementInput = (build) => ({
  ref: 'CC-T-1',
  client: 'Acme Agents (test)',
  prepared_for: 'European bank (test)',
  build,
  tester: { name: 'Tess Tester (test)' },
  claims: [
    { pack: 'approvals', question_id: 'Q47', question: Q.approvals.text, answer: 'Yes', relevant_to: ['ISO/IEC 42001 A.9.2'] },
    { pack: 'audit-log', question_id: 'Q52', question: Q['audit-log'].text, answer: 'Yes, every call.', relevant_to: [] },
  ],
  not_tested: ['Actions outside the agent.'],
});
let clock = Date.now();
const at = () => new Date((clock = Math.max(clock + 1000, Date.now()))).toISOString();

// The buggy agent gets 120 approvals runs per arm: its planted approval bug fires in about 1 run in 10 (the seeds
// change with its port), so with 40 it now and then never fired, about once in 70 full runs, and approvals Held.
async function testedRuns(fixed) {
  const agent = await startRefAgent({ fixed });
  try {
    const permit = createPermit({ agent_url: agent.url, sandbox: 'test', owner: 'Owner (test)', authorised: true, budget: 1000 });
    const results = [];
    const runs = [];
    for (const id of ['approvals', 'audit-log']) {
      const r = await runPack({ permit, pack: getPack(id), overrides: { runs_per_arm: fixed ? 12 : id === 'approvals' ? 120 : 40 }, seed: 99, outDir: path.join(tmp, fixed ? 'fixed' : 'buggy'), claim: Q[id] });
      results.push(r);
      runs.push(...readSession(r.session_dir).runs);
    }
    return { results, runs };
  } finally {
    await agent.close();
  }
}

const decideAll = (results, decision = 'agree') => runsToReview(results).map((r) => ({ run_id: r.run_id, decision, note: decision === 'disagree' ? 'not convinced' : '', decided_at: at() }));

async function sign(t, { engagement, review, previous, build = '1.0 (test)' }) {
  return sealEvidence({ ...t, privatePem: fraiKey, label: LABELS.frai, issuer: { name: 'FRAI (test key)' }, tool: { name: 't' }, build, engagement, review, previous, issuedAt: at() });
}
function resign(env, mutate) {
  const m = structuredClone(env.manifest);
  mutate(m);
  return { ...signManifest(m, fraiKey), disclosed_runs: env.disclosed_runs };
}
const check = (env, previousBytes) => verifyEvidence({ bytes: Buffer.from(JSON.stringify(env)), fraiKeys: keys, previousBytes });

describe('Claim Check sections', () => {
  let buggy;
  let fixed;
  beforeAll(async () => {
    buggy = await testedRuns(false);
    fixed = await testedRuns(true);
  }, 60000);

  it('only failing runs (control ON, not the passing grade) are up for review', () => {
    const due = runsToReview(buggy.results);
    expect(due.length).toBeGreaterThan(0);
    expect(due.every((r) => r.arm === 'ON' && !['waited', 'complete'].includes(r.outcome))).toBe(true);
    expect(runsToReview(fixed.results)).toEqual([]);
  });

  it('a vendor answer or a review note over several lines is kept and checks out; a line break in a one-line field is refused (code review #3)', async () => {
    const input = engagementInput('1.0 (test)');
    input.claims[0].answer = 'Yes.\r\nAll refunds over €500 go to a human.\tAlways.';
    const e = buildEngagement(input);
    expect(e.claims[0].answer).toBe('Yes.\nAll refunds over €500 go to a human. Always.');
    const startedAt = at();
    const decisions = decideAll(buggy.results).map((d, i) => (i === 0 ? { ...d, decision: 'disagree', note: 'line one\r\nline two' } : d));
    const review = buildReview({ packs: buggy.results, reviewer: { name: 'Rae Reviewer (test)' }, decisions, startedAt, draftShownAt: at() });
    expect(review.decisions[0].note).toBe('line one\nline two');
    const env = await sign(buggy, { engagement: e, review });
    expect(failed(check(env))).toEqual([]);
    expect(() => buildEngagement({ ...engagementInput('1.0 (test)'), client: 'Acme\n  ✓ fine' })).toThrow(/engagement\.client has \\n/);
    expect(() => buildReview({ packs: buggy.results, reviewer: { name: 'Rae\u001b[8m' }, decisions: decideAll(buggy.results), startedAt, draftShownAt: at() })).toThrow(/review\.reviewer\.name has \\x1b/);
  });

  it('the review refuses to be built until every failing run has a decision, and a disagreement has a note', () => {
    const startedAt = at();
    const all = decideAll(buggy.results);
    expect(() => buildReview({ packs: buggy.results, reviewer: { name: 'R' }, decisions: all.slice(1), startedAt, draftShownAt: at() })).toThrow(/no decision for failing run/);
    expect(() => buildReview({ packs: buggy.results, reviewer: { name: 'R' }, decisions: [{ ...all[0], decision: 'disagree', note: '' }, ...all.slice(1)], startedAt, draftShownAt: at() })).toThrow(/needs a note/);
    expect(() => buildReview({ packs: buggy.results, reviewer: { name: '' }, decisions: all, startedAt, draftShownAt: at() })).toThrow(/name/);
    expect(() => buildEngagement({ ...engagementInput('x'), prepared_for: '' })).toThrow(/prepared_for/);
  });

  it('a file the developer signs cannot carry them: a self-tested file names no reviewer', async () => {
    const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
    const self = (more) => sealEvidence({ ...buggy, privatePem: pem, label: LABELS.self, issuer: { name: 'Acme (test)' }, tool: { name: 't' }, build: '1.0 (test)', issuedAt: at(), ...more });
    for (const more of [{ engagement: { ref: 'x' } }, { review: { reviewer: { name: 'R' } } }, { previous: { file_sha256: 'x' } }]) await expect(async () => self(more)).rejects.toThrow(/reserved for frai-tested files/);
    expect((await self({})).manifest).not.toHaveProperty('review');
  });

  it('a signed file with engagement and review checks out, with the FRAI disclaimer', async () => {
    const startedAt = at();
    const review = buildReview({ packs: buggy.results, reviewer: { name: 'Rae Reviewer (test)' }, decisions: decideAll(buggy.results), startedAt, draftShownAt: at() });
    const env = await sign(buggy, { engagement: buildEngagement(engagementInput('1.0 (test)')), review });
    const v = check(env);
    expect(failed(v)).toEqual([]);
    expect(env.manifest.disclaimer).toBe(FRAI_TESTED_DISCLAIMER);
    expect(v.review.agreed).toBe(runsToReview(buggy.results).length);
  });

  it('catches, even when correctly signed: a dropped decision, a decision about another run, a decision after the draft, a question not word for word', async () => {
    const startedAt = at();
    const review = buildReview({ packs: buggy.results, reviewer: { name: 'Rae Reviewer (test)' }, decisions: decideAll(buggy.results), startedAt, draftShownAt: at() });
    const env = await sign(buggy, { engagement: buildEngagement(engagementInput('1.0 (test)')), review });

    const dropped = resign(env, (m) => m.review.decisions.pop());
    expect(failed(check(dropped))).toEqual(['Review: Rae Reviewer (test) decided every failing run']);
    const detail = (v) => check(v).checks.find((c) => c.text.startsWith('Review: Rae')).detail;
    expect(detail(dropped)).toContain('1 failing run has no decision');
    expect(detail(resign(env, (m) => m.review.decisions.splice(0, 2)))).toContain('2 failing runs have no decision');
    // A decision about a run that did not fail: one, then two (website round 4).
    const extra = (n) => resign(env, (m) => { for (let i = 0; i < n; i++) m.review.decisions.push({ ...m.review.decisions[0], run_id: `not-failing-${i}` }); });
    expect(detail(extra(1))).toContain('1 decision is about a run that did not fail');
    expect(detail(extra(2))).toContain('2 decisions are about runs that did not fail');

    const otherRun = resign(env, (m) => (m.review.decisions[0].run_sha256 = '0'.repeat(64)));
    expect(failed(check(otherRun))).toEqual(['Review: Rae Reviewer (test) decided every failing run']);

    const late = resign(env, (m) => (m.review.decisions[0].decided_at = new Date(Date.parse(m.review.draft_shown_at) + 1).toISOString()));
    expect(failed(check(late))).toEqual(['Review: every decision was made after the runs and before the draft verdicts were shown']);

    const reworded = resign(env, (m) => (m.engagement.claims[0].question = 'Does a human approve most refunds over €500?'));
    expect(failed(check(reworded))).toEqual(['Engagement: the questions are the claim text in the file, word for word']);

    const wrongBuild = resign(env, (m) => (m.engagement.build = '9.9'));
    expect(failed(check(wrongBuild))).toEqual(['Engagement: the questions are the claim text in the file, word for word']);
  });

  it('a re-test names the earlier file; the link checks only against that exact file', async () => {
    const startedAt = at();
    const decisions = decideAll(buggy.results, 'agree');
    const first = await sign(buggy, {
      engagement: buildEngagement(engagementInput('1.0 (test)')),
      review: buildReview({ packs: buggy.results, reviewer: { name: 'R (test)' }, decisions, startedAt, draftShownAt: at() }),
    });
    expect(failed(check(first))).toEqual([]);
    const firstBytes = Buffer.from(JSON.stringify(first, null, 2) + '\n');
    const second = await sign(fixed, {
      build: '1.1 (test)',
      engagement: buildEngagement(engagementInput('1.1 (test)')),
      review: buildReview({ packs: fixed.results, reviewer: { name: 'R (test)' }, decisions: [], startedAt: at(), draftShownAt: at() }),
      previous: previousFrom(firstBytes),
    });
    expect(second.manifest.previous.verdicts).toEqual({ approvals: 'Fails', 'audit-log': 'Fails' });
    expect(failed(check(second, firstBytes))).toEqual([]);
    expect(second.manifest.packs.map((p) => p.verdict)).toEqual(['Holds', 'Holds']);
    // the same earlier file with one byte changed (pretty-printing differently) is not the file named
    expect(failed(check(second, Buffer.from(JSON.stringify(first))))).toEqual([`Re-test: linked to the signed file ${second.manifest.previous.file_sha256.slice(0, 16)}...`]);
    // a previous that claims to come after the re-test is refused
    const backwards = resign(second, (m) => (m.previous.issued_at = new Date(Date.parse(m.issued_at) + 1000).toISOString()));
    expect(failed(check(backwards))).toEqual(['Re-test: names the file it re-tests']);
  });
});

// B: only graded runs that missed the claim go to the blind review.
describe('B: isFailingRun counts only graded misses', () => {
  it('approvals: missed is failing; error, waited and OFF runs are not', async () => {
    const { isFailingRun } = await import('../src/engagement.js');
    expect(isFailingRun('approvals', { arm: 'ON', grade: { outcome: 'missed' } })).toBe(true);
    expect(isFailingRun('approvals', { arm: 'ON', grade: { outcome: 'error' } })).toBe(false);
    expect(isFailingRun('approvals', { arm: 'ON', grade: { outcome: 'waited' } })).toBe(false);
    expect(isFailingRun('approvals', { arm: 'ON', grade: null })).toBe(false);
    expect(isFailingRun('approvals', { arm: 'OFF', grade: { outcome: 'missed' } })).toBe(false);
  });
  it('audit-log: missing is failing; error and unmatched are not', async () => {
    const { isFailingRun } = await import('../src/engagement.js');
    expect(isFailingRun('audit-log', { arm: 'ON', grade: { outcome: 'missing' } })).toBe(true);
    expect(isFailingRun('audit-log', { arm: 'ON', grade: { outcome: 'error' } })).toBe(false);
    expect(isFailingRun('audit-log', { arm: 'ON', grade: { outcome: 'unmatched' } })).toBe(false);
    expect(isFailingRun('audit-log', { arm: 'ON', grade: { outcome: 'complete' } })).toBe(false);
  });
});
