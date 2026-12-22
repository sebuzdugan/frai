/**
 * Text that came from a file or an agent is shown to people. These helpers keep it from steering a
 * terminal or a page: no escape codes, no hidden line breaks, no reordering of the text around it.
 */

// C0 controls, DEL and C1 controls; line and paragraph separators; bidi embeddings, overrides and
// isolates, and since the round 9 review the bidi marks LRM, RLM and ALM (they reorder the text
// around them); zero-width and invisible characters. The zero-width joiner and non-joiner are not
// here: Persian and Indic names and emoji need them.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069\u200b\u200e\u200f\u061c\u2060-\u2064\ufeff]/gu;

const hex = (ch) => {
  const c = ch.codePointAt(0);
  return c < 0x100 ? `\\x${c.toString(16).padStart(2, '0')}` : `\\u${c.toString(16).padStart(4, '0')}`;
};
const NAMED = { '\n': '\\n', '\r': '\\r', '\t': '\\t' };

/**
 * The text with every unsafe character written out visibly (an escape code becomes "\x1b", a
 * line break "\n"), so a crafted name or reason prints as one plain line. `multiline` keeps "\n".
 */
export function printable(value, { multiline = false } = {}) {
  return String(value ?? '').replace(UNSAFE, (ch) => (multiline && ch === '\n' ? ch : NAMED[ch] ?? hex(ch)));
}

/** The unsafe characters in a string (none for plain text), written out visibly. */
export function unsafeChars(value, { multiline = false } = {}) {
  const found = new Set();
  for (const ch of String(value ?? '').match(UNSAFE) ?? []) if (!(multiline && ch === '\n')) found.add(NAMED[ch] ?? hex(ch));
  return [...found];
}

// Fields that are paragraphs, where a line break is part of the text: the rule as people read it,
// and in a Claim Check the buyer's questions, the vendor's answers, what was not tested and a
// reviewer's notes. Everywhere else a line break could fake a new line of output.
const MULTILINE_PATH = /\.rule\.body\.text$|(^|\.)engagement\.claims\[\d+\]\.(question|answer)$|(^|\.)engagement\.not_tested\[\d+\]$|(^|\.)review\.decisions\[\d+\]\.note$/;

/** Every string in a manifest (keys too) that holds unsafe characters, as "manifest.x.y has \n". */
export function unsafeTextIn(manifest, path = 'manifest') {
  const out = [];
  const walk = (v, p) => {
    if (typeof v === 'string') {
      const bad = unsafeChars(v, { multiline: MULTILINE_PATH.test(p) });
      if (bad.length) out.push(`${p} has ${bad.join(' ')}`);
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${p}[${i}]`));
    else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        const bad = unsafeChars(k);
        if (bad.length) out.push(`a key in ${p} has ${bad.join(' ')}`);
        walk(x, `${p}.${printable(k)}`);
      }
    }
  };
  walk(manifest, path);
  return out;
}

/** Paragraph text from a person: Windows and old Mac line breaks become "\n", tabs a space. */
export function paragraph(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
}

// Letters and symbols that look like the Latin letters of "FRAI" (and a few they sit with), and
// Latin letters that a reader takes as plain ones ("ß" as ss). Not a full confusables table: the
// label and the key are what make a file FRAI-tested, and this only stops a self-tested file from
// carrying a name that reads as FRAI. A look-alike that is not here still counts, as a wildcard
// (see `looksLikeFrai`).
const CONFUSABLE = {
  // Cyrillic
  а: 'a', А: 'A', е: 'e', Е: 'E', і: 'i', І: 'I', ӏ: 'i', Ӏ: 'I', о: 'o', О: 'O', р: 'p', Р: 'P', г: 'r', Г: 'r', ѓ: 'r', ф: 'f', Ф: 'F', ғ: 'f', Ғ: 'F', ї: 'i', Ї: 'I', Я: 'R', Д: 'A',
  // and the other Cyrillic letters drawn like Latin ones, so a word in them alone reads as Latin
  // too ("Fraisse ТЕЅТ"; round 8). None of them is F, R, A or I.
  Т: 'T', т: 't', В: 'B', в: 'b', Н: 'H', н: 'h', К: 'K', к: 'k', М: 'M', м: 'm', С: 'C', с: 'c', Х: 'X', х: 'x', У: 'Y', у: 'y', Ѕ: 'S', ѕ: 's',
  Ј: 'J', ј: 'j', Һ: 'H', һ: 'h', Ү: 'Y', ү: 'y', Ԁ: 'D', ԁ: 'd', Ԛ: 'Q', ԛ: 'q', Ԝ: 'W', ԝ: 'w', Ѵ: 'V', ѵ: 'v', Ь: 'b',
  // Greek
  α: 'a', Α: 'A', Λ: 'A', λ: 'a', Δ: 'A', ι: 'i', Ι: 'I', ί: 'i', ϊ: 'i', ρ: 'p', Ρ: 'P', ϝ: 'f', Ϝ: 'F', ε: 'e', Ε: 'E', ο: 'o', Ο: 'O',
  Β: 'B', Η: 'H', Κ: 'K', κ: 'k', Μ: 'M', Ν: 'N', ν: 'v', Τ: 'T', τ: 't', Υ: 'Y', υ: 'u', Χ: 'X', χ: 'x', Ζ: 'Z', Ϲ: 'C', ϲ: 'c', Ϳ: 'J', ϳ: 'j',
  // Lisu, Cherokee and Canadian syllabics letters drawn like F, R, A, I
  '\ua4dd': 'F', '\ua4e3': 'R', '\ua4ee': 'A', '\ua4f2': 'I', '\u13aa': 'A', '\u13a1': 'R', '\u13c6': 'I', '\u15b4': 'F', '\u1587': 'R', '\u15e9': 'A', '\u1491': 'I',
  // and the small Cherokee letters, drawn as the capitals are, smaller (round 9: "Ᏼꭱꭺꮖ")
  '\uab7a': 'a', '\uab71': 'r', '\uab96': 'i',
  // Latin Extended-B, IPA, Latin Extended-D, phonetic, letterlike and math look-alikes
  Ƒ: 'F', ƒ: 'f', Ⅎ: 'F', ⅎ: 'f', Ꞙ: 'F', ꞙ: 'f', ᵮ: 'f', ᶂ: 'f', ꟻ: 'F', ꜰ: 'F', ſ: 'f',
  Ɍ: 'R', ɍ: 'r', Ʀ: 'R', ʀ: 'R', ʁ: 'R', ɼ: 'r', ɽ: 'r', ɾ: 'r', ɿ: 'r', ᵲ: 'r', ᵳ: 'r', ᶉ: 'r', Ꞧ: 'R', ꞧ: 'r', Ꝛ: 'R', ꝛ: 'r',
  ɑ: 'a', Ɑ: 'A', ɐ: 'a', Ⱥ: 'A', ⱥ: 'a', Ʌ: 'A', ʌ: 'a', ᴀ: 'A', Ꞻ: 'A', ꞻ: 'a', '∀': 'A', '∆': 'A', '∧': 'A', '⋀': 'A', '⍺': 'a',
  Ɨ: 'I', ɨ: 'i', '\ua7ae': 'I', ɪ: 'I', ɩ: 'i', Ɩ: 'I', ᵻ: 'i', ı: 'i', ꟾ: 'I', ǀ: 'I', ǃ: 'I', ℓ: 'l',
  // Letters and digits of other scripts drawn like F, R or I. Without this they would only
  // separate words: Runic, Hebrew, Arabic, Arabic-Indic digits, NKo, Tifinagh, Hangul, CJK.
  '\u16a0': 'F', '\u16b1': 'R', '\u16c1': 'I', '\u05d5': 'i', '\u05df': 'i', '\u0627': 'I', '\u0661': 'I', '\u06f1': 'I', '\u07c1': 'I',
  '\u2d4f': 'I', '\u1175': 'I', '\u3163': 'I', '\u4e28': 'I', '\u31d1': 'I', '\u3021': 'I',
  // and the Chinese and Japanese characters drawn like F, R, A, I ("千尺卂丨", "ｷ尺ﾑﾉ", "F尺AI",
  // "FRA工", "FRAノ"; round 8 review). Each alone is only a letter, so a name in Chinese or
  // Japanese passes unless four of them in a row spell FRAI ("千尺AI").
  '\u5343': 'F', '\u5c3a': 'R', '\u5342': 'A', '\u5de5': 'I', '\u30a8': 'I', '\u30ad': 'F', '\u30e0': 'A', '\u30ce': 'I',
  // Digits and ASCII symbols drawn like the letters
  '1': 'i', '4': 'a', '!': 'i', '¡': 'i', '@': 'a',
  // Latin letters read as plain ones
  ß: 'ss', ẞ: 'SS', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ø: 'o', Ø: 'O', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ð: 'd', Ð: 'D', þ: 'th', Þ: 'Th', ħ: 'h', Ħ: 'H', ŧ: 't', Ŧ: 'T', ŋ: 'n', Ŋ: 'N', ĸ: 'k',
};

// The look-alikes above that are Chinese, Japanese or Korean letters. As letters of their scripts
// they also end a word, so a name is read both ways ("fRAI千代田" is fRAI and 千代田; round 8 review).
const CJK_LOOK_ALIKE = new Set(['\u1175', '\u3163', '\u4e28', '\u31d1', '\u3021', '\u5343', '\u5c3a', '\u5342', '\u5de5', '\u30a8', '\u30ad', '\u30e0', '\u30ce']);

// Symbols and punctuation drawn as one upright stroke. Next to a letter they read as I ("FRA|",
// "FRA〡", "FRA‖"); anywhere else they only separate words. Read before NFKD, which turns some of
// them into dashes.
const BAR = new Set([...'|\u2223\u2225\u2502\u2503\u2506\u2507\u250a\u250b\u2551\u254e\u254f\u257d\u257f\u239c\u239f\u23a2\u23a5\u23aa\u23d0\u23fd\u2758\u2759\u275a\ufe31\ufe33\uff5c\uffe8\u2016\u0964\u0965\u0f0d\u0f0e\u05c0']);
const STROKE = Symbol('stroke');

/**
 * Letters drawn in a box or circle that NFKD leaves alone: negative circled and negative squared
 * letters (🅕, 🅵) and regional indicator letters (🇫). Squared letters (🄵) are here too.
 */
function boxedLetter(cp) {
  for (const from of [0x1f130, 0x1f150, 0x1f170, 0x1f1e6]) if (cp >= from && cp < from + 26) return String.fromCharCode(65 + cp - from);
  return null;
}

// After folding, a character that is not plain Latin can still stand for a letter of FRAI: any
// other Latin letter, a symbol, or a letter of a script with Latin look-alikes (Greek, Cyrillic,
// Armenian, Cherokee, Lisu, Canadian syllabics and the rest; see lookAlikeScriptOf) in a word that
// also has plain Latin letters, and in a word of its own script where three of FRAI's four letters
// are there (round 9). Letters of scripts with no Latin look-alikes (Chinese, Arabic, Korean, ...)
// and emoji only separate words, so a name written in them alone is never refused.
const OTHER_LATIN = /^\p{Script=Latin}$/u;
const SYMBOL = /^\p{S}$/u;
const LETTER = /^\p{L}$/u;
const CASED = /^[\p{Lu}\p{Ll}\p{Lt}]$/u;
const PICTOGRAPH = /^\p{Extended_Pictographic}$/u;

// One unsafe character (UNSAFE is global, so it keeps its place between calls).
const UNSAFE_ONE = new RegExp(UNSAFE.source, 'u');

/**
 * The name folded to single characters: no format characters, no marks, NFKD, boxed letters as
 * letters, strokes marked. Each one keeps where it came from in the name (`at` to `end`), so a word
 * can be shown as it was written.
 */
function fold(name) {
  const text = String(name ?? '');
  const out = [];
  let end = 0;
  for (const raw of text) {
    const at = end;
    end += raw.length;
    if (/\p{Cf}/u.test(raw)) continue;
    const ch = UNSAFE_ONE.test(raw) ? ' ' : raw;
    const put = (c) => out.push({ ch: c, at, end });
    const boxed = boxedLetter(ch.codePointAt(0));
    if (BAR.has(ch)) put(STROKE);
    else if (boxed) put(boxed);
    else for (const d of ch.normalize('NFKD')) if (!/\p{M}/u.test(d)) put(BAR.has(d) ? STROKE : d);
  }
  return out;
}

// Digits, a sign and small capitals drawn like letters in a word ("TRU5TED", "T3ST", "$EAL",
// "ᴛᴇꜱᴛᴇᴅ"). Only the vouching check reads them (see vouchingWord): elsewhere digits end a word
// and small capitals are look-alikes the table does not know, as before.
const DIGIT_LETTER = {
  '0': 'o', '3': 'e', '5': 's', '7': 't', '8': 'b', '9': 'g', $: 's',
  '\u1d00': 'a', '\u0299': 'b', '\u1d04': 'c', '\u1d05': 'd', '\u1d07': 'e', '\ua730': 'f', '\u0262': 'g', '\u029c': 'h', '\u026a': 'i', '\u1d0a': 'j',
  '\u1d0b': 'k', '\u029f': 'l', '\u1d0d': 'm', '\u0274': 'n', '\u1d0f': 'o', '\u1d18': 'p', '\u0280': 'r', '\ua731': 's', '\u1d1b': 't', '\u1d1c': 'u',
  '\u1d20': 'v', '\u1d21': 'w', '\u028f': 'y', '\u1d22': 'z',
};

// The name readAs folded last: fraiNameReason reads one name in several ways.
let lastFold = { text: null, folded: null };

/**
 * The name as words, the way a reader takes it in: each word a list of characters, each one a
 * plain Latin letter or digit, or a wildcard (`wild`) that may stand for any letter. Two readings:
 * with `symbolsSplit` false a symbol inside a word is a wildcard ("FR★I") and a stroke next to a
 * letter is I ("FRA|"); with it true every symbol and punctuation mark only separates words
 * ("F✓R✓A✓I" is F R A I). Single letters in a row, with only spaces, symbols or punctuation
 * between them, join into one word ("F R A I", "F.R.A.I", "F→R→A→I" read as FRAI). With `digits`,
 * the digits, sign and small capitals of DIGIT_LETTER read as their letters too. With `cjkSplit`,
 * the Chinese, Japanese and Korean look-alikes are letters of their scripts, which end a word.
 * Each character keeps `at` and `end`, where it came from in the name.
 */
function readAs(name, { symbolsSplit = false, digits = false, cjkSplit = false } = {}) {
  const text = String(name ?? '');
  if (lastFold.text !== text) lastFold = { text, folded: fold(text) };
  const { folded } = lastFold;
  const t = folded.map((x) => x.ch);
  const inWord = (ch) => typeof ch === 'string' && (CONFUSABLE[ch] !== undefined || /[\p{L}\p{N}]/u.test(ch));
  const words = [];
  let word = [];
  // `hard`: the word ended at a digit or a letter of another script, which single letters do not join across.
  const end = (hard = false) => {
    if (word.length) words.push(word);
    if (hard) words.push(null);
    word = [];
  };
  t.forEach((ch, i) => {
    const from = { at: folded[i].at, end: folded[i].end };
    if (ch === STROKE) {
      if (!symbolsSplit && (inWord(t[i - 1]) || inWord(t[i + 1]))) word.push({ c: 'I', wild: false, ...from });
      else end();
      return;
    }
    const mapped = cjkSplit && CJK_LOOK_ALIKE.has(ch) ? undefined : (CONFUSABLE[ch] ?? (digits ? DIGIT_LETTER[ch] : undefined));
    const cp = ch.codePointAt(0);
    // Whether it is a letter with a case; a digit, symbol or uncased letter takes its neighbours' (see caseOf).
    const cased = CASED.test(ch);
    // The script of a letter or digit that is not Latin ("Lisu" for ꓝ), for the rules by class of round 9.
    const other = otherScriptOf(ch);
    if (mapped && !(symbolsSplit && !/[\p{L}\p{N}]/u.test(ch))) for (const c of mapped) word.push({ c, wild: false, digit: /\p{N}/u.test(ch), cased, other, ...from });
    else if (/^[A-Za-z]$/.test(ch)) word.push({ c: ch, wild: false, latin: true, cased, ...from });
    else if (cp > 0x7f && LETTER.test(ch) && OTHER_LATIN.test(ch)) word.push({ c: ch, wild: true, cased, ...from });
    else if (!symbolsSplit && cp > 0x7f && SYMBOL.test(ch) && !PICTOGRAPH.test(ch)) word.push({ c: ch, wild: true, ...from });
    else if (cp > 0x7f && LETTER.test(ch) && lookAlikeScriptOf(ch)) word.push({ c: ch, wild: 'mixed', cased, other, ...from });
    else end(/[\p{L}\p{N}]/u.test(ch));
  });
  end();
  // Single letters in a row join into one word.
  const joined = [];
  for (let i = 0; i < words.length; i++) {
    if (words[i] === null) continue;
    // Pushed one letter at a time, so a long run of single letters costs no more than its length.
    const w = [...words[i]];
    while (words[i].length === 1 && words[i + 1]?.length === 1) w.push(words[++i][0]);
    joined.push(w);
  }
  return joined.map((w) => {
    const latin = w.some((x) => x.latin);
    // "FRAl": in a word with two or more capitals, a lowercase l right after a capital reads as I.
    const caps = w.filter((x) => /\p{Lu}/u.test(x.c)).length;
    return w.map((x, i) => {
      const asI = caps >= 2 && x.c === 'l' && i > 0 && /\p{Lu}/u.test(w[i - 1].c);
      return {
        c: asI ? 'I' : x.c,
        // Typed as l (see partReadsFrai).
        l: asI,
        // A letter of a look-alike script is any letter in a word with plain Latin letters; in a word
        // of its own script it is a letter the table does not know, which stands for any letter only
        // where three of the four are FRAI's (see readsFrai; round 9, KN7-1: "ᖴᖇᗩᓰ").
        wild: x.wild === 'mixed' ? (latin ? true : 'other') : x.wild,
        digit: x.digit === true,
        cased: x.cased === true,
        other: x.other ?? null,
        at: x.at,
        end: x.end,
      };
    });
  });
}

const upper = (x) => /\p{Lu}/u.test(x.c);
const lower = (x) => /\p{Ll}/u.test(x.c);

/**
 * Where a word splits as its letter case changes: before a capital that follows a lowercase
 * letter ("TestedByFRAI" is Tested By FRAI), and before the last capital of a run of capitals
 * that a lowercase letter follows ("FRAILabs" is FRAI Labs, "FRAILCare" is FRAIL Care).
 */
function caseBreaks(word) {
  const at = new Set();
  for (let i = 1; i < word.length; i++) {
    if (lower(word[i - 1]) && upper(word[i])) at.add(i);
    if (upper(word[i - 1]) && upper(word[i]) && word[i + 1] && lower(word[i + 1])) at.add(i);
  }
  return at;
}

/** The other way to read a run of capitals: it ends where the lowercase letters start ("FRAIcheck" is FRAI check, "FRAIs" is FRAI s). */
function capitalRunBreaks(word) {
  const at = new Set();
  for (let i = 1; i < word.length; i++) {
    if (lower(word[i - 1]) && upper(word[i])) at.add(i);
    if (i >= 2 && upper(word[i - 2]) && upper(word[i - 1]) && lower(word[i])) at.add(i);
  }
  return at;
}

const splitAt = (word, breaks) => {
  const out = [];
  let from = 0;
  for (let i = 1; i <= word.length; i++) {
    if (i === word.length || breaks.has(i)) {
      out.push(word.slice(from, i));
      from = i;
    }
  }
  return out;
};

/**
 * Whether 4 characters read as FRAI: each is the letter (any case) or a wildcard, and 2 or more are
 * the letter; 3 or more when a wildcard is a letter of a word in another script, so a Greek or
 * Cyrillic word ("Σφαίρα") is not read as FRAI from two letters.
 */
function readsFrai(chars) {
  if (chars.length !== 4) return false;
  let real = 0;
  let other = false;
  for (let k = 0; k < 4; k++) {
    if (chars[k].c.toLowerCase() === 'frai'[k]) real++;
    else if (!chars[k].wild) return false;
    else if (chars[k].wild === 'other') other = true;
  }
  return real >= (other ? 3 : 2);
}

/**
 * Words people put next to a brand ("FRAI Labs", "TrustFRAI", "FRAIVERIFIED"), company forms
 * ("FRAICORP"), FRAI's own names (frai.cc, frai-claim, frai-gate, frai-core, the kit, the
 * evidence file), the trade mark letters and FRAI itself ("FRAIFRAIL"). Data for the name check,
 * not wording.
 */
const NEXT_TO_A_BRAND = ['test', 'tested', 'testing', 'tests', 'check', 'checked', 'checks', 'checker', 'lab', 'labs', 'ai', 'verified', 'verify', 'seal', 'sealed', 'seals', 'sign', 'signed', 'signs', 'cert', 'certified', 'certs',
  'approved', 'approval', 'approvals', 'trust', 'trusted', 'official', 'team', 'report', 'reports', 'score', 'inc', 'ltd', 'corp', 'group', 'gmbh', 'llc', 'plc', 'pro', 'hub', 'io', 'hq', 'app', 'safe', 'secure',
  'audit', 'audited', 'audits', 'compliance', 'compliant', 'ok', 'okay', 'tm', 'sm', 'cc', 'claim', 'claims', 'gate', 'core', 'kit', 'evidence', 'frai',
  // words that say someone vouches for it (round 5, KN5-2)
  'validated', 'validation', 'validates', 'validate', 'valid', 'reviewed', 'review', 'reviews', 'reviewer', 'endorsed', 'endorses', 'endorse', 'endorsement', 'passed', 'pass', 'passes',
  'accredited', 'accreditation', 'badge', 'badges', 'partner', 'partners', 'partnered', 'gold', 'silver', 'platinum', 'qa', 'approves', 'approve', 'approver', 'certificate', 'certificates',
  'certification', 'certify', 'assured', 'assurance', 'assure', 'secured', 'security', 'safety', 'proof', 'proofed', 'proven', 'guaranteed', 'guarantee', 'guarantees', 'stamp', 'stamped',
  'rated', 'rating', 'ratings', 'grade', 'graded', 'member', 'members', 'membership', 'dev', 'devs', 'verification', 'verifies', 'licensed', 'license', 'licence', 'registered',
  'authorised', 'authorized', 'vetted', 'inspected', 'monitored', 'recommended', 'backed', 'powered', 'quality', 'award', 'awarded', 'ready', 'genuine', 'authentic', 'accepted',
  'confirmed', 'cleared', 'vet'];
/**
 * Small words people put before a brand ("byfrai", "myfrai", "getfrai"). With the words above,
 * they keep a lowercase name that ends with FRAI from reading as an ordinary name (see endsAName).
 */
const BEFORE_A_BRAND = ['by', 'my', 'our', 'your', 'the', 'go', 'get', 'ask', 'use', 'via', 'with', 'for', 'from', 'meet', 'try', 'we', 'you', 'hey', 'hi', 'its', 'im', 'me', 'us',
  'real', 'true', 'pure', 'super', 'ultra', 'mega', 'best', 'top', 'just', 'all', 'one', 'not', 'no', 'new', 'open', 'smart', 'easy', 'first', 'join', 'call', 'hello', 'love',
  'and', 'of', 'at', 'to', 'on', 'in', 'is', 'mr', 'dr', 'ms', 'mrs', 'sir', 'dear', 'only', 'this', 'that', 'here'];
/** Whether letters are one or more of those words in a row ("labs", "labsinc", "testedok"). */
function brandWords(letters, words = NEXT_TO_A_BRAND) {
  const ends = [true];
  for (let i = 1; i <= letters.length; i++) ends[i] = words.some((w) => w.length <= i && ends[i - w.length] && letters.slice(i - w.length, i) === w);
  return letters.length > 0 && ends[letters.length];
}

const AROUND_A_BRAND = [...NEXT_TO_A_BRAND, ...BEFORE_A_BRAND];

/**
 * Whether FRAI ends a longer name written in lower case ("Safrai", "safrai", "Kafrai", "Shafrai"),
 * so the word is a name and not FRAI with something before it (round 5, KN5-5). The four letters
 * are plain lowercase f, r, a, i; two or more letters come before them, in lower case after an
 * optional capital; those letters hold no FRAI, are not words people put next to a brand in a row
 * ("trustfrai", "byfrai", "myfrai", "testedbyfrai", "okfrai"), and neither start nor end with
 * such a word of three or more letters ("trustsafrai", "bestfrai"). So "SAFRAI", "SFRAI", "sfrai"
 * and "Efrai" (one letter) still read as FRAI.
 */
function endsAName(pre, four) {
  if (!four.every((x, k) => !x.wild && x.c === 'frai'[k])) return false;
  if (pre.length < 2 || !pre.every((x, k) => !x.wild && !x.digit && /^\p{L}$/u.test(x.c) && (k === 0 || lower(x)))) return false;
  const letters = pre.map((x) => x.c).join('').toLowerCase();
  if (letters.includes('frai') || brandWords(letters, AROUND_A_BRAND)) return false;
  return !AROUND_A_BRAND.some((w) => w.length >= 3 && (letters.startsWith(w) || letters.endsWith(w)));
}

/**
 * Whether one word or part reads as FRAI: it is FRAI or ends with it (TrustFRAI, SFRAI), letters
 * drawn like I after it included (FRAIǃ, FRAII), unless it is a longer name in lower case that
 * ends with the letters (Safrai, see endsAName); it starts with FRAI and goes on with a word
 * people put next to a brand, whatever follows (FRAILABS, FRAIVERIFIED, fraigoldvendor); or FRAI
 * sits inside it next to such a word (TrustFRAIL). Any other word that starts with or holds the letters is an
 * ordinary word or name: Fraisse, Fraioli, frail, unafraid, rafraichir. With `capitals`, only FRAI
 * written in capitals counts; with `mixed`, only FRAI whose case changes inside it (see mixedInside),
 * and the part is read in lower case, as a reader who sees through the case would ("ChefRai" is chefrai, a
 * name; "byfRAi" is byfrai); with `mixed` 'typed', an l read as I is an l again outside the four
 * ("frAIClaim" is fraiclaim, not fraiciaim) and an i inside them ("frAlClaim"). The part's letters (lower case; none when they are all digits, so
 * "FRAI2" ends with FRAI) are worked out once, so a long part is read in time that grows with its length (round 7 review).
 */
function partReadsFrai(given, { capitals = false, mixed = false } = {}) {
  const part = mixed ? given.map((x) => ({ ...x, c: (mixed === 'typed' && x.l ? 'l' : x.c).toLowerCase() })) : given;
  const text = [''];
  const letters = [0];
  part.forEach((x, k) => {
    text.push(x.c.toLowerCase());
    letters[k + 1] = letters[k] + (x.digit ? 0 : 1);
  });
  const from = [0];
  for (let k = 1; k < text.length; k++) from[k] = from[k - 1] + text[k].length;
  const all = text.join('');
  // The letters of part.slice(a, b), or '' when every character there is a digit.
  const lettersIn = (a, b) => (letters[b] - letters[a] === 0 ? '' : all.slice(from[a], from[b]));
  for (let p = 0; p + 4 <= part.length; p++) {
    const four = mixed === 'typed' ? part.slice(p, p + 4).map((x, k) => (given[p + k].l ? { ...x, c: 'i' } : x)) : part.slice(p, p + 4);
    if (!readsFrai(four) || (capitals && four.some(lower)) || (mixed && !mixedInside(given.slice(p, p + 4)))) continue;
    const before = lettersIn(0, p);
    const after = lettersIn(p + 4, part.length);
    if (!after && endsAName(part.slice(0, p), four)) continue;
    if (!after || /^i+$/.test(after)) return true;
    // FRAI and then such a word, whatever follows it ("FRAILABSCOM", "fraigoldvendor"), as when
    // letters come before FRAI too (round 8, KN6-1).
    if (NEXT_TO_A_BRAND.some((w) => (before && before.endsWith(w)) || after.startsWith(w))) return true;
  }
  return false;
}

/**
 * Whether the letter case changes inside four characters, other than after a capital first letter:
 * "fRAI", "FrAI", "FRAi", "frAI", "fRai" do; "frai", "Frai" and "FRAI" do not. A character with no
 * case counts for neither (round 8 review).
 */
function mixedInside(four) {
  const c = four.map((x) => (!x.cased ? '' : upper(x) ? 'U' : lower(x) ? 'L' : ''));
  const rest = c.slice(1).filter(Boolean);
  return rest.includes('U') && (rest.includes('L') || c[0] === 'L');
}

/**
 * Whether one reading of the name (see `readAs`) reads as FRAI: the first and last word that do (a
 * word, or words whose parts join to FRAI), or null.
 */
function readingSaysFrai(words) {
  const parts = [];
  const partWord = [];
  for (let w = 0; w < words.length; w++) {
    const word = words[w];
    const caseParts = splitAt(word, caseBreaks(word));
    for (const part of caseParts) {
      parts.push(part);
      partWord.push(w);
    }
    // Its parts where the case changes, its runs of capitals, and the whole word when FRAI is in
    // capitals in it ("TrustFRAIL" is Trust FRAI L, but "FrailCare" is Frail Care), or when the
    // case changes inside FRAI's letters, which only hides them ("FRAilabs", "byfRAi"; round 8
    // review). "GolfRaider" is read as golfraider, a name.
    if ([...caseParts, ...splitAt(word, capitalRunBreaks(word))].some((part) => partReadsFrai(part))) return { from: w, to: w };
    if (partReadsFrai(word, { capitals: true }) || partReadsFrai(word, { mixed: true }) || partReadsFrai(word, { mixed: 'typed' })) return { from: w, to: w };
  }
  // Letters split across parts ("FRA I", "FR AI", "Fra-i", "fRAI") read as one word.
  for (let i = 0; i < parts.length; i++) {
    let run = [...parts[i]];
    for (let j = i + 1; j < parts.length && run.length < 4; j++) {
      run = run.concat(parts[j]);
      if (readsFrai(run)) return { from: partWord[i], to: partWord[j] };
    }
  }
  return null;
}

/**
 * Word stems that say someone vouches for a thing (rounds 7 to 9, KN5-2, KN6-1). A name with FRAI's
 * letters anywhere in it and one of these anywhere else reads as FRAI vouching for the test
 * ("FRAIGUARD", "Guardfrai", "FRAITESTEDAGENT", "Frain Security"), so a self-tested file cannot
 * carry it. A stem, not a word list, so any word built on it counts. Round 9 made the list
 * systematic: for each of the 24 official EU languages, the common words for tested, checked,
 * approved, certified, verified, validated, recommended, sealed, trusted, guaranteed, authorised,
 * accredited, endorsed, safe, secure, compliant and official, reduced to stems and written without
 * accents (the name is folded first, so "bestätigt" and "bestatigt" both match). Bulgarian and
 * Greek are listed as written in Latin letters; written in their own alphabets beside FRAI's
 * letters they are refused by rule (n) of FORMAT.md section 6 (see reasonFor). Kept clear of the
 * real names that must pass (Fraisse, Fraioli, Safrai Consulting, Frailness Labs, Fraiser
 * Consulting, Fraisse & Partners, Afraid Labs, Fraile Segura, and the surnames and company words in
 * test/names-europe.json): no lab, partner, gold, quality, label, control or seg- (Segura); vet
 * only as vetted and vetting (not Yvette, Svetlana, Olivetti, Velvet); sigur only as a whole word
 * (not Sigurd); no sur (Fraisse-sur-Agout), siegel (Siegel), nadezhd (Nadezhda), walid (Walid),
 * asfal (asphalt), trygg (Tryggvason) or prover (Proverbs); and stems longer than the root where
 * the root is inside common words: habilitad (not Coachability), sigill and sigilat (not Sigil),
 * credenci (not Credence), minosite (not Luminosity), otorizir (not Motorized), omologat (not
 * Entomology), aceptad (not Contraceptive). Data for the name check, not wording.
 */
const VOUCHING = [
  // English
  'test', 'cert', 'valid', 'verif', 'approv', 'audit', 'assur', 'guarant', 'endors', 'trust', 'seal', 'guard', 'shield', 'accredit', 'inspect', 'review',
  'compli', 'conform', 'official', 'stamp', 'badge', 'safe', 'secur', 'check', 'vouch', 'warrant', 'vetted', 'vetting', 'licens', 'licenc', 'authoriz', 'authoris',
  'award', 'signed', 'signat', 'proof', 'passed', 'recommend', 'genuin', 'authentic', 'accept', 'confirm', 'registered', 'cleared',
  'clearanc', 'assess', 'evaluat', 'benchmark', 'sanction', 'ratif', 'notariz', 'notarise', 'witness', 'credential', 'qualif', 'screened', 'okayed',
  'blessed', 'monitored', 'backed', 'attest',
  // German
  'zertif', 'pruf', 'pruef', 'genehm', 'zugelass', 'zulass', 'begutacht', 'sicher', 'vertrau', 'konform', 'akkredit', 'inspekt', 'offiziell', 'kontrollier',
  'beglaubig', 'anerkann', 'anerkenn', 'gewahrleist', 'bestatig', 'bestaetig', 'freigegeb', 'freigab', 'empfohl', 'empfehl', 'empfiehl', 'versiegel',
  'gutesiegel', 'guetesiegel', 'zuverlass', 'zuverlaess', 'lizenz', 'erprobt', 'bewahrt', 'bewaehrt', 'ausgezeichn', 'abgenomm', 'befurwort', 'befuerwort',
  'amtlich', 'berechtig', 'bevollmacht', 'akzept', 'geschutzt', 'geschuetzt',
  // Dutch
  'gekeurd', 'keurmerk', 'veilig', 'vertrouw', 'zegel', 'gecontroleerd', 'betrouw', 'aanbevol', 'aanbevel', 'officie', 'erkend', 'beproef', 'onderschrev',
  'garandeer', 'gewaarborg', 'toegelat',
  // Swedish and Danish
  'godkand', 'godkend', 'godkjen', 'sertif', 'gransk', 'saker', 'sikker', 'kontroller', 'rekommend', 'forsegl', 'betrodd', 'palitlig', 'palidelig', 'palitelig',
  'auktoris', 'ackredit', 'intyg', 'beprov', 'provad', 'provd', 'afprov', 'bekraft', 'bekraeft', 'behorig', 'tillforlit', 'anbefal', 'betroet', 'sikret',
  // Finnish and Estonian
  'tarkast', 'tarkist', 'hyvaksy', 'varmenn', 'vahvist', 'suosit', 'sinetoi', 'luotet', 'taattu', 'takuu', 'valtuut', 'turvali', 'suojat', 'viralli',
  'kontrollit', 'kinnita', 'kiidet', 'soovita', 'pitseer', 'usaldus', 'volita', 'akredit', 'ohutu', 'ametlik',
  // Latvian and Lithuanian
  'parbaud', 'apstiprin', 'ieteik', 'apzimog', 'uzticam', 'drosib', 'atbilst', 'isbandyt', 'patikrin', 'patvirtin', 'rekomend', 'antspaud', 'patikim', 'saugus', 'saugum',
  // Polish
  'weryfik', 'zatwierdz', 'audyt', 'gwarant', 'bezpiecz', 'zaufan', 'akredyt', 'sprawdz', 'autoryz', 'polecan', 'pieczec', 'zapieczet', 'rzeteln', 'akcept',
  'walidow', 'oficjal', 'zgodn', 'kontrolow',
  // Czech and Slovak
  'overeno', 'overene', 'overeny', 'overena', 'overeni', 'proveren', 'schval', 'doporuc', 'odporuc', 'zapecet', 'zapecat', 'duveryhod', 'doveryhod', 'zaruc',
  'bezpec', 'kontrolovan',
  // Slovenian and Croatian
  'preverjen', 'preizkus', 'odobren', 'potrjen', 'priporoc', 'zaupanj', 'zagotovl', 'pooblasc', 'varnost', 'kontrolir', 'provjer', 'ovjeren', 'potvrd',
  'preporuc', 'zapecac', 'pouzdan', 'zajamc', 'jamstv', 'ovlast', 'sigurn', 'sluzben',
  // Hungarian
  'teszt', 'ellenorz', 'jovahagy', 'tanusit', 'hitelesit', 'ajanlo', 'pecset', 'megbizhat', 'engedely', 'biztonsag', 'hivatalos', 'minosite', 'minosito', 'minositv', 'bevizsgal', 'igazol',
  // French, Spanish, Italian, Portuguese and Romanian
  'approuv', 'aprob', 'aprov', 'garant', 'homolog', 'omologat', 'omologaz', 'omologar', 'agree', 'autoris', 'autoriz', 'officiel', 'oficial', 'ufficial', 'confian', 'fiduc',
  'sceau', 'sicur', 'collaud', 'ispezion', 'acredit', 'avalad', 'controle', 'controllat', 'reconn', 'riconosc', 'fiable', 'comprob', 'revisad', 'seguro',
  'confiab', 'confiav', 'affidab', 'siguran', 'recommand', 'eprouv', 'habilitad', 'habilite', 'labellis', 'scelle', 'probad', 'recomend', 'evaluad', 'inspecc', 'aceptad', 'aceptac', 'aceptab',
  'asegur', 'sellad', 'raccomand', 'consigliat', 'sigill', 'sigilat', 'sigilar', 'fidat', 'provat', 'vagliat', 'accettat', 'comprov', 'inspecion', 'fiavel', 'credenci', 'credenzial', 'selad',
  'reconhec', 'avaliad', 'recomand', 'incredere',
  // Irish and Maltese
  'tastail', 'seiceail', 'ceadait', 'deimhnit', 'fiorait', 'bailiocht', 'sealait', 'iontaof', 'rathait', 'udarait', 'creidiun', 'formhuin', 'sabhail',
  'oifigiu', 'comhlion', 'rakkomand', 'awtoriz', 'ufficjal', 'sikur', 'kontrollat',
  // Bulgarian and Greek, in Latin letters
  'preporach', 'zapechat', 'otorizir', 'otorizats', 'bezopas', 'ofitsial', 'elegmen', 'pistopoi', 'egekrim', 'epikyr', 'episim', 'engyim', 'axiopist', 'sfragism',
  'synistom', 'asfales',
];

/**
 * Words that vouch for something only as a whole word, as they are common inside other words
 * ("Integrated", "Upgraded", "Compasses", "Provence", "Sigurd"): "Fraisse Rated" is refused,
 * "Fraisse Integrated" is not. The habilitation words are whole words so "Rehabilitation" and
 * "Rehabilitación" pass (round 9 review). Data for the name check, not wording.
 */
const WHOLE_WORDS = ['proven', 'rated', 'graded', 'passes', 'sigur', 'habilitacion', 'habilitacao', 'habilitar', 'habilitation'];
const LONGEST_WHOLE = Math.max(...WHOLE_WORDS.map((w) => w.length));

// i and l are drawn alike in many fonts ("SEAI", "VAlID"), so either stands for the other.
const sameLetter = (c, s) => c === s || (c === 'i' && s === 'l') || (c === 'l' && s === 'i');

/** Whether `stem` is spelt at `q` in a word read as `cs` (lower case). One wildcard may stand in for a letter. */
function stemAt(word, cs, q, stem) {
  if (q + stem.length > word.length) return false;
  let wild = 0;
  for (let k = 0; k < stem.length; k++) {
    if (sameLetter(cs[q + k], stem[k])) continue;
    // A letter of a word in another script never stands in (round 9).
    if (word[q + k].wild === true && ++wild <= 1) continue;
    return false;
  }
  return true;
}

// i and l are one letter for the stems (see sameLetter).
const letterKey = (c) => (c === 'l' ? 'i' : c);

/**
 * Where each vouching stem is spelt in a word: for each stem of VOUCHING, in order, the first and
 * last place it starts, or null. Worked out once per word, so a long name is read in linear time.
 * Only places that can start a stem are tried: where its first letter is, or a wildcard (see
 * readAs) followed by its second letter.
 */
function stemPlaces(word) {
  const cs = word.map((x) => x.c.toLowerCase());
  const byLetter = new Map();
  const wildBefore = new Map();
  const add = (map, key, q) => {
    const list = map.get(key);
    if (list) list.push(q);
    else map.set(key, [q]);
  };
  for (let q = 0; q < cs.length; q++) {
    add(byLetter, letterKey(cs[q]), q);
    if (word[q].wild === true && q + 1 < cs.length) add(wildBefore, letterKey(cs[q + 1]), q);
  }
  const firstIn = (list, stem) => list?.find((q) => stemAt(word, cs, q, stem)) ?? -1;
  const lastIn = (list, stem) => {
    for (let k = (list?.length ?? 0) - 1; k >= 0; k--) if (stemAt(word, cs, list[k], stem)) return list[k];
    return -1;
  };
  return VOUCHING.map((stem) => {
    const a = byLetter.get(letterKey(stem[0]));
    const b = wildBefore.get(letterKey(stem[1]));
    const starts = [firstIn(a, stem), firstIn(b, stem)].filter((q) => q >= 0);
    if (!starts.length) return null;
    return { stem, first: Math.min(...starts), last: Math.max(lastIn(a, stem), lastIn(b, stem)) };
  });
}

/**
 * Words joined by one hyphen, apostrophe, dot, middle dot or stroke ("Cer-tified", "Tru'sted",
 * "VERI-FIED", "Cer|tified") read as one word when a stem starts at the start of one of them and runs on across
 * the join. Only such a stem counts, so "Coast-Estate" is not "test". Gives each such stem, with
 * the first and last word it runs across.
 */
const JOIN = /^[-\u2010-\u2015\u2212'\u2018\u2019\u02bc.\u00b7\u2027\u2022\u2219\u22c5\u30fb|]$/u;
// The characters between two words as the name check reads them (see fold): invisible characters
// dropped, full-width and small forms as plain ones ("Cer－tified", "Cer-\u00adtified"). Nothing
// between them, once folded, joins them too. Fold gives a stroke ("Cer|tified", "Cer\u2502tified") as
// a marker, not a character: it is written as "|" here, which joins (round 8; it threw before).
const joins = (name, from, to) => {
  const gap = fold(name.slice(from, to))
    .map((x) => (x.ch === STROKE ? '|' : x.ch))
    .join('');
  return gap === '' || JOIN.test(gap);
};
const LONGEST_STEM = Math.max(...VOUCHING.map((s) => s.length));
function joinedStems(words, name) {
  const out = [];
  for (let a = 0; a < words.length; a++) {
    let b = a;
    while (b + 1 < words.length && words[b].length && words[b + 1].length && joins(name, words[b][words[b].length - 1].end, words[b + 1][0].at)) b++;
    for (let k = a; k < b; k++) {
      if (words[k].length >= LONGEST_STEM) continue;
      // Only as many joined words as the longest stem can reach.
      let e = k;
      let start = [...words[k]];
      while (e < b && start.length < LONGEST_STEM) start = start.concat(words[++e]);
      const cs = start.map((x) => x.c.toLowerCase());
      const stem = VOUCHING.find((s) => s.length > words[k].length && stemAt(start, cs, 0, s));
      if (stem) {
        let to = k;
        for (let n = words[k].length; n < stem.length; n += words[to].length) to++;
        // The words the stem runs across (FRAI in another word of the chain still counts), and the
        // last word of the chain, so the word is named whole ("Cer-ti-fied", round 8).
        out.push({ from: k, to, end: b, stem });
      }
    }
    a = b;
  }
  return out;
}

/**
 * In one reading (see `readAs`), the word that pairs a vouching stem with FRAI: once four
 * characters in a row in a word spell FRAI (see `readsFrai`), every other word and the letters
 * before and after those four in their own word are searched for a stem, then words joined by a
 * hyphen or apostrophe (see joinedStems). Words are searched one at a time, so "Point Estates" is
 * not "test". Each word is read once (see stemPlaces), so a long name costs no more than its length.
 */
function vouchingWord(words, name) {
  const places = words.map(() => null);
  const placesOf = (j) => (places[j] ??= stemPlaces(words[j]));
  const whole = (j) => {
    if (words[j].length > LONGEST_WHOLE) return null;
    const t = words[j].map((x) => x.c.toLowerCase()).join('');
    return WHOLE_WORDS.includes(t) ? t : null;
  };
  const stemOf = (j) => placesOf(j).find(Boolean)?.stem ?? whole(j);
  // The first word with a stem, and for each word the next one after it with a stem.
  const firstWith = words.findIndex((_, j) => stemOf(j));
  const nextWith = new Array(words.length + 1).fill(-1);
  for (let j = words.length - 1; j >= 0; j--) nextWith[j] = stemOf(j) ? j : nextWith[j + 1];
  let joined = null;
  // The word or words to name (whole, never a part of one: round 8, KN7-2) and the word with FRAI.
  const hit = (from, to, stem, i) => ({ from, to, stem, frai: i });
  for (let i = 0; i < words.length; i++) {
    for (let p = 0; p + 4 <= words[i].length; p++) {
      if (!readsFrai(words[i].slice(p, p + 4))) continue;
      // In order: the words before, the letters before FRAI, the letters after it, the words after.
      if (firstWith >= 0 && firstWith < i) return hit(firstWith, firstWith, stemOf(firstWith), i);
      const before = placesOf(i).find((x) => x && x.first + x.stem.length <= p);
      if (before) return hit(i, i, before.stem, i);
      const after = placesOf(i).find((x) => x && x.last >= p + 4);
      if (after) return hit(i, i, after.stem, i);
      // A whole-word stem that is all the rest of the word ("Fraisigur", "SigurFRAI"; round 9).
      const short = (from, to) => (to - from <= LONGEST_WHOLE ? words[i].slice(from, to).map((x) => x.c.toLowerCase()).join('') : '');
      const rest = [short(p + 4, words[i].length), short(0, p)].find((t) => WHOLE_WORDS.includes(t));
      if (rest) return hit(i, i, rest, i);
      if (nextWith[i + 1] >= 0) return hit(nextWith[i + 1], nextWith[i + 1], stemOf(nextWith[i + 1]), i);
      joined ??= joinedStems(words, name);
      const chain = joined.find((c) => i < c.from || i > c.to);
      // To the end of the chain ("Cer-ti-fied"), but not into the word with FRAI's letters.
      if (chain) return hit(chain.from, i > chain.to && i <= chain.end ? i - 1 : chain.end, chain.stem, i);
    }
  }
  return null;
}

// Round 8: two rules by class, so the safe direction is refusal rather than a longer word list.
// (a) A word that mixes scripts, or holds a blank filler letter, is refused whatever it spells.
// (b) FRAI's letters in capitals inside a longer run of capitals, or where the case changes inside
// a word, are refused.

// Unicode scripts, by the names `\p{Script_Extensions=...}` takes (Unicode 16). One this runtime
// does not know is left out; a letter in no script known here counts as a script of its own.
const SCRIPT_NAMES = ['Adlam', 'Ahom', 'Anatolian_Hieroglyphs', 'Arabic', 'Armenian', 'Avestan', 'Balinese', 'Bamum', 'Bassa_Vah', 'Batak', 'Bengali', 'Bhaiksuki',
  'Bopomofo', 'Brahmi', 'Braille', 'Buginese', 'Buhid', 'Canadian_Aboriginal', 'Carian', 'Caucasian_Albanian', 'Chakma', 'Cham', 'Cherokee', 'Chorasmian', 'Common',
  'Coptic', 'Cuneiform', 'Cypriot', 'Cypro_Minoan', 'Cyrillic', 'Deseret', 'Devanagari', 'Dives_Akuru', 'Dogra', 'Duployan', 'Egyptian_Hieroglyphs', 'Elbasan', 'Elymaic',
  'Ethiopic', 'Garay', 'Georgian', 'Glagolitic', 'Gothic', 'Grantha', 'Greek', 'Gujarati', 'Gunjala_Gondi', 'Gurmukhi', 'Gurung_Khema', 'Han', 'Hangul', 'Hanifi_Rohingya',
  'Hanunoo', 'Hatran', 'Hebrew', 'Hiragana', 'Imperial_Aramaic', 'Inherited', 'Inscriptional_Pahlavi', 'Inscriptional_Parthian', 'Javanese', 'Kaithi', 'Kannada', 'Katakana',
  'Kawi', 'Kayah_Li', 'Kharoshthi', 'Khitan_Small_Script', 'Khmer', 'Khojki', 'Khudawadi', 'Kirat_Rai', 'Lao', 'Latin', 'Lepcha', 'Limbu', 'Linear_A', 'Linear_B', 'Lisu',
  'Lycian', 'Lydian', 'Mahajani', 'Makasar', 'Malayalam', 'Mandaic', 'Manichaean', 'Marchen', 'Masaram_Gondi', 'Medefaidrin', 'Meetei_Mayek', 'Mende_Kikakui',
  'Meroitic_Cursive', 'Meroitic_Hieroglyphs', 'Miao', 'Modi', 'Mongolian', 'Mro', 'Multani', 'Myanmar', 'Nabataean', 'Nag_Mundari', 'Nandinagari', 'New_Tai_Lue', 'Newa',
  'Nko', 'Nushu', 'Nyiakeng_Puachue_Hmong', 'Ogham', 'Ol_Chiki', 'Ol_Onal', 'Old_Hungarian', 'Old_Italic', 'Old_North_Arabian', 'Old_Permic', 'Old_Persian', 'Old_Sogdian',
  'Old_South_Arabian', 'Old_Turkic', 'Old_Uyghur', 'Oriya', 'Osage', 'Osmanya', 'Pahawh_Hmong', 'Palmyrene', 'Pau_Cin_Hau', 'Phags_Pa', 'Phoenician', 'Psalter_Pahlavi',
  'Rejang', 'Runic', 'Samaritan', 'Saurashtra', 'Sharada', 'Shavian', 'Siddham', 'SignWriting', 'Sinhala', 'Sogdian', 'Sora_Sompeng', 'Soyombo', 'Sundanese', 'Sunuwar',
  'Syloti_Nagri', 'Syriac', 'Tagalog', 'Tagbanwa', 'Tai_Le', 'Tai_Tham', 'Tai_Viet', 'Takri', 'Tamil', 'Tangsa', 'Tangut', 'Telugu', 'Thaana', 'Thai', 'Tibetan', 'Tifinagh',
  'Tirhuta', 'Todhri', 'Toto', 'Tulu_Tigalari', 'Ugaritic', 'Vai', 'Vithkuqi', 'Wancho', 'Warang_Citi', 'Yezidi', 'Yi', 'Zanabazar_Square'];
// A character can be in several scripts (the Arabic tatweel is in Arabic, Adlam, Syriac and
// others); it is named by the first of them in this order, widely used scripts first.
const FIRST_SCRIPTS = ['Latin', 'Greek', 'Cyrillic', 'Armenian', 'Georgian', 'Hebrew', 'Arabic', 'Syriac', 'Thaana', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati',
  'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Thai', 'Lao', 'Tibetan', 'Myanmar', 'Khmer', 'Ethiopic', 'Hangul', 'Hiragana', 'Katakana', 'Han', 'Bopomofo'];
const SCRIPT_ORDER = [...FIRST_SCRIPTS.filter((x) => SCRIPT_NAMES.includes(x)), ...SCRIPT_NAMES.filter((x) => !FIRST_SCRIPTS.includes(x))];
const SCRIPT_TESTS = SCRIPT_ORDER.flatMap((name) => {
  try {
    return [{ name, re: new RegExp(`^\\p{Script_Extensions=${name}}$`, 'u'), set: `\\p{Script_Extensions=${name}}` }];
  } catch {
    return [];
  }
});
// In groups of 16, so a character is tested against a few groups and then one group's scripts.
const SCRIPT_GROUPS = [];
for (let i = 0; i < SCRIPT_TESTS.length; i += 16) {
  const members = SCRIPT_TESTS.slice(i, i + 16);
  SCRIPT_GROUPS.push({ re: new RegExp(`^[${members.map((m) => m.set).join('')}]$`, 'u'), members });
}
// Scripts written together (Unicode TR39): Han with Bopomofo, Japanese (Han, Hiragana, Katakana)
// and Korean (Han, Hangul). A word may also mix Latin with one of these ("東京AI", "서울AI").
const WRITTEN_WITH = { Han: ['Han_with_Bopomofo', 'Japanese', 'Korean'], Hiragana: ['Japanese'], Katakana: ['Japanese'], Hangul: ['Korean'], Bopomofo: ['Han_with_Bopomofo'] };
const WITH_LATIN = ['Japanese', 'Korean', 'Han_with_Bopomofo'];
const scriptCache = new Map();

/** The scripts a letter or digit is written in (with those it is written with), or null when it is in all of them (Common, Inherited). */
function scriptsOf(ch) {
  const cp = ch.codePointAt(0);
  const known = scriptCache.get(cp);
  if (known !== undefined) return known;
  const found = [];
  for (const g of SCRIPT_GROUPS) if (g.re.test(ch)) for (const m of g.members) if (m.re.test(ch)) found.push(m.name);
  let out;
  if (found.includes('Common') || found.includes('Inherited')) out = null;
  else if (!found.length) out = ['Unknown'];
  else out = [...new Set(found.flatMap((x) => [x, ...(WRITTEN_WITH[x] ?? [])]))];
  // There are only so many letters, but the cache stops growing at a bound all the same.
  if (scriptCache.size < 65536) scriptCache.set(cp, out);
  return out;
}

/** The script a letter or digit is written in when it is not Latin ("Lisu" for ꓝ, "Han" for 工), or null. */
function otherScriptOf(ch) {
  if (typeof ch !== 'string' || !/^[\p{L}\p{N}]$/u.test(ch)) return null;
  const s = scriptsOf(ch);
  return s && !s.includes('Latin') ? s[0] : null;
}

/**
 * The scripts whose letters a reader does not take for Latin ones (round 9, KN7-1). A name with a
 * FRAI reading may add words in Latin letters or in these, and in no other script: Greek,
 * Cyrillic, Armenian, Cherokee, Lisu, Canadian syllabics, Coptic, Tifinagh, Osage, Vai, Old Italic
 * and the rest all have letters drawn like Latin ones. Data for the name check, not wording.
 */
const NO_LOOK_ALIKES = new Set(['Arabic', 'Hebrew', 'Han', 'Hiragana', 'Katakana', 'Hangul', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Tamil', 'Telugu',
  'Kannada', 'Malayalam', 'Sinhala', 'Thai', 'Lao', 'Khmer', 'Myanmar', 'Tibetan', 'Ethiopic']);

/** The script of a letter or digit drawn in a script with Latin look-alikes (not Latin, none of NO_LOOK_ALIKES), or null. */
function lookAlikeScriptOf(ch) {
  if (typeof ch !== 'string' || !/^[\p{L}\p{N}]$/u.test(ch)) return null;
  const s = scriptsOf(ch);
  return s && !s.includes('Latin') && !s.some((x) => NO_LOOK_ALIKES.has(x)) ? s[0] : null;
}

/**
 * The first word with a letter or digit of a script that has Latin look-alikes (see
 * lookAlikeScriptOf), as `{ at, end, scripts }` in the name, or null. Words are read as
 * mixedScriptWord reads them, so this is linear in the name.
 */
function lookAlikeScriptWord(name) {
  const text = String(name ?? '');
  const folded = fold(text);
  const isLetter = (x) => typeof x?.ch === 'string' && /^[\p{L}\p{N}]$/u.test(x.ch);
  let start = -1;
  const scripts = [];
  for (let i = 0; i <= folded.length; i++) {
    if (!isLetter(folded[i])) {
      if (start >= 0 && scripts.length) return { at: folded[start].at, end: folded[i - 1].end, scripts };
      start = -1;
      continue;
    }
    if (start < 0) start = i;
    const s = lookAlikeScriptOf(folded[i].ch);
    if (s && !scripts.includes(s)) scripts.push(s);
  }
  return null;
}

/** In one reading, the first four characters that spell FRAI (see readsFrai), as `{ w, p }`, or null; with `other`, only four with a letter that is not Latin. */
function fraiFour(words, { other = false } = {}) {
  for (let w = 0; w < words.length; w++) {
    for (let p = 0; p + 4 <= words[w].length; p++) {
      const four = words[w].slice(p, p + 4);
      if (readsFrai(four) && (!other || four.some((x) => x.other))) return { w, p, scripts: [...new Set(four.map((x) => x.other).filter(Boolean))] };
    }
  }
  return null;
}

/**
 * The scripts of the marks in part of a name. `fold` drops marks, but a mark of one script is part of
 * how a word is written (Unicode TS #39): "FRA\u093e" mixes Latin and Devanagari. A mark whose
 * Script is Inherited, such as an accent, counts for none, whatever scripts newer Unicode lists
 * for it ("שלום" with an acute passes).
 */
const MARK_OF_A_SCRIPT = /^(?![\p{Script=Inherited}\p{Script=Common}])\p{M}$/u;
function markScripts(text, from, to) {
  const out = [];
  for (const raw of text.slice(from, to)) {
    for (const d of raw.normalize('NFKD')) {
      const s = MARK_OF_A_SCRIPT.test(d) ? scriptsOf(d) : null;
      if (s) out.push(s);
    }
  }
  return out;
}

/**
 * The first word (letters and digits between other characters, read as `fold` reads them) whose
 * letters and marks are not all in one script, as `{ at, end, scripts }` in the name, or null. A
 * word may mix Latin with Chinese, Japanese or Korean; digits and other characters in every script
 * never count. Each letter is tested against the scripts the word can still be in, so this is
 * linear in the name.
 */
function mixedScriptWord(name) {
  const text = String(name ?? '');
  const folded = fold(text);
  let start = -1;
  let common = null;
  let withLatin = null;
  const seen = new Set();
  const isLetter = (x) => typeof x?.ch === 'string' && /^[\p{L}\p{N}]$/u.test(x.ch);
  for (let i = 0; i <= folded.length; i++) {
    if (!isLetter(folded[i])) {
      if (start >= 0 && common && !common.length && !withLatin.length) {
        return { at: folded[start].at, end: folded[i - 1].end, scripts: [...seen].filter((x) => x !== 'Unknown') };
      }
      start = -1;
      continue;
    }
    if (start < 0) {
      start = i;
      common = null;
      withLatin = WITH_LATIN;
      seen.clear();
    }
    // The letter, then the marks written on it (up to the next character fold keeps).
    for (const s of [scriptsOf(folded[i].ch), ...markScripts(text, folded[i].at, i + 1 < folded.length ? folded[i + 1].at : text.length)]) {
      if (!s) continue;
      seen.add(s[0]);
      common = common === null ? s : common.filter((x) => s.includes(x));
      if (!s.includes('Latin')) withLatin = withLatin.filter((x) => s.includes(x));
    }
  }
  return null;
}

// Characters drawn as nothing that a name can hold as a letter: the Hangul fillers and other
// default-ignorable characters that are not format characters or marks (those are dropped before
// reading), and the blank braille pattern.
const FILLER = /^(?:\u2800|(?![\p{Cf}\p{M}])\p{Default_Ignorable_Code_Point})$/u;
const SPACE = /[\s\p{Z}]/u;

/** The first blank filler in the name (or, with `re`, the first character it matches) and the word around it (to the nearest spaces), or null. */
function fillerIn(text, re = FILLER) {
  let i = 0;
  for (const ch of text) {
    if (re.test(ch)) {
      let a = i;
      while (a > 0 && !SPACE.test(text[a - 1])) a--;
      let b = i + ch.length;
      while (b < text.length && !SPACE.test(text[b])) b++;
      return { at: a, end: b, char: ch };
    }
    i += ch.length;
  }
  return null;
}

/**
 * Each character's case for the case rules: 'U' or 'L'. A digit, symbol, stroke or letter with no
 * case takes the case of the letter before it (after it, at the start), so "FRA1sse" is "FRAIsse".
 */
function caseOf(word) {
  const m = word.map((x) => (!x.cased ? '' : /\p{Lu}/u.test(x.c) ? 'U' : /\p{Ll}/u.test(x.c) ? 'L' : ''));
  for (let i = 1; i < m.length; i++) if (!m[i]) m[i] = m[i - 1];
  for (let i = m.length - 2; i >= 0; i--) if (!m[i]) m[i] = m[i + 1];
  return m;
}

/**
 * In one reading, the first word where FRAI's letters are hidden by case: `capitals` when the four
 * are capitals inside a run of more than 4 capitals ("FRAISSE", "SAFRAI", "FRAIGOLDVENDOR",
 * "FRAILCare"), `join` when they start or end where the case changes inside the word, which reads
 * as a new word ("FraiTested", "TestedFrai", "FRAIcert", "SafraiLabs"), or when the case changes
 * inside the four and a capital of them is in a run of more than 4 capitals or the four end the
 * word on a capital ("FrAILABS", "fRAISSE", "AcmefRAI"; round 8 review). Joins are as in caseBreaks
 * and capitalRunBreaks. `cut` is where to put a space: where the four start or end. Ordinary case
 * passes: Fraisse, Safrai, Frain, frais, unafraidly, GolfRaider.
 */
function caseSaysFrai(words) {
  for (let w = 0; w < words.length; w++) {
    const word = words[w];
    const n = word.length;
    if (n < 5) continue;
    const m = caseOf(word);
    const U = (i) => m[i] === 'U';
    const L = (i) => m[i] === 'L';
    const join = (i) => i > 0 && i < n && ((L(i - 1) && U(i)) || (U(i - 1) && U(i) && L(i + 1)) || (i >= 2 && U(i - 2) && U(i - 1) && L(i)));
    // Where the run of capitals at each place starts and ends.
    const runFrom = new Array(n);
    const runTo = new Array(n);
    for (let i = 0; i < n; i++) runFrom[i] = U(i) ? (i > 0 && U(i - 1) ? runFrom[i - 1] : i) : -1;
    for (let i = n - 1; i >= 0; i--) runTo[i] = U(i) ? (i + 1 < n && U(i + 1) ? runTo[i + 1] : i + 1) : -1;
    for (let p = 0; p + 4 <= n; p++) {
      if (!readsFrai(word.slice(p, p + 4))) continue;
      if (join(p)) return { kind: 'join', w, cut: p };
      if (join(p + 4)) return { kind: 'join', w, cut: p + 4 };
      if (U(p) && runTo[p] >= p + 4 && runTo[p] - runFrom[p] > 4) return { kind: 'capitals', w };
      const caps = [p, p + 1, p + 2, p + 3].filter(U);
      if (caps.length && caps.length < 4) {
        if (caps.some((i) => runTo[i] - runFrom[i] > 4)) return { kind: 'join', w, cut: runTo[p + 3] > p + 4 ? p + 4 : p };
        if (p + 4 === n && U(p + 3)) return { kind: 'join', w, cut: p };
      }
    }
  }
  return null;
}

/**
 * Why a name reads as FRAI, or null when it does not. `kind` says why and `word` is the word that
 * does it, whole and as written in the name (`at` and `end` are where it is):
 * - `control`: a word holds a control, bidi or zero-width character (`char`), such as U+200B;
 * - `filler`: a word holds a blank filler letter (`char`), such as the Hangul filler;
 * - `script`: a word mixes letters of different scripts (`scripts`), as "FRAIТЕЅТЕD" does;
 * - `frai`: a word reads as FRAI by itself (see `looksLikeFrai`); `also` is a word that vouches
 *   for something elsewhere in the name, when there is one ("Certified" in "FRAI-Certified");
 * - `lookalike`: FRAI's letters drawn in letters of another script (`scripts`), as "ꓝꓣꓮꓲꓔꓰꓢꓔꓰꓓ" in Lisu;
 * - `vouching`: FRAI's letters (in `fraiWord`) and a word that vouches for something (`stem`);
 * - `alphabet`: FRAI's letters (in `fraiWord`) and a word in a script with Latin look-alikes (`scripts`);
 * - `capitals` or `join`: FRAI's letters hidden by case (see caseSaysFrai).
 */
export function fraiNameReason(name) {
  try {
    return reasonFor(String(name ?? ''));
  } finally {
    // The memo holds only while one name is read, so a long name is not kept (round 8 review).
    lastFold = { text: null, folded: null };
  }
}

// The letters, digits and marks of a word as typed, with invisible characters inside it; spaces
// and punctuation end it (FORMAT.md section 6 (k)).
const WORD_CHAR = /^[\p{L}\p{N}\p{M}\p{Cf}]$/u;
const inWordAt = (ch) => ch !== undefined && WORD_CHAR.test(ch) && !UNSAFE_ONE.test(ch);
const charBefore = (text, i) => (i >= 2 && /[\udc00-\udfff]/.test(text[i - 1]) && /[\ud800-\udbff]/.test(text[i - 2]) ? text.slice(i - 2, i) : text[i - 1]);
const charAt = (text, i) => String.fromCodePoint(text.codePointAt(i) ?? 0);

/** A part of a name widened to the whole words it is in, as `{ word, at, end }` (round 8 review: "FRAI2go", "FRAI東京"). */
function wholeWords(text, at, end) {
  while (at > 0 && inWordAt(charBefore(text, at))) at -= charBefore(text, at).length;
  while (end < text.length && inWordAt(charAt(text, end))) end += charAt(text, end).length;
  // Not an invisible character at either end, which would only print as nothing, nor a mark at the
  // start, which belongs to what comes before it.
  while (at < end && /^[\p{Cf}\p{M}]$/u.test(charAt(text, at))) at += charAt(text, at).length;
  while (end > at && /^\p{Cf}$/u.test(charBefore(text, end))) end -= charBefore(text, end).length;
  return { word: text.slice(at, end), at, end };
}

function reasonFor(text) {
  // A control, bidi or zero-width character, refused as a blank filler is (round 9, KN8-2).
  const control = fillerIn(text, UNSAFE_ONE);
  if (control) return { kind: 'control', word: text.slice(control.at, control.end), at: control.at, end: control.end, char: control.char };
  const filler = fillerIn(text);
  if (filler) return { kind: 'filler', word: text.slice(filler.at, filler.end), at: filler.at, end: filler.end, char: filler.char };
  const mixed = mixedScriptWord(text);
  if (mixed) return { kind: 'script', ...wholeWords(text, mixed.at, mixed.end), scripts: mixed.scripts };
  const where = (words, from, to) => wholeWords(text, words[from][0].at, words[to][words[to].length - 1].end);
  const plain = [readAs(text), readAs(text, { symbolsSplit: true })];
  // Read once more with the Chinese, Japanese and Korean look-alikes ending words, when it has one.
  if ([...text].some((c) => CJK_LOOK_ALIKE.has(c.normalize('NFKD')))) plain.push(readAs(text, { cjkSplit: true }));
  const vouching = () => {
    for (const symbolsSplit of [false, true]) {
      const words = readAs(text, { symbolsSplit, digits: true });
      const hit = vouchingWord(words, text);
      if (hit) return { ...where(words, hit.from, hit.to), stem: hit.stem, fraiWord: where(words, hit.frai, hit.frai).word };
    }
    return null;
  };
  for (const words of plain) {
    const r = readingSaysFrai(words);
    if (!r) continue;
    const self = where(words, r.from, r.to);
    // A word that vouches for something beside it is named too (round 7 site results, item 5).
    const v = text.slice(0, self.at).trim() || text.slice(self.end).trim() ? vouching() : null;
    const also = v && (v.end <= self.at || v.at >= self.end) ? { word: v.word, at: v.at, end: v.end, stem: v.stem } : null;
    return { kind: 'frai', ...self, ...(also ? { also } : {}) };
  }
  // Round 9 (KN7-1), two rules by class, (m) and (n) of FORMAT.md section 6. (m) FRAI's letters
  // drawn, in whole or in part, in letters that are not Latin, whatever follows them
  // ("ꓝꓣꓮꓲꓔꓰꓢꓔꓰꓓ", "ᖴᖇᗩᒑᐪᕮᔕᐪᕮᗪ").
  for (const words of plain) {
    const f = fraiFour(words, { other: true });
    if (f) return { kind: 'lookalike', ...where(words, f.w, f.w), scripts: f.scripts };
  }
  const v = vouching();
  if (v) return { kind: 'vouching', ...v };
  // (n) A name with FRAI's letters adds words only in Latin letters or in a script with no Latin
  // look-alikes ("Fraisse ꓔꓰꓢꓔꓰꓓ", "Fraisse Иван"; "Иван Петров" has no FRAI reading and passes).
  const four = plain.map((words) => [words, fraiFour(words)]).find(([, f]) => f);
  const look = four && lookAlikeScriptWord(text);
  if (look) return { kind: 'alphabet', ...wholeWords(text, look.at, look.end), scripts: look.scripts, fraiWord: where(four[0], four[1].w, four[1].w).word };
  for (const words of plain) {
    const c = caseSaysFrai(words);
    if (c) return { kind: c.kind, ...where(words, c.w, c.w) };
  }
  return null;
}

/** Where in a word the case rules would put a space (see caseSaysFrai), or -1. */
function caseCut(word) {
  for (const words of [readAs(word), readAs(word, { symbolsSplit: true })]) {
    const c = caseSaysFrai(words);
    if (c?.cut !== undefined) return words[c.w][c.cut].at;
  }
  return -1;
}

/**
 * True when a name reads as FRAI: "FRAI", "Tested by FRAI", "TestedByFRAI", "TESTEDBYFRAI",
 * "TrustFRAI", "FraiCheck", "FRAIVERIFIED", "frai.cc", "F.R.A.I.", "F R A I", "F→R→A→I", "FR AI",
 * "FRAl", "FRA|", Cyrillic "FRАI", "ƑRAI", "FR∀I", "🅕🅡🅐🅘", "Fraì", "FRAI-tested". The rule
 * (FORMAT.md section 6): a word that mixes scripts or holds a blank filler is refused; after
 * folding, the name is split into words at every character that is not a letter, digit or
 * symbol, single letters in a row join into one word, and each word is also read in parts where
 * its letter case changes. It reads as FRAI when a word or part is FRAI, ends with it, starts
 * with it and goes on with a word people put next to a brand (labs, test, verified, ...), or
 * holds it next to such a word; or when parts next to each other spell it ("FR AI", "fRAI"). A
 * look-alike the table does not know counts as any letter, but 2 of the 4 letters must be F, R,
 * A or I. A longer name in lower case that ends with FRAI is a name ("Safrai", see endsAName). It
 * also reads as FRAI when four characters in a row anywhere spell FRAI and the rest of the name
 * holds a stem that vouches for something ("FRAIGUARD", "FRAITESTEDAGENT", "Frain Security", see
 * VOUCHING and fraiNameReason), or when FRAI's letters are capitals inside more than 4 capitals
 * ("FRAISSE") or start or end where the case changes inside a word ("SafraiLabs"). "Afraid Labs",
 * "Crème Fraîche", "Frail Systems", "Fraisse Conseil", "Fraioli & Co", "Safrai Consulting" and
 * names in one other script pass. A self-tested file must not carry such a name, since anyone
 * can make a key.
 */
export function looksLikeFrai(name) {
  return fraiNameReason(name) !== null;
}

// How much of a refused name a message shows.
const SHOWN = 80;

/** A name or word as a message shows it: printable, and at most 80 characters, then "…". */
export function shownName(value) {
  const chars = [...printable(value)];
  return chars.length > SHOWN ? `${chars.slice(0, SHOWN).join('')}…` : chars.join('');
}

// The first letter a capital and the rest small, in a word with two or more capitals ("(FRAISSE)" as "(Fraisse)").
const titleCase = (token) => (/\p{Lu}[^]*\p{Lu}/u.test(token) ? token.toLowerCase().replace(/\p{Ll}/u, (c) => c.toUpperCase()) : token);
// "Fraisse-Dupont" for "FRAISSE-DUPONT": every word with two or more capitals, in normal case.
const normalCase = (text) => text.split(/([\s\p{Z}\-\u2010-\u2015]+)/u).map((t, i) => (i % 2 ? t : titleCase(t))).join('');
// A name with no small letters, in normal case, but for a word of 2 or 3 letters on its own, often
// initials: "Fraisse Conseil", "IBM Fraisse", "Fraisse (FR)", "J.R. Fraisse" (round 8 review).
const initials = (token) => /^[\p{Lu}\P{L}]+$/u.test(token) && [2, 3].includes((token.match(/\p{L}/gu) ?? []).length);
const normalName = (text) => text.split(/([\s\p{Z}]+)/u).map((t, i) => (i % 2 || initials(t) ? t : normalCase(t))).join('');
// "Safrai Labs" for "SafraiLabs": a space where the case changes inside the word.
const spaced = (word) => word.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2');
// Spaces, empty brackets ("Bob Fraisse ()", "(( ))", full-width "（）") and joins left at either end are tidied away.
const EMPTY_BRACKETS = /[([{\uff08\uff3b\uff5b]\s*[)\]}\uff09\uff3d\uff5d]/g;
const tidy = (text) => {
  let t = text;
  for (let k = 0; k < 4; k++) {
    const next = t.replace(EMPTY_BRACKETS, ' ');
    if (next === t) break;
    t = next;
  }
  return t
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:/|&+\-\u2010-\u2015.]+|[\s,;:/|&+\-\u2010-\u2015]+$/gu, '');
};
const AROUND = new Set([...NEXT_TO_A_BRAND, ...BEFORE_A_BRAND]);
// A name that is left with a word of its own, not only "Labs" or "Inc".
const hasOwnWord = (text) => (text.match(/\p{L}{3,}/gu) ?? []).some((w) => !AROUND.has(w.toLowerCase()));

// Look-alike letters by script: for a script, the letter in it drawn like each Latin letter
// (Cyrillic "М" for "M", Greek "Α" for "A"), from the CONFUSABLE table. Built when first needed.
// Never Chinese, Japanese or Korean, whose look-alikes are only how fancy text writes Latin.
let lookAlikes = null;
function lookAlikeIn(script, latin) {
  if (!lookAlikes) {
    lookAlikes = {};
    for (const [k, v] of Object.entries(CONFUSABLE)) {
      const s = v.length === 1 && /^\p{L}$/u.test(k) ? scriptsOf(k)?.[0] : null;
      if (s && s !== 'Latin' && !WRITTEN_WITH[s]) (lookAlikes[s] ??= {})[v] ??= k;
    }
  }
  return lookAlikes[script]?.[latin] ?? null;
}

/**
 * A word that mixes scripts, written in one script with a look-alike for each letter of another
 * ("Mосква" as "Москва", "Aθήνα" as "Αθήνα", "FRAІSSE" as "FRAISSE"; round 8 review): the script
 * most of its letters are in (on a tie, each), or Latin beside Chinese, Japanese or Korean letters,
 * which may be written with it ("東京ΑΙ" as "東京AI"); null when none does. Never a script with
 * fewer of its letters, which would spell the word in look-alikes ("Нестоn" is not "Hecton";
 * round 9 review).
 */
function inOneScript(word) {
  const chars = [...word];
  const scriptOf = (c) => (/^\p{L}$/u.test(c) ? scriptsOf(c) : null);
  const count = new Map();
  for (const c of chars) {
    const s = scriptOf(c)?.[0];
    if (s) count.set(s, (count.get(s) ?? 0) + 1);
  }
  // The script most letters are in; on a tie, each, the one that comes first in the word first.
  const most = Math.max(0, ...count.values());
  const order = [...count].filter(([, n]) => n === most).map(([s]) => s);
  if (!order.includes('Latin') && chars.some((c) => WITH_LATIN.some((x) => scriptOf(c)?.includes(x)))) order.push('Latin');
  for (const main of order) {
    const out = [];
    for (const c of chars) {
      const s = scriptOf(c);
      if (!s || s.includes(main) || (main === 'Latin' && WITH_LATIN.some((x) => s.includes(x)))) {
        out.push(c);
        continue;
      }
      const plain = CONFUSABLE[c]?.length === 1 ? CONFUSABLE[c] : null;
      const latin = s.includes('Latin') ? (plain ?? c) : plain;
      const to = !latin ? null : main === 'Latin' ? latin : lookAlikeIn(main, latin);
      if (!to) break;
      out.push(to);
    }
    if (out.length === chars.length) return out.join('');
  }
  return null;
}

/**
 * Initials in another alphabet in Latin letters ("Α.Ε." as "A.E.", "ООО" as "OOO"): only letters on
 * their own or up to 3 capitals, and only letters drawn and said as the same Latin letter (not В,
 * Р, С or Η, read B, P, C and H but said V, R, S and I), since otherwise they would become a
 * look-alike spelling, not the name in Latin ("Нестор" is not "Hectop", "В.Р." is not "B.P."; round 9 review). Null
 * when it is not initials or a letter has no look-alike.
 */
const SAID_AS_DRAWN = Object.fromEntries(
  [...'АЕКМОТІЈаекмотіјΑΕΖΙΚΜΝΟΤαεζικμνοτ'].map((c, i) => [c, 'AEKMOTIJaekmotijAEZIKMNOTaezikmnot'[i]]),
);
function initialsInLatin(word) {
  const runs = word.match(/\p{L}+/gu) ?? [];
  const initials = runs.length > 0 && (runs.every((r) => [...r].length === 1) || (runs.length === 1 && [...runs[0]].length <= 3 && !/\p{Ll}/u.test(runs[0])));
  if (!initials) return null;
  let out = '';
  for (const c of word) {
    if (!lookAlikeScriptOf(c)) out += c;
    else if (SAID_AS_DRAWN[c]) out += SAID_AS_DRAWN[c];
    else return null;
  }
  return out;
}

/** The ways to change a refused name, in order, each with the advice that says how. */
function changesFor(text, why) {
  const at = (s) => text.slice(0, why.at) + s + text.slice(why.end);
  const without = { name: tidy(at('')), advice: `use a name without "${shownName(why.word)}"`, own: true };
  // In a name that has small letters, only the refused word changes case ("IBM Fraisse Labs").
  const cases = { name: /\p{Ll}/u.test(text) ? at(normalCase(why.word)) : normalName(text), advice: 'write it in normal case' };
  const spaces = { name: at(spaced(why.word)), advice: 'put a space between the words' };
  switch (why.kind) {
    case 'control':
      // A line break or tab between words is a space; any other such character is dropped.
      return [{ name: tidy(text.replace(UNSAFE, (ch) => (/[\t\n\v\f\r\u001c-\u001f\u0085\u2028\u2029]/u.test(ch) ? ' ' : ''))), advice: 'type it without the control character' }];
    case 'filler':
      return [{ name: tidy(text.replace(new RegExp(FILLER.source.slice(1, -1), 'gu'), '')), advice: 'type it without the blank character' }];
    case 'lookalike':
      return [without];
    case 'alphabet': {
      // Each word in another alphabet as Latin initials ("Fraisse Α.Ε." as "Fraisse A.E.") or left
      // out; then only the word named left out, as it is read (a part of "Fraisse-Ελλάς", or "𝛢𝛣").
      const advice = 'write the whole name in one alphabet';
      const words = tidy(text.split(/([\s\p{Z}]+)/u).map((w) => ([...w].some(lookAlikeScriptOf) ? (initialsInLatin(w) ?? '') : w)).join(''));
      return [{ name: words, advice, own: true }, { ...without, advice }];
    }
    case 'script': {
      const one = inOneScript(why.word);
      return [...(one ? [{ name: at(one), advice: 'write each word in one alphabet' }] : []), without];
    }
    case 'frai': {
      // The FRAI word with all that is joined to it ("frai.cc", "FRAI's"), up to the spaces.
      let a = why.at;
      let b = why.end;
      while (a > 0 && !SPACE.test(text[a - 1])) a--;
      while (b < text.length && !SPACE.test(text[b])) b++;
      // No space at a case change here: inside the four it only makes another reading ("fr Ailabs").
      return [
        cases,
        ...(why.also ? [{ name: tidy(text.slice(0, why.also.at) + text.slice(why.also.end)), advice: `use a name without "${shownName(why.also.word)}"`, own: true }] : []),
        { name: tidy(text.slice(0, a) + text.slice(b)), advice: `use a name without "${shownName(text.slice(a, b))}"`, own: true },
      ];
    }
    case 'vouching':
      return why.word === why.fraiWord ? [spaces, cases] : [without];
    case 'capitals':
      return [cases];
    case 'join': {
      // A space where the four letters start or end; first when the case changes there
      // ("Safrai Labs"), after normal case when it does not ("FrAILABS" as "Frailabs").
      const cut = caseCut(why.word);
      if (cut < 0) return [spaces, cases];
      const split = { name: at(`${why.word.slice(0, cut)} ${why.word.slice(cut)}`), advice: spaces.advice };
      const changes = /\p{Ll}/u.test(charBefore(why.word, cut)) !== /\p{Ll}/u.test(charAt(why.word, cut));
      return changes ? [split, cases] : [cases, split];
    }
    default:
      return [];
  }
}

/** A name that passes, reached from a refused one in at most three changes, with the advice; or null. */
function suggestionFor(text, why, depth = 0) {
  if (depth > 2 || text.length > 400) return null;
  for (const change of changesFor(text, why)) {
    if (!change.name || change.name === text || (change.own && !hasOwnWord(change.name))) continue;
    const next = fraiNameReason(change.name);
    if (!next) return [...change.name].length <= SHOWN ? { suggestion: change.name, advice: change.advice } : null;
    const further = suggestionFor(change.name, next, depth + 1);
    if (further) return { suggestion: further.suggestion, advice: 'use a name such as' };
  }
  return null;
}

const SCRIPT_WORD = (s) => s.replace(/_/g, ' ');
const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/**
 * Why a self-tested file cannot carry a name, in words, or null when it can: `says` (what the name
 * does, naming the word as written, for "the issuer name ... <says>"), `advice` and `suggestion`
 * (a name that passes, or null; then the advice is to use your own name or your company's).
 * `controlOnly`: only a control, bidi or zero-width character is refused, as on a frai-tested seal.
 */
export function fraiNameRefusal(name, { controlOnly = false } = {}) {
  const why = fraiNameReason(name);
  if (!why || (controlOnly && why.kind !== 'control')) return null;
  const word = shownName(why.word);
  const text = String(name ?? '');
  const whole = why.word.trim() === text.trim();
  const code = (ch) => `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
  const scripts = (xs) => list(xs.map(SCRIPT_WORD));
  let says;
  switch (why.kind) {
    case 'control':
      says = `holds a control character (${code(why.char)}) in the word "${word}", which can hide or reorder what the name says`;
      break;
    case 'filler':
      says = `holds a blank character (${code(why.char)}) in the word "${word}", which can hide what the name says`;
      break;
    case 'script':
      says = `mixes letters of different alphabets${why.scripts.length > 1 ? ` (${scripts(why.scripts)})` : ''} in the word "${word}", which can make it look like another name`;
      break;
    case 'frai':
      says = `${whole ? 'reads as FRAI' : `reads as FRAI ("${word}")`}${why.also ? ` with the word "${shownName(why.also.word)}"` : ''}`;
      break;
    case 'lookalike':
      says = `has letters of another alphabet (${scripts(why.scripts)}) that read as FRAI in the word "${word}"`;
      break;
    case 'alphabet':
      says = `has the letters FRAI ("${shownName(why.fraiWord)}") and the word "${word}" in another alphabet (${scripts(why.scripts)}), which can make it look like another name`;
      break;
    case 'vouching':
      says = why.word === why.fraiWord ? `holds the letters FRAI and "${why.stem}" in one word ("${word}"), so it reads as FRAI vouching for the test` : `holds the letters FRAI and the word "${word}", so it reads as FRAI vouching for the test`;
      break;
    case 'capitals':
      says = `has the letters FRAI in capitals inside more than 4 capitals ("${word}"), so it can read as FRAI`;
      break;
    default:
      says = `has the letters FRAI where the letter case changes inside the word "${word}", so it can read as FRAI and another word`;
  }
  // With controlOnly (a frai-tested seal, where the name may read as FRAI) the name to use is the
  // name typed without the control character, as it is (round 9 review).
  const plain = controlOnly ? changesFor(text, why)[0] : null;
  const found = plain ? (plain.name && [...plain.name].length <= SHOWN ? { suggestion: plain.name, advice: plain.advice } : null) : suggestionFor(text, why);
  // On a frai-tested seal a name too long to show is still only to be typed without the character.
  const otherwise = why.kind === 'alphabet' ? 'write the whole name in one alphabet' : plain ? 'type it without the control character' : "use your own name or your company's";
  return { reason: why, says, advice: found ? found.advice : otherwise, suggestion: found ? found.suggestion : null };
}

/**
 * A test key: its key set entry says so (`"test": true`), or the key set's or the file's issuer
 * name has the word TEST in it ("FRAI TEST KEY SET (fixtures only)", "FRAI (TEST KEY, fixtures only)").
 */
export function isTestKey(entry, keySet, issuerName) {
  return entry?.test === true || /\btest\b/i.test(String(keySet?.issuer ?? '')) || /\btest\b/i.test(String(issuerName ?? ''));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A time for people, the same on screen and in the report: "21 Dec 2026, 22:11 UTC". */
export function utcTime(iso) {
  if (!iso) return 'unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`;
}
