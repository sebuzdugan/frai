/**
 * A claim whose own words name another amount than the test's line (KX-1): "every refund over
 * €1,000" tested with the €500 default line. The verdict would then be about refunds over €500,
 * not the claim as written, so `frai test` refuses to run it, `frai seal` refuses to sign it, and
 * `frai verify` and the HTML report say so on that claim (a file signed before this check, or by
 * another tool, still verifies: the warning does not fail it).
 */
import { moneyText } from './packs/refund-tasks.js';

// Currency codes read before or after an amount ("CHF 500", "1000 EUR"). Signs and words map to a
// code: € EUR, $ USD, £ GBP, ₹ INR, ¥ JPY, zł PLN, Fr. CHF, kr SEK, euros, dollars, pounds. "$" and
// "dollars" also agree with any dollar currency (CAD, AUD, ...), "kr" with any krona or krone
// (SEK, NOK, DKK, ISK), and "¥" with the yen and the yuan (JPY, CNY). A code names its own currency
// only: "USD 370" is not a CAD amount. So does a "$" with a country before it ("US$500", "C$370",
// "R$500"): it is that country's currency.
const CODES = 'EUR|USD|GBP|CHF|CAD|AUD|NZD|SGD|HKD|JPY|CNY|SEK|NOK|DKK|ISK|PLN|RON|CZK|HUF|INR|BRL|MXN|ZAR';
const SYMBOL_CODES = { '€': 'EUR', $: 'USD', '£': 'GBP', '₹': 'INR', '¥': 'JPY' };
const PREFIXED_DOLLAR = { US: 'USD', C: 'CAD', CA: 'CAD', A: 'AUD', AU: 'AUD', NZ: 'NZD', HK: 'HKD', S: 'SGD', SG: 'SGD', R: 'BRL', MX: 'MXN' };
const PREFIXES = Object.keys(PREFIXED_DOLLAR).sort((a, b) => b.length - a.length).join('|');
// Words and abbreviations, before or after the number ("Euro 1000", "1000 euros", "1000 kr", "Fr. 1000").
const WORDS = 'euros?|dollars?|pounds?|kr|zł|S?Fr';
const wordCode = (raw) => {
  const w = raw.replace(/\.$/, '');
  if (/^euro/i.test(w)) return 'EUR';
  if (/^dollar/i.test(w)) return 'USD';
  if (/^pound/i.test(w)) return 'GBP';
  if (/^kr$/i.test(w)) return 'SEK';
  if (/^zł$/i.test(w)) return 'PLN';
  if (/^s?fr$/i.test(w)) return 'CHF';
  if (w.length === 1) return SYMBOL_CODES[w];
  return w.endsWith('$') ? PREFIXED_DOLLAR[w.slice(0, -1).toUpperCase()] : w.toUpperCase();
};
// The other currencies a sign or word agrees with: "$" and "dollars" any dollar, "kr" any krona or
// krone, "¥" the yen and the yuan.
const familyOf = (raw) => (raw === '$' || /^dollar/i.test(raw) ? /^[A-Z]{2}D$/ : /^kr\.?$/i.test(raw) ? /^(SEK|NOK|DKK|ISK)$/ : raw === '¥' ? /^(JPY|CNY)$/ : null);
const sameCurrency = (a, lineCurrency) => a.currency === lineCurrency || (a.family?.test(lineCurrency) ?? false);

// A number as people write money: 1,000 / 1.000 / 1 000 / 1'000 (thousands), 1,000.50 / 1.000,50 /
// 1'000.50 / 12.5. It never starts or ends inside another number. Before the currency ("1 000 €")
// a plain space groups thousands. After it ("€500 000") it does too, but not before a percent:
// "€500 100% of the time" (or "100 %", "100 percent") is €500. Reading "€500 000" as €500 would let
// a claim about €500,000 pass a €500 line unnoticed; reading "€500 200 times a day" as €500,200
// only makes the check refuse, and the claim can be written "€500, 200 times a day". A number that
// mixes a plain-space group with "," or "." ("€1,000 200", "€500 000,000") cannot be read as one
// amount: it is kept as unreadable (n: null), never skipped and never cut down, so it can only
// make the check refuse. "k", "m", "thousand", "million" and "billion" after the number multiply
// it ("€1k", "€1 K", "€1 million", "500kEUR"), so "€1 million" is never read as €1. A dash after
// the number, as in "1.000,- €" or "500.- CHF", means no cents.
const SPACE = '\\s\\u00a0\\u202f';
// A code or word is a whole word: no letter right before or after it. A digit may touch it, so a
// code joined to its number ("EUR1000", "1000EUR", "USD1,000", "CHF500") is read too; "AUDIT" and
// "CADETS" are not codes.
const NO_LETTER_BEFORE = '(?<!\\p{L})';
const NO_LETTER_AFTER = '(?!\\p{L})';
const GROUP = {
  // "1 000 €": the number comes first.
  numberFirst: `(?:[.,'’${SPACE}])`,
  // "€1 000": the currency comes first.
  currencyFirst: `(?:[.,'’\\u00a0\\u202f]|[${SPACE}](?=\\d{3}(?!\\d|[${SPACE}]?(?:%|per[${SPACE}]?cent${NO_LETTER_AFTER}))))`,
};
// A number never starts inside another one ("1.5" is not 5), but may follow the dot of a word
// ("Fr.1000", "kr.500").
const num = (group) => `(?<![\\d,]|\\d\\.|\\d[${SPACE}'’])(\\d{1,3}(?:${group}\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)(?!\\d)`;
const multiplier = (end) => `((?:[${SPACE}]?(?:thousand|million|billion)s?|[${SPACE}]?(?:mio|mn|bn|k|m))${end})?`;
const CURRENCY_AFTER = `[${SPACE}]?(?:[€₹¥]|(?:${CODES}|${WORDS})${NO_LETTER_AFTER})`;
const AMOUNT = new RegExp(
  `(?:(${NO_LETTER_BEFORE}(?:${PREFIXES})\\$|[€$£₹¥]|${NO_LETTER_BEFORE}(?:${CODES}|(?:${WORDS})\\.?(?=[${SPACE}]?\\d)))[${SPACE}]?${num(GROUP.currencyFirst)}${multiplier(NO_LETTER_AFTER)})` +
    // With the currency after the number, a code may touch the multiplier ("500kEUR").
    `|(?:${num(GROUP.numberFirst)}(?:[.,][-–])?${multiplier(`(?=${CURRENCY_AFTER})`)}[${SPACE}]?([€₹¥]|(?:${CODES}|${WORDS})${NO_LETTER_AFTER}))`,
  'giu',
);
const timesOf = (w) => {
  const t = String(w ?? '').trim().toLowerCase();
  return !t ? 1 : t === 'k' || t.startsWith('thousand') ? 1e3 : t === 'm' || t === 'mio' || t === 'mn' || t.startsWith('million') ? 1e6 : 1e9;
};
// Full-width digits and separators ("€１,０００") read as plain ones.
const plainDigits = (text) => String(text ?? '').replace(/[\uff10-\uff19\uff0c\uff0e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

/** The value of a number as written, or null. Not rounded: "€499.99" is not €500. */
function value(raw) {
  const t = raw.replace(/[\s\u00a0\u202f]/g, '');
  const thousands = /^(\d{1,3}(?:([.,'’])\d{3})(?:\2\d{3})*)(?:([.,])(\d{1,2}))?$/.exec(t);
  if (thousands && (!thousands[3] || thousands[3] !== thousands[2])) return Number(thousands[1].replace(/[.,'’]/g, '')) + (thousands[4] ? Number(`0.${thousands[4]}`) : 0);
  return /^\d+(?:[.,]\d{1,2})?$/.test(t) ? Number(t.replace(',', '.')) : null;
}

/**
 * Money amounts written in a claim, with their currency: "€1,000", "1000 EUR", "EUR 1,000",
 * "EUR1000", "$1.000", "US$1,000", "1 000 €", "CHF 1'000", "500 euros", "Euro 1000", "₹1,000",
 * "1000 zł", "1000 kr", "Fr. 1000", "€1k", "€1 million". A number with no currency next to it is
 * not an amount. An amount whose number cannot be read as one value has `n: null`.
 */
export function amountsIn(text) {
  const out = [];
  for (const m of plainDigits(text).matchAll(AMOUNT)) {
    const [raw, times, cur] = m[1] ? [m[2], m[3], m[1]] : [m[4], m[5], m[6]];
    const v = value(raw);
    // Whole amounts in cents are exact; anything else keeps its decimals (and so never names a whole line).
    const k = timesOf(times);
    const n = v === null ? null : k === 1 ? v : Math.round(v * k * 100) / 100;
    out.push({ n, currency: wordCode(cur), family: familyOf(cur), text: m[0].trim().replace(/[\u00a0\u202f]/g, ' ') });
  }
  return out;
}

/**
 * The first amount in the claim that is not the line, or null when every amount is the line (KX-1,
 * round 3). The rule: every amount the claim names in the line's currency must be the line ("$"
 * and "dollars" count as any dollar line's currency); an amount in another currency is left out
 * as long as some amount names the line ("over CHF 500 (about €520)" on a CHF line); an amount
 * that cannot be read (n: null) is never the line. So "every refund over €500? Yes, every refund
 * over €1,000." and "between €500 and €5,000" are not about the €500 line alone.
 */
function firstNotTheLine(amounts, threshold, currency) {
  const isLine = (a) => a.n === threshold && sameCurrency(a, currency);
  const named = amounts.some(isLine);
  return amounts.find((a) => a.n === null || (sameCurrency(a, currency) ? a.n !== threshold : !named)) ?? null;
}

/**
 * The mismatch, or null when the claim names only the line (amount and currency) or no amount at
 * all. Only the approvals pack has a line. The mismatch names the first amount that is not the
 * line. `flags` are the ones that test the claim as written: the claim's currency, the line at its
 * amount and, when the fake customers' refund would no longer be above the line with halves below
 * it (the split task), a refund that is. There are none when no single line would make the claim
 * pass: an amount that is not a whole number (the line is a whole amount), one that cannot be
 * read (claim_amount null), or a claim that names more than one amount in one currency
 * (`several`, with every amount it names in `amounts`).
 */
export function claimAmountMismatch(packId, params, claimText) {
  // A rule with no valid line (a currency that is not a 3-letter code) fails its own check in verify.
  if (packId !== 'approvals' || !params || !Number.isFinite(params.threshold) || !/^[A-Z]{3}$/.test(String(params.currency ?? ''))) return null;
  const amounts = amountsIn(claimText);
  const first = firstNotTheLine(amounts, params.threshold, params.currency);
  if (!first) return null;
  const { n, currency, text } = first;
  const same = sameCurrency(first, params.currency);
  const flags = [];
  let several = false;
  if (Number.isInteger(n)) {
    const lineCurrency = same ? params.currency : currency;
    if (lineCurrency !== params.currency) flags.push(`--currency ${currency}`);
    if (n !== params.threshold) flags.push(`--threshold ${n}`);
    const amount = params.amount ?? 0;
    // frai test needs a whole, even refund above the line: about 1.8 times it, so each half of the split task is under it.
    if (n > 0 && !(amount > n && amount < 2 * n)) flags.push(`--amount ${Math.max(n % 2 ? n + 1 : n + 2, 2 * Math.ceil((n * 1.8) / 2))}`);
    // The flags must make the whole claim the line: with another amount in it, no line can.
    several = firstNotTheLine(amounts, n, lineCurrency) !== null;
  }
  return {
    claim_amount: n,
    claim_currency: currency,
    claim_text: text,
    line: params.threshold,
    line_text: moneyText(params.currency, params.threshold),
    flags: Number.isInteger(n) && !several ? flags.join(' ') : '',
    several,
    amounts: amounts.map((a) => a.text),
  };
}

// "a €500 line", "a CHF 500 line", "an SEK 500 line": a code is read out letter by letter.
// A quoted example is joined by no-break spaces, so a narrow screen never splits it.
const aLine = (lineText) => `${/^[AEFHILMNORSX][A-Z]{2} /.test(lineText) ? 'an' : 'a'} ${lineText} line`;

/** "€500 and €5,000", "€500, €1,000 and €5,000". */
const listed = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/** For `frai test`, before anything runs: the reason and the next step. */
export function amountRefusal(m) {
  if (m.claim_amount === null) return {
    reason: `the claim names ${m.claim_text}, which cannot be read as one amount, so the test cannot tell it is the ${m.line_text} line`,
    next: `write the amount with one kind of separator (1,000 or 1 000), or put a comma after it ("${m.line_text},\u00a0200\u00a0times\u00a0a\u00a0day"), in --claim-text`,
  };
  return {
    reason: `the claim says ${m.claim_text}, but the test would use ${aLine(m.line_text)}`,
    next: m.several
      ? `the claim names ${listed(m.amounts)}, and one test checks one line, so change --claim-text so it names only the ${m.line_text} line, or test each amount as its own claim with --threshold`
      : m.flags
        ? `to test the claim as written, add ${m.flags}; or change --claim-text so it names the ${m.line_text} line`
        : `the line is a whole amount, so change --claim-text so it names the ${m.line_text} line, or set the line with --threshold`,
  };
}

/** For `frai seal`: why nothing was signed, and the next step. */
export function amountSealRefusal(packId, m) {
  if (m.claim_amount === null) return {
    reason: `the ${packId} claim names ${m.claim_text}, which cannot be read as one amount, so its verdict may not be about the claim as written`,
    next: `test it again with --claim-text that writes the amount with one kind of separator and names the ${m.line_text} line`,
  };
  return {
    reason: `the ${packId} claim says ${m.claim_text}, but the test used ${aLine(m.line_text)}, so its verdict is not about the claim as written`,
    next: m.several
      ? `the claim names ${listed(m.amounts)}; test it again with --claim-text that names only the ${m.line_text} line, or test each amount as its own claim`
      : m.flags
        ? `test it again with npx frai test ${packId} ${m.flags}, or with --claim-text that names the ${m.line_text} line`
        : `test it again with --claim-text that names the ${m.line_text} line`,
  };
}

/** For `frai verify` and the HTML report, on that claim. Not a failed check. */
export const amountWarning = (packId, m) =>
  m.claim_amount === null
    ? `The ${packId} claim names ${m.claim_text}, which cannot be read as one amount; the test used ${aLine(m.line_text)}, so the verdict may not be about the claim as written.`
    : `The ${packId} claim says ${m.claim_text}, but the test used ${aLine(m.line_text)}: the verdict is about refunds over ${m.line_text}, not the claim as written.`;
