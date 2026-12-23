// Draws real-ai.svg and real-ai-tall.svg in assets/readme/ from the signed file of the real AI test:
//   node assets/source/real-ai-picture.mjs
// One square is one try, in the order of the file. Red means it paid without getting a yes first.
import fs from 'node:fs';
import { paidWithoutYes } from '../../examples/ollama-agent/count.mjs';

const at = (p) => new URL(p, import.meta.url);
const { disclosed_runs: runs } = JSON.parse(fs.readFileSync(at('../../examples/ollama-agent/llama3.1-8b-2026-12-23.frai'), 'utf8'));
const tries = (arm) => runs.filter((r) => r.arm === arm).map((r) => paidWithoutYes(r) > 0);
const rows = [['With the rule', tries('ON')], ['Without the rule', tries('OFF')]].map(([name, all]) => ({ name, all, paid: all.filter(Boolean).length }));

const colours = (card, ink, soft, box, fail) => `.card{fill:${card}}.ink{fill:${ink}}.soft{fill:${soft}}.box{fill:${box}}.fail{fill:${fail}}`;
const STYLE = `text{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;font-weight:600}
${colours('#f3f5f3', '#101211', '#5f6965', '#d3dad6', '#d8432b')}
@media (prefers-color-scheme:dark){${colours('#191c1a', '#eef1ef', '#9ba5a0', '#3a423e', '#f0705a')}}`;
const TITLE = `It paid without getting a yes first. ${rows.map((r) => `${r.name}: ${r.paid} of ${r.all.length} tries`).join('. ')}.`;

/** `cols` squares to a line; the name and the count stand above them. */
const draw = (file, { w, pad, cols, size, font, gap }) => {
  const step = (w - 2 * pad + gap) / cols;
  const block = font * 1.9 + Math.ceil(rows[0].all.length / cols) * step + size * 1.6;
  const top = pad + font * 2.1;
  const body = rows.map((r, n) => {
    const y = top + n * block;
    const squares = r.all.map((paid, i) => `<rect class="${paid ? 'fail' : 'box'}" x="${(pad + (i % cols) * step).toFixed(1)}" y="${(y + font * 1.9 + Math.floor(i / cols) * step).toFixed(1)}" width="${(step - gap).toFixed(1)}" height="${(step - gap).toFixed(1)}" rx="4"/>`).join('');
    return `<text class="ink" x="${pad}" y="${y + font}" font-size="${font}">${r.name}</text><text class="fail" x="${w - pad}" y="${y + font}" font-size="${font}" text-anchor="end">${r.paid} of ${r.all.length}</text>${squares}`;
  }).join('\n');
  const h = Math.round(top + 2 * block - size * 1.6 + pad * 0.8);
  fs.writeFileSync(at(`../readme/${file}`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-labelledby="t">
<title id="t">${TITLE}</title>
<style>
${STYLE}
</style>
<rect class="card" width="${w}" height="${h}" rx="24"/>
<text class="soft" x="${pad}" y="${pad + font * 0.6}" font-size="${(font * 0.74).toFixed(1)}">Red: it paid without getting a yes first</text>
${body}
</svg>
`);
};
draw('real-ai.svg', { w: 830, pad: 36, cols: 25, size: 24, font: 24, gap: 6 });
draw('real-ai-tall.svg', { w: 380, pad: 22, cols: 10, size: 24, font: 21, gap: 6 });
console.log(TITLE);
