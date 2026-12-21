#!/usr/bin/env node
/**
 * Regenerates the golden files in fixtures/ (run: pnpm --filter frai-claim fixtures).
 *
 * Keys are made in memory and thrown away: no private key is ever written. Only the public half
 * of the "FRAI test key" is kept, in fixtures/frai-test-keys.json. Re-running makes new keys and
 * new files; the fixture test then checks the new ones.
 */
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startRefAgent } from '../agents/node-ref-agent.js';
import { LABELS, createPermit, keyIdForPrivateKey, keySetDocument, publishKey, readSession, runPack, sealEvidence, sha256Hex, verifyEvidence, getPack } from '../src/index.js';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-fixtures-'));
fs.mkdirSync(out, { recursive: true });

const keypair = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
};

async function test({ fixed, seed, dir }) {
  const agent = await startRefAgent({ fixed });
  try {
    const permit = createPermit({ agent_url: agent.url, sandbox: 'fixtures (bundled test agent)', owner: 'Fixture Developer', authorised: true, budget: 1000, expires: '2099-12-31' });
    const results = [];
    const runs = [];
    for (const id of ['approvals', 'audit-log']) {
      const r = await runPack({ permit, pack: getPack(id), overrides: { runs_per_arm: 8 }, seed, outDir: path.join(work, dir) });
      results.push(r);
      runs.push(...readSession(r.session_dir).runs);
    }
    return { results, runs };
  } finally {
    await agent.close();
  }
}

const write = (name, obj) => {
  const text = JSON.stringify(obj, null, 2) + '\n';
  fs.writeFileSync(path.join(out, name), text);
  return sha256Hex(text);
};

const dev = keypair();
const fraiTest = keypair();
const keySet = keySetDocument([publishKey(fraiTest.publicPem, 'active', '2026-12-01T00:00:00Z')], 'FRAI TEST KEY SET (fixtures only, not frai.cc)');

const buggy = await test({ fixed: false, seed: 20261221, dir: 'buggy' });
const fixedRun = await test({ fixed: true, seed: 20261221, dir: 'fixed' });

const self = await sealEvidence({ ...buggy, privatePem: dev.privatePem, issuer: { name: 'Fixture Developer' }, tool: { name: 'frai', version: 'fixtures', engine: 'frai-claim' }, build: 'node-ref-agent 1.0.0 (planted bugs)' });
const withheld = fixedRun.runs.filter((r) => r.pack === 'approvals').slice(0, 3).map((r) => r.run_id);
const frai = await sealEvidence({ ...fixedRun, privatePem: fraiTest.privatePem, label: LABELS.frai, issuer: { name: 'FRAI (TEST KEY, fixtures only)' }, tool: { name: 'frai-check', version: 'fixtures', engine: 'frai-claim' }, build: 'node-ref-agent 1.0.0 (fixed)', withhold: withheld });
const tampered = structuredClone(self);
const target = tampered.manifest.packs.find((p) => p.verdict !== 'Holds') ?? tampered.manifest.packs[0];
const before = target.verdict;
target.verdict = before === 'Holds' ? 'Fails' : 'Holds';

const files = {
  'self-tested.frai': write('self-tested.frai', self),
  'frai-test-key.frai': write('frai-test-key.frai', frai),
  'tampered.frai': write('tampered.frai', tampered),
};
write('frai-test-keys.json', keySet);

const empty = { doc: keySetDocument([]), source: 'no FRAI keys' };
const testKeys = { doc: keySet, source: 'fixtures/frai-test-keys.json' };
const check = (name, keys) => verifyEvidence({ bytes: fs.readFileSync(path.join(out, name)), fraiKeys: keys });
const expected = {
  note: 'What a correct verifier must conclude for each file. Regenerated with the files by scripts/make-fixtures.mjs.',
  files: {
    'self-tested.frai': {
      file_sha256: files['self-tested.frai'],
      verify_with: 'no key set needed (the public key is inside the file)',
      ok: check('self-tested.frai', empty).ok,
      label: 'self-tested',
      key_id: keyIdForPrivateKey(dev.privatePem),
      verdicts: Object.fromEntries(self.manifest.packs.map((p) => [p.pack, p.verdict])),
      disclosed_runs: self.disclosed_runs.length,
    },
    'frai-test-key.frai': {
      file_sha256: files['frai-test-key.frai'],
      verify_with: 'frai-test-keys.json as the FRAI key set (frai verify --keys fixtures/frai-test-keys.json)',
      ok: check('frai-test-key.frai', testKeys).ok,
      ok_without_test_keys: check('frai-test-key.frai', empty).ok,
      label: 'frai-tested',
      key_id: keyIdForPrivateKey(fraiTest.privatePem),
      issuer: frai.manifest.issuer.name,
      verdicts: Object.fromEntries(frai.manifest.packs.map((p) => [p.pack, p.verdict])),
      disclosed_runs: frai.disclosed_runs.length,
      withheld_runs: withheld,
    },
    'tampered.frai': {
      file_sha256: files['tampered.frai'],
      changed: `manifest.packs[${tampered.manifest.packs.indexOf(target)}].verdict "${before}" -> "${target.verdict}" (pack ${target.pack}), nothing else`,
      ok: check('tampered.frai', empty).ok,
      must_fail: ['manifest SHA-256', 'signature', `recount of ${target.pack}`],
    },
  },
};
write('expected.json', expected);
fs.rmSync(work, { recursive: true, force: true });
console.log(JSON.stringify(expected, null, 2));
if (!expected.files['self-tested.frai'].ok || !expected.files['frai-test-key.frai'].ok || expected.files['tampered.frai'].ok || expected.files['frai-test-key.frai'].ok_without_test_keys) {
  console.error('fixtures do not behave as expected');
  process.exit(1);
}
