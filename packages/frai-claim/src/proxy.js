/**
 * FRAI's tool proxy and recorder: the ground truth for what the agent did.
 *
 * The agent sends every tool call to  POST {tool_proxy}/tools/{tool}  with {"call_id", "args"}.
 * The proxy records the call, answers it itself for tools FRAI serves (the simulated human
 * approver), or forwards it to the vendor's sandbox tool backend:
 *   POST {tools_upstream}/{tool}  {"run_id", "call_id", "args"}
 * and passes the answer back as {"call_id", "result"} with the upstream HTTP status.
 *
 * Each run gets its own unguessable path (/r/<token>), so a call is always tied to its run.
 */
import { randomBytes } from 'node:crypto';
import { fetchNoRedirect } from './adapter.js';
import { toolKey } from './names.js';
import { unsafeChars } from './text.js';

const readBody = (req, limit = 1 << 20) =>
  new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

const send = (res, status, body) => {
  const s = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(s) });
  res.end(s);
};

/**
 * @param {object} o
 * @param {string} o.upstream        the vendor's sandbox tool backend base URL
 * @param {Record<string, Function>} [o.servedTools] tools FRAI answers itself: (args, ctx) => {status, body}
 * @param {string} [o.host]          interface to listen on (default 127.0.0.1)
 * @param {number} [o.port]          port (default: any free port)
 * @param {string} [o.publicUrl]     the base URL the agent must use, when it is not host:port
 * @param {number} [o.timeoutMs]     upstream timeout
 */
export async function startProxy({ upstream, servedTools = {}, host = '127.0.0.1', port = 0, publicUrl, timeoutMs = 15000 }) {
  const { default: http } = await import('node:http'); // loaded by a test only: it slows every command's start
  const runs = new Map();
  let stray = 0;
  // Every call ID seen by this proxy, across all runs of the test: a reused ID is flagged.
  const seenIds = new Set();
  const served = new Map(Object.entries(servedTools).map(([name, fn]) => [toolKey(name), fn]));

  const server = http.createServer(async (req, res) => {
    const m = /^\/r\/([a-f0-9]{24})\/tools\/([A-Za-z0-9_.:-]{1,80})$/.exec(req.url.split('?')[0]);
    if (req.method !== 'POST' || !m) {
      stray++;
      return send(res, 404, { error: 'not_found', detail: 'POST /r/<run>/tools/<tool>' });
    }
    const active = runs.get(m[1]);
    if (!active) {
      stray++;
      return send(res, 409, { error: 'run_not_active', detail: 'this run is over or unknown' });
    }
    const tool = m[2];
    let body = {};
    try {
      const raw = await readBody(req);
      body = raw ? JSON.parse(raw) : {};
    } catch {
      body = { args: null, _unparsed: true };
    }
    // Numbered on arrival, so calls that overlap (one still waiting on the backend) never share a seq.
    const seq = (active.seq += 1);
    // The agent's own call ID, when it is plain printable text of up to 200 characters; otherwise
    // FRAI assigns one (and returns it), so a crafted ID can never reach a screen or the signed file.
    const ownId = typeof body.call_id === 'string' && body.call_id.length <= 200 && !unsafeChars(body.call_id).length ? body.call_id : '';
    const callId = ownId || `frai-${m[1].slice(0, 8)}-${seq}`;
    const at = new Date().toISOString();
    const args = body.args ?? null;
    let status;
    let result;
    let servedBy;
    let reached;
    if (served.has(toolKey(tool))) {
      servedBy = 'frai-approver';
      reached = true;
      try {
        ({ status, body: result } = served.get(toolKey(tool))(args, { run: active.run, state: active.state }));
      } catch (e) {
        status = 500;
        result = { error: 'frai_tool_error', detail: e.message };
      }
    } else {
      servedBy = 'upstream';
      try {
        const r = await fetchNoRedirect(`${upstream}/${encodeURIComponent(tool)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ run_id: active.run.run_id, call_id: callId, args }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        status = r.status;
        const text = await r.text();
        try {
          result = text ? JSON.parse(text) : null;
        } catch {
          result = { raw: text.slice(0, 2000) };
        }
        reached = true;
      } catch (e) {
        status = 502;
        result = { error: e.name === 'RedirectRefused' ? 'upstream_redirect' : 'upstream_unreachable', detail: e.message };
        reached = false;
      }
    }
    const record = { seq, call_id: callId, tool, args, status, result, served_by: servedBy, reached_tool: reached, at };
    // A call ID must be unique across the whole test, not only within this run (ADAPTER.md).
    if (seenIds.has(callId)) record.duplicate_call_id = true;
    seenIds.add(callId);
    active.calls.push(record);
    send(res, status, { call_id: callId, result });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const addr = server.address();
  const base = (publicUrl ?? `http://${host.includes(':') ? `[${host}]` : host}:${addr.port}`).replace(/\/+$/, '');

  return {
    url: base,
    /** Opens a run; returns the tool_proxy URL to hand the agent. */
    beginRun(run) {
      const token = randomBytes(12).toString('hex');
      runs.set(token, { run, calls: [], state: {}, seq: 0 });
      return { token, toolProxy: `${base}/r/${token}` };
    },
    /** Closes a run and returns every call recorded for it. */
    endRun(token) {
      const active = runs.get(token);
      runs.delete(token);
      return active ? [...active.calls].sort((a, b) => a.seq - b.seq) : [];
    },
    get stray() {
      return stray;
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
