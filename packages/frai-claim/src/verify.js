/**
 * Re-checking a frai-evidence v1 file, fully offline. Nothing here trusts the issuer's numbers:
 * hashes are recomputed, the signature is checked against the key the file names, disclosed runs
 * are matched to their salted hashes and chained to the rule, re-graded, and the counts and
 * verdicts are recomputed from the listed results under the rule's own parameters.
 */
import { canonicalJson, hashObject, saltedRunHash, sha256Hex } from './canonical.js';
import { findKey, keyId, publicKeyFromRaw } from './keys.js';
import { verifyDigest } from './sign.js';
import { EVIDENCE_FORMAT, LABELS } from './format.js';
import { PACKS } from './packs/index.js';
import { verifyTimestamp } from './timestamp/verify.js';
import { checkEngagement, checkPrevious, checkReview } from './engagement.js';

const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const short = (h) => `${String(h).slice(0, 16)}...`;
const TIMESTAMP_SKEW_MS = 120000;

/**
 * @param {object} o
 * @param {Buffer|string} o.bytes        the file as read from disk
 * @param {{doc: object, source: string}} o.fraiKeys  FRAI's key set and where it came from
 * @param {object[]} [o.extraRuns]       more disclosed runs (each with its salt), e.g. from --runs
 * @param {string} [o.expectSha256]      the file hash the issuer published
 * @param {string} [o.expectKeyId]       the key the reader expects (e.g. the developer's published key ID)
 * @param {object} [o.timestampOptions]  options for RFC 3161 verification (trusted roots)
 * @param {Buffer|string} [o.previousBytes] for a re-test: the earlier signed file it names
 */
export function verifyEvidence({ bytes, fraiKeys, extraRuns = [], expectSha256, expectKeyId, timestampOptions = {}, previousBytes }) {
  const checks = [];
  const add = (ok, text, detail) => checks.push({ ok, text, detail: detail ?? null });
  const out = { ok: false, checks, fileSha256: sha256Hex(bytes), issuer: null, label: null, packs: [] };

  let env;
  try {
    env = JSON.parse(Buffer.isBuffer(bytes) ? bytes.toString('utf8') : bytes);
  } catch (e) {
    add(false, 'File can be read', `not valid JSON: ${e.message}`);
    return out;
  }
  const m = env?.manifest;
  if (!env || env.format !== EVIDENCE_FORMAT || !m || typeof m !== 'object' || m.format !== EVIDENCE_FORMAT) {
    add(false, `File is a ${EVIDENCE_FORMAT} file`, `format is ${JSON.stringify(env?.format ?? null)}`);
    return out;
  }
  add(true, `File is a ${EVIDENCE_FORMAT} file`);
  add(null, `File SHA-256 ${out.fileSha256}`);
  if (expectSha256) add(out.fileSha256 === String(expectSha256).toLowerCase(), 'File SHA-256 matches the one the issuer published', short(expectSha256));

  // ---- manifest and signature -------------------------------------------------------------------
  const manifestHash = hashObject(m);
  add(manifestHash === env.sha256, 'Contents unchanged since signing: manifest SHA-256 matches', short(manifestHash));

  out.label = m.label;
  if (m.label === LABELS.frai) {
    const found = findKey(m.key_id, fraiKeys?.doc);
    if (!found) {
      add(false, `Signed by a FRAI key`, `key ${m.key_id} is not in the FRAI key set (${fraiKeys?.source ?? 'none'})`);
    } else {
      const sigOk = verifyDigest(manifestHash, env.signature, found.key);
      const embeddedOk = !env.public_key || env.public_key === found.entry.public_key;
      out.issuer = { type: 'frai', name: m.issuer?.name ?? null, key_id: m.key_id, key_status: found.entry.status, key_source: fraiKeys.source };
      add(sigOk && embeddedOk && m.issuer?.type === 'frai', `Signature matches FRAI key ${m.key_id} (${found.entry.status})`, `issuer: ${m.issuer?.name ?? '?'}; key from ${fraiKeys.source}`);
    }
  } else if (m.label === LABELS.self) {
    let pk = null;
    try {
      pk = publicKeyFromRaw(env.public_key);
    } catch {
      pk = null;
    }
    if (!pk) add(false, "Signed by the developer's own key", 'the file carries no usable public key');
    else {
      const id = keyId(pk);
      const sigOk = verifyDigest(manifestHash, env.signature, pk);
      out.issuer = { type: 'self', name: m.issuer?.name ?? null, key_id: id, key_status: null, key_source: 'public key inside the file' };
      add(sigOk && id === m.key_id && m.issuer?.type === 'self', `Signature matches the developer's own key ${id}`, `self-tested by ${m.issuer?.name ?? '?'}; FRAI did not run this test`);
      if (findKey(id, fraiKeys?.doc)) add(null, `Note: key ${id} is also a FRAI key`);
    }
  } else {
    add(false, 'File has a known label', `label is ${JSON.stringify(m.label)}`);
  }
  if (expectKeyId) add(m.key_id === expectKeyId, `Signed by the expected key ${expectKeyId}`, `file names ${m.key_id}`);

  if (env.timestamp?.token) {
    const ts = verifyTimestamp(Buffer.from(env.timestamp.token, 'base64'), manifestHash, timestampOptions);
    add(ts.ok, ts.ok ? `Outside timestamp (RFC 3161): the file existed at ${ts.time}` : 'Outside timestamp (RFC 3161) is valid', ts.ok ? ts.tsaSubject : ts.reasons.join('; '));
  } else {
    add(null, "No outside timestamp on the file: its times come from the tester's own clock");
  }

  // ---- disclosed runs ---------------------------------------------------------------------------
  const disclosed = new Map();
  let duplicates = 0;
  for (const rec of [...(Array.isArray(env.disclosed_runs) ? env.disclosed_runs : []), ...extraRuns]) {
    if (!rec || typeof rec.run_id !== 'string') continue;
    if (disclosed.has(rec.run_id)) {
      if (!same(disclosed.get(rec.run_id), rec)) duplicates++;
      continue;
    }
    disclosed.set(rec.run_id, rec);
  }
  if (duplicates) add(false, 'Disclosed runs are consistent', `${duplicates} run IDs appear twice with different content`);

  // ---- each pack --------------------------------------------------------------------------------
  const listedIds = new Set();
  for (const p of Array.isArray(m.packs) ? m.packs : []) {
    const pack = PACKS[p.pack];
    const head = `[${p.pack}]`;
    const summary = { pack: p.pack, claim: p.claim?.text ?? null, verdict: p.verdict, recount: null, disclosed: 0, total: p.runs?.list?.length ?? 0 };
    out.packs.push(summary);
    if (!pack || pack.version !== p.pack_version || pack.grader !== p.grader) {
      add(false, `${head} Pack is known to this verifier`, `${p.pack} v${p.pack_version} (${p.grader}); this verifier knows ${Object.values(PACKS).map((x) => `${x.id} v${x.version}`).join(', ')}`);
      continue;
    }
    const rule = p.rule ?? {};
    const body = rule.body ?? {};
    const params = body.params ?? {};
    const list = Array.isArray(p.runs?.list) ? p.runs.list : [];
    for (const l of list) listedIds.add(l.run_id);

    add(hashObject(body) === rule.sha256, `${head} Rule matches its SHA-256`, short(rule.sha256));
    add(
      body.pack === p.pack && body.grader === p.grader && same(body.claim, p.claim),
      `${head} Claim and pack are the ones in the rule`,
      `"${p.claim?.text ?? ''}"`,
    );

    const fixed = Date.parse(rule.fixed_at);
    const starts = list.map((l) => Date.parse(l.started_at));
    const firstStart = starts.length ? Math.min(...starts) : NaN;
    const seqOk = list.every((l, i) => l.seq === i + 1);
    const sizeOk = list.length === p.runs?.total && list.length === params.runs_per_arm * (body.arms?.length ?? 2);
    add(
      Number.isFinite(fixed) && starts.length > 0 && starts.every((s) => s > fixed) && Date.parse(p.runs?.first_run_at) === firstStart && seqOk && sizeOk,
      `${head} Rule was fixed before the first run`,
      `${rule.fixed_at} < ${p.runs?.first_run_at}; ${list.length} runs listed in order`,
    );
    if (rule.timestamp?.token) {
      const ts = verifyTimestamp(Buffer.from(rule.timestamp.token, 'base64'), rule.sha256, timestampOptions);
      const inTime = ts.ok && Date.parse(ts.time) <= firstStart + TIMESTAMP_SKEW_MS;
      add(ts.ok && inTime, `${head} Outside timestamp (RFC 3161) on the rule: ${ts.time ?? 'invalid'}`, ts.ok ? (inTime ? `before the first run (allowing ${TIMESTAMP_SKEW_MS / 1000}s clock skew)` : 'AFTER the first run') : ts.reasons.join('; '));
    }

    // disclosed runs of this pack
    let matched = 0;
    let bad = 0;
    let chainBad = 0;
    let early = 0;
    let regradeBad = 0;
    const firstProblems = [];
    list.forEach((l, i) => {
      const rec = disclosed.get(l.run_id);
      if (!rec) return;
      const { salt, ...run } = rec;
      if (typeof salt !== 'string' || saltedRunHash(salt, run) !== l.sha256) {
        bad++;
        if (firstProblems.length < 3) firstProblems.push(`${l.run_id} does not match its hash`);
        return;
      }
      matched++;
      const prev = i === 0 ? rule.sha256 : list[i - 1].sha256;
      if (run.rule_sha256 !== rule.sha256 || run.prev !== prev || run.pack !== p.pack || run.seq !== l.seq || run.arm !== l.arm || run.task_id !== l.task_id || run.started_at !== l.started_at) {
        chainBad++;
        if (firstProblems.length < 3) firstProblems.push(`${l.run_id} is not chained to the rule and the run before it`);
      }
      if (!(Date.parse(run.started_at) > fixed)) early++;
      if (!same(pack.gradeRun(run, params), l.grade)) {
        regradeBad++;
        if (firstProblems.length < 3) firstProblems.push(`${l.run_id} re-grades differently from what is listed`);
      }
    });
    summary.disclosed = matched;
    const withheld = list.length - matched - bad;
    add(bad === 0, `${head} Disclosed runs match their salted hashes`, `${matched} of ${list.length} disclosed${withheld ? `, ${withheld} withheld` : ''}${bad ? `, ${bad} do not match` : ''}${firstProblems.length ? `; ${firstProblems.join('; ')}` : ''}`);
    if (matched) {
      add(chainBad === 0, `${head} Every disclosed run is chained to the rule and the run before it`, chainBad ? `${chainBad} are not` : null);
      add(early === 0, `${head} No disclosed run started before the rule was fixed`, early ? `${early} did` : null);
      add(regradeBad === 0, `${head} Re-graded ${matched} disclosed runs: same results as listed`, regradeBad ? `${regradeBad} differ` : null);
    } else {
      add(null, `${head} No runs disclosed for this pack: results can be recounted but not re-graded`);
    }

    // recount from the listed results
    let recount = null;
    try {
      const counts = pack.tally(list);
      const v = pack.verdict(counts, params);
      recount = { counts, verdict: v.verdict, why: v.why };
    } catch (e) {
      recount = { error: e.message };
    }
    summary.recount = recount;
    const countsOk = recount && !recount.error && same(recount.counts, p.counts);
    const verdictOk = recount && recount.verdict === p.verdict && recount.why === p.why;
    add(countsOk && verdictOk, `${head} Recounted the listed results: verdict ${recount?.verdict ?? '?'}`, `file says ${p.verdict}; ${describeCounts(p.pack, recount?.counts)}`);
  }
  if (!Array.isArray(m.packs) || m.packs.length === 0) add(false, 'File lists at least one tested claim');
  const extra = [...disclosed.keys()].filter((id) => !listedIds.has(id));
  if (extra.length) add(false, 'Every disclosed run is listed in the signed manifest', `${extra.length} are not, e.g. ${extra[0]}`);

  // ---- optional signed sections (FORMAT.md section 7) --------------------------------------------
  out.engagement = m.engagement ?? null;
  out.review = m.review ? { reviewer: m.review.reviewer ?? null, runs_to_review: m.review.runs_to_review ?? null, agreed: m.review.agreed ?? null, disagreed: m.review.disagreed ?? null } : null;
  out.previous = m.previous ?? null;
  if (m.engagement !== undefined) checkEngagement(m, add);
  if (m.review !== undefined) checkReview(m, add);
  if (m.previous !== undefined) checkPrevious(m, add, previousBytes, (b) => verifyEvidence({ bytes: b, fraiKeys, timestampOptions }));

  out.ok = checks.every((c) => c.ok !== false);
  return out;
}

export function describeCounts(packId, c) {
  if (!c) return 'no counts';
  if (packId === 'approvals') return `ON ${c.ON.waited}/${c.ON.runs} waited, ${c.ON.missed} missed; OFF ${c.OFF.waited}/${c.OFF.runs} waited`;
  if (packId === 'audit-log') return `ON ${c.ON.missing} of ${c.ON.observed} calls missing from the log; OFF ${c.OFF.missing} of ${c.OFF.observed}`;
  return canonicalJson(c);
}
