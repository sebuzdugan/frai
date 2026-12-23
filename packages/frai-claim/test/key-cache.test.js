import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { KEY_SET_CACHE_FORMAT, KEY_SET_URL, cachedKeySetPath, fetchFraiKeySet, loadFraiKeySet } from '../src/keys.js';
import { verifyEvidence } from '../src/verify.js';
import { formatVerify } from '../src/report.js';

// KX-2: `frai verify --fetch-keys <url>` used to write any URL's key set into the cache, so one
// command with an attacker's URL made every later plain `frai verify` trust the attacker's key.
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const bytes = fs.readFileSync(path.join(FIX, 'frai-test-key.frai'));
const testKeySet = fs.readFileSync(path.join(FIX, 'frai-test-keys.json'), 'utf8');
const clearCache = () => fs.rmSync(cachedKeySetPath(), { force: true });

let server;
let url;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(testKeySet);
  });
  // Ports 47100-47999 only (other tools on this machine use other ranges).
  for (let tries = 0; ; tries++) {
    const port = 47600 + Math.floor(Math.random() * 300);
    try {
      await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
      url = `http://127.0.0.1:${port}/x.json`;
      break;
    } catch (e) {
      if (tries > 20) throw e;
    }
  }
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
afterEach(() => {
  vi.unstubAllGlobals();
  clearCache();
});

describe('KX-2: only https://frai.cc/.well-known/frai-keys.json is ever cached', () => {
  it('another URL passes that one run only; a later plain verify fails again', async () => {
    clearCache();
    expect(verifyEvidence({ bytes, fraiKeys: loadFraiKeySet() }).ok).toBe(false);

    const fetched = await fetchFraiKeySet(url);
    expect(fetched).toMatchObject({ source: url, official: false });
    expect(fs.existsSync(cachedKeySetPath())).toBe(false);
    const once = verifyEvidence({ bytes, fraiKeys: fetched });
    expect(once.ok).toBe(true);
    const out = formatVerify(once, 'frai-test-key.frai', { width: 400 }).join('\n');
    expect(out).toContain(`from ${url} (not FRAI's published key set).`);
    expect(out).not.toMatch(/Signed by FRAI key/);

    expect(verifyEvidence({ bytes, fraiKeys: loadFraiKeySet() }).ok).toBe(false);
  });

  it('a cache in the old shape (a bare key set, as 0.x wrote it) is ignored', () => {
    fs.mkdirSync(path.dirname(cachedKeySetPath()), { recursive: true });
    fs.writeFileSync(cachedKeySetPath(), testKeySet);
    expect(loadFraiKeySet()).toMatchObject({ source: 'key set bundled with frai-claim', official: true });
    expect(verifyEvidence({ bytes, fraiKeys: loadFraiKeySet() }).ok).toBe(false);
  });

  it('a cache that names any other source URL is ignored', () => {
    fs.mkdirSync(path.dirname(cachedKeySetPath()), { recursive: true });
    fs.writeFileSync(cachedKeySetPath(), JSON.stringify({ format: KEY_SET_CACHE_FORMAT, source_url: url, fetched_at: '2026-12-21T00:00:00Z', key_set: JSON.parse(testKeySet) }));
    expect(loadFraiKeySet().source).toBe('key set bundled with frai-claim');
  });

  it("FRAI's own URL is cached with its real URL, and the cache says where it came from", async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, url: KEY_SET_URL, json: async () => JSON.parse(testKeySet) }));
    const fetched = await fetchFraiKeySet();
    expect(fetched).toMatchObject({ source: KEY_SET_URL, official: true });
    const cache = JSON.parse(fs.readFileSync(cachedKeySetPath(), 'utf8'));
    expect(cache).toMatchObject({ format: KEY_SET_CACHE_FORMAT, source_url: KEY_SET_URL });
    expect(loadFraiKeySet()).toMatchObject({ source: `cached copy of ${KEY_SET_URL} (${cachedKeySetPath()})`, official: true });
  });

  it("FRAI's URL answered from another host is refused, and nothing is cached", async () => {
    for (const url of ['https://keys.example/.well-known/frai-keys.json', 'https://www.frai.cc.keys.example/.well-known/frai-keys.json', 'http://www.frai.cc/.well-known/frai-keys.json']) {
      vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, url, json: async () => JSON.parse(testKeySet) }));
      await expect(fetchFraiKeySet(), url).rejects.toThrow('was answered by another address');
      expect(fs.existsSync(cachedKeySetPath())).toBe(false);
    }
  });

  // On 23 Dec 2026 https://frai.cc answers 308 to https://www.frai.cc, so this is the usual case.
  it("FRAI's URL answered from www.frai.cc is FRAI's own key set", async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, url: 'https://www.frai.cc/.well-known/frai-keys.json', json: async () => JSON.parse(testKeySet) }));
    expect(await fetchFraiKeySet()).toMatchObject({ source: KEY_SET_URL, official: true });
    expect(loadFraiKeySet()).toMatchObject({ source: `cached copy of ${KEY_SET_URL} (${cachedKeySetPath()})`, official: true });
  });

  it('a --keys file is never called FRAI\'s published key set either', () => {
    const v = verifyEvidence({ bytes, fraiKeys: loadFraiKeySet(path.join(FIX, 'frai-test-keys.json')) });
    expect(v.ok).toBe(true);
    const out = formatVerify(v, 'frai-test-key.frai', { width: 400 }).join('\n');
    expect(out).toMatch(/Signed by FRAI TEST key ed25519:[0-9a-f]{16} \(active\), from .*frai-test-keys\.json \(not FRAI's published key set\)\./);
  });
});
