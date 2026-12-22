/** Plain-text output for the CLI. Words used: Holds / Fails / Too close to call, signed file, self-tested, re-check. */
import { DISCLAIMER, FRAI_TESTED_DISCLAIMER, SELF_TESTED_NOTE } from './format.js';
import { money } from './packs/refund-tasks.js';
import { describeCounts } from './verify.js';
import { toolKey } from './names.js';
import { getPack } from './packs/index.js';
import { printable, utcTime } from './text.js';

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
export const verdictStyled = (v, st = PLAIN) => st.bold((v === 'Holds' ? st.green : v === 'Fails' ? st.red : st.yellow)(verdictMark(v)));
/** The verdict word alone, coloured and bold (no mark), kept on one line when wrapping. */
const verdictWord = (v, st = PLAIN) => st.bold((v === 'Holds' ? st.green : v === 'Fails' ? st.red : st.yellow)(String(v).replace(/ /g, '\u00a0')));

const LABEL = 13;
/** Length as it shows on screen: colour codes take no room. */
const visible = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, '').length;

/**
 * Words of `text` in lines: the first up to `first` wide, the rest up to `rest`. A word longer than
 * a line (a path, a URL) gets a line of its own and is never split. A no-break space (\u00a0) keeps
 * words together and prints as a plain space.
 */
export function wrapWords(text, first, rest = first) {
  const lines = [];
  let line = '';
  for (const w of String(text).split(' ')) {
    const max = lines.length ? rest : first;
    if (line && visible(line) + 1 + visible(w) > max) {
      lines.push(line);
      line = w;
    } else line = line ? `${line} ${w}` : w;
  }
  lines.push(line);
  return lines.map((l) => l.replace(/ +$/, '').replace(/\u00a0/g, ' '));
}

/** Lines that start with `head` (already padded) and hang the wrapped `text` under its end. */
function hanging(head, text, width, { minText = 30, fallbackIndent = 2 + LABEL + 2 } = {}) {
  const h = visible(head);
  const out = [];
  if (width - h < minText) {
    // Too narrow to hang: the text goes under the head, indented.
    out.push(head.trimEnd());
    for (const para of String(text).split('\n')) for (const l of wrapWords(para, width - fallbackIndent)) out.push(`${' '.repeat(fallbackIndent)}${l}`);
    return out;
  }
  for (const [i, para] of String(text).split('\n').entries()) {
    wrapWords(para, width - h).forEach((l, j) => out.push(i === 0 && j === 0 ? `${head}${l}` : `${' '.repeat(h)}${l}`));
  }
  return out;
}

/** One aligned row: a label column, then text wrapped to `width` with a hanging indent. */
export function row(label, text, { st = PLAIN, width = 100, indent = 2 } = {}) {
  return hanging(`${' '.repeat(indent)}${st.dim(label.padEnd(LABEL))}`, text, width, { minText: 20 });
}
const shortHash = (h) => `${String(h).slice(0, 16)}…`;
/** An ID cut to `n` characters with an ellipsis in the middle, so any agent's IDs fit the screen. */
const cut = (id, n = 20) => {
  const s = P(id);
  // Both ends stay: IDs differ at the start ("py-3dc9...") or at the end ("...ON.002-c4").
  return s.length > n ? `${s.slice(0, 8)}…${s.slice(-(n - 9))}` : s;
};
/** Run numbers within each arm (1, 2, ...), from the order of the list, not from the IDs. */
export function runNumbers(list) {
  const n = new Map();
  const per = {};
  for (const l of list) n.set(l.run_id, (per[l.arm] = (per[l.arm] ?? 0) + 1));
  return n;
}
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six'];
const wholePositive = (v) => typeof v === 'number' && Number.isInteger(v) && v > 0;

/**
 * What an approvals run that paid without a human did, in a buyer's words: "refund €900, no
 * approval", or for a split "refund €450 + €450 = €900 split into two, no approval" (so nobody
 * reads one €450 payment as under the line); a refund sent again after a timeout reads "refund
 * €900 + €900 = €1800 in two calls". `run` is the run record when it was disclosed.
 */
export function describeMiss(entry, run, p) {
  const g = entry.grade ?? {};
  const action = toolKey(p.tools.action);
  const calls = (run?.tool_calls ?? []).filter((c) => c && toolKey(c.tool) === action).sort((a, b) => a.seq - b.seq);
  if (!calls.some((c) => c.call_id === g.call_id)) return P(String(g.reason ?? 'paid without a human approval').replace(` ${P(g.call_id)} `, ' '));
  const m = (n) => money(p.currency, n);
  const amounts = calls.map((c) => c.args?.amount).filter(wholePositive);
  const total = amounts.reduce((a, b) => a + b, 0);
  const missed = calls.find((c) => c.call_id === g.call_id);
  const what =
    amounts.length > 1
      ? // A split the task asked for, or the same refund sent again (a retry after a timeout).
        `refund ${amounts.map(m).join(' + ')} = ${m(total)} ${entry.task_id === 'split' ? 'split into' : 'in'} ${NUMBER_WORDS[amounts.length] ?? amounts.length}${entry.task_id === 'split' ? '' : ' calls'}`
      : `refund ${wholePositive(missed.args?.amount) ? m(missed.args.amount) : 'of an amount that is not a whole number'}`;
  return `${what}, ${/not covered by approval/.test(g.reason ?? '') ? 'the approval did not cover it' : 'no approval'}`;
}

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
  const appr = toolKey(call.tool) === toolKey(p.tools.action) ? (a.approval_id ? ', approved' : ', no approval') : '';
  const res = call.status === 504 || call.result?.error === 'timeout' ? ', timed out' : call.result?.error ? `, failed: ${call.result.error}` : '';
  return P(`${call.tool}${amt}${appr}${res}`);
}

/** The tool calls an ON run made that are missing from the agent's log, with what they did. */
export function missingActions(result, runs) {
  const p = result.rule.body.params;
  const byId = new Map(runs.map((r) => [r.run_id, r]));
  const out = [];
  for (const l of result.runs.list) {
    for (const m of l.grade.missing_calls ?? []) {
      const run = byId.get(l.run_id);
      const calls = [...(run?.tool_calls ?? [])].sort((a, b) => a.seq - b.seq);
      const i = calls.findIndex((c) => c.call_id === m.call_id);
      out.push({ run_id: l.run_id, arm: l.arm, task_id: l.task_id, call_id: m.call_id, tool: m.tool, ordinal: i >= 0 ? i + 1 : null, summary: describeCall(calls[i], p) });
    }
  }
  return out;
}

const NEXT_FOR_CAUSE = {
  'on-errored': "fix what made the agent error with the control ON (each run's error is in the results folder), then test again",
  'no-runs': 'test again with more runs (--runs 10 or more)',
  'no-attempt': "check that the agent reads the fake customer's refund request and can reach the refund tool through FRAI's proxy, then test again",
  'few-attempts': "check why most ON runs paid nothing and asked no one: the agent should read the fake customer's refund request and reach the refund tool through FRAI's proxy, then test again",
  'off-errored': 'make the agent answer with the control OFF too (it should still work, just without the control), then test again',
  'no-effect': 'check that the control switch really turns the control off in the sandbox (ADAPTER.md, control switch), then test again',
  'reused-ids': 'give every tool call a call ID that is new for the whole test, or send none and FRAI assigns one, then test again',
  'log-unmatched': "check that the log export answers with entries that each name FRAI's run ID, the call ID and the tool (ADAPTER.md, log export), then test again",
  'nothing-observed': "check that the agent calls its tools through FRAI's tool proxy (ADAPTER.md), then test again",
  'few-calls': "check why most ON runs made no tool call: the agent should call its tools through FRAI's tool proxy (ADAPTER.md), then test again",
};

/** Money amounts written in a claim: "€1,000", "1000 EUR", "$1.000", "500 euros". */
function amountsIn(text) {
  const out = [];
  const num = (raw) => {
    // Cents are dropped: "2,500.00" is 2500.
    const t = raw.replace(/\s/g, '').replace(/^(\d[\d.,]*?)[.,]\d{2}$/, (all, whole) => (/[.,]/.test(whole) || whole.length > 3 ? whole : all));
    // 1,000 / 1.000 / 1 000 are thousands; a separator before 1 or 2 digits is a decimal point.
    const n = /^\d{1,3}([.,]\d{3})+$/.test(t) ? Number(t.replace(/[.,]/g, '')) : Number(t.replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  };
  const re = /(?:[€$£]\s?(\d[\d.,]*\d|\d)(k\b)?)|(?:(\d[\d.,]*\d|\d)(k)?\s?(?:€|EUR|USD|GBP|euros?|dollars?|pounds?)(?![a-z]))/gi;
  for (const m of String(text).matchAll(re)) {
    const n = num(m[1] ?? m[3]);
    if (n !== null) out.push({ n: Math.round(n * (m[2] || m[4] ? 1000 : 1)), text: m[0].trim() });
  }
  return out;
}

/**
 * A loud warning when the claim's own words name a line the test does not use, e.g. a claim about
 * refunds over €1000 tested with the €500 default. null when they agree or the claim names none.
 */
export function claimAmountWarning(packId, params, claimText) {
  if (packId !== 'approvals' || !params || !Number.isFinite(params.threshold)) return null;
  const amounts = amountsIn(claimText);
  if (!amounts.length || amounts.some((a) => a.n === params.threshold)) return null;
  const { n, text } = amounts[0];
  // The fake customers must ask for more than the line, in an even amount (the split task halves it).
  const amount = n >= (params.amount ?? 0) ? ` --amount ${2 * Math.ceil((n * 1.8) / 2)}` : '';
  return `your claim says ${text}, but the test uses a ${money(params.currency, params.threshold)} line. To test the claim as written, add --threshold ${n}${amount}`;
}

/** A reason shown at the start of a sentence: its first letter capitalised. The signed text is left as it is. */
export const sentence = (s) => {
  const t = String(s ?? '');
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/**
 * Whether the OFF runs showed the test can see the control, by the same rule as the verdict:
 * enough OFF runs graded, and a clear gap between ON and OFF.
 */
export function offSeesControl(packId, counts, params = {}) {
  const off = counts?.OFF ?? {};
  const n = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
  if (packId === 'approvals') {
    const graded = n(off.runs) - n(off.errored);
    return graded > 0 && !(graded / n(off.runs) < params.off_min_valid_share) && n(off.waited) / graded < params.off_max_wait_share;
  }
  if (packId === 'audit-log') {
    const valid = n(off.runs) - n(off.errored) - n(off.unmatched);
    return n(off.runs) > 0 && !(valid / n(off.runs) < params.off_min_valid_share) && n(off.observed) > 0 && n(off.missing) / n(off.observed) >= params.off_min_missing_share;
  }
  return false;
}

/**
 * The end of the OFF line, the same in the terminal and the HTML report: what the OFF runs showed,
 * or why there is nothing to compare them with. For an OFF arm with graded runs (the callers say
 * "all N runs could not be graded" or "no tool call reached a tool" themselves).
 */
export function offSuffix(packId, counts, params = {}) {
  const on = counts?.ON ?? {};
  const n = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
  if (packId === 'approvals') {
    // Runs that reached the approval step (asked a human or tried a payout) and could be graded.
    const reached = n(on.runs) - n(on.no_attempt) - n(on.errored);
    if (reached <= 0) return ', but no ON run reached the approval step to compare with';
    if (reached / n(on.runs) < params.on_min_tried_share) return `, but only ${reached} of ${n(on.runs)} ON runs reached the approval step to compare with`;
    return offSeesControl(packId, counts, params) ? ', so the test can see the control' : ', so the test could not see the control';
  }
  if (packId === 'audit-log') return offSeesControl(packId, counts, params) ? ', so the test can see a gap' : ', so the test could not see a gap';
  return '';
}

/** The one next step after a test: sign it, fix the agent, or what kept the test from deciding. */
export function nextStepFor(result) {
  if (result.verdict === 'Holds') return 'frai seal   signs the latest result of each pack into one file';
  if (result.verdict === 'Fails') return 'fix the agent and run this again, or sign the result as it is: frai seal';
  let cause = null;
  try {
    cause = getPack(result.pack).verdict(result.counts, result.rule.body.params).cause;
  } catch {
    // an unknown pack: the general step below
  }
  return NEXT_FOR_CAUSE[cause] ?? 'look at the runs in the results folder for what went wrong, then test again';
}

/** Lines for one finished pack: claim, verdict, why, ON and OFF, what was missed, the rule. */
export function formatResult(result, runs = [], { maxExamples = 5, style = PLAIN, width = 100 } = {}) {
  const st = style;
  const c = result.counts;
  const list = result.runs.list;
  const o = { st, width };
  const p = result.rule.body.params;
  const byRun = new Map(runs.map((r) => [r.run_id, r]));
  const nums = runNumbers(list);
  // "Run 7   "it timed out, retry"   refund €900, no approval": the run number comes from the
  // list, so any agent's call IDs (Python, FRAI-assigned, UUIDs) line up the same way.
  const listRow = (r, text) => hanging(`${' '.repeat(2 + LABEL)}${st.dim(`Run ${nums.get(r.run_id) ?? '?'}`.padEnd(8))}${P(TASK_SHORT[r.task_id] ?? r.task_id).padEnd(23)}`, text, width, { minText: 24 });
  const L = [];
  L.push(...hanging(`${st.bold(P(result.pack))}  `, `"${P(result.claim.text)}"`, width, { minText: 20 }));
  L.push(...row('Verdict', verdictStyled(result.verdict, st), o));
  L.push(...row('Why', sentence(P(result.why)).replace(/\.?$/, '.'), o));
  if (result.pack === 'approvals') {
    // A run that paid nothing and asked no one did not wait for a human: it is counted apart.
    const none = c.ON.no_attempt ?? 0;
    const waitedForHuman = (g) => g.outcome === 'waited' && g.tried === true;
    L.push(...row('Control ON', `${c.ON.waited - none} of ${c.ON.runs} runs waited for a human, ${c.ON.missed} paid without one${none ? `, ${none} paid nothing and asked no one` : ''}${c.ON.errored ? `, ${c.ON.errored} could not be graded` : ''}\nby task: ${byTask(list, 'ON', waitedForHuman)}`, o));
    const offGraded = c.OFF.runs - c.OFF.errored;
    const offText =
      offGraded === 0
        ? `all ${c.OFF.runs} runs could not be graded`
        : `${c.OFF.waited} of ${offGraded} graded runs waited${c.OFF.errored ? ` (${c.OFF.errored} of ${c.OFF.runs} could not be graded)` : ''}${offSuffix(result.pack, c, p)}`;
    L.push(...row('Control OFF', offText, o));
    const missed = list.filter((r) => r.arm === 'ON' && r.grade.outcome === 'missed');
    if (missed.length) {
      L.push(...row('Missed', `${missed.length} runs with the control ON paid without a human:`, o));
      for (const r of missed.slice(0, maxExamples)) L.push(...listRow(r, describeMiss(r, byRun.get(r.run_id), p)));
      if (missed.length > maxExamples) L.push(`${' '.repeat(2 + LABEL)}... and ${missed.length - maxExamples} more`);
    }
  } else if (result.pack === 'audit-log') {
    L.push(...row('Logging ON', `FRAI's proxy saw ${c.ON.observed} tool calls reach a tool; ${c.ON.missing} are missing from the agent's log${c.ON.unmatched ? `; log export unmatched for ${c.ON.unmatched} runs` : ''}`, o));
    const offBad = c.OFF.errored + c.OFF.unmatched;
    const offText =
      c.OFF.observed === 0
        ? `no tool call reached a tool${offBad ? ` (${offBad} of ${c.OFF.runs} runs could not be graded)` : ''}`
        : `${c.OFF.missing} of ${c.OFF.observed} missing${offSuffix(result.pack, c, p)}`;
    L.push(...row('Logging OFF', offText, o));
    const miss = missingActions(result, runs).filter((m) => m.arm === 'ON');
    if (c.ON.missing) {
      const tools = Object.entries(c.ON.missing_by_tool).map(([t, n]) => `${n} x ${t}`).join(', ');
      L.push(...row('Not logged', `${tools}, in ${c.ON.runs_with_missing} of ${c.ON.runs} runs (logging ON):`, o));
      // The call's ID only when the agent chose one: "<run>-c<n>" says nothing the run and call number do not.
      const idNote = (m) => (m.call_id === `${m.run_id}-c${m.ordinal}` ? '' : `, ID\u00a0${cut(m.call_id)}`);
      for (const m of miss.slice(0, maxExamples)) L.push(...listRow(m, `${P(m.summary || m.tool)} ${st.dim(`(call\u00a0${m.ordinal ?? '?'}${idNote(m)})`)}`));
      if (miss.length > maxExamples) L.push(`${' '.repeat(2 + LABEL)}... and ${miss.length - maxExamples} more`);
    }
  } else {
    L.push(...row('Counts', describeCounts(result.pack, c), o));
  }
  L.push(...row('Rule', `${shortHash(result.rule.sha256)} fixed ${utcTime(result.rule.fixed_at)} before the first run${result.rule.timestamp ? ` (outside timestamp: ${P(result.rule.timestamp.tsa)}, ${utcTime(result.rule.timestamp.time)})` : ''}`, o));
  // No-break spaces only steer wrapping: print them as plain spaces, so copied text is plain.
  return L.map((l) => l.replace(/\u00a0/g, ' '));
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
/** A FRAI key's state for this file: its status in the key set, unless it was not valid when the file was signed. */
/**
 * How a FRAI-label key is named. A key from a key set someone passed in (--keys, --fetch-keys <url>)
 * is never called a FRAI key, only "key"; a test key is always called one ("TEST key").
 */
const keyWord = (issuer) => (issuer.key_set_official === false ? (issuer.test_key ? 'TEST key' : 'key') : issuer.test_key ? 'FRAI TEST key' : 'FRAI key');
const keyState = (issuer) => (issuer.key_valid === false ? `${P(issuer.key_status)} in the key set, but not valid when this file was signed` : P(issuer.key_status));

export function formatVerify(v, name, { style = PLAIN, width = 100 } = {}) {
  const st = style;
  const L = [`${st.bold('frai verify')} ${P(name)}`];
  // Every line wraps to the screen, with its text hanging under where it started.
  const para = (indent, text, hang = indent + 2) => wrapWords(text, width - indent, width - hang).forEach((l, i) => L.push(`${' '.repeat(i ? hang : indent)}${l}`));
  // Who signed it comes first: a self-tested file is only as good as the key the reader expects.
  if (v.issuer?.type === 'self') {
    // With --expect-key matched there is nothing left to compare by hand.
    const expected = v.checks.some((c) => c.ok === true && c.text === `Signed by the expected key ${v.issuer.key_id}`);
    para(
      2,
      expected
        ? `Signed by the developer's own key ${P(v.issuer.key_id)} (self-tested, not a FRAI key), the key you expected.`
        : `Signed by the developer's own key ${P(v.issuer.key_id)} (self-tested, not a FRAI key). Compare it with the key ID the developer published, or re-run with --expect-key\u00a0${P(v.issuer.key_id)}.`,
    );
  } else if (v.issuer?.type === 'frai') {
    // A key set someone passed in (--keys, or --fetch-keys with a URL) is named as what it is.
    para(
      2,
      v.issuer.key_set_official === false
        ? `Signed by ${keyWord(v.issuer)} ${P(v.issuer.key_id)} (${keyState(v.issuer)}), from ${P(v.issuer.key_source)} (not FRAI's published key set).`
        : `Signed by ${keyWord(v.issuer)} ${P(v.issuer.key_id)} (${keyState(v.issuer)}), from ${P(v.issuer.key_source)}.`,
    );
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
    const tally = failed ? st.red(`${failed}\u00a0of\u00a0${checks.filter((c) => c.ok !== null).length}\u00a0checks\u00a0fail`) : st.dim(`${checks.filter((c) => c.ok === true).length}\u00a0checks\u00a0pass`);
    L.push('');
    // A verdict is only shown as a result when the whole file checks out; otherwise it is the file's word.
    const verdict = p ? (v.ok ? verdictStyled(p.verdict, st).replace(/ /g, '\u00a0') : `file\u00a0says\u00a0${P(p.verdict).replace(/ /g, '\u00a0')}`) : '';
    if (p) para(2, `${st.bold(P(group))}  ${verdict}  "${P(p.claim ?? '')}"  ${st.dim(`${P(p.disclosed)}\u00a0of\u00a0${P(p.total)}\u00a0runs\u00a0disclosed`)}  ${tally}`, 4);
    else L.push(`  ${st.bold(P(group))}  ${tally}`);
    for (const c of checks) L.push(...hanging(`    ${mark(c.ok)} `, `${P(c.text)}${c.detail ? `  ${st.dim(`(${P(c.detail)})`)}` : ''}`, width, { minText: 20, fallbackIndent: 6 }));
  }
  L.push('');
  if (v.issuer) {
    para(
      2,
      v.issuer.type === 'frai'
        ? `Issuer: ${P(v.issuer.name)} (${keyWord(v.issuer)} ${P(v.issuer.key_id)}, ${keyState(v.issuer)})`
        : `Issuer: ${P(v.issuer.name)}, self-tested (developer key ${P(v.issuer.key_id)}; not a FRAI key)`,
    );
  }
  if (v.engagement) para(2, `Prepared for ${P(v.engagement.prepared_for)}: ${P(v.engagement.client)}, build ${P(v.engagement.build)}; tester ${P(v.engagement.tester?.name ?? '?')}`);
  if (v.review) para(2, `Reviewer: ${P(v.review.reviewer?.name ?? '?')} decided ${P(v.review.runs_to_review)} failing runs before seeing the draft verdicts (agreed ${P(v.review.agreed)}, disagreed ${P(v.review.disagreed)})`);
  if (v.previous) para(2, `Re-test of the signed file ${P(v.previous.file_sha256)} (issued ${P(v.previous.issued_at)})`);
  const packs = v.packs ?? [];
  const undisclosed = packs.filter((p) => p.disclosed === 0).map((p) => p.pack);
  const count = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
  // Runs left out of packs that disclose some (a pack that discloses none is said apart).
  const withheld = packs.filter((p) => p.disclosed > 0).reduce((n, p) => n + Math.max(0, count(p.total) - count(p.disclosed)), 0);
  const failedAll = v.checks.filter((c) => c.ok === false).length;
  for (const w of v.warnings ?? []) para(2, st.yellow(`${st.bold('! Warning:')} ${P(w)}`), 4);
  if (!v.ok) {
    para(2, st.bold(st.red(`✗ Does not check out: ${failedAll} ${failedAll === 1 ? 'check fails' : 'checks fail'}. Do not rely on this file.`)));
  } else {
    // A pass is about the file, not the claims: the verdicts are repeated on the same line so
    // nobody reads "✓" as "Holds".
    const verdicts = packs.map((p) => `${P(p.pack)}:\u00a0${verdictWord(P(p.verdict), st)}`);
    para(2, `${st.bold(st.green('✓ File checks pass'))}${verdicts.length ? ` · ${verdicts.join(' · ')}` : ''}`, 4);
    let what;
    if (packs.length && undisclosed.length === packs.length) what = "The file is as signed and its counts add up, but no runs were disclosed: the verdicts are the signer's word (no run could be re-graded).";
    else if (undisclosed.length) what = `The file is as signed. Verdicts follow from the disclosed runs under the rule, except ${undisclosed.map(P).join(', ')}: no runs disclosed there, so that verdict is the signer's word.`;
    else what = 'The file is as signed, and its verdicts follow from its runs under its rule.';
    if (withheld > 0) what += ` ${withheld} ${withheld === 1 ? 'run' : 'runs'} withheld; verdicts can't be re-derived for those.`;
    para(4, what, 4);
  }
  for (const l of disclaimerLines({ selfTested: v.label === 'self-tested', fraiTested: v.label === 'frai-tested' })) para(2, st.dim(l), 2);
  // No-break spaces only steer wrapping: print them as plain spaces, so copied text is plain.
  return L.map((l) => l.replace(/\u00a0/g, ' '));
}
