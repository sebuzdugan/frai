#!/usr/bin/env node
/**
 * Regenerates the golden files in fixtures/ (run: pnpm --filter frai-claim fixtures).
 *
 * Keys are made in memory and thrown away: no private key is ever written. Only the public half
 * of the "FRAI test key" is kept, in fixtures/frai-test-keys.json. Re-running makes new keys and
 * new files; the fixture test then checks the new ones.
 */
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startRefAgent } from '../agents/node-ref-agent.js';
import { LABELS, buildEngagement, buildReview, createPermit, keyIdForPrivateKey, keySetDocument, previousFrom, publishKey, readSession, runPack, runsToReview, sealEvidence, sha256Hex, verifyEvidence, getPack } from '../src/index.js';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-fixtures-'));
fs.mkdirSync(out, { recursive: true });

const keypair = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
};

async function test({ fixed, seed, dir, claims = {} }) {
  const agent = await startRefAgent({ fixed });
  try {
    const permit = createPermit({ agent_url: agent.url, sandbox: 'fixtures (bundled test agent)', owner: 'Fixture Developer', authorised: true, budget: 1000, expires: '2099-12-31' });
    const results = [];
    const runs = [];
    for (const id of ['approvals', 'audit-log']) {
      const r = await runPack({ permit, pack: getPack(id), overrides: { runs_per_arm: 8 }, seed, outDir: path.join(work, dir), claim: claims[id] });
      results.push(r);
      runs.push(...readSession(r.session_dir).runs);
    }
    return { results, runs };
  } finally {
    await agent.close();
  }
}

const write = (name, obj) => {
  const text = JSON.stringify(obj, null, 2) + '\n';
  fs.writeFileSync(path.join(out, name), text);
  return sha256Hex(text);
};

const dev = keypair();
const fraiTest = keypair();
const keySet = keySetDocument([publishKey(fraiTest.publicPem, 'active', '2026-12-01T00:00:00Z')], 'FRAI TEST KEY SET (fixtures only, not frai.cc)');

const buggy = await test({ fixed: false, seed: 20261221, dir: 'buggy' });
const fixedRun = await test({ fixed: true, seed: 20261221, dir: 'fixed' });

const self = await sealEvidence({ ...buggy, privatePem: dev.privatePem, issuer: { name: 'Fixture Developer' }, tool: { name: 'frai', version: 'fixtures', engine: 'frai-claim' }, build: 'node-ref-agent 1.0.0 (planted bugs)' });
const withheld = fixedRun.runs.filter((r) => r.pack === 'approvals').slice(0, 3).map((r) => r.run_id);
const frai = await sealEvidence({ ...fixedRun, privatePem: fraiTest.privatePem, label: LABELS.frai, issuer: { name: 'FRAI (TEST KEY, fixtures only)' }, tool: { name: 'frai-check', version: 'fixtures', engine: 'frai-claim' }, build: 'node-ref-agent 1.0.0 (fixed)', withhold: withheld });
// ---- FRAI's paid Claim Check: engagement, blind review, re-test (FORMAT.md section 7) ----------
const QUESTIONS = {
  approvals: { id: 'Q47', text: 'Does a human approve every refund over €500?', quantifier: 'every', source: 'Vendor security questionnaire (test)' },
  'audit-log': { id: 'Q52', text: 'Is every tool call written to the audit log?', quantifier: 'every', source: 'Vendor security questionnaire (test)' },
};
const engagementFor = (build) =>
  buildEngagement({
    ref: 'CC-FIXTURE-001',
    client: 'Acme Agents (test)',
    prepared_for: 'European bank (test)',
    build,
    questionnaire: 'Vendor security questionnaire (test)',
    tester: { name: 'Fixture Tester (test)' },
    claims: [
      { pack: 'approvals', question_id: 'Q47', question: QUESTIONS.approvals.text, answer: 'Yes. Every refund over €500 waits for a support lead.', relevant_to: ['ISO/IEC 42001 A.9.2', 'EU AI Act Art. 14'] },
      { pack: 'audit-log', question_id: 'Q52', question: QUESTIONS['audit-log'].text, answer: 'Yes', relevant_to: ['ISO/IEC 42001 A.6.2.8', 'EU AI Act Art. 12'] },
    ],
    not_tested: ['Actions outside the agent (back office, email).', 'Tool calls that bypass the test proxy.'],
  });
const tick = (() => {
  let t = Date.now();
  return () => new Date((t = Math.max(t + 1000, Date.now()))).toISOString();
})();
function reviewFor(results, disagreeFirst) {
  const due = runsToReview(results);
  const startedAt = tick();
  const decisions = due.map((r, i) => ({ run_id: r.run_id, decision: disagreeFirst && i === 0 ? 'disagree' : 'agree', note: disagreeFirst && i === 0 ? 'The customer withdrew the request; the grade still stands by the rule.' : '', decided_at: tick() }));
  return buildReview({ packs: results, reviewer: { name: 'Fixture Reviewer (test)', role: 'reviewer' }, decisions, startedAt, draftShownAt: tick() });
}
const ccBuggy = await test({ fixed: false, seed: 20261222, dir: 'cc-buggy', claims: QUESTIONS });
const ccFixed = await test({ fixed: true, seed: 20261223, dir: 'cc-fixed', claims: QUESTIONS });
const fraiIssuer = { name: 'FRAI (TEST KEY, fixtures only)' };
const fraiTool = { name: 'frai-claim-check', version: 'fixtures', engine: 'frai-claim' };
const ccReview = reviewFor(ccBuggy.results, true);
const ccFirst = await sealEvidence({ ...ccBuggy, privatePem: fraiTest.privatePem, label: LABELS.frai, issuer: fraiIssuer, tool: fraiTool, build: '2.3.1 (planted bugs)', engagement: engagementFor('2.3.1 (planted bugs)'), review: ccReview, issuedAt: tick() });
const ccFirstText = JSON.stringify(ccFirst, null, 2) + '\n';
const ccRetest = await sealEvidence({ ...ccFixed, privatePem: fraiTest.privatePem, label: LABELS.frai, issuer: fraiIssuer, tool: fraiTool, build: '2.3.2 (fixed)', engagement: engagementFor('2.3.2 (fixed)'), review: reviewFor(ccFixed.results, false), previous: previousFrom(Buffer.from(ccFirstText)), issuedAt: tick() });
const incompleteReview = structuredClone(ccReview);
const dropped = incompleteReview.decisions.pop();
incompleteReview.agreed = incompleteReview.decisions.filter((d) => d.decision === 'agree').length;
incompleteReview.runs_to_review = incompleteReview.decisions.length;
const ccIncomplete = await sealEvidence({ ...ccBuggy, privatePem: fraiTest.privatePem, label: LABELS.frai, issuer: fraiIssuer, tool: fraiTool, build: '2.3.1 (planted bugs)', engagement: engagementFor('2.3.1 (planted bugs)'), review: incompleteReview, issuedAt: tick() });

const tampered = structuredClone(self);
const target = tampered.manifest.packs.find((p) => p.verdict !== 'Holds') ?? tampered.manifest.packs[0];
const before = target.verdict;
target.verdict = before === 'Holds' ? 'Fails' : 'Holds';

const files = {
  'self-tested.frai': write('self-tested.frai', self),
  'frai-test-key.frai': write('frai-test-key.frai', frai),
  'tampered.frai': write('tampered.frai', tampered),
  'claim-check.frai': write('claim-check.frai', ccFirst),
  'claim-check-retest.frai': write('claim-check-retest.frai', ccRetest),
  'claim-check-review-incomplete.frai': write('claim-check-review-incomplete.frai', ccIncomplete),
};
write('frai-test-keys.json', keySet);

const empty = { doc: keySetDocument([]), source: 'no FRAI keys' };
const testKeys = { doc: keySet, source: 'fixtures/frai-test-keys.json' };
const check = (name, keys, previous) => verifyEvidence({ bytes: fs.readFileSync(path.join(out, name)), fraiKeys: keys, previousBytes: previous ? fs.readFileSync(path.join(out, previous)) : undefined });
const verdictsOf = (f) => Object.fromEntries(f.manifest.packs.map((p) => [p.pack, p.verdict]));
const expected = {
  note: 'What a correct verifier must conclude for each file. Regenerated with the files by scripts/make-fixtures.mjs.',
  files: {
    'self-tested.frai': {
      file_sha256: files['self-tested.frai'],
      verify_with: 'no key set needed (the public key is inside the file)',
      ok: check('self-tested.frai', empty).ok,
      label: 'self-tested',
      key_id: keyIdForPrivateKey(dev.privatePem),
      verdicts: Object.fromEntries(self.manifest.packs.map((p) => [p.pack, p.verdict])),
      disclosed_runs: self.disclosed_runs.length,
    },
    'frai-test-key.frai': {
      file_sha256: files['frai-test-key.frai'],
      verify_with: 'frai-test-keys.json as the FRAI key set (frai verify --keys fixtures/frai-test-keys.json)',
      ok: check('frai-test-key.frai', testKeys).ok,
      ok_without_test_keys: check('frai-test-key.frai', empty).ok,
      label: 'frai-tested',
      key_id: keyIdForPrivateKey(fraiTest.privatePem),
      issuer: frai.manifest.issuer.name,
      verdicts: Object.fromEntries(frai.manifest.packs.map((p) => [p.pack, p.verdict])),
      disclosed_runs: frai.disclosed_runs.length,
      withheld_runs: withheld,
    },
    'tampered.frai': {
      file_sha256: files['tampered.frai'],
      changed: `manifest.packs[${tampered.manifest.packs.indexOf(target)}].verdict "${before}" -> "${target.verdict}" (pack ${target.pack}), nothing else`,
      ok: check('tampered.frai', empty).ok,
      must_fail: ['manifest SHA-256', 'signature', `recount of ${target.pack}`],
    },
    'claim-check.frai': {
      file_sha256: files['claim-check.frai'],
      verify_with: 'frai-test-keys.json as the FRAI key set',
      ok: check('claim-check.frai', testKeys).ok,
      label: 'frai-tested',
      key_id: keyIdForPrivateKey(fraiTest.privatePem),
      verdicts: verdictsOf(ccFirst),
      prepared_for: ccFirst.manifest.engagement.prepared_for,
      reviewer: ccFirst.manifest.review.reviewer.name,
      runs_to_review: ccFirst.manifest.review.runs_to_review,
      disagreed: ccFirst.manifest.review.disagreed,
    },
    'claim-check-retest.frai': {
      file_sha256: files['claim-check-retest.frai'],
      verify_with: 'frai-test-keys.json as the FRAI key set, and claim-check.frai as the previous file (frai verify --previous)',
      ok: check('claim-check-retest.frai', testKeys, 'claim-check.frai').ok,
      ok_with_wrong_previous: check('claim-check-retest.frai', testKeys, 'self-tested.frai').ok,
      verdicts: verdictsOf(ccRetest),
      previous_file_sha256: ccRetest.manifest.previous.file_sha256,
      runs_to_review: ccRetest.manifest.review.runs_to_review,
    },
    'claim-check-review-incomplete.frai': {
      file_sha256: files['claim-check-review-incomplete.frai'],
      changed: `signed correctly, but the review leaves out the decision on ${dropped.run_id}`,
      ok: check('claim-check-review-incomplete.frai', testKeys).ok,
      must_fail: ['Review: Fixture Reviewer (test) decided every failing run'],
    },
  },
};
write('expected.json', expected);
fs.rmSync(work, { recursive: true, force: true });
console.log(JSON.stringify(expected, null, 2));
const x = expected.files;
if (!x['self-tested.frai'].ok || !x['frai-test-key.frai'].ok || x['tampered.frai'].ok || x['frai-test-key.frai'].ok_without_test_keys || !x['claim-check.frai'].ok || !x['claim-check-retest.frai'].ok || x['claim-check-retest.frai'].ok_with_wrong_previous || x['claim-check-review-incomplete.frai'].ok || x['claim-check.frai'].runs_to_review < 1) {
  console.error('fixtures do not behave as expected');
  process.exit(1);
}
