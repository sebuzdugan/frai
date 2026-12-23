import { describe, expect, it } from 'vitest';
import { helpText, screenWidth } from './help.js';

describe('frai-gate --help', () => {
  it.each([40, 52, 60, 80, 100])('fits %i columns, breaking only at spaces', (width) => {
    const lines = helpText(width).split('\n');
    expect(lines.filter((l) => l.length > width)).toEqual([]);
    // Every word of the help is still there, in order.
    const words = (s: string) => s.split(/\s+/).filter(Boolean);
    expect(words(lines.join(' '))).toEqual(words(helpText(1000)));
  });

  it('keeps commands and descriptions in two columns when there is room', () => {
    expect(helpText(100).split('\n')).toContain("  frai-gate check <spec.md> [options]    Validate the spec's Responsible AI Gate");
  });

  it('puts a description under its command when the column would be too narrow', () => {
    const lines = helpText(52).split('\n');
    const at = lines.indexOf('  frai-gate check <spec.md> [options]');
    expect(at).toBeGreaterThan(0);
    expect(lines[at + 1]).toBe("      Validate the spec's Responsible AI Gate");
  });

  it('lays out at the terminal width, at most 100 and at least 40; 100 in a pipe', () => {
    expect(screenWidth({ columns: 160 })).toBe(100);
    expect(screenWidth({ columns: 72 })).toBe(72);
    expect(screenWidth({ columns: 20 })).toBe(40);
    expect(screenWidth({})).toBe(100);
  });
});
