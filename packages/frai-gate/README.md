# frai-gate

**Fails your pull request until seven questions about your AI feature are answered.**

You keep a spec file, `FRAI-SPEC.md`, next to your code. `frai-gate` checks that its `## FRAI Gate` section is filled in, and exits 1 when it is not.

```bash
npx frai-gate init --ci               # adds FRAI-SPEC.md and a GitHub Action
npx frai-gate check FRAI-SPEC.md      # exits 1 until the questions are answered
```

On a fresh spec it prints:

```text
FRAI Gate - FRAI-SPEC.md
Verdict: ⛔ BLOCK

⛔ [risk-tier] "Risk tier" is present but empty.
⛔ [data-privacy] "Data & privacy" is present but empty.
...
BLOCK: fix the items above before implementation starts.
```

`check` uses no AI model and makes no network calls, unless you add `--smart`. The same commands are in the main tool as `npx frai gate ...`.

## The seven questions

1. Risk tier (a high-risk feature needs a named person to sign off)
2. Data and privacy
3. Human oversight
4. Evaluation plan, with numbers
5. Bias and fairness
6. Monitoring and rollback
7. Transparency and incidents: how people know AI is involved, and who fixes problems

It blocks on empty answers, placeholders and the "prohibited" risk tier, and warns when the evaluation or monitoring answer has no number in it. It cannot tell whether an answer is true or who wrote it, and a PASS is not legal advice.

## Exit codes

`0` PASS or WARN, `1` BLOCK, `2` wrong usage or an error. `--json` prints the result for other tools.

## Optional: help from Claude

```bash
npx frai-gate draft                      # drafts answers from your code into rai-gate-draft.md
npx frai-gate check FRAI-SPEC.md --smart # also reviews how good the answers are
```

Both use the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk) with read-only tools, and need that SDK installed plus a Claude Code login or `ANTHROPIC_API_KEY`. Read the draft, then paste it into `FRAI-SPEC.md` yourself. They send the repository content they read to Anthropic. The agent is told not to read `.env` files, keys or credentials, but that is an instruction, not a guarantee, so think before running them on a sensitive repo. `FRAI_GATE_MODEL` changes the model.

## From code

```js
import fs from 'node:fs';
import { validateSpec } from 'frai-gate';

const { verdict, tier, findings } = validateSpec(fs.readFileSync('FRAI-SPEC.md', 'utf8'));
console.log(verdict, tier, findings.length); // for example: PASS limited 0
```

MIT · [frai.cc](https://frai.cc) · [Source](https://github.com/sebuzdugan/frai/tree/main/packages/frai-gate) · [Issues](https://github.com/sebuzdugan/frai/issues)
