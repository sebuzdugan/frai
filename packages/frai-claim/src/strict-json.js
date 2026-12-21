/**
 * A strict JSON reader for signed files (FORMAT.md section 1, "Strict JSON").
 *
 * JSON.parse accepts things that make one file mean two things to two readers:
 *   - duplicate keys ({"verdict":"Holds","verdict":"Fails"}): JSON.parse keeps the last one, other
 *     parsers keep the first;
 *   - numbers that do not survive a round trip: 1e999 reads as Infinity but hashes as null, and
 *     9007199254740993 reads as 9007199254740992;
 *   - number spellings that are not the canonical one (5e2, 8.000, -0), so the bytes on disk are not
 *     the bytes that were hashed.
 * This reader refuses all of them, and nesting deeper than `maxDepth`, with a message that says
 * where. Anything it accepts, JSON.parse reads the same way, and canonical JSON writes every number
 * exactly as the file spells it.
 */

export class StrictJsonError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StrictJsonError';
  }
}

const WS = new Set([0x20, 0x09, 0x0a, 0x0d]);
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/**
 * Parses `text` strictly. Throws StrictJsonError on anything JSON.parse would reject, and on
 * duplicate keys, non-canonical or non-finite numbers, and nesting deeper than maxDepth.
 */
export function parseStrictJson(text, { maxDepth = 256 } = {}) {
  const s = String(text);
  let i = 0;
  const fail = (why) => {
    throw new StrictJsonError(`${why} at character ${i}`);
  };
  const skip = () => {
    while (i < s.length && WS.has(s.charCodeAt(i))) i++;
  };
  const readString = () => {
    // s[i] is the opening quote; find the closing one, then let JSON.parse decode the escapes.
    const start = i;
    i++;
    for (;;) {
      if (i >= s.length) fail('unterminated string');
      const c = s.charCodeAt(i);
      if (c === 0x22) break;
      if (c === 0x5c) i += 2;
      else if (c < 0x20) fail('control character in a string');
      else i++;
    }
    i++;
    try {
      return JSON.parse(s.slice(start, i));
    } catch (e) {
      i = start;
      return fail(`bad string (${e.message})`);
    }
  };
  const readNumber = () => {
    NUMBER.lastIndex = i;
    const m = NUMBER.exec(s);
    if (!m) fail('bad number');
    const token = m[0];
    const n = Number(token);
    if (!Number.isFinite(n)) fail(`number ${token} is not finite`);
    if (JSON.stringify(n) !== token) fail(`number ${token} is not written canonically (canonical: ${JSON.stringify(n)})`);
    i += token.length;
    return n;
  };
  const readValue = (depth) => {
    if (depth > maxDepth) fail(`nested deeper than ${maxDepth} levels`);
    skip();
    if (i >= s.length) fail('unexpected end of input');
    const c = s[i];
    if (c === '{') {
      i++;
      const obj = {};
      const seen = new Set();
      skip();
      if (s[i] === '}') {
        i++;
        return obj;
      }
      for (;;) {
        skip();
        if (s[i] !== '"') fail('expected a key');
        const key = readString();
        if (seen.has(key)) fail(`duplicate key ${JSON.stringify(key)}`);
        seen.add(key);
        skip();
        if (s[i] !== ':') fail('expected ":"');
        i++;
        const v = readValue(depth + 1);
        // defineProperty, so a key named "__proto__" is an own property as with JSON.parse
        Object.defineProperty(obj, key, { value: v, enumerable: true, writable: true, configurable: true });
        skip();
        if (s[i] === ',') {
          i++;
          continue;
        }
        if (s[i] === '}') {
          i++;
          return obj;
        }
        fail('expected "," or "}"');
      }
    }
    if (c === '[') {
      i++;
      const arr = [];
      skip();
      if (s[i] === ']') {
        i++;
        return arr;
      }
      for (;;) {
        arr.push(readValue(depth + 1));
        skip();
        if (s[i] === ',') {
          i++;
          continue;
        }
        if (s[i] === ']') {
          i++;
          return arr;
        }
        fail('expected "," or "]"');
      }
    }
    if (c === '"') return readString();
    if (c === '-' || (c >= '0' && c <= '9')) return readNumber();
    for (const [word, value] of [['true', true], ['false', false], ['null', null]]) {
      if (s.startsWith(word, i)) {
        i += word.length;
        return value;
      }
    }
    return fail(`unexpected ${JSON.stringify(c)}`);
  };
  const v = readValue(0);
  skip();
  if (i < s.length) fail('unexpected text after the JSON value');
  return v;
}
