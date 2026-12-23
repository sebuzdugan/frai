/** sealEvidence never signs when a run to withhold is not among the results: it would stay in the file unnoticed. */
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runsNotFound, sealEvidence } from '../src/index.js';

const results = [{ pack: 'approvals', runs: { list: [{ run_id: 'a-1' }, { run_id: 'a-2' }] } }, { pack: 'audit-log', runs: { list: [{ run_id: 'l-1' }] } }];

describe('withhold', () => {
  it('names each run ID that no result has, once', () => {
    expect(runsNotFound(results, ['a-2', 'l-1'])).toEqual([]);
    expect(runsNotFound(results, ['a-3', 'a-1', 'x', 'a-3'])).toEqual(['a-3', 'x']);
    expect(runsNotFound(results, undefined)).toEqual([]);
  });
  it('sealEvidence throws before it signs', async () => {
    const file = JSON.parse(fs.readFileSync(new URL('../fixtures/self-tested.frai', import.meta.url)));
    const privatePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
    const seal = sealEvidence({ results: file.manifest.packs, runs: file.disclosed_runs, privatePem, issuer: { name: 'Ana' }, withhold: [file.disclosed_runs[0].run_id, 'no-such-run'] });
    await expect(seal).rejects.toThrow('nothing was signed: these runs to withhold are not in the results: no-such-run');
  });
});
