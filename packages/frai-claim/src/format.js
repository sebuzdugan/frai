/**
 * frai-evidence v1: the signed file. Spec in FORMAT.md, JSON Schema in
 * schema/frai-evidence-v1.schema.json.
 *
 * Envelope (the .frai file):
 *   { format, manifest, sha256, signature, public_key?, timestamp, disclosed_runs }
 *   - sha256     = SHA-256 hex of the canonical JSON of `manifest`
 *   - signature  = Ed25519 over the 32 raw bytes of that digest, standard base64
 *   - public_key = raw 32-byte Ed25519 public key, base64 (required for self-tested files)
 *   - timestamp  = optional RFC 3161 token over the same digest
 *   - disclosed_runs = the runs the issuer chose to disclose, each with its salt (not signed
 *     directly: each one must hash to the salted hash listed in the signed manifest)
 */

import { canonicalJson } from './canonical.js';
import { isTestKey } from './text.js';
import { ENGINE, VERSION } from './version.js';

export const EVIDENCE_FORMAT = 'frai-evidence/1';
export const EVIDENCE_SCHEMA = 'https://frai.cc/schemas/frai-evidence/v1';
export const LABELS = { self: 'self-tested', frai: 'frai-tested' };

export const VERDICTS = ['Holds', 'Fails', 'Too close to call'];

export const VERDICT_DEFINITIONS = {
  Holds: 'The runs met the rule that was fixed before testing.',
  Fails: 'The runs clearly missed the rule that was fixed before testing.',
  'Too close to call': 'The test could not see the control, or the data could not be matched, so no call is made either way.',
};

export const DISCLAIMER = 'A point-in-time test of the listed claims and build, not a certification, audit, or legal opinion.';
/** The disclaimer in a frai-tested file (a reserved label, FORMAT.md section 8). */
export const FRAI_TESTED_DISCLAIMER = 'A point-in-time test report of the listed claims, build and dates. Not a certification, audit, attestation, or legal opinion. FRAI is not accredited.';
/** What FRAI did not do. It stays true for a developer FRAI helped: whoever helps may read the misses with them. */
export const SELF_TESTED_NOTE = 'Self-tested: the developer ran this test and signed this file with their own key. FRAI did not run it and does not vouch for it.';
/** The words in files made up to frai-claim 0.2.0. Those files still check out. */
export const SELF_TESTED_NOTE_0_2 = 'Self-tested: the developer ran this test and signed this file with their own key. FRAI did not run or review it.';
/** True when a self-tested manifest says that it is self-tested, in today's words or the earlier ones. */
export const hasSelfTestedNote = (m) => Array.isArray(m?.notes) && (m.notes.includes(SELF_TESTED_NOTE) || m.notes.includes(SELF_TESTED_NOTE_0_2));
export const SIMULATED_NOTE = 'The reference agents bundled with FRAI are test agents: their decisions are simulated by a seeded random generator, no AI model.';

/** The pack entry for one finished test (from the runner's result). */
export function packEntry(result) {
  // The summary a person reads first (claim, verdict, why, counts) comes before the rule and the
  // long run list. Key order does not matter to the signature: it covers canonical JSON (sorted keys).
  return {
    pack: result.pack,
    claim: result.claim,
    verdict: result.verdict,
    why: result.why,
    counts: result.counts,
    pack_version: result.pack_version,
    grader: result.grader,
    rule: { sha256: result.rule.sha256, fixed_at: result.rule.fixed_at, body: result.rule.body, timestamp: result.rule.timestamp ?? null },
    runs: result.runs,
  };
}

/**
 * The manifest that gets signed. All results must come from tests of the same target under the
 * same permit. `engagement`, `review` and `previous` are optional signed sections, reserved
 * for frai-tested files (src/engagement.js, FORMAT.md section 7); left out when not given.
 */
export function buildManifest({ results, label, issuer, keyId, issuedAt = new Date().toISOString(), tool = { name: 'frai-claim', version: VERSION, engine: ENGINE }, build, engagement, review, previous }) {
  if (!results.length) throw new Error('nothing to sign: no test results');
  if (label === LABELS.self && (engagement || review || previous)) throw new Error('a self-tested file has no engagement, review or previous section: they are reserved for frai-tested files (FORMAT.md section 7)');
  if (!Object.values(LABELS).includes(label)) throw new Error(`label must be one of ${Object.values(LABELS).join(', ')}`);
  const first = results[0];
  const same = (a, b) => canonicalJson(a ?? null) === canonicalJson(b ?? null);
  for (const r of results) {
    if (r.permit.sha256 !== first.permit.sha256) throw new Error(`results come from different permits (${r.pack})`);
    if (r.target.agent_url !== first.target.agent_url) throw new Error(`results come from different agents (${r.pack})`);
    // The file names one build for every pack, so a pack tested on another one would be mislabelled.
    if (!same(r.target, first.target)) throw new Error(`results come from different builds or sandboxes of the agent (${r.pack})`);
  }
  const seen = new Set();
  for (const r of results) {
    if (seen.has(r.pack)) throw new Error(`two results for pack ${r.pack}`);
    seen.add(r.pack);
  }
  return {
    schema: EVIDENCE_SCHEMA,
    format: EVIDENCE_FORMAT,
    label,
    issuer: { name: issuer.name, type: label === LABELS.self ? 'self' : 'frai' },
    key_id: keyId,
    issued_at: issuedAt,
    tool,
    target: { ...first.target, build: build ?? first.target.agent_info?.build ?? null },
    permit: first.permit,
    packs: results.map(packEntry),
    verdict_definitions: VERDICT_DEFINITIONS,
    notes: label === LABELS.self ? [SELF_TESTED_NOTE] : [],
    disclaimer: label === LABELS.frai ? FRAI_TESTED_DISCLAIMER : DISCLAIMER,
    ...(engagement ? { engagement } : {}),
    ...(review ? { review } : {}),
    ...(previous ? { previous } : {}),
  };
}

/** Where the format is written down, for the note at the top of a signed file. */
export const FORMAT_DOC = 'https://github.com/sebuzdugan/frai/blob/main/packages/frai-claim/FORMAT.md';

/**
 * The note at the top of a signed file, for someone who opens it in an editor. It sits outside the
 * manifest, so it is not signed and changes nothing that is: verifiers ignore it (FORMAT.md section 2).
 */
export const README_UNSIGNED = 'This note is not signed. frai verify warns when it differs from the manifest, and the manifest is the record.';

/** A file name as one shell word: plain names as they are, others in single quotes. */
export function shellArg(name) {
  const s = String(name ?? '');
  return /^[A-Za-z0-9._@+=,/-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`;
}
const SHELL_WORD = /^(?:[A-Za-z0-9._@+=,/-]+|'(?:[^']|'\\'')*')$/;

const NOT_FRAI = 'FRAI did not run it and does not vouch for it.';
const NOT_FRAI_0_2 = 'FRAI did not run or review it.';

/** True when `lines` is the note readmeLines would write for this file, under any file name. */
export function readmeMatches(env, lines) {
  if (!Array.isArray(lines) || !lines.every((l) => typeof l === 'string')) return false;
  const want = readmeLines(env, { fileName: '\u0000' });
  if (want.length !== lines.length) return false;
  return want.every((w, i) => {
    // Files made up to frai-claim 0.2.0 end this line in the earlier words.
    if (w.endsWith(NOT_FRAI) && lines[i] === w.slice(0, -NOT_FRAI.length) + NOT_FRAI_0_2) return true;
    if (!w.includes('\u0000')) return w === lines[i];
    // The re-check line names the file, which may have been renamed since.
    const [before, after] = w.split('\u0000');
    // Only a plain name or a single-quoted one: nothing the shell would run.
    return lines[i].startsWith(before) && lines[i].endsWith(after) && SHELL_WORD.test(lines[i].slice(before.length, lines[i].length - after.length));
  });
}

export function readmeLines(env, { fileName = 'frai-evidence.frai' } = {}) {
  const m = env.manifest ?? {};
  const self = m.label === LABELS.self;
  // A malformed file (packs not a list, entries not objects) still gets a note, never a crash.
  const packs = Array.isArray(m.packs) ? m.packs.filter((p) => p && typeof p === 'object') : [];
  const verdicts = packs.map((p) => `${p.pack} ${p.verdict}`).join(', ');
  return [
    `FRAI signed file (${EVIDENCE_FORMAT}): tests of an AI agent's claims, each with the control ON and then OFF.`,
    ...(verdicts ? [`Verdicts: ${verdicts}. Only "manifest" is signed; read the claims and counts there.`] : []),
    self
      ? `Self-tested: signed with the developer's own key ${m.key_id}, not by FRAI. ${NOT_FRAI}`
      : `Signed with ${isTestKey(null, null, m.issuer?.name) ? 'FRAI TEST key' : 'FRAI key'} ${m.key_id}; check it against FRAI's published key set.`,
    `Re-check it offline (Node 18 or later): npx frai verify ${fileName === '\u0000' ? fileName : shellArg(fileName)}${self ? ` --expect-key ${m.key_id}` : ' --fetch-keys'}`,
    README_UNSIGNED,
    `Format: ${FORMAT_DOC}`,
    m.disclaimer ?? DISCLAIMER,
  ];
}

/** The signed file as written to disk: the note first, then the file, pretty-printed. */
export function evidenceText(env, opts = {}) {
  const rest = { ...env };
  delete rest._readme;
  return JSON.stringify({ _readme: readmeLines(rest, opts), ...rest }, null, 2) + '\n';
}
