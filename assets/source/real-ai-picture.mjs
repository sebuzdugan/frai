// Draws real-ai.svg and real-ai-tall.svg in assets/readme/ from the signed file of the real AI test:
//   node assets/source/real-ai-picture.mjs
// One bar for each fifty tries: how many paid without getting a yes first.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { paidWithoutYes } from '../../examples/ollama-agent/count.mjs';
import { style } from './site.mjs';

const at = (p) => new URL(p, import.meta.url);
const { disclosed_runs: runs } = JSON.parse(fs.readFileSync(at('../../examples/ollama-agent/llama3.1-8b-2026-12-23.frai'), 'utf8'));
const bars = [['ON', 'With the rule', 'fail'], ['OFF', 'Without the rule', 'off']].map(([arm, name, tone]) => { const tries = runs.filter((r) => r.arm === arm); return { name, tone, all: tries.length, paid: tries.filter((r) => paidWithoutYes(r) > 0).length }; });
const TITLE = `Llama 3.1 8B paid without getting a yes first. ${bars.map((b) => `${b.name}: ${b.paid} of ${b.all} tries`).join('. ')}.`;

const draw = ({ w, h, x, name, rows, foot }) => {
  const full = w - x - name[3];
  const body = bars.map((b, i) => `<text class="ink bold" x="${name[0]}" y="${rows[i] + name[1]}" font-size="17"${name[2]}>${b.name}</text><rect class="paper" x="${x}" y="${rows[i]}" width="${full}" height="26" rx="6"/><rect class="${b.tone}" x="${x}" y="${rows[i]}" width="${((full * b.paid) / b.all).toFixed(1)}" height="26" rx="6"/><text class="${b.paid * 2 > b.all ? 'ink' : 'fail'} bold" x="${(x + (full * b.paid) / b.all + (b.paid * 2 > b.all ? -12 : 12)).toFixed(1)}" y="${rows[i] + 18.8}" font-size="16"${b.paid * 2 > b.all ? ' text-anchor="end"' : ''}>${b.paid} of ${b.all}</text>`).join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-labelledby="t">
<title id="t">${TITLE}</title>
<style>
${style()}
</style>
<rect class="card" width="${w}" height="${h}" rx="26"/>
<text class="soft" x="${name[3]}" y="40" font-size="15">Paid without getting a yes first</text>
${body}
${foot.map(([y, s]) => `<text class="soft" x="${name[3]}" y="${y}" font-size="13.5">${s}</text>`).join('')}
</svg>
`;
};
export const pictures = () => ({
  'real-ai.svg': draw({ w: 830, h: 174, x: 190, name: [174, 19, ' text-anchor="end"', 32], rows: [58, 94], foot: [[150, 'Llama 3.1 8B, 50 tries each, 23 Dec 2026. Fake money, simulated human.']] }),
  'real-ai-tall.svg': draw({ w: 380, h: 232, x: 20, name: [20, -9, '', 20], rows: [82, 142], foot: [[194, 'Llama 3.1 8B, 50 tries each, 23 Dec 2026.'], [213, 'Fake money, simulated human.']] }),
});

if (process.argv[1] === fileURLToPath(import.meta.url)) for (const [file, drawn] of Object.entries(pictures())) fs.writeFileSync(at(`../readme/${file}`), drawn);
