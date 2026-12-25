# Does your product tell people it uses AI?

This is what `frai` did before the claim kit, and it is all still here. One command checks your code, your live site and your spec, and names the next thing to fix:

```bash
npx frai                      # review this repo
npx frai check yoursite.com   # check any site, no repo needed
npx frai init                 # add the check to every pull request
```

<img src="../assets/demo.gif" width="820" alt="npx frai on frai.cc's own code: finds OpenAI in 15 files and the notice in chat-client.tsx, checks the live site, adds the gate, drafts the spec, blocks on 15 questions only a person can answer, then passes CI">

<sub>A real run on frai.cc's own code. Only step 4 is scripted: a stand-in answers the 15 open questions.</sub>

- **Code.** Finds AI libraries and model calls, then the sentence in your UI that tells people, with the file and line.
- **Site.** Reads your homepage and policy pages like a visitor, and opens the chat widget to read what it says first.
- **Spec.** `FRAI-SPEC.md` asks seven questions. `frai draft` answers what your code shows and writes `NEEDS HUMAN INPUT: <question>` for the rest. The check blocks until a person answers. `npx skills add sebuzdugan/frai-skills` teaches a coding agent to write one.

Why it matters: since 2 August 2026, the [EU AI Act's transparency rules](https://digital-strategy.ec.europa.eu/en/factpages/quick-facts-transparency-rules-ai-systems) say people must be told when they are dealing with an AI system.

## The notice check in CI

```yaml
- run: npx frai@latest --ci --offline
```

It fails when the code uses AI and nothing tells people so, when the spec promises a notice the code does not have, or when the spec is missing, unanswered or out of date. Each reason comes with its fix. The first two are new in 1.4.0, so a build that passed with 1.3.4 can fail now. If your notice lives outside the repo, say where with `--notice-elsewhere "<where>"`. Full details are in the [`frai` README](../packages/frai-cli#also-in-frai-does-your-product-tell-people-it-uses-ai).

What is sent where, for every command: [What leaves your machine](guide.md#what-leaves-your-machine).
