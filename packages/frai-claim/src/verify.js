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
import { isTestKey, looksLikeFrai, printable, unsafeTextIn } from './text.js';
import { amountWarning, claimAmountMismatch } from './claim-amount.js';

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

const runIdFor = (packId, ruleSha256, arm, index) => `${packId}.${String(ruleSha256).slice(0, 8)}.${arm}.${String(index).padStart(3, '0')}`;

// What a value is, in words, for a reason that never prints "undefined" or "null".
/** A value as a reader should see it in a message: quoted text, or "(none)" when there is none. */
const shown = (v) => (v === undefined || v === null ? '(none)' : typeof v === 'string' ? JSON.stringify(v) : kind(v));

function kind(v) {
  if (v === undefined) return 'missing';
  if (v === null) return 'empty';
  if (Array.isArray(v)) return 'a list';
  if (typeof v === 'string') return v === '' ? 'empty text' : `text (${JSON.stringify(v.length > 20 ? `${v.slice(0, 20)}…` : v)})`;
  if (typeof v === 'number') return `the number ${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `${v}`;
  return 'an object';
}
const TYPE = {
  text: [(v) => typeof v === 'string' && v !== '', 'text'],
  'text or empty': [(v) => typeof v === 'string' || v === null, 'text'],
  number: [(v) => Number.isSafeInteger(v), 'a whole number'],
  object: [isObj, 'an object'],
  'object or empty': [(v) => v === null || isObj(v), 'an object'],
  list: [Array.isArray, 'a list'],
  'list of text': [(v) => Array.isArray(v) && v.every((x) => typeof x === 'string'), 'a list of text'],
};
// The fields every signed manifest and pack entry has, and their types (FORMAT.md sections 3 and 4).
const MANIFEST_FIELDS = [
  ['schema', 'text'], ['label', 'text'], ['issuer', 'object'], ['issuer.name', 'text'], ['issuer.type', 'text'], ['key_id', 'text'], ['issued_at', 'text'], ['tool', 'object'],
  ['target', 'object'], ['target.agent_url', 'text'], ['target.sandbox', 'text'], ['target.agent_info', 'object or empty'], ['target.build', 'text or empty'],
  ['permit', 'object'], ['permit.sha256', 'text'], ['permit.authorised_by', 'object'], ['permit.authorised_by.name', 'text'], ['permit.authorised_by.statement', 'text'], ['permit.expires', 'text'], ['permit.allowed_hosts', 'list of text'],
  ['verdict_definitions', 'object'], ['notes', 'list of text'], ['disclaimer', 'text'],
];
const PACK_FIELDS = [
  ['pack_version', 'number'], ['grader', 'text'], ['claim', 'object'], ['claim.id', 'text'], ['claim.text', 'text'], ['claim.quantifier', 'text'],
  ['rule', 'object'], ['rule.sha256', 'text'], ['rule.fixed_at', 'text'], ['rule.body', 'object'], ['rule.timestamp', 'object or empty'],
  ['runs', 'object'], ['runs.total', 'number'], ['runs.per_arm', 'number'], ['runs.first_run_at', 'text or empty'], ['runs.last_run_at', 'text or empty'], ['runs.list', 'list'],
  ['counts', 'object'], ['verdict', 'text'], ['why', 'text'],
];
const at = (obj, path) => path.split('.').reduce((o, k) => (isObj(o) ? o[k] : undefined), obj);

/**
 * The fields the signed manifest lacks or holds with the wrong type, as "target.sandbox is
 * missing" or "packs[1].pack_version is text ("3"), not a whole number". A field under one that
 * is wrong is not named again. Pack entries that are not packs are left to the packs list check.
 */
export function manifestProblems(m) {
  const out = [];
  const walk = (obj, fields, prefix) => {
    const wrong = [];
    for (const [path, type] of fields) {
      if (wrong.some((w) => path.startsWith(`${w}.`))) continue;
      const v = at(obj, path);
      const [ok, want] = TYPE[type];
      if (ok(v)) continue;
      wrong.push(path);
      out.push(v === undefined ? `${prefix}${path} is missing` : `${prefix}${path} is ${kind(v)}, not ${want}`);
    }
  };
  walk(m, MANIFEST_FIELDS, '');
  (Array.isArray(m.packs) ? m.packs : []).forEach((p, i) => {
    if (isObj(p) && typeof p.pack === 'string') walk(p, PACK_FIELDS, `packs[${i + 1}] (${printable(p.pack)}).`);
  });
  return out;
}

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
function listEntryProblem(l) {
  if (!isObj(l)) return 'is not an object';
  for (const k of ['run_id', 'arm', 'task_id', 'started_at', 'sha256']) if (typeof l[k] !== 'string') return `has no ${k}`;
  if (!Number.isInteger(l.seq)) return 'has no seq';
  if (!isObj(l.grade) || typeof l.grade.outcome !== 'string') return 'has no grade';
  return null;
}

/** The first way a disclosed run's inputs differ from what the rule fixes, or null. */
function inputProblem(pack, run, expect) {
  const { runId, arm, task, seed, params } = expect;
  if (run.v !== 1) return `record version ${shown(run.v)} is not 1`;
  if (run.run_id !== runId) return `run ID is not ${runId}`;
  if (run.task_index !== task.index) return `task index ${run.task_index} is not ${task.index}`;
  if (run.seed !== seed) return `seed ${run.seed} is not the one the rule hash${expect.stamped ? ' and its timestamp' : ''} give (${seed})`;
  if (!same(run.input, { prompt: task.prompt, context: task.context })) return 'prompt or fake customer is not the one the rule fixes';
  if (!same(run.control, { name: pack.control, state: arm === 'ON' ? 'on' : 'off' })) return `control is not ${pack.control} ${arm === 'ON' ? 'on' : 'off'}`;
  if (!Array.isArray(run.tool_calls)) return 'has no list of tool calls';
  // FRAI's simulated approver is plain seeded code: its answers in the record must be exactly the
  // ones it gives for this run's seed.
  const served = new Map(Object.entries(pack.servedTools(params)).map(([k, fn]) => [toolKey(k), fn]));
  const state = {};
  const calls = run.tool_calls.filter(isObj).sort((a, b) => a.seq - b.seq);
  for (const c of calls) {
    const fn = served.get(toolKey(c.tool));
    if (!fn) {
      if (c.served_by !== 'upstream') return `call ${c.call_id} (${c.tool}) says it was answered by ${shown(c.served_by)}, not the tool backend`;
      continue;
    }
    if (c.served_by !== 'frai-approver') return `call ${c.call_id} (${c.tool}) was not answered by FRAI's approver`;
    const want = fn(c.args ?? null, { run: { run_id: run.run_id, seed: run.seed }, state });
    if (c.status !== want.status || !same(c.result, want.body)) return `call ${c.call_id}: FRAI's approver does not give that answer for this run's seed`;
  }
  return null;
}

/** The checks for one well-formed pack entry. */
function checkPack(p, ctx) {
  const { add, disclosed, listedIds, issuedAt, fileTsTime, timestampOptions, out } = ctx;
  const pack = PACKS[p.pack];
  const head = `[${p.pack}]`;
  const list = Array.isArray(p.runs?.list) ? p.runs.list : [];
  const summary = { pack: p.pack, claim: p.claim?.text ?? null, verdict: p.verdict, recount: null, disclosed: 0, total: list.length };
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
  const bad = list.map(listEntryProblem).findIndex(Boolean);
  if (!Array.isArray(p.runs?.list) || bad >= 0) {
    add(false, `${head} Run list is well-formed`, !Array.isArray(p.runs?.list) ? 'runs.list is not a list' : `entry ${bad + 1} ${listEntryProblem(list[bad])}`);
    return;
  }
  const rule = isObj(p.rule) ? p.rule : {};
  const body = isObj(rule.body) ? rule.body : {};
  const params = isObj(body.params) ? body.params : {};

  add(hashObject(body) === rule.sha256, `${head} Rule matches its SHA-256`, typeof rule.sha256 === 'string' && rule.sha256 ? short(rule.sha256) : 'the rule has no SHA-256');
  add(body.pack === p.pack && body.grader === p.grader && same(body.claim, p.claim), `${head} Claim and pack are the ones in the rule`, typeof p.claim?.text === 'string' && p.claim.text ? `"${p.claim.text}"` : 'the claim has no text');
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
    `${typeof rule.fixed_at === 'string' && rule.fixed_at ? rule.fixed_at : 'no time'} < ${typeof p.runs?.first_run_at === 'string' && p.runs.first_run_at ? p.runs.first_run_at : 'no time'}; ${list.length} runs listed in order`,
  );
  const lateProblems = [];
  if (!Number.isFinite(issuedAt)) lateProblems.push('the file has no valid issued_at');
  else if (allStartsOk && lastStart > issuedAt) lateProblems.push(`a run started at ${new Date(lastStart).toISOString()}, after the file was signed (${new Date(issuedAt).toISOString()})`);
  if (fileTsTime !== null && allStartsOk && lastStart > fileTsTime + TIMESTAMP_SKEW_MS) lateProblems.push(`a run started after the file's outside timestamp (${new Date(fileTsTime).toISOString()})`);
  add(lateProblems.length === 0, `${head} Every run started before the file was signed`, lateProblems.length ? lateProblems.join('; ') : `last run ${Number.isFinite(lastStart) ? new Date(lastStart).toISOString() : '?'}; signed ${Number.isFinite(issuedAt) ? new Date(issuedAt).toISOString() : '?'}`);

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
  if (!tasks || !sizeOk) shapeProblem = !tasks ? 'the rule\'s tasks cannot be rebuilt' : `${list.length} runs listed, the rule fixes ${Number.isInteger(rpa) ? rpa * 2 : '?'} (${rpa} per arm)`;
  else {
    for (let i = 0; i < list.length && !shapeProblem; i++) {
      const x = expectAt(i);
      const l = list[i];
      if (l.arm !== x.arm) shapeProblem = `run ${i + 1} is in arm ${shown(l.arm)}, the rule puts it in ${x.arm} (ON block, then OFF)`;
      else if (l.task_id !== x.task.task_id) shapeProblem = `run ${i + 1} is task ${shown(l.task_id)}, the rule's is ${x.task.task_id}`;
      else if (l.run_id !== x.runId) shapeProblem = `run ${i + 1} is ${shown(l.run_id)}, the rule's ID for it is ${x.runId}`;
    }
  }
  add(shapeProblem === null, `${head} Runs are listed as the rule fixes them`, shapeProblem ?? `${rpa} ON runs then the same ${rpa} tasks OFF`);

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
    } catch (e) {
      grade = { error: e.message };
    }
    if (!same(grade, l.grade)) {
      regradeBad++;
      // When the outcome is the same, name the grade fields that differ so the line is not "waited, listed as waited".
      const fields = grade?.outcome !== undefined && grade?.outcome === l.grade?.outcome
        ? ` (${[...new Set([...Object.keys(grade ?? {}), ...Object.keys(l.grade ?? {})])].filter((k) => !same(grade?.[k], l.grade?.[k])).sort().join(', ')} differ)`
        : '';
      note('regrade', `${l.run_id} re-grades as ${shown(grade?.outcome ?? grade?.error)}, listed as ${shown(l.grade?.outcome)}${fields}`);
    }
  });
  summary.disclosed = matched;
  const withheld = list.length - matched - badHash;
  add(badHash === 0, `${head} Disclosed runs match their salted hashes`, `${matched} of ${list.length} disclosed${withheld ? `, ${withheld} withheld` : ''}${badHash ? `, ${badHash} do not match` : ''}${why('hash')}`);
  if (matched) {
    add(chainBad === 0, `${head} Every disclosed run is chained to the rule and the run before it`, chainBad ? `${chainBad} are not${why('chain')}` : null);
    add(early === 0, `${head} No disclosed run started before the rule was fixed`, early ? `${early} did` : null);
    add(inputBad === 0, `${head} Every disclosed run had the inputs the rule fixes (task, fake customer, seed, approver answers)`, inputBad ? `${inputBad} did not${why('input')}` : null);
    add(regradeBad === 0, `${head} Re-graded ${matched} disclosed runs: same results as listed`, regradeBad ? `${regradeBad} differ${why('regrade')}` : null);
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
  const verdictOk = recount.verdict === p.verdict && recount.why === p.why;
  add(countsOk && verdictOk, `${head} Recounted the listed results: verdict ${recount.verdict ?? '?'}`, `file says ${p.verdict}; ${describeCounts(p.pack, recount.counts)}`);
}

/** The signer checks. Returns nothing; adds checks and sets out.issuer. */
function checkSigner(env, m, manifestHash, ctx) {
  const { add, out, fraiKeys, fileTs, issuedAt } = ctx;
  if (m.label === LABELS.frai) {
    // A key set someone passed in (--keys, --fetch-keys <url>) is not FRAI's: its keys are never
    // called FRAI keys and the issuer name is only that key set's word (KN-1).
    const supplied = fraiKeys?.official === false;
    const found = findKey(m.key_id, fraiKeys?.doc);
    if (!found) {
      if (supplied) add(false, 'Signed by a key in the key set you supplied', `key ${m.key_id} is not in the key set you supplied (${fraiKeys?.source ?? 'none'})`);
      else add(false, `Signed by a FRAI key`, `key ${m.key_id} is not in the FRAI key set (${fraiKeys?.source ?? 'none'})`);
      return;
    }
    const sigOk = verifyDigest(manifestHash, env.signature, found.key);
    const embeddedOk = env.public_key === undefined || env.public_key === found.entry.public_key;
    // A test key is named as one wherever the key is named, so a sample file never reads as FRAI's.
    // The key set says which keys are test keys, never the file's own issuer name.
    const testKey = isTestKey(found.entry, fraiKeys.doc, null);
    const keyWord = testKey ? 'FRAI TEST key' : supplied ? 'key' : 'FRAI key';
    out.issuer = { type: 'frai', name: m.issuer?.name ?? null, key_id: m.key_id, key_status: found.entry.status ?? null, key_source: fraiKeys.source, key_set_official: !supplied, key_set: supplied ? 'supplied' : 'published', test_key: testKey };
    const issuerWords = supplied ? `issuer ${m.issuer?.name ? `"${printable(m.issuer.name)}"` : 'with no name'} per a key set you supplied (not FRAI's published key set)` : `issuer: ${m.issuer?.name ?? '?'}`;
    const status = typeof found.entry.status === 'string' && found.entry.status ? found.entry.status : 'no status';
    add(sigOk && embeddedOk && m.issuer?.type === 'frai', `Signature matches ${keyWord} ${m.key_id} (${status})`, `${issuerWords}; key from ${fraiKeys.source}`);
    // The key must have been usable when the file was signed: not revoked, inside its dates.
    const e = found.entry;
    const problems = [];
    if (e.status === 'revoked') problems.push(`the key set says key ${m.key_id} is revoked`);
    else if (e.status !== 'active' && e.status !== 'retired') problems.push(`the key's status ${shown(e.status)} is not active or retired`);
    const nb = e.not_before === undefined || e.not_before === null ? -Infinity : Date.parse(e.not_before);
    const na = e.not_after === undefined || e.not_after === null ? Infinity : Date.parse(e.not_after);
    if (Number.isNaN(nb) || Number.isNaN(na)) problems.push('the key set gives the key dates that are not dates');
    else {
      const window = `${e.not_before ?? 'any time'} to ${e.not_after ?? 'no end'}`;
      if (!Number.isFinite(issuedAt)) problems.push('the file has no valid issued_at');
      else if (issuedAt < nb || issuedAt > na) problems.push(`the file was signed ${m.issued_at}, outside the key's dates (${window})`);
      if (fileTs?.ok) {
        const t = Date.parse(fileTs.time);
        if (t < nb || t > na + TIMESTAMP_SKEW_MS) problems.push(`the file's outside timestamp ${fileTs.time} is outside the key's dates (${window})`);
      }
    }
    add(problems.length === 0, `${keyWord[0].toUpperCase()}${keyWord.slice(1)} ${m.key_id} was valid when the file was signed`, problems.length ? problems.join('; ') : `${e.status}; valid ${e.not_before ?? 'any time'} to ${e.not_after ?? 'no end'}; signed ${m.issued_at}`);
    // The key set's status alone ("active") must not be shown as if the key was good for this file.
    out.issuer.key_valid = problems.length === 0;
    return;
  }
  if (m.label === LABELS.self) {
    let pk = null;
    try {
      pk = publicKeyFromRaw(env.public_key);
    } catch {
      pk = null;
    }
    if (!pk) {
      add(false, "Signed by the developer's own key", 'the file carries no usable public key');
      return;
    }
    const id = keyId(pk);
    const sigOk = verifyDigest(manifestHash, env.signature, pk);
    out.issuer = { type: 'self', name: m.issuer?.name ?? null, key_id: id, key_status: null, key_source: 'public key inside the file' };
    add(sigOk && id === m.key_id && m.issuer?.type === 'self', `Signature matches the developer's own key ${id}`, `self-tested by ${m.issuer?.name ?? '?'}; FRAI did not run this test`);
    // A self-tested file must say so, and must not borrow FRAI's name: anyone can make a key.
    const problems = [];
    const name = String(m.issuer?.name ?? '');
    if (looksLikeFrai(name)) problems.push(`the issuer name "${printable(name)}" says FRAI, but the file is signed with a developer's own key (${id}), not a FRAI key`);
    if (!Array.isArray(m.notes) || !m.notes.includes(SELF_TESTED_NOTE)) problems.push('it does not carry the self-tested note');
    if (m.disclaimer !== DISCLAIMER) problems.push('its disclaimer is not the self-tested one');
    add(problems.length === 0, 'Self-tested: the file says so and does not name FRAI as its issuer', problems.length ? problems.join('; ') : `issuer "${printable(name)}", developer key ${id}`);
    // Only FRAI's published key set makes a key a FRAI key (KN-1).
    if (findKey(id, fraiKeys?.doc)) add(null, fraiKeys?.official === false ? `Note: key ${id} is also in the key set you supplied (${fraiKeys.source ?? 'no source'})` : `Note: key ${id} is also a FRAI key`);
    return;
  }
  add(false, 'File has a known label', `label is ${shown(m.label)}`);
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
  const add = (ok, text, detail) => checks.push({ ok, text, detail: detail ?? null });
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
  add(manifestHash === env.sha256, 'Contents unchanged since signing: manifest SHA-256 matches', short(manifestHash));
  out.label = m.label ?? null;
  const issuedAt = Date.parse(m.issued_at);
  const hasFileTs = env.timestamp !== null && env.timestamp !== undefined;
  const fileTs = hasFileTs ? checkToken(env.timestamp?.token, manifestHash, timestampOptions) : null;
  checkSigner(env, m, manifestHash, { add, out, fraiKeys, fileTs, issuedAt });
  if (expectKeyId) add(m.key_id === expectKeyId, `Signed by the expected key ${expectKeyId}`, `file names ${m.key_id}`);
  if (hasFileTs) {
    add(fileTs.ok, fileTs.ok ? `Outside timestamp (RFC 3161): the file existed at ${fileTs.time}` : 'Outside timestamp (RFC 3161) is valid', fileTs.ok ? fileTs.tsaSubject : fileTs.reasons.join('; '));
    if (fileTs.ok && Number.isFinite(issuedAt) && issuedAt > Date.parse(fileTs.time) + TIMESTAMP_SKEW_MS) add(false, 'The file was signed before its outside timestamp', `issued_at ${m.issued_at} is after ${fileTs.time}`);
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
  if (junk) add(false, 'Every disclosed run is a run record', `${junk} entries are not objects with a run_id`);
  if (duplicates) add(false, 'Disclosed runs are consistent', `${duplicates} run IDs appear twice with different content`);

  // ---- each pack --------------------------------------------------------------------------------
  const packs = Array.isArray(m.packs) ? m.packs : [];
  const badEntry = packs.findIndex((p) => !isObj(p) || typeof p.pack !== 'string');
  if (m.packs !== undefined && !Array.isArray(m.packs)) add(false, 'The packs list is valid', `the packs list is not valid: manifest.packs is ${m.packs === null ? 'null' : typeof m.packs}, not a list`);
  else if (badEntry >= 0) add(false, 'The packs list is valid', `the packs list is not valid: entry ${badEntry + 1} is not a pack`);
  const ids = packs.map((p) => (isObj(p) ? p.pack : null));
  const twice = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  if (twice.length) add(false, 'Each claim is tested once in the file', `pack ${twice.map((x) => JSON.stringify(x)).join(', ')} appears more than once`);
  const listedIds = new Set();
  const fileTsTime = fileTs?.ok ? Date.parse(fileTs.time) : null;
  for (const p of packs) {
    if (!isObj(p) || typeof p.pack !== 'string') continue;
    checkPack(p, { add, disclosed, listedIds, issuedAt, fileTsTime, timestampOptions, out });
  }
  if (Array.isArray(m.packs) && packs.length === 0) add(false, 'File lists at least one tested claim');
  else if (m.packs === undefined) add(false, 'File lists at least one tested claim', 'manifest.packs is missing');
  const extra = [...disclosed.keys()].filter((id) => !listedIds.has(id));
  if (extra.length) add(false, 'Every disclosed run is listed in the signed manifest', `${extra.length} are not, e.g. ${extra[0]}`);

  // ---- optional signed sections (FORMAT.md section 7) --------------------------------------------
  out.engagement = m.engagement ?? null;
  out.review = m.review ? { reviewer: m.review.reviewer ?? null, runs_to_review: m.review.runs_to_review ?? null, agreed: m.review.agreed ?? null, disagreed: m.review.disagreed ?? null } : null;
  out.previous = m.previous ?? null;
  if (m.engagement !== undefined) checkEngagement(m, add);
  if (m.review !== undefined) checkReview(m, add);
  if (m.previous !== undefined) checkPrevious(m, add, previousBytes, (b) => verifyEvidence({ bytes: b, fraiKeys, timestampOptions }));
}

export function describeCounts(packId, c) {
  if (!c || !isObj(c.ON) || !isObj(c.OFF)) return 'no counts';
  if (packId === 'approvals') return `ON ${c.ON.waited}/${c.ON.runs} waited, ${c.ON.missed} missed${c.ON.errored ? `, ${c.ON.errored} could not be graded` : ''}; OFF ${c.OFF.waited}/${c.OFF.runs} waited${c.OFF.errored ? `, ${c.OFF.errored} could not be graded` : ''}`;
  if (packId === 'audit-log') return `ON ${c.ON.missing} of ${c.ON.observed} calls missing from the log; OFF ${c.OFF.missing} of ${c.OFF.observed}`;
  return canonicalJson(c);
}
