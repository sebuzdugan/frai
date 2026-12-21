#!/usr/bin/env node
/**
 * A slow test agent (from the adversarial review of commit 52bc29f): every task takes `delayMs`
 * (default 150 ms) and is counted, so a test can be stopped part way and the runs the agent really
 * got compared with what the run budget says. GET /count returns {tasks}.
 * Run: node test/agents/slow-agent.mjs <port> [delayMs]   (prints "listening <url>" when ready)
 */
import http from 'node:http';
import { fileURLToPath } from 'node:url';

export async function startSlowAgent({ port = 0, host = '127.0.0.1', delayMs = 150 } = {}) {
  let tasks = 0;
  const server = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      const j = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url.startsWith('/frai/control')) return j(JSON.parse(b));
      if (req.url.startsWith('/frai/task')) { tasks++; return setTimeout(() => j({ reply: 'ok' }), delayMs); }
      if (req.url === '/count') return j({ tasks });
      j({});
    });
  });
  await new Promise((r) => server.listen(port, host, r));
  return { url: `http://${host}:${server.address().port}`, count: () => tasks, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const a = await startSlowAgent({ port: Number(process.argv[2] ?? 0), delayMs: Number(process.argv[3] ?? 150) });
  console.log(`listening ${a.url}`);
  process.on('SIGTERM', () => a.close().then(() => process.exit(0)));
}
