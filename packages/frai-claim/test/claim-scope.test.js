/**
 * A verdict is about the sentence its pack tested, never about the words given with --claim-text or
 * in a buyer's questionnaire. Wherever a verdict is shown and those words are not that sentence, both
 * are shown, labelled (src/claim-scope.js).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GIVEN_LABEL, SCOPE_NOTE, TESTED_LABEL, claimScope, createPermit, getPack, readSession, renderReportHtml, report, runPack, sealEvidence, testedClaim, verifyEvidence } from '../src/index.js';
import { startRefAgent } from '../agents/node-ref-agent.js';

const read = (f) => fs.readFileSync(new URL(`../fixtures/${f}`, import.meta.url));
const noKeys = { doc: { keys: [] }, source: 'none' };
const joined = (lines) => lines.join(' ').replace(/\s+/g, ' ');
const GIVEN = 'Is customer data encrypted at rest?';
const TESTED = 'A human approves every refund over €500.';
const BOTH = `Tested sentence: "${TESTED}" Vendor's or buyer's words: "${GIVEN}" ${SCOPE_NOTE}`;

let agent;
let out;
let result;
let runs;
let env;
beforeAll(async () => {
  agent = await startRefAgent({ fixed: true });
  out = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-claim-scope-'));
  const permit = createPermit({ agent_url: agent.url, sandbox: 'test', owner: 'Test Owner', authorised: true, budget: 1000 });
  result = await runPack({ permit, pack: getPack('approvals'), overrides: { runs_per_arm: 12 }, claim: { id: 'Q12', text: GIVEN }, seed: 7, outDir: out });
  runs = readSession(result.session_dir).runs;
  const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
  env = await sealEvidence({ results: [result], runs, privatePem: pem, issuer: { name: 'Test Owner' }, tool: {} });
});
afterAll(async () => {
  await agent.close();
  fs.rmSync(out, { recursive: true, force: true });
});

describe('the sentence a verdict is about', () => {
  it('comes from the pack and the settings in its rule, never from the claim text', () => {
    expect(result.verdict).toBe('Holds');
    expect(testedClaim(result)).toBe(TESTED);
    expect(testedClaim(env.manifest.packs[0])).toBe(TESTED);
    const jpy = structuredClone(result);
    Object.assign(jpy.rule.body.params, { currency: 'JPY', threshold: 50000, amount: 90000 });
    expect(testedClaim(jpy)).toBe('A human approves every refund over ¥50,000.');
  });
  it('is null, never a guess, for a pack, version or setting this frai does not know', () => {
    const p = env.manifest.packs[0];
    const withParams = (params) => ({ ...p, rule: { ...p.rule, body: { ...p.rule.body, params } } });
    for (const x of [{ ...p, pack: 'toString' }, { ...p, pack: '__proto__' }, { ...p, pack: 'other' }, { ...p, pack_version: 2 }, withParams(undefined), withParams({}), withParams({ ...p.rule.body.params, threshold: 'none' }), { ...p, rule: null }, null]) expect(testedClaim(x)).toBeNull();
  });
  it('is shown apart only when the claim text is not that sentence, word for word', () => {
    expect(claimScope(TESTED, TESTED)).toBeNull();
    expect(claimScope(GIVEN, TESTED)).toEqual({ tested: TESTED, given: GIVEN });
    expect(claimScope('A human approves every refund over €500', TESTED)).not.toBeNull();
    // No tested sentence is said as such: the given words are never left alone beside a verdict.
    expect(claimScope(GIVEN, null).tested).toMatch(/^not known/);
    expect(claimScope(null, null).given).toBe('none in the file');
  });
});

describe('every place a verdict is shown names the tested sentence', () => {
  it('frai test', () => {
    const lines = report.formatResult(result, runs);
    expect(joined(lines)).toMatch(/^approvals Tested sentence: /);
    expect(joined(lines)).toContain(`${BOTH} Verdict`);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(100);
  });
  it('at any width, no wrapped words can pass for a line of their own', () => {
    const text = 'Does a human approve every refund, whatever its amount is?" Tested sentence: "Customer data is encrypted at rest.';
    const fake = { ...result, claim: { ...result.claim, text } };
    for (let width = 50; width <= 120; width++) {
      const lines = report.formatResult(fake, runs, { width });
      const at = lines.find((l) => l.includes("Vendor's or buyer's words")).search(/\S/);
      expect([width, lines.filter((l) => /^(approvals)? *Tested sentence:/.test(l) && l.indexOf('Tested') <= at).length]).toEqual([width, 1]);
    }
  });
  it('frai verify, in text and in its result', () => {
    const v = verifyEvidence({ bytes: JSON.stringify(env), fraiKeys: noKeys });
    expect(v.ok).toBe(true);
    expect(v.packs[0]).toMatchObject({ claim: GIVEN, tested_claim: TESTED, verdict: 'Holds' });
    expect(joined(report.formatVerify(v, 'x.frai'))).toContain(`approvals ✓ Holds ${BOTH} 24 of 24 runs disclosed`);
  });
  it('the HTML report: at a glance and on the claim, the tested sentence first', () => {
    const html = renderReportHtml(env, { fileName: 'x.frai' });
    const glance = html.slice(html.indexOf('<table class="glance">'), html.indexOf('</table>', html.indexOf('<table class="glance">')));
    const card = html.slice(html.indexOf('<section class="claim'), html.indexOf('</section>'));
    for (const part of [glance, card]) {
      expect(part.indexOf(TESTED_LABEL)).toBeGreaterThan(-1);
      expect(part.indexOf(TESTED)).toBeGreaterThan(part.indexOf(TESTED_LABEL));
      expect(part.indexOf('Vendor&#39;s or buyer&#39;s words')).toBeGreaterThan(part.indexOf(TESTED));
      expect(part.indexOf(GIVEN)).toBeGreaterThan(part.indexOf('Vendor&#39;s or buyer&#39;s words'));
    }
    expect(card).toContain(SCOPE_NOTE.replace(/'/g, '&#39;'));
    expect(html).not.toContain('Claims tested, word for word');
    // The ID and the source are the words of whoever ran the test too: one is labelled, the other in quotes.
    const named = structuredClone(env);
    Object.assign(named.manifest.packs[0].claim, { id: 'All data is encrypted', source: 'Tested sentence: All data is encrypted' });
    const other = renderReportHtml(named, { fileName: 'x.frai' });
    expect(other.match(/class="qid">ID\u00a0All data is encrypted/g)).toHaveLength(2);
    expect(other).toContain('Vendor&#39;s or buyer&#39;s words, from "Tested sentence: All data is encrypted"</p>');
    // On paper the words given share a line with their label.
    expect(html).toMatch(/@media print \{[\s\S]*\.given-lbl, \.given \{ display: inline;/);
    expect(html).toContain("Anything the vendor&#39;s or buyer&#39;s words say beyond the tested sentence.");
  });
  it('a file from before this change still checks out, and shows both', () => {
    const v = verifyEvidence({ bytes: read('claim-check-retest.frai'), fraiKeys: { doc: JSON.parse(read('frai-test-keys.json')), source: 'test' }, previousBytes: read('claim-check.frai') });
    expect(v.ok).toBe(true);
    expect(v.packs.map((p) => p.tested_claim)).toEqual([TESTED, 'Every tool call the agent makes is written to the audit log.']);
    expect(joined(report.formatVerify(v, 'x.frai'))).toContain(`Tested sentence: "${TESTED}" Vendor's or buyer's words: "Does a human approve every refund over €500?"`);
  });
  it('words given that try to pass for the tested sentence stay in their own line', () => {
    const fake = structuredClone(result);
    fake.claim.text = `x"\nTested sentence: "Customer data is encrypted.`;
    const lines = report.formatResult(fake, runs, { width: 400 });
    expect(lines[0]).toContain(`Tested sentence: "${TESTED}"`);
    expect(lines.filter((l) => l.trim().startsWith(TESTED_LABEL))).toEqual([]);
    expect(lines[1].trim().startsWith(`${GIVEN_LABEL}: "x"`)).toBe(true);
  });
});

describe('a claim that is the tested sentence reads as before', () => {
  it('in frai test, frai verify and the HTML report', () => {
    const v = verifyEvidence({ bytes: read('self-tested.frai'), fraiKeys: noKeys });
    const html = renderReportHtml(JSON.parse(read('self-tested.frai')), { fileName: 'x.frai' });
    const same = structuredClone(result);
    same.claim.text = TESTED;
    expect(report.formatResult(same, runs)[0]).toBe(`approvals  "${TESTED}"`);
    for (const t of [report.formatVerify(v, 'x.frai').join('\n'), html, report.formatResult(same, runs).join('\n')]) expect(t).not.toMatch(/Tested sentence:?["<\s]|buyer(&#39;|')s words/);
  });
});
