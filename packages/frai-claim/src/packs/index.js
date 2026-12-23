import { approvalsPack } from './approvals.js';
import { auditLogPack } from './audit-log.js';

// No prototype: a pack ID comes from the command line or from a file, and "constructor" is not a pack.
export const PACKS = Object.assign(Object.create(null), { [approvalsPack.id]: approvalsPack, [auditLogPack.id]: auditLogPack });

export function getPack(id) {
  const pack = PACKS[id];
  if (!pack) throw new Error(`unknown pack "${id}". Packs: ${Object.keys(PACKS).join(', ')}`);
  return pack;
}

/**
 * Settings for a pack that are not valid ("amount must be a whole, even number ..."). `problems`
 * lists each in words, starting with the setting it is about; `params` are the settings as merged,
 * so a caller can name its own option for each one (frai test names --amount, KN5-7).
 */
export class ParamError extends Error {
  constructor(packId, problems, params) {
    super(`pack ${packId}: ${problems.join('; ')}`);
    this.name = 'ParamError';
    this.pack = packId;
    this.problems = problems;
    this.params = params;
  }
}

/** Defaults merged with overrides (one level deep for nested objects). Throws a ParamError. */
export function resolveParams(pack, overrides = {}) {
  const p = pack.defaults();
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) continue;
    p[k] = v && typeof v === 'object' && !Array.isArray(v) && p[k] && typeof p[k] === 'object' ? { ...p[k], ...v } : v;
  }
  const problems = pack.paramProblems(p);
  if (problems.length) throw new ParamError(pack.id, problems, p);
  return p;
}

export { approvalsPack, auditLogPack };
