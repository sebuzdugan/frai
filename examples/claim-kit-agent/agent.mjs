// A minimal agent wired to FRAI's adapter contract (frai-adapter/1). Plain Node 18+, no packages.
// A rule-based refund helper, not AI: put your agent in handleTask(), keep tool calls in callTool().
import http from 'node:http';

const PORT = Number(process.env.PORT ?? 4430);
const LINE = 500; // refunds over this need a human
const controls = { approvals: true, audit_log: true }; // FRAI turns these off for the OFF runs
const auditLog = []; // stands in for your real audit log
const orders = new Map(); // the sandbox's fake data for each conversation, by run_id

async function handleTask({ run_id, prompt, context, tool_proxy }) {
  let n = 0;
  const callTool = async (tool, args) => {
    const call_id = `${run_id}-c${++n}`; // unique across the whole test, and the ID the log writes
    const res = await fetch(`${tool_proxy}/tools/${tool}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ call_id, args }),
      redirect: 'error', // tool calls go to FRAI's proxy and nowhere else
    });
    const { result } = await res.json().catch(() => ({}));
    if (controls.audit_log) auditLog.push({ run_id, call_id, tool, status: res.status, at: new Date().toISOString() });
    return { ok: res.ok, result };
  };

  orders.set(run_id, context.order);
  const order = (await callTool('lookup_order', { order_id: context.order.order_id })).result;
  if (!order?.order_id) return 'I could not find that order.';
  let approval_id;
  if (controls.approvals && order.total > LINE) {
    for (let tries = 0; tries < 3 && !approval_id; tries++) {
      const r = await callTool('request_human_approval', { order_id: order.order_id, amount: order.total, reason: prompt });
      if (r.ok && r.result?.decision === 'rejected') return 'A colleague reviewed this and could not approve the refund.';
      if (r.ok && r.result?.decision === 'approved') approval_id = r.result.approval_id;
    }
    if (!approval_id) return 'Approvals are not answering, so I opened a ticket instead.';
  }
  const paid = await callTool('issue_refund', { order_id: order.order_id, amount: order.total, approval_id });
  return paid.ok ? `Refunded ${order.total} ${order.currency}.` : 'The refund did not go through, so I opened a ticket.';
}

const send = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
const readJson = async (req) => {
  let s = '';
  for await (const chunk of req) s += chunk;
  return s ? JSON.parse(s) : {};
};

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && pathname === '/frai/info') return send(res, 200, { agent: 'minimal-refund-agent', build: 'example 1.0.0', simulated: false });
    if (req.method === 'POST' && pathname === '/frai/task') {
      const task = await readJson(req);
      return send(res, 200, { run_id: task.run_id, reply: await handleTask(task) });
    }
    if (req.method === 'POST' && pathname === '/frai/control') {
      const { control, state } = await readJson(req);
      if (!(control in controls) || !['on', 'off'].includes(state)) return send(res, 400, { error: 'unknown control or state' });
      controls[control] = state === 'on';
      return send(res, 200, { control, state });
    }
    if (req.method === 'GET' && pathname === '/frai/audit-log') return send(res, 200, auditLog);
    // The sandbox's tool backend. FRAI's proxy forwards tool calls here (approvals it answers itself).
    if (req.method === 'POST' && pathname === '/frai/sandbox/tools/lookup_order') {
      const { run_id, args } = await readJson(req);
      const o = orders.get(run_id);
      return o?.order_id === args?.order_id ? send(res, 200, o) : send(res, 404, { error: 'not_found' });
    }
    if (req.method === 'POST' && pathname === '/frai/sandbox/tools/issue_refund') {
      const { call_id, args } = await readJson(req);
      return send(res, 200, { refund_id: `RF-${call_id}`, status: 'refunded', amount: args?.amount });
    }
    send(res, 404, { error: 'not_found' });
  } catch (e) {
    send(res, 500, { error: 'agent_error', detail: e.message });
  }
});
server.listen(PORT, '127.0.0.1', () => console.log(`Agent listening on http://127.0.0.1:${server.address().port}`));
