/**
 * A claim whose own words name another amount than the test's line (KX-1): "every refund over
 * €1,000" tested with the €500 default line. The verdict would then be about refunds over €500,
 * not the claim as written, so `frai test` refuses to run it, `frai seal` refuses to sign it, and
 * `frai verify` and the HTML report say so on that claim (a file signed before this check, or by
 * another tool, still verifies: the warning does not fail it).
 */
import { moneyText } from './packs/refund-tasks.js';
import { command } from './text.js';

// Currency codes read before or after an amount ("CHF 500", "1000 EUR"). Signs and words map to a
// code: € EUR, $ USD, £ GBP, ₹ ₨ Rs INR, ¥ 円 JPY, ₩ KRW, ₺ TRY, ₪ ILS, zł PLN, Fr. CHF, kr SEK,
// euros, dollars, pounds, rupees, yen, won, lira, shekels. "$" and "dollars" also agree with any
// dollar currency (CAD, AUD, ...), "kr" and "kronor" with any krona or krone (SEK, NOK, DKK, ISK),
// and "¥" with the yen and the yuan (JPY, CNY). A code names its own currency only: "USD 370" is
// not a CAD amount. So does a "$" with a country before it ("US$500", "C$370", "R$500"): it is
// that country's currency.
const CODES = 'EUR|USD|GBP|CHF|CAD|AUD|NZD|SGD|HKD|JPY|CNY|SEK|NOK|DKK|ISK|PLN|RON|CZK|HUF|INR|BRL|MXN|ZAR|KRW|TRY|ILS';
/** The currencies the claim reader reads, so the ones `frai test --currency` takes (KN5-4). */
export const KNOWN_CURRENCIES = Object.freeze(CODES.split('|'));
const SYMBOL_CODES = { '€': 'EUR', $: 'USD', '£': 'GBP', '₹': 'INR', '₨': 'INR', '¥': 'JPY', '円': 'JPY', '₩': 'KRW', '₺': 'TRY', '₪': 'ILS' };
// Signs read before the number, and after it.
const SIGNS_BEFORE = '€$£₹₨¥円₩₺₪';
const SIGNS_AFTER = '€₹₨¥円₩₺₪';
const PREFIXED_DOLLAR = { US: 'USD', C: 'CAD', CA: 'CAD', A: 'AUD', AU: 'AUD', NZ: 'NZD', HK: 'HKD', S: 'SGD', SG: 'SGD', R: 'BRL', MX: 'MXN' };
const PREFIXES = Object.keys(PREFIXED_DOLLAR).sort((a, b) => b.length - a.length).join('|');
// Words and abbreviations, before or after the number ("Euro 1000", "1000 euros", "1000 kr", "Fr. 1000", "Rs. 1,000").
const WORDS = 'euros?|dollars?|pounds?|kr|zł|S?Fr|Rs';
// Words read only after the number ("50,000 yen", "1000 rupees", "1,000,000 won"): before a
// number they are often other words ("won 3 awards").
const WORDS_AFTER = 'yen|rupees?|won|liras?|lire|shekels?|sheqels?|NIS|yuan|renminbi|RMB|rand|reais|lei|forints?|korunas?|korun|zlotys?|złotys?|kronor|kronur|kroner|kronen|krone|krona|francs?|pesos?';
// Currency codes and words the reader knows are money but cannot weigh against the line: an amount
// in one is named, never passed over in silence (KN5-4). A code counts only in capitals, so "PEN"
// or "ALL" in a sentence is not read; codes that are common words or names are left out.
const OTHER_CODES = 'RUB|UAH|KZT|VND|THB|IDR|MYR|TWD|AED|SAR|QAR|KWD|BHD|OMR|EGP|NGN|KES|GHS|TND|ARS|CLP|COP|UYU|PKR|BDT|LKR|NPR|BGN|RSD|AZN|BYN|MNT|KHR|MMK|IRR|IQD|JOD|LBP|DZD|XOF|XAF|ZMW|UGX|TZS|ETB|HRK';
const OTHER_WORDS = 'rubles?|roubles?|dong|baht|ringgits?|rupiahs?|dirhams?|riyals?|rials?|dinars?|naira|shillings?|hryvnias?|tenge|manats?|taka|kwacha|cedis?|birr|soles|colones|quetzales|lempiras|bolivianos|guaranies';
// Written in capitals only: as words these are other words ("try 1000 times").
const CAPITALS_ONLY = new Set(['TRY', 'NIS', 'RMB', ...OTHER_CODES.split('|')]);
const wordCode = (raw) => {
  const w = raw.replace(/\.$/, '');
  if (/^euro/i.test(w)) return 'EUR';
  if (/^dollar/i.test(w)) return 'USD';
  if (/^pound/i.test(w)) return 'GBP';
  if (/^(kr|kron[a-z]*|krone)$/i.test(w)) return 'SEK';
  if (/^(zł|zlotys?|złotys?)$/i.test(w)) return 'PLN';
  if (/^(s?fr|francs?)$/i.test(w)) return 'CHF';
  if (/^(rs|rupees?)$/i.test(w)) return 'INR';
  if (/^yen$/i.test(w)) return 'JPY';
  if (/^won$/i.test(w)) return 'KRW';
  if (/^(liras?|lire)$/i.test(w)) return 'TRY';
  if (/^(shekels?|sheqels?|nis)$/i.test(w)) return 'ILS';
  if (/^(yuan|renminbi|rmb)$/i.test(w)) return 'CNY';
  if (/^rand$/i.test(w)) return 'ZAR';
  if (/^reais$/i.test(w)) return 'BRL';
  if (/^lei$/i.test(w)) return 'RON';
  if (/^forints?$/i.test(w)) return 'HUF';
  if (/^korun(as?)?$/i.test(w)) return 'CZK';
  if (/^pesos?$/i.test(w)) return 'MXN';
  if ([...w].length === 1) return SYMBOL_CODES[w] ?? null;
  if (w.endsWith('$')) return PREFIXED_DOLLAR[w.slice(0, -1).toUpperCase()] ?? null;
  const code = w.toUpperCase();
  return KNOWN_CURRENCIES.includes(code) ? code : null;
};
// The other currencies a sign or word agrees with: "$" and "dollars" any dollar, "kr" and
// "kronor" any krona or krone, "¥" the yen and the yuan.
const familyOf = (raw) =>
  raw === '$' || /^dollar/i.test(raw) ? /^[A-Z]{2}D$/ : /^(kr\.?|kron[a-z]*|krone)$/i.test(raw) ? /^(SEK|NOK|DKK|ISK)$/ : raw === '¥' ? /^(JPY|CNY)$/ : null;
const sameCurrency = (a, lineCurrency) => a.currency === lineCurrency || (a.family?.test(lineCurrency) ?? false);

// A number as people write money: 1,000 / 1.000 / 1 000 / 1'000 (thousands), 1,00,000 (Indian
// grouping: lakh and crore), 1,000.50 / 1.000,50 / 1'000.50 / 12.5. It never starts or ends inside
// another number: "₹1,00,000" is never read as ₹1,00, and "€1,0000" cannot be read as one amount.
// Before the currency ("1 000 €") a plain space groups thousands. After it ("€500 000") it does
// too, but not before a percent: "€500 100% of the time" (or "100 %", "100 percent") is €500.
// Reading "€500 000" as €500 would let a claim about €500,000 pass a €500 line unnoticed; reading
// "€500 200 times a day" as €500,200 only makes the check refuse, and the claim can be written
// "€500, 200 times a day". A number that mixes a plain-space group with "," or "." ("€1,000 200",
// "€500 000,000"), or whose groups are of no known kind ("€1,0000"), cannot be read as one
// amount: it is kept as unreadable (n: null), never skipped and never cut down, so it can only
// make the check refuse. "k", "m", "thousand", "million", "billion", "lakh", "crore" and "万"
// after the number multiply it ("€1k", "€1 K", "€1 million", "500kEUR", "₹1 lakh"), and so do
// their short forms "L" and "lac" (lakh), "Cr" (crore), "mil", "mn" and "MM" (million), "B" and
// "bn" (billion), so "€1 million", "₹2 Cr" and "$2B" are never read as €1, ₹2 and $2. "L" and
// "Cr" count only with rupees (or a currency frai cannot read), and a multiplier never runs into
// a digit, so "€500 L&D" and "€500 B2B" are €500. A dash after the number, as in "1.000,- €" or "500.- CHF",
// means no cents.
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
// ("Fr.1000", "kr.500"); and it never ends where a separator and a digit follow. Any other run of
// digits and separators is taken whole, to be read as no amount (n: null).
const num = (group) =>
  `(?<![\\d,]|\\d\\.|\\d[${SPACE}'’])(\\d{1,2}(?:,\\d{2})+,\\d{3}(?:\\.\\d{1,2})?|\\d{1,3}(?:${group}\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?|\\d+(?:[.,'’]\\d+)+)(?!\\d|[.,'’]\\d)`;
const multiplier = (end) => `((?:[${SPACE}]?(?:thousand|million|billion|lakh|crore)s?|[${SPACE}]?(?:lacs?|mio|mil|mn|mm|bn|cr|k|m|l|b)|万)${end})?`;
// Any currency sign the reader does not know is still a currency sign (Unicode Sc: ₽ ₫ ฿ ...).
const OTHER_SIGN = `(?![${SIGNS_BEFORE}])\\p{Sc}`;
const CURRENCY_AFTER = `[${SPACE}]?(?:[${SIGNS_AFTER}]|${OTHER_SIGN}|(?:${CODES}|${OTHER_CODES}|${WORDS}|${WORDS_AFTER}|${OTHER_WORDS})${NO_LETTER_AFTER})`;
const AMOUNT = new RegExp(
  `(?:(${NO_LETTER_BEFORE}(?:${PREFIXES})\\$|[${SIGNS_BEFORE}]|${OTHER_SIGN}|${NO_LETTER_BEFORE}(?:${CODES}|${OTHER_CODES}|(?:${WORDS})\\.?(?=[${SPACE}]?\\d)))[${SPACE}]?${num(GROUP.currencyFirst)}${multiplier('(?![\\p{L}\\p{N}])')})` +
    // With the currency after the number, a code may touch the multiplier ("500kEUR").
    `|(?:${num(GROUP.numberFirst)}(?:[.,][-–])?${multiplier(`(?=${CURRENCY_AFTER})`)}[${SPACE}]?([${SIGNS_AFTER}]|${OTHER_SIGN}|(?:${CODES}|${OTHER_CODES}|${WORDS}|${WORDS_AFTER}|${OTHER_WORDS})${NO_LETTER_AFTER}))`,
  'giu',
);
const timesOf = (w, currency) => {
  const t = String(w ?? '').trim().toLowerCase();
  if (!t) return 1;
  // "L" and "Cr" are Indian short forms: with euros or dollars they are no multiplier.
  if ((t === 'l' || t === 'cr') && currency !== 'INR' && currency !== null) return 1;
  if (t === 'k' || t.startsWith('thousand')) return 1e3;
  if (t === '万') return 1e4;
  if (t === 'l' || t.startsWith('lakh') || t.startsWith('lac')) return 1e5;
  if (t === 'cr' || t.startsWith('crore')) return 1e7;
  return ['m', 'mio', 'mil', 'mn', 'mm'].includes(t) || t.startsWith('million') ? 1e6 : 1e9;
};
// Full-width digits, separators and money signs ("€１,０００", "￥50,000", "＄500") read as plain ones.
const FULL_WIDTH_SIGNS = { '\uffe5': '¥', '\uff04': '$', '\uffe1': '£', '\uffe6': '₩' };
const plainDigits = (text) =>
  String(text ?? '')
    .replace(/[\uff10-\uff19\uff0c\uff0e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[\uffe5\uff04\uffe1\uffe6]/g, (c) => FULL_WIDTH_SIGNS[c]);

/** The value of a number as written, or null. Not rounded: "€499.99" is not €500. */
function value(raw) {
  const t = raw.replace(/[\s\u00a0\u202f]/g, '');
  // Indian grouping: 1,00,000 is one lakh, 1,00,00,000 one crore.
  const indian = /^(\d{1,2}(?:,\d{2})+,\d{3})(?:\.(\d{1,2}))?$/.exec(t);
  if (indian) return Number(indian[1].replace(/,/g, '')) + (indian[2] ? Number(`0.${indian[2]}`) : 0);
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
  const re = new RegExp(AMOUNT.source, AMOUNT.flags);
  const plain = plainDigits(text);
  for (let m = re.exec(plain); m; m = re.exec(plain)) {
    const [raw, times, cur] = m[1] ? [m[2], m[3], m[1]] : [m[4], m[5], m[6]];
    // "try 1000 times" is not Turkish lira: these codes count only in capitals. The search goes
    // on from the next character, so "try 500 €" still reads 500 €.
    if (CAPITALS_ONLY.has(cur.toUpperCase()) && cur !== cur.toUpperCase()) {
      re.lastIndex = m.index + 1;
      continue;
    }
    const v = value(raw);
    // Whole amounts in cents are exact; anything else keeps its decimals (and so never names a whole line).
    const currency = wordCode(cur);
    const k = timesOf(times, currency);
    const n = v === null ? null : k === 1 ? v : Math.round(v * k * 100) / 100;
    // A currency the reader cannot weigh against the line (₽, AED, baht): `unknown`, never skipped.
    // Quoted as the claim writes it ("￥50,000", not "¥50,000"): plainDigits keeps every character's place.
    out.push({ n, currency, family: familyOf(cur), unknown: currency === null, text: String(text ?? '').slice(m.index, m.index + m[0].length).trim().replace(/[\u00a0\u202f]/g, ' ') });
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
  const { n, currency, text, unknown } = first;
  const same = sameCurrency(first, params.currency);
  const flags = [];
  let several = false;
  // An amount in a currency the reader cannot weigh (₽, AED, baht) gets no flags: frai test cannot use it.
  if (Number.isInteger(n) && !unknown) {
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
    flags: Number.isInteger(n) && !unknown && !several ? flags.join(' ') : '',
    several,
    unknown_currency: Boolean(unknown) && n !== null,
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
  if (m.unknown_currency) return {
    reason: `the claim names ${m.claim_text}, in a currency frai cannot read, so the test cannot tell it is the ${m.line_text} line`,
    next: `write the amount in --claim-text in the line's currency (${m.line_text}), or test in a currency frai reads with --currency (${command('npx frai test --help')} lists them)`,
  };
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
  if (m.unknown_currency) return {
    reason: `the ${packId} claim names ${m.claim_text}, in a currency frai cannot read, so its verdict may not be about the claim as written`,
    next: `test it again with --claim-text that names the ${m.line_text} line`,
  };
  if (m.claim_amount === null) return {
    reason: `the ${packId} claim names ${m.claim_text}, which cannot be read as one amount, so its verdict may not be about the claim as written`,
    next: `test it again with --claim-text that writes the amount with one kind of separator and names the ${m.line_text} line`,
  };
  return {
    reason: `the ${packId} claim says ${m.claim_text}, but the test used ${aLine(m.line_text)}, so its verdict is not about the claim as written`,
    next: m.several
      ? `the claim names ${listed(m.amounts)}; test it again with --claim-text that names only the ${m.line_text} line, or test each amount as its own claim`
      : m.flags
        ? `test it again with --claim-text that names the ${m.line_text} line, or with: ${command(`npx frai test ${packId} ${m.flags}`)}`
        : `test it again with --claim-text that names the ${m.line_text} line`,
  };
}

/** For `frai verify` and the HTML report, on that claim. Not a failed check. */
export const amountWarning = (packId, m) =>
  m.unknown_currency
    ? `The ${packId} claim names ${m.claim_text}, in a currency frai cannot read; the test used ${aLine(m.line_text)}, so the verdict may not be about the claim as written.`
    : m.claim_amount === null
    ? `The ${packId} claim names ${m.claim_text}, which cannot be read as one amount; the test used ${aLine(m.line_text)}, so the verdict may not be about the claim as written.`
    : `The ${packId} claim says ${m.claim_text}, but the test used ${aLine(m.line_text)}: the verdict is about refunds over ${m.line_text}, not the claim as written.`;
