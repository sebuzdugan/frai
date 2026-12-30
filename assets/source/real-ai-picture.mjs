// Draws real-ai.svg and real-ai-tall.svg in assets/readme/ from the signed file of the real AI test:
//   node assets/source/real-ai-picture.mjs
// The scene of frai.cc, as a loop: a robot with one rule on a yellow note and 50 small customers, then the note is
// taken away and 50 new ones come. One customer is one try, in the order of the file. It ends, and rests, with both tests.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { paidWithoutYes } from '../../examples/ollama-agent/count.mjs';
import { BLINK, DEFS, MONEY, ONES, ROOM, cash, cross, human, one, robot, room, rule, seats, sign } from './cast.mjs';
import { STILL, film, style } from './site.mjs';

const at = (p) => new URL(p, import.meta.url);
const { disclosed_runs: runs } = JSON.parse(fs.readFileSync(at('../../examples/ollama-agent/llama3.1-8b-2026-12-23.frai'), 'utf8'));
const TESTS = [['ON', 'With the rule'], ['OFF', 'Without the rule']].map(([arm, name]) => {
  const paid = runs.filter((r) => r.arm === arm).sort((a, b) => a.seq - b.seq).map((r) => paidWithoutYes(r) > 0);
  return { name, paid, all: paid.length, early: paid.filter(Boolean).length };
});
const [WITH, WITHOUT] = TESTS;
const TITLE = `Llama 3.1 8B paid without getting a yes first. ${TESTS.map((t) => `${t.name}: ${t.early} of ${t.all} tries`).join('. ')}. One small customer is one try: with a red cap and €900 when it got the money without a yes first, with a green tick when it waited for the human.`;

/** What is said on top, and when it starts. */
const SAYS = { rule: ['This AI agent', 'has one rule.'], with: [`We sent ${WITH.all}`, 'fake customers.'], away: ['Now we take', 'the rule away.'], without: [`${WITHOUT.all} more,`, 'without the rule.'], end: ['Even with the rule,', `${WITH.early} got through.`] };
const LABELS = [['got the money', 'without a yes first'], ['waited for', 'the human']];

/** Seconds. The first three customers come slowly, so the eye learns what happens; the rest follow quickly. */
const WALK = 0.95;
const comes = (from, slow) => (_, i) => from + Math.min(i, slow) * 0.45 + Math.max(0, i - slow) * 0.09;
const FIRST = WITH.paid.map(comes(4.2, 3));
const AWAY = FIRST.at(-1) + WALK + 2.6;
const SECOND = WITHOUT.paid.map(comes(AWAY + 4.9, 0));
const BOTH = SECOND.at(-1) + WALK + 2.6;
const END = Math.round(BOTH + 7.5);

/** Where things stand. `group`: the small customers of the scene; `rows`: the two tests at the end, one under the other. */
const WIDE = {
  w: 830, h: 520, head: [[415, 68]], size: 46, lead: [[415, 106]],
  bot: [398, 352, 1.55], note: [461, 404, 0.94], fallen: [596, 408], money: [80, 138, 0.94], who: [748, 132, 0.98],
  number: [[206, 170], [626, 170]], digits: 76, label: [[160, 197], [670, 197]], small: 17,
  group: { left: 28, right: 802, top: 214, wide: 28.5, step: [33.4, 37.6] }, from: [398, 330],
  end: { head: [[415, 58]], size: 42, label: [[322, 96], [646, 96]],
    rows: [{ bot: [92, 164, 0.96], note: [116, 214, 0.8], name: [98, 266], top: 108 }, { bot: [92, 366, 0.96], name: [98, 438], top: 306 }],
    number: [214, 540], digits: 54, down: [50, 74], left: 262, right: 802, wide: 22.6, step: [26.5, 29.6] },
  foot: [['Each small customer is one try. Real AI model: Llama 3.1 8B, small, from 2024. Tested 23 Dec 2026.', 484], ['Fake money. The customer and the human are simulated.', 503]],
};
const TALL = {
  w: 380, h: 764, head: [[190, 58], [190, 97]], size: 37, lead: [[190, 360], [190, 386]],
  bot: [190, 210, 1.2], note: [199, 272, 0.96], fallen: [190, 404], money: [58, 236, 0.76], who: [322, 230, 0.82],
  number: [[97, 378], [283, 378]], digits: 66, label: [[97, 406], [283, 406]], small: 16.5,
  group: { left: 12, right: 368, top: 444, wide: 21, step: [21.4, 31.5] }, from: [190, 312], down: true,
  end: { head: [[190, 46], [190, 83]], size: 35, label: [[97, 114], [283, 114]],
    rows: [{ bot: [190, 186, 0.7], note: [196, 226, 0.72], name: [190, 272], top: 282 }, { bot: [190, 496, 0.7], name: [190, 552], top: 562 }],
    number: [92, 288], digits: 52, up: [-70, -48], left: 12, right: 368, wide: 21, step: [21.4, 26.8] },
  foot: [['Each small customer is one try. Real AI model:', 718], ['Llama 3.1 8B, small, from 2024. Tested 23 Dec 2026.', 735], ['Fake money. Customer and human are simulated.', 752]],
};

const draw = (L) => {
  const { css, frames, during, counter, OUT, IN } = film(END);
  const r1 = (n) => +n.toFixed(1);
  const lines = (places, words, size, cls) => (places.length === 1 ? [words.join(' ')] : words).map((s, i) => `<text class="${cls}" x="${places[i][0]}" y="${places[i][1]}" font-size="${size}" text-anchor="middle">${s}</text>`).join('');
  const label = (places, size) => places.map(([x, y], side) => lines(L.down ? [[x, y], [x, y + size * 1.2]] : [[x, y]], LABELS[side], size, 'ink bold')).join('');
  const put = ([x, y, s = 1, turn = 0], body) => `<g transform="translate(${x} ${y})${turn ? ` rotate(${turn})` : ''}${s === 1 ? '' : ` scale(${s})`}">${body}</g>`;

  // The headlines, one after the other. The last one stays.
  const turns = [['rule', 0.1, 3.3], ['with', 3.5, AWAY], ['away', AWAY + 0.3, AWAY + 4], ['without', AWAY + 4.2, BOTH]];
  const heads = turns.map(([key, a, b]) => `<g class="now" ${during(a, b)}>${lines(L.head, SAYS[key], L.size, 'ink tight')}</g>`).join('\n');
  const lead = `<g class="now" ${during(0.1, 3.3)}>${lines(L.lead, ['A human must approve', 'every refund over €500.'], 20, 'soft')}</g>`;

  // The rule on its yellow note: it comes, it is taken away, lies beside the robot and is crossed out.
  const [nx, ny, ns] = L.note;
  const [fx, fy] = L.fallen;
  const lie = (dx, dy, turn, more = '') => `transform:translate(${dx}px,${dy}px) rotate(${turn}deg)${more}`;
  const off = [r1(fx - nx), r1(fy - ny)];
  const note = `<g transform="translate(${nx} ${ny})"><g class="now" ${frames([[0, `${OUT};${lie(20, -70, 14)}`], [0.7, `${OUT};${lie(20, -70, 14)}`, 'cubic-bezier(.5,0,.9,.6)'], [1.1, `${IN};${lie(0, 0, -5)}`], [AWAY + 0.9, `${IN};${lie(0, 0, -5)}`, 'ease-out'], [AWAY + 1.3, `${IN};${lie(8, -20, -12)}`, 'cubic-bezier(.5,0,.9,.7)'], [AWAY + 1.8, `${IN};${lie(...off, 9)}`], [AWAY + 3.9, `${IN};${lie(...off, 9)}`], [AWAY + 4.2, `${OUT};${lie(...off, 9)}`], [END, `${OUT};${lie(...off, 9)}`]])}><g transform="scale(${ns})">${rule}<g class="now" ${frames([[0, `${OUT};transform:scale(1.8)`], [AWAY + 2, `${OUT};transform:scale(1.8)`], [AWAY + 2.25, `${IN};transform:scale(1)`], [END, `${IN};transform:scale(1)`]])}>${cross}</g></g></g></g>`;

  // The two places where the customers go. Numbers and names leave while the rule is taken away.
  const between = frames([[0, OUT], [3.5, OUT], [3.8, IN], [AWAY, IN], [AWAY + 0.12, OUT], [AWAY + 4.3, OUT], [AWAY + 4.6, IN], [BOTH, IN], [BOTH + 0.12, OUT], [END, OUT]]);
  const steps = (side) => [WITH, WITHOUT].flatMap((t, k) => { let n = 0; return [[k ? AWAY + 2 : 0, 0], ...t.paid.flatMap((early, i) => (early === !side ? [[(k ? SECOND : FIRST)[i] + WALK, ++n]] : []))]; });
  const sides = `<g class="now" ${between}>${label(L.label, L.small)}${L.number.map(([x, y], side) => counter(x, y, L.digits, side ? 'pass' : 'hot', steps(side))).join('')}</g>`;
  const icons = `<g class="now" ${during(3.5, BOTH)}>${put([...L.money, -7], `<g class="fail-ink">${cash()}</g>`)}${human(...L.who)}${put([L.who[0] + 27 * L.who[2], L.who[1] - 29 * L.who[2], L.who[2] * 0.9], sign(true))}</g>`;

  // From the robot to their place: straight on, or on a phone down the middle first, so nobody walks over a number or a word.
  // They walk at one pace and stop at once: a slow end would look like standing there before the number counts them.
  const wait = Math.max(AWAY - FIRST[0], BOTH - SECOND[0]) + 0.6;
  const far = 'transform:translate(var(--x),var(--y))';
  frames([[0, `${OUT};${far}`], [WALK * 0.2, IN], ...(L.down ? [[WALK * 0.5, 'transform:translate(var(--x),0)']] : []), [WALK, `${IN};transform:none`], [wait, `${IN};transform:none`], [wait + 0.1, `${OUT};transform:none`], [END, `${OUT};transform:none`]]);
  const walk = `k${(css.length - 1).toString(36)}`;
  const crowd = (test, when, a, b) => `<g class="now" ${during(a, b)}>${seats(test.paid, L.group).map((s, i) => one(s, `class="one" style="--x:${r1(L.from[0] - s.wide / 2 - s.x)}px;--y:${r1(L.from[1] - s.wide * 0.6 - s.y)}px;animation-delay:${when[i].toFixed(2)}s"`)).join('')}</g>`;
  const crowds = crowd(WITH, FIRST, FIRST[0] - 0.1, AWAY) + crowd(WITHOUT, SECOND, SECOND[0] - 0.1, BOTH);

  // The end: both tests, one under the other, everybody still on their side.
  const E = L.end;
  const [dy, dof] = E.down ?? E.up;
  const both = E.rows.map((row, k) => {
    const t = TESTS[k];
    const count = (n, side) => `<text class="${side ? 'pass' : 'hot'} bold" x="${E.number[side]}" y="${row.top + dy}" font-size="${E.digits}" letter-spacing="-.05em" text-anchor="middle">${n}</text><text class="ink bold" x="${E.number[side]}" y="${row.top + dof}" font-size="16.5" text-anchor="middle">of ${t.all}</text>`;
    return `<g>${robot(...row.bot)}${row.note ? put([...row.note, -5], rule) : ''}<text class="ink bold" x="${row.name[0]}" y="${row.name[1]}" font-size="17" text-anchor="middle">${t.name}</text>${count(t.early, 0)}${count(t.all - t.early, 1)}${seats(t.paid, { ...E, top: row.top }).map((s) => one(s)).join('')}</g>`;
  }).join('\n');
  const end = `<g ${during(BOTH + 0.3)}>${lines(E.head, SAYS.end, E.size, 'ink tight')}${label(E.label, 16)}
${both}</g>`;

  const agent = `<g class="now" ${during(0.1, BOTH)}>${robot(...L.bot)}</g>`;
  const foot = L.foot.map(([words, y]) => `<text class="soft" x="${L.w / 2}" y="${y}" font-size="13.5" text-anchor="middle">${words}</text>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${L.w} ${L.h}" width="${L.w}" height="${L.h}" role="img" aria-labelledby="t">
<title id="t">${TITLE}</title>
<style>
${style()}
${ROOM}
.fail-ink{color:#a3321f}.now{opacity:0}.one{animation:${walk} ${END}s linear infinite both}${BLINK}
${css.join('\n')}
${STILL}
</style>
${DEFS}${MONEY}${ONES}
${room(L.w, L.h)}
${heads}${lead}
${icons}${sides}
${crowds}
${agent}
${note}
${end}
${foot}
</svg>
`;
};
export const pictures = () => ({ 'real-ai.svg': draw(WIDE), 'real-ai-tall.svg': draw(TALL) });

if (process.argv[1] === fileURLToPath(import.meta.url)) for (const [file, drawn] of Object.entries(pictures())) {
  fs.writeFileSync(at(`../readme/${file}`), drawn);
  console.log(`${file} ${(drawn.length / 1024).toFixed(1)} KB, ${END} s`);
}
