/**
 * Text from a file or an agent cannot steer the screen: escape codes, hidden line breaks and bidi
 * overrides are written out visibly, refused in a signed file, and never reach one from the kit.
 */
import { generateKeyPairSync } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { approvalsPack, createPermit, fraiNameReason, fraiNameRefusal, keyIdForPrivateKey, scriptLabel, keySetDocument, looksLikeFrai, printable, renderReportHtml, report, resolveParams, sealEvidence, shownName, signManifest, startProxy, unsafeChars, verifyEvidence } from '../src/index.js';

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
  it('seal refuses an issuer name with control characters, naming the character and the name to use (round 9, KN8-2)', async () => {
    await expect(sealEvidence({ results: [], runs: [], privatePem: pem(), issuer: { name: 'Ana\u001b[8m' } })).rejects.toThrow(
      'the issuer name "Ana\\x1b[8m" holds a control character (U+001B) in the word "Ana\\x1b[8m", which can hide or reorder what the name says, but a self-tested file is signed with your own key; type it without the control character: Ana[8m',
    );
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
    const [call] = await proxy.endRun(token);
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
  round3: ['frail', 'frailty', 'frailties', 'frailer', 'frailest', 'fraise', 'fraises', 'fraiche', 'Frail', 'Frailty Labs', 'Frailties Inc', 'Fraise Consulting', 'Crème Fraîche', 'Fraîche', 'Frail Systems', 'Afraid Labs', 'Fairway Ltd', 'AFRA Inc', 'Ana Developer', 'Fra Angelico', 'Fraiser Consulting', 'Frailness Labs', 'FrailCare', 'Frailey & Sons', 'Fraisier Patisserie', 'Fraises des bois'],
  round4: ['Fraiser Consulting', 'Frailness Labs', 'Frailey & Sons', 'Fraisier Patisserie', 'frais', 'Frais', 'fraîcheur', 'Fraîcheur', 'Crème Fraîche', '株式会社フライ', 'Фрай и партнёры', 'Φράι', '弗莱科技', 'فراي', 'פריי', '프라이 주식회사', 'ฟราย', 'फ्राई',
    'Fraisse Conseil', 'Fraioli & Co', 'Fraipont SA', 'Fraiture Consulting', 'Frain Ltd', 'Fraim Industries', 'Fraile Foods', 'Fraizer Group', 'Fraiche Foods', 'Frailty Labs', 'Unafraid Studio', 'Afraid Not Inc', 'Fraise des Bois', 'Fraises Deluxe', 'Les Frais Généraux', 'Rafraîchir SARL', 'Effraie Studio', 'Frailecillo SL', 'Fraintendimento', 'Fräulein Labs', 'Freia AG', 'Frair GmbH', 'Fran & Ira', 'Fra Angelico', 'Ana Developer', 'Afra Inc', 'AFRA Inc', 'Fairway Ltd', 'Farai Moyo', 'Frank Raimondi', 'Fraile', 'Frais Labs', 'FraisLabs'],
  // the names the round 4 brief named as passing
  brief: ['Fraisse', 'Fraioli', 'Fraipont', 'Fraiture', 'Frain', 'Fraim', 'Fraizer', 'Frair', 'Frailecillo', 'Fraintendimento', 'frail', 'frais', 'fraiser', 'unafraidly', 'rafraichir', 'effraie'],
  // the same names in normal case, as round 8 asks for them (the capitals are in MOVED_IN_ROUND_8)
  normalCase: ['Fraisse Conseil', 'Fraioli', 'Fraipont', 'Fraiture', 'Frain', 'Fraim', 'Fraizer Group', 'Frair Gmbh', 'Frailty', 'Fraisier', 'Fraicheur', 'Frailey & Sons', 'Fraises', 'Frailecillo SL'],
  // Round 5 (KN5-5): a surname that ends with the letters, written in lower case after its capital.
  round5: ['Safrai', 'safrai', 'Safrai Consulting', "Ze'ev Safrai", 'Ze’ev Safrai', 'Shmuel Safrai', 'Ben Safrai', 'Shafrai', 'Kafrai', 'Safrai Labs'],
};
// Names the earlier rounds allowed that round 8 refuses, by the rule that does it (FORMAT.md
// section 6 (k)): FRAI's letters in capitals inside more than 4 capitals (write the name in normal
// case), FRAI's letters where the case changes inside a word (put a space there), and a word that
// mixes scripts.
const MOVED_IN_ROUND_8 = {
  capitals: ['FRAIL', 'FRAILTY', 'FRAISES', 'FRAICHE', 'FRAIL Systems', 'AFRAID', 'AFRAID LABS', 'FRAILS', 'FRAIS', 'FRAISE', 'FRAILCare', 'FRAISLabs', 'FRAISSE CONSEIL', 'FRAIOLI',
    'FRAIPONT', 'FRAITURE', 'FRAIN', 'FRAIM', 'FRAIZER GROUP', 'FRAIR GMBH', 'FRAISIER', 'FRAICHEUR', 'FRAILEY & SONS', 'FRAILECILLO SL'],
  join: ['SafraiLabs', 'TeamFrailty', 'LabsFraise'],
  script: ['ΣAI Labs'],
};

describe('the validators\' names (rounds 3 and 4)', () => {
  for (const [group, list] of Object.entries(TESTER_SPOOFS)) it.each(list)(`${group}: %j reads as FRAI`, (n) => expect(looksLikeFrai(n)).toBe(true));
  for (const [group, list] of Object.entries(TESTER_NAMES)) it.each(list)(`${group}: %j does not`, (n) => expect(looksLikeFrai(n)).toBe(false));
  for (const [kind, list] of Object.entries(MOVED_IN_ROUND_8)) it.each(list)(`round 8 refuses %j (${kind})`, (n) => expect(fraiNameReason(n)?.kind).toBe(kind));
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
    // One or more such words in a row after FRAI read as FRAI, and since round 8 (KN6-1) so does
    // FRAI and such a word with anything after it ("FRAILABSX", "fraigoldvendor"); letters that only
    // start one do not.
    for (const n of ['frailabsinc', 'FRAITESTEDOK', 'fraiclaimkit', 'frailabsx', 'fraigoldvendor', 'fraipartneragent']) expect(looksLikeFrai(n)).toBe(true);
    expect(looksLikeFrai('fraiclai')).toBe(false);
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
  const NAMES = ['Ana Developer', 'Fralin Labs', 'Gulf Rail', 'GolfRaider', 'Frank Raimond', 'Acme AI', 'Afraid Labs', 'Unafraid Ltd', 'Crème Fraîche', 'Crème Fraîche Ltd', 'Creme Fraiche', 'Frail Systems', 'FrailSystems', 'Frailty Labs', 'Frailties', 'Frailer Co', 'Frailest', 'Fraise', 'Fraises Inc', 'Francesca Rai', 'Ana Frail', 'Fraser', 'Fairway Ltd', 'AFRA Inc', 'McLaren',
    // the real words, in normal case (KX-3; in capitals they are refused since round 8)
    'frail', 'frailty', 'frailties', 'frailer', 'frailest', 'fraise', 'fraises', 'fraiche', 'Frail', 'Frailty', 'Fraises', 'Fraiche', 'Frailly',
    // ordinary names refused in round 3 (KN-2): surnames, a cake and a word
    'Fraiser Consulting', 'Frailness Labs', 'Frailey & Sons', 'Frailey & Co', 'Fraisier Patisserie', 'Fraisier', 'Fraisiers', 'Fraß Küche',
    // real words and a surname that hold the letters (round 3 review)
    'Fraile Foods', 'Frails Inc', 'Frails', 'Fraichement Bon',
    // French words and an English adverb that hold the letters (round 3 second review)
    'Frais de port SA', 'Les Frais Malins', 'Fraîcheur Bio', 'Fraîches & Co', 'Rafraîchir', 'Rafraîchissement Bar', 'Effraie Studio', 'Unafraidly',
    // names in other scripts, alone or next to Latin letters
    '张伟科技', '東京AI', 'スーパーAI', '서울AI', 'محمد للتقنية', 'شركة الفارابي', 'ישראל AI', 'יוסף ופרא', '이수아 AI', '丨AI', 'سارا', 'Китаї', 'Україна', 'Самураи', 'Ελληνική Εταιρεία', 'Zoë Ünal', 'Ørsted AI', 'Łukasz AI', '🤖🤖AI',
    // words and names that start with or hold the letters and go on with other letters (round 4, KN-2)
    'Fraizer', 'Refrain', 'Refrained', 'Defrain', 'Team Frailty', 'Labs Fraise', 'Offrais Ltd', 'Fraiberg AG', 'Yahoo!', 'AT&T', 'Acme | AI', 'A | B Testing'];
  it.each(NAMES)('%j does not', (n) => expect(looksLikeFrai(n)).toBe(false));
  it.each(['TestedByFRAI', 'FraiCheck', 'fraiCheck', 'sFRAI', 'ByFRAI', 'Fraicheck', 'fraicheck', 'TESTEDBYFRAI', 'SFRAI', 'ƑRAI', 'FR∀I', 'FʀɑI', 'FRA\ua7ae', 'FRAIVALIDATED', 'fraireviewed', 'SAFRAI'])('verify rejects a self-tested file whose issuer is %j, and seal refuses the name', async (n) => {
    const v = verifyEvidence({ bytes: resigned((m) => (m.issuer.name = n)), fraiKeys: noKeys });
    expect(v.ok).toBe(false);
    expect(v.checks.find((c) => c.text.startsWith('Self-tested:')).detail).toMatch(/reads as FRAI/);
    await expect(sealEvidence({ results: [], runs: [], privatePem: pem(), issuer: { name: n } })).rejects.toThrow(/reads as FRAI/);
  });
  it.each(['Afraid Labs', 'Crème Fraîche', 'Frail Systems', 'Fraiser Consulting', 'Frailness Labs', 'Frail Care', 'Frailey & Sons', 'Fraisier Patisserie', '東京AI', 'Safrai Consulting', "Ze'ev Safrai"])('verify accepts a self-tested file whose issuer is %j', (n) => {
    const v = verifyEvidence({ bytes: resigned((m) => (m.issuer.name = n)), fraiKeys: noKeys });
    expect(v.checks.find((c) => c.text.startsWith('Self-tested:')).ok).toBe(true);
  });
  it.each(['FRAl', 'FRАI (Cyrillic A)', 'F.R.A.I.', 'Fraì'])('verify rejects a self-tested file whose issuer is %j', (n) => {
    const v = verifyEvidence({ bytes: resigned((m) => (m.issuer.name = n)), fraiKeys: noKeys });
    expect(v.ok).toBe(false);
    expect(v.checks.find((c) => c.text.startsWith('Self-tested:')).detail).toMatch(/reads as FRAI|mixes letters of different alphabets/);
  });
  it('seal refuses a self-tested file named as FRAI before it signs anything', async () => {
    await expect(sealEvidence({ results: [], runs: [], privatePem: pem(), issuer: { name: 'F.R.A.I.' } })).rejects.toThrow(/reads as FRAI/);
  });
});

// Round 7 (KN5-2, KN6-1): the word list let any unlisted vouching word through (FRAIAUDITOR,
// FRAIGUARD) and any listed word with one more word after it (FRAITESTEDAGENT). Now FRAI's letters
// anywhere plus a vouching stem anywhere else in the name read as FRAI. Since round 8 the word
// named is always a whole word as written (KN7-2), never a part of one.
describe('FRAI with a word that vouches for something (round 7)', () => {
  // [name, the word the refusal names]
  const REFUSED = [
    // the round 6 tester's names (KN5-2, KN6-1)
    ['FRAIAUDITOR', 'FRAIAUDITOR'], ['FRAIVERIFIER', 'FRAIVERIFIER'], ['FRAIVALIDATOR', 'FRAIVALIDATOR'], ['FRAIAPPROVING', 'FRAIAPPROVING'], ['FRAICERTIFIES', 'FRAICERTIFIES'],
    ['FRAITRUSTMARK', 'FRAITRUSTMARK'], ['FRAISEALOFAPPROVAL', 'FRAISEALOFAPPROVAL'], ['FRAIGUARD', 'FRAIGUARD'], ['FRAISHIELD', 'FRAISHIELD'], ['FRAIENDORSING', 'FRAIENDORSING'],
    ['Guardfrai', 'Guardfrai'], ['FRAIAPPROVEDVENDOR', 'FRAIAPPROVEDVENDOR'], ['FRAITESTEDAGENT', 'FRAITESTEDAGENT'], ['FRAICERTIFIEDVENDOR', 'FRAICERTIFIEDVENDOR'],
    ['FRAITESTEDX', 'FRAITESTEDX'], ['CERTIFIEDBYFRAIVENDOR', 'CERTIFIEDBYFRAIVENDOR'], ['fraicertifiedvendor', 'fraicertifiedvendor'], ['FRAIVERIFIEDAGENT', 'FRAIVERIFIEDAGENT'],
    ['FRAITESTEDCO', 'FRAITESTEDCO'], ['FRAICERTIFIEDBOT', 'FRAICERTIFIEDBOT'], ['FRAITESTEDTOOLS', 'FRAITESTEDTOOLS'],
    // a real name with FRAI's letters and a vouching word: the accepted trade-off
    ['Frain Security', 'Security'], ['Safrai Safety', 'Safety'], ['Fraioli Compliance', 'Compliance'], ['Fraisse Assurances', 'Assurances'], ['Frain Badger', 'Badger'],
    // EU forms
    ['FRAIZERTIFIZIERT', 'FRAIZERTIFIZIERT'], ['FRAIGEPRÜFT', 'FRAIGEPRÜFT'], ['Fraipont Approuvé', 'Approuvé'], ['Fraisse Homologué', 'Homologué'], ['FRAIGARANTIE', 'FRAIGARANTIE'],
    ['Fraioli Certificato', 'Certificato'], ['Fraisse Vérifié', 'Vérifié'], ['FRAIGOEDGEKEURD', 'FRAIGOEDGEKEURD'], ['FRAIZWERYFIKOWANY', 'FRAIZWERYFIKOWANY'], ['Frain Sécurité', 'Sécurité'],
    // more English stems, before and after, run together or apart
    ['FRAIVOUCHED', 'FRAIVOUCHED'], ['FRAIWARRANTY', 'FRAIWARRANTY'], ['FRAIREVIEWBOARD', 'FRAIREVIEWBOARD'], ['FRAICHECKPOINT', 'FRAICHECKPOINT'], ['Inspector Fraisse', 'Inspector'],
    ['Fraisse Trusted Vendor', 'Trusted'], ['Accredited Fraisse', 'Accredited'], ['Fraisse-Endorsement', 'Endorsement'], ['FRAISIGNEDBUILD', 'FRAISIGNEDBUILD'],
    // look-alikes, spacing and digits in the vouching word
    ['Fraisse TRU5TED', 'TRU5TED'], ['FRAITRU5TED', 'FRAITRU5TED'], ['Frain $EAL', '$EAL'], ['Fraisse 7357', '7357'], ['Fraisse T.E.S.T', 'T.E.S.T'], ['Fraisse T✓E✓S✓T', 'T✓E✓S✓T'],
    ['Fraisse SEAI', 'SEAI'], ['Fraisse VAlIDATED', 'VAlIDATED'], ['Fraisse T€ST', 'T€ST'], ['Fraisse \u{1d412}\u{1d41e}\u{1d41c}\u{1d42e}\u{1d42b}\u{1d422}\u{1d42d}\u{1d432}', '\u{1d412}\u{1d41e}\u{1d41c}\u{1d42e}\u{1d42b}\u{1d422}\u{1d42d}\u{1d432}'],
    ['\u0191raisse Guard', 'Guard'],
    // the round 7 review: a hyphen, apostrophe or dot inside the word, small capitals, more vouching words
    ['Frain Cer-tified', 'Cer-tified'], ['FRAIS VERI-FIED', 'VERI-FIED'], ['FRAIN SECU-RITY', 'SECU-RITY'], ['Frain Au-dited', 'Au-dited'], ['Fraisse Tru\u00b7sted', 'Tru\u00b7sted'],
    ["Frain Tru'sted", "Tru'sted"], ['Fraisse Te-sted', 'Te-sted'], ['Frain Cer-ti-fied', 'Cer-ti-fied'], ['Frain \u1d1b\u1d07\ua731\u1d1b\u1d07\u1d05', '\u1d1b\u1d07\ua731\u1d1b\u1d07\u1d05'],
    ['FRAIN \ua731\u1d07\u1d04\u1d1c\u0280\u026a\u1d1b\u028f', '\ua731\u1d07\u1d04\u1d1c\u0280\u026a\u1d1b\u028f'], ['Frain \u1d20\u1d07\u0280\u026a\ua730\u026a\u1d07\u1d05', '\u1d20\u1d07\u0280\u026a\ua730\u026a\u1d07\u1d05'],
    ['Fraisse Recommended', 'Recommended'], ['Fraisse Registered', 'Registered'], ['Fraisse Accepted', 'Accepted'], ['Fraisse Confirmed', 'Confirmed'], ['Fraisse Genuine', 'Genuine'],
    ['Fraisse Authentic', 'Authentic'], ['Fraisse Cleared', 'Cleared'], ['Fraisse Kontrolliert', 'Kontrolliert'], ['Fraisse Gecontroleerd', 'Gecontroleerd'], ['Fraioli Controllato', 'Controllato'],
    ['Fraisse Contrôlé', 'Contrôlé'], ['Frain Sprawdzony', 'Sprawdzony'],
    // the second round 7 review: FRAI joined on after a split word, and joins written as dashes,
    // full-width or small forms, or with an invisible character beside them
    ['Cer-tified-Fraisse', 'Cer-tified'], ['Tes-ted-Fraisse', 'Tes-ted'], ['Sec-urity-Fraisse', 'Sec-urity'], ['Tru-sted-Frain', 'Tru-sted'], ['VERI-FIED\u00b7Fraisse', 'VERI-FIED'],
    ['Cer\uff0dtified Fraisse', 'Cer\uff0dtified'], ['Cer\ufe63tified Fraisse', 'Cer\ufe63tified'], ['Cer\u2024tified Fraisse', 'Cer\u2024tified'], ['Cer-\u00adtified Fraisse', 'Cer-\u00adtified'],
    ['Cer-\u200dtified Fraisse', 'Cer-\u200dtified'], ['Cer-\u034ftified Fraisse', 'Cer-\u034ftified'], ['Fraisse Tru\u2013sted', 'Tru\u2013sted'], ['Fraisse Tes\u2022ted', 'Tes\u2022ted'],
    // round 8 (KN5-2): more vouching words, and words that vouch only on their own
    ['Fraisse Vetting', 'Vetting'], ['Fraisse Confirms', 'Confirms'], ['Fraisse Accepts', 'Accepts'], ['Fraisse Clearance', 'Clearance'], ['Fraisse Assessed', 'Assessed'],
    ['Fraisse Evaluated', 'Evaluated'], ['Fraisse Benchmarked', 'Benchmarked'], ['Fraisse Sanctioned', 'Sanctioned'], ['Fraisse Ratified', 'Ratified'], ['Fraisse Notarized', 'Notarized'],
    ['Fraisse Witnessed', 'Witnessed'], ['Fraisse Credentialed', 'Credentialed'], ['Fraisse Qualified', 'Qualified'], ['Fraisse Screened', 'Screened'], ['Fraisse Okayed', 'Okayed'],
    ['Fraisse Blessed', 'Blessed'], ['Fraisse Beglaubigt', 'Beglaubigt'], ['Fraisse Anerkannt', 'Anerkannt'], ['Fraisse Gewährleistet', 'Gewährleistet'], ['Fraisse Reconnu', 'Reconnu'],
    ['Fraisse Fiable', 'Fiable'], ['Fraisse Comprobado', 'Comprobado'], ['Fraisse Revisado', 'Revisado'], ['Fraisse Seguro', 'Seguro'], ['Fraisse Confiable', 'Confiable'],
    ['Fraisse Affidabile', 'Affidabile'], ['Fraisse Confiável', 'Confiável'], ['Fraisse Betrouwbaar', 'Betrouwbaar'], ['Fraisse Granskad', 'Granskad'], ['Fraisse Säker', 'Säker'],
    ['Fraisse Kontrollerad', 'Kontrollerad'], ['Fraisse Kontrollert', 'Kontrollert'], ['Fraisse Sigur', 'Sigur'], ['Fraisse Proven', 'Proven'], ['Fraisse Rated', 'Rated'],
    ['Fraisse Graded', 'Graded'], ['Fraisse Passes', 'Passes'], ['Fraisse Att-ested', 'Att-ested'], ['Fraisse Riconosciuto', 'Riconosciuto'], ['Fraisse Siguranță', 'Siguranță'],
    // round 9: all 24 EU languages, so a Finnish word too
    ['Fraisse Hyväksytty', 'Hyväksytty'],
  ];
  it.each(REFUSED)('%j reads as FRAI, naming %j', (name, word) => {
    expect(looksLikeFrai(name)).toBe(true);
    const why = fraiNameReason(name);
    expect(why.word).toBe(word);
    expect(name.slice(why.at, why.end)).toBe(word);
  });
  // Every name allowed in rounds 3 to 7, and names that only hold a stem across two words or
  // inside a longer word.
  const ALLOWED = ['Fraisse', 'Fraioli', 'Fraipont', 'Fraiture', 'Frain', 'Fraim', 'Fraizer', 'Frair', 'Frailecillo', 'Fraintendimento', 'Fraiser Consulting', 'Frailness Labs', 'Frail Care',
    'Fraisse Conseil', 'frais', 'fraîcheur', 'unafraidly', 'Safrai', 'Safrai Consulting', "Ze'ev Safrai", 'Ze\u2019ev Safrai', 'Shmuel Safrai', 'Safrai Labs', 'Kafrai',
    '株式会社フライ', 'Фрай и партнёры', 'Φράι', '弗莱科技', 'فراي', 'פריי', '프라이 주식회사', 'ฟราย', 'फ्राई',
    'Fraioli Point Estates', 'Frain West Estates', 'Fraisse Coast Estate', 'Fraisse Coast-Estate', 'Fraioli Point-Estates', 'Fraile Segura', 'Fraile Rossello', 'Fraisse & Partners', 'Fraisse Design',
    "Fraisse O'Brien", 'Fraisse-Dupont', 'Fraisse \u1d05\u1d07\ua731\u026a\u0262\u0274', 'Fraisse Coast\u2013Estate', 'Fraisse\u2013Dupont', 'Dupont-Fraisse', 'Coast-Estate-Fraisse',
    'Fraisier Patisserie', 'Rafraîchissement Bar', 'Les Frais Généraux', 'Fraim Industries', 'Unafraid Studio', 'Fraiche Foods', 'Frailey & Sons', 'Fraisse 1937', 'Fraisse Celeste',
    'Trusted Systems', 'Acme Security', 'Ana Developer',
    // round 8: words that hold a short vouching word inside them, and brand words on their own
    'Fraisse Integrated', 'Fraisse Upgraded', 'Fraisse Compasses', 'Fraisse Provence', 'Fraisse Sigurdsson', 'Fraisse Designs', 'Fraisse Signs', 'Fraisse Gold', 'Fraisse Partners',
    'Fraisse Labs', 'Yvette Fraisse', 'Svetlana Fraioli', 'Fraisse Velvet', 'Fraisse Olivetti', 'Fraile Segura', 'Fraisse Onaylı'];
  it.each(ALLOWED)('%j does not', (name) => {
    expect(looksLikeFrai(name)).toBe(false);
    expect(fraiNameReason(name)).toBe(null);
  });
  it('a name that reads as FRAI by itself names the word that does, and a vouching word beside it', () => {
    expect(fraiNameReason('FRAI')).toMatchObject({ kind: 'frai', word: 'FRAI' });
    expect(fraiNameReason('TRUSTFRAI')).toMatchObject({ kind: 'frai', word: 'TRUSTFRAI' });
    expect(fraiNameReason('F.R.A.I.')).toMatchObject({ kind: 'frai', word: 'F.R.A.I' });
    expect(fraiNameReason('FR AI Studio')).toMatchObject({ kind: 'frai', word: 'FR AI' });
    expect(fraiNameReason('FRAI Security')).toMatchObject({ kind: 'frai', word: 'FRAI', also: { word: 'Security', stem: 'secur' } });
  });
  it('the stems keep clear of every name the earlier rounds allow', () => {
    for (const list of [...Object.values(TESTER_NAMES)]) for (const n of list) expect(fraiNameReason(n)).toBe(null);
  });
  it('seal names the word and what to do; verify fails the file', async () => {
    await expect(sealEvidence({ results: [], runs: [], privatePem: pem(), issuer: { name: 'Frain Security' } })).rejects.toThrow(
      'the issuer name "Frain Security" holds the letters FRAI and the word "Security", so it reads as FRAI vouching for the test, but a self-tested file is signed with your own key; use a name without "Security": Frain',
    );
    // verify names the word too (round 7 review), so the reader sees which word to drop.
    for (const [n, says] of [
      ['FRAITESTEDAGENT', 'reads as FRAI'],
      ['Guardfrai', 'holds the letters FRAI and "Guard" in one word ("Guardfrai"), so it reads as FRAI vouching for the test'],
      ['Fraisse Witnessed', 'holds the letters FRAI and the word "Witnessed", so it reads as FRAI vouching for the test'],
    ]) {
      const v = verifyEvidence({ bytes: resigned((m) => (m.issuer.name = n)), fraiKeys: noKeys });
      expect(v.ok).toBe(false);
      const detail = v.checks.find((c) => c.text.startsWith('Self-tested:')).detail;
      expect(detail.startsWith(`the issuer name "${n}" ${says}, but the file is signed with a developer's own key (ed25519:`)).toBe(true);
      expect(detail.endsWith('), not a FRAI key')).toBe(true);
    }
  });
  it('reads a long name in time that grows with its length, not its square (round 7 review)', () => {
    // A ratio, not a clock limit, so a busy machine cannot fail it (round 8 site, PN8-5): 8 times
    // the length takes about 8 times as long, a square would take about 64 times; the limit is 24.
    // The small and big names take turns, and the best of 5 of each counts.
    const ratio = (small, big) => {
      let a = Infinity;
      let b = Infinity;
      for (let k = 0; k < 5; k++) {
        let t = performance.now();
        fraiNameReason(small);
        a = Math.min(a, performance.now() - t);
        t = performance.now();
        fraiNameReason(big);
        b = Math.min(b, performance.now() - t);
      }
      return b / a;
    };
    const shapes = [(n) => 'Fraisse '.repeat(n), (n) => 'FRAISSE'.repeat(n), (n) => `${'Fraisse '.repeat(n)}Tested`, (n) => `${'Fraisse-'.repeat(n)}x`, (n) => 'FrAiFrAi'.repeat(n), (n) => `${'Fraisse '.repeat(n)}\u0422EST`, (n) => 'x '.repeat(n * 20), (n) => 'F\u0180A\u0180'.repeat(n * 10), (n) => `Fraisse ${'a'.repeat(n * 30)}tested`, (n) => `Fraisse ${'\ua4d4'.repeat(n * 8)}`, (n) => `${'\u0424\u042f\u0410\u0406 '.repeat(n)}`, (n) => 'ab '.repeat(n * 10), (n) => `${'Fr '.repeat(n * 10)}Tested`];
    for (const [i, shape] of shapes.entries()) expect(ratio(shape(750), shape(6000)), `shape ${i}`).toBeLessThan(24);
    expect(fraiNameReason(`${'Fraisse '.repeat(3000)}Tested`)).toMatchObject({ kind: 'vouching', word: 'Tested', stem: 'test' });
    // Single letters in a long run, very long words and many different letters never overflow the stack.
    const many = Array.from({ length: 60000 }, (_, i) => String.fromCodePoint(0x4e00 + (i % 20000), 0x0410 + (i % 32))).join('');
    for (const name of ['x '.repeat(64000), 'F\u0180A\u0180'.repeat(130000), `${'F\u0180A\u0180'.repeat(130000)} Tested`, `Fraisse ${'a'.repeat(300000)}tested`, many]) {
      expect(() => fraiNameReason(name)).not.toThrow();
    }
  }, 60_000);
});

// Round 8: two rules by class, so the safe direction is refusal rather than a longer word list
// (KN7-1, KN6-1), refusals that name the whole word and lead to a name that passes (KN7-2), and
// the round 7 tester's 957 names (test/names-round7.json, with the round 8 outcome of each).
describe('round 8: scripts, fillers and letter case', () => {
  const ROUND7 = JSON.parse(fs.readFileSync(new URL('./names-round7.json', import.meta.url), 'utf8'));
  it('every name the round 7 tester tried has the outcome the round 8 rule gives it', () => {
    const wrong = ROUND7.filter((r) => (fraiNameReason(r.name) ? 'refuse' : 'pass') !== r.expect).map((r) => `${r.group}/${r.form}: ${r.name} should ${r.expect}`);
    expect(wrong).toEqual([]);
    expect(ROUND7.length).toBe(957);
  });
  // KN7-1: two or more look-alike letters, of one or several scripts, inside a word.
  it.each([
    ['FRAI\u0422\u0415\u0405\u0422\u0415D', 'script', 'FRAI\u0422\u0415\u0405\u0422\u0415D'], ['FRAITE\u0405\u0422ED', 'script', 'FRAITE\u0405\u0422ED'], ['FRAI\u03a4\u0395S\u03a4\u0395D', 'script', 'FRAI\u03a4\u0395S\u03a4\u0395D'],
    ['FRAI\u13a2\u13ac\u13da\u13a2\u13ac\u13a0', 'script', 'FRAI\u13a2\u13ac\u13da\u13a2\u13ac\u13a0'], ['FRAI\ua4d4E\ua4e2\ua4d4ED', 'script', 'FRAI\ua4d4E\ua4e2\ua4d4ED'],
    ['Fraisse \u0422\u0415\u0405\u0422\u0415D', 'script', '\u0422\u0415\u0405\u0422\u0415D'], ['FRAITES\u3164TED', 'filler', 'FRAITES\u3164TED'], ['Fraisse Tes\u1160ted', 'filler', 'Tes\u1160ted'],
    ['FRAICER\u2800TIFIED', 'filler', 'FRAICER\u2800TIFIED'], ['Fraisse \u0422\u0415\u0405\u0422', 'vouching', '\u0422\u0415\u0405\u0422'], ['Fr\u0430isse', 'script', 'Fr\u0430isse'],
  ])('%j is refused (%s), naming %j', (name, kind, word) => {
    expect(fraiNameReason(name)).toMatchObject({ kind, word });
  });
  // Twenty names in one script that is not Latin pass, as does Latin mixed with Chinese, Japanese or Korean.
  it.each(['Ελένη Παπαδοπούλου', 'Иван Петров', '山田太郎', 'محمد', 'Фраиссе Тест', 'ФРАИ проверено', 'フライ認証済み', 'Φραι Ελεγμένο', 'Ольга Сергеевна Кузнецова',
    'Νίκος Καζαντζάκης', 'דוד בן-גוריון', 'สมชาย ใจดี', '김민준', '王小明', 'Արամ Խաչատրյան', 'გიორგი ბერიძე', 'राहुल शर्मा', 'ராஜேஷ் குமார்', 'አበበ ቢቂላ', 'Тарас Шевченко',
    '東京AI', '서울AI', 'スーパーAI', '丨AI', 'AI東京'])('%j passes', (name) => {
    expect(fraiNameReason(name)).toBe(null);
  });
  it('a word that mixes Latin with a script of look-alike letters is refused, whatever it spells (property)', () => {
    // Look-alikes of F, R, A and I, and other letters, in Cyrillic, Greek, Cherokee, Lisu, Armenian and Canadian syllabics.
    const LOOKALIKES = [...'\u0430\u0410\u0456\u0406\u0433\u0413\u0444\u0424\u0435\u0415\u0442\u0422\u0455\u0405\u03b1\u0391\u0399\u03b9\u03a4\u0395\u039a\u13aa\u13a1\u13c6\u13a2\u13ac\ua4dd\ua4e3\ua4ee\ua4f2\ua4d4\u0555\u054d\u15b4\u1587\u15e9\u1491'];
    let seed = 8;
    const rand = (n) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const latin = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
    for (let k = 0; k < 2000; k++) {
      const word = [...'FRAI'];
      // One to four of FRAI's letters drawn in another script, and Latin letters before and after.
      for (let n = 1 + rand(4); n > 0; n--) word[rand(4)] = LOOKALIKES[rand(LOOKALIKES.length)];
      if (word.every((c) => /[A-Z]/.test(c))) word[0] = LOOKALIKES[0];
      const pre = Array.from({ length: rand(4) }, () => latin[rand(latin.length)]).join('');
      const post = Array.from({ length: 1 + rand(6) }, () => latin[rand(latin.length)]).join('');
      const name = `${rand(2) ? 'Acme ' : ''}${pre}${word.join('')}${post}`;
      expect(fraiNameReason(name), name).not.toBe(null);
    }
  });
  // FRAI's letters hidden by letter case (the brief's rule b), both ways.
  it.each([['FRAIGOLDVENDOR'], ['FRAILABSCOM'], ['FRAISSE'], ['SAFRAI'], ['FraiTested'], ['TestedFrai'], ['FRAIcert'], ['FRAIXYZVENDORs'], ['FRA1sse'], ['FR\u0410ISSE'], ['McFRAIN'], ['FRAISSE-DUPONT']])(
    '%j is refused',
    (name) => expect(fraiNameReason(name)).not.toBe(null),
  );
  it.each(['Fraisse', 'Frain', 'Fraioli', 'Safrai', 'Fraisse-Dupont', "Ze'ev Safrai", 'frais', 'fraîcheur', 'unafraidly', 'FrailSystems', 'Fra1sse', 'Fraisse SA', 'IBM Fraisse'])('%j passes', (name) => {
    expect(fraiNameReason(name)).toBe(null);
  });
  // A stroke between two words threw a TypeError in the join check (rounds 7 and 8, found by the
  // site's random names): verify and seal must answer, never throw. A stroke now joins words as a
  // hyphen does, so "Cer|tified" is the stem "cert".
  it.each([
    ['Fraisse Cer|tified', 'Cer|tified'], ['Cer\u2502tified Fraisse', 'Cer\u2502tified'], ['gold reconnu point|fraisse', 'reconnu'], ['Fraioli Estates|Safrai', 'Estates|Safrai'],
    ['point|safrai', null], ['fraioli|estates', null], ['Fraisse Coast|Estate', null], ['A | B Testing', null],
  ])('%j gives an answer (%j)', (name, word) => {
    expect(() => fraiNameRefusal(name)).not.toThrow();
    expect(fraiNameReason(name)?.word ?? null).toBe(word);
    expect(() => verifyEvidence({ bytes: resigned((m) => (m.issuer.name = name)), fraiKeys: noKeys })).not.toThrow();
  });
});

describe('round 8 review: case inside the four, Chinese and Japanese look-alikes, marks and whole words', () => {
  // FRAI's letters partly in capitals slipped past both case rules ("FrAILABS", "fRAISSE",
  // "AcmefRAI", "FRAilabs", "byfRAi"). A word whose case changes inside the four is read in lower
  // case too, which reads as FRAI ("frailabs", "byfrai"), and is refused when a capital of the four is
  // in a run of more than 4 capitals or ends the word, which hides them ("fRAISSE").
  it.each([
    ...['FrAILABS', 'fRAILABS', 'FRaILABS', 'FraILABS', 'fRAICORP', 'FrAIKIT', 'FrAIGOLD', 'fRAIPARTNERS', 'InfrAI'].map((n) => [n, 'frai']),
    ...['FRAilabs', 'FrAicorp', 'FrAigold', 'fraILAB', 'FraIINC', 'frAIHQ', 'AcmefRAII', 'InfrAII', 'byfRAi', 'ProfRai'].map((n) => [n, 'frai']),
    // An l after a capital reads as I ("FRAl"), but is an l again in the lower case reading ("Claim", "Llc").
    ...['frAIClaim', 'FrAIClaim', 'fraILlc', 'FrAILlc', 'FrAlClaim', 'FrAIl'].map((n) => [n, 'frai']),
    ...['fRAISSE', 'FrAISSE', 'AcmefRAI', 'ACMEFRaI', 'SafRAI', 'ChefRAI'].map((n) => [n, 'join']),
  ])('%j is refused (%s)', (name, kind) => expect(fraiNameReason(name)).toMatchObject({ kind, word: name }));
  it.each(['GolfRaider', 'GolfRaiders', 'FrailSystems', 'IBM Fraisse', 'Fraisse', 'Fra1sse', 'Safrai', 'unafraidly', 'iFrame', 'DeepFrame', 'ChefRai', 'SafRai', 'SelfRaising', 'TurfRaiders'])(
    '%j passes',
    (name) => expect(fraiNameReason(name)).toBe(null),
  );
  it('every word whose case changes inside the four and that reads as FRAI in lower case is refused (property)', () => {
    const missed = [];
    for (let bits = 0; bits < 16; bits++) {
      const four = [...'frai'].map((c, k) => (bits & (1 << k) ? c.toUpperCase() : c)).join('');
      if (!/[A-Z]/.test(four.slice(1)) || !/[a-z]/.test(four.slice(four[0] === 'F' ? 1 : 0))) continue;
      for (const before of ['', 'by', 'trust', 'Acme', 'acme', 'In']) {
        for (const after of ['', 'labs', 'LABS', 'Labs', 'i', 'I', 'gold', 'corp', 'INC', 'hq', 'Claim', 'Llc', 'CLAIM']) {
          const word = before + four + after;
          if (fraiNameReason(word.toLowerCase()) && fraiNameReason(word) === null) missed.push(word);
        }
      }
    }
    expect(missed).toEqual([]);
  });
  it('every mix of case in the four, with more than 4 capitals around a capital of them or a capital at the end of the word, is refused (property)', () => {
    const missed = [];
    for (let bits = 0; bits < 16; bits++) {
      const four = [...'frai'].map((c, k) => (bits & (1 << k) ? c.toUpperCase() : c)).join('');
      const caps = [...four].filter((c) => c === c.toUpperCase()).length;
      if (caps === 0 || caps === 4) continue;
      for (const before of ['', 'Acme', 'acme', 'ACME', 'AC']) {
        for (const after of ['', 'LABS', 'labs', 'Labs', 'SSE', 'sse', 'X', 'CORPORATION']) {
          const word = before + four + after;
          // The run of capitals each capital of the four is in.
          const runs = [...four].map((c, k) => {
            if (c !== c.toUpperCase()) return 0;
            const i = before.length + k;
            let a = i;
            let b = i + 1;
            while (a > 0 && /[A-Z]/.test(word[a - 1])) a--;
            while (b < word.length && /[A-Z]/.test(word[b])) b++;
            return b - a;
          });
          const hidden = runs.some((r) => r > 4) || (after === '' && four[3] === 'I');
          if (hidden && fraiNameReason(word) === null) missed.push(word);
        }
      }
    }
    expect(missed).toEqual([]);
  });
  // Chinese and Japanese characters drawn like the letters ("fancy text", in both the Chinese and
  // the katakana styles); each alone is a letter of its script, so Chinese and Japanese names pass.
  // They also end a word, as letters of their scripts, so the name is read that way too: "fRAI千代田"
  // is fRAI and 千代田.
  it.each([
    'F\u5c3aAI', 'F\u5c3aAI Labs', 'FR\u5342I', 'FRA\u5de5', 'FRA\u30a8', 'FRA\u5de5 Labs', '\u5343\u5c3a\u5342\u4e28', '\u5343\u5c3aAI',
    '\uff77\u5c3a\uff91\uff89', '\u30ad\u5c3a\u30e0\u30ce', 'FRA\uff89', 'FRA\u30ce', '\uff77RAI', 'FR\uff91I',
    'fRAI\u5343\u4ee3\u7530', 'fRAI\u5de5\u4f5c\u5ba4', 'FrAI\u5c3a', 'frAI\u5343', 'fRAI\u30a8', '\u6771\u4eac\u5de5fRai', 'Acme \u5343fRai Labs',
  ])('%j reads as FRAI', (name) => {
    expect(fraiNameReason(name)?.kind).toBe('frai');
  });
  it.each([
    '\u6771\u4eacAI', '\u5343\u8449\u5de5\u696d\u5927\u5b66', '\u4eba\u5de5\u667a\u80fdAI', '\u30a8\u30a2\u30e9\u30a4\u30f3', '\u5343\u4ee3\u7530\u533a', '\u5de5\u4f5c\u5ba4', '\u5c71\u7530\u592a\u90ce',
    '\u30ad\u30e4\u30ce\u30f3', '\u30c6\u30af\u30ceAI', '\u30e0\u30fc\u30df\u30f3', '\u30ad\u30e0\u30c1',
  ])('%j passes', (name) => {
    expect(fraiNameReason(name)).toBe(null);
  });
  // A mark is part of how a word is written: one of another script mixes scripts ("FRA" and a
  // Devanagari vowel sign drawn as a stroke). Accents are inherited and count for none, whatever
  // scripts newer Unicode lists for them ("שלום" with an acute is Hebrew only).
  it.each([['FRA\u093e', 'FRA\u093e'], ['FRA\u093eSSE', 'FRA\u093eSSE'], ['Acme FRA\u0e31', 'FRA\u0e31']])('%j mixes scripts in %j', (name, word) => {
    expect(fraiNameReason(name)).toMatchObject({ kind: 'script', word });
  });
  it.each([
    'Jose\u0301 Mun\u0303oz', 'Nguye\u0302\u0303n Va\u0306n An', '\u0928\u092e\u0938\u094d\u0924\u0947', '\u0930\u093e\u092e Labs', 'Cre\u0300me Frai\u0302che',
    '\u05e9\u05dc\u05d5\u05dd\u0301', '\u0646\u0648\u0631\u0301', '\u0391\u03b8\u03b7\u03bd\u0303', '\u0418\u0432\u0430\u0301\u043d \u041f\u0435\u0442\u0440\u043e\u0301\u0432',
  ])('%j passes', (name) => {
    expect(fraiNameReason(name)).toBe(null);
  });
  // The word named is the word as typed: letters, digits and marks run on; spaces and punctuation end it.
  it.each([
    ['Acme FRAI2go', 'FRAI2go'], ['Acme FRAI\u6771\u4eac', 'FRAI\u6771\u4eac'], ["Acme FRAI's", 'FRAI'], ['Acme frai.cc', 'frai'], ['FRAI2026', 'FRAI2026'],
    // not a mark at the start, which belongs to what comes before it
    ['Acme \u0301FRAI', 'FRAI'],
  ])('%j names %j', (name, word) => {
    expect(fraiNameReason(name)?.word).toBe(word);
  });
  // A character in several scripts is named by the one people know: the Arabic tatweel is in Adlam too.
  it('names the script a reader knows', () => {
    expect(fraiNameReason('Acme\u0640Labs')).toMatchObject({ kind: 'script', scripts: ['Latin', 'Arabic'] });
  });
});

describe('round 8: refusals name the whole word and lead to a name that passes (KN7-2)', () => {
  const sealRefusal = async (name) => {
    try {
      await sealEvidence({ results: [], runs: [], privatePem: pem(), issuer: { name } });
    } catch (e) {
      return e.message;
    }
    return null;
  };
  it.each([
    ['FraisseTested', 'the issuer name "FraisseTested" holds the letters FRAI and "Tested" in one word ("FraisseTested"), so it reads as FRAI vouching for the test, but a self-tested file is signed with your own key; use a name such as: Fraisse'],
    ['FRAISSETESTED', 'the issuer name "FRAISSETESTED" holds the letters FRAI and "TESTED" in one word ("FRAISSETESTED"), so it reads as FRAI vouching for the test, but a self-tested file is signed with your own key; use your own name or your company\'s'],
    ['Fraisse|Tested', 'the issuer name "Fraisse|Tested" holds the letters FRAI and "Tested" in one word ("Fraisse|Tested"), so it reads as FRAI vouching for the test, but a self-tested file is signed with your own key; use your own name or your company\'s'],
    ['FRAITESTEDAGENT', 'the issuer name "FRAITESTEDAGENT" reads as FRAI, but a self-tested file is signed with your own key; use your own name or your company\'s'],
    ['FRAIAUDITOR', 'the issuer name "FRAIAUDITOR" reads as FRAI, but a self-tested file is signed with your own key; use your own name or your company\'s'],
    ['FRAISSE CONSEIL', 'the issuer name "FRAISSE CONSEIL" has the letters FRAI in capitals inside more than 4 capitals ("FRAISSE"), so it can read as FRAI, but a self-tested file is signed with your own key; write it in normal case: Fraisse Conseil'],
    ['SAFRAI HOLDINGS', 'the issuer name "SAFRAI HOLDINGS" reads as FRAI ("SAFRAI"), but a self-tested file is signed with your own key; write it in normal case: Safrai Holdings'],
    ["ZE'EV SAFRAI BOOKS", 'the issuer name "ZE\'EV SAFRAI BOOKS" reads as FRAI ("SAFRAI"), but a self-tested file is signed with your own key; write it in normal case: Ze\'ev Safrai Books'],
    ['SafraiLabs', 'the issuer name "SafraiLabs" has the letters FRAI where the letter case changes inside the word "SafraiLabs", so it can read as FRAI and another word, but a self-tested file is signed with your own key; put a space between the words: Safrai Labs'],
    ['Fraisse \u0422\u0415\u0405\u0422\u0415D', 'the issuer name "Fraisse \u0422\u0415\u0405\u0422\u0415D" mixes letters of different alphabets (Cyrillic and Latin) in the word "\u0422\u0415\u0405\u0422\u0415D", which can make it look like another name, but a self-tested file is signed with your own key; use a name such as: Fraisse'],
    // Since round 10 a blank filler is written out where the name is shown (KN9-2).
    ['FRAITES\u3164TED', 'the issuer name "FRAITES\\u3164TED" holds a blank character (U+3164) in the word "FRAITES\\u3164TED", which can hide what the name says, but a self-tested file is signed with your own key; use your own name or your company\'s'],
    ['Fraisse \u3164Studio', 'the issuer name "Fraisse \\u3164Studio" holds a blank character (U+3164) in the word "\\u3164Studio", which can hide what the name says, but a self-tested file is signed with your own key; type it without the blank character: Fraisse Studio'],
    // the round 7 site results (item 5): the word beside FRAI is named too
    ['FRAI-Certified', 'the issuer name "FRAI-Certified" reads as FRAI ("FRAI") with the word "Certified", but a self-tested file is signed with your own key; use your own name or your company\'s'],
    ['Fra\u00ef Tested', 'the issuer name "Fra\u00ef Tested" reads as FRAI ("Fra\u00ef") with the word "Tested", but a self-tested file is signed with your own key; use your own name or your company\'s'],
  ])('seal refuses %j in plain words', async (name, message) => {
    expect(await sealRefusal(name)).toBe(message);
  });
  it('every suggestion passes, and the word named is whole and in the name as typed', () => {
    const ROUND7 = JSON.parse(fs.readFileSync(new URL('./names-round7.json', import.meta.url), 'utf8'));
    for (const { name } of ROUND7) {
      const no = fraiNameRefusal(name);
      if (!no) continue;
      expect(name.slice(no.reason.at, no.reason.end), name).toBe(no.reason.word);
      // Whole: no letter, digit or mark of the same word just before or just after it (round 8 review: every kind).
      const before = [...name.slice(0, no.reason.at)].pop() ?? ' ';
      const after = [...name.slice(no.reason.end)][0] ?? ' ';
      expect([name, /^[\p{L}\p{N}\p{M}]$/u.test(before), /^[\p{L}\p{N}\p{M}]$/u.test(after)]).toEqual([name, false, false]);
      if (no.suggestion) {
        expect(fraiNameReason(no.suggestion), `${name} -> ${no.suggestion}`).toBe(null);
        expect([...no.suggestion].length).toBeLessThanOrEqual(80);
      } else expect(no.advice).toBe("use your own name or your company's");
    }
  });
  it.each([
    // In a name in capitals every word goes to normal case but initials; elsewhere only the refused word.
    ['IBM FRAISSE', 'write it in normal case', 'IBM Fraisse'],
    ['FRAISSE (FR)', 'write it in normal case', 'Fraisse (FR)'],
    ['JEAN-LUC FRAISSE', 'write it in normal case', 'Jean-Luc Fraisse'],
    ['FRAIN & SONS PLUMBING', 'write it in normal case', 'Frain & Sons Plumbing'],
    ['Acme FRAISSE Labs', 'write it in normal case', 'Acme Fraisse Labs'],
    ['fRAISSE', 'write it in normal case', 'Fraisse'],
    // Normal case starts at the first letter; dotted initials stay (round 8 second review).
    ['ACME (FRAISSE)', 'write it in normal case', 'Acme (Fraisse)'],
    ['J.R. FRAISSE', 'write it in normal case', 'J.R. Fraisse'],
    ['FRAISSE (U.K.) LTD', 'write it in normal case', 'Fraisse (U.K.) LTD'],
    // No empty brackets left behind, nested or full-width.
    ['Bob Fraisse (TESTED)', 'use a name without "TESTED"', 'Bob Fraisse'],
    ['Fraisse [Certified]', 'use a name without "Certified"', 'Fraisse'],
    ['Bob Fraisse ((TESTED))', 'use a name without "TESTED"', 'Bob Fraisse'],
    ['Bob Fraisse\uff08TESTED\uff09', 'use a name without "TESTED"', 'Bob Fraisse'],
    // A mixed word in one alphabet: the one most of its letters are in.
    ['M\u043e\u0441\u043a\u0432\u0430 Labs', 'write each word in one alphabet', '\u041c\u043e\u0441\u043a\u0432\u0430 Labs'],
    ['A\u03b8\u03ae\u03bd\u03b1 Consulting', 'write each word in one alphabet', '\u0391\u03b8\u03ae\u03bd\u03b1 Consulting'],
    // Beside Chinese, Japanese or Korean letters, the Latin letters, never fancy-text look-alikes.
    ['\u6771\u4eac\u0391\u0399', 'write each word in one alphabet', '\u6771\u4eacAI'],
    ['\u5317\u4eacA\u0406', 'write each word in one alphabet', '\u5317\u4eacAI'],
    ['\u4eba\u5de5\u667a\u80fd\u0410\u0406', 'write each word in one alphabet', '\u4eba\u5de5\u667a\u80fdAI'],
    ['\u6df1\u5733FA\u0406', 'write each word in one alphabet', '\u6df1\u5733FAI'],
    // The name without the FRAI word and what is joined to it.
    ['Acme FRAI', 'use a name such as', 'Acme'],
    ['Acme frai.cc', 'use a name without "frai.cc"', 'Acme'],
    // A space only where FRAI's letters start or end, never inside them.
    ['SafraiLabs', 'put a space between the words', 'Safrai Labs'],
    ['fRAIgold', "use your own name or your company's", null],
    ['frAILabs', "use your own name or your company's", null],
  ])('%j: %s, %j (round 8 review)', (name, advice, suggestion) => {
    expect(fraiNameRefusal(name)).toMatchObject({ advice, suggestion });
  });
  it('a refused name and word are shown at most 80 characters, then "…" (KN5-2 note)', async () => {
    const long = `FRAI${'X'.repeat(300000)}`;
    const message = await sealRefusal(long);
    expect(message.length).toBeLessThan(400);
    expect(message).toContain(`"FRAI${'X'.repeat(76)}…"`);
    expect(shownName('a'.repeat(80))).toBe('a'.repeat(80));
    expect(shownName('a'.repeat(81))).toBe(`${'a'.repeat(80)}…`);
    expect(shownName('\u001b[31mFRAI')).toBe('\\x1b[31mFRAI');
    const v = verifyEvidence({ bytes: resigned((m) => (m.issuer.name = long)), fraiKeys: noKeys });
    expect(v.checks.find((c) => c.text.startsWith('Self-tested:')).detail.length).toBeLessThan(400);
  });
});

// Round 9: two more rules by class (KN7-1), the vouching stems of the 24 EU languages (KN5-2) and
// a control character refused with the name to use (KN8-2). The round 8 tester's names are in
// test/names-round8.json, with the round 9 outcome of each; the surnames and company words the
// stems must keep clear of are in test/names-europe.json.
describe('round 9: letters of other alphabets, EU vouching words, control characters', () => {
  const ROUND8 = JSON.parse(fs.readFileSync(new URL('./names-round8.json', import.meta.url), 'utf8'));
  const EUROPE = JSON.parse(fs.readFileSync(new URL('./names-europe.json', import.meta.url), 'utf8'));
  const sealRefusal = async (name) => {
    try {
      await sealEvidence({ results: [], runs: [], privatePem: pem(), issuer: { name } });
    } catch (e) {
      return e.message;
    }
    return null;
  };
  it('every name the round 8 tester tried has the outcome the round 9 rules give it, and each change from the tester is explained', () => {
    const wrong = ROUND8.filter((r) => (fraiNameReason(r.name) ? 'refuse' : 'pass') !== r.expect).map((r) => `${r.group}: ${r.name} should ${r.expect}`);
    expect(wrong).toEqual([]);
    const unexplained = ROUND8.filter((r) => (r.tester === 'refuse' || r.tester === 'pass') && r.tester !== r.expect && !r.note).map((r) => r.name);
    expect(unexplained).toEqual([]);
    // Every look-alike name the tester wanted refused is, and every vouching word but "sûr".
    expect(ROUND8.filter((r) => r.group.startsWith('lookalike') && r.tester === 'refuse' && r.expect !== 'refuse')).toEqual([]);
    expect(ROUND8.filter((r) => r.group.startsWith('eu:') && r.expect === 'pass').map((r) => r.name)).toEqual(['Fraisse Sûr', 'fraisûr', 'Fraisûr']);
    expect(ROUND8.length).toBe(1122);
  });
  // KN7-1, every input from the round 8 results, and the same with each look-alike script.
  it.each([
    ['ꓝꓣꓮꓲꓔꓰꓢꓔꓰꓓ', 'lookalike', 'ꓝꓣꓮꓲꓔꓰꓢꓔꓰꓓ', ['Lisu']], ['ꓝꓣꓮꓲꓡꓮꓐꓢ', 'lookalike', 'ꓝꓣꓮꓲꓡꓮꓐꓢ', ['Lisu']], ['ꓝꓣꓮꓲꓚꓰꓣꓔꓲꓝꓲꓰꓓ', 'lookalike', 'ꓝꓣꓮꓲꓚꓰꓣꓔꓲꓝꓲꓰꓓ', ['Lisu']],
    ['Acme ꓝꓣꓮꓲꓔꓰꓢꓔꓰꓓ', 'lookalike', 'ꓝꓣꓮꓲꓔꓰꓢꓔꓰꓓ', ['Lisu']], ['Fraisse ꓔꓰꓢꓔꓰꓓ', 'alphabet', 'ꓔꓰꓢꓔꓰꓓ', ['Lisu']],
    ['Fraisse ᎢᎬᏚᎢᎬᎠ', 'alphabet', 'ᎢᎬᏚᎢᎬᎠ', ['Cherokee']], ['Frain ᏚᎬᎪᏞᎬᎠ', 'alphabet', 'ᏚᎬᎪᏞᎬᎠ', ['Cherokee']], ['ᏴᎡᎪᏆᎢᎬᏚᎢᎬᎠ', 'lookalike', 'ᏴᎡᎪᏆᎢᎬᏚᎢᎬᎠ', ['Cherokee']],
    ['ᖴᖇᗩᒑᐪᕮᔕᐪᕮᗪ', 'lookalike', 'ᖴᖇᗩᒑᐪᕮᔕᐪᕮᗪ', ['Canadian_Aboriginal']], ['ᖴᖇᗩᓰᐪᕮᔕᐪᕮᗪ', 'lookalike', 'ᖴᖇᗩᓰᐪᕮᔕᐪᕮᗪ', ['Canadian_Aboriginal']],
    ['Frain ᐪᕮᔕᐪᕮᗪ', 'alphabet', 'ᐪᕮᔕᐪᕮᗪ', ['Canadian_Aboriginal']], ['ᖴᖇᗩᓰ', 'frai', 'ᖴᖇᗩᓰ', undefined], ['ᖴᖇᗩᑊ Labs', 'frai', 'ᖴᖇᗩᑊ', undefined],
    ['Fraisse ΤΕΣΤ', 'alphabet', 'ΤΕΣΤ', ['Greek']], ['ϜΣΑΙ Labs', 'frai', 'ϜΣΑΙ', undefined], ['Acme ϜΣΑΙΤΕΣΤ', 'lookalike', 'ϜΣΑΙΤΕΣΤ', ['Greek']], ['Ελένη Fraisse', 'alphabet', 'Ελένη', ['Greek']],
    ['Fraisse Иван', 'alphabet', 'Иван', ['Cyrillic']], ['ҒЯАІТЕЅТЕԀ', 'frai', 'ҒЯАІТЕЅТЕԀ', undefined], ['Acme ҒЯАІЅОФТ', 'lookalike', 'ҒЯАІЅОФТ', ['Cyrillic']], ['Ᏼꭱꭺꮖ', 'frai', 'Ᏼꭱꭺꮖ', undefined],
    ['Fraisse ՏԵՍՏ', 'alphabet', 'ՏԵՍՏ', ['Armenian']], ['Արամ Fraisse', 'alphabet', 'Արամ', ['Armenian']], ['Fraisse ⲦⲈⲤⲦ', 'alphabet', 'ⲦⲈⲤⲦ', ['Coptic']],
    ['Fraisse 𐓄𐒷𐓂𐓄', 'alphabet', '𐓄𐒷𐓂𐓄', ['Osage']], ['Fraisse გიორგი', 'alphabet', 'გიორგი', ['Georgian']], ['Fraisse ⵜⴻⵙⵜ', 'alphabet', 'ⵜⴻⵙⵜ', ['Tifinagh']],
    ['Fraisse 𐌕𐌄𐌔𐌕', 'alphabet', '𐌕𐌄𐌔𐌕', ['Old_Italic']], ['Fraisse ꕚꕞ', 'alphabet', 'ꕚꕞ', ['Vai']], ['ᚠᚱᚨᛁ', 'frai', 'ᚠᚱᚨᛁ', undefined],
    ['Efraín Иванов', 'alphabet', 'Иванов', ['Cyrillic']], ['Fraisse ТЕЅТ', 'vouching', 'ТЕЅТ', undefined],
  ])('%j is refused (%s), naming %j', (name, kind, word, scripts) => {
    const why = fraiNameReason(name);
    expect(why).toMatchObject({ kind, word, ...(scripts ? { scripts } : {}) });
    expect(name.slice(why.at, why.end)).toBe(word);
  });
  // Names with no FRAI reading are not touched, in any script in use today, and a FRAI reading may
  // sit beside Latin words (since round 10, rule (q), only Latin words: "Fraisse 山田" is refused).
  it.each(['Иван Петров', 'Ελένη Παπαδοπούλου', 'ᏣᎳᎩ', '山田太郎', 'Иван Фрессе', 'ꓡꓲꓢꓴ', 'ᐃᓄᒃᑎᑐᑦ', 'Արամ Խաչատրյան', 'ⲡⲓⲣⲉⲙⲛ̀ⲭⲏⲙⲓ', '𐓏𐓘𐓻𐓘𐓻𐓟', 'Acme Иван',
    'Fraisse 1937', 'Fraisse & Fils'])(
    '%j passes',
    (name) => expect(fraiNameReason(name)).toBe(null),
  );
  // Letters of each script, as whole words; none drawn like F, R, A or I (nor folding to one), and none blank.
  const LOOKS_LIKE_FRAI = new Set([...'аАіІӏӀгГѓфФғҒїЇЯДαΑΛλΔιΙίϊϝϜꓝꓣꓮꓲᎪᎡᏆᖴᖇᗩᒑᚠᚱᛁוןا١۱߁ⵏᅵㅣ丨〡千尺卂工エキムノ']);
  const pool = (script) => {
    const out = [];
    const re = new RegExp(`^\\p{Script=${script}}$`, 'u');
    for (let cp = 0x80; cp < 0x20000; cp++) {
      const c = String.fromCodePoint(cp);
      if (!/^\p{L}$/u.test(c) || !re.test(c) || /^\p{Default_Ignorable_Code_Point}$/u.test(c) || LOOKS_LIKE_FRAI.has(c) || LOOKS_LIKE_FRAI.has(c.normalize('NFKD')[0])) continue;
      out.push(c);
    }
    return out;
  };
  // Since round 10 (rule (o)) the scripts not in use today are refused in any name: OLD_SCRIPTS.
  const LOOK_ALIKE_SCRIPTS = ['Greek', 'Cyrillic', 'Armenian', 'Georgian', 'Cherokee', 'Lisu', 'Canadian_Aboriginal', 'Coptic', 'Tifinagh', 'Osage', 'Vai', 'Mongolian', 'Bopomofo', 'Nko', 'Ol_Chiki', 'Adlam'];
  const OLD_SCRIPTS = ['Old_Italic', 'Runic', 'Glagolitic', 'Gothic', 'Deseret', 'Ogham', 'Linear_B', 'Phoenician', 'Ugaritic', 'Cuneiform', 'Egyptian_Hieroglyphs', 'Shavian', 'Old_Persian', 'Cypriot', 'Old_Turkic', 'Avestan', 'Carian', 'Lycian', 'Lydian', 'Old_Hungarian'];
  const NO_LOOK_ALIKE_SCRIPTS = ['Arabic', 'Hebrew', 'Han', 'Hiragana', 'Katakana', 'Hangul', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Thai', 'Lao', 'Khmer', 'Myanmar', 'Tibetan', 'Ethiopic'];
  const POOLS = Object.fromEntries([...LOOK_ALIKE_SCRIPTS, ...OLD_SCRIPTS, ...NO_LOOK_ALIKE_SCRIPTS].map((s) => [s, pool(s)]));
  let seed = 9;
  const rand = (n) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const word = (script) => Array.from({ length: 1 + rand(8) }, () => POOLS[script][rand(POOLS[script].length)]).join('');
  const FRAI_NAMES = ['Fraisse', 'Frain', 'Fraioli', 'Safrai', 'Fraile', 'Fraipont', 'Fraiture', 'Fraisse-Dupont', 'Efraín', 'Fraisse Conseil'];
  it('a word in a script with Latin look-alikes beside a FRAI reading is always refused (property)', () => {
    const scripts = [...LOOK_ALIKE_SCRIPTS, ...OLD_SCRIPTS];
    for (let k = 0; k < 3000; k++) {
      const script = scripts[k % scripts.length];
      const w = word(script);
      const frai = FRAI_NAMES[rand(FRAI_NAMES.length)];
      const name = rand(2) ? `${frai} ${w}` : `${w} ${frai}`;
      const why = fraiNameReason(name);
      expect(why, `${script}: ${name}`).not.toBe(null);
      if (why.kind === 'alphabet' || why.kind === 'oldScript') expect(why.word, name).toBe(w);
      // The name to use passes, and never spells a word of another alphabet in Latin look-alikes:
      // it is the name without the word, or with initials in Latin (round 9 review: "Нестор" is not "Hectop").
      const no = fraiNameRefusal(name);
      if (no.suggestion) {
        expect(fraiNameReason(no.suggestion), `${name} -> ${no.suggestion}`).toBe(null);
        if (why.kind === 'alphabet' && [...w].length > 3) expect(no.suggestion, name).toBe(frai);
      }
    }
  });
  it('a name in one script in use today that is not Latin, with no FRAI reading, always passes and names its script (property)', () => {
    const scripts = [...LOOK_ALIKE_SCRIPTS, ...NO_LOOK_ALIKE_SCRIPTS];
    for (let k = 0; k < 3000; k++) {
      const script = scripts[k % scripts.length];
      const name = Array.from({ length: 1 + rand(3) }, () => word(script)).join(' ');
      expect(fraiNameReason(name), `${script}: ${name}`).toBe(null);
      // Rule (p): a script with Latin look-alikes is named beside the name; one without is not.
      const said = { Canadian_Aboriginal: 'Canadian syllabics', Nko: "N'Ko", Ol_Chiki: 'Ol Chiki' }[script] ?? script;
      expect(scriptLabel(name), `${script}: ${name}`).toBe(LOOK_ALIKE_SCRIPTS.includes(script) ? `${said} letters` : '');
    }
  });
  it('a name with letters of a script not in use today is always refused, with or without FRAI\'s letters (property, round 10)', () => {
    for (let k = 0; k < 3000; k++) {
      const script = OLD_SCRIPTS[k % OLD_SCRIPTS.length];
      const w = word(script);
      const name = [w, `Acme ${w}`, `${w} Studio`, `${w} ${word(script)}`][rand(4)];
      const why = fraiNameReason(name);
      expect(why, `${script}: ${name}`).not.toBe(null);
      expect(['oldScript', 'frai', 'lookalike'], `${script}: ${name}`).toContain(why.kind);
      const no = fraiNameRefusal(name);
      if (no.suggestion) expect(fraiNameReason(no.suggestion), `${name} -> ${no.suggestion}`).toBe(null);
    }
  });
  it('a word in a script with no Latin look-alikes beside a FRAI reading is refused since round 10 (rule (q), property)', () => {
    for (let k = 0; k < 2000; k++) {
      const script = NO_LOOK_ALIKE_SCRIPTS[k % NO_LOOK_ALIKE_SCRIPTS.length];
      const w = word(script);
      const frai = FRAI_NAMES[rand(FRAI_NAMES.length)];
      const name = rand(2) ? `${frai} ${w}` : `${w} ${frai}`;
      expect(fraiNameReason(name), `${script}: ${name}`).toMatchObject({ kind: 'alphabet', word: w });
      expect(fraiNameRefusal(name).advice, name).toBe('write the whole name in one alphabet');
      // and the same word with no FRAI reading beside it passes
      expect(fraiNameReason(`Acme ${w}`), `${script}: Acme ${w}`).toBe(null);
    }
  });
  // KN5-2: the common vouching words of the 24 EU languages, beside a name and run together.
  const EU_WORDS = {
    de: ['Geprüft', 'Bestätigt', 'Bestaetigt', 'Freigegeben', 'Empfohlen', 'Zuverlässig', 'Versiegelt', 'Lizenziert', 'Erprobt', 'Bewährt', 'Gütesiegel', 'Ausgezeichnet', 'Abgenommen', 'Zugelassen', 'Befürwortet', 'Amtlich', 'Berechtigt', 'Geschützt'],
    fr: ['Recommandé', 'Éprouvé', 'Habilité', 'Labellisé', 'Scellé', 'Attesté', 'Validée', 'Contrôlé', 'Garanti', 'Testé', 'Officiel', 'Sécurisé'],
    es: ['Probado', 'Recomendado', 'Evaluado', 'Inspeccionado', 'Aceptado', 'Asegurado', 'Sellado', 'Fiable', 'Acreditado', 'Confirmado', 'Oficial', 'Autorizado'],
    it: ['Provato', 'Sigillato', 'Fidato', 'Raccomandato', 'Vagliato', 'Accettato', 'Approvato', 'Collaudato', 'Consigliato', 'Sicuro', 'Ufficiale'],
    pt: ['Comprovado', 'Inspecionado', 'Fiável', 'Credenciado', 'Selado', 'Atestado', 'Reconhecido', 'Avaliado', 'Testado', 'Recomendado', 'Seguro'],
    nl: ['Erkend', 'Beproefd', 'Officieel', 'Aanbevolen', 'Getest', 'Gecertificeerd', 'Goedgekeurd', 'Gevalideerd', 'Verzegeld', 'Gegarandeerd', 'Onderschreven', 'Beveiligd'],
    sv: ['Betrodd', 'Pålitlig', 'Auktoriserad', 'Provad', 'Intygad', 'Beprövad', 'Testad', 'Godkänd', 'Rekommenderad', 'Förseglad', 'Ackrediterad', 'Bekräftad'],
    da: ['Prøvd', 'Afprøvet', 'Pålidelig', 'Autoriseret', 'Godkendt', 'Testet', 'Anbefalet', 'Forseglet', 'Betroet', 'Sikret', 'Bekræftet'],
    fi: ['Hyväksytty', 'Tarkastettu', 'Tarkistettu', 'Testattu', 'Sertifioitu', 'Varmennettu', 'Vahvistettu', 'Suositeltu', 'Sinetöity', 'Luotettava', 'Taattu', 'Valtuutettu', 'Turvallinen', 'Virallinen'],
    et: ['Testitud', 'Kontrollitud', 'Kinnitatud', 'Sertifitseeritud', 'Soovitatud', 'Pitseeritud', 'Usaldusväärne', 'Volitatud', 'Akrediteeritud', 'Turvaline', 'Ametlik'],
    lv: ['Pārbaudīts', 'Apstiprināts', 'Sertificēts', 'Ieteikts', 'Apzīmogots', 'Uzticams', 'Garantēts', 'Akreditēts', 'Oficiāls', 'Atbilstošs'],
    lt: ['Išbandytas', 'Patikrinta', 'Patvirtintas', 'Sertifikuotas', 'Rekomenduojamas', 'Užantspauduotas', 'Patikimas', 'Garantuotas', 'Saugus', 'Oficialus'],
    pl: ['Zaakceptowany', 'Atestowany', 'Autoryzowany', 'Polecany', 'Rzetelny', 'Przetestowany', 'Sprawdzony', 'Zatwierdzony', 'Zapieczętowany', 'Zgodny', 'Oficjalny', 'Bezpieczny'],
    cs: ['Ověřeno', 'Ověřený', 'Schváleno', 'Testováno', 'Certifikováno', 'Doporučeno', 'Zapečetěno', 'Důvěryhodný', 'Zaručeno', 'Bezpečný', 'Zkontrolováno', 'Prověřeno'],
    sk: ['Overené', 'Schválené', 'Odporúčané', 'Zapečatené', 'Dôveryhodné', 'Zaručené', 'Bezpečné', 'Skontrolované'],
    sl: ['Preverjeno', 'Preizkušeno', 'Odobreno', 'Potrjeno', 'Priporočeno', 'Zagotovljeno', 'Pooblaščeno', 'Varnost', 'Kontrolirano', 'Testirano'],
    hr: ['Provjereno', 'Ovjereno', 'Potvrđeno', 'Preporučeno', 'Zapečaćeno', 'Pouzdano', 'Zajamčeno', 'Ovlašteno', 'Sigurno', 'Službeno', 'Odobreno'],
    hu: ['Tanúsított', 'Tesztelt', 'Ellenőrzött', 'Jóváhagyott', 'Hitelesített', 'Ajánlott', 'Lepecsételt', 'Megbízható', 'Engedélyezett', 'Biztonságos', 'Hivatalos', 'Minősített', 'Igazolt'],
    ro: ['Încredere', 'Atestat', 'Sigilat', 'Verificat', 'Certificat', 'Sigur', 'Testat', 'Recomandat', 'Autorizat', 'Securizat'],
    ga: ['Tástáilte', 'Seiceáilte', 'Ceadaithe', 'Deimhnithe', 'Fíoraithe', 'Séalaithe', 'Iontaofa', 'Ráthaithe', 'Údaraithe', 'Creidiúnaithe', 'Formhuinithe', 'Sábháilte', 'Oifigiúil'],
    mt: ['Ittestjat', 'Ivverifikat', 'Approvat', 'Rakkomandat', 'Issiġillat', 'Affidabbli', 'Garantit', 'Awtorizzat', 'Akkreditat', 'Sikur', 'Uffiċjali'],
    bg: ['Testvan', 'Proveren', 'Odobren', 'Sertifitsiran', 'Preporachan', 'Zapechatan', 'Garantiran', 'Otoriziran', 'Bezopasen', 'Ofitsialen'],
    el: ['Elegmeno', 'Pistopoiimeno', 'Egekrimeno', 'Epikyromeno', 'Episimo', 'Engyimeno', 'Axiopisto', 'Sfragismeno', 'Synistomeno', 'Asfales'],
    en: ['Tested', 'Checked', 'Approved', 'Certified', 'Verified', 'Validated', 'Recommended', 'Sealed', 'Trusted', 'Guaranteed', 'Authorised', 'Accredited', 'Endorsed', 'Safe', 'Secure', 'Compliant', 'Official'],
  };
  it.each(Object.entries(EU_WORDS))('%s: every word is refused beside a name and run together', (lang, words) => {
    for (const w of words) {
      for (const name of [`Fraisse ${w}`, `${w} Fraisse`, `Frai${w.toLowerCase()}`, `frai${w.toLowerCase()}`, `Frain ${w.toLowerCase()}`]) {
        const why = fraiNameReason(name);
        expect(why, `${lang}: ${name}`).not.toBe(null);
      }
      expect(fraiNameReason(`Fraisse ${w}`)).toMatchObject({ kind: 'vouching', word: w });
    }
  });
  it('the brief\'s KN5-2 names are refused', () => {
    for (const name of ['Fraibestätigt', 'Fraiempfohlen', 'Fraiversiegelt', 'Frairecommandé', 'Fraisigillato', 'Fraiselado', 'Fraiaanbevolen', 'Fraisigur', 'Fraiautoryzowany', 'Fraisse Bestätigt', 'Fraisse Bestatigt']) {
      expect(fraiNameReason(name), name).not.toBe(null);
    }
  });
  // Round 9 review: a root inside common English words is a longer stem, so these words pass
  // while the EU words above are still refused ("Habilité", "Sigillato", "Credenciado", "Minősített").
  it.each(['Coachability', 'Rehabilitation', 'Rehabilitación', 'Sigil', 'Credence', 'Luminosity', 'Motorized', 'Motorización', 'Entomology', 'Contraceptives'])('"Fraisse %s" and "Frain %s" pass', (w) => {
    expect(fraiNameReason(`Fraisse ${w}`)).toBe(null);
    expect(fraiNameReason(`Frain ${w}`)).toBe(null);
  });
  it.each([
    ['Fraisse Habilité', 'habilite'], ['Fraisse Habilitado', 'habilitad'], ['Fraisse Sigillato', 'sigill'], ['Frain Credenciado', 'credenci'], ['Fraisse Minősített', 'minosite'],
    ['Fraisse Minősítő', 'minosito'], ['Fraisse Otoriziran', 'otorizir'], ['Fraisse Omologato', 'omologat'], ['Fraisse Omologazione', 'omologaz'], ['Fraisse Aceptado', 'aceptad'],
    // and the forms the longer stems missed (second round 9 review)
    ['Fraisse Aceptación', 'aceptac'], ['Fraiaceptación', 'aceptac'], ['Fraisse Aceptable', 'aceptab'], ['Fraisse Omologare', 'omologar'], ['Fraiomologare', 'omologar'],
    ['Fraisse Otorizatsiya', 'otorizats'], ['Fraisse Sigilare', 'sigilar'], ['Fraisse Credenziali', 'credenzial'],
    ['Fraisse Habilitación', 'habilitacion'], ['Fraisse Habilitação', 'habilitacao'], ['Fraisse Habilitar', 'habilitar'], ['Fraisse Habilitation', 'habilitation'], ['Fraihabilitación', 'habilitacion'],
  ])('%j is refused by the stem %j', (name, stem) => {
    expect(fraiNameReason(name)).toMatchObject({ kind: 'vouching', stem });
  });
  it('the stems keep clear of common European surnames and company words, and of every name the earlier rounds allow', () => {
    const refused = [];
    for (const w of [...EUROPE.surnames, ...EUROPE.companyWords]) {
      for (const name of [`Fraisse ${w}`, `${w} Fraisse`, `Frain ${w}`, `Fraioli ${w}`]) if (fraiNameReason(name)) refused.push(name);
    }
    expect(refused).toEqual([]);
    expect(EUROPE.surnames.length + EUROPE.companyWords.length).toBeGreaterThan(600);
    for (const list of [...Object.values(TESTER_NAMES)]) for (const n of list) expect(fraiNameReason(n), n).toBe(null);
    for (const r of ROUND8.filter((x) => x.group === 'real' && x.expect === 'pass')) expect(fraiNameReason(r.name), r.name).toBe(null);
  });
  it.each([
    // KN8-2: a control, bidi or zero-width character, as the blank filler is.
    ['Acme\u200bStudio', 'the issuer name "Acme\\u200bStudio" holds a control character (U+200B) in the word "Acme\\u200bStudio", which can hide or reorder what the name says, but a self-tested file is signed with your own key; type it without the control character: AcmeStudio'],
    ['Fraisse\u2060Conseil', 'the issuer name "Fraisse\\u2060Conseil" holds a control character (U+2060) in the word "Fraisse\\u2060Conseil", which can hide or reorder what the name says, but a self-tested file is signed with your own key; type it without the control character: FraisseConseil'],
    ['Acme \ufeffStudio', 'the issuer name "Acme \\ufeffStudio" holds a control character (U+FEFF) in the word "\\ufeffStudio", which can hide or reorder what the name says, but a self-tested file is signed with your own key; type it without the control character: Acme Studio'],
    ['FRAI\u200b', 'the issuer name "FRAI\\u200b" holds a control character (U+200B) in the word "FRAI\\u200b", which can hide or reorder what the name says, but a self-tested file is signed with your own key; use your own name or your company\'s'],
    // KN7-1, rule (m): FRAI's letters drawn in another alphabet.
    ['ꓝꓣꓮꓲꓔꓰꓢꓔꓰꓓ', 'the issuer name "ꓝꓣꓮꓲꓔꓰꓢꓔꓰꓓ" has letters of another alphabet (Lisu) that read as FRAI in the word "ꓝꓣꓮꓲꓔꓰꓢꓔꓰꓓ", but a self-tested file is signed with your own key; use your own name or your company\'s'],
    ['Acme ᖴᖇᗩᒑᐪᕮᔕᐪᕮᗪ', 'the issuer name "Acme ᖴᖇᗩᒑᐪᕮᔕᐪᕮᗪ" has letters of another alphabet (Canadian syllabics) that read as FRAI in the word "ᖴᖇᗩᒑᐪᕮᔕᐪᕮᗪ", but a self-tested file is signed with your own key; use a name without "ᖴᖇᗩᒑᐪᕮᔕᐪᕮᗪ": Acme'],
    // KN7-1, rule (n): FRAI's letters beside a word in an alphabet with Latin look-alikes.
    ['Fraisse ꓔꓰꓢꓔꓰꓓ', 'the issuer name "Fraisse ꓔꓰꓢꓔꓰꓓ" has the letters FRAI ("Fraisse") and the word "ꓔꓰꓢꓔꓰꓓ" in another alphabet (Lisu), which can make it look like another name, but a self-tested file is signed with your own key; write the whole name in one alphabet: Fraisse'],
    ['Fraisse Иван', 'the issuer name "Fraisse Иван" has the letters FRAI ("Fraisse") and the word "Иван" in another alphabet (Cyrillic), which can make it look like another name, but a self-tested file is signed with your own key; write the whole name in one alphabet: Fraisse'],
    ['Fraisse Α.Ε.', 'the issuer name "Fraisse Α.Ε." has the letters FRAI ("Fraisse") and the word "Α" in another alphabet (Greek), which can make it look like another name, but a self-tested file is signed with your own key; write the whole name in one alphabet: Fraisse A.E.'],
    ['ᏴᎡᎪᏆ', 'the issuer name "ᏴᎡᎪᏆ" reads as FRAI, but a self-tested file is signed with your own key; use your own name or your company\'s'],
    // KN5-2: an EU vouching word.
    ['Fraisse Bestätigt', 'the issuer name "Fraisse Bestätigt" holds the letters FRAI and the word "Bestätigt", so it reads as FRAI vouching for the test, but a self-tested file is signed with your own key; use a name without "Bestätigt": Fraisse'],
    ['Fraisigur', 'the issuer name "Fraisigur" holds the letters FRAI and "sigur" in one word ("Fraisigur"), so it reads as FRAI vouching for the test, but a self-tested file is signed with your own key; use your own name or your company\'s'],
  ])('seal refuses %j in plain words (round 9)', async (name, message) => {
    expect(await sealRefusal(name)).toBe(message);
  });
  it.each([
    // A mixed word in one alphabet, the one most of its letters are in (no FRAI reading, so rule (n) does not apply).
    ['Москва Сity', 'write each word in one alphabet', 'Москва City'],
    ['Иван Пetров', 'write each word in one alphabet', 'Иван Петров'],
    ['Fraisse Иван Петров', 'write the whole name in one alphabet', 'Fraisse'],
    ['Fraisse Conseil ΑΕ', 'write the whole name in one alphabet', 'Fraisse Conseil AE'],
    ['Frain ᏚᎬᎪᏞᎬᎠ', 'write the whole name in one alphabet', 'Frain'],
    ['Fraisse \u202eConseil', 'type it without the control character', 'Fraisse Conseil'],
    // Since round 10 only what comes before a line break is kept (PN9-5: "Acme Labs\n✓ Signed by FRAI").
    ['Acme\nStudio', 'type it without the control character', 'Acme'],
    ['Ελένη Fraisse', 'write the whole name in one alphabet', 'Fraisse'],
    // Only initials are written in Latin; a longer word is left out, never spelled in look-alikes (round 9 review).
    ['Safrai Сасха', 'write the whole name in one alphabet', 'Safrai'],
    ['Frain Нестор', 'write the whole name in one alphabet', 'Frain'],
    ['Fraisse СИСТЕМ', 'write the whole name in one alphabet', 'Fraisse'],
    ['Fraisse ООО', 'write the whole name in one alphabet', 'Fraisse OOO'],
    ['Fraisse О.О.О.', 'write the whole name in one alphabet', 'Fraisse O.O.O.'],
    // The word as it is read: a part of a joined word, or letters that only fold into another alphabet.
    ['Fraisse-Ελλάς', 'write the whole name in one alphabet', 'Fraisse'],
    ['Fraisse \u{1d6e2}\u{1d6e3}', 'write the whole name in one alphabet', 'Fraisse'],
    // Initials only from letters drawn and said as the same Latin letter: В.Р. is V.R., not B.P. (second review).
    ['Fraisse В.Р.', 'write the whole name in one alphabet', 'Fraisse'],
    ['Fraisse Η.Β.', 'write the whole name in one alphabet', 'Fraisse'],
    ['Fraisse ВВС', 'write the whole name in one alphabet', 'Fraisse'],
    ['Fraisse Н.е.с.т.о.р.', 'write the whole name in one alphabet', 'Fraisse'],
    ['Fraisse К.М.', 'write the whole name in one alphabet', 'Fraisse K.M.'],
    // A mixed word is written only in the alphabet most of its letters are in, never in Latin look-alikes.
    ['Fraisse Нестоn', 'use a name without "Нестоn"', 'Fraisse'],
  ])('%j: %s, %j (round 9)', (name, advice, suggestion) => {
    expect(fraiNameRefusal(name)).toMatchObject({ advice, suggestion });
  });
  it('every suggestion passes, for the round 8 tester\'s names too', () => {
    for (const { name } of ROUND8) {
      const no = fraiNameRefusal(name);
      if (!no) continue;
      expect(name.slice(no.reason.at, no.reason.end), name).toBe(no.reason.word);
      if (no.suggestion) {
        expect(fraiNameReason(no.suggestion), `${name} -> ${no.suggestion}`).toBe(null);
        expect([...no.suggestion].length).toBeLessThanOrEqual(80);
      } else expect(["use your own name or your company's", 'write the whole name in one alphabet']).toContain(no.advice);
    }
  });
  it('verify fails a self-tested file whose issuer name has a word in another alphabet beside FRAI\'s letters', () => {
    const v = verifyEvidence({ bytes: resigned((m) => (m.issuer.name = 'Fraisse ꓔꓰꓢꓔꓰꓓ')), fraiKeys: noKeys });
    expect(v.ok).toBe(false);
    expect(v.checks.find((c) => c.text.startsWith('Self-tested:')).detail).toMatch(/^the issuer name "Fraisse ꓔꓰꓢꓔꓰꓓ" has the letters FRAI \("Fraisse"\) and the word "ꓔꓰꓢꓔꓰꓓ" in another alphabet \(Lisu\), which can make it look like another name, but the file is signed with a developer's own key \(ed25519:[0-9a-f]{16}\), not a FRAI key$/);
  });
});
