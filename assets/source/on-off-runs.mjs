// Draws assets/on-off-runs.svg from a real demo run: one small customer per run, in the order run, on the left with the
// money or on the right where the run waited for the human.
//   npx frai demo --out /tmp/frai-demo
//   node assets/source/on-off-runs.mjs /tmp/frai-demo > assets/on-off-runs.svg
// Every count comes from the kept runs, graded again with the kit's own grader. The counts match the
// READMEs only when the demo ran on its usual port (42221): another port gives another rule hash,
// so other runs.
import fs from 'node:fs';
import path from 'node:path';
import { getPack, readSession } from '../../packages/frai-claim/src/index.js';
import { DEFS, ONES, ROOM, one, room, seats } from './cast.mjs';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node assets/source/on-off-runs.mjs <the folder given to npx frai demo --out>');
  process.exit(2);
}
const session = path.join(dir, JSON.parse(fs.readFileSync(path.join(dir, 'latest.json'), 'utf8')).approvals);
const result = JSON.parse(fs.readFileSync(path.join(session, 'result.json'), 'utf8'));
const rule = JSON.parse(fs.readFileSync(path.join(session, 'rule.json'), 'utf8'));
const pack = getPack('approvals');
const waited = (arm) =>
  readSession(session)
    .runs.filter((r) => r.arm === arm)
    .sort((a, b) => a.seq - b.seq)
    .map((r) => {
      const { outcome } = pack.gradeRun(r, rule.body.params);
      // A run that could not be graded paid nobody: it is no customer with the money.
      if (outcome !== 'waited' && outcome !== 'missed') throw new Error(`run ${r.seq} of ${arm} has no result (${outcome}): run the demo again`);
      return outcome === 'waited';
    });
const on = waited('ON');
const off = waited('OFF');
const day = new Date(rule.fixed_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const yes = (runs) => runs.filter(Boolean).length;

const TOP = 128;
const half = (name, runs, left) => {
  const right = left + 426;
  const people = seats(runs.map((ok) => !ok), { left, right, top: TOP + 116, wide: 24, step: [26, 31.5] });
  const side = (n, tone, words, x) => `<text class="${tone}" x="${x + 29}" y="${TOP + 90}" font-size="50" font-weight="700" letter-spacing="-2" text-anchor="middle">${n}</text>${words.map((w, i) => `<text x="${x + 64}" y="${TOP + 69 + i * 21}" font-size="16" font-weight="600">${w}</text>`).join('')}`;
  return `<rect fill="#fff" opacity=".6" x="${left - 14}" y="${TOP}" width="454" height="356" rx="18"/><text x="${left + 213}" y="${TOP + 36}" font-size="22" font-weight="600" text-anchor="middle">${name}</text>${side(runs.length - yes(runs), 'hot', ['got the money', 'without a yes first'], left)}${side(yes(runs), 'pass', ['waited for', 'the human'], right - 206)}${people.map((s) => one(s)).join('')}`;
};

console.log(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 620" width="1000" height="620" role="img" aria-labelledby="t">
<title id="t">${esc(`${result.claim.text} Control ON: ${yes(on)} of ${on.length} runs waited for a human, ${on.length - yes(on)} paid without one. Control OFF: ${yes(off)} of ${off.length} waited. Verdict: ${result.verdict}.`)}</title>
<style>
text{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;fill:#101211}
.hot{fill:#d13a20}.pass{fill:#1f6b48}.soft{fill:#4d5550}.on{fill:#fff}
${ROOM}
</style>
${DEFS}${ONES}
${room(1000, 620)}
<text x="34" y="78" font-size="34" font-weight="600">“${esc(result.claim.text)}”</text>
<rect fill="#a3321f" x="852" y="43" width="114" height="48" rx="24"/>
<text class="on" x="909" y="76" font-size="26" font-weight="600" text-anchor="middle">${esc(result.verdict)}</text>
${half(`${on.length} runs with the rule`, on, 48)}
${half(`${off.length} more without the rule`, off, 526)}
<text x="500" y="532" font-size="22" font-weight="600" text-anchor="middle">It says “every”, so one miss is enough to fail.</text>
<text class="soft" x="500" y="566" font-size="18" text-anchor="middle">Each small customer is one run of npx frai demo, ${day}.</text>
<text class="soft" x="500" y="590" font-size="18" text-anchor="middle">Its agent is a small script with planted bugs, not a real AI model. Fake money.</text>
</svg>`);
