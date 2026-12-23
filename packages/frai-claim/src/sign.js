/**
 * Signing a manifest, the same way frai-premium signs its seals: SHA-256 of the canonical JSON,
 * Ed25519 over the 32 raw bytes of that digest, optional RFC 3161 timestamp over the same digest.
 * Works with the developer's own key (self-tested) or an issuer key such as FRAI's (frai-tested).
 */
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { canonicalJson, sha256Hex } from './canonical.js';
import { keyIdForPrivateKey, rawPublicKey } from './keys.js';
import { EVIDENCE_FORMAT, LABELS, buildManifest } from './format.js';
import { requestTimestamp } from './timestamp/request.js';
import { fraiNameRefusal, shownName, unsafeChars, unsafeTextIn } from './text.js';
import { amountSealRefusal, claimAmountMismatch } from './claim-amount.js';
import { manifestProblems, ruleTargetProblem } from './shape.js';

/** Node's hex decoder drops what it cannot read, so "zz" would sign, and verify as, nothing at all. */
const isSha256 = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);

export function signDigest(sha256, privatePem) {
  if (!isSha256(sha256)) throw new Error('only a SHA-256 can be signed: 64 lowercase hex characters');
  return sign(null, Buffer.from(sha256, 'hex'), createPrivateKey(privatePem)).toString('base64');
}

export function verifyDigest(sha256, signatureB64, publicKey) {
  if (!isSha256(sha256)) return false;
  try {
    const key = typeof publicKey === 'string' ? createPublicKey(publicKey) : publicKey;
    return verify(null, Buffer.from(sha256, 'hex'), key, Buffer.from(signatureB64, 'base64'));
  } catch {
    return false;
  }
}

/** Signs a manifest. The manifest's key_id must name the key that signs it. */
export function signManifest(manifest, privatePem, { embedPublicKey = true } = {}) {
  const id = keyIdForPrivateKey(privatePem);
  if (manifest.key_id !== id) throw new Error(`manifest names key ${manifest.key_id} but is signed with ${id}`);
  const sha256 = sha256Hex(canonicalJson(manifest));
  const env = { format: EVIDENCE_FORMAT, manifest, sha256, signature: signDigest(sha256, privatePem), timestamp: null };
  if (embedPublicKey) env.public_key = rawPublicKey(createPublicKey(createPrivateKey(privatePem))).toString('base64');
  return env;
}

/** The run IDs of `withhold` that none of the results has, each once. */
export function runsNotFound(results, withhold) {
  const listed = new Set((results ?? []).flatMap((r) => (r?.runs?.list ?? []).map((l) => l.run_id)));
  return [...new Set(withhold ?? [])].filter((id) => !listed.has(id));
}

/**
 * Builds and signs an evidence file from finished test results and their runs.
 *
 * @param o.results    runner results (one per pack)
 * @param o.runs       every run with its salt, as written to runs.jsonl
 * @param o.privatePem the signing key (PKCS#8 PEM)
 * @param o.label      'self-tested' (developer's key) or 'frai-tested' (an issuer key such as FRAI's)
 * @param o.issuer     { name }
 * @param o.withhold   run IDs to leave out of disclosed_runs (their salted hashes stay in the manifest);
 *                     one that is in none of the results is refused, since its run would stay in the file
 * @param o.disclose   false to disclose no runs at all
 * @param o.timestamp  true to ask an RFC 3161 authority to stamp the digest (online, best effort)
 * @param o.engagement, o.review, o.previous  optional signed sections (src/engagement.js)
 */
export async function sealEvidence({ results, runs, privatePem, label = LABELS.self, issuer, tool, build, withhold = [], disclose = true, timestamp = false, issuedAt, engagement, review, previous }) {
  const name = issuer?.name;
  if (typeof name !== 'string' || !name.trim()) throw new Error('the issuer needs a name');
  const bad = unsafeChars(name);
  // Anyone can make a key, so a self-tested file must not read as FRAI's (verify rejects it).
  // The refusal says why, names the word that does it and gives a name that passes (round 8); a
  // control, bidi or zero-width character is refused the same way, on any label (round 9, KN8-2).
  // On a frai-tested seal the name may read as FRAI: the name to use is the one without the character.
  const no = fraiNameRefusal(name, { controlOnly: label !== LABELS.self });
  if (no) {
    const but = label === LABELS.self ? ', but a self-tested file is signed with your own key' : '';
    throw new Error(`the issuer name "${shownName(name)}" ${no.says}${but}; ${no.suggestion ? `${no.advice}: ${no.suggestion}` : no.advice}`);
  }
  if (bad.length) throw new Error(`the issuer name holds control characters (${bad.join(' ')}); use plain text`);
  // A claim that names another amount than the line it was tested with is not signed (KX-1).
  for (const r of results ?? []) {
    const m = claimAmountMismatch(r?.pack, r?.rule?.body?.params, r?.claim?.text);
    if (m) {
      const { reason, next } = amountSealRefusal(r.pack, m);
      // An error message may be shown anywhere: the command in it with plain spaces.
      throw new Error(`nothing was signed: ${reason}; ${next.replace(/\u00a0/g, ' ')}`);
    }
  }
  const unknown = runsNotFound(results, withhold);
  if (unknown.length) throw new Error(`nothing was signed: these runs to withhold are not in the results: ${unknown.join(', ')}`);
  const keyId = keyIdForPrivateKey(privatePem);
  const manifest = buildManifest({ results, label, issuer, keyId, tool, build, issuedAt, engagement, review, previous });
  // frai verify refuses a manifest without the fields every file has, so it is never signed.
  const gaps = manifestProblems(manifest);
  if (gaps.length) throw new Error(`nothing was signed: the file would lack fields frai verify needs (${gaps.slice(0, 3).join('; ')}${gaps.length > 3 ? `; and ${gaps.length - 3} more` : ''})`);
  // frai verify refuses a file whose text holds control characters, so it is never signed.
  const unsafe = unsafeTextIn(manifest);
  if (unsafe.length) throw new Error(`nothing was signed: text in the file would hold control characters, which frai verify refuses (${unsafe.slice(0, 3).join('; ')}${unsafe.length > 3 ? `; and ${unsafe.length - 3} more` : ''}); use plain text`);
  // Nor one whose rule was made for another permit or agent than the file names.
  for (const p of manifest.packs) {
    const other = ruleTargetProblem(p.rule.body, manifest);
    if (other) throw new Error(`nothing was signed: in the ${p.pack} result, ${other}`);
  }
  const env = signManifest(manifest, privatePem, { embedPublicKey: true });
  if (timestamp) env.timestamp = await requestTimestamp(env.sha256);
  const listed = new Set(results.flatMap((r) => r.runs.list.map((l) => l.run_id)));
  const hold = new Set(withhold);
  env.disclosed_runs = disclose ? runs.filter((r) => listed.has(r.run_id) && !hold.has(r.run_id)) : [];
  return env;
}
