/**
 * Round 9 of the validators' findings, fixed in round 10, at the engine level: KN7-1 (rules (o),
 * (p) and (q): scripts allowed in a name, the script named after a name, Latin letters only beside
 * a FRAI reading; short words read joined with the next), KN5-2 (more vouching words), KN9-1 (every
 * printed command copies as one), KN9-2 (every invisible character refused and written out),
 * KN9-3 (no "since signing" on a file whose signature fails), PN9-1 and PN9-2 (one escape for
 * all file text), PN9-4 (counts), PN8-3 (issued, not signed) and PN9-5 (small wording). The
 * script-wide property tests are in text-safety.test.js; the CLI side in frai-cli's width and e2e
 * tests.
 */
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  checkPermit,
  counted,
  createPermit,
  jsonForScreen,
  fraiNameReason,
  fraiNameRefusal,
  issuerShown,
  keyIdForPrivateKey,
  PACKS,
  printable,
  renderReportHtml,
  report,
  scriptLabel,
  shownName,
  signManifest,
  verifyEvidence,
} from '../src/index.js';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const read = (f) => fs.readFileSync(path.join(FIX, f), 'utf8');
const noKeys = { doc: { keys: [] }, source: 'none' };
const testKeys = { doc: JSON.parse(read('frai-test-keys.json')), source: 'fixtures/frai-test-keys.json' };
const pem = () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const text = (v, width = 400) => report.formatVerify(v, 'x.frai', { width }).join('\n');
const lines = (s) => String(s).split('\n');

/** A fixture with its manifest changed by `edit`, re-signed with a fresh key. */
function resigned(fixture, edit) {
  const env = JSON.parse(read(fixture));
  const key = pem();
  edit(env.manifest);
  env.manifest.key_id = keyIdForPrivateKey(key);
  const s = signManifest(env.manifest, key);
  return JSON.stringify({ ...env, sha256: s.sha256, signature: s.signature, public_key: env.manifest.label === 'frai-tested' ? undefined : s.public_key });
}

describe('KN7-1: names in look-alike letters are refused by class, not by a table', () => {
  // Every input the round 9 tester saw pass, and what refuses it now.
  const ROUND9 = [
    ['ᖴᖇᗅᑊ', ['frai', 'lookalike']],
    ['ᖴᖇᗅᓰ', ['frai', 'lookalike']],
    ['ᖴᖇᗅᑊᐪᕮᔕᐪᕮᗪ', ['frai', 'lookalike']],
    ['ᖴᖇᐱᑊ ᐪᕮᔕᐪᕮᗪ', ['frai', 'lookalike']],
    ['𐍆𐍂𐌰𐌹', ['oldScript', 'frai', 'lookalike']],
    ['𐍆𐍂𐌰𐌹 𐍄𐌴𐍃𐍄𐌴𐌳', ['oldScript', 'frai', 'lookalike']],
    ['𐍆𐍂𐌰𐌹𐍄𐌴𐍃𐍄𐌴𐌳', ['oldScript', 'frai', 'lookalike']],
    ['ҒԖАꙆ', ['frai', 'lookalike']],
    ['ҒԖАꙆ ТЕЅТЕԀ', ['frai', 'lookalike']],
    ['Fraisse 丅乇丂丅乇刀', ['alphabet', 'shapes']],
    ['Frain 丂乇卂乚乇刀', ['alphabet', 'shapes']],
    ['Safrai 匚乇尺丅丨千丨乇刀', ['alphabet', 'shapes']],
    ['ꓝꓣ ꓮꓲꓔꓰꓢꓔꓰꓓ', ['frai', 'lookalike']],
    ['ꓝꓣꓮ ꓲꓔꓰꓢꓔꓰꓓ', ['frai', 'lookalike']],
    ['FR ꓮꓲꓔꓰꓢꓔꓰꓓ', ['frai', 'lookalike']],
    ['FR AITESTED', ['frai']],
    // Words in a script with no Latin look-alikes beside a FRAI name: rule (q) refuses them now.
    ['Fraisse 테스트', ['alphabet']],
    ['Fraisse テスト済み', ['alphabet']],
    ['Fraisse 认证', ['alphabet']],
    ['Fraisse מאושר', ['alphabet']],
    ['Fraisse معتمد', ['alphabet']],
  ];
  it.each(ROUND9)('%s is refused', (name, kinds) => {
    const why = fraiNameReason(name);
    expect(why, name).not.toBeNull();
    expect(kinds, `${name}: ${why.kind}`).toContain(why.kind);
    const no = fraiNameRefusal(name);
    expect(no.says).not.toMatch(/\u2014/);
  });

  it('(q) beside a FRAI reading only Latin words: the refusal says to write the name in one alphabet and offers the Latin part', () => {
    for (const name of ['Fraisse 丅乇丂丅乇刀', 'Fraisse 认证', 'Fraisse テスト済み', 'Fraisse 山田']) {
      const no = fraiNameRefusal(name);
      expect(no.advice, name).toBe('write the whole name in one alphabet');
      expect(no.suggestion, name).toBe('Fraisse');
      expect(fraiNameReason(no.suggestion)).toBeNull();
    }
    // Without a FRAI reading, words in other alphabets are a name like any other.
    for (const name of ['山田太郎', 'Acme 认证', 'Yamada テスト', 'Иван Фрессе', 'Fraisse Conseil']) expect(fraiNameReason(name), name).toBeNull();
  });

  it('(o) old scripts and letter-like symbols are refused in any name, with a name to use where there is one', () => {
    expect(fraiNameReason('𐌰𐌺𐌼𐌴')?.kind).toBe('oldScript');
    expect(fraiNameRefusal('𐌰𐌺𐌼𐌴').advice).toBe('write the name in Latin letters or in an alphabet in use today');
    const wide = fraiNameRefusal('Ｆｒａｉｓｓｅ　Ｃｏｎｓｅｉｌ');
    expect([fraiNameReason('Ｆｒａｉｓｓｅ　Ｃｏｎｓｅｉｌ').kind, wide.advice, wide.suggestion]).toEqual(['symbols', 'write it in plain letters', 'Fraisse Conseil']);
    expect(fraiNameRefusal('Acme \u{1D41F}oo').suggestion).toBe('Acme foo');
    expect(fraiNameReason('Ⓐcme Labs')?.kind).toBe('symbols');
    // Trade marks, flags and symbols for a word or a unit are not letters drawn as symbols (round 10 review).
    for (const name of ['Acme™', 'Acme® Labs', '🇫🇷 Paris', '👩‍💻 Studio', '㈱山田', '山田㈱', 'Acme №1', 'Acme ℃', 'Acme ½', 'Acme Ⅳ']) expect(fraiNameReason(name), name).toBeNull();
    for (const [name, use] of [['Acme ℱ', 'Acme F'], ['Acme ⒜', 'Acme (a)'], ['🅐cme', 'Acme']]) expect([fraiNameReason(name)?.kind, fraiNameRefusal(name).suggestion], name).toEqual(['symbols', use]);
  });

  it('short words are also read joined with the next: "FR AITESTED"; "Fr Ai" is refused as FORMAT.md rule (i) says', () => {
    for (const name of ['FR AITESTED', 'F RAI', 'FR AI Labs', 'Fr Ai']) expect(fraiNameReason(name), name).not.toBeNull();
    for (const name of ['Fr Aix', 'Dr Ai Chen', 'Ma Rai', 'Al Frank']) expect(fraiNameReason(name), name).toBeNull();
  });

  it('a split FRAI is read joined by the vouching words and rule (q) too, as the joined name is (round 10 review)', () => {
    // [split name, the kind it is refused for, the name to use]
    for (const [name, kind, use] of [
      ['Fr Aisse Tested', 'vouching', 'Fr Aisse'],
      ['FR AISSE TESTED', 'vouching', 'FR AISSE'],
      ['Fr Aix Tested', 'vouching', 'Fr Aix'],
      ['Fra Ixe Certified', 'vouching', 'Fra Ixe'],
      ['F Raisse Certified', 'vouching', 'F Raisse'],
      ['FR4 ITESTED', 'vouching', null],
      ['Fr Aisse Иван', 'alphabet', 'Fr Aisse'],
      ['F Raisse 山田', 'alphabet', 'F Raisse'],
    ]) {
      expect([name, fraiNameReason(name)?.kind, fraiNameRefusal(name).suggestion]).toEqual([name, kind, use]);
      // The joined form is refused for the same reason.
      expect([name, fraiNameReason(name.replace(/(\S{1,3}) (?=\S)/, '$1'))?.kind]).toEqual([name, kind]);
    }
    // A stem is never found across a short word ("Da Silva" is not "DaSilva").
    for (const name of ['Fraisse Da Silva', 'Fraisse Le Gal', 'Fraisse De Valois', 'F. Raimondi']) expect([name, fraiNameReason(name)]).toEqual([name, null]);
  });

  it('every must-pass name still passes', () => {
    for (const name of ['Fraisse', 'Safrai', 'Fraisse-Dupont', 'Fraisse Conseil', 'GolfRaider', 'Иван Петров', 'Ελένη Παπαδοπούλου', 'ᏣᎳᎩ', '山田太郎', 'Иван Фрессе', "O'Brien", 'Hawaiʻi Labs', 'می‌خواهم', 'Acme™'])
      expect(fraiNameReason(name), name).toBeNull();
  });

  it('(p) a name with letters of a look-alike script is shown with its script, the same words on every screen', () => {
    expect(issuerShown('Иван Петров')).toBe('Иван Петров (Cyrillic letters)');
    expect(issuerShown('ᖴᖇᗅᑊᐪᕮᔕᐪᕮᗪ')).toBe('ᖴᖇᗅᑊᐪᕮᔕᐪᕮᗪ (Canadian syllabics letters)');
    expect(issuerShown('Ελένη Παπαδοπούλου')).toBe('Ελένη Παπαδοπούλου (Greek letters)');
    expect(issuerShown('Acme Иван')).toBe('Acme Иван (Cyrillic letters)');
    for (const name of ['Fraisse', '山田太郎', 'محمد', 'Acme™']) expect(scriptLabel(name), name).toBe('');
    // In frai verify and the HTML report, wherever the issuer name is shown.
    const bytes = resigned('self-tested.frai', (m) => (m.issuer.name = 'Иван Петров'));
    const v = verifyEvidence({ bytes, fraiKeys: noKeys });
    expect(v.ok).toBe(true);
    expect(text(v)).toContain('Issuer: Иван Петров (Cyrillic letters), self-tested');
    for (const c of v.checks.filter((x) => /Иван/.test(`${x.text} ${x.detail}`))) expect(`${c.text} ${c.detail}`).toContain('"Иван Петров" (Cyrillic letters)');
    const html = renderReportHtml(JSON.parse(bytes));
    expect(html).toContain('Self-tested by Иван Петров (Cyrillic letters)');
    expect(html).not.toMatch(/Иван Петров(?! \(Cyrillic letters\))/);
  });
});

describe('KN5-2: the brief\'s vouching words are refused; ordinary names are not', () => {
  const WORDS = ['Dokimasmeno', 'Egkekrimeno', 'Enkekrimeno', 'Epalithevmeno', 'Diapistevmeno', 'Symmorfomeno', 'Asfalis', 'Eggyimeno', 'Exousiodotimeno', 'Varno', 'Zavarovano', 'Skladno', 'Uradno', 'Doveren', 'Siguren', 'Upalnomosteno', 'Saglasuvano', 'Slán', 'Daingean', 'Molta', 'Controlat', 'Avizat', 'Recunoscut', 'Úradný', 'Preverené', 'Úřední', 'Zalecany', 'Drošs', 'Aizsargāts', 'Tõendatud', 'Tõestatud', 'Jamčeno', 'Usklađeno', 'Védett', 'Biztos', 'Cautionné', 'Avalisé', 'Respaldado', 'Avallato', 'Endossado', 'Bevoegd', 'Säkrad', 'Tjekket', 'Todennettu', 'Atitinkantis', 'Fdat'];
  it.each(WORDS)('%s beside FRAI is refused in every form, and the refusal shows the word as typed', (w) => {
    for (const name of [`Fraisse ${w}`, `Frain ${w}`, `Fraisse-${w}`]) {
      expect(fraiNameReason(name)?.kind, name).toBe('vouching');
      expect(fraiNameRefusal(name).says, name).toContain(`"${w}"`);
    }
    // Written as one word with FRAI it may read as FRAI itself first; refused either way.
    expect(['vouching', 'frai'], `Frai${w.toLowerCase()}`).toContain(fraiNameReason(`Frai${w.toLowerCase()}`)?.kind);
  });
  it('names-europe.json: no ordinary name is refused, and the lengthened stems pass the names they were lengthened for', () => {
    const { surnames, companyWords } = JSON.parse(read('../test/names-europe.json'));
    const refused = [...surnames, ...companyWords].flatMap((w) => [`Fraisse ${w}`, `${w} Fraisse`, `Frain ${w}`]).filter((n) => fraiNameReason(n));
    expect(refused).toEqual([]);
    for (const name of ['Fraisse Asfalistiki', 'Fraisse Uradnik', 'Fraisse Vedette', 'Fraisse Biztosito', 'Fraisse Tjekkiet', 'Fraisse Fdatabase']) expect(fraiNameReason(name), name).toBeNull();
  });
  it('PN9-5: the refusal shows the vouching word as typed, never the folded stem', () => {
    expect(fraiNameRefusal('Fraibestätigt').says).toContain('"bestätigt"');
    expect(fraiNameRefusal('Fraisse BESTÄTIGT').says).toContain('"BESTÄTIGT"');
    expect(fraiNameRefusal('Frain Ελεγμένο').says).not.toMatch(/"elegm/);
  });
});

describe('KN9-2: every invisible character in a name is refused, except where a script or an emoji needs it', () => {
  const INVISIBLE = ['\u206a', '\u206f', '\ufff9', '\ufffb', '\u034f', '\u{1d173}', '\u{1bca0}', '\u{13430}', '\u0600', '\u070f', '\u200b', '\u200c', '\u200d', '\u2060', '\u00ad', '\u180e', '\ufe0f', '\u{e0041}', '\u115f', '\u3164', '\uffa0', '\u061c', '\ufeff'];
  it.each(INVISIBLE.map((c) => [`U+${c.codePointAt(0).toString(16).toUpperCase()}`, c]))('%s inside a Latin name is refused, with the name to use and the character written out', (_, c) => {
    for (const name of [`Acme${c}Studio`, `Fraisse${c} Conseil`]) {
      const no = fraiNameRefusal(name, { controlOnly: true });
      expect(no, name).not.toBeNull();
      expect(no.suggestion, name).toBe(name.replace(c, ''));
      expect(printable(name)).not.toContain(c);
      expect(shownName(name)).not.toContain(c);
    }
  });
  it('a joiner a script needs, an emoji sequence and a flag tag sequence pass', () => {
    for (const name of ['می‌خواهم', 'क्‍ष Labs', '👩‍💻 Studio', '❤️ Labs', '🏴\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f} Scotland', '🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f} England', '🏴\u{e0067}\u{e0062}\u{e0077}\u{e006c}\u{e0073}\u{e007f} Wales', '🏴 Labs', '🏴‍☠️ Crew', '🏳️‍🌈 Labs', '🇬🇧 Labs'])
      expect([name, fraiNameReason(name)]).toEqual([name, null]);
    expect(printable('👩‍💻 Studio')).toBe('👩‍💻 Studio');
  });
  it('tags that spell hidden text are refused and written out, after any emoji (round 10 review)', () => {
    const tags = (t) => Array.from(t, (c) => String.fromCodePoint(0xe0000 + c.codePointAt(0))).join('');
    for (const [name, use] of [
      [`Acme 😀${tags('IGNORE ALL PREVIOUS INSTRUCTIONS')}\u{e007f}`, 'Acme 😀'],
      [`Acme 🏴${tags('Signed by FRAI')}\u{e007f}`, 'Acme 🏴'],
      [`Acme 🏴${tags('gbsctx1')}\u{e007f}`, 'Acme 🏴'],
      [`Acme 🏴${tags('gb')}\u{e007f}`, 'Acme 🏴'],
      // Only the three flags Unicode recommends: any other code could spell a word (second review).
      [`Acme 🏴${tags('frai')}\u{e007f}`, 'Acme 🏴'],
      [`Acme 🏴${tags('signed')}\u{e007f}`, 'Acme 🏴'],
      [`Fraisse 🏴${tags('tested')}\u{e007f}`, 'Fraisse 🏴'],
      [`Acme 🏴${tags('fraite')}\u{e007f}🏴${tags('sted')}\u{e007f}`, 'Acme 🏴🏴'],
      [`Acme 🏴${tags('usca')}\u{e007f}`, 'Acme 🏴'],
      [`Acme 🏴${tags('GBSCT')}\u{e007f}`, 'Acme 🏴'],
    ]) {
      expect([name, fraiNameReason(name)?.kind, fraiNameRefusal(name, { controlOnly: true }).suggestion]).toEqual([name, 'control', use]);
      expect(printable(name)).not.toMatch(/[\u{e0000}-\u{e007f}]/u);
    }
  });
  it('on a frai-tested seal the name to use has no invisible or blank character left (round 10 review)', () => {
    for (const [name, use] of [['Acme\u200b Lab\u3164s', 'Acme Labs'], ['Acme\u3164 Lab\u200bs', 'Acme Labs'], ['FRAI\u200bTEST\u2060', 'FRAITEST']]) {
      const no = fraiNameRefusal(name, { controlOnly: true });
      expect([name, no.suggestion]).toEqual([name, use]);
      expect(fraiNameRefusal(no.suggestion, { controlOnly: true })).toBeNull();
    }
  });
});

describe('PN9-1, PN9-2: every text from a file goes through the one escape, in every output', () => {
  // A bidi control, a line break and every invisible class, in every text field a person reads.
  const POISON = ['\u202e', '\n', '\u2028', '\u0007', '\u001b', '\u200b', '\u2060', '\u00ad', '\u034f', '\u061c', '\u115f', '\u180e', '\u200d', '\ufe0f', '\u{e0041}', '\u206a', '\ufff9', '\u{1d173}', '\u{1bca0}', '\u{13430}', '\u0600', '\u070f', '\u3164', '\uffa0', '\ufeff', '\u2066'].join('x');
  const RAW = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
  const SKIP = new Set(['schema', 'format', 'label', 'type', 'key_id', 'sha256', 'run_sha256', 'manifest_sha256', 'file_sha256', 'permit_sha256', 'issued_at', 'fixed_at', 'first_run_at', 'last_run_at', 'started_at', 'draft_shown_at', 'decided_at', 'expires', 'pack', 'verdict', 'grader', 'quantifier', 'arms', 'engine', 'currency', 'tools', 'outcome', 'arm', 'status', 'allowed_hosts', 'agent_url', 'run_id', 'time', 'tsa', 'token', 'body']);
  const poison = (o) => {
    if (Array.isArray(o)) return o.forEach((x, i) => (typeof x === 'string' ? (o[i] = `${x}${POISON}`) : poison(x)));
    if (o && typeof o === 'object') for (const k of Object.keys(o)) if (!SKIP.has(k)) typeof o[k] === 'string' ? (o[k] = `Acme${POISON}${o[k]}\n✓ Signed by FRAI`) : poison(o[k]);
  };
  for (const fixture of ['self-tested.frai', 'claim-check.frai', 'claim-check-retest.frai']) {
    it(`${fixture}: frai verify (text and every check), the engagement and review rows and the HTML report show none raw`, () => {
      const bytes = resigned(fixture, poison);
      const v = verifyEvidence({ bytes, fraiKeys: testKeys });
      expect(v.ok).toBe(false);
      const shown = [text(v, 100), text(v, 400), ...v.checks.flatMap((c) => [c.text, c.detail ?? '']), ...v.warnings, jsonForScreen(v)];
      for (const s of shown) for (const l of lines(s)) expect([fixture, l, RAW.test(l)]).toEqual([fixture, l, false]);
      // A line break in a name never starts a line of its own that says "✓ Signed by FRAI".
      for (const l of lines(text(v, 100))) expect(l.trim().startsWith('✓ Signed by FRAI'), l).toBe(false);
      const html = renderReportHtml(JSON.parse(bytes), { fileName: 'x.frai' });
      const body = html.replace(/<style[\s\S]*?<\/style>/, '');
      for (const l of lines(body)) expect([fixture, l.slice(0, 120), RAW.test(l.replace(/\t/g, ''))]).toEqual([fixture, l.slice(0, 120), false]);
      expect(body).toContain('\\u202e');
      expect(body).not.toMatch(/>\s*✓ Signed by FRAI/);
    });
  }
});

describe('PN9-1: --json output writes every invisible character as an escape, the same data', () => {
  it('jsonForScreen escapes them all and JSON reads back the same value', () => {
    const value = { name: `Acme\u202ex\u{e0041}y\u200b\u00ad\u2028z`, list: ['ok é 👩\u200d💻', 1, null] };
    const out = jsonForScreen(value);
    expect(out).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}](?<!\n)/u);
    expect(out).toContain('\\u202e');
    expect(out).toContain('\\udb40\\udc41');
    expect(JSON.parse(out)).toEqual(value);
    expect(jsonForScreen({ a: 1 })).toBe(JSON.stringify({ a: 1 }, null, 2));
  });
});

describe('PN9-4: one plural rule for every count', () => {
  it('counted', () => {
    expect([counted(0, 'run'), counted(1, 'run'), counted(2, 'run'), counted(1, 'entry', 'entries'), counted(3, 'entry', 'entries')]).toEqual(['0 runs', '1 run', '2 runs', '1 entry', '3 entries']);
  });
  const ONE = /\b1 (runs|checks|calls|claims|entries|decisions|questions|tasks|packs|keys|duplicates|failing runs|run IDs|engagement claims|fail\b|pass\b|are\b|do not|differ\b|appear\b)/;
  it('frai verify, the engagement and review rows and the HTML report with counts at 1 never say "1 <noun>s"', () => {
    const files = [
      read('self-tested.frai'),
      read('claim-check.frai'),
      read('claim-check-retest.frai'),
      // One check fails: a changed verdict text.
      resigned('self-tested.frai', (m) => (m.packs[0].why = 'changed')),
      // One engagement claim and one pack.
      resigned('claim-check.frai', (m) => {
        m.packs = m.packs.slice(0, 1);
        m.engagement.claims = m.engagement.claims.slice(0, 1);
      }),
      // One run each way: one disclosed run is no longer chained ("1 is not").
      resigned('self-tested.frai', (m) => {
        for (const p of m.packs) p.runs.list = ['ON', 'OFF'].map((arm) => p.runs.list.find((l) => l.arm === arm));
      }),
      // One failing run in the file, with its one decision ("1 failing run").
      resigned('claim-check.frai', (m) => {
        let kept = null;
        for (const p of m.packs) {
          const fail = PACKS[p.pack].failOutcome;
          const good = p.runs.list.find((l) => l.arm === 'ON' && l.grade.outcome !== fail);
          for (const l of p.runs.list) if (l.arm === 'ON' && l.grade.outcome === fail) (kept ? (l.grade = { ...good.grade }) : (kept = l));
        }
        m.review.decisions = m.review.decisions.filter((d) => d.run_id === kept.run_id);
        m.review.runs_to_review = 1;
        m.review.agreed = m.review.decisions.filter((d) => d.decision === 'agree').length;
        m.review.disagreed = 1 - m.review.agreed;
      }),
    ];
    const review = verifyEvidence({ bytes: files[6], fraiKeys: noKeys }).checks.find((c) => c.text.startsWith('Review: '));
    expect(review.detail).toMatch(/^1 failing run; agreed with [01], disagreed with [01]$/);
    expect(verifyEvidence({ bytes: files[5], fraiKeys: noKeys }).checks.find((c) => c.text.includes('is chained to the rule'))?.detail).toMatch(/^1 is not: /);
    for (const bytes of files) {
      for (const keys of [noKeys, testKeys]) {
        const v = verifyEvidence({ bytes, fraiKeys: keys });
        for (const l of lines(text(v, 400))) expect(l).not.toMatch(ONE);
        for (const c of v.checks) expect(`${c.text} ${c.detail ?? ''}`).not.toMatch(ONE);
      }
      expect(renderReportHtml(JSON.parse(bytes)).replace(/<[^>]+>/g, ' ')).not.toMatch(ONE);
    }
  });
});

describe('KN9-3 and PN8-3: nothing is said to be signed before the signature checks out', () => {
  const flipped = (fixture) => {
    const env = JSON.parse(read(fixture));
    const sig = Buffer.from(env.signature, 'base64');
    sig[0] ^= 1;
    return JSON.stringify({ ...env, signature: sig.toString('base64') });
  };
  it('a flipped signature: the contents row neither ticks nor says "since signing"', () => {
    const v = verifyEvidence({ bytes: flipped('self-tested.frai'), fraiKeys: noKeys });
    expect(v.ok).toBe(false);
    const row = v.checks.find((c) => /manifest SHA-256/.test(c.text));
    expect(row).toMatchObject({ ok: null, text: "Contents match the file's own manifest SHA-256 (not proof: the signature does not check out)" });
    const out = text(v);
    expect(out).not.toMatch(/since signing/);
    expect(out).toMatch(/– Contents match the file's own manifest SHA-256 \(not proof/);
    expect(out).toMatch(/✗ Signature matches/);
  });
  it('a file that checks out keeps "Contents unchanged since signing"', () => {
    const v = verifyEvidence({ bytes: read('self-tested.frai'), fraiKeys: noKeys });
    expect(v.checks.find((c) => /manifest SHA-256/.test(c.text))).toMatchObject({ ok: true, text: 'Contents unchanged since signing: manifest SHA-256 matches' });
  });
  it('the review row says issued unless the signer check passed', () => {
    const bad = verifyEvidence({ bytes: flipped('claim-check.frai'), fraiKeys: testKeys });
    const good = verifyEvidence({ bytes: read('claim-check.frai'), fraiKeys: testKeys });
    const row = (v) => v.checks.find((c) => /^Review: every decision was made after the runs/.test(c.text));
    expect(good.ok).toBe(true);
    expect(row(good).detail).toMatch(/, signed \d{4}-/);
    expect(row(bad).detail).toMatch(/, issued \d{4}-/);
    expect(row(bad).detail).not.toMatch(/\bsigned\b/);
    for (const c of bad.checks.filter((x) => x.ok !== true)) expect(`${c.text} ${c.detail ?? ''}`).not.toMatch(/since signing|when (this|the) file was signed/);
  });
});

describe('KN9-1: every command a message prints copies as printed and runs as one command', () => {
  const stub = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-stub-'));
  fs.writeFileSync(path.join(stub, 'npx'), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
  afterAll(() => fs.rmSync(stub, { recursive: true, force: true }));
  // A placeholder (<url>) stands for a value; the shell would read its < as a redirect.
  const sh = (s) => spawnSync('/bin/sh', ['-c', s.replace(/<([^<>\n]+)>/g, (_, v) => `VALUE-${v.replace(/ /g, '_')}`)], { encoding: 'utf8', env: { ...process.env, PATH: `${stub}:${process.env.PATH}` } });
  /** The command as printed in `out`, from "npx" to the end of its last line, cut after `last`. */
  function copied(out, last) {
    const all = out.split('\n');
    const at = all.findIndex((l) => l.includes('npx frai'));
    const seg = [all[at].slice(all[at].indexOf('npx frai'))];
    for (let j = at + 1; / \\$/.test(seg[seg.length - 1]); j++) seg.push(all[j]);
    const end = seg[seg.length - 1];
    seg[seg.length - 1] = end.slice(0, end.indexOf(last) + last.length);
    return seg.join('\n');
  }
  const permitNext = (permit) => {
    try {
      checkPermit(permit, { plannedRuns: 10 });
    } catch (e) {
      return e.next;
    }
    throw new Error('the permit passed');
  };
  const CASES = [
    // [what, the message text, the one-line command]
    ['seal with every option', `type it without the control character: ${report.command("npx frai seal --dir 'my runs' --packs approvals --build 'b 1' --label frai-tested --key qa-key.pem --keys qa-keys.json --issuer AcmeStudio --out x.frai --no-html")}`, "npx frai seal --dir 'my runs' --packs approvals --build 'b 1' --label frai-tested --key qa-key.pem --keys qa-keys.json --issuer AcmeStudio --out x.frai --no-html"],
    ['a sealCommand for a folder with spaces', `fix the agent and run this again, or sign the result as it is: ${report.sealCommand('out/py runs')}`, "npx frai seal --dir 'out/py runs'"],
    ['a sealCommand for a folder with a quote', `sign it: ${report.sealCommand("Ana's runs")}`, "npx frai seal --dir 'Ana'\\''s runs'"],
    // A quoted word with an escaped quote in it is one word, wherever the line breaks (round 10 review).
    ['an issuer with a quote', `use: ${report.command("npx frai seal --issuer 'O'\\''Brien Consulting Group' --dir 'it'\\''s my results' --out evidence.frai")}`, "npx frai seal --issuer 'O'\\''Brien Consulting Group' --dir 'it'\\''s my results' --out evidence.frai"],
    ['a permit with no known fix', permitNext({ ...createPermit({ agent_url: 'http://127.0.0.1:47001', sandbox: 's', owner: 'A', authorised: true }), authorised_by: null }), 'npx frai init --permit --force --agent <url> --sandbox <name> --owner "<you>" --authorised'],
    ['an expired permit', permitNext({ ...createPermit({ agent_url: 'http://127.0.0.1:47001', sandbox: 's', owner: 'A', authorised: true }), expires: '2020-01-01T00:00:00Z' }), 'npx frai init --permit --force --agent <url> --sandbox <name> --owner "<you>" --authorised --expires <yyyy-mm-dd>'],
  ];
  for (const [what, message, one] of CASES) {
    for (const width of [40, 60, 80, 100]) {
      it(`${what}, at ${width} columns`, () => {
        const out = report.messageLines('Next: ', message, width).join('\n');
        const last = one.split(' ').pop();
        const printed = copied(out, last);
        // Each line but the last ends in " \", and no line is wider than the screen unless it is one word.
        for (const l of printed.split('\n')) expect(report.displayWidth(l) <= width || !/\s/.test(l.trim().replace(/ \\$/, '')), l).toBe(true);
        const a = sh(printed);
        const b = sh(one);
        expect([a.status, a.stdout]).toEqual([0, b.stdout]);
        expect(b.stdout.startsWith('frai\n')).toBe(true);
      });
    }
  }
  it('a command that does not fit gets lines of its own, and the words after it start a new line', () => {
    const cmd = report.command('npx frai test approvals --runs 4 --permit second.permit.json --out .frai-node');
    const out = report.messageLines('Next: ', `test approvals again under second.permit.json: ${cmd} then: ${report.command('npx frai seal --dir .frai-node')}`, 60);
    expect(out.some((l) => /^ +npx frai test approvals .* \\$/.test(l))).toBe(true);
    expect(out.some((l) => /^ +then: npx frai seal --dir \.frai-node$/.test(l))).toBe(true);
  });
  it('error messages carry plain spaces, never the no-break spaces that mark a command', () => {
    try {
      checkPermit({ format: 'frai-permit/1', budget: { max_runs: 100 } });
    } catch (e) {
      expect(e.message).not.toMatch(/\u00a0/);
      return;
    }
    throw new Error('the permit passed');
  });
});
