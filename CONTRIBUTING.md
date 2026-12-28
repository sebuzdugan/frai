# Contributing

Thanks for helping. Issues and pull requests are welcome at https://github.com/sebuzdugan/frai.

## Set up

Node 18 or newer, pnpm 8 (`corepack enable`), and Python 3 for the Python reference agent's tests.

```bash
pnpm install
pnpm build
pnpm --filter frai-claim test        # the claim kit engine
pnpm --filter frai test              # the CLI
pnpm --filter frai-core test
pnpm --filter frai-gate test
bash packages/frai-claim/scripts/e2e-cli.sh   # packs, installs outside the repo, runs every claim kit command
```

`packages/frai-cli/dist/` is committed: run `pnpm --filter frai build` after you change `packages/frai-cli/src/` and commit both.

## Layout

| Path | |
|---|---|
| `packages/frai-cli` | The `frai` CLI (TypeScript). The claim kit commands live in `src/claim.ts`. |
| `packages/frai-claim` | The claim kit engine (plain ESM JavaScript, no build, no runtime dependencies). |
| `packages/frai-core`, `packages/frai-gate` | Scanners, document helpers and the spec gate. |
| `examples/claim-kit-agent` | A whole agent wired to the adapter, under 80 lines. |

## Rules for changes

- The signed file format is public: a change to what is signed needs a FORMAT.md update, new golden files (`pnpm --filter frai-claim fixtures`) and a note in CHANGELOG.md.
- Graders are plain code. No AI model in the harness or the verdict.
- Words: people test claims with FRAI; it does not certify, attest, audit or approve anything. Every result says it is a point-in-time test of the listed claims and build. Plain short sentences, no em dashes.
- Add a test with every fix.

Security problems: see [SECURITY.md](SECURITY.md), not the issue tracker.
