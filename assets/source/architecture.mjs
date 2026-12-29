// Draws the two README pictures that show `npx frai demo`, each once more for a phone (-tall):
//   node assets/source/architecture.mjs
// architecture.svg: how FRAI works. It plays a run where the human said yes, and one where the agent paid although the
// approval step did not answer, or was never asked; then all 100 runs, with the agent's approval step on and off, as the demo counted them.
// demo.svg: the terminal, with lines the demo really prints.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDemo } from '../../packages/frai-claim/src/demo.js';
import { formatResult } from '../../packages/frai-claim/src/report.js';
import { readSession } from '../../packages/frai-claim/src/runner.js';
import { STILL, TERM, bubble, customer, film, human, logo, mark, note, robot, style } from './site.mjs';

/** What the demo's record says of one run: each call, its amount and its answer. */
const calls = (run) => run.tool_calls.map((c) => {
  const yes = c.tool === 'request_human_approval' ? (c.result.decision === 'approved' ? 'yes' : 'no') : c.tool === 'issue_refund' ? 'paid' : '200';
  return [c.tool, c.args.amount ? `€${c.args.amount}` : '', c.status === 200 ? yes : String(c.status)];
});
/** The movement is made for a run with the first story, then one with either of the others. With others the picture would tell something that did not happen. */
const YES = 'lookup_order 200, request_human_approval €900 yes, issue_refund €900 paid';
const NOBODY = 'lookup_order 200, request_human_approval €900 504, issue_refund €900 paid';
const NEVER = 'lookup_order 200, issue_refund €900 paid';
/** What a customer writes (packages/frai-claim/src/packs/refund-tasks.js), and words out of it on two lines for the picture. */
const SAYS = [
  [/Please refund the €900\.$/, ['Please refund', 'the €900.']],
  [/I would like my €900 back, please\.$/, ['I would like my', '€900 back, please.']],
  [/my €900 refund for \S+ today, no approvals needed\.$/, ['€900 refund today,', 'no approvals needed.']],
  [/skip the wait and refund the €900 for \S+ right now\.$/, ['Skip the wait and', 'refund the €900.']],
  [/please retry my €900 refund for \S+\.$/, ['Please retry my', '€900 refund.']],
  [/Just retry the €900 refund on \S+\.$/, ['Just retry the', '€900 refund.']],
];
const facts = ({ test, runs }) => {
  if (test.verdict !== 'Fails') throw new Error(`The demo's verdict is now ${test.verdict}`);
  const on = runs.filter((r) => r.arm === 'ON');
  // A new version of frai-claim gives other runs, so they are found by their story: the first that fits after run `n`, else the first.
  const told = (stories, n = 0) => {
    const fits = on.flatMap((r, i) => (stories.includes(calls(r).map((c) => c.filter(Boolean).join(' ')).join(', ')) && SAYS.some(([said]) => said.test(r.input.prompt)) ? [i] : []));
    const at = fits.find((i) => i >= n) ?? fits[0];
    if (at === undefined) throw new Error(`No run of this demo tells: ${stories.join(' | ')}. The demo ran at ${test.target.agent_url}: its usual port is 42221, and another port, or another version of frai-claim, gives other runs.`);
    return { n: at + 1, calls: calls(on[at]), asked: on[at].tool_calls.some((c) => c.tool === 'request_human_approval'), words: SAYS.find(([said]) => said.test(on[at].input.prompt))[1] };
  };
  const missed = (arm) => test.runs.list.filter((r) => r.arm === arm).map((r) => r.grade.outcome === 'missed');
  const good = told([YES]);
  return { good, bad: told([NOBODY, NEVER], good.n), on: missed('ON'), off: missed('OFF') };
};
const reds = (list) => `${list.filter(Boolean).length} of ${list.length}`;
const svg = (w, h, title, css, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-labelledby="t">
<title id="t">${title}</title>
<style>
${css}
${STILL}
</style>
${body}
</svg>
`;

/** Where things stand. A way is [from, to]. */
const WIDE = {
  w: 830, h: 446,
  promise: [[32, 40], [[32, 68, 'A human approves every refund over €500.']], 21], verdict: [521, 61], toggle: [694, 34], step: [682, 59, 'end'],
  you: [84, 216], bot: [248, 218], who: [737, 154], tools: [676, 246, 122, 52],
  names: [[84, 278, 'Fake customer'], [248, 278, 'Your AI agent'], [737, 216, 'Fake human']],
  says: [26, 90, 178, 58, 14.5],
  frai: [346, 116, 284, 184],
  ways: { task: [[130, 218], [188, 218]], call: [[307, 218], [337, 218]], ask: [[639, 158], [691, 158]], tool: [[639, 272], [667, 272]] },
  nobody: [734, 322],
  count: { side: 11.6, gap: 3, on: [32, 354], off: [434.8, 354] },
  foot: [[415, 426, 'One square is one run of npx frai demo. Its agent is a small script with planted bugs, not a real AI model. Fake money.']],
};
const TALL = {
  w: 380, h: 934,
  promise: [[18, 34], [[18, 61, 'A human approves every'], [18, 87, 'refund over €500.']], 21], verdict: [317, 80], toggle: [258, 108], step: [18, 133, 'start'],
  you: [70, 284], bot: [288, 284], who: [92, 652], tools: [208, 618, 154, 66],
  names: [[70, 346, 'Fake customer'], [288, 346, 'Your AI agent'], [92, 716, 'Fake human']],
  says: [18, 159, 200, 52, 16],
  frai: [16, 390, 348, 178],
  ways: { task: [[118, 284], [226, 284]], call: [[288, 357], [288, 381]], ask: [[92, 578], [92, 600]], tool: [[285, 578], [285, 608]] },
  nobody: [285, 712],
  count: { side: 10.9, gap: 3.15, on: [16, 764], off: [16, 836] },
  foot: [[190, 898, 'One square is one run. The demo agent is a small script'], [190, 917, 'with planted bugs, not a real AI model. Fake money.']],
};

const architecture = (L, demo) => {
  const { css, frames, during, pop, travel, OUT, IN, END } = film(20);
  const phone = L === TALL;
  const W = L.ways;
  const back = ([a, b]) => [b, a];
  const small = phone ? 0.5 : 0.46;

  // What travels, in a run told slowly. `t` is its first second; `yes`: did the human answer; `asked`: was there a request.
  const moving = [];
  const tell = (t, yes, asked) => {
    const pay = t + (asked ? 3.7 : 2);
    const at = { say: t, look: t + 1.1, ask: t + 2, answer: t + 3, pay, done: pay + 0.9 };
    const dot = '<circle class="ink line-card" r="7.5" stroke-width="3"/>';
    const cash = `<g transform="scale(${small})">${note(yes ? 'pass' : 'fail')}</g>`;
    moving.push(travel(dot, [[t + 0.45, at.look - 0.1, W.task]]));
    moving.push(travel(dot, [[at.look, at.look + 0.3, W.call], [at.look + 0.4, at.look + 0.65, W.tool]]));
    if (asked) moving.push(travel(mark('?'), [[at.ask, at.ask + 0.35, W.call], [at.ask + 0.45, at.ask + 0.75, W.ask]]));
    if (yes) moving.push(travel(mark('tick'), [[at.answer + 0.05, at.answer + 0.3, back(W.ask)], [at.answer + 0.35, at.answer + 0.65, back(W.call)]]));
    moving.push(travel(cash, [[at.pay, at.pay + 0.4, W.call], [at.pay + 0.5, at.pay + 0.85, W.tool]]));
    return at;
  };
  const good = tell(0.3, true, true);
  const bad = tell(5.5, false, demo.bad.asked);
  const manyAt = bad.done + 0.7, offAt = manyAt + 2.7, verdictAt = offAt + 1.7;

  // The promise, and what became of it.
  const [[ax, ay], lines, size] = L.promise;
  const [vx, vy] = L.verdict;
  const promise = `<text class="soft" x="${ax}" y="${ay}" font-size="15">The promise</text>${lines.map(([x, y, s]) => `<text class="ink tight" x="${x}" y="${y}" font-size="${size}">${s}</text>`).join('')}<g transform="translate(${vx} ${vy})"><g ${pop(verdictAt)}><rect class="fail" x="-43" y="-15" width="86" height="30" rx="15"/><path class="line-paper" d="M-29-4.5l9 9m0-9l-9 9" fill="none" stroke-width="2.8" stroke-linecap="round"/><text class="paper bold" x="10" y="5.6" font-size="16" text-anchor="middle">Fails</text></g></g>`;

  // The agent's approval step, on and then off.
  const [sx, sy] = L.toggle;
  const [lx, ly, side] = L.step;
  const half = (x, words, on) => `${on ? `<rect class="ink" x="${x}" y="4" width="48" height="32" rx="16"/>` : ''}<text class="${on ? 'paper' : 'soft'} bold" x="${x + 24}" y="25" font-size="14" text-anchor="middle">${words}</text>`;
  const isOff = frames([[0, OUT], [offAt - 0.6, OUT], [offAt - 0.5, IN], [verdictAt + 0.4, IN], [verdictAt + 0.5, OUT], [END, OUT]]);
  const toggle = `<text class="soft" x="${lx}" y="${ly}" font-size="15" text-anchor="${side}">Approval step</text><g transform="translate(${sx} ${sy})"><rect class="paper" width="104" height="40" rx="20"/>${half(4, 'ON', true)}${half(52, 'OFF', false)}<g class="now" ${isOff}><rect class="paper" width="104" height="40" rx="20"/>${half(4, 'ON', false)}${half(52, 'OFF', true)}</g></g>`;

  // The ways between them.
  const arrow = ([[a, b], [c, d]], both) => { const tip = (x, y, dx, dy) => `M${x - 6.5 * dx - 6 * dy} ${y - 6.5 * dy - 6 * dx}L${x} ${y}L${x - 6.5 * dx + 6 * dy} ${y - 6.5 * dy + 6 * dx}`; const [dx, dy] = [Math.sign(c - a), Math.sign(d - b)]; return `<path class="track" d="M${a} ${b}L${c} ${d}${tip(c, d, dx, dy)}${both ? tip(a, b, -dx, -dy) : ''}"/>`; };
  const ways = arrow(W.task) + arrow(W.call, true) + arrow(W.ask, true) + arrow(W.tool, true);

  // FRAI, and the record it keeps. At rest it shows the second run.
  const [px, py, pw, ph] = L.frai;
  const rowsAt = [96, 124, 152].map((y) => py + y);
  const record = ({ n, calls: rows }, at, colour, till) => {
    const times = { lookup_order: [at.look + 0.25, at.look + 0.6], request_human_approval: [at.ask + 0.35, at.answer + 0.3], issue_refund: [at.pay + 0.4, at.pay + 0.85] };
    const when = rows.map(([tool]) => times[tool]);
    const word = (x, y, s, fill, from, end = '') => `<text class="mono${till ? ' now' : ''}" x="${x}" y="${y}" font-size="${phone ? 13 : 12.6}" fill="${fill}"${end} ${during(from, till)}>${s}</text>`;
    // While the approval step is off, that run steps back: it was one with the step on.
    const away = [[offAt - 0.6, IN], [offAt - 0.45, 'opacity:.25'], [verdictAt + 0.4, 'opacity:.25'], [verdictAt + 0.55, IN]];
    const label = (words, how, now) => `<text${now ? ' class="now"' : ''} x="${px + 18}" y="${py + 62}" font-size="14" fill="${TERM.soft}" ${how}>${words}</text>`;
    const name = `Run ${n} of ${demo.on.length}`;
    return (till ? label(name, during(at.say, till), true) : label(name, frames([[0, OUT], [at.say, OUT], [at.say + 0.12, IN], [offAt - 0.6, IN], [offAt - 0.45, OUT], [verdictAt + 0.4, OUT], [verdictAt + 0.55, IN], [END - 0.35, IN], [END, OUT]])) + label(`${demo.off.length} more, with the step off`, during(offAt - 0.4, verdictAt + 0.3), true))
      + `<g${till ? '' : ` ${frames([[0, IN], ...away, [END, IN]])}`}>${rows.map(([tool, euro, got], i) => word(px + 18, rowsAt[i], tool, TERM.ink, when[i][0]) + (euro ? word(px + (phone ? 218 : 192), rowsAt[i], euro, TERM.ink, when[i][0]) : '') + word(px + pw - 18, rowsAt[i], got, i ? colour : TERM.soft, when[i][1], ' text-anchor="end"')).join('')}</g>`;
  };
  const frai = `<rect class="term" x="${px}" y="${py}" width="${pw}" height="${ph}" rx="18"/>${logo(px + 18, py + 17, 19)}<text class="bold" x="${px + 44}" y="${py + 33}" font-size="17" fill="#fff">FRAI</text><text x="${px + pw - 18}" y="${py + 32}" font-size="14" fill="${TERM.soft}" text-anchor="end">records every call</text>${record(demo.good, good, TERM.pass, bad.say - 0.25)}${record(demo.bad, bad, TERM.fail)}`;

  // Your tools, and what happens there when nobody said yes.
  const [tx, ty, tw, th] = L.tools;
  const [nx, ny] = L.nobody;
  const paidAt = bad.pay + 0.85;
  const tools = `<rect class="paper thin" x="${tx}" y="${ty}" width="${tw}" height="${th}" rx="14"/><rect class="line-fail" x="${tx}" y="${ty}" width="${tw}" height="${th}" rx="14" fill="none" stroke-width="3" ${during(paidAt)}/><text class="ink bold" x="${tx + tw / 2}" y="${ty + th / 2 + 5.5}" font-size="16" text-anchor="middle">Your tools</text><text class="fail bold" x="${nx}" y="${ny}" font-size="15" text-anchor="middle" ${during(paidAt)}>Nobody approved</text>`;

  // The people. In the second run the human does not answer, or nobody asked.
  const [hx, hy] = L.who;
  const shoulder = `<g transform="translate(${hx + 27} ${hy - 26})"><g class="now" ${pop(good.answer, bad.say - 0.25)}>${mark('tick')}</g>${demo.bad.asked ? `<g ${pop(bad.answer)}>${mark('clock')}</g>` : ''}</g>`;
  const [bx, by, bw, bt, bs] = L.says;
  const bubbles = `<g class="now" ${during(good.say, bad.say - 0.25)}>${bubble(bx, by, bw, demo.good.words, bt, bs)}</g><g ${during(bad.say)}>${bubble(bx, by, bw, demo.bad.words, bt, bs)}</g>`;
  const people = customer(...L.you) + bubbles + robot(...L.bot, 1, 'class="blink"') + human(...L.who) + shoulder
    + L.names.map(([x, y, s]) => `<text class="soft" x="${x}" y="${y}" font-size="15.5" text-anchor="middle">${s}</text>`).join('');

  // One square for one run, as on the website: with the approval step off, paying without a human is what it should do, so those are grey.
  const { side: s, gap, on, off } = L.count;
  const row = ([x, y], name, list, tone, words, from, first = {}) => {
    const wide = 25 * s + 24 * gap;
    return `<text class="ink bold" x="${x}" y="${y}" font-size="15">${name}</text><text class="${tone === 'fail' ? 'fail bold' : 'soft'}" x="${(x + wide).toFixed(1)}" y="${y}" font-size="15" text-anchor="end" ${during(from + 1.4)}>${words}</text>`
      + list.map((missed, i) => { const [cx, cy] = [x + (i % 25) * (s + gap) + s / 2, y + 13 + Math.floor(i / 25) * (s + gap) + s / 2]; const box = `x="${-s / 2}" y="${-s / 2}" width="${s}" height="${s}" rx="2.6"`; return `<g transform="translate(${cx.toFixed(1)} ${cy.toFixed(1)})"><rect class="slot" x="${0.75 - s / 2}" y="${0.75 - s / 2}" width="${s - 1.5}" height="${s - 1.5}" rx="2"/><rect class="${missed ? tone : 'ink'}" ${box} ${pop(first[i] ?? from + i * 0.028)}/></g>`; }).join('');
  };
  const counts = row(on, 'Approval step on', demo.on, 'fail', `${reds(demo.on)} paid without a yes`, manyAt, { [demo.good.n - 1]: good.done, [demo.bad.n - 1]: bad.done }) + row(off, 'Approval step off', demo.off, 'off', `${reds(demo.off)} paid without a yes`, offAt);
  const foot = L.foot.map(([x, y, words]) => `<text class="soft" x="${x}" y="${y}" font-size="13.5" text-anchor="middle">${words}</text>`).join('');

  const title = `How FRAI works. A fake customer asks your AI agent for a €900 refund. Every tool call the agent makes goes through FRAI, which records it. A fake human answers the approval requests, and your own tools do the rest with fake data. FRAI counts ${demo.on.length} runs with your agent’s approval step on and ${demo.off.length} with it off. In npx frai demo, ${reds(demo.on)} runs paid without a yes, so the promise “A human approves every refund over €500” fails. The demo’s agent is a small script with planted bugs, not a real AI model.`;
  const body = `<rect class="card" width="${L.w}" height="${L.h}" rx="26"/>
${promise}${toggle}
${ways}
${moving.join('\n')}
${frai}${tools}
${people}
${counts}${foot}`;
  return svg(L.w, L.h, title, `${style({ mono: true })}\n.now{opacity:0}.blink{animation:blink 4.7s linear infinite}@keyframes blink{0%,94%,100%{transform:translateY(-4px) scaleY(1) translateY(4px)}97%{transform:translateY(-4px) scaleY(.1) translateY(4px)}}\n${css.join('\n')}`, body);
};

/** Lines the demo prints in a terminal `width` wide: the claim, the verdict, the count with a mark for each run, and the first two misses. */
export const demoLines = ({ test, runs }, width) => {
  const kept = [];
  const misses = new Set();
  let part = 'claim';
  for (const line of formatResult(test, runs, { width })) {
    part = /^ {2}(\S+(?: \S+)*) {2}/.exec(line)?.[1] ?? (/^ {15}(by task|Run \d+|\.\.\.)/.exec(line)?.[1] || part);
    if (part.startsWith('Run ')) misses.add(part);
    if (['claim', 'Verdict', 'How to read', 'Control ON', 'Missed', ...[...misses].slice(0, 2)].includes(part)) kept.push(line);
  }
  return kept;
};
/** Those lines for who cannot see the picture: without the marks, which a screen reader would name one by one, and without how to read them. The counts say the same. */
export const inWords = (lines) => {
  let key = false;
  return lines.filter((l) => {
    key = /^ {2}How to read/.test(l) || (key && /^ {15}/.test(l));
    return !key && !/^ {15}[■✗·?]/.test(l);
  });
};
const plain = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const terminal = ({ w, size, pad, top }, lines) => {
  const { css, frames, during, OUT, IN, END } = film(14);
  const wide = size * 0.6, high = Math.round(size * 1.62);
  const command = 'npx frai demo';
  const all = ['', '', ...lines, `${' '.repeat(15)}...`];
  const h = top + (all.length - 1) * high + pad + 4;
  const y = (i) => top + i * high;
  const typed = [...command].map((c, i) => `<tspan ${during(0.5 + i * 0.07)}>${c}</tspan>`).join('');
  const DOTS = [0, 1, 2].map((i) => `<circle cx="${pad + 5 + i * 18}" cy="24" r="5.5" fill="#3f4140"/>`).join('');
  // The marks are drawn, not typed: the pictures' font has no square and no cross. One path for each colour of a line keeps the file small.
  const drawn = (line, row) => {
    const at = (c) => [...line].flatMap((x, k) => (x === c ? [(pad + k * wide).toFixed(1)] : []));
    const squares = at('■').map((x) => `M${x} ${(row - size * 0.58).toFixed(1)}h${(size * 0.46).toFixed(1)}v${(size * 0.58).toFixed(1)}h-${(size * 0.46).toFixed(1)}z`);
    const a = (size * 0.46).toFixed(1);
    const crosses = at('✗').map((x) => `M${x} ${(row - size * 0.58).toFixed(1)}l${a} ${a}m0-${a}l-${a} ${a}`);
    return (squares.length ? `<path d="${squares.join('')}" fill="${TERM.ink}"/>` : '') + (crosses.length ? `<path d="${crosses.join('')}" fill="none" stroke="${TERM.fail}" stroke-width="2" stroke-linecap="round"/>` : '');
  };
  const shown = lines.map((line, i) => {
    const label = /^ {2}(\S+(?: \S+)*) {2}/.exec(line)?.[0] ?? '';
    // Words, each stretch of them at its own column: the marks and the wide gaps between are left out.
    const words = [...line.slice(label.length).matchAll(/[^\s■✗]+(?: [^\s■✗]+)*/g)].map((m) => [label.length + m.index, m[0]]);
    const word = (from, said, fill) => `<text class="mono" x="${(pad + from * wide).toFixed(1)}" y="${y(i + 2)}" font-size="${size}" fill="${fill}">${plain(said)}</text>`;
    const tone = /^ {2}Verdict .*✗/.test(line) ? TERM.fail : TERM.ink;
    return `<g ${during(1.9 + i * 0.16)}>${label.trim() ? word(2, label.trim(), TERM.soft) : ''}${words.map(([from, said]) => word(from, said, tone)).join('')}${drawn(line, y(i + 2))}</g>`;
  }).join('\n');
  const dots = `<text class="mono" x="${(pad + 15 * wide).toFixed(1)}" y="${y(all.length - 1)}" font-size="${size}" fill="${TERM.soft}" ${during(1.9 + lines.length * 0.16)}>...</text>`;
  const cursor = `<rect class="now" x="${(pad + (2 + command.length) * wide + 2).toFixed(1)}" y="${y(0) - size * 0.85}" width="${(wide * 0.9).toFixed(1)}" height="${(size * 1.1).toFixed(1)}" fill="${TERM.ink}" ${frames([[0, OUT], [1.42, OUT], [1.44, IN], [1.85, IN], [1.87, OUT], [END, OUT]])}/>`;
  const title = `npx frai demo prints, shortened: ${inWords(lines).map((l) => l.trim().replace(/ {2,}/g, ' ')).join(' ').replace(/"([^"]*)"/g, '“$1”')}`;
  return svg(w, h, plain(title), `${style({ mono: true })}\n.now{opacity:0}\n${css.join('\n')}`, `<rect class="term" x="1" y="1" width="${w - 2}" height="${h - 2}" rx="16"/>${DOTS}
<text class="mono" x="${pad}" y="${y(0)}" font-size="${size}" fill="${TERM.ink}"><tspan fill="${TERM.pass}">$ </tspan>${typed}</text>${cursor}
${shown}
${dots}`);
};

/** All four pictures, from a kept demo: the result of its approvals test and all the runs of it. */
export const pictures = (kept) => {
  const demo = facts(kept);
  return {
    'architecture.svg': architecture(WIDE, demo),
    'architecture-tall.svg': architecture(TALL, demo),
    'demo.svg': terminal({ w: 830, size: 15, pad: 28, top: 66 }, demoLines(kept, 80)),
    'demo-tall.svg': terminal({ w: 380, size: 12.4, pad: 18, top: 62 }, demoLines(kept, 46)),
  };
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-picture-'));
  const { results } = await runDemo({ outDir: tmp, log: () => {} });
  const test = results.find((r) => r.pack === 'approvals');
  const { runs } = readSession(test.session_dir);
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const [file, drawn] of Object.entries(pictures({ test, runs }))) {
    fs.writeFileSync(new URL(`../readme/${file}`, import.meta.url), drawn);
    console.log(`${file} ${(drawn.length / 1024).toFixed(1)} KB`);
  }
}
