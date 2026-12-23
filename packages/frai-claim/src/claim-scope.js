/**
 * What a verdict is about: the sentence the pack tested, built from the pack and the settings in the
 * rule. The claim text is the vendor's or buyer's own words (`--claim-text`, a questionnaire's
 * question); no test can tell what it means, in any language, so it is never taken for what was
 * tested. Every place that shows a verdict shows the tested sentence, and the words given beside it
 * when they are not that sentence. Worked out when shown: nothing is added to the signed file.
 * The same words are on frai.cc (lib/claim-check/claim-scope.ts there).
 */
import { PACKS } from './packs/index.js';

export const TESTED_LABEL = 'Tested sentence';
export const GIVEN_LABEL = "Vendor's or buyer's words";
export const SCOPE_NOTE = "The verdict is about the tested sentence, not the vendor's or buyer's words. The test does not check that they mean the same.";
export const SCOPE_NOT_TESTED = "Anything the vendor's or buyer's words say beyond the tested sentence.";
const UNKNOWN = 'not known, because this frai cannot read the pack or its settings';

/** The sentence a test result or a file's pack entry tested, or null when the pack, its version or its settings are not ones this frai knows. */
export function testedClaim(p) {
  const pack = Object.hasOwn(PACKS, p?.pack ?? '') ? PACKS[p.pack] : null;
  if (!pack || pack.version !== p.pack_version) return null;
  try {
    const params = p.rule.body.params;
    return pack.paramProblems(params).length ? null : pack.defaultClaim(params).text;
  } catch {
    return null;
  }
}

/** Null when the claim text is the tested sentence, word for word; otherwise both, to show with their labels. */
export function claimScope(given, tested) {
  if (tested && given === tested) return null;
  return { tested: tested ?? UNKNOWN, given: typeof given === 'string' && given ? given : 'none in the file' };
}
