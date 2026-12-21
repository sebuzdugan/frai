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

// Letters from other scripts that look like the Latin letters of "FRAI".
const CONFUSABLE = {
  // Cyrillic
  а: 'a', А: 'A', е: 'e', Е: 'E', і: 'i', І: 'I', ӏ: 'i', Ӏ: 'I', о: 'o', О: 'O', р: 'p', Р: 'P', г: 'r', Г: 'r', ѓ: 'r', ф: 'f', Ф: 'F', ғ: 'f', Ғ: 'F', ї: 'i', Ї: 'I',
  // Greek
  α: 'a', Α: 'A', ι: 'i', Ι: 'I', ί: 'i', ϊ: 'i', ρ: 'p', Ρ: 'P', ϝ: 'f', Ϝ: 'F', ε: 'e', Ε: 'E', ο: 'o', Ο: 'O',
  // Latin look-alikes and symbols
  ı: 'i', ɪ: 'I', ʀ: 'R', ꜰ: 'F', ᴀ: 'A', ɾ: 'r', ſ: 'f', '1': 'i', '|': 'i', '!': 'i', '¡': 'i', '@': 'a',
};

/** The name as plain lowercase Latin letters and digits, the way a reader would take it in. */
function skeleton(token) {
  let t = token.normalize('NFKD').replace(/\p{M}/gu, '');
  t = [...t].map((ch) => CONFUSABLE[ch] ?? ch).join('');
  // "FRAl": a lowercase l among capitals reads as I.
  if ((t.match(/\p{Lu}/gu) ?? []).length >= 2) t = t.replace(/l/g, 'I');
  return t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * True when a name reads as FRAI: "FRAI", "frai.cc Labs", "F.R.A.I.", "FRAl", Cyrillic "FRАI",
 * "Fraì", "F R A I". A self-tested file must not carry such a name, since anyone can make a key.
 */
export function looksLikeFrai(name) {
  const plain = String(name ?? '').replace(/\p{Cf}/gu, '').replace(UNSAFE, ' ');
  const tokens = plain.split(/\s+/u).filter(Boolean);
  const parts = tokens.map(skeleton);
  // Letters spaced out one by one ("F R A I") read as one word.
  const joined = [];
  for (let i = 0; i < parts.length; ) {
    let j = i;
    let run = '';
    while (j < parts.length && parts[j].length === 1) run += parts[j++];
    if (run.length > 1) {
      joined.push(run);
      i = j;
    } else {
      joined.push(parts[i]);
      i += 1;
    }
  }
  return joined.some((p) => p.includes('frai'));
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
