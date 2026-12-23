// How the time to check a name grows with its length. In a file of its own because it takes longest,
// so it runs beside the other tests of the name check (text-safety.test.js), not before them.
import { performance } from 'node:perf_hooks';
import { expect, it } from 'vitest';
import { fraiNameReason } from '../src/index.js';

it('reads a long name in time that grows with its length, not its square (round 7 review)', () => {
  // A ratio, not a clock limit, so a busy machine cannot fail it (round 8 site, PN8-5): 8 times
  // the length takes about 8 times as long, a square would take about 64 times; the limit is 24.
  // The small and big names take turns, and the best of up to 5 of each counts. It stops as soon
  // as the ratio is under the limit, since more turns of the big name could only lower it. The
  // small name is timed 5 times before that, on both sides of the big one, so one slow turn of it
  // cannot hide a square. The sizes stay large on purpose: with 100 and 800 in place of 750 and
  // 6000, the last square found here (round 10, chains of short words) had a ratio of only 9.
  const LIMIT = 24;
  const ratio = (small, big) => {
    const time = (name) => {
      const t = performance.now();
      fraiNameReason(name);
      return performance.now() - t;
    };
    let a = Math.min(time(small), time(small), time(small));
    let b = Infinity;
    for (let k = 0; k < 5 && !(b / a < LIMIT); k++) {
      b = Math.min(b, time(big));
      a = Math.min(a, time(small), time(small));
    }
    return b / a;
  };
  const shapes = [(n) => 'Fraisse '.repeat(n), (n) => 'FRAISSE'.repeat(n), (n) => `${'Fraisse '.repeat(n)}Tested`, (n) => `${'Fraisse-'.repeat(n)}x`, (n) => 'FrAiFrAi'.repeat(n), (n) => `${'Fraisse '.repeat(n)}\u0422EST`, (n) => 'x '.repeat(n * 20), (n) => 'F\u0180A\u0180'.repeat(n * 10), (n) => `Fraisse ${'a'.repeat(n * 30)}tested`, (n) => `Fraisse ${'\ua4d4'.repeat(n * 8)}`, (n) => `${'\u0424\u042f\u0410\u0406 '.repeat(n)}`, (n) => 'ab '.repeat(n * 10), (n) => `${'Fr '.repeat(n * 10)}Tested`];
  for (const [i, shape] of shapes.entries()) expect(ratio(shape(750), shape(6000)), `shape ${i}`).toBeLessThan(LIMIT);
}, 60_000);
