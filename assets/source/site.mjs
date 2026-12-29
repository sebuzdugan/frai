// The look of frai.cc for the README's pictures: its colours, its two fonts, its signs, and what moves them.
// The people and things are in cast.mjs.
// A picture in a README cannot load anything, so the fonts travel inside it: fonts/ holds the website's
// Inter (weight 500 to 600) and JetBrains Mono (500), cut down to the letters on a keyboard and € “ ” ‘ ’ · ×.
import fs from 'node:fs';

const font = (name, file, weight) => `@font-face{font-family:${name};font-weight:${weight};src:url(data:font/woff2;base64,${fs.readFileSync(new URL(`fonts/${file}.woff2`, import.meta.url)).toString('base64')}) format("woff2")}`;

/** One colour per role, as on the website, on the light card the pictures stand on (cast.mjs, ROOM). Only the black window has an edge of its own on a dark page. */
const C = { paper: '#fff', card: '#f4f6f4', ink: '#0f1210', soft: '#4d5550', track: '#b8bcb9', pass: '#1f6b48', fail: '#a3321f', hot: '#d13a20' };
const PAINT = ['paper', 'ink', 'soft', 'pass', 'fail', 'hot'].map((c) => `.${c}{fill:${C[c]}}`).join('')
  + `.track{fill:none;stroke:${C.track};stroke-width:3.5;stroke-linecap:round;stroke-linejoin:round}.thin{stroke:${C.track};stroke-width:1.5}.line-fail{stroke:${C.fail}}.line-paper{stroke:${C.paper}}.line-card{stroke:${C.card}}
.term{fill:#0f1210;stroke:#0f1210;stroke-width:1.5}@media (prefers-color-scheme:dark){.term{fill:#0c0e0d;stroke:#282d2a}}`;

/** What every picture's style begins with. `mono`: does it show code. */
export const style = ({ mono = false } = {}) => `${font('FraiInter', 'inter', '500 600')}
${mono ? `${font('FraiMono', 'jetbrains-mono', '500')}\n.mono{font-family:FraiMono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-weight:500;letter-spacing:0;white-space:pre}\n` : ''}text{font-family:FraiInter,-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;font-weight:500}
.bold{font-weight:600}.tight{font-weight:600;letter-spacing:-.02em}
${PAINT}`;

/** Colours on the black window, which stays black in both themes. */
export const TERM = { ink: '#eef1ef', soft: '#a7afaa', pass: '#6fc497', fail: '#f08a74' };

const at = (x, y, s, body, name = '') => `<g transform="translate(${x} ${y})${s === 1 ? '' : ` scale(${s})`}"${name ? ` class="${name}"` : ''}>${body}</g>`;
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
  /** `steps`: [second, declarations, easing to the next]. `how`: the easing of all the others. */
  const frames = (steps, how = 'linear') => {
    steps.forEach(([s], i) => { if (i && pc(s) <= pc(steps[i - 1][0])) throw new Error(`Two steps at ${pc(s)}%`); });
    const id = `k${css.length.toString(36)}`;
    css.push(`@keyframes ${id}{${steps.map(([s, d, e]) => `${pc(s)}%{${d}${e ? `;animation-timing-function:${e}` : ''}}`).join('')}}`);
    return `style="animation:${id} ${end}s ${how} infinite"`;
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
  /**
   * A number that counts up: `steps` are [second, number]. Its numbers stand under each other behind a window one
   * number high, which is what an <svg> in an <svg> is. 0 is an empty place, and the last step is the picture at rest.
   */
  const counter = (x, y, size, tone, steps) => {
    const [wide, gap, base] = [size * 1.7, Math.round(size * 1.2), Math.round(size * 0.82)];
    const seen = [...new Set(steps.map(([, n]) => n))].filter(Boolean);
    const up = (n) => (n ? -gap * n : 0);
    const moves = frames([[0, `transform:translateY(${up(steps[0][0] ? 0 : steps[0][1])}px)`], ...steps.filter(([s]) => s).map(([s, n]) => [s, `transform:translateY(${up(n)}px)`])], 'step-end');
    return `<svg x="${+(x - wide / 2).toFixed(1)}" y="${y - base}" width="${+wide.toFixed(1)}" height="${Math.round(size * 0.92)}"><g transform="translate(0 ${up(steps.at(-1)[1])})" ${moves}><text class="${tone} bold" font-size="${size}" letter-spacing="-.05em" text-anchor="middle">${seen.map((n) => `<tspan x="${+(wide / 2).toFixed(1)}" y="${base + gap * n}">${n}</tspan>`).join('')}</text></g></svg>`;
  };
  return { css, frames, during, pop, travel, counter, OUT, IN, LAST, END: end };
};
