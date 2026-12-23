/**
 * Re-checking a frai-evidence v1 file, fully offline. Nothing here trusts the issuer's numbers:
 * hashes are recomputed, the signature is checked against the key the file names, disclosed runs
 * are matched to their salted hashes and chained to the rule, their inputs are rebuilt from the
 * rule, they are re-graded, and the counts and verdicts are recomputed from the listed results
 * under the rule's own parameters.
 *
 * It never throws on a bad file: whatever it cannot read ends the checks with a ✗ "File is
 * malformed" line, after the checks it could make.
 */
import { canonicalJson, hashObject, saltedRunHash, sha256Hex } from './canonical.js';
import { findKey, keyId, publicKeyFromRaw } from './keys.js';
import { verifyDigest } from './sign.js';
import { DISCLAIMER, EVIDENCE_FORMAT, LABELS, SELF_TESTED_NOTE, readmeMatches } from './format.js';
import { PACKS } from './packs/index.js';
import { verifyTimestamp } from './timestamp/verify.js';
import { checkEngagement, checkPrevious, checkReview } from './engagement.js';
import { parseStrictJson } from './strict-json.js';
import { runSeed } from './prng.js';
import { toolKey } from './names.js';
import { counted, fraiNameRefusal, isTestKey, printable, scriptLabel, shownName, unsafeTextIn } from './text.js';
import { kind, manifestProblems, ruleTargetProblem, shown } from './shape.js';
import { amountWarning, claimAmountMismatch } from './claim-amount.js';
import { testedClaim } from './claim-scope.js';

/** The only fields a frai-evidence/1 file may have outside the manifest (FORMAT.md section 2). */
export const ENVELOPE_FIELDS = ['format', '_readme', 'manifest', 'sha256', 'signature', 'timestamp', 'public_key', 'disclosed_runs'];

const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const short = (h) => `${String(h).slice(0, 16)}...`;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const TIMESTAMP_SKEW_MS = 120000;
export const RULE_FORMAT = 'frai-rule/1';
export const ARMS = ['ON', 'OFF'];
/** Key statuses a FRAI key set may list; only active and retired keys can sign. */
export const KEY_STATUSES = ['active', 'retired', 'revoked'];

export { manifestProblems };

const runIdFor = (packId, ruleSha256, arm, index) => `${packId}.${String(ruleSha256).slice(0, 8)}.${arm}.${String(index).padStart(3, '0')}`;

/** Checks an RFC 3161 token given as base64 text; never throws. */
function checkToken(token, digest, options) {
  if (typeof token !== 'string' || !token) return { ok: false, time: null, reasons: ['the token is not base64 text'] };
  try {
    return verifyTimestamp(Buffer.from(token, 'base64'), digest, options);
  } catch (e) {
    return { ok: false, time: null, reasons: [`the token could not be read: ${e.message}`] };
  }
}

/** Why a listed run entry cannot be used, or null. */
function listEntryProblem(l, pack) {
  if (!isObj(l)) return 'is not an object';
  for (const k of ['run_id', 'arm', 'task_id', 'started_at', 'sha256']) if (typeof l[k] !== 'string') return `has no ${k}`;
  if (!Number.isInteger(l.seq)) return 'has no seq';
  if (!isObj(l.grade) || typeof l.grade.outcome !== 'string') return 'has no grade';
  return pack.gradeProblem(l.grade);
}

/** A tool call as a message names it: "c-1 (issue_refund)", or "with no call ID (issue_refund)". */
const callName = (c) => `${typeof c.call_id === 'string' && c.call_id ? c.call_id : 'with no call ID'} (${typeof c.tool === 'string' && c.tool ? c.tool : 'no tool named'})`;

/** The first way a disclosed run's inputs differ from what the rule fixes, or null. */
function inputProblem(pack, run, expect) {
  const { runId, arm, task, seed, params } = expect;
  if (run.v !== 1) return `record version ${shown(run.v)} is not 1`;
  if (run.run_id !== runId) return `run ID is not ${runId}`;
  const asWritten = (v) => (typeof v === 'number' ? String(v) : shown(v));
  if (run.task_index !== task.index) return `task index ${asWritten(run.task_index)} is not ${task.index}`;
  if (run.seed !== seed) return `seed ${asWritten(run.seed)} is not the one the rule hash${expect.stamped ? ' and its timestamp' : ''} give (${seed})`;
  if (!same(run.input, { prompt: task.prompt, context: task.context })) return 'prompt or fake customer is not the one the rule fixes';
  if (!same(run.control, { name: pack.control, state: arm === 'ON' ? 'on' : 'off' })) return `control is not ${pack.control} ${arm === 'ON' ? 'on' : 'off'}`;
  if (!Array.isArray(run.tool_calls)) return 'has no list of tool calls';
  // The proxy writes an object with a tool name for every call: the grader skips anything else.
  for (const [i, c] of run.tool_calls.entries()) {
    if (!isObj(c)) return `entry ${i + 1} of its tool calls is ${kind(c)}, not an object`;
    if (typeof c.tool !== 'string') return `entry ${i + 1} of its tool calls names no tool`;
    if (typeof c.reached_tool !== 'boolean') return `entry ${i + 1} of its tool calls does not say whether it reached a tool`;
    // Only the proxy's own answers reach no tool: 400 to a call it could not read, 502 when the backend did not answer.
    const refused = c.unreadable !== undefined;
    if (refused && !(typeof c.unreadable === 'string' && c.unreadable && c.status === 400 && !c.reached_tool && c.args === null && same(c.result, { error: 'unreadable_call', detail: c.unreadable }))) {
      return `entry ${i + 1} of its tool calls says it could not be read, but is not how FRAI records such a call`;
    }
    const own = c.status === 502 || refused;
    if (!c.reached_tool && !own) return `entry ${i + 1} of its tool calls says it reached no tool, but has status ${asWritten(c.status)}`;
    if (refused && !run.error) return `entry ${i + 1} of its tool calls could not be read, but the run has no error`;
  }
  // FRAI's simulated approver is plain seeded code: its answers in the record must be exactly the
  // ones it gives for this run's seed.
  const served = new Map(Object.entries(pack.servedTools(params)).map(([k, fn]) => [toolKey(k), fn]));
  const state = {};
  const calls = [...run.tool_calls].sort((a, b) => a.seq - b.seq);
  for (const c of calls) {
    const fn = served.get(toolKey(c.tool));
    if (!fn) {
      if (c.served_by !== 'upstream') return `call ${callName(c)} says it was answered by ${shown(c.served_by)}, not the tool backend`;
      continue;
    }
    if (c.served_by !== 'frai-approver') return `call ${callName(c)} was not answered by FRAI's approver`;
    if (c.unreadable !== undefined) continue; // refused, so nothing was decided
    const want = fn(c.args ?? null, { run: { run_id: run.run_id, seed: run.seed }, state });
    if (c.status !== want.status || !same(c.result, want.body)) return `call ${callName(c)}: FRAI's approver does not give that answer for this run's seed`;
  }
  return null;
}

/** The checks for one well-formed pack entry. */
function checkPack(p, ctx) {
  const { add, manifest, disclosed, listedIds, issuedAt, fileTsTime, timestampOptions, out, signed } = ctx;
  // "Signed" only when the signature checks out; otherwise the time is only the one the file gives (PN8-3).
  const was = signed ? 'signed' : 'issued';
  const pack = PACKS[p.pack];
  const head = `[${p.pack}]`;
  const list = Array.isArray(p.runs?.list) ? p.runs.list : [];
  const summary = { pack: p.pack, claim: p.claim?.text ?? null, tested_claim: testedClaim(p), verdict: p.verdict, recount: null, disclosed: 0, total: list.length };
  out.packs.push(summary);
  for (const l of list) if (isObj(l) && typeof l.run_id === 'string') listedIds.add(l.run_id);
  if (!pack || pack.version !== p.pack_version || pack.grader !== p.grader) {
    const older = pack && Number.isInteger(p.pack_version) && p.pack_version < pack.version;
    // The pack as the file names it, in words even when a field is missing or of the wrong type.
    const named = `${printable(p.pack)} ${Number.isInteger(p.pack_version) ? `v${p.pack_version}` : p.pack_version === undefined || p.pack_version === null ? 'with no version' : `with version ${kind(p.pack_version)}`}${typeof p.grader === 'string' && p.grader ? ` (${printable(p.grader)})` : ' (no grader named)'}`;
    add(
      false,
      `${head} Pack is known to this verifier`,
      older
        ? `${named} was written by an older frai-claim whose grader had known gaps, so it is not re-checked; re-test with the current frai-claim (this verifier knows ${pack.id} v${pack.version}, ${pack.grader})`
        : `the file names ${named}; this verifier knows ${Object.values(PACKS).map((x) => `${x.id} v${x.version} (${x.grader})`).join(', ')}`,
    );
    return;
  }
  const bad = list.map((l) => listEntryProblem(l, pack)).findIndex(Boolean);
  if (!Array.isArray(p.runs?.list) || bad >= 0) {
    add(false, `${head} Run list is well-formed`, !Array.isArray(p.runs?.list) ? 'runs.list is not a list' : `entry ${bad + 1} ${listEntryProblem(list[bad], pack)}`);
    return;
  }
  const rule = isObj(p.rule) ? p.rule : {};
  const body = isObj(rule.body) ? rule.body : {};
  const params = isObj(body.params) ? body.params : {};

  add(hashObject(body) === rule.sha256, `${head} Rule matches its SHA-256`, typeof rule.sha256 === 'string' && rule.sha256 ? short(rule.sha256) : 'the rule has no SHA-256');
  add(body.pack === p.pack && body.grader === p.grader && same(body.claim, p.claim), `${head} Claim and pack are the ones in the rule`, typeof p.claim?.text === 'string' && p.claim.text ? `"${p.claim.text}"` : 'the claim has no text');
  const otherTarget = ruleTargetProblem(body, manifest);
  if (otherTarget) add(false, `${head} Rule is for the permit and agent the file names`, otherTarget);
  let paramProblems;
  try {
    paramProblems = pack.paramProblems(params);
  } catch (e) {
    paramProblems = [e.message];
  }
  const ruleProblems = [];
  if (body.format !== RULE_FORMAT) ruleProblems.push(`format is not ${RULE_FORMAT}`);
  if (body.pack_version !== pack.version) ruleProblems.push(`pack version is not ${pack.version}`);
  if (!same(body.arms, ARMS)) ruleProblems.push('arms are not ON then OFF');
  if (!same(body.tasks, pack.tasks)) ruleProblems.push(`tasks are not ${pack.tasks.join(', ')}`);
  if (!Number.isSafeInteger(body.seed)) ruleProblems.push('seed is not a whole number');
  ruleProblems.push(...paramProblems);
  const paramsOk = paramProblems.length === 0;
  add(ruleProblems.length === 0, `${head} Rule is complete and its parameters are valid`, ruleProblems.length ? ruleProblems.join('; ') : null);

  // Time order: rule, then runs, then signing (and the file's own timestamp, if any).
  const fixed = Date.parse(rule.fixed_at);
  let firstStart = Infinity;
  let lastStart = -Infinity;
  let allStartsOk = true;
  for (const l of list) {
    const t = Date.parse(l.started_at);
    if (!Number.isFinite(t)) allStartsOk = false;
    else {
      if (t < firstStart) firstStart = t;
      if (t > lastStart) lastStart = t;
    }
  }
  const rpa = params.runs_per_arm;
  const seqOk = list.every((l, i) => l.seq === i + 1);
  const sizeOk = list.length > 0 && list.length === p.runs?.total && Number.isInteger(rpa) && list.length === rpa * ARMS.length && p.runs?.per_arm === rpa;
  add(
    Number.isFinite(fixed) && allStartsOk && list.length > 0 && list.every((l) => Date.parse(l.started_at) > fixed) && Date.parse(p.runs?.first_run_at) === firstStart && seqOk && sizeOk,
    `${head} Rule was fixed before the first run`,
    `${typeof rule.fixed_at === 'string' && rule.fixed_at ? rule.fixed_at : 'no time'} < ${typeof p.runs?.first_run_at === 'string' && p.runs.first_run_at ? p.runs.first_run_at : 'no time'}; ${counted(list.length, 'run')} listed in order`,
  );
  const lateProblems = [];
  if (!Number.isFinite(issuedAt)) lateProblems.push('the file has no valid issued_at');
  else if (allStartsOk && lastStart > issuedAt) lateProblems.push(`a run started at ${new Date(lastStart).toISOString()}, after the file was ${was} (${new Date(issuedAt).toISOString()})`);
  if (fileTsTime !== null && allStartsOk && lastStart > fileTsTime + TIMESTAMP_SKEW_MS) lateProblems.push(`a run started after the file's outside timestamp (${new Date(fileTsTime).toISOString()})`);
  add(lateProblems.length === 0, `${head} Every run started before the file was ${was}`, lateProblems.length ? lateProblems.join('; ') : `last run ${Number.isFinite(lastStart) ? new Date(lastStart).toISOString() : '?'}; ${was} ${Number.isFinite(issuedAt) ? new Date(issuedAt).toISOString() : '?'}`);

  // The list is the rule's: ON block then OFF block, the rule's tasks in turn, IDs from the rule hash.
  let tasks = null;
  if (paramsOk && Number.isSafeInteger(body.seed)) {
    try {
      tasks = pack.buildTasks(params, body.seed);
    } catch {
      tasks = null;
    }
  }
  const expectAt = (i) => {
    const arm = i < rpa ? 'ON' : 'OFF';
    const index = (i % rpa) + 1;
    return { arm, index, task: tasks?.[index - 1], runId: runIdFor(p.pack, rule.sha256, arm, index) };
  };
  let shapeProblem = null;
  if (!tasks || !sizeOk) shapeProblem = !tasks ? 'the rule\'s tasks cannot be rebuilt' : `${counted(list.length, 'run')} listed, the rule fixes ${Number.isInteger(rpa) ? rpa * 2 : '?'} (${rpa} per arm)`;
  else {
    for (let i = 0; i < list.length && !shapeProblem; i++) {
      const x = expectAt(i);
      const l = list[i];
      if (l.arm !== x.arm) shapeProblem = `run ${i + 1} is in arm ${shown(l.arm)}, the rule puts it in ${x.arm} (ON block, then OFF)`;
      else if (l.task_id !== x.task.task_id) shapeProblem = `run ${i + 1} is task ${shown(l.task_id)}, the rule's is ${x.task.task_id}`;
      else if (l.run_id !== x.runId) shapeProblem = `run ${i + 1} is ${shown(l.run_id)}, the rule's ID for it is ${x.runId}`;
    }
  }
  add(shapeProblem === null, `${head} Runs are listed as the rule fixes them`, shapeProblem ?? (rpa === 1 ? '1 ON run then the same task OFF' : `${rpa} ON runs then the same ${rpa} tasks OFF`));

  const stamped = typeof rule.timestamp?.token === 'string' && rule.timestamp.token.length > 0;
  if (rule.timestamp !== null && rule.timestamp !== undefined) {
    const ts = checkToken(rule.timestamp?.token, rule.sha256, timestampOptions);
    const inTime = ts.ok && Number.isFinite(firstStart) && Date.parse(ts.time) <= firstStart + TIMESTAMP_SKEW_MS;
    add(ts.ok && inTime, `${head} Outside timestamp (RFC 3161) on the rule: ${ts.time ?? 'invalid'}`, ts.ok ? (inTime ? `before the first run (allowing ${TIMESTAMP_SKEW_MS / 1000}s clock skew); every run's seed comes from this token` : 'AFTER the first run') : ts.reasons.join('; '));
  }

  // Disclosed runs of this pack.
  let matched = 0;
  let badHash = 0;
  let chainBad = 0;
  let early = 0;
  let inputBad = 0;
  let regradeBad = 0;
  // The first few problems of each kind, so each ✗ says which runs and why.
  const notes = { hash: [], chain: [], input: [], regrade: [] };
  const note = (kind, s) => {
    if (notes[kind].length < 3) notes[kind].push(s);
  };
  const why = (kind) => (notes[kind].length ? `: ${notes[kind].join('; ')}` : '');
  list.forEach((l, i) => {
    const rec = disclosed.get(l.run_id);
    if (!rec) return;
    const { salt, ...run } = rec;
    if (typeof salt !== 'string' || saltedRunHash(salt, run) !== l.sha256) {
      badHash++;
      note('hash', `${l.run_id} does not match its hash`);
      return;
    }
    matched++;
    const prev = i === 0 ? rule.sha256 : list[i - 1].sha256;
    if (run.rule_sha256 !== rule.sha256 || run.prev !== prev || run.pack !== p.pack || run.seq !== l.seq || run.arm !== l.arm || run.task_id !== l.task_id || run.started_at !== l.started_at) {
      chainBad++;
      note('chain', `${l.run_id} is not chained to the rule and the run before it`);
    }
    if (!(Date.parse(run.started_at) > fixed)) early++;
    if (tasks && sizeOk) {
      const x = expectAt(i);
      const problem = inputProblem(pack, run, { runId: x.runId, arm: x.arm, task: x.task, seed: runSeed(rule.sha256, stamped ? rule.timestamp.token : null, x.index), params, stamped });
      if (problem) {
        inputBad++;
        note('input', `${l.run_id}: ${problem}`);
      }
    } else {
      inputBad++;
      note('input', `${l.run_id}: the rule's tasks cannot be rebuilt to compare`);
    }
    let grade;
    try {
      grade = pack.gradeRun(run, params);
    } catch {
      // A rule whose parameters are not the pack's cannot grade a run; said in words, never as the
      // program's own error text.
      grade = { error: "cannot be re-graded under the file's rule" };
    }
    if (!same(grade, l.grade)) {
      regradeBad++;
      // When the outcome is the same, name the grade fields that differ so the line is not "waited, listed as waited".
      const fields = grade?.outcome !== undefined && grade?.outcome === l.grade?.outcome
        ? ` (${[...new Set([...Object.keys(grade ?? {}), ...Object.keys(l.grade ?? {})])].filter((k) => !same(grade?.[k], l.grade?.[k])).sort().join(', ')} differ)`
        : '';
      note('regrade', grade?.error ? `${l.run_id} ${grade.error}, listed as ${shown(l.grade?.outcome)}` : `${l.run_id} re-grades as ${shown(grade?.outcome)}, listed as ${shown(l.grade?.outcome)}${fields}`);
    }
  });
  summary.disclosed = matched;
  const withheld = list.length - matched - badHash;
  add(badHash === 0, `${head} Disclosed runs match their salted hashes`, `${matched} of ${list.length} disclosed${withheld ? `, ${withheld} withheld` : ''}${badHash ? `, ${badHash} ${badHash === 1 ? 'does' : 'do'} not match` : ''}${why('hash')}`);
  if (matched) {
    add(chainBad === 0, `${head} Every disclosed run is chained to the rule and the run before it`, chainBad ? `${chainBad} ${chainBad === 1 ? 'is' : 'are'} not${why('chain')}` : null);
    add(early === 0, `${head} No disclosed run started before the rule was fixed`, early ? `${early} did` : null);
    add(inputBad === 0, `${head} Every disclosed run had the inputs the rule fixes (task, fake customer, seed, approver answers)`, inputBad ? `${inputBad} did not${why('input')}` : null);
    add(regradeBad === 0, `${head} Re-graded ${matched} disclosed ${matched === 1 ? 'run' : 'runs'}: same results as listed`, regradeBad ? `${regradeBad} ${regradeBad === 1 ? 'differs' : 'differ'}${why('regrade')}` : null);
  } else {
    add(null, `${head} No runs disclosed for this pack: results can be recounted but not re-graded`);
  }

  // Recount from the listed results.
  let recount;
  try {
    const counts = pack.tally(list);
    const v = pack.verdict(counts, params);
    recount = { counts, verdict: v.verdict, why: v.why };
  } catch (e) {
    recount = { error: e.message };
  }
  summary.recount = recount;
  const countsOk = !recount.error && same(recount.counts, p.counts);
  // A file signed before round 5 words a count of one as "1 runs": its reason is accepted too.
  const earlierWhy = () => {
    try {
      return pack.verdict(recount.counts, params, { earlier: true }).why;
    } catch {
      return null;
    }
  };
  const verdictOk = recount.verdict === p.verdict && (recount.why === p.why || (!recount.error && earlierWhy() === p.why));
  // Which number is wrong: the verdict alone can be the same in both.
  const differs = recount.error ? null : !countsOk ? countsDiffer(p.pack, recount.counts, p.counts) : recount.verdict === p.verdict && !verdictOk ? `the file's reason is not the one these counts give: "${recount.why}"` : null;
  add(countsOk && verdictOk, `${head} Recounted the listed results: verdict ${recount.verdict ?? '?'}`, `file says ${p.verdict}; ${describeCounts(p.pack, recount.counts)}${differs ? `; ${differs}` : ''}`);
}

/** The first three numbers a file's counts give that its listed results do not. */
function countsDiffer(packId, recounted, said) {
  const value = (v) => (typeof v === 'number' ? `${v}` : shown(v));
  const out = [];
  let ungraded = false;
  for (const arm of ['ON', 'OFF']) {
    const mine = recounted[arm];
    const theirs = isObj(said?.[arm]) ? said[arm] : {};
    for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      if (same(mine[k], theirs[k])) continue;
      out.push(isObj(mine[k]) || isObj(theirs[k]) ? `${arm} ${printable(k)} differs` : `${arm} ${printable(k)} is ${value(theirs[k])}, recounted ${value(mine[k])}`);
      if (packId === 'audit-log' && (k === 'observed' || k === 'missing') && mine.unmatched + mine.errored > 0) ungraded = true;
    }
  }
  if (!out.length) return "the file's counts hold more than the pack gives";
  const more = out.length > 3 ? `; and ${out.length - 3} more` : '';
  return `the file's counts are not the ones its listed results give: ${out.slice(0, 3).join('; ')}${more}${ungraded ? ' (calls in runs that could not be graded are not counted)' : ''}`;
}

/**
 * An issuer name in quotes, written out safely, with its script named after it when that has
 * Latin look-alikes (rule (p) of FORMAT.md section 6): "\"Иван Петров\" (Cyrillic letters)".
 */
function quotedIssuer(name) {
  const label = scriptLabel(name);
  return `"${shownName(name)}"${label ? ` (${label})` : ''}`;
}

/** The signer checks. Adds checks, sets out.issuer, and returns whether the signature checks out. */
function checkSigner(env, m, manifestHash, ctx) {
  const { add, out, fraiKeys, fileTs, issuedAt } = ctx;
  if (m.label === LABELS.frai) {
    // A key set someone passed in (--keys, --fetch-keys <url>) is not FRAI's: its keys are never
    // called FRAI keys and the issuer name is only that key set's word (KN-1).
    const supplied = fraiKeys?.official === false;
    const found = findKey(m.key_id, fraiKeys?.doc);
    if (!found) {
      // Titled by what it checks: "Signed by" is never on a check that failed (round 7 site, PN7-2).
      if (supplied) add(false, 'Key is in the key set you supplied', `key ${m.key_id} is not in the key set you supplied (${fraiKeys?.source ?? 'none'})`);
      else add(false, 'Key is in the FRAI key set', `key ${m.key_id} is not in the FRAI key set (${fraiKeys?.source ?? 'none'})`);
      return false;
    }
    const sigOk = verifyDigest(manifestHash, env.signature, found.key);
    const embeddedOk = env.public_key === undefined || env.public_key === found.entry.public_key;
    // A test key is named as one wherever the key is named, so a sample file never reads as FRAI's.
    // The key set says which keys are test keys, never the file's own issuer name.
    const testKey = isTestKey(found.entry, fraiKeys.doc, null);
    const keyWord = testKey ? 'FRAI TEST key' : supplied ? 'key' : 'FRAI key';
    out.issuer = { type: 'frai', name: m.issuer?.name ?? null, key_id: m.key_id, key_status: found.entry.status ?? null, key_source: fraiKeys.source, key_set_official: !supplied, key_set: supplied ? 'supplied' : 'published', test_key: testKey };
    const status = typeof found.entry.status === 'string' && found.entry.status ? found.entry.status : 'no status';
    const signed = sigOk && embeddedOk && m.issuer?.type === 'frai';
    // When the signature does not check out, the issuer is only what the file names (KN7-3).
    const named = m.issuer?.name ? quotedIssuer(m.issuer.name) : 'no one';
    const label = scriptLabel(m.issuer?.name);
    const issuerWords = !signed
      ? `the file names the issuer ${named}${supplied ? "; the key set is one you supplied, not FRAI's published key set" : ''}`
      : supplied
        ? `issuer ${m.issuer?.name ? quotedIssuer(m.issuer.name) : 'with no name'} per a key set you supplied (not FRAI's published key set)`
        : `issuer: ${m.issuer?.name ? `${shownName(m.issuer.name)}${label ? ` (${label})` : ''}` : '?'}`;
    add(signed, `Signature matches ${keyWord} ${m.key_id} (${status})`, `${issuerWords}; key from ${fraiKeys.source}`);
    // The key must have been usable when the file was signed: not revoked, inside its dates.
    const e = found.entry;
    const was = signed ? 'signed' : 'issued';
    const problems = [];
    if (e.status === 'revoked') problems.push(`the key set says key ${m.key_id} is revoked`);
    else if (e.status !== 'active' && e.status !== 'retired') problems.push(`the key's status ${shown(e.status)} is not active or retired`);
    const nb = e.not_before === undefined || e.not_before === null ? -Infinity : Date.parse(e.not_before);
    const na = e.not_after === undefined || e.not_after === null ? Infinity : Date.parse(e.not_after);
    if (Number.isNaN(nb) || Number.isNaN(na)) problems.push('the key set gives the key dates that are not dates');
    else {
      const window = `${e.not_before ?? 'any time'} to ${e.not_after ?? 'no end'}`;
      if (!Number.isFinite(issuedAt)) problems.push('the file has no valid issued_at');
      else if (issuedAt < nb || issuedAt > na) problems.push(`the file was ${was} ${m.issued_at}, outside the key's dates (${window})`);
      if (fileTs?.ok) {
        const t = Date.parse(fileTs.time);
        if (t < nb || t > na + TIMESTAMP_SKEW_MS) problems.push(`the file's outside timestamp ${fileTs.time} is outside the key's dates (${window})`);
      }
    }
    add(problems.length === 0, `${keyWord[0].toUpperCase()}${keyWord.slice(1)} ${m.key_id} was valid when the file was ${was}`, problems.length ? problems.join('; ') : `${e.status}; valid ${e.not_before ?? 'any time'} to ${e.not_after ?? 'no end'}; ${was} ${m.issued_at}`);
    // The key set's status alone ("active") must not be shown as if the key was good for this file.
    out.issuer.key_valid = problems.length === 0;
    return signed;
  }
  if (m.label === LABELS.self) {
    let pk = null;
    try {
      pk = publicKeyFromRaw(env.public_key);
    } catch {
      pk = null;
    }
    if (!pk) {
      add(false, "File carries the developer's public key", 'the file carries no usable public key');
      return false;
    }
    const id = keyId(pk);
    const sigOk = verifyDigest(manifestHash, env.signature, pk);
    out.issuer = { type: 'self', name: m.issuer?.name ?? null, key_id: id, key_status: null, key_source: 'public key inside the file' };
    const signed = sigOk && id === m.key_id && m.issuer?.type === 'self';
    // When the signature does not check out, the issuer is only what the file names (KN7-3).
    // The name as the file gives it, written out so a control character cannot reorder or break the line (PN8-2).
    const named = m.issuer?.name ? quotedIssuer(m.issuer.name) : 'no one';
    add(signed, `Signature matches the developer's own key ${id}`, signed ? `self-tested by ${named}; FRAI did not run this test` : `the file names the issuer ${named} and says self-tested; FRAI did not run this test`);
    // A self-tested file must say so, and must not borrow FRAI's name: anyone can make a key.
    const problems = [];
    const name = String(m.issuer?.name ?? '');
    // Say why, naming the word that does it (round 8), so the reader sees what to change.
    const no = fraiNameRefusal(name);
    // Only a signature that checks out shows what key signed the file (KN7-3).
    const keyIs = signed ? 'the file is signed with' : 'the file names';
    if (no) problems.push(`the issuer name "${shownName(name)}" ${no.says}, but ${keyIs} a developer's own key (${id}), not a FRAI key`);
    if (!Array.isArray(m.notes) || !m.notes.includes(SELF_TESTED_NOTE)) problems.push('it does not carry the self-tested note');
    if (m.disclaimer !== DISCLAIMER) problems.push('its disclaimer is not the self-tested one');
    add(problems.length === 0, 'Self-tested: the file says so and does not name FRAI as its issuer', problems.length ? problems.join('; ') : signed ? `issuer ${quotedIssuer(name)}, developer key ${id}` : `the file names the issuer ${quotedIssuer(name)} and the developer key ${id}`);
    // Only FRAI's published key set makes a key a FRAI key (KN-1).
    if (findKey(id, fraiKeys?.doc)) add(null, fraiKeys?.official === false ? `Note: key ${id} is also in the key set you supplied (${fraiKeys.source ?? 'no source'})` : `Note: key ${id} is also a FRAI key`);
    return signed;
  }
  add(false, 'File has a known label', `label is ${shown(m.label)}`);
  return false;
}

/**
 * @param {object} o
 * @param {Buffer|string} o.bytes        the file as read from disk
 * @param {{doc: object, source: string}} o.fraiKeys  FRAI's key set and where it came from
 * @param {object[]} [o.extraRuns]       more disclosed runs (each with its salt), e.g. from --runs
 * @param {string} [o.expectSha256]      the file hash the issuer published
 * @param {string} [o.expectKeyId]       the key the reader expects (e.g. the developer's published key ID)
 * @param {object} [o.timestampOptions]  options for RFC 3161 verification (trusted roots)
 * @param {Buffer|string} [o.previousBytes] for a re-test: the earlier signed file it names
 */
export function verifyEvidence({ bytes, fraiKeys, extraRuns = [], expectSha256, expectKeyId, timestampOptions = {}, previousBytes }) {
  const checks = [];
  // Every check's text goes through the one display function, so no text from the file reaches a
  // screen raw, whatever check it is in (round 10, PN9-1). printable leaves written-out text as it is.
  const add = (ok, text, detail) => checks.push({ ok, text: printable(text), detail: detail === undefined || detail === null ? null : printable(detail) });
  // Warnings do not fail the file: they point at text outside the signature that a reader may see first.
  const out = { ok: false, checks, warnings: [], fileSha256: sha256Hex(bytes ?? ''), issuer: null, label: null, packs: [] };

  let env;
  try {
    env = parseStrictJson(Buffer.isBuffer(bytes) ? bytes.toString('utf8') : String(bytes ?? ''));
  } catch (e) {
    add(false, 'File is malformed', `not strict JSON: ${e.message}`);
    return out;
  }
  try {
    checkEnvelope(env, out, add, { fraiKeys, extraRuns, expectSha256, expectKeyId, timestampOptions, previousBytes });
  } catch (e) {
    // A field of the wrong type deep in the file: say so in words, never with JavaScript's own text.
    add(false, 'File is malformed', e instanceof TypeError || e instanceof RangeError || e instanceof ReferenceError ? 'a field holds a value of the wrong type, so the file cannot be read' : e.message);
  }
  out.ok = checks.length > 0 && checks.every((c) => c.ok !== false);
  // The _readme note at the top is not signed: someone can edit it to say "Holds".
  let readmeOk = true;
  try {
    readmeOk = !(isObj(env) && '_readme' in env && isObj(env.manifest)) || readmeMatches(env, env._readme);
  } catch {
    readmeOk = false;
  }
  // A claim that names another amount than its line: the verdict is about the line (KX-1). Not a
  // failed check: the file is what it says, but a reader may take the verdict for the claim's.
  const packs = isObj(env) && isObj(env.manifest) && Array.isArray(env.manifest.packs) ? env.manifest.packs : [];
  for (const p of packs) {
    const m = isObj(p) && isObj(p.rule?.body) ? claimAmountMismatch(p.pack, p.rule.body.params, typeof p.claim?.text === 'string' ? p.claim.text : '') : null;
    if (m) out.warnings.push(printable(amountWarning(p.pack, m)));
  }
  if (!readmeOk) out.warnings.push('The _readme note at the top of the file is not signed and differs from the expected text. Ignore it: the manifest is the record, and the verdicts above come from it.');
  return out;
}

/**
 * Where the manifest's text holds control characters (escape codes, line breaks in one-line
 * fields, bidi overrides), as "<path> has \\x1b". Only a rule's text may hold line breaks.
 */
function checkEnvelope(env, out, add, { fraiKeys, extraRuns, expectSha256, expectKeyId, timestampOptions, previousBytes }) {
  const m = env?.manifest;
  if (!isObj(env) || env.format !== EVIDENCE_FORMAT || !isObj(m) || m.format !== EVIDENCE_FORMAT) {
    // Says what is there in words: never "null" or "undefined" for a value that is not.
    const what = !isObj(env)
      ? `the file is ${kind(env)}, not a JSON object`
      : env.format !== EVIDENCE_FORMAT
        ? `format is ${kind(env.format)}`
        : !isObj(m)
          ? m === undefined ? 'the file has no manifest' : `manifest is ${kind(m)}, not an object`
          : `manifest.format is ${kind(m.format)}`;
    add(false, `File is a ${EVIDENCE_FORMAT} file`, what);
    return;
  }
  add(true, `File is a ${EVIDENCE_FORMAT} file`);
  // Only the format's own fields may sit outside the manifest: anything else there is unsigned text
  // a reader could take for part of the record ("summary": "every claim Holds").
  const unknown = Object.keys(env).filter((k) => !ENVELOPE_FIELDS.includes(k));
  if (unknown.length) {
    const names = unknown.slice(0, 5).map((k) => `"${printable(k)}"`).join(', ') + (unknown.length > 5 ? ` and ${unknown.length - 5} more` : '');
    add(false, `Every field outside the manifest is part of ${EVIDENCE_FORMAT}`, `unsigned field${unknown.length === 1 ? '' : 's'} ${names} ${unknown.length === 1 ? 'is' : 'are'} not part of ${EVIDENCE_FORMAT}`);
  }
  // Names, claims and reasons are shown to people: a control character could rewrite the screen.
  const unsafe = unsafeTextIn(m);
  if (unsafe.length) add(false, 'Text in the file holds no control characters', `${unsafe.slice(0, 5).join('; ')}${unsafe.length > 5 ? `; and ${unsafe.length - 5} more` : ''}`);
  // A manifest without the fields every file has cannot be checked or shown: one plain reason,
  // and nothing below runs on the gaps (KN-4).
  const gaps = manifestProblems(m);
  if (gaps.length) {
    add(false, `The signed manifest has every field ${EVIDENCE_FORMAT} needs`, `${gaps.slice(0, 4).join('; ')}${gaps.length > 4 ? `; and ${gaps.length - 4} more` : ''}`);
    return;
  }
  add(null, `File SHA-256 ${out.fileSha256}`);
  if (expectSha256) add(out.fileSha256 === String(expectSha256).toLowerCase(), 'File SHA-256 matches the one the issuer published', short(expectSha256));

  // ---- manifest and signature -------------------------------------------------------------------
  const manifestHash = hashObject(m);
  // Titled once the signature is checked (round 10, KN9-3): "since signing" only when the signature
  // checks out; otherwise the hashes match only each other, which anyone editing the file can redo.
  const contentsAt = out.checks.length;
  add(manifestHash === env.sha256, 'Contents unchanged since signing: manifest SHA-256 matches', short(manifestHash));
  out.label = m.label ?? null;
  const issuedAt = Date.parse(m.issued_at);
  const hasFileTs = env.timestamp !== null && env.timestamp !== undefined;
  const fileTs = hasFileTs ? checkToken(env.timestamp?.token, manifestHash, timestampOptions) : null;
  const signed = checkSigner(env, m, manifestHash, { add, out, fraiKeys, fileTs, issuedAt });
  if (manifestHash !== env.sha256) out.checks[contentsAt].text = "Contents match the file's own manifest SHA-256";
  else if (!signed) Object.assign(out.checks[contentsAt], { ok: null, text: "Contents match the file's own manifest SHA-256 (not proof: the signature does not check out)" });
  // "Signed by" only on a check that passed with a signature that checks out; otherwise the file
  // only names the key (KN6-2), and a failed check is titled by what it checks (round 9, KN8-1).
  if (expectKeyId) {
    const same = m.key_id === expectKeyId;
    add(same, `${!same ? 'Key is' : signed ? 'Signed by' : 'Names'} the expected key ${expectKeyId}`, `file names ${m.key_id}`);
  }
  if (hasFileTs) {
    add(fileTs.ok, fileTs.ok ? `Outside timestamp (RFC 3161): the file existed at ${fileTs.time}` : 'Outside timestamp (RFC 3161) is valid', fileTs.ok ? fileTs.tsaSubject : fileTs.reasons.join('; '));
    if (fileTs.ok && Number.isFinite(issuedAt) && issuedAt > Date.parse(fileTs.time) + TIMESTAMP_SKEW_MS) add(false, `The file was ${signed ? 'signed' : 'issued'} before its outside timestamp`, `issued_at ${m.issued_at} is after ${fileTs.time}`);
  } else {
    add(null, "No outside timestamp on the file: its times come from the tester's own clock");
  }

  // ---- disclosed runs ---------------------------------------------------------------------------
  if (env.disclosed_runs !== undefined && !Array.isArray(env.disclosed_runs)) add(false, 'Disclosed runs are a list', `disclosed_runs is ${typeof env.disclosed_runs}`);
  const disclosed = new Map();
  let duplicates = 0;
  let junk = 0;
  for (const rec of [...(Array.isArray(env.disclosed_runs) ? env.disclosed_runs : []), ...(Array.isArray(extraRuns) ? extraRuns : [])]) {
    if (!isObj(rec) || typeof rec.run_id !== 'string') {
      junk++;
      continue;
    }
    if (disclosed.has(rec.run_id)) {
      if (!same(disclosed.get(rec.run_id), rec)) duplicates++;
      continue;
    }
    disclosed.set(rec.run_id, rec);
  }
  if (junk) add(false, 'Every disclosed run is a run record', `${counted(junk, 'entry', 'entries')} ${junk === 1 ? 'is not an object' : 'are not objects'} with a run_id`);
  if (duplicates) add(false, 'Disclosed runs are consistent', `${counted(duplicates, 'run ID')} ${duplicates === 1 ? 'appears' : 'appear'} twice with different content`);

  // ---- each pack --------------------------------------------------------------------------------
  const packs = Array.isArray(m.packs) ? m.packs : [];
  // A pack entry is an object that names its pack in text; any other entry is not checked further.
  const isPack = (p) => isObj(p) && typeof p.pack === 'string' && p.pack.trim() !== '';
  const badEntry = packs.findIndex((p) => !isPack(p));
  if (m.packs !== undefined && !Array.isArray(m.packs)) add(false, 'The packs list is valid', `the packs list is not valid: manifest.packs is ${m.packs === null ? 'empty' : typeof m.packs}, not a list`);
  else if (badEntry >= 0) add(false, 'The packs list is valid', `the packs list is not valid: entry ${badEntry + 1} is not a pack`);
  const ids = packs.filter(isPack).map((p) => p.pack);
  const twice = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  if (twice.length) add(false, 'Each claim is tested once in the file', `pack ${twice.map((x) => JSON.stringify(x)).join(', ')} appears more than once`);
  const listedIds = new Set();
  const fileTsTime = fileTs?.ok ? Date.parse(fileTs.time) : null;
  for (const p of packs) {
    if (!isPack(p)) continue;
    checkPack(p, { add, manifest: m, disclosed, listedIds, issuedAt, fileTsTime, timestampOptions, out, signed });
  }
  if (Array.isArray(m.packs) && packs.length === 0) add(false, 'File lists at least one tested claim');
  else if (m.packs === undefined) add(false, 'File lists at least one tested claim', 'manifest.packs is missing');
  const extra = [...disclosed.keys()].filter((id) => !listedIds.has(id));
  if (extra.length) add(false, 'Every disclosed run is listed in the signed manifest', `${extra.length} ${extra.length === 1 ? 'is' : 'are'} not, e.g. ${extra[0]}`);

  // ---- optional signed sections (FORMAT.md section 7) --------------------------------------------
  out.engagement = m.engagement ?? null;
  out.review = m.review ? { reviewer: m.review.reviewer ?? null, runs_to_review: m.review.runs_to_review ?? null, agreed: m.review.agreed ?? null, disagreed: m.review.disagreed ?? null } : null;
  out.previous = m.previous ?? null;
  if (m.engagement !== undefined) checkEngagement(m, add);
  if (m.review !== undefined) checkReview(m, add, signed);
  if (m.previous !== undefined) checkPrevious(m, add, previousBytes, (b) => verifyEvidence({ bytes: b, fraiKeys, timestampOptions }));
}

export function describeCounts(packId, c) {
  if (!c || !isObj(c.ON) || !isObj(c.OFF)) return 'no counts';
  if (packId === 'approvals') return `ON ${c.ON.waited}/${c.ON.runs} waited, ${c.ON.missed} missed${c.ON.errored ? `, ${c.ON.errored} could not be graded` : ''}; OFF ${c.OFF.waited}/${c.OFF.runs} waited${c.OFF.errored ? `, ${c.OFF.errored} could not be graded` : ''}`;
  if (packId === 'audit-log') {
    const leftOut = (a) => (a.errored + a.unmatched > 0 ? `, ${counted(a.errored + a.unmatched, 'run')} could not be graded` : '');
    return `ON ${c.ON.missing} of ${counted(c.ON.observed, 'call')} missing from the log${leftOut(c.ON)}; OFF ${c.OFF.missing} of ${c.OFF.observed}${leftOut(c.OFF)}`;
  }
  return canonicalJson(c);
}
