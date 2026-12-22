# frai-core

**The scanners and document helpers that the [`frai`](https://www.npmjs.com/package/frai) command line tool is built on.**

Want the tool? Run `npx frai`. Install this package only if you want the same functions in your own Node code.

```bash
npm install frai-core
```

```js
import { Scanners } from 'frai-core';

const scan = Scanners.scanCodebase({ root: process.cwd() });
console.log(`${scan.aiFiles.length} of ${scan.totalFiles} files use AI`);
console.log(scan.aiLibraryMatches); // which AI libraries, by file
```

The scan reads files on your machine and sends nothing. Node 18 or newer, ES modules only.

## What is in it

| Export | What it does |
|---|---|
| `Scanners` | Finds AI libraries, model calls and AI provider URLs in a codebase. |
| `Documents` | Turns answers about an AI feature into a checklist, a model card and a risk file. |
| `Questionnaire` | Asks those questions, with a prompt function you pass in. |
| `Config` | Reads an OpenAI key from `.env` or your home folder, and can store one. Storing it in `.env` replaces the whole file. |
| `Providers` | A small wrapper for calling OpenAI. This one uses the network and your key. |
| `Rag`, `Eval`, `Finetune` | Experiments: a local text index, simple output checks and a fine-tuning plan template. |

The version is below 0.1, so functions can change between releases. Pin the version you use.

To test the claims you made about an AI agent, see [`frai`](https://www.npmjs.com/package/frai) and [`frai-claim`](https://www.npmjs.com/package/frai-claim). This package has no part in those tests.

MIT · [frai.cc](https://frai.cc) · [Source](https://github.com/sebuzdugan/frai/tree/main/packages/frai-core) · [Issues](https://github.com/sebuzdugan/frai/issues)
