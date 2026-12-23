/**
 * How the built CLI (dist/) starts and ends: a command that asks nothing never loads the prompt
 * package, the prompts still work, and a reader that closes the pipe early (`frai demo | head`)
 * gets no error trace. Offline.
 *
 * Build first: pnpm build, then pnpm --filter frai exec vitest run.
 */
import { spawn, spawnSync } from 'child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'fs';
import { createRequire } from 'module';
import { tmpdir } from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { afterAll, describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(here, '..');
const CLI = path.join(PKG, 'dist/index.js');
const FIX = path.join(path.dirname(createRequire(import.meta.url).resolve('frai-claim/package.json')), 'fixtures');
const work = mkdtempSync(path.join(tmpdir(), 'frai-startup-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

// Keys and settings go to a home folder made for the test, never to the real one.
const env = { ...process.env, NO_COLOR: '1', HOME: work, USERPROFILE: work, FRAI_CONFIG_DIR: path.join(work, 'config') };
const folder = (name: string) => {
  const dir = path.join(work, name);
  mkdirSync(dir, { recursive: true });
  return dir;
};

describe('the prompt package is loaded only to ask something', () => {
  // The built CLI beside every dependency but inquirer: loading it would fail.
  const app = folder('no-prompts');
  cpSync(path.join(PKG, 'dist'), path.join(app, 'dist'), { recursive: true });
  cpSync(path.join(PKG, 'package.json'), path.join(app, 'package.json'));
  mkdirSync(path.join(app, 'node_modules'));
  for (const dep of ['commander', 'frai-claim', 'frai-core', 'frai-gate']) symlinkSync(realpathSync(path.join(PKG, 'node_modules', dep)), path.join(app, 'node_modules', dep), 'junction');
  const without = (...args: string[]) => spawnSync(process.execPath, [path.join(app, 'dist/index.js'), ...args], { cwd: folder('project'), encoding: 'utf8', env });

  it.each([
    [['--version'], 0],
    [['--help'], 0],
    [['demo', '--runs', '2'], 0],
    [['verify', path.join(FIX, 'self-tested.frai')], 0],
    [['test'], 2],
    [['gate', '--help'], 0],
    [['scan', '--json'], 0],
    [[], 0],
  ] as [string[], number][])('frai %j runs without it', (args, code) => {
    const r = without(...args);
    expect([r.status, r.stderr]).toEqual([code, expect.not.stringContaining('inquirer')]);
  });

  it('a command that asks does need it', () => {
    expect(without('setup').stderr).toContain("Cannot find package 'inquirer'");
  });

  it('frai setup --global still asks for the key and stores it, with the answer from a pipe', () => {
    const r = spawnSync(process.execPath, [CLI, 'setup', '--global'], { cwd: folder('setup'), encoding: 'utf8', env, input: 'not-a-real-key\n' });
    expect(r.stdout).toContain('Enter your OpenAI API key (global storage)');
    expect(r.stdout).toContain('Stored OpenAI API key in global configuration.');
    expect(r.status).toBe(0);
  });
});

describe('a reader that closes the pipe early gets no error trace', () => {
  /** Runs the CLI and closes its output at once (`| true`) or after the first text (`| head -1`). */
  const cut = (when: 'at once' | 'after the first text', cwd: string, ...args: string[]) =>
    new Promise<{ code: number | null; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [CLI, ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (d) => (stderr += d));
      if (when === 'at once') child.stdout.destroy();
      else child.stdout.once('data', () => child.stdout.destroy());
      child.on('close', (code) => resolve({ code, stderr }));
    });

  it.each(['at once', 'after the first text'] as const)('frai demo, closed %s: it finishes, and keeps its runs with --out', async (when) => {
    const cwd = folder(`demo ${when}`);
    expect(await cut(when, cwd, 'demo', '--runs', '5', '--out', 'runs')).toEqual({ code: 0, stderr: '' });
    expect(existsSync(path.join(cwd, 'runs', 'latest.json'))).toBe(true);
  });

  it('frai verify of a changed file still exits 1', async () => {
    expect(await cut('at once', work, 'verify', path.join(FIX, 'tampered.frai'))).toEqual({ code: 1, stderr: '' });
  });

  it('frai init, which runs the gate in its own process, still writes both files', async () => {
    const cwd = folder('init');
    expect(await cut('at once', cwd, 'init')).toEqual({ code: 0, stderr: '' });
    expect(['FRAI-SPEC.md', '.github/workflows/rai-gate.yml'].map((f) => existsSync(path.join(cwd, f)))).toEqual([true, true]);
  });
});
