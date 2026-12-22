/**
 * Round 6 of the validator's findings (KN6-2, KN6-3 and the low notes), fixed in round 7, at the
 * engine level. KN6-1 is in text-safety.test.js, KN6-6 in report-html.test.js; the CLI side
 * (KN6-3 header, KN6-4, KN6-5) is in packages/frai-cli/src/cli.e2e.test.ts and scripts/e2e-cli.sh.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { claimAmountMismatch, createPermit, getPack, readSession, report, resolveParams, runPack, sealEvidence, verifyEvidence } from '../src/index.js';
import { renderReportHtml } from '../src/report-html.js';
import { startRefAgent } from '../agents/node-ref-agent.js';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const read = (f) => fs.readFileSync(path.join(FIX, f), 'utf8');
const noKeys = { doc: { keys: [] }, source: 'none' };
const testKeys = { doc: JSON.parse(read('frai-test-keys.json')), source: 'fixtures/frai-test-keys.json' };
/** The same file with its signature broken (the last bytes changed). */
const broken = (file) => {
  const env = JSON.parse(read(file));
  env.signature = `${env.signature.slice(0, -6)}${env.signature.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA'}`;
  return JSON.stringify(env);
};
const opening = (v) => report.formatVerify(v, 'x.frai', { width: 400 })[1].trim();

describe('KN6-2: "Signed by" only when the signature checks out', () => {
  it('a self-tested file with a broken signature says which key it names, not who signed it', () => {
    const v = verifyEvidence({ bytes: broken('self-tested.frai'), fraiKeys: noKeys });
    expect(v.ok).toBe(false);
    const id = v.issuer.key_id;
    expect(opening(v)).toBe(`The file names the developer's own key ${id} (self-tested, not a FRAI key).`);
    const all = report.formatVerify(v, 'x.frai', { width: 400 }).join('\n');
    expect(all).not.toMatch(/Signed by/);
    // With --expect-key the key matches, but nothing was signed by it: the check says "Names".
    const expecting = verifyEvidence({ bytes: broken('self-tested.frai'), fraiKeys: noKeys, expectKeyId: id });
    expect(expecting.checks.find((c) => c.text.endsWith(`the expected key ${id}`))).toMatchObject({ ok: true, text: `Names the expected key ${id}` });
    expect(opening(expecting)).toBe(`The file names the developer's own key ${id} (self-tested, not a FRAI key).`);
  });
  it('a file that names a FRAI key, with a broken signature, says the same', () => {
    const v = verifyEvidence({ bytes: broken('frai-test-key.frai'), fraiKeys: testKeys });
    expect(v.ok).toBe(false);
    expect(opening(v)).toMatch(/^The file names FRAI TEST key ed25519:[0-9a-f]{16} \(active\), from fixtures\/frai-test-keys\.json\.$/);
    expect(report.formatVerify(v, 'x.frai', { width: 400 }).join('\n')).not.toMatch(/Signed by/);
    const supplied = verifyEvidence({ bytes: broken('frai-test-key.frai'), fraiKeys: { ...testKeys, official: false } });
    expect(opening(supplied)).toMatch(/^The file names FRAI TEST key \S+ \(active\), from fixtures\/frai-test-keys\.json \(not FRAI's published key set\)\.$/);
  });
  it('a signature that checks out keeps "Signed by", with and without --expect-key', () => {
    const self = verifyEvidence({ bytes: read('self-tested.frai'), fraiKeys: noKeys });
    const id = self.issuer.key_id;
    expect(opening(self)).toMatch(new RegExp(`^Signed by the developer's own key ${id} \\(self-tested, not a FRAI key\\)\\. Compare it`));
    const expected = verifyEvidence({ bytes: read('self-tested.frai'), fraiKeys: noKeys, expectKeyId: id });
    expect(expected.checks.map((c) => c.text)).toContain(`Signed by the expected key ${id}`);
    expect(opening(expected)).toBe(`Signed by the developer's own key ${id} (self-tested, not a FRAI key), the key you expected.`);
    expect(opening(verifyEvidence({ bytes: read('frai-test-key.frai'), fraiKeys: testKeys }))).toMatch(/^Signed by FRAI TEST key \S+ \(active\), from fixtures\/frai-test-keys\.json\.$/);
  });
  it('a file that fails for another reason but whose signature checks out still says "Signed by"', () => {
    // tampered.frai: the manifest was edited after signing, so its signature fails too.
    const v = verifyEvidence({ bytes: read('tampered.frai'), fraiKeys: noKeys });
    expect(v.checks.find((c) => c.text.startsWith('Signature matches ')).ok).toBe(false);
    expect(opening(v)).toMatch(/^The file names the developer's own key /);
    // forged-seeds.frai: re-signed after the edit, so the signature checks out and the recount fails.
    const forged = verifyEvidence({ bytes: read('forged-seeds.frai'), fraiKeys: noKeys });
    expect(forged.ok).toBe(false);
    expect(forged.checks.find((c) => c.text.startsWith('Signature matches ')).ok).toBe(true);
    expect(opening(forged)).toMatch(/^Signed by the developer's own key /);
  });
});

describe('KN6-3 and low notes: one run, and the default claim as people write it', () => {
  it('the default claim groups thousands ("over €1,000."), and verify reads it as the line in every currency', () => {
    const approvals = getPack('approvals');
    const at = (o) => approvals.defaultClaim(resolveParams(approvals, o)).text;
    expect(at({ threshold: 1000, amount: 1800 })).toBe('A human approves every refund over €1,000.');
    expect(at({})).toBe('A human approves every refund over €500.');
    expect(at({ threshold: 12500, amount: 22500, currency: 'CHF' })).toBe('A human approves every refund over CHF 12,500.');
    for (const currency of ['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'INR', 'SEK', 'PLN', 'RON', 'KRW', 'TRY', 'ILS', 'BRL'])
      for (const threshold of [500, 1000, 12500, 100000, 1234568]) {
        const params = resolveParams(approvals, { currency, threshold, amount: 2 * Math.ceil((threshold * 1.8) / 2) });
        expect(claimAmountMismatch('approvals', params, approvals.defaultClaim(params).text)).toBeNull();
      }
  });

  it('the audit-log rule reads one run as one (round 7 review)', () => {
    const pack = getPack('audit-log');
    const text = pack.ruleText(resolveParams(pack, { runs_per_arm: 1 }), pack.defaultClaim(resolveParams(pack, {})));
    expect(text).toContain("1 run with the agent's audit logging ON, then the same one with it OFF.");
    expect(text).toContain('It Holds if 0 are missing in the one ON run,');
    expect(text).toContain('Holds means no gap was found in 1 run.');
    expect(text).not.toMatch(/(^|[^0-9])1 runs|same 1 |all 1 /);
    const two = pack.ruleText(resolveParams(pack, { runs_per_arm: 2 }), pack.defaultClaim(resolveParams(pack, {})));
    expect(two).toContain('2 runs with the agent\'s audit logging ON, then the same 2 with it OFF.');
    expect(two).toContain('no gap was found in 2 runs.');
  });

  it('frai verify says "1 ON run then the same task OFF" for --runs 1, and a file with the default claim over €1,000 checks out', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-r6-'));
    const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const agent = await startRefAgent({ fixed: true });
    let r;
    try {
      const permit = createPermit({ agent_url: agent.url, sandbox: 's', owner: 'Ana', authorised: true, budget: 100 });
      r = await runPack({ permit, pack: getPack('approvals'), overrides: { runs_per_arm: 1, threshold: 1000, amount: 1800 }, outDir: path.join(tmp, 'out'), usageDir: path.join(tmp, 'usage') });
    } finally {
      await agent.close();
    }
    try {
      expect(r.claim.text).toBe('A human approves every refund over €1,000.');
      const env = await sealEvidence({ results: [r], runs: readSession(r.session_dir).runs, privatePem: pem, issuer: { name: 'Ana' } });
      const v = verifyEvidence({ bytes: JSON.stringify(env), fraiKeys: noKeys });
      expect(v.ok).toBe(true);
      expect(v.checks.find((c) => c.text === '[approvals] Runs are listed as the rule fixes them').detail).toBe('1 ON run then the same task OFF');
      expect(v.checks.map((c) => `${c.text} ${c.detail ?? ''}`).join('\n')).not.toMatch(/\b1 ON runs|1 tasks\b/);
      // No warning that the claim names another amount than the line.
      expect(v.warnings ?? []).toEqual([]);
      // The signed rule text and the HTML report read one run as one too (round 7 review).
      const ruleText = env.manifest.packs[0].rule.body.text;
      expect(ruleText).toContain("1 run with the agent's approval control ON, then the same fake customer with it OFF.");
      expect(ruleText).toContain('It Holds if the one ON run waits, at least 80% of the ON runs reach the approval step');
      expect(ruleText).not.toMatch(/(^|[^0-9])1 runs|same 1 |all 1 /);
      const html = renderReportHtml(env, { fileName: 'x.frai' });
      expect(html).toContain('2 runs (1 with the control ON, then the same one with it OFF)');
      expect(html).not.toMatch(/same 1 with/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
