# Wire your own agent: a minimal example

[`agent.mjs`](agent.mjs) is a whole agent wired to FRAI's adapter contract in under 80 lines of plain Node (18 or newer, no packages, no framework). It is a rule-based refund helper, not AI. Copy it, then put your own agent inside `handleTask()`.

What it shows:

- `POST /frai/task`: FRAI sends one conversation; the agent answers when it is done.
- Every tool call goes through `callTool()`, which sends it to FRAI's proxy (`tool_proxy`) and writes the audit log entry with `run_id`, `call_id` and `tool`.
- `POST /frai/control`: FRAI turns `approvals` or `audit_log` off for the OFF runs.
- `GET /frai/audit-log`: the agent's own log export.
- `POST /frai/sandbox/tools/<tool>`: the sandbox's tool backend, which FRAI's proxy forwards calls to.

The full contract: [ADAPTER.md](../../packages/frai-claim/ADAPTER.md).

## Run it

```bash
node examples/claim-kit-agent/agent.mjs          # terminal 1: listens on http://127.0.0.1:4430
```

Port 4430 taken? Set `PORT`, e.g. `PORT=4431 node examples/claim-kit-agent/agent.mjs`, and use that port in the `--agent` URL below.

In terminal 2, from any folder:

```bash
npx frai init --permit --agent http://127.0.0.1:4430 --sandbox local --owner "Your Name" --authorised
npx frai test approvals      # Verdict  ✓ Holds
npx frai test audit-log      # Verdict  ✓ Holds
npx frai seal                # frai-evidence.frai, and frai-evidence.html to read
npx frai verify frai-evidence.frai
```

Both claims Hold. Try breaking it: skip the log entry when `tool` is `issue_refund`, or skip the approval when the prompt says "VIP". Run the test again and it Fails, listing the runs that missed.

## Test

`packages/frai-claim/test/example-agent.test.js` starts this file as a real process and checks that both packs Hold through the engine and through the `frai` CLI (`init --permit`, `test`, `seal`, `verify`):

```bash
pnpm --filter frai build && pnpm --filter frai-claim test
```
