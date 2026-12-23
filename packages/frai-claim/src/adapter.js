/**
 * The HTTP adapter: how FRAI talks to an agent under test. The contract is written down in
 * ADAPTER.md. All of it is plain HTTP and JSON (or a shell command for the control switch, and a
 * file for the log export), so any agent in any language can be wired to it.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { MAX_NESTING, nestedDeeperThan } from './canonical.js';
import { printable } from './text.js';

export const ADAPTER_VERSION = 'frai-adapter/1';

/**
 * Two open files for what a command says, already deleted by name. Files, not pipes: a server the
 * command leaves running writes on after FRAI has stopped reading, and a closed pipe would end it.
 * None when they cannot be made (a full disk, no temp folder): the switch matters more than its words.
 */
function outputFiles() {
  const fds = [];
  let dir;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-switch-'));
    for (const name of ['stdout', 'stderr']) fds.push(fs.openSync(path.join(dir, name), 'w+', 0o600));
  } catch {
    for (const fd of fds.splice(0)) fs.closeSync(fd);
  }
  try {
    if (dir) fs.rmSync(dir, { recursive: true });
  } catch {
    // Windows may hold them while they are open
  }
  return fds;
}

/** The first words in an open file. */
function firstWords(fd) {
  const b = Buffer.alloc(800);
  try {
    return b.toString('utf8', 0, fs.readSync(fd, b, 0, b.length, 0)).slice(0, 200);
  } catch {
    return '';
  }
}

/**
 * Runs a control command in a shell; resolves to null when it exits 0, else to what went wrong.
 * It gets its own process group: a terminal sends Ctrl-C to the whole group, and a switch must not
 * stop half way. FRAI does not block while it runs: it has to hear a Ctrl-C the moment it comes,
 * since npx passes each one on a second time.
 */
function runCommand(cmd, env, timeoutMs) {
  const ownGroup = process.platform !== 'win32';
  return new Promise((resolve) => {
    const files = outputFiles();
    const [out = 'ignore', err = 'ignore'] = files;
    let child;
    let timer;
    let ended = false;
    const end = (failed) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      const why = failed?.();
      for (const fd of files) fs.closeSync(fd);
      resolve(why ?? null);
    };
    try {
      child = spawn(cmd, { shell: true, detached: ownGroup, windowsHide: true, env, stdio: ['ignore', out, err] });
    } catch (e) {
      return end(() => `did not start: ${e.message}`);
    }
    timer = setTimeout(() => {
      try {
        if (ownGroup) process.kill(-child.pid, 'SIGKILL');
        else child.kill();
      } catch {
        // it has just ended
      }
      end(() => `did not finish in ${timeoutMs / 1000} seconds, so it was stopped`);
    }, timeoutMs);
    child.on('error', (e) => end(() => `did not start: ${e.message}`));
    child.on('exit', (code, signal) => end(code === 0 ? null : () => `exited ${code ?? signal}: ${files.map(firstWords).reverse().find(Boolean) ?? ''}`));
  });
}

/** An address without its query: these messages go into the runs a signed file shows, and a query can hold a token. */
const withoutQuery = (url) => String(url).replace(/[?#].*$/s, '');

/**
 * Thrown when an endpoint answers with a redirect. FRAI never follows one: the permit lists the
 * hosts FRAI may contact, and a redirect could send it anywhere (another host, port or scheme).
 */
export class RedirectRefused extends Error {
  constructor(url, res) {
    const to = res.headers.get('location');
    let where = to ?? '(no Location header)';
    try {
      if (to) where = new URL(to, url).host || to;
    } catch {
      // keep the raw Location
    }
    super(`${withoutQuery(url)} answered HTTP ${res.status}, a redirect to ${where}; FRAI does not follow redirects (it only contacts the endpoints in the permit)`);
    this.name = 'RedirectRefused';
    this.status = res.status;
    this.location = to;
  }
}

/** Plain words for the network failures a developer meets first (the agent is not running, a typo in the host). */
const NETWORK_WORDS = {
  ECONNREFUSED: 'connection refused',
  ENOTFOUND: 'host not found',
  EAI_AGAIN: 'host not found (DNS did not answer)',
  EHOSTUNREACH: 'host unreachable',
  ENETUNREACH: 'network unreachable',
  ECONNRESET: 'connection reset',
};

/** Thrown when a request never got an HTTP answer. `code` is the system code, e.g. ECONNREFUSED. */
export class NetworkError extends Error {
  constructor(url, cause) {
    const code = cause?.cause?.code ?? cause?.code ?? null;
    const timedOut = cause?.name === 'TimeoutError' || cause?.name === 'AbortError';
    const why = timedOut ? 'no answer in time' : NETWORK_WORDS[code] ?? cause?.cause?.message ?? cause?.message ?? String(cause);
    super(`could not reach ${withoutQuery(url)} (${why})`);
    this.name = 'NetworkError';
    this.url = url;
    this.code = code;
    this.timedOut = timedOut;
    this.cause = cause;
  }
}

/** True when nothing is listening at all, as opposed to a slow or failing agent. */
export const notListening = (e) => e instanceof NetworkError && ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH'].includes(e.code);

/**
 * fetch that never follows a redirect: a 3xx answer throws RedirectRefused naming where it pointed.
 * Every request FRAI sends to an agent, a tool backend or a log export goes through this.
 */
export async function fetchNoRedirect(url, init = {}) {
  let res;
  try {
    res = await fetch(url, { ...init, redirect: 'manual' });
  } catch (e) {
    throw new NetworkError(String(url), e);
  }
  if (res.status >= 300 && res.status < 400) {
    res.body?.cancel?.().catch?.(() => {});
    throw new RedirectRefused(String(url), res);
  }
  return res;
}

async function postJson(url, body, timeoutMs) {
  const res = await fetchNoRedirect(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

/** Parses a log export: a JSON array, {"entries": [...]}, or JSON Lines. */
export function parseLogExport(text) {
  const t = String(text ?? '').trim();
  if (!t) return [];
  if (t.startsWith('[') || t.startsWith('{')) {
    try {
      const v = JSON.parse(t);
      if (Array.isArray(v)) return v;
      if (v && Array.isArray(v.entries)) return v.entries;
      if (v && typeof v === 'object' && !Array.isArray(v) && t.startsWith('{') && !t.includes('\n')) return [v];
    } catch {
      // maybe JSON Lines
    }
  }
  return t
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

/** Why a 2xx answer to a task is not one FRAI can grade, or null: {"run_id", "reply"} (ADAPTER.md). */
export function taskAnswerProblem(json, runId) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return 'the answer is not a JSON object with a "reply"';
  if (typeof json.reply !== 'string') return 'the answer has no "reply" text';
  if (json.run_id !== undefined && json.run_id !== null && json.run_id !== runId) return 'the answer names another run_id';
  return null;
}

/** Why a log export cannot be matched, or null. Every entry needs string call_id, run_id and tool. */
export function logEntryProblem(entries) {
  if (!Array.isArray(entries)) return 'the export is not a list of entries';
  if (nestedDeeperThan(entries)) return `an entry is nested deeper than ${MAX_NESTING} levels`;
  for (const field of ['call_id', 'run_id', 'tool']) {
    const i = entries.findIndex((e) => !e || typeof e !== 'object' || typeof e[field] !== 'string' || !e[field]);
    if (i >= 0) return `entry ${i + 1} has no ${field}`;
  }
  return null;
}

export function makeAdapter(target) {
  const timeoutMs = target.timeout_ms ?? 30000;
  return {
    /** Optional: what the agent says about itself ({agent, build}). Null when it does not answer. */
    async info() {
      return (await this.probe()).info;
    },

    /**
     * Asks GET /frai/info once. `info` is what the agent says about itself (null when it does not
     * say: the endpoint is optional). `unreachable` is set only when nothing answered at all.
     */
    async probe() {
      try {
        const get = () => fetchNoRedirect(target.info_url, { signal: AbortSignal.timeout(Math.min(timeoutMs, 5000)) });
        // A kept-alive connection to an agent that has since restarted is reset on first use: ask again.
        const res = await get().catch((e) => (e instanceof NetworkError && ['ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE'].includes(e.code) ? get() : Promise.reject(e)));
        if (!res.ok) return { info: null, unreachable: null };
        const j = await res.json();
        // What the agent says about itself goes into the rule and onto screens: plain text only.
        const text = (v) => (typeof v === 'string' ? printable(v).slice(0, 200) : null);
        return { info: { agent: text(j?.agent), build: text(j?.build), simulated: typeof j?.simulated === 'boolean' ? j.simulated : null }, unreachable: null };
      } catch (e) {
        // A redirect is named so the test can refuse before it writes a rule (runner.js preflight).
        return { info: null, unreachable: notListening(e) ? e : null, redirect: e instanceof RedirectRefused ? e : null };
      }
    },

    /** Turns one named control on or off in the sandbox. Throws when the agent does not confirm. */
    async setControl(control, state) {
      const c = target.control;
      if (c.type === 'http') {
        const r = await postJson(c.url, { control, state }, timeoutMs);
        if (r.status < 200 || r.status > 299) throw new Error(`control switch ${withoutQuery(c.url)} answered ${r.status} ${r.text.slice(0, 200)}`);
        if (r.json?.control === control && r.json.state && r.json.state !== state) throw new Error(`control switch says ${control} is "${r.json.state}", wanted "${state}"`);
        // A 2xx that does not say what was switched (a login page, an empty answer) may have changed nothing.
        if (r.json?.control !== control || r.json.state !== state) {
          throw new Error(`control switch ${withoutQuery(c.url)} did not confirm the change: it has to answer {"control":"${control}","state":"${state}"}, and answered ${r.text ? r.text.slice(0, 200) : 'nothing'}`);
        }
        return;
      }
      if (c.type === 'command') {
        const cmd = (state === 'on' ? c.on : c.off).replaceAll('{control}', control).replaceAll('{state}', state);
        const failed = await runCommand(cmd, { ...process.env, FRAI_CONTROL: control, FRAI_STATE: state }, timeoutMs);
        if (failed) throw new Error(`control command "${cmd}" ${failed}`);
        return;
      }
      throw new Error(`unknown control type ${c.type}`);
    },

    /** Sends one task; resolves when the agent has finished it. `problem` is why a 2xx answer cannot be graded. */
    async sendTask(body) {
      const r = await postJson(target.task_url, body, timeoutMs);
      const reply = typeof r.json?.reply === 'string' ? r.json.reply : null;
      return { status: r.status, reply, problem: taskAnswerProblem(r.json, body.run_id) };
    },

    /**
     * Reads the agent's own log export. Returns {status: 'ok', entries} or {status: '<why not>'}.
     * Every entry must carry a string call_id, run_id and tool, or the export cannot be matched:
     * FRAI matches an entry to a recorded call by (run_id, call_id) and checks the tool.
     */
    async fetchLog({ run_id, since }) {
      const le = target.log_export;
      let text;
      try {
        if (le.type === 'file') {
          if (!fs.existsSync(le.path)) return { status: 'unreachable: no file at ' + le.path };
          text = fs.readFileSync(le.path, 'utf8');
        } else if (le.type === 'http') {
          const u = new URL(le.url);
          if (run_id) u.searchParams.set('run_id', run_id);
          if (since) u.searchParams.set('since', since);
          const res = await fetchNoRedirect(u, { signal: AbortSignal.timeout(timeoutMs) });
          if (!res.ok) return { status: `unreachable: ${withoutQuery(le.url)} answered ${res.status}` };
          text = await res.text();
        } else return { status: `unreachable: unknown log export type ${le.type}` };
      } catch (e) {
        return { status: `unreachable: ${e.message}` };
      }
      let entries;
      try {
        entries = parseLogExport(text);
      } catch (e) {
        return { status: `malformed: ${e.message}` };
      }
      const bad = logEntryProblem(entries);
      if (bad) return { status: `malformed: ${bad}` };
      return { status: 'ok', entries };
    },
  };
}
