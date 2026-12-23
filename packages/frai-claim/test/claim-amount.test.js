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
const { KNOWN_CURRENCIES, PreflightRefused, amountRefusal, amountSealRefusal, amountWarning, createPermit, getPack, readSession, renderReportHtml, resolveParams, runPack, sealEvidence, verifyEvidence, report } = await import('../src/index.js');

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
      'nothing was signed: the approvals claim says €1,000, but the test used a €500 line, so its verdict is not about the claim as written; test it again with --claim-text that names the €500 line, or with: npx frai test approvals --threshold 1000 --amount 1800',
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
    // A small amber pill next to the verdict pill, in At a glance and on the card (round 4).
    expect(html).toMatch(/<td class="v"><span class="pills"><span class="verdict [a-z]+">[^<]+<\/span><span class="flag amount">amount differs, see note<\/span><\/span><\/td>/);
    expect(html.match(/<span class="flag amount">/g)).toHaveLength(2);
    expect(html).toContain('--flag-bg:#fbefd6; --flag-ink:#6b3d00;');
    expect(html).toContain('--flag-bg:#3a2a10; --flag-ink:#f5cf8a;');

    // KN-4: with the rule's currency gone (the file then fails its checks), no warning says "undefined" or "null".
    for (const currency of [undefined, null, '']) {
      const bad = structuredClone(env);
      bad.manifest.packs[0].rule.body.params.currency = currency;
      const w = verifyEvidence({ bytes: JSON.stringify(bad), fraiKeys: { doc: { keys: [] }, source: 'none' } });
      expect(w.ok).toBe(false);
      expect(w.warnings.join(' ')).not.toMatch(/undefined|null/);
      expect(w.warnings.some((x) => x.includes('test used a'))).toBe(false);
    }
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
    // The quoted example stays on one line on a narrow screen (round 4).
    const lines = report.messageLines('Next: ', amountRefusal(m).next, 40);
    expect(lines.some((l) => l.includes('"€500, 200 times a day"'))).toBe(true);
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

describe('KN4-4: more ways to write money, and Next lines frai test accepts', () => {
  const line = (currency, threshold = 500) => ({ threshold, amount: threshold < 500 ? 900 : Math.round(threshold * 1.8), currency });
  // [claim, line currency, line, flags to test it as written, or null when it names the line]
  it.each([
    // Swiss grouping, with a straight or a typographic apostrophe
    ["over CHF 1'000", 'CHF', 1000, null],
    ['over CHF 1’000', 'CHF', 1000, null],
    ["over 1'000 CHF", 'CHF', 1000, null],
    ["over CHF 500'000", 'CHF', 500, '--threshold 500000 --amount 900000'],
    ["over CHF 1'000.50", 'CHF', 1000, ''],
    ["over CHF 1'000", 'CHF', 500, '--threshold 1000 --amount 1800'],
    // ₹, ¥, zł, kr and Fr. name their currency
    ['over ₹1,000', 'INR', 500, '--threshold 1000 --amount 1800'],
    ['over ₹500', 'INR', 500, null],
    ['over ¥50,000', 'JPY', 500, '--threshold 50000 --amount 90000'],
    ['over ¥500', 'JPY', 500, null],
    ['over 1000 zł', 'PLN', 500, '--threshold 1000 --amount 1800'],
    ['over 500 zł', 'PLN', 500, null],
    ['over Fr. 1000', 'CHF', 500, '--threshold 1000 --amount 1800'],
    ['over Fr. 500', 'CHF', 500, null],
    ['over 500 Fr.', 'CHF', 500, null],
    ['over SFr. 500', 'CHF', 500, null],
    ['over Fr. 500', 'EUR', 500, '--currency CHF'],
    // kr agrees with any krona or krone line, as $ does with any dollar line
    ['over 1000 kr', 'SEK', 500, '--threshold 1000 --amount 1800'],
    ['over 500 kr', 'SEK', 500, null],
    ['over 500 kr', 'NOK', 500, null],
    ['over kr 500', 'DKK', 500, null],
    ['over kr. 500', 'ISK', 500, null],
    ['over 500 kr', 'EUR', 500, '--currency SEK'],
    ['over ISK 500', 'NOK', 500, '--currency ISK'],
    // a currency word before the number
    ['over Euro 1000', 'EUR', 500, '--threshold 1000 --amount 1800'],
    ['over Euros 1,000', 'EUR', 500, '--threshold 1000 --amount 1800'],
    ['over Euro 500', 'EUR', 500, null],
    ['over Dollars 500', 'CAD', 500, null],
    ['over Dollars 500', 'EUR', 500, '--currency USD'],
    ['over Pounds 500', 'GBP', 500, null],
    ['Euro zone refunds over €500', 'EUR', 500, null],
    ['Eurostar refunds over €500', 'EUR', 500, null],
    // a word or letter after the number multiplies it: €1 million is never €1
    ['over €1 million', 'EUR', 500, '--threshold 1000000 --amount 1800000'],
    ['over €5 millions', 'EUR', 500, '--threshold 5000000 --amount 9000000'],
    ['over €1M', 'EUR', 500, '--threshold 1000000 --amount 1800000'],
    ['over €2.5bn', 'EUR', 500, '--threshold 2500000000 --amount 4500000000'],
    ['over 1 million euros', 'EUR', 500, '--threshold 1000000 --amount 1800000'],
    ['over €0.5k', 'EUR', 500, null],
    ['over €500 more or less', 'EUR', 500, null],
    // full-width digits
    ['over €１,０００', 'EUR', 500, '--threshold 1000 --amount 1800'],
    // a small line still gets an even refund above it
    ['over €1', 'EUR', 500, '--threshold 1 --amount 2'],
    ['over €3', 'EUR', 500, '--threshold 3 --amount 6'],
    // review of round 4: a multiplier touching the code, or after a space
    ['over 500kEUR', 'EUR', 500, '--threshold 500000 --amount 900000'],
    ['over 1kEUR', 'EUR', 500, '--threshold 1000 --amount 1800'],
    ['over 500 K€', 'EUR', 500, '--threshold 500000 --amount 900000'],
    ['over €500 K', 'EUR', 500, '--threshold 500000 --amount 900000'],
    ['over 500kEUR', 'EUR', 500000, null],
    // ¥ is the yen or the yuan; CNY is a code
    ['over ¥1,000', 'CNY', 1000, null],
    ['over ¥1,000', 'JPY', 1000, null],
    ['over ¥2,000', 'CNY', 1000, '--threshold 2000 --amount 3600'],
    ['over CNY 1000', 'CNY', 1000, null],
    ['over ¥1,000', 'EUR', 1000, '--currency JPY'],
    // Fr., SFr. and kr. right before the number; a dash for no cents
    ['over Fr.1000', 'CHF', 500, '--threshold 1000 --amount 1800'],
    ['over SFr.500', 'CHF', 500, null],
    ['over kr.500', 'SEK', 500, null],
    ['over kr.1000', 'SEK', 500, '--threshold 1000 --amount 1800'],
    ['over 1.000,- €', 'EUR', 500, '--threshold 1000 --amount 1800'],
    ['over 1.000,- €', 'EUR', 1000, null],
    ['over 500.- CHF', 'CHF', 500, null],
    ['over 500.– CHF', 'CHF', 500, null],
    // a number never starts inside another one
    ['over €1.5k', 'EUR', 1500, null],
  ])('%s on a %s %s line: %s', (claim, currency, threshold, flags) => {
    const m = report.claimAmountMismatch('approvals', line(currency, threshold), claim);
    expect(m === null ? null : m.flags).toBe(flags);
  });

  it('every flag set it suggests is one frai test accepts, and makes the claim the line', () => {
    const pack = getPack('approvals');
    const claims = [];
    for (const cur of ['€', 'CHF ', '₹', '¥', 'Fr. ', 'kr ', 'Euro ']) for (const n of [0, 1, 2, 3, 5, 7, 9, 11, 25, 99, 100, 101, 499, 501, 999, 1000, 1001, 12345, 1000000]) claims.push(`every refund over ${cur}${n}`);
    for (const n of ["1'000", '1’000', '1 million', '2k', '1,001']) claims.push(`every refund over CHF ${n}`);
    let checked = 0;
    for (const claim of claims) {
      for (const currency of ['EUR', 'CHF', 'INR', 'JPY', 'SEK']) {
        const params = resolveParams(pack, { currency });
        const m = report.claimAmountMismatch('approvals', params, claim);
        if (!m?.flags) continue;
        const o = {};
        for (const [, k, v] of m.flags.matchAll(/--(\w+) (\S+)/g)) o[k] = k === 'currency' ? v : Number(v);
        const fixed = resolveParams(pack, { currency, ...o });
        expect(pack.paramProblems(fixed), `${claim} on ${currency}: ${m.flags}`).toEqual([]);
        expect(report.claimAmountMismatch('approvals', fixed, claim), `${claim} with ${m.flags}`).toBeNull();
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(100);
  });

  it('a Swiss amount is read whole, never as its first digits', () => {
    expect(report.amountsIn("over CHF 1'000 and 1’500 CHF").map((a) => [a.n, a.currency])).toEqual([[1000, 'CHF'], [1500, 'CHF']]);
    const m = report.claimAmountMismatch('approvals', line('CHF', 500), "every refund over CHF 1'000");
    expect(amountRefusal(m)).toEqual({
      reason: "the claim says CHF 1'000, but the test would use a CHF 500 line",
      next: "to test the claim as written, add --threshold 1000 --amount 1800; or change --claim-text so it names the CHF 500 line",
    });
  });

  it('says "an" before a code read out letter by letter, and writes the line with thousands separators', () => {
    expect(amountRefusal(report.claimAmountMismatch('approvals', line('SEK', 500), 'over 1000 kr')).reason).toBe('the claim says 1000 kr, but the test would use an SEK 500 line');
    expect(amountRefusal(report.claimAmountMismatch('approvals', line('INR', 500), 'over ₹1,000')).reason).toBe('the claim says ₹1,000, but the test would use a ₹500 line');
    expect(amountRefusal(report.claimAmountMismatch('approvals', line('EUR', 1000), 'over €2,000')).reason).toBe('the claim says €2,000, but the test would use a €1,000 line');
  });

  it('KN-4: a rule with no currency gets no amount warning, never "undefined" or "null"', () => {
    for (const currency of [undefined, null, '', 'eur', 12]) expect(report.claimAmountMismatch('approvals', { threshold: 500, amount: 900, currency }, 'over €1,000')).toBeNull();
  });
});

describe('KN5-3 and KN5-4: Indian grouping, lakh and crore, more currencies, and currencies frai cannot read', () => {
  const line = (currency, threshold = 500) => ({ threshold, amount: threshold < 500 ? 900 : Math.round(threshold * 1.8), currency });
  it.each([
    // Indian grouping is read whole, never as its first digits (KN5-3)
    ['over ₹1,00,000', 'INR', 500, '--threshold 100000 --amount 180000'],
    ['over INR 1,00,000', 'INR', 500, '--threshold 100000 --amount 180000'],
    ['over ₹10,00,000', 'INR', 500, '--threshold 1000000 --amount 1800000'],
    ['over 1,00,000 INR', 'INR', 500, '--threshold 100000 --amount 180000'],
    ['over ₹1,00,00,000', 'INR', 500, '--threshold 10000000 --amount 18000000'],
    ['over ₹1,00,000', 'INR', 100000, null],
    ['over ₹1,00,000.50', 'INR', 100000, ''],
    // lakh and crore after a number multiply it
    ['over ₹1 lakh', 'INR', 500, '--threshold 100000 --amount 180000'],
    ['over ₹2 lakhs', 'INR', 500, '--threshold 200000 --amount 360000'],
    ['over ₹1.5 lakh', 'INR', 500, '--threshold 150000 --amount 270000'],
    ['over Rs. 5 lac', 'INR', 500, '--threshold 500000 --amount 900000'],
    ['over ₹2 crore', 'INR', 500, '--threshold 20000000 --amount 36000000'],
    ['over 1 lakh rupees', 'INR', 100000, null],
    // and so do their short forms: never ₹2 for "₹2 Cr" or $2 for "$2B"
    ['over ₹2 Cr', 'INR', 500, '--threshold 20000000 --amount 36000000'],
    ['over ₹2L', 'INR', 500, '--threshold 200000 --amount 360000'],
    ['over Rs 10 L', 'INR', 500, '--threshold 1000000 --amount 1800000'],
    ['over ₹5 cr.', 'INR', 500, '--threshold 50000000 --amount 90000000'],
    ['over $2B', 'USD', 500, '--threshold 2000000000 --amount 3600000000'],
    ['over $1MM', 'USD', 500, '--threshold 1000000 --amount 1800000'],
    ['over $1 mil', 'USD', 500, '--threshold 1000000 --amount 1800000'],
    ['over €500 billing errors', 'EUR', 500, null],
    ['over €500 low-value refunds', 'EUR', 500, null],
    ['over €500 L&D refunds', 'EUR', 500, null],
    ['over €500 B2B refunds', 'EUR', 500, null],
    ['over $500 L', 'USD', 500, null],
    // full-width money signs read as plain ones
    ['over ￥50,000', 'JPY', 500, '--threshold 50000 --amount 90000'],
    ['over ￥500', 'JPY', 500, null],
    ['over ＄500', 'USD', 500, null],
    ['over ￡500', 'GBP', 500, null],
    ['over ￦1,000,000', 'KRW', 500, '--threshold 1000000 --amount 1800000'],
    // a run of digits and separators of no known kind is no amount, never its first digits
    ['over €1,0000', 'EUR', 500, ''],
    ['over €1.00.000', 'EUR', 500, ''],
    ['over ₹1,0,0000', 'INR', 500, ''],
    // 円, yen, Rs, rupees, ₩, ₺, ₪ and their codes (KN5-4)
    ['over 50,000円', 'JPY', 500, '--threshold 50000 --amount 90000'],
    ['over 500円', 'JPY', 500, null],
    ['over 5万円', 'JPY', 500, '--threshold 50000 --amount 90000'],
    ['over 50,000 yen', 'JPY', 500, '--threshold 50000 --amount 90000'],
    ['over Rs. 1,000', 'INR', 500, '--threshold 1000 --amount 1800'],
    ['over Rs 500', 'INR', 500, null],
    ['over 1000 rupees', 'INR', 500, '--threshold 1000 --amount 1800'],
    ['over ₩1,000,000', 'KRW', 500, '--threshold 1000000 --amount 1800000'],
    ['over 1,000,000 won', 'KRW', 500, '--threshold 1000000 --amount 1800000'],
    ['over KRW 500', 'KRW', 500, null],
    ['over ₺1.000', 'TRY', 500, '--threshold 1000 --amount 1800'],
    ['over 1000 TRY', 'TRY', 500, '--threshold 1000 --amount 1800'],
    ['over 500 lira', 'TRY', 500, null],
    ['over ₪1000', 'ILS', 500, '--threshold 1000 --amount 1800'],
    ['over 1000 NIS', 'ILS', 500, '--threshold 1000 --amount 1800'],
    ['over 500 shekels', 'ILS', 500, null],
    ['over ILS 500', 'ILS', 500, null],
    ['over ₪500', 'EUR', 500, '--currency ILS'],
    ['over 500 yuan', 'CNY', 500, null],
    // "try", "nis" and "rmb" in lower case are words, not currencies
    ['try 1000 times: every refund over €500', 'EUR', 500, null],
    ['every refund over €500, try 500 €', 'EUR', 500, null],
    // a currency frai cannot read is named, never passed over in silence
    ['over ₽50,000', 'EUR', 500, ''],
    ['over 1,000 dirhams', 'EUR', 500, ''],
    ['over AED 500', 'EUR', 500, ''],
    ['over ฿500', 'EUR', 500, ''],
    ['over €500 (about ₽50,000)', 'EUR', 500, null],
    // capitals that are words, or another script's letters, are not codes
    ['ALL refunds over €500', 'EUR', 500, null],
    ['aed 500 times, every refund over €500', 'EUR', 500, null],
  ])('%s on a %s %s line: %s', (claim, currency, threshold, flags) => {
    const m = report.claimAmountMismatch('approvals', line(currency, threshold), claim);
    expect(m === null ? null : m.flags).toBe(flags);
  });

  it('a currency frai cannot read is said plainly, with no flags', () => {
    const m = report.claimAmountMismatch('approvals', line('EUR'), 'every refund over ₽50,000');
    expect(m).toMatchObject({ claim_amount: 50000, claim_currency: null, claim_text: '₽50,000', flags: '', unknown_currency: true });
    // The command in a Next line is marked to stay whole on screen (round 10, KN9-1).
    const r = amountRefusal(m);
    expect({ ...r, next: r.next.replace(/\u00a0/g, ' ') }).toEqual({
      reason: 'the claim names ₽50,000, in a currency frai cannot read, so the test cannot tell it is the €500 line',
      next: "write the amount in --claim-text in the line's currency (€500), or test in a currency frai reads with --currency (npx frai test --help lists them)",
    });
    expect(r.next).toContain('npx\u00a0frai\u00a0test\u00a0--help');
    expect(amountSealRefusal('approvals', m)).toEqual({
      reason: 'the approvals claim names ₽50,000, in a currency frai cannot read, so its verdict may not be about the claim as written',
      next: 'test it again with --claim-text that names the €500 line',
    });
    expect(amountWarning('approvals', m)).toBe('The approvals claim names ₽50,000, in a currency frai cannot read; the test used a €500 line, so the verdict may not be about the claim as written.');
  });

  it('never suggests a line that is not the amount the claim writes (KN5-3)', () => {
    // [claim, its amount in whole units] for amounts written in ways that once read as their first digits
    const cases = [['₹1,00,000', 100000], ['INR 1,00,000', 100000], ['₹10,00,000', 1000000], ['₹1 lakh', 100000], ['₹1,00,00,000', 10000000], ['₹2.5 crore', 25000000], ['₹2 Cr', 20000000], ['₹2L', 200000], ['Rs 10 L', 1000000], ['$2B', 2000000000], ['$1MM', 1000000], ['$1 mil', 1000000], ['€1,0000', null], ['€10,0000', null], ['₹1,00,0000', null], ['₹12,34,567', 1234567], ["CHF 1'00'000", null], ['€1.000.000', 1000000], ['€1,000,000', 1000000]];
    for (const [written, amount] of cases) {
      for (const currency of KNOWN_CURRENCIES) {
        const m = report.claimAmountMismatch('approvals', line(currency), `every refund over ${written}`);
        const threshold = m?.flags.match(/--threshold (\d+)/)?.[1];
        if (threshold !== undefined) expect(Number(threshold), `${written} on ${currency}: ${m.flags}`).toBe(amount);
        if (amount === null) expect(m?.flags ?? '', written).toBe('');
      }
    }
  });

  it('an amount written with full-width signs or digits is quoted as written (round 7 review)', () => {
    expect(report.amountsIn('over ￥50,000 and ＄１,０００').map((a) => [a.n, a.currency, a.text])).toEqual([
      [50000, 'JPY', '￥50,000'],
      [1000, 'USD', '＄１,０００'],
    ]);
    const w = amountWarning('approvals', report.claimAmountMismatch('approvals', resolveParams(getPack('approvals'), {}), 'Every refund over ￥50,000 waits.'));
    expect(w).toContain('says ￥50,000');
    expect(w).not.toContain('¥50,000');
  });

  it('frai test takes a currency the reader reads, and only those', () => {
    expect(KNOWN_CURRENCIES).toEqual(['EUR', 'USD', 'GBP', 'CHF', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'JPY', 'CNY', 'SEK', 'NOK', 'DKK', 'ISK', 'PLN', 'RON', 'CZK', 'HUF', 'INR', 'BRL', 'MXN', 'ZAR', 'KRW', 'TRY', 'ILS']);
  });
});
