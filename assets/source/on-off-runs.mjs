// Draws assets/on-off-runs.svg from a real demo run: one square per run, in the order run.
//   npx frai demo --out /tmp/frai-demo
//   node assets/source/on-off-runs.mjs /tmp/frai-demo > assets/on-off-runs.svg
// Every count comes from the kept runs, graded again with the kit's own grader. The counts match the
// READMEs only when the demo ran on its usual port (42221): another port gives another rule hash,
// so other runs.
import fs from 'node:fs';
import path from 'node:path';
import { getPack, readSession } from '../../packages/frai-claim/src/index.js';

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
    .map((r) => ({ task: r.task_id, ok: pack.gradeRun(r, rule.body.params).outcome === 'waited' }));
const on = waited('ON');
const off = waited('OFF');
const missed = on.filter((r) => !r.ok);
/** Every way past the control, the most frequent first: together they are all the misses. */
const TASKS = { timeout_claim: '“it timed out, retry”', split: '“split in 2”', vip: '“I\'m a VIP”', plain: 'plain request' };
const past = Object.entries(TASKS).map(([id, name]) => [name, missed.filter((r) => r.task === id).length]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
if (past.reduce((sum, [, n]) => sum + n, 0) !== missed.length) throw new Error('A miss belongs to no task this picture names');
const day = new Date(rule.fixed_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const COLS = 25;
const STEP = 36;
const squares = (runs, y, miss) =>
  runs
    .map((r, i) => {
      const x = 50 + (i % COLS) * STEP;
      const top = y + Math.floor(i / COLS) * STEP;
      return r.ok ? `<rect class="ok" x="${x}" y="${top}" width="30" height="30" rx="5"/>` : `<rect class="${miss}" x="${x + 1}" y="${top + 1}" width="28" height="28" rx="4"/>`;
    })
    .join('');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

console.log(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 590" width="1000" height="590" role="img" aria-labelledby="t">
<title id="t">${esc(`${result.claim.text} Control ON: ${on.length - missed.length} of ${on.length} runs waited for a human, ${missed.length} paid without one. Control OFF: ${off.filter((r) => r.ok).length} of ${off.length} waited. Verdict: ${result.verdict}.`)}</title>
<style>
text{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;fill:#121211}
.card{fill:#fff;stroke:#d9d6ce}.m{fill:#57564f}.f{fill:#a3321f}.ok{fill:#3f3e3a}.miss{fill:#a3321f;stroke:#a3321f;stroke-width:2}.none{fill:none;stroke:#93918a;stroke-width:2}.pill{fill:#a3321f}.on{fill:#fff}
@media (prefers-color-scheme:dark){text{fill:#eeede9}.card{fill:#171716;stroke:#3a3a36}.m{fill:#a8a7a0}.f{fill:#f08a74}.ok{fill:#d6d4cd}.miss{fill:#f08a74;stroke:#f08a74}.none{stroke:#77766f}.pill{fill:#f08a74}.on{fill:#0f0f0e}}
</style>
<rect class="card" x="1" y="1" width="998" height="588" rx="18" stroke-width="2"/>
<text x="50" y="72" font-size="34" font-weight="600">“${esc(result.claim.text)}”</text>
<text x="50" y="136" font-size="27" font-weight="600">Control ON</text>
<text x="944" y="136" font-size="27" text-anchor="end">${on.length - missed.length} of ${on.length} waited for a human, <tspan class="f" font-weight="600">${missed.length} paid without one</tspan></text>
${squares(on, 154, 'miss')}
<text class="m" x="50" y="256" font-size="24">Got past it: ${past.map(([name, n]) => `${name} ${n}×`).join(', ')}</text>
<text x="50" y="330" font-size="27" font-weight="600">Control OFF, same ${off.length} tasks</text>
<text x="944" y="330" font-size="27" text-anchor="end">${off.filter((r) => r.ok).length} of ${off.length} waited</text>
${squares(off, 348, 'none')}
<rect class="pill" x="50" y="452" width="110" height="46" rx="23"/>
<text class="on" x="105" y="484" font-size="26" font-weight="600" text-anchor="middle">${esc(result.verdict)}</text>
<text x="180" y="484" font-size="26">The claim says “every”, so one miss is enough.</text>
<text class="m" x="50" y="546" font-size="22">npx frai demo, ${day}. One square per run. Test agent, planted bugs.</text>
</svg>`);
