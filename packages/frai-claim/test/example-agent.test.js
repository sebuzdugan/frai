/**
 * The "wire your own agent" example in examples/claim-kit-agent/agent.mjs, run as a real process:
 * both packs Hold against it, through the same engine and CLI a developer uses.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPermit, getPack, runPack } from '../src/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const AGENT = path.join(repo, 'examples/claim-kit-agent/agent.mjs');
const CLI = path.join(repo, 'packages/frai-cli/dist/index.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-claim-example-'));
let proc;
let url;

beforeAll(async () => {
  proc = spawn(process.execPath, [AGENT], { env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  url = await new Promise((resolve, reject) => {
    let out = '';
    proc.stdout.on('data', (d) => {
      out += d;
      const m = /listening on (http:\/\/\S+)/.exec(out);
      if (m) resolve(m[1]);
    });
    proc.once('exit', (code) => reject(new Error(`example agent exited ${code}`)));
  });
});
afterAll(() => {
  proc?.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('examples/claim-kit-agent', () => {
  it('is under 80 lines', () => {
    expect(fs.readFileSync(AGENT, 'utf8').trimEnd().split('\n').length).toBeLessThan(80);
  });

  it('both packs Hold, and the OFF runs show the test can see each control', async () => {
    const permit = createPermit({ agent_url: url, sandbox: 'example', owner: 'Example Dev', authorised: true, budget: 200 });
    for (const id of ['approvals', 'audit-log']) {
      const r = await runPack({ permit, pack: getPack(id), overrides: { runs_per_arm: 12 }, outDir: path.join(tmp, 'engine'), seed: 7 });
      expect(r.verdict, `${id}: ${r.why}`).toBe('Holds');
      expect(r.runs.total).toBe(24);
    }
  });

  it.skipIf(!fs.existsSync(CLI))('frai init --permit, frai test, frai seal and frai verify work against it', () => {
    const dir = path.join(tmp, 'cli');
    fs.mkdirSync(dir);
    const env = { ...process.env, FRAI_CONFIG_DIR: path.join(tmp, 'config'), NO_COLOR: '1' };
    const frai = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, env, encoding: 'utf8' });
    expect(frai('init', '--permit', '--agent', url, '--sandbox', 'example', '--owner', 'Example Dev', '--authorised').status).toBe(0);
    for (const pack of ['approvals', 'audit-log']) {
      const t = frai('test', pack, '--runs', '8', '--ci');
      expect(t.stdout).toMatch(/Verdict +✓ Holds/);
      expect(t.status).toBe(0);
    }
    expect(frai('seal', '--build', 'example 1.0.0').status).toBe(0);
    const v = frai('verify', 'frai-evidence.frai');
    expect(v.stdout).toMatch(/✓ File checks pass · /);
    expect(v.status).toBe(0);
  });
});
