// Ported from frai-premium lib/evidence/timestamp.ts (types stripped, logic unchanged).
/**
 * Full RFC 3161 timestamp verification, with nothing but Node's crypto and the DER reader.
 *
 * A token is accepted only when every one of these holds:
 *   1. It parses as TimeStampResp (status granted) or a bare TimeStampToken: ContentInfo ->
 *      SignedData whose encapsulated content type is id-ct-TSTInfo.
 *   2. TSTInfo.messageImprint uses SHA-256 and its hashedMessage is exactly the digest we sealed.
 *   3. There is exactly one SignerInfo, and its certificate is in SignedData.certificates, found by
 *      issuerAndSerialNumber or subjectKeyIdentifier.
 *   4. The signed attributes say content-type = id-ct-TSTInfo, carry a message-digest equal to the
 *      hash of the TSTInfo bytes, and bind the signer certificate (signing-certificate v1 or v2).
 *   5. The signature over the signed attributes (re-tagged as a SET) verifies with the signer's key:
 *      RSA PKCS#1 v1.5, RSA-PSS, ECDSA or Ed25519, with SHA-256 or stronger.
 *   6. The signer certificate has a critical extendedKeyUsage of id-kp-timeStamping only, and the
 *      stamped time (genTime) falls within its validity.
 *   7. Each certificate is signed by the next, every one valid at genTime, ending at one of the
 *      pinned roots in lib/evidence/tsa-roots.ts (or the roots a caller passes in).
 *
 * The time reported is TSTInfo.genTime, and only when the token passed.
 */
import { createHash, verify as cryptoVerify, X509Certificate, constants } from 'node:crypto';
import { children, DerError, expect, integer, octets, oid, parse, retag, TAG, time } from './der.js';
import { TSA_ROOT_PEMS } from './roots.js';
const OID = {
    signedData: '1.2.840.113549.1.7.2',
    tstInfo: '1.2.840.113549.1.9.16.1.4',
    contentType: '1.2.840.113549.1.9.3',
    messageDigest: '1.2.840.113549.1.9.4',
    signingCertificate: '1.2.840.113549.1.9.16.2.12',
    signingCertificateV2: '1.2.840.113549.1.9.16.2.47',
    extKeyUsage: '2.5.29.37',
    subjectKeyIdentifier: '2.5.29.14',
    timeStamping: '1.3.6.1.5.5.7.3.8',
    anyExtendedKeyUsage: '2.5.29.37.0',
    rsaEncryption: '1.2.840.113549.1.1.1',
    rsaPss: '1.2.840.113549.1.1.10',
    mgf1: '1.2.840.113549.1.1.8',
    ed25519: '1.3.101.112',
};
const DIGESTS = {
    '1.3.14.3.2.26': 'sha1',
    '2.16.840.1.101.3.4.2.1': 'sha256',
    '2.16.840.1.101.3.4.2.2': 'sha384',
    '2.16.840.1.101.3.4.2.3': 'sha512',
};
/** Digests strong enough to sign with. SHA-1 is only used to identify a certificate (ESSCertID v1). */
const SIGNING_DIGESTS = new Set(['sha256', 'sha384', 'sha512']);
const RSA_WITH = {
    '1.2.840.113549.1.1.11': 'sha256',
    '1.2.840.113549.1.1.12': 'sha384',
    '1.2.840.113549.1.1.13': 'sha512',
};
const ECDSA_WITH = {
    '1.2.840.10045.4.3.2': 'sha256',
    '1.2.840.10045.4.3.3': 'sha384',
    '1.2.840.10045.4.3.4': 'sha512',
};
const MAX_CHAIN = 6;
const subjectLine = (x) => x.subject.split('\n').join(', ');
function readCert(raw) {
    const x509 = new X509Certificate(raw);
    const tbs = children(children(parse(raw))[0]);
    let i = tbs[0].tag === 0xa0 ? 1 : 0;
    const serial = integer(tbs[i++]);
    i++; // signature algorithm
    const issuer = expect(tbs[i++], TAG.SEQUENCE, 'issuer').raw;
    const validity = children(expect(tbs[i++], TAG.SEQUENCE, 'validity'));
    const subject = expect(tbs[i++], TAG.SEQUENCE, 'subject').raw;
    i++; // subjectPublicKeyInfo
    let ski = null;
    let eku = null;
    const exts = tbs.slice(i).find((n) => n.tag === 0xa3);
    if (exts) {
        for (const ext of children(children(exts)[0])) {
            const parts = children(ext);
            const id = oid(parts[0]);
            const critical = parts[1].tag === TAG.BOOLEAN ? parts[1].value[0] !== 0 : false;
            const value = parse(octets(parts[parts.length - 1]));
            if (id === OID.subjectKeyIdentifier)
                ski = octets(value);
            if (id === OID.extKeyUsage)
                eku = { oids: children(value).map(oid), critical };
        }
    }
    return { raw, x509, issuer, subject, serial, notBefore: time(validity[0]), notAfter: time(validity[1]), ski, eku };
}
const pemCerts = (pems) => pems.flatMap((p) => p.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []);
const fromPem = (pem) => readCert(Buffer.from(new X509Certificate(pem).raw));
const validAt = (c, at) => at >= c.notBefore && at <= c.notAfter;
/** Attributes by OID; throws when one appears twice. */
function attributes(set) {
    const out = new Map();
    for (const attr of children(set)) {
        const [type, values] = children(attr);
        const id = oid(type);
        if (out.has(id))
            throw new DerError(`signed attribute ${id} appears twice`);
        out.set(id, children(expect(values, TAG.SET, `values of ${id}`)));
    }
    return out;
}
function algorithm(node) {
    const parts = children(expect(node, TAG.SEQUENCE, 'AlgorithmIdentifier'));
    const params = parts[1] && parts[1].tag !== TAG.NULL ? parts[1] : null;
    return { id: oid(parts[0]), params };
}
/** The signature check for one SignerInfo; returns a reason when it fails. */
function checkSignature(sigAlg, digest, data, signature, key) {
    const type = key.asymmetricKeyType;
    try {
        if (sigAlg.id === OID.rsaEncryption || RSA_WITH[sigAlg.id]) {
            if (type !== 'rsa')
                return `signature algorithm is RSA but the signer key is ${type}`;
            const hash = RSA_WITH[sigAlg.id] ?? digest;
            return cryptoVerify(hash, data, { key, padding: constants.RSA_PKCS1_PADDING }, signature) ? null : 'the TSA signature does not verify';
        }
        if (sigAlg.id === OID.rsaPss) {
            if (type !== 'rsa' && type !== 'rsa-pss')
                return `signature algorithm is RSA-PSS but the signer key is ${type}`;
            let hash = 'sha1';
            let mgfHash = 'sha1';
            let saltLength = 20;
            for (const p of sigAlg.params ? children(sigAlg.params) : []) {
                const inner = children(p)[0];
                if (p.tag === 0xa0)
                    hash = DIGESTS[algorithm(inner).id] ?? 'unknown';
                if (p.tag === 0xa1) {
                    const mgf = algorithm(inner);
                    if (mgf.id !== OID.mgf1 || !mgf.params)
                        return 'RSA-PSS mask generation is not MGF1';
                    mgfHash = DIGESTS[algorithm(mgf.params).id] ?? 'unknown';
                }
                if (p.tag === 0xa2)
                    saltLength = Number(integer(inner));
            }
            if (!SIGNING_DIGESTS.has(hash) || mgfHash !== hash)
                return `RSA-PSS with ${hash}/${mgfHash} is not accepted`;
            return cryptoVerify(hash, data, { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength }, signature) ? null : 'the TSA signature does not verify';
        }
        if (ECDSA_WITH[sigAlg.id]) {
            if (type !== 'ec')
                return `signature algorithm is ECDSA but the signer key is ${type}`;
            return cryptoVerify(ECDSA_WITH[sigAlg.id], data, key, signature) ? null : 'the TSA signature does not verify';
        }
        if (sigAlg.id === OID.ed25519) {
            if (type !== 'ed25519')
                return `signature algorithm is Ed25519 but the signer key is ${type}`;
            return cryptoVerify(null, data, key, signature) ? null : 'the TSA signature does not verify';
        }
    }
    catch (e) {
        return `the TSA signature could not be checked: ${e.message}`;
    }
    return `signature algorithm ${sigAlg.id} is not supported`;
}
/** Builds signer -> ... -> pinned root, every link verified and valid at `at`. */
function buildChain(signer, pool, roots, at) {
    const chain = [signer];
    let current = signer;
    for (let depth = 0; depth < MAX_CHAIN; depth++) {
        const issuedBy = (c) => current.issuer.equals(c.subject) && current.x509.checkIssued(c.x509) && current.x509.verify(c.x509.publicKey);
        const root = roots.find(issuedBy);
        if (root) {
            if (!validAt(root, at))
                return `the trusted root ${subjectLine(root.x509)} was not valid at the stamped time`;
            return { chain, root };
        }
        const next = pool.find((c) => !chain.includes(c) && issuedBy(c));
        if (!next)
            return `the TSA certificate does not chain to a trusted root (stopped at ${subjectLine(current.x509)})`;
        if (!next.x509.ca)
            return `${subjectLine(next.x509)} signs certificates but is not a CA`;
        if (!validAt(next, at))
            return `${subjectLine(next.x509)} was not valid at the stamped time`;
        if (next.eku && !next.eku.oids.includes(OID.timeStamping) && !next.eku.oids.includes(OID.anyExtendedKeyUsage)) {
            return `${subjectLine(next.x509)} is not allowed to issue timestamping certificates`;
        }
        chain.push(next);
        current = next;
    }
    return 'the certificate chain is too long';
}
const isoTime = (d) => d.toISOString().replace('.000Z', 'Z');
/**
 * Verifies an RFC 3161 TimeStampResp or TimeStampToken (DER) for a SHA-256 digest given as hex.
 * Never throws: a malformed token is refused with a reason.
 */
export function verifyTimestamp(token, sha256Hex, opts = {}) {
    const result = { ok: false, reasons: [], time: null, tsaSubject: null, root: null, chain: [], serialNumber: null, policy: null, signatureAlgorithm: null };
    const refuse = (reason) => {
        result.reasons.push(reason);
        return result;
    };
    const digest = Buffer.from(sha256Hex, 'hex');
    if (digest.length !== 32 || digest.toString('hex') !== sha256Hex.toLowerCase())
        return refuse('the digest to check is not a SHA-256 hex string');
    try {
        // TimeStampResp ::= SEQUENCE { status PKIStatusInfo, timeStampToken OPTIONAL }, or the token alone.
        let contentInfo = parse(token);
        const top = children(expect(contentInfo, TAG.SEQUENCE, 'token'));
        if (top[0]?.tag === TAG.SEQUENCE) {
            const status = integer(children(top[0])[0]);
            if (status !== BigInt(0) && status !== BigInt(1))
                return refuse(`the timestamp authority refused the request (status ${status})`);
            contentInfo = expect(top[1], TAG.SEQUENCE, 'timeStampToken');
        }
        const ci = children(contentInfo);
        if (oid(ci[0]) !== OID.signedData)
            return refuse('the token is not CMS SignedData');
        const signedData = children(expect(children(expect(ci[1], 0xa0, 'content'))[0], TAG.SEQUENCE, 'SignedData'));
        // SignedData ::= SEQUENCE { version, digestAlgorithms, encapContentInfo, [0] certificates, [1] crls, signerInfos }
        const encap = children(expect(signedData[2], TAG.SEQUENCE, 'encapContentInfo'));
        if (oid(encap[0]) !== OID.tstInfo)
            return refuse('the signed content is not TSTInfo');
        const tstInfoDer = octets(children(expect(encap[1], 0xa0, 'eContent'))[0]);
        const certNodes = signedData.find((n, i) => i > 2 && n.tag === 0xa0);
        const signerInfos = children(expect(signedData[signedData.length - 1], TAG.SET, 'signerInfos'));
        // TSTInfo ::= SEQUENCE { version, policy, messageImprint, serialNumber, genTime, accuracy?, ordering?, nonce?, tsa?, extensions? }
        const tst = children(expect(parse(tstInfoDer), TAG.SEQUENCE, 'TSTInfo'));
        if (integer(tst[0]) !== BigInt(1))
            return refuse('TSTInfo version is not 1');
        result.policy = oid(tst[1]);
        const imprint = children(expect(tst[2], TAG.SEQUENCE, 'messageImprint'));
        const imprintAlg = algorithm(imprint[0]);
        if (DIGESTS[imprintAlg.id] !== 'sha256')
            return refuse(`the message imprint uses ${DIGESTS[imprintAlg.id] ?? imprintAlg.id}, not SHA-256`);
        if (!octets(imprint[1]).equals(digest))
            return refuse('the token stamps a different digest');
        result.serialNumber = integer(tst[3]).toString(16);
        const genTime = time(expect(tst[4], TAG.GENERALIZED_TIME, 'genTime'));
        if (opts.nonce !== undefined) {
            const want = typeof opts.nonce === 'bigint' ? opts.nonce : BigInt(`0x${Buffer.from(opts.nonce).toString('hex') || '0'}`);
            const got = tst.slice(5).find((n) => n.tag === TAG.INTEGER);
            if (!got || integer(got) !== want)
                return refuse('the reply does not carry the nonce we sent');
        }
        // The certificates the token carries; anything that does not parse as X.509 is ignored.
        const pool = [];
        for (const n of certNodes ? children(certNodes) : []) {
            if (n.tag !== TAG.SEQUENCE)
                continue;
            try {
                pool.push(readCert(Buffer.from(n.raw)));
            }
            catch {
                // not a certificate we can read
            }
        }
        for (const pem of pemCerts(opts.extraCerts ?? []))
            pool.push(fromPem(pem));
        if (signerInfos.length !== 1)
            return refuse(`the token has ${signerInfos.length} signers, not one`);
        // SignerInfo ::= SEQUENCE { version, sid, digestAlgorithm, [0] signedAttrs, signatureAlgorithm, signature, [1] unsignedAttrs? }
        const si = children(expect(signerInfos[0], TAG.SEQUENCE, 'SignerInfo'));
        const sid = si[1];
        let signer;
        if (sid.tag === TAG.SEQUENCE) {
            const [issuer, serial] = children(sid);
            const want = integer(serial);
            signer = pool.find((c) => c.issuer.equals(issuer.raw) && c.serial === want);
        }
        else if (sid.tag === 0x80) {
            signer = pool.find((c) => c.ski?.equals(sid.value));
        }
        else {
            return refuse('the signer identifier is neither issuerAndSerialNumber nor subjectKeyIdentifier');
        }
        if (!signer)
            return refuse('the signer certificate is not in the token');
        result.tsaSubject = subjectLine(signer.x509);
        const digestAlg = DIGESTS[algorithm(si[2]).id];
        if (!digestAlg || !SIGNING_DIGESTS.has(digestAlg))
            return refuse(`the signer digest ${digestAlg ?? algorithm(si[2]).id} is not accepted`);
        const signedAttrs = si[3];
        if (signedAttrs?.tag !== 0xa0)
            return refuse('the signer has no signed attributes');
        const attrs = attributes(signedAttrs);
        const sigAlg = algorithm(si[4]);
        result.signatureAlgorithm = sigAlg.id;
        const signature = octets(expect(si[5], TAG.OCTET_STRING, 'signature'));
        const ct = attrs.get(OID.contentType);
        if (ct?.length !== 1 || oid(ct[0]) !== OID.tstInfo)
            result.reasons.push('the signed content-type is not id-ct-TSTInfo');
        const md = attrs.get(OID.messageDigest);
        if (md?.length !== 1 || !octets(md[0]).equals(createHash(digestAlg).update(tstInfoDer).digest())) {
            result.reasons.push('the signed message-digest does not match the TSTInfo (the token was altered)');
        }
        // ESS signing-certificate: the signature must name the certificate it was made with.
        const v2 = attrs.get(OID.signingCertificateV2);
        const v1 = attrs.get(OID.signingCertificate);
        if (!v1 && !v2)
            result.reasons.push('the signed attributes do not bind the signer certificate');
        if (v2) {
            const first = children(children(children(v2[0])[0])[0]);
            const hasAlg = first[0].tag === TAG.SEQUENCE;
            const alg = hasAlg ? DIGESTS[algorithm(first[0]).id] : 'sha256';
            const hash = octets(first[hasAlg ? 1 : 0]);
            if (!alg || alg === 'sha1' || !createHash(alg).update(signer.raw).digest().equals(hash))
                result.reasons.push('signing-certificate-v2 names another certificate');
        }
        if (v1) {
            const hash = octets(children(children(children(v1[0])[0])[0])[0]);
            if (!createHash('sha1').update(signer.raw).digest().equals(hash))
                result.reasons.push('signing-certificate names another certificate');
        }
        const sigProblem = checkSignature(sigAlg, digestAlg, retag(signedAttrs, TAG.SET), signature, signer.x509.publicKey);
        if (sigProblem)
            result.reasons.push(sigProblem);
        if (!signer.eku || !signer.eku.oids.includes(OID.timeStamping))
            result.reasons.push('the signer certificate is not for timestamping (no id-kp-timeStamping)');
        else if (!signer.eku.critical)
            result.reasons.push('the signer certificate marks timestamping as non-critical');
        else if (signer.eku.oids.length !== 1)
            result.reasons.push('the signer certificate allows uses other than timestamping');
        if (!validAt(signer, genTime))
            result.reasons.push('the stamped time is outside the signer certificate validity');
        const roots = pemCerts(opts.trustedRoots ?? TSA_ROOT_PEMS).map(fromPem);
        const built = buildChain(signer, pool, roots, genTime);
        if (typeof built === 'string')
            result.reasons.push(built);
        else {
            result.chain = [...built.chain, built.root].map((c) => subjectLine(c.x509));
            result.root = subjectLine(built.root.x509);
        }
        if (!result.reasons.length) {
            result.ok = true;
            result.time = isoTime(genTime);
        }
        return result;
    }
    catch (e) {
        return refuse(`the token is malformed: ${e.message}`);
    }
}
