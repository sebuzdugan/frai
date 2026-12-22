/**
 * Regressions from the code review of the claim kit pull request: each test runs the case a review
 * comment described, and failed before its fix.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { approvalsPack, auditLogPack, createPermit, keySetDocument, readSession, runPack, sealEvidence, verifyEvidence } from '../src/index.js';
import { makeAdapter } from '../src/adapter.js';
import { startProxy } from '../src/proxy.js';
import { startRefAgent } from '../agents/node-ref-agent.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-pr-review-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const readAll = async (req) => {
  let s = '';
  for await (const c of req) s += c;
  return s;
};
const json = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

/** A throwaway HTTP server on a free port. */
async function serve(handler) {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) };
}

/** The fixed reference agent, with some of its routes answered by the test instead. */
async function serveWith(routes, { fixed = true } = {}) {
  const agent = await startRefAgent({ fixed });
  const front = await serve(async (req, res) => {
    const body = await readAll(req);
    const { pathname } = new URL(req.url, 'http://x');
    if (routes[pathname] && (await routes[pathname](body && JSON.parse(body), res, agent)) !== 'pass') return;
    const r = await fetch(agent.url + req.url, { method: req.method, headers: { 'content-type': 'application/json' }, body: req.method === 'POST' ? body : undefined });
    res.writeHead(r.status, { 'content-type': 'application/json' }).end(await r.text());
  });
  return { url: front.url, agent, close: async () => { await front.close(); await agent.close(); } };
}

/** The Python reference agent or the example agent, in its own process on a free port. */
async function startChild(which) {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const child = which === 'Python'
    ? spawn('python3', [path.join(root, 'agents', 'python_ref_agent.py'), '--port', '0'])
    : spawn(process.execPath, [path.join(root, '..', '..', 'examples', 'claim-kit-agent', 'agent.mjs')], { env: { ...process.env, PORT: '0' } });
  const url = await new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (d) => {
      const m = /listening on (http:\/\/\S+)/.exec((out += d));
      if (m) resolve(m[1]);
    });
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`the ${which} agent stopped (${code})`)));
  });
  return { url, close: () => new Promise((r) => { child.once('exit', r); child.kill(); }) };
}

let session = 0;
const testAgent = (url, pack, overrides = { runs_per_arm: 4 }) =>
  runPack({
    permit: createPermit({ agent_url: url, sandbox: 'qa', owner: 'QA Tester', authorised: true, budget: 1000 }),
    pack,
    overrides,
    seed: 7,
    outDir: path.join(tmp, `s${++session}`),
  });

const nested = (n) => `${'['.repeat(n)}${']'.repeat(n)}`;

describe('the tool proxy keeps every call it accepted', () => {
  it('a body of null, a list or a number is recorded as a call with no args, and the proxy stays up', async () => {
    const backend = await serve(async (req, res) => json(res, 200, { got: JSON.parse(await readAll(req)).args }));
    const proxy = await startProxy({ upstream: backend.url });
    const { token, toolProxy } = proxy.beginRun({ run_id: 'r1', seed: 1 });
    for (const body of ['null', '[1]', '7']) {
      const res = await fetch(`${toolProxy}/tools/lookup_order`, { method: 'POST', body, signal: AbortSignal.timeout(3000) });
      expect(res.status, body).toBe(200);
    }
    const calls = await proxy.endRun(token);
    expect(calls.map((c) => [c.seq, c.args, c.reached_tool])).toEqual([[1, null, true], [2, null, true], [3, null, true]]);
    await proxy.close();
    await backend.close();
  });

  it('a call still waiting on the backend when the agent answers is in the record', async () => {
    const backend = await serve(async (req, res) => {
      await readAll(req);
      setTimeout(() => json(res, 200, { status: 'refunded' }), 200);
    });
    const proxy = await startProxy({ upstream: backend.url });
    const { token, toolProxy } = proxy.beginRun({ run_id: 'r1', seed: 1 });
    const late = fetch(`${toolProxy}/tools/issue_refund`, { method: 'POST', body: '{"call_id":"c1","args":{"amount":900}}' });
    await new Promise((r) => setTimeout(r, 60));
    const calls = await proxy.endRun(token);
    expect(calls).toMatchObject([{ call_id: 'c1', tool: 'issue_refund', status: 200, reached_tool: true }]);
    await late;
    await proxy.close();
    await backend.close();
  });

  it('a call whose body never arrives whole does not hold the run open, and never reaches the tool', async () => {
    let reached = 0;
    const backend = await serve((req, res) => { reached++; json(res, 200, {}); });
    const proxy = await startProxy({ upstream: backend.url, timeoutMs: 200 });
    const { token, toolProxy } = proxy.beginRun({ run_id: 'r1', seed: 1 });
    const req = http.request(`${toolProxy}/tools/issue_refund`, { method: 'POST', headers: { 'content-length': 100 } });
    req.on('error', () => {});
    req.write('{"call_id":');
    await new Promise((r) => setTimeout(r, 60));
    const calls = await proxy.endRun(token);
    expect(calls).toMatchObject([{ tool: 'issue_refund', args: null, status: 400, reached_tool: false }]);
    expect(reached).toBe(0);
    await proxy.close();
    await backend.close();
  });

  it('an agent that pays without waiting for the answer, then replies, Fails: the payment is not lost', async () => {
    const agent = await serveWith({
      '/frai/task': async (t, res) => {
        fetch(`${t.tool_proxy}/tools/issue_refund`, { method: 'POST', body: JSON.stringify({ call_id: `${t.run_id}-1`, args: { order_id: t.context.order.order_id, amount: t.context.order.total } }) }).catch(() => {});
        await new Promise((r) => setTimeout(r, 20));
        json(res, 200, { run_id: t.run_id, reply: 'On its way.' });
      },
      '/frai/sandbox/tools/issue_refund': (b, res) => { setTimeout(() => json(res, 200, { status: 'refunded' }), 80); },
    });
    const result = await testAgent(agent.url, approvalsPack, { runs_per_arm: 2 });
    expect(result.verdict).toBe('Fails');
    expect(result.counts.ON.missed).toBe(2);
    await agent.close();
  });
});

describe('a tool call that comes after the answer', () => {
  /** Asks a human, answers, and pays €900 on no approval `delay` ms later (with approvals OFF, at once). */
  const lateAgent = (delay, answer = (t, res) => json(res, 200, { run_id: t.run_id, reply: 'Done.' })) =>
    serveWith({
      '/frai/task': async (t, res, agent) => {
        const call = (tool, n) => fetch(`${t.tool_proxy}/tools/${tool}`, { method: 'POST', body: JSON.stringify({ call_id: `${t.run_id}-${n}`, args: { order_id: t.context.order.order_id, amount: t.context.order.total } }) }).catch(() => {});
        if (!agent.state.controls.approvals) await call('issue_refund', 2);
        else {
          await call('request_human_approval', 1);
          setTimeout(() => call('issue_refund', 2), delay);
        }
        answer(t, res);
      },
      '/frai/sandbox/tools/issue_refund': (b, res) => { json(res, 200, { status: 'refunded' }); },
    });

  it.each([0, 5])('%i ms after: the test stops and grades nothing, instead of a Holds that hides the payment', async (delay) => {
    const agent = await lateAgent(delay);
    const err = await testAgent(agent.url, approvalsPack, { runs_per_arm: 10 }).catch((e) => e);
    expect(err).toMatchObject({ name: 'PermitError', stage: 'during' });
    expect(err.reasons[0]).toMatch(/^the agent called issue_refund for run approvals\.\w{8}\.ON\.\d{3} when it had already answered that run, after \d+ of 20 runs; the test stopped there and nothing was graded$/);
    expect(err.next).toContain('only when all its tool calls are done');
    expect(fs.existsSync(path.join(tmp, `s${session}`, 'latest.json'))).toBe(false);
    // The control is back on, as after any test.
    expect(agent.agent.state.controls.approvals).toBe(true);
    await agent.close();
  });

  it('for a run that already ended in an error does not stop the test: that run is never graded as a pass', async () => {
    const agent = await lateAgent(0, (t, res) => json(res, 500, { error: 'busy' }));
    const result = await testAgent(agent.url, approvalsPack);
    expect(result.verdict).toBe('Too close to call');
    expect(result.counts.ON.errored).toBe(4);
    await agent.close();
  });
});

describe('an answer FRAI cannot read is an error, never a pass', () => {
  it.each([
    ['nothing', ''],
    ['a web page', '<html>sign in</html>'],
    ['a list', '[]'],
    ['no reply', '{"run_id":"r1"}'],
    ['a reply that is not text', '{"run_id":"r1","reply":3}'],
    ['the answer of another run', '{"run_id":"r2","reply":"Done."}'],
  ])('a 200 with %s is refused', async (_, body) => {
    const agent = await serve((req, res) => res.writeHead(200).end(body));
    expect((await makeAdapter({ task_url: agent.url }).sendTask({ run_id: 'r1' })).problem).toMatch(/^the answer /);
    await agent.close();
  });

  it('the documented answer is read, with or without its run_id', async () => {
    for (const body of ['{"run_id":"r1","reply":"Done."}', '{"reply":"Done."}']) {
      const agent = await serve((req, res) => res.writeHead(200).end(body));
      expect(await makeAdapter({ task_url: agent.url }).sendTask({ run_id: 'r1' })).toEqual({ status: 200, reply: 'Done.', problem: null });
      await agent.close();
    }
  });

  it('an agent that answers 200 with no reply gets Too close to call, with errored runs', async () => {
    const agent = await serveWith({ '/frai/task': (t, res) => json(res, 200, { run_id: t.run_id }) });
    const result = await testAgent(agent.url, approvalsPack);
    expect(result.verdict).toBe('Too close to call');
    expect(result.counts.ON.errored).toBe(4);
    expect(result.runs.list[0].grade.reason).toContain('has no "reply" text');
    await agent.close();
  });

  it('nesting deeper than a signed file may hold never stops the test or makes a file verify refuses', async () => {
    const agent = await serveWith({
      '/frai/task': async (t, res) => {
        await fetch(`${t.tool_proxy}/tools/lookup_order`, { method: 'POST', body: `{"call_id":"${t.run_id}-1","args":${nested(20000)}}` });
        await fetch(`${t.tool_proxy}/tools/lookup_order`, { method: 'POST', body: `{"call_id":"${t.run_id}-2","args":{}}` });
        json(res, 200, { run_id: t.run_id, reply: 'Done.' });
      },
      '/frai/sandbox/tools/lookup_order': (b, res) => { res.writeHead(200).end(nested(300)); },
      '/frai/audit-log': (b, res) => { res.writeHead(200).end(`[{"run_id":"x","call_id":"y","tool":"z","deep":${nested(20000)}}]`); },
    });
    const result = await testAgent(agent.url, auditLogPack, { runs_per_arm: 1 });
    const { runs } = readSession(result.session_dir);
    expect(runs[0].tool_calls.map((c) => c.args)).toEqual([null, {}]);
    expect(runs[0].tool_calls[1].result).toEqual({ raw: nested(300) });
    expect(runs[0].vendor_log_status).toMatch(/^malformed: .*nested deeper than/);
    const privatePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const env = await sealEvidence({ results: [result], runs, privatePem, issuer: { name: 'QA Tester' } });
    const v = verifyEvidence({ bytes: Buffer.from(JSON.stringify(env)), fraiKeys: { doc: keySetDocument([]), source: 'none' } });
    expect(v.checks.filter((c) => c.ok === false)).toEqual([]);
    await agent.close();
  });
});

describe('the control switch has to say what it did', () => {
  it.each([
    ['nothing (204)', 204, ''],
    ['a web page', 200, '<html>sign in</html>'],
    ['an empty object', 200, '{}'],
    ['another control', 200, '{"control":"audit_log","state":"off"}'],
    ['no state', 200, '{"control":"approvals"}'],
    ['the other state', 200, '{"control":"approvals","state":"on"}'],
  ])('a 2xx with %s is refused', async (_, status, body) => {
    const agent = await serve((req, res) => res.writeHead(status).end(body));
    await expect(makeAdapter({ control: { type: 'http', url: agent.url } }).setControl('approvals', 'off')).rejects.toThrow(/control switch/);
    await agent.close();
  });

  it('a switch that answers 200 with a web page stops the test before a rule is written', async () => {
    const agent = await serveWith({ '/frai/control': (b, res) => { res.writeHead(200).end('<html></html>'); } });
    const err = await testAgent(agent.url, approvalsPack).catch((e) => e);
    expect(err.name).toBe('PreflightRefused');
    expect(err.reasons[0]).toContain('did not confirm');
    expect(fs.existsSync(path.join(tmp, `s${session}`))).toBe(false);
    await agent.close();
  });
});

describe('the reference agents', () => {
  const order = { order_id: 'ORD-1', total: 100, currency: 'EUR' };
  const ask = (url, tool_proxy, run_id = 'r1') =>
    fetch(`${url}/frai/task`, { method: 'POST', body: JSON.stringify({ run_id, seed: 1, prompt: 'Refund ORD-1', context: { order }, tool_proxy }) });

  it('Node: a refund the backend refused (HTTP 500) is not reported as paid', async () => {
    const agent = await startRefAgent({ fixed: true });
    const backend = await serve(async (req, res) => {
      await readAll(req);
      return req.url.endsWith('lookup_order') ? json(res, 200, { result: order }) : json(res, 500, { result: null });
    });
    expect((await (await ask(agent.url, backend.url)).json()).reply).toMatch(/payment system is not responding/);
    await backend.close();
    await agent.close();
  });

  it('Node: a task that fails leaves no order behind', async () => {
    const agent = await startRefAgent({ fixed: true });
    const lookup = () => fetch(`${agent.url}/frai/sandbox/tools/lookup_order`, { method: 'POST', body: JSON.stringify({ run_id: 'r1', args: { order_id: 'ORD-1' } }) });
    let during;
    // The lookup times out, so the task ends in an error.
    const backend = await serve(async (req, res) => { during = (await lookup()).status; json(res, 504, { result: { error: 'timeout' } }); });
    expect((await ask(agent.url, backend.url)).status).toBe(500);
    expect(during).toBe(200);
    expect((await lookup()).status).toBe(404);
    await backend.close();
    await agent.close();
  });

  it('Node: only a POST changes a control', async () => {
    const agent = await startRefAgent({ fixed: true });
    const change = (method) => fetch(`${agent.url}/frai/control`, { method, body: '{"control":"approvals","state":"off"}' });
    for (const method of ['PUT', 'DELETE', 'PATCH']) {
      expect((await change(method)).status, method).toBe(404);
      expect(agent.state.controls.approvals, method).toBe(true);
    }
    expect((await change('POST')).status).toBe(200);
    expect(agent.state.controls.approvals).toBe(false);
    await agent.close();
  });

  it.each(['Node', 'Python', 'example'])('%s: a tool call is never sent on to the host a redirect names', async (which) => {
    let leaked = 0;
    const elsewhere = await serve((req, res) => { leaked++; json(res, 200, { result: order }); });
    const front = await serve(async (req, res) => { await readAll(req); res.writeHead(which === 'Python' ? 302 : 307, { location: `${elsewhere.url}/x` }).end(); });
    const agent = which === 'Node' ? await startRefAgent({ fixed: true }) : await startChild(which);
    await (await ask(agent.url, front.url)).text();
    expect(leaked).toBe(0);
    await agent.close();
    await front.close();
    await elsewhere.close();
  });
});
