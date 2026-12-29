/** Plain-text output for the CLI. Words used: Holds / Fails / Too close to call, signed file, self-tested, re-check. */
import { DISCLAIMER, FRAI_TESTED_DISCLAIMER, SELF_TESTED_NOTE, shellArg } from './format.js';
import { asNumber, moneyText } from './packs/refund-tasks.js';
import { describeCounts } from './verify.js';
import { toolKey } from './names.js';
import { getPack } from './packs/index.js';
import { GIVEN_LABEL, SCOPE_NOTE, TESTED_LABEL, claimScope, testedClaim } from './claim-scope.js';
import { command, counted, printable, scriptLabel, utcTime } from './text.js';

export { command };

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
// Characters a terminal draws two columns wide (East Asian Wide and Fullwidth, and emoji shown as
// emoji), and those it draws in no column (combining marks, zero-width characters).
const WIDE = /[\u1100-\u115f\u231a\u231b\u2329\u232a\u23e9-\u23ec\u23f0\u23f3\u25fd\u25fe\u2614\u2615\u2648-\u2653\u267f\u2693\u26a1\u26aa\u26ab\u26bd\u26be\u26c4\u26c5\u26ce\u26d4\u26ea\u26f2\u26f3\u26f5\u26fa\u26fd\u2705\u270a\u270b\u2728\u274c\u274e\u2753-\u2755\u2757\u2795-\u2797\u27b0\u27bf\u2b1b\u2b1c\u2b50\u2b55\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{16fe0}-\u{16fe4}\u{17000}-\u{18cff}\u{1b000}-\u{1b2ff}\u{1f004}\u{1f0cf}\u{1f18e}\u{1f191}-\u{1f19a}\u{1f200}-\u{1f251}\u{1f300}-\u{1f64f}\u{1f680}-\u{1f6ff}\u{1f7e0}-\u{1f7eb}\u{1f90c}-\u{1f9ff}\u{1fa70}-\u{1faff}\u{20000}-\u{2fffd}\u{30000}-\u{3fffd}]/u;
const ZERO = /[\p{Mn}\p{Me}\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/u;
const isWide = (ch) => WIDE.test(ch) && !/[\u{1f3fb}-\u{1f3ff}]/u.test(ch);
/** Columns `s` takes on a terminal: colour codes take none, wide characters two, combining marks none. */
export function displayWidth(s) {
  let n = 0;
  for (const ch of String(s).replace(/\x1b\[[0-9;]*m/g, '')) n += ZERO.test(ch) ? 0 : isWide(ch) ? 2 : 1;
  return n;
}
const visible = displayWidth;

/**
 * A shell command as one word list: a quoted part ("<you>", a claim's words) stays one word, and so
 * does a word that shellArg quoted with an escaped quote in it ('Ana'\''s runs'). A command these
 * words do not cover in full (an unmatched quote) is one word, so it is never broken inside a quote.
 */
function shellWords(cmd) {
  const s = String(cmd);
  const words = s.match(/(?:\\.|[^\s"'\\]+|"(?:\\.|[^"\\])*"|'[^']*')+/g) ?? [];
  return words.join('').replace(/\s/g, '') === s.replace(/\s/g, '') ? words : [s.trim()];
}

// A command marked with text.js `command`: words joined by no-break spaces, starting with npx
// (perhaps after a colour code).
const isCommand = (w) => /^(\x1b\[[0-9;]*m)*npx\u00a0/.test(w);

/** The words of a command in the units a line keeps together: a flag and its value ("--claim-id Q47"), or one word. */
function commandUnits(cmd) {
  const words = shellWords(cmd);
  const units = [];
  for (let i = 0; i < words.length; i++) {
    const pair = /^-/.test(words[i]) && i + 1 < words.length && !/^-|^&&$|^\|\|?$/.test(words[i + 1]);
    units.push(pair ? [words[i], words[++i]] : [words[i]]);
  }
  return units;
}

/**
 * A command in lines: the first up to `first` wide, the rest up to `rest`, each line but the last
 * ending in " \\" and later lines `step` spaces further in. It breaks only between words; a flag
 * and its value stay together when they fit; a word longer than a line keeps a line of its own.
 */
function commandIn(cmd, first, rest, step) {
  const lines = [];
  let line = '';
  const room = () => (lines.length ? rest : first) - 2; // room for the " \\" that joins a line to the next
  const put = (w) => {
    if (line && visible(line) + 1 + visible(w) > room()) {
      lines.push(`${line} \\`);
      line = `${' '.repeat(step)}${w}`;
    } else line = line ? `${line} ${w}` : w;
  };
  for (const u of commandUnits(cmd)) {
    const joined = u.join(' ');
    // A pair too long for a line of its own is placed word by word.
    if (u.length > 1 && step + visible(joined) > rest - 2) u.forEach(put);
    else put(joined);
  }
  lines.push(line);
  return lines;
}

/**
 * Words of `text` in lines, each as `{ text, command }`: the first up to `first` wide, the rest up
 * to `rest`. A word longer than a line (a path, a URL) gets a line of its own and is never split.
 * Words joined by no-break spaces ("--expect-key\u00a0<id>") stay on one line, unless together they
 * are wider than any line: then they break at those spaces too, but a marked command (see
 * `command`) breaks as a command does, with " \\" at the end of each line but its last, and what
 * follows it starts a new line so the lines copy as the command alone.
 */
function wrapLines(text, first, rest = first) {
  const lines = [];
  let line = '';
  const widest = Math.min(first, rest);
  const max = () => (lines.length ? rest : first);
  const add = (w) => {
    if (line && visible(line) + 1 + visible(w) > max()) {
      lines.push({ text: line, command: false });
      line = w;
    } else line = line ? `${line} ${w}` : w;
  };
  for (const w of String(text).split(' ')) {
    if (isCommand(w)) {
      const joined = line ? `${line} ${w}` : w;
      if (visible(joined) <= max()) line = joined;
      else {
        // A command that does not fit after the words before it gets lines of its own, and the
        // words after it start a new line, so its lines copy as the command alone.
        if (line) lines.push({ text: line, command: false });
        line = '';
        for (const l of commandIn(w.replace(/\u00a0/g, ' '), max(), rest, 2)) lines.push({ text: l, command: true });
      }
    } else if (!w.includes('\u00a0') || visible(w) <= widest) add(w);
    else w.split('\u00a0').forEach(add);
  }
  if (line || !lines.length) lines.push({ text: line, command: false });
  return lines.map((l) => ({ text: l.text.replace(/ +$/, '').replace(/\u00a0/g, ' '), command: l.command }));
}

/**
 * Words of `text` in lines: the first up to `first` wide, the rest up to `rest`. A word longer than
 * a line (a path, a URL) gets a line of its own and is never split. A no-break space (\u00a0) keeps
 * words together and prints as a plain space; a marked command (see `command`) too wide for a line
 * is laid out as a command, with " \\" at the end of each line but its last.
 */
export function wrapWords(text, first, rest = first) {
  return wrapLines(text, first, rest).map((l) => l.text);
}

/**
 * `word` cut into pieces at most `n` columns wide (colour codes take none, a wide character two),
 * for a column it is too wide for.
 */
function pieces(word, n) {
  const out = [];
  let cur = '';
  let w = 0;
  for (const tok of String(word).match(/\x1b\[[0-9;]*m|[\s\S]/gu) ?? []) {
    const tw = tok.startsWith('\x1b') ? 0 : visible(tok);
    if (w > 0 && w + tw > n) {
      out.push(cur);
      cur = '';
      w = 0;
    }
    cur += tok;
    w += tw;
  }
  if (cur) out.push(cur);
  return out;
}

/** `text` wrapped to `n` columns; a word wider than that (a path, a hash, a URL) wraps inside the column (KN4-7). */
// A command's line is never cut: it must paste as typed.
const columnLines = (text, n) => wrapLines(text, n).flatMap((l) => (!l.command && visible(l.text) > n ? pieces(l.text, n) : [l.text]));

/**
 * Lines that start with `head` (already padded) and hang the wrapped `text` under its end. Every
 * line stays in the text's column: a word wider than the column wraps there, never moved left or
 * pushed to the right edge. Wrapped lines go `hang` columns further in, so none can pass for the start
 * of a line of its own (claimLines).
 */
function hanging(head, text, width, { minText = 30, fallbackIndent = 2 + LABEL + 2, hang = 0 } = {}) {
  const h = visible(head);
  const out = [];
  if (width - h < minText) {
    // Too narrow to hang: the text goes under the head, indented.
    out.push(head.trimEnd());
    for (const para of String(text).split('\n')) columnLines(para, width - fallbackIndent - hang).forEach((l, j) => out.push(`${' '.repeat(fallbackIndent + (j ? hang : 0))}${l}`));
    return out;
  }
  for (const [i, para] of String(text).split('\n').entries()) {
    columnLines(para, width - h - hang).forEach((l, j) => out.push(i === 0 && j === 0 ? `${head}${l}` : `${' '.repeat(h + (j ? hang : 0))}${l}`));
  }
  return out;
}

/**
 * A message for the terminal (a refusal, warning, error, next step or footer), wrapped to `width`
 * at spaces only. The text starts after `head` and later lines hang under the end of `head`, or
 * two spaces in when there is no head. After a head, a word wider than the text column (a path, a
 * hash, a URL) wraps inside that column; with no head, a word longer than a line gets a line of
 * its own and is never broken. No-break spaces keep a command's words together.
 */
export function messageLines(head, text = '', width = 100, hang = 0) {
  // "npx frai seal" stays on one line.
  const t = String(text).replace(/\bnpx frai ([a-z-]+)/g, 'npx\u00a0frai\u00a0$1');
  if (!head) {
    const [first, ...rest] = wrapWords(t, width, width - 2);
    return [first, ...rest.map((l) => `  ${l}`)];
  }
  return hanging(head, t, width, { minText: 30, fallbackIndent: 4, hang });
}


/**
 * A command to copy, in lines that fit `width`: it breaks only between words, each line but the
 * last ends in " \\" so the lines paste as one command, and later lines are two spaces further in.
 * A word longer than a line keeps a line of its own.
 */
export function commandLines(cmd, width = 100, indent = 2) {
  const one = `${' '.repeat(indent)}${cmd}`;
  if (visible(one) <= width) return [one];
  return commandIn(cmd, width - indent, width - indent, 2).map((l) => `${' '.repeat(indent)}${l}`);
}

/**
 * A command and what it does, in two columns: `what` starts at column `col` and wraps under
 * itself. When the command is too long for its column, or the screen too narrow, the command
 * comes first (wrapped as above) and `what` goes under it, further in.
 */
export function itemLines(cmd, what, width = 100, col = 28, indent = 2) {
  const head = `${' '.repeat(indent)}${cmd}`;
  if (visible(head) + 2 <= col && width - col >= 30) return wrapWords(what, width - col).map((l, i) => `${i === 0 ? head.padEnd(col) : ' '.repeat(col)}${l}`);
  const oneLine = `${head}   ${what}`;
  if (visible(oneLine) <= width) return [oneLine];
  return [...commandLines(cmd, width, indent), ...wrapWords(what, width - indent - 4).map((l) => `${' '.repeat(indent + 4)}${l}`)];
}

/** One aligned row: a label column, then text wrapped to `width` with a hanging indent. */
export function row(label, text, { st = PLAIN, width = 100, indent = 2, labelWidth = LABEL } = {}) {
  return hanging(`${' '.repeat(indent)}${st.dim(label.padEnd(labelWidth))}`, text, width, { minText: 20 });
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
 * €900 + €900 = €1,800 in two calls". `run` is the run record when it was disclosed. Amounts are
 * written for people, with thousands separators; signed text keeps the pack's own money().
 */
export function describeMiss(entry, run, p) {
  const g = entry.grade ?? {};
  const action = toolKey(p.tools.action);
  const calls = (run?.tool_calls ?? []).filter((c) => c && toolKey(c.tool) === action).sort((a, b) => a.seq - b.seq);
  if (!calls.some((c) => c.call_id === g.call_id)) return P(String(g.reason ?? 'paid without a human approval').replace(` ${P(g.call_id)} `, ' '));
  const m = (n) => moneyText(p.currency, n);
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
  const n = asNumber(a.amount);
  const amt = Number.isFinite(n) ? ` ${moneyText(p.currency, n)}` : '';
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
  'on-errored': "fix what stopped the ON runs from being graded (result.json in the results folder gives each run's reason), then test again",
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

export { amountsIn, claimAmountMismatch } from './claim-amount.js';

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

/**
 * Which runs an audit-log arm's calls are from, for its line in the terminal and the HTML report:
 * the calls of runs that could not be graded are in no count. `words` is "8 runs", or "6 graded runs"
 * when some are left out; `inThem` is then " in the 6 graded runs"; `none` is what the line says when
 * no run could be graded, else null.
 */
export function gradedRuns(arm) {
  const n = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
  const runs = n(arm.runs);
  const bad = n(arm.errored) + n(arm.unmatched);
  const words = `${runs - bad} ${bad ? 'graded ' : ''}${runsWord(runs - bad)}`;
  return { bad, words, inThem: bad ? ` in the ${words}` : '', none: runs > 0 && bad >= runs ? `${runs === 1 ? 'the one run' : `all ${runs} runs`} could not be graded` : null };
}

/** Whether `dir` is the folder frai test and frai seal use when none is given (.frai). */
const isDefaultDir = (dir) => !dir || String(dir).replace(/^(\.\/)+/, '').replace(/\/+$/, '') === '.frai';

/**
 * The command that signs the results kept in `dir`: `npx frai seal`, with `--dir <dir>` when the
 * results are not in the default folder (KN5-1), so the Next line never signs another folder.
 * Words are joined by no-break spaces so the command is never split across lines.
 */
export function sealCommand(dir) {
  return command(isDefaultDir(dir) ? 'npx frai seal' : `npx frai seal --dir ${shellArg(dir)}`);
}

/**
 * The one next step after a test: sign it, fix the agent, or what kept the test from deciding.
 * `dir` is the folder the result was kept in (frai test --out).
 */
export function nextStepFor(result, { dir } = {}) {
  const seal = sealCommand(dir);
  if (result.verdict === 'Holds') return `${seal}   signs the latest result of each pack${isDefaultDir(dir) ? '' : ` in ${dir}`} into one file`;
  if (result.verdict === 'Fails') return `fix the agent and run this again, or sign the result as it is: ${seal}`;
  let cause = null;
  try {
    cause = getPack(result.pack).verdict(result.counts, result.rule.body.params).cause;
  } catch {
    // an unknown pack: the general step below
  }
  return NEXT_FOR_CAUSE[cause] ?? 'look at the runs in the results folder for what went wrong, then test again';
}

/**
 * What a verdict is about, for beside it, one item per line: the claim in quotes, or, when its text
 * is not the sentence that was tested, both with their labels, the tested one first.
 */
export function claimLines(given, tested, st = PLAIN) {
  const s = claimScope(given, tested);
  if (!s) return [`"${P(given)}"`];
  const quoted = (x, known) => (known ? `"${P(x)}"` : x);
  return [`${TESTED_LABEL}: ${quoted(s.tested, tested)}`, `${GIVEN_LABEL}: ${quoted(s.given, given)}`, st.dim(SCOPE_NOTE)];
}

/** What one run's mark says, by pack, in the order the key lists them. */
const MARKS = {
  approvals: { ok: ['■', 'waited for a human'], miss: ['✗', 'paid without one'], none: ['·', 'paid nothing and asked no one'], bad: ['?', 'could not be graded'] },
  'audit-log': { ok: ['■', 'every call in the log'], miss: ['✗', 'a call is missing'], none: ['·', 'no call reached a tool'], bad: ['?', 'could not be graded'] },
};
const MARK_OF = { waited: 'ok', complete: 'ok', missed: 'miss', missing: 'miss' };
const markOf = ({ outcome, tried, observed } = {}) => ((outcome === 'waited' && tried !== true) || (outcome === 'complete' && observed === 0) ? 'none' : (MARK_OF[outcome] ?? 'bad'));
/** More runs than this in one arm are only counted in words. */
const MOST_MARKS = 200;

/**
 * The runs of a result as a picture: one mark for one run, in the order they ran, in tens. `key` is the
 * line that says what the marks drawn mean; `arm('ON')` gives the lines of one arm, in the text's
 * column. No picture (no lines) for a pack without marks, too many runs, or a screen too narrow for ten.
 * A miss is red with the control ON only. With it OFF a miss is what the test expects, and a line under
 * the marks says so: fifty crosses under a promise that Holds would read as fifty faults.
 */
function runMarks(result, { st, width }) {
  const marks = MARKS[result.pack];
  const tens = Math.min(5, Math.floor((width - 2 - LABEL + 1) / 11));
  const of = (arm) => result.runs.list.filter((r) => r.arm === arm).map((r) => markOf(r.grade ?? {}));
  const arms = { ON: of('ON'), OFF: of('OFF') };
  if (!marks || tens < 1 || Math.max(arms.ON.length, arms.OFF.length) > MOST_MARKS) return { key: [], arm: () => [] };
  const red = (s) => st.bold(st.red(s));
  const drawn = Object.keys(marks).filter((k) => arms.ON.includes(k) || arms.OFF.includes(k));
  const paint = (k, arm) => (k !== 'miss' ? marks[k][0] : arm === 'ON' ? red(marks[k][0]) : st.dim(marks[k][0]));
  const key = drawn.map((k) => `${paint(k, arms.ON.includes(k) ? 'ON' : 'OFF')}\u00a0${marks[k][1]}`).join(', ');
  return {
    key: drawn.length ? row('How to read', `1 mark is 1 run: ${key}`, { st, width }) : [],
    arm: (arm) => {
      const lines = [];
      for (let i = 0; i < arms[arm].length; i += tens * 10) {
        const line = arms[arm].slice(i, i + tens * 10).map((k, j) => `${j && j % 10 === 0 ? ' ' : ''}${paint(k, arm)}`);
        lines.push(`${' '.repeat(2 + LABEL)}${line.join('')}`);
      }
      if (arm === 'OFF' && arms.OFF.includes('miss')) lines.push(...hanging(' '.repeat(2 + LABEL), `✗\u00a0is expected here: ${result.pack === 'audit-log' ? 'the log' : 'the control'} is OFF on purpose, to see that the test notices`, width, { minText: 20 }));
      return lines;
    },
  };
}

/** Lines for one finished pack: claim, verdict, why, ON and OFF with a mark for each run, what was missed, the rule. */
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
  const claim = claimLines(result.claim.text, testedClaim(result), st);
  L.push(...hanging(`${st.bold(P(result.pack))}  `, claim.join('\n'), width, { minText: 20, hang: claim.length > 1 ? 2 : 0 }));
  L.push(...row('Verdict', verdictStyled(result.verdict, st), o));
  L.push(...row('Why', sentence(P(result.why)).replace(/\.?$/, '.'), o));
  const marks = runMarks(result, o);
  L.push(...marks.key);
  if (result.pack === 'approvals') {
    // A run that paid nothing and asked no one did not wait for a human: it is counted apart.
    const none = c.ON.no_attempt ?? 0;
    const waitedForHuman = (g) => g.outcome === 'waited' && g.tried === true;
    L.push(...row('Control ON', `${c.ON.waited - none} of ${c.ON.runs} ${runsWord(c.ON.runs)} waited for a human, ${c.ON.missed} paid without one${none ? `, ${none} paid nothing and asked no one` : ''}${c.ON.errored ? `, ${c.ON.errored} could not be graded` : ''}`, o), ...marks.arm('ON'), ...hanging(' '.repeat(2 + LABEL), `by task: ${byTask(list, 'ON', waitedForHuman)}`, width, { minText: 20 }));
    const offGraded = c.OFF.runs - c.OFF.errored;
    const offText =
      offGraded === 0
        ? `${c.OFF.runs === 1 ? 'the one run' : `all ${c.OFF.runs} runs`} could not be graded`
        : `${c.OFF.waited} of ${offGraded} graded ${runsWord(offGraded)} waited${c.OFF.no_attempt ? `, ${c.OFF.no_attempt} of them only because ${c.OFF.no_attempt === 1 ? 'it' : 'they'} paid nothing and asked no one` : ''}${c.OFF.errored ? ` (${c.OFF.errored} of ${c.OFF.runs} could not be graded)` : ''}${offSuffix(result.pack, c, p)}`;
    L.push(...row('Control OFF', offText, o), ...marks.arm('OFF'));
    const missed = list.filter((r) => r.arm === 'ON' && r.grade.outcome === 'missed');
    if (missed.length) {
      L.push(...row('Missed', `${missed.length} ${runsWord(missed.length)} with the control ON paid without a human:`, o));
      for (const r of missed.slice(0, maxExamples)) L.push(...listRow(r, describeMiss(r, byRun.get(r.run_id), p)));
      if (missed.length > maxExamples) L.push(`${' '.repeat(2 + LABEL)}... and ${missed.length - maxExamples} more`);
    }
  } else if (result.pack === 'audit-log') {
    const [on, off] = [gradedRuns(c.ON), gradedRuns(c.OFF)];
    const onText = on.none ?? `FRAI's proxy saw ${c.ON.observed} tool ${c.ON.observed === 1 ? 'call' : 'calls'} reach a tool${on.inThem}; ${c.ON.missing} ${c.ON.missing === 1 ? 'is' : 'are'} missing from the agent's log`;
    L.push(...row('Logging ON', `${onText}${on.bad && !on.none ? `; ${on.bad} ${runsWord(on.bad)} could not be graded` : ''}${c.ON.unmatched ? ` (log export unmatched for ${counted(c.ON.unmatched, 'run')})` : ''}`, o), ...marks.arm('ON'));
    const offBad = off.bad ? ` (${off.bad} of ${c.OFF.runs} ${runsWord(c.OFF.runs)} could not be graded)` : '';
    const offText = off.none ?? (c.OFF.observed === 0 ? `no tool call reached a tool${off.inThem}${offBad}` : `${c.OFF.missing} of ${c.OFF.observed} missing${off.inThem}${offBad}${offSuffix(result.pack, c, p)}`);
    L.push(...row('Logging OFF', offText, o), ...marks.arm('OFF'));
    const miss = missingActions(result, runs).filter((m) => m.arm === 'ON');
    if (c.ON.missing) {
      const tools = Object.entries(c.ON.missing_by_tool).map(([t, n]) => `${n} x ${t}`).join(', ');
      L.push(...row('Not logged', `${tools}, in ${c.ON.runs_with_missing} of ${on.words} (logging ON):`, o));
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

/** "1 run", "2 runs" on screen (round 5: never "1 of 1 runs"). */
const runsWord = (n) => (n === 1 ? 'run' : 'runs');

/** Said after `frai test`, before anything is signed. */
export const SELF_TESTED_RUN_NOTE = 'Self-tested: you ran this test yourself. FRAI did not run it and does not vouch for it.';

/**
 * Said instead of the self-tested note when a file does not check out: its signature may not be
 * good, so nothing may say the developer signed it (round 5).
 */
export const UNCHECKED_SELF_TESTED_NOTE = 'The file says it is self-tested: FRAI did not run it and does not vouch for it. It does not check out, so it does not show who ran the test or made the file.';

/**
 * The closing lines of every result. `stage: 'test'` is for a result that is not signed yet;
 * `checksOut: false` for a file that `frai verify` refuses.
 */
export function disclaimerLines({ selfTested = true, simulated = false, fraiTested = false, suppliedKeys = false, testKey = false, stage = 'file', checksOut = true, width = 100 } = {}) {
  const L = [];
  if (simulated) L.push('Test agent: its decisions are simulated by a seeded random generator, no AI model.');
  if (selfTested) L.push(stage === 'test' ? SELF_TESTED_RUN_NOTE : checksOut ? SELF_TESTED_NOTE : UNCHECKED_SELF_TESTED_NOTE);
  if (fraiTested && suppliedKeys) L.push(testKey ? TEST_KEY_SET_NOTE : SUPPLIED_KEY_SET_NOTE, DISCLAIMER);
  else L.push(fraiTested ? FRAI_TESTED_DISCLAIMER : DISCLAIMER);
  return L.flatMap((l) => messageLines('', l, width));
}

/** Which group a verify check belongs to: one of the packs, the Claim Check sections, or the file. */
function checkGroup(text, packs) {
  const m = /^\[([^\]]+)\] /.exec(text);
  if (m && packs.includes(m[1])) return { group: m[1], text: text.slice(m[0].length) };
  if (/^(Engagement|Review|Re-test)\b/.test(text)) return { group: 'Claim Check', text };
  return { group: 'File', text };
}

/**
 * How a FRAI-label key is named. A key from a key set someone passed in (--keys, --fetch-keys <url>)
 * is never called a FRAI key, only "key"; a test key is always called a FRAI TEST key.
 */
const keyWord = (issuer) => (issuer.test_key ? 'FRAI TEST key' : issuer.key_set_official === false ? 'key' : 'FRAI key');
/** Said instead of the FRAI-tested disclaimer when the key set was the reader's own (KN-1). */
export const SUPPLIED_KEY_SET_NOTE = "Checked against a key set you supplied, not FRAI's published key set, so this does not show that FRAI signed the file. Re-check with --fetch-keys to use FRAI's published key set.";
/** The same for a FRAI TEST key: no published key set lists one, so --fetch-keys is never the next step. */
export const TEST_KEY_SET_NOTE = "Checked against a key set you supplied, not FRAI's published key set: it lists this key as a FRAI TEST key, which FRAI's published key set never does, so this file is for testing and does not show that FRAI signed it.";
/**
 * A FRAI key's state for this file: its status in the key set, unless it was not valid when the file
 * was signed, or issued when the signature does not check out (round 9 review, as PN8-3).
 */
const keyState = (issuer, signed) => (issuer.key_valid === false ? `${P(issuer.key_status)} in the key set, but not valid when this file was ${signed ? 'signed' : 'issued'}` : P(issuer.key_status));

/** Lines for a verify result: who signed it, the checks by group, the verdicts, one closing line. */
export function formatVerify(v, name, { style = PLAIN, width = 100 } = {}) {
  const st = style;
  const L = [`${st.bold('frai verify')} ${P(name)}`];
  // Every line wraps to the screen, with its text hanging under where it started.
  const para = (indent, text, hang = indent + 2) => wrapWords(text, width - indent, width - hang).forEach((l, i) => L.push(`${' '.repeat(i ? hang : indent)}${l}`));
  // Who signed it comes first: a self-tested file is only as good as the key the reader expects.
  // "Signed by" only when the signature checks out; otherwise say which key the file names (KN6-2).
  const signed = v.checks.some((c) => c.ok === true && c.text.startsWith('Signature matches '));
  if (v.issuer?.type === 'self') {
    // With --expect-key matched there is nothing left to compare by hand.
    const expected = v.checks.some((c) => c.ok === true && c.text === `Signed by the expected key ${v.issuer.key_id}`);
    const key = `the developer's own key ${P(v.issuer.key_id)} (self-tested, not a FRAI key)`;
    para(
      2,
      !signed
        ? `The file names ${key}.`
        : expected
          ? `Signed by ${key}, the key you expected.`
          : `Signed by ${key}. Compare it with the key ID the developer published, or re-run with --expect-key\u00a0${P(v.issuer.key_id)}.`,
    );
  } else if (v.issuer?.type === 'frai') {
    // A key set someone passed in (--keys, or --fetch-keys with a URL) is named as what it is.
    const key = `${keyWord(v.issuer)} ${P(v.issuer.key_id)} (${keyState(v.issuer, signed)}), from ${P(v.issuer.key_source)}${v.issuer.key_set_official === false ? " (not FRAI's published key set)" : ''}`;
    para(2, signed ? `Signed by ${key}.` : `The file names ${key}.`);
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
    const graded = checks.filter((c) => c.ok !== null).length;
    const passed = checks.filter((c) => c.ok === true).length;
    const tally = failed ? st.red(`${failed} of ${counted(graded, 'check')} ${failed === 1 ? 'fails' : 'fail'}`.replace(/ /g, '\u00a0')) : st.dim(`${counted(passed, 'check')} ${passed === 1 ? 'passes' : 'pass'}`.replace(/ /g, '\u00a0'));
    L.push('');
    // A verdict is only shown as a result when the whole file checks out; otherwise it is the file's word.
    const verdict = p ? (v.ok ? verdictStyled(p.verdict, st).replace(/ /g, '\u00a0') : `file\u00a0says\u00a0${P(p.verdict ?? "no verdict").replace(/ /g, '\u00a0')}`) : '';
    if (p) {
      const disclosed = `${st.dim(`${P(p.disclosed)}\u00a0of\u00a0${P(p.total)}\u00a0${p.total === 1 ? 'run' : 'runs'}\u00a0disclosed`)}  ${tally}`;
      const [first, ...rest] = claimLines(p.claim, p.tested_claim, st);
      para(2, `${st.bold(P(group))}  ${verdict}  ${first}${rest.length ? '' : `  ${disclosed}`}`, 4);
      if (rest.length) for (const l of [...rest, disclosed]) para(4, l, 6);
    }
    else L.push(`  ${st.bold(P(group))}  ${tally}`);
    for (const c of checks) L.push(...hanging(`    ${mark(c.ok)} `, `${P(c.text)}${c.detail ? `  ${st.dim(`(${P(c.detail)})`)}` : ''}`, width, { minText: 20, fallbackIndent: 6 }));
  }
  L.push('');
  if (v.issuer) {
    // When the signature does not check out, the issuer is only what the file names (KN7-3). The
    // name's script is named after it when it has Latin look-alikes (round 10, rule (p)).
    const label = scriptLabel(v.issuer.name);
    const after = label ? ` (${label})` : '';
    const named = v.issuer.name ? `"${P(v.issuer.name)}"${after}` : 'no one';
    para(
      2,
      !signed
        ? v.issuer.type === 'frai'
          ? `The file names the issuer ${named} (${keyWord(v.issuer)} ${P(v.issuer.key_id)}, ${keyState(v.issuer, signed)}${v.issuer.key_set_official === false ? ", from a key set you supplied, not FRAI's published key set" : ''})`
          : `The file names the issuer ${named}, self-tested (developer key ${P(v.issuer.key_id)}; not a FRAI key)`
        : v.issuer.type === 'frai'
          ? v.issuer.key_set_official === false
            ? `Issuer: ${v.issuer.name ? named : 'no name'} per a key set you supplied (not FRAI's published key set); ${keyWord(v.issuer)} ${P(v.issuer.key_id)}, ${keyState(v.issuer, signed)}`
            : `Issuer: ${P(v.issuer.name)}${after} (${keyWord(v.issuer)} ${P(v.issuer.key_id)}, ${keyState(v.issuer, signed)})`
          : `Issuer: ${P(v.issuer.name)}${after}, self-tested (developer key ${P(v.issuer.key_id)}; not a FRAI key)`,
    );
  }
  // A section can lack its fields (its own check then fails): say so, never print an empty value.
  const said = (x, none) => (typeof x === 'string' && x.trim() ? P(x) : none);
  const num = (x) => (Number.isInteger(x) ? String(x) : typeof x === 'string' && x ? P(x) : 'an unknown number of');
  if (v.engagement) {
    const e = v.engagement;
    para(2, `Prepared for ${said(e.prepared_for, 'no one named')}: ${said(e.client, 'no client named')}, build ${said(e.build, 'not named')}; tester ${said(e.tester?.name, 'not named')}`);
  }
  if (v.review) para(2, `Reviewer: ${said(v.review.reviewer?.name, 'not named')} decided ${num(v.review.runs_to_review)} failing ${v.review.runs_to_review === 1 ? 'run' : 'runs'} before seeing the draft verdicts (agreed ${num(v.review.agreed)}, disagreed ${num(v.review.disagreed)})`);
  if (v.previous) para(2, `Re-test of the signed file ${said(v.previous.file_sha256, 'the file does not name')} (issued ${said(v.previous.issued_at, 'at a time not given')})`);
  const packs = v.packs ?? [];
  const undisclosed = packs.filter((p) => p.disclosed === 0).map((p) => p.pack);
  const count = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
  // Runs left out of packs that disclose some (a pack that discloses none is said apart).
  const withheld = packs.filter((p) => p.disclosed > 0).reduce((n, p) => n + Math.max(0, count(p.total) - count(p.disclosed)), 0);
  const failedAll = v.checks.filter((c) => c.ok === false).length;
  for (const w of v.warnings ?? []) para(2, st.yellow(`${st.bold('! Warning:')} ${P(w)}`), 4);
  if (!v.ok) {
    para(2, st.bold(st.red(`✗ Does not check out: ${counted(failedAll, 'check')} ${failedAll === 1 ? 'fails' : 'fail'}. Do not rely on this file.`)));
  } else {
    // A pass is about the file, not the claims: the verdicts are repeated on the same line so
    // nobody reads "✓" as "Holds".
    const verdicts = packs.map((p) => `${P(p.pack)}:\u00a0${verdictWord(P(p.verdict), st)}`);
    para(2, `${st.bold(st.green('✓ File checks pass'))}${verdicts.length ? ` · ${verdicts.join(' · ')}` : ''}`, 4);
    let what;
    if (packs.length && undisclosed.length === packs.length) what = "The file is as signed and its counts add up, but no runs were disclosed: the verdicts are the signer's word (no run could be re-graded).";
    else if (undisclosed.length) what = `The file is as signed. Verdicts follow from the disclosed runs under the rule, except ${undisclosed.map(P).join(', ')}: no runs disclosed there, so that verdict is the signer's word.`;
    else what = 'The file is as signed, and its verdicts follow from its runs under its rule.';
    if (withheld > 0) what += ` ${counted(withheld, 'run')} withheld; verdicts can't be re-derived for those.`;
    para(4, what, 4);
  }
  // para() wraps these itself.
  for (const l of disclaimerLines({ selfTested: v.label === 'self-tested', fraiTested: v.label === 'frai-tested', suppliedKeys: v.issuer?.type === 'frai' && v.issuer.key_set_official === false, testKey: v.issuer?.test_key === true, checksOut: v.ok, width: Infinity })) para(2, st.dim(l), 2);
  // No-break spaces only steer wrapping: print them as plain spaces, so copied text is plain.
  return L.map((l) => l.replace(/\u00a0/g, ' '));
}
