/**
 * Text that came from a file or an agent is shown to people. These helpers keep it from steering a
 * terminal or a page: no escape codes, no hidden line breaks, no reordering of the text around it.
 */

// C0 controls, DEL and C1 controls; line and paragraph separators; bidi embeddings, overrides and
// isolates (they reorder the text around them); zero-width and invisible characters.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069\u200b\u2060-\u2064\ufeff]/gu;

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
  // Greek
  α: 'a', Α: 'A', Λ: 'A', λ: 'a', Δ: 'A', ι: 'i', Ι: 'I', ί: 'i', ϊ: 'i', ρ: 'p', Ρ: 'P', ϝ: 'f', Ϝ: 'F', ε: 'e', Ε: 'E', ο: 'o', Ο: 'O',
  // Lisu, Cherokee and Canadian syllabics letters drawn like F, R, A, I
  '\ua4dd': 'F', '\ua4e3': 'R', '\ua4ee': 'A', '\ua4f2': 'I', '\u13aa': 'A', '\u13a1': 'R', '\u13c6': 'I', '\u15b4': 'F', '\u1587': 'R', '\u15e9': 'A', '\u1491': 'I',
  // Latin Extended-B, IPA, Latin Extended-D, phonetic, letterlike and math look-alikes
  Ƒ: 'F', ƒ: 'f', Ⅎ: 'F', ⅎ: 'f', Ꞙ: 'F', ꞙ: 'f', ᵮ: 'f', ᶂ: 'f', ꟻ: 'F', ꜰ: 'F', ſ: 'f',
  Ɍ: 'R', ɍ: 'r', Ʀ: 'R', ʀ: 'R', ʁ: 'R', ɼ: 'r', ɽ: 'r', ɾ: 'r', ɿ: 'r', ᵲ: 'r', ᵳ: 'r', ᶉ: 'r', Ꞧ: 'R', ꞧ: 'r', Ꝛ: 'R', ꝛ: 'r',
  ɑ: 'a', Ɑ: 'A', ɐ: 'a', Ⱥ: 'A', ⱥ: 'a', Ʌ: 'A', ʌ: 'a', ᴀ: 'A', Ꞻ: 'A', ꞻ: 'a', '∀': 'A', '∆': 'A', '∧': 'A', '⋀': 'A', '⍺': 'a',
  Ɨ: 'I', ɨ: 'i', '\ua7ae': 'I', ɪ: 'I', ɩ: 'i', Ɩ: 'I', ᵻ: 'i', ı: 'i', ꟾ: 'I', ǀ: 'I', ℓ: 'l', '∣': 'I', '│': 'I', '⏐': 'I', '❘': 'I',
  // Letters, digits and marks of other scripts drawn like F, R or I. Without this they would only
  // separate words: Runic, Hebrew, Arabic, Arabic-Indic digits, Tifinagh, Hangul, CJK, Devanagari.
  '\u16a0': 'F', '\u16b1': 'R', '\u16c1': 'I', '\u05d5': 'i', '\u05df': 'i', '\u05c0': 'I', '\u0627': 'I', '\u0661': 'I', '\u06f1': 'I',
  '\u2d4f': 'I', '\u1175': 'I', '\u3163': 'I', '\u4e28': 'I', '\u31d1': 'I', '\u0964': 'I',
  // Digits and ASCII symbols drawn like the letters
  '1': 'i', '4': 'a', '|': 'i', '!': 'i', '¡': 'i', '@': 'a',
  // Latin letters read as plain ones
  ß: 'ss', ẞ: 'SS', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ø: 'o', Ø: 'O', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ð: 'd', Ð: 'D', þ: 'th', Þ: 'Th', ħ: 'h', Ħ: 'H', ŧ: 't', Ŧ: 'T', ŋ: 'n', Ŋ: 'N', ĸ: 'k',
};

// After folding, a character that is not plain Latin can still stand for a letter of FRAI: any
// other Latin letter, a symbol, or a Greek, Cyrillic, Armenian, Coptic, Cherokee, Lisu or Canadian
// syllabics letter in a word that also has plain Latin letters. Letters of other scripts (Chinese,
// Arabic, Korean, ...) and emoji only separate words, so a name written in them is never refused.
const OTHER_LATIN = /^\p{Script=Latin}$/u;
const SYMBOL = /^\p{S}$/u;
const MIXED_SCRIPT = /^[\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Armenian}\p{Script=Coptic}\p{Script=Cherokee}\p{Script=Lisu}\p{Script=Canadian_Aboriginal}]$/u;
const LETTER = /^\p{L}$/u;
const PICTOGRAPH = /^\p{Extended_Pictographic}$/u;

/**
 * The name as words, the way a reader takes it in: each word a list of characters, each one a
 * plain Latin letter or digit, or a wildcard (`wild`) that may stand for any letter.
 */
function readAs(name) {
  const t = String(name ?? '').replace(/\p{Cf}/gu, '').replace(UNSAFE, ' ').normalize('NFKD').replace(/\p{M}/gu, '');
  const words = [];
  let word = [];
  const end = () => {
    if (word.length) words.push(word);
    word = [];
  };
  for (const ch of t) {
    const mapped = CONFUSABLE[ch];
    if (mapped) for (const c of mapped) word.push({ c, wild: false });
    else if (/^[A-Za-z0-9]$/.test(ch)) word.push({ c: ch, wild: false, latin: /[A-Za-z]/.test(ch) });
    else if (ch.codePointAt(0) > 0x7f && ((LETTER.test(ch) && OTHER_LATIN.test(ch)) || (SYMBOL.test(ch) && !PICTOGRAPH.test(ch)))) word.push({ c: ch, wild: true });
    else if (ch.codePointAt(0) > 0x7f && LETTER.test(ch) && MIXED_SCRIPT.test(ch)) word.push({ c: ch, wild: 'mixed' });
    else end();
  }
  end();
  return words.map((w) => {
    const latin = w.some((x) => x.latin);
    // "FRAl": in a word with two or more capitals, a lowercase l right after a capital reads as I.
    const caps = w.filter((x) => /\p{Lu}/u.test(x.c)).length;
    return w.map((x, i) => ({
      c: caps >= 2 && x.c === 'l' && i > 0 && /\p{Lu}/u.test(w[i - 1].c) ? 'I' : x.c,
      wild: x.wild === 'mixed' ? latin : x.wild,
    }));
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

/** Whether 4 characters read as FRAI: each is the letter (any case) or a wildcard, and 2 or more are the letter. */
function readsFrai(chars) {
  if (chars.length !== 4) return false;
  let real = 0;
  for (let k = 0; k < 4; k++) {
    if (chars[k].c.toLowerCase() === 'frai'[k]) real++;
    else if (!chars[k].wild) return false;
  }
  return real >= 2;
}

/** Real words with "frai" in them that are not FRAI. */
const NOT_FRAI = new Set(['frail', 'frailty', 'frailties', 'frailer', 'frailest', 'frailness', 'frailly', 'fraise', 'fraises', 'fraiche', 'fraisier', 'fraisiers', 'fraiser', 'frailey', 'afraid', 'unafraid', 'frails', 'fraile', 'frailes', 'fraichement', 'frais', 'fraiches', 'fraicheur', 'rafraichir', 'rafraichi', 'rafraichie', 'rafraichissant', 'rafraichissante', 'rafraichissement', 'effraie', 'unafraidly']);

/**
 * True when a name reads as FRAI: "FRAI", "Tested by FRAI", "TestedByFRAI", "TESTEDBYFRAI",
 * "TrustFRAI", "FraiCheck", "frai.cc", "F.R.A.I.", "F R A I", "FRA I", "FRAl", Cyrillic "FRАI",
 * "ƑRAI", "FR∀I", "Fraì", "FRAI-tested". The rule (FORMAT.md section 6): after folding, the name
 * is split into words at every character that is not a letter, digit or symbol, and each word
 * into parts where its letter case changes. It reads as FRAI when a part holds "frai" in any case
 * (a look-alike the table does not know counts as any letter, but 2 of the 4 letters must be
 * F, R, A or I), unless the whole part is a real word such as frail, fraise, fraiser or afraid;
 * when a run of capitals across a case change spells it ("FRAIcheck"); or when parts next to each
 * other spell it ("F.R.A.I.", "FR AI", "fRAI"). "Afraid Labs", "Crème Fraîche", "Frail Systems",
 * "FRAILCare", "Fraiser Consulting" and names in other scripts pass. A self-tested file must not
 * carry such a name, since anyone can make a key.
 */
export function looksLikeFrai(name) {
  const parts = [];
  for (const word of readAs(name)) {
    const breaks = caseBreaks(word);
    let from = 0;
    for (let i = 1; i <= word.length; i++) {
      if (i === word.length || breaks.has(i)) {
        parts.push(word.slice(from, i));
        from = i;
      }
    }
    // A run of capitals across a case change: "FRAIcheck" (FRA Icheck) and "TrustFRAIcheck".
    for (let p = 0; p + 4 <= word.length; p++) {
      const window = word.slice(p, p + 4);
      const crosses = [p + 1, p + 2, p + 3].some((b) => breaks.has(b));
      if (crosses && !window.some((x) => /[a-z]/.test(x.c)) && readsFrai(window)) return true;
    }
  }
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!NOT_FRAI.has(part.map((x) => x.c).join('').toLowerCase())) {
      for (let p = 0; p + 4 <= part.length; p++) if (readsFrai(part.slice(p, p + 4))) return true;
    }
    // Letters split across parts ("F.R.A.I.", "FRA I", "FR AI", "fRAI") read as one word.
    let run = [...part];
    for (let j = i + 1; j < parts.length && run.length < 4; j++) {
      run = run.concat(parts[j]);
      if (readsFrai(run)) return true;
    }
  }
  return false;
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
