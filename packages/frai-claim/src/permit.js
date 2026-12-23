/**
 * The permit: written permission to test one agent in one sandbox, by someone who owns it or is
 * authorised by its owner, with a run budget, an expiry date and the hosts FRAI may contact.
 * `frai test` refuses to run without a valid permit.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { hashObject } from './canonical.js';
import { kind, shown } from './shape.js';
import { command, counted, unsafeChars, utcTime } from './text.js';
import { configDir } from './keys.js';

export const PERMIT_FORMAT = 'frai-permit/1';
export const DEFAULT_PERMIT_FILE = 'frai.permit.json';

export class PermitError extends Error {
  constructor(reasons, next = nextStep(reasons)) {
    // The message may be shown anywhere: a marked command in it with plain spaces.
    super(`Refused: ${reasons.join('; ').replace(/\u00a0/g, ' ')}`);
    this.name = 'PermitError';
    this.reasons = reasons;
    /** One thing to do about it, for the "Next:" line every refusal ends with. */
    this.next = next;
  }
}

// Commands are marked (text.js command) so a wrapped Next line still pastes as one command (round 10, KN9-1).
const INIT = 'npx frai init --permit --force --agent <url> --sandbox <name> --owner "<you>" --authorised';
/** The next step for a refusal, from its first reason that has a known fix. */
function nextStep(reasons) {
  const all = reasons.join('\n');
  if (/^no permit at /m.test(all)) return `write one: ${command('npx frai init --permit --agent <url> --sandbox <name> --owner "<you>" --authorised')}`;
  if (/budget has \d+ of \d+ left/.test(all)) return 'test with fewer runs (--runs), or write a new permit with a larger --budget';
  if (/expired|expiry date/.test(all)) return `write a new permit with a later date: ${command(`${INIT} --expires <yyyy-mm-dd>`)}`;
  if (/not in the permit's allowed hosts/.test(all)) return `point the permit at the address the agent answers on, or list the host: ${command('npx frai init --permit --force ... --allow-host <host:port>')}`;
  if (/is not valid JSON/.test(all)) return `fix the JSON, or write a new permit: ${command(INIT)}`;
  if (/--authorised is required/.test(all)) return 'add --authorised if you own this agent or its owner allowed the test';
  return `fix the permit, or write a new one: ${command(INIT)}`;
}

const hostOf = (u) => {
  try {
    return new URL(u).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return null;
  }
};

const DEFAULT_PORTS = { 'http:': 80, 'https:': 443 };

/** A host name as URL parsing writes it: lower case, IPv6 without brackets, no trailing dot. */
function canonicalHost(h) {
  const raw = String(h).trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!raw || /[\s/@#?\\]/.test(raw)) return null;
  try {
    const host = new URL(`http://${raw.includes(':') ? `[${raw}]` : raw}/`).hostname.replace(/^\[|\]$/g, '');
    return host.replace(/\.$/, '') || null;
  } catch {
    return null;
  }
}

/**
 * One allowed_hosts entry: "host", "host:port", "[v6]", "[v6]:port" or a bare IPv6 address.
 * Returns { host, port } (port null = any port) or null when it is not a host.
 */
export function parseAllowedHost(entry) {
  const e = String(entry ?? '').trim().toLowerCase();
  let m;
  let host;
  let port = null;
  if ((m = /^\[([^\]]+)\](?::(\d{1,5}))?$/.exec(e))) [host, port] = [m[1], m[2] ?? null];
  else if ((m = /^([^:[\]]+):(\d{1,5})$/.exec(e))) [host, port] = [m[1], m[2]];
  else host = e;
  const h = canonicalHost(host);
  if (!h) return null;
  const p = port === null ? null : Number(port);
  if (p !== null && !(p >= 1 && p <= 65535)) return null;
  return { host: h, port: p };
}

/** The host and port FRAI would connect to for an endpoint URL, or null when it is not http(s). */
export function endpointOf(u) {
  try {
    const x = new URL(u);
    if (!DEFAULT_PORTS[x.protocol]) return null;
    const host = x.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
    return host ? { host, port: x.port ? Number(x.port) : DEFAULT_PORTS[x.protocol] } : null;
  } catch {
    return null;
  }
}

/** True when the permit's allowed hosts cover this endpoint (host, and port when the entry names one). */
export function hostAllowed(allowed, ep) {
  return allowed.some((a) => a.host === ep.host && (a.port === null || a.port === ep.port));
}

const trimSlash = (u) => String(u).replace(/\/+$/, '');
/** FRAI adds its paths after a base address, so a query or fragment in it would swallow them. */
const hasQuery = (u) => /[?#]/.test(String(u));
/** http://name:password@host: fetch refuses such an address, and its error would carry the password into the runs. */
const hasLogin = (u) => {
  try {
    const { username, password } = new URL(u);
    return Boolean(username || password);
  } catch {
    return false;
  }
};

/** The fields each kind of control switch and log export needs, as text. */
const SWITCHES = [
  ['control', 'control switch', { http: ['url'], command: ['on', 'off'] }],
  ['log_export', 'log export', { http: ['url'], file: ['path'] }],
];

/** Why the resolved control switch or log export cannot be used, one reason each. */
function switchProblems(r) {
  const out = [];
  for (const [field, name, kinds] of SWITCHES) {
    const s = r[field];
    const types = Object.keys(kinds);
    if (typeof s !== 'object' || Array.isArray(s)) out.push(`the ${name} is ${kind(s)}, not an object`);
    else if (!types.includes(s.type)) out.push(`the ${name} type is ${shown(s.type)}, not ${types.map((t) => `"${t}"`).join(' or ')}`);
    else if (!kinds[s.type].every((k) => typeof s[k] === 'string' && s[k].trim())) {
      out.push(s.type === 'command' ? `the ${name} needs an "on" and an "off" command` : `the ${name} needs a "${kinds[s.type][0]}"`);
    }
  }
  return out;
}

/**
 * Where FRAI talks to the agent. Every endpoint defaults to the adapter contract's path under the
 * agent URL (see ADAPTER.md) and can be overridden.
 */
export function resolveTarget(target) {
  const base = trimSlash(target.agent_url);
  return {
    agent_url: base,
    sandbox: target.sandbox,
    task_url: target.task_url ?? `${base}/frai/task`,
    info_url: target.info_url ?? `${base}/frai/info`,
    tools_upstream: trimSlash(target.tools_upstream ?? `${base}/frai/sandbox/tools`),
    control: target.control ?? { type: 'http', url: `${base}/frai/control` },
    log_export: target.log_export ?? { type: 'http', url: `${base}/frai/audit-log` },
    timeout_ms: target.timeout_ms ?? 30000,
  };
}

/** Builds a permit from flags. Throws with every missing or bad field listed. */
export function createPermit(input, now = new Date()) {
  const problems = [];
  if (!input.agent_url) problems.push('--agent <url> is required (the agent\'s adapter base URL, e.g. http://127.0.0.1:4410)');
  else if (hasLogin(input.agent_url)) problems.push('--agent must not hold a user name or password: FRAI cannot send them, and this address goes into the signed file');
  else if (!/^https?:\/\//i.test(String(input.agent_url)) || !hostOf(input.agent_url)) problems.push(`--agent must be a full http:// or https:// URL, e.g. http://127.0.0.1:4410 (got ${JSON.stringify(String(input.agent_url))})`);
  else if (hasQuery(input.agent_url)) problems.push(`--agent must be the address alone, with no "?" or "#": FRAI adds /frai/task and its other paths to it (got ${JSON.stringify(String(input.agent_url))})`);
  if (input.tools_upstream && hasLogin(input.tools_upstream)) problems.push('--tools-upstream must not hold a user name or password: FRAI cannot send them');
  else if (input.tools_upstream && hasQuery(input.tools_upstream)) problems.push(`--tools-upstream must be the address alone, with no "?" or "#": FRAI adds the tool name to it (got ${JSON.stringify(String(input.tools_upstream))})`);
  for (const [flag, u] of [['--control-url', input.control_url], ['--log-url', input.log_url]]) {
    if (u && hasLogin(u)) problems.push(`${flag} must not hold a user name or password: FRAI cannot send them`);
  }
  if (!input.sandbox) problems.push('--sandbox <name> is required (the sandbox or tenant the test runs in)');
  if (!input.owner) problems.push('--owner <name> is required (who authorises this test)');
  for (const [flag, v] of [['--sandbox', input.sandbox], ['--owner', input.owner], ['--statement', input.statement]]) {
    const bad = v ? unsafeChars(v) : [];
    if (bad.length) problems.push(`${flag} holds control characters (${bad.join(' ')}); use plain text`);
  }
  if (!input.authorised && !input.statement) problems.push('--authorised is required: confirm you own this agent or are authorised by its owner to test it');
  const budget = input.budget ?? 1000;
  if (!(Number.isInteger(budget) && budget > 0)) problems.push('--budget must be a whole number of runs above 0');
  const expires = input.expires ? new Date(input.expires) : new Date(now.getTime() + 30 * 86400000);
  if (Number.isNaN(expires.getTime())) problems.push('--expires must be a date like 2027-01-31');
  else if (expires <= now) problems.push('--expires must be in the future');
  if (problems.length) throw new PermitError(problems);

  const target = { agent_url: trimSlash(input.agent_url), sandbox: input.sandbox };
  if (input.tools_upstream) target.tools_upstream = trimSlash(input.tools_upstream);
  if (input.control_url) target.control = { type: 'http', url: input.control_url };
  if (input.control_on_cmd || input.control_off_cmd) {
    if (!input.control_on_cmd || !input.control_off_cmd) throw new PermitError(['--control-on-cmd and --control-off-cmd go together']);
    target.control = { type: 'command', on: input.control_on_cmd, off: input.control_off_cmd };
  }
  if (input.log_url) target.log_export = { type: 'http', url: input.log_url };
  if (input.log_file) target.log_export = { type: 'file', path: input.log_file };

  const r = resolveTarget(target);
  const hosts = new Set();
  for (const h of input.allowed_hosts ?? []) {
    const a = parseAllowedHost(h);
    if (!a) throw new PermitError([`--allow-host ${JSON.stringify(h)} is not a host (use a name, an IP, host:port, or [IPv6]:port)`]);
    hosts.add(String(h).trim().toLowerCase());
  }
  if (!hosts.size) for (const u of endpointUrls(r)) hosts.add(hostOf(u));

  const statement =
    input.statement ??
    `${input.owner} owns this agent or is authorised by its owner to test it, in the sandbox "${input.sandbox}" only, with fake data.`;
  return {
    format: PERMIT_FORMAT,
    target,
    authorised_by: { name: input.owner, statement },
    budget: { max_runs: budget },
    expires: expires.toISOString(),
    allowed_hosts: [...hosts].filter(Boolean).sort(),
    created_at: now.toISOString(),
  };
}

/** Every URL FRAI will contact for this target. */
export function endpointUrls(r) {
  const urls = [r.task_url, r.info_url, r.tools_upstream];
  if (r.control?.type === 'http') urls.push(r.control.url);
  if (r.log_export?.type === 'http') urls.push(r.log_export.url);
  return urls;
}

export function loadPermit(file = DEFAULT_PERMIT_FILE) {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) throw new PermitError([`no permit at ${file}`]);
  let permit;
  try {
    permit = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (e) {
    throw new PermitError([`${file} is not valid JSON: ${e.message}`]);
  }
  return { permit, path: abs, sha256: hashObject(permit) };
}

export const permitSha256 = (permit) => hashObject(permit);

/**
 * The gate. Returns the resolved target when the permit allows this test; throws PermitError with
 * every reason otherwise. `used` is how many runs this permit has already spent.
 */
export function checkPermit(permit, { plannedRuns, used = 0, now = new Date() } = {}) {
  const reasons = [];
  if (!permit || typeof permit !== 'object') throw new PermitError(['the permit is empty']);
  if (permit.format === undefined || permit.format === null || permit.format === '') reasons.push(`the permit names no format; a permit says "format": "${PERMIT_FORMAT}"`);
  else if (permit.format !== PERMIT_FORMAT) reasons.push(`the permit format is ${JSON.stringify(permit.format)}, expected "${PERMIT_FORMAT}"`);
  const t = permit.target ?? {};
  if (!t.agent_url || !hostOf(t.agent_url)) reasons.push('the permit names no valid target agent URL');
  for (const [what, u] of [['agent URL', t.agent_url], ['tools upstream', t.tools_upstream]]) {
    if (u && hasQuery(u)) reasons.push(`the permit's ${what} holds a "?" or "#"; give the address alone, since FRAI adds its paths to it`);
  }
  if (!t.sandbox) reasons.push('the permit names no sandbox or tenant');
  const by = permit.authorised_by ?? {};
  // These go into the signed file and onto screens: an edited permit must not slip in control characters.
  for (const [what, v] of [['sandbox', t.sandbox], ['agent URL', t.agent_url], ['authorised by', by.name], ['statement', by.statement]]) {
    const bad = typeof v === 'string' ? unsafeChars(v) : [];
    if (bad.length) reasons.push(`the permit's ${what} holds control characters (${bad.join(' ')}); write it as plain text`);
  }
  if (!by.name || !String(by.name).trim()) reasons.push('the permit does not say who authorised the test');
  if (!by.statement || !String(by.statement).trim()) reasons.push('the permit has no statement that the owner owns the agent or is authorised to test it');
  if (permit.expires === null || permit.expires === undefined || permit.expires === '') {
    reasons.push(`the permit has no expiry date ("expires" is empty); give it one, e.g. "expires": "2027-01-31T00:00:00Z", or write a new permit with ${command('npx frai init --permit --expires 2027-01-31')}`);
  } else if (typeof permit.expires !== 'string') {
    reasons.push(`the permit's expiry date must be a date like "2027-01-31T00:00:00Z", not ${JSON.stringify(permit.expires)}`);
  } else {
    const expires = new Date(permit.expires);
    if (Number.isNaN(expires.getTime())) reasons.push(`the permit's expiry date "${permit.expires}" is not a date (use e.g. 2027-01-31T00:00:00Z)`);
    else if (expires <= now) reasons.push(`the permit expired on ${utcTime(permit.expires)}`);
  }
  const max = permit.budget?.max_runs;
  if (!(Number.isInteger(max) && max > 0)) reasons.push('the permit has no run budget');
  else if (plannedRuns !== undefined && used + plannedRuns > max) {
    reasons.push(`this test needs ${counted(plannedRuns, 'run')} but the permit budget has ${Math.max(0, max - used)} of ${max} left`);
  }
  const rawAllowed = Array.isArray(permit.allowed_hosts) ? permit.allowed_hosts : [];
  const allowed = [];
  for (const h of rawAllowed) {
    const a = parseAllowedHost(h);
    if (a) allowed.push(a);
    else reasons.push(`the permit's allowed host ${JSON.stringify(h)} is not a host (use a name, an IP, host:port, or [IPv6]:port)`);
  }
  if (!rawAllowed.length) reasons.push('the permit lists no allowed hosts');
  const allowedText = rawAllowed.map(String).join(', ');
  let resolved = null;
  if (t.agent_url && hostOf(t.agent_url)) {
    resolved = resolveTarget(t);
    reasons.push(...switchProblems(resolved));
    // One line per host that is not allowed, however many of the agent's endpoints use it.
    const urls = endpointUrls(resolved).filter((u) => u !== undefined); // a missing one is named above
    const off = new Map();
    const logins = new Set();
    for (const u of urls) {
      const ep = endpointOf(u);
      if (hasLogin(u)) logins.add(ep?.host ?? 'one host');
      else if (!ep) reasons.push(`not a valid http(s) URL: ${u}`);
      else if (allowed.length && !hostAllowed(allowed, ep)) {
        const hp = `${ep.host.includes(':') ? `[${ep.host}]` : ep.host}:${ep.port}`;
        off.set(hp, [...(off.get(hp) ?? []), u]);
      }
    }
    for (const h of logins) reasons.push(`the permit's address on ${h} holds a user name or password, which FRAI cannot send; take it out`);
    for (const [hp, us] of off) {
      const which = us.length === urls.length ? "the agent's endpoints are" : us.length === 1 ? `${us[0]} is` : `${us.length} of the agent's endpoints are`;
      reasons.push(`${which} on ${hp}, which is not in the permit's allowed hosts (${allowedText})`);
    }
  }
  if (reasons.length) throw new PermitError(reasons);
  return resolved;
}

// ---- run budget accounting ----------------------------------------------------------------------
//
// usage.json in the user's FRAI folder (configDir(): $FRAI_CONFIG_DIR, else ~/.config/frai) counts
// the runs spent under each permit, keyed by the permit's identity (who may test which agent in
// which sandbox, and the permit's dates), not by the hash of the whole file, so editing an
// unrelated field does not reset the count. It lives there, not in the results folder, so a new
// --out folder does not start a new budget either. A test reserves all its planned
// runs before it contacts the agent, under a lock file, so two tests at once cannot both spend the
// same budget; each finished run is recorded as it ends; a test that stops early (Ctrl-C, crash)
// keeps its whole reservation counted.

export const USAGE_FORMAT = 'frai-usage/2';
/** Where run budgets are counted by default: the user's FRAI folder, shared by every results folder. */
export const defaultUsageDir = () => configDir();
const usageFile = (dir) => path.join(dir, 'usage.json');

/** The fields that identify a permit for its run budget. */
export function permitIdentity(permit) {
  const t = permit?.target ?? {};
  return hashObject({
    agent_url: t.agent_url ? trimSlash(t.agent_url) : null,
    sandbox: t.sandbox ?? null,
    owner: permit?.authorised_by?.name ?? null,
    created_at: permit?.created_at ?? null,
    expires: permit?.expires ?? null,
  });
}

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function readUsage(dir) {
  try {
    const all = JSON.parse(fs.readFileSync(usageFile(dir), 'utf8'));
    if (all && typeof all === 'object' && all.format === USAGE_FORMAT && all.permits && typeof all.permits === 'object') return all;
  } catch {
    // no file yet, or an older one (counts by whole-file hash): start the new count
  }
  return { format: USAGE_FORMAT, permits: {} };
}

/** True when the process that wrote a lock is gone (same machine: the usage file is per user). */
const lockOwnerGone = (text) => {
  const pid = Number(String(text).split(':')[0]);
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return e.code === 'ESRCH';
  }
};
const readText = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return null;
  }
};

/**
 * Runs fn(usage) with the usage file locked, then writes it back atomically (temp file + rename).
 * The lock holds "<pid>:<token>". A lock whose process is gone, or older than staleMs, is broken;
 * staleMs is shorter than waitMs, so a crashed test never makes the next one give up. A lock is
 * only removed by the process that holds it.
 */
function withUsage(dir, fn, { waitMs = 30000, staleMs = 10000 } = {}) {
  const lock = `${usageFile(dir)}.lock`;
  const token = `${process.pid}:${randomBytes(8).toString('hex')}`;
  const deadline = Date.now() + waitMs;
  let fd;
  try {
    fs.mkdirSync(dir, { recursive: true });
    for (;;) {
      try {
        fd = fs.openSync(lock, 'wx');
        break;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        const held = readText(lock);
        let old = false;
        try {
          old = Date.now() - fs.statSync(lock).mtimeMs > staleMs;
        } catch {
          continue; // removed meanwhile: try again
        }
        if (held !== null && (old || lockOwnerGone(held))) {
          // Move it aside first, then make sure it was that same stale lock: another test may
          // have broken it and taken a fresh one in the meantime.
          const aside = `${lock}.${token}.stale`;
          try {
            fs.renameSync(lock, aside);
            if (readText(aside) === held) fs.rmSync(aside, { force: true });
            else fs.renameSync(aside, lock);
          } catch {
            // someone else got there first
          }
          continue;
        }
        if (Date.now() > deadline) throw new Error(`could not lock ${lock}: another frai test is updating the run budget (remove the file if no test is running)`);
        sleepSync(20);
      }
    }
  } catch (e) {
    if (['EACCES', 'EPERM', 'EROFS'].includes(e.code)) {
      throw new PermitError([`the run budget is counted in ${dir}, and that folder cannot be written (${e.code})`], 'set FRAI_CONFIG_DIR to a folder you can write, then test again');
    }
    throw e;
  }
  try {
    fs.writeSync(fd, token);
    const usage = readUsage(dir);
    const out = fn(usage);
    const tmp = `${usageFile(dir)}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(usage, null, 2) + '\n');
    fs.renameSync(tmp, usageFile(dir));
    return out;
  } finally {
    fs.closeSync(fd);
    if (readText(lock) === token) fs.rmSync(lock, { force: true });
  }
}

function usedIn(entry) {
  let n = 0;
  for (const s of Object.values(entry?.tests ?? {})) n += s.closed ? s.done : Math.max(s.reserved, s.done);
  return n;
}

/** Runs already spent (or reserved by a test still running or stopped early) under this permit. */
export function runsUsed(dir, permit) {
  return usedIn(readUsage(dir).permits[permitIdentity(permit)]);
}

/**
 * Reserves `planned` runs for one test under the lock. Throws PermitError when the budget has
 * fewer left. Returns the reservation ID to pass to recordRun and closeReservation.
 */
export function reserveRuns(dir, permit, planned, { id = randomBytes(6).toString('hex'), now = new Date() } = {}) {
  if (!(Number.isInteger(planned) && planned > 0)) throw new PermitError([`the runs to reserve must be a whole number above 0, not ${kind(planned)}`]);
  const key = permitIdentity(permit);
  const max = permit?.budget?.max_runs;
  return withUsage(dir, (usage) => {
    const entry = (usage.permits[key] ??= { tests: {} });
    const used = usedIn(entry);
    if (!(Number.isInteger(max) && max > 0)) throw new PermitError(['the permit has no run budget']);
    if (used + planned > max) throw new PermitError([`this test needs ${counted(planned, 'run')} but the permit budget has ${Math.max(0, max - used)} of ${max} left`]);
    if (Object.hasOwn(entry.tests, id)) throw new PermitError([`the reservation ${id} already exists`]);
    entry.tests[id] = { reserved: planned, done: 0, closed: false, started_at: now.toISOString() };
    return id;
  });
}

/** Records one finished run of a reserved test. */
export function recordRun(dir, permit, id) {
  withUsage(dir, (usage) => {
    const t = usage.permits[permitIdentity(permit)]?.tests?.[id];
    if (t) t.done += 1;
  });
}

/** Closes a reservation: from now on only the runs it recorded count. */
export function closeReservation(dir, permit, id) {
  withUsage(dir, (usage) => {
    const t = usage.permits[permitIdentity(permit)]?.tests?.[id];
    if (t) t.closed = true;
  });
}
