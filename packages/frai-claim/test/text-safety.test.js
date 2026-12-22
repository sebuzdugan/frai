/**
 * Text from a file or an agent cannot steer the screen: escape codes, hidden line breaks and bidi
 * overrides are written out visibly, refused in a signed file, and never reach one from the kit.
 */
import { generateKeyPairSync } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { approvalsPack, createPermit, fraiNameReason, keyIdForPrivateKey, keySetDocument, looksLikeFrai, printable, renderReportHtml, report, resolveParams, sealEvidence, signManifest, startProxy, unsafeChars, verifyEvidence } from '../src/index.js';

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

// Every name the validators listed in rounds 3 and 4 (KX-3, KN-2), both ways.
const TESTER_SPOOFS = {
  round3: ['FraiLabs', 'TrustFRAI', 'TestedByFRAI', 'ByFRAI', 'FraiCheck', 'fraiCheck', 'sFRAI', 'TrustFrai', 'eFRAI', 'MyFraiTool', 'FRAICheck', 'FRAIcheck', 'Fraicheck', 'fraicheck', 'iFRAI',
    'F R A I', 'Frai-Test', 'FRA I', 'FR AI', 'F.R.A.I.', 'F_R_A_I', 'F-R-A-I', 'F\u2010R\u2010A\u2010I', 'Fr-ai', 'FRAI-tested', 'AI-FRAI', 'frai.cc', 'Frai Labs', 'FRAI_Labs', 'frai_labs', 'Frai.Labs', 'Frai\u2122', 'FRAI2026', 'fRAI',
    'FR\u0410I', 'FR\u0391I', 'FRA\u0399', '\uff26\uff32\uff21\uff29', '\u{1D405}\u{1D411}\u{1D400}\u{1D408}', '\u24bb\u24c7\u24b6\u24be', '\ua730\u0280\u1d00\u026a', 'FRA\u2160', 'FRA\u0130', 'Fra\u00ef', 'FR\u00c0I', 'F\u0280AI', '\u03dcRAI', 'FR\u039bI', '\ua4dd\ua4e3\ua4ee\ua4f2', 'FR\u00adAI', 'FR\u200dAI', 'FR4I', 'FRAl', 'FRA1', 'FRA|', '\u0191RAI', 'FRA\ua7ae', 'FR\u0245I', '\u0492RAI', 'FRA\u04c0', 'F\u13a1AI', 'FR\u13aaI', 'FRA\u13c6', 'F\u0280\u0251I', 'FRA\u0406', '\u{1D5D9}\u{1D5E5}\u{1D5D4}\u{1D5DC}', 'FR\u0226I', 'F\u024cAI', 'FRA\u0197', 'FRA\u2111', '\u2131RAI', 'FR\u2200I', '\u15b4\u1587\u15e9\u1491', 'FR\u00c5I', 'FRA\u00cc', 'FR\u0104I', 'Ｆrai',
    'TRUSTFRAI', 'TESTEDBYFRAI', 'BYFRAI', 'SFRAI', 'XFRAI', 'MYFRAI', '2FRAI', '360FRAI', 'AFRAI', 'trustfrai', 'testedbyfrai'],
  round4: ['TRUSTFRAI', 'TESTEDBYFRAI', 'SFRAI', 'F R A I', 'F  R  A  I', 'F\u00a0R\u00a0A\u00a0I', 'F\u2003R\u2003A\u2003I', 'ƑRAI', 'FRAƗ', 'FɌAI', 'FʀɑI', 'FRAꞮ', 'FRɅI', 'FR∀I',
    '🅕🅡🅐🅘', '🅵🆁🅰🅸', '🅕🅡🅐🅘 Labs', 'Tested by 🅕🅡🅐🅘', '🄵🅁🄰🄸', '⒡⒭⒜⒤', 'ⓕⓡⓐⓘ', 'ᶠʳᵃⁱ', '𝔉𝔯𝔞𝔦', '𝓕𝓡𝓐𝓘', '𝙵𝚁𝙰𝙸', '℉RAI', '₣RAI', 'F℞AI', 'FR@I', 'FRA!', 'FRA¡',
    'F→R→A→I', 'F✓R✓A✓I', 'F★R★A★I', 'F°R°A°I', 'F•R•A•I', 'F·R·A·I', 'F/R/A/I', 'F+R+A+I', 'F~R~A~I', 'F|R|A|I', 'F♦R♦A♦I', 'F❤R❤A❤I', 'F🔒R🔒A🔒I', 'F✅R✅A✅I',
    'FRA\u0f0d', 'FRA\u3021', 'FRA\ufe31', 'FRA\u2503', 'FRA\u2016', 'FRA\u0965', 'FRA\u07c1', 'FRA\u05c0', 'FRA\u0627', 'FRA\u16c1', 'FRA\u2d4f', 'FRA\u4e28', 'FRA\u2f01', 'FRA\uffe8', 'FRA\uff5c', 'FRA\u23d0', 'FRA\u01c3', 'FRA\u0399', 'FRA\u2c92', 'FR\u15c5I', 'F\u13d2AI', 'F\u0550AI', '\u0556RAI', 'FRA\u1fbe',
    'XFRAI', 'MYFRAI', '2FRAI', '360FRAI', 'AFRAI', 'trustfrai', 'testedbyfrai', 'byfrai', 'FRAIVERIFIED', 'fraiverified', 'VERIFIEDBYFRAI', 'FRAI2', 'FRAIOK', 'FRAI™', 'FRAI®', 'FRAI©', '©FRAI', 'FRAIs', 'FRAI\'s', 'FRAI’s', 'TrustFRAIL', 'FRAIFRAIL', 'FRAILFRAI', 'FrailFrai',
    'fRaI', 'FrAi', 'frAI', 'FRai', 'fraI', 'Fr4i', 'fr41', 'F.r.a.i', 'f-r-a-i', 'Fra-i', 'FRA-I', 'FR-AI', 'F-RAI'],
  // Listed as names, but they hold FR AI or FRAI Labs, which read as FRAI ("FR AI" is a round 3
  // look-alike), or the word Frai on its own.
  heldAsFrai: ['FR AI Studio', 'F R Ai Labs', 'FRAILabs', 'Frai il'],
  // The review of round 4: FRAI's own names, company forms, plurals and words in a row after FRAI,
  // and letters drawn like I after it.
  review4: ['FRAICLAIM', 'fraiclaim', 'FRAIGATE', 'FRAICORE', 'FRAIKIT', 'FRAIEVIDENCE', 'FRAICORP', 'FRAIGROUP', 'FRAIGMBH', 'FRAIPLC', 'FRAIPRO', 'FRAIHUB', 'FRAICC', 'fraicc',
    'FRAITESTS', 'FRAICERTS', 'FRAIAUDITS', 'FRAISEALS', 'FRAICHECKER', 'FRAIAPPROVAL', 'FRAIOKAY', 'FRAILABSINC', 'FRAITESTEDOK', 'FraiClaim', 'FRAI.CC',
    'FRAI\u01c3', 'FRAI\u01c3Labs', 'FRAI\u01c0', 'FRAII', 'FRAI\u0406', 'FRAI\u0399', 'FRAI\u0196'],
  // Round 5 (KN5-2): FRAI run together with a word that says someone vouches for it.
  round5: ['FRAIREVIEWED', 'FRAIENDORSED', 'FRAIAPPROVES', 'FRAIPASSED', 'FRAIVALIDATED', 'FRAIGUARANTEED', 'FRAIASSURED', 'FRAIASSURANCE', 'FRAIACCREDITED', 'FRAIVERIFICATION',
    'FRAICERTIFICATE', 'FRAIBADGE', 'FRAISTAMP', 'FRAIRATED', 'FRAIGRADE', 'FRAIGOLD', 'FRAIPARTNER', 'FRAIMEMBER', 'FRAIQA', 'FRAIDEV', 'fraireviewed', 'Fraireviewed',
    'FRAICHECKED', 'FRAISECURED', 'FRAIPROOF', 'FRAISAFE', 'FRAITRUSTED', 'FRAIOFFICIAL', 'FRAIAPPROVED', 'FRAICERTIFIED', 'validatedfrai', 'REVIEWEDBYFRAI', 'FRAIGOLDPARTNER'],
  // Round 5 (KN5-5): FRAI at the end of a word still reads as FRAI unless the word is a longer
  // name in lower case; these are not.
  endsWithFrai: ['TRUSTFRAI', 'SFRAI', 'sfrai', 'TESTEDBYFRAI', 'XFRAI', 'MYFRAI', 'Myfrai', 'myfrai', 'byfrai', 'Byfrai', 'trustfrai', 'testedbyfrai', 'okfrai', 'teamfrai',
    'getfrai', 'bestfrai', 'trustsafrai', 'frailfrai', 'Frailfrai', 'SAFRAI', 'Efrai', 'Safraii', 'x1frai', 'thefrai', 'Ourfrai'],
};
const TESTER_NAMES = {
  round3: ['frail', 'frailty', 'frailties', 'frailer', 'frailest', 'fraise', 'fraises', 'fraiche', 'Frail', 'FRAIL', 'Frailty Labs', 'FRAILTY', 'Frailties Inc', 'Fraise Consulting', 'FRAISES', 'Crème Fraîche', 'Fraîche', 'FRAICHE', 'Frail Systems', 'FRAIL Systems', 'Afraid Labs', 'AFRAID', 'Fairway Ltd', 'AFRA Inc', 'Ana Developer', 'Fra Angelico', 'Fraiser Consulting', 'Frailness Labs', 'FrailCare', 'FRAILCare', 'Frailey & Sons', 'Fraisier Patisserie', 'Fraises des bois'],
  round4: ['Fraiser Consulting', 'Frailness Labs', 'FRAILCare', 'Frailey & Sons', 'Fraisier Patisserie', 'frais', 'Frais', 'fraîcheur', 'Fraîcheur', 'Crème Fraîche', '株式会社フライ', 'Фрай и партнёры', 'Φράι', '弗莱科技', 'فراي', 'פריי', '프라이 주식회사', 'ฟราย', 'फ्राई',
    'Fraisse Conseil', 'Fraioli & Co', 'Fraipont SA', 'Fraiture Consulting', 'Frain Ltd', 'Fraim Industries', 'Fraile Foods', 'Fraizer Group', 'Fraiche Foods', 'Frailty Labs', 'Unafraid Studio', 'Afraid Not Inc', 'Fraise des Bois', 'Fraises Deluxe', 'Les Frais Généraux', 'FRAIS', 'FRAISE', 'Rafraîchir SARL', 'Effraie Studio', 'Frailecillo SL', 'Fraintendimento', 'Fräulein Labs', 'Freia AG', 'Frair GmbH', 'Fran & Ira', 'Fra Angelico', 'Ana Developer', 'Afra Inc', 'AFRA Inc', 'Fairway Ltd', 'Farai Moyo', 'Frank Raimondi', 'Fraile', 'Frais Labs', 'FraisLabs', 'FRAISLabs'],
  // the names the round 4 brief named as passing
  brief: ['Fraisse', 'Fraioli', 'Fraipont', 'Fraiture', 'Frain', 'Fraim', 'Fraizer', 'Frair', 'Frailecillo', 'Fraintendimento', 'frail', 'frais', 'fraiser', 'unafraidly', 'rafraichir', 'effraie'],
  // the same names in capitals, as a company register writes them, still pass (review of round 4)
  capitals: ['FRAISSE CONSEIL', 'FRAIOLI', 'FRAIPONT', 'FRAITURE', 'FRAIN', 'FRAIM', 'FRAIZER GROUP', 'FRAIR GMBH', 'FRAILTY', 'FRAISIER', 'FRAICHEUR', 'FRAILEY & SONS', 'FRAISES', 'FRAILECILLO SL'],
  // Round 5 (KN5-5): a surname that ends with the letters, written in lower case after its capital.
  round5: ['Safrai', 'safrai', 'Safrai Consulting', "Ze'ev Safrai", 'Ze’ev Safrai', 'Shmuel Safrai', 'Ben Safrai', 'Shafrai', 'Kafrai', 'Safrai Labs', 'SafraiLabs'],
};

describe('the validators\' names (rounds 3 and 4)', () => {
  for (const [group, list] of Object.entries(TESTER_SPOOFS)) it.each(list)(`${group}: %j reads as FRAI`, (n) => expect(looksLikeFrai(n)).toBe(true));
  for (const [group, list] of Object.entries(TESTER_NAMES)) it.each(list)(`${group}: %j does not`, (n) => expect(looksLikeFrai(n)).toBe(false));
  it('a word made of FRAI and a word people put next to a brand reads as FRAI; FRAI and other letters does not', () => {
    for (const w of ['test', 'tested', 'testing', 'check', 'checked', 'checks', 'lab', 'labs', 'ai', 'verified', 'verify', 'seal', 'sealed', 'sign', 'signed', 'cert', 'certified', 'approved', 'trust', 'trusted', 'official', 'team', 'report', 'reports', 'score', 'inc', 'ltd', 'io', 'hq', 'app', 'safe', 'secure', 'audit', 'audited', 'compliance', 'compliant',
      'tests', 'checker', 'seals', 'signs', 'certs', 'approval', 'approvals', 'corp', 'group', 'gmbh', 'llc', 'plc', 'pro', 'hub', 'audits', 'okay', 'cc', 'claim', 'claims', 'gate', 'core', 'kit', 'evidence']) {
      expect(looksLikeFrai(`frai${w}`)).toBe(true);
      expect(looksLikeFrai(`FRAI${w.toUpperCase()}`)).toBe(true);
      expect(looksLikeFrai(`${w}frai`)).toBe(true);
      expect(looksLikeFrai(`x${w}fraix`)).toBe(true);
      expect(looksLikeFrai(`xfrai${w}x`)).toBe(true);
    }
    for (const n of ['fraiture', 'fraioli', 'fraisse', 'fraipont', 'frain', 'fraim', 'frair', 'xfraix', 'unafraid', 'refrain']) expect(looksLikeFrai(n)).toBe(false);
    // One or more such words in a row after FRAI read as FRAI too; letters that only start one do not.
    for (const n of ['frailabsinc', 'FRAITESTEDOK', 'fraiclaimkit']) expect(looksLikeFrai(n)).toBe(true);
    for (const n of ['FRAILABSX', 'fraiclai']) expect(looksLikeFrai(n)).toBe(false);
    // Since round 7 a vouching stem anywhere counts, whatever follows it.
    expect(looksLikeFrai('fraitestx')).toBe(true);
  });
  it('a stroke reads as I only next to a letter', () => {
    expect(looksLikeFrai('FRA|')).toBe(true);
    expect(looksLikeFrai('FRA〡')).toBe(true);
    expect(looksLikeFrai('Acme | AI')).toBe(false);
  });
});

describe('names that read as FRAI', () => {
  const SPOOFS = ['FRAI', 'FRAl', 'FRАI', 'F.R.A.I.', 'Fraì', 'FRAI\u200b', 'Frai Labs', 'Tested by FRAI', 'frai.cc Labs', 'F R A I', 'ＦＲＡＩ', 'FRΑΙ',
    // split across words, other scripts, symbols and prefixes (review)
    'FRA I', 'FR AI', 'F RAI', 'FRΛI', '\ua4dd\ua4e3\ua4ee\ua4f2', '\u15b4\u1587\u15e9I', 'FRA\u01c0', '\u{1d405}\u{1d411}\u{1d400}\u{1d408}', 'FRAI-tested', 'FRAIcheck', 'FR4I',
    // camel case and words that start with "frai" (validator round 2, KX-3)
    'TestedByFRAI', 'FraiCheck', 'fraiCheck', 'sFRAI', 'ByFRAI', 'Fraicheck', 'fraicheck', 'FRAlcheck', 'MyFraiLabs', 'FRAILabs',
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
    'TESTEDBYFRAI', 'SFRAI', 'TRUSTFRAI', 'BYFRAI', 'XFRAI', 'MYFRAI', '2FRAI', '360FRAI', 'AFRAI', 'trustfrai', 'testedbyfrai', 'FRAITESTED', 'TrustFRAIcheck'];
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
    '张伟科技', '東京AI', 'スーパーAI', '서울AI', 'محمد للتقنية', 'شركة الفارابي', 'ישראל AI', 'יוסף ופרא', '이수아 AI', '丨AI', 'سارا', 'Китаї', 'Україна', 'Самураи', 'Ελληνική Εταιρεία', 'ΣAI Labs', 'Zoë Ünal', 'Ørsted AI', 'Łukasz AI', '🤖🤖AI',
    // words and names that start with or hold the letters and go on with other letters (round 4, KN-2)
    'Fraizer', 'Refrain', 'Refrained', 'Defrain', 'TeamFrailty', 'LabsFraise', 'Offrais Ltd', 'Fraiberg AG', 'Yahoo!', 'AT&T', 'Acme | AI', 'A | B Testing'];
  it.each(NAMES)('%j does not', (n) => expect(looksLikeFrai(n)).toBe(false));
  it.each(['TestedByFRAI', 'FraiCheck', 'fraiCheck', 'sFRAI', 'ByFRAI', 'Fraicheck', 'fraicheck', 'TESTEDBYFRAI', 'SFRAI', 'ƑRAI', 'FR∀I', 'FʀɑI', 'FRA\ua7ae', 'FRAIVALIDATED', 'fraireviewed', 'SAFRAI'])('verify rejects a self-tested file whose issuer is %j, and seal refuses the name', async (n) => {
    const v = verifyEvidence({ bytes: resigned((m) => (m.issuer.name = n)), fraiKeys: noKeys });
    expect(v.ok).toBe(false);
    expect(v.checks.find((c) => c.text.startsWith('Self-tested:')).detail).toMatch(/says FRAI/);
    await expect(sealEvidence({ results: [], runs: [], privatePem: pem(), issuer: { name: n } })).rejects.toThrow(/reads as FRAI/);
  });
  it.each(['Afraid Labs', 'Crème Fraîche', 'Frail Systems', 'Fraiser Consulting', 'Frailness Labs', 'FRAILCare', 'Frailey & Sons', 'Fraisier Patisserie', '東京AI', 'Safrai Consulting', "Ze'ev Safrai"])('verify accepts a self-tested file whose issuer is %j', (n) => {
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

// Round 7 (KN5-2, KN6-1): the word list let any unlisted vouching word through (FRAIAUDITOR,
// FRAIGUARD) and any listed word with one more word after it (FRAITESTEDAGENT). Now FRAI's letters
// anywhere plus a vouching stem anywhere else in the name read as FRAI.
describe('FRAI with a word that vouches for something (round 7)', () => {
  // [name, the word the refusal names]
  const REFUSED = [
    // the round 6 tester's names (KN5-2, KN6-1)
    ['FRAIAUDITOR', 'AUDITOR'], ['FRAIVERIFIER', 'VERIFIER'], ['FRAIVALIDATOR', 'VALIDATOR'], ['FRAIAPPROVING', 'APPROVING'], ['FRAICERTIFIES', 'CERTIFIES'],
    ['FRAITRUSTMARK', 'TRUSTMARK'], ['FRAISEALOFAPPROVAL', 'SEALOFAPPROVAL'], ['FRAIGUARD', 'GUARD'], ['FRAISHIELD', 'SHIELD'], ['FRAIENDORSING', 'ENDORSING'],
    ['Guardfrai', 'Guard'], ['FRAIAPPROVEDVENDOR', 'APPROVEDVENDOR'], ['FRAITESTEDAGENT', 'TESTEDAGENT'], ['FRAICERTIFIEDVENDOR', 'CERTIFIEDVENDOR'],
    ['FRAITESTEDX', 'TESTEDX'], ['CERTIFIEDBYFRAIVENDOR', 'CERTIFIEDBY'], ['fraicertifiedvendor', 'certifiedvendor'], ['FRAIVERIFIEDAGENT', 'VERIFIEDAGENT'],
    ['FRAITESTEDCO', 'TESTEDCO'], ['FRAICERTIFIEDBOT', 'CERTIFIEDBOT'], ['FRAITESTEDTOOLS', 'TESTEDTOOLS'],
    // a real name with FRAI's letters and a vouching word: the accepted trade-off
    ['Frain Security', 'Security'], ['Safrai Safety', 'Safety'], ['Fraioli Compliance', 'Compliance'], ['Fraisse Assurances', 'Assurances'], ['Frain Badger', 'Badger'],
    // EU forms
    ['FRAIZERTIFIZIERT', 'ZERTIFIZIERT'], ['FRAIGEPRÜFT', 'GEPRÜFT'], ['Fraipont Approuvé', 'Approuvé'], ['Fraisse Homologué', 'Homologué'], ['FRAIGARANTIE', 'GARANTIE'],
    ['Fraioli Certificato', 'Certificato'], ['Fraisse Vérifié', 'Vérifié'], ['FRAIGOEDGEKEURD', 'GOEDGEKEURD'], ['FRAIZWERYFIKOWANY', 'ZWERYFIKOWANY'], ['Frain Sécurité', 'Sécurité'],
    // more English stems, before and after, run together or apart
    ['FRAIVOUCHED', 'VOUCHED'], ['FRAIWARRANTY', 'WARRANTY'], ['FRAIREVIEWBOARD', 'REVIEWBOARD'], ['FRAICHECKPOINT', 'CHECKPOINT'], ['Inspector Fraisse', 'Inspector'],
    ['Fraisse Trusted Vendor', 'Trusted'], ['Accredited Fraisse', 'Accredited'], ['Fraisse-Endorsement', 'Endorsement'], ['FRAISIGNEDBUILD', 'SIGNEDBUILD'],
    // look-alikes, spacing and digits in the vouching word
    ['Fraisse TRU5TED', 'TRU5TED'], ['FRAITRU5TED', 'TRU5TED'], ['Frain $EAL', '$EAL'], ['Fraisse 7357', '7357'], ['Fraisse T.E.S.T', 'T.E.S.T'], ['Fraisse T✓E✓S✓T', 'T✓E✓S✓T'],
    ['Fraisse T\u0435\u0455t', 'T\u0435\u0455t'], ['Fraisse SEAI', 'SEAI'], ['Fraisse VAlIDATED', 'VAlIDATED'], ['Fraisse T€ST', 'T€ST'], ['Fraisse \u{1d412}\u{1d41e}\u{1d41c}\u{1d42e}\u{1d42b}\u{1d422}\u{1d42d}\u{1d432}', '\u{1d412}\u{1d41e}\u{1d41c}\u{1d42e}\u{1d42b}\u{1d422}\u{1d42d}\u{1d432}'],
    ['\u0191raisse Guard', 'Guard'], ['FRA\u0406SSE TRUST', 'TRUST'],
    // the round 7 review: a hyphen, apostrophe or dot inside the word, small capitals, more vouching words
    ['Frain Cer-tified', 'Cer-tified'], ['FRAIS VERI-FIED', 'VERI-FIED'], ['FRAIN SECU-RITY', 'SECU-RITY'], ['Frain Au-dited', 'Au-dited'], ['Fraisse Tru\u00b7sted', 'Tru\u00b7sted'],
    ["Frain Tru'sted", "Tru'sted"], ['Fraisse Te-sted', 'Te-sted'], ['Frain Cer-ti-fied', 'Cer-ti'], ['Frain \u1d1b\u1d07\ua731\u1d1b\u1d07\u1d05', '\u1d1b\u1d07\ua731\u1d1b\u1d07\u1d05'],
    ['FRAIN \ua731\u1d07\u1d04\u1d1c\u0280\u026a\u1d1b\u028f', '\ua731\u1d07\u1d04\u1d1c\u0280\u026a\u1d1b\u028f'], ['Frain \u1d20\u1d07\u0280\u026a\ua730\u026a\u1d07\u1d05', '\u1d20\u1d07\u0280\u026a\ua730\u026a\u1d07\u1d05'],
    ['Fraisse Recommended', 'Recommended'], ['Fraisse Registered', 'Registered'], ['Fraisse Accepted', 'Accepted'], ['Fraisse Confirmed', 'Confirmed'], ['Fraisse Genuine', 'Genuine'],
    ['Fraisse Authentic', 'Authentic'], ['Fraisse Cleared', 'Cleared'], ['Fraisse Kontrolliert', 'Kontrolliert'], ['Fraisse Gecontroleerd', 'Gecontroleerd'], ['Fraioli Controllato', 'Controllato'],
    ['Fraisse Contrôlé', 'Contrôlé'], ['Frain Sprawdzony', 'Sprawdzony'],
    // the second round 7 review: FRAI joined on after a split word, and joins written as dashes,
    // full-width or small forms, or with an invisible character beside them
    ['Cer-tified-Fraisse', 'Cer-tified'], ['Tes-ted-Fraisse', 'Tes-ted'], ['Sec-urity-Fraisse', 'Sec-urity'], ['Tru-sted-Frain', 'Tru-sted'], ['VERI-FIED\u00b7Fraisse', 'VERI-FIED'],
    ['Cer\uff0dtified Fraisse', 'Cer\uff0dtified'], ['Cer\ufe63tified Fraisse', 'Cer\ufe63tified'], ['Cer\u2024tified Fraisse', 'Cer\u2024tified'], ['Cer-\u00adtified Fraisse', 'Cer-\u00adtified'],
    ['Cer-\u200dtified Fraisse', 'Cer-\u200dtified'], ['Cer-\u034ftified Fraisse', 'Cer-\u034ftified'], ['Fraisse Tru\u2013sted', 'Tru\u2013sted'], ['Fraisse Tes\u2022ted', 'Tes\u2022ted'],
  ];
  it.each(REFUSED)('%j reads as FRAI, naming %j', (name, word) => {
    expect(looksLikeFrai(name)).toBe(true);
    expect(fraiNameReason(name)).toEqual({ word, stem: expect.any(String) });
  });
  // Every name allowed in rounds 3 to 6, and names that only hold a stem across two words.
  const ALLOWED = ['Fraisse', 'Fraioli', 'Fraipont', 'Fraiture', 'Frain', 'Fraim', 'Fraizer', 'Frair', 'Frailecillo', 'Fraintendimento', 'Fraiser Consulting', 'Frailness Labs', 'FRAILCare',
    'FRAISSE CONSEIL', 'frais', 'fraîcheur', 'unafraidly', 'Safrai', 'Safrai Consulting', "Ze'ev Safrai", 'Ze\u2019ev Safrai', 'Shmuel Safrai', 'Safrai Labs', 'Kafrai',
    '株式会社フライ', 'Фрай и партнёры', 'Φράι', '弗莱科技', 'فراي', 'פריי', '프라이 주식회사', 'ฟราย', 'फ्राई',
    'Fraioli Point Estates', 'Frain West Estates', 'Fraisse Coast Estate', 'Fraisse Coast-Estate', 'Fraioli Point-Estates', 'Fraile Segura', 'Fraile Rossello', 'Fraisse & Partners', 'Fraisse Design',
    "Fraisse O'Brien", 'Fraisse-Dupont', 'Fraisse \u1d05\u1d07\ua731\u026a\u0262\u0274', 'Fraisse Coast\u2013Estate', 'Fraisse\u2013Dupont', 'Dupont-Fraisse', 'Coast-Estate-Fraisse',
    'Fraisier Patisserie', 'Rafraîchissement Bar', 'Les Frais Généraux', 'Fraim Industries', 'Unafraid Studio', 'Fraiche Foods', 'Frailey & Sons', 'Fraisse 1937', 'Fraisse Celeste',
    'Trusted Systems', 'Acme Security', 'Ana Developer'];
  it.each(ALLOWED)('%j does not', (name) => {
    expect(looksLikeFrai(name)).toBe(false);
    expect(fraiNameReason(name)).toBe(null);
  });
  it('a name that reads as FRAI by itself names no word', () => {
    for (const n of ['FRAI', 'FRAI Security', 'TRUSTFRAI', 'FRAIVALIDATED', 'F.R.A.I.']) expect(fraiNameReason(n)).toEqual({ word: null });
  });
  it('the stems keep clear of every name the earlier rounds allow', () => {
    for (const list of [...Object.values(TESTER_NAMES)]) for (const n of list) expect(fraiNameReason(n)).toBe(null);
  });
  it('seal names the word and what to do; verify fails the file', async () => {
    await expect(sealEvidence({ results: [], runs: [], privatePem: pem(), issuer: { name: 'Frain Security' } })).rejects.toThrow(
      'the issuer name "Frain Security" holds the letters FRAI and the word "Security", so it reads as FRAI vouching for the test, but a self-tested file is signed with your own key; use a name without "Security"',
    );
    // verify names the word too (round 7 review), so the reader sees which word to drop.
    for (const [n, word] of [['FRAITESTEDAGENT', 'TESTEDAGENT'], ['Guardfrai', 'Guard'], ['FRAISEALOFAPPROVAL', 'SEALOFAPPROVAL']]) {
      const v = verifyEvidence({ bytes: resigned((m) => (m.issuer.name = n)), fraiKeys: noKeys });
      expect(v.ok).toBe(false);
      expect(v.checks.find((c) => c.text.startsWith('Self-tested:')).detail).toMatch(
        new RegExp(`^the issuer name "${n}" holds the letters FRAI and the word "${word}", so it reads as FRAI vouching for the test, but the file is signed with a developer's own key \\(ed25519:[0-9a-f]+\\), not a FRAI key$`),
      );
    }
  });
  it('reads a long name in time that grows with its length, not its square (round 7 review)', () => {
    for (const name of ['Fraisse '.repeat(3000), 'FRAISSE'.repeat(3000), `${'Fraisse '.repeat(3000)}Tested`, `${'Fraisse-'.repeat(3000)}x`]) {
      const t = performance.now();
      fraiNameReason(name);
      expect(performance.now() - t).toBeLessThan(1500);
    }
    expect(fraiNameReason(`${'Fraisse '.repeat(3000)}Tested`)).toEqual({ word: 'Tested', stem: 'test' });
    // Single letters in a long run, and very long words, neither slow nor overflow the stack.
    for (const name of ['x '.repeat(64000), 'F\u0180A\u0180'.repeat(130000), `Fraisse ${'a'.repeat(300000)}tested`]) {
      const t = performance.now();
      expect(() => fraiNameReason(name)).not.toThrow();
      expect(performance.now() - t).toBeLessThan(3000);
    }
  });
});
