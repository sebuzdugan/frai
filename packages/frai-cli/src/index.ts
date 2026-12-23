#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import process from 'process';
import { execSync } from 'child_process';
import { createRequire } from 'module';

import { Command, Option } from 'commander';
import { runReview } from './review.js';
import { runDraft } from './draft.js';
import { addPermitOptions, registerClaimCommands, runInitPermit } from './claim.js';
import { helpText, sayErr, screenWidth, wrapHelp } from './help.js';
import { printable, whole, writeCommanderError } from './options.js';

import {
  Config,
  Documents,
  Eval,
  Finetune,
  Providers,
  Questionnaire,
  Rag,
  Scanners
} from 'frai-core';

/** The prompt package, loaded only by a command that asks something: it takes longer to load than all the rest. */
const inquirer = async (): Promise<{ prompt<T = any>(questions: unknown): Promise<T> }> => (await import('inquirer')).default;

const require = createRequire(import.meta.url);
const pkg = require('../package.json') as { version?: string; name?: string };

type LogLevel = 'info' | 'success' | 'warn' | 'error';
type LogMeta = Record<string, unknown> | undefined;

const DOC_FILENAMES = ['checklist.md', 'model_card.md', 'risk_file.md'];
const LOCAL_ENV_DISPLAY = '.env';
const GLOBAL_CONFIG_DISPLAY = '~/.config/frai/config';

type ScanResult = ReturnType<typeof Scanners.scanCodebase>;

interface GenerateOptions {
  scan?: boolean;
  ci?: boolean;
  key?: string;
  global?: boolean;
  exportPdf?: boolean;
  showConfig?: boolean;
}

interface ScanOptions {
  root?: string;
  ci?: boolean;
  json?: boolean;
  silent?: boolean;
}

interface EvalOptions {
  outputs: string;
  references?: string;
  report?: string;
  format?: 'json' | 'markdown';
}

interface RagOptions {
  input?: string | string[];
  output?: string;
  chunkSize?: number;
  extensions?: string[];
}

interface FinetuneTemplateOptions {
  output?: string;
}

interface FinetuneValidateOptions {
  readiness?: boolean;
}

const log = {
  info(message: string, meta?: LogMeta) {
    console.log(formatLog('info', message, meta));
  },
  success(message: string, meta?: LogMeta) {
    console.log(formatLog('success', message, meta));
  },
  warn(message: string, meta?: LogMeta) {
    console.warn(formatLog('warn', message, meta));
  },
  error(message: string, meta?: LogMeta) {
    console.error(formatLog('error', message, meta));
  }
};

function formatLog(level: LogLevel, message: string, meta: LogMeta = undefined) {
  const timestamp = new Date().toISOString();
  if (!meta || Object.keys(meta).length === 0) {
    return `[${timestamp}] ${level.toUpperCase()} ${message}`;
  }
  let serializedMeta = '';
  try {
    serializedMeta = JSON.stringify(meta);
  } catch (error) {
    serializedMeta = String(meta);
  }
  return `[${timestamp}] ${level.toUpperCase()} ${message} ${serializedMeta}`;
}

function listDocs() {
  const cwd = process.cwd();
  const items = DOC_FILENAMES.filter((file) => fs.existsSync(path.join(cwd, file)));
  if (!items.length) {
    log.info('No documentation files detected in current directory.', { cwd });
    return;
  }
  log.info('Documentation files found:', { files: items });
  items.forEach((file) => console.log(`  - ${file}`));
}

function cleanDocs() {
  const cwd = process.cwd();
  let removed = 0;
  for (const file of DOC_FILENAMES) {
    const target = path.join(cwd, file);
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
      removed += 1;
      log.info(`Removed ${file}`);
    }
  }
  if (!removed) {
    log.info('No documentation files to remove.');
  } else {
    log.success('Documentation directory cleaned.', { removed });
  }
}

function exportDocsAsPdf() {
  const existing = DOC_FILENAMES.filter((file) => fs.existsSync(file));
  if (!existing.length) {
    log.warn('No documentation files to export.');
    return;
  }
  try {
    execSync(`npx markdown-pdf ${existing.join(' ')}`, { stdio: 'inherit' });
    log.success('PDF export complete.');
  } catch (error) {
    log.error('Failed to export documentation as PDF.', {
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

function showConfigStatus() {
  const local = {
    exists: Config.hasLocalApiKey(),
    value: Config.getLocalApiKey()
  };
  const global = {
    exists: Config.hasGlobalApiKey(),
    value: Config.getGlobalApiKey()
  };

  const status = {
    local: {
      configured: local.exists,
      location: LOCAL_ENV_DISPLAY
    },
    global: {
      configured: global.exists,
      location: GLOBAL_CONFIG_DISPLAY
    }
  };

  log.info('API key configuration status', status);
  if (local.exists) {
    log.info('Local API key detected (masked).');
  }
  if (global.exists) {
    log.info('Global API key detected (masked).');
  }
  if (!local.exists && !global.exists) {
    log.warn('No OpenAI API key configured. Some AI powered features will be unavailable.');
  }
}

async function configureApiKeyIfProvided(key?: string, scopeGlobal = false) {
  if (!key) return;
  if (scopeGlobal) {
    Config.setGlobalApiKey(key);
    log.success('Stored OpenAI API key in global configuration.', { location: GLOBAL_CONFIG_DISPLAY });
  } else {
    Config.setLocalApiKey(key);
    log.success('Stored OpenAI API key in local configuration.', { location: LOCAL_ENV_DISPLAY });
  }
}

function resolveConfiguredApiKey() {
  const local = Config.getLocalApiKey();
  if (local) return local;
  return Config.getGlobalApiKey();
}

async function promptForApiKey(scopeGlobal?: boolean) {
  const answers = await (await inquirer()).prompt<{ apiKey: string }>([
    {
      type: 'password',
      name: 'apiKey',
      message: `Enter your OpenAI API key (${scopeGlobal ? 'global' : 'local'} storage):`,
      mask: '*',
      validate: (value) => Boolean(value?.trim()) || 'API key is required.'
    }
  ]);
  await configureApiKeyIfProvided(answers.apiKey, scopeGlobal);
  return answers.apiKey;
}

function summarizeScanResult(scan: ScanResult | null) {
  if (!scan) return '';
  const libraryEntries = (Object.entries(scan.aiLibraryMatches ?? {}) as Array<[string, number]>).sort(
    (a, b) => b[1] - a[1]
  );
  const functionEntries = (Object.entries(scan.aiFunctionMatches ?? {}) as Array<[string, number]>).sort(
    (a, b) => b[1] - a[1]
  );
  const libraries = libraryEntries.slice(0, 5).map(([name, count]) => `${name} (${count})`).join(', ');
  const functions = functionEntries.slice(0, 5).map(([name, count]) => `${name} (${count})`).join(', ');

  return [
    `Detected ${scan.aiFiles.length} AI related files out of ${scan.totalFiles} scanned.`,
    libraries ? `Top libraries: ${libraries}` : 'No AI libraries detected.',
    functions ? `Top functions: ${functions}` : 'No AI-specific functions detected.'
  ].join('\n');
}

function runScanCommand({ root = process.cwd(), ci = false, json = false, silent = false }: ScanOptions) {
  const result = Scanners.scanCodebase({ root });

  if (json) {
    console.log(JSON.stringify(result, null, 2));
    return result;
  }

  if (!silent) {
    log.info('Scan completed.', {
      totalFiles: result.totalFiles,
      aiFiles: result.aiFiles.length
    });
    if (result.aiFiles.length) {
      console.log('AI-related files:');
      result.aiFiles.forEach((file) => console.log(`  - ${path.relative(root, file)}`));
    }
    if (!result.aiFiles.length) {
      log.info('No AI indicators detected in scope.');
    }
    if (ci) {
      log.info('CI mode: exiting after scan.');
    }
  }

  return result;
}

type FetchLike = (input: unknown, init?: unknown) => Promise<unknown>;

// Node 18+ ships fetch, which the review and draft commands already rely on.
async function resolveFetchImplementation(): Promise<FetchLike> {
  return (globalThis as unknown as { fetch: FetchLike }).fetch.bind(globalThis);
}

async function generateAITips(answers: Awaited<ReturnType<typeof Questionnaire.runQuestionnaire>>, apiKey: string | null, scan: ScanResult | null) {
  if (!apiKey) {
    return null;
  }
  try {
    const fetchImpl = await resolveFetchImplementation();
    const provider = (Providers.createProvider as unknown as (config: unknown) => any)({
      apiKey,
      fetch: fetchImpl
    });
    const context = Documents.buildContextForAITips(answers);
    const scanSummary = summarizeScanResult(scan);
    const prompt = [
      'You are an expert in responsible AI implementation.',
      'Provide three actionable recommendations for each documentation artefact (checklist, model card, risk file).',
      'Ground the advice in the following feature context and scan summary.'
    ].join(' ');

    const userContent = [
      'AI Feature Context:',
      context,
      '',
      'Scan Summary:',
      scanSummary || 'No automated scan results were available.'
    ].join('\n');

    const response = await provider.chatCompletion({
      messages: [
        {
          role: 'system',
          content: prompt
        },
        {
          role: 'user',
          content: userContent
        }
      ],
      temperature: 0.3,
      maxTokens: 800
    });

    if (!response?.content) return null;
    return String(response.content).trim();
  } catch (error) {
    log.warn('Unable to generate AI assistance tips. Continuing without them.', {
      error: error instanceof Error ? error.message : String(error)
    });
    return null;
  }
}

function extractTips(markdown: string | null) {
  const sections = {
    checklist: '',
    modelCard: '',
    riskFile: ''
  };

  if (!markdown) {
    return sections;
  }

  type SectionKey = keyof typeof sections;
  const markers: Record<string, SectionKey> = {
    'checklist tips': 'checklist',
    'model card tips': 'modelCard',
    'risk file tips': 'riskFile'
  };

  let current: SectionKey | null = null;
  const lines = markdown.split('\n');
  for (const line of lines) {
    const normalized = line.trim().toLowerCase();
    const key = normalized.replace(/[:\s]+$/u, '');
    const sectionKey = markers[key];
    if (sectionKey) {
      current = sectionKey;
      sections[sectionKey] = '';
      continue;
    }
    if (current) {
      sections[current] = `${sections[current]}${line}\n`;
    }
  }

  for (const key of Object.keys(sections) as SectionKey[]) {
    sections[key] = sections[key].trim();
  }

  return sections;
}

async function runGenerateFlow(options: GenerateOptions) {
  await configureApiKeyIfProvided(options.key, options.global);
  const apiKey = resolveConfiguredApiKey();

  if (options.showConfig) {
    showConfigStatus();
  }

  let scanResult: ScanResult | null = null;
  if (options.scan || options.ci) {
    scanResult = runScanCommand({ ci: options.ci, silent: false });
    if ((!scanResult || scanResult.aiFiles.length === 0) && options.ci) {
      log.info('CI mode completed with no AI code detected. Exiting without generating documentation.');
      return;
    }
    if (scanResult && scanResult.aiFiles.length === 0 && !options.ci) {
      const { proceed } = await (await inquirer()).prompt<{ proceed: boolean }>([
        {
          type: 'confirm',
          name: 'proceed',
          message: 'No AI indicators detected. Generate documentation manually?',
          default: true
        }
      ]);
      if (!proceed) {
        log.info('Documentation generation cancelled.');
        return;
      }
    }
  }

  const answers = await Questionnaire.runQuestionnaire({ prompt: async (questions) => (await inquirer()).prompt(questions) });
  log.info('Generating documentation artefacts...');
  const aiTips = await generateAITips(answers, apiKey ?? null, scanResult);
  const tipSections = extractTips(aiTips);

  const { checklist, modelCard, riskFile } = Documents.generateDocuments({
    answers,
    tips: tipSections
  });

  fs.writeFileSync('checklist.md', checklist, 'utf8');
  fs.writeFileSync('model_card.md', modelCard, 'utf8');
  fs.writeFileSync('risk_file.md', riskFile, 'utf8');

  log.success('Responsible AI documentation generated.', {
    files: DOC_FILENAMES
  });

  if (options.exportPdf) {
    exportDocsAsPdf();
  }

  if (!apiKey) {
    log.warn('AI guidance tips were skipped because no API key is configured.');
  }
}

async function runSetupFlow(key?: string, scopeGlobal = false) {
  if (key) {
    await configureApiKeyIfProvided(key, scopeGlobal);
    return;
  }

  if (!scopeGlobal) {
    const { scope } = await (await inquirer()).prompt<{ scope: 'local' | 'global' }>([
      {
        type: 'list',
        name: 'scope',
        message: 'Where should we store the OpenAI API key?',
        choices: [
          { name: `Local project (${LOCAL_ENV_DISPLAY})`, value: 'local' },
          { name: `Global config (${GLOBAL_CONFIG_DISPLAY})`, value: 'global' }
        ],
        default: 'local'
      }
    ]);
    scopeGlobal = scope === 'global';
  }

  await promptForApiKey(scopeGlobal);
}

function checkForUpdates() {
  const currentVersion = pkg.version ?? '0.0.0';
  try {
    const remote = execSync('npm view frai version', { encoding: 'utf8' }).trim();
    if (!remote) {
      log.warn('Unable to determine latest version from npm.');
      return;
    }
    if (remote === currentVersion) {
      log.success('You are running the latest FRAI CLI release.', { version: currentVersion });
    } else {
      log.info('A newer FRAI CLI release is available.', {
        current: currentVersion,
        latest: remote
      });
      console.log(`Update with: npm install -g frai@${remote}`);
    }
  } catch (error) {
    log.warn('Failed to check for updates.', {
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

function assertFileExists(targetPath: string) {
  if (!fs.existsSync(targetPath)) {
    throw new Error(`File not found: ${targetPath}`);
  }
}

function runEvalCommand(options: EvalOptions) {
  assertFileExists(options.outputs);
  const dataset = (Eval.loadDataset as unknown as (config: unknown) => any)({
    outputsPath: options.outputs,
    referencesPath: options.references
  });
  const evaluations = (Eval.runEvaluations as unknown as (config: unknown) => any)({
    outputs: dataset.outputs,
    references: dataset.references
  });
  const report = (Eval.generateReport as unknown as (config: unknown) => any)({
    evaluations,
    outputsPath: dataset.outputsPath,
    referencesPath: dataset.referencesPath
  });
  const resolvedPath = (Eval.writeReport as unknown as (config: unknown) => string)({
    report,
    format: options.format ?? 'json',
    reportPath: options.report
  });
  log.success('Evaluation report generated.', { path: resolvedPath });
}

function runRagIndexCommand(options: RagOptions) {
  const payload = (Rag.indexDocuments as unknown as (config: unknown) => any)({
    input: options.input,
    output: options.output,
    chunkSize: options.chunkSize,
    extensions: options.extensions
  });
  log.success('RAG index created.', {
    documentCount: payload.metadata.documentCount,
    entryCount: payload.metadata.entryCount,
    output: options.output ?? 'frai-index.json'
  });
}

function runFinetuneTemplateCommand(options: FinetuneTemplateOptions) {
  const template = Finetune.createGovernanceTemplate();
  const target = options.output ? path.resolve(options.output) : path.resolve(process.cwd(), 'frai-finetune-plan.json');
  fs.writeFileSync(target, JSON.stringify(template, null, 2), 'utf8');
  log.success('Fine-tuning governance template written.', { path: target });
}

function runFinetuneValidateCommand(planPath: string, options: FinetuneValidateOptions) {
  const absolute = path.resolve(planPath);
  assertFileExists(absolute);
  const raw = fs.readFileSync(absolute, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid JSON: ${(error as Error).message}`);
  }
  const validation = Finetune.validateGovernancePlan(parsed);
  if (!validation.valid) {
    log.error('Fine-tuning governance plan is invalid.');
    validation.errors.forEach((errorItem) => {
      console.error(` - ${errorItem.path}: ${errorItem.message}`);
    });
  } else {
    log.success('Fine-tuning governance plan is valid.');
  }

  if (options.readiness) {
    const readiness = Finetune.calculateReadiness(parsed as Parameters<typeof Finetune.calculateReadiness>[0]);
    log.info('Readiness checkpoint status', readiness);
    console.log(Finetune.summarizeGovernance(parsed as Parameters<typeof Finetune.calculateReadiness>[0]));
  }
}

async function handleCompatibilityOptions(options: GenerateOptions & { listDocs?: boolean; clean?: boolean; exportPdf?: boolean; update?: boolean; setup?: boolean; showConfig?: boolean }) {
  if (options.update) {
    checkForUpdates();
    if (!options.scan && !options.setup && !options.listDocs && !options.clean) {
      return;
    }
  }
  if (options.setup) {
    await runSetupFlow(options.key, options.global);
    return;
  }
  if (options.listDocs) {
    listDocs();
    return;
  }
  if (options.clean) {
    cleanDocs();
    return;
  }
  const exportOnly =
    options.exportPdf &&
    !options.scan &&
    !options.ci &&
    !options.setup &&
    !options.listDocs &&
    !options.clean &&
    !options.update &&
    !options.showConfig &&
    !options.key;
  if (exportOnly) {
    exportDocsAsPdf();
    return;
  }
  const showConfigOnly =
    options.showConfig &&
    !options.scan &&
    !options.ci &&
    !options.setup &&
    !options.listDocs &&
    !options.clean &&
    !options.update &&
    !options.exportPdf &&
    !options.key;
  if (showConfigOnly) {
    showConfigStatus();
    return;
  }
  await runGenerateFlow(options);
}

/**
 * The gate's own workflow checks only the spec. With frai installed, CI can check more: AI code
 * with no notice in it, a spec that says users are told when the code does not, the gate, AI code
 * without a spec, and a spec that no longer names the AI the code uses. It stays offline
 * so a network hiccup never fails a build; the live-site check is one flag away.
 */
function upgradeWorkflow(specFile: string) {
  const file = path.join(process.cwd(), '.github', 'workflows', 'rai-gate.yml');
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  const gateLine = `      - run: npx frai-gate check ${specFile}`;
  if (!text.includes(gateLine)) return;
  const upgraded = text
    .replace('      # Blocks the build until every Responsible AI Gate check in the spec is answered.\n', '')
    .replace(
      gateLine,
      [
        '      # Fails when AI code has no notice telling people it is AI, when the spec says users',
        '      # are told but the code shows no notice, when AI code has no spec, when the spec has',
        '      # unanswered questions, or when the spec no longer names an AI provider the code uses.',
        '      # Notice shown outside this repo (a hosted widget\'s settings)? Add',
        '      # --notice-elsewhere "<where>"; CI prints it on every run.',
        '      # To also fail when the live site has no AI notice, replace --offline with --url https://your.site',
        `      - run: npx frai@latest --ci --offline${specFile === 'FRAI-SPEC.md' ? '' : ` --spec ${specFile}`}`,
      ].join('\n')
    );
  fs.writeFileSync(file, upgraded);
  console.log('CI will run: npx frai@latest --ci --offline (notice in code, spec matches code, gate, missing spec, out-of-date spec).');
}

/** Writes the frai CI workflow when the repo has none, or upgrades the gate-only one. */
function ensureWorkflow(specFile: string) {
  const file = path.join(process.cwd(), '.github', 'workflows', 'rai-gate.yml');
  if (fs.existsSync(file)) {
    if (fs.readFileSync(file, 'utf8').includes('npx frai@latest')) console.log('CI workflow already runs frai.');
    else upgradeWorkflow(specFile);
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    [
      'name: Responsible AI Gate',
      'on:',
      '  pull_request:',
      '  push:',
      '    branches: [main]',
      'jobs:',
      '  rai-gate:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - uses: actions/checkout@v4',
      '      - uses: actions/setup-node@v4',
      '        with:',
      "          node-version: '20'",
      `      - run: npx frai-gate check ${specFile}`,
      '',
    ].join('\n')
  );
  console.log('Created .github/workflows/rai-gate.yml.');
  upgradeWorkflow(specFile);
}

/** Runs the bundled frai-gate CLI in a child process and returns its exit status. */
async function runGateCli(args: string[]): Promise<number> {
  const require = createRequire(import.meta.url);
  let gateCli: string;
  try {
    const gatePkg = require.resolve('frai-gate/package.json');
    gateCli = path.join(path.dirname(gatePkg), 'dist', 'cli.js');
  } catch {
    log.error('frai-gate is not installed. Run: npm install -g frai-gate');
    process.exit(2);
  }
  const { spawnSync } = await import('child_process');
  const result = spawnSync(process.execPath, [gateCli, ...args], { stdio: 'inherit' });
  return result.status ?? 0;
}

/**
 * `frai demo | head`: the reader closes the pipe early. Or the terminal window is closed (EIO). What is left goes nowhere, without an error
 * trace, and the command still finishes: a test turns the control back on and keeps its results,
 * and the exit code is the command's own, so a pipe never turns a failed check into a pass.
 */
function quietOnClosedPipe() {
  for (const stream of [process.stdout, process.stderr]) {
    stream.on('error', (e: NodeJS.ErrnoException) => {
      if (e.code !== 'EPIPE' && e.code !== 'EIO') throw e;
    });
  }
}

async function main() {
  quietOnClosedPipe();
  const program = new Command();

  // Help wraps to the terminal, at most 100 columns, also in narrow terminals (set before the
  // commands are added, so each of them inherits it).
  program.configureHelp({ helpWidth: screenWidth(), wrap: wrapHelp });
  // Commander's errors (a bad number, an unknown option) in plain words, wrapped to stderr.
  program.configureOutput({ outputError: writeCommanderError });

  program
    .name('frai')
    .description('Tests the Yes answers you gave about your AI agent (start with: npx frai demo), and checks whether your product tells people it uses AI.')
    .version(pkg.version ?? '0.0.0')
    .usage('[options] [command]')
    .option('--ci', 'Exit 1 when something needs fixing (CI)')
    // The documentation generator's options still work, but are no longer what frai is for.
    .addOption(new Option('--scan', 'Run code scanning before documentation generation').hideHelp())
    .addOption(new Option('--setup', 'Shortcut to open API key setup flow').hideHelp())
    .addOption(new Option('--key <apiKey>', 'Provide an OpenAI API key for this invocation').hideHelp())
    .addOption(new Option('--global', 'Persist provided API key in the global config store').default(false).hideHelp())
    .addOption(new Option('--list-docs', 'List generated documentation files').hideHelp())
    .addOption(new Option('--clean', 'Remove generated documentation files').hideHelp())
    .addOption(new Option('--export-pdf', 'Export documentation files as PDFs').hideHelp())
    .addOption(new Option('--show-config', 'Display API key configuration status').hideHelp())
    .addOption(new Option('--update', 'Check for new CLI releases').hideHelp())
    .option('--url <url>', 'Site to check instead of the one detected from this project')
    .option('--json', 'Print the review as JSON')
    .option('--offline', 'Skip the hosted site check')
    .option('--spec <file>', 'Spec file, when it is not FRAI-SPEC.md')
    .option('--any-language', 'Also read notices in languages the rules do not: sends UI strings (no code) to frai.cc')
    .option('--notice-elsewhere <where>', 'The AI notice is shown outside this repo (e.g. a hosted widget\'s settings): say where. CI trusts it and prints it')
    .argument('[command]')
    .action(async (unknown: string | undefined, options, cmd: Command) => {
      // "frai chek example.com" or "frai ci" must not quietly run a review and pass.
      if (unknown) {
        const site = [unknown, ...(cmd?.args ?? [])].find((a) => /^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(a));
        sayErr('', `Unknown command: ${unknown}. Run npx frai --help for the list.`);
        sayErr(
          'Next: ',
          site ? `npx frai check ${site}   (check whether a site tells people it uses AI)` : unknown === 'ci' ? 'npx frai --ci   (review this project, exit 1 when something needs fixing)' : 'npx frai demo   (see the claim kit work on a bundled test agent)',
        );
        process.exitCode = 1;
        return;
      }
      const usedLegacyFlag = Boolean(
        options.scan || options.setup || options.key || options.listDocs || options.clean ||
        options.exportPdf || options.showConfig || options.update
      );
      if (!usedLegacyFlag) {
        // Bare `frai` (or `frai --ci`) reviews the project: scan, site check, gate, next step.
        const code = await runReview({
          url: options.url,
          json: options.json,
          ci: options.ci,
          offline: options.offline,
          spec: options.spec,
          anyLanguage: options.anyLanguage,
          noticeElsewhere: options.noticeElsewhere,
        });
        if (code !== 0) process.exitCode = code;
        return;
      }
      await handleCompatibilityOptions({
        scan: options.scan,
        ci: options.ci,
        setup: options.setup,
        key: options.key,
        global: options.global,
        listDocs: options.listDocs,
        clean: options.clean,
        exportPdf: options.exportPdf,
        showConfig: options.showConfig,
        update: options.update
      });
    });

  // The claim kit's commands come first in frai --help.
  registerClaimCommands(program, pkg.version ?? '0.0.0');

  program
    .command('review')
    .description('Look at this project and say what to fix: code scan, site check, gate, next step.')
    .option('--url <url>', 'Site to check instead of the one detected from this project')
    .option('--json', 'Print the review as JSON')
    .option('--ci', 'Exit 1 when something needs fixing')
    .option('--offline', 'Skip the hosted site check')
    .option('--spec <file>', 'Spec file, when it is not FRAI-SPEC.md')
    .option('--any-language', 'Also read notices in languages the rules do not: sends UI strings (no code) to frai.cc')
    .option('--notice-elsewhere <where>', 'The AI notice is shown outside this repo (e.g. a hosted widget\'s settings): say where. CI trusts it and prints it')
    .action(async (options: { url?: string; json?: boolean; ci?: boolean; offline?: boolean; spec?: string; anyLanguage?: boolean; noticeElsewhere?: string }) => {
      const code = await runReview(options);
      if (code !== 0) process.exitCode = code;
    });

  program
    .command('check [url]')
    .description('Check whether a website tells people it uses AI. No key, no signup.')
    .option('--email <address>', 'Also email the full page-by-page report (up to 10 pages)')
    .option('--watch', 'With --email: re-check monthly, email only if the answer changes')
    .option('--json', 'Print the result as JSON')
    .option('--ci', 'Exit 1 when the site needs a notice')
    .action(async (url: string | undefined, options: { json?: boolean; ci?: boolean; email?: string; watch?: boolean }) => {
      const code = await runReview({ url, json: options.json, ci: options.ci, siteOnly: true, email: options.email, watch: options.watch });
      if (code !== 0) process.exitCode = code;
    });

  program
    .command('draft')
    .description('Fill the gate answers from your code and write them into the spec.')
    .option('--yes', 'Do not ask before sending file excerpts to the hosted drafter')
    .option('--print', 'Print the draft instead of writing it')
    .option('--out <file>', 'Where to write when there is no spec yet')
    .action(async (options: { yes?: boolean; print?: boolean; out?: string }) => {
      const code = await runDraft(options);
      if (code !== 0) process.exitCode = code;
    });

  program
    .command('generate', { hidden: true })
    .description('Run the interactive documentation workflow.')
    .option('--scan', 'Run code scanning before documentation generation')
    .option('--ci', 'Run in CI mode')
    .option('--key <apiKey>', 'Provide an OpenAI API key for this invocation', undefined)
    .option('--global', 'Persist provided API key in the global config store', false)
    .option('--export-pdf', 'Export generated docs to PDF')
    .option('--show-config', 'Display API key configuration status')
    .action(async (options: GenerateOptions) => {
      await runGenerateFlow(options);
    });

  program
    .command('scan', { hidden: true })
    .description('Scan the current codebase for AI/ML artefacts.')
    .option('--ci', 'Run in CI mode')
    .option('--json', 'Print raw JSON results')
    .action((options: { ci?: boolean; json?: boolean }) => {
      runScanCommand({
        ci: Boolean(options.ci),
        json: Boolean(options.json),
        silent: false
      });
    });

  program
    .command('setup', { hidden: true })
    .description('Configure the OpenAI API key store.')
    .option('--key <apiKey>', 'Provide an API key to store')
    .option('--global', 'Store the API key globally (instead of local project)')
    .action(async (options: { key?: string; global?: boolean }) => {
      await runSetupFlow(options.key, Boolean(options.global));
    });

  program
    .command('config', { hidden: true })
    .description('Display API key configuration status.')
    .action(() => {
      showConfigStatus();
    });

  const docsCommand = program.command('docs', { hidden: true }).description('Manage generated documentation artefacts.');

  docsCommand
    .command('list')
    .description('List generated documentation files.')
    .action(() => listDocs());

  docsCommand
    .command('clean')
    .description('Remove generated documentation files.')
    .action(() => cleanDocs());

  docsCommand
    .command('export')
    .description('Export documentation to PDF using markdown-pdf.')
    .action(() => exportDocsAsPdf());

  program
    .command('rag', { hidden: true })
    .description('Compliance-aware retrieval-augmented generation tooling.')
    .command('index')
    .description('Create a vector index for documents.')
    .option('--input <path>', 'Input file or directory (default: cwd)')
    .option('--output <path>', 'Output vector store JSON (default: frai-index.json)')
    .option('--chunk-size <words>', 'Words per chunk (default: 800)', whole('--chunk-size', 1))
    .option('--extensions <list>', 'Comma-separated list of allowed file extensions', (value) =>
      value.split(',').map((ext) => ext.trim().toLowerCase())
    )
    .action((options: { input?: string; output?: string; chunkSize?: number; extensions?: string[] }) => {
      runRagIndexCommand({
        input: options.input,
        output: options.output,
        chunkSize: options.chunkSize,
        extensions: options.extensions
      });
    });

  program
    .command('eval', { hidden: true })
    .description('Run evaluation metrics on model outputs.')
    .requiredOption('--outputs <file>', 'Path to JSON file containing model outputs')
    .option('--references <file>', 'Path to JSON file containing reference outputs')
    .option('--report <path>', 'Report path (default: frai-eval-report.json)')
    .option('--format <format>', 'Report format (json or markdown)', 'json')
    .action((options: EvalOptions) => {
      runEvalCommand(options);
    });

  const finetuneCommand = program.command('finetune', { hidden: true }).description('Fine-tuning governance utilities.');

  finetuneCommand
    .command('template')
    .description('Generate a governance template JSON file.')
    .option('--output <path>', 'Where to write the template (default: frai-finetune-plan.json)')
    .action((options: FinetuneTemplateOptions) => {
      runFinetuneTemplateCommand(options);
    });

  finetuneCommand
    .command('validate <plan>')
    .description('Validate a fine-tuning governance plan JSON.')
    .option('--readiness', 'Calculate readiness checkpoints after validation', false)
    .action((plan: string, options: FinetuneValidateOptions) => {
      runFinetuneValidateCommand(plan, options);
    });

  program.enablePositionalOptions();

  const initCommand = program
    .command('init')
    .description('Add FRAI-SPEC.md and the CI check to this repo. With --permit: write a test permit for npx frai test.')
    .option('--out <file>', 'Write the spec somewhere else than FRAI-SPEC.md');
  addPermitOptions(initCommand);
  initCommand
    .action(async (options: { out?: string; permit?: string | boolean }) => {
      if (options.permit !== undefined) {
        process.exit(runInitPermit(options as Record<string, unknown>));
      }
      const spec = options.out ?? 'FRAI-SPEC.md';
      // An existing spec is kept as it is, but CI is still set up: re-running init is how a repo
      // that already has a spec gets the workflow.
      if (fs.existsSync(path.resolve(spec))) {
        console.log(`${spec} already exists, keeping it.`);
        ensureWorkflow(spec);
        process.exit(0);
      }
      const status = await runGateCli(['init', '--ci', ...(options.out ? ['--out', options.out] : [])]);
      if (status === 0) {
        upgradeWorkflow(spec);
        console.log('Next: npx frai draft to fill the answers from your code, or answer them yourself and run npx frai.');
      }
      process.exit(status);
    });

  program
    .command('gate [args...]')
    .description('Responsible AI Gate for specs: init | check <spec> [--smart] | draft. Delegates to frai-gate.')
    .passThroughOptions()
    .allowUnknownOption(true)
    .helpOption(false)
    .action(async (args: string[]) => {
      process.exit(await runGateCli(args ?? []));
    });

  program
    .command('update')
    .description('Check for new FRAI CLI releases.')
    .action(() => {
      checkForUpdates();
    });

  program.addHelpText(
    'after',
    helpText([
      { p: "Start here: test your agent's Yes answers (offline, no AI model in the harness)" },
      { cmd: 'npx frai demo', what: 'see it work on a bundled test agent with planted bugs' },
      { cmd: 'npx frai demo-agent', what: 'start that test agent, to run the commands below against it' },
      { cmd: 'npx frai init --permit --agent <url> --sandbox <name> --owner "<you>" --authorised' },
      { cmd: 'npx frai test approvals', what: 'control ON then OFF, many runs: Holds / Fails / Too close to call' },
      { cmd: 'npx frai test audit-log', what: "every tool call must be in the agent's log" },
      { cmd: 'npx frai seal', what: 'sign the results (self-tested, your own key), plus an HTML report' },
      { cmd: 'npx frai verify <file>', what: 're-check a signed file offline' },
      { p: 'Wire your own agent: https://github.com/sebuzdugan/frai/blob/main/packages/frai-claim/ADAPTER.md', indent: 2 },
      '',
      { p: 'Does your product tell people it uses AI?' },
      { cmd: 'npx frai', what: 'review this project: code, live site, spec, next step' },
      { cmd: 'npx frai check example.com', what: 'check any site, no repo and no key needed' },
      { cmd: 'npx frai check example.com --email you@co.com', what: 'the full page-by-page report by email' },
      { cmd: 'npx frai init', what: 'add FRAI-SPEC.md and the CI check' },
      { cmd: 'npx frai draft', what: 'fill the spec answers from your code' },
      { cmd: 'npx frai gate check FRAI-SPEC.md', what: 'run the gate (exits 1 on BLOCK)' },
    ]),
  );

  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    // A plain line, never a log line with a timestamp and JSON (KN4-1).
    sayErr('frai: ', printable(error instanceof Error ? error.message : String(error)));
    process.exit(1);
  }
}

void main();
