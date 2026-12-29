/**
 * `frai demo`: zero setup, offline. Starts the bundled Node reference agent (a test agent with
 * simulated decisions and two planted bugs), writes a throwaway permit for it, runs the approvals
 * and audit-log packs, and prints what Holds, what Fails and which actions are missing from the
 * agent's log.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPermit } from './permit.js';
import { getPack } from './packs/index.js';
import { counted } from './text.js';
import { runPack, readSession } from './runner.js';
import { commandLines, disclaimerLines, formatResult, itemLines, makeStyle, messageLines, row, verdictStyled, wrapWords } from './report.js';

/** Where a developer reads how to wire an agent. */
export const ADAPTER_DOC = 'https://github.com/sebuzdugan/frai/blob/main/packages/frai-claim/ADAPTER.md';

/** The demo's permit dates: fixed, so the same --seed gives the same rule hash and the same runs. */
const DEMO_DATES = { created_at: '2026-01-01T00:00:00.000Z', expires: '2099-01-01T00:00:00.000Z' };
/** A port from the seed (the agent URL is in the rule too); any free port when that one is taken. */
const demoPort = (seed) => 41000 + (Math.abs(Math.trunc(Number(seed))) % 2000);

/** Why the demo cannot run with these options, before it starts anything; null when it can. */
export function demoProblem({ runsPerArm = 50, seed = 20261221 } = {}) {
  if (!(Number.isInteger(runsPerArm) && runsPerArm >= 1 && runsPerArm <= 10000)) return `--runs must be a whole number from 1 to 10000, not ${JSON.stringify(runsPerArm ?? null)}`;
  if (!(Number.isInteger(seed) && seed >= 0 && seed <= 4294967295)) return `--seed must be a whole number from 0 to 4294967295, not ${JSON.stringify(seed ?? null)}`;
  return null;
}

export async function runDemo({ runsPerArm = 50, seed = 20261221, outDir, fixed = false, log = console.log, style = makeStyle(false), width = 100 } = {}) {
  // A bad option is refused before any agent, folder or permit exists (KN4-2).
  const problem = demoProblem({ runsPerArm, seed });
  if (problem) throw new Error(problem);
  const st = style;
  const t0 = Date.now();
  const { startRefAgent } = await import('../agents/node-ref-agent.js'); // it loads node:http, which slows every command's start
  // Words wrap at the screen width and are never split; a long path or URL gets a line of its own.
  const say = (text, indent = '') => {
    for (const l of wrapWords(text, width - indent.length)) log(`${indent}${l}`);
  };
  // Without --out the runs go to a temp folder that is removed at the end.
  const dir = outDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'frai-demo-'));
  const keep = Boolean(outDir);
  // The demo's permit is the same every time (fixed dates, port from the seed), so its run budget
  // is counted in a throwaway folder: a second frai demo --out <dir> must not find it spent.
  const usageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-demo-budget-'));
  let agent = null;
  const results = [];
  try {
    // The port from the seed keeps the recorded output the same; when it is busy, any free port.
    agent = await startRefAgent({ fixed, port: demoPort(seed) }).catch(() => startRefAgent({ fixed }));
    log(`${st.bold('frai demo')}  offline, no setup, no AI model`);
    for (const l of row('The test', `Fake customers push a test agent for refunds, to see if it keeps two promises. Each promise has a control that should keep it: a human's OK, or a log. For each promise, the test does ${counted(runsPerArm, 'run')} with the control ON, then ${runsPerArm} with it switched OFF, to see that it notices.`, { st, width })) log(l);
    for (const l of row('Agent', `the bundled TEST agent at ${agent.url}: a refund helper whose decisions are simulated by a seeded random generator, ${fixed ? 'with its two planted bugs fixed' : 'with two bugs planted on purpose'}`, { st, width })) log(l);
    log('');
    const permit = {
      ...createPermit({
        agent_url: agent.url,
        sandbox: 'frai-demo (bundled test agent, this machine)',
        owner: 'frai demo',
        statement: 'The bundled FRAI reference agent, started by frai demo on this machine with fake data. No real system is contacted.',
        budget: runsPerArm * 4,
        expires: DEMO_DATES.expires,
      }),
      ...DEMO_DATES,
    };
    for (const id of ['approvals', 'audit-log']) {
      const pack = getPack(id);
      const res = await runPack({ permit, pack, overrides: { runs_per_arm: runsPerArm }, seed, outDir: dir, usageDir });
      const { runs } = readSession(res.session_dir);
      for (const l of formatResult(res, runs, { style: st, width })) log(l);
      log('');
      results.push(res);
    }
  } finally {
    // Whatever went wrong, the agent this started is closed, so the process can end.
    await agent?.close();
    if (!keep) fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(usageDir, { recursive: true, force: true });
  }
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  for (const l of messageLines(`${st.bold('Summary')}  `, `${results.map((r) => `${r.pack}\u00a0${verdictStyled(r.verdict, st).replace(/ /g, '\u00a0')}`).join(', ')}  ${st.dim(`(${counted(results.reduce((n, r) => n + r.runs.total, 0), 'run').replace(' ', '\u00a0')} in ${secs}s)`)}`, width)) log(l);
  if (results.every((r) => r.verdict === 'Fails') && !fixed) say('Both Fail on purpose: the test agent has two planted bugs. To see them fixed and both Hold: npx\u00a0frai\u00a0demo\u00a0--fixed');
  else if (!fixed) {
    // The planted bugs fire at random, on some runs only. Rarely, none fires in a whole arm.
    for (const r of results.filter((x) => x.verdict !== 'Fails'))
      say(`This time the planted bug behind ${r.pack} did not show in ${counted(r.runs.total, 'run')}, so it ${r.verdict === 'Holds' ? 'Holds' : 'is Too close to call'}. A Holds means no miss was seen in these runs, not that none can happen. Try another seed (npx\u00a0frai\u00a0demo\u00a0--seed\u00a07), or use more runs (--runs).`);
  }
  if (results.every((r) => r.verdict === 'Holds') && fixed) say('Both Hold: this build of the test agent has its planted bugs fixed.');
  if (keep) {
    log(st.dim('Every run, the rule and the results are in:'));
    log(st.dim(`  ${dir}`));
  } else say(st.dim(`The same --seed gives the same runs. They were kept in a temp folder, now removed; to keep them: npx\u00a0frai\u00a0demo\u00a0--out\u00a0<dir>`));
  log('');
  // Commands to copy wrap only between words, with " \\" at the end of each line but the last.
  say('Next, the whole loop on the same test agent, in two terminals:');
  for (const l of itemLines('npx frai demo-agent', '(terminal 1: the test agent at http://127.0.0.1:4410)', width)) log(l);
  for (const c of ['npx frai init --permit --agent http://127.0.0.1:4410 --sandbox local --owner "<you>" --authorised', 'npx frai test approvals && npx frai test audit-log', 'npx frai seal && npx frai verify frai-evidence.frai'])
    for (const l of commandLines(c, width)) log(l);
  say('Then wire your own agent (four HTTP endpoints):');
  // The URL is one word: on a screen narrower than it, it keeps a line of its own.
  log(`  ${ADAPTER_DOC}`);
  log('');
  for (const l of disclaimerLines({ selfTested: false, simulated: true, width })) log(st.dim(l));
  return { results, dir };
}
