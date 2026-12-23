/**
 * The help text, laid out to the terminal: at most 100 columns (and 100 in a pipe), at least 40.
 * Lines break only at spaces. When the description column would be under 30 wide, each
 * description goes under its command, four spaces in.
 */

/** A command (or option) and what it does, or a paragraph of plain text. */
type Part = { cmd: string; what: string } | { p: string } | '';

const PARTS: Part[] = [
  { p: 'frai-gate - the FRAI Gate: a Responsible AI Gate for specs' },
  '',
  { p: 'Usage:' },
  { cmd: '  frai-gate init [--out <file>] [--ci]', what: 'Drop the RAI spec template into the repo (default: FRAI-SPEC.md); --ci also writes .github/workflows/rai-gate.yml so the gate runs on every PR' },
  { cmd: '  frai-gate check <spec.md> [options]', what: "Validate the spec's Responsible AI Gate" },
  { cmd: '      --smart', what: 'Add an AI quality review of the gate answers (Claude Agent SDK)' },
  { cmd: '      --json', what: 'Machine-readable output' },
  { cmd: '  frai-gate draft [--out <file>] [--print]', what: 'Scan this repo with a read-only agent and draft a filled-in gate section grounded in the code (default out: rai-gate-draft.md)' },
  '',
  { p: 'Exit codes: 0 = PASS/WARN, 1 = BLOCK, 2 = usage/error.' },
  { p: 'The smart commands (draft, check --smart) use the Claude Agent SDK and need Claude Code authentication or ANTHROPIC_API_KEY. The code they read is sent to Anthropic under that account. Model override: FRAI_GATE_MODEL (default claude-opus-5).' },
];

/** The column the descriptions start at. */
const COL = 41;

/** The width to lay out at: the terminal's columns, at most 100 and at least 40; 100 in a pipe. */
export const screenWidth = (stream: { columns?: number } = process.stdout) => Math.max(40, Math.min(stream.columns || 100, 100));

/** Words in lines up to `width` wide. A word longer than a line keeps a line of its own. */
export function wrapWords(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const w of text.split(' ')) {
    if (line && line.length + 1 + w.length > width) {
      lines.push(line);
      line = w;
    } else line = line ? `${line} ${w}` : w;
  }
  lines.push(line);
  return lines;
}

export function helpText(width = 100): string {
  const out: string[] = [];
  for (const part of PARTS) {
    if (part === '') out.push('');
    else if ('p' in part) out.push(...wrapWords(part.p, width));
    else {
      const indent = part.cmd.length - part.cmd.trimStart().length;
      // A command wider than the screen breaks at its spaces, later lines four spaces in.
      const cmd = wrapWords(part.cmd.trimStart(), width - indent).flatMap((l, i) => (i === 0 ? [l] : wrapWords(l, width - indent - 4))).map((l, i) => `${' '.repeat(indent + (i ? 4 : 0))}${l}`);
      if (width - COL >= 30 && cmd.length === 1 && part.cmd.length + 2 <= COL) {
        out.push(...wrapWords(part.what, width - COL).map((l, i) => `${i === 0 ? part.cmd.padEnd(COL) : ' '.repeat(COL)}${l}`));
      } else if (width - COL >= 30) {
        out.push(...cmd, ...wrapWords(part.what, width - COL).map((l) => `${' '.repeat(COL)}${l}`));
      } else {
        out.push(...cmd, ...wrapWords(part.what, width - indent - 4).map((l) => `${' '.repeat(indent + 4)}${l}`));
      }
    }
  }
  return out.join('\n');
}
