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

      // One mark for each run, in the order they ran, in tens: the picture says what the counts say.
      const marksOf = (ls) => ls.filter((l) => /^ {15}[■✗·? ]+$/.test(l)).map((l) => l.slice(15));
      const drawn = (arm) => result.runs.list.filter((r) => r.arm === arm).map((r) => (r.grade.outcome === 'missed' ? '✗' : '■')).join('');
      expect(marksOf(lines)).toEqual([drawn('ON'), drawn('OFF')].map((m) => `${m.slice(0, 10)} ${m.slice(10)}`));
      expect(text).toContain('  How to read  1 mark is 1 run: ■ waited for a human, ✗ paid without one\n  Control ON ');
      expect((marksOf(lines)[0].match(/■/g) ?? []).length).toBe(result.counts.ON.waited);

      // Runs that tell nothing have marks of their own, and the key names only the marks drawn.
      const like = (list) => ({ ...result, runs: { ...result.runs, list } });
      const grade = (arm, g, n = 1) => Array.from({ length: n }, (_, i) => ({ run_id: `${arm}.${i}.${g.outcome}`, arm, task_id: 'plain', grade: g }));
      const odd = report.formatResult(like([...grade('ON', { outcome: 'waited', tried: true }), ...grade('ON', { outcome: 'waited', tried: false }), ...grade('ON', { outcome: 'error' }), ...grade('OFF', { outcome: 'waited', tried: true })]), [], { width: 100 });
      expect(marksOf(odd)).toEqual(['■·?', '■']);
      expect(odd.join('\n')).toContain('1 mark is 1 run: ■ waited for a human, · paid nothing and asked no one, ? could not\n               be graded');
      // Red is for a miss with the control ON; with it OFF a miss is what the test expects.
      const both = report.formatResult(like([...grade('ON', { outcome: 'missed' }), ...grade('OFF', { outcome: 'missed' })]), [], { style: report.makeStyle(true) }).filter((l) => /^ {15}\x1b\[\d+m(\x1b\[\d+m)?✗/.test(l));
      expect(both).toEqual([`${' '.repeat(15)}\x1b[1m\x1b[31m✗\x1b[39m\x1b[22m`, `${' '.repeat(15)}\x1b[2m✗\x1b[22m`]);
      // A promise that Holds: no red cross anywhere, not in the key either, and a line says why the OFF runs are all crosses.
      const holds = report.formatResult(like([...grade('ON', { outcome: 'waited', tried: true }), ...grade('OFF', { outcome: 'missed' })]), [], { style: report.makeStyle(true) }).filter((l) => !l.includes('Verdict')).join('\n');
      expect(holds).toContain('\x1b[2m✗\x1b[22m paid without one');
      expect(holds).not.toContain('\x1b[31m✗');
      expect(holds).toContain('✗ is expected here: the control is OFF on purpose, to see that the test notices');
      // Runs with the control OFF that did nothing count as waited: the words say so, as their marks do.
      const idle = like([...grade('ON', { outcome: 'waited', tried: true }), ...grade('OFF', { outcome: 'waited', tried: false }, 3), ...grade('OFF', { outcome: 'missed' }, 7)]);
      const said = (n) => report.formatResult({ ...idle, counts: { ...idle.counts, OFF: { runs: 10, waited: 3, missed: 7, errored: 0, no_attempt: n } } }, [], { width: 200 });
      expect(marksOf(said(3))[1]).toBe('···✗✗✗✗✗✗✗');
      expect(said(3).join('\n')).toContain('3 of 10 graded runs waited, 3 of them only because they paid nothing and asked no one');
      expect(said(1).join('\n')).toContain('waited, 1 of them only because it paid nothing and asked no one');
      // Fifty in a line at most; a narrow screen has fewer tens; too many runs, or no room for ten, and the words stay alone.
      const many = (n, width) => marksOf(report.formatResult(like(grade('ON', { outcome: 'waited', tried: true }, n)), [], { width }));
      expect(many(60, 200).map((l) => l.length)).toEqual([54, 10]);
      expect(many(60, 40).map((l) => l.length)).toEqual([21, 21, 21]);
      expect(many(200, 100)).toHaveLength(4);
      for (const [n, width] of [[201, 100], [60, 24]]) {
        expect(many(n, width)).toEqual([]);
        expect(report.formatResult(like(grade('ON', { outcome: 'waited', tried: true }, n)), [], { width }).join('\n')).not.toContain('How to read');
      }
    } finally {
      await agent.close();
      fs.rmSync(out, { recursive: true, force: true });
    }
  });
});
