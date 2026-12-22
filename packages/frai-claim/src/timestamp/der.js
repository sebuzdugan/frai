// Ported from frai-premium lib/evidence/der.ts (types stripped, logic unchanged).
/**
 * A small, strict DER reader: just enough ASN.1 to walk RFC 3161 timestamp tokens (CMS SignedData)
 * and X.509 certificates. It reads definite lengths only (DER never uses indefinite ones) and
 * throws DerError on anything malformed, so a caller can turn any parse failure into a refusal.
 */
export class DerError extends Error {
    constructor(message) {
        super(message);
        this.name = 'DerError';
    }
}
export const TAG = {
    BOOLEAN: 0x01,
    INTEGER: 0x02,
    BIT_STRING: 0x03,
    OCTET_STRING: 0x04,
    NULL: 0x05,
    OID: 0x06,
    UTC_TIME: 0x17,
    GENERALIZED_TIME: 0x18,
    SEQUENCE: 0x30,
    SET: 0x31,
};
/** Reads one TLV at `offset`. */
export function readNode(buf, offset = 0) {
    if (offset + 2 > buf.length)
        throw new DerError('truncated header');
    const tag = buf[offset];
    if ((tag & 0x1f) === 0x1f)
        throw new DerError('high tag numbers are not used here');
    let pos = offset + 1;
    let len = buf[pos++];
    if (len === 0x80)
        throw new DerError('indefinite length is not DER');
    if (len & 0x80) {
        const n = len & 0x7f;
        if (n > 4 || pos + n > buf.length)
            throw new DerError('bad length');
        len = 0;
        for (let i = 0; i < n; i++)
            len = len * 256 + buf[pos++];
    }
    const end = pos + len;
    if (end > buf.length)
        throw new DerError('value runs past the end');
    return {
        tag,
        cls: tag >> 6,
        num: tag & 0x1f,
        constructed: (tag & 0x20) !== 0,
        raw: buf.subarray(offset, end),
        value: buf.subarray(pos, end),
    };
}
/** Reads a buffer that must be exactly one TLV. */
export function parse(buf) {
    const n = readNode(buf, 0);
    if (n.raw.length !== buf.length)
        throw new DerError('trailing bytes after the value');
    return n;
}
/** The child TLVs of a constructed node. */
export function children(node) {
    if (!node.constructed)
        throw new DerError(`tag 0x${node.tag.toString(16)} is not constructed`);
    const out = [];
    let pos = 0;
    while (pos < node.value.length) {
        const c = readNode(node.value, pos);
        out.push(c);
        pos += c.raw.length;
    }
    return out;
}
export function expect(node, tag, what) {
    if (!node)
        throw new DerError(`${what} is missing`);
    if (node.tag !== tag)
        throw new DerError(`${what}: expected tag 0x${tag.toString(16)}, got 0x${node.tag.toString(16)}`);
    return node;
}
/** A dotted OID string from an OBJECT IDENTIFIER node. */
export function oid(node) {
    expect(node, TAG.OID, 'OBJECT IDENTIFIER');
    const v = node.value;
    if (!v.length)
        throw new DerError('empty OID');
    const parts = [];
    let acc = 0;
    for (let i = 0; i < v.length; i++) {
        acc = acc * 128 + (v[i] & 0x7f);
        if (!(v[i] & 0x80)) {
            if (!parts.length)
                parts.push(acc < 80 ? Math.floor(acc / 40) : 2, acc < 80 ? acc % 40 : acc - 80);
            else
                parts.push(acc);
            acc = 0;
        }
        else if (i === v.length - 1) {
            throw new DerError('OID ends mid-arc');
        }
    }
    return parts.join('.');
}
/** An INTEGER as a BigInt (two's complement). */
export function integer(node) {
    expect(node, TAG.INTEGER, 'INTEGER');
    if (!node.value.length)
        throw new DerError('empty INTEGER');
    let n = BigInt(`0x${node.value.toString('hex')}`);
    if (node.value[0] & 0x80)
        n -= BigInt(1) << BigInt(node.value.length * 8);
    return n;
}
/** The bytes of an OCTET STRING, joining the pieces of a constructed (BER) one. */
export function octets(node) {
    if (node.tag === TAG.OCTET_STRING)
        return node.value;
    if (node.tag === (TAG.OCTET_STRING | 0x20))
        return Buffer.concat(children(node).map(octets));
    throw new DerError(`expected OCTET STRING, got 0x${node.tag.toString(16)}`);
}
/** The Date of the parts, or null when there is no such time: Date.UTC would read 30 February as 2 March. */
function utcDate(year, month, day, hour, minute, second, ms = 0) {
    const d = new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms));
    const back = [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()];
    return [year, month, day, hour, minute, second].every((p, i) => p === back[i]) ? d : null;
}
/** A UTCTime or GeneralizedTime as a Date. Fractions of a second are kept to the millisecond. */
export function time(node) {
    const s = node.value.toString('latin1');
    let m;
    if (node.tag === TAG.UTC_TIME) {
        m = s.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/);
        const [yy, ...rest] = m ? m.slice(1, 7).map(Number) : [];
        const d = m && utcDate(yy < 50 ? 2000 + yy : 1900 + yy, ...rest);
        if (!d)
            throw new DerError(`bad UTCTime ${s}`);
        return d;
    }
    if (node.tag === TAG.GENERALIZED_TIME) {
        m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.(\d{1,9}))?Z$/);
        const d = m && utcDate(...m.slice(1, 7).map(Number), m[7] ? Math.floor(Number(`0.${m[7]}`) * 1000) : 0);
        if (!d)
            throw new DerError(`bad GeneralizedTime ${s}`);
        return d;
    }
    throw new DerError(`expected a time, got 0x${node.tag.toString(16)}`);
}
/** The node re-encoded with a different identifier octet (for IMPLICIT [0] SET OF -> SET). */
export function retag(node, tag) {
    const header = node.raw.subarray(0, node.raw.length - node.value.length);
    return Buffer.concat([Buffer.from([tag]), header.subarray(1), node.value]);
}
