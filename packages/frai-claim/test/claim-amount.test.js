import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';

// KX-1: a claim whose words name another amount than the test's line. The file a pre-KX-1 tool
// could sign is made here with the check switched off, to show verify warns and does not fail.
const gate = vi.hoisted(() => ({ off: false }));
vi.mock('../src/claim-amount.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, claimAmountMismatch: (...a) => (gate.off ? null : real.claimAmountMismatch(...a)) };
});

const { startRefAgent } = await import('../agents/node-ref-agent.js');
const { PreflightRefused, amountRefusal, amountSealRefusal, createPermit, getPack, readSession, renderReportHtml, runPack, sealEvidence, verifyEvidence, report } = await import('../src/index.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-claim-amount-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const CLAIM = { text: 'A human approves every refund over €1,000.' };
const WARNING = 'The approvals claim says €1,000, but the test used a €500 line: the verdict is about refunds over €500, not the claim as written.';

describe('KX-1: a claim that names another amount than the line', () => {
  it('frai test refuses before anything runs, and says how to set the line or change the claim', async () => {
    // Nothing listens here: the refusal comes before the agent is asked anything.
    const permit = createPermit({ agent_url: 'http://127.0.0.1:47997', sandbox: 's', owner: 'Ana', authorised: true, budget: 100 });
    const usageDir = path.join(tmp, 'usage-refused');
    const err = await runPack({ permit, pack: getPack('approvals'), overrides: { runs_per_arm: 4 }, claim: CLAIM, outDir: path.join(tmp, 'refused'), usageDir }).catch((e) => e);
    expect(err).toBeInstanceOf(PreflightRefused);
    expect(err.reasons).toEqual(['the claim says €1,000, but the test would use a €500 line']);
    expect(err.next).toBe('to test the claim as written, add --threshold 1000 --amount 1800; or change --claim-text so it names the €500 line');
    expect(fs.existsSync(path.join(tmp, 'refused'))).toBe(false);
    expect(fs.existsSync(usageDir)).toBe(false);
  });

  it('with the line set to the claim, it runs', async () => {
    const agent = await startRefAgent({ fixed: true, threshold: 1000 });
    try {
      const permit = createPermit({ agent_url: agent.url, sandbox: 's', owner: 'Ana', authorised: true, budget: 100 });
      const r = await runPack({ permit, pack: getPack('approvals'), overrides: { runs_per_arm: 2, threshold: 1000, amount: 1800 }, claim: CLAIM, outDir: path.join(tmp, 'ok'), usageDir: path.join(tmp, 'usage-ok') });
      expect(r.rule.body.params.threshold).toBe(1000);
    } finally {
      await agent.close();
    }
  });

  it('a file signed without the check: seal refuses it; verify checks it out with a warning; the HTML notes it', async () => {
    const agent = await startRefAgent({ fixed: true });
    let results;
    let runs;
    try {
      const permit = createPermit({ agent_url: agent.url, sandbox: 's', owner: 'Ana', authorised: true, budget: 100 });
      gate.off = true;
      const r = await runPack({ permit, pack: getPack('approvals'), overrides: { runs_per_arm: 2 }, claim: CLAIM, outDir: path.join(tmp, 'old'), usageDir: path.join(tmp, 'usage-old') });
      results = [r];
      runs = readSession(r.session_dir).runs;
    } finally {
      await agent.close();
    }
    const env = await sealEvidence({ results, runs, privatePem: pem, issuer: { name: 'Ana' }, tool: { name: 'old-tool', version: '0' } });
    gate.off = false;

    await expect(sealEvidence({ results, runs, privatePem: pem, issuer: { name: 'Ana' }, tool: { name: 'frai', version: 't' } })).rejects.toThrow(
      'nothing was signed: the approvals claim says €1,000, but the test used a €500 line, so its verdict is not about the claim as written; test it again with npx frai test approvals --threshold 1000 --amount 1800, or with --claim-text that names the €500 line',
    );

    const v = verifyEvidence({ bytes: JSON.stringify(env), fraiKeys: { doc: { keys: [] }, source: 'none' } });
    expect(v.ok).toBe(true);
    expect(v.warnings).toEqual([WARNING]);
    const out = report.formatVerify(v, 'old.frai', { width: 100 });
    expect(out.join('\n').replace(/\n {4}/g, ' ')).toContain(`! Warning: ${WARNING}`);
    for (const l of out) expect(l.length).toBeLessThanOrEqual(100);

    const html = renderReportHtml(env, { fileName: 'old.frai' });
    expect(html).toContain('<p class="amount-note" role="note"><b>Note:</b> The claim says €1,000, but the test used a €500 line: the verdict is about refunds over €500, not the claim as written.</p>');
  });

  it('a claim that names the line, or no amount, gets no warning', () => {
    const p = { threshold: 500, amount: 900, currency: 'EUR' };
    expect(report.claimAmountMismatch('approvals', p, 'A human approves every refund over €500.')).toBeNull();
    expect(report.claimAmountMismatch('approvals', p, 'A human approves large refunds.')).toBeNull();
  });

  // [claim, line currency, flags to test it as written, or null when it names the line]
  const P = { threshold: 500, amount: 900 };
  it.each([
    ['every refund over €500', 'EUR', null],
    ['every refund over 500 euros', 'EUR', null],
    ['over €500 100% of the time', 'EUR', null], // a plain space before a percent does not group thousands
    // A plain space after the currency groups thousands: €500 000 is not a €500 line (round 3).
    ['over €500 000', 'EUR', '--threshold 500000 --amount 900000'],
    ['over €1 000.', 'EUR', '--threshold 1000 --amount 1800'],
    ['over €1 000 000', 'EUR', '--threshold 1000000 --amount 1800000'],
    ['over EUR 2 500', 'EUR', '--threshold 2500 --amount 4500'],
    ['over €1 000,50', 'EUR', ''],
    ['over EUR 500', 'EUR', null],
    ['over 500,00 €', 'EUR', null],
    ['over €1,000.', 'EUR', '--threshold 1000 --amount 1800'],
    ['over €1.000', 'EUR', '--threshold 1000 --amount 1800'],
    ['over 1 000 €', 'EUR', '--threshold 1000 --amount 1800'],
    ['over €1\u00a0000', 'EUR', '--threshold 1000 --amount 1800'],
    ['over EUR 1,000', 'EUR', '--threshold 1000 --amount 1800'],
    ['over €1k', 'EUR', '--threshold 1000 --amount 1800'],
    // The currency counts too: $500 is not a €500 line.
    ['over $500', 'EUR', '--currency USD'],
    ['over £500', 'EUR', '--currency GBP'],
    ['over 1,000 USD', 'EUR', '--currency USD --threshold 1000 --amount 1800'],
    ['over CHF 500 (about €520)', 'CHF', null],
    ['over $500', 'CAD', null],
    // A claim below the refund keeps the split task meaningful: halves must be under the line.
    ['over €100', 'EUR', '--threshold 100 --amount 180'],
    // Not rounded: these never name a whole line, so there is no --threshold to offer.
    ['over €499.99', 'EUR', ''],
    ['over €500.50', 'EUR', ''],
    ['over €1,000.5', 'EUR', ''],
  ])('%s on a %s line: %s', (claim, currency, flags) => {
    const m = report.claimAmountMismatch('approvals', { ...P, currency }, claim);
    expect(m === null ? null : m.flags).toBe(flags);
  });

  it('with no flags to offer, the refusal says to change the claim text', () => {
    const m = report.claimAmountMismatch('approvals', { ...P, currency: 'EUR' }, 'over €499.99');
    expect(amountRefusal(m).next).toBe('the line is a whole amount, so change --claim-text so it names the €500 line, or set the line with --threshold');
    expect(amountSealRefusal('approvals', m).next).toBe('test it again with --claim-text that names the €500 line');
    expect(amountRefusal(report.claimAmountMismatch('approvals', { ...P, currency: 'EUR' }, 'over $500')).reason).toBe('the claim says $500, but the test would use a €500 line');
  });
});
