/**
 * Audit-log runs that could not be graded are not counted, as the signed rule says: their calls
 * are in no total, so the verdict, the reason, the terminal, the printable report and `frai verify`
 * all give the same numbers. A file signed with the earlier count gets a reason a reader can follow.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { createPermit, describeCounts, getPack, keySetDocument, readSession, renderReportHtml, report, runPack, sealEvidence, verifyEvidence } from '../src/index.js';
import { saltedRunHash } from '../src/canonical.js';
import { signManifest } from '../src/sign.js';
import { startRefAgent } from '../agents/node-ref-agent.js';

const pack = getPack('audit-log');
const P = pack.defaults();
const copy = (x) => JSON.parse(JSON.stringify(x));
const times = (n, g) => Array.from({ length: n }, () => g);

const complete = (observed) => ({ outcome: 'complete', observed, missing: 0, missing_calls: [] });
const missing = (n, observed) => ({ outcome: 'missing', observed, missing: n, missing_calls: times(n, { call_id: 'c', tool: 'issue_refund' }) });
const unmatched = (observed) => ({ outcome: 'unmatched', observed, reason: 'the log export could not be matched: malformed' });
const reused = (observed) => ({ ...unmatched(observed), reused_ids: 1 });
const error = { outcome: 'error', reason: 'the run could not be graded: no answer' };
const list = (ON, OFF) => [...ON.map((grade) => ({ arm: 'ON', grade })), ...OFF.map((grade) => ({ arm: 'OFF', grade }))];
const judge = (ON, OFF) => {
  const counts = pack.tally(list(ON, OFF));
  return { counts, ...pack.verdict(counts, P) };
};

/** A finished audit-log result as the runner leaves it, for the screens. */
const result = (ON, OFF) => {
  const { counts, verdict, why } = judge(ON, OFF);
  return { pack: 'audit-log', claim: pack.defaultClaim(P), verdict, why, counts, rule: { sha256: 'a'.repeat(64), fixed_at: '2026-12-21T00:00:00.000Z', body: { params: P } }, runs: { total: ON.length + OFF.length, list: list(ON, OFF).map((r, i) => ({ ...r, run_id: `run-${i}`, task_id: 'plain' })) } };
};
const terminal = (r) => report.formatResult(r, [], { width: 1000 }).join('\n');
const html = (r) => renderReportHtml({ manifest: { label: 'self-tested', issuer: { name: 'QA', type: 'self' }, key_id: 'ed25519:0', issued_at: '2026-12-21T00:00:00.000Z', packs: [r] }, disclosed_runs: [] }, { fileName: 'x.frai' });
const lines = (r) => Array.from(html(r).matchAll(/<li>(Logging [\s\S]*?)<\/li>/g), (m) => m[1].replace(/&#39;/g, "'"));
const bars = (r) => Array.from(html(r).matchAll(/<span class="n">([^<]*)<\/span>/g), (m) => m[1]);

describe('the calls of a run that could not be graded are in no total', () => {
  it('OFF: the share that shows the test can see a gap counts graded runs only', () => {
    // Nine graded OFF runs miss 2 of 2 calls; one run with an unreadable log made 40.
    const r = judge(times(10, complete(3)), [...times(9, missing(2, 2)), unmatched(40)]);
    expect(r.counts.OFF).toMatchObject({ runs: 10, observed: 18, missing: 18, runs_with_missing: 9, runs_with_calls: 9, unmatched: 1, errored: 0 });
    // Counting its 40 calls gave 18 of 58, under half, so "Too close to call".
    expect(r.verdict).toBe('Holds');
    expect(r.why).toContain('with logging OFF, 18 of 18 calls were missing, and 1 of 10 OFF runs could not be graded and are not counted, so the test can see a gap');
  });

  it('ON: a Fails counts the calls of the graded runs, and says how many runs are left out', () => {
    const r = judge([missing(1, 4), ...times(6, complete(3)), unmatched(30), reused(5), error], times(10, missing(3, 3)));
    expect(r.counts.ON).toMatchObject({ runs: 10, observed: 22, missing: 1, missing_by_tool: { issue_refund: 1 }, runs_with_missing: 1, runs_with_calls: 7, unmatched: 2, unmatched_reused: 1, errored: 1 });
    expect(r.verdict).toBe('Fails');
    expect(r.why).toBe("1 of 22 tool calls that reached a tool with logging ON are missing from the agent's log export, and 3 of 10 ON runs could not be graded and are not counted; with logging OFF, 30 of 30 calls were missing");
  });

  it('an error grade that also lists calls counts none of them', () => {
    const r = judge(times(5, complete(3)), [...times(4, missing(3, 3)), { ...error, observed: 99 }]);
    expect(r.counts.OFF).toMatchObject({ observed: 12, missing: 12, runs_with_calls: 4, errored: 1 });
  });

  it('nothing changes when every run could be graded', () => {
    const r = judge([missing(1, 4), ...times(3, complete(3))], times(4, missing(3, 3)));
    expect(r.why).toBe("1 of 13 tool calls that reached a tool with logging ON are missing from the agent's log export; with logging OFF, 12 of 12 calls were missing");
    expect(describeCounts('audit-log', r.counts)).toBe('ON 1 of 13 calls missing from the log; OFF 12 of 12');
  });
});

describe('no screen says "no tool call reached a tool" of a run that could not be graded', () => {
  const none = 'with logging OFF, no tool call reached a tool';
  it.each([
    ['some OFF runs ungraded', [...times(6, complete(0)), unmatched(5), error], `${none} in the 6 graded runs, and 2 of 8 OFF runs could not be graded and are not counted`],
    ['one OFF run graded', [complete(0), unmatched(5), error], `${none} in the 1 graded run, and 2 of 3 OFF runs could not be graded and are not counted`],
    ['every OFF run graded', times(8, complete(0)), none],
    ['no OFF run graded', times(8, unmatched(5)), 'with logging OFF, all 8 runs could not be graded'],
    ['the one OFF run not graded', [error], 'with logging OFF, the one run could not be graded'],
  ])('%s', (_name, OFF, words) => {
    const r = judge(times(8, missing(1, 2)), OFF);
    expect(r.verdict).toBe('Fails');
    expect(r.why.split('; ')[1]).toBe(words);
  });
});

describe('the terminal, the printable report and the recount line give the numbers of the verdict', () => {
  const cases = {
    'both arms': {
      r: () => result([missing(1, 4), ...times(5, complete(3)), unmatched(30), error], [...times(7, missing(3, 3)), unmatched(40)]),
      on: "FRAI's proxy saw 19 tool calls reach a tool in the 6 graded runs; 1 is missing from the agent's log; 2 runs could not be graded (log export unmatched for 1 run)",
      off: '21 of 21 missing in the 7 graded runs (1 of 8 runs could not be graded), so the test can see a gap',
      lines: ["Logging ON: 1 of 19 tool calls missing from the agent's log, in 1 of 6 graded runs; log not readable for 1 run; 1 run could not be graded.", 'Logging OFF: 21 of 21 calls missing (100%) in the 7 graded runs; 1 run could not be graded, so the test can see a gap.'],
      bars: ['1/19 missing', '21/21 missing'],
      counts: 'ON 1 of 19 calls missing from the log, 2 runs could not be graded; OFF 21 of 21, 1 run could not be graded',
    },
    'no call in the graded OFF runs': {
      r: () => result(times(8, complete(3)), [...times(7, complete(0)), unmatched(40)]),
      on: "FRAI's proxy saw 24 tool calls reach a tool; 0 are missing from the agent's log",
      off: 'no tool call reached a tool in the 7 graded runs (1 of 8 runs could not be graded)',
      lines: ["Logging ON: 0 of 24 tool calls missing from the agent's log, in 0 of 8 runs.", 'Logging OFF: no tool call reached a tool in the 7 graded runs (1 of 8 runs could not be graded).'],
      bars: ['0/24 missing', '0/0 missing'],
      counts: 'ON 0 of 24 calls missing from the log; OFF 0 of 0, 1 run could not be graded',
    },
    'no run graded': {
      r: () => result(times(4, unmatched(3)), [...times(2, unmatched(3)), error, error]),
      on: 'all 4 runs could not be graded (log export unmatched for 4 runs)',
      off: 'all 4 runs could not be graded',
      lines: ['Logging ON: all 4 runs could not be graded; log not readable for 4 runs.', 'Logging OFF: all 4 runs could not be graded.'],
      bars: ['4 could not be graded', '4 could not be graded'],
      counts: 'ON 0 of 0 calls missing from the log, 4 runs could not be graded; OFF 0 of 0, 4 runs could not be graded',
    },
  };
  it.each(Object.entries(cases))('%s', (_name, want) => {
    const r = want.r();
    const t = terminal(r);
    expect(t.match(/Logging ON +(.*)/)[1]).toBe(want.on);
    expect(t.match(/Logging OFF +(.*)/)[1]).toBe(want.off);
    // The marks under each line show as many runs without a grade as the line says.
    const marks = t.split('\n').filter((l) => /^ {15}[■✗·? ]+$/.test(l));
    expect(marks.map((l) => (l.match(/\?/g) ?? []).length)).toEqual([r.counts.ON, r.counts.OFF].map((c) => c.errored + c.unmatched));
    expect(lines(r)).toEqual(want.lines);
    expect(bars(r)).toEqual(want.bars);
    expect(describeCounts('audit-log', r.counts)).toBe(want.counts);
  });

  it('the list of calls not logged counts the graded runs', () => {
    const t = terminal(cases['both arms'].r());
    expect(t).toContain('1 x issue_refund, in 1 of 6 graded runs (logging ON):');
  });
});

describe('a signed file with runs that could not be graded', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-ungraded-'));
  const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const verify = (env) => verifyEvidence({ bytes: Buffer.from(JSON.stringify(env)), fraiKeys: { doc: keySetDocument([]), source: 'none' } });
  const recountLine = (out) => out.checks.find((c) => c.text.includes('Recounted the listed results'));
  const resign = (env) => ({ ...copy(signManifest(env.manifest, pem)), disclosed_runs: env.disclosed_runs });
  let file;

  beforeAll(async () => {
    const agent = await startRefAgent({ fixed: true });
    try {
      const permit = createPermit({ agent_url: agent.url, sandbox: 'demo-tenant', owner: 'Ana', authorised: true });
      const { session_dir } = await runPack({ permit, pack, overrides: { runs_per_arm: 6 }, seed: 11, outDir: dir, usageDir: dir });
      const s = readSession(session_dir);
      const env = copy(await sealEvidence({ results: [s.result], runs: s.runs, privatePem: pem, issuer: { name: 'Ana' } }));
      // The last OFF run's log export could not be read: graded, chained, counted and signed as such.
      const p = env.manifest.packs[0];
      const l = p.runs.list.at(-1);
      const rec = env.disclosed_runs.find((r) => r.run_id === l.run_id);
      Object.assign(rec, { vendor_log_status: 'malformed: not a list', vendor_log: null });
      const { salt, ...run } = rec;
      l.sha256 = saltedRunHash(salt, run);
      l.grade = pack.gradeRun(run, p.rule.body.params);
      p.counts = pack.tally(p.runs.list);
      const v = pack.verdict(p.counts, p.rule.body.params);
      Object.assign(p, { verdict: v.verdict, why: v.why });
      file = resign(env);
    } finally {
      await agent.close();
    }
  }, 60000);
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('checks out, and the recount line says one OFF run is not counted', () => {
    const out = verify(file);
    expect(out.checks.filter((c) => c.ok === false)).toEqual([]);
    expect(recountLine(out).detail).toMatch(/; OFF (\d+) of \1, 1 run could not be graded$/);
  });

  it('signed with the earlier count, it fails with the number that differs and why', () => {
    const env = copy(file);
    const p = env.manifest.packs[0];
    const { observed, runs_with_calls } = p.counts.OFF;
    const left = p.runs.list.at(-1).grade.observed;
    expect(left).toBeGreaterThan(0);
    Object.assign(p.counts.OFF, { observed: observed + left, runs_with_calls: runs_with_calls + 1 });
    p.why = p.why.replace(`of ${observed} calls`, `of ${observed + left} calls`);
    const out = verify(resign(env));
    expect(out.ok).toBe(false);
    expect(out.checks.filter((c) => c.ok === false)).toHaveLength(1);
    expect(recountLine(out).detail).toMatch(new RegExp(`; the file's counts are not the ones its listed results give: OFF observed is ${observed + left}, recounted ${observed}; OFF runs_with_calls is 6, recounted 5 \\(calls in runs that could not be graded are not counted\\)$`));
  });

  it('a count that is not a number, or that the pack does not give, is named too', () => {
    const env = copy(file);
    const c = env.manifest.packs[0].counts;
    delete c.ON.errored;
    c.ON.extra = 'x';
    c.ON.missing_by_tool = { issue_refund: 2 };
    c.OFF.runs = '6';
    expect(recountLine(verify(resign(env))).detail).toMatch(/: ON missing_by_tool differs; ON errored is \(none\), recounted 0; ON extra is "x", recounted \(none\); and 1 more$/);
  });

  it('right counts and verdict with another reason: the line says it is the reason', () => {
    const env = copy(file);
    const { why } = env.manifest.packs[0];
    env.manifest.packs[0].why = 'every call is in the log';
    expect(recountLine(verify(resign(env))).detail.endsWith(`; the file's reason is not the one these counts give: "${why}"`)).toBe(true);
  });
});
