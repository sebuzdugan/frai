/**
 * Asking an RFC 3161 timestamp authority to stamp a SHA-256 digest. Same request encoding and
 * authorities as frai-premium lib/evidence/seal.ts. Online only, best effort: null on any failure.
 */
import { randomBytes } from 'node:crypto';
import { verifyTimestamp } from './verify.js';

/** A DER TimeStampReq: SEQUENCE { version 1, messageImprint { sha256, digest }, nonce, certReq TRUE }. */
export function timestampRequest(sha256, nonce = randomBytes(8)) {
  const digest = Buffer.from(sha256, 'hex');
  if (digest.length !== 32) throw new Error('need a SHA-256 digest');
  const n = Buffer.from(nonce);
  n[0] = n[0] & 0x7f || 0x01;
  const sha256Alg = Buffer.from('300d06096086480165030402010500', 'hex');
  const imprint = Buffer.concat([Buffer.from([0x30, sha256Alg.length + 2 + 32]), sha256Alg, Buffer.from([0x04, 0x20]), digest]);
  const body = Buffer.concat([Buffer.from([0x02, 0x01, 0x01]), imprint, Buffer.from([0x02, n.length]), n, Buffer.from([0x01, 0x01, 0xff])]);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]);
}

export const TSAS = [
  { name: 'FreeTSA', url: 'https://freetsa.org/tsr' },
  { name: 'DigiCert', url: 'http://timestamp.digicert.com' },
];

/** A token with its certificates is under 10 KB: anything much larger is not one. */
const MAX_TOKEN_BYTES = 256 * 1024;

/** The body of an answer, given up on once it is larger than a token can be. */
async function readToken(res) {
  const parts = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_TOKEN_BYTES) throw new Error('the answer is too large to be a timestamp token');
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

/**
 * Stamp a digest, FreeTSA first, then DigiCert. A reply is kept only when it passes full RFC 3161
 * verification against the pinned roots, including the nonce sent.
 * @returns {Promise<{tsa: string, token: string, time: string} | null>}
 */
export async function requestTimestamp(sha256, opts = {}) {
  for (const tsa of opts.tsas ?? TSAS) {
    try {
      const nonce = randomBytes(8);
      nonce[0] = nonce[0] & 0x7f || 0x01;
      const res = await fetch(tsa.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/timestamp-query' },
        body: new Uint8Array(timestampRequest(sha256, nonce)),
        redirect: 'error', // the digest goes to the named authority and to no other host
        signal: AbortSignal.timeout(opts.timeoutMs ?? 8000),
      });
      if (!res.ok) continue;
      const token = await readToken(res);
      const checked = verifyTimestamp(token, sha256, { trustedRoots: opts.trustedRoots, nonce });
      if (!checked.ok) continue;
      return { tsa: tsa.name, token: token.toString('base64'), time: checked.time };
    } catch {
      // try the next authority
    }
  }
  return null;
}
