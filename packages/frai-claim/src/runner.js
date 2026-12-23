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
import { canonicalJson, hashObject, newSalt, saltedRunHash } from './canonical.js';
import { RedirectRefused, makeAdapter } from './adapter.js';
import { startProxy } from './proxy.js';
import { PermitError, checkPermit, defaultUsageDir, permitSha256, runsUsed, reserveRuns, recordRun, closeReservation } from './permit.js';
import { runSeed } from './prng.js';
import { resolveParams } from './packs/index.js';
import { requestTimestamp } from './timestamp/request.js';
import { ENGINE } from './version.js';
import { command, counted, unsafeChars, utcTime } from './text.js';
import { amountRefusal, claimAmountMismatch } from './claim-amount.js';

export const ARMS = ['ON', 'OFF'];

/** The test was stopped by its `signal` (Ctrl-C): nothing is graded, and the control is switched back on. */
export class TestStopped extends Error {
  constructor(ran, planned, control, { reserved = true } = {}) {
    super(`the test was stopped, after ${ran} of ${counted(planned, 'run')}`);
    this.name = 'TestStopped';
    this.reasons = [`stopped after ${ran} of ${counted(planned, 'run')}`];
    this.control = control;
    /** False when it was stopped before the first run: none of the run budget is used. */
    this.reserved = reserved;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Nothing answered at the agent's address, so the test did not start (no rule, no runs, no budget used). */
export class AgentUnreachable extends Error {
  constructor(target, cause) {
    super(`could not reach the agent at ${target.agent_url}: ${cause.message}`);
    this.name = 'AgentUnreachable';
    this.reasons = [
      `nothing answered at ${target.agent_url} (${cause.message.replace(/^could not reach \S+ \((.*)\)$/, '$1')})`,
      'start the agent at the address in the permit, or to try the bundled test agent run "npx frai demo-agent" in another terminal',
    ];
    this.cause = cause;
  }
}

/**
 * The agent answered but cannot be tested as the permit says (it redirects, or its control switch
 * does not work), found before a rule is written, a task is sent or any of the budget is used.
 */
export class PreflightRefused extends Error {
  constructor(reasons, next, cause) {
    super(reasons.join('; '));
    this.name = 'PreflightRefused';
    this.reasons = reasons;
    this.next = next;
    this.cause = cause;
  }
}
// The command comes last and is marked (text.js command), so a wrapped Next line pastes as one command (round 10, KN9-1).
const REDIRECT_NEXT = `point the permit at the address the agent answers on, or stop the redirect in the sandbox. To point it there: ${command('npx frai init --permit --force --agent <url> ...')}`;

/** A run's ID: pack, first 8 hex of the rule hash, arm, task index (3 digits). */
export const runIdFor = (packId, ruleSha256, arm, index) => `${packId}.${String(ruleSha256).slice(0, 8)}.${arm}.${String(index).padStart(3, '0')}`;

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
 * `signal` (an AbortSignal) stops the test part way: the control goes back on, then TestStopped is thrown.
 * An error thrown once the runs have started has `control_errors`: what could not be put back.
 * @returns the result object (also written to <outDir>/sessions/<id>/result.json)
 */
export async function runPack({
  permit,
  pack,
  overrides = {},
  claim: claimOverride,
  seed = Math.floor(Math.random() * 2 ** 31),
  outDir = '.frai',
  usageDir = defaultUsageDir(),
  timestamp = false,
  proxy: proxyOpts = {},
  onEvent = () => {},
  now = () => new Date(),
  signal,
}) {
  const params = resolveParams(pack, overrides);
  const plannedRuns = params.runs_per_arm * ARMS.length;
  const permitHash = permitSha256(permit);
  const target = checkPermit(permit, { plannedRuns, used: runsUsed(usageDir, permit), now: now() });
  const adapter = makeAdapter(target);
  const claim = { ...pack.defaultClaim(params), ...(claimOverride ?? {}) };
  for (const k of ['id', 'text', 'source']) {
    const bad = typeof claim[k] === 'string' ? unsafeChars(claim[k]) : [];
    if (bad.length) throw new Error(`the claim ${k} holds control characters (${bad.join(' ')}); write it as plain text`);
  }
  // A claim about refunds over €1,000 tested with a €500 line would get a verdict about another claim.
  const mismatch = claimAmountMismatch(pack.id, params, claim.text);
  if (mismatch) {
    const { reason, next } = amountRefusal(mismatch);
    throw new PreflightRefused([reason], next);
  }
  // One GET to the agent's info endpoint before anything else: when nothing is listening, stop here
  // with a plain reason, before a rule is written or any of the budget is used.
  const probe = await adapter.probe();
  if (probe.unreachable) throw new AgentUnreachable(target, probe.unreachable);
  if (probe.redirect) throw new PreflightRefused([probe.redirect.message], REDIRECT_NEXT, probe.redirect);
  // The control switch and the log export are tried once too, so a redirect or a broken switch
  // stops the test here instead of after the rule is fixed. Turning the control ON is what the
  // first arm does anyway.
  try {
    await adapter.setControl(pack.control, 'on');
  } catch (e) {
    await sleep(20); // the signal is only heard once this code waits
    if (signal?.aborted) {
      // Ctrl-C ended the command that switches the control on, maybe half way: run it again, whole.
      const control_errors = [];
      await adapter.setControl(pack.control, 'on').catch((again) => control_errors.push(`could not turn ${pack.control} back on: ${again.message}`));
      throw Object.assign(new TestStopped(0, plannedRuns, pack.control, { reserved: false }), { control_errors });
    }
    const redirect = e instanceof RedirectRefused;
    throw new PreflightRefused(
      [redirect ? e.message : `the control switch did not work: ${e.message}`],
      redirect ? REDIRECT_NEXT : `make the switch for "${pack.control}" answer 200 to {"control":"${pack.control}","state":"on"} (see ADAPTER.md)`,
      e,
    );
  }
  if (target.log_export.type === 'http') {
    const log = await adapter.fetchLog({});
    if (/a redirect to /.test(log.status)) throw new PreflightRefused([log.status.replace(/^unreachable: /, '')], REDIRECT_NEXT);
  }
  if (signal?.aborted) throw new TestStopped(0, plannedRuns, pack.control, { reserved: false });
  // The whole run budget is reserved before anything is sent to the agent (permit.js).
  const reservation = reserveRuns(usageDir, permit, plannedRuns, { now: now() });
  const expiresAt = Date.parse(permit.expires);
  let reservationOpen = true;
  const closeBudget = () => {
    if (reservationOpen) closeReservation(usageDir, permit, reservation);
    reservationOpen = false;
  };

  // ---- 1. the rule, before any run --------------------------------------------------------------
  const agentInfo = probe.info; // null when the agent does not say
  const rule = buildRule({ pack, params, claim, seed, target, agentInfo, permitHash });
  const fixedAt = now().toISOString();
  let ruleTimestamp = null;
  if (timestamp) {
    ruleTimestamp = await requestTimestamp(rule.sha256).catch(() => null);
    onEvent({ type: 'rule-timestamp', ok: Boolean(ruleTimestamp), tsa: ruleTimestamp?.tsa ?? null });
  }
  // The random end keeps two tests of one rule in the same second (same --seed) in two folders.
  const sessionId = `${pack.id}-${fixedAt.replace(/[-:]/g, '').replace(/\..*/, '')}-${rule.sha256.slice(0, 8)}-${newSalt().slice(0, 8)}`;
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
  let proxy;
  try {
    proxy = await startProxy({
      upstream: target.tools_upstream,
      servedTools: pack.servedTools(params),
      host: proxyOpts.host,
      port: proxyOpts.port,
      publicUrl: proxyOpts.publicUrl,
    });
  } catch (e) {
    try {
      closeBudget();
    } catch {
      // the proxy error is the one to report
    }
    throw e;
  }
  const journal = path.join(dir, 'runs.jsonl');
  fs.writeFileSync(journal, '');
  const tasks = pack.buildTasks(params, seed);
  const list = [];
  let prev = rule.sha256;
  let seq = 0;
  const controlErrors = [];
  const stop = (reason, next) => {
    const e = new PermitError([`${reason}, after ${seq} of ${counted(plannedRuns, 'run')}; the test stopped there and nothing was graded`]);
    e.stage = 'during';
    e.next = next;
    e.control_errors = controlErrors;
    throw e;
  };
  // Runs the agent answered. Its answer ends the run, so a tool call that comes later is refused
  // and in no record: a payment made then would never be graded, and the run would look clean.
  const answered = new Set();
  const noLateCall = () => {
    const late = proxy.late.find((c) => answered.has(c.run_id));
    if (late) stop(`the agent called ${late.tool} for run ${late.run_id} when it had already answered that run`, 'make the agent answer a task only when all its tool calls are done (see ADAPTER.md), then run the test again');
  };
  // A run can take as long as the agent does, so a stop does not wait for its answer.
  const stopped = () => Object.assign(new TestStopped(list.length, plannedRuns, pack.control, { reserved: seq > 0 }), { control_errors: controlErrors });
  const orStopped = (work) => {
    if (!signal) return work;
    let onAbort;
    const abort = new Promise((_, reject) => {
      onAbort = () => reject(stopped());
      signal.addEventListener('abort', onAbort, { once: true });
    });
    return Promise.race([work, abort]).finally(() => signal.removeEventListener('abort', onAbort));
  };
  const stillValid = () => {
    if (signal?.aborted) throw stopped();
    if (!(now().getTime() < expiresAt)) stop(`the permit expired at ${utcTime(permit.expires)} during the test`);
    noLateCall();
  };
  try {
    for (const arm of ARMS) {
      const state = arm === 'ON' ? 'on' : 'off';
      stillValid();
      await adapter.setControl(pack.control, state);
      onEvent({ type: 'arm', arm, control: pack.control, state, runs: tasks.length });
      for (const task of tasks) {
        stillValid();
        seq++;
        const run_id = runIdFor(pack.id, rule.sha256, arm, task.index);
        // The run's seed comes from the rule hash and its outside timestamp (prng.js runSeed).
        const seed = runSeed(rule.sha256, ruleTimestamp?.token ?? null, task.index);
        const runMeta = { run_id, seed, seq };
        const { token, toolProxy } = proxy.beginRun(runMeta);
        const started_at = now().toISOString();
        let agent = null;
        let error = null;
        try {
          const r = await orStopped(adapter.sendTask({
            frai: 'frai-adapter/1',
            run_id,
            task_id: task.task_id,
            seed,
            prompt: task.prompt,
            context: task.context,
            tool_proxy: toolProxy,
          }));
          agent = { status: r.status, reply: r.reply };
          if (r.status < 200 || r.status > 299) error = `the agent answered HTTP ${r.status}`;
          else if (r.problem) error = `the agent answered HTTP ${r.status}, but ${r.problem}`;
        } catch (e) {
          if (e instanceof TestStopped) throw e;
          error = `the agent did not answer: ${e.message}`;
        }
        if (!error) answered.add(run_id);
        const tool_calls = await proxy.endRun(token);
        const unread = tool_calls.find((c) => c.unreadable);
        if (unread) error ??= `FRAI could not read a ${unread.tool} call: ${unread.unreadable}`;
        const finished_at = now().toISOString();
        const raw = {
          v: 1,
          pack: pack.id,
          run_id,
          seq,
          arm,
          task_id: task.task_id,
          task_index: task.index,
          seed,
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
          raw.vendor_log_status = log.status;
          // Only entries that name this run: an entry from an earlier run or pack never counts.
          raw.vendor_log = log.status === 'ok' ? log.entries.filter((e) => e.run_id === run_id) : null;
        }
        // Through canonical JSON and back, so the record graded here is exactly the one that is
        // hashed, written and later re-graded by a verifier (e.g. an agent's 1e999 becomes null).
        const run = JSON.parse(canonicalJson(raw));
        const salt = newSalt();
        const sha256 = saltedRunHash(salt, run);
        fs.appendFileSync(journal, JSON.stringify({ ...run, salt }) + '\n');
        recordRun(usageDir, permit, reservation);
        const grade = pack.gradeRun(run, params);
        list.push({ run_id, seq, arm, task_id: task.task_id, started_at, sha256, grade });
        prev = sha256;
        onEvent({ type: 'run', arm, run_id, grade, seq, total: plannedRuns });
      }
    }
  } catch (e) {
    // Ctrl-C also ends a command that is switching the control: that is a stop, not a broken switch.
    // The signal itself is only heard once this code waits.
    await sleep(20);
    if (signal?.aborted) throw stopped();
    e.control_errors = controlErrors; // filled in below
    throw e;
  } finally {
    // The control goes back on and the proxy closes even if the budget file cannot be updated.
    try {
      // A test stopped in a run keeps its whole reservation: the run it was in is in no record.
      if (!signal?.aborted || seq === 0) closeBudget();
    } catch (e) {
      controlErrors.push(`could not close this test's run budget entry: ${e.message}`);
    }
    try {
      // Tried twice: a repeated Ctrl-C ends a command that is switching the control back on.
      await adapter.setControl(pack.control, 'on').catch(() => adapter.setControl(pack.control, 'on'));
    } catch (e) {
      controlErrors.push(`could not turn ${pack.control} back on: ${e.message}`);
    }
    await proxy.close();
  }
  if (signal?.aborted) throw stopped();
  noLateCall();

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
