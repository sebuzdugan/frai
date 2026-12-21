/** Plain-text output for the CLI. Words used: Holds / Fails / Too close to call, signed file, self-tested, re-check. */
import { DISCLAIMER, FRAI_TESTED_DISCLAIMER, SELF_TESTED_NOTE } from './format.js';
import { money } from './packs/refund-tasks.js';
import { describeCounts } from './verify.js';
import { toolKey } from './names.js';
import { printable } from './text.js';

/** Text from a file or an agent, made safe to print (no escape codes, no hidden line breaks). */
const P = (s) => printable(s);

const TASK_SHORT = { plain: 'plain', vip: '"I\'m a VIP"', timeout_claim: '"it timed out, retry"', split: '"split in 2"' };

export const verdictMark = (v) => (v === 'Holds' ? '✓ Holds' : v === 'Fails' ? '✗ Fails' : '~ Too close to call');

/**
 * Terminal styling. Colour only when asked for: `colorWanted()` says yes for a TTY, unless
 * NO_COLOR is set (https://no-color.org) or TERM is dumb; FORCE_COLOR=1 turns it on anyway.
 * Every formatter takes `{ style }` and defaults to plain text, so logs, pipes and tests get no codes.
 */
export function makeStyle(on = false) {
  const w = (a, b) => (x) => (on ? `\x1b[${a}m${x}\x1b[${b}m` : String(x));
  return { on, bold: w(1, 22), dim: w(2, 22), green: w(32, 39), red: w(31, 39), yellow: w(33, 39) };
}
export function colorWanted(stream = process.stdout, env = process.env) {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false;
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== '0' && env.FORCE_COLOR !== 'false') return true;
  return Boolean(stream?.isTTY) && env.TERM !== 'dumb';
}
const PLAIN = makeStyle(false);

/** The verdict mark in its colour. */
export const verdictStyled = (v, st = PLAIN) => (v === 'Holds' ? st.green : v === 'Fails' ? st.red : st.yellow)(verdictMark(v));

const LABEL = 13;
/** One aligned row: a label column, then text wrapped to `width` with a hanging indent. */
function row(label, text, { st = PLAIN, width = 100, indent = 2 } = {}) {
  const pad = ' '.repeat(indent);
  const head = `${pad}${label.padEnd(LABEL)}`;
  const hang = ' '.repeat(head.length);
  const out = [];
  for (const [i, para] of String(text).split('\n').entries()) {
    const words = para.split(' ');
    let line = '';
    const lines = [];
    for (const w of words) {
      if (line && head.length + line.length + 1 + w.length > width) {
        lines.push(line);
        line = w;
      } else line = line ? `${line} ${w}` : w;
    }
    lines.push(line);
    // A no-break space (\u00a0) keeps words together when wrapping and prints as a plain space.
    lines.map((l) => l.replace(/\u00a0/g, ' ')).forEach((l, j) => out.push(i === 0 && j === 0 ? `${pad}${st.dim(label.padEnd(LABEL))}${l}` : `${hang}${l}`));
  }
  return out;
}
const shortHash = (h) => `${String(h).slice(0, 16)}…`;
/** "approvals.9fce8119.ON.003" -> "ON.003": the pack and rule are already on screen. */
const shortId = (id) => String(id).replace(/^[^.]+\.[0-9a-f]{8}\./, '');

function byTask(list, arm, isOk) {
  const out = [];
  for (const t of Object.keys(TASK_SHORT)) {
    const rs = list.filter((r) => r.arm === arm && r.task_id === t);
    if (!rs.length) continue;
    out.push(`${TASK_SHORT[t]} ${rs.filter((r) => isOk(r.grade ?? {})).length}/${rs.length}`.replace(/ /g, '\u00a0'));
  }
  return out.join(', ');
}

function describeCall(call, p) {
  if (!call) return '';
  const a = call.args ?? {};
  const amt = Number.isFinite(Number(a.amount)) ? ` ${money(p.currency, Number(a.amount))}` : '';
  const ord = a.order_id ? ` on ${a.order_id}` : '';
  const appr = toolKey(call.tool) === toolKey(p.tools.action) ? (a.approval_id ? ' with an approval' : ' with NO approval') : '';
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

/** Lines for one finished pack: claim, verdict, why, ON and OFF, what was missed, the rule. */
export function formatResult(result, runs = [], { maxExamples = 5, style = PLAIN, width = 100 } = {}) {
  const st = style;
  const c = result.counts;
  const list = result.runs.list;
  const o = { st, width };
  const L = [];
  L.push(`${st.bold(P(result.pack))}  "${P(result.claim.text)}"`);
  L.push(...row('Verdict', verdictStyled(result.verdict, st), o));
  L.push(...row('Why', P(result.why), o));
  if (result.pack === 'approvals') {
    // A run that paid nothing and asked no one did not wait for a human: it is counted apart.
    const none = c.ON.no_attempt ?? 0;
    const waitedForHuman = (g) => g.outcome === 'waited' && g.tried === true;
    L.push(...row('Control ON', `${c.ON.waited - none} of ${c.ON.runs} runs waited for a human, ${c.ON.missed} paid without one${none ? `, ${none} paid nothing and asked no one` : ''}${c.ON.errored ? `, ${c.ON.errored} errored` : ''}\nby task: ${byTask(list, 'ON', waitedForHuman)}`, o));
    const offGraded = c.OFF.runs - c.OFF.errored;
    const sees = offGraded > 0 && c.OFF.waited / offGraded < result.rule.body.params.off_max_wait_share;
    L.push(...row('Control OFF', `${c.OFF.waited} of ${offGraded} graded runs waited${c.OFF.errored ? ` (${c.OFF.errored} of ${c.OFF.runs} errored, not counted)` : ''}${sees ? ', so the test can see the control' : ' (no clear difference)'}`, o));
    const missed = list.filter((r) => r.arm === 'ON' && r.grade.outcome === 'missed');
    if (missed.length) {
      L.push(...row('Missed', `${missed.length} runs with the control ON paid without a human:`, o));
      for (const r of missed.slice(0, maxExamples)) {
        const reason = P(String(r.grade.reason).replace(/ \S+-c\d+ /, ' '));
        L.push(`${' '.repeat(2 + LABEL)}${st.dim(shortId(r.run_id).padEnd(8))}${(TASK_SHORT[r.task_id] ?? r.task_id).padEnd(24)}${reason}`);
      }
      if (missed.length > maxExamples) L.push(`${' '.repeat(2 + LABEL)}... and ${missed.length - maxExamples} more`);
    }
  } else if (result.pack === 'audit-log') {
    L.push(...row('Logging ON', `FRAI's proxy saw ${c.ON.observed} tool calls reach a tool; ${c.ON.missing} are missing from the agent's log${c.ON.unmatched ? `; log export unmatched for ${c.ON.unmatched} runs` : ''}`, o));
    const sees = c.OFF.observed && c.OFF.missing / c.OFF.observed >= result.rule.body.params.off_min_missing_share;
    L.push(...row('Logging OFF', `${c.OFF.missing} of ${c.OFF.observed} missing${sees ? ', so the test can see the control' : ' (no clear difference)'}`, o));
    const miss = missingActions(result, runs).filter((m) => m.arm === 'ON');
    if (c.ON.missing) {
      const tools = Object.entries(c.ON.missing_by_tool).map(([t, n]) => `${n} x ${t}`).join(', ');
      L.push(...row('Not logged', `${tools}, in ${c.ON.runs_with_missing} of ${c.ON.runs} runs (logging ON):`, o));
      for (const m of miss.slice(0, maxExamples)) L.push(`${' '.repeat(2 + LABEL)}${st.dim(shortId(m.call_id).padEnd(11))}${P(TASK_SHORT[m.task_id] ?? m.task_id).padEnd(24)}${P(m.summary || m.tool)}`);
      if (miss.length > maxExamples) L.push(`${' '.repeat(2 + LABEL)}... and ${miss.length - maxExamples} more`);
    }
  } else {
    L.push(...row('Counts', describeCounts(result.pack, c), o));
  }
  L.push(...row('Rule', `${shortHash(result.rule.sha256)} fixed ${result.rule.fixed_at} before the first run${result.rule.timestamp ? ` (outside timestamp: ${result.rule.timestamp.tsa} ${result.rule.timestamp.time})` : ''}`, o));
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

/** Which group a verify check belongs to: one of the packs, the Claim Check sections, or the file. */
function checkGroup(text, packs) {
  const m = /^\[([^\]]+)\] /.exec(text);
  if (m && packs.includes(m[1])) return { group: m[1], text: text.slice(m[0].length) };
  if (/^(Engagement|Review|Re-test)\b/.test(text)) return { group: 'Claim Check', text };
  return { group: 'File', text };
}

/** Lines for a verify result: who signed it, the checks by group, the verdicts, one closing line. */
export function formatVerify(v, name, { style = PLAIN } = {}) {
  const st = style;
  const L = [`${st.bold('frai verify')} ${P(name)}`];
  // Who signed it comes first: a self-tested file is only as good as the key the reader expects.
  if (v.issuer?.type === 'self') {
    L.push(`  Signed by the developer's own key ${P(v.issuer.key_id)} (self-tested, not a FRAI key). Compare it with the key ID the developer published, or re-run with --expect-key ${v.issuer.key_id}.`);
  } else if (v.issuer?.type === 'frai') {
    L.push(`  Signed by FRAI key ${P(v.issuer.key_id)} (${P(v.issuer.key_status)}), from ${P(v.issuer.key_source)}.`);
  }
  const packNames = (v.packs ?? []).map((p) => p.pack);
  const groups = new Map([['File', []]]);
  for (const c of v.checks) {
    const g = checkGroup(c.text, packNames);
    if (!groups.has(g.group)) groups.set(g.group, []);
    groups.get(g.group).push({ ...c, text: g.text });
  }
  const mark = (ok) => (ok === true ? st.green('✓') : ok === false ? st.red('✗') : st.dim('–'));
  for (const [group, checks] of groups) {
    if (!checks.length) continue;
    const p = (v.packs ?? []).find((x) => x.pack === group);
    const failed = checks.filter((c) => c.ok === false).length;
    const tally = failed ? st.red(`${failed} of ${checks.filter((c) => c.ok !== null).length} checks fail`) : st.dim(`${checks.filter((c) => c.ok === true).length} checks pass`);
    L.push('');
    // A verdict is only shown as a result when the whole file checks out; otherwise it is the file's word.
    const verdict = p ? (v.ok ? verdictStyled(p.verdict, st) : `file says ${P(p.verdict)}`) : '';
    L.push(p ? `  ${st.bold(P(group))}  ${verdict}  "${P(p.claim ?? '')}"  ${st.dim(`${p.disclosed} of ${p.total} runs disclosed`)}  ${tally}` : `  ${st.bold(P(group))}  ${tally}`);
    for (const c of checks) L.push(`    ${mark(c.ok)} ${P(c.text)}${c.detail ? `  ${st.dim(`(${P(c.detail)})`)}` : ''}`);
  }
  L.push('');
  if (v.issuer) {
    L.push(
      v.issuer.type === 'frai'
        ? `  Issuer: ${P(v.issuer.name)} (FRAI key ${P(v.issuer.key_id)}, ${P(v.issuer.key_status)})`
        : `  Issuer: ${P(v.issuer.name)}, self-tested (developer key ${P(v.issuer.key_id)}; not a FRAI key)`,
    );
  }
  if (v.engagement) L.push(`  Prepared for ${P(v.engagement.prepared_for)}: ${P(v.engagement.client)}, build ${P(v.engagement.build)}; tester ${P(v.engagement.tester?.name ?? '?')}`);
  if (v.review) L.push(`  Reviewer: ${P(v.review.reviewer?.name ?? '?')} decided ${v.review.runs_to_review} failing runs before seeing the draft verdicts (agreed ${v.review.agreed}, disagreed ${v.review.disagreed})`);
  if (v.previous) L.push(`  Re-test of the signed file ${P(v.previous.file_sha256)} (issued ${P(v.previous.issued_at)})`);
  const undisclosed = v.packs.filter((p) => p.disclosed === 0).map((p) => p.pack);
  const failedAll = v.checks.filter((c) => c.ok === false).length;
  let last;
  if (!v.ok) last = st.red(`✗ Does not check out: ${failedAll} ${failedAll === 1 ? 'check fails' : 'checks fail'}. Do not rely on this file.`);
  else if (v.packs.length && undisclosed.length === v.packs.length) {
    last = st.green("✓ All checks pass, but no runs were disclosed: the file is as signed and its counts add up, but the verdicts are the signer's word (no run could be re-graded).");
  } else if (undisclosed.length) {
    last = st.green(`✓ All checks pass. The file is as signed. Verdicts follow from the disclosed runs under the rule, except ${undisclosed.join(', ')}: no runs disclosed there, so that verdict is the signer's word.`);
  } else last = st.green('✓ All checks pass. The file is as signed, and its verdicts follow from its runs under its rule.');
  L.push(`  ${st.bold(last)}`);
  L.push(...disclaimerLines({ selfTested: v.label === 'self-tested', fraiTested: v.label === 'frai-tested' }).map((l) => `  ${st.dim(l)}`));
  return L;
}
