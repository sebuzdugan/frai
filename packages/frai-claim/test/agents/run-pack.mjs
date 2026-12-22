#!/usr/bin/env node
/**
 * Runs one pack as its own process, for tests that need a real process (two tests at once, or
 * Ctrl-C part way). Prints one JSON line: {ok, verdict} or {ok:false, name, stage, reasons, message}.
 * Run: node test/agents/run-pack.mjs <permit.json> <outDir> <pack> <runs_per_arm>
 */
import fs from 'node:fs';
import { getPack, runPack } from '../../src/index.js';

const [permitFile, outDir, packId, runs] = process.argv.slice(2);
try {
  const permit = JSON.parse(fs.readFileSync(permitFile, 'utf8'));
  const r = await runPack({ permit, pack: getPack(packId), overrides: { runs_per_arm: Number(runs) }, seed: 7, outDir, onEvent: (e) => e.type === 'run' && process.stdout.write(`run ${e.run?.run_id ?? ''}\n`) });
  console.log(JSON.stringify({ ok: true, verdict: r.verdict }));
} catch (e) {
  console.log(JSON.stringify({ ok: false, name: e.name, stage: e.stage ?? null, reasons: e.reasons ?? null, message: e.message }));
}
