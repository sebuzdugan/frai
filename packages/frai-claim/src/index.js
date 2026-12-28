/**
 * frai-claim: the engine behind `frai demo | test | seal | verify`. One engine and one signed-file
 * format: whoever runs the test signs it with their own key. The frai-tested label is reserved (FORMAT.md section 8).
 * Plain code only: no AI model in the harness or the verdict.
 */
export { canonicalJson, sha256Hex, hashObject, newSalt, saltedRunHash } from './canonical.js';
export {
  KEY_SET_URL,
  BUNDLED_FRAI_KEYS,
  FRAI_PRODUCTION_PUBLIC_KEY_PEM,
  rawPublicKey,
  keyId,
  keyIdForPrivateKey,
  publicKeyFromRaw,
  publishKey,
  keySetDocument,
  keySetProblems,
  findKey,
  configDir,
  selfKeyPath,
  cachedKeySetPath,
  loadOrCreateSelfKey,
  loadPrivateKeyFile,
  loadFraiKeySet,
  fetchFraiKeySet,
} from './keys.js';
export { signDigest, verifyDigest, signManifest, runsNotFound, sealEvidence } from './sign.js';
export { EVIDENCE_FORMAT, EVIDENCE_SCHEMA, LABELS, VERDICTS, VERDICT_DEFINITIONS, DISCLAIMER, FRAI_TESTED_DISCLAIMER, SELF_TESTED_NOTE, SELF_TESTED_NOTE_0_2, SIMULATED_NOTE, FORMAT_DOC, buildManifest, packEntry, readmeLines, evidenceText, shellArg } from './format.js';
export { ENGAGEMENT_FORMAT, REVIEW_FORMAT, REVIEW_DECISIONS, REVIEW_METHOD, isFailingRun, runsToReview, buildReview, buildEngagement, previousFrom } from './engagement.js';
export { verifyEvidence, describeCounts, ENVELOPE_FIELDS } from './verify.js';
export { KNOWN_CURRENCIES, amountsIn, claimAmountMismatch, amountRefusal, amountSealRefusal, amountWarning } from './claim-amount.js';
export { TESTED_LABEL, GIVEN_LABEL, SCOPE_NOTE, SCOPE_NOT_TESTED, testedClaim, claimScope } from './claim-scope.js';
export { PERMIT_FORMAT, DEFAULT_PERMIT_FILE, USAGE_FORMAT, PermitError, createPermit, loadPermit, checkPermit, resolveTarget, permitSha256, permitIdentity, parseAllowedHost, endpointOf, runsUsed, reserveRuns, recordRun, closeReservation, defaultUsageDir } from './permit.js';
export { PACKS, ParamError, getPack, resolveParams, approvalsPack, auditLogPack } from './packs/index.js';
export { ARMS, AgentUnreachable, PreflightRefused, TestStopped, buildRule, runIdFor, runPack, readSession, latestSessions } from './runner.js';
export { startProxy } from './proxy.js';
export { ADAPTER_VERSION, RedirectRefused, NetworkError, fetchNoRedirect, logEntryProblem, makeAdapter, parseLogExport } from './adapter.js';
export { verifyTimestamp } from './timestamp/verify.js';
export { requestTimestamp, timestampRequest } from './timestamp/request.js';
export { mulberry32, seedFrom, runSeed } from './prng.js';
export { toolKey } from './names.js';
export { printable, unsafeChars, unsafeTextIn, looksLikeFrai, fraiNameReason, fraiNameRefusal, shownName, scriptLabel, issuerShown, counted, command, jsonForScreen, isTestKey, utcTime } from './text.js';
export { parseStrictJson, StrictJsonError } from './strict-json.js';
export { VERSION, ENGINE } from './version.js';
export * as report from './report.js';
export { runDemo, ADAPTER_DOC } from './demo.js';
export { renderReportHtml } from './report-html.js';
