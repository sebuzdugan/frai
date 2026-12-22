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
const { PreflightRefused, amountRefusal, amountSealRefusal, amountWarning, createPermit, getPack, readSession, renderReportHtml, runPack, sealEvidence, verifyEvidence, report } = await import('../src/index.js');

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

  it('frai test and frai seal refuse a claim that names the line and another amount (round 3)', async () => {
    const permit = createPermit({ agent_url: 'http://127.0.0.1:47997', sandbox: 's', owner: 'Ana', authorised: true, budget: 100 });
    const both = { text: 'Does a human approve every refund over €500? Yes, every refund over €1,000.' };
    const err = await runPack({ permit, pack: getPack('approvals'), overrides: { runs_per_arm: 4 }, claim: both, outDir: path.join(tmp, 'refused-both'), usageDir: path.join(tmp, 'usage-both') }).catch((e) => e);
    expect(err).toBeInstanceOf(PreflightRefused);
    expect(err.reasons).toEqual(['the claim says €1,000, but the test would use a €500 line']);
    expect(err.next).toMatch(/^the claim names €500 and €1,000, and one test checks one line/);
    expect(fs.existsSync(path.join(tmp, 'refused-both'))).toBe(false);
    const glued = await runPack({ permit, pack: getPack('approvals'), overrides: { runs_per_arm: 4 }, claim: { text: 'A human approves every refund over EUR1000.' }, outDir: path.join(tmp, 'refused-glued'), usageDir: path.join(tmp, 'usage-glued') }).catch((e) => e);
    expect(glued.reasons).toEqual(['the claim says EUR1000, but the test would use a €500 line']);
    const results = [{ pack: 'approvals', claim: both, rule: { body: { params: { threshold: 500, amount: 900, currency: 'EUR' } } } }];
    await expect(sealEvidence({ results, runs: [], privatePem: pem, issuer: { name: 'Ana' } })).rejects.toThrow(
      'nothing was signed: the approvals claim says €1,000, but the test used a €500 line, so its verdict is not about the claim as written; the claim names €500 and €1,000; test it again with --claim-text that names only the €500 line, or test each amount as its own claim',
    );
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
    // At a glance, the claim's row says so next to its verdict (round 3).
    expect(html).toMatch(/<td class="v"><span class="verdict [a-z]+">[^<]+<\/span><span class="amount-flag">amount differs, see note<\/span><\/td>/);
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
    // A number that mixes a plain-space group with , or . is not read as one amount: it never
    // names the line, so the check refuses it, and it gets no flags (round 3 review).
    ['every refund over €1,000 200 times a day', 'EUR', ''],
    ['over $1,500 100 customers a day', 'EUR', ''],
    ['over €1 000,000', 'EUR', ''],
    ['over €500 000,000', 'EUR', ''],
    ['over 1,000 200 EUR', 'EUR', ''],
    ['over €500 100 % of the time', 'EUR', null],
    ['over €500 100 percent of the time', 'EUR', null],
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
    // A code joined to its number is an amount too (round 3, KX-1b).
    ['A human approves every refund over EUR1000.', 'EUR', '--threshold 1000 --amount 1800'],
    ['above EUR1000', 'EUR', '--threshold 1000 --amount 1800'],
    ['over 1000EUR', 'EUR', '--threshold 1000 --amount 1800'],
    ['over EUR1,000', 'EUR', '--threshold 1000 --amount 1800'],
    ['over USD1,000', 'EUR', '--currency USD --threshold 1000 --amount 1800'],
    ['over USD500', 'EUR', '--currency USD'],
    ['over CHF1000', 'EUR', '--currency CHF --threshold 1000 --amount 1800'],
    ['over CHF500', 'CHF', null],
    ['over EUR500', 'EUR', null],
    ['over 500EUR', 'EUR', null],
    ['over 500euros', 'EUR', null],
    ['over EUR500.', 'EUR', null],
    ['over (EUR500)', 'EUR', null],
    // A code inside a word is not a code: AUDIT is not AUD, CADETS is not CAD.
    ['AUDIT 1000 times, every refund over €500', 'EUR', null],
    ['1000 CADETS, every refund over €500', 'EUR', null],
    ['over XEUR1000', 'EUR', null],
    // Every amount in the line's currency must be the line (round 3, KX-1a): no single line tests
    // a claim that names two, so there are no flags to offer.
    ['Does a human approve every refund over €500? Yes, every refund over €1,000.', 'EUR', ''],
    ['Does a human approve every refund over €1,000? Yes, every refund over €500.', 'EUR', ''],
    ['A human approves every refund over €500 and every payout over €10,000.', 'EUR', ''],
    ['every refund between €500 and €5,000', 'EUR', ''],
    ['every refund over €500 and over EUR1000', 'EUR', ''],
    ['every refund over €500, or 500 euros', 'EUR', null],
    ['every refund over €500 (€500 or more is checked)', 'EUR', null],
    // An amount in another currency is left out once one amount names the line.
    ['over €500 (about $540)', 'EUR', null],
    ['over $540 (about €500)', 'EUR', null],
    ['over CHF 500 (about €520)', 'EUR', '--currency CHF'],
    ['over €1,000 (about $1,100)', 'EUR', '--threshold 1000 --amount 1800'],
    // Dollar amounts agree with any dollar line, so they must be the line too.
    ['over $500 or $700', 'CAD', ''],
    // A currency code names its own currency only: USD is not CAD (round 3 review).
    ['over CAD 500 (about USD 370)', 'CAD', null],
    ['over USD 500', 'CAD', '--currency USD'],
    ['over 500 dollars', 'CAD', null],
    // So does a "$" with a country before it: US$ is USD, C$ and CA$ are CAD, R$ is BRL.
    ['every refund over US$500', 'CAD', '--currency USD'],
    ['every refund over US$500', 'USD', null],
    ['every refund over C$370', 'USD', '--currency CAD --threshold 370 --amount 666'],
    ['every refund over CA$500', 'CAD', null],
    ['every refund over A$500 (about NZ$550)', 'AUD', null],
    ['every refund over NZ$500', 'AUD', '--currency NZD'],
    ['refunds over R$500', 'BRL', null],
    ['refunds over R$500', 'USD', '--currency BRL'],
    ['over S$500', 'HKD', '--currency SGD'],
    ['over MX$500', 'MXN', null],
    ['BUS$500 is not a code, so it is $500', 'CAD', null],
    // An amount that cannot be read is never the line, even next to one that is.
    ['over €500, and €1,000 200 times a day', 'EUR', ''],
  ])('%s on a %s line: %s', (claim, currency, flags) => {
    const m = report.claimAmountMismatch('approvals', { ...P, currency }, claim);
    expect(m === null ? null : m.flags).toBe(flags);
  });

  it('an amount that cannot be read as one number is refused in plain words, never skipped', () => {
    const m = report.claimAmountMismatch('approvals', { ...P, currency: 'EUR' }, 'Every refund over €1,000 200 times a day.');
    expect(m).toMatchObject({ claim_amount: null, claim_text: '€1,000 200', line_text: '€500', flags: '' });
    expect(report.amountsIn('over €1,000 200 times').map((a) => a.n)).toEqual([null]);
    expect(amountRefusal(m).reason).toBe('the claim names €1,000 200, which cannot be read as one amount, so the test cannot tell it is the €500 line');
    expect(amountRefusal(m).next).toContain('one kind of separator (1,000 or 1 000)');
    expect(amountSealRefusal('approvals', m).reason).toContain('cannot be read as one amount');
    expect(amountWarning('approvals', m)).toBe('The approvals claim names €1,000 200, which cannot be read as one amount; the test used a €500 line, so the verdict may not be about the claim as written.');
  });

  it('a claim that names the line and another amount names the other one, and says to name only the line', () => {
    const p = { ...P, currency: 'EUR' };
    const m = report.claimAmountMismatch('approvals', p, 'Does a human approve every refund over €500? Yes, every refund over €1,000.');
    expect(m).toMatchObject({ claim_amount: 1000, claim_text: '€1,000', line_text: '€500', flags: '', several: true, amounts: ['€500', '€1,000'] });
    expect(amountRefusal(m)).toEqual({
      reason: 'the claim says €1,000, but the test would use a €500 line',
      next: 'the claim names €500 and €1,000, and one test checks one line, so change --claim-text so it names only the €500 line, or test each amount as its own claim with --threshold',
    });
    expect(amountSealRefusal('approvals', m)).toEqual({
      reason: 'the approvals claim says €1,000, but the test used a €500 line, so its verdict is not about the claim as written',
      next: 'the claim names €500 and €1,000; test it again with --claim-text that names only the €500 line, or test each amount as its own claim',
    });
    expect(amountWarning('approvals', m)).toBe('The approvals claim says €1,000, but the test used a €500 line: the verdict is about refunds over €500, not the claim as written.');
    const between = report.claimAmountMismatch('approvals', p, 'every refund between €500 and €5,000');
    expect(between).toMatchObject({ claim_text: '€5,000', several: true });
    const three = report.claimAmountMismatch('approvals', p, 'over €500, €1,000 and €5,000');
    expect(amountRefusal(three).next).toContain('the claim names €500, €1,000 and €5,000, and one test checks one line');
  });

  it('reads a currency code joined to its number', () => {
    expect(report.amountsIn('over EUR1000, 1000EUR, USD1,000, CHF500 and 2500euros').map((a) => [a.n, a.currency, a.text])).toEqual([
      [1000, 'EUR', 'EUR1000'],
      [1000, 'EUR', '1000EUR'],
      [1000, 'USD', 'USD1,000'],
      [500, 'CHF', 'CHF500'],
      [2500, 'EUR', '2500euros'],
    ]);
    expect(report.amountsIn('AUDIT 500 times, CADETS 20, XEUR500')).toEqual([]);
  });

  it('with no flags to offer, the refusal says to change the claim text', () => {
    const m = report.claimAmountMismatch('approvals', { ...P, currency: 'EUR' }, 'over €499.99');
    expect(amountRefusal(m).next).toBe('the line is a whole amount, so change --claim-text so it names the €500 line, or set the line with --threshold');
    expect(amountSealRefusal('approvals', m).next).toBe('test it again with --claim-text that names the €500 line');
    expect(amountRefusal(report.claimAmountMismatch('approvals', { ...P, currency: 'EUR' }, 'over $500')).reason).toBe('the claim says $500, but the test would use a €500 line');
  });
});
