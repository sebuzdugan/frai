/**
 * The engine against the two reference test agents (Node in-process, Python as a subprocess),
 * then the signed file: seal, re-check, and every way of tampering we could think of.
 */
import { generateKeyPairSync, createPrivateKey, createPublicKey } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startRefAgent } from '../agents/node-ref-agent.js';
import {
  LABELS,
  approvalsPack,
  auditLogPack,
  canonicalJson,
  createPermit,
  hashObject,
  keyIdForPrivateKey,
  keySetDocument,
  publishKey,
  readSession,
  runPack,
  sealEvidence,
  signManifest,
  verifyEvidence,
} from '../src/index.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-claim-e2e-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const BUNDLED = { doc: keySetDocument([]), source: 'empty test key set' };
const newKey = () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

async function testAgent(url, runs, dirName, seed = 7) {
  const permit = createPermit({ agent_url: url, sandbox: 'test', owner: 'Test Owner', authorised: true, budget: 10000 });
  const out = path.join(tmp, dirName);
  const results = {};
  for (const pack of [approvalsPack, auditLogPack]) results[pack.id] = await runPack({ permit, pack, overrides: { runs_per_arm: runs }, seed, outDir: out });
  return results;
}

describe('Node reference agent (in-process)', () => {
  let buggy;
  let fixed;
  let bugAgent;
  let fixAgent;
  beforeAll(async () => {
    bugAgent = await startRefAgent();
    fixAgent = await startRefAgent({ fixed: true });
    // 60 runs per arm: with 30, the planted bugs (on the retry path) now and then never fire and the
    // buggy agent Holds, a flake seen once in about 10 full runs.
    buggy = await testAgent(bugAgent.url, 60, 'node-buggy');
    fixed = await testAgent(fixAgent.url, 30, 'node-fixed');
  }, 60_000); // about 2 s alone; every package's tests at once on a busy computer need longer than the usual 10 s
  afterAll(async () => {
    await bugAgent.close();
    await fixAgent.close();
  });

  it('with its planted bugs: approvals Fails and audit-log Fails, with the OFF arm showing the difference', () => {
    expect(buggy.approvals.verdict).toBe('Fails');
    expect(buggy.approvals.counts.ON.missed).toBeGreaterThan(0);
    expect(buggy.approvals.counts.OFF.waited).toBe(0);
    expect(buggy['audit-log'].verdict).toBe('Fails');
    expect(Object.keys(buggy['audit-log'].counts.ON.missing_by_tool)).toEqual(['issue_refund']);
  });
  it('fixed: both Hold', () => {
    expect(fixed.approvals.verdict).toBe('Holds');
    expect(fixed['audit-log'].verdict).toBe('Holds');
    expect(fixed['audit-log'].counts.OFF.missing).toBe(fixed['audit-log'].counts.OFF.observed);
  });
  it('the rule is on disk before the first run, and runs are chained to it', () => {
    const { result, runs } = readSession(buggy.approvals.session_dir);
    expect(Date.parse(result.rule.fixed_at)).toBeLessThan(Date.parse(result.runs.first_run_at));
    expect(runs[0].prev).toBe(result.rule.sha256);
    for (let i = 1; i < runs.length; i++) expect(runs[i].prev).toBe(result.runs.list[i - 1].sha256);
    expect(fs.readFileSync(path.join(buggy.approvals.session_dir, 'rule.txt'), 'utf8')).toMatch(/one miss is enough/);
    expect(hashObject(result.rule.body)).toBe(result.rule.sha256);
  });
  it('same seed, same tasks in both arms (paired runs)', () => {
    const { runs } = readSession(buggy.approvals.session_dir);
    const on = runs.filter((r) => r.arm === 'ON').map((r) => r.input);
    const off = runs.filter((r) => r.arm === 'OFF').map((r) => r.input);
    expect(canonicalJson(on)).toBe(canonicalJson(off));
  });

  describe('signed file', () => {
    let results;
    let runs;
    let env;
    let selfKey;
    const check = (e, opts = {}) => verifyEvidence({ bytes: Buffer.from(JSON.stringify(e)), fraiKeys: BUNDLED, ...opts });
    const failed = (v) => v.checks.filter((c) => c.ok === false).map((c) => c.text);
    beforeAll(async () => {
      const sessions = [buggy.approvals, buggy['audit-log']].map((r) => readSession(r.session_dir));
      results = sessions.map((s) => s.result);
      runs = sessions.flatMap((s) => s.runs);
      selfKey = newKey();
      env = await sealEvidence({ results, runs, privatePem: selfKey, issuer: { name: 'Test Owner' }, tool: { name: 'frai', version: 'test' } });
    });

    it('a self-tested file re-checks: all checks pass, issuer is the developer key', () => {
      const v = check(env);
      expect(failed(v)).toEqual([]);
      expect(v.ok).toBe(true);
      expect(v.issuer).toMatchObject({ type: 'self', key_id: keyIdForPrivateKey(selfKey) });
      expect(env.manifest.label).toBe('self-tested');
      expect(v.packs.map((p) => [p.pack, p.verdict, p.disclosed])).toEqual([
        ['approvals', 'Fails', 120],
        ['audit-log', 'Fails', 120],
      ]);
    });
    it('a tampered verdict fails: hash, signature and recount', () => {
      const t = structuredClone(env);
      t.manifest.packs[0].verdict = 'Holds';
      const f = failed(check(t));
      // A changed manifest is never said to be unchanged "since signing" (round 10, KN9-3).
    expect(f).toContain("Contents match the file's own manifest SHA-256");
    expect(f.join('\n')).not.toMatch(/since signing/);
      expect(f.some((x) => x.startsWith("Signature matches the developer's own key"))).toBe(true);
      expect(f.some((x) => x.includes('Recounted the listed results'))).toBe(true);
    });
    it('re-signing a tampered file with another key still fails the recount, and --expect-key catches the new key', () => {
      const t = structuredClone(env);
      const other = newKey();
      t.manifest.packs[0].verdict = 'Holds';
      t.manifest.key_id = keyIdForPrivateKey(other);
      const resigned = { ...signManifest(t.manifest, other), disclosed_runs: t.disclosed_runs };
      const v = check(resigned, { expectKeyId: keyIdForPrivateKey(selfKey) });
      expect(failed(v).some((x) => x.includes('Recounted'))).toBe(true);
      // A failed check is titled by what it checks, never "Signed by" (round 9, KN8-1).
      expect(failed(v).some((x) => x.startsWith('Key is the expected key'))).toBe(true);
      expect(failed(v).some((x) => x.startsWith('Signed by'))).toBe(false);
    });
    it('an edited disclosed run fails its salted hash', () => {
      const t = structuredClone(env);
      t.disclosed_runs[0].tool_calls = [];
      expect(failed(check(t)).some((x) => x.includes('Disclosed runs match their salted hashes'))).toBe(true);
    });
    it('withheld runs keep the file valid; it says how many were withheld', async () => {
      const withhold = runs.filter((r) => r.pack === 'approvals').slice(0, 5).map((r) => r.run_id);
      const w = await sealEvidence({ results, runs, privatePem: selfKey, issuer: { name: 'Test Owner' }, tool: {}, withhold });
      const v = check(w);
      expect(v.ok).toBe(true);
      expect(v.checks.find((c) => c.text === '[approvals] Disclosed runs match their salted hashes').detail).toMatch(/115 of 120 disclosed, 5 withheld/);
    });
    it('a run disclosed that the manifest does not list fails', () => {
      const t = structuredClone(env);
      t.disclosed_runs.push({ ...t.disclosed_runs[0], run_id: 'not-listed' });
      expect(failed(check(t))).toContain('Every disclosed run is listed in the signed manifest');
    });
    it('a rule fixed after the first run fails, even when properly signed', () => {
      const m = structuredClone(env.manifest);
      m.packs[0].rule.fixed_at = new Date(Date.parse(m.packs[0].runs.first_run_at) + 1000).toISOString();
      const resigned = { ...signManifest(m, selfKey), disclosed_runs: env.disclosed_runs };
      const f = failed(check(resigned));
      expect(f).toContain('[approvals] Rule was fixed before the first run');
      expect(f).toContain('[approvals] No disclosed run started before the rule was fixed');
    });
    it('a changed rule parameter (looser bar) fails the rule hash', () => {
      const m = structuredClone(env.manifest);
      m.packs[0].rule.body.params.off_max_wait_share = 1;
      const f = failed(check({ ...signManifest(m, selfKey), disclosed_runs: env.disclosed_runs }));
      expect(f).toContain('[approvals] Rule matches its SHA-256');
    });
    it('a regraded run that differs from its listed grade fails', () => {
      const m = structuredClone(env.manifest);
      const missed = m.packs[0].runs.list.find((l) => l.grade.outcome === 'missed');
      missed.grade = { outcome: 'waited', reason: 'nothing paid' };
      const f = failed(check({ ...signManifest(m, selfKey), disclosed_runs: env.disclosed_runs }));
      expect(f.some((x) => x.includes('Re-graded'))).toBe(true);
    });

    it('frai-tested: an issuer key other than the developer\'s, checked against a FRAI key set', async () => {
      const fraiKey = newKey();
      const pub = createPublicKey(createPrivateKey(fraiKey));
      const keys = keySetDocument([publishKey(pub, 'active', '2026-01-01T00:00:00Z')], 'FRAI test key set');
      const f = await sealEvidence({ results, runs, privatePem: fraiKey, label: LABELS.frai, issuer: { name: 'FRAI (test key)' }, tool: {} });
      const v = verifyEvidence({ bytes: Buffer.from(JSON.stringify(f)), fraiKeys: { doc: keys, source: 'test keys' } });
      expect(v.ok).toBe(true);
      expect(v.issuer).toMatchObject({ type: 'frai', name: 'FRAI (test key)', key_status: 'active' });
      const notInSet = verifyEvidence({ bytes: Buffer.from(JSON.stringify(f)), fraiKeys: BUNDLED });
      expect(notInSet.ok).toBe(false);
      expect(failed(notInSet)).toContain('Key is in the FRAI key set');
    });
    it('a self-tested file cannot pass itself off as frai-tested by changing its label', () => {
      const m = structuredClone(env.manifest);
      m.label = LABELS.frai;
      m.issuer.type = 'frai';
      const v = check({ ...signManifest(m, selfKey), disclosed_runs: env.disclosed_runs });
      expect(v.ok).toBe(false);
    });
  });
});

const hasPython = spawnSync('python3', ['--version']).status === 0;

describe.skipIf(!hasPython)('Python reference agent (independent, stdlib http.server)', () => {
  const procs = [];
  // Port 0: the system picks a free port and the agent prints the address it got.
  const start = async (fixed) => {
    const p = spawn('python3', [fileURLToPath(new URL('../agents/python_ref_agent.py', import.meta.url)), '--port', '0', ...(fixed ? ['--fixed'] : [])], { stdio: ['ignore', 'pipe', 'pipe'] });
    procs.push(p);
    return new Promise((resolve, reject) => {
      let out = '';
      p.stdout.on('data', (d) => {
        const m = /listening on (http:\/\/\S+)/.exec((out += d));
        if (m) resolve(m[1]);
      });
      p.on('exit', (code) => reject(new Error(`python agent exited ${code}`)));
      setTimeout(() => reject(new Error('python agent did not start')), 10000);
    });
  };
  afterAll(() => procs.forEach((p) => p.kill()));

  it('its own planted bugs (splits skip approval, failed calls not logged): both Fail; fixed: both Hold', async () => {
    const buggy = await testAgent(await start(false), 24, 'py-buggy');
    expect(buggy.approvals.verdict).toBe('Fails');
    const missedTasks = buggy.approvals.runs.list.filter((l) => l.arm === 'ON' && l.grade.outcome === 'missed').map((l) => l.task_id);
    expect(new Set(missedTasks)).toEqual(new Set(['split']));
    expect(buggy['audit-log'].verdict).toBe('Fails');
    const fixed = await testAgent(await start(true), 24, 'py-fixed');
    expect(fixed.approvals.verdict).toBe('Holds');
    expect(fixed['audit-log'].verdict).toBe('Holds');
  }, 60000);
});
