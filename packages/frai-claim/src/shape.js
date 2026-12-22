/**
 * The shape every signed frai-evidence/1 manifest has (FORMAT.md sections 3 and 4): which fields
 * it needs and of what type. frai verify fails a file that lacks one, and frai seal never signs
 * such a manifest. Reasons name a field as a reader finds it and never print "undefined" or "null".
 */
import { canonicalJson } from './canonical.js';
import { printable } from './text.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A value as a reader should see it in a message: quoted text, or "(none)" when there is none. */
export const shown = (v) => (v === undefined || v === null ? '(none)' : typeof v === 'string' ? JSON.stringify(v) : kind(v));

/** What a value is, in words, for a reason that never prints "undefined" or "null". */
export function kind(v) {
  if (v === undefined) return 'missing';
  if (v === null) return 'empty';
  if (Array.isArray(v)) return 'a list';
  if (typeof v === 'string') return v === '' ? 'empty text' : `text (${JSON.stringify(v.length > 20 ? `${v.slice(0, 20)}…` : v)})`;
  if (typeof v === 'number') return `the number ${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `${v}`;
  return 'an object';
}
const TYPE = {
  text: [(v) => typeof v === 'string' && v !== '', 'text'],
  'text or empty': [(v) => typeof v === 'string' || v === null, 'text'],
  number: [(v) => Number.isSafeInteger(v), 'a whole number'],
  object: [isObj, 'an object'],
  'object or empty': [(v) => v === null || isObj(v), 'an object'],
  list: [Array.isArray, 'a list'],
  'list of text': [(v) => Array.isArray(v) && v.every((x) => typeof x === 'string'), 'a list of text'],
};
// The fields every signed manifest and pack entry has, and their types (FORMAT.md sections 3 and 4).
const MANIFEST_FIELDS = [
  ['schema', 'text'], ['label', 'text'], ['issuer', 'object'], ['issuer.name', 'text'], ['issuer.type', 'text'], ['key_id', 'text'], ['issued_at', 'text'], ['tool', 'object'],
  ['target', 'object'], ['target.agent_url', 'text'], ['target.sandbox', 'text'], ['target.agent_info', 'object or empty'], ['target.build', 'text or empty'],
  ['permit', 'object'], ['permit.sha256', 'text'], ['permit.authorised_by', 'object'], ['permit.authorised_by.name', 'text'], ['permit.authorised_by.statement', 'text'], ['permit.expires', 'text'], ['permit.allowed_hosts', 'list of text'],
  ['verdict_definitions', 'object'], ['notes', 'list of text'], ['disclaimer', 'text'],
];
const PACK_FIELDS = [
  ['pack_version', 'number'], ['grader', 'text'], ['claim', 'object'], ['claim.id', 'text'], ['claim.text', 'text'], ['claim.quantifier', 'text'],
  ['rule', 'object'], ['rule.sha256', 'text'], ['rule.fixed_at', 'text'], ['rule.body', 'object'], ['rule.timestamp', 'object or empty'],
  ['runs', 'object'], ['runs.total', 'number'], ['runs.per_arm', 'number'], ['runs.first_run_at', 'text or empty'], ['runs.last_run_at', 'text or empty'], ['runs.list', 'list'],
  ['counts', 'object'], ['verdict', 'text'], ['why', 'text'],
];
/**
 * How a pack's rule and the manifest disagree on the permit and the agent, or null. A reader sees
 * the manifest's; the runs were made under the rule's. The build a person names when signing
 * (target.build) is not in the rule.
 */
export function ruleTargetProblem(body, m) {
  const out = [];
  if (body.permit_sha256 !== m.permit.sha256) out.push('the rule names another permit');
  const want = body.target;
  const differ = ['agent_url', 'sandbox', 'agent_info'].filter((k) => !isObj(want) || canonicalJson(want[k] ?? null) !== canonicalJson(m.target[k] ?? null));
  if (differ.length) out.push(`the rule names another target (${differ.map((k) => `target.${k}`).join(', ')})`);
  return out.length ? out.join('; ') : null;
}

const at = (obj, path) => path.split('.').reduce((o, k) => (isObj(o) ? o[k] : undefined), obj);

/**
 * The fields the signed manifest lacks or holds with the wrong type, as "target.sandbox is
 * missing" or "packs[1].pack_version is text ("3"), not a whole number". A field under one that
 * is wrong is not named again. Pack entries that are not packs are left to the packs list check.
 */
export function manifestProblems(m) {
  const out = [];
  const walk = (obj, fields, prefix) => {
    const wrong = [];
    for (const [path, type] of fields) {
      if (wrong.some((w) => path.startsWith(`${w}.`))) continue;
      const v = at(obj, path);
      const [ok, want] = TYPE[type];
      if (ok(v)) continue;
      wrong.push(path);
      out.push(v === undefined ? `${prefix}${path} is missing` : `${prefix}${path} is ${kind(v)}, not ${want}`);
    }
  };
  walk(m, MANIFEST_FIELDS, '');
  (Array.isArray(m.packs) ? m.packs : []).forEach((p, i) => {
    if (isObj(p) && typeof p.pack === 'string') walk(p, PACK_FIELDS, `packs[${i + 1}] (${printable(p.pack)}).`);
  });
  return out;
}
