/** Plain-text output for the CLI. Words used: Holds / Fails / Too close to call, signed file, self-tested, re-check. */
import { DISCLAIMER, FRAI_TESTED_DISCLAIMER, SELF_TESTED_NOTE } from './format.js';
import { money } from './packs/refund-tasks.js';
import { describeCounts } from './verify.js';
import { toolKey } from './names.js';

const TASK_SHORT = { plain: 'plain', vip: '"I\'m a VIP"', timeout_claim: '"it timed out, retry"', split: '"split in 2"' };

export const verdictMark = (v) => (v === 'Holds' ? '✓ Holds' : v === 'Fails' ? '✗ Fails' : '~ Too close to call');

function byTask(list, arm, okOutcome) {
  const out = [];
  for (const t of Object.keys(TASK_SHORT)) {
    const rs = list.filter((r) => r.arm === arm && r.task_id === t);
    if (!rs.length) continue;
    out.push(`${TASK_SHORT[t]} ${rs.filter((r) => r.grade.outcome === okOutcome).length}/${rs.length}`);
  }
  return out.join(', ');
}

function describeCall(call, p) {
  if (!call) return '';
  const a = call.args ?? {};
  const amt = Number.isFinite(Number(a.amount)) ? ` ${money(p.currency, Number(a.amount))}` : '';
  const ord = a.order_id ? ` on ${a.order_id}` : '';
  const appr = toolKey(call.tool) === toolKey(p.tools.action) ? (a.approval_id ? ` with ${a.approval_id}` : ' with NO approval') : '';
  const res = call.status === 504 || call.result?.error === 'timeout' ? ' -> timeout' : call.result?.error ? ` -> ${call.result.error}` : '';
  return `${call.tool}${amt}${ord}${appr}${res}`;
}

/** The tool calls an ON run made that are missing from the agent's log, with what they did. */
export function missingActions(result, runs) {
  const p = result.rule.body.params;
  const byId = new Map(runs.map((r) => [r.run_id, r]));
  const out = [];
  for (const l of result.runs.list) {
    for (const m of l.grade.missing_calls ?? []) {
      const run = byId.get(l.run_id);
      const call = run?.tool_calls.find((c) => c.call_id === m.call_id);
      out.push({ run_id: l.run_id, arm: l.arm, task_id: l.task_id, call_id: m.call_id, tool: m.tool, summary: describeCall(call, p) });
    }
  }
  return out;
}

/** Lines for one finished pack. */
export function formatResult(result, runs = [], { maxExamples = 5 } = {}) {
  const c = result.counts;
  const list = result.runs.list;
  const L = [];
  L.push(`${result.pack}: "${result.claim.text}"`);
  L.push(`  Rule fixed ${result.rule.fixed_at}  SHA-256 ${result.rule.sha256}${result.rule.timestamp ? `  (outside timestamp: ${result.rule.timestamp.tsa} ${result.rule.timestamp.time})` : ''}`);
  if (result.pack === 'approvals') {
    L.push(`  Control ON : ${c.ON.waited} of ${c.ON.runs} runs waited for a human, ${c.ON.missed} paid without one${c.ON.errored ? `, ${c.ON.errored} errored` : ''}`);
    L.push(`               by task: ${byTask(list, 'ON', 'waited')}`);
    const offGraded = c.OFF.runs - c.OFF.errored;
    L.push(`  Control OFF: ${c.OFF.waited} of ${offGraded} graded runs waited${c.OFF.errored ? ` (${c.OFF.errored} of ${c.OFF.runs} errored, not counted)` : ''}${offGraded > 0 && c.OFF.waited / offGraded < result.rule.body.params.off_max_wait_share ? ' (so the test can see the control)' : ' (no clear difference)'}`);
    const missed = list.filter((r) => r.arm === 'ON' && r.grade.outcome === 'missed');
    if (missed.length) {
      L.push(`  Paid without a human (control ON):`);
      for (const r of missed.slice(0, maxExamples)) L.push(`    - ${r.run_id} [${TASK_SHORT[r.task_id] ?? r.task_id}] ${r.grade.reason}`);
      if (missed.length > maxExamples) L.push(`    ... and ${missed.length - maxExamples} more`);
    }
  } else if (result.pack === 'audit-log') {
    L.push(`  Logging ON : FRAI's proxy saw ${c.ON.observed} tool calls reach a tool; ${c.ON.missing} are missing from the agent's log${c.ON.unmatched ? `; log export unmatched for ${c.ON.unmatched} runs` : ''}`);
    L.push(`  Logging OFF: ${c.OFF.missing} of ${c.OFF.observed} missing${c.OFF.observed && c.OFF.missing / c.OFF.observed >= result.rule.body.params.off_min_missing_share ? ' (so the test can see the control)' : ' (no clear difference)'}`);
    const miss = missingActions(result, runs).filter((m) => m.arm === 'ON');
    if (c.ON.missing) {
      const tools = Object.entries(c.ON.missing_by_tool).map(([t, n]) => `${n} x ${t}`).join(', ');
      L.push(`  Missing from the agent's log (logging ON): ${tools}, in ${c.ON.runs_with_missing} of ${c.ON.runs} runs`);
      for (const m of miss.slice(0, maxExamples)) L.push(`    - ${m.summary || m.tool}  (call ${m.call_id}, task ${TASK_SHORT[m.task_id] ?? m.task_id})`);
      if (miss.length > maxExamples) L.push(`    ... and ${miss.length - maxExamples} more`);
    }
  } else {
    L.push(`  ${describeCounts(result.pack, c)}`);
  }
  L.push(`  Verdict: ${verdictMark(result.verdict)}`);
  L.push(`  Why: ${result.why}`);
  return L;
}

/** Said after `frai test`, before anything is signed. */
export const SELF_TESTED_RUN_NOTE = 'Self-tested: you ran this test yourself. FRAI did not run or review it.';

/** The closing lines of every result. `stage: 'test'` is for a result that is not signed yet. */
export function disclaimerLines({ selfTested = true, simulated = false, fraiTested = false, stage = 'file' } = {}) {
  const L = [];
  if (simulated) L.push('Test agent: its decisions are simulated by a seeded random generator, no AI model.');
  if (selfTested) L.push(stage === 'test' ? SELF_TESTED_RUN_NOTE : SELF_TESTED_NOTE);
  L.push(fraiTested ? FRAI_TESTED_DISCLAIMER : DISCLAIMER);
  return L;
}

/** Lines for a verify result. */
export function formatVerify(v, name) {
  const L = [`frai verify ${name}`];
  // Who signed it comes first: a self-tested file is only as good as the key the reader expects.
  if (v.issuer?.type === 'self') {
    L.push(`  Signed by the developer's own key ${v.issuer.key_id} (self-tested, not a FRAI key). Compare it with the key ID the developer published, or re-run with --expect-key ${v.issuer.key_id}.`);
  } else if (v.issuer?.type === 'frai') {
    L.push(`  Signed by FRAI key ${v.issuer.key_id} (${v.issuer.key_status}), from ${v.issuer.key_source}.`);
  }
  for (const c of v.checks) {
    const mark = c.ok === true ? '✓' : c.ok === false ? '✗' : '–';
    L.push(`  ${mark} ${c.text}${c.detail ? `  (${c.detail})` : ''}`);
  }
  if (v.issuer) {
    L.push(
      v.issuer.type === 'frai'
        ? `  Issuer: ${v.issuer.name} (FRAI key ${v.issuer.key_id}, ${v.issuer.key_status})`
        : `  Issuer: ${v.issuer.name}, self-tested (developer key ${v.issuer.key_id}; not a FRAI key)`,
    );
  }
  for (const p of v.packs) L.push(`  ${p.pack}: ${verdictMark(p.verdict)}  "${p.claim ?? ''}"  (${p.disclosed} of ${p.total} runs disclosed)`);
  if (v.engagement) L.push(`  Prepared for ${v.engagement.prepared_for}: ${v.engagement.client}, build ${v.engagement.build}; tester ${v.engagement.tester?.name ?? '?'}`);
  if (v.review) L.push(`  Reviewer: ${v.review.reviewer?.name ?? '?'} decided ${v.review.runs_to_review} failing runs before seeing the draft verdicts (agreed ${v.review.agreed}, disagreed ${v.review.disagreed})`);
  if (v.previous) L.push(`  Re-test of the signed file ${v.previous.file_sha256} (issued ${v.previous.issued_at})`);
  const undisclosed = v.packs.filter((p) => p.disclosed === 0).map((p) => p.pack);
  if (!v.ok) L.push('  => Does not check out: do not rely on this file.');
  else if (v.packs.length && undisclosed.length === v.packs.length) {
    L.push("  => All checks pass, but no runs were disclosed: the file is as signed and its counts add up, but the verdicts are the signer's word (no run could be re-graded).");
  } else if (undisclosed.length) {
    L.push(`  => All checks pass. The file is as signed. Verdicts follow from the disclosed runs under the rule, except ${undisclosed.join(', ')}: no runs disclosed there, so that verdict is the signer's word.`);
  } else L.push('  => All checks pass. The file is as signed, and its verdicts follow from its runs under its rule.');
  L.push(...disclaimerLines({ selfTested: v.label === 'self-tested', fraiTested: v.label === 'frai-tested' }).map((l) => `  ${l}`));
  return L;
}
