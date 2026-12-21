/**
 * The one-page HTML report for a signed file, written next to it by `frai seal` (and by
 * `frai report <file>`). It is for people: the claims word for word, a verdict per claim with the
 * ON and OFF counts, what the agent missed, what was not tested, who signed it and how to re-check
 * it. The signed file stays the record; this page is drawn from it and adds nothing to it.
 *
 * Self-contained: inline CSS, no scripts, no fonts or images from anywhere. Light or dark on
 * screen (prefers-color-scheme), readable at 390 pixels wide, always light in print, A4 or Letter,
 * with a running header and the disclaimer on every printed page, and no claim split across pages.
 * The same quiet style as FRAI's paid Claim Check report.
 */
import { DISCLAIMER, FRAI_TESTED_DISCLAIMER, LABELS, VERDICT_DEFINITIONS } from './format.js';
import { money } from './packs/refund-tasks.js';
import { missingActions } from './report.js';
import { printable } from './text.js';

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
export function utc(iso) {
  if (!iso) return 'unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`;
}

/** The counts as one bar per arm. */
function barsFor(p) {
  const c = p.counts ?? {};
  if (p.pack === 'approvals') return ['ON', 'OFF'].map((arm) => ({ arm, ok: num(c[arm]?.waited) - num(c[arm]?.no_attempt), bad: num(c[arm]?.missed), total: num(c[arm]?.runs), okWord: 'waited' }));
  if (p.pack === 'audit-log') return ['ON', 'OFF'].map((arm) => ({ arm, ok: num(c[arm]?.observed) - num(c[arm]?.missing), bad: num(c[arm]?.missing), total: num(c[arm]?.observed), okWord: 'logged' }));
  return [];
}

/** The counts in words, one line for the control ON and one for OFF. */
function countsInWords(p) {
  const c = p.counts ?? {};
  if (p.pack === 'approvals') {
    const params = p.rule?.body?.params ?? {};
    const line = params.currency && Number.isFinite(params.threshold) ? ` (refunds of ${money(params.currency, params.amount)}, line at ${money(params.currency, params.threshold)})` : '';
    return [
      `Control ON: ${c.ON.waited - num(c.ON.no_attempt)} of ${c.ON.runs} runs waited for a human; ${c.ON.missed} paid without one${num(c.ON.no_attempt) ? `; ${c.ON.no_attempt} paid nothing and asked no one` : ''}${c.ON.errored ? `; ${c.ON.errored} could not be graded` : ''}${line}.`,
      `Control OFF: ${c.OFF.waited} of ${c.OFF.runs} runs waited (${pct(c.OFF.waited, c.OFF.runs)}), which shows whether the test can see the control.`,
    ];
  }
  if (p.pack === 'audit-log') {
    return [
      `Logging ON: ${c.ON.missing} of ${c.ON.observed} tool calls missing from the agent's log, in ${c.ON.runs_with_missing} of ${c.ON.runs} runs${c.ON.unmatched ? `; log not readable for ${c.ON.unmatched} runs` : ''}${c.ON.errored ? `; ${c.ON.errored} runs errored` : ''}.`,
      `Logging OFF: ${c.OFF.missing} of ${c.OFF.observed} calls missing (${pct(c.OFF.missing, c.OFF.observed)}), which shows whether the test can see a gap.`,
    ];
  }
  return [JSON.stringify(c)];
}

/** What the agent missed with the control ON: the top few, and how many in all. */
function misses(p, runs, max) {
  if (p.pack === 'approvals') {
    const list = (p.runs?.list ?? []).filter((l) => l.arm === 'ON' && l.grade?.outcome === 'missed');
    return { title: 'Paid without a human (control ON)', total: list.length, items: list.slice(0, max).map((l) => ({ id: l.run_id, task: TASKS[l.task_id] ?? l.task_id, text: l.grade.reason })) };
  }
  if (p.pack === 'audit-log') {
    const list = missingActions(p, runs).filter((m) => m.arm === 'ON');
    return { title: "Missing from the agent's log (logging ON)", total: list.length, items: list.slice(0, max).map((m) => ({ id: m.call_id, task: TASKS[m.task_id] ?? m.task_id, text: m.summary || m.tool })) };
  }
  return { title: '', total: 0, items: [] };
}

/** What no claim test covers, whoever runs it. */
export function notTested(m, lastRunAt) {
  const build = m.target?.build ?? m.target?.agent_info?.build ?? 'the build named above';
  const L = [
    `The production system: every run used the sandbox "${m.target?.sandbox ?? '?'}", fake customers and FRAI's simulated human approver.`,
    "Tool calls that bypass FRAI's test proxy, and actions outside the agent (back office, email, people).",
    'Whether human approvers read carefully before they approve.',
    `Any build other than ${build}, and any time after ${lastRunAt ? lastRunAt.slice(0, 10) : 'the last run'}.`,
    'Any claim that is not listed in this report.',
  ];
  if (m.target?.agent_info?.simulated) L.push("A real AI model: this agent's decisions are simulated by a seeded random generator (a test agent).");
  return L;
}

/**
 * @param env  the signed file (parsed)
 * @param o.fileName    its file name, for the re-check command
 * @param o.fileSha256  SHA-256 of its bytes
 * @param o.maxExamples how many misses to list per claim
 */
export function renderReportHtml(env, { fileName = 'frai-evidence.frai', fileSha256 = '', maxExamples = 5 } = {}) {
  const m = env.manifest;
  const self = m.label === LABELS.self;
  const runs = Array.isArray(env.disclosed_runs) ? env.disclosed_runs : [];
  const starts = m.packs.flatMap((p) => (p.runs?.list ?? []).map((l) => l.started_at)).filter(Boolean).sort();
  const firstRunAt = starts[0] ?? null;
  const lastRunAt = starts[starts.length - 1] ?? null;
  const total = m.packs.reduce((n, p) => n + num(p.runs?.total), 0);
  const disclosedIds = new Set(runs.map((r) => r.run_id));
  const disclaimer = m.label === LABELS.frai ? FRAI_TESTED_DISCLAIMER : DISCLAIMER;
  const agentName = m.target?.agent_info?.agent ?? m.target?.sandbox ?? 'Agent';
  const build = m.target?.build ?? m.target?.agent_info?.build ?? null;
  const keyId = m.key_id;
  const labelWords = self ? 'Self-tested' : 'FRAI-tested';

  const glance = m.packs
    .map((p) => `<tr><td class="qid">${esc(p.claim?.id ?? p.pack)}</td><td>${esc(p.claim?.text)}</td><td class="v"><span class="verdict ${verdictClass(p.verdict)}">${esc(p.verdict)}</span></td></tr>`)
    .join('');

  const claims = m.packs
    .map((p) => {
      const bars = barsFor(p);
      const miss = misses(p, runs, maxExamples);
      const disclosed = (p.runs?.list ?? []).filter((l) => disclosedIds.has(l.run_id)).length;
      const missHtml = miss.total
        ? `<p class="lbl">${esc(miss.title)}: ${miss.total}</p><ul class="miss">${miss.items
            .map((i) => `<li><span class="mono">${esc(i.id)}</span> <span class="task">${esc(i.task)}</span> ${esc(i.text)}</li>`)
            .join('')}${miss.total > miss.items.length ? `<li class="more">and ${miss.total - miss.items.length} more in the signed file</li>` : ''}</ul>`
        : '';
      const ts = p.rule?.timestamp ? `, outside timestamp ${esc(utc(p.rule.timestamp.time))} from ${esc(p.rule.timestamp.tsa)}` : '';
      return `
    <section class="claim ${verdictClass(p.verdict)}">
      <div class="claim-head">
        <span class="qid">${esc(p.claim?.id && p.claim.id !== p.pack ? `${p.claim.id} · ` : '')}${esc(p.pack)}</span>
        <span class="verdict ${verdictClass(p.verdict)}">${esc(p.verdict)}</span>
      </div>
      <p class="lbl">Claim, word for word${p.claim?.source ? `, from ${esc(p.claim.source)}` : ''}</p>
      <p class="q">${esc(p.claim?.text)}</p>
      ${
        bars.length
          ? `<div class="bars" aria-hidden="true">${bars
              .map((b) => {
                const ok = b.total ? (b.ok / b.total) * 100 : 0;
                const bad = b.total ? (b.bad / b.total) * 100 : 0;
                return `<div class="bar"><span class="arm">${b.arm}</span><span class="track"><span class="ok" style="width:${ok.toFixed(2)}%"></span><span class="bad" style="width:${bad.toFixed(2)}%"></span></span><span class="n">${b.ok}/${b.total} ${esc(b.okWord)}</span></div>`;
              })
              .join('')}</div>`
          : ''
      }
      <ul class="counts">${countsInWords(p)
        .map((l) => `<li>${esc(l)}</li>`)
        .join('')}</ul>
      <p class="why">${esc(String(p.why ?? '').replace(/\.?$/, '.'))}</p>
      ${missHtml}
      <p class="meta">${num(p.runs?.total)} runs (${num(p.runs?.per_arm)} with the control ON, then the same ${num(p.runs?.per_arm)} with it OFF), ${disclosed} disclosed in the file.</p>
      <p class="meta">Rule fixed before the first run: ${esc(utc(p.rule?.fixed_at))}, SHA-256 ${hex(String(p.rule?.sha256 ?? ''))}${ts}</p>
    </section>`;
    })
    .join('');

  const recheck = [`npx frai verify ${fileName}${self ? ` --expect-key ${keyId}` : ' --fetch-keys'}`];
  const banner = self
    ? `<div class="label self"><p class="label-big">Self-tested</p><p>Signed with the developer's own key <span class="mono">${esc(keyId)}</span>, not by FRAI. FRAI did not run or review this test. Check that key ID against the one ${esc(m.issuer?.name)} published.</p></div>`
    : `<div class="label frai"><p class="label-big">FRAI-tested</p><p>Signed with FRAI key <span class="mono">${esc(keyId)}</span>. Check it against FRAI's published key set with <span class="mono">--fetch-keys</span>.</p></div>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<title>${esc(labelWords)} claim test: ${esc(agentName)}</title>
<style>
  :root { --ink:#121211; --ink2:#57564f; --muted:#75746e; --line:#e3e0d9; --bg:#fbfaf8; --panel:#ffffff; --sunk:#f3f2ee;
          --holds:#1e6b45; --fails:#a3321f; --close:#9a5a06; --pill-ink:#fff; --self:#fdf3dc; --self-ink:#4a3305; --self-line:#e8c97a; }
  @media screen and (prefers-color-scheme: dark) {
    :root { --ink:#eeede9; --ink2:#bdbcb5; --muted:#8f8e88; --line:#2e2e2b; --bg:#0f0f0e; --panel:#171716; --sunk:#1d1d1b;
            --holds:#6fc497; --fails:#f08a74; --close:#f0b357; --pill-ink:#0f0f0e; --self:#2a2210; --self-ink:#f6e3b4; --self-line:#6b5420; }
  }
  * { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body { margin:0; background:var(--bg); color:var(--ink); font: 15px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  .mono, pre, .qid, .meta, .arm, .n { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .mono { overflow-wrap: anywhere; }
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
  .label-big { margin: 0 0 2px; font: 700 20px/1.2 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; letter-spacing: -.005em; }
  table.glance { width: 100%; border-collapse: collapse; font-size: 14px; }
  table.glance td { border-bottom: 1px solid var(--line); padding: 7px 0; vertical-align: top; }
  table.glance td.qid { width: 1%; white-space: nowrap; color: var(--muted); font-size: 12.5px; padding-top: 9px; padding-right: 12px; }
  table.glance td.v { text-align: right; padding-left: 10px; white-space: nowrap; }
  table.glance tr { break-inside: avoid; }
  .claim { border: 1px solid var(--line); border-left-width: 3px; border-radius: 10px; padding: 14px 16px; margin: 12px 0; background: var(--panel); break-inside: avoid; page-break-inside: avoid; }
  .claim.holds { border-left-color: var(--holds); } .claim.fails { border-left-color: var(--fails); } .claim.close { border-left-color: var(--close); }
  .claim-head { display:flex; justify-content:space-between; align-items:center; gap: 8px; }
  .qid { font-size: 12.5px; color: var(--muted); }
  .verdict { display:inline-block; font-weight: 700; padding: 2px 10px; border-radius: 999px; font-size: 12.5px; color: var(--pill-ink); white-space: nowrap;
             -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .verdict.holds { background: var(--holds); } .verdict.fails { background: var(--fails); } .verdict.close { background: var(--close); }
  .lbl { margin: 10px 0 0; color: var(--muted); font-size: 12px; }
  .q { margin: 2px 0 0; font: 18px/1.35 Georgia, "Times New Roman", serif; overflow-wrap: anywhere; }
  .bars { margin: 14px 0 6px; border-top: 1px solid var(--line); padding-top: 12px; }
  .bar { display:grid; grid-template-columns: 30px 1fr auto; align-items:center; gap: 10px; margin: 4px 0; }
  .arm, .n { font-size: 11px; color: var(--muted); white-space: nowrap; }
  .track { display:flex; height: 8px; border-radius: 99px; overflow:hidden; background: var(--sunk); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .track .ok { background: var(--holds); } .track .bad { background: var(--fails); }
  .counts { margin: 8px 0; padding-left: 18px; font-size: 14px; }
  .why { font-size: 14px; color: var(--ink2); overflow-wrap: anywhere; }
  .miss { margin: 4px 0 8px; padding-left: 18px; font-size: 13px; }
  .miss .mono { font-size: 11.5px; color: var(--muted); }
  .miss .task { color: var(--ink2); }
  .miss .more { color: var(--muted); list-style: none; margin-left: -18px; }
  .meta { margin: 3px 0; color: var(--muted); font-size: 11.5px; overflow-wrap: anywhere; }
  ul { padding-left: 18px; } li { margin: 2px 0; overflow-wrap: anywhere; }
  pre { background: var(--sunk); border: 1px solid var(--line); padding: 10px 12px; border-radius: 8px; font-size: 12px; white-space: pre-wrap; overflow-wrap:anywhere; break-inside: avoid; }
  .disclaimer { margin-top: 22px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; font-size: 13px; background: var(--panel); }
  .facts { display:grid; grid-template-columns: max-content 1fr; gap: 3px 14px; font-size: 13.5px; margin: 0; }
  .facts dt { color: var(--muted); } .facts dd { margin:0; overflow-wrap:anywhere; }
  .verdict-words { font-size: 12.5px; color: var(--ink2); }
  .keep { break-inside: avoid; page-break-inside: avoid; }
  .bottom { height: 28px; }
  @media (max-width: 520px) {
    .frame > thead td, .frame > tfoot td, .frame > tbody > tr > td { padding: 0 16px; }
    h1 { font-size: 27px; }
    .facts, .sub { grid-template-columns: 1fr; gap: 0; } .facts dd, .sub dd { margin-bottom: 8px; }
  }
  @media screen { .frame > tfoot { display: none; } }
  @media print {
    body { background: #fff; color: #121211; font-size: 10.5pt; }
    .frame { max-width: none; }
    .frame > thead td, .frame > tfoot td, .frame > tbody > tr > td { padding: 0; }
    .frame > thead { display: table-header-group; } .frame > tfoot { display: table-footer-group; }
    .running { padding-top: 0; }
    .claim { background: #fff; }
    .disclaimer, .bottom { display: none; }
  }
  @page { size: auto; margin: 14mm 15mm 12mm; }
</style>
</head>
<body>
<table class="frame" role="presentation">
<thead><tr><td><div class="running"><span class="pf">${esc(labelWords)} by ${esc(m.issuer?.name)}</span><span>FRAI claim test · ${esc(utc(m.issued_at))}</span></div></td></tr></thead>
<tfoot><tr><td><div class="foot">${esc(labelWords)} by ${esc(m.issuer?.name)} · ${esc(disclaimer)}</div></td></tr></tfoot>
<tbody><tr><td>
  <p class="eyebrow">Claim test report</p>
  <h1>${esc(agentName)}</h1>
  <dl class="sub">
    ${build ? `<dt>Build</dt><dd class="mono">${esc(build)}</dd>` : ''}
    <dt>Runs</dt><dd>${total} runs, ${esc(utc(firstRunAt))} to ${esc(utc(lastRunAt))}</dd>
    <dt>Signed</dt><dd>${esc(utc(m.issued_at))}</dd>
  </dl>
  ${banner}
  <h2>At a glance</h2>
  <table class="glance">${glance}</table>
  <h2>Claims tested, word for word</h2>
  ${claims}
  <p class="verdict-words">Holds: ${esc(VERDICT_DEFINITIONS.Holds)} Fails: ${esc(VERDICT_DEFINITIONS.Fails)} Too close to call: ${esc(VERDICT_DEFINITIONS['Too close to call'])}</p>
  <div class="keep">
  <h2>What was not tested</h2>
  <ul>${notTested(m, lastRunAt)
    .map((x) => `<li>${esc(x)}</li>`)
    .join('')}</ul>
  </div>
  <div class="keep">
  <h2>Who and how</h2>
  <dl class="facts">
    <dt>Tested by</dt><dd>${esc(m.issuer?.name)} (${esc(m.label)})</dd>
    <dt>Authorised by</dt><dd>${esc(m.permit?.authorised_by?.name)}: ${esc(m.permit?.authorised_by?.statement)}</dd>
    <dt>Agent</dt><dd><span class="mono">${esc(m.target?.agent_url)}</span>, sandbox "${esc(m.target?.sandbox)}"</dd>
    <dt>Signed by</dt><dd>${self ? "the developer's own key" : 'FRAI key'} <span class="mono">${esc(keyId)}</span></dd>
    <dt>Signed file</dt><dd>${esc(fileName)}${fileSha256 ? `, SHA-256 ${hex(fileSha256)}` : ''}</dd>
    <dt>Outside timestamp</dt><dd>${env.timestamp ? `${esc(utc(env.timestamp.time))}, ${esc(env.timestamp.tsa)}` : "none: the times come from the tester's own clock"}</dd>
    <dt>Tool</dt><dd>${esc([m.tool?.name, m.tool?.version].filter(Boolean).join(' '))}${m.tool?.engine ? `, ${esc(m.tool.engine)}` : ''}. Plain-code graders, no AI model in the harness or the verdict.</dd>
  </dl>
  </div>
  <div class="keep">
  <h2>Re-check it yourself, offline</h2>
  <p>The signed file holds the rule, every run's salted hash and the disclosed runs. Anyone can re-check it, re-grade the runs and recount the verdicts (Node 18 or later):</p>
  <pre>${recheck.map(esc).join('\n')}</pre>
  <p class="meta">This page is drawn from the signed file and is not signed itself. If the two differ, the file is the record.</p>
  </div>
  <p class="disclaimer">${self ? 'Self-tested: the developer ran this test and signed the file with their own key. FRAI did not run or review it. ' : ''}${esc(disclaimer)}</p>
  <div class="bottom"></div>
</td></tr></tbody>
</table>
</body>
</html>
`;
}
