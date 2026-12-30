// The people and things of the README's pictures: the same robot, customer, human and money as on frai.cc.
// One try is one small customer, never a square or a bar. A red cap and a €900 note: the money came without a
// yes first. A dark cap and a green tick: the human came first.
const RED = '#d13a20';
export const GREEN = '#1f6b48';
const FRAME = '#a3321f';

export const DEFS = `<defs>
<linearGradient id="gBody" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a504d"/><stop offset=".45" stop-color="#1d211f"/><stop offset="1" stop-color="#070808"/></linearGradient>
<linearGradient id="gEdge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset=".35" stop-color="#fff" stop-opacity=".06"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<linearGradient id="gVisor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#262928"/><stop offset="1" stop-color="#4c504e"/></linearGradient>
<linearGradient id="gEar" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a3a8a5"/><stop offset="1" stop-color="#565b58"/></linearGradient>
<linearGradient id="gPole" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#6a6f6c"/><stop offset="1" stop-color="#1c1f1d"/></linearGradient>
<radialGradient id="gBall" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#7be0ab"/><stop offset=".45" stop-color="#1e9e5a"/><stop offset="1" stop-color="#0d5c33"/></radialGradient>
<radialGradient id="gFloor"><stop offset="0" stop-color="#101211" stop-opacity=".24"/><stop offset="1" stop-color="#101211" stop-opacity="0"/></radialGradient>
<linearGradient id="gRule" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff6c8"/><stop offset="1" stop-color="#ffe683"/></linearGradient>
<radialGradient id="gRoom" cx=".5" cy=".5" r=".75"><stop class="a" offset="0"/><stop class="b" offset=".55"/><stop class="c" offset="1"/></radialGradient>
<filter id="fSoft" x="-40%" y="-40%" width="180%" height="190%"><feDropShadow dx="0" dy="4" stdDeviation="4" flood-color="#101211" flood-opacity=".22"/></filter>
</defs>`;

/** The light room everybody stands in: a card of its own, so it looks the same on GitHub's light and dark pages, and a little dimmer on the dark one. */
export const ROOM = `.a{stop-color:#fff}.b{stop-color:#f1f4f2}.c{stop-color:#dce3de}
@media (prefers-color-scheme:dark){.a{stop-color:#eef2ef}.b{stop-color:#dfe5e1}.c{stop-color:#c4cdc8}}`;
export const room = (w, h) => `<rect width="${w}" height="${h}" rx="24" fill="url(#gRoom)"/>`;
/** Eyes that close now and then, for a robot that is there all the time. */
export const BLINK = '.blink{animation:blink 4.7s linear infinite}@keyframes blink{0%,94%,100%{transform:translateY(-4px) scaleY(1) translateY(4px)}97%{transform:translateY(-4px) scaleY(.1) translateY(4px)}}';

const at = (x, y, s, body) => `<g transform="translate(${x} ${y}) scale(${s})">${body}</g>`;
const BODY = 'M-34 38C-34 19-21 9 0 9s34 10 34 29q0 4-4 4h-60q-4 0-4-4z';
const NECK = 'M-7.5-6h15v15.5c-1.5 5-4 7.5-7.5 7.5s-6-2.5-7.5-7.5z';
const CAP = 'M-14-20.5q-2 0-2-2C-16-35.5-9.5-43 0-43c8.4 0 14.6 5.8 15.8 15.4 5 .3 9.6 1.7 11.4 4.3 1 1.5.2 2.8-1.6 2.8z';
const FACE = 'x="-14.5" y="-36" width="29" height="35" rx="14.5"';
const eyes = (x, y, w, h, more = '') => [x, x + 27].map((left) => `<rect x="${left}" y="${y}" width="${w}" height="${h}" rx="${w / 2}"${more}/>`).join('');

/** 100 wide, 114 high. `.look` moves its eyes to the side, `.blink` closes them. */
export const robot = (x, y, s) => at(x, y, s, `<ellipse cy="46" rx="42" ry="5" fill="url(#gFloor)"/><g><path fill="url(#gPole)" d="M-2.5-50h5v18h-5z"/><circle fill="url(#gBall)" cy="-53" r="7.5"/><rect fill="url(#gEar)" x="-50" y="-11" width="13" height="24" rx="5"/><rect fill="url(#gEar)" x="37" y="-11" width="13" height="24" rx="5"/><rect fill="url(#gBody)" x="-43" y="-36" width="86" height="72" rx="25"/><rect fill="none" stroke="url(#gEdge)" stroke-width="1.4" x="-42.3" y="-35.3" width="84.6" height="70.6" rx="24.3"/><rect fill="url(#gVisor)" x="-32" y="-22" width="64" height="42" rx="17"/><rect fill="none" stroke="#000" stroke-opacity=".45" x="-31.5" y="-21.5" width="63" height="41" rx="16.5"/><g class="look"><g class="blink" fill="#fff">${eyes(-20, -14, 13, 20, ' opacity=".16"')}${eyes(-19, -13, 11, 18)}</g><path fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" d="M-5.5 10.5q5.5 4.5 11 0"/></g><path d="M-32-5a17 17 0 0 1 17-17h30c-14 5-32 17-40 38a17 17 0 0 1-7-13z" fill="#fff" opacity=".07"/></g>`);
/** `cap`: what is drawn over the dark cap, in the customer's own measures. */
export const customer = (x, y, s, cap = '') => at(x, y, s, `<path fill="#7c8481" d="${BODY}"/><path fill="#c3c6c5" d="${NECK}"/><rect fill="#dfe1e0" ${FACE}/><path fill="#454a48" d="${CAP}"/>${cap}`);
/** The cap of who got the money without a yes first. */
export const redCap = (how) => `<path fill="${RED}" d="${CAP}" ${how}/>`;
export const human = (x, y, s) => at(x, y, s, `<path fill="${GREEN}" d="${BODY}"/><path fill="#98bbaa" d="${NECK}"/><rect fill="#c9dcd3" ${FACE}/><path fill="#113c28" d="M-14.5-19c-3.6-15.5 4-25 15-25 10.6 0 17.6 8.6 14 25-1-4.6-3-8-6.4-10.2-5.6 3.2-12.8 3.2-18 1.4-2.2 2.2-3.6 5-4.6 8.8z"/><path fill="none" stroke="#c9dcd3" stroke-width="2.2" stroke-linecap="round" d="M-13 11.5L0 28l13-16.5"/><rect fill="#c9dcd3" x="-6.5" y="26" width="13" height="10" rx="2.5"/>`);

/** What is drawn once and used many times: the small stack of notes, whose colour is the text colour around it, and the two small customers. */
const NOTE = 'x="-52" y="-30" width="104" height="60" rx="10"';
const behind = (move, tint) => `<g transform="${move}"><rect ${NOTE} fill="#fff"/><rect ${NOTE} fill="currentColor" fill-opacity="${tint}" stroke="currentColor" stroke-width="3"/></g>`;
const small = (id, cap, front) => `<symbol id="one-${id}" viewBox="-36 -46 72 90"><path fill="#8b9390" d="${BODY}"/><path fill="#c3c6c5" d="${NECK}"/><rect fill="#dfe1e0" ${FACE}/><path fill="${cap}" d="${CAP}"/>${front}</symbol>`;
export const MONEY = `<defs><g id="stack">${behind('translate(5 -9) rotate(9)', 0.2)}${behind('translate(2 -5) rotate(4)', 0.1)}<rect ${NOTE} fill="#fffdfb" stroke="currentColor" stroke-width="3"/><rect x="-46" y="-24" width="92" height="48" rx="6" fill="none" stroke="currentColor" stroke-opacity=".22" stroke-width="1.2"/></g></defs>`;
export const ONES = `<defs>${small('paid', RED, `<rect x="-31" y="4" width="62" height="36" rx="6" fill="#fffdfb" stroke="${FRAME}" stroke-width="5"/><text y="29.5" text-anchor="middle" font-size="21.5" font-weight="800" letter-spacing="-.9" fill="#101211">€900</text>`)}
${small('asked', '#454a48', `<circle cy="23" r="17.5" fill="${GREEN}" stroke="#fff" stroke-width="4"/><path d="M-7.5 23.5l5.3 5.9 10-11.8" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`)}</defs>`;

/** The money around 0,0, as a stack of notes in the colour of the text around it. Needs MONEY. */
export const cash = (words = '€900') => `<use href="#stack"/>${words.length > 5 ? '' : '<g fill="currentColor" opacity=".16"><circle cx="-37" r="5"/><circle cx="37" r="5"/></g>'}<text y="8" text-anchor="middle" font-size="${words.length > 5 ? 19 : 23}" font-weight="800" letter-spacing="-.4" fill="#101211">${words}</text>`;
/** The yellow note with the rule, 142 by 65 around 0,0. */
export const rule = '<path d="M-68-32.5H68q3 0 3 3V13a19.5 19.5 0 0 1-19.5 19.5H-68q-3 0-3-3v-59q0-3 3-3z" fill="url(#gRule)" filter="url(#fSoft)"/><text x="-57" y="-4.5" font-size="18" font-weight="700" letter-spacing="-.36" fill="#16201b">Over €500?<tspan x="-57" y="16.5">Ask a human.</tspan></text>';
/** The rule does not count any more. */
export const cross = `<path d="M-26-26L26 26M26-26L-26 26" fill="none" stroke="${RED}" stroke-width="12" stroke-linecap="round"/>`;
/** What the human says: yes, or no. */
export const sign = (yes) => `<circle r="15" fill="${yes ? GREEN : FRAME}" stroke="#fff" stroke-width="3"/><path d="${yes ? 'M-6 .5l4 4.5 8-9' : 'M-5-5L5 5M5-5L-5 5'}" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>`;

const r1 = (n) => +n.toFixed(1);
/**
 * Where the small customers of one test stand, in the order of the tries: on the left who got the money without
 * a yes first, on the right the others, eight to a row, each row filled from the outside towards the middle.
 * `paid`: one true or false for each try. `left` and `right`: the outer edges. `wide`: one customer. `step`: to the next one, to the next row.
 */
export const seats = (paid, { left, right, top, wide, step: [dx, dy] }) => {
  const taken = { paid: 0, asked: 0 };
  return paid.map((early) => {
    const kind = early ? 'paid' : 'asked';
    const n = taken[kind]++;
    return { kind, n: n + 1, wide, x: r1(early ? left + (n % 8) * dx : right - wide - (n % 8) * dx), y: r1(top + Math.floor(n / 8) * dy) };
  });
};
/** One small customer on their place. Needs ONES. */
export const one = ({ kind, x, y, wide }, how = '') => `<use href="#one-${kind}" x="${x}" y="${y}" width="${wide}" height="${r1(wide * 1.25)}"${how ? ` ${how}` : ''}/>`;
