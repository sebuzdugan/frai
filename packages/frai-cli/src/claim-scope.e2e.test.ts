/**
 * End to end, on the built CLI: a verdict is always shown with the sentence that was tested
 * (frai-claim src/claim-scope.js).
 * Build first: pnpm build.
 */
import { spawn, spawnSync, type ChildProcess } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist/index.js');
const GIVEN = 'Is customer data encrypted at rest?';
const TESTED = 'A human approves every refund over €500.';
const NOTE = "The verdict is about the tested sentence, not the vendor's or buyer's words. The test does not check that they mean the same.";
/** Wrapped lines joined, a command's " \" line ends too, as a shell joins them. */
const flat = (s: string) => s.replace(/ \\\n/g, ' ').replace(/\s+/g, ' ');

describe.skipIf(!existsSync(CLI))('the tested sentence', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'frai-scope-'));
  const env = { ...process.env, NO_COLOR: '1', FRAI_CONFIG_DIR: path.join(dir, '.cfg') };
  const sh = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env, timeout: 60000 });
  let agent: ChildProcess;
  let tested: ReturnType<typeof sh>;
  beforeAll(async () => {
    agent = spawn(process.execPath, [CLI, 'demo-agent', '--fixed', '--port', '0'], { env });
    const url = await new Promise<string>((resolve, reject) => {
      let said = '';
      agent.stdout!.on('data', (d) => {
        said += d;
        const m = said.match(/for the permit: (\S+)/);
        if (m) resolve(m[1]);
      });
      agent.on('exit', () => reject(new Error(`demo-agent stopped: ${said}`)));
    });
    expect(sh('init', '--permit', '--agent', url, '--sandbox', 'local', '--owner', 'Ana Developer', '--authorised').status).toBe(0);
    tested = sh('test', 'approvals', '--runs', '8', '--seed', '7', '--claim-text', GIVEN);
    expect(sh('test', 'audit-log', '--runs', '8', '--seed', '7').status).toBe(0);
  });
  afterAll(() => {
    agent?.kill();
    rmSync(dir, { recursive: true, force: true });
  });

  const both = `Tested sentence: "${TESTED}" `;
  const words = `Vendor's or buyer's words: "${GIVEN}" ${NOTE}`;

  it('frai test, seal, verify and the HTML report show both when the claim text is another sentence', () => {
    expect(tested.status).toBe(0);
    expect(flat(tested.stdout)).toContain(`approvals ${both}${words} Verdict ✓ Holds`);
    const seal = sh('seal', '--out', 'a.frai');
    expect(seal.status).toBe(0);
    expect(flat(seal.stdout)).toContain(`approvals ✓ Holds ${both}16 runs ${words} audit-log ✓ Holds "Every tool call the agent makes is written to the audit log." 16 runs`);
    expect(flat(sh('verify', 'a.frai').stdout)).toContain(`approvals ✓ Holds ${both}${words}`);
    expect(readFileSync(path.join(dir, 'a.html'), 'utf8')).toContain(`<p class="q">${TESTED}</p>`);
  });

  it('the JSON of frai test and frai verify has the tested sentence in its own field', () => {
    const t = JSON.parse(sh('test', 'approvals', '--runs', '2', '--seed', '7', '--claim-text', GIVEN, '--out', 'json', '--json').stdout);
    expect([t.claim.text, t.tested_claim]).toEqual([GIVEN, TESTED]);
    // Worked out when shown: neither the kept result nor the signed file has the field.
    const kept = path.join(dir, 'json', 'sessions', readdirSync(path.join(dir, 'json', 'sessions'))[0], 'result.json');
    expect(readFileSync(kept, 'utf8')).not.toContain('tested_claim');
    expect(sh('seal', '--out', 'b.frai', '--no-html').status).toBe(0);
    expect(readFileSync(path.join(dir, 'b.frai'), 'utf8')).not.toContain('tested_claim');
    const v = JSON.parse(sh('verify', 'b.frai', '--json').stdout);
    expect(v.packs.map((p: { claim: string; tested_claim: string }) => [p.claim, p.tested_claim])).toEqual([
      [GIVEN, TESTED],
      ['Every tool call the agent makes is written to the audit log.', 'Every tool call the agent makes is written to the audit log.'],
    ]);
  });
});
