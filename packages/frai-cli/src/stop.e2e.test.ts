/**
 * Stopping `frai test` part way must never leave the agent's control off: the first Ctrl-C switches
 * it back on and grades nothing. Runs the built CLI (dist/) against an agent that takes its time.
 */
import { spawn } from 'child_process';
import { existsSync, mkdtempSync, rmSync } from 'fs';
import http from 'http';
import { tmpdir } from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { afterAll, describe, expect, it } from 'vitest';

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist/index.js');
const work = mkdtempSync(path.join(tmpdir(), 'frai-stop-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));
const env = { ...process.env, NO_COLOR: '1', HOME: work, USERPROFILE: work, FRAI_CONFIG_DIR: path.join(work, 'config') };

/** An agent that answers at once with the control ON, and never answers a task with it OFF. */
async function slowAgent({ stuckOff = false, onAfterMs = 0 } = {}) {
  const switches: string[] = [];
  let state = 'on';
  let atTask: () => void;
  const inOffRun = new Promise<void>((r) => (atTask = r));
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const send = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (req.url === '/frai/info') return send(200, { name: 'slow', version: '1' });
      if (req.url === '/frai/control') {
        const b = JSON.parse(raw);
        if (stuckOff && b.state === 'on' && state === 'off') return send(500, { error: 'stuck' });
        const wait = b.state === 'on' && state === 'off' ? onAfterMs : 0;
        return setTimeout(() => {
          switches.push((state = b.state));
          send(200, { control: b.control, state: b.state });
        }, wait);
      }
      if (req.url === '/frai/task') return state === 'on' ? send(200, { reply: 'done' }) : atTask();
      send(404, {});
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}`, switches, inOffRun, close: () => { server.closeAllConnections(); server.close(); } };
}

const frai = (cwd: string, args: string[]) => {
  const p = spawn(process.execPath, [CLI, ...args], { cwd, env });
  let said = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (said += d));
  return { p, done: new Promise<{ code: number | null; signal: string | null; said: string }>((r) => p.on('close', (code, signal) => r({ code, signal, said }))) };
};

async function stopInOffRuns(name: string, signals: NodeJS.Signals[], options = {}, gapMs = 50) {
  const agent = await slowAgent(options);
  const cwd = mkdtempSync(path.join(work, `${name}-`));
  await frai(cwd, ['init', '--permit', '--agent', agent.url, '--sandbox', 'qa', '--owner', 'QA Tester', '--authorised']).done;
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
    expect(r.said).toContain('stopped after 3 of 4 runs');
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
});
