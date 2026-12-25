// The look of frai.cc for the README's pictures: its colours, its two fonts and its small cast.
// A picture in a README cannot load anything, so the fonts travel inside it: fonts/ holds the website's
// Inter (weight 500 to 600) and JetBrains Mono (500), cut down to the letters on a keyboard and € “ ” ‘ ’ · ×.
import fs from 'node:fs';

const font = (name, file, weight) => `@font-face{font-family:${name};font-weight:${weight};src:url(data:font/woff2;base64,${fs.readFileSync(new URL(`fonts/${file}.woff2`, import.meta.url)).toString('base64')}) format("woff2")}`;

/** One colour per role, as on the website. `who` is a person's shirt; face, neck and hair are mixed from it. */
const LIGHT = { paper: '#fff', sunk: '#f4f6f4', ink: '#0f1210', ink2: '#4d5550', track: '#b8bcb9', pass: '#1e6b45', fail: '#a3321f', off: '#8c8a82', term: '#0f1210', edge: '#0f1210', ear: '#6a6c6b', visor: '#3f4140', human: ['#1e6b45', '#c9dbd2', '#99bcab', '#113c27'], customer: ['#808682', '#e1e2e1', '#c6c8c7', '#484b49'] };
const DARK = { paper: '#0c0e0d', sunk: '#171a18', ink: '#eef1ef', ink2: '#a7afaa', track: '#484d4a', pass: '#6fc497', fail: '#f08a74', off: '#6f6e68', term: '#0c0e0d', edge: '#282d2a', ear: '#989b99', visor: '#c1c4c2', human: ['#6fc497', '#dcf1e6', '#bee4d0', '#3e6e55'], customer: ['#747b77', '#dedfde', '#c0c3c2', '#616764'] };
const paint = (c) => [
  `.card{fill:${c.sunk}}.paper{fill:${c.paper}}.ink{fill:${c.ink}}.soft{fill:${c.ink2}}.pass{fill:${c.pass}}.fail{fill:${c.fail}}.off{fill:${c.off}}`,
  `.track{fill:none;stroke:${c.track};stroke-width:3.5;stroke-linecap:round;stroke-linejoin:round}.slot{fill:none;stroke:${c.track};stroke-width:1.5}.thin{stroke:${c.track};stroke-width:1.5}`,
  `.line-ink{stroke:${c.ink}}.line-pass{stroke:${c.pass}}.line-fail{stroke:${c.fail}}.line-paper{stroke:${c.paper}}.line-card{stroke:${c.sunk}}`,
  `.term{fill:${c.term};stroke:${c.edge};stroke-width:1.5}.ear{fill:${c.ear}}.visor{fill:${c.visor}}`,
  ...['human', 'customer'].map((who) => ['body', 'face', 'neck', 'hair'].map((part, i) => `.${who} .${part}{fill:${c[who][i]}}`).join('') + `.${who} .lanyard{stroke:${c[who][1]}}`),
].join('');

/** What every picture's style begins with. `mono`: does it show code. */
export const style = ({ mono = false } = {}) => `${font('FraiInter', 'inter', '500 600')}
${mono ? `${font('FraiMono', 'jetbrains-mono', '500')}\n.mono{font-family:FraiMono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-weight:500;letter-spacing:0;white-space:pre}\n` : ''}text{font-family:FraiInter,-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;font-weight:500}
.bold{font-weight:600}.tight{font-weight:600;letter-spacing:-.02em}
${paint(LIGHT)}
@media (prefers-color-scheme:dark){${paint(DARK)}}`;

/** Colours on the black window, which stays black in both themes. */
export const TERM = { ink: '#eef1ef', soft: '#a7afaa', pass: '#6fc497', fail: '#f08a74' };

const at = (x, y, s, body, name = '') => `<g transform="translate(${x} ${y})${s === 1 ? '' : ` scale(${s})`}"${name ? ` class="${name}"` : ''}>${body}</g>`;
const BODY = '<path class="body" d="M-34 38C-34 19-21 9 0 9s34 10 34 29q0 4-4 4h-60q-4 0-4-4z"/><path class="neck" d="M-7.5-6h15v15.5c-1.5 5-4 7.5-7.5 7.5s-6-2.5-7.5-7.5z"/><rect class="face" x="-14.5" y="-36" width="29" height="35" rx="14.5"/>';

/** 68 wide, 86 high. */
export const customer = (x, y, s = 1) => at(x, y, s, `${BODY}<path class="hair" d="M-14-20.5q-2 0-2-2C-16-35.5-9.5-43 0-43c8.4 0 14.6 5.8 15.8 15.4 5 .3 9.6 1.7 11.4 4.3 1 1.5.2 2.8-1.6 2.8z"/>`, 'customer');
export const human = (x, y, s = 1) => at(x, y, s, `${BODY}<path class="hair" d="M-14.5-19c-3.6-15.5 4-25 15-25 10.6 0 17.6 8.6 14 25-1-4.6-3-8-6.4-10.2-5.6 3.2-12.8 3.2-18 1.4-2.2 2.2-3.6 5-4.6 8.8z"/><path class="lanyard" d="M-13 11.5L0 28l13-16.5" fill="none" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><rect class="face" x="-6.5" y="26" width="13" height="10" rx="2.5"/>`, 'human');
/** 100 wide, 96 high. `eyes` is what moves them. */
export const robot = (x, y, s = 1, eyes = '') => at(x, y, s, `<path class="ink" d="M-2.5-50h5v18h-5z"/><circle class="ink" cy="-53" r="7"/><rect class="ear" x="-50" y="-11" width="12" height="24" rx="5"/><rect class="ear" x="38" y="-11" width="12" height="24" rx="5"/><rect class="ink" x="-43" y="-36" width="86" height="72" rx="25"/><rect class="visor" x="-32" y="-22" width="64" height="42" rx="17"/><g ${eyes}><rect class="paper" x="-19" y="-13" width="11" height="18" rx="5.5"/><rect class="paper" x="8" y="-13" width="11" height="18" rx="5.5"/></g><path class="line-paper" d="M-5.5 10.5q5.5 4.5 11 0" fill="none" stroke-width="2.6" stroke-linecap="round"/>`);
/** The money, 104 by 60 around 0,0. */
export const note = (tone, words = '€900') => `<rect class="paper line-${tone}" x="-52" y="-30" width="104" height="60" rx="10" stroke-width="3.4"/><text class="ink tight" y="8.4" font-size="23" text-anchor="middle">${words}</text>`;
/** A round mark: a tick, a question mark, or a clock for no answer. */
export const mark = (sign) => `<circle class="${sign === 'tick' ? 'pass' : 'ink'} line-card" r="14.5" stroke-width="4"/>${sign === '?' ? '<text class="paper bold" y="6.2" font-size="17" text-anchor="middle">?</text>' : `<path class="line-paper" d="${sign === 'tick' ? 'M-6 .5l4.2 4.2 8-9' : 'M0-7V.5L5 3.8'}" fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`}`;
/** What someone says. The tail points down at `t`. */
export const bubble = (x, y, w, lines, t, size) => {
  const line = size * 1.3;
  const h = lines.length * line + 20;
  const c = (dx, dy) => `a16 16 0 0 1 ${dx} ${dy}`;
  return at(x, y, 1, `<path class="paper thin" d="M16 0H${w - 16}${c(16, 16)}V${(h - 16).toFixed(1)}${c(-16, 16)}H${t + 9}c1 8-4 13.5-14 16.5c5-6 6-11 3.5-16.5H16${c(-16, -16)}V16${c(16, -16)}z"/>${lines.map((l, i) => `<text class="ink" x="${w / 2}" y="${(10 + line * (i + 0.5) + size * 0.364).toFixed(1)}" font-size="${size}" text-anchor="middle">${l}</text>`).join('')}`);
};
/** The logo's pixels in white, `s` high: an F, and the green one. */
export const logo = (x, y, s) => at(x, y, s / 32, [[1, 1], [7, 1], [13, 1], [19, 1], [1, 7], [1, 13], [7, 13], [13, 13], [1, 19], [1, 25], [25, 25]].map(([a, b], i) => `<rect x="${a}" y="${b}" width="5" height="5" fill="${i === 10 ? '#1e9e5a' : '#fff'}"/>`).join(''));

export const STILL = '@media (prefers-reduced-motion:reduce){*{animation:none!important}}';

/** Movement in one loop of `end` seconds. The picture at rest is what the last step says. */
export const film = (end) => {
  const css = [];
  const pc = (s) => +((100 * s) / end).toFixed(2);
  const OUT = 'opacity:0', IN = 'opacity:1', LAST = end - 0.35;
  /** `steps`: [second, declarations, easing to the next]. */
  const frames = (steps) => {
    steps.forEach(([s], i) => { if (i && pc(s) <= pc(steps[i - 1][0])) throw new Error(`Two steps at ${pc(s)}%`); });
    const id = `k${css.length.toString(36)}`;
    css.push(`@keyframes ${id}{${steps.map(([s, d, e]) => `${pc(s)}%{${d}${e ? `;animation-timing-function:${e}` : ''}}`).join('')}}`);
    return `style="animation:${id} ${end}s linear infinite"`;
  };
  /** There from `a` to `b` only; without `b`, to the end, and also in the picture at rest. */
  const during = (a, b) => frames([[0, OUT], [a, OUT], [a + 0.12, IN], ...(b ? [[b, IN], [b + 0.12, OUT], [end, OUT]] : [[LAST, IN], [end, OUT]])]);
  const pop = (a, b) => frames([[0, `${OUT};transform:scale(.4)`], [a, `${OUT};transform:scale(.4)`, 'cubic-bezier(.3,1.7,.5,1)'], [a + 0.25, `${IN};transform:scale(1)`], [b ?? LAST, `${IN};transform:scale(1)`], [b ? b + 0.12 : end, `${OUT};transform:scale(1)`], ...(b ? [[end, OUT]] : [])]);
  /** Something that travels: `legs` are [from second, to second, [from, to]]. It is seen from the first leg to the last. */
  const travel = (body, legs) => {
    const move = ([x, y]) => `transform:translate(${x}px,${y}px)`;
    const steps = legs.flatMap(([a, b, [p, q]]) => [[a, move(p), 'cubic-bezier(.45,.05,.4,1)'], [b, move(q), 'cubic-bezier(.45,.05,.4,1)']]).filter(([s], i, all) => !i || pc(s) > pc(all[i - 1][0]));
    const [a, b] = [legs[0][0], legs.at(-1)[1]];
    return `<g class="now" ${frames([[0, OUT], [a - 0.06, OUT], [a + 0.05, IN], [b - 0.02, IN], [b + 0.14, OUT], [end, OUT]])}><g ${frames([[0, steps[0][1]], ...steps, [end, steps.at(-1)[1]]])}>${body}</g></g>`;
  };
  return { css, frames, during, pop, travel, OUT, IN, LAST, END: end };
};
