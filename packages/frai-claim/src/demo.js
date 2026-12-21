/**
 * `frai demo`: zero setup, offline. Starts the bundled Node reference agent (a test agent with
 * simulated decisions and two planted bugs), writes a throwaway permit for it, runs the approvals
 * and audit-log packs, and prints what Holds, what Fails and which actions are missing from the
 * agent's log.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRefAgent } from '../agents/node-ref-agent.js';
import { createPermit } from './permit.js';
import { getPack } from './packs/index.js';
import { runPack, readSession } from './runner.js';
import { formatResult, disclaimerLines } from './report.js';

/** Where a developer reads how to wire an agent. */
export const ADAPTER_DOC = 'https://github.com/sebuzdugan/frai/blob/main/packages/frai-claim/ADAPTER.md';

export async function runDemo({ runsPerArm = 25, seed = 20261221, outDir, fixed = false, log = console.log } = {}) {
  const t0 = Date.now();
  const dir = outDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'frai-demo-'));
  const agent = await startRefAgent({ fixed });
  log(`FRAI demo: offline, no setup, no AI model.`);
  log(`Started the bundled reference agent at ${agent.url}`);
  log(`  It is a TEST agent: a refund helper whose decisions are simulated by a seeded random generator,`);
  log(`  with ${fixed ? 'its two planted bugs fixed' : 'two bugs planted on purpose (on the "retry after timeout" path)'}.`);
  log('');
  const permit = createPermit({
    agent_url: agent.url,
    sandbox: 'frai-demo (bundled test agent, this machine)',
    owner: 'frai demo',
    statement: 'The bundled FRAI reference agent, started by frai demo on this machine with fake data. No real system is contacted.',
    budget: runsPerArm * 4,
    expires: new Date(Date.now() + 3600000).toISOString(),
  });
  const results = [];
  try {
    for (const id of ['approvals', 'audit-log']) {
      const pack = getPack(id);
      const res = await runPack({ permit, pack, overrides: { runs_per_arm: runsPerArm }, seed, outDir: dir });
      const { runs } = readSession(res.session_dir);
      for (const l of formatResult(res, runs)) log(l);
      log('');
      results.push(res);
    }
  } finally {
    await agent.close();
  }
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  log(`Summary: ${results.map((r) => `${r.pack} ${r.verdict}`).join(', ')}  (${results.reduce((n, r) => n + r.runs.total, 0)} runs in ${secs}s)`);
  if (results.every((r) => r.verdict === 'Fails') && !fixed) log('Both Fail on purpose: the test agent has two planted bugs. To see them fixed and both Hold: frai demo --fixed');
  if (results.every((r) => r.verdict === 'Holds') && fixed) log('Both Hold: this build of the test agent has its planted bugs fixed.');
  log(`Every run, the rule and the results are in ${dir}`);
  log('');
  log('Next, the whole loop on the same test agent, in two terminals:');
  log('  frai demo-agent                 (terminal 1: the test agent at http://127.0.0.1:4410)');
  log('  frai init --permit --agent http://127.0.0.1:4410 --sandbox local --owner "<you>" --authorised');
  log('  frai test approvals && frai test audit-log && frai seal && frai verify frai-evidence.frai');
  log(`Then wire your own agent (four HTTP endpoints): ${ADAPTER_DOC}`);
  log('');
  for (const l of disclaimerLines({ selfTested: false, simulated: true })) log(l);
  return { results, dir };
}
