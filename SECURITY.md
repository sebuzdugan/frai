# Security

## Report a vulnerability

Email **contact@frai.cc** with what you found, how to reproduce it and the version (`npx frai --version`). Please do not open a public issue for a security problem.

We will reply, keep you posted until it is fixed, and credit you in the release notes if you want.

## What counts

Anything that lets someone:

- make `frai verify` (or `verifyEvidence` in `frai-claim`) say a file checks out when it was changed, forged, signed by another key, or its verdicts do not follow from its runs;
- make the claim kit run against a host or sandbox the permit does not allow, or past its budget or expiry;
- read or send data the docs say stays on your machine;
- run code on a machine that runs `frai`.

Wrong verdicts from a bug in a grader count too: write to the same address.

## Supported versions

The latest release of `frai` and `frai-claim` on npm.
