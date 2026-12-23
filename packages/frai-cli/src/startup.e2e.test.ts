/**
 * How the built CLI (dist/) starts: a command that asks nothing never loads the prompt package, and
 * the prompts still work. Offline.
 *
 * Build first: pnpm build, then pnpm --filter frai exec vitest run.
 */
import { spawnSync } from 'child_process';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'fs';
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
