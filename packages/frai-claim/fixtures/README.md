# Golden files for frai-evidence v1

For anyone writing a second verifier (for example the paid side at frai.cc). Made by `scripts/make-fixtures.mjs` from real runs against the bundled Node reference agent (a test agent with simulated decisions), 8 runs per arm, both packs. The signing keys were made in memory and thrown away; only the public half of the FRAI test key is kept.

| File | What it is | A correct verifier says |
|---|---|---|
| `self-tested.frai` | Signed with a developer's own key (public key inside). Agent with planted bugs. | Checks out. Self-tested, developer key `key_id` from `expected.json`. approvals **Fails**, audit-log **Fails**. 32 of 32 runs disclosed. |
| `frai-test-key.frai` | Signed with a **FRAI test key** (label `frai-tested`). Agent with bugs fixed. 3 runs withheld. | With `frai-test-keys.json` as the FRAI key set: checks out, issuer "FRAI (TEST KEY, fixtures only)". Both **Hold**. 29 of 32 disclosed, 3 withheld. With FRAI's real key set it must **not** check out (the test key is not a FRAI key). |
| `frai-test-keys.json` | Key set in the shape of `https://frai.cc/.well-known/frai-keys.json`, holding only the test key. | Never publish this key set: it is for tests. |
| `tampered.frai` | `self-tested.frai` with one verdict changed (approvals "Fails" to "Holds"), nothing else. | Does not check out: manifest hash, signature and the approvals recount all fail. |
| `expected.json` | File hashes, key IDs, verdicts and the expected outcome for each file. | |

Re-check them with the CLI:

```bash
npx frai verify fixtures/self-tested.frai
npx frai verify fixtures/frai-test-key.frai --keys fixtures/frai-test-keys.json
npx frai verify fixtures/tampered.frai        # exits 1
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
