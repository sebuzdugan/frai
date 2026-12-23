/**
 * Canonical JSON and hashing, byte-for-byte the same rule as frai-premium lib/evidence/seal.ts:
 * keys sorted at every level (by UTF-16 code unit, i.e. JavaScript `<`), no whitespace, object
 * members whose value is undefined dropped, numbers and strings as JSON.stringify writes them.
 */
import { createHash, randomBytes } from 'node:crypto';

/** JSON with keys sorted at every level and no whitespace: the same object always gives the same bytes. */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/**
 * The deepest nesting FRAI records in a value that comes from the agent. A signed file may nest 256
 * levels in all (strict-json.js); the rest is for the file around the value.
 */
export const MAX_NESTING = 200;

/** True when a parsed value nests lists and objects deeper than `max`. Not recursive, so any depth is safe to ask about. */
export function nestedDeeperThan(value, max = MAX_NESTING) {
  const inside = (v) => (v && typeof v === 'object' ? Object.values(v) : []);
  let level = [value];
  for (let depth = 0; ; depth++) {
    level = level.filter((v) => v && typeof v === 'object');
    if (!level.length) return false;
    if (depth >= max) return true;
    level = level.flatMap(inside);
  }
}

/** Lowercase hex SHA-256 of a string (UTF-8) or bytes. */
export const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');

/** SHA-256 of an object's canonical JSON. */
export const hashObject = (value) => sha256Hex(canonicalJson(value));

/** A fresh 16-byte salt as 32 lowercase hex characters. */
export const newSalt = () => randomBytes(16).toString('hex');

/**
 * The salted hash of a run: SHA-256 over the UTF-8 bytes of (salt hex + canonical JSON of the run).
 * The run object must not contain the salt itself.
 */
export const saltedRunHash = (salt, run) => sha256Hex(salt + canonicalJson(run));
