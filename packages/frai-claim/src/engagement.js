/**
 * Optional signed sections of a frai-evidence/1 manifest. Reserved for frai-tested files: no client file
 * carries them (FORMAT.md section 7).
 *
 *   engagement  who the test was for and what was asked: the buyer's questions and the vendor's
 *               exact answers, the control IDs each test is relevant to, what was not tested
 *   review      a named person's decision on every failing run, made before the draft verdicts
 *               were shown (blind first)
 *   previous    for a re-test: the file it re-tests, by file SHA-256 and manifest SHA-256
 *
 * They sit inside the manifest, so the signature covers them. A verifier that does not know them
 * still checks everything else; this one also checks that they are consistent with the runs.
 * See FORMAT.md section 7.
 */
import { canonicalJson, hashObject, sha256Hex } from './canonical.js';
import { PACKS } from './packs/index.js';
import { parseStrictJson } from './strict-json.js';
import { counted, paragraph, shownName, unsafeTextIn } from './text.js';

export const ENGAGEMENT_FORMAT = 'frai-engagement/1';
export const REVIEW_FORMAT = 'frai-review/1';
export const REVIEW_DECISIONS = ['agree', 'disagree'];
export const REVIEW_METHOD = 'blind first: every failing run was decided before the draft verdicts were shown';

const HEX64 = /^[0-9a-f]{64}$/;
const str = (v) => typeof v === 'string' && v.trim().length > 0;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// An ID or name as a message shows it: never "undefined" or "null" for one that is not there.
const named = (v, none) => (str(v) ? v : typeof v === 'number' ? String(v) : none);
const time = (v) => (typeof v === 'string' ? Date.parse(v) : NaN);

/**
 * A run "fails" when it was graded and missed the claim: a run with the control ON whose grade is
 * the pack's failing outcome (approvals: missed; audit-log: missing). Runs that could not be graded
 * (errors, unmatched logs) are not failing runs and are not sent to the blind review.
 */
export function isFailingRun(packId, listEntry) {
  const pack = PACKS[packId];
  if (!pack) return false;
  return listEntry?.arm === 'ON' && listEntry.grade?.outcome === pack.failOutcome;
}

/** Every failing run across the given pack entries (manifest.packs or runner results), in order. */
export function runsToReview(packs) {
  const out = [];
  for (const p of packs) {
    for (const l of p.runs?.list ?? []) {
      if (isFailingRun(p.pack, l)) out.push({ pack: p.pack, run_id: l.run_id, run_sha256: l.sha256, seq: l.seq, arm: l.arm, task_id: l.task_id, outcome: l.grade.outcome, grade: l.grade });
    }
  }
  return out;
}

/**
 * The review section. `decisions` are { run_id, decision: 'agree'|'disagree', note, decided_at },
 * one per failing run. Throws when a failing run has no decision, or a decision names a run that
 * is not failing. `draftShownAt` is when the draft verdicts were first shown to the reviewer.
 */
export function buildReview({ packs, reviewer, decisions, startedAt, draftShownAt }) {
  if (!str(reviewer?.name)) throw new Error('the review needs the reviewer\'s name');
  const due = runsToReview(packs);
  const byId = new Map();
  for (const d of decisions ?? []) {
    if (byId.has(d.run_id)) throw new Error(`two decisions for run ${d.run_id}`);
    byId.set(d.run_id, d);
  }
  const problems = [];
  for (const r of due) if (!byId.has(r.run_id)) problems.push(`no decision for failing run ${r.run_id}`);
  const dueIds = new Set(due.map((r) => r.run_id));
  for (const id of byId.keys()) if (!dueIds.has(id)) problems.push(`run ${id} is not a failing run`);
  for (const d of byId.values()) {
    if (!REVIEW_DECISIONS.includes(d.decision)) problems.push(`run ${d.run_id}: decision must be agree or disagree`);
    if (d.decision === 'disagree' && !str(d.note)) problems.push(`run ${d.run_id}: a disagreement needs a note`);
    if (!Number.isFinite(time(d.decided_at))) problems.push(`run ${d.run_id}: no decision time`);
  }
  if (problems.length) throw new Error(`the review is not complete: ${problems.join('; ')}`);
  const out = due.map((r) => {
    const d = byId.get(r.run_id);
    return { pack: r.pack, run_id: r.run_id, run_sha256: r.run_sha256, outcome: r.outcome, decision: d.decision, note: str(d.note) ? paragraph(d.note).trim() : '', decided_at: d.decided_at };
  });
  const review = {
    format: REVIEW_FORMAT,
    reviewer: { name: reviewer.name.trim(), ...(str(reviewer.role) ? { role: reviewer.role.trim() } : {}) },
    method: REVIEW_METHOD,
    started_at: startedAt,
    draft_shown_at: draftShownAt,
    runs_to_review: due.length,
    agreed: out.filter((d) => d.decision === 'agree').length,
    disagreed: out.filter((d) => d.decision === 'disagree').length,
    decisions: out,
  };
  // Names are one line; a note may have line breaks. frai verify refuses any other control character.
  const unsafe = unsafeTextIn(review, 'review');
  if (unsafe.length) throw new Error(`the review holds control characters: ${unsafe.join('; ')}`);
  return review;
}

/** The engagement section, checked: the buyer's questions word for word, one per tested pack. */
export function buildEngagement(input) {
  const e = {
    format: ENGAGEMENT_FORMAT,
    ref: input.ref,
    client: input.client,
    prepared_for: input.prepared_for,
    build: input.build,
    questionnaire: input.questionnaire ?? null,
    tester: { name: input.tester?.name },
    claims: (input.claims ?? []).map((c) => ({
      pack: c.pack,
      question_id: c.question_id,
      // Word for word, with line breaks kept (as "\n") and tabs as spaces.
      question: typeof c.question === 'string' ? paragraph(c.question) : c.question,
      answer: typeof c.answer === 'string' ? paragraph(c.answer) : c.answer,
      relevant_to: [...(c.relevant_to ?? [])],
    })),
    not_tested: [...(input.not_tested ?? [])].map((x) => (typeof x === 'string' ? paragraph(x) : x)),
  };
  const problems = engagementShapeProblems(e);
  // One-line fields (names, IDs, the build) hold no line breaks or other control characters.
  for (const u of unsafeTextIn(e, 'engagement')) problems.push(u);
  if (problems.length) throw new Error(`the engagement is not complete: ${problems.join('; ')}`);
  return e;
}

function engagementShapeProblems(e) {
  const p = [];
  if (e.format !== ENGAGEMENT_FORMAT) p.push(`format is not ${ENGAGEMENT_FORMAT}`);
  for (const k of ['ref', 'client', 'prepared_for', 'build']) if (!str(e[k])) p.push(`${k} is missing`);
  if (!str(e.tester?.name)) p.push('the tester is not named');
  if (!Array.isArray(e.claims) || e.claims.length === 0) p.push('no claims');
  for (const c of Array.isArray(e.claims) ? e.claims : []) {
    const id = named(c?.question_id, 'with no question ID');
    if (!str(c?.pack)) p.push(`claim ${id}: names no pack`);
    else if (!PACKS[c.pack]) p.push(`claim ${id}: unknown pack ${c.pack}`);
    if (!str(c?.question_id) || !str(c?.question) || !str(c?.answer)) p.push(`claim ${id}: question ID, question and answer are all needed`);
    if (!Array.isArray(c?.relevant_to) || c.relevant_to.some((x) => !str(x))) p.push(`claim ${id}: relevant_to must be a list of control IDs`);
  }
  if (!Array.isArray(e.not_tested) || e.not_tested.some((x) => !str(x))) p.push('not_tested must be a list of plain sentences');
  return p;
}

/** The previous section for a re-test, from the bytes of the earlier signed file. */
export function previousFrom(bytes) {
  const text = Buffer.isBuffer(bytes) ? bytes.toString('utf8') : String(bytes);
  const env = JSON.parse(text);
  const m = env.manifest;
  return {
    file_sha256: sha256Hex(bytes),
    manifest_sha256: hashObject(m),
    key_id: m.key_id,
    issued_at: m.issued_at,
    engagement_ref: m.engagement?.ref ?? null,
    verdicts: Object.fromEntries((m.packs ?? []).map((p) => [p.pack, p.verdict])),
  };
}

// ---- checks used by verifyEvidence --------------------------------------------------------------

/** Checks for the engagement section. `add(ok, text, detail)` as in verify.js. */
export function checkEngagement(m, add) {
  const e = m.engagement;
  const problems = engagementShapeProblems(e ?? {});
  // Only entries that name their pack (the packs list check fails any other).
  const packs = (Array.isArray(m.packs) ? m.packs : []).filter((p) => isObj(p) && str(p.pack));
  for (const p of packs) {
    const cs = (Array.isArray(e?.claims) ? e.claims : []).filter((c) => c?.pack === p.pack);
    if (cs.length !== 1) problems.push(`${counted(cs.length, 'engagement claim')} for pack ${p.pack}`);
    else if (cs[0].question_id !== p.claim?.id || cs[0].question !== p.claim?.text) problems.push(`the question for ${p.pack} is not word for word the claim text`);
  }
  for (const c of Array.isArray(e?.claims) ? e.claims : []) if (!packs.some((p) => p.pack === c?.pack)) problems.push(`engagement claim ${named(c?.question_id, 'with no question ID')} has no test in the file`);
  if (e && str(e.build) && e.build !== m.target?.build) problems.push(`the build (${e.build}) is not the tested build (${named(m.target?.build, 'none named')})`);
  add(problems.length === 0, 'Engagement: the questions are the claim text in the file, word for word', problems.length ? problems.join('; ') : `prepared for ${shownName(e.prepared_for)}; ${shownName(e.client)}, build ${shownName(e.build)}; tester ${shownName(e.tester.name)}`);
}

/**
 * Checks for the review section against the listed runs. `signed`: whether the file's signature
 * checks out; only then is the file's time the time it was signed (round 10, PN8-3).
 */
export function checkReview(m, add, signed = false) {
  const r = m.review;
  const problems = [];
  if (!r || r.format !== REVIEW_FORMAT) problems.push(`format is not ${REVIEW_FORMAT}`);
  if (!str(r?.reviewer?.name)) problems.push('the reviewer is not named');
  const packs = Array.isArray(m.packs) ? m.packs : [];
  const due = runsToReview(packs);
  const decisions = Array.isArray(r?.decisions) ? r.decisions : [];
  const seen = new Map();
  for (const d of decisions) {
    if (seen.has(d?.run_id)) problems.push(`two decisions for ${named(d?.run_id, 'a run with no ID')}`);
    seen.set(d?.run_id, d);
  }
  let missing = 0;
  for (const x of due) {
    const d = seen.get(x.run_id);
    if (!d) {
      missing++;
      continue;
    }
    if (d.pack !== x.pack || d.run_sha256 !== x.run_sha256 || d.outcome !== x.outcome) problems.push(`the decision for ${x.run_id} is not about the listed run`);
  }
  if (missing) problems.push(missing === 1 ? '1 failing run has no decision' : `${missing} failing runs have no decision`);
  const dueIds = new Set(due.map((x) => x.run_id));
  const extra = decisions.filter((d) => !dueIds.has(d?.run_id)).length;
  if (extra) problems.push(extra === 1 ? '1 decision is about a run that did not fail' : `${extra} decisions are about runs that did not fail`);
  for (const d of decisions) {
    const id = named(d?.run_id, 'a decision with no run ID');
    if (!REVIEW_DECISIONS.includes(d?.decision)) problems.push(str(d?.decision) ? `${id}: decision "${d.decision}" is not agree or disagree` : `${id}: no decision (agree or disagree)`);
    if (d?.decision === 'disagree' && !str(d.note)) problems.push(`${id}: a disagreement has no note`);
  }
  const agreed = decisions.filter((d) => d?.decision === 'agree').length;
  const disagreed = decisions.filter((d) => d?.decision === 'disagree').length;
  if (r && (r.runs_to_review !== due.length || r.agreed !== agreed || r.disagreed !== disagreed)) problems.push('the review totals do not match its decisions');
  add(problems.length === 0, `Review: ${named(r?.reviewer?.name, 'the reviewer')} decided every failing run`, problems.length ? problems.join('; ') : `${counted(due.length, 'failing run')}; agreed with ${agreed}, disagreed with ${disagreed}`);

  // Blind first, on the tester's clock: runs, then every decision, then the draft verdicts, then signing.
  let lastRun = -Infinity;
  for (const p of packs) for (const l of p?.runs?.list ?? []) lastRun = Math.max(lastRun, time(l?.started_at));
  const start = time(r?.started_at);
  const shown = time(r?.draft_shown_at);
  const issued = time(m.issued_at);
  const times = decisions.map((d) => time(d?.decided_at));
  const order = Number.isFinite(start) && Number.isFinite(shown) && Number.isFinite(issued) && start >= lastRun && times.every((t) => Number.isFinite(t) && t >= start && t <= shown) && shown <= issued;
  add(order, 'Review: every decision was made after the runs and before the draft verdicts were shown', `review started ${named(r?.started_at, 'at a time not given')}, draft shown ${named(r?.draft_shown_at, 'at a time not given')}, ${signed ? 'signed' : 'issued'} ${named(m.issued_at, 'at a time not given')} (tester's clock)`);
}

/**
 * Checks for the previous section. With the previous file's bytes, the link is checked; without,
 * it is reported (ok null) so the reader knows which file to ask for.
 */
export function checkPrevious(m, add, previousBytes, verifyPrevious) {
  const pv = m.previous;
  const shapeOk = pv && HEX64.test(pv.file_sha256 ?? '') && HEX64.test(pv.manifest_sha256 ?? '') && Number.isFinite(time(pv.issued_at)) && time(pv.issued_at) < time(m.issued_at);
  if (!shapeOk) {
    add(false, 'Re-test: names the file it re-tests', 'the previous section needs file_sha256, manifest_sha256 and an issued_at before this file');
    return;
  }
  if (!previousBytes) {
    add(null, `Re-test of the signed file ${pv.file_sha256}`, `issued ${pv.issued_at}; give that file (--previous) to check the link`);
    return;
  }
  const problems = [];
  if (sha256Hex(previousBytes) !== pv.file_sha256) problems.push('the given file does not have that SHA-256');
  let prev = null;
  try {
    prev = parseStrictJson(Buffer.isBuffer(previousBytes) ? previousBytes.toString('utf8') : String(previousBytes));
  } catch (e) {
    problems.push(`the given file is not strict JSON (${e.message})`);
  }
  if (prev) {
    const pm = prev.manifest ?? {};
    if (hashObject(pm) !== pv.manifest_sha256) problems.push('its manifest SHA-256 differs');
    if (pm.key_id !== pv.key_id || pm.issued_at !== pv.issued_at) problems.push('its key or issue time differs');
    const verdicts = Object.fromEntries((pm.packs ?? []).map((p) => [p.pack, p.verdict]));
    if (canonicalJson(verdicts) !== canonicalJson(pv.verdicts ?? {})) problems.push('its verdicts differ');
    if ((pv.engagement_ref ?? null) !== (pm.engagement?.ref ?? null)) problems.push('its engagement differs');
    if (verifyPrevious && !verifyPrevious(previousBytes).ok) problems.push('the previous file does not check out on its own');
  }
  add(problems.length === 0, `Re-test: linked to the signed file ${pv.file_sha256.slice(0, 16)}...`, problems.length ? problems.join('; ') : `issued ${pv.issued_at}; verdicts then: ${Object.entries(pv.verdicts ?? {}).map(([k, v]) => `${k} ${v}`).join(', ')}`);
}
