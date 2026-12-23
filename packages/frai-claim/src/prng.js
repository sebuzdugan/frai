/** Small seedable PRNG (mulberry32) and a string-to-seed hash (FNV-1a). Same seed, same numbers. */
import { createHash } from 'node:crypto';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedFrom(str) {
  let h = 0x811c9dc5;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * The seed of one run (sent to the agent as `seed`, and the seed of FRAI's simulated approver in
 * that run). It comes from the rule hash and, when the rule has an outside (RFC 3161) timestamp,
 * from that token's bytes, so no run's seed, and none of the approver's answers, could be known
 * before the rule was fixed and stamped. Paired runs (same task index, ON and OFF) share a seed.
 * The first 32 bits of SHA-256 over "<rule sha256>:<sha256 of the token, or none>:run:<index>".
 */
export function runSeed(ruleSha256, timestampToken, index) {
  const anchor = timestampToken ? createHash('sha256').update(Buffer.from(String(timestampToken), 'base64')).digest('hex') : 'none';
  return parseInt(createHash('sha256').update(`${ruleSha256}:${anchor}:run:${index}`).digest('hex').slice(0, 8), 16);
}
