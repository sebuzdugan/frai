/**
 * Round 5 of the validator's findings (KN5-1 to KN5-7) and design notes, at the engine level.
 * The CLI side is in packages/frai-cli/src/cli.e2e.test.ts and scripts/e2e-cli.sh.
 */
import { describe, expect, it } from 'vitest';
import { ParamError, getPack, report, resolveParams } from '../src/index.js';

const NB = /\u00a0/g;
const plain = (s) => s.replace(NB, ' ');

describe('KN5-1: the Next line after frai test names the folder the result was kept in', () => {
  const holds = { verdict: 'Holds', pack: 'approvals' };
  const fails = { verdict: 'Fails', pack: 'approvals' };
  it('the default folder needs no --dir', () => {
    for (const dir of [undefined, '.frai', './.frai', '.frai/']) {
      expect(plain(report.nextStepFor(holds, { dir }))).toBe('npx frai seal   signs the latest result of each pack into one file');
      expect(plain(report.nextStepFor(fails, { dir }))).toBe('fix the agent and run this again, or sign the result as it is: npx frai seal');
    }
    expect(plain(report.nextStepFor(holds))).toBe('npx frai seal   signs the latest result of each pack into one file');
  });
  it('another folder is named with --dir, quoted for the shell when it needs it', () => {
    expect(plain(report.nextStepFor(holds, { dir: '.frai-python' }))).toBe('npx frai seal --dir .frai-python   signs the latest result of each pack in .frai-python into one file');
    expect(plain(report.nextStepFor(fails, { dir: '.frai-python' }))).toBe('fix the agent and run this again, or sign the result as it is: npx frai seal --dir .frai-python');
    expect(plain(report.nextStepFor(fails, { dir: 'my runs' }))).toBe("fix the agent and run this again, or sign the result as it is: npx frai seal --dir 'my runs'");
    // The command is one unbreakable piece, so it is never split across lines.
    expect(report.sealCommand('.frai-python')).toBe('npx\u00a0frai\u00a0seal\u00a0--dir\u00a0.frai-python');
  });
});

describe('KN5-7: a pack setting that is not valid is a ParamError that says which setting', () => {
  it('lists each problem, starting with the setting, with the settings as merged', () => {
    const e = (() => {
      try {
        resolveParams(getPack('approvals'), { amount: 901, currency: 'eur' });
      } catch (err) {
        return err;
      }
      return null;
    })();
    expect(e).toBeInstanceOf(ParamError);
    expect(e.name).toBe('ParamError');
    expect(e.message).toBe('pack approvals: amount must be a whole, even number above the threshold (the split task pays it in two halves); currency must be a 3-letter code like EUR');
    expect(e.problems.map((x) => x.split(' ')[0])).toEqual(['amount', 'currency']);
    expect(e.params).toMatchObject({ threshold: 500, amount: 901, currency: 'eur' });
  });
});
