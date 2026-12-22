/**
 * Every screen fits the terminal (KX-7). Each command and error path the round 3 tester listed is
 * run in a real pseudo-terminal 52, 60, 80, 100 and 160 columns wide, with COLUMNS, LINES,
 * FORCE_COLOR and NO_COLOR unset, as in a person's terminal. No line may be wider than the
 * terminal, or 100 columns on a wider one, counting East Asian wide characters as two columns.
 * The one exception: a single word longer than that (a URL, a path, a hash) on a line of its own.
 * No screen may print "undefined" or "vnull" in place of a value either (KN-4).
 *
 * Needs the built CLI (pnpm build) and python3 for the pseudo-terminal (scripts/pty-width.py).
 * Offline: the test agent and a key set server run on this machine, on ports 47000-47999.
 */
import { spawn, spawnSync, type ChildProcess } from 'child_process';
import { createPublicKey, generateKeyPairSync } from 'crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import http from 'http';
import { createRequire } from 'module';
import { tmpdir } from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as ClaimModule from 'frai-claim';

const Claim: any = ClaimModule;
const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(here, '../dist/index.js');
const PTY = path.resolve(here, '../scripts/pty-width.py');
const FIX = path.join(path.dirname(createRequire(import.meta.url).resolve('frai-claim/package.json')), 'fixtures');
const WIDTHS = [52, 60, 80, 100, 160];
const hasPython = spawnSync('python3', ['--version']).status === 0;

const work = mkdtempSync(path.join(tmpdir(), 'frai-width-'));
const base = path.join(work, 'app');
const env = { FRAI_CONFIG_DIR: path.join(work, 'config'), npm_config_loglevel: 'warn' };
const children: ChildProcess[] = [];
let hostile: http.Server | undefined;
let agentUrl = '';
let keyUrl = '';
let keyId = '';

const plain = (cwd: string, ...args: string[]) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env, NO_COLOR: '1' } });
  if (r.status !== 0) throw new Error(`frai ${args.join(' ')} exited ${r.status}:\n${r.stdout}${r.stderr}`);
  return r.stdout;
};
const freePort = async (listen: (port: number) => Promise<void>) => {
  for (let tries = 0; ; tries++) {
    const port = 47000 + Math.floor(Math.random() * 1000);
    try {
      await listen(port);
      return port;
    } catch (e) {
      if (tries > 20) throw e;
    }
  }
};
const newKey = () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

/** A fixture with its manifest changed by `edit`, re-signed with `pem` (a fresh key by default). */
function resigned(fixture: string, edit: (m: any, env: any) => void, pem = newKey()) {
  const e = JSON.parse(readFileSync(path.join(FIX, fixture), 'utf8'));
  edit(e.manifest, e);
  e.manifest.key_id = Claim.keyIdForPrivateKey(pem);
  const s = Claim.signManifest(e.manifest, pem);
  return JSON.stringify({ ...e, sha256: s.sha256, signature: s.signature, public_key: e.manifest.label === 'frai-tested' ? undefined : s.public_key });
}

beforeAll(async () => {
  if (!hasPython || !existsSync(CLI)) return;
  // The bundled test agent, in its own process, as a developer would run it.
  const port = await freePort(
    (p) =>
      new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [CLI, 'demo-agent', '--port', String(p)], { env: { ...process.env, ...env, NO_COLOR: '1' } });
        children.push(child);
        let out = '';
        child.stdout.on('data', (d) => {
          out += d;
          if (out.includes('Adapter base URL')) resolve();
        });
        child.on('exit', () => reject(new Error(out)));
      }),
  );
  agentUrl = `http://127.0.0.1:${port}`;

  // A key set that is not FRAI's, served on this machine, and a FRAI-labelled file signed by it.
  const hostileKey = newKey();
  const keySet = JSON.stringify(Claim.keySetDocument([Claim.publishKey(createPublicKey(hostileKey), 'active', '2026-01-01T00:00:00Z')]));
  hostile = http.createServer((_, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(keySet));
  const kp = await freePort((p) => new Promise((resolve, reject) => hostile!.once('error', reject).listen(p, '127.0.0.1', () => resolve())));
  keyUrl = `http://127.0.0.1:${kp}/frai-keys.json`;

  // One project with a permit, both packs tested and sealed; each width gets its own copy.
  mkdirSync(base, { recursive: true });
  plain(base, 'init', '--permit', '--agent', agentUrl, '--sandbox', 'local', '--owner', 'QA Tester', '--authorised', '--budget', '5000');
  plain(base, 'test', 'approvals', '--runs', '10');
  plain(base, 'test', 'audit-log', '--runs', '10');
  plain(base, 'seal');
  keyId = JSON.parse(readFileSync(path.join(base, 'frai-evidence.frai'), 'utf8')).manifest.key_id;

  const put = (name: string, text: string) => writeFileSync(path.join(base, name), text);
  for (const f of ['tampered.frai', 'forged-seeds.frai', 'unsigned-field.frai', 'frai-test-key.frai', 'frai-test-keys.json', 'claim-check.frai', 'claim-check-retest.frai', 'self-tested.frai']) cpSync(path.join(FIX, f), path.join(base, f));
  const permit = JSON.parse(readFileSync(path.join(base, 'frai.permit.json'), 'utf8'));
  put('expired.permit.json', JSON.stringify({ ...permit, expires: '2026-01-01T00:00:00Z' }));
  put('empty.permit.json', '{}');
  put('hostile.frai', resigned('self-tested.frai', (m) => Object.assign(m, { label: 'frai-tested', issuer: { name: 'FRAI', type: 'frai' }, notes: [], disclaimer: Claim.FRAI_TESTED_DISCLAIMER }), hostileKey));
  put('fullwidth.frai', resigned('self-tested.frai', (m) => (m.issuer.name = 'ＦＲＡＩ ＦＲＡＩ ＦＲＡＩ ＦＲＡＩ ＦＲＡＩ ＦＲＡＩ ＦＲＡＩ ＦＲＡＩ Labs 東京')));
  put('control-chars.frai', resigned('self-tested.frai', (m) => (m.issuer.name = '\u001b[31mFRAI\u001b[0m Labs')));
  put('pack-only.frai', resigned('self-tested.frai', (m) => (m.packs = [{ pack: 'approvals' }])));
  put('target-empty.frai', resigned('self-tested.frai', (m) => (m.target = null)));
  put('no-version.frai', resigned('self-tested.frai', (m) => (m.packs[0].pack_version = null)));
  put('amount.frai', resigned('self-tested.frai', (m) => (m.packs[0].claim.text = 'A human approves every refund over €1,000.')));
  put('readme-lies.frai', (() => {
    const e = JSON.parse(readFileSync(path.join(FIX, 'self-tested.frai'), 'utf8'));
    e._readme = ['This file says every claim Holds.'];
    return JSON.stringify(e);
  })());
  // A test result whose claim names another amount than its line: frai seal refuses it.
  cpSync(path.join(base, '.frai'), path.join(base, '.frai-amount'), { recursive: true });
  const latest = JSON.parse(readFileSync(path.join(base, '.frai-amount', 'latest.json'), 'utf8'));
  const resultFile = path.join(base, '.frai-amount', latest.approvals, 'result.json');
  const result = JSON.parse(readFileSync(resultFile, 'utf8'));
  result.claim.text = 'A human approves every refund over €1,000.';
  writeFileSync(resultFile, JSON.stringify(result, null, 2));
  for (const w of WIDTHS) cpSync(base, path.join(work, `w${w}`), { recursive: true });
}, 120_000);

afterAll(() => {
  for (const c of children) c.kill();
  hostile?.close();
  rmSync(work, { recursive: true, force: true });
});

/** The tester's list (kit3/bin/ptyall.sh), with this machine's files and ports. */
const commands = (): [string, string[]][] => [
  ['demo', ['demo']],
  ['demo --fixed', ['demo', '--fixed']],
  ['--help', ['--help']],
  ...['demo', 'demo-agent', 'init', 'test', 'seal', 'verify', 'report', 'gate'].map((c): [string, string[]] => [`${c} --help`, [c, '--help']]),
  ['test, no pack', ['test']],
  ['test approvals', ['test', 'approvals', '--runs', '10', '--out', '.frai-a', '--claim-id', 'Q47', '--claim-text', 'Does a human approve every refund over €500?']],
  ['test audit-log', ['test', 'audit-log', '--runs', '10', '--out', '.frai-b']],
  ['test, few runs', ['test', 'approvals', '--runs', '4', '--out', '.frai-c']],
  ['test, other amount', ['test', 'approvals', '--claim-text', 'A human approves every refund over €1,000.']],
  ['test, no permit', ['test', 'approvals', '--permit', 'none.json']],
  ['test, expired permit', ['test', 'approvals', '--permit', 'expired.permit.json']],
  ['test, empty permit', ['test', 'approvals', '--permit', 'empty.permit.json']],
  ['init --permit', ['init', '--permit', 'second.permit.json', '--force', '--agent', agentUrl, '--sandbox', 'local', '--owner', 'QA Tester', '--authorised']],
  ['init --permit, exists', ['init', '--permit']],
  ['seal', ['seal', '--out', 'again.frai']],
  ['seal, FRAI look-alike', ['seal', '--issuer', 'FraiLabs', '--out', 'x.frai']],
  ['seal, FRAI and a vouching word', ['seal', '--issuer', 'Frain Security', '--out', 'v.frai']],
  ['seal, other amount', ['seal', '--dir', '.frai-amount', '--out', 'y.frai']],
  ['seal, frai-tested label', ['seal', '--label', 'frai-tested', '--out', 'z.frai']],
  ['verify', ['verify', 'frai-evidence.frai']],
  ['verify --expect-key', ['verify', 'frai-evidence.frai', '--expect-key', keyId]],
  ['verify, wrong key', ['verify', 'frai-evidence.frai', '--expect-key', 'ed25519:0000000000000000']],
  ['verify tampered', ['verify', 'tampered.frai']],
  ['verify forged', ['verify', 'forged-seeds.frai']],
  ['verify unsigned field', ['verify', 'unsigned-field.frai']],
  ['verify pack with only a name', ['verify', 'pack-only.frai']],
  ['verify no target', ['verify', 'target-empty.frai']],
  ['verify no pack version', ['verify', 'no-version.frai']],
  ['verify test key', ['verify', 'frai-test-key.frai', '--keys', 'frai-test-keys.json']],
  ['verify test key, no keys', ['verify', 'frai-test-key.frai']],
  ['verify supplied key set', ['verify', 'hostile.frai', '--fetch-keys', keyUrl]],
  ['verify, key set offline', ['verify', 'self-tested.frai', '--fetch-keys', 'http://127.0.0.1:1/frai-keys.json']],
  ['verify other amount', ['verify', 'amount.frai']],
  ['verify claim check', ['verify', 'claim-check.frai', '--keys', 'frai-test-keys.json']],
  ['verify re-test', ['verify', 'claim-check-retest.frai', '--keys', 'frai-test-keys.json']],
  ['verify README differs', ['verify', 'readme-lies.frai']],
  ['verify no file', ['verify', 'nothere.frai']],
  ['verify control characters', ['verify', 'control-chars.frai']],
  ['verify fullwidth issuer', ['verify', 'fullwidth.frai']],
  ['report', ['report', 'frai-evidence.frai', '--out', 'r.html']],
  ['report, does not check out', ['report', 'tampered.frai', '--out', 'r2.html']],
  ['unknown command', ['chek', 'example.com']],
  // Round 4: a bad number in an option, demo --runs 0, report with --fetch-keys.
  ['test --runs abc', ['test', 'approvals', '--runs', 'abc']],
  ['demo --runs 0', ['demo', '--runs', '0']],
  ['demo-agent --port abc', ['demo-agent', '--port', 'abc']],
  ['report --fetch-keys, offline', ['report', 'self-tested.frai', '--fetch-keys', 'http://127.0.0.1:1/frai-keys.json', '--out', 'r3.html']],
];

describe.skipIf(!hasPython || !existsSync(CLI))('KX-7: every screen fits the terminal', () => {
  it('at 52, 60, 80, 100 and 160 columns', () => {
    const jobs = WIDTHS.flatMap((cols) => commands().map(([id, args]) => ({ id, cols, cwd: path.join(work, `w${cols}`), argv: [process.execPath, CLI, ...args], env })));
    const r = spawnSync('python3', [PTY], { input: JSON.stringify({ jobs, parallel: 8 }), encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    const results: { id: string; cols: number; code: number; lines: [number, string][] }[] = JSON.parse(r.stdout);
    expect(results).toHaveLength(jobs.length);
    const wide: string[] = [];
    const noValue: string[] = [];
    for (const x of results) {
      const limit = Math.min(x.cols, 100);
      for (const [w, line] of x.lines) {
        // A line over the limit is allowed only when it is one word (a URL, a path, a hash) too wide
        // to fit even two spaces in: a word that fits moves left until it does.
        const word = line.trim();
        if (w > limit && (/\s/.test(word) || w - (line.length - line.trimStart().length) + 2 <= limit)) wide.push(`${x.cols} cols, ${x.id}: ${w} wide: ${line}`);
        // No screen shows a missing value as a word, an empty pair of quotes or empty brackets.
        if (/\bundefined\b|\bnull\b|\bv(undefined|null)\b|\bNaN\b|""|\(\)/.test(line)) noValue.push(`${x.cols} cols, ${x.id}: ${line}`);
      }
      // Every command ran and said something (none crashed before printing).
      expect([x.id, x.cols, x.lines.some(([, l]) => l.trim())]).toEqual([x.id, x.cols, true]);
      expect([x.id, x.lines.join('\n')]).not.toEqual([x.id, expect.stringMatching(/TypeError|ReferenceError|\n\s+at .+:\d+:\d+/)]);
    }
    expect(wide).toEqual([]);
    expect(noValue).toEqual([]);
    // KN4-7: a value too wide for its column (a URL, a path) wraps in that column: each later line
    // of the permit summary starts at the value column, never further left or right.
    const shifted: string[] = [];
    for (const x of results.filter((r) => r.id === 'init --permit')) {
      const all = x.lines.map(([, l]) => l);
      const body = all.slice(all.findIndex((l) => /^  Agent /.test(l)), all.findIndex((l) => l.startsWith('Next: ')));
      expect(body.length, `${x.cols} cols`).toBeGreaterThan(6);
      for (const l of body) if (!/^  [A-Z]/.test(l) && !/^ {18}\S/.test(l)) shifted.push(`${x.cols} cols: ${l}`);
    }
    for (const x of results.filter((r) => r.id === 'test approvals')) {
      const at = x.lines.findIndex(([, l]) => /^  Saved /.test(l));
      expect(at, `${x.cols} cols`).toBeGreaterThan(-1);
      for (const [, l] of x.lines.slice(at + 1)) {
        if (!/^ {3}/.test(l)) break;
        if (!/^ {15}\S/.test(l)) shifted.push(`${x.cols} cols, Saved: ${l}`);
      }
    }
    expect(shifted).toEqual([]);
    // The screens that matter most were seen at each width.
    for (const cols of WIDTHS) expect(results.filter((x) => x.cols === cols).map((x) => x.id)).toEqual(commands().map(([id]) => id));
  }, 300_000);
});
