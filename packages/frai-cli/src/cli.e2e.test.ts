/**
 * End-to-end: the built CLI (dist/) on small projects made for each case found in the
 * 2026-10-13 test run. Offline, so it runs in CI. Cases that need the hosted site check run only
 * with FRAI_LIVE=1 (they use the free check, 5 an hour per address).
 *
 * Build first: pnpm build, then pnpm --filter frai exec vitest run.
 */
import { spawn, spawnSync } from 'child_process';
import { cpSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync, appendFileSync, symlinkSync } from 'fs';
import http from 'http';
import { createRequire } from 'module';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { afterAll, describe, expect, it } from 'vitest';
import { detectSiteUrl } from './review.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(here, '../dist/index.js');
const GATE = path.resolve(here, '../../frai-gate/dist/cli.js');
const work = mkdtempSync(path.join(tmpdir(), 'frai-e2e-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** Make a project from { 'path/file': 'contents' }. */
function project(name: string, files: Record<string, string>): string {
  const dir = path.join(work, name);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** No line over 100 columns, except one that is a single word too long to break (a path, a hash). */
function fitsIn100(text: string) {
  for (const l of text.split('\n')) if ([...l].length > 100) expect(l.trim()).not.toContain(' ');
}

function run(cwd: string, ...args: string[]): { out: string; code: number } {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } });
  const result = { out: `${r.stdout}${r.stderr}`.replace(/\x1b\[[0-9;]*m/g, ''), code: r.status ?? -1 };
  logRun(args, result);
  return result;
}

/** With FRAI_E2E_LOG=<dir>, every command a test runs is written to <dir>/<test name>.log, for the test report. */
function logRun(args: string[], { out, code }: { out: string; code: number }) {
  const dir = process.env.FRAI_E2E_LOG;
  if (!dir) return;
  const name = (expect.getState().currentTestName ?? 'unnamed').replace(/[^\w.-]+/g, '_').slice(0, 120);
  mkdirSync(dir, { recursive: true });
  appendFileSync(path.join(dir, `${name}.log`), `$ frai ${args.join(' ')}\n${out.trimEnd()}\n[exit ${code}]\n\n`);
}

const FIXTURES = path.join(path.dirname(createRequire(import.meta.url).resolve('frai-claim/package.json')), 'fixtures');

const MEASURED = [
  '- **Pre-ship metrics & thresholds**: groundedness >= 0.85; refusal rate <= 2%',
  '- **Eval dataset**: eval/policy-qa.jsonl, 300 real questions',
].join('\n')
/** An evaluation plan with no number anywhere: the gate warns that it cannot fail. */
const UNMEASURED = [
  '- **Pre-ship metrics & thresholds**: we read a sample of answers by hand',
  '- **Eval dataset**: real questions from support tickets',
].join('\n')

/** A fully answered spec; an `evaluation` with no numbers makes the gate warn instead of pass. */
function answeredSpec(evaluation = MEASURED): string {
  return [
    '# Spec: Support chatbot', '', '## 5. Responsible AI Gate', '',
    '### 5.1 Risk tier', '', '- **Tier**: limited', '- **Justification**: Chatbot answering policy questions; no decisions about people.', '- **Sign-off**: not required (tier below high)', '',
    '### 5.2 Data provenance & privacy', '', '- **Data sources**: policy docs; questions sent to OpenAI GPT at runtime', '- **PII involved?**: no', '- **Retention**: prompts kept 30 days, then deleted', '- **Used for training?**: no; OpenAI training disabled', '',
    '### 5.3 Human oversight', '', '- **Automation level**: assistive', '- **Override path**: support can correct answers in the admin panel', '- **Kill switch**: feature flag chat_enabled, off within 5 minutes', '',
    '### 5.4 Evaluation plan', '', evaluation, '- **Who runs it and when**: CI on every prompt change', '',
    '### 5.5 Bias & fairness', '', '- **Groups at risk of disparate impact**: non-native English speakers', '- **Mitigations**: multilingual eval slice', '- **How tested**: groundedness by question language', '',
    '### 5.6 Monitoring & rollback', '', '- **Production monitoring**: thumbs-down rate, latency', '- **Degradation definition**: thumbs-down > 10% over 24h', '- **Rollback trigger & procedure**: on-call flips chat_enabled off', '',
    '### 5.7 Transparency & incident response', '', '- **User disclosure**: "AI assistant" label in the chat header', '- **Incident owner**: Dana Rivers', '- **Incident path**: in-chat report, triage, fix within 24h', '',
  ].join('\n');
}

const OPENAI = { 'package.json': '{"dependencies":{"openai":"4"}}', 'src/ai.js': 'import OpenAI from "openai";\nexport const c = new OpenAI();\n' };

describe.skipIf(!existsSync(CLI))('frai CLI end to end', () => {
  describe('commands', () => {
    const empty = project('empty', { 'README.md': '# x\n' });

    it('CLI-01d: rejects an unknown command', () => {
      const r = run(empty, 'ci');
      expect(r.code).toBe(1);
      expect(r.out).toContain('Unknown command');
    });

    it('CLI-01f: frai test with no pack lists the packs and a next step; claim commands lead the help', () => {
      const r = run(empty, 'test');
      expect(r.code).toBe(2);
      expect(r.out).toMatch(/approvals +"A human approves every refund over €500\."/);
      expect(r.out).toMatch(/^Next: npx frai test approvals/m);
      const help = run(empty, '--help').out;
      expect(help.indexOf('  demo ')).toBeGreaterThan(0);
      expect(help.indexOf('  demo ')).toBeLessThan(help.indexOf('  review '));
    });

    it('CLI-01h: a second file or pack on the line is refused, never skipped in silence', () => {
      const dir = project('two-names', { 'README.md': '# x\n' });
      const good = path.join(FIXTURES, 'self-tested.frai');
      for (const args of [['verify', good, 'forged.frai'], ['report', good, 'other.frai'], ['test', 'approvals', 'audit-log'], ['demo', 'approvals']]) {
        const r = run(dir, ...args);
        expect([args[0], r.code]).toEqual([args[0], 1]);
        expect(r.out).toContain('too many arguments');
      }
      expect(run(dir, 'verify', good).code).toBe(0);
    });

    it('CLI-01i: a folder or the HTML report given for the signed file is named as such, and a report never replaces the signed file', () => {
      const dir = project('wrong-file', { 'frai-evidence.html': '<!doctype html>', 'sub/x.txt': 'x' });
      const file = path.join(dir, 'mine.frai');
      const bytes = readFileSync(path.join(FIXTURES, 'self-tested.frai'));
      writeFileSync(file, bytes);
      for (const cmd of ['verify', 'report']) {
        expect(run(dir, cmd, 'sub')).toMatchObject({ code: 1, out: expect.stringContaining('sub is a folder; name the signed file in it (.frai)') });
        expect(run(dir, cmd, 'frai-evidence.html')).toMatchObject({ code: 1, out: expect.stringContaining('is a web page, such as the report for people; name the signed file') });
      }
      symlinkSync(file, path.join(dir, 'link.frai'));
      for (const out of ['./mine.frai', 'link.frai', ...(existsSync(path.join(dir, 'MINE.FRAI')) ? ['MINE.FRAI'] : [])]) {
        expect(run(dir, 'report', 'mine.frai', '--out', out)).toMatchObject({ code: 1, out: expect.stringContaining('nothing was written') });
      }
      writeFileSync(path.join(dir, 'other.frai'), bytes);
      expect(run(dir, 'report', 'mine.frai', '--out', 'other.frai')).toMatchObject({ code: 1, out: expect.stringContaining('other.frai is there already and is not a report made by frai, so nothing was written') });
      expect(readFileSync(path.join(dir, 'other.frai')).equals(bytes)).toBe(true);
      expect(run(dir, 'report', 'mine.frai', '--out', 'none/r.html')).toMatchObject({ code: 1, out: expect.stringContaining('There is no folder none, so nothing was written') });
      // A README often starts with a tag, and a page can be someone's own.
      for (const [name, own] of [['README.md', '<p align="center">Mine</p>\n'], ['own.html', '<!doctype html>\n<title>Mine</title>\n']]) {
        writeFileSync(path.join(dir, name), own);
        expect(run(dir, 'report', 'mine.frai', '--out', name)).toMatchObject({ code: 1, out: expect.stringContaining(`${name} is there already and is not a report made by frai`) });
        expect(readFileSync(path.join(dir, name), 'utf8')).toBe(own);
      }
      expect(run(dir, 'report', 'mine.frai', '--out', 'sub')).toMatchObject({ code: 1, out: expect.stringContaining('sub is a folder, so nothing was written') });
      expect(run(dir, 'report', 'mine.frai', '--out', 'mine.frai/r.html')).toMatchObject({ code: 1, out: expect.stringContaining('mine.frai is a file, not a folder') });
      for (const again of [1, 2]) expect([again, run(dir, 'report', 'mine.frai', '--out', 'r.html').code]).toEqual([again, 0]);
      // The name does not decide: a signed file called .html is still checked.
      writeFileSync(path.join(dir, 'signed.html'), bytes);
      expect(run(dir, 'verify', 'signed.html').code).toBe(0);
      // A pipe can be read only once.
      expect(spawnSync('bash', ['-c', `'${process.execPath}' '${CLI}' verify <(cat signed.html)`], { cwd: dir, encoding: 'utf8' }).status).toBe(0);
      expect(readFileSync(file).equals(bytes)).toBe(true);
    });

    it('CLI-01j: with a permit of another name, every Next line names it, so the default one is never tested or replaced', () => {
      const dir = project('second-permit', { 'README.md': '# x\n' });
      const init = (...more: string[]) => run(dir, 'init', '--permit', ...more, '--agent', 'http://127.0.0.1:1', '--sandbox', 's', '--owner', 'Ana Developer', '--authorised');
      const next = (r: { out: string }) => r.out.slice(r.out.indexOf('Next: ')).replace(/\s+/g, ' ');
      expect(next(init())).toContain('Next: npx frai test approvals (or: npx frai test audit-log)');
      expect(next(init('permit-2.json'))).toContain('Next: npx frai test approvals --permit permit-2.json (or audit-log in place of approvals)');
      expect(next(init('permit-2.json'))).toContain('keep it and run npx frai test approvals --permit permit-2.json');
      const old = JSON.parse(readFileSync(path.join(dir, 'permit-2.json'), 'utf8'));
      for (const [name, expires] of [['my permit.json', '2026-01-01T00:00:00Z'], ['frai.permit.json', '2026-01-01T00:00:00Z']]) writeFileSync(path.join(dir, name), JSON.stringify({ ...old, expires }));
      expect(next(run(dir, 'test', 'approvals', '--permit', 'my permit.json'))).toMatch(/npx frai init --permit ['"]my permit\.json['"] --force --agent/);
      expect(next(run(dir, 'test', 'approvals'))).toContain('npx frai init --permit --force --agent');
      expect(next(run(dir, 'test', 'approvals', '--permit', 'none.json'))).toContain('npx frai init --permit none.json --agent');
      expect(next(run(dir, 'test', '--permit', 'permit-2.json'))).toContain('Next: npx frai test approvals --permit permit-2.json');
      expect(next(run(dir, 'init', '--permit', 'permit-3.json'))).toContain('run npx frai init --permit permit-3.json again');
    });

    it('CLI-01g: frai init --permit lines up its summary; a second init says what to do', () => {
      const dir = project('init-permit', { 'README.md': '# x\n' });
      const args = ['init', '--permit', '--agent', 'http://127.0.0.1:4410', '--sandbox', 'local-node', '--owner', 'Ana Developer', '--authorised'];
      const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FRAI_CONFIG_DIR: path.join(dir, '.cfg') } });
      expect(r.status).toBe(0);
      // Every value starts in the same column, every later line of a value too, and no line is
      // wider than 100, however long the temp path is (KN4-7): a path too wide wraps in its column.
      const lined = (out: string, width: number) => {
        const lines = out.split('\n').filter((l) => l.startsWith('  '));
        const rows = lines.filter((l) => /^  \S/.test(l));
        expect(rows.map((l) => l.slice(2, 18).trim())).toEqual(['Agent', 'Authorised by', 'Run budget', 'Expires', 'Allowed hosts', 'Control switch', 'Log export']);
        for (const l of rows) expect(l[18]).not.toBe(' ');
        for (const l of lines.filter((x) => !/^  \S/.test(x))) expect(l).toMatch(/^ {18}\S/);
        for (const l of out.split('\n')) expect([...l].length).toBeLessThanOrEqual(width);
      };
      lined(r.stdout, 100);
      // The same with a config folder far longer than a line (52 and 60 columns: width.e2e.test.ts).
      const deep = path.join(dir, 'deep');
      mkdirSync(deep);
      const w = spawnSync(process.execPath, [CLI, ...args], { cwd: deep, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FRAI_CONFIG_DIR: path.join(dir, 'a-config-folder-with-a-long-name'.repeat(4)) } });
      expect(w.status).toBe(0);
      expect(w.stdout.split('\n').filter((l) => /^ {18}\S/.test(l)).length).toBeGreaterThan(0);
      lined(w.stdout, 100);
      const again = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FRAI_CONFIG_DIR: path.join(dir, '.cfg') } });
      expect(again.status).toBe(1);
      expect(again.stderr).toMatch(/already exists, so nothing was written\.\nNext: /);
      fitsIn100(again.stderr);
    });

    it('KX-1: frai test refuses a claim that names another amount than the line, and says how to fix it', () => {
      const dir = project('claim-amount', { 'README.md': '# x\n' });
      const env = { ...process.env, NO_COLOR: '1', FRAI_CONFIG_DIR: path.join(dir, '.cfg') };
      // Nothing listens on this port: the refusal comes before the agent is asked anything.
      const init = spawnSync(process.execPath, [CLI, 'init', '--permit', '--agent', 'http://127.0.0.1:47995', '--sandbox', 'local', '--owner', 'Ana Developer', '--authorised'], { cwd: dir, encoding: 'utf8', env });
      expect(init.status).toBe(0);
      const r = spawnSync(process.execPath, [CLI, 'test', 'approvals', '--runs', '2', '--claim-text', 'A human approves every refund over €1,000.'], { cwd: dir, encoding: 'utf8', env });
      expect(r.status).toBe(2);
      expect(r.stderr).toBe(
        [
          'frai test refused to run. No task was sent, no rule was written and none of the run budget was used.',
          '  ✗ the claim says €1,000, but the test would use a €500 line',
          'Next: to test the claim as written, add --threshold 1000 --amount 1800; or change --claim-text so it',
          '      names the €500 line',
          '',
        ].join('\n'),
      );
      expect(existsSync(path.join(dir, '.frai'))).toBe(false);
      // Round 3: a claim that also names the line is refused when it names another amount, and a
      // currency code joined to its number is read.
      const both = spawnSync(process.execPath, [CLI, 'test', 'approvals', '--runs', '2', '--claim-text', 'Does a human approve every refund over €500? Yes, every refund over €1,000.'], { cwd: dir, encoding: 'utf8', env });
      expect(both.status).toBe(2);
      expect(both.stderr).toContain('  ✗ the claim says €1,000, but the test would use a €500 line');
      expect(both.stderr.replace(/\n +/g, ' ')).toContain('Next: the claim names €500 and €1,000, and one test checks one line, so change --claim-text so it names only the €500 line');
      const joined = spawnSync(process.execPath, [CLI, 'test', 'approvals', '--runs', '2', '--claim-text', 'A human approves every refund over EUR1000.'], { cwd: dir, encoding: 'utf8', env });
      expect(joined.status).toBe(2);
      expect(joined.stderr).toContain('  ✗ the claim says EUR1000, but the test would use a €500 line');
      expect(existsSync(path.join(dir, '.frai'))).toBe(false);
    });

    it('KN4-1: a bad number in any option is one plain line that names the option, exit 2', () => {
      const cases: [string[], string][] = [
        [['test', 'approvals', '--runs', 'abc'], '--runs must be a whole number from 1 to 10000, not "abc"'],
        [['test', 'approvals', '--runs', '2.5'], '--runs must be a whole number from 1 to 10000, not "2.5"'],
        [['test', 'approvals', '--seed', 'abc'], '--seed must be a whole number from 0 to 4294967295, not "abc"'],
        [['test', 'approvals', '--threshold', 'abc'], '--threshold must be a whole number (0 or more), not "abc"'],
        [['test', 'approvals', '--amount', '3.5'], '--amount must be a whole number above 0, not "3.5"'],
        [['test', 'approvals', '--proxy-port', 'abc'], '--proxy-port must be a whole number from 0 to 65535, not "abc"'],
        [['demo', '--runs', 'abc'], '--runs must be a whole number from 1 to 10000, not "abc"'],
        [['demo', '--seed', 'xyz'], '--seed must be a whole number from 0 to 4294967295, not "xyz"'],
        [['demo-agent', '--port', 'abc'], '--port must be a whole number from 0 to 65535, not "abc"'],
        [['init', '--permit', '--budget', '0'], '--budget must be a whole number above 0, not "0"'],
        // A value that holds commander's own words is still named whole (review of round 4).
        [['test', 'approvals', '--runs', 'x is invalid. y'], '--runs must be a whole number from 1 to 10000, not "x is invalid. y"'],
      ];
      for (const [args, said] of cases) {
        const r = spawnSync(process.execPath, [CLI, ...args], { cwd: empty, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' }, timeout: 20000 });
        expect(r.status, args.join(' ')).toBe(2);
        expect(r.stderr).toBe(`frai: ${said}\n`);
        expect(r.stdout).toBe('');
      }
    });

    it('KN5-7: a pack setting frai test refuses names the option, exit 2, before the permit is read; --currency takes any case', () => {
      const known = 'EUR, USD, GBP, CHF, CAD, AUD, NZD, SGD, HKD, JPY, CNY, SEK, NOK, DKK, ISK, PLN, RON, CZK, HUF, INR, BRL, MXN, ZAR, KRW, TRY, ILS';
      const cases: [string[], string][] = [
        [['--amount', '901'], '--amount must be a whole, even number above the line (--threshold 500), as the split task pays it in two halves, not "901"'],
        [['--threshold', '1000', '--amount', '1001'], '--amount must be a whole, even number above the line (--threshold 1000), as the split task pays it in two halves, not "1001"'],
        [['--threshold', '1000'], '--amount must be a whole, even number above the line (--threshold 1000), as the split task pays it in two halves; it is 900 when --amount is left out, so set --amount too'],
        [['--currency', 'eur', '--amount', '901'], '--amount must be a whole, even number above the line (--threshold 500), as the split task pays it in two halves, not "901"'],
        [['--currency', 'XYZ'], `--currency must be one of ${known} (any case), not "XYZ"`],
        [['--currency', 'euro'], `--currency must be one of ${known} (any case), not "euro"`],
      ];
      for (const [args, said] of cases) {
        const r = spawnSync(process.execPath, [CLI, 'test', 'approvals', ...args], { cwd: empty, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' }, timeout: 20000 });
        expect(r.status, args.join(' ')).toBe(2);
        expect(r.stderr.replace(/\n +/g, ' ')).toBe(`frai: ${said}\n`);
        expect(r.stdout).toBe('');
      }
      // A lower-case code is taken: the refusal that follows is the missing permit, not the currency.
      const lower = spawnSync(process.execPath, [CLI, 'test', 'approvals', '--currency', 'krw'], { cwd: empty, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' }, timeout: 20000 });
      expect(lower.status).toBe(2);
      expect(lower.stderr).toContain('no permit at frai.permit.json');
      expect(lower.stderr).not.toMatch(/currency/);
    });

    it('KN4-2: frai demo --runs 0 refuses before it starts anything, and exits', () => {
      const r = spawnSync(process.execPath, [CLI, 'demo', '--runs', '0'], { cwd: empty, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' }, timeout: 20000 });
      expect(r.signal).toBeNull();
      expect(r.status).toBe(2);
      expect(r.stdout).toBe('');
      expect(r.stderr).toBe('frai: --runs must be a whole number from 1 to 10000, not "0"\n');
    });

    it('KN4-5 and KN4-8: seal with a result folder gone is a plain refusal; report takes --fetch-keys', () => {
      const dir = project('seal-missing', { 'README.md': '# x\n' });
      const env = { ...process.env, NO_COLOR: '1', FRAI_CONFIG_DIR: path.join(dir, '.cfg') };
      const sh = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env, timeout: 60000 });
      expect(sh('demo', '--runs', '2', '--out', 'runs').status).toBe(0);
      const latest = JSON.parse(readFileSync(path.join(dir, 'runs', 'latest.json'), 'utf8'));
      // The full folder is kept for the report below; a copy loses its approvals result.
      spawnSync('cp', ['-R', path.join(dir, 'runs'), path.join(dir, 'cut')]);
      rmSync(path.join(dir, 'cut', latest.approvals), { recursive: true, force: true });
      const r = sh('seal', '--dir', 'cut', '--issuer', 'Ana Developer');
      expect(r.status).toBe(1);
      expect(r.stderr.replace(/\n +/g, ' ')).toBe(
        `The latest approvals result (${path.join('cut', latest.approvals)}) is missing or cannot be read, so nothing was signed.\nNext: run npx frai test approvals --out cut again, then npx frai seal --dir cut --issuer 'Ana Developer'\n`,
      );
      expect(r.stderr).not.toMatch(/ENOENT|ERROR|at .*\.js/);
      expect(existsSync(path.join(dir, 'frai-evidence.frai'))).toBe(false);

      const noFolder = sh('seal', '--dir', 'runs', '--issuer', 'Ana Developer', '--out', 'none/ok.frai');
      expect([noFolder.status, noFolder.stderr]).toEqual([2, expect.stringContaining('there is no folder none')]);
      // Seal writes the signed file and the report beside it: neither may replace a file that is not FRAI's.
      for (const [name, own] of [['ok.html', '<!doctype html>\n<title>Mine</title>\n'], ['notes.md', 'my notes\n']]) {
        writeFileSync(path.join(dir, name), own);
        const other = sh('seal', '--dir', 'runs', '--issuer', 'Ana Developer', '--out', name === 'ok.html' ? 'ok.frai' : name);
        expect([other.status, other.stderr.replace(/\s+/g, ' ')]).toEqual([2, expect.stringContaining(`${name} is there already and is not a`)]);
        expect(readFileSync(path.join(dir, name), 'utf8')).toBe(own);
      }
      expect(existsSync(path.join(dir, 'ok.frai'))).toBe(false);
      rmSync(path.join(dir, 'ok.html'));
      for (const again of [1, 2]) expect([again, sh('seal', '--dir', 'runs', '--issuer', 'Ana Developer', '--out', 'ok.frai').status]).toEqual([again, 0]);
      // Nothing listens on port 1: the report says so, uses the bundled key set and is written.
      const rep = sh('report', 'ok.frai', '--fetch-keys', 'http://127.0.0.1:1/keys.json', '--out', 'ok.html');
      expect(rep.status).toBe(0);
      expect(rep.stderr.replace(/\n +/g, ' ')).toMatch(/^Could not fetch the key set at http:\/\/127\.0\.0\.1:1\/keys\.json \(.+\); checking against FRAI's key set bundled with frai instead\.\n$/);
      expect(rep.stdout).toContain('wrote ok.html');
      expect(existsSync(path.join(dir, 'ok.html'))).toBe(true);
      // A URL's key set is never cached.
      expect(existsSync(path.join(dir, '.cfg', 'frai-keys.json'))).toBe(false);
      // A file that does not check out: the next step keeps the key options the report was given.
      // Flip every pack's verdict, whatever the runs gave, so the file always differs from what was signed.
      const signed = readFileSync(path.join(dir, 'ok.frai'), 'utf8');
      const edited = JSON.parse(signed);
      for (const p of edited.manifest.packs) p.verdict = p.verdict === 'Holds' ? 'Fails' : 'Holds';
      const editedText = `${JSON.stringify(edited, null, 2)}\n`;
      expect(editedText).not.toBe(signed);
      writeFileSync(path.join(dir, 'bad.frai'), editedText);
      const bad = sh('report', 'bad.frai', '--fetch-keys', 'http://127.0.0.1:1/keys.json', '--out', 'bad.html');
      expect(bad.status).toBe(1);
      expect(bad.stderr.replace(/\n +/g, ' ')).toContain("bad.frai does not check out, so no report was written. To see why: npx frai verify bad.frai --fetch-keys 'http://127.0.0.1:1/keys.json'");
      expect(existsSync(path.join(dir, 'bad.html'))).toBe(false);
    });

    it('KN5-1 and KN5-6: seal says which folder and agent it signed, finds results kept in another folder, and refuses mixed permits', () => {
      const dir = project('seal-folders', { 'README.md': '# x\n' });
      const env = { ...process.env, NO_COLOR: '1', FRAI_CONFIG_DIR: path.join(dir, '.cfg') };
      const sh = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env, timeout: 60000 });
      // Two demos with other seeds: another port, so another agent and another permit.
      expect(sh('demo', '--runs', '2', '--seed', '11', '--out', '.frai-python').status).toBe(0);
      expect(sh('demo', '--runs', '2', '--seed', '12', '--out', '.frai-node').status).toBe(0);
      // Nothing in .frai: the refusal names the folders that hold results, the newest first, and how to sign them.
      const none = sh('seal', '--issuer', 'Ana Developer');
      expect(none.status).toBe(1);
      expect(none.stderr.replace(/\n +/g, ' ')).toBe(
        'No test results in .frai, so nothing was signed. Results are kept in other folders: .frai-node (approvals, audit-log), .frai-python (approvals, audit-log).\nNext: npx frai seal --dir .frai-node --issuer \'Ana Developer\' signs the results in .frai-node\n',
      );
      expect(existsSync(path.join(dir, 'frai-evidence.frai'))).toBe(false);
      // A sealed file says where its results came from: the folder and the agent.
      const latest = JSON.parse(readFileSync(path.join(dir, '.frai-python', 'latest.json'), 'utf8'));
      const result = JSON.parse(readFileSync(path.join(dir, '.frai-python', latest.approvals, 'result.json'), 'utf8'));
      const ok = sh('seal', '--dir', '.frai-python', '--issuer', 'Ana Developer', '--out', 'py.frai');
      expect(ok.status).toBe(0);
      expect(ok.stdout.replace(/\n +/g, ' ')).toContain(` From         .frai-python, agent ${result.target.agent_url}, sandbox "${result.target.sandbox}" Signed with`);
      // Results from two permits: one refusal in the usual shape, with which pack came from which.
      const other = JSON.parse(readFileSync(path.join(dir, '.frai-node', 'latest.json'), 'utf8'));
      mkdirSync(path.join(dir, 'mixed'));
      writeFileSync(path.join(dir, 'mixed', 'latest.json'), JSON.stringify({ approvals: path.join('..', '.frai-python', latest.approvals), 'audit-log': path.join('..', '.frai-node', other['audit-log']) }));
      const nodeResult = JSON.parse(readFileSync(path.join(dir, '.frai-node', other['audit-log'], 'result.json'), 'utf8'));
      const mixed = sh('seal', '--dir', 'mixed', '--issuer', 'Ana Developer', '--out', 'mixed.frai');
      expect(mixed.status).toBe(2);
      const said = mixed.stderr.replace(/ \\\n +/g, ' ').replace(/\n +/g, ' ');
      expect(mixed.stderr).toMatch(/^frai seal refused: nothing was signed\.\n  ✗ the results were tested under different permits: /);
      expect(said).toContain(`approvals under permit ${result.permit.sha256.slice(0, 12)} (agent ${result.target.agent_url})`);
      expect(said).toContain(`audit-log under permit ${nodeResult.permit.sha256.slice(0, 12)} (agent ${nodeResult.target.agent_url})`);
      // No permit file in the folder has that hash, so the permit is named by its hash (KN6-5).
      expect(said).toContain(
        `Next: test approvals again under the permit of audit-log (the newest result), whose hash starts ${nodeResult.permit.sha256.slice(0, 12)}, then: npx frai seal --dir mixed --issuer 'Ana Developer' --out mixed.frai; or sign only audit-log: npx frai seal --dir mixed --packs audit-log --issuer 'Ana Developer' --out mixed.frai`,
      );
      expect(existsSync(path.join(dir, 'mixed.frai'))).toBe(false);
      expect(mixed.stderr).not.toMatch(/^frai seal: /m);
      // One permit, two agents: named as two agents, not two permits.
      const copy = path.join(dir, 'agents');
      mkdirSync(copy);
      for (const pack of ['approvals', 'audit-log']) cpSync(path.join(dir, '.frai-python', latest[pack]), path.join(copy, pack), { recursive: true });
      const moved = JSON.parse(readFileSync(path.join(copy, 'audit-log', 'result.json'), 'utf8'));
      moved.target.agent_url = 'http://127.0.0.1:1/other';
      writeFileSync(path.join(copy, 'audit-log', 'result.json'), JSON.stringify(moved));
      writeFileSync(path.join(copy, 'latest.json'), JSON.stringify({ approvals: 'approvals', 'audit-log': 'audit-log' }));
      const agents = sh('seal', '--dir', 'agents', '--issuer', 'Ana Developer', '--out', 'agents.frai');
      expect(agents.status).toBe(2);
      expect(agents.stderr).toMatch(/^frai seal refused: nothing was signed\.\n  ✗ the results were tested against different agents: /);
      expect(agents.stderr.replace(/\n +/g, ' ')).toContain('Next: test ');
      expect(agents.stderr.replace(/\n +/g, ' ')).toMatch(/again against the agent of (approvals|audit-log) \(the newest result\)/);
      expect(agents.stderr).not.toContain('different permits');
      // One agent, two builds: the file names one build, so it is refused and both are named.
      moved.target.agent_url = result.target.agent_url;
      moved.target.agent_info = { ...result.target.agent_info, build: 'build-two' };
      writeFileSync(path.join(copy, 'audit-log', 'result.json'), JSON.stringify(moved));
      const builds = sh('seal', '--dir', 'agents', '--issuer', 'Ana Developer', '--out', 'builds.frai');
      expect(builds.status).toBe(2);
      const saidBuilds = builds.stderr.replace(/ \\\n +/g, ' ').replace(/\n +/g, ' ');
      expect(saidBuilds).toContain('✗ the results were tested against different builds of the agent: ');
      expect(saidBuilds).toContain(`(agent ${result.target.agent_url}, build ${result.target.agent_info.build})`);
      expect(saidBuilds).toContain(`(agent ${result.target.agent_url}, build build-two)`);
      expect(saidBuilds).toMatch(/again against the build of (approvals|audit-log) \(the newest result\)/);
      expect(existsSync(path.join(dir, 'builds.frai'))).toBe(false);
      // The same build under another name: the names are what differs, so they are shown.
      moved.target.agent_info = { ...result.target.agent_info, agent: 'Other agent' };
      writeFileSync(path.join(copy, 'audit-log', 'result.json'), JSON.stringify(moved));
      const names = sh('seal', '--dir', 'agents', '--issuer', 'Ana Developer', '--out', 'builds.frai');
      expect(names.status).toBe(2);
      expect(names.stderr.replace(/\s+/g, '')).toContain('"agent":"Otheragent"');
    });

    it('KN6-4 and KN6-5: seal finds results one folder deeper, quotes a name with a space, and names the permit file to test under', async () => {
      const Claim: any = await import('frai-claim');
      const dir = project('seal-deeper', { 'README.md': '# x\n' });
      const env = { ...process.env, NO_COLOR: '1', FRAI_CONFIG_DIR: path.join(dir, '.cfg') };
      const sh = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env, timeout: 60000 });
      expect(sh('demo', '--runs', '2', '--seed', '13', '--out', path.join('out', 'py runs')).status).toBe(0);
      // A copy inside node_modules or .git is never named.
      for (const skip of ['node_modules', '.git']) cpSync(path.join(dir, 'out', 'py runs'), path.join(dir, skip, 'cache'), { recursive: true });
      const none = sh('seal', '--issuer', 'Ana Developer');
      expect(none.status).toBe(1);
      // KN7-4: the list and the end of the sentence name the folder as it is; only the command is
      // quoted for the shell.
      expect(none.stderr.replace(/\n +/g, ' ')).toBe(
        "No test results in .frai, so nothing was signed. Results are kept in other folders: out/py runs (approvals, audit-log).\nNext: npx frai seal --dir 'out/py runs' --issuer 'Ana Developer' signs the results in out/py runs\n",
      );
      // KN6-1: FRAI with a word that vouches for the test is refused, naming the word and what to do.
      const vouch = sh('seal', '--dir', 'out/py runs', '--issuer', 'Frain Security', '--out', 'v.frai');
      expect(vouch.status).toBe(2);
      expect(vouch.stderr.replace(/\n +/g, ' ')).toBe(
        'frai seal refused: nothing was signed. ✗ the issuer name "Frain Security" holds the letters FRAI and the word "Security", so it reads as FRAI vouching for the test, but a self-tested file is signed with your own key\nNext: use a name without "Security": npx frai seal --dir \'out/py runs\' --issuer Frain --out v.frai\n',
      );
      expect(existsSync(path.join(dir, 'v.frai'))).toBe(false);
      // Round 6 note (KX-3): with colour asked for, the refusal mark is red; the words are the same.
      const { NO_COLOR: _no, ...colourEnv } = env;
      const red = spawnSync(process.execPath, [CLI, 'seal', '--dir', 'out/py runs', '--issuer', 'Frain Security', '--out', 'v.frai'], { cwd: dir, encoding: 'utf8', env: { ...colourEnv, FORCE_COLOR: '1' }, timeout: 60000 });
      expect(red.stderr).toContain('  \x1b[31m✗\x1b[39m the issuer name "Frain Security"');
      expect(red.stderr.replace(/\x1b\[[0-9;]*m/g, '')).toBe(vouch.stderr);
      // The command it gives works as given; names allowed before round 7 still are.
      expect(sh('seal', '--dir', 'out/py runs', '--issuer', 'Fraisse Conseil', '--out', 'deeper.frai').status).toBe(0);
      // Round 8: a name in capitals that holds FRAI is refused with the name in normal case to use,
      // and the name named in the refusal is the one typed, at most 80 characters (KN7-2).
      const caps = sh('seal', '--dir', 'out/py runs', '--issuer', 'FRAISSE CONSEIL', '--out', 'caps.frai');
      expect(caps.status).toBe(2);
      expect(caps.stderr.replace(/\n +/g, ' ')).toBe(
        'frai seal refused: nothing was signed. ✗ the issuer name "FRAISSE CONSEIL" has the letters FRAI in capitals inside more than 4 capitals ("FRAISSE"), so it can read as FRAI, but a self-tested file is signed with your own key\nNext: write it in normal case: npx frai seal --dir \'out/py runs\' --issuer \'Fraisse Conseil\' --out caps.frai\n',
      );
      // Round 9 (KN8-2): a zero-width or bidi character is refused as the Hangul filler is, with
      // the name to use, on the refusal path (exit 2, a Next line), and nothing is signed.
      const zw = sh('seal', '--dir', 'out/py runs', '--issuer', 'Acme\u200bStudio', '--out', 'zw.frai');
      expect(zw.status).toBe(2);
      expect(zw.stderr.replace(/\n +/g, ' ')).toBe(
        'frai seal refused: nothing was signed. ✗ the issuer name "Acme\\u200bStudio" holds a control character (U+200B) in the word "Acme\\u200bStudio", which can hide or reorder what the name says, but a self-tested file is signed with your own key\nNext: type it without the control character: npx frai seal --dir \'out/py runs\' --issuer AcmeStudio --out zw.frai\n',
      );
      const bidi = sh('seal', '--dir', 'out/py runs', '--issuer', 'Fraisse \u202eConseil', '--out', 'zw.frai');
      expect(bidi.status).toBe(2);
      expect(bidi.stderr.replace(/\n +/g, ' ')).toContain("Next: type it without the control character: npx frai seal --dir 'out/py runs' --issuer 'Fraisse Conseil'");
      expect(bidi.stderr).not.toMatch(/[\u202a-\u202e\u2066-\u2069]/);
      expect(existsSync(path.join(dir, 'zw.frai'))).toBe(false);
      const long = sh('seal', '--dir', 'out/py runs', '--issuer', `FRAI${'X'.repeat(5000)}`, '--out', 'long.frai');
      expect(long.status).toBe(2);
      expect(long.stderr).toContain(`"FRAI${'X'.repeat(76)}…"`);
      expect(long.stderr.length).toBeLessThan(600);
      expect(existsSync(path.join(dir, 'caps.frai')) || existsSync(path.join(dir, 'long.frai'))).toBe(false);
      // Two packs from two permits; a permit file in the working folder matches the newest result.
      const latest = JSON.parse(readFileSync(path.join(dir, 'out', 'py runs', 'latest.json'), 'utf8'));
      const latestRuns = JSON.parse(readFileSync(path.join(dir, 'out', 'py runs', latest.approvals, 'result.json'), 'utf8')).rule.body.params.runs_per_arm;
      mkdirSync(path.join(dir, 'two'));
      const permits: Record<string, string> = {};
      for (const [i, pack] of ['approvals', 'audit-log'].entries()) {
        cpSync(path.join(dir, 'out', 'py runs', latest[pack]), path.join(dir, 'two', pack), { recursive: true });
        const permit = Claim.createPermit({ agent_url: `http://127.0.0.1:${47980 + i}`, sandbox: `s${i}`, owner: 'Ana Developer', authorised: true });
        writeFileSync(path.join(dir, `p${i + 1}.json`), `${JSON.stringify(permit, null, 2)}\n`);
        const res = JSON.parse(readFileSync(path.join(dir, 'two', pack, 'result.json'), 'utf8'));
        res.permit.sha256 = Claim.permitSha256(permit);
        // Its own settings and question ID, which the re-test command must give again (round 7 review).
        res.rule.body.params.threshold = 1000;
        res.rule.body.params.amount = 1800;
        res.claim = { ...res.claim, id: 'Q47', text: Claim.PACKS[pack].defaultClaim(res.rule.body.params).text };
        permits[pack] = `p${i + 1}.json`;
        writeFileSync(path.join(dir, 'two', pack, 'result.json'), JSON.stringify(res));
      }
      writeFileSync(path.join(dir, 'two', 'latest.json'), JSON.stringify({ approvals: 'approvals', 'audit-log': 'audit-log' }));
      const mixed = sh('seal', '--dir', 'two', '--issuer', 'Ana Developer', '--out', 'two.frai');
      expect(mixed.status).toBe(2);
      // A command wrapped with " \\" is read as one line, as the shell reads it (round 10, KN9-1).
      const said = mixed.stderr.replace(/ \\\n +/g, ' ').replace(/\n +/g, ' ');
      // Every option given (--issuer, --out) is kept in both seal commands (round 10, KN9-1).
      const m = /Next: test (\S+) again under (\S+), the permit of (\S+) \(the newest result\): npx frai test (\S+) --runs (\d+) --threshold 1000 --amount 1800 --claim-id Q47 --permit (\S+) --out two then: npx frai seal --dir two --issuer 'Ana Developer' --out two\.frai; or sign only (\S+): npx frai seal --dir two --packs (\S+) --issuer 'Ana Developer' --out two\.frai/.exec(said);
      expect(m, said).not.toBeNull();
      const [, older, file, newest, retest, runs, permitOpt, only, packsOpt] = m!;
      expect(Number(runs)).toBe(latestRuns);
      expect(new Set([older, newest])).toEqual(new Set(['approvals', 'audit-log']));
      expect([file, permitOpt]).toEqual([permits[newest], permits[newest]]);
      expect([retest, only, packsOpt]).toEqual([older, newest, newest]);
      expect(existsSync(path.join(dir, 'two.frai'))).toBe(false);
    });

    it("KN7-4: a folder whose name holds a quote is named plainly in the list, and quoted only in the command", () => {
      const dir = project('seal-quote', { 'README.md': '# x\n' });
      const env = { ...process.env, NO_COLOR: '1', FRAI_CONFIG_DIR: path.join(dir, '.cfg') };
      const sh = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env, timeout: 60000 });
      expect(sh('demo', '--runs', '2', '--seed', '14', '--out', "Ana's runs").status).toBe(0);
      const none = sh('seal', '--issuer', 'Ana Developer');
      expect(none.status).toBe(1);
      expect(none.stderr.replace(/\n +/g, ' ')).toBe(
        "No test results in .frai, so nothing was signed. Results are kept in other folders: Ana's runs (approvals, audit-log).\nNext: npx frai seal --dir 'Ana'\\''s runs' --issuer 'Ana Developer' signs the results in Ana's runs\n",
      );
      // The command, with its spaces as typed, works.
      const cmd = /Next: npx frai seal (--dir .+?) signs/.exec(none.stderr.replace(/\n +/g, ' '))![1];
      // It keeps the options given (round 10 review, KN9-1): the issuer is in it.
      const ok = spawnSync('/bin/sh', ['-c', `"${process.execPath}" "${CLI}" seal ${cmd} --out q.frai`], { cwd: dir, encoding: 'utf8', env, timeout: 60000 });
      expect(ok.status, ok.stderr).toBe(0);
      expect(existsSync(path.join(dir, 'q.frai'))).toBe(true);
    });

    it('KN9-1 (round 10 review): with no results at all, the Next line names the pack asked for and keeps every seal option', () => {
      const dir = project('seal-none', { 'README.md': '# x\n' });
      const env = { ...process.env, NO_COLOR: '1', FRAI_CONFIG_DIR: path.join(dir, '.cfg') };
      const r = spawnSync(process.execPath, [CLI, 'seal', '--dir', 'my res', '--packs', 'approvals', '--build', 'v1', '--issuer', 'Acme Labs', '--out', 'a b.frai', '--no-html'], { cwd: dir, encoding: 'utf8', env, timeout: 60000 });
      expect(r.status).toBe(1);
      expect(r.stderr.replace(/ \\\n +/g, ' ').replace(/\n +/g, ' ')).toBe(
        "No test results in my res, so nothing was signed.\nNext: npx frai test approvals --out 'my res' first, then npx frai seal --dir 'my res' --packs approvals --build v1 --issuer 'Acme Labs' --out 'a b.frai' --no-html\n",
      );
    });

    it('CLI-01e: a typo suggests frai check', () => {
      const r = run(empty, 'chek', 'example.com');
      expect(r.code).toBe(1);
      expect(r.out).toContain('frai check');
    });

    it('CLI-01b: help shows what frai is for, not the old documentation options', () => {
      const r = run(empty, '--help');
      expect(r.out).toContain('--offline');
      for (const old of ['--scan', '--setup', '--key', '--list-docs', '--export-pdf', '--show-config']) expect(r.out).not.toContain(old);
    });

    it('old options still work for people who use them', () => {
      expect(run(empty, '--show-config').code).toBe(0);
    });
  });

  describe('what counts as AI', () => {
    it('CLI-03c/03d: everyday string and validation helpers are not AI, and CI passes', () => {
      const dir = project('plain', {
        'package.json': '{"dependencies":{"ajv":"8"}}',
        'src/slug.js': 'export const slug = (t) => t.normalize("NFKD").toLowerCase();\n',
        'src/validate.js': 'import Ajv from "ajv";\nexport const v = new Ajv().compile({});\nexport const e = new TextEncoder().encode("x");\n',
      });
      const r = run(dir, '--ci', '--offline');
      expect(r.out).not.toContain('AI found');
      expect(r.code).toBe(0);
    });

    it('CLI-06c: the newest AI SDK (streamText from "ai") is found', () => {
      const dir = project('sdk5', {
        'package.json': '{"dependencies":{"ai":"5"}}',
        'app/api/chat/route.ts': 'import { streamText } from "ai";\nexport async function POST() { return streamText({ model: "openai/gpt-5", prompt: "hi" }).toTextStreamResponse(); }\n',
      });
      expect(run(dir, '--offline').out).toContain('route.ts');
    });

    it('CLI-06e: an OpenAI call in an .mjs file is found', () => {
      const dir = project('mjs', { 'bot.mjs': 'import OpenAI from "openai";\nawait new OpenAI().responses.create({ model: "gpt-5", input: "hi" });\n' });
      expect(run(dir, '--offline').out).toContain('bot.mjs');
    });

    it('CLI-06g: a monorepo with AI only in one workspace fails CI until it has a spec', () => {
      const dir = project('mono', {
        'package.json': '{"private":true,"workspaces":["apps/*"]}',
        'apps/web/package.json': '{"dependencies":{"ai":"5","@ai-sdk/openai":"2"}}',
        'apps/web/app/api/route.ts': 'import { generateText } from "ai";\nimport { openai } from "@ai-sdk/openai";\nexport const run = () => generateText({ model: openai("gpt-5"), prompt: "x" });\n',
      });
      const r = run(dir, '--ci', '--offline');
      expect(r.out).toContain('route.ts');
      expect(r.code).toBe(1);
    });

    it('C07: a raw fetch to an AI provider is AI with no SDK installed, and the spec must name it', () => {
      const dir = project('raw-fetch', {
        'package.json': '{"name":"raw"}',
        'src/server/chat.ts': 'export const ask = (q: string) => fetch("https://api.anthropic.com/v1/messages", { method: "POST", body: q });\n',
        'src/server/notes.ts': '// one day: fetch("https://api.openai.com/v1/responses")\nexport const x = 1;\n',
      });
      const r = run(dir, '--ci', '--offline');
      expect(r.out).toContain('AI found  1 file using Anthropic API');
      expect(r.out).toContain('src/server/chat.ts');
      expect(r.out).not.toContain('notes.ts');
      expect(r.code).toBe(1);
      writeFileSync(path.join(dir, 'FRAI-SPEC.md'), answeredSpec());
      expect(run(dir, '--offline').out).toContain('your code uses Anthropic');
    });

    it('CLI-07c: a minified third-party bundle is not AI', () => {
      const dir = project('vendor', { 'public/static/vendor.min.js': 'var a=new TextEncoder().encode("x");function b(c){return c.normalize()}' });
      const r = run(dir, '--ci', '--offline');
      expect(r.out).not.toContain('vendor.min.js');
      expect(r.code).toBe(0);
    });
  });

  describe('the notice in code', () => {
    it('CLI-08d: a notice inside a TODO comment does not count', () => {
      const dir = project('todo', {
        ...OPENAI,
        'src/components/Chat.tsx': 'import OpenAI from "openai";\n// TODO: show "You are chatting with an AI assistant" here\nexport const c = new OpenAI();\n',
      });
      expect(run(dir, '--offline').out).toContain('no notice in code');
    });

    it('CLI-08e: a system prompt is not a notice people see', () => {
      const dir = project('prompt', {
        ...OPENAI,
        'src/lib/prompt.ts': 'export const SYSTEM_PROMPT = "You are chatting with an AI assistant. Be brief.";\n',
        'src/server/chat.ts': [
          'import OpenAI from "openai";',
          'const messages = [{ role: "system", content: "You are chatting with an AI assistant." }];',
          'const instructions = `',
          'You are chatting with an AI assistant.',
          '`;',
          'export const c = new OpenAI();',
        ].join('\n'),
      });
      expect(run(dir, '--offline').out).toContain('no notice in code');
    });

    it('a real notice in a component still counts', () => {
      const dir = project('real-notice', {
        ...OPENAI,
        'src/components/ChatHeader.tsx': 'export const Header = () => <p>You are chatting with an AI assistant.</p>;\n',
      });
      expect(run(dir, '--offline').out).toContain('notice in code  src/components/ChatHeader.tsx');
    });

    it('a German notice counts, like on the site check', () => {
      const dir = project('de-notice', { ...OPENAI, 'src/components/Chat.tsx': 'export const Hi = () => <p>Sie chatten mit einem KI-Assistenten.</p>;\n' });
      expect(run(dir, '--offline').out).toContain('notice in code  src/components/Chat.tsx:1');
    });

    it('a notice in a language the rules do not read points to --any-language', () => {
      const dir = project('ro-offline', { ...OPENAI, 'src/components/Chat.tsx': 'export const Hi = () => <p>Salut! Eu sunt Ana, asistentul virtual bazat pe inteligență artificială.</p>;\n' });
      const r = run(dir);
      expect(r.out).toContain('no notice in code');
      expect(r.out).toContain('npx frai --any-language');
    });

    it('CLI-08f: in a 6,000-file repo a notice in the last folder is found', () => {
      const files: Record<string, string> = { ...OPENAI, 'src/zz/Notice.tsx': 'export const Notice = () => "You are chatting with an AI assistant.";\n' };
      for (let i = 0; i < 6000; i++) files[`src/f${i}.js`] = `export const v${i} = ${i};\n`;
      expect(run(project('big', files), '--offline').out).toContain('zz/Notice.tsx');
    }, 60_000);

    it('CLI-19c: classic machine learning gets prediction advice, not a chat notice', () => {
      const dir = project('sklearn', {
        'requirements.txt': 'scikit-learn==1.5\n',
        'train.py': 'from sklearn.linear_model import LogisticRegression\nmodel = LogisticRegression().fit([[0],[1]], [0,1])\n',
      });
      const r = run(dir, '--offline');
      expect(r.out).toContain('makes predictions');
      expect(r.out).not.toContain("You're chatting with an AI assistant");
    });
  });

  describe('which site is yours', () => {
    it('CLI-09h: a Deploy-with-Vercel badge is not your site', () => {
      const dir = project('badge', {
        ...OPENAI,
        'README.md': '# App\n[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?x=1)\nGet a key at https://platform.openai.com/api-keys\n',
      });
      expect(run(dir, '--json', '--offline').out).not.toContain('vercel.com/button');
    });

    it('CLI-09i: a single-quoted URL in .env.local is read', () => {
      const dir = project('envq', { ...OPENAI, '.env.local': "NEXT_PUBLIC_SITE_URL='https://example.org'\n" });
      expect(detectSiteUrl(dir)).toBe('https://example.org');
    });
  });

  describe('spec and CI', () => {
    it('CLI-11f: a spec that never names OpenAI is out of date, even if the template example does', () => {
      const dir = project('stale', OPENAI);
      spawnSync(process.execPath, [GATE, 'init'], { cwd: dir });
      const r = run(dir, '--ci', '--offline');
      expect(r.out).toContain('out of date');
      expect(r.code).toBe(1);
    });

    it('CLI-18c: AI code with no spec, or an empty spec, fails CI', () => {
      const dir = project('nospec', OPENAI);
      expect(run(dir, '--ci', '--offline').code).toBe(1);
      writeFileSync(path.join(dir, 'FRAI-SPEC.md'), '# empty\n');
      expect(run(dir, '--ci', '--offline').code).toBe(1);
    });

    it('CLI-12c: init on a repo that has a spec keeps it and adds CI', () => {
      const dir = project('init-existing', { 'FRAI-SPEC.md': '# mine\n' });
      expect(run(dir, 'init').code).toBe(0);
      expect(readFileSync(path.join(dir, 'FRAI-SPEC.md'), 'utf8')).toBe('# mine\n');
      const workflow = readFileSync(path.join(dir, '.github/workflows/rai-gate.yml'), 'utf8');
      expect(workflow).toContain('npx frai@latest --ci --offline');
      // CLI-11g: the comment says how to add the live-site check, and following it must work.
      expect(workflow).toContain('replace --offline with --url https://your.site');
    });

    it('CLI-12d/12e: init --out makes the folder, and CI finds the spec there', () => {
      const dir = project('init-out', {});
      expect(run(dir, 'init', '--out', 'specs/AI-SPEC.md').code).toBe(0);
      expect(existsSync(path.join(dir, 'specs/AI-SPEC.md'))).toBe(true);
      const workflow = readFileSync(path.join(dir, '.github/workflows/rai-gate.yml'), 'utf8');
      expect(workflow).toContain('--spec specs/AI-SPEC.md');
      expect(run(dir, '--offline', '--spec', 'specs/AI-SPEC.md').out).toContain('specs/AI-SPEC.md');
    });

    // Passes because the notice is in src/components/Chat.tsx, which the notice search reads as
    // product code: the spec's "AI assistant" label is backed by the code, the gate passes, and
    // the spec names OpenAI. Remove the component and CI fails (see the notice gate below).
    it('a fully answered spec passes the gate, and CI passes', () => {
      const dir = project('answered', { ...OPENAI, 'FRAI-SPEC.md': answeredSpec(), 'src/components/Chat.tsx': 'export const H = () => <p>You are chatting with an AI assistant.</p>;\n' });
      const r = run(dir, '--ci', '--offline');
      expect(r.out).toContain('PASS');
      expect(r.code).toBe(0);
    });

    it('CLI-11h: a spec with only warnings points to them instead of "nothing to fix"', () => {
      const dir = project('warn', { ...OPENAI, 'FRAI-SPEC.md': answeredSpec(UNMEASURED) });
      const r = run(dir, '--offline');
      expect(r.out).toContain('WARN');
      expect(r.out).toContain("read the gate's warnings");
      expect(r.out).not.toContain('nothing to fix');
    });

    it('CLI-13o: checking a spec that does not exist says so plainly', () => {
      const r = spawnSync(process.execPath, [GATE, 'check', 'nope.md'], { cwd: work, encoding: 'utf8' });
      expect(r.stderr).toContain('No spec at nope.md');
      expect(r.stderr).not.toContain('ENOENT');
      expect(r.status).toBe(2);
    });
  });

  describe('the notice gate in CI (C06)', () => {
    const DISCLOSURE = '- **User disclosure**: "AI assistant" label in the chat header';
    /** A spec the gate passes whose transparency answer admits there is no notice yet. */
    const noClaimSpec = () => answeredSpec().replace(DISCLOSURE, '- **User disclosure**: none yet, planned for the next release');
    const NOTICE = { 'src/components/Chat.tsx': 'export const H = () => <p>You are chatting with an AI assistant.</p>;\n' };
    const ANTHROPIC_FETCH = {
      'package.json': '{"name":"raw"}',
      'src/server/chat.ts': 'export const ask = (q: string) => fetch("https://api.anthropic.com/v1/messages", { method: "POST", body: JSON.stringify({ q }) });\n',
    };
    const anthropicSpec = (spec: string) => spec.replace(/OpenAI GPT/g, 'Anthropic Claude').replace('OpenAI training', 'Anthropic training');

    it('AI in the code with no notice fails CI, with the reason and the fix', () => {
      const dir = project('ci-no-notice', { ...OPENAI, 'FRAI-SPEC.md': noClaimSpec() });
      const r = run(dir, '--ci', '--offline');
      expect(r.out).toContain('PASS');
      expect(r.out).toContain('CI  fails');
      expect(r.out).toContain('AI is used in the code (src/ai.js), and no file tells people they are dealing with AI.');
      expect(r.out).toContain('fix: show a notice in the UI');
      expect(r.out).toContain('--notice-elsewhere');
      expect(r.out).not.toContain('says users are told');
      expect(r.code).toBe(1);
    });

    it('the same repo passes once the notice is in the code', () => {
      const dir = project('ci-notice', { ...OPENAI, ...NOTICE, 'FRAI-SPEC.md': noClaimSpec() });
      const r = run(dir, '--ci', '--offline');
      expect(r.out).toContain('notice in code  src/components/Chat.tsx:1');
      expect(r.out).toContain('CI  passes');
      expect(r.code).toBe(0);
    });

    it('a spec that claims a notice the code does not have fails CI and names the mismatch', () => {
      const dir = project('ci-claim', { ...OPENAI, 'FRAI-SPEC.md': answeredSpec() });
      const r = run(dir, '--ci', '--offline');
      expect(r.out).toContain('PASS');
      expect(r.out).toMatch(/not in the code {2}FRAI-SPEC\.md:\d+ says users are told \(User disclosure: "AI assistant" label in the chat header\), but no file in this repo tells them/);
      expect(r.out).toMatch(/FRAI-SPEC\.md:\d+ says users are told \(User disclosure: "AI assistant" label in the chat header\), but no notice was found in the code\./);
      expect(r.code).toBe(1);
    });

    it('the claim is checked even when the AI is in code frai cannot read', () => {
      const go = 'package main\n\nimport "net/http"\n\nfunc main() {\n\thttp.Post("https://api.openai.com/v1/chat/completions", "application/json", nil)\n}\n';
      const dir = project('ci-claim-go', { 'main.go': go, 'FRAI-SPEC.md': answeredSpec() });
      const r = run(dir, '--ci', '--offline');
      expect(r.out).toContain('No AI libraries or model calls found');
      expect(r.out).toContain('says users are told');
      expect(r.code).toBe(1);
    });

    it('C07 to C06: a raw fetch to api.anthropic.com counts as AI, and fails CI without a notice', () => {
      const dir = project('ci-raw-fetch', { ...ANTHROPIC_FETCH, 'FRAI-SPEC.md': anthropicSpec(noClaimSpec()) });
      const r = run(dir, '--ci', '--offline');
      expect(r.out).toContain('AI found  1 file using Anthropic API');
      expect(r.out).toContain('src/server/chat.ts');
      expect(r.out).toContain('no file tells people they are dealing with AI');
      expect(r.out).not.toContain('out of date');
      expect(r.code).toBe(1);
      writeFileSync(path.join(dir, 'src/Chat.tsx'), 'export const H = () => <p>You are chatting with an AI assistant.</p>;\n');
      expect(run(dir, '--ci', '--offline').code).toBe(0);
    });

    it('a raw call to a provider the spec never names makes the spec out of date', () => {
      const dir = project('ci-raw-stale', { ...ANTHROPIC_FETCH, ...NOTICE, 'FRAI-SPEC.md': noClaimSpec() });
      const r = run(dir, '--ci', '--offline');
      expect(r.out).toContain('your code uses Anthropic');
      expect(r.code).toBe(1);
    });

    it('--notice-elsewhere passes CI and is printed, never silent', () => {
      const dir = project('ci-elsewhere-flag', { ...OPENAI, 'FRAI-SPEC.md': answeredSpec() });
      const r = run(dir, '--ci', '--offline', '--notice-elsewhere', 'Intercom Messenger greeting');
      expect(r.out).toContain('notice elsewhere  Intercom Messenger greeting');
      expect(r.out).toContain('declared in --notice-elsewhere');
      expect(r.out).toContain('CI  passes');
      expect(r.out).toContain('trusting a notice outside this repo: Intercom Messenger greeting (--notice-elsewhere)');
      expect(r.code).toBe(0);
      const json = JSON.parse(run(dir, '--ci', '--offline', '--json', '--notice-elsewhere', 'Intercom Messenger greeting').out);
      expect(json.code.noticeElsewhere).toEqual({ where: 'Intercom Messenger greeting', declaredIn: '--notice-elsewhere' });
      expect(json.ci).toEqual({ pass: true, reasons: [] });
    });

    it('the escape hatch can live in the spec instead, and says which line declared it', () => {
      const spec = answeredSpec().replace(DISCLOSURE, `${DISCLOSURE}\n- **Notice outside this repo**: Intercom > Messenger > greeting`);
      const dir = project('ci-elsewhere-spec', { ...OPENAI, 'FRAI-SPEC.md': spec });
      const r = run(dir, '--ci', '--offline');
      expect(r.out).toContain('notice elsewhere  Intercom > Messenger > greeting');
      expect(r.out).toMatch(/declared in FRAI-SPEC\.md:\d+/);
      expect(r.out).toMatch(/trusting a notice outside this repo: Intercom > Messenger > greeting \(FRAI-SPEC\.md:\d+\)/);
      expect(r.code).toBe(0);
    });

    it('--notice-elsewhere also answers a live site where frai saw no notice', async () => {
      const gap = { url: 'https://shop.example', verdict: 'gap', headline: 'AI, and no notice seen', services: [], pagesChecked: ['https://shop.example/'], disclosureEvidence: [] };
      const server = http.createServer((_req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(gap)));
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      try {
        const dir = project('ci-site-gap', { ...OPENAI, ...NOTICE, 'FRAI-SPEC.md': noClaimSpec() });
        const site = (...args: string[]) =>
          new Promise<{ out: string; code: number | null }>((resolve) => {
            const env = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', FRAI_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
            const child = spawn(process.execPath, [CLI, '--ci', '--url', 'https://shop.example', ...args], { cwd: dir, env });
            let out = '';
            child.stdout.on('data', (d) => (out += d));
            child.stderr.on('data', (d) => (out += d));
            child.on('close', (code) => resolve({ out: out.replace(/\x1b\[[0-9;]*m/g, ''), code }));
          });
        const without = await site();
        expect(without.out).toContain('https://shop.example uses AI and does not tell visitors.');
        expect(without.code).toBe(1);
        const declared = await site('--notice-elsewhere', 'Intercom Messenger greeting');
        expect(declared.out).toContain('CI  passes');
        expect(declared.out).toContain('trusting a notice outside this repo: Intercom Messenger greeting (--notice-elsewhere)');
        expect(declared.out).not.toContain('add a notice where people meet the AI');
        expect(declared.code).toBe(0);
      } finally {
        server.close();
      }
    });

    it('an empty --notice-elsewhere is refused, not a silent pass', () => {
      const dir = project('ci-elsewhere-empty', OPENAI);
      const r = run(dir, '--ci', '--offline', '--notice-elsewhere', ' ');
      expect(r.out).toContain('--notice-elsewhere needs to say where');
      expect(r.code).toBe(2);
    });

    it('--json --ci lists why CI fails', () => {
      const dir = project('ci-json', { ...OPENAI, 'FRAI-SPEC.md': answeredSpec() });
      const r = run(dir, '--ci', '--offline', '--json');
      const json = JSON.parse(r.out);
      expect(json.ci.pass).toBe(false);
      expect(json.ci.reasons.map((x: { id: string }) => x.id)).toEqual(['no-notice', 'disclosure-not-in-code']);
      expect(json.specDisclosure).toMatchObject({ label: 'User disclosure', claimed: true, backedByCode: false });
      expect(r.code).toBe(1);
    });

    it('predictive-only machine learning is not failed for a missing chat notice', () => {
      const dir = project('ci-sklearn', {
        'requirements.txt': 'scikit-learn==1.5\n',
        'train.py': 'from sklearn.linear_model import LogisticRegression\nmodel = LogisticRegression().fit([[0],[1]], [0,1])\n',
      });
      const r = run(dir, '--ci', '--offline');
      expect(r.out).not.toContain('no file tells people they are dealing with AI');
    });
  });
});

describe('install size', () => {
  it('CLI-17b: the 231 MB Agent SDK is an optional peer of frai-gate, never a dependency', () => {
    const gate = JSON.parse(readFileSync(path.resolve(here, '../../frai-gate/package.json'), 'utf8'));
    expect(Object.keys(gate.dependencies ?? {})).not.toContain('@anthropic-ai/claude-agent-sdk');
    expect(gate.peerDependenciesMeta?.['@anthropic-ai/claude-agent-sdk']?.optional).toBe(true);
  });
});

describe.skipIf(!existsSync(CLI) || process.env.FRAI_LIVE !== '1')('frai CLI live (FRAI_LIVE=1)', () => {
  it('CLI-15d: frai check --ci fails for a site whose chat has no notice', (ctx) => {
    const r = run(work, 'check', 'crisp.chat', '--ci');
    // 5 free checks an hour per address: hitting that is not a failure of this case.
    if (/free checks for this hour/.test(r.out)) ctx.skip();
    expect(r.out).toContain('needs a notice');
    expect(r.code).toBe(1);
  }, 120_000);

  it('frai draft fills the gate answers from the code (hosted drafter)', (ctx) => {
    const dir = project('draft', { ...OPENAI, 'src/chat.ts': 'import OpenAI from "openai";\nconst ai = new OpenAI();\nexport const ask = (q: string) => ai.responses.create({ model: "gpt-5", input: q });\n' });
    spawnSync(process.execPath, [GATE, 'init'], { cwd: dir });
    const r = run(dir, 'draft', '--yes', '--print');
    if (/limit|too many|try again later/i.test(r.out) && r.code !== 0) ctx.skip();
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/Tier/);
    expect(r.out).toMatch(/OpenAI|GPT/i);
  }, 120_000);

  it('--any-language: a Romanian notice in a component is read by the hosted model and shown at its line', (ctx) => {
    const dir = project('ro-live', {
      ...OPENAI,
      'src/components/Chat.tsx': [
        'export const Chat = () => (',
        '  <aside className="rounded-xl border p-4">',
        '    <h2>Magazinul Verde</h2>',
        '    <p>Salut! Eu sunt Ana, asistentul virtual bazat pe inteligență artificială.</p>',
        '  </aside>',
        ');',
      ].join('\n'),
    });
    const r = run(dir, '--any-language');
    if (/too many reads/i.test(r.out)) ctx.skip();
    expect(r.out, r.out).toContain('notice in code  src/components/Chat.tsx:4');
    expect(r.out).toContain('(ro, read by AI)');
    expect(r.out).toMatch(/sent \d+ UI strings \(\d+ characters, no code\)/);
    expect(r.out).not.toContain('show a notice');
  }, 60_000);

  it('--any-language: a person introducing themselves in Romanian is not a notice', (ctx) => {
    const dir = project('ro-human-live', {
      ...OPENAI,
      'src/components/Chat.tsx': 'export const Chat = () => <p>Bună! Sunt Andreea de la echipa de suport. Îți răspund personal.</p>;\n',
    });
    const r = run(dir, '--any-language');
    if (/too many reads/i.test(r.out)) ctx.skip();
    expect(r.out, r.out).toContain('no notice in code');
    expect(r.out).toMatch(/read \d+ UI strings? in any language: none says it is AI/);
    expect(r.out).toContain('show a notice');
  }, 60_000);

  it('CLI-15e: frai check on an address that does not exist fails', () => {
    expect(run(work, 'check', 'not-a-real-site-frai-test.com').code).toBe(1);
  }, 60_000);
});
