/**
 * Signing keys: key IDs, key sets, FRAI's published keys and the developer's own key.
 *
 * Key ID rule (same as frai-premium lib/evidence/keys.ts): "ed25519:" followed by the first 16
 * lowercase hex characters of the SHA-256 of the raw 32-byte Ed25519 public key.
 *
 * Key set shape (same as https://frai.cc/.well-known/frai-keys.json):
 *   { issuer, key_id_rule, public_key_encoding, signature, keys: [{ key_id, alg: "Ed25519",
 *     public_key: <raw 32 bytes, standard base64>, status: "active" | "retired" | "revoked",
 *     not_before, not_after? }] }
 * A verifier accepts a key only while it is active or retired and the file was signed between
 * not_before and not_after; a revoked key is never accepted.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';

export const KEY_SET_URL = 'https://frai.cc/.well-known/frai-keys.json';

const asKey = (key) => (typeof key === 'string' ? createPublicKey(key) : key);

/** The raw 32 bytes of an Ed25519 public key (PEM or KeyObject). */
export function rawPublicKey(key) {
  const k = asKey(key);
  if (k.asymmetricKeyType !== 'ed25519') throw new Error(`not an Ed25519 key: ${k.asymmetricKeyType}`);
  const raw = Buffer.from(k.export({ format: 'jwk' }).x, 'base64url');
  if (raw.length !== 32) throw new Error('an Ed25519 public key is 32 bytes');
  return raw;
}

/** The key ID of an Ed25519 public key. */
export function keyId(key) {
  return `ed25519:${createHash('sha256').update(rawPublicKey(key)).digest('hex').slice(0, 16)}`;
}

/** The key ID for the public half of a PKCS#8 PEM private key. */
export const keyIdForPrivateKey = (privatePem) => keyId(createPublicKey(createPrivateKey(privatePem)));

/** A KeyObject from a raw 32-byte public key in standard base64. */
export function publicKeyFromRaw(b64) {
  const raw = Buffer.from(String(b64), 'base64');
  if (raw.length !== 32) throw new Error('an Ed25519 public key is 32 bytes');
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') }, format: 'jwk' });
}

/** A key set entry for a PEM public key. */
export function publishKey(pem, status, notBefore) {
  return { key_id: keyId(pem), alg: 'Ed25519', public_key: rawPublicKey(pem).toString('base64'), status, not_before: notBefore };
}

/** A key set document, the same shape FRAI serves at /.well-known/frai-keys.json. */
export function keySetDocument(keys, issuer = 'FRAI (frai.cc)') {
  return {
    issuer,
    key_id_rule: 'ed25519: + first 16 hex characters of SHA-256 over the raw 32-byte Ed25519 public key',
    public_key_encoding: 'raw 32-byte Ed25519 public key, standard base64',
    signature: 'Ed25519 over the 32 raw bytes of the manifest SHA-256 (the sha256 of its canonical JSON)',
    keys,
  };
}

/**
 * FRAI's production evidence key, as published at /.well-known/frai-keys.json (frai-premium
 * lib/evidence/public-key.ts). Bundled so `frai verify` can check a FRAI-signed file offline with
 * no cache. A newer key set (--keys, or the cache written by --fetch-keys) takes precedence.
 */
export const FRAI_PRODUCTION_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAV8Mytjm2dW2ld0W4n36XbwQbKOlFFCE9QlmABW5QbAA=
-----END PUBLIC KEY-----`;

export const BUNDLED_FRAI_KEYS = keySetDocument([publishKey(FRAI_PRODUCTION_PUBLIC_KEY_PEM, 'active', '2026-10-07T00:00:00Z')]);

/** Checks a parsed key set; returns a list of problems (empty when usable). */
export function keySetProblems(doc) {
  const problems = [];
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.keys)) return ['not a key set: no "keys" array'];
  doc.keys.forEach((k, i) => {
    if (!k || k.alg !== 'Ed25519') problems.push(`key ${i}: alg is not Ed25519`);
    else if (!['active', 'retired', 'revoked'].includes(k.status)) problems.push(`key ${i}: status ${JSON.stringify(k.status ?? null)} is not active, retired or revoked`);
    else if ([k.not_before, k.not_after].some((d) => d !== undefined && d !== null && Number.isNaN(Date.parse(d)))) problems.push(`key ${i}: not_before or not_after is not a date`);
    else {
      try {
        if (keyId(publicKeyFromRaw(k.public_key)) !== k.key_id) problems.push(`key ${i}: key_id does not match its public key`);
      } catch (e) {
        problems.push(`key ${i}: ${e.message}`);
      }
    }
  });
  return problems;
}

/**
 * The key a manifest names, from a key set. Only that key ID; an entry whose bytes do not match its
 * ID is never trusted. Null when the key is not in the set.
 */
export function findKey(id, keySet) {
  const entry = (keySet?.keys ?? []).find((k) => k.key_id === id);
  if (!entry) return null;
  let key;
  try {
    key = publicKeyFromRaw(entry.public_key);
  } catch {
    return null;
  }
  if (keyId(key) !== entry.key_id) return null;
  return { key, entry };
}

// ---- config directory and the developer's own key ----------------------------------------------

/** Where FRAI keeps per-user files: $FRAI_CONFIG_DIR, else $XDG_CONFIG_HOME/frai, else ~/.config/frai. */
export function configDir() {
  if (process.env.FRAI_CONFIG_DIR) return path.resolve(process.env.FRAI_CONFIG_DIR);
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'frai');
}

export const selfKeyPath = () => path.join(configDir(), 'keys', 'self-tested-ed25519.pem');
export const cachedKeySetPath = () => path.join(configDir(), 'frai-keys.json');

/**
 * The developer's own signing key, made on first use. It lives in the user config directory
 * (never in the project), readable only by the user.
 */
export function loadOrCreateSelfKey() {
  const file = selfKeyPath();
  if (fs.existsSync(file)) {
    const privatePem = fs.readFileSync(file, 'utf8');
    return { privatePem, keyId: keyIdForPrivateKey(privatePem), path: file, created: false };
  }
  const { privateKey } = generateKeyPairSync('ed25519');
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, privatePem, { mode: 0o600 });
  return { privatePem, keyId: keyIdForPrivateKey(privatePem), path: file, created: true };
}

/** Loads a PKCS#8 PEM private key from a file. */
export function loadPrivateKeyFile(file) {
  const privatePem = fs.readFileSync(file, 'utf8');
  return { privatePem, keyId: keyIdForPrivateKey(privatePem), path: file, created: false };
}

/**
 * The FRAI key set to check against, offline: an explicit file, else the cached copy from
 * frai.cc, else the bundled one.
 */
export function loadFraiKeySet(explicitFile) {
  if (explicitFile) return { doc: JSON.parse(fs.readFileSync(explicitFile, 'utf8')), source: explicitFile };
  const cached = cachedKeySetPath();
  if (fs.existsSync(cached)) {
    try {
      return { doc: JSON.parse(fs.readFileSync(cached, 'utf8')), source: `cached copy of ${KEY_SET_URL} (${cached})` };
    } catch {
      // fall through to the bundled set
    }
  }
  return { doc: BUNDLED_FRAI_KEYS, source: 'key set bundled with frai-claim' };
}

/** Fetches FRAI's key set from frai.cc and caches it (online). */
export async function fetchFraiKeySet(url = KEY_SET_URL) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const doc = await res.json();
  const problems = keySetProblems(doc);
  if (problems.length) throw new Error(`${url}: ${problems.join('; ')}`);
  fs.mkdirSync(configDir(), { recursive: true });
  fs.writeFileSync(cachedKeySetPath(), JSON.stringify(doc, null, 2) + '\n');
  return { doc, source: url };
}
