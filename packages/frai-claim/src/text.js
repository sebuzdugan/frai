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

// Letters from other scripts that look like the Latin letters of "FRAI" (and a few they sit with).
// Not a full confusables table: the label and the key are what make a file FRAI-tested, and this
// only stops a self-tested file from carrying a name that reads as FRAI.
const CONFUSABLE = {
  // Cyrillic
  а: 'a', А: 'A', е: 'e', Е: 'E', і: 'i', І: 'I', ӏ: 'i', Ӏ: 'I', о: 'o', О: 'O', р: 'p', Р: 'P', г: 'r', Г: 'r', ѓ: 'r', ф: 'f', Ф: 'F', ғ: 'f', Ғ: 'F', ї: 'i', Ї: 'I', Я: 'R', Д: 'A',
  // Greek
  α: 'a', Α: 'A', Λ: 'A', λ: 'a', Δ: 'A', ι: 'i', Ι: 'I', ί: 'i', ϊ: 'i', ρ: 'p', Ρ: 'P', ϝ: 'f', Ϝ: 'F', ε: 'e', Ε: 'E', ο: 'o', Ο: 'O',
  // Lisu, Cherokee and Canadian syllabics letters drawn like F, R, A, I
  '\ua4dd': 'F', '\ua4e3': 'R', '\ua4ee': 'A', '\ua4f2': 'I', '\u13aa': 'A', '\u13a1': 'R', '\u13c6': 'I', '\u15b4': 'F', '\u1587': 'R', '\u15e9': 'A', '\u1491': 'I',
  // Latin look-alikes and symbols
  ı: 'i', ɪ: 'I', ʀ: 'R', ꜰ: 'F', ᴀ: 'A', ɾ: 'r', ſ: 'f', ǀ: 'I', ℓ: 'l', '1': 'i', '4': 'a', '|': 'i', '!': 'i', '¡': 'i', '@': 'a',
};

/** The name as words of plain Latin letters and digits, the way a reader takes it in. */
function readAs(name) {
  let t = String(name ?? '').replace(/\p{Cf}/gu, '').replace(UNSAFE, ' ').normalize('NFKD').replace(/\p{M}/gu, '');
  t = [...t].map((ch) => CONFUSABLE[ch] ?? ch).join('');
  return t.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => {
    // "FRAl": a lowercase l among capitals reads as I.
    const word = (w.match(/\p{Lu}/gu) ?? []).length >= 2 ? w.replace(/l/g, 'I') : w;
    return { word, low: word.toLowerCase() };
  });
}

/**
 * True when a name reads as FRAI: "FRAI", "Tested by FRAI", "frai.cc", "F.R.A.I.", "F R A I",
 * "FRA I", "FRAl", Cyrillic "FRАI", "Fraì", "FRAI-tested", "FRAIcheck". Words that only contain
 * the letters ("Afraid", "Fraîche", "Fraizer") do not. A self-tested file must not carry such a
 * name, since anyone can make a key.
 */
export function looksLikeFrai(name) {
  const words = readAs(name);
  for (let i = 0; i < words.length; i++) {
    // A word that is FRAI, or starts with FRAI in capitals ("FRAIcheck").
    if (words[i].low === 'frai' || /^FRAI/.test(words[i].word)) return true;
    // Letters split across words ("F.R.A.I.", "FRA I", "FR AI") read as one word.
    let run = '';
    for (let j = i; j < words.length && run.length < 4; j++) {
      run += words[j].low;
      if (j > i && run === 'frai') return true;
    }
  }
  return false;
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
