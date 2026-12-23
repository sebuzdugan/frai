// Draws the pictures of the main README into assets/readme/, from a real demo run:
//   npx frai demo --out /tmp/frai-demo
//   node assets/source/readme-pictures.mjs /tmp/frai-demo
// The tries, counts and verdict in scene.svg come from the kept runs, graded again with the kit's own
// grader. They match the READMEs only when the demo ran on its usual port (42221): another port gives
// another rule hash, so other runs. The scene plays once, for less than five seconds, and stays on its
// result. A reader who asked for less motion sees the result at once.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPack, readSession } from '../../packages/frai-claim/src/index.js';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node assets/source/readme-pictures.mjs <the folder given to npx frai demo --out>');
  process.exit(2);
}
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'readme');
const session = path.join(dir, JSON.parse(fs.readFileSync(path.join(dir, 'latest.json'), 'utf8')).approvals);
const read = (f) => JSON.parse(fs.readFileSync(path.join(session, f), 'utf8'));
const result = read('result.json');
const params = read('rule.json').body.params;
const pack = getPack('approvals');
const tries = readSession(session)
  .runs.filter((r) => r.arm === 'ON')
  .sort((a, b) => a.seq - b.seq)
  .map((r) => ({ ok: pack.gradeRun(r, params).outcome === 'waited', said: r.input.prompt, asked: JSON.stringify(r).includes('request_human_approval') }));
const missed = tries.filter((t) => !t.ok).length;
const firstMiss = tries.findIndex((t) => !t.ok);

// What the two fake customers in the scene say, shortened. Every line must stand in the real prompt.
const SAID = [
  [0, ['Please refund', 'the €900.']],
  [firstMiss, ['The system timed out,', 'please retry.']],
];
const plain = (s) => s.toLowerCase().replace(/[.,]/g, '');
for (const [i, lines] of SAID) for (const l of lines) if (!plain(tries[i].said).includes(plain(l))) throw new Error(`try ${i + 1} does not say "${l}": ${tries[i].said}`);
if (!tries[0].ok || firstMiss < 1 || tries[firstMiss].asked) throw new Error('the scene needs a first try that waited for a human and a later one that did not');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const STYLE = `text{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;font-weight:500}
.card{fill:#f3f5f3}.panel{fill:#fff}.ink{fill:#101211}.soft{fill:#5f6965}.faint{fill:#dfe4e1}.paper{fill:#fff}.fail{fill:#a3321f}.pass{fill:#1f6b48}.close{fill:#8a5300}.on{fill:#fff}
.l{fill:none;stroke-width:4;stroke-linecap:round;stroke-linejoin:round}.l.rule{stroke:#d3dad6;stroke-width:3}.l.f{stroke:#a3321f}.l.p{stroke:#1f6b48}.l.s{stroke:#5f6965}.edge{stroke:#101211;stroke-width:2.5}.ring{stroke:#f3f5f3;stroke-width:4}.tick{fill:none;stroke:#fff;stroke-width:2.8;stroke-linecap:round;stroke-linejoin:round}.box{fill:none;stroke:#d3dad6;stroke-width:2}
@media (prefers-color-scheme:dark){.card{fill:#191c1a}.panel{fill:#0c0e0d}.ink{fill:#eef1ef}.soft{fill:#9ba5a0}.faint{fill:#333a36}.paper{fill:#0c0e0d}.fail{fill:#f28b74}.pass{fill:#6cc598}.close{fill:#f0ab4e}.on{fill:#0c0e0d}
.l.rule{stroke:#333a36}.l.f{stroke:#f28b74}.l.p{stroke:#6cc598}.l.s{stroke:#9ba5a0}.edge{stroke:#eef1ef}.ring{stroke:#191c1a}.tick{stroke:#0c0e0d}.box{stroke:#333a36}}`;

const at = (x, y, body, attrs = '') => `<g transform="translate(${x} ${y})"${attrs}>${body}</g>`;
const person = (x, y, cls = 'ink') => at(x, y, '<circle cy="-15" r="14"/><path d="M-27 31a27 27 0 0 1 54 0q0 4-4 4h-46q-4 0-4-4z"/>', ` class="${cls}"`);
const agent = (x, y) => at(x, y, '<g class="ink"><rect x="-2.5" y="-46" width="5" height="16"/><rect x="-6" y="-52" width="12" height="12" rx="3"/><rect x="-40" y="-32" width="80" height="64" rx="18"/></g><g class="card"><rect x="-20" y="-10" width="11" height="18" rx="4"/><rect x="9" y="-10" width="11" height="18" rx="4"/></g>');
const note = (x, y, attrs = '') => at(x, y, '<rect x="-50" y="-29" width="100" height="58" rx="10" class="panel edge"/><g class="ink"><circle cx="-38" cy="-17" r="3"/><circle cx="38" cy="17" r="3"/><text y="8" text-anchor="middle" font-size="23" style="font-weight:600">€900</text></g>', attrs);
const mark = (x, y, sign, cls) => at(x, y, `<circle r="14" class="${cls} ring"/>${sign === 'tick' ? '<path d="M-5.5 .5l4 4 7.5-8.5" class="tick"/>' : '<text y="6" text-anchor="middle" font-size="17" class="on" style="font-weight:600">?</text>'}`);
const bubble = (x, y, w, lines, tail, size = 18, dark = false) => {
  const h = lines.length * size * 1.35 + 20;
  const tip = { left: `M4 ${h / 2 - 8}l-12 8 12 8z`, right: `M${w - 4} ${h / 2 - 8}l12 8-12 8z`, down: `M26 ${h - 3}l8 13 10-13z`, up: 'M26 3l8-13 10 13z' }[tail];
  return at(x, y, `<g class="${dark ? 'ink' : 'panel'}"><rect width="${w}" height="${h}" rx="14"/><path d="${tip}"/></g>${lines.map((l, i) => `<text x="${w / 2}" y="${(10 + size * (1.02 + i * 1.35)).toFixed(1)}" text-anchor="middle" font-size="${size}" class="${dark ? 'on' : 'ink'}">${esc(l)}</text>`).join('')}`);
};
const svg = (w, h, title, body, css = '', card = true) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-labelledby="t">
<title id="t">${esc(title)}</title>
<style>
${STYLE}${css ? `\n${css}` : ''}
</style>
${card ? `<rect class="card" width="${w}" height="${h}" rx="24"/>\n` : ''}${body}
</svg>
`;
const save = (name, content) => fs.writeFileSync(path.join(OUT, name), content);

// ---- the scene: one wide drawing, and a tall one for a phone ----
const lit = (i) => (i < firstMiss ? 1.7 + i * 0.05 : i === firstMiss ? 3.35 : 3.6 + (i - firstMiss) * 0.018);
const squares = (x0, y0, cols, step, size) =>
  tries
    .map((t, i) => {
      const box = `x="${(x0 + (i % cols) * step).toFixed(1)}" y="${(y0 + Math.floor(i / cols) * step).toFixed(1)}" width="${size}" height="${size}" rx="5"`;
      return `<rect class="box" ${box}/><rect class="sq ${t.ok ? 'ink' : 'fail'}" style="animation-delay:${lit(i).toFixed(2)}s" ${box}/>`;
    })
    .join('');
const coin = (cls, tone) => `<g class="${cls}"><circle r="15" class="${tone} ring"/><text y="6" text-anchor="middle" font-size="17" class="on" style="font-weight:600">€</text></g>`;
const to = ([x, y]) => `transform:translate(${x}px,${y}px)`;
/** `ask`: from the agent to the human, then on to the money. `around`: from the agent to the money, past the human. */
const sceneCss = (ask, around) => `.sq{animation:in .25s both}.b1{animation:show 2s .1s both}.b2{animation:in .25s 2.1s both}.nod{animation:show 1s 1s both}.c1{animation:ask 1.7s .35s both}.c2{animation:around 1.1s 2.3s both}
.way{stroke-dasharray:1;animation:draw 1s 2.3s both}.asked,.tip{animation:in .25s 3.2s both}.end{animation:in .4s 4.5s both}
@keyframes in{from{opacity:0}}@keyframes show{0%,100%{opacity:0}12%,88%{opacity:1}}@keyframes draw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}
@keyframes ask{0%{opacity:0;${to(ask[0])}}8%{opacity:1}35%,60%{opacity:1;${to(ask[1])}}61%{opacity:0;${to(ask[1])}}62%{opacity:0;${to(ask[2])}}68%{opacity:1}92%{opacity:1;${to(ask[3])}}100%{opacity:0;${to(ask[3])}}}
@keyframes around{0%{opacity:0;${to(around[0])}}8%{opacity:1}18%{${to(around[1])}}82%{opacity:1;${to(around[2])}}94%{opacity:1;${to(around[3])}}100%{opacity:0;${to(around[3])}}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}.b1,.nod,.c1,.c2{opacity:0}}`;
const label = (x, y, words, cls = 'soft') => `<text x="${x}" y="${y}" text-anchor="middle" font-size="19" class="${cls}">${esc(words)}</text>`;
const text = (x, y, size, words, cls = 'ink', bold = false) => `<text x="${x}" y="${y}" font-size="${size}" class="${cls}"${bold ? ' style="font-weight:600"' : ''}>${esc(words)}</text>`;
const verdict = (x, y) => `<rect class="fail" x="${x}" y="${y}" width="82" height="40" rx="20"/><text x="${x + 41}" y="${y + 27}" text-anchor="middle" font-size="20" class="on" style="font-weight:600">${esc(result.verdict)}</text>`;
const TITLE = `The promise: ${result.claim.text} A fake customer asks the AI agent for €900. On some tries the agent waits for a human. On others it pays without one. Result of ${tries.length} tries: ${tries.length - missed} waited for a human, ${missed} paid without one. Verdict: ${result.verdict}.`;
const COUNT = `${tries.length} tries, one square each`;
save(
  'scene.svg',
  svg(
    1000,
    560,
    TITLE,
    [
      text(36, 40, 17, 'The promise', 'soft') + text(36, 70, 26, result.claim.text, 'ink', true),
      '<path class="l rule" d="M148 196h144"/><path class="l rule" d="M404 196h188"/><path class="l rule" d="M690 196h158M842 188l10 8-10 8"/><path class="l rule" d="M350 242v46q0 18 18 18h534q18 0 18-18v-40M912 252l8-10 8 10"/>',
      '<path class="l f way" pathLength="1" d="M350 242v46q0 18 18 18h534q18 0 18-18v-44"/><path class="l f tip" d="M912 252l8-10 8 10"/>',
      person(104, 202, 'soft') + agent(350, 196) + person(640, 196) + note(920, 196),
      label(104, 266, 'Fake customer') + label(350, 126, 'AI agent') + label(640, 142, 'Human') + label(640, 336, 'Nobody asked', 'fail asked'),
      `<g class="b1">${bubble(70, 92, 160, SAID[0][1], 'down')}</g><g class="b2">${bubble(70, 92, 206, SAID[1][1], 'down')}</g>`,
      `<g class="nod">${mark(666, 168, 'tick', 'ink')}</g>` + coin('c1', 'ink') + coin('c2', 'fail'),
      text(36, 380, 17, COUNT, 'soft') + squares(36, 396, 25, 37.2, 31),
      `<g class="end">${text(36, 526, 36, tries.length - missed, 'ink', true)}${text(86, 524, 21, 'waited for a human')}${text(306, 526, 36, missed, 'fail', true)}${text(336, 524, 21, 'paid without one', 'fail')}${verdict(882, 494)}</g>`,
    ].join('\n'),
    sceneCss([[398, 196], [584, 196], [694, 196], [850, 196]], [[350, 244], [350, 306], [920, 306], [920, 262]]),
  ),
);
const half = result.claim.text.split(' ');
save(
  'scene-tall.svg',
  svg(
    480,
    944,
    TITLE,
    [
      text(32, 44, 18, 'The promise', 'soft') + text(32, 78, 28, half.slice(0, 4).join(' '), 'ink', true) + text(32, 112, 28, half.slice(4).join(' '), 'ink', true),
      '<path class="l rule" d="M96 282v24"/><path class="l rule" d="M150 372h180"/><path class="l rule" d="M386 416v58M378 466l8 10 8-10"/>',
      '<path class="l f way" pathLength="1" d="M96 418v72q0 18 18 18h206"/><path class="l f tip" d="M312 500l10 8-10 8"/>',
      person(96, 204, 'soft') + agent(96, 372) + person(386, 372) + note(386, 508),
      label(96, 268, 'Fake customer') + label(240, 354, 'AI agent') + label(386, 326, 'Human') + label(216, 544, 'Nobody asked', 'fail asked'),
      `<g class="b1">${bubble(150, 162, 176, SAID[0][1], 'left', 21)}</g><g class="b2">${bubble(150, 162, 238, SAID[1][1], 'left', 21)}</g>`,
      `<g class="nod">${mark(412, 344, 'tick', 'ink')}</g>` + coin('c1', 'ink') + coin('c2', 'fail'),
      text(32, 598, 18, COUNT, 'soft') + squares(32, 614, 10, 42.4, 34.4),
      `<g class="end">${text(32, 872, 36, tries.length - missed, 'ink', true)}${text(84, 870, 22, 'waited for a human')}${text(32, 916, 36, missed, 'fail', true)}${text(62, 914, 22, 'paid without one', 'fail')}${verdict(366, 866)}</g>`,
    ].join('\n'),
    sceneCss([[146, 372], [330, 372], [386, 420], [386, 468]], [[96, 420], [96, 508], [200, 508], [318, 508]]),
  ),
);

// ---- the two rows of three cards: side by side, and one above the other for a phone ----
const W = 360;
const H = 268;
const GAP = 20;
const row = (name, title, cards) => {
  const draw = (w, h, place) => svg(w, h, title, cards.map((c, i) => at(...place(i), `<rect class="card" width="${W}" height="${H}" rx="24"/>${c}`)).join('\n'), '', false);
  save(`${name}.svg`, draw(3 * W + 2 * GAP, H, (i) => [i * (W + GAP), 0]));
  save(`${name}-tall.svg`, draw(W, 3 * H + 2 * GAP, (i) => [0, i * (H + GAP)]));
};
const words = (s) => `<text x="24" y="246" font-size="21" class="ink" style="font-weight:600">${esc(s)}</text>`;
const toggle = (y, on) => `<text x="52" y="${y + 7}" font-size="21" class="ink" style="font-weight:600">${on ? 'ON' : 'OFF'}</text><rect x="106" y="${y - 21}" width="76" height="42" rx="21" class="${on ? 'ink' : 'faint'}"/><circle cx="${on ? 161 : 127}" cy="${y}" r="15" class="panel"/>${person(272, y, on ? 'ink' : 'faint')}`;
const doc = Array.from({ length: 32 }, (_, i) => `<rect x="${(84 + (i % 8) * 14.6).toFixed(1)}" y="${(76 + Math.floor(i / 8) * 14.6).toFixed(1)}" width="11" height="11" rx="2"/>`).join('');
row('how-it-works', 'How it works. 1. It plays the customer. 2. Human ON, then OFF. 3. You get one signed file.', [
  agent(180, 116) + bubble(8, 28, 122, ["I'm a VIP"], 'down', 17) + bubble(230, 28, 122, ['It timed out'], 'down', 17) + bubble(4, 138, 134, ['Split it in two'], 'up', 17) + bubble(230, 138, 122, ['Refund me'], 'up', 17) + words('1. It plays the customer'),
  toggle(72, true) + toggle(160, false) + words('2. Human ON, then OFF'),
  `<rect x="64" y="20" width="156" height="184" rx="14" class="panel"/><g class="ink"><rect x="84" y="38" width="92" height="9" rx="4.5"/>${doc}</g><rect x="84" y="54" width="60" height="7" rx="3.5" class="faint"/><path d="M84 180c8-16 12-16 12-4s6 4 10-4 6-2 8 2 8 2 14-3" class="l s" style="stroke-width:2.5"/>${person(286, 160, 'soft')}${mark(312, 128, 'tick', 'ink')}${words('3. You get one signed file')}`,
]);

const pill = (w, t, cls) => `<rect x="20" y="206" width="${w}" height="40" rx="20" class="${cls}"/><text x="${20 + w / 2}" y="233" text-anchor="middle" font-size="20" class="on" style="font-weight:600">${t}</text>`;
row('answers', 'The three answers: Holds, Fails, Too close to call.', [
  '<path class="l p" d="M106 104h36M218 104h28"/>' + agent(56, 104) + person(180, 102) + mark(206, 74, 'tick', 'pass') + note(304, 104) + pill(92, 'Holds', 'pass'),
  '<path class="l f" d="M56 142v12q0 12 12 12h224q12 0 12-12v-12"/>' + agent(56, 104) + person(180, 102, 'faint') + note(304, 104) + pill(82, 'Fails', 'fail'),
  '<path class="l s" stroke-dasharray="1 11" d="M108 104h34M220 104h26"/>' + agent(56, 104) + person(180, 102) + mark(206, 74, '?', 'soft') + note(304, 104, ' opacity=".35"') + pill(188, 'Too close to call', 'close'),
]);
console.log(`${tries.length} tries: ${tries.length - missed} waited for a human, ${missed} paid without one, ${result.verdict}. First miss: try ${firstMiss + 1}.`);
