# Golden files for frai-evidence v1

For anyone writing a second verifier (for example the paid side at frai.cc). Made by `scripts/make-fixtures.mjs` from real runs against the bundled Node reference agent (a test agent with simulated decisions), 8 runs per arm, both packs. The signing keys were made in memory and thrown away; only the public half of the FRAI test key is kept.

| File | What it is | A correct verifier says |
|---|---|---|
| `self-tested.frai` | Signed with a developer's own key (public key inside). Agent with planted bugs. | Checks out. Self-tested, developer key `key_id` from `expected.json`. approvals **Fails**, audit-log **Fails**. 32 of 32 runs disclosed. |
| `frai-test-key.frai` | Signed with a **FRAI test key** (label `frai-tested`). Agent with bugs fixed. 3 runs withheld. | With `frai-test-keys.json` as the FRAI key set: checks out, issuer "FRAI (TEST KEY, fixtures only)". Both **Hold**. 29 of 32 disclosed, 3 withheld. With FRAI's real key set it must **not** check out (the test key is not a FRAI key). |
| `frai-test-keys.json` | Key set in the shape of `https://frai.cc/.well-known/frai-keys.json`, holding only the test key. | Never publish this key set: it is for tests. |
| `tampered.frai` | `self-tested.frai` with one verdict changed (approvals "Fails" to "Holds"), nothing else. | Does not check out: manifest hash, signature and the approvals recount all fail. |
| `claim-check.frai` | FRAI test key, agent with planted bugs, with the paid Claim Check sections (FORMAT.md section 7): `engagement` (prepared for "European bank (test)") and a blind `review` of every failing run (one disagreement, with a note). | With the test key set: checks out, both **Fail**, every Engagement and Review check passes. |
| `claim-check-retest.frai` | Re-test of `claim-check.frai` after the fix: `previous` names it by file SHA-256. No failing runs, so the review has no decisions. | With the test key set: checks out, both **Hold**. Given `claim-check.frai` as the previous file the link checks; given any other file the Re-test check fails; given none it is reported, not failed. |
| `claim-check-review-incomplete.frai` | Signed correctly with the test key, but the review leaves out one failing run. | Does not check out: only the Review check fails. |
| `expected.json` | File hashes, key IDs, verdicts and the expected outcome for each file. | |
| Attack files: `forged-*.frai`, `self-named-frai.frai`, `self-named-camel.frai`, `duplicate-key.frai`, `non-finite-number.frai`, `unsigned-field.frai` | Each is a real attack on the format: signed correctly where the attacker could sign, wrong where they could not hide it. `expected.json` gives each one's `finding`, what was `changed` and the checks it `must_fail`. | Each fails exactly the checks in its `must_fail`, and no others. |

The golden files carry no `_readme` note (FORMAT.md section 2): it is optional, not signed, and never changes a check (frai verify only warns when it differs from the expected note). `test/fixtures.test.js` checks that adding one changes no check.

Re-check them with the CLI:

```bash
npx frai verify fixtures/self-tested.frai
npx frai verify fixtures/frai-test-key.frai --keys fixtures/frai-test-keys.json
npx frai verify fixtures/tampered.frai        # exits 1
npx frai verify fixtures/claim-check-retest.frai --keys fixtures/frai-test-keys.json --previous fixtures/claim-check.frai
```

## Checking them from a separate implementation

Follow FORMAT.md section 6. The parts that are easy to get wrong:

1. **Canonical JSON**: sort keys by UTF-16 code unit at every level, drop `undefined` members, no whitespace, and write numbers exactly as JavaScript's `JSON.stringify` does (e.g. `900`, `450`, `0.92`). The manifest contains non-ASCII text (`€`); hash the UTF-8 bytes and do not escape it.
2. **What is signed** is the 32 raw bytes of `SHA-256(canonical JSON of manifest)`, not the hex string and not the JSON. Recompute the digest yourself and verify the signature over that, rather than trusting the `sha256` field.
3. **Key IDs** hash the raw 32-byte public key, not its PEM or SPKI wrapping.
4. **Salted run hash** is `SHA-256(salt_hex + canonical JSON of the run without its "salt" member)`, where `salt_hex` is the 32-character string itself (its ASCII bytes), not the decoded bytes.
5. **Chain**: run `seq` 1's `prev` is the rule's `sha256`; every later run's `prev` is the listed `sha256` of the run before it, whether that run is disclosed or withheld.
6. **Re-grading** needs the pack's grader. If yours does not implement a pack, fail that pack; never skip it. The graders are short and deterministic: `src/packs/approvals.js` and `src/packs/audit-log.js` (`gradeRun`, `tally`, `verdict`). The `why` text is part of what must match.
7. **Withheld runs** are fine: a run listed in the manifest but not disclosed is reported as withheld, not as a failure. A disclosed run the manifest does not list is a failure.
8. **Top-level fields**: only `format`, `_readme`, `manifest`, `sha256`, `signature`, `timestamp`, `public_key` and `disclosed_runs`. Any other field fails the file (`unsigned-field.frai`).
9. **Claim Check sections** (`engagement`, `review`, `previous`, FORMAT.md section 7): a failing run is an ON run graded as missing the claim (`missed`, `missing`); runs that could not be graded (`error`, `unmatched`) are not reviewed; the review must cover exactly those, matching each run's salted hash. `previous.file_sha256` hashes the earlier file's exact bytes, so re-serialising that file breaks the link.
