/**
 * `frai draft`: fills the FRAI Gate answers from the code, then writes them into the spec.
 *
 * It prefers the user's own Claude (Claude Code or ANTHROPIC_API_KEY) because that reads the whole
 * repo; the code it reads goes to Anthropic under their account, not to frai.cc. With no key, or when
 * that fails, it falls back to the hosted drafter on frai.cc, and asks first, because that means
 * sending the start of the AI-related files. What it prints must say where the code goes in each case.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { Scanners } from 'frai-core';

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

/**
 * Replaces the gate section of a spec and nothing else: it ends at the next `## ` heading or `---`
 * line. When someone has already answered a field in it, the spec as it was is kept beside it.
 */
export function mergeIntoSpec(specPath: string, section: string): { merged: boolean; backup?: string } {
  const spec = readFileSync(specPath, 'utf8');
  const heading = /^## FRAI Gate.*$/m.exec(spec);
  if (!heading) return { merged: false };
  const from = heading.index + heading[0].length;
  const length = spec.slice(from).search(/\r?\n(?=---[ \t]*\r?$|## )/m);
  const end = length === -1 ? spec.length : from + length;
  const answered = /^\s*- \*\*.*:[ \t]*\S/m.test(spec.slice(from, end).replace(/<!--[\s\S]*?-->/g, ''));
  let backup: string | undefined;
  if (answered) {
    const { dir, name, ext } = path.parse(specPath);
    for (let n = 1; !backup; n++) {
      const file = path.join(dir, `${name}.before-draft${n === 1 ? '' : `-${n}`}${ext}`);
      if (!existsSync(file)) backup = file;
    }
    writeFileSync(backup, spec, { flag: 'wx' });
  }
  writeFileSync(specPath, `${spec.slice(0, heading.index)}## FRAI Gate\n\n${section.trim()}\n${spec.slice(end)}`);
  return { merged: true, backup };
}

export async function runDraft(options: DraftOptions = {}): Promise<number> {
  const root = options.root ?? process.cwd();
  const pkg = existsSync(path.join(root, 'package.json'))
    ? (JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { name?: string })
    : {};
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
  const { merged, backup } = specPath ? mergeIntoSpec(specPath, section) : { merged: false, backup: undefined };
  if (specPath && merged) {
    console.log(`\n  Wrote the answers into ${path.relative(root, specPath)}.`);
    if (backup) console.log(`  It already had answers, so the file as it was is kept in ${path.relative(root, backup)}.`);
    console.log(dim('  Read them, replace every "NEEDS HUMAN INPUT", then run: npx frai gate check FRAI-SPEC.md\n'));
    return 0;
  }

  const out = path.resolve(root, options.out ?? 'rai-gate-draft.md');
  writeFileSync(out, `${section}\n`);
  console.log(`\n  Wrote ${path.relative(root, out)}.`);
  console.log(dim('  Paste it into your spec under "## FRAI Gate", or run npx frai gate init first.\n'));
  return 0;
}
