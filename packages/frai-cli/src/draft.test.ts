/** What frai draft says about where the code goes: true with the user's own Claude, on frai.cc, and when one follows the other. */
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ownClaude = vi.fn<[string], Promise<string>>();
vi.mock('frai-gate', () => ({ draftGateSection: ownClaude }));
const answer = vi.fn<[string], Promise<string>>();
vi.mock('node:readline/promises', () => ({ default: { createInterface: () => ({ question: answer, close: () => {} }) } }));

describe('frai draft says where the code goes', () => {
  let root: string;
  let said: string;
  const tty = process.stdin.isTTY;
  const sent = vi.fn(async (_url: string, _init: { body: string }) => new Response(JSON.stringify({ section: '### from frai.cc' })));
  const draft = async (options: { yes?: boolean } = {}) => {
    const { runDraft } = await import('./draft.js');
    return runDraft({ root, print: true, ...options });
  };

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'frai-draft-'));
    writeFileSync(path.join(root, 'chat.js'), 'import OpenAI from "openai";\nnew OpenAI();\n');
    said = '';
    vi.spyOn(console, 'log').mockImplementation((s = '') => {
      said += `${s}\n`.replace(/\x1b?\[\d+m/g, '');
    });
    vi.stubGlobal('fetch', sent);
    for (const name of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']) vi.stubEnv(name, '');
    for (const mock of [ownClaude, answer, sent]) mock.mockClear();
    process.stdin.isTTY = true;
  });
  afterEach(() => {
    process.stdin.isTTY = tty;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it('with the user\'s own Claude: the code it reads leaves the machine, but not to frai.cc', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'made-up');
    ownClaude.mockResolvedValue('### from Claude');
    expect(await draft()).toBe(0);
    expect(sent).not.toHaveBeenCalled();
    expect(said).toContain('Using your own Claude. The code it reads is sent to Anthropic, or to the Claude service you set\n  up, under your own account. frai.cc is used only if that fails and you say yes.');
    expect(said).not.toMatch(/nothing leaves/i);
  });

  it('with --yes, says before Claude reads anything that frai.cc is next if it fails', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'made-up');
    ownClaude.mockRejectedValue(new Error('no credit'));
    expect(await draft({ yes: true })).toBe(0);
    expect(sent).toHaveBeenCalledTimes(1);
    expect(said).toContain('If that fails, frai.cc drafts instead (--yes).');
    expect(said).not.toMatch(/not sent to frai\.cc/);
  });

  it('when Claude fails and the answer is no: nothing went to frai.cc, which is all it can say', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'made-up');
    ownClaude.mockRejectedValue(new Error('no credit'));
    answer.mockResolvedValue('n');
    expect(await draft()).toBe(1);
    expect(sent).not.toHaveBeenCalled();
    expect(said).toContain('Stopped. Nothing was sent to https://www.frai.cc.');
    expect(said).not.toContain('Nothing was sent.');
  });

  it('on frai.cc: says what is sent, and that a key inside a listed file goes with it', async () => {
    answer.mockResolvedValue('y');
    for (const name of ['.env.js', '.env.production.js']) writeFileSync(path.join(root, name), 'import OpenAI from "openai";\nexport const key = "made-up";\n');
    expect(await draft()).toBe(0);
    expect(said).toContain('FRAI will send your project name, the AI libraries found, and the paths and first 120 lines of these\n  files to https://www.frai.cc to draft your answers:\n    chat.js\n');
    expect(said).toContain('frai.cc passes them to its AI provider and does not store them. .env files are not sent, but a key\n  written in a file above would be.');
    expect(said).not.toMatch(/secrets are never read/);
    expect(JSON.parse(sent.mock.calls[0][1].body).files.map((f: { path: string }) => f.path)).toEqual(['chat.js']);
  });

  it('with --yes it does not ask, but still says what it sends and where', async () => {
    expect(await draft({ yes: true })).toBe(0);
    expect(answer).not.toHaveBeenCalled();
    expect(said).toContain('Sending your project name, the AI libraries found, and the path and first 120 lines of 1 file to\n  https://www.frai.cc (--yes).');
  });

  it('with no terminal to ask, it does not call a draft by your own Claude local', async () => {
    process.stdin.isTTY = false;
    expect(await draft()).toBe(1);
    expect(sent).not.toHaveBeenCalled();
    expect(said).toContain('Re-run with --yes to allow it, or set ANTHROPIC_API_KEY to draft with your own Claude, which sends\n  the code it reads to Anthropic.');
  });
});
