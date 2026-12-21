import { approvalsPack } from './approvals.js';
import { auditLogPack } from './audit-log.js';

export const PACKS = { [approvalsPack.id]: approvalsPack, [auditLogPack.id]: auditLogPack };

export function getPack(id) {
  const pack = PACKS[id];
  if (!pack) throw new Error(`unknown pack "${id}". Packs: ${Object.keys(PACKS).join(', ')}`);
  return pack;
}

/** Defaults merged with overrides (one level deep for nested objects). */
export function resolveParams(pack, overrides = {}) {
  const p = pack.defaults();
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) continue;
    p[k] = v && typeof v === 'object' && !Array.isArray(v) && p[k] && typeof p[k] === 'object' ? { ...p[k], ...v } : v;
  }
  const problems = pack.paramProblems(p);
  if (problems.length) throw new Error(`pack ${pack.id}: ${problems.join('; ')}`);
  return p;
}

export { approvalsPack, auditLogPack };
