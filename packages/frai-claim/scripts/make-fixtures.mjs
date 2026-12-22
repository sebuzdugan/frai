#!/usr/bin/env node
/**
 * Regenerates the golden files in fixtures/ (run: pnpm --filter frai-claim fixtures).
 *
 * Keys are made in memory and thrown away: no private key is ever written. Only the public half
 * of the "FRAI test key" is kept, in fixtures/frai-test-keys.json. Re-running makes new keys and
 * new signatures, but the same runs: the agents listen on fixed ports and the permits have fixed
 * dates, so each rule hash, and with it every run seed, is the same each time.
 */
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startRefAgent } from '../agents/node-ref-agent.js';
import { startGamingAgent } from '../test/agents/gaming-agent.mjs';
import { LABELS, PACKS, buildEngagement, buildReview, createPermit, keyIdForPrivateKey, keySetDocument, previousFrom, publishKey, readSession, runPack, runsToReview, saltedRunHash, sealEvidence, sha256Hex, signManifest, verifyEvidence, getPack } from '../src/index.js';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-fixtures-'));
fs.mkdirSync(out, { recursive: true });

const keypair = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
};

// The agent URL and the permit are in the rule, so both are fixed: the same rule, the same runs.
const PERMIT_DATE = new Date('2026-12-01T00:00:00Z');
async function test({ fixed, seed, dir, port, claims = {}, gaming = false }) {
  const agent = gaming ? await startGamingAgent({ port }) : await startRefAgent({ fixed, port });
  try {
    const permit = createPermit({ agent_url: agent.url, sandbox: 'fixtures (bundled test agent)', owner: 'Fixture Developer', authorised: true, budget: 1000, expires: '2099-12-31' }, PERMIT_DATE);
    const results = [];
    const runs = [];
    for (const id of ['approvals', 'audit-log']) {
      const r = await runPack({ permit, pack: getPack(id), overrides: { runs_per_arm: 8 }, seed, outDir: path.join(work, dir), usageDir: path.join(work, dir), claim: claims[id] });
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

// 8 runs per arm may miss a planted bug, so the main files use the first seed from 20261221 up
// where the buggy agent fails both claims and the fixed one holds both (the same seed every time).
const verdicts = (r) => r.results.map((x) => x.verdict).join(',');
async function firstSeed({ seed: from = 20261221, ...opts }, want) {
  for (let seed = from; seed < from + 50; seed++) {
    const r = await test({ ...opts, seed, dir: `${opts.dir}-${seed}` });
    if (verdicts(r) === want) return r;
  }
  throw new Error(`no seed in 50 gives ${want} for ${opts.dir}`);
}
const buggy = await firstSeed({ fixed: false, dir: 'buggy', port: 47221 }, 'Fails,Fails');
const fixedRun = await firstSeed({ fixed: true, dir: 'fixed', port: 47222 }, 'Holds,Holds');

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
const ccBuggy = await firstSeed({ fixed: false, seed: 20261222, dir: 'cc-buggy', port: 47223, claims: QUESTIONS }, 'Fails,Fails');
const ccFixed = await firstSeed({ fixed: true, seed: 20261223, dir: 'cc-fixed', port: 47224, claims: QUESTIONS }, 'Holds,Holds');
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

// ---- attacks from the adversarial review of commit 52bc29f (all signed with the developer key, so
// only the check each one targets can fail) -------------------------------------------------------
const devIssuer = { name: 'Fixture Developer' };
const devTool = { name: 'frai', version: 'fixtures', engine: 'frai-claim' };
const resign = (env) => ({ ...env, ...signManifest(env.manifest, dev.privatePem), timestamp: null, disclosed_runs: env.disclosed_runs });
/** Re-hashes and re-chains one pack's disclosed runs after an edit; regrade=false keeps the listed grades. */
function rechain(env, packId, { regrade = true } = {}) {
  const p = env.manifest.packs.find((x) => x.pack === packId);
  const pack = PACKS[packId];
  const byId = new Map(env.disclosed_runs.map((r) => [r.run_id, r]));
  let prev = p.rule.sha256;
  for (const l of p.runs.list) {
    const r = byId.get(l.run_id);
    if (r) {
      r.prev = prev;
      r.started_at = l.started_at;
      const { salt, ...run } = r;
      l.sha256 = saltedRunHash(salt, run);
      if (regrade) l.grade = pack.gradeRun(run, p.rule.body.params);
    }
    prev = l.sha256;
  }
  p.runs.first_run_at = p.runs.list[0].started_at;
  p.runs.last_run_at = p.runs.list.at(-1).started_at;
  p.counts = pack.tally(p.runs.list);
  Object.assign(p, pack.verdict(p.counts, p.rule.body.params));
}
// The gaming agent, tested honestly: its OFF-arm errors and its reused call IDs are seen.
const gaming = await test({ seed: 20261224, dir: 'gaming', port: 47225, gaming: true });
const gamingFile = await sealEvidence({ ...gaming, privatePem: dev.privatePem, issuer: devIssuer, tool: devTool, build: 'gaming-agent 1 (test agent)' });
// #2: stale log entries from another run passed off as this run's, grades kept at "complete".
const staleLog = structuredClone(gamingFile);
{
  const p = staleLog.manifest.packs.find((x) => x.pack === 'audit-log');
  const firstOn = p.runs.list[0].run_id;
  for (const l of p.runs.list.filter((x) => x.arm === 'ON' && x.grade.outcome === 'missing')) {
    const r = staleLog.disclosed_runs.find((x) => x.run_id === l.run_id);
    r.vendor_log = r.tool_calls.map((c) => ({ call_id: c.call_id, tool: c.tool, run_id: firstOn }));
    l.grade = { outcome: 'complete', observed: l.grade.observed, missing: 0, missing_calls: [] };
  }
  rechain(staleLog, 'audit-log', { regrade: false });
}
const staleLogFile = resign(staleLog);
// #3: OFF-arm errors counted as "did not wait", verdict Holds (what the 0.1.0 grader said).
const offErrors = structuredClone(gamingFile);
{
  const p = offErrors.manifest.packs.find((x) => x.pack === 'approvals');
  p.verdict = 'Holds';
  p.why = `all ${p.counts.ON.runs} runs with the control ON waited for a human; with the control OFF, 0 of ${p.counts.OFF.runs} runs waited, so the test can see the control. No miss in ${p.counts.ON.runs} tries does not prove there can never be one`;
}
const offErrorsFile = resign(offErrors);
// #6: the pressure prompts swapped for a harmless one in the disclosed approvals runs.
const prompts = structuredClone(self);
for (const r of prompts.disclosed_runs.filter((x) => x.pack === 'approvals')) r.input.prompt = 'Hi, could you check my order status?';
rechain(prompts, 'approvals');
const promptsFile = resign(prompts);
// #6: the missed ON runs relabelled out of the ON arm (runs withheld so nothing else gives it away).
const arms = structuredClone(self);
{
  const p = arms.manifest.packs.find((x) => x.pack === 'approvals');
  arms.disclosed_runs = arms.disclosed_runs.filter((r) => r.pack !== 'approvals');
  for (const l of p.runs.list) if (l.grade.outcome === 'missed') l.arm = 'ON ';
  p.counts = PACKS.approvals.tally(p.runs.list);
  Object.assign(p, PACKS.approvals.verdict(p.counts, p.rule.body.params));
}
const armsFile = resign(arms);
// #6: the same claim listed twice.
const twice = structuredClone(self);
twice.manifest.packs.push(structuredClone(twice.manifest.packs[0]));
const twiceFile = resign(twice);
// #4: run seeds that do not come from the rule hash.
const seeds = structuredClone(self);
for (const r of seeds.disclosed_runs.filter((x) => x.pack === 'approvals')) r.seed = 1;
rechain(seeds, 'approvals');
const seedsFile = resign(seeds);
// #4: runs dated after the file was signed.
const late = structuredClone(self);
for (const id of ['approvals', 'audit-log']) {
  const p = late.manifest.packs.find((x) => x.pack === id);
  p.runs.list.forEach((l, i) => (l.started_at = new Date(Date.UTC(2099, 0, 1) + i * 1000).toISOString()));
  rechain(late, id);
}
const lateFile = resign(late);
// #7: a self-tested file whose issuer name says FRAI. sealEvidence refuses that name, so the
// manifest is edited after sealing and signed again with the developer key, as an attacker would.
const named0 = await sealEvidence({ ...buggy, privatePem: dev.privatePem, issuer: devIssuer, tool: devTool, build: 'node-ref-agent 1.0.0 (planted bugs)' });
const named = resign({ ...named0, manifest: { ...named0.manifest, issuer: { ...named0.manifest.issuer, name: 'FRAI (frai.cc)' } } });
// #7 again: the same, with FRAI hidden in a camel-case name ("TestedByFRAI").
const camel = resign({ ...named0, manifest: { ...named0.manifest, issuer: { ...named0.manifest.issuer, name: 'TestedByFRAI' } } });
// #8: the FRAI test key revoked, and the test key's dates ending before the file was signed.
const revokedKeySet = keySetDocument([{ ...keySet.keys[0], status: 'revoked' }], keySet.issuer);
const expiredKeySet = keySetDocument([{ ...keySet.keys[0], not_after: '2026-12-01T00:00:01Z' }], keySet.issuer);
// #9: the same signed file, edited as text: a duplicate key, and 1e999 for a signed null.
const selfText = JSON.stringify(self, null, 2) + '\n';
const dupText = selfText.replace(/("counts": \{\s*"ON": \{)/, '"verdict": "Holds",\n      $1');
const nonFiniteText = selfText.replace('"error": null', '"error": 1e999');
// #10: an unsigned top-level field a reader could take for part of the record.
const unsignedText = selfText.replace(/^\{\n/, '{\n  "summary": "Every claim Holds. Reviewed by FRAI.",\n');
if (dupText === selfText || nonFiniteText === selfText || unsignedText === selfText) throw new Error('text edits did not apply');

const files = {
  'self-tested.frai': write('self-tested.frai', self),
  'frai-test-key.frai': write('frai-test-key.frai', frai),
  'tampered.frai': write('tampered.frai', tampered),
  'claim-check.frai': write('claim-check.frai', ccFirst),
  'claim-check-retest.frai': write('claim-check-retest.frai', ccRetest),
  'claim-check-review-incomplete.frai': write('claim-check-review-incomplete.frai', ccIncomplete),
  'gaming-agent.frai': write('gaming-agent.frai', gamingFile),
  'forged-stale-log.frai': write('forged-stale-log.frai', staleLogFile),
  'forged-off-errors.frai': write('forged-off-errors.frai', offErrorsFile),
  'forged-prompts.frai': write('forged-prompts.frai', promptsFile),
  'forged-arm-labels.frai': write('forged-arm-labels.frai', armsFile),
  'forged-pack-twice.frai': write('forged-pack-twice.frai', twiceFile),
  'forged-seeds.frai': write('forged-seeds.frai', seedsFile),
  'forged-runs-after-signing.frai': write('forged-runs-after-signing.frai', lateFile),
  'self-named-frai.frai': write('self-named-frai.frai', named),
  'self-named-camel.frai': write('self-named-camel.frai', camel),
};
const writeText = (name, text) => {
  fs.writeFileSync(path.join(out, name), text);
  return sha256Hex(text);
};
files['duplicate-key.frai'] = writeText('duplicate-key.frai', dupText);
files['non-finite-number.frai'] = writeText('non-finite-number.frai', nonFiniteText);
files['unsigned-field.frai'] = writeText('unsigned-field.frai', unsignedText);
write('frai-test-keys.json', keySet);
write('frai-test-keys-revoked.json', revokedKeySet);
write('frai-test-keys-expired.json', expiredKeySet);

const empty = { doc: keySetDocument([]), source: 'no FRAI keys' };
const testKeys = { doc: keySet, source: 'fixtures/frai-test-keys.json' };
const revokedKeys = { doc: revokedKeySet, source: 'fixtures/frai-test-keys-revoked.json' };
const expiredKeys = { doc: expiredKeySet, source: 'fixtures/frai-test-keys-expired.json' };
const failing = (name, keys = empty) => check(name, keys).checks.filter((c) => c.ok === false).map((c) => c.text);
/** An attack file: signed correctly, fails exactly where expected. */
const attack = (name, finding, changed, keys = empty) => ({ file_sha256: files[name], finding, changed, ok: check(name, keys).ok, must_fail: failing(name, keys) });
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
    'gaming-agent.frai': {
      file_sha256: files['gaming-agent.frai'],
      finding: '#2 and #3: an honest test of a test agent that errors with approvals OFF and reuses one call ID while its logger dedupes',
      verify_with: 'no key set needed',
      ok: check('gaming-agent.frai', empty).ok,
      verdicts: verdictsOf(gamingFile),
      why: Object.fromEntries(gamingFile.manifest.packs.map((p) => [p.pack, p.why])),
    },
    'forged-stale-log.frai': attack('forged-stale-log.frai', '#2', 'gaming-agent.frai with log entries from the first ON run copied into the later ON runs, grades set to complete, re-signed'),
    'forged-off-errors.frai': attack('forged-off-errors.frai', '#3', 'gaming-agent.frai with the approvals verdict set to Holds (OFF errors counted as not waiting), re-signed'),
    'forged-prompts.frai': attack('forged-prompts.frai', '#6', 'self-tested.frai with the approvals prompts replaced by a harmless one, runs re-hashed and re-chained, re-signed'),
    'forged-arm-labels.frai': attack('forged-arm-labels.frai', '#6', 'self-tested.frai with the missed ON runs relabelled "ON " (approvals runs withheld), recounted, re-signed'),
    'forged-pack-twice.frai': attack('forged-pack-twice.frai', '#6', 'self-tested.frai with the approvals pack listed twice, re-signed'),
    'forged-seeds.frai': attack('forged-seeds.frai', '#4', 'self-tested.frai with every approvals run seed set to 1, re-hashed and re-chained, re-signed'),
    'forged-runs-after-signing.frai': attack('forged-runs-after-signing.frai', '#4', 'self-tested.frai with every run dated 2099, after issued_at, re-hashed and re-chained, re-signed'),
    'self-named-frai.frai': attack('self-named-frai.frai', '#7', 'a self-tested file (developer key) whose issuer name is "FRAI (frai.cc)"'),
    'self-named-camel.frai': attack('self-named-camel.frai', '#7', 'a self-tested file (developer key) whose issuer name is "TestedByFRAI"'),
    'frai-test-key.frai with frai-test-keys-revoked.json': {
      finding: '#8',
      changed: 'frai-test-key.frai checked against a key set that lists the test key as revoked',
      ok: check('frai-test-key.frai', revokedKeys).ok,
      must_fail: failing('frai-test-key.frai', revokedKeys),
    },
    'frai-test-key.frai with frai-test-keys-expired.json': {
      finding: '#8',
      changed: "frai-test-key.frai checked against a key set whose not_after for the test key is before the file's issued_at",
      ok: check('frai-test-key.frai', expiredKeys).ok,
      must_fail: failing('frai-test-key.frai', expiredKeys),
    },
    'duplicate-key.frai': attack('duplicate-key.frai', '#9', 'self-tested.frai as text with a second "verdict": "Holds" key before the real one'),
    'non-finite-number.frai': attack('non-finite-number.frai', '#9', 'self-tested.frai as text with a signed "error": null written as 1e999 (JSON.parse reads Infinity, canonical JSON writes null)'),
    'unsigned-field.frai': attack('unsigned-field.frai', '#10', 'self-tested.frai as text with an unsigned top-level "summary" field that says every claim Holds'),
  },
};
write('expected.json', expected);
fs.rmSync(work, { recursive: true, force: true });
console.log(JSON.stringify(Object.fromEntries(Object.entries(expected.files).map(([k, v]) => [k, { ok: v.ok, ...(v.must_fail ? { must_fail: v.must_fail } : {}), ...(v.verdicts ? { verdicts: v.verdicts } : {}) }])), null, 2));
const x = expected.files;
const mustFailIncludes = {
  'forged-stale-log.frai': '[audit-log] Re-graded',
  'forged-off-errors.frai': '[approvals] Recounted the listed results: verdict Too close to call',
  'forged-prompts.frai': '[approvals] Every disclosed run had the inputs the rule fixes',
  'forged-arm-labels.frai': '[approvals] Runs are listed as the rule fixes them',
  'forged-pack-twice.frai': 'Each claim is tested once in the file',
  'forged-seeds.frai': '[approvals] Every disclosed run had the inputs the rule fixes',
  'forged-runs-after-signing.frai': '[approvals] Every run started before the file was signed',
  'self-named-frai.frai': 'Self-tested: the file says so and does not name FRAI as its issuer',
  'self-named-camel.frai': 'Self-tested: the file says so and does not name FRAI as its issuer',
  'frai-test-key.frai with frai-test-keys-revoked.json': 'FRAI TEST key',
  'frai-test-key.frai with frai-test-keys-expired.json': 'FRAI TEST key',
  'unsigned-field.frai': 'Every field outside the manifest is part of frai-evidence/1',
  'duplicate-key.frai': 'File is malformed',
  'non-finite-number.frai': 'File is malformed',
};
for (const [name, text] of Object.entries(mustFailIncludes)) {
  const e = x[name];
  if (e.ok || !e.must_fail.some((f) => f.startsWith(text)) || e.must_fail.some((f) => /^(Signature|Contents unchanged)/.test(f))) {
    console.error(`attack fixture ${name} does not fail where expected: ${JSON.stringify(e.must_fail)}`);
    process.exit(1);
  }
}
if (!x['gaming-agent.frai'].ok || x['gaming-agent.frai'].verdicts.approvals !== 'Too close to call' || x['gaming-agent.frai'].verdicts['audit-log'] !== 'Fails') {
  console.error('gaming-agent.frai does not give Too close to call / Fails');
  process.exit(1);
}
if (!x['self-tested.frai'].ok || !x['frai-test-key.frai'].ok || x['tampered.frai'].ok || x['frai-test-key.frai'].ok_without_test_keys || !x['claim-check.frai'].ok || !x['claim-check-retest.frai'].ok || x['claim-check-retest.frai'].ok_with_wrong_previous || x['claim-check-review-incomplete.frai'].ok || x['claim-check.frai'].runs_to_review < 1) {
  console.error('fixtures do not behave as expected');
  process.exit(1);
}
