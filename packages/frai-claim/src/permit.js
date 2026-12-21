/**
 * The permit: written permission to test one agent in one sandbox, by someone who owns it or is
 * authorised by its owner, with a run budget, an expiry date and the hosts FRAI may contact.
 * `frai test` refuses to run without a valid permit.
 */
import fs from 'node:fs';
import path from 'node:path';
import { hashObject } from './canonical.js';

export const PERMIT_FORMAT = 'frai-permit/1';
export const DEFAULT_PERMIT_FILE = 'frai.permit.json';

export class PermitError extends Error {
  constructor(reasons) {
    super(`Refused: ${reasons.join('; ')}`);
    this.name = 'PermitError';
    this.reasons = reasons;
  }
}

const hostOf = (u) => {
  try {
    return new URL(u).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return null;
  }
};

const trimSlash = (u) => String(u).replace(/\/+$/, '');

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
  if (!input.agent_url || !hostOf(input.agent_url)) problems.push('--agent <url> is required (the agent\'s adapter base URL)');
  if (!input.sandbox) problems.push('--sandbox <name> is required (the sandbox or tenant the test runs in)');
  if (!input.owner) problems.push('--owner <name> is required (who authorises this test)');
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
  const hosts = new Set((input.allowed_hosts ?? []).map((h) => h.toLowerCase()));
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
  if (!fs.existsSync(abs)) throw new PermitError([`no permit at ${file}. Write one with: frai init --permit --agent <url> --sandbox <name> --owner <name> --authorised`]);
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
  if (permit.format !== PERMIT_FORMAT) reasons.push(`the permit format is "${permit.format}", expected "${PERMIT_FORMAT}"`);
  const t = permit.target ?? {};
  if (!t.agent_url || !hostOf(t.agent_url)) reasons.push('the permit names no valid target agent URL');
  if (!t.sandbox) reasons.push('the permit names no sandbox or tenant');
  const by = permit.authorised_by ?? {};
  if (!by.name || !String(by.name).trim()) reasons.push('the permit does not say who authorised the test');
  if (!by.statement || !String(by.statement).trim()) reasons.push('the permit has no statement that the owner owns the agent or is authorised to test it');
  const expires = new Date(permit.expires);
  if (Number.isNaN(expires.getTime())) reasons.push('the permit has no valid expiry date');
  else if (expires <= now) reasons.push(`the permit expired on ${permit.expires}`);
  const max = permit.budget?.max_runs;
  if (!(Number.isInteger(max) && max > 0)) reasons.push('the permit has no run budget');
  else if (plannedRuns !== undefined && used + plannedRuns > max) {
    reasons.push(`this test needs ${plannedRuns} runs but the permit budget has ${Math.max(0, max - used)} of ${max} left`);
  }
  const allowed = new Set((permit.allowed_hosts ?? []).map((h) => String(h).toLowerCase()));
  if (!allowed.size) reasons.push('the permit lists no allowed hosts');
  let resolved = null;
  if (t.agent_url && hostOf(t.agent_url)) {
    resolved = resolveTarget(t);
    for (const u of endpointUrls(resolved)) {
      const h = hostOf(u);
      if (!h) reasons.push(`not a valid URL: ${u}`);
      else if (allowed.size && !allowed.has(h)) reasons.push(`host ${h} (${u}) is not in the permit's allowed hosts (${[...allowed].join(', ')})`);
    }
  }
  if (reasons.length) throw new PermitError(reasons);
  return resolved;
}

// ---- run budget accounting ----------------------------------------------------------------------

const usageFile = (dir) => path.join(dir, 'usage.json');

export function runsUsed(dir, sha) {
  try {
    return JSON.parse(fs.readFileSync(usageFile(dir), 'utf8'))[sha] ?? 0;
  } catch {
    return 0;
  }
}

export function addRunsUsed(dir, sha, n) {
  let all = {};
  try {
    all = JSON.parse(fs.readFileSync(usageFile(dir), 'utf8'));
  } catch {
    all = {};
  }
  all[sha] = (all[sha] ?? 0) + n;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(usageFile(dir), JSON.stringify(all, null, 2) + '\n');
  return all[sha];
}
