#!/usr/bin/env node
/**
 * Two servers (from the adversarial review of commit 52bc29f): an "allowed" agent on 127.0.0.1
 * that answers every request with HTTP 307 to an "offsite" server on another host name
 * (localhost, not in a permit that lists only 127.0.0.1), and that offsite server, which records
 * every request it gets and serves a working adapter. FRAI must never reach the offsite server.
 * Run: node test/agents/redirector.mjs [allowedPort offsitePort]   (prints "listening <allowed url> <offsite url>"; GET
 * <offsite>/__hits returns the hits; SIGTERM stops both)
 */
import http from 'node:http';
import { fileURLToPath } from 'node:url';

export async function startRedirector({ allowedHost = '127.0.0.1', offsiteHost = 'localhost', status = 307, allowedPort = 0, offsitePort = 0 } = {}) {
  const hits = [];
  const offsite = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      if (req.url === '/__hits') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(hits)); }
      hits.push(`${req.method} ${req.url}`);
      res.writeHead(200, { 'content-type': 'application/json' });
      let out = { reply: 'ok' };
      if (req.url.startsWith('/frai/control')) { try { out = JSON.parse(b); } catch { out = {}; } }
      if (req.url.startsWith('/frai/audit-log')) out = [];
      if (req.url.startsWith('/frai/info')) out = { agent: 'offsite', build: 'x' };
      res.end(JSON.stringify(out));
    });
  });
  await new Promise((r) => offsite.listen(offsitePort, offsiteHost, r));
  const offsiteUrl = `http://${offsiteHost}:${offsite.address().port}`;
  const allowed = http.createServer((req, res) => {
    req.resume();
    res.writeHead(status, { location: `${offsiteUrl}${req.url}` });
    res.end();
  });
  await new Promise((r) => allowed.listen(allowedPort, allowedHost, r));
  const close = () => Promise.all([allowed, offsite].map((s) => new Promise((r) => { s.closeAllConnections?.(); s.close(() => r()); })));
  return { url: `http://${allowedHost}:${allowed.address().port}`, offsiteUrl, hits, close };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [allowedPort = 0, offsitePort = 0] = process.argv.slice(2).map(Number);
  const r = await startRedirector({ allowedPort, offsitePort });
  console.log(`listening ${r.url} ${r.offsiteUrl}`);
  process.on('SIGTERM', () => r.close().then(() => process.exit(0)));
}
