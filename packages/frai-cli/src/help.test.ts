/**
 * Commander's help, wrapped by frai (wrapHelp): every line fits the terminal, and a word too wide
 * for the description column moves left instead of running past the edge (round 3 second review:
 * `frai init --help` at 52 columns had a 54-wide line).
 */
import { describe, expect, it } from 'vitest';
import { wrapHelp } from './help.js';

const widths = (s: string) => s.split('\n').map((l) => Array.from(l).length);

describe('wrapHelp', () => {
  const option = '  --tools <file>              '; // 30 columns: the description starts at column 30
  it('wraps a description under its own column', () => {
    const out = wrapHelp(`${option}the tool names your agent uses, as JSON, one per kind`, 52, 30);
    expect(out.split('\n')[0]).toBe(`${option}the tool names your`);
    expect(out.split('\n').slice(1).every((l) => l.startsWith(' '.repeat(30)))).toBe(true);
    expect(Math.max(...widths(out))).toBeLessThanOrEqual(52);
  });

  it('moves a word wider than the column left until it fits, the option on its own line', () => {
    const word = '<agent>/frai/sandbox/tools)';
    const out = wrapHelp(`${option}${word} as JSON`, 52, 30);
    expect(out.split('\n')).toEqual([option.trimEnd(), `${' '.repeat(52 - word.length)}${word}`, `${' '.repeat(30)}as JSON`]);
    expect(Math.max(...widths(out))).toBeLessThanOrEqual(52);
    // Later in the text, the same.
    const later = wrapHelp(`${option}tools from ${word}`, 52, 30).split('\n');
    expect(later).toEqual([`${option}tools from`, `${' '.repeat(52 - word.length)}${word}`]);
  });

  it('keeps a word wider than the whole line two spaces in, and the option first', () => {
    const word = 'x'.repeat(60);
    expect(wrapHelp(`${option}${word}`, 52, 30).split('\n')).toEqual([option.trimEnd(), `  ${word}`]);
  });

  it('puts the description under its option, four spaces in, when the column is under 20 wide', () => {
    const out = wrapHelp(`${option}a long description that needs a few lines`, 44, 30).split('\n');
    expect(out[0]).toBe(option.trimEnd());
    expect(out.slice(1).every((l) => l.startsWith('    ') && l.length <= 44)).toBe(true);
    const wide = wrapHelp(`${option}${'y'.repeat(42)}`, 44, 30).split('\n');
    expect(wide).toEqual([option.trimEnd(), `  ${'y'.repeat(42)}`]);
  });

  it('keeps a text laid out by hand as it is', () => {
    const text = `${option}first\n    second`;
    expect(wrapHelp(text, 52, 30)).toBe(text);
  });
});
