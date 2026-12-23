/** What frai draft says about where the code goes: true with the user's own Claude, on frai.cc, and when one follows the other. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { createRequire } from 'module';
import { tmpdir } from 'os';
import path from 'path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ownClaude = vi.fn<[string], Promise<string>>();
vi.mock('frai-gate', () => ({ draftGateSection: ownClaude }));
const answer = vi.fn<[string], Promise<string>>();
vi.mock('node:readline/promises', () => ({ default: { createInterface: () => ({ question: answer, close: () => {} }) } }));

describe('frai draft says where the code goes', () => {
  let root: string;
  let said: string;
  const tty = process.stdin.isTTY;
  const sent = vi.fn(async (_url: string, _init: { body: string }) => new Response(JSON.stringify({ section: '### from frai.cc' })));
  const draft = async (options: { yes?: boolean; print?: boolean; out?: string } = {}) => {
    const { runDraft } = await import('./draft.js');
    return runDraft({ root, print: true, ...options });
  };

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'frai-draft-'));
    writeFileSync(path.join(root, 'chat.js'), 'import OpenAI from "openai";\nnew OpenAI();\n');
    said = '';
    for (const say of ['log', 'error'] as const)
      vi.spyOn(console, say).mockImplementation((s = '') => {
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

  it('--out that names a folder is said before anything is asked', async () => {
    mkdirSync(path.join(root, 'docs'));
    expect(await draft({ yes: true, print: false, out: 'docs' })).toBe(1);
    expect(said).toContain('docs is a folder, so nothing was drafted');
    expect(sent).not.toHaveBeenCalled();
    expect(existsSync(path.join(root, 'rai-gate-draft.md'))).toBe(false);
  });

  it('a folder under the usual name is named, and does not matter when the draft is only printed', async () => {
    mkdirSync(path.join(root, 'rai-gate-draft.md'));
    expect(await draft({ yes: true, print: false })).toBe(1);
    expect(said).toContain('rai-gate-draft.md is a folder, so nothing was drafted');
    expect(await draft({ yes: true, print: true })).toBe(0);
  });

  it('--out inside a file is said before anything is asked', async () => {
    writeFileSync(path.join(root, 'README.md'), 'Ours.\n');
    expect(await draft({ yes: true, print: false, out: 'README.md/sub/x.md' })).toBe(1);
    expect(readFileSync(path.join(root, 'README.md'), 'utf8')).toBe('Ours.\n');
    expect(sent).not.toHaveBeenCalled();
  });

  it('a folder named with --out is made, so the answers are not lost', async () => {
    expect(await draft({ yes: true, print: false, out: 'docs/spec.md' })).toBe(0);
    expect(readFileSync(path.join(root, 'docs/spec.md'), 'utf8')).toBe('### from frai.cc\n');
  });

  it.each([undefined, 'docs-spec.md'])('a file it would write over is kept (--out %s)', async (out) => {
    const file = path.join(root, out ?? 'rai-gate-draft.md');
    writeFileSync(file, 'Notes the team wrote.\n');
    expect(await draft({ yes: true, print: false, out })).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('### from frai.cc\n');
    const copy = file.replace('.md', '.before-draft.md');
    expect(readFileSync(copy, 'utf8')).toBe('Notes the team wrote.\n');
    expect(said).toContain(`it is kept in ${path.basename(copy)}.`);
    await draft({ yes: true, print: false, out }); // the same answer again: nothing to keep
    expect(readdirSync(root).filter((f) => f.includes('before-draft'))).toEqual([path.basename(copy)]);
  });

  it('a spec that is not saved as UTF-8 is left as it is, and the answers go into a file of their own', async () => {
    const before = Buffer.from('# M\xfcller caf\xe9\n\n## FRAI Gate\n\ndecided by Zo\xeb\n', 'latin1');
    const spec = path.join(root, 'FRAI-SPEC.md');
    writeFileSync(spec, before);
    expect(await draft({ yes: true, print: false })).toBe(0);
    expect(readFileSync(spec).equals(before)).toBe(true);
    expect(readFileSync(path.join(root, 'rai-gate-draft.md'), 'utf8')).toBe('### from frai.cc\n');
    expect(said).toContain('FRAI-SPEC.md is not saved as UTF-8, so it was left as it is.');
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

describe('frai draft writes into the gate section of the spec and nowhere else', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'frai-spec-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  let n = 0;
  const merge = async (spec: string) => {
    const { mergeIntoSpec } = await import('./draft.js');
    const at = path.join(dir, String(++n));
    mkdirSync(at);
    const file = path.join(at, 'FRAI-SPEC.md');
    writeFileSync(file, spec);
    const r = mergeIntoSpec(file, '### 1 · Risk tier\n\n- **Tier**: limited\n');
    return { ...r, spec: readFileSync(file, 'utf8'), files: readdirSync(at).sort(), at, file };
  };
  const TEMPLATE = readFileSync(path.join(path.dirname(createRequire(import.meta.url).resolve('frai-gate/package.json')), 'assets/rai-spec-template.md'), 'utf8').trimEnd();
  const [BEFORE, GATE] = [TEMPLATE.slice(0, TEMPLATE.indexOf('## FRAI Gate')), TEMPLATE.slice(TEMPLATE.indexOf('## FRAI Gate'), TEMPLATE.lastIndexOf('\n---')).trimEnd()];
  const DRAFT = '## FRAI Gate\n\n### 1 · Risk tier\n\n- **Tier**: limited\n';

  it.each([
    ['the next heading', '\n## Rollout plan\n\nTen users first.\n\n## Open risks\n\n- **Vendor**: none yet\n'],
    ['a heading above it', '\n# Appendix\n\nThe contract.\n'],
    ['a --- line', '\n---\n\nNotes the team wrote.\n'],
    ['the end of the file', ''],
  ])('the untouched template: keeps every word before and after the gate, up to %s, and makes no copy', async (_what, after) => {
    for (const gate of [GATE, GATE.replace(/<!--[\s\S]*?-->\n*/g, '')]) {
      const r = await merge(`${BEFORE}${gate}\n${after}`);
      expect(r.spec).toBe(`${BEFORE}${DRAFT}${after}`);
      expect([r.merged, r.backup, r.files]).toEqual([true, undefined, ['FRAI-SPEC.md']]);
    }
  });

  it.each([
    ['an answer on the line', '- **Tier**: high, signed off by Ana on 3 Dec\n'],
    ['an answer under the field', '- **Retention**:\n  - 30 days in eu-west-1\n'],
    ['other bullets', '* Tier: high\n'],
    ['a paragraph', 'We met on 3 Dec and chose high.\n'],
    ['a comment', '<!-- Ana: legal says this is HIGH -->\n'],
    ['the whole template and a comment', `${GATE.slice('## FRAI Gate'.length).trim()}\n<!-- Ana: legal says this is HIGH -->\n`],
    ['words added inside one of the template\'s comments', GATE.slice('## FRAI Gate'.length).trim().replace('-->', 'Ana: HIGH -->') + '\n'],
    ['text under a *** rule', '- **Tier**:\n\n***\n\nOur notes.\n'],
    ['text under an underlined heading', '- **Tier**:\n\nRollout plan\n---\n\nTen users.\n'],
  ])('keeps a copy of the file when the gate holds %s', async (_what, text) => {
    const before = `# Spec\n\n## FRAI Gate\n\n${text}\n## Rollout plan\n`;
    const r = await merge(before);
    expect(r.files).toEqual(['FRAI-SPEC.before-draft.md', 'FRAI-SPEC.md']);
    expect(readFileSync(r.backup!, 'utf8')).toBe(before);
    expect(r.spec).toMatch(/\n## Rollout plan\n$/);
    const { mergeIntoSpec } = await import('./draft.js');
    expect(path.basename(mergeIntoSpec(r.file, 'again').backup!)).toBe('FRAI-SPEC.before-draft-2.md');
    expect(readFileSync(r.backup!, 'utf8')).toBe(before);
  });

  it('never writes into a comment or a code block that shows the heading', async () => {
    const example = '<!-- Example:\n## FRAI Gate\n- **Tier**: high\n-->\n\n```md\n## FRAI Gate\n```\n\n';
    const r = await merge(`${example}${GATE}\n\n## Next\n`);
    expect(r.spec).toBe(`${example}${DRAFT}\n## Next\n`);
  });

  it('sees that a code block may be indented, and that a file may start with a byte order mark', async () => {
    const example = '- An example:\n\n  ```md\n## FRAI Gate\n  ```\n\n';
    expect((await merge(`${example}${GATE}\n\n## Next\n`)).spec).toBe(`${example}${DRAFT}\n## Next\n`);
    const gate = GATE.slice(GATE.indexOf('## FRAI Gate'));
    const marked = await merge(`\ufeff${gate}\n\n## Next\n`);
    expect([marked.merged, marked.spec.slice(0, 13), marked.spec.endsWith('\n## Next\n')]).toEqual([true, '\ufeff## FRAI Gate', true]);
  });

  it('keeps Windows line ends', async () => {
    const r = await merge(`${GATE}\n\n## Next\n`.replace(/\n/g, '\r\n'));
    expect(r.spec).toBe(`${DRAFT}\n## Next\n`.replace(/\n/g, '\r\n'));
    expect(r.backup).toBeUndefined();
  });

  it.each(['# Spec\n\nWe discuss the ## FRAI Gate here.\n', '## FRAI Gateway\n\nOur API.\n'])('leaves a spec without the section alone: %j', async (spec) => {
    const r = await merge(spec);
    expect([r.merged, r.spec, r.files]).toEqual([false, spec, ['FRAI-SPEC.md']]);
  });
});
