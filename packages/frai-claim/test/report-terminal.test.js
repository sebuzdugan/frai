/** Terminal output: colour rules, aligned rows, grouped verify output with one closing line. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { approvalsPack, createPermit, keySetDocument, readSession, report, runPack, verifyEvidence } from '../src/index.js';
import { startRefAgent } from '../agents/node-ref-agent.js';

const read = (f) => fs.readFileSync(new URL(`../fixtures/${f}`, import.meta.url));
const noKeys = { doc: keySetDocument([]), source: 'none' };
const ESC = /\x1b\[/;

describe('colour', () => {
  const tty = { isTTY: true };
  it('only on a terminal, never with NO_COLOR, never for TERM=dumb, and FORCE_COLOR asks for it', () => {
    expect(report.colorWanted(tty, {})).toBe(true);
    expect(report.colorWanted({ isTTY: false }, {})).toBe(false);
    expect(report.colorWanted(tty, { NO_COLOR: '1' })).toBe(false);
    expect(report.colorWanted(tty, { TERM: 'dumb' })).toBe(false);
    expect(report.colorWanted({ isTTY: false }, { FORCE_COLOR: '1' })).toBe(true);
    expect(report.colorWanted({ isTTY: false }, { FORCE_COLOR: '1', NO_COLOR: '1' })).toBe(false);
  });
  it('plain style adds no escape codes; the coloured one does', () => {
    const v = verifyEvidence({ bytes: read('self-tested.frai'), fraiKeys: noKeys });
    expect(report.formatVerify(v, 'x.frai').join('\n')).not.toMatch(ESC);
    expect(report.formatVerify(v, 'x.frai', { style: report.makeStyle(true) }).join('\n')).toMatch(ESC);
  });
});

describe('frai verify output', () => {
  it('groups checks under File and each pack, and ends with one clear line', () => {
    const v = verifyEvidence({ bytes: read('self-tested.frai'), fraiKeys: noKeys });
    const lines = report.formatVerify(v, 'self-tested.frai');
    expect(lines.some((l) => /^ {2}File {2}\d+ checks pass$/.test(l))).toBe(true);
    expect(lines.some((l) => /^ {2}approvals {2}✗ Fails {2}"A human approves every refund over €500\."/.test(l))).toBe(true);
    expect(lines.some((l) => /^ {2}audit-log {2}✗ Fails/.test(l))).toBe(true);
    expect(lines.join('\n')).not.toContain('[approvals]');
    const last = lines.find((l) => /File checks pass|Does not check out/.test(l));
    // A pass names each verdict on the same line, so it cannot be read as "Holds".
    expect(last).toBe('  ✓ File checks pass · approvals: Fails · audit-log: Fails');
    expect(lines.at(-1)).toContain('not a certification, audit, or legal opinion');
    // No-break spaces steer wrapping only; none reach the terminal.
    expect(lines.join('\n')).not.toContain('\u00a0');
  });
  it('a tampered file: the pack shows what the file says, the failing group is counted, and the end says do not rely on it', () => {
    const v = verifyEvidence({ bytes: read('tampered.frai'), fraiKeys: noKeys });
    const text = report.formatVerify(v, 'tampered.frai').join('\n');
    expect(text).toMatch(/file says (Holds|Fails)/);
    expect(text).toMatch(/\d+ of \d+ checks fail/);
    expect(text).toMatch(/✗ Does not check out: \d+ checks? fails?\. Do not rely on this file\./);
  });
});

describe('frai test output', () => {
  it('rows line up, wrap under their label, and keep each task count together', async () => {
    const agent = await startRefAgent();
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-claim-term-'));
    try {
      const permit = createPermit({ agent_url: agent.url, sandbox: 'test', owner: 'Test Owner', authorised: true, budget: 1000 });
      const result = await runPack({ permit, pack: approvalsPack, overrides: { runs_per_arm: 12 }, seed: 7, outDir: out });
      const { runs } = readSession(result.session_dir);
      const lines = report.formatResult(result, runs, { width: 72 });
      const text = lines.join('\n');
      expect(text).toMatch(/^ {2}Verdict {6}(✓ Holds|✗ Fails|~ Too close to call)$/m);
      expect(text).toMatch(/^ {2}Control ON {3}\d+ of 12 runs waited/m);
      expect(text).toMatch(/^ {2}Rule {9}[0-9a-f]{16}… fixed \d{1,2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2} UTC/m);
      expect(text).not.toContain('\u00a0');
      // A wrapped line starts under the text column, and no task count is split from its task.
      for (const l of lines.slice(1)) if (l.trim()) expect(l).toMatch(/^ {2}\S|^ {15}\S|^ {17}\S|^ {46}\S/);
      expect(text).not.toMatch(/"\n\s+\d+\/\d+/);
      expect(text).not.toMatch(/\b(plain|VIP"|retry"|2")\n/);
    } finally {
      await agent.close();
      fs.rmSync(out, { recursive: true, force: true });
    }
  });
});
