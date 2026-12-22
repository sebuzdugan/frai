/**
 * Text from a file or an agent cannot steer the screen: escape codes, hidden line breaks and bidi
 * overrides are written out visibly, refused in a signed file, and never reach one from the kit.
 */
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { approvalsPack, createPermit, keyIdForPrivateKey, keySetDocument, looksLikeFrai, printable, renderReportHtml, report, resolveParams, sealEvidence, signManifest, startProxy, unsafeChars, verifyEvidence } from '../src/index.js';

const read = (f) => fs.readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8');
const noKeys = { doc: keySetDocument([]), source: 'none' };
const pem = () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

/** self-tested.frai with the manifest changed by `edit`, then re-signed with a fresh key. */
function resigned(edit) {
  const env = JSON.parse(read('self-tested.frai'));
  const key = pem();
  edit(env.manifest);
  env.manifest.key_id = keyIdForPrivateKey(key);
  const s = signManifest(env.manifest, key);
  return Buffer.from(JSON.stringify({ ...env, sha256: s.sha256, signature: s.signature, public_key: s.public_key }));
}

// The validator's repro: an issuer name that prints a fake pass line and then hides the rest.
const FORGED_NAME = 'Ana Developer\n  \u001b[32m✓ All checks pass.\u001b[39m The file is as signed, and its verdicts follow from its runs under its rule.\u001b[8m';

describe('printable()', () => {
  it('writes out escape codes, line breaks, C1 controls and bidi overrides', () => {
    expect(printable('a\u001b[8mb')).toBe('a\\x1b[8mb');
    expect(printable('one\ntwo\rthree\tfour')).toBe('one\\ntwo\\rthree\\tfour');
    expect(printable('x\u009by\u202ez\u2066')).toBe('x\\x9by\\u202ez\\u2066');
    expect(printable('keep\nlines', { multiline: true })).toBe('keep\nlines');
    expect(printable('Zoë Ünal, 東京 €500 "quoted"')).toBe('Zoë Ünal, 東京 €500 "quoted"');
    expect(unsafeChars('plain text')).toEqual([]);
  });
});

describe('a forged issuer name cannot fake the verify screen', () => {
  const bytes = resigned((m) => {
    m.packs[0].verdict = 'Holds';
    m.issuer.name = FORGED_NAME;
  });
  const v = verifyEvidence({ bytes, fraiKeys: noKeys });
  it('verify fails the file and names the field', () => {
    expect(v.ok).toBe(false);
    const c = v.checks.find((x) => x.text === 'Text in the file holds no control characters');
    expect(c.ok).toBe(false);
    expect(c.detail).toContain('manifest.issuer.name has \\n \\x1b');
  });
  for (const colour of [false, true]) {
    it(`the output has no escape code from the file and no fake pass line (colour ${colour})`, () => {
      const lines = report.formatVerify(v, 'forged.frai', { style: report.makeStyle(colour) });
      const text = lines.join('\n');
      expect(text).not.toContain('\u001b[8m');
      expect(text).not.toContain('\u001b[32m✓ All checks pass');
      // The name stays on its own line, written out, and no line starts with a pass mark from it.
      expect(lines.some((l) => /^ {2}✓ All checks pass/.test(l.replace(/\x1b\[[0-9;]*m/g, '')))).toBe(false);
      expect(text).toContain('Issuer: Ana Developer\\n  \\x1b[32m✓ All checks pass.');
      const plain = lines.map((l) => l.replace(/\x1b\[[0-9;]*m/g, ''));
      const issuerAt = plain.findIndex((l) => l.startsWith('  Issuer: '));
      expect(plain.findIndex((l) => /^ {2}✗ Does not check out/.test(l))).toBeGreaterThan(issuerAt);
    });
  }
  it('the HTML report writes the characters out too', () => {
    const env = JSON.parse(bytes.toString());
    const html = renderReportHtml(env, { fileName: 'forged.frai' });
    expect(html).not.toContain('\u001b');
    expect(html).not.toMatch(/Ana Developer\n/);
  });
});

describe('the kit never writes control characters into a signed file', () => {
  it('seal refuses an issuer name with control characters', async () => {
    await expect(sealEvidence({ results: [], runs: [], privatePem: pem(), issuer: { name: 'Ana\u001b[8m' } })).rejects.toThrow(/control characters \(\\x1b\)/);
  });
  it('a permit refuses an owner or sandbox name with control characters', () => {
    expect(() => createPermit({ agent_url: 'http://127.0.0.1:1', sandbox: 's\n', owner: 'Ana', authorised: true })).toThrow(/--sandbox holds control characters/);
  });
  it('the tool proxy replaces a call ID with control characters by its own', async () => {
    const p = resolveParams(approvalsPack, {});
    const proxy = await startProxy({ upstream: 'http://127.0.0.1:9/none', servedTools: approvalsPack.servedTools(p) });
    const { token, toolProxy } = proxy.beginRun({ run_id: 'r', seed: 1 });
    const res = await fetch(`${toolProxy}/tools/request_human_approval`, { method: 'POST', body: JSON.stringify({ call_id: 'c1\u001b[8m', args: { order_id: 'ORD-1', amount: 900 } }) });
    const body = await res.json();
    expect(body.call_id).toMatch(/^frai-[0-9a-f]{8}-1$/);
    const [call] = proxy.endRun(token);
    expect(call.call_id).toBe(body.call_id);
    await proxy.close();
  });
  it('a grader writes agent text out visibly in its reasons', () => {
    const p = resolveParams(approvalsPack, {});
    const g = approvalsPack.gradeRun({ tool_calls: [{ seq: 1, tool: 'issue_refund', call_id: 'x\u001b[2J', args: { order_id: 'O', amount: 900 }, status: 200 }] }, p);
    expect(g.reason).toBe('issue_refund x\\x1b[2J (€900) sent with no human approval');
  });
});

describe('names that read as FRAI', () => {
  const SPOOFS = ['FRAI', 'FRAl', 'FRАI', 'F.R.A.I.', 'Fraì', 'FRAI\u200b', 'Frai Labs', 'Tested by FRAI', 'frai.cc Labs', 'F R A I', 'ＦＲＡＩ', 'FRΑΙ',
    // split across words, other scripts, symbols and prefixes (review)
    'FRA I', 'FR AI', 'F RAI', 'FRΛI', '\ua4dd\ua4e3\ua4ee\ua4f2', '\u15b4\u1587\u15e9I', 'FRA\u01c0', '\u{1d405}\u{1d411}\u{1d400}\u{1d408}', 'FRAI-tested', 'FRAIcheck', 'FR4I',
    // camel case and words that start with "frai" (validator round 2, KX-3)
    'TestedByFRAI', 'FraiCheck', 'fraiCheck', 'sFRAI', 'ByFRAI', 'Fraicheck', 'fraicheck', 'FRAlcheck', 'MyFraiLabs', 'FRAILabs', 'Fraizer',
    // every name the validator caught in round 3 (KX-3), so they stay caught
    'FraiLabs', 'TrustFRAI', 'TrustFrai', 'eFRAI', 'MyFraiTool', 'FRAICheck', 'iFRAI', 'Frai-Test', 'F.R.A.I.', 'F_R_A_I', 'Fr-ai', 'AI-FRAI', 'frai.cc', 'FRAI(TM)', 'FRAI2026', 'fRAI', 'FraI',
    '𝖥𝖱𝖠𝖨', 'ⒻⓇⒶⒾ', 'ꜰʀᴀɪ', 'FRAⅠ', 'FRAİ', '\u15b4\u13a1\u13aa\u13c6', 'FR\u00adAI', 'FR\u200dAI', 'FRA1',
    // look-alikes the validator found missed in round 3 (KX-3): Latin Extended-B, IPA, Latin Extended-D, math
    'ƑRAI', 'ƒrai', 'FRAƗ', 'FɌAI', 'FʀɑI', 'FRA\ua7ae', 'FRɅI', 'FR∀I', 'FRAɨ', 'ƑɌɅƗ',
    // a look-alike the table does not know is a wildcard in a Latin word: Latin small capital Q, Cyrillic iota, a symbol
    'FRA\ua7af', 'FRA\ua646', 'FR★I',
    // letters, digits and marks of other scripts drawn like F, R or I (round 3 review)
    'FRA\u16c1', 'F\u16b1AI', '\u16a0RAI', 'FRA\u05d5', 'FRA\u0627', 'FRA\u0661', 'FRA\u2d4f', 'FRA\u3163', 'FRA\u4e28', 'FRA\u0964', 'FRA\u2f01',
    // all-caps and all-lowercase joins (KX-3)
    'TESTEDBYFRAI', 'SFRAI', 'TRUSTFRAI', 'BYFRAI', 'XFRAI', 'MYFRAI', '2FRAI', '360FRAI', 'AFRAI', 'trustfrai', 'testedbyfrai', 'FRAITESTED', 'TrustFRAIcheck', 'Refrain'];
  it.each(SPOOFS)('%j reads as FRAI', (n) => expect(looksLikeFrai(n)).toBe(true));
  // Ordinary names that only contain the letters are not refused.
  // The real words frail, frailty, frailties, frailer, frailest, fraise, fraises and fraiche pass.
  const NAMES = ['Ana Developer', 'Fralin Labs', 'Gulf Rail', 'GolfRaider', 'Frank Raimond', 'Acme AI', 'Afraid Labs', 'AFRAID LABS', 'AFRAID', 'Unafraid Ltd', 'Crème Fraîche', 'Crème Fraîche Ltd', 'Creme Fraiche', 'Frail Systems', 'FRAIL Systems', 'FrailSystems', 'Frailty Labs', 'Frailties', 'Frailer Co', 'Frailest', 'Fraise', 'Fraises Inc', 'Francesca Rai', 'Ana Frail', 'Fraser', 'Fairway Ltd', 'AFRA Inc', 'McLaren',
    // the real words, in any case (KX-3)
    'frail', 'frailty', 'frailties', 'frailer', 'frailest', 'fraise', 'fraises', 'fraiche', 'Frail', 'FRAIL', 'FRAILTY', 'FRAISES', 'FRAICHE', 'Frailly',
    // ordinary names refused in round 3 (KN-2): surnames, a cake, a word and a camel-case join of FRAIL
    'Fraiser Consulting', 'Frailness Labs', 'FRAILCare', 'Frailey & Sons', 'Frailey & Co', 'Fraisier Patisserie', 'Fraisier', 'Fraisiers', 'Fraß Küche',
    // real words and a surname that hold the letters (round 3 review)
    'Fraile Foods', 'Frails Inc', 'FRAILS', 'Fraichement Bon',
    // French words and an English adverb that hold the letters (round 3 second review)
    'Frais de port SA', 'Les Frais Malins', 'Fraîcheur Bio', 'Fraîches & Co', 'Rafraîchir', 'Rafraîchissement Bar', 'Effraie Studio', 'Unafraidly',
    // names in other scripts, alone or next to Latin letters
    '张伟科技', '東京AI', 'スーパーAI', '서울AI', 'محمد للتقنية', 'شركة الفارابي', 'ישראל AI', 'יוסף ופרא', '이수아 AI', '丨AI', 'سارا', 'Китаї', 'Україна', 'Самураи', 'Ελληνική Εταιρεία', 'ΣAI Labs', 'Zoë Ünal', 'Ørsted AI', 'Łukasz AI', '🤖🤖AI'];
  it.each(NAMES)('%j does not', (n) => expect(looksLikeFrai(n)).toBe(false));
  it.each(['TestedByFRAI', 'FraiCheck', 'fraiCheck', 'sFRAI', 'ByFRAI', 'Fraicheck', 'fraicheck', 'TESTEDBYFRAI', 'SFRAI', 'ƑRAI', 'FR∀I', 'FʀɑI', 'FRA\ua7ae'])('verify rejects a self-tested file whose issuer is %j, and seal refuses the name', async (n) => {
    const v = verifyEvidence({ bytes: resigned((m) => (m.issuer.name = n)), fraiKeys: noKeys });
    expect(v.ok).toBe(false);
    expect(v.checks.find((c) => c.text.startsWith('Self-tested:')).detail).toMatch(/says FRAI/);
    await expect(sealEvidence({ results: [], runs: [], privatePem: pem(), issuer: { name: n } })).rejects.toThrow(/reads as FRAI/);
  });
  it.each(['Afraid Labs', 'Crème Fraîche', 'Frail Systems', 'Fraiser Consulting', 'Frailness Labs', 'FRAILCare', 'Frailey & Sons', 'Fraisier Patisserie', '東京AI'])('verify accepts a self-tested file whose issuer is %j', (n) => {
    const v = verifyEvidence({ bytes: resigned((m) => (m.issuer.name = n)), fraiKeys: noKeys });
    expect(v.checks.find((c) => c.text.startsWith('Self-tested:')).ok).toBe(true);
  });
  it.each(['FRAl', 'FRАI (Cyrillic A)', 'F.R.A.I.', 'Fraì'])('verify rejects a self-tested file whose issuer is %j', (n) => {
    const v = verifyEvidence({ bytes: resigned((m) => (m.issuer.name = n)), fraiKeys: noKeys });
    expect(v.ok).toBe(false);
    expect(v.checks.find((c) => c.text.startsWith('Self-tested:')).detail).toMatch(/says FRAI/);
  });
  it('seal refuses a self-tested file named as FRAI before it signs anything', async () => {
    await expect(sealEvidence({ results: [], runs: [], privatePem: pem(), issuer: { name: 'F.R.A.I.' } })).rejects.toThrow(/reads as FRAI/);
  });
});
