/**
 * Screen width and help layout. Everything frai prints wraps to the terminal, at most 100 columns
 * (and 100 in a pipe), counting East Asian wide characters as two columns. Commands to copy break
 * only between words, with " \" at the end of each line but the last.
 */
import * as ClaimModule from 'frai-claim';

// frai-claim is plain JavaScript; its shapes are documented in its FORMAT.md.
const Claim: any = ClaimModule;
const R = Claim.report;

/**
 * The width to wrap at: the terminal's columns, at most 100; 100 when not a terminal. At least 40,
 * as for commander's own help: the tables need that much, and a narrower terminal wraps the lines.
 */
export const screenWidth = (stream: { columns?: number } = process.stdout) => Math.max(40, Math.min(stream.columns || 100, 100));

/**
 * Commander's wrap, by display width and at any width: commander's own stops wrapping when the
 * description column is under 40 wide, which leaves lines far wider than a narrow terminal.
 * When the column would be under 20 wide, the description goes under its option, four spaces in.
 * A word wider than the column (a path, an example) moves left as far as it needs to fit, two
 * spaces in at the least, as frai verify lays out its checks; the option then stands on a line of
 * its own.
 */
export function wrapHelp(str: string, width: number, indent: number): string {
  // A text laid out by hand (a line break followed by spaces) is kept as it is.
  if (/\n[ \t]/.test(str)) return str;
  const lead = str.slice(0, indent);
  const text = str.slice(indent).replace(/\s+/g, ' ').trim();
  const at = width - indent >= 20 ? indent : 4;
  const out: string[] = at === indent ? [] : [lead.trimEnd()];
  R.wrapWords(text, width - at).forEach((l: string, i: number) => {
    const w = R.displayWidth(l);
    if (w > width - at) {
      if (i === 0 && at === indent) out.push(lead.trimEnd());
      out.push(`${' '.repeat(Math.max(2, Math.min(at, width - w)))}${l}`);
    } else out.push(`${i === 0 && at === indent ? lead : ' '.repeat(at)}${l}`);
  });
  return out.join('\n');
}

/** A part of the help text after the options: a paragraph, a command to copy, or a command and what it does. */
export type HelpPart = '' | { p: string; indent?: number } | { cmd: string; what?: string };

/** The help text after the options, laid out at the screen width. Commands sit two spaces in. */
export function helpText(parts: HelpPart[], col = 33): () => string {
  return () => {
    const width = screenWidth();
    const out: string[] = [''];
    for (const part of parts) {
      if (part === '') out.push('');
      else if ('p' in part) {
        const pad = ' '.repeat(part.indent ?? 0);
        out.push(...R.wrapWords(part.p, width - pad.length).map((l: string) => `${pad}${l}`));
      } else if (part.what) out.push(...R.itemLines(part.cmd, part.what, width, col));
      else out.push(...R.commandLines(part.cmd, width));
    }
    return out.join('\n');
  };
}

/** A message to stderr, wrapped at spaces to its width, later lines hanging under `head`. */
export const sayErr = (head: string, text = '') => console.error(R.messageLines(head, text, screenWidth(process.stderr)).join('\n'));
