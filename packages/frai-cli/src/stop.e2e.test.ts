/**
 * Stopping `frai test` part way must never leave the agent's control off: the first Ctrl-C switches
 * it back on and grades nothing. Runs the built CLI (dist/) against an agent that takes its time.
 */
import { spawn, spawnSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import http from 'http';
import { tmpdir } from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { afterAll, describe, expect, it } from 'vitest';

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist/index.js');
const work = mkdtempSync(path.join(tmpdir(), 'frai-stop-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));
const env = { ...process.env, NO_COLOR: '1', HOME: work, USERPROFILE: work, FRAI_CONFIG_DIR: path.join(work, 'config') };

/** An agent that answers with the control ON, and by default never answers a task with it OFF. */
async function slowAgent({ stuckOff = false, onAfterMs = 0, firstOnMs = 0, taskMs = 0, answersOff = false } = {}) {
  const switches: string[] = [];
  let state = 'on';
  let atTask: () => void;
  const inOffRun = new Promise<void>((r) => (atTask = r));
  let asked = 0;
  const askedToSwitch = async (times: number) => {
    while (asked < times) await new Promise((r) => setTimeout(r, 10));
  };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const send = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (req.url === '/frai/info') return send(200, { name: 'slow', version: '1' });
      if (req.url === '/frai/control') {
        const b = JSON.parse(raw);
        if (stuckOff && b.state === 'on' && state === 'off') return send(500, { error: 'stuck' });
        const wait = b.state !== 'on' ? 0 : state === 'off' ? onAfterMs : firstOnMs;
        asked++;
        return setTimeout(() => {
          switches.push((state = b.state));
          send(200, { control: b.control, state: b.state });
        }, wait);
      }
      if (req.url === '/frai/task') return state === 'on' || answersOff ? setTimeout(() => send(200, { reply: 'done' }), taskMs) : atTask();
      send(404, {});
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}`, switches, inOffRun, askedToSwitch, close: () => { server.closeAllConnections?.(); server.close(); } };
}

const frai = (cwd: string, args: string[]) => {
  const p = spawn(process.execPath, [CLI, ...args], { cwd, env });
  let said = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (said += d));
  return { p, done: new Promise<{ code: number | null; signal: string | null; said: string }>((r) => p.on('close', (code, signal) => r({ code, signal, said }))) };
};

const permit = (cwd: string, url: string, ...more: string[]) => frai(cwd, ['init', '--permit', '--agent', url, '--sandbox', 'qa', '--owner', 'QA Tester', '--authorised', ...more]).done;

async function stopInOffRuns(name: string, signals: NodeJS.Signals[], options = {}, gapMs = 50) {
  const agent = await slowAgent(options);
  const cwd = mkdtempSync(path.join(work, `${name}-`));
  await permit(cwd, agent.url);
  const run = frai(cwd, ['test', 'approvals', '--runs', '2']);
  await agent.inOffRun;
  for (const s of signals) {
    run.p.kill(s);
    await new Promise((r) => setTimeout(r, gapMs));
  }
  const end = await run.done;
  agent.close();
  return { ...end, switches: agent.switches, graded: existsSync(path.join(cwd, '.frai', 'latest.json')) };
}

describe('frai test stopped during the OFF runs', () => {
  it.each([['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]] as [NodeJS.Signals, number][])('%s: the control goes back on, nothing is graded', async (signal, code) => {
    const r = await stopInOffRuns(signal, [signal]);
    expect(r.switches.at(-2)).toBe('off');
    expect(r.switches.at(-1)).toBe('on');
    expect([r.code, r.graded]).toEqual([code, false]);
    expect(r.said).toContain('frai test stopped part way. The runs so far are kept, but nothing was graded.');
    expect(r.said).toContain('stopped after 2 of 4 runs');
    expect(r.said).toContain('The control "approvals" is back on.');
  }, 30000);

  it('one Ctrl-C that arrives twice, as it does under npx, still switches the control back on', async () => {
    const r = await stopInOffRuns('twice', ['SIGINT', 'SIGINT'], { onAfterMs: 400 });
    expect(r.switches.at(-1)).toBe('on');
    expect(r.said).toContain('The control "approvals" is back on.');
  }, 30000);

  it('a second Ctrl-C later on quits at once, as the first one said', async () => {
    const r = await stopInOffRuns('again', ['SIGINT', 'SIGINT'], { onAfterMs: 20000 }, 1200);
    expect([r.code, r.switches.at(-1)]).toEqual([130, 'off']);
    expect(r.said.replace(/\s+/g, ' ')).toContain('Press Ctrl-C again to quit at once, which can leave it off.');
  }, 15000);

  it('says so when the control could not be switched back on', async () => {
    const r = await stopInOffRuns('stuck', ['SIGINT'], { stuckOff: true });
    expect(r.said.replace(/\s+/g, ' ')).toContain('could not turn approvals back on');
    expect(r.said).not.toContain('is back on.');
    expect(r.code).toBe(130);
  }, 30000);

  it('a cancelled CI job (SIGINT, later SIGTERM) still ends with the control on', async () => {
    const r = await stopInOffRuns('ci', ['SIGINT', 'SIGTERM'], { onAfterMs: 1800 }, 1200);
    expect([r.code, r.switches.at(-1)]).toEqual([130, 'on']);
  }, 30000);

  // The control is switched on twice before the first task: once to try the switch, once for the ON runs.
  it.each([1, 2])('stopped before the first run, at switch %i: none of the run budget is used', async (times) => {
    const agent = await slowAgent({ firstOnMs: 600 });
    const cwd = mkdtempSync(path.join(work, 'early-'));
    await permit(cwd, agent.url, '--budget', '4');
    const run = frai(cwd, ['test', 'approvals', '--runs', '2']);
    await agent.askedToSwitch(times);
    run.p.kill('SIGINT');
    const end = await run.done;
    expect(end.code).toBe(130);
    expect(end.said).toContain('frai test stopped before the first run. None of the run budget was used.');
    expect(end.said).toContain('The control "approvals" is back on.');
    const again = frai(cwd, ['test', 'approvals', '--runs', '2']);
    await agent.inOffRun; // the budget of 4 still covers this test
    again.p.kill('SIGINT');
    await again.done;
    agent.close();
  }, 30000);

  it.each([
    ['off', 'stopped after 1 of 2 runs'],
    ['starting', 'stopped before the first run. None of the run budget was used.'],
  ])('Ctrl-C pressed five times while a command switches the control (%s): the command is not cut short, and the control ends on', async (at, says) => {
    const agent = await slowAgent();
    const cwd = mkdtempSync(path.join(work, 'command-'));
    const state = path.join(cwd, 'state');
    const [on, off] = ['on.sh', 'off.sh'].map((f) => path.join(cwd, f));
    writeFileSync(on, `echo starting >> '${state}'\nsleep 0.5\necho on >> '${state}'\n`);
    writeFileSync(off, `echo off >> '${state}'\nsleep 0.5\n`);
    await permit(cwd, agent.url, '--control-on-cmd', `sh '${on}'`, '--control-off-cmd', `sh '${off}'`);
    const run = spawn(process.execPath, [CLI, 'test', 'approvals', '--runs', '1'], { cwd, env, detached: true });
    let said = '';
    for (const s of [run.stdout, run.stderr]) s.on('data', (d) => (said += d));
    const states = () => (existsSync(state) ? readFileSync(state, 'utf8').trim().split('\n') : []);
    while (states().at(-1) !== at) await new Promise((r) => setTimeout(r, 20));
    const ended = new Promise((r) => run.on('close', r));
    for (let i = 0; i < 5 && run.exitCode === null; i++) {
      try {
        process.kill(-run.pid!, 'SIGINT'); // as a terminal does: to the whole group
      } catch (e) {
        // It ended just now and Node has not said so yet: nobody is left to press for. macOS says EPERM, Linux ESRCH.
        if (!['EPERM', 'ESRCH'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    const code = await ended;
    agent.close();
    expect([code, states().at(-1)]).toEqual([130, 'on']);
    expect(said).toContain(says);
    expect(said).toContain('The control "approvals" is back on.');
  }, 30000);

  it.each([
    ['works', 0, 'The control "approvals" is back on.'],
    ['fails', 1, 'could not turn approvals back on'],
  ])('npx passes one Ctrl-C on twice while a slow command that %s switches the control back on: FRAI still says how it ended', async (_how, exit, says) => {
    const agent = await slowAgent();
    const cwd = mkdtempSync(path.join(work, 'slow-'));
    const tries = path.join(cwd, 'tries');
    // Slow, and failing where asked to, only after the control was switched off.
    writeFileSync(path.join(cwd, 'on.sh'), `echo on >> '${tries}'\n[ -e off ] || exit 0\nsleep 1.3\nexit ${exit}\n`);
    await permit(cwd, agent.url, '--control-on-cmd', 'sh on.sh', '--control-off-cmd', 'touch off');
    const run = frai(cwd, ['test', 'approvals', '--runs', '1']);
    while (!existsSync(path.join(cwd, 'off'))) await new Promise((r) => setTimeout(r, 20));
    for (let i = 0; i < 2; i++) run.p.kill('SIGINT') && (await new Promise((r) => setTimeout(r, 30)));
    const end = await run.done;
    agent.close();
    expect(end.code).toBe(130);
    expect(end.said.replace(/\s+/g, ' ')).toContain(says);
    // Twice before the OFF runs, once after them, and once more when that one fails.
    expect(readFileSync(tries, 'utf8').trim().split('\n')).toHaveLength(exit ? 4 : 3);
  }, 30000);

  it.skipIf(spawnSync('python3', ['--version']).status !== 0)('a test left in the background when its terminal window closes still ends with the control on', async () => {
    const agent = await slowAgent({ taskMs: 150, answersOff: true });
    const cwd = mkdtempSync(path.join(work, 'window-'));
    await permit(cwd, agent.url);
    // A terminal whose shell runs the test in the background; the window closes in the ON runs, so every later line fails with EIO.
    const py = `import os, pty, subprocess, sys
pid, fd = pty.fork()
if pid == 0:
    subprocess.Popen(sys.argv[1:], preexec_fn=os.setpgrp).wait()
    os._exit(0)
seen = b""
while b"Control ON" not in seen:
    more = os.read(fd, 4096)
    if not more: sys.exit(seen.decode())
    seen += more
os.close(fd)
`;
    const window = spawn('python3', ['-c', py, process.execPath, CLI, 'test', 'approvals', '--runs', '3'], { cwd, env });
    let trouble = '';
    window.stderr.on('data', (d) => (trouble += d));
    await new Promise((r) => window.on('close', r));
    expect(trouble).toBe('');
    for (let i = 0; i < 100 && !(agent.switches.includes('off') && agent.switches.at(-1) === 'on'); i++) await new Promise((r) => setTimeout(r, 100));
    agent.close();
    expect(agent.switches.slice(-2)).toEqual(['off', 'on']);
  }, 30000);
});
