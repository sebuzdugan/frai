/**
 * `frai draft`: fills the FRAI Gate answers from the code, then writes them into the spec.
 *
 * It prefers the user's own Claude (Claude Code or ANTHROPIC_API_KEY) because that reads the whole
 * repo; the code it reads goes to Anthropic under their account, not to frai.cc. With no key, or when
 * that fails, it falls back to the hosted drafter on frai.cc, and asks first, because that means
 * sending the start of the AI-related files. What it prints must say where the code goes in each case.
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import readline from 'node:readline/promises';
import { Scanners } from 'frai-core';

const require = createRequire(import.meta.url);

const HOSTED = process.env.FRAI_API_URL || 'https://www.frai.cc';
const MAX_FILES = 8;
const MAX_LINES = 120;

export interface DraftOptions {
  root?: string;
  yes?: boolean;
  print?: boolean;
  out?: string;
}

const bold = (s: string) => `[1m${s}[0m`;
const dim = (s: string) => `[2m${s}[0m`;

function excerpt(file: string): string {
  try {
    return readFileSync(file, 'utf8').split('\n').slice(0, MAX_LINES).join('\n');
  } catch {
    return '';
  }
}

function hasLocalAgentAuth(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_CODE_OAUTH_TOKEN);
}

async function draftLocally(root: string): Promise<string | null> {
  try {
    const { draftGateSection } = (await import('frai-gate')) as { draftGateSection: (cwd: string) => Promise<string> };
    return await draftGateSection(root);
  } catch (error) {
    console.log(dim(`  Your own Claude could not draft (${error instanceof Error ? error.message.split('\n')[0] : 'unknown'}).`));
    return null;
  }
}

async function draftHosted(root: string, files: string[], libraries: string[], projectName: string, yes: boolean): Promise<string | null> {
  const payload = {
    project: projectName,
    libraries,
    files: files.slice(0, MAX_FILES).map((f) => ({ path: path.relative(root, f), excerpt: excerpt(f) })),
  };

  if (!yes && !process.stdin.isTTY) {
    // Nobody is there to answer, and sending someone's code on a guess is not ours to make.
    console.log(`\n  This would send ${payload.files.length} file excerpt${payload.files.length === 1 ? '' : 's'} to ${HOSTED}, and there is no terminal to ask.`);
    console.log(dim('  Re-run with --yes to allow it, or set ANTHROPIC_API_KEY to draft with your own Claude, which sends\n  the code it reads to Anthropic.\n'));
    return null;
  }

  if (!yes) {
    console.log(`\n  FRAI will send your project name, the AI libraries found, and the paths and first ${MAX_LINES} lines of these\n  files to ${HOSTED} to draft your answers:`);
    payload.files.forEach((f) => console.log(dim(`    ${f.path}`)));
    console.log(dim('  frai.cc passes them to its AI provider and does not store them. .env files are not sent, but a key\n  written in a file above would be.'));
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = (await rl.question('  Send them? [y/N] ')).trim().toLowerCase();
    rl.close();
    if (answer !== 'y' && answer !== 'yes') {
      console.log(`  Stopped. Nothing was sent to ${HOSTED}.`);
      return null;
    }
  } else {
    console.log(dim(`  Sending your project name, the AI libraries found, and the path${payload.files.length === 1 ? '' : 's'} and first ${MAX_LINES} lines of ${payload.files.length} file${payload.files.length === 1 ? '' : 's'} to\n  ${HOSTED} (--yes).`));
  }

  console.log(dim('  Drafting…'));
  let res: Response;
  try {
    res = await fetch(`${HOSTED}/api/cli/draft-spec`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(180_000),
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    console.log(`  ${timedOut ? 'The drafter took over three minutes and was stopped. Try again.' : `Could not reach ${HOSTED}.`}`);
    return null;
  }
  const body = (await res.json().catch(() => null)) as { section?: string; error?: string } | null;
  if (!res.ok || !body?.section) {
    console.log(`  ${body?.error ?? `The hosted drafter failed (${res.status}).`}`);
    return null;
  }
  return body.section;
}

/** Comments and code blocks as blanks of the same length: a heading in one is an example, not a section. */
const blankExamples = (md: string) => md.replace(/<!--[\s\S]*?-->|^ {0,3}(```|~~~)[\s\S]*?^ {0,3}\1/gm, (m) => m.replace(/[^\r\n]/g, ' '));

/** Where the gate section's body starts and ends: at the next heading of its level or above, or a `---` line. */
function gateSection(spec: string): { from: number; end: number } | null {
  const plain = blankExamples(spec);
  const heading = /^\ufeff?## FRAI Gate\b.*$/m.exec(plain);
  if (!heading) return null;
  const from = heading.index + heading[0].trimEnd().length;
  const length = plain.slice(from).search(/\r?\n(?=---[ \t]*(?:\r?\n|$)|#{1,2}[ \t])/);
  return { from, end: length === -1 ? spec.length : from + length };
}

/** Text without its blank lines and the space around each line, to tell an untouched template from someone's text. */
const bare = (md: string) => md.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join('\n');

/** Keeps a file as it is beside itself, under a name that is still free. */
function keepCopy(file: string): string {
  const { dir, name, ext } = path.parse(file);
  for (let n = 1; ; n++) {
    const copy = path.join(dir, `${name}.before-draft${n === 1 ? '' : `-${n}`}${ext}`);
    if (existsSync(copy)) continue;
    writeFileSync(copy, readFileSync(file), { flag: 'wx' });
    return copy;
  }
}

/**
 * Replaces the gate section of a spec and nothing else. Unless that section is still the untouched
 * template, the spec as it was is kept beside it: whatever stood there was someone's.
 */
export function mergeIntoSpec(specPath: string, section: string): { merged: boolean; backup?: string; notUtf8?: boolean } {
  let spec: string;
  try {
    spec = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(specPath));
  } catch {
    return { merged: false, notUtf8: true }; // rewriting it would lose every accented letter
  }
  const at = gateSection(spec);
  if (!at) return { merged: false };
  const template = readFileSync(path.join(path.dirname(require.resolve('frai-gate/package.json')), 'assets', 'rai-spec-template.md'), 'utf8');
  const inTemplate = gateSection(template)!;
  const empty = template.slice(inTemplate.from, inTemplate.end);
  // Comments count: a person can answer in one. Only the template's own may be there, or none.
  const untouched = [empty, empty.replace(/<!--[\s\S]*?-->/g, ''), ''].map(bare);
  const backup = untouched.includes(bare(spec.slice(at.from, at.end))) ? undefined : keepCopy(specPath);
  const nl = spec.includes('\r\n') ? '\r\n' : '\n';
  const answers = `\n\n${section.trim()}\n`.replace(/\r?\n/g, nl);
  writeFileSync(specPath, spec.slice(0, at.from) + answers + spec.slice(at.end));
  return { merged: true, backup };
}

export async function runDraft(options: DraftOptions = {}): Promise<number> {
  const root = options.root ?? process.cwd();
  const pkg = existsSync(path.join(root, 'package.json'))
    ? (JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { name?: string })
    : {};
  // Said before anything is asked of an AI, so its answers are not lost for a name.
  const out = path.resolve(root, options.out ?? 'rai-gate-draft.md');
  if (!options.print && existsSync(out) && statSync(out).isDirectory()) {
    console.error(`\n  ${path.relative(root, out)} is a folder, so nothing was drafted. Name a file with --out.\n`);
    return 1;
  }
  let folder = path.dirname(out);
  while (!existsSync(folder) && path.dirname(folder) !== folder) folder = path.dirname(folder);
  if (!options.print && existsSync(folder) && !statSync(folder).isDirectory()) {
    console.error(`\n  ${path.relative(root, folder)} is a file, not a folder, so nothing was drafted. Choose another name with --out.\n`);
    return 1;
  }
  const scan = Scanners.scanCodebase({ root });
  // A .env.js can call an AI library too: a file named .env is never read for a draft.
  const files: string[] = (scan.aiFiles ?? []).filter((f: string) => !path.basename(f).startsWith('.env'));

  if (files.length === 0) {
    console.log('\n  No AI code found in this project, so there is nothing to draft.');
    console.log(dim('  If your AI lives elsewhere, run this in that repo.\n'));
    return 0;
  }

  const libraryNames = new Set<string>();
  // SDK imports, and provider APIs the code calls over plain HTTP.
  const matches = [...Object.values((scan.aiLibraryMatches ?? {}) as Record<string, string[]>), ...Object.values((scan.aiEndpointMatches ?? {}) as Record<string, string[]>)];
  for (const libs of matches) {
    for (const lib of libs ?? []) libraryNames.add(lib);
  }

  console.log(`\n${bold('Drafting your gate answers')}`);
  console.log(dim(`  ${files.length} AI file${files.length === 1 ? '' : 's'}${libraryNames.size ? `, using ${[...libraryNames].join(', ')}` : ''}`));

  let section: string | null = null;
  if (hasLocalAgentAuth()) {
    console.log(dim('  Using your own Claude. The code it reads is sent to Anthropic, or to the Claude service you set\n  up, under your own account. ' + (options.yes ? 'If that fails, frai.cc drafts instead (--yes).' : 'frai.cc is used only if that fails and you say yes.')));
    section = await draftLocally(root);
  }
  if (!section) {
    section = await draftHosted(root, files, [...libraryNames], pkg.name ?? path.basename(root), Boolean(options.yes));
  }
  if (!section) return 1;

  if (options.print) {
    console.log(`\n${section}\n`);
    return 0;
  }

  const specPath = ['FRAI-SPEC.md', 'frai-spec.md'].map((f) => path.join(root, f)).find((f) => existsSync(f));
  const { merged, backup, notUtf8 } = specPath ? mergeIntoSpec(specPath, section) : { merged: false, backup: undefined, notUtf8: false };
  if (specPath && merged) {
    console.log(`\n  Wrote the answers into ${path.relative(root, specPath)}.`);
    if (backup) console.log(`  Its gate section was not empty, so the file as it was is kept in ${path.relative(root, backup)}.`);
    console.log(dim('  Read them, replace every "NEEDS HUMAN INPUT", then run: npx frai gate check FRAI-SPEC.md\n'));
    return 0;
  }

  if (specPath && notUtf8) console.log(`\n  ${path.relative(root, specPath)} is not saved as UTF-8, so it was left as it is. Save it as UTF-8 to have the answers written into it.`);

  mkdirSync(path.dirname(out), { recursive: true });
  const draft = `${section}\n`;
  const kept = existsSync(out) && readFileSync(out, 'utf8') !== draft ? keepCopy(out) : undefined;
  writeFileSync(out, draft);
  console.log(`\n  Wrote ${path.relative(root, out)}.`);
  if (kept) console.log(`  There was a file with that name, so it is kept in ${path.relative(root, kept)}.`);
  console.log(dim('  Paste it into your spec under "## FRAI Gate", or run npx frai gate init first.\n'));
  return 0;
}
