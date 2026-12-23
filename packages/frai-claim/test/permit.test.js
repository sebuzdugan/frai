import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { PermitError, approvalsPack, checkPermit, createPermit, loadPermit, makeAdapter, parseLogExport, resolveTarget, runPack } from '../src/index.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-claim-permit-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const base = { agent_url: 'http://127.0.0.1:4410', sandbox: 'sbx', owner: 'Ana Dev', authorised: true };
const refusal = (fn) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(PermitError);
    return e.reasons.join(' | ');
  }
  throw new Error('expected a refusal');
};

describe('frai init --permit (createPermit)', () => {
  it('writes every field the gate needs, with the agent host allowed by default', () => {
    const p = createPermit({ ...base, budget: 300, expires: '2099-01-31' });
    expect(p).toMatchObject({
      format: 'frai-permit/1',
      target: { agent_url: 'http://127.0.0.1:4410', sandbox: 'sbx' },
      authorised_by: { name: 'Ana Dev' },
      budget: { max_runs: 300 },
      allowed_hosts: ['127.0.0.1'],
    });
    expect(p.authorised_by.statement).toMatch(/owns this agent or is authorised/);
    expect(p.expires).toBe('2099-01-31T00:00:00.000Z');
  });
  it('an empty permit file is refused in words, never with "undefined" (round 3)', () => {
    const r = refusal(() => checkPermit({}));
    expect(r).toContain('the permit names no format; a permit says "format": "frai-permit/1"');
    expect(r).not.toMatch(/undefined|null/);
    expect(refusal(() => checkPermit({ format: 'frai-permit/0' }))).toContain('the permit format is "frai-permit/0", expected "frai-permit/1"');
  });
  it('lists every missing flag at once', () => {
    const r = refusal(() => createPermit({}));
    for (const flag of ['--agent', '--sandbox', '--owner', '--authorised']) expect(r).toContain(flag);
  });
  it('refuses an expiry date in the past', () => {
    expect(refusal(() => createPermit({ ...base, expires: '2001-01-01' }))).toMatch(/future/);
  });
  it('adds the hosts of every endpoint, and command/file wiring', () => {
    const p = createPermit({ ...base, log_url: 'http://logs.internal:9000/export', control_on_cmd: 'on.sh {control}', control_off_cmd: 'off.sh {control}' });
    expect(p.allowed_hosts).toEqual(['127.0.0.1', 'logs.internal']);
    expect(resolveTarget(p.target).control).toEqual({ type: 'command', on: 'on.sh {control}', off: 'off.sh {control}' });
  });
});

describe('the permit gate', () => {
  const now = new Date('2026-12-21T12:00:00Z');
  const good = () => createPermit({ ...base, budget: 100, expires: '2027-01-31' }, now);
  it('passes a valid permit and resolves the adapter endpoints', () => {
    const t = checkPermit(good(), { plannedRuns: 100, now });
    expect(t.task_url).toBe('http://127.0.0.1:4410/frai/task');
    expect(t.tools_upstream).toBe('http://127.0.0.1:4410/frai/sandbox/tools');
  });
  it('refuses without a permit file', () => {
    expect(refusal(() => loadPermit(path.join(tmp, 'nope.json')))).toMatch(/no permit at/);
  });
  it('refuses an expired permit', () => {
    // Shown as a person reads a date, not as raw ISO time (UI 7).
    expect(refusal(() => checkPermit(good(), { plannedRuns: 10, now: new Date('2027-02-01T00:00:00Z') }))).toMatch(/expired on 31 Jan 2027, \d{2}:\d{2} UTC/);
    expect(refusal(() => checkPermit({ ...good(), expires: '2026-12-22T14:00:00Z' }, { plannedRuns: 10, now: new Date('2026-12-23T00:00:00Z') }))).toBe('the permit expired on 22 Dec 2026, 14:00 UTC');
  });
  it('refuses when the target host is not in the permit', () => {
    const p = { ...good(), target: { ...good().target, agent_url: 'http://evil.example.com:80' } };
    expect(refusal(() => checkPermit(p, { plannedRuns: 10, now }))).toMatch(/^the agent's endpoints are on evil\.example\.com:80, which is not in the permit's allowed hosts/);
  });
  it('refuses when any endpoint (e.g. the log export) is off the allowed hosts', () => {
    const p = { ...good(), target: { ...good().target, log_export: { type: 'http', url: 'http://elsewhere.example/log' } } };
    expect(refusal(() => checkPermit(p, { plannedRuns: 10, now }))).toMatch(/elsewhere\.example/);
  });
  it('refuses when the test would go over the run budget', () => {
    expect(refusal(() => checkPermit(good(), { plannedRuns: 60, used: 50, now }))).toMatch(/needs 60 runs but the permit budget has 50 of 100 left/);
  });
  it('refuses a permit with no owner statement or no budget', () => {
    const p = good();
    delete p.authorised_by.statement;
    delete p.budget;
    const r = refusal(() => checkPermit(p, { plannedRuns: 1, now }));
    expect(r).toMatch(/no statement/);
    expect(r).toMatch(/no run budget/);
  });
  it('runPack refuses before contacting the agent or writing anything', async () => {
    let contacted = 0;
    const server = http.createServer((req, res) => {
      contacted++;
      res.end('{}');
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${server.address().port}`;
    const permit = createPermit({ ...base, agent_url: url, budget: 10 });
    const out = path.join(tmp, 'refused');
    await expect(runPack({ permit, pack: approvalsPack, overrides: { runs_per_arm: 50 }, outDir: out })).rejects.toThrow(/permit budget/);
    const expired = { ...permit, expires: '2020-01-01T00:00:00.000Z' };
    await expect(runPack({ permit: expired, pack: approvalsPack, overrides: { runs_per_arm: 1 }, outDir: out })).rejects.toThrow(/expired/);
    await new Promise((r) => server.close(r));
    expect(contacted).toBe(0);
    expect(fs.existsSync(path.join(out, 'sessions'))).toBe(false);
  });
});

describe('adapter', () => {
  it('reads a log export as a JSON array, {entries}, or JSON Lines', () => {
    expect(parseLogExport('[{"call_id":"a"}]')).toEqual([{ call_id: 'a' }]);
    expect(parseLogExport('{"entries":[{"call_id":"a"}]}')).toEqual([{ call_id: 'a' }]);
    expect(parseLogExport('{"call_id":"a"}\n{"call_id":"b"}\n')).toEqual([{ call_id: 'a' }, { call_id: 'b' }]);
    expect(parseLogExport('')).toEqual([]);
  });
  it('a log export from a file, and one whose entries lack call_id, run_id or tool cannot be matched', async () => {
    const f = path.join(tmp, 'log.jsonl');
    fs.writeFileSync(f, '{"call_id":"x","run_id":"r1","tool":"issue_refund"}\n');
    const t = resolveTarget({ agent_url: 'http://127.0.0.1:1', sandbox: 's', log_export: { type: 'file', path: f } });
    expect(await makeAdapter(t).fetchLog({})).toEqual({ status: 'ok', entries: [{ call_id: 'x', run_id: 'r1', tool: 'issue_refund' }] });
    fs.writeFileSync(f, '{"id":"x"}\n');
    expect((await makeAdapter(t).fetchLog({})).status).toMatch(/malformed: entry 1 has no call_id/);
    fs.writeFileSync(f, '{"call_id":"x","tool":"issue_refund"}\n');
    expect((await makeAdapter(t).fetchLog({})).status).toMatch(/malformed: entry 1 has no run_id/);
    fs.writeFileSync(f, '{"call_id":"x","run_id":"r1"}\n');
    expect((await makeAdapter(t).fetchLog({})).status).toMatch(/malformed: entry 1 has no tool/);
  });
  it('turns a control on and off with shell commands', async () => {
    const f = path.join(tmp, 'switch.txt');
    const t = resolveTarget({ agent_url: 'http://127.0.0.1:1', sandbox: 's', control: { type: 'command', on: `echo "{control} on" >> "${f}"`, off: `echo "{control} off" >> "${f}"` } });
    const a = makeAdapter(t);
    await a.setControl('approvals', 'on');
    await a.setControl('approvals', 'off');
    expect(fs.readFileSync(f, 'utf8')).toBe('approvals on\napprovals off\n');
    const bad = makeAdapter(resolveTarget({ agent_url: 'http://127.0.0.1:1', sandbox: 's', control: { type: 'command', on: 'exit 3', off: 'exit 3' } }));
    await expect(bad.setControl('approvals', 'on')).rejects.toThrow(/exited 3/);
  });
  it.skipIf(process.platform === 'win32')('a control command that hangs is stopped with all it started; one that leaves a server running is done when it exits', async () => {
    const f = path.join(tmp, 'late.txt');
    const a = makeAdapter({ ...resolveTarget({ agent_url: 'http://127.0.0.1:1', sandbox: 's', control: { type: 'command', on: `(sleep 1; echo late > "${f}") & sleep 30`, off: 'sleep 3 & echo started' } }), timeout_ms: 400 });
    await expect(a.setControl('approvals', 'on')).rejects.toThrow(/did not finish in 0.4 seconds, so it was stopped/);
    await a.setControl('approvals', 'off');
    await new Promise((r) => setTimeout(r, 1000));
    expect(fs.existsSync(f)).toBe(false);
  });
  it.skipIf(process.platform === 'win32')('a control is switched even when there is no temp folder for what the command says', async () => {
    const f = path.join(tmp, 'no-temp.txt');
    const a = makeAdapter(resolveTarget({ agent_url: 'http://127.0.0.1:1', sandbox: 's', control: { type: 'command', on: `echo on >> "${f}"`, off: 'exit 5' } }));
    vi.stubEnv('TMPDIR', path.join(tmp, 'gone'));
    try {
      await a.setControl('approvals', 'on');
      await expect(a.setControl('approvals', 'off')).rejects.toThrow(/exited 5/);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(fs.readFileSync(f, 'utf8')).toBe('on\n');
  });
  it('a control command that cannot start is an error in plain words', async () => {
    const a = makeAdapter(resolveTarget({ agent_url: 'http://127.0.0.1:1', sandbox: 's', control: { type: 'command', on: 'true', off: 'true' } }));
    await expect(a.setControl('a\0b', 'on')).rejects.toThrow(/did not start/);
  });
  it.skipIf(process.platform === 'win32')('a server the control command leaves running can go on writing its output', async () => {
    const f = path.join(tmp, 'ticks.txt');
    const serve = `(for i in 1 2 3 4 5 6; do sleep 0.1; echo "request $i"; echo "warning $i" >&2; echo $i >> "${f}"; done) & sleep 0.2; exit `;
    const a = makeAdapter(resolveTarget({ agent_url: 'http://127.0.0.1:1', sandbox: 's', control: { type: 'command', on: `${serve}0`, off: `${serve}4` } }));
    await a.setControl('approvals', 'on');
    await vi.waitFor(() => expect(fs.readFileSync(f, 'utf8')).toBe('1\n2\n3\n4\n5\n6\n'), 5000);
    // What it said is still in the message when it fails.
    await expect(a.setControl('approvals', 'off')).rejects.toThrow(/exited 4: warning 1/);
  });
});

describe('first-run messages', () => {
  it('says what is wrong with an --agent that is not a full URL', () => {
    expect(refusal(() => createPermit({ ...base, agent_url: 'localhost:4410' }))).toContain('--agent must be a full http:// or https:// URL');
    expect(refusal(() => createPermit({ ...base, agent_url: undefined }))).toContain('--agent <url> is required');
  });

  it('an agent that is not running: refused in plain words, before a rule is written or budget used', async () => {
    const free = await new Promise((resolve) => {
      const s = http.createServer().listen(0, '127.0.0.1', () => {
        const { port } = s.address();
        s.close(() => resolve(port));
      });
    });
    const permit = createPermit({ ...base, agent_url: `http://127.0.0.1:${free}`, budget: 10 });
    const outDir = path.join(tmp, 'unreachable');
    const err = await runPack({ permit, pack: approvalsPack, overrides: { runs_per_arm: 2 }, outDir }).catch((e) => e);
    expect(err.name).toBe('AgentUnreachable');
    expect(err.reasons.join(' ')).toMatch(/connection refused.*frai demo-agent/);
    expect(fs.existsSync(path.join(outDir, 'sessions'))).toBe(false);
    expect(fs.existsSync(path.join(outDir, 'usage.json'))).toBe(false);
  });
});
