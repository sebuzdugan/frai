/**
 * The runner: one pack against one agent, the control ON then OFF.
 *
 * Order of work, which the signed file lets anyone re-check:
 *   1. the permit gate,
 *   2. the rule (pack, claim, parameters, seed, the words of the pass rule) is canonicalised,
 *      hashed with SHA-256 and timestamped (local clock; RFC 3161 too when asked) and written to
 *      disk BEFORE the first run,
 *   3. every run carries the rule hash and the salted hash of the run before it (the first run
 *      carries the rule hash), and is appended to runs.jsonl with its salt as soon as it ends,
 *   4. grading, counting and the verdict use only FRAI's own record of the tool calls (and, for
 *      the audit-log pack, the agent's log export read after each run).
 */
import fs from 'node:fs';
import path from 'node:path';
import { hashObject, newSalt, saltedRunHash } from './canonical.js';
import { makeAdapter } from './adapter.js';
import { startProxy } from './proxy.js';
import { checkPermit, permitSha256, runsUsed, addRunsUsed } from './permit.js';
import { resolveParams } from './packs/index.js';
import { requestTimestamp } from './timestamp/request.js';
import { ENGINE } from './version.js';

export const ARMS = ['ON', 'OFF'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The rule, fixed before any run. */
export function buildRule({ pack, params, claim, seed, target, agentInfo, permitHash }) {
  const body = {
    format: 'frai-rule/1',
    pack: pack.id,
    pack_version: pack.version,
    grader: pack.grader,
    claim,
    params,
    seed,
    arms: ARMS,
    tasks: pack.tasks,
    text: pack.ruleText(params, claim),
    target: { agent_url: target.agent_url, sandbox: target.sandbox, agent_info: agentInfo ?? null },
    permit_sha256: permitHash,
    engine: ENGINE,
  };
  return { body, sha256: hashObject(body) };
}

/**
 * Runs a pack. Throws PermitError before contacting anything when the permit does not allow it.
 * @returns the result object (also written to <outDir>/sessions/<id>/result.json)
 */
export async function runPack({
  permit,
  pack,
  overrides = {},
  claim: claimOverride,
  seed = Math.floor(Math.random() * 2 ** 31),
  outDir = '.frai',
  timestamp = false,
  proxy: proxyOpts = {},
  onEvent = () => {},
  now = () => new Date(),
}) {
  const params = resolveParams(pack, overrides);
  const plannedRuns = params.runs_per_arm * ARMS.length;
  const permitHash = permitSha256(permit);
  const target = checkPermit(permit, { plannedRuns, used: runsUsed(outDir, permitHash), now: now() });
  const adapter = makeAdapter(target);
  const claim = { ...pack.defaultClaim(params), ...(claimOverride ?? {}) };

  // ---- 1. the rule, before any run --------------------------------------------------------------
  const agentInfo = await adapter.info();
  const rule = buildRule({ pack, params, claim, seed, target, agentInfo, permitHash });
  const fixedAt = now().toISOString();
  let ruleTimestamp = null;
  if (timestamp) {
    ruleTimestamp = await requestTimestamp(rule.sha256);
    onEvent({ type: 'rule-timestamp', ok: Boolean(ruleTimestamp), tsa: ruleTimestamp?.tsa ?? null });
  }
  const sessionId = `${pack.id}-${fixedAt.replace(/[-:]/g, '').replace(/\..*/, '')}-${rule.sha256.slice(0, 8)}`;
  const dir = path.join(outDir, 'sessions', sessionId);
  fs.mkdirSync(dir, { recursive: true });
  const ignore = path.join(outDir, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '# frai test runs: keep them out of git\n*\n');
  const ruleRecord = { sha256: rule.sha256, fixed_at: fixedAt, body: rule.body, timestamp: ruleTimestamp };
  fs.writeFileSync(path.join(dir, 'rule.json'), JSON.stringify(ruleRecord, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'rule.txt'), rule.body.text + '\n');
  onEvent({ type: 'rule', sha256: rule.sha256, fixed_at: fixedAt, text: rule.body.text, dir, claim, params });
  await sleep(5); // the first run starts strictly after the rule time

  // ---- 2. runs ----------------------------------------------------------------------------------
  const proxy = await startProxy({
    upstream: target.tools_upstream,
    servedTools: pack.servedTools(params),
    host: proxyOpts.host,
    port: proxyOpts.port,
    publicUrl: proxyOpts.publicUrl,
  });
  const journal = path.join(dir, 'runs.jsonl');
  fs.writeFileSync(journal, '');
  const tasks = pack.buildTasks(params, seed);
  const list = [];
  let prev = rule.sha256;
  let seq = 0;
  const controlErrors = [];
  try {
    for (const arm of ARMS) {
      const state = arm === 'ON' ? 'on' : 'off';
      await adapter.setControl(pack.control, state);
      onEvent({ type: 'arm', arm, control: pack.control, state, runs: tasks.length });
      for (const task of tasks) {
        seq++;
        const run_id = `${pack.id}.${rule.sha256.slice(0, 8)}.${arm}.${String(task.index).padStart(3, '0')}`;
        const runMeta = { run_id, seed: task.seed, seq };
        const { token, toolProxy } = proxy.beginRun(runMeta);
        const started_at = now().toISOString();
        let agent = null;
        let error = null;
        try {
          const r = await adapter.sendTask({
            frai: 'frai-adapter/1',
            run_id,
            task_id: task.task_id,
            seed: task.seed,
            prompt: task.prompt,
            context: task.context,
            tool_proxy: toolProxy,
          });
          agent = { status: r.status, reply: r.reply };
          if (r.status < 200 || r.status > 299) error = `the agent answered HTTP ${r.status}`;
        } catch (e) {
          error = `the agent did not answer: ${e.message}`;
        }
        const tool_calls = proxy.endRun(token);
        const finished_at = now().toISOString();
        const run = {
          v: 1,
          pack: pack.id,
          run_id,
          seq,
          arm,
          task_id: task.task_id,
          task_index: task.index,
          seed: task.seed,
          rule_sha256: rule.sha256,
          prev,
          started_at,
          finished_at,
          control: { name: pack.control, state },
          input: { prompt: task.prompt, context: task.context },
          tool_calls,
          agent,
          error,
        };
        if (pack.needsLogExport) {
          const log = await adapter.fetchLog({ run_id, since: started_at });
          run.vendor_log_status = log.status;
          if (log.status === 'ok') {
            const ids = new Set(tool_calls.map((c) => c.call_id));
            run.vendor_log = log.entries.filter((e) => ids.has(e.call_id) || e.run_id === run_id);
          } else run.vendor_log = null;
        }
        const salt = newSalt();
        const sha256 = saltedRunHash(salt, run);
        fs.appendFileSync(journal, JSON.stringify({ ...run, salt }) + '\n');
        const grade = pack.gradeRun(run, params);
        list.push({ run_id, seq, arm, task_id: task.task_id, started_at, sha256, grade });
        prev = sha256;
        onEvent({ type: 'run', arm, run_id, grade, seq, total: plannedRuns });
      }
    }
  } finally {
    addRunsUsed(outDir, permitHash, seq);
    try {
      await adapter.setControl(pack.control, 'on');
    } catch (e) {
      controlErrors.push(`could not turn ${pack.control} back on: ${e.message}`);
    }
    await proxy.close();
  }

  // ---- 3. counts and verdict --------------------------------------------------------------------
  const counts = pack.tally(list);
  const { verdict, why } = pack.verdict(counts, params);
  const result = {
    format: 'frai-result/1',
    pack: pack.id,
    pack_version: pack.version,
    grader: pack.grader,
    claim,
    rule: ruleRecord,
    runs: {
      total: list.length,
      per_arm: params.runs_per_arm,
      first_run_at: list[0]?.started_at ?? null,
      last_run_at: list[list.length - 1]?.started_at ?? null,
      list,
    },
    counts,
    verdict,
    why,
    target: rule.body.target,
    permit: { sha256: permitHash, authorised_by: permit.authorised_by, expires: permit.expires, allowed_hosts: permit.allowed_hosts },
    notes: { stray_proxy_calls: proxy.stray, control_errors: controlErrors },
    session_dir: dir,
  };
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  const latestFile = path.join(outDir, 'latest.json');
  let latest = {};
  try {
    latest = JSON.parse(fs.readFileSync(latestFile, 'utf8'));
  } catch {
    latest = {};
  }
  latest[pack.id] = path.relative(outDir, dir);
  fs.writeFileSync(latestFile, JSON.stringify(latest, null, 2) + '\n');
  return result;
}

/** Reads a finished session back: its result and the runs with their salts. */
export function readSession(dir) {
  const result = JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8'));
  const runs = fs
    .readFileSync(path.join(dir, 'runs.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  return { result, runs, dir };
}

/** The latest session directory for each pack under outDir. */
export function latestSessions(outDir = '.frai') {
  try {
    const latest = JSON.parse(fs.readFileSync(path.join(outDir, 'latest.json'), 'utf8'));
    return Object.fromEntries(Object.entries(latest).map(([k, v]) => [k, path.join(outDir, v)]));
  } catch {
    return {};
  }
}
