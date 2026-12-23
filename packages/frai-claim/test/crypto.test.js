import { createHash, createPublicKey, generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  BUNDLED_FRAI_KEYS,
  FRAI_PRODUCTION_PUBLIC_KEY_PEM,
  canonicalJson,
  findKey,
  keyId,
  keyIdForPrivateKey,
  keySetDocument,
  keySetProblems,
  loadFraiKeySet,
  loadOrCreateSelfKey,
  publishKey,
  rawPublicKey,
  saltedRunHash,
  sha256Hex,
  signDigest,
  signManifest,
  timestampRequest,
  verifyDigest,
  verifyTimestamp,
} from '../src/index.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-claim-crypto-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('canonical JSON (same rule as frai-premium lib/evidence/seal.ts)', () => {
  it('sorts keys at every level, drops undefined members, no whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: undefined, x: null }], c: 'é' } })).toBe('{"a":{"c":"é","d":[3,{"x":null,"z":1}]},"b":1}');
  });
  it('sorts by UTF-16 code unit, like JavaScript <', () => {
    expect(canonicalJson({ a: 1, B: 2, _: 3, aa: 4 })).toBe('{"B":2,"_":3,"a":1,"aa":4}');
  });
  it('writes top-level undefined as null and keeps array holes as null', () => {
    expect(canonicalJson(undefined)).toBe('null');
    expect(canonicalJson([undefined, 1])).toBe('[null,1]');
  });
  it('gives the same bytes for the same object built in another order', () => {
    expect(canonicalJson({ x: 1, y: [1, 2] })).toBe(canonicalJson({ y: [1, 2], x: 1 }));
  });
  it('salted run hash is SHA-256 over salt hex + canonical JSON', () => {
    const run = { b: 2, a: 1 };
    expect(saltedRunHash('00ff', run)).toBe(createHash('sha256').update('00ff{"a":1,"b":2}').digest('hex'));
    expect(saltedRunHash('00ff', run)).not.toBe(saltedRunHash('00fe', run));
  });
});

describe('key IDs and key sets (same rule and shape as frai.cc/.well-known/frai-keys.json)', () => {
  it('key ID is ed25519: + first 16 hex of SHA-256 over the raw 32-byte public key', () => {
    const raw = rawPublicKey(FRAI_PRODUCTION_PUBLIC_KEY_PEM);
    expect(raw.length).toBe(32);
    const der = createPublicKey(FRAI_PRODUCTION_PUBLIC_KEY_PEM).export({ type: 'spki', format: 'der' });
    expect(Buffer.from(der).subarray(-32).equals(raw)).toBe(true);
    expect(keyId(FRAI_PRODUCTION_PUBLIC_KEY_PEM)).toBe(`ed25519:${sha256Hex(raw).slice(0, 16)}`);
    expect(keyId(FRAI_PRODUCTION_PUBLIC_KEY_PEM)).toBe('ed25519:b02a824e096dc825');
  });
  it('bundled key set has the published shape and checks out', () => {
    expect(Object.keys(BUNDLED_FRAI_KEYS).sort()).toEqual(['issuer', 'key_id_rule', 'keys', 'public_key_encoding', 'signature']);
    expect(keySetProblems(BUNDLED_FRAI_KEYS)).toEqual([]);
    expect(BUNDLED_FRAI_KEYS.keys[0]).toMatchObject({ key_id: 'ed25519:b02a824e096dc825', alg: 'Ed25519', status: 'active' });
  });
  it('never trusts a key set entry whose bytes do not match its ID', () => {
    const { publicKey } = generateKeyPairSync('ed25519');
    const other = publishKey(publicKey.export({ type: 'spki', format: 'pem' }).toString(), 'active', '2026-01-01T00:00:00Z');
    const lying = keySetDocument([{ ...other, key_id: BUNDLED_FRAI_KEYS.keys[0].key_id }]);
    expect(findKey(BUNDLED_FRAI_KEYS.keys[0].key_id, lying)).toBeNull();
    expect(keySetProblems(lying)[0]).toMatch(/does not match/);
    expect(findKey('ed25519:0000000000000000', BUNDLED_FRAI_KEYS)).toBeNull();
  });
  it('an explicit --keys file wins over the bundled set', () => {
    const f = path.join(tmp, 'keys.json');
    fs.writeFileSync(f, JSON.stringify(keySetDocument([])));
    expect(loadFraiKeySet(f).source).toBe(f);
    expect(loadFraiKeySet(f).doc.keys).toEqual([]);
  });
});

describe('signing', () => {
  it('signs the 32 raw bytes of the digest, and verifies only with the right key and digest', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const digest = sha256Hex('{"a":1}');
    const sig = signDigest(digest, pem);
    expect(verifyDigest(digest, sig, publicKey)).toBe(true);
    expect(verifyDigest(sha256Hex('{"a":2}'), sig, publicKey)).toBe(false);
    expect(verifyDigest(digest, sig, generateKeyPairSync('ed25519').publicKey)).toBe(false);
    expect(verifyDigest(digest, 'not base64 at all', publicKey)).toBe(false);
  });
  it('refuses to sign a manifest that names another key', () => {
    const { privateKey } = generateKeyPairSync('ed25519');
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    expect(() => signManifest({ key_id: 'ed25519:0000000000000000' }, pem)).toThrow(/names key/);
    const env = signManifest({ key_id: keyIdForPrivateKey(pem), x: 1 }, pem);
    expect(env.sha256).toBe(sha256Hex(canonicalJson({ key_id: keyIdForPrivateKey(pem), x: 1 })));
    expect(Buffer.from(env.public_key, 'base64').length).toBe(32);
  });
  it("makes the developer's key once, outside the project, readable only by the user", () => {
    const prev = process.env.FRAI_CONFIG_DIR;
    process.env.FRAI_CONFIG_DIR = path.join(tmp, 'cfg');
    try {
      const a = loadOrCreateSelfKey();
      const b = loadOrCreateSelfKey();
      expect(a.created).toBe(true);
      expect(b.created).toBe(false);
      expect(b.keyId).toBe(a.keyId);
      expect(a.path.startsWith(path.join(tmp, 'cfg'))).toBe(true);
      if (process.platform !== 'win32') expect(fs.statSync(a.path).mode & 0o777).toBe(0o600);
    } finally {
      if (prev === undefined) delete process.env.FRAI_CONFIG_DIR;
      else process.env.FRAI_CONFIG_DIR = prev;
    }
  });
});

describe('RFC 3161 (ported from frai-premium; real tokens recorded 2026-12-20, checked offline)', () => {
  const fixture = (f) => fs.readFileSync(new URL(`./fixtures/tsa/${f}`, import.meta.url));
  const STAMPED = 'dd5f809392e45e2cb1dd9260a02abfbcf77fda2275c7be7a0d18200c816bf809';
  it('accepts the FreeTSA and DigiCert tokens against the pinned roots', () => {
    const f = verifyTimestamp(fixture('freetsa.tsr'), STAMPED);
    expect(f.reasons).toEqual([]);
    expect(f.time).toBe('2026-12-20T19:48:23.102Z');
    const d = verifyTimestamp(fixture('digicert.tsr'), STAMPED);
    expect(d.reasons).toEqual([]);
    expect(d.root).toContain('DigiCert Trusted Root G4');
  });
  it('refuses them for any other digest, and malformed input never throws', () => {
    expect(verifyTimestamp(fixture('freetsa.tsr'), sha256Hex('x')).reasons).toEqual(['the token stamps a different digest']);
    expect(verifyTimestamp(Buffer.from('not a token'), STAMPED).ok).toBe(false);
  });
  it('encodes a TimeStampReq for a SHA-256 digest', () => {
    const req = timestampRequest(STAMPED, Buffer.from('0102030405060708', 'hex'));
    expect(req[0]).toBe(0x30);
    expect(req.includes(Buffer.from(STAMPED, 'hex'))).toBe(true);
    expect(() => timestampRequest('abcd')).toThrow();
  });
});
