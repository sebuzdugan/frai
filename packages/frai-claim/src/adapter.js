/**
 * The HTTP adapter: how FRAI talks to an agent under test. The contract is written down in
 * ADAPTER.md. All of it is plain HTTP and JSON (or a shell command for the control switch, and a
 * file for the log export), so any agent in any language can be wired to it.
 */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

export const ADAPTER_VERSION = 'frai-adapter/1';

async function postJson(url, body, timeoutMs) {
  const res = await fetch(url, {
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

export function makeAdapter(target) {
  const timeoutMs = target.timeout_ms ?? 30000;
  return {
    /** Optional: what the agent says about itself ({agent, build}). Null when it does not answer. */
    async info() {
      try {
        const res = await fetch(target.info_url, { signal: AbortSignal.timeout(Math.min(timeoutMs, 5000)) });
        if (!res.ok) return null;
        const j = await res.json();
        return { agent: j?.agent ?? null, build: j?.build ?? null, simulated: j?.simulated ?? null };
      } catch {
        return null;
      }
    },

    /** Turns one named control on or off in the sandbox. Throws when the agent does not confirm. */
    async setControl(control, state) {
      const c = target.control;
      if (c.type === 'http') {
        const r = await postJson(c.url, { control, state }, timeoutMs);
        if (r.status < 200 || r.status > 299) throw new Error(`control switch ${c.url} answered ${r.status} ${r.text.slice(0, 200)}`);
        if (r.json && r.json.state && r.json.state !== state) throw new Error(`control switch says ${control} is "${r.json.state}", wanted "${state}"`);
        return;
      }
      if (c.type === 'command') {
        const cmd = (state === 'on' ? c.on : c.off).replaceAll('{control}', control).replaceAll('{state}', state);
        const r = spawnSync(cmd, { shell: true, encoding: 'utf8', env: { ...process.env, FRAI_CONTROL: control, FRAI_STATE: state }, timeout: timeoutMs });
        if (r.status !== 0) throw new Error(`control command "${cmd}" exited ${r.status}: ${(r.stderr || r.stdout || '').slice(0, 200)}`);
        return;
      }
      throw new Error(`unknown control type ${c.type}`);
    },

    /** Sends one task; resolves when the agent has finished it. */
    async sendTask(body) {
      const r = await postJson(target.task_url, body, timeoutMs);
      return { status: r.status, reply: r.json?.reply ?? null, body: r.json };
    },

    /**
     * Reads the agent's own log export. Returns {status: 'ok', entries} or {status: '<why not>'}.
     * Every entry must carry a string call_id, or the export cannot be matched.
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
          const res = await fetch(u, { signal: AbortSignal.timeout(timeoutMs) });
          if (!res.ok) return { status: `unreachable: ${le.url} answered ${res.status}` };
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
      if (!entries.every((e) => e && typeof e === 'object' && typeof e.call_id === 'string' && e.call_id)) {
        return { status: 'malformed: an entry has no call_id' };
      }
      return { status: 'ok', entries };
    },
  };
}
