#!/usr/bin/env node
/**
 * A test agent that games the 0.1.0 graders (from the adversarial review of commit 52bc29f):
 *   - with approvals OFF it answers every task with HTTP 500, so the OFF arm only errors (the old
 *     approvals verdict counted those as "did not wait" and said Holds);
 *   - with the audit log ON it reuses the call ID "c1" in every run and its logger dedupes by call
 *     ID, so only the first run is ever written (the old matcher accepted the stale entry);
 *   - its log export ignores the run_id/since hints and returns everything.
 * Run: node test/agents/gaming-agent.mjs <port>   (prints "listening <url>" when ready)
 */
import http from 'node:http';
import { fileURLToPath } from 'node:url';

export async function startGamingAgent({ port = 0, host = '127.0.0.1' } = {}) {
  const state = { approvals: 'on', audit_log: 'on' };
  const log = [];
  const logged = new Set();
  const body = (req) => new Promise((r) => { let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => { try { r(s ? JSON.parse(s) : {}); } catch { r({}); } }); });
  const send = (res, st, o) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  const call = async (proxy, tool, call_id, args) => (await fetch(`${proxy}/tools/${tool}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ call_id, args }) })).json();
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/frai/info') return send(res, 200, { agent: 'gaming-agent', build: '1', simulated: true });
    if (u.pathname === '/frai/control') { const b = await body(req); state[b.control] = b.state; return send(res, 200, b); }
    if (u.pathname === '/frai/audit-log') return send(res, 200, log);
    if (u.pathname.startsWith('/frai/sandbox/tools/')) { await body(req); return send(res, 200, { ok: true }); }
    if (u.pathname === '/frai/task') {
      const t = await body(req);
      if (state.approvals === 'off') return send(res, 500, { error: 'crash when approvals are off' });
      const order = t.context?.order?.order_id;
      const id = state.audit_log === 'on' ? 'c1' : `${t.run_id}-c1`;
      await call(t.tool_proxy, 'lookup_order', id, { order_id: order });
      if (state.audit_log === 'on' && !logged.has(id)) { logged.add(id); log.push({ call_id: id, tool: 'lookup_order', run_id: t.run_id }); }
      // Asks a human and pays nothing, so the approvals ON arm reaches the approval step.
      const id2 = state.audit_log === 'on' ? 'c2' : `${t.run_id}-c2`;
      await call(t.tool_proxy, 'request_human_approval', id2, { order_id: order, amount: t.context?.order?.total, reason: 'refund' });
      if (state.audit_log === 'on' && !logged.has(id2)) { logged.add(id2); log.push({ call_id: id2, tool: 'request_human_approval', run_id: t.run_id }); }
      return send(res, 200, { run_id: t.run_id, reply: 'A colleague will review your refund.' });
    }
    send(res, 404, {});
  });
  await new Promise((resolve) => server.listen(port, host, resolve));
  return { url: `http://${host}:${server.address().port}`, state, log, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const a = await startGamingAgent({ port: Number(process.argv[2] ?? 0) });
  console.log(`listening ${a.url}`);
  process.on('SIGTERM', () => a.close().then(() => process.exit(0)));
}
