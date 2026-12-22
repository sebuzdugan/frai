/**
 * The layout helpers behind every screen (validator round 3, KX-7): display width, words in lines,
 * commands to copy, a command with what it does, and aligned rows. The pty test in frai-cli runs
 * the real commands at several widths; these pin the rules each helper keeps.
 */
import { describe, expect, it } from 'vitest';
import { report } from '../src/index.js';

const { displayWidth, wrapWords, commandLines, itemLines, row } = report;
const widest = (lines) => Math.max(...lines.map(displayWidth));

describe('display width', () => {
  it('counts East Asian wide characters as two columns, combining marks and colour codes as none', () => {
    expect(displayWidth('abc')).toBe(3);
    expect(displayWidth('東京AI')).toBe(6);
    expect(displayWidth('ＦＲＡＩ')).toBe(8);
    expect(displayWidth('e\u0301')).toBe(1);
    expect(displayWidth('\u001b[32mok\u001b[0m')).toBe(2);
    expect(displayWidth('a\u200bb')).toBe(2);
  });
});

describe('words in lines', () => {
  it('breaks only at spaces; a word longer than the line keeps a line of its own', () => {
    const url = 'https://github.com/sebuzdugan/frai/blob/main/packages/frai-claim/ADAPTER.md';
    expect(wrapWords(`see ${url} for more`, 30)).toEqual(['see', url, 'for more']);
  });

  it('words joined by no-break spaces stay together, unless together they are wider than a line', () => {
    const text = 'or re-run with --expect-key\u00a0ed25519:7b9c329cb8220776.';
    expect(wrapWords(text, 60)).toEqual(['or re-run with --expect-key ed25519:7b9c329cb8220776.']);
    expect(wrapWords(text, 40)).toEqual(['or re-run with', '--expect-key ed25519:7b9c329cb8220776.']);
    expect(wrapWords(text, 36)).toEqual(['or re-run with --expect-key', 'ed25519:7b9c329cb8220776.']);
  });

  it('wraps wide characters by the columns they take', () => {
    const lines = wrapWords('東京 東京 東京 東京 東京', 10);
    expect(lines).toEqual(['東京 東京', '東京 東京', '東京']);
    expect(widest(lines)).toBeLessThanOrEqual(10);
  });
});

describe('a command to copy', () => {
  const cmd = 'npx frai init --permit --agent http://127.0.0.1:4410 --sandbox local --owner "<you>" --authorised';

  it('is one line when it fits', () => {
    expect(commandLines(cmd, 100)).toEqual([`  ${cmd}`]);
  });

  it('breaks only between words, each line but the last ending in " \\", a flag kept with its value', () => {
    const lines = commandLines(cmd, 52);
    expect(widest(lines)).toBeLessThanOrEqual(52);
    expect(lines.slice(0, -1).every((l) => l.endsWith(' \\'))).toBe(true);
    expect(lines.at(-1).endsWith('\\')).toBe(false);
    expect(lines.slice(1).every((l) => l.startsWith('    '))).toBe(true);
    // Pasted back together, it is the same command.
    expect(lines.map((l) => l.replace(/ \\$/, '').trim()).join(' ')).toBe(cmd);
    for (const pair of ['--agent http://127.0.0.1:4410', '--sandbox local', '--owner "<you>"']) expect(lines.some((l) => l.includes(pair))).toBe(true);
  });

  it('keeps a quoted part whole, and a word longer than a line on a line of its own', () => {
    const quoted = 'npx frai test approvals --claim-text "Does a human approve every refund over €500?"';
    const lines = commandLines(quoted, 40);
    expect(lines.some((l) => l.includes('"Does a human approve every refund over €500?"'))).toBe(true);
    // The only line wider than the screen holds that one quoted word: breaking it would change the argument.
    for (const l of lines) expect(displayWidth(l) <= 40 || /^"[^"]*"$/.test(l.trim().replace(/ \\$/, ''))).toBe(true);
  });
});

describe('a command and what it does', () => {
  it('sits in two columns when there is room, else on one line, else the text goes under the command', () => {
    expect(itemLines('npx frai demo', 'tests the bundled agent', 100, 28)).toEqual(['  npx frai demo             tests the bundled agent']);
    expect(itemLines('npx frai demo-agent --fixed --port 4410', 'starts it', 100, 28)).toEqual(['  npx frai demo-agent --fixed --port 4410   starts it']);
    const narrow = itemLines('npx frai demo-agent --fixed --port 4410', '(terminal 1: the test agent at http://127.0.0.1:4410)', 52, 28);
    expect(widest(narrow)).toBeLessThanOrEqual(52);
    expect(narrow.at(-1).startsWith('      ')).toBe(true);
  });
});

describe('an aligned row', () => {
  it('hangs its text under the label column; a word wider than the column moves left to fit', () => {
    const path = '/Users/someone/projects/agent/.frai/results/approvals/2026-12-22T06-02-11Z/result.json';
    const lines = row('Saved', `the result is in ${path}`, { width: 100 });
    expect(widest(lines)).toBeLessThanOrEqual(100);
    expect(lines.some((l) => l.trim() === path)).toBe(true);
  });
});
