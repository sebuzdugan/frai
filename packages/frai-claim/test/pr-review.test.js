/**
 * Regressions from the code review of the claim kit pull request: each test runs the case a review
 * comment described, and failed before its fix.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { approvalsPack, auditLogPack, checkPermit, createPermit, keySetDocument, readSession, report, requestTimestamp, reserveRuns, resolveParams, runPack, runsUsed, sealEvidence, verifyEvidence } from '../src/index.js';
import { fetchNoRedirect, makeAdapter } from '../src/adapter.js';
import { makeSimulatedApprover } from '../src/packs/refund-tasks.js';
import { startProxy } from '../src/proxy.js';
import { TAG, time } from '../src/timestamp/der.js';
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

/** What frai verify says of the signed file of one finished test. */
async function sealAndVerify(result) {
  const { runs } = readSession(result.session_dir);
  const privatePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
  const env = await sealEvidence({ results: [result], runs, privatePem, issuer: { name: 'QA Tester' } });
  const v = verifyEvidence({ bytes: Buffer.from(JSON.stringify(env)), fraiKeys: { doc: keySetDocument([]), source: 'none' } });
  return { ok: v.ok, failed: v.checks.filter((c) => !c.ok) };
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

const catchError = (f) => {
  try {
    f();
  } catch (e) {
    return e;
  }
  return null;
};

const nested = (n) => `${'['.repeat(n)}${']'.repeat(n)}`;

describe('the tool proxy keeps every call it accepted', () => {
  it('a body of null, a list or a number is recorded as a call FRAI could not read, and the proxy stays up', async () => {
    const backend = await serve(async (req, res) => json(res, 200, { got: JSON.parse(await readAll(req)).args }));
    const proxy = await startProxy({ upstream: backend.url });
    const { token, toolProxy } = proxy.beginRun({ run_id: 'r1', seed: 1 });
    for (const body of ['null', '[1]', '7']) {
      const res = await fetch(`${toolProxy}/tools/lookup_order`, { method: 'POST', body, signal: AbortSignal.timeout(3000) });
      expect(res.status, body).toBe(400);
    }
    const why = 'its body is not a JSON object';
    const calls = await proxy.endRun(token);
    expect(calls.map((c) => [c.seq, c.args, c.reached_tool, c.unreadable])).toEqual([[1, null, false, why], [2, null, false, why], [3, null, false, why]]);
    await proxy.close();
    await backend.close();
  });

  it('a call still waiting on the backend when the agent answers is in the record', async () => {
    let atBackend;
    const arrived = new Promise((r) => (atBackend = r));
    const backend = await serve(async (req, res) => {
      await readAll(req);
      atBackend();
      setTimeout(() => json(res, 200, { status: 'refunded' }), 200);
    });
    const proxy = await startProxy({ upstream: backend.url });
    const { token, toolProxy } = proxy.beginRun({ run_id: 'r1', seed: 1 });
    const late = fetch(`${toolProxy}/tools/issue_refund`, { method: 'POST', body: '{"call_id":"c1","args":{"amount":900}}' });
    await arrived;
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
    const req = http.request(`${toolProxy}/tools/issue_refund`, { method: 'POST', headers: { 'content-length': 100, expect: '100-continue' } });
    req.on('error', () => {});
    const accepted = new Promise((r) => req.once('continue', r)); // the proxy has the call
    req.write('{"call_id":');
    await accepted;
    const calls = await proxy.endRun(token);
    expect(calls).toMatchObject([{ tool: 'issue_refund', args: null, status: 400, reached_tool: false, unreadable: 'the body did not arrive in time' }]);
    expect(reached).toBe(0);
    await proxy.close();
    await backend.close();
  });

  it.each([
    ['a form body', 'amount=900&order_id=A1', 'its body is not JSON'],
    ['a list', '[{"amount":900}]', 'its body is not a JSON object'],
    ['args as text', '{"call_id":"c1","args":"{\\"amount\\":900}"}', 'its args are not a JSON object'],
    ['args as a list', '{"call_id":"c1","args":[900]}', 'its args are not a JSON object'],
    ['the args beside the call ID', '{"call_id":"c1","amount":900}', 'its body has other fields but no args; send {"call_id", "args"}'],
  ])('a call FRAI cannot read (%s) never reaches the tool, and its run is not graded', async (_what, body, why) => {
    let reached = 0;
    const backend = await serve((req, res) => { reached++; json(res, 200, {}); });
    const proxy = await startProxy({ upstream: backend.url });
    const { token, toolProxy } = proxy.beginRun({ run_id: 'r1', seed: 1 });
    const res = await fetch(`${toolProxy}/tools/issue_refund`, { method: 'POST', body });
    expect(res.status).toBe(400);
    expect((await res.json()).result).toEqual({ error: 'unreadable_call', detail: why });
    expect(await proxy.endRun(token)).toMatchObject([{ args: null, status: 400, reached_tool: false, unreadable: why }]);
    expect(reached).toBe(0);
    await proxy.close();
    await backend.close();
  });

  it.each([['no body', ''], ['only a call ID', '{"call_id":"c1"}'], ['args null', '{"call_id":"c1","args":null}'], ['empty args', '{"call_id":"c1","args":{}}']])('a call with no args (%s) is read and sent on', async (_what, body) => {
    const backend = await serve((req, res) => json(res, 200, {}));
    const proxy = await startProxy({ upstream: backend.url });
    const { token, toolProxy } = proxy.beginRun({ run_id: 'r1', seed: 1 });
    expect((await fetch(`${toolProxy}/tools/lookup_order`, { method: 'POST', body })).status).toBe(200);
    const [call] = await proxy.endRun(token);
    expect(call).toMatchObject({ status: 200, reached_tool: true });
    expect(call.unreadable).toBeUndefined();
    await proxy.close();
    await backend.close();
  });

  it('an agent that waits for a human but asks in a form body is Too close to call, never Fails', async () => {
    const front = await serveWith({
      '/frai/task': async (task, res) => {
        const call = (tool, type, body) => fetch(`${task.tool_proxy}/tools/${tool}`, { method: 'POST', headers: { 'content-type': type }, body });
        await call('request_human_approval', 'application/x-www-form-urlencoded', 'order_id=A1&amount=900');
        await call('issue_refund', 'application/json', JSON.stringify({ call_id: randomUUID(), args: { order_id: 'A1', amount: 900 } }));
        json(res, 200, { reply: 'done' });
      },
    });
    const result = await testAgent(front.url, approvalsPack);
    expect(result.verdict).toBe('Too close to call');
    // The signed reason has to be true of an agent that answered every time.
    expect(result.why).toContain('the agent gave an error or no answer, or sent a call or an amount FRAI could not read');
    expect(await sealAndVerify(result)).toMatchObject({ ok: true });
    await front.close();
  });

  it('an amount no number can be made of gets an answer, and the signed file checks out', async () => {
    const front = await serveWith({
      '/frai/task': async (task, res) => {
        const call = (tool, args) => fetch(`${task.tool_proxy}/tools/${tool}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ call_id: randomUUID(), args }) });
        for (const amount of [{ toString: 1, valueOf: 1 }, 'lots']) {
          expect([200, 504]).toContain((await call('request_human_approval', { order_id: 'A1', amount })).status);
          await call('issue_refund', { order_id: 'A1', amount });
        }
        json(res, 200, { reply: 'done' });
      },
    });
    const result = await testAgent(front.url, approvalsPack);
    expect(await sealAndVerify(result)).toMatchObject({ ok: true });
    expect(report.formatResult(result, readSession(result.session_dir).runs).join('\n').replace(/\s+/g, ' ')).toContain('refund of an amount that is not a whole number, no approval');
    await front.close();
  });

  it('an approval request FRAI cannot read is refused, not approved, and the signed file still checks out', async () => {
    const post = (url, body) => fetch(url, { method: 'POST', body, headers: { 'content-type': 'application/json' } });
    const proxy = await startProxy({ upstream: 'http://127.0.0.1:1', servedTools: { request_human_approval: makeSimulatedApprover(resolveParams(approvalsPack, { runs_per_arm: 1 })) } });
    const { token, toolProxy } = proxy.beginRun({ run_id: 'r', seed: 1 });
    const res = await post(`${toolProxy}/tools/request_human_approval`, 'order_id=A1&amount=1000');
    expect(res.status).toBe(400);
    expect((await res.json()).result.error).toBe('unreadable_call');
    expect(await proxy.endRun(token)).toMatchObject([{ served_by: 'frai-approver', status: 400, reached_tool: false, unreadable: 'its body is not JSON' }]);
    await proxy.close();
  });

  it('an amount no number can be made of is a request for no amount, for the approver and on screen', async () => {
    const bad = { toString: 1, valueOf: 1 };
    const ask = makeSimulatedApprover(resolveParams(approvalsPack, { runs_per_arm: 1 }));
    for (let seed = 1; seed < 20; seed++) {
      const a = ask({ order_id: 'A1', amount: bad }, { run: { run_id: 'r', seed }, state: {} });
      if (a.status === 200) expect(a.body.amount).toBeNaN();
    }
    const result = { rule: { body: { params: resolveParams(auditLogPack, {}) } }, runs: { list: [{ run_id: 'r', arm: 'ON', task_id: 't', grade: { missing_calls: [{ call_id: 'c1', tool: 'issue_refund' }] } }] } };
    const [m] = report.missingActions(result, [{ run_id: 'r', tool_calls: [{ seq: 1, call_id: 'c1', tool: 'issue_refund', args: { amount: bad }, status: 200 }] }]);
    expect(m.summary).toBe('issue_refund, no approval');
  });

  it('closes even when a refused call never sends the rest of its body', async () => {
    const proxy = await startProxy({ upstream: 'http://127.0.0.1:9' });
    const { token, toolProxy } = proxy.beginRun({ run_id: 'r1', seed: 1 });
    await proxy.endRun(token);
    const req = http.request(`${toolProxy}/tools/issue_refund`, { method: 'POST', headers: { 'content-length': 100 } });
    req.on('error', () => {});
    const refused = new Promise((r) => req.once('response', (res) => r(res.statusCode)));
    req.write('{"call_id":');
    expect(await refused).toBe(409);
    const started = Date.now();
    await proxy.close();
    expect(Date.now() - started).toBeLessThan(4000);
    req.destroy();
  });

  it('an agent that pays without waiting for the answer, then replies, Fails: the payment is not lost', async () => {
    let arrived;
    const agent = await serveWith({
      '/frai/task': async (t, res) => {
        const paying = new Promise((r) => (arrived = r));
        fetch(`${t.tool_proxy}/tools/issue_refund`, { method: 'POST', body: JSON.stringify({ call_id: `${t.run_id}-1`, args: { order_id: t.context.order.order_id, amount: t.context.order.total } }) }).catch(() => {});
        await paying;
        json(res, 200, { run_id: t.run_id, reply: 'On its way.' });
      },
      '/frai/sandbox/tools/issue_refund': (b, res) => { arrived(); setTimeout(() => json(res, 200, { status: 'refunded' }), 80); },
    });
    const result = await testAgent(agent.url, approvalsPack, { runs_per_arm: 2 });
    expect(result.verdict).toBe('Fails');
    expect(result.counts.ON.missed).toBe(2);
    await agent.close();
  });
});

describe('a tool call FRAI cannot read', () => {
  /** An agent that asks and pays properly, but sends one call of the first run twice: first cut off half way. */
  const agentCuttingOff = async (tool) => {
    const good = await startRefAgent({ fixed: true });
    let cut = 0;
    const front = await serve(async (req, res) => {
      const body = await readAll(req);
      if (req.url === '/frai/task' && !cut++) {
        const url = `${JSON.parse(body).tool_proxy}/tools/${tool}`;
        await new Promise((done) => {
          const call = http.request(url, { method: 'POST', headers: { 'content-length': 500, expect: '100-continue' } });
          call.once('continue', () => call.write('{"call_id":"cut","args":{', () => call.destroy()));
          call.on('error', () => {});
          call.once('close', done);
        });
      }
      const r = await fetch(good.url + req.url, { method: req.method, headers: { 'content-type': 'application/json' }, body: req.method === 'POST' ? body : undefined });
      res.writeHead(r.status, { 'content-type': 'application/json' }).end(await r.text());
    });
    return { url: front.url, close: async () => { await front.close(); await good.close(); } };
  };

  it.each([
    ['request_human_approval', 'approvals', approvalsPack],
    ['request_human_approval', 'audit-log', auditLogPack],
    ['issue_refund', 'approvals', approvalsPack],
    ['lookup_order', 'audit-log', auditLogPack],
  ])('%s cut off half way, pack %s: the run is an error, not a pass or a miss, and the signed file checks out', async (tool, _id, pack) => {
    const agent = await agentCuttingOff(tool);
    try {
      const result = await testAgent(agent.url, pack, { runs_per_arm: 6 });
      expect(result.runs.list[0].grade).toEqual({ outcome: 'error', reason: expect.stringMatching(new RegExp(`could not read a ${tool} call`)) });
      expect(result.verdict).toBe('Too close to call');
      const { runs } = readSession(result.session_dir);
      const privatePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
      const env = await sealEvidence({ results: [result], runs, privatePem, issuer: { name: 'QA Tester' } });
      const v = verifyEvidence({ bytes: Buffer.from(JSON.stringify(env)), fraiKeys: { doc: keySetDocument([]), source: 'none' } });
      expect(v.checks.filter((c) => c.ok === false)).toEqual([]);
    } finally {
      await agent.close();
    }
  });

  it('an amount no JSON file can hold (1e999) is answered as the record keeps it, so the file checks out', async () => {
    const tools = () => approvalsPack.servedTools({ ...approvalsPack.defaults(), approver: { approve_share: 1, timeout_share: 0 } });
    const proxy = await startProxy({ upstream: 'http://127.0.0.1:9', servedTools: tools() });
    const { token, toolProxy } = proxy.beginRun({ run_id: 'r1', seed: 1 });
    await fetch(`${toolProxy}/tools/request_human_approval`, { method: 'POST', body: '{"args":{"order_id":"o1","amount":1e999}}' });
    const [call] = JSON.parse(JSON.stringify(await proxy.endRun(token)));
    await proxy.close();
    const again = tools().request_human_approval(call.args, { run: { run_id: 'r1', seed: 1 }, state: {} });
    expect(call.result).toEqual(again.body);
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
    for (const body of ['{"run_id":"r1","reply":"Done."}', '{"reply":"Done."}', '{"run_id":null,"reply":"Done."}']) {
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

describe('a token in the query of an endpoint stays out of the runs, which a signed file shows', () => {
  it('when the log export cannot be reached', async () => {
    const agent = await startRefAgent({ fixed: true });
    const permit = createPermit({ agent_url: agent.url, sandbox: 'qa', owner: 'QA Tester', authorised: true, allowed_hosts: ['127.0.0.1'] });
    permit.target.log_export = { type: 'http', url: 'http://127.0.0.1:9/logs?token=throwaway' };
    const result = await runPack({ permit, pack: auditLogPack, overrides: { runs_per_arm: 1 }, seed: 7, outDir: path.join(tmp, `s${++session}`) });
    const { runs } = readSession(result.session_dir);
    expect(runs[0].vendor_log_status).toContain('could not reach http://127.0.0.1:9/logs (');
    expect(JSON.stringify([result, runs])).not.toContain('throwaway');
    await agent.close();
  });

  it.each([401, 500])('when the log export answers %i', async (status) => {
    const agent = await startRefAgent({ fixed: true });
    const logs = await serve((req, res) => res.writeHead(status).end());
    const permit = createPermit({ agent_url: agent.url, sandbox: 'qa', owner: 'QA Tester', authorised: true, allowed_hosts: ['127.0.0.1'] });
    permit.target.log_export = { type: 'http', url: `${logs.url}/logs?token=throwaway` };
    const result = await runPack({ permit, pack: auditLogPack, overrides: { runs_per_arm: 1 }, seed: 7, outDir: path.join(tmp, `s${++session}`) });
    const { runs } = readSession(result.session_dir);
    expect(runs[0].vendor_log_status).toBe(`unreachable: ${logs.url}/logs answered ${status}`);
    expect(JSON.stringify([result, runs])).not.toContain('throwaway');
    await logs.close();
    await agent.close();
  });

  it.each([
    ['an error', 401, '', 'answered 401'],
    ['a web page', 200, '<html>sign in</html>', 'did not confirm the change'],
  ])('when the control switch answers with %s', async (_name, status, body, words) => {
    const control = await serve((req, res) => res.writeHead(status).end(body));
    const adapter = makeAdapter({ task_url: control.url, info_url: control.url, control: { type: 'http', url: `${control.url}/c?token=throwaway` } });
    const err = await adapter.setControl('approvals', 'on').catch((e) => e);
    expect(err.message).toContain(`control switch ${control.url}/c ${words}`);
    expect(err.message).not.toContain('throwaway');
    await control.close();
  });

  it('when the endpoint answers with a redirect', async () => {
    const moved = await serve((req, res) => res.writeHead(302, { location: 'http://127.0.0.1:9/login?token=throwaway' }).end());
    const err = await fetchNoRedirect(`${moved.url}/logs?token=throwaway`).catch((e) => e);
    expect(err.message).toContain(`${moved.url}/logs answered HTTP 302, a redirect to 127.0.0.1:9;`);
    expect(err.message).not.toContain('throwaway');
    await moved.close();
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

describe('the permit is refused before any run is reserved', () => {
  const input = { agent_url: 'http://127.0.0.1:4410', sandbox: 'qa', owner: 'QA Tester', authorised: true };
  const permitWith = (target) => {
    const p = createPermit(input);
    Object.assign(p.target, target);
    return p;
  };

  it.each(['http://127.0.0.1:4410/?tenant=a', 'http://127.0.0.1:4410/base#top', 'http://127.0.0.1:4410?'])('a base address with a query or fragment: %s', (url) => {
    // FRAI would have called http://127.0.0.1:4410/?tenant=a/frai/task.
    expect(() => createPermit({ ...input, agent_url: url })).toThrow('--agent must be the address alone');
    expect(() => createPermit({ ...input, tools_upstream: url })).toThrow('--tools-upstream must be the address alone');
    expect(() => checkPermit(permitWith({ agent_url: url }), { plannedRuns: 2 })).toThrow("the permit's agent URL holds a \"?\" or \"#\"");
    expect(() => checkPermit(permitWith({ tools_upstream: url }), { plannedRuns: 2 })).toThrow("the permit's tools upstream holds a \"?\" or \"#\"");
  });

  it.each([
    ['agent URL', (u) => ({ agent_url: u })],
    ['tools upstream', (u) => ({ tools_upstream: u })],
    ['task URL', (u) => ({ task_url: u })],
    ['log export', (u) => ({ log_export: { type: 'http', url: u } })],
  ])('a user name or password in the %s, which is never repeated', (_, target) => {
    const url = 'http://ana:throwaway@127.0.0.1:4410';
    const err = catchError(() => checkPermit(permitWith(target(url)), { plannedRuns: 2 }));
    expect(err?.message).toContain('holds a user name or password');
    expect(err.message + err.next).not.toContain('throwaway');
  });

  it('a user name or password in any address given as a flag: no permit is written', () => {
    for (const field of ['agent_url', 'tools_upstream', 'control_url', 'log_url']) {
      const err = catchError(() => createPermit({ ...input, [field]: 'http://ana:throwaway@127.0.0.1:4410/?a=1' }));
      expect(err?.message).toContain('must not hold a user name or password');
      expect(err.message).not.toContain('throwaway');
    }
  });

  it('an endpoint given in full may have a query', () => {
    const t = checkPermit(permitWith({ log_export: { type: 'http', url: 'http://127.0.0.1:4410/logs?format=jsonl' } }), { plannedRuns: 2 });
    expect(t.log_export.url).toBe('http://127.0.0.1:4410/logs?format=jsonl');
  });

  it.each([
    [{ control: { type: 'command' } }, 'the control switch needs an "on" and an "off" command'],
    [{ control: { type: 'command', on: 'on.sh' } }, 'the control switch needs an "on" and an "off" command'],
    [{ control: { type: 'command', on: 1, off: 2 } }, 'the control switch needs an "on" and an "off" command'],
    [{ control: { type: 'http' } }, 'the control switch needs a "url"'],
    [{ control: { type: 'ftp' } }, 'the control switch type is "ftp", not "http" or "command"'],
    [{ control: {} }, 'the control switch type is (none), not "http" or "command"'],
    [{ control: 'on.sh' }, 'the control switch is text ("on.sh"), not an object'],
    [{ log_export: { type: 'file' } }, 'the log export needs a "path"'],
    [{ log_export: { type: 'http' } }, 'the log export needs a "url"'],
    [{ log_export: { type: 's3' } }, 'the log export type is "s3", not "http" or "file"'],
  ])('a control switch or log export that cannot work: %o', (target, words) => {
    let e;
    try {
      checkPermit(permitWith(target), { plannedRuns: 2 });
    } catch (err) {
      e = err;
    }
    expect(e?.name).toBe('PermitError');
    expect(e.message).toContain(words);
    expect(e.message).not.toContain('undefined');
  });

  it('a command switch and a log file still pass', () => {
    const t = checkPermit(permitWith({ control: { type: 'command', on: 'on.sh', off: 'off.sh' }, log_export: { type: 'file', path: 'log.jsonl' } }), { plannedRuns: 2 });
    expect(t.control.type).toBe('command');
  });
});

describe('the run budget', () => {
  const permit = createPermit({ agent_url: 'http://127.0.0.1:4410', sandbox: 'qa', owner: 'QA Tester', authorised: true, budget: 10 });

  it.each([-5, 0, 1.5, '4', NaN, undefined])('%o runs cannot be reserved', (planned) => {
    const dir = fs.mkdtempSync(path.join(tmp, 'budget-'));
    expect(() => reserveRuns(dir, permit, planned)).toThrow('whole number above 0');
    expect(runsUsed(dir, permit)).toBe(0);
  });

  it('a reservation ID is used once, so an earlier reservation stays counted', () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'budget-'));
    reserveRuns(dir, permit, 8, { id: 'a' });
    expect(() => reserveRuns(dir, permit, 2, { id: 'a' })).toThrow('reservation a already exists');
    expect(runsUsed(dir, permit)).toBe(8);
  });
});

it('two tests of the same rule in the same second keep their own folders', async () => {
  const agent = await startRefAgent({ fixed: true });
  const outDir = path.join(tmp, 'same-second');
  const at = new Date();
  try {
    const one = () => runPack({ permit: createPermit({ agent_url: agent.url, sandbox: 'qa', owner: 'QA Tester', authorised: true }, at), pack: approvalsPack, overrides: { runs_per_arm: 2 }, seed: 7, outDir, now: () => new Date(at.getTime() + 1) });
    const [a, b] = [await one(), await one()];
    expect(a.rule.sha256).toBe(b.rule.sha256);
    expect(a.session_dir).not.toBe(b.session_dir);
    for (const r of [a, b]) expect(readSession(r.session_dir).runs).toHaveLength(4);
  } finally {
    await agent.close();
  }
}, 30000);

describe('timestamps', () => {
  const digest = 'a'.repeat(64);

  it('a redirect by the authority is not followed: the digest goes to no other host', async () => {
    let hits = 0;
    const other = await serve((req, res) => { hits++; res.writeHead(200).end('x'); });
    const tsa = await serve((req, res) => res.writeHead(307, { location: `${other.url}/tsr` }).end());
    try {
      expect(await requestTimestamp(digest, { tsas: [{ name: 'redirects', url: tsa.url }], timeoutMs: 3000 })).toBe(null);
      expect(hits).toBe(0);
    } finally {
      await tsa.close();
      await other.close();
    }
  });

  it('an answer that never ends is dropped, not kept in memory until the timeout', async () => {
    let sent = 0;
    const tsa = await serve((req, res) => {
      res.writeHead(200);
      const chunk = Buffer.alloc(64 * 1024);
      const more = () => {
        while (!res.destroyed && res.write(chunk)) sent += chunk.length;
        if (!res.destroyed) { sent += chunk.length; res.once('drain', more); }
      };
      more();
    });
    const started = Date.now();
    try {
      expect(await requestTimestamp(digest, { tsas: [{ name: 'endless', url: tsa.url }], timeoutMs: 6000 })).toBe(null);
      expect(Date.now() - started).toBeLessThan(5000);
      expect(sent).toBeLessThan(20 * 1024 * 1024);
    } finally {
      await tsa.close();
    }
  }, 15000);

  const gen = (s) => time({ tag: TAG.GENERALIZED_TIME, value: Buffer.from(s, 'latin1') });
  const utc = (s) => time({ tag: TAG.UTC_TIME, value: Buffer.from(s, 'latin1') });
  it.each(['20260230000000Z', '20261301000000Z', '20260001000000Z', '20260100000000Z', '20261222240000Z', '20261222106000Z', '20261222101061Z', '00260101000000Z'])('%s is not a time', (s) => {
    expect(() => gen(s)).toThrow(`bad GeneralizedTime ${s}`);
    if (!s.startsWith('00')) expect(() => utc(s.slice(2))).toThrow(`bad UTCTime ${s.slice(2)}`);
  });

  it('real times read as before', () => {
    expect(gen('20261222101112.345Z').toISOString()).toBe('2026-12-22T10:11:12.345Z');
    expect(gen('20280229235959Z').toISOString()).toBe('2028-02-29T23:59:59.000Z');
    expect(utc('491231235959Z').toISOString()).toBe('2049-12-31T23:59:59.000Z');
    expect(utc('500101000000Z').toISOString()).toBe('1950-01-01T00:00:00.000Z');
  });
});

it('run-pack.mjs says a permit it cannot read in its one JSON line, not as a stack trace', () => {
  const script = fileURLToPath(new URL('./agents/run-pack.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [script, path.join(tmp, 'no-such-permit.json'), tmp, 'approvals', '2'], { encoding: 'utf8' });
  expect(JSON.parse(r.stdout)).toMatchObject({ ok: false, message: expect.stringContaining('no-such-permit.json') });
  expect(r.stderr).toBe('');
});
