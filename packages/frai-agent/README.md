# frai-agent

**An experiment: ask for a FRAI code scan or its documents in plain words.**

It is a small LangChain agent with two tools: one scans a folder for AI use, the other writes `checklist.md`, `model_card.md` and `risk_file.md` from answers you give it. It is not on npm and is not needed for anything else in FRAI. For the maintained tool, run `npx frai`.

From a clone of the [FRAI repository](https://github.com/sebuzdugan/frai), with `OPENAI_API_KEY` set:

```bash
pnpm install
pnpm agent:frai "Scan the folder ../.. and list the files that use AI."
```

It runs inside `packages/frai-agent`, so name the folder to scan: `../..` is the whole repository.

`--interactive` starts a chat (leave with `exit`), `--verbose` shows the tool calls, and `--model <name>` changes the model (default `gpt-4o-mini`). Your instruction and what the tools return are sent to OpenAI.

This agent is not the test agent used by `npx frai demo`. That one is in [`frai-claim`](https://github.com/sebuzdugan/frai/tree/main/packages/frai-claim) and uses no AI model.

MIT · [frai.cc](https://frai.cc) · [Issues](https://github.com/sebuzdugan/frai/issues)
