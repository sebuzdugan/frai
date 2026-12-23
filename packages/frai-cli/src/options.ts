/**
 * Number options and commander's own errors, in plain words (KN4-1). A bad value gives one line
 * that names the option and what it takes, exit 2: never a log line, a stack or JSON.
 */
import { InvalidArgumentError } from 'commander';
import * as ClaimModule from 'frai-claim';
import { screenWidth } from './help.js';

// frai-claim is plain JavaScript; its shapes are documented in its FORMAT.md.
const Claim: any = ClaimModule;

/** Text from outside written out visibly: no escape codes, no hidden line breaks. */
export const printable = (value: string): string => Claim.printable(value);

/** What a range reads as: " from 1 to 10000", " (0 or more)", " above 0". */
const range = (min: number, max?: number) => (max !== undefined ? ` from ${min} to ${max}` : min === 0 ? ' (0 or more)' : ` above ${min - 1}`);

// The message of the last number option refused, which commander prints after its own words.
let refused: string | null = null;

/**
 * A parser for an option that takes a whole number, from `min` (to `max`). "abc", "2.5", "", "1e3"
 * and "0x10" are refused with "--runs must be a whole number from 1 to 10000, not "abc"".
 */
export function whole(flag: string, min: number, max?: number) {
  return (value: string): number => {
    const n = /^\d+$/.test(value) ? Number(value) : Number.NaN;
    if (Number.isSafeInteger(n) && n >= min && (max === undefined || n <= max)) return n;
    refused = `${flag} must be a whole number${range(min, max)}, not "${Claim.printable(value)}"`;
    const e = new InvalidArgumentError(refused);
    e.exitCode = 2;
    throw e;
  };
}

/**
 * A parser for --currency: a code the claim reader reads (KN5-4), in any case, given back in
 * capitals ("eur" is EUR). Anything else is refused like a bad number: one line that names the
 * option and lists the codes, exit 2 (KN5-7).
 */
export function currencyCode(flag: string) {
  return (value: string): string => {
    const code = String(value).trim().toUpperCase();
    if ((Claim.KNOWN_CURRENCIES as string[]).includes(code)) return code;
    refused = `${flag} must be one of ${Claim.KNOWN_CURRENCIES.join(', ')} (any case), not "${Claim.printable(value)}"`;
    const e = new InvalidArgumentError(refused);
    e.exitCode = 2;
    throw e;
  };
}

/**
 * Commander's errors on stderr, wrapped to its width. An invalid option value prints only the
 * option's own message, after "frai: "; other errors ("unknown option") keep commander's words.
 * The message is found as written, so a value that holds commander's words cannot cut it short.
 */
export function writeCommanderError(str: string, write: (s: string) => void) {
  const text = str.replace(/\n+$/, '');
  // Commander's own messages (allowed choices) never hold the value, so the last " is invalid. " is theirs.
  const at = text.lastIndexOf(' is invalid. ');
  const own = !text.startsWith("error: option '") ? null : refused !== null && text.endsWith(` is invalid. ${refused}`) ? refused : at >= 0 ? text.slice(at + ' is invalid. '.length) : null;
  const lines = own === null ? Claim.report.messageLines('', text, screenWidth(process.stderr)) : Claim.report.messageLines('frai: ', own, screenWidth(process.stderr));
  write(`${lines.join('\n')}\n`);
}
