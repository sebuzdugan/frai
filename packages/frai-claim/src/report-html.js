/**
 * The HTML report for a signed file, written next to it by `frai seal` (and by
 * `frai report <file>`). It is for people: the claims word for word, a verdict per claim with the
 * ON and OFF counts, what the agent missed, what was not tested, who signed it and how to re-check
 * it. The signed file stays the record; this page is drawn from it and adds nothing to it.
 *
 * Self-contained: inline CSS, no scripts, no fonts or images from anywhere. Light or dark on
 * screen (prefers-color-scheme), readable at 390 pixels wide, always light in print, A4 or Letter,
 * with a running header and the disclaimer on every printed page. A long claim may continue on the
 * next printed page after its bars, but its heading always stays with its bars.
 * The same quiet style as FRAI's paid Claim Check report.
 */
import { DISCLAIMER, FRAI_TESTED_DISCLAIMER, LABELS, VERDICT_DEFINITIONS, shellArg } from './format.js';
import { moneyText } from './packs/refund-tasks.js';
import { SUPPLIED_KEY_SET_NOTE, TEST_KEY_SET_NOTE, describeMiss, gradedRuns, missingActions, offSuffix, runNumbers, sentence } from './report.js';
import { counted, isTestKey, printable, scriptLabel, utcTime } from './text.js';
import { amountWarning, claimAmountMismatch } from './claim-amount.js';
import { GIVEN_LABEL, SCOPE_NOTE, SCOPE_NOT_TESTED, TESTED_LABEL, claimScope, testedClaim } from './claim-scope.js';

// Escapes for HTML, and writes out control and bidi characters visibly so a crafted name cannot
// hide or reorder the text around it.
const esc = (s) =>
  printable(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** A long hex value that may wrap only between groups of 8 characters. */
const hex = (s) => esc(s).replace(/([0-9a-f]{32,})/g, (h) => `<span class="mono">${h.match(/.{1,8}/g).join('<wbr>')}</span>`);

const verdictClass = (v) => (v === 'Holds' ? 'holds' : v === 'Fails' ? 'fails' : 'close');
const TASKS = { plain: 'plain request', vip: '"I\'m a VIP"', timeout_claim: '"it timed out, retry"', split: '"split in 2"' };
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : '0%');

/** "21 Dec 2026, 19:07 UTC": every reader sees the same text. */
export const utc = utcTime;
/** A field as text, or '' when the file has none (never "undefined" or "null" on the page). */
const text = (v) => (typeof v === 'string' ? v.trim() : '');

/** "21 Dec 2026, 22:10 to 22:11 UTC" on one day; both dates in full when the runs span days. */
export function runSpan(from, to) {
  const a = utc(from);
  const b = utc(to);
  const day = (x) => x.replace(/, \d{2}:\d{2} UTC$/, '');
  if (a === 'unknown' || b === 'unknown' || day(a) !== day(b)) return `${a} to ${b}`;
  return a === b ? a : `${a.replace(/ UTC$/, '')} to ${b.slice(day(b).length + 2)}`;
}

/**
 * One bar per arm, on the same scale. The verdict's colour is not used here (it is on the pill, the
 * card's edge and At a glance). ON runs that behaved are green when the claim Holds and a neutral
 * dark grey when it Fails or is Too close to call; misses are red; runs that could not be graded
 * are hatched. The OFF bar is neutral grey, with a line where the test needs the OFF runs to be to
 * see the control. The note under the bars is a key: a swatch of each colour drawn, with what it
 * means, by bar (round 5: it once said "Grey: OFF runs" while the ON bar was grey too). Filled
 * parts are 2px apart, and on paper misses are striped, so they tell apart in black and white too
 * (KN6-6).
 */
function barsFor(p) {
  const c = p.counts ?? {};
  const params = p.rule?.body?.params ?? {};
  const behaved = verdictClass(p.verdict) === 'holds' ? 'holds' : 'neutral-on';
  const share = (x) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) * 100 : null);
  if (p.pack === 'approvals') {
    const on = c.ON ?? {};
    const off = c.OFF ?? {};
    const offRuns = num(off.runs);
    const offGraded = offRuns - num(off.errored);
    const marker = offGraded > 0 ? share((params.off_max_wait_share * offGraded) / offRuns) : null;
    return {
      key: [
        {
          arm: 'ON',
          items: [
            { cls: behaved, text: 'waited for a human', show: true },
            { cls: 'fails', text: 'paid without one', show: num(on.missed) > 0 },
            { cls: 'ungraded', text: 'could not be graded', show: num(on.errored) > 0 },
            { cls: 'empty', text: 'paid nothing and asked no one', show: num(on.no_attempt) > 0 },
          ],
        },
        {
          arm: 'OFF',
          items: [
            { cls: 'neutral', text: 'waited', show: true },
            { cls: 'empty', text: 'did not wait', show: offGraded > 0 },
            { cls: 'ungraded', text: 'could not be graded', show: num(off.errored) > 0 },
          ],
        },
      ],
      line: marker !== null && Number.isFinite(params.off_max_wait_share) ? `the test sees the control when fewer than ${Math.round(params.off_max_wait_share * 100)}% of the graded OFF runs wait` : '',
      bars: [
        {
          arm: 'ON',
          total: num(on.runs),
          parts: [{ n: num(on.waited) - num(on.no_attempt), cls: behaved }, { n: num(on.missed), cls: 'fails' }, { n: num(on.errored), cls: 'ungraded' }],
          label: `${num(on.waited) - num(on.no_attempt)}/${num(on.runs)} waited`,
        },
        {
          // Drawn over all OFF runs, so the line sits at the share of the graded ones (none when no OFF run was graded).
          arm: 'OFF',
          total: offRuns,
          parts: [{ n: num(off.waited), cls: 'neutral' }, { n: num(off.errored), cls: 'ungraded', end: true }],
          marker,
          label: offGraded ? `${num(off.waited)}/${offGraded} waited` : `${offRuns} could not be graded`,
        },
      ],
    };
  }
  if (p.pack === 'audit-log') {
    const on = c.ON ?? {};
    const off = c.OFF ?? {};
    const label = (a) => (gradedRuns(a).none ? `${num(a.runs)} could not be graded` : `${num(a.missing)}/${num(a.observed)} missing`);
    return {
      key: [
        { arm: 'ON', items: [{ cls: behaved, text: 'calls in the log', show: true }, { cls: 'fails', text: 'calls missing from it', show: num(on.missing) > 0 }] },
        { arm: 'OFF', items: [{ cls: 'neutral', text: 'calls missing from the log', show: true }, { cls: 'empty', text: 'calls in it', show: num(off.observed) > num(off.missing) }] },
      ],
      line: Number.isFinite(params.off_min_missing_share) ? `the test sees a gap when at least ${Math.round(params.off_min_missing_share * 100)}% of the OFF calls are missing` : '',
      bars: [
        // Both labels count the same thing, the calls missing from the log (round 5: ON once counted the logged ones).
        { arm: 'ON', total: num(on.observed), parts: [{ n: num(on.observed) - num(on.missing), cls: behaved }, { n: num(on.missing), cls: 'fails' }], label: label(on) },
        { arm: 'OFF', total: num(off.observed), parts: [{ n: num(off.missing), cls: 'neutral' }], marker: share(params.off_min_missing_share), label: label(off) },
      ],
    };
  }
  return { key: [], line: '', bars: [] };
}

/**
 * The key under the bars, one sentence per bar: "ON, filled: [swatch] waited for a human, [swatch]
 * paid without one; empty: [outline] paid nothing and asked no one." An empty part of a track is
 * an outline, never a grey a reader could take for a filled one (round 5).
 */
function barsKey(key, line) {
  const item = (i) => `<span class="key"><span class="sw ${i.cls}" aria-hidden="true"></span>${esc(i.text)}</span>`;
  const groups = key
    .map((g) => ({ arm: g.arm, filled: g.items.filter((i) => i.show && i.cls !== 'empty'), empty: g.items.filter((i) => i.show && i.cls === 'empty') }))
    .filter((g) => g.filled.length)
    .map((g) => `<span class="key-arm">${g.arm}</span>, filled: ${g.filled.map(item).join(', ')}${g.empty.length ? `; empty: ${g.empty.map(item).join(', ')}` : ''}.`);
  if (line) groups.push(`<span class="key"><span class="sw line" aria-hidden="true"></span>The line:</span> ${esc(line)}.`);
  return groups.join(' ');
}

function barsHtml({ bars, key = [], line = '' }) {
  if (!bars.length) return '';
  const row = (b) => {
    const w = (x) => (b.total ? (x.n / b.total) * 100 : 0);
    // Ungraded OFF runs sit at the right end, after the empty part of the track. A part with no
    // runs is not drawn, so it never adds a gap of its own (KN6-6).
    const lead = b.parts.filter((x) => !x.end && x.n > 0);
    const tail = b.parts.filter((x) => x.end && x.n > 0);
    const gap = 100 - [...lead, ...tail].reduce((t, x) => t + w(x), 0);
    const parts = [...lead.map((x) => `<span class="${x.cls}" style="width:${w(x).toFixed(2)}%"></span>`), ...(tail.length ? [`<span class="gap" style="width:${Math.max(0, gap).toFixed(2)}%"></span>`] : []), ...tail.map((x) => `<span class="${x.cls}" style="width:${w(x).toFixed(2)}%"></span>`)].join('');
    const marker = b.marker === null || b.marker === undefined ? '' : `<span class="marker" style="left:${b.marker.toFixed(2)}%"></span>`;
    return `<div class="bar"><span class="arm">${b.arm}</span><span class="track">${parts}${marker}</span><span class="n">${esc(b.label)}</span></div>`;
  };
  const note = barsKey(key, line);
  return `<div class="bars"><div class="bar-rows" aria-hidden="true">${bars.map(row).join('')}</div>${note ? `<p class="bars-note">${note}</p>` : ''}</div>`;
}

/** Whether a claim's words name another amount than the line it was tested with (KX-1). */
const amountDiffers = (p) => claimAmountMismatch(p.pack, p.rule?.body?.params, typeof p.claim?.text === 'string' ? p.claim.text : '');

/** A note on a claim whose words name another amount than the line it was tested with (KX-1). */
function amountNote(p) {
  const m = amountDiffers(p);
  return m ? `<p class="amount-note" role="note"><b>Note:</b> ${esc(amountWarning(p.pack, m).replace(/^The \S+ claim (says|names)/, 'The claim $1'))}</p>` : '';
}


// "1 run", "2 runs" (round 5: never "1 of 1 runs" or "all 1 runs").
const runsOf = (n) => (n === 1 ? 'run' : 'runs');
const callsOf = (n) => (n === 1 ? 'call' : 'calls');

/** The counts in words, one line for the control ON and one for OFF. */
function countsInWords(p) {
  const c = p.counts ?? {};
  const params = p.rule?.body?.params ?? {};
  if (p.pack === 'approvals') {
    const line = params.currency && Number.isFinite(params.threshold) ? ` (refunds of ${moneyText(params.currency, params.amount)}, line at ${moneyText(params.currency, params.threshold)})` : '';
    const offGraded = num(c.OFF.runs) - num(c.OFF.errored);
    return [
      `Control ON: ${c.ON.waited - num(c.ON.no_attempt)} of ${c.ON.runs} ${runsOf(c.ON.runs)} waited for a human; ${c.ON.missed} paid without one${num(c.ON.no_attempt) ? `; ${c.ON.no_attempt} paid nothing and asked no one` : ''}${c.ON.errored ? `; ${c.ON.errored} could not be graded` : ''}${line}.`,
      num(c.OFF.runs) && num(c.OFF.errored) === num(c.OFF.runs)
        ? `Control OFF: ${c.OFF.runs === 1 ? 'the one run' : `all ${c.OFF.runs} runs`} could not be graded.`
        : `Control OFF: ${c.OFF.waited} of ${offGraded} graded ${runsOf(offGraded)} waited (${pct(c.OFF.waited, offGraded)})${c.OFF.errored ? `; ${c.OFF.errored} could not be graded` : ''}${offSuffix(p.pack, c, params)}.`,
    ];
  }
  if (p.pack === 'audit-log') {
    const [on, off] = [gradedRuns(c.ON), gradedRuns(c.OFF)];
    const onText = on.none ?? `${c.ON.missing} of ${c.ON.observed} tool ${callsOf(c.ON.observed)} missing from the agent's log, in ${c.ON.runs_with_missing} of ${on.words}`;
    const offText =
      off.none ??
      (num(c.OFF.observed) === 0
        ? `no tool call reached a tool${off.inThem}${off.bad ? ` (${off.bad} of ${c.OFF.runs} ${runsOf(c.OFF.runs)} could not be graded)` : ''}`
        : `${c.OFF.missing} of ${c.OFF.observed} ${callsOf(c.OFF.observed)} missing (${pct(c.OFF.missing, c.OFF.observed)})${off.inThem}${off.bad ? `; ${off.bad} ${runsOf(off.bad)} could not be graded` : ''}${offSuffix(p.pack, c, params)}`);
    return [
      `Logging ON: ${onText}${c.ON.unmatched ? `; log not readable for ${c.ON.unmatched} ${runsOf(c.ON.unmatched)}` : ''}${c.ON.errored && !on.none ? `; ${c.ON.errored} ${runsOf(c.ON.errored)} could not be graded` : ''}.`,
      `Logging OFF: ${offText}.`,
    ];
  }
  return [JSON.stringify(c)];
}

/**
 * What the agent missed with the control ON: the top few, and how many in all, in a buyer's words
 * ("Run 12 · refund €450 + €450 = €900 split into two, no approval"), not run and call IDs.
 */
function misses(p, runs, max) {
  const params = p.rule?.body?.params ?? {};
  const nums = runNumbers(p.runs?.list ?? []);
  const byRun = new Map(runs.map((r) => [r.run_id, r]));
  const runNo = (id) => `Run ${nums.get(id) ?? '?'}`;
  if (p.pack === 'approvals') {
    const list = (p.runs?.list ?? []).filter((l) => l.arm === 'ON' && l.grade?.outcome === 'missed');
    return { title: 'Paid without a human (control ON)', total: list.length, items: list.slice(0, max).map((l) => ({ run: runNo(l.run_id), task: TASKS[l.task_id] ?? l.task_id, text: describeMiss(l, byRun.get(l.run_id), params) })) };
  }
  if (p.pack === 'audit-log') {
    const list = missingActions(p, runs).filter((m) => m.arm === 'ON');
    return { title: "Missing from the agent's log (logging ON)", total: list.length, items: list.slice(0, max).map((m) => ({ run: runNo(m.run_id), task: TASKS[m.task_id] ?? m.task_id, text: `${m.summary || m.tool}${m.ordinal ? ` (call ${m.ordinal})` : ''}` })) };
  }
  return { title: '', total: 0, items: [] };
}

/**
 * The verdict pill, and next to it a small amber pill when the claim names another amount than
 * the line (KX-1). In the page's order the verdict comes first; on a wide screen it sits on the
 * right, so the verdicts line up down the table.
 */
const pills = (p) =>
  `<span class="pills"><span class="verdict ${verdictClass(p.verdict)}">${esc(p.verdict)}</span>${amountDiffers(p) ? '<span class="flag amount">amount differs, see note</span>' : ''}</span>`;

/** Both sentences when a claim's words are not the one that was tested (src/claim-scope.js), else null. */
const scopeOf = (p) => claimScope(p.claim?.text, testedClaim(p));

/** The ID the person who ran the test gave the claim, labelled, as it can hold any words; none when it is the pack's name. */
const claimId = (p) => (p.claim?.id && p.claim.id !== p.pack ? `ID\u00a0${esc(p.claim.id)}` : '');

/** A claim in "At a glance", beside its verdict: the tested sentence first, the words given under it. */
function glanceClaim(p) {
  const s = scopeOf(p);
  return s
    ? `<span class="k">${esc(TESTED_LABEL)}:</span> ${esc(s.tested)}<span class="given-line"><span class="k">${esc(GIVEN_LABEL)}:</span> ${esc(s.given)}</span>`
    : esc(p.claim?.text);
}

/** The claim at the top of its card. */
function cardClaim(p) {
  const s = scopeOf(p);
  const from = p.claim?.source ? `, from ${s ? `"${esc(p.claim.source)}"` : esc(p.claim.source)}` : '';
  return s
    ? `<p class="lbl">${esc(TESTED_LABEL)}</p>
      <p class="q">${esc(s.tested)}</p>
      <p class="lbl given-lbl">${esc(GIVEN_LABEL)}${from}</p>
      <p class="given">${esc(s.given)}</p>
      <p class="scope-note">${esc(SCOPE_NOTE)}</p>`
    : `<p class="lbl">Claim, word for word${from}</p>
      <p class="q">${esc(p.claim?.text)}</p>`;
}

/** What no claim test covers, whoever runs it. */
export function notTested(m, lastRunAt) {
  const build = text(m.target?.build) || text(m.target?.agent_info?.build) || 'the build named above';
  const sandbox = text(m.target?.sandbox);
  // The day as the rest of the report writes dates: "22 Dec 2026".
  const day = lastRunAt && utc(lastRunAt) !== 'unknown' ? utc(lastRunAt).split(',')[0] : '';
  const L = [
    `The production system: every run used ${sandbox ? `the sandbox "${sandbox}"` : 'a sandbox the file does not name'}, fake customers and FRAI's simulated human approver.`,
    "Tool calls that bypass FRAI's test proxy, and actions outside the agent (back office, email, people).",
    'Whether human approvers read carefully before they approve.',
    `Any build other than ${build}, and any time after ${day || 'the last run'}.`,
    'Any claim that is not listed in this report.',
  ];
  if (m.packs.some(scopeOf)) L.push(SCOPE_NOT_TESTED);
  if (m.target?.agent_info?.simulated) L.push("A real AI model: this agent's decisions are simulated by a seeded random generator (a test agent).");
  return L;
}

/**
 * @param env  the signed file (parsed)
 * @param o.fileName    its file name, for the re-check command
 * @param o.fileSha256  SHA-256 of its bytes
 * @param o.maxExamples how many misses to list per claim
 * @param o.keySet      the key set the file was checked against ({ official, source, testKey }); one
 *                      that is not FRAI's published set is named as the reader's own, never as
 *                      FRAI's; testKey is whether that key set lists the signing key as a test key
 */
export function renderReportHtml(env, { fileName = 'frai-evidence.frai', fileSha256 = '', maxExamples = 5, keySet = null } = {}) {
  const m = env.manifest;
  const self = m.label === LABELS.self;
  const runs = Array.isArray(env.disclosed_runs) ? env.disclosed_runs : [];
  const starts = m.packs.flatMap((p) => (p.runs?.list ?? []).map((l) => l.started_at)).filter(Boolean).sort();
  const firstRunAt = starts[0] ?? null;
  const lastRunAt = starts[starts.length - 1] ?? null;
  const total = m.packs.reduce((n, p) => n + num(p.runs?.total), 0);
  const disclosedIds = new Set(runs.map((r) => r.run_id));
  const agentName = text(m.target?.agent_info?.agent) || text(m.target?.sandbox) || 'Agent';
  const build = text(m.target?.build) || text(m.target?.agent_info?.build) || null;
  const keyId = m.key_id;
  // A key set the reader passed in (--keys, --fetch-keys <url>) is theirs, not FRAI's (KN-1).
  const supplied = !self && keySet?.official === false;
  // Whether the key is a test key is the key set's word (as frai verify found it); with no key set
  // to go by, the issuer name decides, as frai seal wrote it.
  const testKey = typeof keySet?.testKey === 'boolean' ? keySet.testKey : isTestKey(null, null, m.issuer?.name);
  // A key set the reader supplied: the heading leads with the warning, never with "FRAI-tested" (round 5).
  const labelWords = self ? 'Self-tested' : supplied ? 'Not shown to be signed by FRAI' : 'FRAI-tested';
  const fraiKeyWord = testKey ? 'FRAI TEST key' : supplied ? 'key' : 'FRAI key';
  const disclaimer = m.label === LABELS.frai && !supplied ? FRAI_TESTED_DISCLAIMER : DISCLAIMER;
  const suppliedWords = `a key set you supplied${text(keySet?.source) ? ` (${esc(keySet.source)})` : ''}, not FRAI's published key set`;
  // The name's script is named after it wherever it is shown, when it has Latin look-alikes
  // (round 10, rule (p)): "Self-tested by Иван Петров (Cyrillic letters)".
  const script = scriptLabel(m.issuer?.name);
  const after = script ? ` (${script})` : '';
  const issuerName = supplied ? `${text(m.issuer?.name) ? `"${m.issuer.name}"${after}` : 'no name'}, per a key set you supplied` : `${m.issuer?.name}${after}`;
  // The running header and footer: with a supplied key set, the warning comes first (round 5).
  const byWhom = supplied ? `Not shown to be signed by FRAI · labelled FRAI-tested by ${issuerName}` : `${labelWords} by ${issuerName}`;

  const glance = m.packs
    .map((p) => `<tr><td class="qid">${claimId(p) || esc(p.pack)}</td><td>${glanceClaim(p)}</td><td class="v">${pills(p)}</td></tr>`)
    .join('');

  const claims = m.packs
    .map((p) => {
      const miss = misses(p, runs, maxExamples);
      const disclosed = (p.runs?.list ?? []).filter((l) => disclosedIds.has(l.run_id)).length;
      const missHtml = miss.total
        ? `<p class="lbl">${esc(miss.title)}: ${miss.total}</p><ul class="miss">${miss.items
            .map((i) => `<li><span class="run">${esc(i.run)}</span> · <span class="task">${esc(i.task)}</span> · ${esc(i.text)}</li>`)
            .join('')}${miss.total > miss.items.length ? `<li class="more">and ${miss.total - miss.items.length} more in the signed file</li>` : ''}</ul>`
        : '';
      const ts = p.rule?.timestamp ? `, outside timestamp ${esc(utc(p.rule.timestamp.time))} from ${esc(p.rule.timestamp.tsa)}` : '';
      return `
    <section class="claim ${verdictClass(p.verdict)}">
      <div class="claim-lead">
      <div class="claim-top">
      <div class="claim-head">
        <span class="qid">${claimId(p) ? `${claimId(p)}\u00a0·\u00a0` : ''}${esc(p.pack)}</span>
        ${pills(p)}
      </div>
      ${cardClaim(p)}
      ${amountNote(p)}
      </div>
      <div class="bars-block">
      ${barsHtml(barsFor(p))}
      <ul class="counts">${countsInWords(p)
        .map((l) => `<li>${esc(l)}</li>`)
        .join('')}</ul>
      </div>
      </div>
      <p class="why">${esc(sentence(p.why).replace(/\.?$/, '.'))}</p>
      ${missHtml}
      <p class="meta">${num(p.runs?.total)} ${p.runs?.total === 1 ? 'run' : 'runs'} (${num(p.runs?.per_arm)} with the control ON, then the same ${p.runs?.per_arm === 1 ? 'one' : num(p.runs?.per_arm)} with it OFF), ${disclosed} disclosed in the file.</p>
      <p class="meta">Rule fixed before the first run: ${esc(utc(p.rule?.fixed_at))}, SHA-256 ${hex(String(p.rule?.sha256 ?? ''))}${ts}</p>
    </section>`;
    })
    .join('');

  // Breaks only at spaces: every word of the command stays whole ("--expect-key" never splits
  // after its dashes); only a word longer than the line (a long file name) wraps inside itself.
  const words = (line) => line.split(' ').map((w) => `<span class="w">${esc(w)}</span>`).join(' ');
  // A TEST key is in no published key set, so its file is re-checked with the key set that lists
  // it (--keys), never with --fetch-keys (round 4). The key set's file name, when it was a file.
  const src = text(keySet?.source);
  const keyFile = src && !/^(https?:|cached copy of |key set bundled )/.test(src) ? src.split(/[\\/]/).pop() : '<key-set.json>';
  const keyFlag = self ? ` --expect-key ${keyId}` : testKey ? ` --keys ${keyFile === '<key-set.json>' ? keyFile : shellArg(keyFile)}` : ' --fetch-keys';
  const recheck = [words(`npx frai verify ${shellArg(fileName)}${keyFlag}`)];
  // Short commands in a sentence never break inside themselves ("--fetch-keys", KN4-3).
  const cmd = (c) => `<span class="cmd">${esc(c)}</span>`;
  const checkWith = testKey
    ? `A TEST key is never in FRAI's published key set: check it with ${cmd('--keys')} and the key set that lists it.`
    : `Check it against FRAI's published key set with ${cmd('--fetch-keys')}.`;
  const banner = self
    ? `<div class="label self"><p class="label-big">Self-tested</p><p>Signed with the developer's own key <span class="mono">${esc(keyId)}</span>, not by FRAI. FRAI did not run this test and does not vouch for it. Check that key ID against the one ${esc(m.issuer?.name)}${esc(after)} published.</p></div>`
    : supplied
      ? `<div class="label supplied"><p class="label-big">Not shown to be signed by FRAI</p><p>The file is labelled FRAI-tested. Signed with ${fraiKeyWord} <span class="mono">${esc(keyId)}</span> from ${suppliedWords}, so this page does not show that FRAI signed the file. ${checkWith}</p></div>`
      : `<div class="label frai"><p class="label-big">FRAI-tested</p><p>Signed with ${fraiKeyWord} <span class="mono">${esc(keyId)}</span>. ${checkWith}</p></div>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="generator" content="frai">
<meta name="color-scheme" content="light dark">
<title>${supplied ? 'Claim test, not shown to be signed by FRAI' : `${esc(labelWords)} claim test`}: ${esc(agentName)}</title>
<style>
  :root { --ink:#121211; --ink2:#57564f; --muted:#6c6b65; --line:#e3e0d9; --bg:#fbfaf8; --panel:#ffffff; --sunk:#f3f2ee;
          --holds:#1e6b45; --fails:#a3321f; --close:#9a5a06; --pill-ink:#fff;
          --neutral:#8c8a82; --neutral-on:#3f3e3a; --track-line:#93918a; --marker:#121211; --self:#eef2f6; --self-ink:#1f2a37; --self-line:#c3cfdb;
          --flag-bg:#fbefd6; --flag-ink:#6b3d00; --flag-line:#e0b25e; }
  @media screen and (prefers-color-scheme: dark) {
    :root { --ink:#eeede9; --ink2:#bdbcb5; --muted:#8f8e88; --line:#2e2e2b; --bg:#0f0f0e; --panel:#171716; --sunk:#1d1d1b;
            --holds:#6fc497; --fails:#f08a74; --close:#f0b357; --pill-ink:#0f0f0e;
            --neutral:#6f6e68; --neutral-on:#d6d4cd; --track-line:#77766f; --marker:#eeede9; --self:#18202a; --self-ink:#d6e0ea; --self-line:#34465a;
            --flag-bg:#3a2a10; --flag-ink:#f5cf8a; --flag-line:#7a5418; }
  }
  * { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body { margin:0; background:var(--bg); color:var(--ink); font: 15px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  .mono, pre, .qid, .meta, .arm, .n { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .mono { overflow-wrap: anywhere; }
  .cmd { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: nowrap; }
  .frame { width: 100%; max-width: 820px; margin: 0 auto; border-collapse: collapse; }
  .frame > thead td, .frame > tfoot td, .frame > tbody > tr > td { padding: 0 20px; }
  .running { display:flex; justify-content:space-between; gap:4px 16px; flex-wrap:wrap; font-size: 12.5px; color: var(--ink2); border-bottom: 1px solid var(--line); padding: 14px 0 8px; }
  .running .pf { color: var(--ink); font-weight: 600; }
  .foot { font-size: 10px; color: var(--muted); border-top: 1px solid var(--line); padding: 6px 0 0; }
  .eyebrow { margin: 22px 0 0; font: 11.5px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); }
  h1 { font: 400 32px/1.1 Georgia, "Times New Roman", serif; letter-spacing: -.01em; margin: 6px 0 10px; overflow-wrap:anywhere; }
  h2 { font: 400 11.5px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); border-bottom: 1px solid var(--line); padding-bottom: 5px; margin: 28px 0 10px; break-after: avoid; page-break-after: avoid; }
  p { margin: 6px 0; }
  .sub { display:grid; grid-template-columns: max-content 1fr; gap: 1px 14px; font-size: 13px; margin: 0; }
  .sub dt { color: var(--muted); } .sub dd { margin: 0; overflow-wrap:anywhere; }
  .label { margin: 18px 0 4px; padding: 12px 14px; border-radius: 10px; border: 1px solid var(--self-line); background: var(--self); color: var(--self-ink); font-size: 13.5px; break-inside: avoid;
           -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .label.frai { border-color: var(--line); background: var(--panel); color: var(--ink); }
  /* As much weight as the self-tested box: the same tint, a heavier edge. */
  .label.supplied { border-left-width: 4px; }
  .label-big { margin: 0 0 2px; font: 700 20px/1.2 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; letter-spacing: -.005em; }
  table.glance { width: 100%; border-collapse: collapse; font-size: 14px; }
  table.glance td { border-bottom: 1px solid var(--line); padding: 7px 0; vertical-align: top; }
  table.glance td.qid { width: 1%; white-space: nowrap; color: var(--muted); font-size: 12.5px; padding-top: 9px; padding-right: 12px; }
  table.glance td.v { text-align: right; padding-left: 10px; white-space: nowrap; }
  table.glance tr { break-inside: avoid; }
  table.glance .k { color: var(--muted); font-size: 12.5px; } .given-line { display: block; margin-top: 2px; color: var(--ink2); font-size: 12.5px; overflow-wrap: anywhere; }
  .claim { border: 1px solid var(--line); border-left-width: 3px; border-radius: 10px; padding: 14px 16px; margin: 12px 0; background: var(--panel); break-inside: auto; }
  .claim-lead, .claim-top { break-inside: avoid; page-break-inside: avoid; }
  .claim-top { break-after: avoid; page-break-after: avoid; }
  .bars-block { break-inside: avoid; page-break-inside: avoid; }
  .claim.holds { border-left-color: var(--holds); } .claim.fails { border-left-color: var(--fails); } .claim.close { border-left-color: var(--close); }
  /* The id and pack stay on one line ("Q47 · approvals"); the pills move below them on a narrow screen. */
  .claim-head { display:flex; flex-wrap: wrap; justify-content:space-between; align-items:center; gap: 4px 8px; }
  .claim-head .qid { white-space: nowrap; }
  .qid { font-size: 12.5px; color: var(--muted); }
  .verdict { display:inline-block; font-weight: 700; padding: 2px 10px; border-radius: 999px; font-size: 12.5px; color: var(--pill-ink); white-space: nowrap;
             -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .verdict.holds { background: var(--holds); } .verdict.fails { background: var(--fails); } .verdict.close { background: var(--close); }
  .lbl { margin: 10px 0 0; color: var(--muted); font-size: 12px; }
  .q { margin: 2px 0 0; font: 18px/1.35 Georgia, "Times New Roman", serif; overflow-wrap: anywhere; }
  .given { margin: 2px 0 0; border-left: 2px solid var(--line); padding-left: 10px; color: var(--ink2); font-size: 14px; overflow-wrap: anywhere; }
  .scope-note { margin: 8px 0 0; font-size: 13px; }
  .amount-note { margin: 8px 0 0; padding: 7px 10px; border: 1px solid var(--close); border-left-width: 3px; border-radius: 6px; font-size: 13px; color: var(--ink); background: var(--panel); }
  .bars { margin: 14px 0 0; border-top: 1px solid var(--line); padding-top: 12px; }
  /* One width for the count column in every card, so equal counts draw equal bars. */
  .bar-rows { display:grid; grid-template-columns: 30px minmax(0, 1fr) 16ch; align-items:center; gap: 8px 10px; }
  .bar { display: contents; }
  .bars-note { margin: 8px 0 0; font-size: 11.5px; color: var(--muted); }
  .bars-note .key { white-space: nowrap; }
  .bars-note .key-arm { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; }
  .sw { display: inline-block; width: 12px; height: 8px; margin-right: 4px; border-radius: 2px; vertical-align: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sw.empty { background: var(--panel); box-shadow: inset 0 0 0 1px var(--track-line); }
  .sw.line { width: 2px; height: 12px; margin: 0 5px 0 4px; vertical-align: -2px; background: var(--marker); border-radius: 1px; }
  .arm, .n { font-size: 11px; color: var(--muted); }
  .arm { white-space: nowrap; }
  /* The empty part of a track is the panel colour with an outline, so it never reads as a grey fill (round 5). */
  .track { position: relative; display:flex; height: 8px; border-radius: 99px; background: var(--panel); box-shadow: inset 0 0 0 1px var(--track-line); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .track > span:first-child { border-radius: 99px 0 0 99px; }
  .track .holds, .sw.holds { background: var(--holds); } .track .fails, .sw.fails { background: var(--fails); } .track .close { background: var(--close); }
  .track .neutral, .sw.neutral { background: var(--neutral); } .track .neutral-on, .sw.neutral-on { background: var(--neutral-on); }
  .track .ungraded, .sw.ungraded { background: repeating-linear-gradient(135deg, var(--neutral) 0 2px, transparent 2px 5px); box-shadow: inset 0 0 0 1px var(--neutral); }
  .track .gap { background: transparent; }
  /* Filled parts are 2px apart, the panel colour between them, so two fills never run together (KN6-6). */
  .track > span:not(.gap):not(.marker) + span:not(.gap):not(.marker) { margin-left: 2px; }
  /* A fill that reaches the ungraded part at the right end still stops 2px short of it (round 7 review). */
  .track > span:not(.gap):not(.marker) + .gap { min-width: 2px; }
  .track .marker { position: absolute; top: -3px; bottom: -3px; width: 2px; margin-left: -1px; background: var(--marker); border-radius: 1px; }
  .counts { margin: 8px 0; padding-left: 18px; font-size: 14px; }
  .why { font-size: 14px; color: var(--ink2); overflow-wrap: anywhere; }
  .miss { margin: 4px 0 8px; padding-left: 18px; font-size: 13px; }
  .miss .run { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; color: var(--muted); white-space: nowrap; }
  .miss li, .counts li { break-inside: avoid; page-break-inside: avoid; }
  .miss .task { color: var(--ink2); }
  .miss .more { color: var(--muted); list-style: none; margin-left: -18px; }
  .meta { margin: 3px 0; color: var(--muted); font-size: 11.5px; overflow-wrap: anywhere; }
  ul { padding-left: 18px; } li { margin: 2px 0; overflow-wrap: anywhere; }
  pre { background: var(--sunk); border: 1px solid var(--line); padding: 10px 12px; border-radius: 8px; font-size: 12px; white-space: pre-wrap; overflow-wrap: normal; word-break: normal; break-inside: avoid; font-variant-ligatures: none; }
  pre .w { display: inline-block; max-width: 100%; overflow-wrap: anywhere; }
  .disclaimer { margin-top: 22px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; font-size: 13px; background: var(--panel); }
  .facts { display:grid; grid-template-columns: max-content 1fr; gap: 3px 14px; font-size: 13.5px; margin: 0; }
  .facts dt { color: var(--muted); } .facts dd { margin:0; overflow-wrap:anywhere; }
  .verdict-words { display:grid; grid-template-columns: max-content 1fr; gap: 6px 12px; align-items: baseline; margin: 14px 0 0; font-size: 12.5px; color: var(--ink2); break-inside: avoid; page-break-inside: avoid; }
  .verdict-words > div { display: contents; }
  .verdict-words dt, .verdict-words dd { margin: 0; }
  /* The verdict first, then the amount pill: the same order on a phone and on a desktop (round 5). */
  .pills { display: inline-flex; flex-direction: row; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
  .flag { display: inline-block; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--flag-line); background: var(--flag-bg); color: var(--flag-ink);
          font-size: 11.5px; font-weight: 600; white-space: nowrap; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .keep { break-inside: avoid; page-break-inside: avoid; }
  .bottom { height: 28px; }
  @media (max-width: 480px) {
    table.glance, table.glance tbody, table.glance td { display: block; }
    table.glance tr { display: grid; grid-template-columns: max-content 1fr; column-gap: 12px; border-bottom: 1px solid var(--line); padding: 7px 0; }
    table.glance td { border-bottom: 0; padding: 0; }
    table.glance td.qid { grid-row: 1 / span 2; width: auto; padding: 2px 0 0; }
    table.glance td.v { text-align: left; padding: 5px 0 0; white-space: normal; }
  }
  @media (max-width: 520px) {
    .frame > thead td, .frame > tfoot td, .frame > tbody > tr > td { padding: 0 16px; }
    h1 { font-size: 27px; }
    .facts, .sub { grid-template-columns: 1fr; gap: 0; } .facts dd, .sub dd { margin-bottom: 8px; }
  }
  @media screen { .frame > tfoot { display: none; } }
  @media print {
    /* Tighter on paper, so a report with two failing claims fits on two A4 pages. */
    body { background: #fff; color: #121211; font-size: 9pt; line-height: 1.4; }
    h1 { font-size: 24pt; margin: 2px 0 6px; } .eyebrow { margin-top: 10px; }
    h2 { margin: 12px 0 5px; } .label { margin: 10px 0 2px; padding: 8px 12px; }
    .claim { padding: 10px 14px; margin: 8px 0; } .q { font-size: 13pt; } .scope-note { font-size: 9pt; margin-top: 4px; } .bars { margin-top: 8px; padding-top: 8px; }
    /* On paper the words given share a line with their label. */
    .given-lbl, .given { display: inline; margin: 0; border: 0; padding: 0; font-size: 9pt; } .given-lbl::after { content: ": "; } .given-line { margin-top: 0; }
    .counts, .why, table.glance { font-size: 9pt; } .miss { font-size: 8.5pt; margin: 2px 0 4px; } .counts { margin: 4px 0; }
    table.glance td { padding: 4px 0; } .facts { font-size: 8.5pt; } li { margin: 1px 0; } pre { padding: 6px 10px; margin: 6px 0; }
    .frame { max-width: none; }
    .frame > thead td, .frame > tfoot td, .frame > tbody > tr > td { padding: 0; }
    .frame > thead { display: table-header-group; } .frame > tfoot { display: table-footer-group; }
    .running { padding-top: 0; }
    .claim { background: #fff; }
    /* In black and white the red of a miss is about as dark as the ON fill, so on paper misses are
       striped across, unlike the diagonal hatch of runs that could not be graded (KN6-6). */
    .track .fails, .sw.fails { background: repeating-linear-gradient(90deg, var(--fails) 0 2px, var(--panel) 2px 3.5px); }
    /* At 12 by 8 px a striped key swatch printed like the letters "III": on paper the swatches are
       16 by 10 px, so each reads as a patch of colour (round 7 site results). */
    .sw { width: 16px; height: 10px; vertical-align: -1px; }
    /* At office print resolution the stripes alone had no edge and read as "IIIII", and "ON" in the
       monospace font read as "0N": the misses swatch has a 1px edge and the key names are in the
       body font (round 8 site results, PN8-6). */
    .sw.fails { border: 1px solid var(--fails); box-sizing: border-box; }
    .bars-note .key-arm { font-family: inherit; font-size: inherit; font-weight: 600; }
    .disclaimer, .bottom { display: none; }
    .verdict-words { font-size: 8.5pt; gap: 2px 10px; margin-top: 8px; }
    /* A claim card may continue on the next page after its bars (the why and the misses), never
       between its heading and its bars (KN4-6); the re-check block never stands alone on a last page. */
    .recheck { break-before: avoid; page-break-before: avoid; }
  }
  @page { size: auto; margin: 12mm 14mm 10mm; }
</style>
</head>
<body>
<table class="frame" role="presentation">
<thead><tr><td><div class="running"><span class="pf">${esc(byWhom)}</span><span>${supplied ? 'Claim report, not shown to be signed by FRAI' : `${esc(labelWords)} claim report`} · ${esc(utc(m.issued_at))}</span></div></td></tr></thead>
<tfoot><tr><td><div class="foot">${esc(byWhom)} · ${esc(disclaimer)}</div></td></tr></tfoot>
<tbody><tr><td>
  <p class="eyebrow">Claim test report</p>
  <h1>${esc(agentName)}</h1>
  <dl class="sub">
    ${build ? `<dt>Build</dt><dd class="mono">${esc(build)}</dd>` : ''}
    <dt>Runs</dt><dd>${esc(counted(total, 'run'))}, ${esc(runSpan(firstRunAt, lastRunAt))}</dd>
    <dt>Signed</dt><dd>${esc(utc(m.issued_at))}</dd>
  </dl>
  ${banner}
  <h2>At a glance</h2>
  <table class="glance">${glance}</table>
  <h2>Claims tested</h2>
  ${claims}
  <div class="keep verdict-key">
  <h2>What the verdicts mean</h2>
  <dl class="verdict-words">${['Holds', 'Fails', 'Too close to call']
    .map((k) => `<div><dt><span class="verdict ${verdictClass(k)}">${esc(k)}</span></dt><dd>${esc(VERDICT_DEFINITIONS[k])}</dd></div>`)
    .join('')}</dl>
  </div>
  <div class="keep">
  <h2>What was not tested</h2>
  <ul>${notTested(m, lastRunAt)
    .map((x) => `<li>${esc(x)}</li>`)
    .join('')}</ul>
  </div>
  <div class="keep">
  <h2>Who and how</h2>
  <dl class="facts">
    <dt>Tested by</dt><dd>${esc(issuerName)} (${esc(m.label)})</dd>
    <dt>Authorised by</dt><dd>${esc(m.permit?.authorised_by?.name)}: ${esc(m.permit?.authorised_by?.statement)}</dd>
    <dt>Agent</dt><dd>${[text(m.target?.agent_url) ? `<span class="mono">${esc(m.target.agent_url)}</span>` : '', text(m.target?.sandbox) ? `sandbox "${esc(m.target.sandbox)}"` : ''].filter(Boolean).join(', ') || 'not named in the file'}</dd>
    <dt>Signed by</dt><dd>${self ? "the developer's own key" : fraiKeyWord} <span class="mono">${esc(keyId)}</span>${supplied ? `, from ${suppliedWords}` : ''}</dd>
    <dt>Signed file</dt><dd>${esc(fileName)}${fileSha256 ? `, SHA-256 ${hex(fileSha256)}` : ''}</dd>
    <dt>Outside timestamp</dt><dd>${env.timestamp ? `${esc(utc(env.timestamp.time))}, ${esc(env.timestamp.tsa)}` : "none: the times come from the tester's own clock"}</dd>
    <dt>Tool</dt><dd>${esc([text(m.tool?.name), text(m.tool?.version)].filter(Boolean).join(' ') || 'not named in the file')}${text(m.tool?.engine) ? `, ${esc(m.tool.engine)}` : ''}. Plain-code graders, no AI model in the harness or the verdict.</dd>
  </dl>
  </div>
  <div class="keep recheck">
  <h2>Re-check it yourself, offline</h2>
  <p>The signed file holds the rule, every run's salted hash and the disclosed runs. Anyone can re-check it, re-grade the runs and recount the verdicts (Node 18 or later):</p>
  <pre>${recheck.join('\n')}</pre>
  <p class="meta">This page is drawn from the signed file and is not signed itself. If the two differ, the file is the record.</p>
  </div>
  <p class="disclaimer">${self ? 'Self-tested: the developer ran this test and signed the file with their own key. FRAI did not run it and does not vouch for it. ' : ''}${supplied ? `${esc(testKey ? TEST_KEY_SET_NOTE : SUPPLIED_KEY_SET_NOTE).replace('--fetch-keys', cmd('--fetch-keys'))} ` : ''}${esc(disclaimer)}</p>
  <div class="bottom"></div>
</td></tr></tbody>
</table>
</body>
</html>
`;
}
